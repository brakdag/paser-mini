import DEFAULT_MODELS, { BUNDLED_MODELS } from "../providerDefaults.js";
import OpenAICompatibleAdapter from "../openAICompatibleAdapter.js";

/** @import {AdapterOptions} from "../../shared/contracts.js" */

/** Adapter for the ZenMux chat-completions API. */
export default class ZenMuxAdapter extends OpenAICompatibleAdapter {
  asksForUsage = true;

  /**
   * @param {AdapterOptions} session - What it receives from the session.
   */
  constructor(session) {
    super(session, {
      label: "ZenMux",
      baseURL: "https://zenmux.ai/api/v1",
      apiKeyEnv: "ZENMUX_API_KEY",
      defaultModel: DEFAULT_MODELS.ZENMUX,
      fallbackModels: BUNDLED_MODELS.ZENMUX,
    });
  }
}
