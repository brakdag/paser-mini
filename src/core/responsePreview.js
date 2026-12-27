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
 */
export default class ResponsePreview {
  /**
   * @param {object} [stream] - Terminal stream; defaults to stderr.
   */
  constructor(stream = process.stderr) {
    this.stream = stream;
    this._reset();
  }

  /** Forgets the current view without touching the terminal. */
  _reset() {
    this.consumed = 0;
    /** @type {number[]} Width of each written row; empty while nothing is shown. */
    this.rowWidths = [];
    this.columns = 0;
    this.rows = 0;
  }

  /**
   * Shows the text added since the previous call.
   * @param {string} text - Accumulated response, or empty to erase the view.
   */
  update(text) {
    if (!this.stream.isTTY) return;
    const columns = this.stream.columns || DEFAULT_COLUMNS;
    const rows = this.stream.rows || DEFAULT_ROWS;
    const resized = this.rowWidths.length > 0 && (columns !== this.columns || rows !== this.rows);
    if (!text || text.length < this.consumed || resized) this.clear();

    const added = text.slice(this.consumed);
    const ready = this._readyText(added);
    if (!ready) return;
    this.consumed += ready.length;
    this.columns = columns;
    this.rows = rows;
    let output = "";
    if (!this.rowWidths.length) {
      output = "\r\x1b[2K";
      this.rowWidths = [0];
    }
    const tokens = sanitize(ready).match(/\n| +|[^\n ]+/g) || [];
    tokens.forEach((token) => {
      output += this._append(token);
    });
    this.stream.write(output);
  }

  /** Erases every row of the view, leaving the cursor where it started. */
  clear() {
    if (this.rowWidths.length) this.stream.write(this._erase());
    this._reset();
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
    const used = this.rowWidths.at(-1);
    if (used + width <= limit) {
      this.rowWidths[this.rowWidths.length - 1] += width;
      return token;
    }
    if (token.startsWith(" ")) return this._newRow();
    let output = used > 0 && width <= limit ? this._newRow() : "";
    graphemes(token).forEach((char) => {
      const charWidth = stringWidth(char);
      if (this.rowWidths.at(-1) > 0 && this.rowWidths.at(-1) + charWidth > limit) output += this._newRow();
      this.rowWidths[this.rowWidths.length - 1] += charWidth;
      output += char;
    });
    return output;
  }

  /**
   * @returns {string} Output that starts the next row, or a new page on a full screen.
   */
  _newRow() {
    if (this.rowWidths.length < Math.max(1, this.rows - 1)) {
      this.rowWidths.push(0);
      return "\r\n";
    }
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
