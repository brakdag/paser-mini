/** @import ChatManager from "../chatManager.js" */
/** @import TerminalUI from "../terminalUI.js" */

/**
 * Map of specific channels to their descriptive operational modes.
 */
/** @type {Record<string, string>} */
const CHANNEL_MODES = {
  "#charla": "Casual, friendly, and conversational mode.",
  "#work": "Professional, focused, and highly efficient engineering mode.",
};

/**
 * Handles interface-related commands, including rendering modes,
 * user identity, and channel management.
 */
class InterfaceCommands {
  /**
   * Internal helper to update rendering mode and notify the UI.
   * @param {ChatManager} chatManager The chat manager instance.
   * @param {TerminalUI} ui The terminal UI instance.
   * @param {string} mode The rendering mode identifier.
   * @param {string} description The human-readable description of the mode.
   * @private
   */
  static _setRenderingMode(chatManager, ui, mode, description) {
    chatManager.setRenderingMode(mode);
    ui.displayInfo(`Rendering mode set to ${description}`);
  }

  /**
   * Sets the rendering mode to Fountain (Screenplay).
   * @param {ChatManager} chatManager The chat manager instance.
   * @param {TerminalUI} ui The terminal UI instance.
   */
  static handleFountain(chatManager, ui) {
    InterfaceCommands._setRenderingMode(chatManager, ui, "FOUNTAIN", "Fountain (Screenplay)");
  }

  /**
   * Sets the rendering mode to IRC (Default).
   * @param {ChatManager} chatManager The chat manager instance.
   * @param {TerminalUI} ui The terminal UI instance.
   */
  static handleIRC(chatManager, ui) {
    InterfaceCommands._setRenderingMode(chatManager, ui, "IRC", "IRC (Default)");
  }

  /**
   * Sets the rendering mode to Clean (Minimalist).
   * @param {ChatManager} chatManager The chat manager instance.
   * @param {TerminalUI} ui The terminal UI instance.
   */
  static handleClean(chatManager, ui) {
    InterfaceCommands._setRenderingMode(chatManager, ui, "CLEAN", "Clean (Minimalist)");
  }

  /**
   * Toggles the Immersion Mode (raw formatting in payloads).
   * @param {ChatManager} chatManager The chat manager instance.
   * @param {TerminalUI} ui The terminal UI instance.
   */
  static handleTrue(chatManager, ui) {
    const newState = !chatManager.immersionMode;
    chatManager.setImmersionMode(newState);
    ui.displayInfo(`Immersion Mode (Raw Payloads) ${newState ? "enabled" : "disabled"}.`);
  }

  /**
   * Changes the current channel topic and notifies the system.
   * @param {ChatManager} chatManager The chat manager instance.
   * @param {TerminalUI} ui The terminal UI instance.
   * @param {string} topic The new topic text.
   */
  static async handleTopic(chatManager, ui, topic) {
    ui.displaySystemMessage(`Topic changed to: ${topic}`);
    const actionMsg = `SCENE: ${topic}`;
    await chatManager.processTurn(`* ${actionMsg} *`);
  }

  /**
   * Changes the user's nickname and updates the assistant's context.
   * @param {ChatManager} chatManager The chat manager instance.
   * @param {TerminalUI} ui The terminal UI instance.
   * @param {string} newNick The new nickname to set.
   */
  static async handleNick(chatManager, ui, newNick) {
    chatManager.updateUserNickname(newNick);
    ui.displayInfo(`User nickname successfully changed to '${newNick}'`);
  }

  /**
   * Performs a roleplay action as the user.
   * @param {ChatManager} chatManager The chat manager instance.
   * @param {TerminalUI} ui The terminal UI instance.
   * @param {string} action The action text to perform.
   */
  static async handleMe(chatManager, ui, action) {
    const formattedAction = `* ${action} *`;
    ui.displayChatMessage(chatManager.user.nickname, formattedAction);
    await chatManager.processTurn(formattedAction);
  }

  /**
   * Performs a narrative action, handling Fountain and IRC modes differently.
   * @param {ChatManager} chatManager The chat manager instance.
   * @param {TerminalUI} ui The terminal UI instance.
   * @param {string} actionText The action text to perform.
   */
  static async handleAction(chatManager, ui, actionText) {
    const actionContent = `* ACTION: ${actionText} *`;
    ui.displayChatMessage("system", actionContent);
    chatManager.assistant.injectMessage("server", actionContent);
  }

  /**
   * Changes the current channel and adjusts the system mode accordingly.
   * @param {ChatManager} chatManager The chat manager instance.
   * @param {TerminalUI} ui The terminal UI instance.
   * @param {string} channel The channel name (must start with #).
   */
  static async handleJoin(chatManager, ui, channel) {
    if (ui.renderingMode !== "FOUNTAIN" && !channel.startsWith("#")) {
      ui.displayError("Channel name must start with # (e.g., /join #work)");
      return;
    }

    if (ui.renderingMode === "FOUNTAIN") {
      ui.displaySystemMessage(`Scene changed to: ${channel}`);
      await chatManager.processTurn(`* SCENE: ${channel} *`);
    } else {
      const modeDesc = CHANNEL_MODES[channel] || "General purpose mode.";
      const systemMsg = `Joined channel ${channel}. Mode: ${modeDesc}`;
      ui.displaySystemMessage(systemMsg);
      chatManager.assistant.injectMessage("server", systemMsg);
    }
  }

  /**
   * Displays the help menu with the rows of the command registry.
   * @param {TerminalUI} ui The terminal UI instance.
   * @param {Array<[string, string]>} rows The help rows, as declared by each command.
   */
  static handleHelp(ui, rows) {
    ui.displayInfoPanel("Available Commands", rows);
  }
}

export default InterfaceCommands;
