import DEFAULT_MODELS from "../providerDefaults.js";
import OpenAICompatibleAdapter from "../openAICompatibleAdapter.js";

/** Adapter for the ZenMux chat-completions API. */
export default class ZenMuxAdapter extends OpenAICompatibleAdapter {
  /**
   * @param {object} session - Session dependencies; see OpenAICompatibleAdapter.
   * @param {object} session.ui - The UI interface.
   * @param {object} session.configManager - The configuration manager.
   * @param {string} [session.userNickname] - The user's nickname.
   * @param {string} [session.agentNickname] - The agent's nickname.
   */
  constructor(session) {
    super(session, {
      label: "ZenMux",
      baseURL: "https://zenmux.ai/api/v1",
      apiKey: process.env.ZENMUX_API_KEY,
      defaultModel: DEFAULT_MODELS.ZENMUX,
      fallbackModels: ["google/gemini-3.1-pro-preview"],
    });
  }
}
