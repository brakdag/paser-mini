import DEFAULT_MODELS, { BUNDLED_MODELS } from "../providerDefaults.js";
import OpenAICompatibleAdapter from "../openAICompatibleAdapter.js";

/** @import {AdapterOptions} from "../../shared/contracts.js" */

/** Adapter for the HuggingFace chat-completions API. */
export default class HuggingFaceAdapter extends OpenAICompatibleAdapter {
  asksForUsage = true;

  /**
   * @param {AdapterOptions} session - What it receives from the session.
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
    return this._readCatalog();
  }
}
