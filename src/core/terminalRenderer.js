import chalk from "chalk";
import { formatLine, readTable, splitCodeBlocks } from "./markdown.js";
import stringWidth from "../utils/stringWidth.js";

const MAX_TABLE_WIDTH = 115;
const MIN_COLUMN_WIDTH = 5;
/** Columns that the borders of a panel take, with their spaces. */
const PANEL_BORDERS = 4;

/** Style sequences that the interface adds, and the one that ends each of them: bold, italic and code. */
// eslint-disable-next-line no-control-regex -- Escape sequences are what must not be split.
const STYLE = /(\u{1b}\[\d+m)/u;
/** @type {Record<string, string>} */
const ENDS = { "\u{1b}[1m": "\u{1b}[22m", "\u{1b}[3m": "\u{1b}[23m", "\u{1b}[36m": "\u{1b}[39m" };

const graphemes = new Intl.Segmenter();

/**
 * Pads a text with spaces on its right.
 * @param {string} text - Text, with or without styles.
 * @param {number} width - Columns to fill.
 * @returns {string} Padded text.
 */
function pad(text, width) {
  return text + " ".repeat(Math.max(0, width - stringWidth(text)));
}

/**
 * Splits a word that is wider than its column, without breaking a character or a style sequence.
 * @param {string} word - Text without spaces.
 * @param {number} width - Columns available.
 * @returns {string[]} Pieces that fit.
 */
function splitWord(word, width) {
  const units = word
    .split(STYLE)
    .flatMap((part, index) => (index % 2 ? [part] : Array.from(graphemes.segment(part), ({ segment }) => segment)));
  return units.reduce(
    (pieces, unit) => {
      if (stringWidth(pieces.at(-1) + unit) > width) pieces.push(unit);
      else pieces.push(pieces.pop() + unit);
      return pieces;
    },
    [""],
  );
}

/**
 * Closes the styles that are open at the end of each row and opens them in the next one, so that the
 * colour of a cell does not reach the borders.
 * @param {string[]} rows - Rows of a cell.
 * @returns {string[]} Rows with complete styles.
 */
function closeStyles(rows) {
  /** @type {string[]} */
  let open = [];
  return rows.map((row) => {
    const start = open.join("");
    row
      .split(STYLE)
      .filter((_, index) => index % 2)
      .forEach((code) => {
        open = code in ENDS ? [...open, code] : open.filter((style) => ENDS[style] !== code);
      });
    return start + row + open.map((style) => ENDS[style]).join("");
  });
}

/**
 * Breaks the text of a cell into rows.
 * @param {string} text - Text, with or without styles.
 * @param {number} width - Columns available.
 * @returns {string[]} Rows that fit.
 */
function wrap(text, width) {
  /** @type {string[]} */
  const rows = [];
  // The spaces are kept, because they may be part of the code.
  text.split(" ").forEach((word) => {
    const joined = rows.length ? `${rows.at(-1)} ${word}` : word;
    if (stringWidth(joined) > width) rows.push(...splitWord(word, width));
    else rows.splice(-1, 1, joined);
  });
  return closeStyles(rows);
}

/**
 * Shares the width of a table. Narrow columns get what they need, and the wide ones share the rest.
 * @param {string[][]} rows - Cells with their format.
 * @param {number} available - Columns for text in the whole table.
 * @param {number} [minimum] - Width of the narrowest column.
 * @returns {number[]} Width of each column.
 */
function columnWidths(rows, available, minimum = MIN_COLUMN_WIDTH) {
  const needed = rows[0].map((_, column) => Math.max(...rows.map((row) => stringWidth(row[column]))));
  /** @type {number[]} */
  const widths = [];
  let rest = available;
  needed
    .map((width, column) => ({ width, column }))
    .sort((left, right) => left.width - right.width)
    .forEach(({ width, column }, index) => {
      widths[column] = Math.max(minimum, Math.min(width, Math.floor(rest / (needed.length - index))));
      rest -= widths[column];
    });
  return widths;
}

/**
 * Breaks the cells of a row so that each one fits in its column.
 * @param {string[]} cells - Texts, with or without styles.
 * @param {number[]} widths - Width of each column.
 * @returns {string[][]} Cells of each line, padded to the width of their column.
 */
function breakRow(cells, widths) {
  const columns = cells.map((cell, column) => wrap(cell, widths[column]));
  const height = Math.max(...columns.map((lines) => lines.length));
  return Array.from({ length: height }, (_, line) =>
    columns.map((lines, column) => pad(lines[line] ?? "", widths[column])),
  );
}

/**
 * Handles the rendering of text, tables, and panels to the terminal with specific formatting.
 */
class TerminalRenderer {
  /**
   * Draws a table with its header.
   * @param {string[][]} cells - Markdown contents of each row, all with the same columns.
   * @returns {string} The table, one line for each row of the terminal.
   */
  renderTable(cells) {
    const rows = cells.map((row) => row.map(formatLine));
    const borders = 3 * rows[0].length + 1;
    const widths = columnWidths(rows, Math.min(MAX_TABLE_WIDTH, process.stdout.columns || MAX_TABLE_WIDTH) - borders);
    /**
     * @param {string} left - Left corner.
     * @param {string} middle - Crossing with a column.
     * @param {string} right - Right corner.
     * @returns {string} Horizontal border.
     */
    const border = (left, middle, right) => left + widths.map((width) => "─".repeat(width + 2)).join(middle) + right;

    const body = rows.map((row) =>
      breakRow(row, widths)
        .map((line) => `│ ${line.join(" │ ")} │`)
        .join("\n"),
    );
    const [header, ...rest] = body;
    return [border("┌", "┬", "┐"), header, border("├", "┼", "┤"), ...rest, border("└", "┴", "┘")].join("\n");
  }

  /**
   * Formats a Markdown reply: code blocks, code, bold, italics, tables and LaTeX symbols. What is inside
   * the code is shown exactly as it was written, because it is there to be copied.
   * @param {string} text - The markdown text to format.
   * @returns {string} The formatted text with ANSI colors.
   */
  formatMarkdown(text) {
    return splitCodeBlocks(text || "")
      .map(({ code, lines }) => (code ? chalk.blueBright(lines.join("\n")) : this.#formatLines(lines)))
      .join("\n");
  }

  /**
   * Formats the lines between two code blocks.
   * @param {string[]} lines - Markdown lines.
   * @returns {string} Text with terminal styles.
   */
  #formatLines(lines) {
    const output = [];
    let index = 0;
    while (index < lines.length) {
      const table = readTable(lines, index);
      if (table) {
        // The sender goes before the first line and would push its border.
        if (!output.length) output.push("");
        output.push(this.renderTable(table.rows));
        index = table.end;
      } else {
        output.push(formatLine(lines[index]));
        index += 1;
      }
    }
    return output.join("\n");
  }

  /**
   * Draws a panel that fits in the terminal, breaking the texts that are too long.
   * @param {string} title - Title.
   * @param {string[][]} rows - Cells of each row, with or without styles.
   * @param {string} gap - Space between two cells.
   * @returns {string} The panel, with a line break at each end.
   */
  #renderPanel(title, rows, gap) {
    const available = (process.stdout.columns || Infinity) - PANEL_BORDERS;
    const widths = rows.length ? columnWidths(rows, available - gap.length, 1) : [];
    const content = rows.flatMap((row) => breakRow(row, widths)).map((cells) => cells.join(gap));
    const width = Math.max(Math.min(stringWidth(title), available), ...content.map((line) => stringWidth(line)));
    /**
     * @param {string} text - Line of the panel.
     * @returns {string} The same with its borders.
     */
    const enclose = (text) => `${chalk.blue("│")} ${pad(text, width)} ${chalk.blue("│")}`;
    /**
     * @param {string} left - Left corner.
     * @param {string} right - Right corner.
     * @returns {string} Horizontal border.
     */
    const border = (left, right) => chalk.blue(left + "─".repeat(width + 2) + right);
    const lines = [
      border("┌", "┐"),
      ...wrap(chalk.bold(title), width).map(enclose),
      border("├", "┤"),
      ...content.map(enclose),
      border("└", "┘"),
    ];
    return `\n${lines.join("\n")}\n`;
  }

  /**
   * Renders an information panel with a title and key-value pairs.
   * @param {string} title - The title of the panel.
   * @param {Array<[string, string]>} data - The key-value pairs to display.
   * @returns {string} The rendered panel string.
   */
  renderInfoPanel(title, data) {
    return this.#renderPanel(title, data, "   ");
  }

  /**
   * Renders a titled menu panel with indexed options.
   * @param {string} title - The title of the menu.
   * @param {string[]} items - The list of options to display.
   * @returns {string} The rendered menu string.
   */
  renderMenu(title, items) {
    const rows = items.map((item, index) => [chalk.cyan(`${index}.`), item]);
    return this.#renderPanel(title, rows, " ");
  }
}

export default new TerminalRenderer();
