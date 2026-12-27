import DEFAULT_MODELS, { BUNDLED_MODELS } from "../providerDefaults.js";
import OpenAICompatibleAdapter from "../openAICompatibleAdapter.js";

/** Adapter for the Cerebras chat-completions API. */
export default class CerebrasAdapter extends OpenAICompatibleAdapter {
  /**
   * @param {object} session - Session dependencies; see OpenAICompatibleAdapter.
   * @param {object} session.ui - The UI interface.
   * @param {object} session.configManager - The configuration manager.
   * @param {string} [session.userNickname] - The user's nickname.
   * @param {string} [session.agentNickname] - The agent's nickname.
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
