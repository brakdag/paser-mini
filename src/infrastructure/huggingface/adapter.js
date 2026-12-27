import DEFAULT_MODELS, { BUNDLED_MODELS } from "../providerDefaults.js";
import OpenAICompatibleAdapter from "../openAICompatibleAdapter.js";

/** Adapter for the HuggingFace chat-completions API. */
export default class HuggingFaceAdapter extends OpenAICompatibleAdapter {
  asksForUsage = true;

  /**
   * @param {object} session - Session dependencies; see OpenAICompatibleAdapter.
   * @param {object} session.ui - The UI interface.
   * @param {object} session.configManager - The configuration manager.
   * @param {string} [session.userNickname] - The user's nickname.
   * @param {string} [session.agentNickname] - The agent's nickname.
   */
  constructor(session) {
    super(session, {
      label: "HuggingFace",
      baseURL: "https://router.huggingface.co/v1",
      apiKeyEnv: "HUGGINGFACE_API_KEY",
      defaultModel: DEFAULT_MODELS.HUGGINGFACE,
      fallbackModels: BUNDLED_MODELS.HUGGINGFACE,
    });
  }

  /**
   * @returns {Promise<string[]>} Model identifiers in the order chosen by the router.
   */
  async _fetchModels() {
    const response = await this.client.get("/models");
    return response.data.data.map(({ id }) => id);
  }
}
