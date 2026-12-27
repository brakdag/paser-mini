import axios from "axios";
import { normalizeRole } from "../historyNormalizer.js";
import DEFAULT_MODELS, { BUNDLED_MODELS } from "../providerDefaults.js";
import { contentBlocks, describeBlock } from "../contentBlocks.js";
import logger from "../../shared/logger.js";
import { environmentVariable } from "../../shared/environment.js";
import { thinkingLevel } from "../../shared/thinkingLevels.js";
import BaseAdapter from "../baseAdapter.js";
import IRCFormatter from "../../utils/ircFormatter.js";
import RetryHandler from "../../utils/retryHandler.js";
import recoverRejectedCalls from "./rejectedCalls.js";
import thinkingSettings from "./thinking.js";
import {
  ModelSafetyError,
  ModelEmptyResponseError,
  UserInterruptException,
  ApiError,
} from "../../shared/exceptions.js";

const BASE_URL = "https://generativelanguage.googleapis.com/v1beta";

/**
 * Adapter for the Google Gemini API, handling communication, rate limiting, and history.
 * @augments BaseAdapter
 */
class GeminiAdapter extends BaseAdapter {
  /**
   * Initializes the GeminiAdapter with necessary dependencies and configurations.
   * @param {object} params - The constructor parameters.
   * @param {object} params.ui - The UI interface for displaying information.
   * @param {object} params.configManager - The configuration manager.
   * @param {string} [params.userNickname] - The nickname of the user.
   * @param {string} [params.agentNickname] - The nickname of the agent.
   */
  constructor({ ui, configManager, userNickname = "user", agentNickname = "assistant" }) {
    super({ ui, configManager, userNickname, agentNickname });
    this.apiKey = environmentVariable("GEMINI_API_KEY") || environmentVariable("GOOGLE_API_KEY");
    if (!this.apiKey) this.missingCredentials = ["GEMINI_API_KEY or GOOGLE_API_KEY"];
    this.history = [];
    this.currentModel = DEFAULT_MODELS.GEMINI;
    this.systemInstruction = null;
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
   * @returns {object} The constructed payload.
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

    const payload = {
      contents,
      generationConfig: {
        temperature: this.temperature,
        top_p: 0.95,
        top_k: 64,
        ...thinkingSettings(
          thinkingLevel(this.configManager),
          this.configManager.get("max_tokens", null) === null ? null : this.getMaxOutputTokens(),
        ),
      },
    };

    if (this.systemInstruction) {
      payload.systemInstruction = {
        parts: [{ text: this.systemInstruction }],
      };
    }

    return payload;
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
   * @param {string|Array|object} content - The content to convert.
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
   * @param {string|Array|object} content - The content of the message.
   * @param {string|null} [timestamp] - The timestamp of the message.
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
   * @param {string|Array|object} message - The message to send.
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

            const modelName = this.currentModel.replace(/^models\//, "");
            const url = `${BASE_URL}/models/${modelName}:generateContent`;

            const response = await this.client.post(url, payload, { signal });
            signal?.throwIfAborted();
            return response.data;
          } catch (error) {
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
   * Tells the user that the output limit cut the response, which otherwise looks complete.
   * @private
   * @param {{thoughtsTokenCount?: number}} [usage] - Token usage reported by Gemini.
   */
  _reportCut({ thoughtsTokenCount = 0 } = {}) {
    this.ui?.displayError?.(
      `Gemini cut the response at the output limit (${thoughtsTokenCount} tokens used for thinking). Lower /think or raise max_tokens if it is configured.`,
    );
  }

  /**
   * Processes the raw API response and extracts the text content.
   * @private
   * @param {object} data - The raw response data from the API.
   * @returns {string} The filtered response text.
   * @throws {ModelEmptyResponseError|ModelSafetyError} If the response is invalid or blocked.
   */
  _processApiResponse(data) {
    const { candidates } = data;
    if (!candidates || candidates.length === 0) {
      throw new ModelEmptyResponseError("No response candidates returned (possible safety block).");
    }

    const candidate = candidates[0];
    if (candidate.finishReason === "SAFETY") {
      throw new ModelSafetyError("Response blocked by safety filters.");
    }

    if (candidate.finishReason === "MAX_TOKENS") this._reportCut(data.usageMetadata);
    const parts = candidate.content?.parts ?? [];
    const recovered = recoverRejectedCalls(candidate);
    if (parts.length === 0 && !recovered) {
      throw new ModelEmptyResponseError("No content parts returned.");
    }

    const generated = parts.map((p) => p.text).join("");
    let textContent = recovered ? `${generated.trimEnd()}\n${recovered}` : generated;
    textContent = this.normalizeResponseText(this._filterThoughts(textContent));

    if (textContent) {
      this._recordMessage("model", textContent);
      return textContent;
    }

    throw new ModelEmptyResponseError("Empty response.");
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
    const errorMsg = error.response?.data?.error?.message || error.message;
    return new ApiError(errorMsg, { cause: error, response: error.response, code: error.code });
  }

  /**
   * Manually injects a message into the conversation history.
   * @param {string} role - The role of the message sender.
   * @param {string|Array|object} content - The content of the message.
   * @param {string|null} [timestamp] - The timestamp of the message.
   */
  injectMessage(role, content, timestamp = null) {
    this._recordMessage(role, content, timestamp);
  }

  /**
   * Resets the conversation history.
   * @param {Array|null} [historyOverride] - Optional new history to initialize with.
   */
  hardReset(historyOverride = null) {
    this.history = historyOverride || [];
  }

  /**
   * Retrieves the current conversation history.
   * @returns {Array} The conversation history.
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
   * Fetches the list of available models from the Gemini API.
   * @returns {Promise<string[]>} A list of available model names.
   */
  async getAvailableModels() {
    try {
      this.assertCredentials();
      const url = `${BASE_URL}/models`;
      const response = await this.client.get(url, { timeout: 10000 });
      const { data } = response;
      return data.models.map((m) => m.name);
    } catch (error) {
      logger.error(`Error fetching models: ${error.message}`);
      return BUNDLED_MODELS.GEMINI.map((name) => `models/${name}`);
    }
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
