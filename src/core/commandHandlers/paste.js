import { execFile } from "child_process";
import { promisify } from "util";

const execFilePromise = promisify(execFile);

/**
 * Handles clipboard pasting into the chat session.
 */
class PasteCommands {
  /**
   * Reads system clipboard content and sends it as a single user turn.
   * @param {object} chatManager The chat manager instance.
   * @param {object} ui The terminal UI instance.
   * @param {(command: string, args: string[], options?: object) => Promise<{stdout: string}>} [executor] Optional custom execFile runner for testing.
   * @returns {Promise<boolean>} True if handled successfully.
   */
  static async handlePaste(chatManager, ui, executor = execFilePromise) {
    let content;
    try {
      ({ stdout: content } = await executor("xclip", ["-selection", "clipboard", "-o"]));
    } catch (e) {
      ui.displayError(`Error reading clipboard: ${e.message}`);
      return true;
    }
    if (!content.trim()) {
      ui.displayError("Clipboard is empty.");
      return true;
    }
    ui.displayChatMessage(chatManager.user.nickname, content);
    // Turn failures belong to the chat loop, which reports them accurately.
    await chatManager.processTurn(`<clipboard>\n${content}\n</clipboard>`);
    return true;
  }
}

export default PasteCommands;
