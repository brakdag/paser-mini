import chalk from "chalk";
import latexSymbols from "../utils/latexSymbols.js";

/** Start of a code block: its indentation and its marks, before the name of the language. */
const FENCE = /^(\s*)(`{3,}|~{3,})[^`]*$/;

/** Code inside a line. It ends with as many backticks as it starts with. */
const CODE_SPAN = /(?<!`)(`+)(?!`)(.+?)(?<!`)\1(?!`)/g;

/** Characters that stand for the code of a line while the rest gets its format. No icon font uses them. */
const FIRST_CODE = 0x100000;
const HIDDEN_CODE = /[\u{100000}-\u{10fffd}]/gu;

/**
 * Bold and italic text. The marks must touch the text and stand next to a space or a punctuation mark, so
 * that products, file patterns and pointers, such as a * b, *.log or char *a, stay as they are.
 */
const BEFORE = String.raw`(?<=^|[\s\p{Ps}\p{Pi}"'¿¡•·—–:,;>])`;
const AFTER = String.raw`(?=$|[\s\p{Pe}\p{Pf}"'.,:;!?…—–])`;
const BOLD = new RegExp(String.raw`${BEFORE}(\*{2,3})(?=[^\s*/])((?:(?!\*\*).)*?[^\s*])\1${AFTER}`, "gu");
const ITALIC = new RegExp(
  String.raw`${BEFORE}\*(?=[\p{L}\p{N}\p{Pi}"'¿¡(\u{100000}-\u{10fffd}])([^*]*?[^\s*])\*${AFTER}`,
  "gu",
);

/** Row between the header and the body of a table. */
const DELIMITER = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;

/** Stands for a vertical bar that belongs to the text of a cell. */
const INNER_BAR = "\u{fdd0}";

/**
 * Separates the code blocks of a text from the rest. The lines with the marks become empty, and a block
 * without an end reaches the end of the text, as in a reply that was cut.
 * @param {string} text - Markdown text.
 * @returns {Array<{code: boolean, lines: string[]}>} Parts in order. The lines of the code are exact.
 */
export function splitCodeBlocks(text) {
  /** @type {{code: boolean, lines: string[]}} */
  let part = { code: false, lines: [] };
  const parts = [part];
  /** @type {{indent: number, marks: string}|null} */
  let fence = null;
  text.split("\n").forEach((line) => {
    const { lines } = part;
    if (fence) {
      const end = line.trim();
      if (end.length >= fence.marks.length && end === fence.marks[0].repeat(end.length)) {
        fence = null;
        part = { code: false, lines: [""] };
        parts.push(part);
      } else {
        // The block of a list item is indented as a whole; that margin is not part of the code.
        const margin = Math.min(fence.indent, line.search(/\S|$/));
        lines.push(line.slice(margin));
      }
      return;
    }
    const [, indent, marks] = FENCE.exec(line) ?? [];
    lines.push(marks ? "" : line);
    if (!marks) return;
    fence = { indent: indent.length, marks };
    part = { code: true, lines: [] };
    parts.push(part);
  });
  return parts;
}

/**
 * Applies the format of a line. The code never changes; without colours it keeps its backticks, which
 * are the only sign left of where it starts and ends.
 * @param {string} line - Markdown text without line breaks.
 * @returns {string} Text with terminal styles.
 */
export function formatLine(line) {
  /** @type {string[]} */
  const codes = [];
  const prose = line.replace(CODE_SPAN, (source, _marks, code) => {
    // One space at each side only separates the code from its marks.
    codes.push(chalk.level ? chalk.cyan(code.replace(/^ (.*\S.*) $/, "$1")) : source);
    return String.fromCodePoint(FIRST_CODE + codes.length - 1);
  });
  return latexSymbols(prose)
    .replace(BOLD, (_, marks, text) => (marks.length === 3 ? chalk.bold.italic(text) : chalk.bold(text)))
    .replace(ITALIC, (_, text) => chalk.italic(text))
    .replace(HIDDEN_CODE, (hidden) => codes[Number(hidden.codePointAt(0)) - FIRST_CODE] ?? hidden);
}

/**
 * Splits a table row. A bar inside code or after a backslash belongs to its cell.
 * @param {string} line - Row of a Markdown table.
 * @returns {string[]} Contents of the cells.
 */
function tableCells(line) {
  const hidden = line
    .trim()
    .replace(/(`+)[^`]+\1|\\\|/g, (match) => match.replaceAll("\\|", "|").replaceAll("|", INNER_BAR));
  return hidden
    .replace(/^\||\|$/g, "")
    .split("|")
    .map((cell) => cell.replaceAll(INNER_BAR, "|").trim());
}

/**
 * Reads the table that starts at a line: a header, a delimiter with the same columns and the body.
 * Without the delimiter it may be a drawing or the output of a command.
 * @param {string[]} lines - Lines without code blocks.
 * @param {number} start - Line of the header.
 * @returns {{rows: string[][], end: number}|null} Rows with the same columns, and the line after the table.
 */
export function readTable(lines, start) {
  const [header, delimiter = ""] = lines.slice(start, start + 2);
  if (!header.includes("|") || !DELIMITER.test(delimiter)) return null;
  const columns = tableCells(header).length;
  if (tableCells(delimiter).length !== columns) return null;
  let end = start + 2;
  while (lines[end]?.includes("|")) end += 1;
  const rows = [header, ...lines.slice(start + 2, end)].map((line) => {
    const cells = tableCells(line);
    // Missing cells are empty, and the ones left over stay in the last column.
    const last = cells.slice(columns - 1).join(" | ");
    return Array.from({ length: columns }, (_, column) => (column < columns - 1 ? (cells[column] ?? "") : last));
  });
  return { rows, end };
}
