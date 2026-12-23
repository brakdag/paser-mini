import { spawn } from "child_process";
import path from "path";
import fs from "fs/promises";
import PathValidator from "../utils/pathValidator.js";

const MAX_STDOUT_SIZE = 50 * 1024; // 50KB limit to prevent context overflow
const MAX_GREP_RESULTS = 10;
const MAX_GREP_LINES = 50;
const GREP_TIMEOUT_MS = 80000;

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
    const visible = results.slice(0, MAX_GREP_RESULTS);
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

      child.stdout.on("data", (data) => {
        stdoutData += data.toString();

        // Abort if output exceeds max size
        if (Buffer.byteLength(stdoutData, "utf8") > MAX_STDOUT_SIZE) {
          child.kill("SIGKILL");
          clearTimeout(timer);
          resolve(this.#parseGrepOutput(stdoutData, rootPath));
          return;
        }

        const currentLines = stdoutData.split("\n").filter(Boolean).length;

        if (currentLines >= MAX_GREP_LINES) {
          child.kill("SIGKILL");
          clearTimeout(timer);
          resolve(this.#parseGrepOutput(stdoutData, rootPath));
        }
      });

      child.stderr.on("data", (data) => {
        if (stderrData.length < 1000) stderrData += data.toString();
      });

      child.on("error", (err) => {
        clearTimeout(timer);
        reject(err);
      });

      child.on("close", (code) => {
        clearTimeout(timer);
        if (code === 1) {
          return resolve(JSON.stringify([]));
        }
        if (code === 0 || code === null) {
          return resolve(this.#parseGrepOutput(stdoutData, rootPath));
        }
        if (stdoutData) {
          const results = JSON.parse(this.#parseGrepOutput(stdoutData, rootPath));
          results.push({ warning: `Some paths were not searched: ${stderrData.trim().slice(0, 500)}` });
          return resolve(JSON.stringify(results));
        }
        return reject(new Error(`Grep failed (code ${code}): ${stderrData.trim().slice(0, 500)}`));
      });

      timer = setTimeout(() => {
        child.kill("SIGKILL");
        resolve(this.#parseGrepOutput(stdoutData, rootPath));
      }, GREP_TIMEOUT_MS);
    });
  }

  /**
   * Parses the raw stdout from grep into a structured JSON format.
   * @param {string} stdout - The raw grep output.
   * @param {string} rootPath - The root path for relative path calculation.
   * @returns {string} JSON string of parsed results.
   */
  #parseGrepOutput(stdout, rootPath) {
    if (!stdout) {
      return JSON.stringify([]);
    }

    const MAX_RESULT_LENGTH = 1000; // 1KB limit per matched line content

    const parsedResults = stdout
      .split("\n")
      .filter((line) => line)
      .slice(0, MAX_GREP_RESULTS)
      .map((line) => {
        // grep -Z separates the file name with NUL, so names may contain colons.
        const separator = line.indexOf("\0");
        const colon = line.indexOf(":", separator);
        if (separator === -1 || colon === -1) return null;

        const filePath = line.slice(0, separator);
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
          file: path.relative(rootPath, filePath),
          line: lineNum,
          content: truncatedContent,
        };
      })
      .filter(Boolean);

    return JSON.stringify(parsedResults);
  }
}

