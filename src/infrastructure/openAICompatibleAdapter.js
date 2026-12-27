import axios from "axios";
import BaseAdapter from "./baseAdapter.js";
import { normalizeApiError, readErrorBody, requestChatText } from "./compatibleChat.js";
import { joinConsecutiveRoles, normalizeContent, normalizeRole } from "./historyNormalizer.js";
import { currentSignal } from "../shared/cancellation.js";
import { environmentVariable } from "../shared/environment.js";
import { ApiError } from "../shared/exceptions.js";
import logger from "../shared/logger.js";
import IRCFormatter from "../utils/ircFormatter.js";
import RetryHandler from "../utils/retryHandler.js";

/** @import {AdapterOptions, Message} from "../shared/contracts.js" */
/** @typedef {{role: string, content: string|object[]}} WireMessage */
/** @import {TransportError} from "../shared/exceptions/apiError.js" */

const DEFAULT_TEMPERATURE = 0.7;
const REQUEST_TIMEOUT_MS = 10 * 60 * 1000;

/**
 * Shared adapter for providers implementing the OpenAI chat-completions protocol.
 * Subclasses declare their connection and override only what differs on the wire.
 * History rollback and the total deadline belong to BaseAdapter.sendMessage.
 */
export default class OpenAICompatibleAdapter extends BaseAdapter {
  systemInstructionInHistory = true;

  supportsStreaming = true;

  /** Whether a streamed response only counts its tokens if the request asks for it, and the server accepts that. */
  asksForUsage = false;

  /**
   * @param {AdapterOptions} session - What it receives from the session.
   * @param {object} provider - Connection declared by the subclass.
   * @param {string} provider.label - Provider name shown in messages.
   * @param {string} provider.baseURL - API root.
   * @param {string} provider.defaultModel - Model used until startChat selects another.
   * @param {string} [provider.apiKey] - Bearer credential, already validated by the caller and never required.
   * @param {string} [provider.apiKeyEnv] - Environment variable holding the Bearer credential, which is required.
   * @param {object} [provider.headers] - Additional HTTP headers.
   * @param {string[]} [provider.fallbackModels] - Models offered when the catalog is unavailable.
   */
  constructor(session, { label, baseURL, defaultModel, apiKey, apiKeyEnv, headers = {}, fallbackModels = [] }) {
    super(session);
    this.label = label;
    this.apiKey = apiKeyEnv ? environmentVariable(apiKeyEnv) : apiKey;
    if (apiKeyEnv && !this.apiKey) this.missingCredentials = [apiKeyEnv];
    this.currentModel = defaultModel;
    this.fallbackModels = fallbackModels;
    /** @type {Message[]} */
    this.history = [];
    this.lastPayload = null;
    this.temperature = DEFAULT_TEMPERATURE;
    this.client = axios.create({
      baseURL,
      timeout: REQUEST_TIMEOUT_MS,
      headers: {
        ...(this.apiKey ? { Authorization: `Bearer ${this.apiKey}` } : {}),
        "Content-Type": "application/json",
        ...headers,
      },
    });
    this.retryHandler = new RetryHandler();
    // Some providers answer HTTP 200 without content while a model is degraded.
    this.recoverableErrors = [`Empty response from ${label}`];
  }

  /**
   * Configures the chat session.
   * @param {string} modelName - Model identifier.
   * @param {string} systemInstruction - System prompt.
   * @param {number} [temperature] - Sampling temperature.
   * @param {object} [_options] - Startup options used by providers with remote metadata.
   * @returns {void|Promise<void>} Completion when a provider starts asynchronously.
   */
  startChat(modelName, systemInstruction, temperature = DEFAULT_TEMPERATURE, _options = {}) {
    this.currentModel = modelName || this.currentModel;
    this.temperature = temperature;
    this.updateSystemInstruction(systemInstruction);
  }

  /**
   * Performs one exchange, retrying transient failures within the shared budget.
   * @param {string|object} message - Raw input.
   * @param {string} [role] - Sender role.
   * @param {object} [options] - Shared request budget and cancellation.
   * @param {AbortSignal} [options.signal] - Cancels requests and waits.
   * @param {import("../utils/requestBudget.js").default} [options.budget] - Request deadline.
   * @returns {Promise<string>} Assistant text.
   */
  async _sendMessage(message, role = "user", { signal, budget } = {}) {
    this.injectMessage(role, message);
    this._enforceContextLimit();
    const payload = this._buildPayload();
    payload.messages = joinConsecutiveRoles(/** @type {WireMessage[]} */ (payload.messages));
    this._validateContextPayload(payload);
    this.lastPayload = payload;
    await this._applyRateLimit(signal);
    return this.retryHandler.execute(() => this.#attempt(payload, signal), {
      signal,
      budget,
      recoverableErrors: this.recoverableErrors,
      /**
       * Reports one retry without logging conversation contents.
       * @param {number} attempt - Attempt number.
       * @param {Error} error - Failure.
       * @param {string} delay - Human-readable wait.
       */
      onRetry: (attempt, error, delay) => {
        const progress = `${attempt}/${this.retryHandler.maxRetries}`;
        logger.warn(`[${this.constructor.name}] Retrying in ${delay} (${progress}): ${error.message}`);
        this.ui?.displayInfo?.(`Retrying ${this.label} in ${delay}... (${progress}) | Error: ${error.message}`);
      },
    });
  }

  /**
   * Sends the payload once and records a usable reply.
   * @param {Record<string, unknown>} payload - Wire payload.
   * @param {AbortSignal} [signal] - Request cancellation.
   * @returns {Promise<string>} Assistant text.
   */
  async #attempt(payload, signal) {
    try {
      const reply = await requestChatText(this, payload, { signal });
      const text = this.normalizeResponseText(reply.text);
      if (reply.cut) this.#reportCut(text, Number(payload.max_tokens));
      if (!text) throw new Error(`Empty response from ${this.label}`);
      this.injectMessage("assistant", text);
      return text;
    } catch (error) {
      if (error instanceof ApiError) throw error;
      await readErrorBody(error, signal);
      signal?.throwIfAborted();
      throw this._handleApiError(error);
    }
  }

  /**
   * Reports a reply cut by the output limit, which otherwise looks complete.
   * @param {string} text - Visible reply.
   * @param {number} limit - Output limit sent with the request.
   * @throws {ApiError} If nothing visible was left. Repeating the same request would fail again, so it is not retried.
   */
  #reportCut(text, limit) {
    const cause = `${this.label} reached the output limit of ${limit} tokens`;
    const advice = "Lower /think if the model uses it, or raise max_tokens in .paser-mini/config/config.json.";
    if (!text) throw new ApiError(`${cause} before answering, probably while thinking. ${advice}`);
    this.ui?.displayError?.(`${cause} and the response is cut. ${advice}`);
  }

  /** Remembers that the server rejects a request that asks for the count of tokens. */
  stopAskingForUsage() {
    this.asksForUsage = false;
  }

  /**
   * Projects the session onto the wire format.
   * @returns {Record<string, unknown>} Chat-completions payload without the stream flag.
   */
  _buildPayload() {
    return {
      model: this.currentModel,
      messages: this.getHistory().map(({ role, content, timestamp }) => ({
        role,
        content: this.formatTextForPayload(role, content ?? "", timestamp),
      })),
      temperature: this.temperature,
      max_tokens: this.getMaxOutputTokens(),
      ...this.getPayloadExtras(),
    };
  }

  /**
   * Hook for provider-specific payload fields.
   * @returns {object} Additional top-level fields.
   */
  getPayloadExtras() {
    return {};
  }

  /**
   * Hook for provider-specific error bodies.
   * @param {TransportError} error - Transport or response failure.
   * @returns {Error} Public API error.
   */
  _handleApiError(error) {
    return normalizeApiError(error);
  }

  /**
   * Appends raw content, including media blocks, to the history.
   * @param {string} role - Sender identity or API role.
   * @param {string|object} content - Raw content.
   * @param {string|null} [timestamp] - Optional timestamp.
   */
  injectMessage(role, content, timestamp = null) {
    const apiRole = normalizeRole(role, this.user.nickname, this.model.nickname);
    this.history.push({
      role: apiRole,
      content: normalizeContent(content, apiRole, this.immersionMode && this.renderingMode === "IRC"),
      timestamp: timestamp || IRCFormatter.getTimestamp(),
    });
  }

  /** Removes the most recent message. */
  popLastMessage() {
    this.history.pop();
  }

  /**
   * Resets history with one leading system message and without mutating the replacement.
   * @param {Message[]|null} [historyOverride] - Replacement conversation.
   */
  hardReset(historyOverride = null) {
    this.history = structuredClone(historyOverride || []);
    this.updateSystemInstruction(this.systemInstruction);
    logger.info(`[${this.constructor.name}] History hard reset`);
  }

  /**
   * @returns {Message[]} The mutable conversation history.
   */
  getHistory() {
    return this.history;
  }

  /**
   * Lists models, falling back to the bundled names when the catalog is unavailable.
   * @returns {Promise<string[]>} Model identifiers.
   */
  async getAvailableModels() {
    try {
      this.assertCredentials();
      return await this._fetchModels();
    } catch (error) {
      currentSignal()?.throwIfAborted();
      logger.error(`[${this.constructor.name}] Error fetching models: ${error.message}`);
      this.ui?.displayInfo?.(
        `Could not fetch ${this.label} models (${error.message}).${this.fallbackModels.length ? " Using fallback list." : ""}`,
      );
      return [...this.fallbackModels];
    }
  }

  /**
   * @returns {Promise<string[]>} Model identifiers, in the order of the catalog.
   */
  async _readCatalog() {
    const response = await this.client.get("/models", this.catalogOptions);
    return response.data.data.map((/** @type {{id: string}} */ { id }) => id);
  }

  /**
   * Hook for provider-specific catalogs.
   * @returns {Promise<string[]>} Model identifiers.
   */
  async _fetchModels() {
    return (await this._readCatalog()).sort();
  }
}
