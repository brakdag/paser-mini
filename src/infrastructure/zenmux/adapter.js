import DEFAULT_MODELS, { BUNDLED_MODELS } from "../providerDefaults.js";
import OpenAICompatibleAdapter from "../openAICompatibleAdapter.js";

/** @import {ProviderUi, Settings} from "../../shared/contracts.js" */

/** Adapter for the ZenMux chat-completions API. */
export default class ZenMuxAdapter extends OpenAICompatibleAdapter {
  asksForUsage = true;

  /**
   * @param {object} session - Session dependencies; see OpenAICompatibleAdapter.
   * @param {ProviderUi} session.ui - The UI interface.
   * @param {Settings} session.configManager - The configuration manager.
   * @param {string} [session.userNickname] - The user's nickname.
   * @param {string} [session.agentNickname] - The agent's nickname.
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
