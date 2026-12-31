import { setTimeout as delay } from "node:timers/promises";
import { randomUUID } from "node:crypto";
import { providerContent } from "./contentBlocks.js";
import IRCFormat from "../formats/ircFormat.js";
import FountainFormat from "../formats/fountainFormat.js";
import { currentSignal } from "../shared/cancellation.js";
import logger from "../shared/logger.js";
import IRCFormatter from "../utils/ircFormatter.js";
import RequestBudget from "../utils/requestBudget.js";
import { contextSettings, estimateContextTokens, PROTOCOL_TOKENS } from "./contextBudget.js";
import { isTooLong, sizeThatFits } from "./contextOverflow.js";
import planContext from "./contextPlan.js";
import TokenUsage from "./tokenUsage.js";
import { MissingCredentialError } from "../shared/exceptions.js";

/** @import {AdapterOptions, Identity, Message, ModelIdentity} from "../shared/contracts.js" */

const PROBE_TIMEOUT_MS = 15000;
/** Shorter versions of a request that are sent before giving up. One is enough if the provider says its limit. */
const MAX_SHORTER_REQUESTS = 5;
/** Requests per minute until the user sets a limit. It fits in most free plans. */
export const DEFAULT_RPM = 15;
/** Rejections that retrying cannot fix: invalid, forbidden, missing, unsupported or retired models. */
const UNAVAILABLE_STATUSES = new Set([400, 403, 404, 405, 410, 422]);

/**
 * Base class for AI adapters. This class is abstract and cannot be instantiated directly.
 */
export default class BaseAdapter {
  systemInstructionInHistory = false;

  supportsImageParts = false;

  /** Whether the provider can send the response while the model writes it. */
  supportsStreaming = false;

  /** Longest wait for a list of models. The one of a response, ten minutes, would look like a frozen application. */
  catalogTimeoutMs = 15000;

  /** Requests per minute if the user did not set a limit. */
  defaultRpm = DEFAULT_RPM;

  /** @type {string[]} Descriptions of credentials this provider needs but does not have; set by subclasses. */
  missingCredentials = [];

  /** Provider that it connects to, such as GROQ. */
  providerId = "";

  /** Name of the provider in the messages. */
  label = "";

  /** @type {string[]} Models that are offered when the list of the provider is not available. */
  fallbackModels = [];

  /** @type {string|null|undefined} System prompt. */
  systemInstruction = null;

  /** @type {number|undefined} */
  temperature;

  /** Model that answers. */
  currentModel = "";

  /** @type {object|null} Last request, without credentials, for /save-payload. */
  lastPayload = null;

  /** HTTP client, which each provider creates. */
  client = /** @type {import("axios").AxiosInstance} */ (/** @type {unknown} */ (undefined));

  /** @type {import("../utils/retryHandler.js").default|undefined} */
  retryHandler;

  /** Tokens that the provider counts. A session uses the same counter with every provider. */
  usage = new TokenUsage();

  /**
   * @param {AdapterOptions} config - What it receives from the session.
   * @throws {Error} If instantiated directly.
   */
  constructor({ ui, configManager, userNickname = "user", agentNickname = "assistant" }) {
    if (this.constructor === BaseAdapter) {
      throw new Error("BaseAdapter is an abstract class and cannot be instantiated directly.");
    }
    this.ui = ui;
    this.configManager = configManager;
    this.user = { nickname: userNickname };
    this.model = { nickname: agentNickname };
    this.ircFormatter = new IRCFormat();
    this.fountainFormatter = new FountainFormat();
    this.renderingMode = "IRC";
    this.immersionMode = false;
    this.lastRequestTime = 0;
  }

  /**
   * Rejects locally, before any request, when a required credential is absent.
   * @throws {MissingCredentialError} When credentials are missing.
   */
  assertCredentials() {
    if (this.missingCredentials.length) throw new MissingCredentialError(this.missingCredentials);
  }

  /** @returns {boolean} Whether the terminal can show the response while it arrives. */
  get canStream() {
    return (
      this.supportsStreaming &&
      this.configManager.get("streaming_enabled", true) === true &&
      typeof this.ui?.previewResponse === "function" &&
      this.ui.streaming !== false
    );
  }

  /**
   * Injects the shared user and model identity objects.
   * @param {Identity} user The user identity object.
   * @param {ModelIdentity} model The model identity object.
   */
  setIdentities(user, model) {
    this.user = user;
    this.model = model;
  }

  /**
   * Replaces the prompt without restarting the model or clearing conversation messages.
   * Adapters that store the prompt in history opt in with systemInstructionInHistory.
   * @param {string|null|undefined} systemInstruction - The replacement system prompt, or empty to remove it.
   */
  updateSystemInstruction(systemInstruction) {
    this.systemInstruction = systemInstruction;
    if (!this.systemInstructionInHistory) return;
    const history = this.getHistory();
    if (history[0]?.role === "system") {
      if (systemInstruction) history[0].content = systemInstruction;
      else history.shift();
    } else if (systemInstruction) {
      history.unshift({ role: "system", content: systemInstruction });
    }
  }

  /**
   * @returns {number} Requests per minute, which can be Infinity.
   */
  getRpmLimit() {
    const configured = this.configManager.get("rpm_limit", null);
    return configured === null ? this.defaultRpm : Math.max(1, parseInt(String(configured), 10) || 1);
  }

  /**
   * Ensures the request rate does not exceed the defined RPM limit.
   * @param {AbortSignal} [signal] - Cancels the rate-limit wait.
   * @returns {Promise<void>}
   */
  async _applyRateLimit(signal) {
    signal?.throwIfAborted();
    const rpmLimit = this.getRpmLimit();
    const minInterval = 60000 / rpmLimit;
    const now = Date.now();
    const elapsed = now - this.lastRequestTime;

    if (elapsed < minInterval) {
      const waitTime = minInterval - elapsed;
      logger.debug(`[${this.constructor.name}] Rate Limit: Waiting ${waitTime / 1000}s to maintain ${rpmLimit} RPM`);
      await delay(waitTime, undefined, { signal });
    }
    this.lastRequestTime = Date.now();
  }

  /**
   * Formats text for the API payload based on the current Immersion Mode.
   * @param {string} role - The role of the sender ('user' or 'model'/'assistant').
   * @param {string|object} text - The raw content.
   * @param {string|null} [timestamp] - Optional timestamp.
   * @returns {string|object} The formatted content.
   */
  formatTextForPayload(role, text, timestamp = null) {
    let projected = providerContent(text, this.constructor.name, this.supportsImageParts);
    if (Array.isArray(projected)) {
      return projected.map((block) =>
        block.type === "text"
          ? { ...block, text: this.formatTextForPayload(role, block.text ?? "", timestamp) }
          : block,
      );
    }
    if (role === "assistant" || role === "model" || role === this.model.nickname) {
      projected = this.normalizeResponseText(projected);
    }
    if (!this.immersionMode || this.renderingMode === "CLEAN") {
      return projected;
    }

    let normalizedRole = role;
    if (role === "assistant" || role === "model") normalizedRole = "model";
    else if (role === "server") normalizedRole = "system";

    let nickname;
    if (normalizedRole === "user") {
      nickname = this.user.nickname;
    } else if (normalizedRole === "system") {
      nickname = "system";
    } else {
      nickname = this.model.nickname;
    }

    if (this.renderingMode === "IRC") {
      return this.ircFormatter.formatMessage(nickname, projected, timestamp);
    }
    if (this.renderingMode === "FOUNTAIN") {
      return this.fountainFormatter.formatMessage(nickname, projected);
    }

    return projected;
  }

  /**
   * Keeps IRC headers out of stored/generated bodies while preserving immersion.
   * @param {string} text - Provider reply before storage and display.
   * @returns {string} Reply with any echoed leading self headers removed.
   */
  normalizeResponseText(text) {
    if (!this.immersionMode || this.renderingMode !== "IRC") return text;
    return IRCFormatter.stripReplyHeaders(text, this.model.nickname);
  }

  /**
   * Sets the rendering mode for the adapter.
   * @param {string} mode - The rendering mode ('IRC', 'FOUNTAIN', 'CLEAN').
   */
  setRenderingMode(mode) {
    this.renderingMode = mode;
  }

  /**
   * Enables or disables the Immersion Mode (raw formatting in payloads).
   * @param {boolean} active - True to enable, false to disable.
   */
  setImmersionMode(active) {
    this.immersionMode = active;
  }

  /**
   * Retrieves the specific character-to-token heuristic for the model.
   * Subclasses can override this to match their specific tokenizers.
   * @returns {number} The characters per token.
   */
  getCharsPerToken() {
    return 3.5; // Default heuristic for OpenAI/Gemini/Llama3
  }

  /**
   * Retrieves the reserved token space for the model's output (max_tokens).
   * Subclasses can override this to enforce their specific limits.
   * @returns {number} The number of tokens to reserve for the response.
   */
  getMaxOutputTokens() {
    return this._outputLimit(4096);
  }

  /**
   * @param {number} usual - Limit of the provider or of the model.
   * @returns {number} Tokens to think and answer: the ones of `/budget`, or the usual ones.
   */
  _outputLimit(usual) {
    return contextSettings(0, this.configManager.get("max_tokens", null) ?? usual, this.getCharsPerToken()).output;
  }

  /** @returns {number} Output limit that is requested. Some providers reserve less than that in the context. */
  getOutputBudget() {
    return this.getMaxOutputTokens();
  }

  /** @type {string|null} */
  #contextTurn = null;

  /** Whether a request has not ended. */
  #sending = false;

  #contextNotices = new Set();

  /** @type {{complete: Message[], sent: number}|null} Whole conversation, while a request carries less messages. */
  #omitted = null;

  /** @type {import("./contextOverflow.js").RequestSize|null} What the model accepts, once it has rejected a request. */
  #learned = null;

  /** What the user already knows about that limit: nothing, that texts are shortened, or that messages are missing. */
  #noticed = 0;

  /** Marks one user turn, including its tool exchanges and recovery requests. */
  beginContextTurn() {
    if (this.#contextTurn) throw new Error("A context turn is already active");
    this.#contextTurn = randomUUID();
    this.#contextNotices.clear();
  }

  /** Finishes turn grouping without deleting its history identifiers. */
  endContextTurn() {
    this.#contextTurn = null;
    this.#contextNotices.clear();
  }

  /**
   * Reports each context condition once per active turn and budget setting.
   * Tool exchanges and transport retries share the same notice allowance.
   * @param {string} condition - Notice category and budget settings.
   * @param {string} message - User-facing diagnostic.
   */
  _reportContext(condition, message) {
    if (this.#contextTurn && this.#contextNotices.has(condition)) return;
    if (this.#contextTurn) this.#contextNotices.add(condition);
    this.ui?.displayInfo?.(message);
  }

  /**
   * Puts in the active turn the last message and everything that nobody had answered before it, such as the output
   * of a command of the user or a note about tools that were stopped. The model needs them to answer, so they are
   * not removed with the oldest messages.
   */
  _tagContextEntries() {
    if (!this.#contextTurn) return;
    const messages = this.getHistory();
    const earlier = messages.slice(0, -1);
    const hasTurns = earlier.some(({ contextTurn }) => contextTurn);
    // An imported conversation has no turns: only what follows its last answer is new.
    const last = earlier.findLastIndex(({ role, contextTurn }) => (hasTurns ? contextTurn : role !== "user"));
    messages.slice(last + 1).forEach((message) => Object.assign(message, { contextTurn: this.#contextTurn }));
  }

  /** @returns {number} Longest answer that leaves room for the conversation in a small model, or Infinity. */
  get answerLimit() {
    return this.#learned?.answer ?? Infinity;
  }

  /**
   * Reads and validates the common context settings, with what the provider has shown that it accepts.
   * @returns {{limit: number, output: number, charsPerToken: number, isLearned: boolean}} Policy.
   */
  _contextSettings() {
    const chosen = contextSettings(
      this.configManager.get("context_window_limit", 0),
      this.getMaxOutputTokens(),
      this.getCharsPerToken(),
    );
    if (!this.#learned) return { ...chosen, isLearned: false };
    const output = Math.min(chosen.output, this.answerLimit);
    const learned = this.#learned.input + output + PROTOCOL_TOKENS;
    const isLearned = !chosen.limit || learned < chosen.limit;
    return { ...chosen, limit: isLearned ? learned : chosen.limit, output, isLearned };
  }

  /**
   * Checks a proposed setting before it is persisted or history is modified.
   * @param {number} limit - Proposed local context limit.
   */
  checkContextLimit(limit) {
    const settings = contextSettings(limit, this.getMaxOutputTokens(), this.getCharsPerToken());
    planContext(this.getHistory(), settings, this.systemInstruction);
  }

  /**
   * Leaves out of the next request what does not fit in the limit. The conversation has all of it again as soon as
   * the request ends, for a higher limit or for another model.
   */
  _enforceContextLimit() {
    this._tagContextEntries();
    const settings = this._contextSettings();
    const history = this.getHistory();
    const plan = planContext(history, settings, this.systemInstruction);
    if (!plan.removed && !plan.isShortened) return;
    this.#omitted = { complete: history.slice(), sent: plan.messages.length };
    history.splice(0, history.length, ...plan.messages);
    this.#reportOmission(settings, plan);
  }

  /** Puts back in the conversation what the request did not carry, before what the model has answered. */
  #restoreOmitted() {
    if (!this.#omitted) return;
    const { complete, sent } = this.#omitted;
    this.getHistory().splice(0, sent, ...complete);
    this.#omitted = null;
  }

  /**
   * Says what the model does not receive. If the limit was learned, nobody chose it: it is enough to say it once.
   * @param {{limit: number, output: number, isLearned: boolean}} settings - Policy of the request.
   * @param {{removed: number, isShortened: boolean}} plan - What the request does not carry.
   */
  #reportOmission({ limit, output, isLearned }, { removed, isShortened }) {
    const how = [removed && `without the ${removed} oldest messages`, isShortened && "with some long texts shortened"];
    const received = `${how.filter(Boolean).join(" and ")}. Nothing is erased.`;
    if (!isLearned) {
      const notice = `Limit of ${limit} tokens: the model receives the conversation ${received}`;
      this._reportContext(`trim:${limit}:${output}`, notice);
      return;
    }
    const loss = removed ? 2 : 1;
    if (loss <= this.#noticed) return;
    this.#noticed = loss;
    this.ui?.displayInfo?.(
      `The whole conversation does not fit in ${this.currentModel}, which receives it ${received}`,
    );
  }

  /**
   * Applies the same estimator to the actual request, including extra fields.
   * @param {Record<string, unknown>} payload - Complete provider payload.
   */
  _validateContextPayload(payload) {
    const settings = this._contextSettings();
    if (!settings.limit) return;
    if ("max_tokens" in payload)
      Object.assign(payload, { max_tokens: Math.min(Number(payload.max_tokens), this.answerLimit) });
    const { messages, contents, ...extra } = payload;
    // Include physical system fields and schemas in the soft minimum, never slice them.
    const key = messages ? "messages" : "contents";
    const original = /** @type {Message[]} */ (messages || contents || []);
    const plan = planContext(original, settings, "", extra);
    Object.assign(payload, { [key]: plan.messages });
    if (plan.removed || plan.isShortened) this.#reportOmission(settings, plan);
    const total =
      estimateContextTokens(plan.messages, "", settings.charsPerToken, extra) + settings.output + PROTOCOL_TOKENS;
    // If the limit is the one of the provider, it will say whether that is too long.
    if (total > settings.limit && !settings.isLearned) {
      this._reportContext(
        `minimum:${settings.limit}:${settings.output}`,
        `Limit of ${settings.limit} tokens: the shortest request takes ~${total}, with the instructions and the room for the answer. It is sent anyway.`,
      );
    }
  }

  /**
   * Estimates what the model receives now, with the same normalization and reserve as request preparation.
   * @returns {{input: number, output: number, overhead: number, limit: number, isLearned: boolean}}
   */
  getContextUsage() {
    const settings = this._contextSettings();
    const { messages } = planContext(this.getHistory(), settings, this.systemInstruction);
    return {
      input: estimateContextTokens(messages, this.systemInstruction, settings.charsPerToken),
      output: settings.output,
      overhead: PROTOCOL_TOKENS,
      limit: settings.limit,
      isLearned: settings.isLearned,
    };
  }

  /**
   * Sends a request with atomic history rollback and coherent turn identifiers.
   * @param {string|object} message - The content to send.
   * @param {string} [role] - Sender role.
   * @param {{signal?: AbortSignal}} [options] - Provider options, including cancellation.
   * @returns {Promise<string>} Model response.
   */
  async sendMessage(message, role = "user", options = {}) {
    this.assertCredentials();
    if (this.#sending) throw new Error("A context request is already active");
    const history = this.getHistory();
    const before = structuredClone(history);
    const budget = new RequestBudget(this.retryHandler?.maxElapsedMs ?? 600000, options.signal, this.retryHandler?.now);
    const ownsTurn = !this.#contextTurn;
    if (ownsTurn) this.beginContextTurn();
    this.#sending = true;
    try {
      const response = await this.#sendWhatFits(
        () => this._sendMessage(message, role, { ...options, signal: budget.signal, budget }),
        before,
      );
      budget.remaining();
      this.#restoreOmitted();
      this._tagContextEntries();
      return response;
    } catch (error) {
      this.#omitted = null;
      const current = this.getHistory();
      current.splice(0, current.length, ...before);
      budget.signal.throwIfAborted();
      throw error;
    } finally {
      budget.close();
      this.#sending = false;
      if (ownsTurn) this.endContextTurn();
    }
  }

  /**
   * Sends a message and, while the provider says that the request is too long, sends it again with less of the
   * conversation.
   * @param {() => Promise<string>} send - Adds the message to the history and sends everything.
   * @param {Message[]} before - History without the message.
   * @returns {Promise<string>} Model response.
   */
  async #sendWhatFits(send, before) {
    const known = this.#learned;
    let rejected = { input: Infinity, answer: Infinity };
    for (let shorter = 0; ; shorter += 1) {
      try {
        return await send();
      } catch (error) {
        if (!isTooLong(error)) throw error;
        const size = this._lastRequestSize();
        const isShorter = size.input < rejected.input || size.answer < rejected.answer;
        if (shorter === MAX_SHORTER_REQUESTS || !isShorter) {
          // The length was not the problem, or nothing else can be left out.
          this.#learned = known;
          throw error;
        }
        rejected = size;
        const { input, answer } = sizeThatFits(error.message, size);
        this.#learned = {
          input: Math.floor(input),
          answer: answer < size.answer ? Math.floor(answer) : this.answerLimit,
        };
        this.#omitted = null;
        const history = this.getHistory();
        history.splice(0, history.length, ...structuredClone(before));
      }
    }
  }

  /** @returns {import("./contextOverflow.js").RequestSize} Size of the last request, as it was sent. */
  _lastRequestSize() {
    const { output, charsPerToken } = this._contextSettings();
    const { messages, contents, max_tokens: answer = output, ...extra } = Object(this.lastPayload);
    return { input: estimateContextTokens(messages ?? contents ?? [], "", charsPerToken, extra), answer };
  }

  /**
   * Provider implementation, called by the common history transaction.
   * @param {string|object} _message - Content.
   * @param {string} [_role] - Sender role.
   * @param {object} [_options] - Provider options.
   * @returns {Promise<string>} Model response.
   */
  async _sendMessage(_message, _role = "user", _options = {}) {
    throw new Error("Method 'sendMessage()' must be implemented.");
  }

  /**
   * Initializes or updates the chat session parameters.
   * @param {string} _modelName - The name of the model to use.
   * @param {string} _systemInstruction - The system prompt/preamble.
   * @param {number} [_temperature] - The sampling temperature.
   * @param {object} [_options] - Optional startup cancellation.
   * @param {AbortSignal} [_options.signal] - Cancels initialization.
   * @returns {void|Promise<void>} Initialization completion.
   * @throws {Error} If the method is not implemented by the subclass.
   */
  startChat(_modelName, _systemInstruction, _temperature = 0.7, _options = {}) {
    throw new Error("Method 'startChat()' must be implemented.");
  }

  /**
   * Normalizes and injects a message into the chat history.
   * @param {string} _role - The role of the message sender.
   * @param {string|object} _content - The content of the message.
   * @param {string|null} [_timestamp] - The timestamp of the message.
   * @throws {Error} If the method is not implemented by the subclass.
   */
  injectMessage(_role, _content, _timestamp = null) {
    throw new Error("Method 'injectMessage()' must be implemented.");
  }

  /**
   * Goes on with a conversation that may have started with another provider.
   * @param {Message[]} messages - Conversation, from neutralConversation().
   */
  continueConversation(messages) {
    messages.forEach(({ role, content = "", timestamp, contextTurn }) => {
      this.injectMessage(role, content, timestamp);
      // Some providers join consecutive messages of one role: they go with the answer to the last one.
      if (contextTurn) Object.assign(this.getHistory().at(-1) ?? {}, { contextTurn });
    });
  }

  /**
   * Removes the last message from the chat history.
   * @throws {Error} If the method is not implemented by the subclass.
   */
  popLastMessage() {
    throw new Error("Method 'popLastMessage()' must be implemented.");
  }

  /**
   * Retrieves the current chat history. Subclasses should return an Array.
   * @abstract
   * @returns {Message[]} The conversation messages, including the system entry when used.
   * @throws {Error} If the method is not implemented by the subclass.
   */
  getHistory() {
    throw new Error("Method 'getHistory()' must be implemented.");
  }

  /**
   * Starts the conversation again, with the same system prompt.
   * @param {Message[]|null} [_history] - Conversation that replaces the current one.
   * @returns {void}
   * @throws {Error} If the method is not implemented by the subclass.
   */
  hardReset(_history) {
    throw new Error("Method 'hardReset()' must be implemented.");
  }

  /**
   * Lists the models of the provider or, if its list is not available, the ones that Paser Mini knows. It says so,
   * because they may be out of date.
   * @returns {Promise<string[]>} Model identifiers.
   * @throws {unknown} The interruption of the user.
   */
  async getAvailableModels() {
    try {
      this.assertCredentials();
      return await this._fetchModels();
    } catch (error) {
      currentSignal()?.throwIfAborted();
      logger.error(`[${this.constructor.name}] Error fetching models: ${error.message}`);
      const reason = `Could not fetch the list of ${this.label} models: ${error.message}`.replace(/\.?$/, ".");
      const known = this.fallbackModels.length ? " Showing the ones that Paser Mini knows." : "";
      this.ui?.displayInfo?.(`${reason}${known}`);
      return [...this.fallbackModels];
    }
  }

  /** @returns {{timeout: number, signal?: AbortSignal}} When to stop waiting for a list of models. */
  get catalogOptions() {
    return { timeout: this.catalogTimeoutMs, signal: currentSignal() };
  }

  /**
   * Asks the provider for its models.
   * @returns {Promise<string[]>} Model identifiers.
   * @throws {Error} If the request fails, or the subclass does not implement it.
   */
  async _fetchModels() {
    throw new Error("Method '_fetchModels()' must be implemented.");
  }

  /**
   * Checks whether the account can ever use a model. Quota, overload, timeouts and
   * credential failures say nothing permanent about the model, so it stays available.
   * @param {string} modelName - The name of the model to check.
   * @returns {Promise<boolean>} False only when the provider rejects the model itself.
   */
  async checkAvailability(modelName) {
    this.assertCredentials();
    try {
      await this._probeModel(modelName, { timeout: PROBE_TIMEOUT_MS, signal: currentSignal() });
      return true;
    } catch (error) {
      currentSignal()?.throwIfAborted();
      const status = error.response?.status;
      const available = !UNAVAILABLE_STATUSES.has(status);
      logger.warn(
        `[${this.constructor.name}] ${modelName} is ${available ? "assumed available" : "unavailable"} (HTTP ${status || "none"}): ${error.message}`,
      );
      return available;
    }
  }

  /**
   * Sends the smallest generation request; providers with another wire format override it.
   * @param {string} modelName - The model to probe.
   * @param {object} options - Transport options.
   * @returns {Promise<void>} Completion; rejects with the transport error.
   */
  async _probeModel(modelName, options) {
    await this.client.post(
      "/chat/completions",
      {
        model: modelName,
        messages: [{ role: "user", content: "hi" }],
        max_tokens: 1,
      },
      options,
    );
  }
}
