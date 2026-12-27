import chalk from "chalk";
import ResponsePreview from "./responsePreview.js";
import renderer from "./terminalRenderer.js";
import IRCFormatter from "../utils/ircFormatter.js";
import terminalText from "../utils/terminalText.js";
import visibleText from "../utils/visibleText.js";
import { TerminalInput } from "./terminalInput.js";
import sessionLogger from "./sessionLogger.js";
import IRCFormat from "../formats/ircFormat.js";
import CleanFormat from "../formats/cleanFormat.js";
import FountainFormat from "../formats/fountainFormat.js";

/** @import ChatManager from "./chatManager.js" */
/** @import {Identity, ModelIdentity, ShellAccess, Ui} from "../shared/contracts.js" */
/** @import CommandHandler from "./commandHandler.js" */
/** @import {SshResult} from "./sshSession.js" */

/** Characters of the arguments of a tool that are shown while it runs, to take a single row. */
const MAX_ACTIVITY_DETAIL = 40;

const PERMISSION_ANSWERS = "y: yes · a: always in this session · Enter: no · or write what to do instead";

/**
 * Manages the terminal user interface, including message display,
 * tool monitoring, and input handling. Every display method filters its
 * arguments with terminalText, because they may come from a model or a file.
 * @implements {Ui}
 */
class TerminalUI {
  /**
   * Gets the current input queue from the TerminalInput module.
   * @returns {string[]} The queue of pending inputs.
   */
  get inputQueue() {
    return this.input.inputQueue;
  }

  /**
   * Initializes the TerminalUI instance with default settings.
   */
  constructor() {
    this.input = new TerminalInput();
    this.preview = new ResponsePreview(process.stderr, this.input);
    this.input.preview = this.preview;
    this.user = { nickname: "user" };
    this.model = { nickname: "paser_mini" };
    this.renderingMode = "IRC";

    /** @type {Record<string, IRCFormat|CleanFormat|FountainFormat>} */
    this.formatPlugins = {
      IRC: new IRCFormat(),
      CLEAN: new CleanFormat(),
      FOUNTAIN: new FountainFormat(),
    };
    this.activePlugin = this.formatPlugins.IRC;
    /** @type {ShellAccess} */
    this.bashEnabled = false;
  }

  /**
   * Injects the command handler to allow non-blocking command execution.
   * @param {object} handler The command handler instance.
   */
  setCommandHandler(handler) {
    this.input.commandHandler = /** @type {CommandHandler} */ (handler);
  }

  /**
   * Sets the rendering mode for the UI.
   * @param {string} mode The rendering mode to set (e.g., 'IRC', 'FOUNTAIN', 'CLEAN').
   */
  setRenderingMode(mode) {
    this.renderingMode = mode;
    this.activePlugin = this.formatPlugins[mode] || this.formatPlugins.IRC;
  }

  /**
   * Enables or disables bash mode.
   * @param {ShellAccess} enabled The bash enablement state.
   */
  setBashEnabled(enabled) {
    this.bashEnabled = enabled;
  }

  /**
   * Sets the agent nickname and propagates the change to the config.
   * @param {string} newNick The new nickname of the agent.
   * @param {ChatManager|null} [chatManager] The chat manager instance for persistence.
   */
  setAgentNickname(newNick, chatManager = null) {
    this.model.nickname = newNick;
    if (chatManager) {
      chatManager.configManager.save("agent_nickname", newNick);
    }
  }

  /**
   * Writes a message to the session log.
   * @param {string} text The text to write to the log.
   */
  writeToLog(text) {
    sessionLogger.writeToLog(text);
  }

  /**
   * Formats markdown text using the TerminalRenderer.
   * @param {string} text The markdown text to format.
   * @returns {string} The formatted markdown text.
   */
  formatMarkdown(text) {
    return renderer.formatMarkdown(text);
  }

  /**
   * Formats a system message using the active plugin.
   * @param {string} text The system message text.
   * @returns {string} The formatted system message string.
   */
  formatSystemMessage(text) {
    return this.activePlugin.formatSystem(text);
  }

  /**
   * Sets the shared user and model identity objects.
   * @param {Identity} user The user identity object.
   * @param {ModelIdentity} model The model identity object.
   */
  setIdentities(user, model) {
    this.user = user;
    this.model = model;
  }

  /**
   * Shows transient progress on stderr; the completed response is rendered once.
   * @param {string} text - Accumulated response, or empty to clear the preview.
   */
  previewResponse(text) {
    this.preview.update(text);
  }

  /**
   * Says what is happening, in a line that is erased when it ends or when something else is shown.
   * @param {string} text - Activity, or empty when it ends.
   * @param {string} [hint] - What the user can do about it.
   */
  showActivity(text, hint = "Ctrl+C stops it.") {
    this.preview.notify(text && `${text}. ${hint}`);
  }

  /** Removes transient text before permanent output; what is still going on is shown again below it. */
  _prepareOutput() {
    this.preview.clear();
    this.input.clearCurrentLine();
    queueMicrotask(() => this.preview.restore());
  }

  /**
   * Displays a chat message in the terminal and logs it.
   * @param {string} nickname The nickname of the sender.
   * @param {string} text The message text.
   * @param {string|null} [timestamp] Optional override for the timestamp.
   */
  displayChatMessage(nickname, text, timestamp = null) {
    this._prepareOutput();
    const sender = terminalText(nickname);
    const plainText = terminalText(text).trim();
    const ts = timestamp || IRCFormatter.getTimestamp();

    // 1. Colored format for the terminal (with timestamp). Only the model writes Markdown.
    const body = nickname === this.model.nickname ? renderer.formatMarkdown(plainText) : plainText;
    const line = IRCFormatter.formatTerminalMessage(sender, body, this.model.nickname, ts);
    process.stdout.write(`${line}\n`);

    // 2. Plain format for the log (with timestamp)
    const logText = this.activePlugin.formatMessage(sender, plainText, ts);
    this.writeToLog(logText);
  }

  /**
   * Displays a message exactly as it is, such as the output of a command with its colours.
   * @param {string} text The message to display.
   */
  displayMessage(text) {
    this._prepareOutput();
    process.stdout.write(`${terminalText(text, { keepStyles: true })}\n`);
  }

  /**
   * Displays a raw message bypassing the markdown renderer to preserve formatting and default color.
   * @param {string} text The message to display.
   */
  displayRawMessage(text) {
    this._prepareOutput();
    const plainText = terminalText(text);
    process.stdout.write(`${plainText}\n`);
    this.writeToLog(this.activePlugin.formatSystem(plainText));
  }

  /**
   * Displays a thought message in a specific style.
   * @param {string} text The thought text to display.
   */
  displayThought(text) {
    this._prepareOutput();
    process.stdout.write(`${chalk.green.italic(`🗬  ${terminalText(text)}`)}\n`);
  }

  /**
   * Displays an information message in the terminal.
   * @param {string} text The info message to display.
   */
  displayInfo(text) {
    this._prepareOutput();
    const plainText = terminalText(text);
    process.stdout.write(`${chalk.blue("ℹ ") + chalk.cyan(plainText)}\n`);
    this.writeToLog(this.activePlugin.formatSystem(`INFO: ${plainText}`));
  }

  /**
   * Displays an error message in the terminal.
   * @param {string} text The error message to display.
   */
  displayError(text) {
    this._prepareOutput();
    const plainText = terminalText(text);
    process.stdout.write(`${chalk.red("✖ ") + chalk.red.bold(plainText)}\n`);
    this.writeToLog(this.activePlugin.formatSystem(`ERROR: ${plainText}`));
  }

  /**
   * Displays a system message by routing it through displayChatMessage.
   * @param {string} text The system message to display.
   */
  displaySystemMessage(text) {
    this.displayChatMessage("system", `*** ${text}`);
  }

  /**
   * Displays a formatted info panel in the terminal.
   * @param {string} title The title of the panel.
   * @param {Array<[string, string]>} data The key-value pairs to display.
   */
  displayInfoPanel(title, data) {
    const rows = data.map(([key, value]) => /** @type {[string, string]} */ ([terminalText(key), terminalText(value)]));
    const renderedPanel = renderer.renderInfoPanel(terminalText(title), rows);
    this._prepareOutput();
    process.stdout.write(renderedPanel);
  }

  /**
   * Displays a formatted menu panel with indexed options.
   * @param {string} title The title of the menu.
   * @param {string[]} items The list of options to display.
   */
  displayMenu(title, items) {
    const renderedMenu = renderer.renderMenu(
      terminalText(title),
      items.map((item) => terminalText(item)),
    );
    this._prepareOutput();
    process.stdout.write(renderedMenu);
  }

  /**
   * Shows a tool while it runs.
   * @param {string} name The name of the tool.
   * @param {string} [detail] The detail of the operation.
   */
  startToolMonitoring(name, detail = "") {
    this.showActivity(`Running ${name} (${detail.replace(/\s+/g, " ").slice(0, MAX_ACTIVITY_DETAIL)})`);
  }

  /**
   * Displays the final status of a tool operation.
   * @param {string} name The name of the tool.
   * @param {boolean} success Whether the operation was successful.
   * @param {string} [detail] The detail of the operation.
   */
  displayToolStatus(name, success, detail = "") {
    this._prepareOutput();
    const statusIcon = success ? "✓" : "✗";
    const statusColor = success ? chalk.green : chalk.red;
    const ts = IRCFormatter.getTimestamp();

    const nickname = terminalText(this.model.nickname);
    const actionText = `* ${terminalText(name)} (${terminalText(detail)})`;

    // 1. Colored message for the terminal (with timestamp and status)
    const line = IRCFormatter.formatTerminalAction(nickname, actionText, statusColor(statusIcon), ts);
    process.stdout.write(`${line}\n`);

    // 2. Plain message for the log (with timestamp and status)
    this.writeToLog(this.activePlugin.formatAction(nickname, `${actionText} ${statusIcon}`));
  }

  /**
   * Shows a tool that ended.
   * @param {string} name The name of the tool.
   * @param {boolean} success Whether the operation was successful.
   * @param {string} [detail] The detail of the operation.
   */
  endToolMonitoring(name, success, detail) {
    this.showActivity("");
    this.displayToolStatus(name, success, detail);
  }

  /**
   * Clears the terminal screen, except what is still going on.
   */
  clear() {
    this.preview.clear();
    this.input.clearScreen();
    this.preview.restore();
  }

  /**
   * Initializes the terminal input handler.
   */
  initInput() {
    this.input.init();
  }

  /** Releases the input and removes what was transient. */
  close() {
    this.showActivity("");
    this.input.close();
  }

  /**
   * Requests input from the user with a given prompt.
   * @param {string} [prompt] The prompt to display.
   * @returns {string|null|Promise<string|null>} The user's input string.
   */
  requestInput(prompt = "> ") {
    return this.input.requestInput(prompt);
  }

  /**
   * Puts back the pasted texts that a line mentions.
   * @param {string} line - Line as the user typed it.
   * @returns {string} Complete text.
   */
  expandPastes(line) {
    return this.input.expandPastes(line);
  }

  /**
   * Gives a remote operation exclusive terminal input until it finishes.
   * @param {Parameters<TerminalInput["withTerminal"]>[0]} session - Remote terminal session.
   * @param {(output: (text: string) => void) => Promise<SshResult>} operation - Terminal operation to await.
   * @returns {Promise<SshResult>} Captured remote result.
   */
  withTerminal(session, operation) {
    return this.input.withTerminal(session, operation);
  }

  /**
   * Requests a yes/no confirmation from the user.
   * @param {string} message The confirmation message.
   * @returns {Promise<boolean>} True if confirmed, false otherwise.
   */
  async getConfirmation(message) {
    return this.input.getConfirmation(terminalText(message));
  }

  /**
   * Shows what a tool would run, complete, and asks the user.
   * @param {string} action - Command, or call of a tool.
   * @returns {Promise<{isAllowed: boolean, reason?: string}>} Decision, with what the user wrote instead of it.
   */
  async askPermission(action) {
    this._prepareOutput();
    const command = visibleText(action);
    const answer = await this.input.ask(
      `${chalk.yellow("⚠ The agent wants to run:")}\n${command.replace(/^/gm, "    ")}\n${PERMISSION_ANSWERS}`,
    );
    const isAlways = /^(a|always)$/i.test(answer ?? "");
    const isAllowed = isAlways || /^(y|yes|s|si|sí)$/i.test(answer ?? "");
    this.writeToLog(this.activePlugin.formatSystem(`${isAllowed ? "ALLOWED" : "NOT ALLOWED"}: ${command}`));
    if (isAlways) {
      this.setBashEnabled(true);
      this.displayInfo("The agent runs commands without asking until you exit. /execute ask changes it.");
    }
    return isAllowed || !answer || /^no?$/i.test(answer) ? { isAllowed } : { isAllowed, reason: answer };
  }

  /**
   * Generates the log session resumption string.
   * @returns {string} The formatted log opened string, or nothing without a log.
   */
  getLogOpenedString() {
    if (!sessionLogger.available) return "";
    const now = new Date();
    const datePart = now.toDateString();
    const [, month, day, year] = datePart.split(" ");
    return `--- Log ${month} ${day} ${year} resumed from ./.paser-mini/log/session.log`;
  }
}

export default TerminalUI;
