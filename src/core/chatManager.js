import { isDeepStrictEqual } from "node:util";
import SmartToolParser from "./smartParser.js";
import ExecutionEngine from "./executionEngine.js";
import CommandHandler from "./commandHandler.js";
import RepetitionDetector from "./repetitionDetector.js";
import { currentSignal } from "../shared/cancellation.js";
import logger from "../shared/logger.js";
import ConfigManager from "../shared/configManager.js";
import TurnProcessor from "./turnProcessor.js";
import SshSession from "./sshSession.js";
import ChatLoop from "./chatLoop.js";
import TurnCheckpoint from "./turnCheckpoint.js";
import describeContextUsage from "./contextUsage.js";
import { prepareAssistant, replaceHistory, startWithDeadline } from "./assistantStartup.js";
import TokenUsage from "../infrastructure/tokenUsage.js";
import { UserInterruptException } from "../shared/exceptions.js";

/** @import BaseAdapter from "../infrastructure/baseAdapter.js" */
/** @import {Identity, Message, ModelIdentity, SettingsStore, Tools, Ui} from "../shared/contracts.js" */
/** @import ProviderManager from "../infrastructure/providerManager.js" */
/** @import {SavedConversation} from "./conversationStore.js" */

/**
 * Tools that act on the session.
 * @typedef {object} ToolContexts
 * @property {{setMemoryContext: (session: ChatManager) => void}} memory - Counts its tokens.
 * @property {{setContext: (assistant: BaseAdapter, session: ChatManager) => void}} system - Starts it again.
 * @property {{setIdentityContext: (model: ModelIdentity, save: (key: string, value: unknown) => void) => void}} util - Changes its name.
 */

/**
 * ChatManager orchestrates the interaction between the user, the AI assistant,
 * and the tool execution engine. It manages the conversation lifecycle,
 * configuration, and turn processing.
 */
class ChatManager {
  #exit = new AbortController();

  /** Reads what the user writes in a terminal. The other modes do not start it. */
  loop = new ChatLoop(this);

  /** Tokens of the session, which does not start again when the provider changes. */
  usage = new TokenUsage();

  /** Format of the messages. */
  renderingMode = "IRC";

  /**
   * Initializes a new instance of the ChatManager.
   * @param {object} params - The constructor parameters.
   * @param {BaseAdapter} params.assistant - The AI assistant adapter.
   * @param {Tools} params.tools - The available tools map.
   * @param {string} params.systemInstruction - The system prompt/instructions.
   * @param {boolean} [params.pureMode] - Whether tool execution is explicitly disabled.
   * @param {Ui} params.ui - The user interface handler.
   * @param {Identity} params.user - The shared user identity object.
   * @param {Required<ModelIdentity>} params.model - The shared model identity object.
   * @param {boolean} [params.instanceMode] - Whether this is a sub-instance of the agent.
   * @param {SettingsStore|null} [params.configManager] - Optional injected configuration manager.
   */
  constructor({
    assistant,
    tools,
    systemInstruction,
    pureMode = false,
    ui,
    user,
    model,
    instanceMode = false,
    configManager = null,
  }) {
    this.assistant = Object.assign(assistant, { usage: this.usage });
    this.tools = tools;
    this.systemInstruction = systemInstruction;
    this.pureMode = pureMode;
    this.ui = ui;
    this.sshSession = new SshSession();
    this.user = user;
    this.model = model;
    this.instanceMode = instanceMode;
    /** @type {Pick<ProviderManager, "getProviders"|"createAdapter">|null} */
    this.providerManager = null;
    /** @type {ToolContexts|null} */
    this.toolContexts = null;
    /** @type {(() => Promise<void>)|null} */
    this.prepareToolContexts = null;
    this._reconfiguring = false;
    this.configManager = configManager || new ConfigManager();
    const DEFAULT_CONTEXT_WINDOW_LIMIT = 0;

    this.contextWindowLimit = parseInt(
      String(this.configManager.get("context_window_limit", DEFAULT_CONTEXT_WINDOW_LIMIT)),
      10,
    );

    const shellAccess = this.configManager.get("execute_enabled", false);
    this.ui.setBashEnabled(shellAccess === "ask" ? shellAccess : shellAccess === true);

    this.parser = new SmartToolParser();
    this.engine = new ExecutionEngine(this.tools, this.parser, this.ui, { pureMode: this.pureMode });
    this.commandHandler = new CommandHandler(this, this.ui);
    this.ui.setCommandHandler(this.commandHandler);
    this.repetitionDetector = new RepetitionDetector();
    this.turnProcessor = new TurnProcessor(
      this.assistant,
      this.tools,
      this.parser,
      this.engine,
      this.ui,
      this.repetitionDetector,
    );

    this.ui.setIdentities(this.user, this.model);
    logger.setAgentNickname(this.model.nickname);
    this._applyRenderingMode(String(this.configManager.get("rendering_mode", "IRC")));
    this.immersionMode = this.configManager.get("immersion_mode", false) === true;
    if (this.assistant && this.assistant.setImmersionMode) {
      this.assistant.setImmersionMode(this.immersionMode);
    }
    this.stopRequested = false;
    /** @type {{assistant: BaseAdapter, before: Message[], after: Message[]}|null} */
    this._lastTurn = null;
    this._turnInProgress = false;
  }

  /**
   * Getter for the current model temperature, delegating to the shared model identity.
   * @returns {number} The current temperature.
   */
  get temperature() {
    return this.model.temperature;
  }

  /**
   * Signals the main loop to stop execution and exit.
   */
  requestExit() {
    this.stopRequested = true;
    this.#exit.abort(new UserInterruptException("Session closed"));
    this.sshSession.disconnect();
    this._initialization?.abort(new Error("Session startup cancelled"));
    this.turnProcessor.cancelPendingTurn();
    this.ui.close?.();
  }

  /**
   * @returns {AbortSignal} Cancellation of everything that the session runs, once it is asked to exit.
   */
  get exitSignal() {
    return this.#exit.signal;
  }

  /**
   * Switches the current AI provider, model, and temperature dynamically.
   * @param {object} params - The switch parameters object.
   * @param {string} params.providerId - The target provider ID.
   * @param {string} params.modelName - The target model name.
   * @param {number} params.temp - The target temperature.
   * @param {Record<string, unknown>} [params.configOverrides] - Candidate configuration, applied before persisting a successful switch.
   */
  async switchProvider({ providerId, modelName, temp, configOverrides = {} }) {
    this._assertReconfigurable();
    if (!modelName?.trim() || !Number.isFinite(temp)) {
      throw new Error("A model name and finite temperature are required.");
    }
    this._reconfiguring = true;
    try {
      const isNewReader = this.assistant.providerId !== providerId || Object.keys(configOverrides).length > 0;
      const model = { ...this.model, name: modelName, temperature: temp };
      const candidate = await prepareAssistant(this, { providerId, model, configOverrides });
      this._activateAssistant(candidate, model);
      if (isNewReader) this.#announceReader();
    } finally {
      this._reconfiguring = false;
    }
  }

  /**
   * Says who receives the conversation from now on. Nothing is sent until the next message, so the user can still
   * start another one, and the size tells whether it may be too long for the new model.
   */
  #announceReader() {
    const { providerId } = this.assistant;
    if (this.assistant.getHistory().every(({ role }) => role === "system")) return;
    const { input } = this.assistant.getContextUsage();
    this.ui.displayInfo(
      `${providerId} will receive the conversation so far, ~${input} tokens. /reset starts another one.`,
    );
  }

  /**
   * Rejects configuration changes while the session is busy.
   */
  _assertReconfigurable() {
    if (this._initialization || this._turnInProgress || this._reconfiguring) {
      throw new Error("Wait for the active turn or reconfiguration to finish.");
    }
  }

  /**
   * Makes a prepared adapter the active one and discards state tied to the previous one.
   * @param {BaseAdapter} assistant - Started adapter.
   * @param {Required<ModelIdentity>} model - Model settings it was started with.
   */
  _activateAssistant(assistant, model) {
    assistant.setIdentities(this.user, this.model);
    this.bindToolContexts(assistant);
    Object.assign(this.model, model);
    this.assistant = Object.assign(assistant, { usage: this.usage });
    this.turnProcessor.setAssistant(assistant);
    this._lastTurn = null;
    this.repetitionDetector.reset();
    this.engine.toolTracker.reset();
  }

  /**
   * Binds session tools to the active adapter, including sessions started in pure mode.
   * @param {BaseAdapter} [assistant] - Prepared adapter to bind.
   */
  bindToolContexts(assistant = this.assistant) {
    if (!this.toolContexts) return;
    const { memory, system, util } = this.toolContexts;
    memory.setMemoryContext(this);
    system.setContext(assistant, this);
    util.setIdentityContext(this.model, (key, value) => this.saveConfig(key, value));
  }

  /**
   * Updates the system instruction and tools registry dynamically.
   * @param {string} systemInstruction - The new system prompt.
   * @param {Tools} tools - The new tools object.
   * @param {boolean} [pureMode] - The explicit execution mode, retained when omitted.
   */
  async updateSystemContext(systemInstruction, tools, pureMode = this.pureMode) {
    this._assertReconfigurable();
    this._reconfiguring = true;
    try {
      if (!pureMode) await this.prepareToolContexts?.();
      const history = structuredClone(this.assistant.getHistory());
      try {
        this.assistant.updateSystemInstruction?.(systemInstruction);
      } catch (error) {
        this.assistant.systemInstruction = this.systemInstruction;
        replaceHistory(this.assistant, history);
        throw error;
      }
      this.systemInstruction = systemInstruction;
      this.pureMode = pureMode;
      this.tools = tools;
      this.turnProcessor.setTools(tools, pureMode);
    } finally {
      this._reconfiguring = false;
    }
  }

  /**
   * Updates the user's nickname in the shared identity, config, and assistant.
   * @param {string} newNick - The new user nickname.
   */
  updateUserNickname(newNick) {
    this.configManager.save("user_nickname", newNick);
    this.user.nickname = newNick;
    if (this.assistant && this.assistant.setIdentities) {
      this.assistant.setIdentities(this.user, this.model);
    }
  }

  /**
   * Sets a new context window truncation limit and persists it to the configuration.
   * @param {number} limit - The token limit.
   */
  setContextWindowLimit(limit) {
    this.assistant.checkContextLimit?.(limit);
    this.contextWindowLimit = limit;
    this.saveConfig("context_window_limit", limit);
  }

  /**
   * Saves a configuration value, respecting the instance mode.
   * @param {string} key - The configuration key.
   * @param {unknown} value - The value to save.
   */
  saveConfig(key, value) {
    if (this.instanceMode) {
      this.configManager.setTemporary(key, value);
      return;
    }
    this.configManager.save(key, value);
  }

  /**
   * Changes the rendering mode and remembers it for future sessions.
   * @param {string} mode - The rendering mode (e.g., 'IRC', 'FOUNTAIN').
   */
  setRenderingMode(mode) {
    this.saveConfig("rendering_mode", mode);
    this._applyRenderingMode(mode);
  }

  /**
   * Applies a rendering mode to the UI and the assistant without saving it.
   * @param {string} mode - The rendering mode.
   */
  _applyRenderingMode(mode) {
    this.renderingMode = mode;
    this.ui.setRenderingMode(mode);
    if (this.assistant && this.assistant.setRenderingMode) {
      this.assistant.setRenderingMode(mode);
    }
  }

  /**
   * Toggles the Immersion Mode (raw formatting in API payloads).
   * @param {boolean} active - True to enable, false to disable.
   */
  setImmersionMode(active) {
    this.immersionMode = active;
    this.saveConfig("immersion_mode", active);
    if (this.assistant && this.assistant.setImmersionMode) {
      this.assistant.setImmersionMode(active);
    }
  }

  /**
   * Initializes the adapter without opening terminal input or requesting another turn.
   * @returns {Promise<void>} Startup completion, or rejection on failure, cancellation or timeout.
   */
  async initializeSession() {
    if (this.stopRequested) throw new Error("Session is closed");
    if (this._turnInProgress || this._reconfiguring || this._initialization)
      throw new Error("Session initialization or a turn is in progress");
    this._initialization = new AbortController();
    try {
      this.assistant.setIdentities(this.user, this.model);
      await startWithDeadline(
        (signal) =>
          this.assistant.startChat(this.model.name, this.systemInstruction, this.model.temperature, { signal }),
        this._initialization,
      );
    } finally {
      this._initialization = null;
    }
  }

  /**
   * Runs one complete conversation turn and waits for asynchronous UI publications.
   * @param {string} input - The initial issue or message.
   * @returns {Promise<void>} Resolves after the turn and its publications finish.
   */
  async runOnce(input) {
    await this.initializeSession();
    const failures = [];
    try {
      await this.processTurn(input);
    } catch (error) {
      failures.push(error);
    }
    try {
      await this.ui.flush?.();
    } catch (error) {
      failures.push(error);
    }
    if (failures.length === 1) throw failures[0];
    if (failures.length > 1) throw new AggregateError(failures, "Turn and UI publication failed");
  }

  /**
   * Starts the main chat loop and initializes memory/system contexts.
   * @param {string|null} [initialInput] - Optional initial message to process.
   * @param {SavedConversation} [saved] - Conversation to go on with.
   * @returns {Promise<void>}
   */
  async run(initialInput = null, saved = undefined) {
    await this.loop.run(initialInput, saved);
  }

  /**
   * Processes a single turn of conversation.
   * @param {string} userInput - The input provided by the user.
   * @returns {Promise<unknown>} The result of the turn processing.
   */
  async processTurn(userInput) {
    if (!userInput?.trim()) return undefined;
    // A command that was stopped, maybe to exit, must not ask the model about its result.
    (currentSignal() ?? this.exitSignal).throwIfAborted();
    if (this._turnInProgress) throw new Error("A turn is already active.");
    if (this._initialization || this._reconfiguring) throw new Error("Session reconfiguration is in progress.");
    const { assistant } = this;
    const before = structuredClone(assistant.getHistory());
    /** Lets /rewrite replace this turn. */
    const track = () => {
      this._lastTurn = { assistant, before, after: structuredClone(assistant.getHistory()) };
    };
    this._turnInProgress = true;
    this.usage.startTurn();
    try {
      const result = await this.turnProcessor.process(userInput);
      track();
      return result;
    } catch (error) {
      // The message of an interrupted turn stays in the history, and so does what a failed one had done.
      if (error instanceof UserInterruptException || !isDeepStrictEqual(before, assistant.getHistory())) track();
      throw error;
    } finally {
      this._turnInProgress = false;
    }
  }

  /**
   * Replaces the last tracked turn, including tool exchanges, restoring history on failure. If the user
   * interrupts the replacement, it stays in the history like any other interrupted turn.
   * Tool side effects outside conversation history are not reverted.
   * @param {string} userInput - The replacement user message.
   * @returns {Promise<boolean>} Whether a tracked turn was rewritten successfully.
   */
  async rewriteLastTurn(userInput) {
    if (!userInput?.trim()) {
      this.ui.displayError("Usage: /rewrite <message> (or /r <message>).");
      return false;
    }
    if (this._initialization || this._reconfiguring || this._turnInProgress) {
      this.ui.displayError("Wait for the active turn to finish before rewriting.");
      return false;
    }
    const previous = this._lastTurn;
    if (
      !previous ||
      previous.assistant !== this.assistant ||
      !isDeepStrictEqual(previous.after, this.assistant.getHistory())
    ) {
      this.ui.displayError("No unchanged tracked turn to rewrite. Send a new message first.");
      return false;
    }

    const checkpoint = new TurnCheckpoint(this.assistant, this.repetitionDetector, this.engine.toolTracker);
    try {
      replaceHistory(this.assistant, structuredClone(previous.before));
      this.repetitionDetector.reset();
      await this.processTurn(userInput);
      return true;
    } catch (error) {
      if (!(error instanceof UserInterruptException)) {
        checkpoint.restore();
        this._lastTurn = previous;
      }
      throw error;
    }
  }

  /**
   * Estimates current token usage relative to the context window limit.
   * @returns {string} A formatted string showing current/limit and percentage.
   */
  getTokenCount() {
    return describeContextUsage(this.assistant, this.systemInstruction, this.contextWindowLimit);
  }
}

export default ChatManager;
