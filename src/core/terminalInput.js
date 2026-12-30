import readline from "readline";
import terminalText from "../utils/terminalText.js";

/** @import CommandHandler from "./commandHandler.js" */
/** @import {SshResult} from "./sshSession.js" */

/** In this mode the terminal marks what is pasted. Without it, each pasted line break looks like Enter. */
const PASTE_MODE = { on: "\x1b[?2004h", off: "\x1b[?2004l" };

/** Mentions a pasted text in the line being edited. Its end is optional, because the user may erase it by mistake. */
const PASTE_MENTION = /\[Pasted #(\d+):(?: \d+ lines\]?)?/g;

/**
 * Handles reading input from the terminal using the readline interface.
 */
export class TerminalInput {
  /**
   * Pasted texts of several lines. The edited line only mentions them: readline cannot edit line breaks,
   * and Node 26 returns such a line with its rows in reverse order.
   * @type {string[]}
   */
  #pastes = [];

  /** Whether the question that waits for an answer was made in the middle of a turn. */
  #isAsking = false;

  /** Whether the last key was a Ctrl+C that asked for another one to exit. */
  #exitWarned = false;

  /**
   * Initializes the TerminalInput instance.
   */
  constructor() {
    /** @type {readline.Interface|null} */
    this.rl = null;
    /** @type {string[]} */
    this.inputQueue = [];
    this.inputResolver = null;
    /** @type {((answer: string|null) => void)|null} Receives the next line, before commands and the queue. */
    this.confirmationResolver = null;
    /** @type {CommandHandler|null} */
    this.commandHandler = null;
    /** @type {import("./responsePreview.js").default|null} Response that is arriving, which goes above the line. */
    this.preview = null;
    this.closed = false;
  }

  /**
   * Initializes the readline interface and sets up the line event listener.
   * @returns {void}
   */
  init() {
    if (this.rl || this.closed) return;
    this.rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout,
      terminal: Boolean(process.stdin.isTTY),
    });

    // After Ctrl+Z and fg, readline leaves the input paused, and without input the application would end.
    this.rl.on("SIGCONT", () => {
      this.rl?.resume();
      this.#setPasteMode(true);
      // Readline still has to write its line.
      queueMicrotask(() => this.preview?.restore());
    });
    this.rl.once("close", () => {
      this.closed = true;
      this.#resolvePending();
    });
    this.rl.on("line", (line) => this.#receive(line));
    if (this.rl.terminal) this.#separatePastes();
    this.#setPasteMode(true);
  }

  /**
   * Gives a line to the question that waits for it. In the middle of a turn, a command does not answer anything.
   * @param {string} line - Line as the user typed it.
   * @returns {boolean} Whether it was the answer.
   */
  #answer(line) {
    const resolve = this.confirmationResolver;
    if (!resolve) return false;
    this.confirmationResolver = null;
    const isCommand = this.#isAsking && /^\s*[/!]/.test(line);
    this.#isAsking = false;
    resolve(isCommand ? null : line);
    return !isCommand;
  }

  /**
   * Delivers a submitted line to whoever waits for it. While the agent works, it also interrupts its turn.
   * @param {string} line - Line as the user typed it.
   * @returns {Promise<void>} Delivery, or completion of a command that does not wait for the agent.
   */
  async #receive(line) {
    if (this.#answer(line)) return;
    const trimmed = line.trim();
    if (!trimmed) return;
    // Command handlers normalize built-ins; personal shortcuts retain their literal payload.
    const submitted = trimmed.startsWith("/") ? line.trimStart() : trimmed;

    if (this.commandHandler?.interruptForExit?.(trimmed)) return;

    // Nobody waits for a line while the agent works. Some commands do not have to interrupt it.
    if (!this.inputResolver && this.commandHandler?.isNonBlocking(trimmed)) {
      await this.commandHandler.runNonBlocking(trimmed);
      return;
    }

    this.#deliver(submitted, this.commandHandler?.interruptTurn(trimmed));
  }

  /**
   * Reacts to Ctrl+C. What is running stops, and the conversation goes on. With nothing to stop, it has to be
   * repeated to exit, because the response may have ended just before.
   */
  #interrupt() {
    const { commandHandler } = this;
    if (commandHandler?.interrupt()) {
      // What was typed stays in the line, unless it answers the command that stops, as in the menu of /connect.
      if (this.inputResolver || this.confirmationResolver)
        this.#edit(() => Object.assign(Object(this.rl), { line: "", cursor: 0 }));
      this.#resolvePending();
      return;
    }
    if (commandHandler && this.inputResolver && !this.#exitWarned) {
      this.#exitWarned = true;
      commandHandler.ui.displayInfo("Press Ctrl+C again to exit.");
      this.#showPrompt();
      return;
    }
    this.preview?.clear();
    if (this.inputResolver) this.clearCurrentLine();
    this.close();
    process.emit("SIGINT");
  }

  /**
   * Hands an input to the chat, or leaves it waiting until the interrupted turn ends.
   * @param {string} submitted
   * @param {boolean} [goesFirst] - Whether it goes before the ones already waiting.
   */
  #deliver(submitted, goesFirst) {
    if (this.inputResolver) {
      const resolve = this.inputResolver;
      this.inputResolver = null;
      resolve(submitted);
    } else if (goesFirst) {
      this.inputQueue.unshift(submitted);
    } else {
      this.inputQueue.push(submitted);
    }
  }

  /**
   * Asks the terminal to mark what is pasted, or to stop doing it.
   * @param {boolean} active - Whether pasted text is marked.
   */
  #setPasteMode(active) {
    if (this.rl?.terminal && process.stdout.isTTY) process.stdout.write(active ? PASTE_MODE.on : PASTE_MODE.off);
  }

  /** Collects each pasted text before readline sees it, because it would submit every line on its own. */
  #separatePastes() {
    const input = process.stdin;
    const edit = /** @type {Array<(text: string|undefined, key: object) => void>} */ (input.listeners("keypress"));
    /** @type {string|null} */
    let pasted = null;
    /**
     * @param {string|undefined} text - Character of the key, if it has one.
     * @param {{name?: string, ctrl?: boolean, sequence?: string}} key - Key reported by Node.
     */
    const onKey = (text, key) => {
      const control = key.ctrl ? key.name : "";
      // It always works, in case the end of a paste never arrives.
      if (control === "c") {
        this.#interrupt();
        return;
      }
      this.#exitWarned = false;
      if (key.name === "paste-start") pasted = "";
      else if (key.name === "paste-end") {
        this.#insertPaste(pasted ?? "");
        pasted = null;
      } else if (pasted !== null) {
        pasted += key.sequence;
      } else {
        if (control === "z") {
          // The shell writes below, so the response cannot be erased later.
          this.preview?.leave();
          this.#setPasteMode(false);
        }
        this.#edit(() => edit.forEach((listener) => listener(text, key)));
      }
    };
    edit.forEach((listener) => input.removeListener("keypress", listener));
    input.on("keypress", onKey);
    this.rl?.once("close", () => input.removeListener("keypress", onKey));
  }

  /**
   * Changes the line being edited, or submits it. Readline writes each change where the cursor is, which
   * during a response is the end of its text, so then the line is written again in its own place.
   * @param {() => void} change - Change that readline makes.
   */
  #edit(change) {
    if (!this.preview?.visible) {
      change();
      return;
    }
    this.preview.hideInput();
    const rl = Object(this.rl);
    const { output } = rl;
    rl.output = null;
    try {
      change();
    } finally {
      rl.output = output;
    }
    this.preview.showInput();
  }

  /** @returns {number} Rows that the line being edited takes, or 0 if it is empty or does not fit below a response. */
  get lineRows() {
    if (this.closed || !this.rl?.line || !process.stdout.isTTY) return 0;
    const { cursor, line } = this.rl;
    Object.assign(this.rl, { cursor: line.length });
    const { rows } = this.rl.getCursorPos();
    Object.assign(this.rl, { cursor });
    return rows + 1 < process.stdout.rows ? rows + 1 : 0;
  }

  /** @returns {number} Rows from the beginning of the line being edited to the cursor. */
  get cursorRow() {
    return this.rl?.getCursorPos().rows ?? 0;
  }

  /** Writes the line being edited, starting in the row of the cursor. */
  drawLine() {
    this.rl?.prompt(true);
  }

  /**
   * Forgets where the line being edited is, because somebody else erases it.
   * @returns {number} Rows from its beginning to the cursor.
   */
  leaveLine() {
    Object.assign(Object(this.rl), { prevRows: 0 });
    return this.cursorRow;
  }

  /**
   * Adds a pasted text to the line being edited. The user still has to press Enter.
   * @param {string} pasted - Text as the terminal sent it.
   */
  #insertPaste(pasted) {
    const text = terminalText(pasted.replace(/[\u2028\u2029]/g, "\n")).replace(/^\n+|\n+$/g, "");
    const lines = text.split("\n").length;
    if (lines > 1) this.#pastes.push(text);
    this.#edit(() => this.rl?.write(lines > 1 ? `[Pasted #${this.#pastes.length}: ${lines} lines]` : text));
  }

  /**
   * Puts back the pasted texts that a line mentions.
   * @param {string} line - Line as the user typed it.
   * @returns {string} Complete text.
   */
  expandPastes(line) {
    return line.replace(PASTE_MENTION, (mention, number) => this.#pastes[number - 1] ?? mention);
  }

  /**
   * Requests input from the user. Returns immediately if input is queued, otherwise returns a promise.
   * @param {string} [prompt] - The prompt to display to the user.
   * @returns {string|null|Promise<string|null>} The user input or a promise that resolves to the user input.
   */
  requestInput(prompt = "> ") {
    if (this.inputQueue.length > 0) {
      const input = this.inputQueue.shift();
      process.stdout.write(prompt);
      return input ?? null;
    }

    if (this.closed) return null;

    return new Promise((resolve) => {
      this.inputResolver = resolve;
      this.#showPrompt(prompt);
    });
  }

  /**
   * Shows the prompt, with what the user was typing: it is still in the line, but other output erased it.
   * @param {string} [prompt] - The prompt to display to the user.
   */
  #showPrompt(prompt = "> ") {
    if (this.rl?.line) this.rl.prompt(true);
    else process.stdout.write(prompt);
  }

  /**
   * Temporarily transfers the physical terminal to a user-owned interactive session.
   * Keystrokes bypass readline, queues and session logs, including passwords.
   * @param {{write: (keys: string) => void, resize: (columns: number, rows: number) => void}} session - Interactive terminal.
   * @param {(output: (text: string) => void) => Promise<SshResult>} operation - Operation completed by the remote shell.
   * @returns {Promise<SshResult>} Operation result after restoring chat input.
   */
  async withTerminal(session, operation) {
    if (!process.stdin.isTTY || !process.stdout.isTTY || !this.rl || this.closed) {
      throw new Error("/ssh requires an interactive terminal.");
    }
    const input = process.stdin;
    const wasRaw = input.isRaw;
    this.rl.pause();
    const listeners = /** @type {Array<(data: Buffer|string) => void>} */ (input.listeners("data"));
    listeners.forEach((listener) => input.removeListener("data", listener));
    /**
     * @param {Buffer|string} data - Raw terminal keystrokes.
     * @returns {void} Keystrokes forwarded privately.
     */
    const forward = (data) => session.write(data.toString());
    /**
     * Resizes the remote terminal with the local window.
     * @returns {void} Remote terminal resized.
     */
    const resize = () => session.resize(process.stdout.columns || 80, process.stdout.rows || 24);
    // The remote shell chooses its own paste mode.
    this.#setPasteMode(false);
    try {
      input.setRawMode(true);
      input.on("data", forward);
      process.stdout.on("resize", resize);
      input.resume();
      return await operation((text) => process.stdout.write(text));
    } finally {
      input.pause();
      input.removeListener("data", forward);
      process.stdout.removeListener("resize", resize);
      input.setRawMode(this.closed ? false : wasRaw);
      if (!this.closed) {
        listeners.forEach((listener) => input.on("data", listener));
        this.rl.resume();
        this.#setPasteMode(true);
      }
      process.stdout.write("\n");
    }
  }

  /** Closes readline and resolves pending reads; repeated calls are harmless. */
  close() {
    this.closed = true;
    this.inputQueue.length = 0;
    this.commandHandler = null;
    this.#resolvePending();
    this.#setPasteMode(false);
    this.rl?.close();
  }

  /** Ends every pending read without an answer. */
  #resolvePending() {
    const pending = [this.inputResolver, this.confirmationResolver];
    this.inputResolver = null;
    this.confirmationResolver = null;
    pending.forEach((resolve) => resolve?.(null));
  }

  /**
   * Requests a yes/no confirmation. It waits for a new line, because a message typed earlier is not
   * an answer, and only an explicit yes accepts: an empty line or a closed input declines.
   * @param {string} message - The confirmation message to display.
   * @returns {Promise<boolean>} Whether the user accepted.
   */
  async getConfirmation(message) {
    if (this.closed) return false;
    process.stdout.write(`${message} [y/N] \u276f `);
    const answer = await new Promise((resolve) => {
      this.confirmationResolver = resolve;
    });
    return /^\s*y(?:es)?\s*$/i.test(answer ?? "");
  }

  /**
   * Asks something in the middle of a turn. What the user was typing stays for later, and a command is not an answer:
   * it stops the agent, as at any other moment.
   * @param {string} question - Question, with the possible answers.
   * @returns {Promise<string|null>} What the user writes, or null if there is no answer.
   */
  async ask(question) {
    if (this.closed || !this.rl?.terminal) return null;
    const { line: typed } = this.rl;
    Object.assign(this.rl, { line: "", cursor: 0 });
    process.stdout.write(`${question}\n`);
    this.#showPrompt();
    this.#isAsking = true;
    const answer = await new Promise((/** @type {(answer: string|null) => void} */ resolve) => {
      this.confirmationResolver = resolve;
    });
    Object.assign(this.rl, { line: typed, cursor: typed.length });
    return answer === null ? null : this.expandPastes(answer).trim();
  }

  /**
   * Erases the line being edited from the terminal, with all its rows.
   * @returns {void}
   */
  clearCurrentLine() {
    if (this.rl) {
      const { prevRows } = Object(this.rl);
      process.stdout.write(`${prevRows ? `\x1b[${prevRows}A` : ""}\r\x1b[J`);
      // Readline must not go back over the output that follows to redraw a line of several rows.
      Object.assign(this.rl, { prevRows: 0 });
    }
  }

  /** Resets the terminal, which also turns the paste mode off. */
  clearScreen() {
    process.stdout.write("\x1Bc");
    this.#setPasteMode(true);
  }
}

export default new TerminalInput();
