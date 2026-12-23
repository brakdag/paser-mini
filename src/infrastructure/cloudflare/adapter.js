import axios from "axios";
import DEFAULT_MODELS from "../providerDefaults.js";
import OpenAICompatibleAdapter from "../openAICompatibleAdapter.js";

const FALLBACK_MODELS = [
  "@cf/meta/llama-3.1-8b-instruct",
  "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
  "@cf/meta/llama-3.2-1b-instruct",
  "@cf/meta/llama-3.2-3b-instruct",
  "@cf/qwen/qwq-32b",
  "@cf/deepseek-ai/deepseek-r1-distill-qwen-32b",
];

/** Adapter for Cloudflare Workers AI, whose routes belong to an account. */
export default class CloudflareAdapter extends OpenAICompatibleAdapter {
  /**
   * @param {object} session - Session dependencies; see OpenAICompatibleAdapter.
   * @param {object} session.ui - The UI interface.
   * @param {object} session.configManager - The configuration manager.
   * @param {string} [session.userNickname] - The user's nickname.
   * @param {string} [session.agentNickname] - The agent's nickname.
   */
  constructor(session) {
    const accountURL = `https://api.cloudflare.com/client/v4/accounts/${process.env.CLOUDFLARE_ACCOUNT_ID}/ai`;
    super(session, {
      label: "Cloudflare",
      baseURL: `${accountURL}/v1`,
      apiKey: process.env.CLOUDFLARE_API_KEY,
      defaultModel: DEFAULT_MODELS.CLOUDFLARE,
      fallbackModels: FALLBACK_MODELS,
    });
    this.catalogURL = `${accountURL}/models/search`;
  }

  /**
   * Reads the native catalog, because the compatible API does not list models.
   * @returns {Promise<string[]>} Text generation models.
   */
  async _fetchModels() {
    const response = await axios.get(this.catalogURL, { headers: { Authorization: `Bearer ${this.apiKey}` } });
    return response.data.result
      .filter(({ task }) => task?.name === "Text Generation")
      .map(({ name }) => name)
      .sort();
  }
}
