import axios from "axios";
import DEFAULT_MODELS from "../providerDefaults.js";
import { sendChatCompletion, appendChatMessage, resetChatHistory } from "../compatibleChat.js";
import { contextSettings } from "../contextBudget.js";
import BaseAdapter from "../baseAdapter.js";
import logger from "../../core/logger.js";
import RetryHandler from "../../utils/retryHandler.js";
import modelProfile from "./modelProfiles.js";

const BASE_URL = "https://integrate.api.nvidia.com/v1";
const DEFAULT_TEMPERATURE = 0.7;
const REQUEST_TIMEOUT_MS = 600000;

/**
 * Adapter for every chat model hosted by NVIDIA.
 * Differences between models belong in modelProfiles.js, not in separate adapters.
 */
class NvidiaAdapter extends BaseAdapter {
  systemInstructionInHistory = true;

  /** Replies cut by max_tokens stay usable, as in complete JSON responses. */
  finishReasons = ["stop", "length"];

  /**
   * @param {object} params - Constructor parameters.
   * @param {object} params.ui - The user interface handler.
   * @param {object} params.configManager - The system configuration manager.
   * @param {string} [params.userNickname] - The identifier for the human user.
   * @param {string} [params.agentNickname] - The identifier for the AI agent.
   */
  constructor({ ui, configManager, userNickname = "user", agentNickname = "assistant" }) {
    super({ ui, configManager, userNickname, agentNickname });
    this.history = [];
    this.lastPayload = null;
    this.currentModel = DEFAULT_MODELS.NVIDIA;
    this.systemInstruction = null;
    this.temperature = DEFAULT_TEMPERATURE;
    this.client = axios.create({
      baseURL: BASE_URL,
      timeout: REQUEST_TIMEOUT_MS,
      headers: {
        Authorization: `Bearer ${process.env.NVIDIA_API_KEY}`,
        "Content-Type": "application/json",
      },
    });
    this.retryHandler = new RetryHandler();
    // NVIDIA can answer HTTP 200 without content while a model is degraded.
    this.recoverableErrors = ["Empty response from Nvidia"];
  }

  /**
   * Configures the chat session.
   * @param {string} modelName - The NVIDIA model identifier.
   * @param {string} systemInstruction - The system-level prompt.
   * @param {number} [temperature] - The sampling temperature.
   */
  startChat(modelName, systemInstruction, temperature = DEFAULT_TEMPERATURE) {
    this.currentModel = modelName || this.currentModel;
    this.temperature = temperature;
    this.updateSystemInstruction(systemInstruction);
  }

  /**
   * Sends a message through the shared chat transport.
   * @param {string|object|Array} message - The message content.
   * @param {string} [role] - The role of the sender.
   * @param {object} [options] - Request cancellation and shared retry budget.
   * @param {AbortSignal} [options.signal] - Cancels requests and waits.
   * @param {import("../../utils/requestBudget.js").default} [options.budget] - Shared request deadline.
   * @returns {Promise<string>} The response text.
   */
  async _sendMessage(message, role = "user", { signal, budget } = {}) {
    return sendChatCompletion(this, message, role, { signal, budget });
  }

  /**
   * @returns {object} Payload fields specific to the current model.
   */
  getPayloadExtras() {
    return structuredClone(modelProfile(this.currentModel).extras);
  }

  /**
   * @returns {number} Configured output limit, or the model's own default.
   */
  getMaxOutputTokens() {
    const { maxTokens, charsPerToken } = modelProfile(this.currentModel);
    return contextSettings(0, this.configManager.get("max_tokens", maxTokens), charsPerToken).output;
  }

  /**
   * @returns {number} The characters per token of the current model.
   */
  getCharsPerToken() {
    return modelProfile(this.currentModel).charsPerToken;
  }

  /**
   * Removes inline reasoning before the reply is stored, displayed or parsed for tools.
   * @param {string} text - Raw or stored reply.
   * @returns {string} Reply without reasoning blocks.
   */
  normalizeResponseText(text) {
    if (typeof text !== "string") return super.normalizeResponseText(text);
    const cleaned = text.replace(/^\s*<think>[\s\S]*?<\/think>/i, "").replace(/<(thought|reasoning)>[\s\S]*?<\/\1>/gi, "");
    // Immersed IRC replies keep their leading code indentation.
    return super.normalizeResponseText(this.immersionMode && this.renderingMode === "IRC" ? cleaned.trimEnd() : cleaned.trim());
  }

  /**
   * Normalizes and injects a message into the chat history.
   * @param {string} role - The role of the message sender.
   * @param {string|object|Array} content - The message content.
   * @param {string|null} [timestamp] - The optional message timestamp.
   */
  injectMessage(role, content, timestamp = null) {
    appendChatMessage(this, role, content, timestamp);
  }

  /** Removes the last message from the chat history. */
  popLastMessage() {
    this.history.pop();
  }

  /**
   * Resets the chat history.
   * @param {Array|null} [historyOverride] - Optional replacement history.
   */
  hardReset(historyOverride = null) {
    resetChatHistory(this, historyOverride);
  }

  /**
   * @returns {Array} The current message history.
   */
  getHistory() {
    return this.history;
  }

  /**
   * Fetches available models from the NVIDIA API.
   * @returns {Promise<string[]>} Model identifiers, or an empty list on failure.
   */
  async getAvailableModels() {
    try {
      const response = await this.client.get("/models");
      return response.data.data.map(model => model.id).sort();
    } catch (error) {
      logger.error(`[NvidiaAdapter] Error fetching models: ${error.message}`);
      return [];
    }
  }
}

export default NvidiaAdapter;
