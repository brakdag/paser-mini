import axios from "axios";
import { ApiError } from "../../shared/exceptions.js";
import { environmentVariable } from "../../shared/environment.js";
import DEFAULT_MODELS, { BUNDLED_MODELS } from "../providerDefaults.js";
import { contentBlocks } from "../contentBlocks.js";
import BaseAdapter from "../baseAdapter.js";
import { currentSignal } from "../../shared/cancellation.js";
import logger from "../../shared/logger.js";
import IRCFormatter from "../../utils/ircFormatter.js";
import RetryHandler from "../../utils/retryHandler.js";
import { normalizeRole, normalizeContent } from "../historyNormalizer.js";
import { cohereTokens } from "../tokenUsage.js";

/** @import {AdapterOptions, Message} from "../../shared/contracts.js" */

const BASE_URL = "https://api.cohere.com/v2";
const WIRE_MARKER = "@@call:";
const SCHWA = String.fromCharCode(399); // Uso el codigo Unicode para evitar que el parser local colapse

/**
 * Adapter for the Cohere AI API, providing chat capabilities and history management.
 * @augments BaseAdapter
 */
class CohereAdapter extends BaseAdapter {
  /**
   * @param {AdapterOptions} params - What it receives from the session.
   */
  constructor({ ui, configManager, userNickname = "user", agentNickname = "assistant" }) {
    super({ ui, configManager, userNickname, agentNickname });
    this.apiKey = environmentVariable("COHERE_API_KEY");
    if (!this.apiKey) this.missingCredentials = ["COHERE_API_KEY"];
    /** @type {Message[]} */
    this.history = [];
    this.currentModel = DEFAULT_MODELS.COHERE;
    this.temperature = 0.7;

    this._configureClient();
    this.retryHandler = new RetryHandler();
    this.recoverableErrors = ["Empty response from Cohere"];
    this.lastPayload = null;
  }

  /**
   * Configures the axios client with base URL, timeout, and headers.
   * @private
   */
  _configureClient() {
    this.client = axios.create({
      baseURL: BASE_URL,
      timeout: 600000,
      headers: {
        ...(this.apiKey ? { Authorization: `Bearer ${this.apiKey}` } : {}),
        "Content-Type": "application/json",
      },
    });
  }

  /**
   * Initializes or updates the chat session parameters.
   * @param {string} modelName - The name of the model to use.
   * @param {string} systemInstruction - The system prompt/preamble.
   * @param {number} [temperature] - The sampling temperature.
   */
  startChat(modelName, systemInstruction, temperature = 0.7) {
    this.currentModel = modelName || this.currentModel;
    this.systemInstruction = systemInstruction;
    this.temperature = temperature;
    logger.info(
      `[CohereAdapter] startChat received systemInstruction. Length: ${systemInstruction?.length || 0} chars`,
    );
  }

  /**
   * Sends a message to the Cohere API and returns the response text.
   * @param {string|object} message - The message content to send.
   * @param {string} [role] - The role of the sender.
   * @param {object} [options] - Request cancellation and shared retry budget.
   * @param {AbortSignal} [options.signal] - Cancels requests and waits.
   * @param {import("../../utils/requestBudget.js").default} [options.budget] - Shared request deadline.
   * @returns {Promise<string>} The response text from the AI.
   * @throws {Error} If the API request fails.
   */
  async _sendMessage(message, role = "user", { signal, budget } = {}) {
    const timestamp = IRCFormatter.getTimestamp();
    this.injectMessage(role, message, timestamp);
    this._enforceContextLimit();
    const historyLengthBefore = this.history.length;

    const payload = this._preparePayload();
    this._validateContextPayload(payload);

    await this._applyRateLimit(signal);

    try {
      return await this.retryHandler.execute(
        async () => {
          try {
            this.lastPayload = payload;
            logger.info(`[CohereAdapter] Requesting: ${this.client.defaults.baseURL}/chat`);

            const response = await this.client.post("/chat", payload, { signal });
            this.usage.add(cohereTokens(response.data?.usage));
            signal?.throwIfAborted();
            return this._handleResponse(response);
          } catch (error) {
            throw this._handleApiError(error);
          }
        },
        {
          signal,
          budget,
          recoverableErrors: this.recoverableErrors,
          /**
           * Handles retry attempts by logging and displaying information.
           * @param {number} attempt - The current retry attempt number.
           * @param {Error} error - The error that triggered the retry.
           * @param {string} formattedDelay - The formatted delay string for display.
           */
          onRetry: (attempt, error, formattedDelay) => {
            logger.warn(
              `[CohereAdapter] Retrying in ${formattedDelay}... (${attempt}/${this.retryHandler.maxRetries}) due to: ${error.message}`,
            );
            if (this.ui && this.ui.displayInfo) {
              this.ui.displayInfo(
                `Retrying Cohere in ${formattedDelay}... (${attempt}/${this.retryHandler.maxRetries}) | Error: ${error.message}`,
              );
            }
          },
        },
      );
    } catch (error) {
      if (this.history.length === historyLengthBefore) {
        this.popLastMessage();
      }
      throw error;
    }
  }

  /**
   * Prepares the payload for the Cohere /chat endpoint.
   * @private
   * @returns {Record<string, unknown>} The formatted payload.
   */
  _preparePayload() {
    const messages = [];

    if (this.systemInstruction) {
      // Purga absoluta del token nativo en el system prompt para evitar que Cohere arroje 422
      const cleanInstruction = this.systemInstruction
        .replace("the uppercase schwa symbol", `the marker ${WIRE_MARKER}`)
        .replaceAll(SCHWA, WIRE_MARKER);
      messages.push({
        role: "system",
        content: cleanInstruction,
      });
    }

    const mappedHistory = this.history
      .filter((msg) => msg.content && String(msg.content).trim())
      .map((msg) => ({
        role: msg.role === "assistant" ? "assistant" : "user",
        content: String(this.formatTextForPayload(msg.role, msg.content ?? "", msg.timestamp)).replaceAll(
          SCHWA,
          WIRE_MARKER,
        ),
      }));

    const { sanitizedHistory } = mappedHistory.reduce(
      (acc, msg) => {
        if (msg.role === acc.expectedRole) {
          acc.sanitizedHistory.push(msg);
          acc.expectedRole = acc.expectedRole === "user" ? "assistant" : "user";
        } else {
          const lastMsg = acc.sanitizedHistory[acc.sanitizedHistory.length - 1];
          if (lastMsg) {
            lastMsg.content += `\n${msg.content}`;
          } else {
            acc.sanitizedHistory.push(msg);
            acc.expectedRole = "user";
          }
        }
        return acc;
      },
      /** @type {{sanitizedHistory: Array<{role: string, content: string}>, expectedRole: string}} */ ({
        sanitizedHistory: [],
        expectedRole: "user",
      }),
    );

    const finalMessages = [...messages, ...sanitizedHistory];

    return {
      model: this.currentModel,
      messages: finalMessages,
      temperature: this.temperature,
      max_tokens: this.getMaxOutputTokens(),
      stream: false,
    };
  }

  /**
   * Processes the API response and injects the assistant's message into history.
   * @param {import("axios").AxiosResponse} response - The axios response object.
   * @private
   * @returns {string} The extracted text content.
   * @throws {Error} If the response text is empty.
   */
  _handleResponse(response) {
    const message = response.data?.message;
    let textContent = "";
    let toolCallText = "";

    if (Array.isArray(message?.content) && message?.content.length > 0) {
      textContent = message.content.map((/** @type {{text?: string}} */ { text }) => text || "").join("\n");
    }

    if (Array.isArray(message?.tool_calls) && message.tool_calls.length > 0) {
      const toolNames = message.tool_calls.map((/** @type {{function: {name: string, arguments: unknown}}} */ call) => {
        try {
          const args =
            typeof call.function.arguments === "string" ? JSON.parse(call.function.arguments) : call.function.arguments;
          return `${call.function.name}(${JSON.stringify(args)})`;
        } catch {
          return `${call.function.name}(${call.function.arguments || ""})`;
        }
      });
      toolCallText = `[TOOL_EXEC] ${toolNames.join("\n[TOOL_EXEC] ")}`;
    }

    const combined = `${textContent}${textContent && toolCallText ? "\n" : ""}${toolCallText}`;
    const finalText = this.normalizeResponseText(
      this.immersionMode && this.renderingMode === "IRC" ? combined.trimEnd() : combined.trim(),
    ).replaceAll(WIRE_MARKER, SCHWA);

    if (finalText) {
      const msgTimestamp = IRCFormatter.getTimestamp();
      this.injectMessage("assistant", finalText, msgTimestamp);
      return finalText;
    }

    throw new Error("Empty response from Cohere");
  }

  /**
   * Formats an API error into a standardized Error object.
   * @param {import("../../shared/exceptions/apiError.js").TransportError} error - The caught error object.
   * @private
   * @returns {Error} A formatted Error object with name "APIError".
   */
  _handleApiError(error) {
    if (
      ["AbortError", "UserInterruptException", "TimeoutError"].includes(error.name) ||
      ("code" in error && error.code === "ERR_CANCELED")
    )
      return error;
    const errorData = error.response?.data;
    const errorMsg = errorData?.message || error.message;
    return new ApiError(errorMsg, { response: error.response, code: error.code });
  }

  /**
   * Normalizes and injects a message into the chat history.
   * @param {string} role - The role of the message sender.
   * @param {string|object} content - The content of the message.
   * @param {string|null} [timestamp] - The timestamp of the message.
   */
  injectMessage(role, content, timestamp = null) {
    const apiRole = normalizeRole(role, this.user.nickname, this.model.nickname);
    const finalContent = normalizeContent(content, apiRole, this.immersionMode && this.renderingMode === "IRC");
    const lastMessage = this.history[this.history.length - 1];

    const safeRole = apiRole === "assistant" ? "assistant" : "user";
    let safeContent = finalContent;

    if (safeRole === "assistant" && typeof safeContent === "string") {
      safeContent = safeContent.split("[TOOL_EXEC]").join("[Executing Action]");
    }

    if (lastMessage && lastMessage.role === safeRole) {
      lastMessage.content =
        typeof lastMessage.content === "string" && typeof safeContent === "string"
          ? `${lastMessage.content}\n${safeContent}`
          : [...contentBlocks(lastMessage.content), ...contentBlocks(safeContent)];
      lastMessage.timestamp = lastMessage.timestamp || timestamp || IRCFormatter.getTimestamp();
    } else {
      this.history.push({
        role: safeRole,
        content: safeContent,
        timestamp: timestamp || IRCFormatter.getTimestamp(),
      });
    }
  }

  /**
   * Removes the last message from the chat history.
   */
  popLastMessage() {
    if (this.history.length > 0) {
      this.history.pop();
    }
  }

  /**
   * Performs a hard reset of the chat history.
   * @param {Message[]|null} [historyOverride] - Optional array to override the history.
   */
  hardReset(historyOverride = null) {
    this.history = historyOverride || [];
    logger.info("[CohereAdapter] History hard reset");
  }

  /**
   * Retrieves the current chat history.
   * @returns {Message[]} The chat history array.
   */
  getHistory() {
    return this.history;
  }

  /**
   * Fetches the list of available models from the Cohere API.
   * @returns {Promise<Array<string>>} A list of available model names.
   */
  async getAvailableModels() {
    try {
      this.assertCredentials();
      const response = await this.client.get("/models", this.catalogOptions);
      return response.data.models.map((/** @type {{name: string}} */ { name }) => name);
    } catch (error) {
      currentSignal()?.throwIfAborted();
      logger.error(`[CohereAdapter] Error fetching models: ${error.message}`);
      return [...BUNDLED_MODELS.COHERE];
    }
  }

  /**
   * Sends the smallest generation request for an availability check.
   * @param {string} modelName - The model to probe.
   * @param {object} options - Transport options.
   * @returns {Promise<void>} Completion; rejects with the transport error.
   */
  async _probeModel(modelName, options) {
    await this.client.post(
      "/chat",
      {
        model: modelName,
        messages: [{ role: "user", content: "hi" }],
        max_tokens: 1,
      },
      options,
    );
  }
}

export default CohereAdapter;
