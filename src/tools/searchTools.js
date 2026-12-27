import fs from "fs/promises";
import path from "path";
import { Worker } from "node:worker_threads";
import PathValidator, { holdsSecrets } from "../utils/pathValidator.js";
import projectFiles from "../utils/projectFiles.js";
import { searchExpressions, searchFiles } from "../utils/textSearch.js";

const MAX_RESULTS = 10;
const EXPRESSION_TIMEOUT_MS = 10000;
const SEARCH_WORKER = new URL("../utils/searchWorker.js", import.meta.url);

/**
 * Writes the first elements of a list and how many more there are.
 * @param {string[]} items - Elements to name.
 * @returns {string} Text for a warning.
 */
function enumerate(items) {
  const more = items.length - MAX_RESULTS;
  return `${items.slice(0, MAX_RESULTS).join(", ")}${more > 0 ? ` and ${more} more` : ""}`;
}

/**
 * Explains what was left out, because an empty answer would mean that there is nothing.
 * @param {{skipped: string[], unreadable: string[]}} listing - Paths that were not covered.
 * @param {boolean} empty - Whether nothing was found.
 * @returns {string[]} Warnings for the model.
 */
function coverageWarnings({ skipped, unreadable }, empty) {
  const warnings = [
    empty && skipped.length && `No matches. Not searched, unless you give their path: ${enumerate(skipped)}.`,
    unreadable.length && `Unreadable directories: ${enumerate(unreadable)}.`,
  ];
  return warnings.filter((warning) => typeof warning === "string");
}

/**
 * Prepares a path or a pattern to compare them. The case is ignored, and hidden files count, although
 * the dot that starts their names is special for path.matchesGlob.
 * @param {string} text - Path or pattern.
 * @returns {string} Text to compare.
 */
const comparable = (text) => text.toLowerCase().replace(/(^|[/{,])\./g, "$1\u{fdd0}");

/**
 * Tools for searching files and text within the project.
 */
export default class SearchTools {
  #paths;

  #timeoutMs;

  /**
   * Binds searches to one stable project root.
   * @param {object} [options] - Tool dependencies.
   * @param {PathValidator|typeof PathValidator} [options.pathValidator] - Project policy.
   * @param {number} [options.timeoutMs] - Time for a regular expression, in milliseconds.
   */
  constructor({ pathValidator = PathValidator, timeoutMs = EXPRESSION_TIMEOUT_MS } = {}) {
    this.#paths = pathValidator;
    this.#timeoutMs = timeoutMs;
  }

  /**
   * Lists the files under a path of the project.
   * @param {string} target - Path relative to the root.
   * @returns {Promise<{root: string, files: string[], links: string[], skipped: string[], unreadable: string[]}>}
   *   Real root and paths relative to it.
   */
  async #list(target) {
    const root = await fs.realpath(this.#paths.getRoot());
    const start = await fs.realpath(this.#paths.getSafePath(target)).catch((error) => {
      if (error.code === "ENOENT") throw new Error(`Path not found: ${target}`, { cause: error });
      throw error;
    });
    return { root, ...(await projectFiles(root, start)) };
  }

  /**
   * Searches for files matching a glob pattern. Without a slash it is compared with the names at any depth.
   * @param {string} pattern - The search pattern.
   * @returns {Promise<string>} JSON string of matching file paths.
   * @throws {Error} If the search process fails.
   */
  async searchFilesPatternFixed(pattern) {
    const wanted = pattern.replace(/^(\.?\/)+/, "");
    // The folders before the first wildcard are a path given on purpose, even if .gitignore leaves it out.
    const folders = wanted.split("/").slice(0, -1);
    const fixed = folders.slice(
      0,
      folders.concat("*").findIndex((name) => /[*?[\]{}]/.test(name)),
    );
    const listing = await this.#list(fixed.join("/") || ".");
    const matches = [...listing.files, ...listing.links].sort().filter((file) => {
      const name = wanted.includes("/") ? file : path.basename(file);
      return path.matchesGlob(comparable(name), comparable(wanted));
    });
    const visible = matches.slice(0, MAX_RESULTS);
    const warnings = coverageWarnings(listing, !matches.length);
    if (matches.length > MAX_RESULTS) {
      warnings.unshift(`truncated: showing ${MAX_RESULTS} of ${matches.length} matches; use a narrower pattern`);
    }
    return JSON.stringify([...visible, ...warnings.map((warning) => `[warning] ${warning}`)]);
  }

  /**
   * Searches for text in the files of the project, ignoring case. A query that finds nothing as text is
   * tried as a regular expression, and the other way round.
   * @param {string} query - Text, one|two alternatives or a regular expression.
   * @param {string} searchPath - The path to search in.
   * @returns {Promise<string>} Matching lines, as file:line: text, and warnings.
   * @throws {Error} If the path does not exist or the expression takes too long.
   */
  async searchText(query, searchPath = ".") {
    if (!query || query.trim() === "") return "No matches.";
    const listing = await this.#list(searchPath);
    const files = listing.files.filter((file) => !holdsSecrets(file));
    /** @type {Awaited<ReturnType<typeof searchFiles>>} */
    const nothing = { matches: [], counts: [], large: [] };
    const { matches, counts, large } = await searchExpressions(query).reduce(async (previous, { source, literal }) => {
      const result = await previous;
      if (result.matches.length) return result;
      return this.#search({ root: listing.root, files, source, limit: MAX_RESULTS }, literal);
    }, Promise.resolve(nothing));

    const total = counts.reduce((sum, [, count]) => sum + count, 0);
    const shown = new Set(matches.map(({ file }) => file));
    const others = counts.filter(([file]) => !shown.has(file)).map(([file, count]) => `${file} (${count})`);
    const warnings = [
      total > matches.length &&
        `Truncated: showing ${matches.length} of ${total} matches.${others.length ? ` Also in: ${enumerate(others)}.` : ""}`,
      ...coverageWarnings(listing, !total),
      large.length && `Too large to search: ${enumerate(large)}.`,
    ].filter(Boolean);
    // Plain text costs less than JSON, and shows the quotes as they are in the file.
    const found = matches.map(({ file, line, content }) => `${file}:${line}: ${content}`);
    return [...found, ...warnings.map((warning) => `[warning] ${warning}`)].join("\n") || "No matches.";
  }

  /**
   * Runs a search. Plain text always ends; a regular expression runs apart, where it can be stopped.
   * @param {{root: string, files: string[], source: string, limit: number}} request - Search to run.
   * @param {boolean} literal - Whether it is plain text.
   * @returns {ReturnType<typeof searchFiles>} Matches found.
   */
  #search(request, literal) {
    if (literal) return searchFiles(request);
    return new Promise((resolve, reject) => {
      const worker = new Worker(SEARCH_WORKER, { workerData: request });
      const timer = setTimeout(() => {
        reject(new Error("The regular expression takes too long. Use a simpler one, plain text or a narrower path."));
        worker.terminate();
      }, this.#timeoutMs);
      worker.once("message", resolve);
      worker.once("error", reject);
      worker.once("exit", () => clearTimeout(timer));
    });
  }
}
