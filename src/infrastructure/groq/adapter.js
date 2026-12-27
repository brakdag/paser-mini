import DEFAULT_MODELS, { BUNDLED_MODELS } from "../providerDefaults.js";
import OpenAICompatibleAdapter from "../openAICompatibleAdapter.js";
import { thinkingLevel } from "../../shared/thinkingLevels.js";

/** @import {ProviderUi, Settings} from "../../shared/contracts.js" */

/** Models that accept low, medium and high efforts and cannot stop thinking; the others use different values. */
const GPT_OSS = /^openai\/gpt-oss-\d+b$/;

/** Adapter for the Groq chat-completions API. */
export default class GroqAdapter extends OpenAICompatibleAdapter {
  /**
   * @param {object} session - Session dependencies; see OpenAICompatibleAdapter.
   * @param {ProviderUi} session.ui - The UI interface.
   * @param {Settings} session.configManager - The configuration manager.
   * @param {string} [session.userNickname] - The user's nickname.
   * @param {string} [session.agentNickname] - The agent's nickname.
   */
  constructor(session) {
    super(session, {
      label: "Groq",
      baseURL: "https://api.groq.com/openai/v1",
      apiKeyEnv: "GROQ_API_KEY",
      defaultModel: DEFAULT_MODELS.GROQ,
      fallbackModels: BUNDLED_MODELS.GROQ,
    });
  }

  /**
   * @returns {object} Effort of the current model, if it accepts the levels of /think.
   */
  getPayloadExtras() {
    if (!GPT_OSS.test(this.currentModel)) return {};
    const level = thinkingLevel(this.configManager);
    return { reasoning_effort: level === "minimal" ? "low" : level };
  }
}
