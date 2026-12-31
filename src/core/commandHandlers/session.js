import fs from "fs/promises";
import { conversationDate } from "../conversationKeeper.js";

/** @import ChatManager from "../chatManager.js" */
/** @import TerminalUI from "../terminalUI.js" */

/** Characters of the first message of a conversation in the menu, to take one row. */
const MAX_TITLE = 50;

/**
 * Handles session-related commands, including history rewriting
 * and payload saving.
 */
class SessionCommands {
  /**
   * Goes on with a saved conversation, chosen by its number or from a menu. The current one stays saved.
   * @param {ChatManager} chatManager The chat manager instance.
   * @param {TerminalUI} ui The terminal UI instance.
   * @param {string} choice Number of the conversation, or nothing to show the menu.
   */
  static async handleContinue(chatManager, ui, choice) {
    const { conversation } = chatManager.loop;
    const saved = conversation.list();
    if (!saved.length) {
      ui.displayInfo("There is no other conversation saved in this project.");
      return;
    }
    let number = choice;
    if (!number) {
      const rows = saved.map((entry) => {
        const title = entry.title.replace(/\s+/g, " ").slice(0, MAX_TITLE).toWellFormed();
        return `${conversationDate(entry)}  ${title}`;
      });
      ui.displayMenu("Saved Conversations", rows);
      const answer = await ui.requestInput("Conversation: ");
      if (answer === null) return;
      number = answer;
    }
    const chosen = /^\d+$/.test(number) ? saved[Number(number)] : undefined;
    if (chosen) conversation.resume(chosen);
    else ui.displayError("Invalid conversation. Use its number in the menu of /continue.");
  }

  /**
   * Rewrites the last complete turn through the session's transactional operation.
   * @param {ChatManager} chatManager The chat manager instance.
   * @param {TerminalUI} ui The terminal UI instance.
   * @param {string} newMessage The new message to send after rewriting.
   */
  static async handleRewrite(chatManager, ui, newMessage) {
    if (await chatManager.rewriteLastTurn(newMessage)) {
      ui.displayInfo("Last turn rewritten.");
    }
  }

  /**
   * Asks the model to go on with the task that the user stopped, maybe to do a part of it by hand.
   * @param {ChatManager} chatManager The chat manager instance.
   * @param {TerminalUI} ui The terminal UI instance.
   */
  static async handleResume(chatManager, ui) {
    const message =
      "Go on with the task. I may have changed something meanwhile, such as a file or the page in the browser, " +
      "so look at the current state first.";
    ui.displayChatMessage(chatManager.user.nickname, message);
    await chatManager.processTurn(message);
  }

  /**
   * Saves the last request payload to a JSON file for debugging purposes.
   * @param {ChatManager} chatManager The chat manager instance.
   * @param {TerminalUI} ui The terminal UI instance.
   * @param {string} filename The filename to save the payload to.
   */
  static async handleSavePayload(chatManager, ui, filename) {
    const { lastPayload } = chatManager.assistant;
    if (!lastPayload) {
      ui.displayError("No request payload available to save.");
      return;
    }
    try {
      await fs.writeFile(filename, JSON.stringify(lastPayload, null, 4), "utf8");
      ui.displayInfo(`Last request payload saved to ${filename}`);
    } catch (e) {
      ui.displayError(`Error saving payload: ${e.message}`);
    }
  }

  /**
   * Injects a predefined context-recovery prompt into the chat.
   * @param {ChatManager} chatManager The chat manager instance.
   * @param {TerminalUI} ui The terminal UI instance.
   */
  static async handleInjectContext(chatManager, ui) {
    const contextPrompt = "Read the last messages from the log ./.paser-mini/log/session.log to get into context.";
    ui.displayChatMessage(chatManager.user.nickname, contextPrompt);
    await chatManager.processTurn(contextPrompt);
  }
}

export default SessionCommands;
