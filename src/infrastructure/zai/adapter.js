import DEFAULT_MODELS, { BUNDLED_MODELS } from "../providerDefaults.js";
import OpenAICompatibleAdapter from "../openAICompatibleAdapter.js";
import { contextSettings } from "../contextBudget.js";
import { environmentVariable } from "../../shared/environment.js";
import { thinkingLevel } from "../../shared/thinkingLevels.js";

/** @import {ProviderUi, Settings} from "../../shared/contracts.js" */

const CODING_URL = "https://api.z.ai/api/coding/paas/v4";
const STANDARD_URL = "https://api.z.ai/api/paas/v4";
const MAX_TOKENS = 8192;
const DEFAULT_EFFORT = "low";

/** Effort for each thinking level: since GLM-5.3 only low, high and max are accepted, and thinking cannot stop. */
const EFFORTS = new Map([
  ["minimal", "low"],
  ["low", "low"],
  ["medium", "high"],
  ["high", "high"],
]);

/**
 * Chooses the endpoint: explicit URL, coding plan or standard API.
 * @param {Settings} [configManager] - Configuration storage.
 * @returns {string} API root.
 */
function resolveBaseURL(configManager) {
  const variable = environmentVariable("ZAI_BASE_URL");
  if (variable) return variable.trim();
  const configured = configManager?.get?.("zai_base_url");
  if (configured && typeof configured === "string") return configured.trim();
  const codingPlan = environmentVariable("ZAI_CODING_PLAN") || configManager?.get?.("zai_coding_plan");
  return codingPlan === true || codingPlan === "true" || codingPlan === "1" ? CODING_URL : STANDARD_URL;
}

/** Adapter for Z.AI, which receives the system prompt outside the stored history. */
export default class ZaiAdapter extends OpenAICompatibleAdapter {
  systemInstructionInHistory = false;

  supportsStreaming = false;

  /**
   * @param {object} session - Session dependencies; see OpenAICompatibleAdapter.
   * @param {ProviderUi} session.ui - The UI interface.
   * @param {Settings} session.configManager - The configuration manager.
   * @param {string} [session.userNickname] - The user's nickname.
   * @param {string} [session.agentNickname] - The agent's nickname.
   */
  constructor(session) {
    super(session, {
      label: "Z.AI",
      baseURL: resolveBaseURL(session.configManager),
      apiKeyEnv: "ZAI_API_KEY",
      defaultModel: DEFAULT_MODELS.ZAI,
      fallbackModels: BUNDLED_MODELS.ZAI,
    });
  }

  /**
   * @returns {object} Payload with the system prompt as its first message.
   */
  _buildPayload() {
    const payload = super._buildPayload();
    if (this.systemInstruction && payload.messages[0]?.role !== "system") {
      payload.messages.unshift({ role: "system", content: this.systemInstruction });
    }
    return payload;
  }

  /**
   * @returns {object} Reasoning settings and explicit non-streaming mode.
   */
  getPayloadExtras() {
    // The effort stays low until the user sets a level, instead of using the common default.
    const configured = this.configManager.get("thinking_level", null) !== null;
    const effort = configured ? EFFORTS.get(thinkingLevel(this.configManager)) : DEFAULT_EFFORT;
    return { thinking: { type: "enabled" }, reasoning_effort: effort, stream: false };
  }

  /**
   * @returns {number} Configured output limit, or the default for Z.AI.
   */
  getMaxOutputTokens() {
    return contextSettings(0, this.configManager.get("max_tokens", MAX_TOKENS), this.getCharsPerToken()).output;
  }

  /**
   * @returns {Promise<string[]>} Model identifiers in catalog order.
   */
  async _fetchModels() {
    return this._readCatalog();
  }
}
