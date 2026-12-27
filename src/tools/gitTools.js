import { execFile } from "child_process";
import PathValidator, { holdsSecrets, refuseSecrets } from "../utils/pathValidator.js";
import gitPatchPaths from "../utils/gitPatchPaths.js";
import {
  projectFiles,
  requireOwnRepository,
  SAFE_DIFF,
  SAFE_ENVIRONMENT,
  SAFE_OPTIONS,
  withoutRepositoryCommands,
} from "../utils/gitSafety.js";

/** Arguments for every comparison. */
const DIFF = ["--literal-pathspecs", "diff", ...SAFE_DIFF];

/**
 * A failed git invocation. Callers read the process metadata assigned after creation.
 * @typedef {Error & {code?: string|number, signal?: string, stdinError?: Error}} GitCommandError
 */

/**
 * Creates a git failure with its cause, without assigning any metadata yet.
 * @param {string} message - Human-readable failure description.
 * @param {{cause: unknown}} options - Original failure, kept as the error cause.
 * @returns {GitCommandError} The new error, ready for metadata.
 */
function gitCommandError(message, options) {
  return new Error(message, options);
}

/**
 * Explains that a file depends on a command that is not run.
 * @param {string[]} filters - Names of the filters left out.
 * @returns {string} Sentence for the model.
 */
function filtersNotRun(filters) {
  return `Git filters defined by the project are not run: ${filters.join(", ")}.`;
}

/**
 * Git operations wrapper providing a clean interface for repository management.
 * No operation runs a command defined by the repository, because it may come from anyone.
 */
export default class GitTools {
  #cwd;

  #timeoutMs;

  #executable;

  #executableArgs;

  #paths;

  /**
   * Creates a Git wrapper bound to a working directory.
   * @param {object} [options] - Construction options.
   * @param {string} [options.cwd] - Repository directory. Defaults to the
   *   stable project root; tests pass a throwaway repository so they
   *   never mutate the checkout they run in.
   * @param {number} [options.timeoutMs] - Per-command timeout.
   * @param {string} [options.executable] - Git executable or test executable.
   * @param {string[]} [options.executableArgs] - Arguments prepended to each
   *   invocation, useful when injecting a deterministic test executable.
   */
  constructor({ cwd = PathValidator.getRoot(), timeoutMs = 30000, executable = "git", executableArgs = [] } = {}) {
    this.#paths = new PathValidator({ root: cwd });
    this.#cwd = this.#paths.getRoot();
    this.#timeoutMs = timeoutMs;
    this.#executable = executable;
    this.#executableArgs = executableArgs;
  }

  /**
   * Executes a git command and returns the trimmed output.
   * child_process.execFile has no `input` option, so stdin is written and
   * closed explicitly. Without this, `git apply -` waits forever.
   * @param {string[]} args - Command arguments for the git binary.
   * @param {string} [input] - Optional string to pass to stdin.
   * @param {object} [settings] - Output handling and Git configuration.
   * @param {boolean} [settings.trim] - Whether to trim human-readable output.
   * @param {string[]} [settings.options] - Git options that switch off filters and hooks of the repository.
   * @returns {Promise<string>} The trimmed standard output of the command.
   * @throws {Error} If the git command fails or times out.
   */
  async #run(args, input, { trim = true, options = [] } = {}) {
    return new Promise((resolve, reject) => {
      let commandComplete = false;
      /** @type {Error|undefined} */
      let stdinError;
      /** @type {ReturnType<typeof setTimeout>|undefined} */
      let stdinErrorTimer;
      let terminatedForStdinError = false;

      const child = execFile(
        this.#executable,
        [...this.#executableArgs, ...SAFE_OPTIONS, ...options, ...args],
        {
          cwd: this.#cwd,
          timeout: this.#timeoutMs,
          maxBuffer: 10 * 1024 * 1024,
          env: { ...process.env, ...SAFE_ENVIRONMENT, LC_ALL: "C" },
        },
        (error, stdout, stderr) => {
          commandComplete = true;
          clearTimeout(stdinErrorTimer);
          if (error) {
            // Node may report a timeout with `killed: true` and `code: null`
            // (the configured timeout sends SIGTERM), so preserve a useful
            // timeout code for callers as well as the original cause.
            const timedOut = error.killed && !terminatedForStdinError;
            // Keep only the operation and the reason, without the options.
            const operation = args.find((arg) => !arg.startsWith("-"));
            const detail = stderr?.trim() || (timedOut ? `no answer in ${this.#timeoutMs / 1000} s` : error.message);
            const wrappedError = gitCommandError(`Git error (${operation}): ${detail}`, { cause: error });
            wrappedError.code = error.code || (timedOut ? "ETIMEDOUT" : undefined);
            wrappedError.signal = error.signal;
            wrappedError.stdinError = stdinError;
            reject(wrappedError);
            return;
          }
          // Success is defined by the exit code, never by stdout content:
          // `git apply` and `git restore` legitimately print nothing.
          resolve(trim ? stdout.trim() : stdout);
        },
      );

      child.stdin?.on("error", (err) => {
        // EPIPE commonly means the command has already exited and its real
        // exit code is about to arrive. Let that callback win; if the child
        // remains alive, stop it promptly instead of waiting for the command
        // timeout. A successful exit still counts as success despite EPIPE.
        stdinError = err;
        stdinErrorTimer = setTimeout(() => {
          if (!commandComplete && child.exitCode === null && child.signalCode === null) {
            terminatedForStdinError = true;
            child.kill();
          }
        }, 50);
      });

      if (input !== undefined) {
        child.stdin?.end(input);
      } else {
        child.stdin?.end();
      }
    });
  }

  /**
   * @returns {Promise<string>} Settings that apply to the repository, with the file that defines each one.
   */
  #readConfiguration() {
    return this.#run(["config", "--list", "--show-scope", "-z"], undefined, { trim: false });
  }

  /**
   * Checks that the repository belongs to the project, and finds the filters and hooks that it defines. Needed
   * before any operation that reads the index.
   * @returns {Promise<{options: string[], filters: Set<string>}>} Options that switch them off, and the filters affected.
   * @throws {Error} If the repository is of another folder.
   */
  async #inspectRepository() {
    const [directory, listing] = await Promise.all([
      this.#run(["rev-parse", "--absolute-git-dir"]),
      this.#readConfiguration(),
    ]);
    // With this variable, the user chose the repository.
    if (!process.env.GIT_DIR) requireOwnRepository(this.#cwd, directory, listing);
    return withoutRepositoryCommands(listing);
  }

  /**
   * Finds which of the filters that are not run are needed by some files.
   * @param {string[]} files - Names relative to the project.
   * @param {Set<string>} filters - Filters that are not run.
   * @returns {Promise<string[]>} Names of the filters assigned to those files.
   */
  async #missingFilters(files, filters) {
    if (!files.length || !filters.size) return [];
    const input = files.map((name) => `${name}\0`).join("");
    const output = await this.#run(["check-attr", "--stdin", "-z", "filter"], input, { trim: false });
    // Git answers with three fields for each file: name, attribute and value.
    const used = output.split("\0").filter((value, index) => index % 3 === 2 && filters.has(value));
    return [...new Set(used)];
  }

  /**
   * Gets the current repository identifier from the origin URL.
   * @returns {Promise<string|null>} The repository name or null if not found.
   * @throws {Error} If an unexpected error occurs during the retrieval.
   */
  async getCurrentRepo() {
    try {
      const stdout = await this.#run(["remote", "get-url", "origin"]);
      return stdout
        .replace(/\.git$/, "")
        .split(/[:/]/)
        .slice(-2)
        .join("/");
    } catch (e) {
      if (e.message.includes("No such remote") || e.message.includes("not a git repository")) {
        return null;
      }
      throw e;
    }
  }

  /**
   * Gets the changes of the project compared to the index.
   * @param {string} [filePath] - Optional path to limit the diff.
   * @returns {Promise<string>} The diff output or a message indicating no changes.
   */
  async gitDiffAll(filePath) {
    // The root is always given: `core.worktree` can point Git at another folder.
    const target = filePath === undefined ? this.#cwd : this.#paths.getSafePath(filePath);
    const { options, filters } = await this.#inspectRepository();
    const names = await this.#run([...DIFF, "--relative", "--name-only", "-z", "--", target], undefined, {
      trim: false,
      options,
    });
    const files = projectFiles(names);
    const missing = await this.#missingFilters(files, filters);
    const secrets = files.filter(holdsSecrets);
    // The names are only needed to leave something out, because the list can be long.
    const targets = secrets.length ? files.filter((name) => !holdsSecrets(name)) : [target];
    const stdout = targets.length ? await this.#run([...DIFF, "--", ...targets], undefined, { options }) : "";
    const notes = [
      missing.length && `${filtersNotRun(missing)} Files that use them may show changes that are not real.`,
      secrets.length && `Not shown, because they may contain credentials: ${secrets.join(", ")}.`,
    ];
    return [...notes, stdout].filter(Boolean).join("\n\n") || "No changes found.";
  }

  /**
   * Applies a patch directly via stdin to avoid temporary file management.
   * @param {string|{patch: string}} p - Patch content or object containing the patch string.
   * @returns {Promise<string>} The result of the apply command.
   * @throws {Error} If the patch content is missing or the application fails.
   */
  async applyPatch(p) {
    const patch = typeof p === "object" ? p.patch : p;
    if (!patch) throw new Error("Patch content is required.");

    try {
      // Ask Git for exact destination names, including binary patches and
      // quoted filenames. This is read-only; validate every path before apply.
      const stats = await this.#run(["apply", "--numstat", "-z", "-"], patch, { trim: false });
      let prefix = "";
      try {
        const output = await this.#run(["rev-parse", "--show-prefix"], undefined, { trim: false });
        prefix = output.replace(/\n$/, "");
      } catch (error) {
        // git apply also works outside repositories, where names are relative
        // to cwd directly. Other discovery failures must not be swallowed.
        if (!error.message.includes("not a git repository")) throw error;
      }
      /**
       * Converts repository patch names into paths under the project cwd.
       * @param {string} filename - Path reported by Git or a patch header.
       * @returns {string} Project-relative path.
       */
      const relativePath = (filename) => {
        if (!filename.startsWith(prefix)) throw new Error("Security Error: patch path is outside of project root");
        return filename.slice(prefix.length);
      };
      stats
        .split("\0")
        .filter(Boolean)
        .forEach((record) => {
          const fields = record.match(/^[^\t]+\t[^\t]+\t([\s\S]*)$/);
          if (!fields) throw new Error("Cannot determine patch destination");
          this.#paths.getSafeMutationPath(relativePath(fields[1]), { recursive: true });
        });
      gitPatchPaths(patch).forEach((source) => {
        if (source.mutation) this.#paths.getSafeMutationPath(relativePath(source.path), { recursive: true });
        else this.#paths.getSafePath(relativePath(source.path));
      });
      // The patch has everything that it needs, so it also works without a repository.
      const { options } = withoutRepositoryCommands(await this.#readConfiguration());
      return await this.#run(["apply", "--whitespace=nowarn", "-"], patch, { options });
    } catch (e) {
      const wrappedError = gitCommandError(`Patch application failed: ${e.message}`, { cause: e });
      wrappedError.code = e.code;
      wrappedError.signal = e.signal;
      throw wrappedError;
    }
  }

  /**
   * Lists all files currently tracked by git.
   * @returns {Promise<string[]>} An array of file paths.
   */
  async getTrackedFiles() {
    await this.#inspectRepository();
    // Without -z, Git writes the names with accents as escapes, and the other tools do not find them.
    const names = await this.#run(["ls-files", "-z"], undefined, { trim: false });
    return names.split("\0").filter(Boolean);
  }

  /**
   * Restores a specific file to its last committed state.
   * @param {string|{path?: string, filepath?: string}} target - File path, canonical object or legacy filepath object.
   * @returns {Promise<string>} The result of the restore command.
   * @throws {Error} If the file path is missing, or its contents depend on a filter that is not run.
   */
  async restoreFile(target) {
    if (
      target &&
      typeof target === "object" &&
      target.path !== undefined &&
      target.filepath !== undefined &&
      target.path !== target.filepath
    ) {
      throw new Error("Conflicting arguments: path and filepath");
    }
    const filePath = target && typeof target === "object" ? (target.path ?? target.filepath) : target;
    if (typeof filePath !== "string" || !filePath) throw new Error("File path is required.");
    const safePath = this.#paths.getSafeMutationPath(filePath, { recursive: true });
    const { options, filters } = await this.#inspectRepository();
    // Every tracked file, not only the changed ones: the index can hide a change from `git diff`.
    const tracked = await this.#run(["--literal-pathspecs", "ls-files", "-z", "--", safePath], undefined, {
      trim: false,
    });
    const files = projectFiles(tracked);
    refuseSecrets(files);
    const missing = await this.#missingFilters(files, filters);
    if (missing.length) {
      // Do not suggest a way around it: the model could take it, and the filter may be hostile.
      throw new Error(`${filtersNotRun(missing)} Ask the user to restore ${filePath} from a terminal.`);
    }
    // Git deletes a file before reading what it has to write. If the contents are missing, as can
    // happen in a partial clone, this comparison fails first and the file stays.
    await this.#run([...DIFF, "--numstat", "--", safePath], undefined, { options });
    return this.#run(["--literal-pathspecs", "restore", "--", safePath], undefined, { options });
  }
}
