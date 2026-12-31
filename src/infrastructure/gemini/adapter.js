import axios from "axios";
import { normalizeRole } from "../historyNormalizer.js";
import DEFAULT_MODELS, { BUNDLED_MODELS } from "../providerDefaults.js";
import { contentBlocks, describeBlock } from "../contentBlocks.js";
import logger from "../../shared/logger.js";
import { environmentVariable } from "../../shared/environment.js";
import { thinkingLevel } from "../../shared/thinkingLevels.js";
import BaseAdapter from "../baseAdapter.js";
import { readErrorBody } from "../compatibleChat.js";
import { geminiTokens } from "../tokenUsage.js";
import IRCFormatter from "../../utils/ircFormatter.js";
import RetryHandler from "../../utils/retryHandler.js";
import quotaDetails from "./quota.js";
import recoverRejectedCalls from "./rejectedCalls.js";
import readGeminiStream from "./stream.js";
import outputLimitOf from "./thinking.js";
import {
  ModelSafetyError,
  ModelEmptyResponseError,
  UserInterruptException,
  ApiError,
} from "../../shared/exceptions.js";

/** @import {AdapterOptions, Message} from "../../shared/contracts.js" */
/** @typedef {Message & {parts: Array<{text?: string, inline_data?: object}>}} GeminiMessage */

const BASE_URL = "https://generativelanguage.googleapis.com/v1beta";

/** Reasons to stop that are about the content, besides SAFETY. */
const CONTENT_REASONS = new Set(["RECITATION", "PROHIBITED_CONTENT", "BLOCKLIST", "SPII", "LANGUAGE", "ESCALATION"]);

/**
 * Finds the response in the data, unless Gemini says that it blocked it.
 * @param {object} data - Raw data of the API.
 * @returns {object} First candidate.
 * @throws {ModelSafetyError|ModelEmptyResponseError} If there is no response to read.
 */
function answeredCandidate(data) {
  const { promptFeedback, candidates } = Object(data);
  const blockReason = promptFeedback?.blockReason;
  if (blockReason) throw new ModelSafetyError(`Gemini blocked the message (${blockReason})`);
  if (!candidates?.length) throw new ModelEmptyResponseError("Gemini returned no response.");
  if (candidates[0].finishReason === "SAFETY") {
    throw new ModelSafetyError("Response blocked by safety filters (SAFETY)");
  }
  return candidates[0];
}

/**
 * Explains a response without text. If the reason is its content, the same request would be blocked again.
 * Otherwise it may be a passing failure.
 * @param {string} [finishReason] - Why the model stopped.
 * @returns {ModelSafetyError|ModelEmptyResponseError} Error that decides whether to send the message again.
 */
function emptyResponse(finishReason) {
  const explanation = `Gemini returned an empty response (${finishReason ?? "without a reason"})`;
  return CONTENT_REASONS.has(String(finishReason))
    ? new ModelSafetyError(explanation)
    : new ModelEmptyResponseError(`${explanation}.`);
}

/**
 * Adapter for the Google Gemini API, handling communication, rate limiting, and history.
 * @augments BaseAdapter
 */
class GeminiAdapter extends BaseAdapter {
  label = "Gemini";

  supportsStreaming = true;

  fallbackModels = BUNDLED_MODELS.GEMINI.map((name) => `models/${name}`);

  /**
   * Initializes the GeminiAdapter with necessary dependencies and configurations.
   * @param {AdapterOptions} params - What it receives from the session.
   */
  constructor({ ui, configManager, userNickname = "user", agentNickname = "assistant" }) {
    super({ ui, configManager, userNickname, agentNickname });
    this.apiKey = environmentVariable("GEMINI_API_KEY") || environmentVariable("GOOGLE_API_KEY");
    if (!this.apiKey) this.missingCredentials = ["GEMINI_API_KEY or GOOGLE_API_KEY"];
    /** @type {GeminiMessage[]} */
    this.history = [];
    this.currentModel = DEFAULT_MODELS.GEMINI;
    this.temperature = 0.7;
    this.lastPayload = null;

    // The credential travels in a header: URLs end up in error reports and logs.
    this.client = axios.create({
      timeout: 600000,
      headers: this.apiKey ? { "x-goog-api-key": this.apiKey } : {},
    });
    this.retryHandler = new RetryHandler();
  }

  /**
   * Configures the chat session with a specific model, system instruction, and temperature.
   * @param {string} modelName - The name of the model to use.
   * @param {string} systemInstruction - The system instruction for the model.
   * @param {number} [temperature] - The temperature for generation.
   */
  startChat(modelName, systemInstruction, temperature = 0.7) {
    this.currentModel = modelName || this.currentModel;
    this.systemInstruction = systemInstruction;
    this.temperature = temperature;
  }

  /**
   * Builds the final payload for the Gemini API request based on conversation history.
   * @private
   * @returns {Record<string, unknown>} The constructed payload.
   */
  _buildPayload() {
    const contents = this.history.map((entry) => {
      const role = entry.role === "server" ? "user" : entry.role;

      const parts = entry.parts.map((part) => {
        if (part && typeof part === "object" && part.inline_data) {
          return part;
        }

        let textContent;
        if (typeof part === "object" && part.text) {
          textContent = part.text;
        } else if (typeof part === "string") {
          textContent = part;
        } else {
          textContent = JSON.stringify(part);
        }

        const formattedText = this.formatTextForPayload(role, textContent, entry.timestamp);

        return {
          text: formattedText,
        };
      });

      return { role, parts };
    });

    /** @type {Record<string, unknown>} */
    const payload = {
      contents,
      generationConfig: {
        temperature: this.temperature,
        top_p: 0.95,
        top_k: 64,
        thinkingConfig: { thinkingLevel: thinkingLevel(this.configManager) },
        maxOutputTokens: this.getOutputBudget(),
      },
    };

    if (this.systemInstruction) {
      payload.systemInstruction = {
        parts: [{ text: this.systemInstruction }],
      };
    }

    return payload;
  }

  /** @returns {number} Output limit that is requested, which follows the thinking level. */
  getOutputBudget() {
    return this._outputLimit(outputLimitOf(thinkingLevel(this.configManager)));
  }

  /**
   * Removes thought/reasoning tags and timestamps from the model response.
   * @private
   * @param {string} text - The raw text to filter.
   * @returns {string} The cleaned text.
   */
  _filterThoughts(text) {
    if (!text) return "";
    const cleaned = text.replace(/<(thought|reasoning)>[\s\S]*?<\/\1>/gi, "");
    return this.immersionMode && this.renderingMode === "IRC" ? cleaned.trimEnd() : cleaned.trim();
  }

  /**
   * Converts various content types into Gemini API compatible parts.
   * @private
   * @param {string|object} content - The content to convert.
   * @returns {Array<object>} An array of Gemini API parts.
   */
  _createParts(content) {
    return contentBlocks(content).map((block) => {
      if (block.type === "image" && block.data && block.mimeType) {
        return { inline_data: { mime_type: block.mimeType, data: block.data } };
      }
      if (block.type === "image_url") {
        const match = /^data:([^;]+);base64,([\s\S]+)$/.exec(block.image_url?.url || "");
        if (match) return { inline_data: { mime_type: match[1], data: match[2] } };
      }
      return { text: describeBlock(block, "GeminiAdapter") };
    });
  }

  /**
   * Records a message in the conversation history.
   * @private
   * @param {string} role - The role of the message sender.
   * @param {string|object} content
   * @param {string|null} [timestamp]
   */
  _recordMessage(role, content, timestamp = null) {
    const ts = timestamp || IRCFormatter.getTimestamp();
    const parts = this._createParts(content);

    const apiRole = normalizeRole(role, this.user.nickname, this.model.nickname);
    this.history.push({
      role: apiRole === "assistant" ? "model" : apiRole,
      parts,
      ...(content && typeof content === "object" ? { sourceContent: structuredClone(content) } : {}),
      timestamp: ts,
    });
  }

  /**
   * Sends a message to the Gemini API and returns the response.
   * @param {string|object} message - The message to send.
   * @param {string} [role] - The role of the sender.
   * @param {object} [options] - Request options.
   * @param {AbortSignal} [options.signal] - Cancels the request and retry waits.
   * @param {import("../../utils/requestBudget.js").default} [options.budget] - Shared request deadline.
   * @returns {Promise<string>} The processed response text.
   * @throws {Error} If the API request fails.
   */
  async _sendMessage(message, role = "user", { signal, budget } = {}) {
    await this._applyRateLimit(signal);
    signal?.throwIfAborted();
    const historyBefore = this.history.slice();

    // The adapter owns rollback, including history removed while preparing context.
    try {
      this._recordMessage(role, message);
      this._enforceContextLimit();
      const responseData = await this.retryHandler.execute(
        async () => {
          try {
            const payload = this._buildPayload();
            this._validateContextPayload(payload);
            this.lastPayload = payload;

            return await this.#generate(payload, signal);
          } catch (error) {
            await readErrorBody(error, signal);
            throw this._wrapApiError(error);
          }
        },
        {
          signal,
          budget,
          /**
           * Callback executed when a retry is attempted.
           * @param {number} attempt - The current attempt number.
           * @param {Error} error - The error that triggered the retry.
           * @param {string} formattedDelay - The formatted delay string.
           * @returns {void}
           */
          onRetry: (attempt, error, formattedDelay) => {
            logger.warn(
              `[GeminiAdapter] Retrying in ${formattedDelay}... (${attempt}/${this.retryHandler.maxRetries}) due to: ${error.message}`,
            );
            if (this.ui && this.ui.displayInfo) {
              this.ui.displayInfo(
                `Retrying Gemini in ${formattedDelay}... (${attempt}/${this.retryHandler.maxRetries}) | Error: ${error.message}`,
              );
            }
          },
        },
      );
      signal?.throwIfAborted();
      // Domain failures go to turn recovery without transport retries.
      return this._processApiResponse(responseData);
    } catch (error) {
      this.history = historyBefore;
      throw error;
    }
  }

  /**
   * Asks for a response, and shows it while it arrives if the terminal can do it.
   * @param {Record<string, unknown>} payload - Request.
   * @param {AbortSignal} [signal] - Cancels it.
   * @returns {Promise<object>} Complete response.
   */
  async #generate(payload, signal) {
    const model = `${BASE_URL}/models/${this.currentModel.replace(/^models\//, "")}`;
    const { data } = this.canStream
      ? await this.client.post(`${model}:streamGenerateContent?alt=sse`, payload, { signal, responseType: "stream" })
      : await this.client.post(`${model}:generateContent`, payload, { signal });
    let usage = data?.usageMetadata;
    try {
      signal?.throwIfAborted();
      if (!data?.[Symbol.asyncIterator]) return data;
      return await readGeminiStream(data, {
        signal,
        preview: (text) => this.ui.previewResponse?.(text),
        onUsage(count) {
          usage = count;
        },
      });
    } finally {
      // A response that was cut or interrupted also took tokens.
      this.usage.add(geminiTokens(usage));
    }
  }

  /**
   * Tells the user that the output limit cut the response, which otherwise looks complete.
   * @private
   * @param {{thoughtsTokenCount?: number}} [usage] - Token usage reported by Gemini.
   */
  _reportCut({ thoughtsTokenCount = 0 } = {}) {
    this.ui?.displayError?.(
      `Gemini cut the response at the output limit (${thoughtsTokenCount} tokens used for thinking). Lower /think, or raise the limit with /budget.`,
    );
  }

  /**
   * @param {object} candidate - Response of the model.
   * @returns {string} Its visible text, with the tool calls that Gemini rejected.
   */
  #textOf(candidate) {
    const generated = (Object(candidate).content?.parts ?? [])
      .map((/** @type {{text?: string}} */ { text }) => text)
      .join("");
    const recovered = recoverRejectedCalls(candidate);
    const complete = recovered ? `${generated.trimEnd()}\n${recovered}` : generated;
    return this.normalizeResponseText(this._filterThoughts(complete));
  }

  /**
   * Processes the raw API response and extracts the text content.
   * @private
   * @param {object} data - The raw response data from the API.
   * @returns {string} The filtered response text.
   * @throws {ModelEmptyResponseError|ModelSafetyError} If the response is invalid or blocked.
   */
  _processApiResponse(data) {
    const candidate = answeredCandidate(data);
    const { finishReason } = Object(candidate);
    if (finishReason === "MAX_TOKENS") this._reportCut(Object(data).usageMetadata);
    const textContent = this.#textOf(candidate);
    if (!textContent) throw emptyResponse(finishReason);
    if (CONTENT_REASONS.has(String(finishReason))) {
      this.ui?.displayError?.(`Gemini stopped in the middle of the response (${finishReason}).`);
    }
    this._recordMessage("model", textContent);
    return textContent;
  }

  /**
   * Preserves domain/interruption errors and wraps transport errors with their cause.
   * @private
   * @param {import("../../shared/exceptions/apiError.js").TransportError} error - The original error.
   * @returns {Error} The original domain/interruption error or wrapped APIError.
   */
  _wrapApiError(error) {
    if (["AbortError", "TimeoutError"].includes(error.name) || ("code" in error && error.code === "ERR_CANCELED"))
      return error;
    if (
      error instanceof ModelSafetyError ||
      error instanceof ModelEmptyResponseError ||
      error instanceof UserInterruptException
    ) {
      return error;
    }
    const { message, ...retry } = quotaDetails(error, this._lastRequestSize().input);
    const { response, code } = error;
    return new ApiError(message || response?.data?.error?.message || error.message, {
      cause: error,
      response,
      code,
      ...retry,
    });
  }

  /**
   * Manually injects a message into the conversation history.
   * @param {string} role - The role of the message sender.
   * @param {string|object} content
   * @param {string|null} [timestamp]
   */
  injectMessage(role, content, timestamp = null) {
    this._recordMessage(role, content, timestamp);
  }

  /**
   * Resets the conversation history.
   * @param {GeminiMessage[]|null} [historyOverride] - Optional new history to initialize with.
   */
  hardReset(historyOverride = null) {
    this.history = historyOverride || [];
  }

  /**
   * Retrieves the current conversation history.
   * @returns {Message[]} The conversation history.
   */
  getHistory() {
    return this.history;
  }

  /**
   * Removes the last message from the conversation history.
   */
  popLastMessage() {
    if (this.history.length > 0) {
      this.history.pop();
    }
  }

  /**
   * @returns {Promise<string[]>} Model identifiers, in the order of the catalog.
   */
  async _fetchModels() {
    const { data } = await this.client.get(`${BASE_URL}/models`, this.catalogOptions);
    return data.models.map((/** @type {{name: string}} */ { name }) => name);
  }

  /**
   * Sends the smallest generation request for an availability check.
   * @param {string} modelName - The model to probe.
   * @param {object} options - Transport options.
   * @returns {Promise<void>} Completion; rejects with the transport error.
   */
  async _probeModel(modelName, options) {
    const name = modelName.replace(/^models\//, "");
    const url = `${BASE_URL}/models/${name}:generateContent`;
    await this.client.post(url, { contents: [{ role: "user", parts: [{ text: "hi" }] }] }, options);
  }
}

export default GeminiAdapter;
