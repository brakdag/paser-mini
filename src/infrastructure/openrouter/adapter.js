import DEFAULT_MODELS, { BUNDLED_MODELS } from "../providerDefaults.js";
import OpenAICompatibleAdapter from "../openAICompatibleAdapter.js";
import logger from "../../shared/logger.js";
import { ApiError } from "../../shared/exceptions.js";
import { thinkingLevel } from "../../shared/thinkingLevels.js";

/** @import {ProviderUi, Settings} from "../../shared/contracts.js" */

/**
 * Output limit of a request, twice the common one: at the default level about half of it goes to
 * thinking. The context reserve keeps the common value, so that /trunc works as with other providers.
 */
const OUTPUT_LIMIT = 8192;

/** Adapter for OpenRouter, which relays models from many upstream providers. */
export default class OpenRouterAdapter extends OpenAICompatibleAdapter {
  supportsImageParts = true;

  /**
   * @param {object} session - Session dependencies; see OpenAICompatibleAdapter.
   * @param {ProviderUi} session.ui - The UI interface.
   * @param {Settings} session.configManager - The configuration manager.
   * @param {string} [session.userNickname] - The user's nickname.
   * @param {string} [session.agentNickname] - The agent's nickname.
   */
  constructor(session) {
    super(session, {
      label: "OpenRouter",
      baseURL: "https://openrouter.ai/api/v1",
      apiKeyEnv: "OPENROUTER_API_KEY",
      defaultModel: DEFAULT_MODELS.OPENROUTER,
      fallbackModels: BUNDLED_MODELS.OPENROUTER,
      headers: {
        "HTTP-Referer": "https://brakdag.github.io/paser-mini/",
        "X-Title": "Paser Mini",
      },
    });
  }

  /**
   * Prepares the payload for the OpenRouter /chat/completions endpoint.
   * @returns {object} The formatted payload.
   */
  _buildPayload() {
    // Surgical Extraction: Isolate system messages to enforce strict API structural rules
    const systemMessages = this.history.filter((m) => m.role === "system" || m.role === "server");
    const conversationMessages = this.history.filter((m) => m.role !== "system" && m.role !== "server");

    const formattedSystem = systemMessages
      .map((m) => {
        const content = this.formatTextForPayload(m.role, m.content, m.timestamp);
        return typeof content === "string" ? content.trim() : "";
      })
      .filter(Boolean)
      .join("\n\n");

    const payloadMessages = [];

    if (formattedSystem) {
      payloadMessages.push({
        role: "system",
        content: formattedSystem,
      });
    }

    conversationMessages.forEach(({ role: msgRole, content, timestamp }) => {
      let formattedContent = this.formatTextForPayload(msgRole, content, timestamp);

      // Adaptation: OpenRouter providers throw opaque 500 errors if content is strictly empty
      if (typeof formattedContent === "string" && formattedContent.trim() === "") {
        formattedContent = " "; // Inject space to prevent provider crash
      }

      payloadMessages.push({
        role: msgRole,
        content: formattedContent,
      });
    });

    return {
      model: this.currentModel,
      messages: payloadMessages,
      temperature: this.temperature,
      reasoning: { effort: thinkingLevel(this.configManager) },
      max_tokens: this.configManager.get("max_tokens", null) === null ? OUTPUT_LIMIT : this.getMaxOutputTokens(),
    };
  }

  /**
   * Formats an API error into a standardized Error object.
   * @param {import("../../shared/exceptions/apiError.js").TransportError} error - The caught error object.
   * @returns {Error} A formatted Error object with name "APIError".
   */
  _handleApiError(error) {
    if (
      ["AbortError", "UserInterruptException", "TimeoutError"].includes(error.name) ||
      ("code" in error && error.code === "ERR_CANCELED")
    )
      return error;
    // OpenRouter wraps provider errors deep within its response structure.
    const errorData = error.response?.data?.error;
    const providerName = errorData?.metadata?.provider_name || "Unknown Provider";

    // Absolute Extraction: Combine HTTP Status Code and Raw Provider Error for maximum clarity
    const rawProviderError = errorData?.metadata?.raw || errorData?.message;
    const httpStatus = error.response?.status || errorData?.code || "Unknown";
    const errorMsg = `[HTTP ${httpStatus}] ${rawProviderError || error.message}`;

    // Reveal the exact cause of the provider's rejection in the logs
    logger.error(`[OpenRouterAdapter] RAW API ERROR DETECTED: ${JSON.stringify(error.response?.data)}`);
    if (rawProviderError) {
      logger.error(`[OpenRouterAdapter] PROVIDER '${providerName}' RAW REJECTION: ${rawProviderError}`);
    }

    return new ApiError(errorMsg, { response: error.response, code: error.code });
  }

  /**
   * @returns {Promise<string[]>} Models offered without cost.
   */
  async _fetchModels() {
    const models = await this._readCatalog();
    this.ui?.displayInfo?.('Only free OpenRouter models are listed. Use /model "model-id" for any other.');
    return models.filter((id) => id.includes(":free"));
  }
}
