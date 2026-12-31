import { describeTokens } from "../../infrastructure/tokenUsage.js";
import { thinkingLevel } from "../../shared/thinkingLevels.js";
import { describeAccess, describeBudget } from "./system.js";

/** @import ChatManager from "../chatManager.js" */
/** @import TerminalUI from "../terminalUI.js" */

/**
 * @param {ChatManager} chatManager The chat manager instance.
 * @returns {string} Limit of requests per minute, and whether the user chose it.
 */
function describeRpm(chatManager) {
  const limit = chatManager.assistant.getRpmLimit?.();
  if (limit === undefined) return "N/A";
  if (chatManager.configManager.get("rpm_limit", null) !== null) return String(limit);
  return limit === Infinity ? "None (own server)" : `${limit} (default)`;
}

/**
 * @param {ChatManager} chatManager The chat manager instance.
 * @returns {string} Tokens that a request can take, chosen by the user or learned from the provider.
 */
function describeLimit({ assistant, configManager }) {
  const { limit, isLearned } = assistant.getContextUsage?.() ?? {
    limit: configManager.get("context_window_limit", 0),
    isLearned: false,
  };
  if (!limit) return "Disabled (provider limits still apply)";
  return `~${limit} tokens${isLearned ? " (what the model accepts)" : ""}`;
}

/**
 * @param {ChatManager} chatManager The chat manager instance.
 * @returns {string} Level of `/think`, and whether the user chose it.
 */
function describeThinking({ configManager }) {
  const level = thinkingLevel(configManager);
  return configManager.get("thinking_level", null) === level ? level : `${level} (default)`;
}

/**
 * Handles configuration-related commands, providing visibility into the current system settings.
 */
class ConfigCommands {
  /**
   * Displays the current system configuration, including provider, model, and resource limits.
   * @param {ChatManager} chatManager The chat manager instance.
   * @param {TerminalUI} ui The terminal UI instance.
   */
  static async handleConfig(chatManager, ui) {
    const tokenUsage = chatManager.getTokenCount();

    /** @type {Array<[string, string]>} */
    const configData = [
      ["Provider", chatManager.assistant.providerId || "Unknown"],
      ["Model", chatManager.assistant.currentModel],
      ["Temperature", String(chatManager.model.temperature)],
      ["Thinking Level", describeThinking(chatManager)],
      ["Output Budget", describeBudget(chatManager)],
      ["Rendering Mode", ui.renderingMode],
      ["Truncation Limit", describeLimit(chatManager)],
      ["RPM Limit", describeRpm(chatManager)],
      ["Execute", describeAccess(ui.bashEnabled)],
      ["Estimated Token Usage", tokenUsage],
    ];

    ui.displayInfoPanel("Current Configuration", configData);
  }

  /**
   * Displays the tokens that the provider counted.
   * @param {ChatManager} chatManager The chat manager instance.
   * @param {TerminalUI} ui The terminal UI instance.
   */
  static handleUsage(chatManager, ui) {
    const { turn, session } = chatManager.usage;
    ui.displayInfoPanel("Token Usage", [
      ["Last turn", describeTokens(turn)],
      ["Session", describeTokens(session)],
    ]);
  }
}

export default ConfigCommands;
