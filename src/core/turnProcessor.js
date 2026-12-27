import { toolResultsContent, unsentBatchNote } from "./toolResult.js";
import logger from "../shared/logger.js";
import { ModelSafetyError, ModelEmptyResponseError, UserInterruptException } from "../shared/exceptions.js";
import ApiCommunicator from "./apiCommunicator.js";
import ThoughtExtractor from "./thoughtExtractor.js";
import ToolExecutor from "./toolExecutor.js";

import TurnControl from "./turnControl.js";
import TurnLimitError from "../shared/exceptions/turnLimitError.js";

/** @import BaseAdapter from "../infrastructure/baseAdapter.js" */
/** @import ExecutionEngine from "./executionEngine.js" */
/** @import RepetitionDetector from "./repetitionDetector.js" */
/** @import SmartToolParser from "./smartParser.js" */
/** @import {Tools, Ui} from "../shared/contracts.js" */
/** @import {ToolCall} from "./smartParser.js" */
/** @import {CollectedResult} from "./toolResult.js" */

const MAX_EMPTY_RESENDS = 2;

/** Explanations for the model of why it did not receive the results of its tools. */
const INTERRUPTED = "The user interrupted the turn";
const LIMITED = "The turn reached a limit before you received these results";
const FAILED = "The request with these results failed, so you have not seen them";
const REJECTED =
  "Model Error: the provider did not accept what these tools returned, perhaps for its length or its content. " +
  "Only their status follows. Do not repeat the ones that changed something";

/** HTTP statuses that can be about the content of a request, instead of the state of the provider. */
const CONTENT_STATUSES = [400, 403, 413, 422];

/**
 * @param {Error} error - What stopped the turn.
 * @param {boolean} rejected - Whether the content may be the problem.
 * @returns {string} Explanation for the model.
 */
function reasonFor(error, rejected) {
  if (error instanceof UserInterruptException) return INTERRUPTED;
  if (error instanceof TurnLimitError) return LIMITED;
  return rejected ? REJECTED : FAILED;
}

/**
 * Tells whether the content of a request may have caused its failure. Then it cannot stay in the history,
 * because every later request would fail too.
 * @param {Error & {response?: {status?: number}}} error - Failure of the request.
 * @returns {boolean} Whether to leave the content out.
 */
function mayBlameContent(error) {
  return error instanceof ModelEmptyResponseError || CONTENT_STATUSES.includes(error.response?.status ?? 0);
}

/**
 * Orchestrates the processing of a single turn, including input handling,
 * tool execution loops, and repetition detection.
 */
class TurnProcessor {
  /** @type {(() => void)|null} Receives a notice after each answer of the model, before its tools run. */
  onAnswer = null;

  /** @type {string|null} Message of the user, until the model answers it. */
  #unanswered = null;

  /** @type {{results: Array<CollectedResult|string>, pending: ToolCall[], rejected?: boolean}|null} Last batch of calls, until the model receives its results. */
  #unread = null;

  /**
   * Initializes the TurnProcessor with necessary system components.
   * @param {BaseAdapter} assistant The assistant instance managing conversation state.
   * @param {Tools} tools The tools registry.
   * @param {SmartToolParser} parser The smart parser for tool call extraction.
   * @param {ExecutionEngine} engine The execution engine for tool calls.
   * @param {Ui} ui The terminal user interface instance.
   * @param {RepetitionDetector} repetitionDetector The detector for identifying repetitive AI responses.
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
   * @param {BaseAdapter} assistant The prepared adapter.
   */
  setAssistant(assistant) {
    this.assistant = assistant;
    this.api.assistant = assistant;
  }

  /**
   * Replaces the tools and execution mode, including those of the engine.
   * @param {Tools} tools The new tools registry.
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
      this.#keepUnsent(error);
      if (error instanceof TurnLimitError) this.ui.displayError(error.message);
      throw error;
    } finally {
      this.assistant.endContextTurn?.();
      this.control = null;
    }
  }

  /**
   * Leaves in the history what the last request carried: the message of the user, if it was interrupted and the
   * next one may continue or correct it, or what the last batch did, so that the model does not repeat or
   * assume it. After a failure, the user sends the message again.
   * The reset tool also stops the turn, but it clears the history: then no call is waiting for an answer.
   * @param {Error} error - What stopped the turn.
   */
  #keepUnsent(error) {
    if (this.#unanswered) {
      if (error instanceof UserInterruptException) this.assistant.injectMessage("user", this.#unanswered);
      return;
    }
    const last = this.assistant.getHistory?.()?.at(-1);
    if (!this.#unread || !["assistant", "model"].includes(last?.role ?? "")) return;
    const rejected = this.#unread.rejected || mayBlameContent(error);
    this.assistant.injectMessage("user", unsentBatchNote(reasonFor(error, rejected), this.#unread, rejected));
  }

  /** Cancels the pending request or the running tool, and prevents the next action. */
  cancelPendingTurn() {
    this.control?.cancel();
    this.api.cancelPendingRequest();
  }

  /**
   * Runs a turn under its shared budget.
   * @param {string} userInput The submitted input.
   */
  async #processTurn(userInput) {
    logger.info("Starting processTurn", { userInput });
    let currentResponse = await this.#sendInitialRequest(userInput);
    this.control?.check();
    if (this.engine.strictPureMode) {
      if (currentResponse.trim()) await this.ui.displayChatMessage(this.ui.model.nickname, currentResponse);
      return;
    }
    while (true) {
      this.control?.check();
      const repetitionCheck = this.repetitionDetector.addText(currentResponse);
      if (repetitionCheck !== true) {
        currentResponse = await this.#handleRepetition(repetitionCheck);
      } else {
        currentResponse = ThoughtExtractor.extract(currentResponse, this.ui);
        const toolCalls = this.parser.extractToolCalls(currentResponse);
        if (toolCalls.length === 0) break;
        this.#showRemainingText(currentResponse);
        // If the batch fails halfway, nobody knows which calls ran, and saying that none did would be worse.
        this.#unread = null;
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
    this.control?.check();
    const finalResponse = this.parser.cleanResponse(currentResponse);
    if (finalResponse.trim()) await this.ui.displayChatMessage(this.ui.model.nickname, finalResponse);
  }

  /**
   * Shows what the model writes between its calls, or after them. The text before the first one was shown already.
   * @param {string} response The response, with its calls.
   */
  #showRemainingText(response) {
    const text = this.parser.cleanResponse(response).trim();
    if (!text) return;
    this.ui.displayThought(text);
    logger.sessionLog(text);
  }

  /**
   * Applies the shared budget to every exchange, including recovery.
   * @param {string|object} message The content to send.
   * @param {object} [options] Send options.
   * @returns {Promise<string>} The model response.
   */
  async #send(message, options = {}) {
    this.control?.beforeRequest();
    const response = await this.api.send(message, options);
    this.#unanswered = null;
    const pending = this.engine.strictPureMode ? [] : this.parser.extractToolCalls(response);
    this.#unread = pending.length ? { results: [], pending } : null;
    this.onAnswer?.();
    this.control?.check();
    return response;
  }

  /**
   * Sends a message, repeating it unchanged when the model returns nothing.
   * The adapter already rolled the history back, so each resend is identical to the first request.
   * @param {string|object} message The content to send.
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
   * @param {Array<CollectedResult|string>} toolResults The results of the tool executions.
   * @returns {string|object} The formatted payload for the API.
   */
  #buildResultsPayload(toolResults) {
    return toolResultsContent(toolResults);
  }

  /**
   * Sends the tool results payload to the API and handles potential model errors.
   * @param {string|object} resultsPayload The payload containing tool execution results.
   * @returns {Promise<string>} The API response after receiving tool results.
   */
  async #sendToolResults(resultsPayload) {
    try {
      return await this.#sendUntilAnswered(resultsPayload, "Model Error during tool execution");
    } catch (e) {
      if (e instanceof ModelSafetyError) {
        this.ui.displayError(`Model Error during tool execution: ${e.message}`);
        // The results may have caused the block: keeping them would block every later message.
        const unread = { results: [], pending: [], ...this.#unread, rejected: true };
        this.#unread = unread;
        return this.#send(unsentBatchNote(REJECTED, unread, true), { role: "user" });
      }
      throw e;
    }
  }
}

export default TurnProcessor;
