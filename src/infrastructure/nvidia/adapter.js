import DEFAULT_MODELS from "../providerDefaults.js";
import { contextSettings } from "../contextBudget.js";
import OpenAICompatibleAdapter from "../openAICompatibleAdapter.js";
import modelProfile from "./modelProfiles.js";
import { thinkingLevel } from "../../shared/thinkingLevels.js";

/**
 * Adapter for every chat model hosted by NVIDIA.
 * Differences between models belong in modelProfiles.js, not in separate adapters.
 */
export default class NvidiaAdapter extends OpenAICompatibleAdapter {
  /** Replies cut by max_tokens stay usable, as in complete JSON responses. */
  finishReasons = ["stop", "length"];

  /**
   * @param {object} session - Session dependencies; see OpenAICompatibleAdapter.
   * @param {object} session.ui - The UI interface.
   * @param {object} session.configManager - The configuration manager.
   * @param {string} [session.userNickname] - The user's nickname.
   * @param {string} [session.agentNickname] - The agent's nickname.
   */
  constructor(session) {
    super(session, {
      label: "Nvidia",
      baseURL: "https://integrate.api.nvidia.com/v1",
      apiKeyEnv: "NVIDIA_API_KEY",
      defaultModel: DEFAULT_MODELS.NVIDIA,
    });
  }

  /**
   * @returns {object} Payload fields specific to the current model.
   */
  getPayloadExtras() {
    const { extras, efforts } = modelProfile(this.currentModel);
    return {
      ...structuredClone(extras),
      ...(efforts ? { reasoning_effort: efforts.get(thinkingLevel(this.configManager)) } : {}),
    };
  }

  /**
   * @returns {number} Configured output limit, or the model's own default.
   */
  getMaxOutputTokens() {
    const { maxTokens, charsPerToken } = modelProfile(this.currentModel);
    return contextSettings(0, this.configManager.get("max_tokens", maxTokens), charsPerToken).output;
  }

  /**
   * @returns {number} The characters per token of the current model.
   */
  getCharsPerToken() {
    return modelProfile(this.currentModel).charsPerToken;
  }

  /**
   * Removes inline reasoning before the reply is stored, displayed or parsed for tools.
   * @param {string} text - Raw or stored reply.
   * @returns {string} Reply without reasoning blocks.
   */
  normalizeResponseText(text) {
    if (typeof text !== "string") return super.normalizeResponseText(text);
    const cleaned = text
      .replace(/^\s*<think>[\s\S]*?<\/think>/i, "")
      .replace(/<(thought|reasoning)>[\s\S]*?<\/\1>/gi, "");
    // Immersed IRC replies keep their leading code indentation.
    return super.normalizeResponseText(
      this.immersionMode && this.renderingMode === "IRC" ? cleaned.trimEnd() : cleaned.trim(),
    );
  }
}
