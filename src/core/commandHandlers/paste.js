import runCommand from "../../utils/runCommand.js";

/** @import ChatManager from "../chatManager.js" */
/** @import TerminalUI from "../terminalUI.js" */

/**
 * Handles clipboard pasting into the chat session.
 */
class PasteCommands {
  /**
   * Reads system clipboard content and sends it as a single user turn.
   * @param {ChatManager} chatManager The chat manager instance.
   * @param {TerminalUI} ui The terminal UI instance.
   * @param {(command: string, args: string[], options?: object) => Promise<{stdout: string}>} [executor] Optional command runner for testing.
   */
  static async handlePaste(chatManager, ui, executor = runCommand) {
    let content;
    try {
      ({ stdout: content } = await executor("xclip", ["-selection", "clipboard", "-o"]));
    } catch (e) {
      ui.displayError(`Error reading clipboard: ${e.message}`);
      return;
    }
    if (!content.trim()) {
      ui.displayError("Clipboard is empty.");
      return;
    }
    ui.displayChatMessage(chatManager.user.nickname, content);
    // Turn failures belong to the chat loop, which reports them accurately.
    await chatManager.processTurn(`<clipboard>\n${content}\n</clipboard>`);
  }
}

export default PasteCommands;
