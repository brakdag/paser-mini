import { spawn } from "child_process";
import path from "path";
import fs from "fs/promises";
import PathValidator, { holdsSecrets } from "../utils/pathValidator.js";

const MAX_STDOUT_SIZE = 50 * 1024; // 50KB limit to prevent context overflow
const MAX_RESULTS = 10;
const MAX_GREP_LINES = 50;
const GREP_TIMEOUT_MS = 80000;
const STOP_WARNINGS = {
  lines: `Search stopped after ${MAX_GREP_LINES} matching lines; results are incomplete. Use a more specific query or path.`,
  size: `Search stopped after ${MAX_STDOUT_SIZE / 1024}KB of output; results are incomplete. Use a more specific query or path.`,
  timeout: `Search timed out after ${GREP_TIMEOUT_MS / 1000}s; results are incomplete. Use a more specific query or path.`,
};
const TRUNCATED_WARNING = `Truncated: showing ${MAX_RESULTS} matches; more exist. Use a more specific query or path.`;

/**
 * Tools for searching files and text within the project.
 */
export default class SearchTools {
  #paths;

  /**
   * Binds searches to one stable project root.
   * @param {object} [options] - Tool dependencies.
   * @param {PathValidator|typeof PathValidator} [options.pathValidator] - Project policy.
   */
  constructor({ pathValidator = PathValidator } = {}) {
    this.#paths = pathValidator;
  }

  /**
   * Searches for files matching a glob-like pattern.
   * @param {string} pattern - The search pattern.
   * @returns {Promise<string>} JSON string of matching file paths.
   * @throws {Error} If the search process fails.
   */
  async searchFilesPatternFixed(pattern) {
    const results = [];
    let skipped = 0;
    const regex = this.#globToRegex(pattern);
    const root = this.#paths.getRoot();

    /**
     * Recursively walks through directories to find matching files.
     * @param {string} dir - The directory to walk.
     */
    const walk = async (dir) => {
      let files;
      try {
        files = await fs.readdir(dir, { withFileTypes: true });
      } catch (error) {
        // Entries may be deleted after their parent directory was listed.
        if (error.code === "ENOENT" && dir !== root) return;
        if (["EACCES", "EPERM"].includes(error.code) && dir !== root) {
          skipped += 1;
          return;
        }
        throw error;
      }
      await Promise.all(
        files.map(async (file) => {
          if (file.name === ".git" || file.name === "node_modules") {
            return;
          }

          const res = path.join(dir, file.name);
          const relative = path.relative(root, res);
          if (file.isDirectory()) {
            await walk(res);
          } else if (regex.test(file.name) || regex.test(relative)) {
            results.push(relative);
          }
        }),
      );
    };

    await walk(root);
    results.sort();
    const visible = results.slice(0, MAX_RESULTS);
    if (results.length > MAX_RESULTS) {
      visible.push(`[warning] truncated: showing ${MAX_RESULTS} of ${results.length} matches; use a narrower pattern`);
    }
    if (skipped) visible.push(`[warning] ${skipped} unreadable directories skipped`);
    return JSON.stringify(visible);
  }

  /**
   * Converts a simple glob pattern to a Regular Expression.
   * @param {string} glob - The glob pattern.
   * @returns {RegExp} The resulting regular expression.
   */
  #globToRegex(glob) {
    let result = "";
    const specialChars = '.+^${}()|[]"\\';
    for (let i = 0; i < glob.length; i += 1) {
      const char = glob[i];
      if (glob.startsWith("**/", i)) {
        result += "(?:.*/)?";
        i += 2;
      } else if (char === "*") {
        result += ".*";
      } else if (char === "?") {
        result += ".";
      } else if (specialChars.includes(char)) {
        result += `\\${char}`;
      } else {
        result += char;
      }
    }
    return new RegExp(`^${result}$`, "i");
  }

  /**
   * Searches for a text query globally across the project using grep.
   * @param {string} query - The text to search for.
   * @param {string} searchPath - The path to search in.
   * @returns {Promise<string>} JSON string of matching lines and files.
   * @throws {Error} If the grep process fails unexpectedly.
   */
  async searchText(query, searchPath = ".") {
    if (!query || query.trim() === "") {
      return JSON.stringify([]);
    }

    return new Promise((resolve, reject) => {
      const rootPath = this.#paths.getRoot();
      const targetPath = this.#paths.getSafePath(searchPath);
      const child = spawn("grep", [
        "-rInHZ",
        "--exclude-dir=.git",
        "--exclude-dir=node_modules",
        "--exclude-dir=log",
        "--",
        query,
        targetPath,
      ]);

      let stdoutData = "";
      let stderrData = "";
      let timer;
      let settled = false;

      /**
       * Settles the promise once and stops the grep process.
       * @param {string|null} stopReason - Why the search was cut short, if it was.
       */
      const stop = (stopReason) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        child.kill("SIGKILL");
        resolve(JSON.stringify(this.#parseGrepOutput(stdoutData, rootPath, stopReason)));
      };

      child.stdout.on("data", (data) => {
        if (settled) return;
        stdoutData += data.toString();

        // Abort early so that huge outputs are never read in full
        if (Buffer.byteLength(stdoutData, "utf8") > MAX_STDOUT_SIZE) {
          stop("size");
        } else if (stdoutData.split("\n").filter(Boolean).length >= MAX_GREP_LINES) {
          stop("lines");
        }
      });

      child.stderr.on("data", (data) => {
        if (stderrData.length < 1000) stderrData += data.toString();
      });

      child.on("error", (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(err);
      });

      child.on("close", (code) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (code === 1) {
          resolve(JSON.stringify([]));
        } else if (code === 0 || code === null) {
          resolve(JSON.stringify(this.#parseGrepOutput(stdoutData, rootPath)));
        } else if (stdoutData) {
          const results = this.#parseGrepOutput(stdoutData, rootPath);
          results.push({ warning: `Some paths were not searched: ${stderrData.trim().slice(0, 500)}` });
          resolve(JSON.stringify(results));
        } else {
          reject(new Error(`Grep failed (code ${code}): ${stderrData.trim().slice(0, 500)}`));
        }
      });

      timer = setTimeout(() => stop("timeout"), GREP_TIMEOUT_MS);
    });
  }

  /**
   * Parses the raw stdout from grep into structured results, appending a warning when cut short.
   * @param {string} stdout - The raw grep output.
   * @param {string} rootPath - The root path for relative path calculation.
   * @param {string|null} [stopReason] - Why grep was killed early: "lines", "size" or "timeout".
   * @returns {object[]} Matches, followed by at most one warning object.
   */
  #parseGrepOutput(stdout, rootPath, stopReason = null) {
    const MAX_RESULT_LENGTH = 1000; // 1KB limit per matched line content

    // The last segment is empty, or a partial line cut off by an early kill.
    const matches = stdout
      .split("\n")
      .slice(0, -1)
      .map((line) => {
        // grep -Z separates the file name with NUL, so names may contain colons.
        const separator = line.indexOf("\0");
        const colon = line.indexOf(":", separator);
        if (separator === -1 || colon === -1) return null;

        const file = path.relative(rootPath, line.slice(0, separator));
        if (holdsSecrets(file)) return null;
        const lineNum = parseInt(line.slice(separator + 1, colon), 10);
        const content = line.slice(colon + 1);

        if (Number.isNaN(lineNum)) {
          return null;
        }

        const truncatedContent =
          content.length > MAX_RESULT_LENGTH
            ? `${content.substring(0, MAX_RESULT_LENGTH)}... (truncated)`
            : content.trim();

        return {
          file,
          line: lineNum,
          content: truncatedContent,
        };
      })
      .filter(Boolean);

    /** @type {object[]} */
    const results = matches.slice(0, MAX_RESULTS);
    if (stopReason) {
      results.push({ warning: STOP_WARNINGS[stopReason] });
    } else if (matches.length > MAX_RESULTS) {
      results.push({ warning: TRUNCATED_WARNING });
    }
    return results;
  }
}
