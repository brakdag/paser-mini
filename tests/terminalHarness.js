import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { json } from "node:stream/consumers";
import { fileURLToPath } from "node:url";
import { spawn as spawnPty } from "node-pty";

const MAIN = fileURLToPath(new URL("../src/main.js", import.meta.url));

/** A program that runs in a real terminal, with everything it wrote. */
export class Terminal {
  output = "";

  #changed = Promise.withResolvers();

  /**
   * @param {object} t - Test context.
   * @param {string[]} args - Node arguments.
   * @param {object} [options] - Terminal options, such as its size or environment.
   */
  constructor(t, args, options = {}) {
    this.process = spawnPty(process.execPath, args, { name: "xterm", env: { ...process.env }, ...options });
    this.process.onData((data) => {
      this.output += data;
      this.#changed.resolve();
      this.#changed = Promise.withResolvers();
    });
    /** @type {Promise<{exitCode: number}>} */
    this.exit = new Promise((resolve) => {
      this.process.onExit(resolve);
    });
    t.after(() => {
      try {
        this.process.kill("SIGKILL");
      } catch {
        /* Already exited. */
      }
    });
  }

  /**
   * Types a line and presses Enter.
   * @param {string} text - Line.
   */
  type(text) {
    this.process.write(`${text}\r`);
  }

  /**
   * Waits for some output. The deadline belongs to each test.
   * @param {RegExp} pattern - Expected output.
   * @returns {Promise<RegExpExecArray>} The match.
   */
  async until(pattern) {
    let exited = false;
    while (!pattern.test(this.output)) {
      if (exited) throw new Error(`Exited without ${pattern}: ${JSON.stringify(this.output)}`);
      exited = await Promise.race([this.#changed.promise.then(() => false), this.exit.then(() => true)]);
    }
    return pattern.exec(this.output);
  }
}

/**
 * Starts the real application in a temporary project and HOME, connected to a local server that simulates
 * the model, and waits for its prompt.
 * @param {object} t - Test context.
 * @param {Array<string|null|((message: string) => string)>} replies - Reply to each request, or a function that writes it from the last message; null means one that never ends.
 * @param {object} [options] - Session options.
 * @param {string[]} [options.args] - Command-line arguments.
 * @param {object} [options.config] - Settings of the user.
 * @returns {Promise<Terminal & {requests: string[], project: string, cancelled: Promise<unknown>}>} Running chat, the last message of the user in each request, and the moment when an endless reply is cancelled.
 */
export async function startChat(t, replies, { args = [], config = {} } = {}) {
  const requests = [];
  const cancelled = Promise.withResolvers();
  const server = http.createServer(async (request, response) => {
    const { messages } = /** @type {{messages: Array<{role: string, content: string}>}} */ (await json(request));
    requests.push(messages.filter(({ role }) => role === "user").at(-1).content);
    response.writeHead(200, { "content-type": "text/event-stream" });
    const next = replies[requests.length - 1];
    const reply = typeof next === "function" ? next(requests.at(-1)) : next;
    if (reply === null) response.on("close", cancelled.resolve);
    const choice =
      reply === null ? { delta: { content: "Endless reply " } } : { delta: { content: reply }, finish_reason: "stop" };
    response.write(`data: ${JSON.stringify({ choices: [choice] })}\n\n`);
    if (reply !== null) response.end();
  });
  await new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve(undefined));
  });
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "paser-chat-"));
  t.after(async () => {
    server.closeAllConnections();
    server.close();
    await fs.rm(home, { recursive: true, force: true });
  });
  const { port } = /** @type {import("node:net").AddressInfo} */ (server.address());
  const project = path.join(home, "project");
  await fs.mkdir(path.join(home, ".paser-mini"));
  await fs.mkdir(project);
  const settings = {
    provider: "COMPATIBLE",
    compatible_base_url: `http://127.0.0.1:${port}/v1`,
    model_name: "fixture",
    rpm_limit: 60000,
    ...config,
  };
  await fs.writeFile(path.join(home, ".paser-mini", "config.json"), JSON.stringify(settings));
  const env = {
    PATH: process.env.PATH,
    HOME: home,
    TERM: "xterm",
    LANG: "C.UTF-8",
    SHELL: "/bin/sh",
    PASER_MINI_LOG_LEVEL: "off",
  };
  const terminal = new Terminal(t, [MAIN, ...args], { cwd: project, env });
  await terminal.until(/> /);
  return Object.assign(terminal, { requests, project, cancelled: cancelled.promise });
}
