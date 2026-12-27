import { spawn } from "child_process";
import PathValidator from "../utils/pathValidator.js";
import { commandEnvironment } from "../shared/environment.js";

const PROMPT = "debug> ";
const TIMEOUT_MS = 5000;
const POLL_INTERVAL_MS = 50;

/** @typedef {import("node:child_process").ChildProcessWithoutNullStreams} Inspector */

/**
 * Manages a stateful NodeJS inspect session.
 */
export default class InspectTools {
  /** @type {Inspector|null} */
  #inspectProcess = null;

  #buffer = "";

  #waiters = new Set();

  /** @type {Promise<void>|null} */
  #closing = null;

  #generation = 0;

  #spawnProcess;

  /**
   * Creates an inspector with an injectable process launcher.
   * @param {object} [options] - Process dependencies.
   * @param {(command: string, args: string[], options: object) => object} [options.spawnProcess] - Child process launcher.
   */
  constructor({ spawnProcess = spawn } = {}) {
    this.#spawnProcess = spawnProcess;
  }

  /**
   * Resolves when the debug prompt appears in the buffer.
   * @returns {Promise<string>} Accumulated output up to the prompt.
   */
  #waitForPrompt() {
    return new Promise((resolve) => {
      let resolved = false;
      /** @type {ReturnType<typeof setInterval>} */
      let interval;
      /** @type {ReturnType<typeof setTimeout>} */
      let timeout;
      /** @type {() => void} */
      let cancel;

      /**
       * Resolves the promise with the given output.
       * @param {string} output - The output to resolve with.
       * @param {boolean} isTimeout - Whether this is a timeout resolution.
       */
      const done = (output, isTimeout = false) => {
        if (resolved) return;
        resolved = true;
        this.#waiters.delete(cancel);
        clearInterval(interval);
        clearTimeout(timeout);
        this.#buffer = "";
        resolve(output.trim() || (isTimeout ? "Timeout: No prompt received." : ""));
      };

      /**
       * Checks if the prompt is in the buffer or process has terminated.
       */
      const check = () => {
        if (resolved) return;

        const idx = this.#buffer.indexOf(PROMPT);
        if (idx !== -1) {
          const output = this.#buffer.substring(0, idx);
          this.#buffer = this.#buffer.substring(idx + PROMPT.length);
          done(output);
          return;
        }

        if (!this.#inspectProcess) {
          done(this.#buffer);
        }
      };

      /**
       * Completes pending polling when the owner closes the session.
       * @returns {void}
       */
      cancel = () => done(this.#buffer);
      this.#waiters.add(cancel);
      interval = setInterval(check, POLL_INTERVAL_MS);

      timeout = setTimeout(() => done(this.#buffer, true), TIMEOUT_MS);
    });
  }

  /**
   * Stops the inspector process group, resolves polling and waits for process exit.
   * @returns {Promise<void>} Idempotent cleanup completion.
   */
  close() {
    if (this.#closing) return this.#closing;
    this.#generation += 1;
    const child = this.#inspectProcess;
    this.#inspectProcess = null;
    this.#waiters.forEach((done) => done());
    this.#buffer = "";
    if (!child) return Promise.resolve();
    /**
     * Terminates both the debugger and its debuggee on Unix.
     * @param {"SIGTERM"|"SIGKILL"} signal - Termination signal.
     */
    const kill = (signal) => {
      try {
        if (child.pid && process.platform !== "win32") process.kill(-child.pid, signal);
        else child.kill(signal);
      } catch (error) {
        if (error.code !== "ESRCH") throw error;
      }
    };
    this.#closing = new Promise((/** @type {(value?: void) => void} */ resolve) => {
      if (!child.pid || child.exitCode !== null) {
        kill("SIGKILL");
        resolve();
        return;
      }
      const timer = setTimeout(() => kill("SIGKILL"), 200);
      child.once("close", () => {
        clearTimeout(timer);
        kill("SIGKILL");
        resolve();
      });
      child.stdin.destroy();
      kill("SIGTERM");
    });
    return this.#closing;
  }

  /**
   * Starts or interacts with a node inspect session.
   * @param {string} [path] - The file to inspect.
   * @param {string} [command] - The command to send to the inspector.
   * @returns {Promise<string>} The output of the inspection or command.
   */
  async inspect(path, command) {
    if (!path && !command) {
      throw new Error("Either 'path' to start or 'command' to interact must be provided.");
    }
    // A running session takes the command; the path is ignored (or used as the command when none is given).
    if (this.#inspectProcess) return this.#sendCommand(String(command || path));
    if (path) return this.#startSession(path, command);
    throw new Error("No active node inspect session. Provide a 'path' to start a new session.");
  }

  /**
   * Starts a debugger for a file, waits for its first prompt and optionally runs one startup command.
   * @param {string} path - The file to inspect.
   * @param {string} [command] - Optional command to run once the debugger has stabilised.
   * @returns {Promise<string>} Startup status, or the command output.
   */
  async #startSession(path, command) {
    const safePath = PathValidator.getSafePath(path);
    this.#buffer = "";
    const generation = this.#generation;
    if (this.#closing) await this.#closing;
    if (this.#inspectProcess) throw new Error("An inspector session is already active");
    if (generation !== this.#generation) throw new Error("Inspector was closed during startup");
    this.#closing = null;
    const child = this.#spawnInspector(safePath);

    const startupOutput = await this.#waitForPrompt();
    if (this.#inspectProcess !== child) {
      return `Process exited during startup.\nOutput:\n${startupOutput}`;
    }
    if (!command) return "Inspect session started.";

    // Allow the debugger to stabilize in paused state after break-on-start
    await new Promise((r) => {
      setTimeout(r, 200);
    });
    if (this.#inspectProcess !== child) return "[Process terminated]";
    return this.#writeCommand(child, command);
  }

  /**
   * Launches the node inspector and wires its output and lifecycle events into the session state.
   * @param {string} safePath - Validated path to inspect.
   * @returns {Inspector} The spawned child process, now the active inspector.
   */
  #spawnInspector(safePath) {
    const options = {
      detached: process.platform !== "win32",
      env: commandEnvironment(),
    };
    const child = /** @type {Inspector} */ (this.#spawnProcess("node", ["inspect", safePath], options));
    this.#inspectProcess = child;

    /**
     * Handles incoming data from stdout/stderr.
     * @param {Buffer} data - The data chunk received.
     */
    const dataHandler = (data) => {
      this.#buffer += data.toString();
    };

    child.stdout.on("data", dataHandler);
    child.stderr.on("data", dataHandler);

    child.on("error", (err) => {
      this.#buffer += `Inspector error: ${err.message}`;
      if (this.#inspectProcess === child) this.#inspectProcess = null;
      this.#waiters.forEach((done) => done());
    });
    child.on("close", () => {
      child.stdout.removeListener("data", dataHandler);
      child.stderr.removeListener("data", dataHandler);
      child.stdin.destroy();
      if (this.#inspectProcess === child) this.#inspectProcess = null;
      this.#waiters.forEach((done) => done());
    });
    return child;
  }

  /**
   * Handles a command sent to the active session, including the exit keywords and dead processes.
   * @param {string} command - Command text.
   * @returns {Promise<string>} The command output or a termination notice.
   * @throws {Error} If the inspector process has already terminated.
   */
  async #sendCommand(command) {
    if (command === "exit" || command === ".exit" || command === "kill") {
      await this.close();
      return "Node inspect session terminated.";
    }
    const child = this.#inspectProcess;
    if (!child || child.killed) {
      this.#inspectProcess = null;
      this.#buffer = "";
      throw new Error("Inspect process has terminated. Start a new session with a 'path'.");
    }
    return this.#writeCommand(child, command);
  }

  /**
   * Writes one command to the debugger and returns the output up to the next prompt.
   * @param {Inspector} child - Active inspector process.
   * @param {string} command - Command text.
   * @returns {Promise<string>} The command output, annotated when the process ended.
   */
  async #writeCommand(child, command) {
    this.#buffer = "";
    child.stdin.write(`${command}\n`);
    const output = await this.#waitForPrompt();
    if (!this.#inspectProcess) {
      return `${output}\n\n[Process terminated]`;
    }
    return output;
  }
}
