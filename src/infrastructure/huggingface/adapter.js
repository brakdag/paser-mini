import DEFAULT_MODELS from "../providerDefaults.js";
import OpenAICompatibleAdapter from "../openAICompatibleAdapter.js";

/** Adapter for the HuggingFace chat-completions API. */
export default class HuggingFaceAdapter extends OpenAICompatibleAdapter {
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
      apiKey: process.env.HUGGINGFACE_API_KEY,
      defaultModel: DEFAULT_MODELS.HUGGINGFACE,
      fallbackModels: ["meta-llama/Meta-Llama-3-8B-Instruct", "mistralai/Mistral-7B-Instruct-v0.2"],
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
