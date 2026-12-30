import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { json } from "node:stream/consumers";
import { fileURLToPath } from "node:url";
import { spawn as spawnPty } from "node-pty";

const MAIN = fileURLToPath(new URL("../src/main.js", import.meta.url));

/**
 * Interprets what a program wrote, with the sequences that Paser Mini and readline use.
 * @param {string} output - Everything that it wrote.
 * @param {number} [columns] - Width of the terminal.
 * @param {number} [height] - Rows of the terminal.
 * @returns {string[]} Every row that can be seen, also the ones that went up out of the screen.
 */
export function screenOf(output, columns = 80, height = 24) {
  /** @type {string[][]} */
  const rows = [[]];
  let [top, y, x] = [0, 0, 0];
  let saved = [0, 0];
  /** Goes down, which moves the screen in its last row. */
  const newRow = () => {
    y += 1;
    rows[y] ??= [];
    top = Math.max(top, y - height + 1);
  };
  /**
   * @param {string} name - Letter of a sequence.
   * @param {number} number - Its number, or 0.
   */
  const run = (name, number) => {
    const distance = number || 1;
    if (name === "A") y = Math.max(top, y - distance);
    else if (name === "C") x = Math.min(columns - 1, x + distance);
    else if (name === "D") x = Math.max(0, x - distance);
    else if (name === "G") x = distance - 1;
    else if (name === "K" && number === 2) rows[y] = [];
    else if (name === "J" || name === "K") rows[y] = rows[y].slice(0, x);
    if (name === "J") rows.length = y + 1;
  };
  /** @param {string} char - Character that takes one column. */
  const write = (char) => {
    // A terminal starts another row when the next character does not fit, and not before.
    if (x === columns) {
      newRow();
      x = 0;
    }
    while (rows[y].length < x) rows[y].push(" ");
    rows[y][x] = char;
    x += 1;
  };
  // eslint-disable-next-line no-control-regex -- Terminal sequences are the subject under test.
  const pieces = output.matchAll(/\x1b\[\??([\d;]*)([A-Za-z])|\x1b\][^\x07]*\x07|\x1b[c78]|[\s\S]/gu);
  Array.from(pieces).forEach(([text, number, name]) => {
    if (name) run(name, Number(number));
    else if (text === "\x1bc") {
      rows.splice(0, rows.length, []);
      [top, y, x] = [0, 0, 0];
    } else if (text === "\x1b7") saved = [y - top, x];
    else if (text === "\x1b8") [y, x] = [top + saved[0], saved[1]];
    else if (text === "\r") x = 0;
    else if (text === "\n") newRow();
    else if (!text.startsWith("\x1b")) write(text);
  });
  return rows.map((row) => row.join("").trimEnd());
}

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

  /** @returns {string} What a person sees, one line for each row. */
  get screen() {
    return screenOf(this.output, this.process.cols, this.process.rows).join("\n");
  }

  /**
   * Waits for some output. The deadline belongs to each test.
   * @param {RegExp} pattern - Expected output.
   * @param {() => string} [read] - Where to look for it, by default in everything that the program wrote.
   * @returns {Promise<RegExpExecArray>} The match.
   */
  async until(pattern, read = () => this.output) {
    let exited = false;
    while (!pattern.test(read())) {
      if (exited) throw new Error(`Exited without ${pattern}: ${JSON.stringify(this.output)}`);
      exited = await Promise.race([this.#changed.promise.then(() => false), this.exit.then(() => true)]);
    }
    return pattern.exec(read());
  }
}

/**
 * Starts the real application in a temporary project and HOME, connected to a local server that simulates
 * the model, and waits for its prompt.
 * @param {object} t - Test context.
 * @param {Array<string|null|{status: number, body: object}|((message: string, messages: object[]) => string|object|Promise<string>)>} replies - Reply to each request, or a function that writes it from the last message or from all of them, maybe later; null means one that never ends, and an object, one that is rejected.
 * @param {object} [options] - Session options.
 * @param {string[]} [options.args] - Command-line arguments.
 * @param {object} [options.config] - Settings of the user.
 * @param {Record<string, string>} [options.files] - Contents of some files of the project.
 * @param {RegExp} [options.ready] - What to wait for, by default the prompt.
 * @returns {Promise<Terminal & {requests: string[], conversations: Array<Array<{role: string, content: string}>>, project: string, cancelled: Promise<unknown>, reopen: (...args: string[]) => Terminal}>} Running chat, the last message of the user in each request, all of its messages, the moment when an endless reply is cancelled, and how to open the application again in the same project.
 */
export async function startChat(t, replies, { args = [], config = {}, files = {}, ready = /> / } = {}) {
  const requests = [];
  const conversations = [];
  const cancelled = Promise.withResolvers();
  const server = http.createServer(async (request, response) => {
    const { messages } = /** @type {{messages: Array<{role: string, content: string}>}} */ (await json(request));
    requests.push(messages.filter(({ role }) => role === "user").at(-1).content);
    conversations.push(messages);
    const next = replies[requests.length - 1];
    const reply = typeof next === "function" ? await next(requests.at(-1), messages) : next;
    if (reply && typeof reply === "object") {
      response.writeHead(reply.status, { "content-type": "application/json" });
      response.end(JSON.stringify(reply.body));
      return;
    }
    response.writeHead(200, { "content-type": "text/event-stream" });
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
  await fs.mkdir(path.join(project, ".paser-mini", "config"), { recursive: true });
  await Promise.all(Object.entries(files).map(([name, text]) => fs.writeFile(path.join(project, name), text)));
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
  /**
   * @param {...string} options - Command-line arguments.
   * @returns {Terminal} The application, which starts now.
   */
  const reopen = (...options) => new Terminal(t, [MAIN, ...options], { cwd: project, env });
  const terminal = reopen(...args);
  await terminal.until(ready);
  return Object.assign(terminal, { requests, conversations, project, cancelled: cancelled.promise, reopen });
}
