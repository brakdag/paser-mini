import terminalText from "../utils/terminalText.js";
import stringWidth from "../utils/stringWidth.js";

const DEFAULT_COLUMNS = 80;
const DEFAULT_ROWS = 24;
/** Unfinished words wider than this are shown without waiting for a space (URLs, CJK text). */
const MAX_HELD_WIDTH = 20;
const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });

/**
 * @param {string} text - Text to split.
 * @returns {string[]} User-perceived characters.
 */
const graphemes = (text) => Array.from(segmenter.segment(text), ({ segment }) => segment);

/**
 * @param {string} text - Untrusted model text.
 * @returns {string} Printable text with tabs as spaces, whose width can be measured.
 */
const sanitize = (text) => terminalText(text).replace(/\t/g, "  ");

/**
 * Append-only transient view of a growing response. Written text never moves:
 * complete words are added on the right and long lines continue on the next row.
 * When the screen is full the view starts a new page, so it can always be erased.
 * What the user types meanwhile has its own rows, below the response.
 */
export default class ResponsePreview {
  /** Characters of the response that are on the screen. */
  consumed = 0;

  /** @type {number[]} Width of each written row; empty while nothing is shown. */
  rowWidths = [];

  /** Size of the terminal when the view was written. */
  columns = 0;

  rows = 0;

  /** Whether the line that the user edits is below. */
  inputShown = false;

  /**
   * @param {import("node:tty").WriteStream} [stream] - Terminal stream; defaults to stderr.
   * @param {import("./terminalInput.js").TerminalInput|null} [input] - Owner of the line that the user edits.
   */
  constructor(stream = process.stderr, input = null) {
    this.stream = stream;
    this.input = input;
  }

  /** @returns {boolean} Whether a part of the response is on the screen. */
  get visible() {
    return this.rowWidths.length > 0;
  }

  /** Forgets the current view without touching the terminal. */
  _reset() {
    this.consumed = 0;
    this.rowWidths = [];
    this.columns = 0;
    this.rows = 0;
    this.inputShown = false;
  }

  /**
   * Shows the text added since the previous call.
   * @param {string} text - Accumulated response, or empty to erase the view.
   */
  update(text) {
    if (!this.stream.isTTY) return;
    const columns = this.stream.columns || DEFAULT_COLUMNS;
    const rows = this.stream.rows || DEFAULT_ROWS;
    const resized = this.visible && (columns !== this.columns || rows !== this.rows);
    if (!text || text.length < this.consumed || resized) this.clear();

    const added = text.slice(this.consumed);
    const ready = this._readyText(added);
    if (!ready) return;
    this.consumed += ready.length;
    this.columns = columns;
    this.rows = rows;
    let output = this._leaveInput() + this._start();
    const tokens = sanitize(ready).match(/\n| +|[^\n ]+/g) || [];
    tokens.forEach((token) => {
      output += this._append(token);
    });
    this.stream.write(output);
    this.showInput();
  }

  /**
   * @returns {string} Output that prepares the first row, if the view does not have one yet.
   */
  _start() {
    if (this.visible) return "";
    this.rowWidths = [0];
    // What was typed while waiting is shown again below.
    this.input?.clearCurrentLine();
    return "\r\x1b[2K";
  }

  /** Erases every row of the view, leaving the cursor where it started. */
  clear() {
    if (this.visible) this.stream.write(this._leaveInput() + this._erase());
    this._reset();
  }

  /** Leaves on the screen what is shown. The next update writes the whole response again, below it. */
  leave() {
    this.hideInput();
    this._reset();
  }

  /** Shows the line that the user edits below the response, if there is something in it. */
  showInput() {
    const { input } = this;
    const height = input?.lineRows ?? 0;
    if (!input || !height) return;
    const page = this.rowWidths.length + height > this.rows ? this._newPage() : "";
    this.stream.write(`${page}\r\n`);
    input.drawLine();
    this.inputShown = true;
  }

  /** Erases the line that the user edits, and goes back to the end of the response. */
  hideInput() {
    const output = this._leaveInput();
    if (output) this.stream.write(output);
  }

  /**
   * @returns {string} Output that erases the line that the user edits, and goes back to the end of the response.
   */
  _leaveInput() {
    if (!this.input || !this.inputShown) return "";
    this.inputShown = false;
    const column = this.rowWidths.at(-1) ?? 0;
    return `\x1b[${this.input.leaveLine() + 1}A\r${column ? `\x1b[${column}C` : ""}\x1b[J`;
  }

  /**
   * Holds back an unfinished word so that wrapping never has to move it.
   * @param {string} added - Text not shown yet.
   * @returns {string} Prefix that can be written permanently.
   */
  _readyText(added) {
    const [complete] = added.match(/^[\s\S]*\s/) || [""];
    const held = added.slice(complete.length);
    if (stringWidth(held) <= MAX_HELD_WIDTH) return complete;
    // The last grapheme may still receive combining characters.
    return complete + graphemes(held).slice(0, -1).join("");
  }

  /**
   * @param {string} token - One newline, run of spaces or word.
   * @returns {string} Terminal output that appends the token.
   */
  _append(token) {
    if (token === "\n") return this._newRow();
    // The last column stays free to avoid terminal-dependent automatic wrapping.
    const limit = Math.max(1, this.columns - 1);
    const width = stringWidth(token);
    const used = this.rowWidths.at(-1) ?? 0;
    if (used + width <= limit) {
      this.rowWidths[this.rowWidths.length - 1] += width;
      return token;
    }
    if (token.startsWith(" ")) return this._newRow();
    let output = used > 0 && width <= limit ? this._newRow() : "";
    graphemes(token).forEach((char) => {
      const charWidth = stringWidth(char);
      const filled = this.rowWidths.at(-1) ?? 0;
      if (filled > 0 && filled + charWidth > limit) output += this._newRow();
      this.rowWidths[this.rowWidths.length - 1] += charWidth;
      output += char;
    });
    return output;
  }

  /**
   * @returns {string} Output that starts the next row, or a new page on a full screen.
   */
  _newRow() {
    if (this.rowWidths.length < this.rows - Math.max(1, this.input?.lineRows ?? 0)) {
      this.rowWidths.push(0);
      return "\r\n";
    }
    return this._newPage();
  }

  /**
   * @returns {string} Output that erases the view to go on from its first row.
   */
  _newPage() {
    const output = this._erase();
    this.rowWidths = [0];
    return output;
  }

  /**
   * @returns {string} Output that erases the view, counting rows rewrapped by a narrower terminal.
   */
  _erase() {
    const columns = this.stream.columns || DEFAULT_COLUMNS;
    const height = this.rowWidths.reduce((total, width) => total + Math.max(1, Math.ceil(width / columns)), 0);
    return `\r${height > 1 ? `\x1b[${height - 1}A` : ""}\x1b[J`;
  }
}
