import DEFAULT_MODELS, { BUNDLED_MODELS } from "../providerDefaults.js";
import OpenAICompatibleAdapter from "../openAICompatibleAdapter.js";

/** @import {AdapterOptions} from "../../shared/contracts.js" */

/** Adapter for the Cerebras chat-completions API. */
export default class CerebrasAdapter extends OpenAICompatibleAdapter {
  /**
   * @param {AdapterOptions} session - What it receives from the session.
   */
  constructor(session) {
    super(session, {
      label: "Cerebras",
      baseURL: "https://api.cerebras.ai/v1",
      apiKeyEnv: "CEREBRAS_API_KEY",
      defaultModel: DEFAULT_MODELS.CEREBRAS,
      fallbackModels: BUNDLED_MODELS.CEREBRAS,
    });
  }
}
