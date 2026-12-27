import { isUtf8 } from "node:buffer";
import fs from "node:fs/promises";
import path from "node:path";

const MAX_FILE_BYTES = 20 * 1024 * 1024;
const MAX_LINE_LENGTH = 1000;
const FILES_AT_ONCE = 50;

/** Characters with a meaning in a regular expression. */
const SPECIAL = /[\\^$.*+?()[\]{}|]/g;

/** Signs that a query was written as one: an escape, a repetition of any character or an anchor. */
const REGULAR_EXPRESSION = /\\[dwsbDWSB()[\]{}|.+*?^$]|\.[*+]|^\^|\$$/;

/**
 * Decides how to search a query. Text such as `items[0]` or `main()` is searched as it is, and one|two
 * finds either, because models write it out of habit. The other reading comes second, for when the
 * first one finds nothing.
 * @param {string} query - Text or regular expression.
 * @returns {Array<{source: string, literal: boolean}>} Expressions to try in order.
 */
export function searchExpressions(query) {
  const parts = query.split("|");
  // With spaces around it, the bar belongs to the text, as in a type or a command.
  const options = parts.every((part) => part && part === part.trim()) ? parts : [query];
  const literal = { source: options.map((option) => option.replace(SPECIAL, "\\$&")).join("|"), literal: true };
  if (query.search(SPECIAL) < 0) return [literal];
  try {
    RegExp(query);
  } catch {
    return [literal];
  }
  const expression = { source: query, literal: false };
  return REGULAR_EXPRESSION.test(query) ? [expression, literal] : [literal, expression];
}

/**
 * Reads a file as text. An old encoding stays legible, and a binary file has no lines to show.
 * @param {string} file - Absolute path.
 * @returns {Promise<string|null>} Its contents, or null if it is binary or no longer exists.
 * @throws {RangeError} If it is too large.
 */
async function readText(file) {
  try {
    if ((await fs.stat(file)).size > MAX_FILE_BYTES) throw new RangeError("File too large");
    const bytes = await fs.readFile(file);
    if (bytes.includes(0)) return null;
    return isUtf8(bytes) ? bytes.toString("utf8") : new TextDecoder("windows-1252").decode(bytes);
  } catch (error) {
    if (["ENOENT", "EACCES"].includes(error.code)) return null;
    throw error;
  }
}

/**
 * Shortens a line around its match.
 * @param {string} line - Complete line.
 * @param {number} index - Position of the match.
 * @returns {string} The line, or the part with the match.
 */
function excerpt(line, index) {
  if (line.length <= MAX_LINE_LENGTH) return line.trim();
  const start = Math.max(0, Math.min(index - 100, line.length - MAX_LINE_LENGTH));
  return `${start ? "... " : ""}${line.slice(start, start + MAX_LINE_LENGTH)}... (truncated)`;
}

/**
 * Searches an expression in some files, ignoring case.
 * @param {object} request - Search to run. It can travel to a worker.
 * @param {string} request.root - Directory of the files.
 * @param {string[]} request.files - Paths relative to it, in the order of the results.
 * @param {string} request.source - Regular expression.
 * @param {number} request.limit - Matches to return. The others are only counted.
 * @returns {Promise<{matches: Array<{file: string, line: number, content: string}>, counts: Array<[string, number]>, large: string[]}>} First matches,
 *   matches in each file, and files that were too large to read.
 */
export async function searchFiles({ root, files, source, limit }) {
  const expression = new RegExp(source, "i");
  const anywhere = new RegExp(source, "im");
  /** @type {Awaited<ReturnType<typeof searchFiles>>} */
  const result = { matches: [], counts: [], large: [] };
  /**
   * @param {string} file - Relative path.
   * @param {string} text - Its contents.
   */
  const collect = (file, text) => {
    if (!anywhere.test(text)) return;
    let count = 0;
    text.split(/\r?\n/).forEach((line, index) => {
      const match = expression.exec(line);
      if (!match) return;
      count += 1;
      if (result.matches.length < limit) {
        result.matches.push({ file, line: index + 1, content: excerpt(line, match.index) });
      }
    });
    if (count) result.counts.push([file, count]);
  };

  for (let start = 0; start < files.length; start += FILES_AT_ONCE) {
    const batch = files.slice(start, start + FILES_AT_ONCE);
    const texts = await Promise.all(
      batch.map((file) =>
        readText(path.join(root, file)).catch((error) => {
          if (!(error instanceof RangeError)) throw error;
          result.large.push(file);
          return null;
        }),
      ),
    );
    texts.forEach((text, index) => text !== null && collect(batch[index], text));
  }
  return result;
}
