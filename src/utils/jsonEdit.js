import { isDeepStrictEqual } from "node:util";
import * as acorn from "acorn";

/** Longest list or object that stays on one line. */
const MAX_INLINE_CHARS = 80;

/**
 * How a JSON file is written.
 * @typedef {object} Style
 * @property {string} unit - Indentation of one level, empty if everything is on one line.
 * @property {string} lineBreak - Line break.
 */

/**
 * Part of the syntax tree of a JSON text.
 * @typedef {object} JsonNode
 * @property {string} type - Kind of node.
 * @property {number} start - Where it begins.
 * @property {number} end - Where it ends.
 * @property {JsonNode[]} [elements] - Values, in a list.
 * @property {JsonField[]} [properties] - Fields, in an object.
 */

/**
 * Field of an object, or value of a list, which has no name.
 * @typedef {JsonNode & {key?: JsonNode & {value?: unknown}, value: JsonNode}} JsonField
 */

/**
 * @param {string} text - JSON.
 * @returns {Style} How it is written. The first indented line is one level inside.
 */
function styleOf(text) {
  const [, unit = ""] = /\n([ \t]+)\S/.exec(text) ?? [];
  return { unit, lineBreak: text.includes("\r\n") ? "\r\n" : "\n" };
}

/**
 * @param {string} text - JSON.
 * @param {number} position - Position in the text.
 * @returns {string} Indentation of its line.
 */
function indentationAt(text, position) {
  const start = text.lastIndexOf("\n", position - 1) + 1;
  return /^[ \t]*/.exec(text.slice(start, position))?.[0] ?? "";
}

/**
 * @param {unknown} value - JSON value.
 * @returns {string} The value on one line, with spaces.
 */
function writeInline(value) {
  if (Array.isArray(value)) return `[${value.map(writeInline).join(", ")}]`;
  if (value === null || typeof value !== "object" || !Object.keys(value).length) return JSON.stringify(value);
  const fields = Object.entries(value).map(([key, field]) => `${JSON.stringify(key)}: ${writeInline(field)}`);
  return `{ ${fields.join(", ")} }`;
}

/**
 * @param {unknown} value - JSON value.
 * @param {Style} style - How the file is written.
 * @param {string} indentation - Indentation of the line that has it.
 * @returns {string} The value as the rest of the file.
 */
function write(value, { unit, lineBreak }, indentation) {
  return JSON.stringify(value, null, unit).replaceAll("\n", `${lineBreak}${indentation}`);
}

/**
 * @param {JsonNode|undefined} node - Object or list of the syntax tree.
 * @param {string|number} key - Name or position.
 * @returns {JsonNode|undefined} Node of its value. JSON uses the last one if a name is repeated.
 */
function child(node, key) {
  if (node?.elements) return node.elements[Number(key)];
  return node?.properties?.findLast(({ key: name }) => name?.value === String(key))?.value;
}

/**
 * @param {string} text - JSON.
 * @param {JsonNode} node - Node of the value to replace.
 * @param {unknown} value - New value.
 * @returns {string} Edited text. A list that was on one line stays there if it fits.
 */
function replaceValue(text, node, value) {
  const style = styleOf(text);
  const previous = text.slice(node.start, node.end);
  const inline = style.unit && /^[[{]./.test(previous) && !previous.includes("\n") ? writeInline(value) : "";
  const isShort = inline && inline.length <= MAX_INLINE_CHARS;
  const written = isShort ? inline : write(value, style, indentationAt(text, node.start));
  return text.slice(0, node.start) + written + text.slice(node.end);
}

/**
 * @param {string} text - JSON.
 * @param {JsonNode} parent - Node of an object or list.
 * @param {string|number} key - New name, or the position after the last one.
 * @param {unknown} value - Its value.
 * @returns {string} Edited text. The new element is separated from the last one in the same way as the others.
 */
function addValue(text, parent, key, value) {
  const style = styleOf(text);
  const items = /** @type {JsonField[]} */ (parent.elements ?? parent.properties);
  const last = items.at(-1);
  const outer = indentationAt(text, parent.start);
  const colon = last?.key ? text.slice(last.key.end, last.value.start) : `:${style.unit && " "}`;
  const name = parent.elements ? "" : `${JSON.stringify(String(key))}${colon}`;
  if (!last) {
    const inner = outer + style.unit;
    const [open, close] = parent.elements ? "[]" : "{}";
    const lines = style.unit ? [style.lineBreak + inner, style.lineBreak + outer] : ["", ""];
    const written = `${open}${lines[0]}${name}${write(value, style, inner)}${lines[1]}${close}`;
    return text.slice(0, parent.start) + written + text.slice(parent.end);
  }
  const before = items.at(-2);
  const gap = text.slice(parent.start + 1, last.start) || (style.unit && " ");
  const separator = before ? text.slice(before.end, last.start) : `,${gap}`;
  const written = `${separator}${name}${write(value, style, indentationAt(text, last.start))}`;
  return text.slice(0, last.end) + written + text.slice(last.end);
}

/**
 * @param {string} text - JSON.
 * @param {JsonNode} root - Its syntax tree.
 * @param {Array<string|number>} keys - Path to the value.
 * @param {unknown} value - New value.
 * @returns {string} Edited text.
 */
function editNode(text, root, keys, value) {
  const key = keys.at(-1);
  if (key === undefined) return replaceValue(text, root, value);
  const parent = keys.slice(0, -1).reduce(child, /** @type {JsonNode|undefined} */ (root));
  if (!parent) throw new Error("The path does not exist");
  const node = child(parent, key);
  return node ? replaceValue(text, node, value) : addValue(text, parent, key, value);
}

/**
 * Changes one value of a JSON text and leaves the rest as it was written: indentation, line breaks and lists on one
 * line. If that is not possible, it writes everything again.
 * @param {string} text - Valid JSON.
 * @param {Array<string|number>} keys - Path to the value. The last one can be new.
 * @param {unknown} value - New value.
 * @param {unknown} expected - All the data with the change, to check the result.
 * @returns {string} Edited text.
 */
export default function editJson(text, keys, value, expected) {
  try {
    const root = /** @type {JsonNode} */ (acorn.parseExpressionAt(text, 0, { ecmaVersion: 2020 }));
    const edited = editNode(text, root, keys, value);
    if (isDeepStrictEqual(JSON.parse(edited), expected)) return edited;
  } catch {
    // Something unusual, such as a new position far from the end of a list.
  }
  const { unit, lineBreak } = styleOf(text);
  const end = text.endsWith("\n") ? lineBreak : "";
  return write(expected, { unit: unit || (text.trim().includes("\n") ? "  " : ""), lineBreak }, "") + end;
}
