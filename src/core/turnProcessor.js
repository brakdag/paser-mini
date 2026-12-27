import { interruptedBatchNote, toolResultsContent } from "./toolResult.js";
import logger from "../shared/logger.js";
import { ModelSafetyError, ModelEmptyResponseError, UserInterruptException } from "../shared/exceptions.js";
import ApiCommunicator from "./apiCommunicator.js";
import ThoughtExtractor from "./thoughtExtractor.js";
import ToolExecutor from "./toolExecutor.js";

import TurnControl from "./turnControl.js";
import TurnLimitError from "../shared/exceptions/turnLimitError.js";

const MAX_EMPTY_RESENDS = 2;

/**
 * Orchestrates the processing of a single turn, including input handling,
 * tool execution loops, and repetition detection.
 */
class TurnProcessor {
  /** @type {string|null} Message of the user, until the model answers it. */
  #unanswered = null;

  /** @type {{results: Array, pending: Array}|null} Last batch of calls, until the model receives its results. */
  #unread = null;

  /**
   * Initializes the TurnProcessor with necessary system components.
   * @param {object} assistant The assistant instance managing conversation state.
   * @param {object} tools The tools registry.
   * @param {object} parser The smart parser for tool call extraction.
   * @param {object} engine The execution engine for tool calls.
   * @param {object} ui The terminal user interface instance.
   * @param {object} repetitionDetector The detector for identifying repetitive AI responses.
   * @param {object} [limits] Programmatic turn scheduling limits.
   */
  constructor(assistant, tools, parser, engine, ui, repetitionDetector, limits = {}) {
    this.assistant = assistant;
    this.tools = tools;
    this.parser = parser;
    this.engine = engine;
    this.ui = ui;
    this.repetitionDetector = repetitionDetector;
    this.api = new ApiCommunicator(assistant, ui);
    this.limits = limits;
    /** @type {TurnControl|null} */
    this.control = null;
  }

  /**
   * Activates another adapter for subsequent turns.
   * @param {object} assistant The prepared adapter.
   */
  setAssistant(assistant) {
    this.assistant = assistant;
    this.api.assistant = assistant;
  }

  /**
   * Replaces the tools and execution mode, including those of the engine.
   * @param {object} tools The new tools registry.
   * @param {boolean} pureMode Whether tool execution is disabled.
   */
  setTools(tools, pureMode) {
    this.tools = tools;
    this.engine.tools = tools;
    this.engine.strictPureMode = pureMode;
  }

  /**
   * Processes the user input through the full turn cycle: input processing,
   * initial request, tool execution loop, and final response cleaning.
   * @param {string} userInput The raw input provided by the user.
   * @returns {Promise<void>} A promise that resolves when the turn is complete.
   */
  async process(userInput) {
    if (!userInput) return;
    if (this.control) throw new Error("A turn is already active.");
    this.engine.toolTracker.reset();
    this.repetitionDetector.reset();
    this.control = new TurnControl(this.ui, this.limits);
    this.#unanswered = userInput;
    this.#unread = null;
    try {
      this.assistant.beginContextTurn?.();
      await this.#processTurn(userInput);
    } catch (error) {
      if (error instanceof UserInterruptException) this.#keepInterrupted();
      if (error instanceof TurnLimitError) this.ui.displayError(error.message);
      throw error;
    } finally {
      this.assistant.endContextTurn?.();
      this.control = null;
    }
  }

  /**
   * Leaves in the history what the cancelled request carried: the message of the user, which the next one may
   * continue or correct, or what the last batch did, so that the model does not repeat or assume it.
   * The reset tool also stops the turn, but it clears the history: then no call is waiting for an answer.
   */
  #keepInterrupted() {
    if (this.#unanswered) {
      this.assistant.injectMessage("user", this.#unanswered);
      return;
    }
    const last = this.assistant.getHistory?.()?.at(-1);
    if (!this.#unread || !["assistant", "model"].includes(last?.role)) return;
    this.assistant.injectMessage("user", interruptedBatchNote(this.#unread.results, this.#unread.pending));
  }

  /** Cancels pending requests and prevents the next action, including during tool execution. */
  cancelPendingTurn() {
    if (this.control) this.control.cancelled = true;
    this.api.cancelPendingRequest();
  }

  /**
   * Runs a turn under its shared budget.
   * @param {string} userInput The submitted input.
   */
  async #processTurn(userInput) {
    logger.info("Starting processTurn", { userInput });
    let currentResponse = await this.#sendInitialRequest(userInput);
    this.control.check();
    if (this.engine.strictPureMode) {
      if (currentResponse.trim()) await this.ui.displayChatMessage(this.ui.model.nickname, currentResponse);
      return;
    }
    while (true) {
      this.control.check();
      const repetitionCheck = this.repetitionDetector.addText(currentResponse);
      if (repetitionCheck !== true) {
        currentResponse = await this.#handleRepetition(repetitionCheck);
      } else {
        currentResponse = ThoughtExtractor.extract(currentResponse, this.ui);
        const toolCalls = this.parser.extractToolCalls(currentResponse);
        if (toolCalls.length === 0) break;
        const batch = await ToolExecutor.execute(
          toolCalls,
          this.engine,
          this.ui,
          this.assistant,
          this.parser,
          this.control,
        );
        if (batch.terminate) return;
        this.#unread = { results: batch.results, pending: toolCalls.slice(batch.results.length) };
        if (batch.interruption) throw batch.interruption;
        currentResponse = await this.#sendToolResults(this.#buildResultsPayload(batch.results));
      }
    }
    this.control.check();
    const finalResponse = this.parser.cleanResponse(currentResponse);
    if (finalResponse.trim()) await this.ui.displayChatMessage(this.ui.model.nickname, finalResponse);
  }

  /**
   * Applies the shared budget to every exchange, including recovery.
   * @param {string|Array} message The content to send.
   * @param {object} [options] Send options.
   * @returns {Promise<string>} The model response.
   */
  async #send(message, options = {}) {
    this.control.beforeRequest();
    const response = await this.api.send(message, options);
    this.#unanswered = null;
    const pending = this.engine.strictPureMode ? [] : this.parser.extractToolCalls(response);
    this.#unread = pending.length ? { results: [], pending } : null;
    this.control.check();
    return response;
  }

  /**
   * Sends a message, repeating it unchanged when the model returns nothing.
   * The adapter already rolled the history back, so each resend is identical to the first request.
   * @param {string|Array} message The content to send.
   * @param {string} context The phase named in the error shown to the user.
   * @returns {Promise<string>} The model response.
   * @throws {ModelEmptyResponseError} If every attempt is empty.
   */
  async #sendUntilAnswered(message, context) {
    for (let resend = 1; ; resend += 1) {
      try {
        return await this.#send(message, { role: "user" });
      } catch (e) {
        if (!(e instanceof ModelEmptyResponseError) || resend > MAX_EMPTY_RESENDS) throw e;
        this.ui.displayError(`${context}: ${e.message} Resending the message (${resend}/${MAX_EMPTY_RESENDS}).`);
      }
    }
  }

  /**
   * Sends the initial processed input to the API. Only a confirmed safety block discards the message.
   * @param {string} processedInput The input to send to the API.
   * @returns {Promise<string>} The response from the API.
   */
  async #sendInitialRequest(processedInput) {
    try {
      return await this.#sendUntilAnswered(processedInput, "Model Error");
    } catch (e) {
      if (e instanceof ModelSafetyError) {
        this.#unanswered = null;
        this.ui.displayError(`Model Error: ${e.message}. Last message removed.`);
        return this.#send("Model Error: Response blocked by safety filters. Please rephrase.", { role: "user" });
      }
      throw e;
    }
  }

  /**
   * Handles detected repetitions by notifying the user and requesting a rephrase from the model.
   * @param {string} repetitionCheck The detected repetition string or indicator.
   * @returns {Promise<string>} The API response after reporting the repetition.
   */
  async #handleRepetition(repetitionCheck) {
    this.ui.displayChatMessage("system", `-!- Repetition detected: ${repetitionCheck}`);
    this.ui.displayError(`Repetition detected: ${repetitionCheck}`);
    return this.#send("ERR: Repetition detected. Please rephrase.", { role: "user" });
  }

  /**
   * Constructs the results payload to be sent back to the model after tool execution.
   * @param {Array} toolResults The results of the tool executions.
   * @returns {string|Array} The formatted payload for the API.
   */
  #buildResultsPayload(toolResults) {
    return toolResultsContent(toolResults);
  }

  /**
   * Sends the tool results payload to the API and handles potential model errors.
   * @param {string|Array} resultsPayload The payload containing tool execution results.
   * @returns {Promise<string>} The API response after receiving tool results.
   */
  async #sendToolResults(resultsPayload) {
    try {
      return await this.#sendUntilAnswered(resultsPayload, "Model Error during tool execution");
    } catch (e) {
      if (e instanceof ModelSafetyError) {
        this.ui.displayError(`Model Error during tool execution: ${e.message}`);
        // The results may have caused the block: keeping them would block every later message.
        this.#unread = null;
        return this.#send("Model Error during tool execution. Please rephrase.", { role: "user" });
      }
      throw e;
    }
  }
}

export default TurnProcessor;
