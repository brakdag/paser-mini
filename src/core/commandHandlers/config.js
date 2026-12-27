import { describeTokens } from "../../infrastructure/tokenUsage.js";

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
 * Handles configuration-related commands, providing visibility into the current system settings.
 */
class ConfigCommands {
  /**
   * Displays the current system configuration, including provider, model, and resource limits.
   * @param {ChatManager} chatManager The chat manager instance.
   * @param {TerminalUI} ui The terminal UI instance.
   * @returns {Promise<boolean>} True if the operation succeeded.
   */
  static async handleConfig(chatManager, ui) {
    const tokenUsage = chatManager.getTokenCount();

    const truncLimit = chatManager.configManager.get("context_window_limit", 0);
    const truncDisplay = truncLimit === 0 ? "Disabled (provider limits still apply)" : `~${truncLimit} tokens`;

    /** @type {Array<[string, string]>} */
    const configData = [
      ["Provider", chatManager.assistant.providerId || "Unknown"],
      ["Model", chatManager.assistant.currentModel],
      ["Temperature", String(chatManager.model.temperature)],
      ["Rendering Mode", ui.renderingMode],
      ["Truncation Limit", truncDisplay],
      ["RPM Limit", describeRpm(chatManager)],
      ["Execute", ui.bashEnabled ? "ENABLED" : "DISABLED"],
      ["Estimated Token Usage", tokenUsage],
    ];

    ui.displayInfoPanel("Current Configuration", configData);
    return true;
  }

  /**
   * Displays the tokens that the provider counted.
   * @param {ChatManager} chatManager The chat manager instance.
   * @param {TerminalUI} ui The terminal UI instance.
   * @returns {boolean} The command was handled.
   */
  static handleUsage(chatManager, ui) {
    const { turn, session } = chatManager.usage;
    ui.displayInfoPanel("Token Usage", [
      ["Last turn", describeTokens(turn)],
      ["Session", describeTokens(session)],
    ]);
    return true;
  }
}

export default ConfigCommands;
