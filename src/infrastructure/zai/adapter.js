import DEFAULT_MODELS from "../providerDefaults.js";
import OpenAICompatibleAdapter from "../openAICompatibleAdapter.js";

const CODING_URL = "https://api.z.ai/api/coding/paas/v4";
const STANDARD_URL = "https://api.z.ai/api/paas/v4";
const MAX_TOKENS = 8192;

/**
 * Chooses the endpoint: explicit URL, coding plan or standard API.
 * @param {object} [configManager] - Configuration storage.
 * @returns {string} API root.
 */
function resolveBaseURL(configManager) {
  if (process.env.ZAI_BASE_URL) return process.env.ZAI_BASE_URL.trim();
  const configured = configManager?.get?.("zai_base_url");
  if (configured && typeof configured === "string") return configured.trim();
  const codingPlan = process.env.ZAI_CODING_PLAN || configManager?.get?.("zai_coding_plan");
  return [true, "true", "1"].includes(codingPlan) ? CODING_URL : STANDARD_URL;
}

/** Adapter for Z.AI, which receives the system prompt outside the stored history. */
export default class ZaiAdapter extends OpenAICompatibleAdapter {
  systemInstructionInHistory = false;

  supportsStreaming = false;

  /**
   * @param {object} session - Session dependencies; see OpenAICompatibleAdapter.
   * @param {object} session.ui - The UI interface.
   * @param {object} session.configManager - The configuration manager.
   * @param {string} [session.userNickname] - The user's nickname.
   * @param {string} [session.agentNickname] - The agent's nickname.
   */
  constructor(session) {
    super(session, {
      label: "Z.AI",
      baseURL: resolveBaseURL(session.configManager),
      apiKey: process.env.ZAI_API_KEY,
      defaultModel: DEFAULT_MODELS.ZAI,
      fallbackModels: ["glm-5.2", "glm-5.1", "glm-5", "glm-5-turbo"],
    });
  }

  /**
   * @returns {object} Payload with the system prompt as its first message.
   */
  _buildPayload() {
    const payload = super._buildPayload();
    if (this.systemInstruction && payload.messages[0]?.role !== "system") {
      payload.messages.unshift({ role: "system", content: this.systemInstruction });
    }
    return payload;
  }

  /**
   * @returns {object} Reasoning settings and explicit non-streaming mode.
   */
  getPayloadExtras() {
    return { thinking: { type: "enabled" }, reasoning_effort: "low", stream: false };
  }

  /**
   * @returns {number} Fixed output reserve.
   */
  getMaxOutputTokens() {
    return MAX_TOKENS;
  }

  /**
   * @returns {Promise<string[]>} Model identifiers in catalog order.
   */
  async _fetchModels() {
    const response = await this.client.get("/models");
    return response.data.data.map(({ id }) => id);
  }
}
