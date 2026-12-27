import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { currentSignal } from "../shared/cancellation.js";
import { COMMAND_ID, findProcesses, signalProcesses, waitForEnd } from "./commandProcesses.js";

const TIMEOUT_MS = 60000;
const MAX_BUFFER = 1024 * 1024;
/** Time between asking the processes of a command to end and killing them. */
const KILL_DELAY_MS = 2000;
/** Limit to wait for the killed ones, which leaves out those of another user. */
const KILL_WAIT_MS = 500;

/**
 * A command and every process that it starts. They are not a process group of their own, which would be
 * simpler to stop, because they would lose the terminal, where programs such as sudo ask for a password.
 */
class Command {
  #id = randomUUID();

  #output = { stdout: "", stderr: "" };

  /** @type {PromiseWithResolvers<void>} */
  #ended = Promise.withResolvers();

  /** @type {{reason: string, code?: number|string|null, signal?: string|null, killed?: boolean}|null} */
  #failure = null;

  /** @type {ReturnType<typeof setTimeout>|undefined} */
  #killTimer;

  #killing = false;

  #child;

  /**
   * @param {string} file - Program or shell command.
   * @param {string[]} args - Arguments.
   * @param {object} options - Options of the process, and the limit.
   * @param {number} [options.maxBuffer] - Characters accepted from each output.
   * @param {Record<string, string|undefined>} [options.env] - Variables of the command.
   */
  constructor(file, args, { maxBuffer = MAX_BUFFER, env = process.env, ...options }) {
    this.#child = spawn(file, args, {
      ...options,
      env: { ...env, [COMMAND_ID]: this.#id },
      // Nobody can write to a command, so the ones that read their input must not wait for it.
      stdio: ["ignore", "pipe", "pipe"],
    });
    this.#child.once("error", (error) => {
      this.#failure ??= { reason: error.message, code: "code" in error ? String(error.code) : null };
      this.#ended.resolve();
    });
    this.#child.once("close", (code, signal) => this.#onClose(code, signal));
    this.#collect("stdout", maxBuffer);
    this.#collect("stderr", maxBuffer);
  }

  /**
   * Keeps the output of the command up to a limit, which stops it.
   * @param {"stdout"|"stderr"} name - Output.
   * @param {number} limit - Maximum number of characters.
   */
  #collect(name, limit) {
    // There is no output if the system has run out of file descriptors; the error arrives later.
    this.#child[name]?.setEncoding("utf8");
    this.#child[name]?.on("data", (/** @type {string} */ text) => {
      const available = limit - this.#output[name].length;
      this.#output[name] += text.slice(0, available);
      if (text.length > available) {
        const reason = `Stopped because ${name} exceeded ${limit} characters`;
        this.stop({ reason, code: "ERR_CHILD_PROCESS_STDIO_MAXBUFFER" });
      }
    });
  }

  /**
   * Records how the first process ended.
   * @param {number|null} code - Exit code.
   * @param {string|null} signal - Signal that ended it.
   */
  #onClose(code, signal) {
    if (this.#failure) this.#failure.signal = signal;
    else if (code !== 0) this.#failure = { reason: signal ? `Ended by ${signal}` : `Exit code ${code}`, code, signal };
    if (this.#killing) return;
    // While it is being stopped, a process that closed its output can still be running.
    if (!this.#killTimer || !findProcesses(this.#id).length) this.#ended.resolve();
  }

  /**
   * Asks every process to end, and kills the ones that do not.
   * @param {{reason: string, code?: string, killed?: boolean}} failure - Error for the caller.
   */
  stop(failure) {
    if (this.#failure) return;
    this.#failure = failure;
    this.#signal("SIGTERM");
    this.#killTimer = setTimeout(async () => {
      this.#killing = true;
      await waitForEnd(this.#signal("SIGKILL"), KILL_WAIT_MS);
      this.#ended.resolve();
    }, KILL_DELAY_MS);
  }

  /**
   * @param {"SIGTERM"|"SIGKILL"} signal - Signal for every process, or for the only one known without /proc.
   * @returns {number[]} Processes found.
   */
  #signal(signal) {
    const pids = signalProcesses(this.#id, signal);
    if (!pids.length) this.#child.kill(signal);
    return pids;
  }

  /**
   * Waits until every process that has to end has done it.
   * @returns {Promise<{stdout: string, stderr: string}>} Output of a command that ended well.
   * @throws {Error} With the output and the reason of the failure.
   */
  async finish() {
    await this.#ended.promise;
    clearTimeout(this.#killTimer);
    this.#child.stdout?.destroy();
    this.#child.stderr?.destroy();
    if (!this.#failure) return this.#output;
    const message = `${this.#failure.reason}\n${this.#output.stderr}`.trim();
    throw Object.assign(new Error(message), this.#failure, this.#output);
  }
}

/**
 * Runs a command until it ends, its time runs out or the user interrupts it. In the last two cases, every
 * process that it started ends too.
 * @param {string} file - Program, or a shell command with the `shell` option.
 * @param {string[]} args - Arguments.
 * @param {import("node:child_process").SpawnOptions & {timeout?: number, maxBuffer?: number}} [options] - Process options and limits.
 * @returns {Promise<{stdout: string, stderr: string}>} Output of a command that ended well.
 * @throws {Error & {reason: string, code?: number|string|null, signal?: string|null, killed?: boolean, stdout: string, stderr: string}} The same properties as in execFile, and `reason`, which is the message without stderr; `killed` means that its time ran out.
 */
export default async function runCommand(file, args, { timeout = TIMEOUT_MS, ...options } = {}) {
  const signal = currentSignal();
  signal?.throwIfAborted();
  const command = new Command(file, args, options);
  /** @returns {void} Stops the command because the user interrupted the turn or closed the application. */
  const onAbort = () => command.stop({ reason: "Interrupted by the user" });
  signal?.addEventListener("abort", onAbort, { once: true });
  const timer = setTimeout(() => command.stop({ reason: `Stopped after ${timeout / 1000} s`, killed: true }), timeout);
  try {
    return await command.finish();
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onAbort);
  }
}
