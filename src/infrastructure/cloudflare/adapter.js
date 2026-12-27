import axios from "axios";
import DEFAULT_MODELS, { BUNDLED_MODELS } from "../providerDefaults.js";
import OpenAICompatibleAdapter from "../openAICompatibleAdapter.js";
import { environmentVariable } from "../../shared/environment.js";

/** @import {ProviderUi, Settings} from "../../shared/contracts.js" */

/** Adapter for Cloudflare Workers AI, whose routes belong to an account. */
export default class CloudflareAdapter extends OpenAICompatibleAdapter {
  asksForUsage = true;

  /**
   * @param {object} session - Session dependencies; see OpenAICompatibleAdapter.
   * @param {ProviderUi} session.ui - The UI interface.
   * @param {Settings} session.configManager - The configuration manager.
   * @param {string} [session.userNickname] - The user's nickname.
   * @param {string} [session.agentNickname] - The agent's nickname.
   */
  constructor(session) {
    const accountId = environmentVariable("CLOUDFLARE_ACCOUNT_ID");
    const accountURL = `https://api.cloudflare.com/client/v4/accounts/${accountId || ""}/ai`;
    super(session, {
      label: "Cloudflare",
      baseURL: `${accountURL}/v1`,
      apiKeyEnv: "CLOUDFLARE_API_KEY",
      defaultModel: DEFAULT_MODELS.CLOUDFLARE,
      fallbackModels: BUNDLED_MODELS.CLOUDFLARE,
    });
    if (!accountId) this.missingCredentials.push("CLOUDFLARE_ACCOUNT_ID");
    this.catalogURL = `${accountURL}/models/search`;
  }

  /**
   * Reads the native catalog, because the compatible API does not list models.
   * @returns {Promise<string[]>} Text generation models.
   */
  async _fetchModels() {
    const headers = { Authorization: `Bearer ${this.apiKey}` };
    const response = await axios.get(this.catalogURL, { headers, timeout: this.catalogTimeoutMs });
    return response.data.result
      .filter(({ task }) => task?.name === "Text Generation")
      .map(({ name }) => name)
      .sort();
  }
}
