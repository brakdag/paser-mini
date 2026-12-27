import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const PRINTABLE_ASCII = /^[ -~]*$/;

/** @type {((text: string) => number)|undefined} */
let measure;

/**
 * Measures a text in columns of the terminal. The package builds its expressions with every emoji when it is loaded,
 * which takes a tenth of a second, so that waits until a text needs them.
 * @param {string} text - Text without control sequences other than colours.
 * @returns {number} Columns.
 */
export default function stringWidth(text) {
  if (PRINTABLE_ASCII.test(text)) return text.length;
  measure ??= /** @type {(text: string) => number} */ (require("string-width").default);
  return measure(text);
}
