import { EXIT_NAMES, findCommand } from "./commandRegistry.js";
import expandShortcut from "./shortcuts.js";

/** @import ChatManager from "./chatManager.js" */
/** @import TerminalUI from "./terminalUI.js" */
/** @import {Ui} from "../shared/contracts.js" */

const INVALID_COMMAND = "Invalid command. See /help for available commands.";

/**
 * Expands a personal shortcut, reporting an invalid shortcuts file.
 * @param {ChatManager} chatManager The chat manager instance.
 * @param {Ui} ui The UI instance.
 * @param {string} userInput The raw input from the user.
 * @returns {Promise<boolean>} True if the input was a shortcut or its file was invalid.
 */
async function runShortcut(chatManager, ui, userInput) {
  let expansion;
  try {
    expansion = await expandShortcut(userInput);
  } catch (error) {
    ui.displayError(`Shortcuts: ${error.message}`);
    return true;
  }
  if (expansion === undefined) return false;
  await chatManager.processTurn(expansion);
  return true;
}

/**
 * Handles the parsing and execution of user-entered commands.
 */
class CommandHandler {
  /**
   * Initializes the CommandHandler.
   * @param {ChatManager} chatManager - The chat manager instance.
   * @param {Ui} ui - The UI instance.
   */
  constructor(chatManager, ui) {
    this.chatManager = chatManager;
    this.ui = ui;
  }

  /**
   * Checks if a command is non-blocking and can be executed without interrupting the agent turn.
   * @param {string} input - The raw input from the user.
   * @returns {boolean} True if the command is non-blocking.
   */
  isNonBlocking(input) {
    return findCommand(input.trim())?.entry.immediate === true;
  }

  /**
   * Runs a non-blocking command. Nobody waits for it, so it has to report its own failures.
   * @param {string} input - The raw input from the user.
   * @returns {Promise<void>} Completion.
   */
  async runNonBlocking(input) {
    try {
      await this.handle(input);
    } catch (error) {
      this.ui.displayError(error.message);
    }
  }

  /**
   * Stops an active turn immediately when an exit command arrives.
   * @param {string} input - Terminal command.
   * @returns {boolean} Whether exit was requested.
   */
  interruptForExit(input) {
    if (!EXIT_NAMES.includes(input.trim().toLowerCase())) return false;
    this.chatManager.requestExit();
    return true;
  }

  /**
   * Stops the active turn, including its pending request, because the user submitted something else.
   * @param {string} input - The terminal input.
   * @returns {boolean} Whether it goes before the inputs already waiting: a model change applies to them.
   */
  interruptTurn(input) {
    this.chatManager.turnProcessor.cancelPendingTurn();
    return /^\/models?(?:\s|$)/i.test(input.trim());
  }

  /**
   * Stops the message or command in progress, because the user pressed Ctrl+C.
   * @returns {boolean} Whether something was running that nobody had stopped yet.
   */
  interrupt() {
    return this.chatManager.loop.interrupt();
  }

  /**
   * Puts the pasted texts in the arguments of a command. The command itself has to be typed: the user does
   * not see the whole pasted text, so it never runs as one.
   * @param {string} text - Typed text.
   * @returns {string} Complete text.
   */
  #complete(text) {
    return this.ui.expandPastes?.(text) ?? text;
  }

  /**
   * Processes the user input to determine if it is a command and executes it.
   * @param {string} userInput - The raw input from the user.
   * @returns {Promise<boolean>} True if it was a command, false if it should be treated as a message.
   */
  async handle(userInput) {
    const input = userInput.trim();
    const found = findCommand(input);
    if (found) {
      // Only a terminal can type a command.
      const context = { cm: this.chatManager, ui: /** @type {TerminalUI} */ (this.ui), input };
      await found.entry.run({ ...context, payload: this.#complete(found.payload) });
      return true;
    }
    if (input.startsWith("/") && (await runShortcut(this.chatManager, this.ui, this.#complete(userInput)))) return true;
    if (input.startsWith("/") || input.startsWith(":")) {
      this.ui.displayError(INVALID_COMMAND);
      return true;
    }
    return false;
  }
}

export default CommandHandler;
