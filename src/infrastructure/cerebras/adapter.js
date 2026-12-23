import DEFAULT_MODELS from "../providerDefaults.js";
import OpenAICompatibleAdapter from "../openAICompatibleAdapter.js";
import logger from "../../core/logger.js";

const MODEL_CONTEXT_LIMITS = {
  "llama3.1-8b": 8192,
  "llama3.1-70b": 128000,
};

/** Adapter for the Cerebras chat-completions API. */
export default class CerebrasAdapter extends OpenAICompatibleAdapter {
  /**
   * @param {object} session - Session dependencies; see OpenAICompatibleAdapter.
   * @param {object} session.ui - The UI interface.
   * @param {object} session.configManager - The configuration manager.
   * @param {string} [session.userNickname] - The user's nickname.
   * @param {string} [session.agentNickname] - The agent's nickname.
   */
  constructor(session) {
    super(session, {
      label: "Cerebras",
      baseURL: "https://api.cerebras.ai/v1",
      apiKeyEnv: "CEREBRAS_API_KEY",
      defaultModel: DEFAULT_MODELS.CEREBRAS,
      fallbackModels: ["llama3.1-8b", "llama3.1-70b"],
    });
    this.maxContextTokens = MODEL_CONTEXT_LIMITS[DEFAULT_MODELS.CEREBRAS] || 8000;
  }

  /**
   * Fetches and updates the context token limit for the current model.
   * @param {AbortSignal} [signal] - Startup cancellation.
   * @returns {Promise<void>}
   */
  async _syncContextLimit(signal) {
    try {
      const response = await this.client.get(`/models/${this.currentModel}`, { signal, timeout: 5000 });
      const apiLimit = response.data?.context_length || response.data?.max_context_length;

      if (apiLimit && typeof apiLimit === 'number') {
        this.maxContextTokens = apiLimit;
        logger.info(`[CerebrasAdapter] Context limit synced via API: ${this.maxContextTokens} tokens for ${this.currentModel}`);
      } else {
        this.maxContextTokens = MODEL_CONTEXT_LIMITS[this.currentModel] || this.maxContextTokens;
        logger.warn(`[CerebrasAdapter] API did not return context limit. Using fallback: ${this.maxContextTokens} tokens for ${this.currentModel}`);
      }
    } catch (error) {
      signal?.throwIfAborted();
      this.maxContextTokens = MODEL_CONTEXT_LIMITS[this.currentModel] || this.maxContextTokens;
      logger.warn(`[CerebrasAdapter] Failed to sync context limit, using fallback: ${this.maxContextTokens}. Error: ${error.message}`);
    }
  }

  /**
   * Configures the session after reading the model metadata.
   * @param {string} modelName - Model identifier.
   * @param {string} systemInstruction - System prompt.
   * @param {number} [temperature] - Sampling temperature.
   * @param {object} [options] - Startup options.
   * @param {AbortSignal} [options.signal] - Cancels startup.
   */
  async startChat(modelName, systemInstruction, temperature, { signal } = {}) {
    this.currentModel = modelName || this.currentModel;
    if (!this.missingCredentials.length) await this._syncContextLimit(signal);
    signal?.throwIfAborted();
    super.startChat(modelName, systemInstruction, temperature);
  }
}
