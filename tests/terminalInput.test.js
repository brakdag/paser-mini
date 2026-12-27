import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { json } from "node:stream/consumers";
import { PassThrough } from "node:stream";
import { fileURLToPath } from "node:url";
import { spawn as spawnPty } from "node-pty";
import { TerminalInput } from "../src/core/terminalInput.js";

const MAIN = fileURLToPath(new URL("../src/main.js", import.meta.url));
const MODULE = new URL("../src/core/terminalInput.js", import.meta.url).href;
const ENTER = "\r";
const UP_ARROW = "\x1b[A";
const BACKSPACE = "\x7f";
const END_OF_INPUT = "\x04";

/**
 * @param {string} text - Clipboard text, with the line breaks that the terminal sends.
 * @returns {string} Keys that a terminal sends when the application asked it to mark pasted text.
 */
const paste = (text) => `\x1b[200~${text}\x1b[201~`;

/** A program that runs in a real terminal, with everything it wrote. */
class Terminal {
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
 * Runs code with a TerminalInput called `input`, already started.
 * @param {object} t - Test context.
 * @param {string} code - Module code.
 * @param {object} [options] - Terminal options.
 * @returns {Terminal} Running program.
 */
function inputProgram(t, code, options) {
  const program = `import { TerminalInput } from ${JSON.stringify(MODULE)};
    const input = new TerminalInput();
    input.init();
    ${code}`;
  return new Terminal(t, ["--input-type=module", "-e", program], options);
}

/** Collects every submitted line with its complete text, until the input ends. */
const COLLECT = `
  const received = [];
  for (let line = await input.requestInput(); line !== null; line = await input.requestInput()) {
    received.push(input.expandPastes(line));
  }
  input.close();
  process.stdout.write("RECEIVED" + JSON.stringify(received) + "END");`;

/** @type {Array<[string, string, string]>} Each case submits one message. */
const messages = [
  ["several lines", paste("one\r  two\r\rthree\r"), "one\n  two\n\nthree"],
  ["every kind of line break", paste("a\r\nb\nc\u2028d"), "a\nb\nc\nd"],
  ["text around it", `look: ${paste("one\rtwo")} what is it?`, "look: one\ntwo what is it?"],
  ["two pastes", `${paste("a\rb")} and ${paste("c\rd")}`, "a\nb and c\nd"],
  ["one line, which can still be edited", `${paste("hello\r")}${BACKSPACE}!`, "hell!"],
  ["an erased closing bracket", `${paste("a\rb")}${BACKSPACE}`, "a\nb"],
  ["keys such as Ctrl+D, Ctrl+Z and Tab inside", paste("a\x04b\x1ac\td\re"), "a b c\td\ne"],
  ["control sequences", paste("a\x1b]0;title\x07b\rc"), "a ]0;title b\nc"],
  ["the previous message, from the history", UP_ARROW, "a ]0;title b\nc"],
  ["a mention that is not a paste", "[Pasted #99: 2 lines]", "[Pasted #99: 2 lines]"],
];

test("a pasted text is one message and waits for Enter", { timeout: 15000 }, async (t) => {
  const h = inputProgram(t, COLLECT);
  await h.until(/> /);
  h.process.write(messages.map(([, keys]) => keys + ENTER).join("") + END_OF_INPUT);
  const received = JSON.parse((await h.until(/RECEIVED(.*)END/s))[1]);
  assert.deepEqual(
    Object.fromEntries(messages.map(([label], index) => [label, received[index]])),
    Object.fromEntries(messages.map(([label, , expected]) => [label, expected])),
  );
  assert.equal(received.length, messages.length);
});

test("the terminal marks pastes only while the chat reads from it", { timeout: 15000 }, async (t) => {
  const h = inputProgram(
    t,
    `const mark = (name) => process.stdout.write(name + ";");
     mark("chat");
     input.clearScreen();
     mark("cleared");
     await input.withTerminal({ write() {}, resize() {} }, async () => mark("remote shell"));
     mark("back");
     input.close();
     mark("closed");`,
  );
  await h.exit;
  const events = h.output.match(/\x1b\[\?2004[hl]|\x1bc|[a-z ]+(?=;)/g); // eslint-disable-line no-control-regex
  const on = "\x1b[?2004h";
  const off = "\x1b[?2004l";
  assert.deepEqual(events, [on, "chat", "\x1bc", on, "cleared", off, "remote shell", on, "back", off, "closed"]);
});

test("the chat goes on after Ctrl+Z and fg", { timeout: 15000 }, async (t) => {
  const h = inputProgram(t, COLLECT);
  await h.until(/> /);
  h.process.write("before\x1a");
  // Nothing stops here because no shell controls this terminal: the signal of fg is enough.
  await h.until(/before.*\x1b\[\?2004l/s); // eslint-disable-line no-control-regex
  h.process.kill("SIGCONT");
  await h.until(/\x1b\[\?2004l.*\x1b\[\?2004h.*before/s); // eslint-disable-line no-control-regex
  h.process.write(` and after${ENTER}${END_OF_INPUT}`);
  assert.equal((await h.until(/RECEIVED(.*)END/s))[1], '["before and after"]');
});

test("Ctrl+C works even if the end of a paste never arrives", { timeout: 15000 }, async (t) => {
  const h = inputProgram(t, `process.on("SIGINT", () => process.exit(7)); await input.requestInput();`);
  await h.until(/> /);
  h.process.write("\x1b[200~unfinished\r");
  h.process.write("\x03");
  assert.equal((await h.exit).exitCode, 7);
});

test("the prompt shows again what was being typed, without erasing the output", { timeout: 15000 }, async (t) => {
  const pending = "a pending message that takes three rows";
  const h = inputProgram(
    t,
    `process.stdin.on("keypress", async (text) => {
       if (text !== "#") return;
       input.clearCurrentLine();
       process.stdout.write("ANSWER\\n");
       process.stdout.write("GOT" + (await input.requestInput()) + "END");
       input.close();
     });
     process.stdout.write("ready");`,
    { cols: 20 },
  );
  await h.until(/ready/);
  // Erasing one character makes readline remember how many rows it drew.
  h.process.write(`${pending}!${BACKSPACE}#`);
  const [, shown] = await h.until(/ANSWER\r\n(.*#)/s);
  assert.equal(shown.includes("\x1b[1A") || shown.includes("\x1b[2A"), false, "the cursor must not go back up");
  assert.match(shown.replaceAll("\r\n", ""), /> a pending message that takes three rows#/);
  h.process.write(ENTER);
  assert.equal((await h.until(/GOT(.*)END/s))[1], `${pending}#`);
});

test("a line submitted while the agent works interrupts it and waits; a model change goes first", async (t) => {
  const { createInterface } = readline;
  t.mock.method(readline, "createInterface", () =>
    createInterface({ input: new PassThrough(), output: new PassThrough(), terminal: false }),
  );
  t.mock.method(process.stdout, "write", () => true);
  const input = new TerminalInput();
  t.after(() => input.close());
  input.init();
  const interruptions = [];
  input.commandHandler = {
    isNonBlocking(line) {
      return line === "/config";
    },
    async handle() {
      return true;
    },
    interruptTurn(line) {
      interruptions.push(line);
      return line.startsWith("/models");
    },
  };
  ["one", "", "/config", " two ", "/models 1"].forEach((line) => input.rl.emit("line", line));
  assert.deepEqual(interruptions, ["one", "two", "/models 1"]);
  assert.deepEqual(input.inputQueue, ["/models 1", "one", "two"]);
});

test("a message sent during a response cancels it, and the model receives both", { timeout: 40000 }, async (t) => {
  const requests = [];
  const cancelled = Promise.withResolvers();
  const server = http.createServer(async (request, response) => {
    const { messages: sent } = /** @type {{messages: Array<{role: string, content: string}>}} */ (await json(request));
    requests.push(sent.filter(({ role }) => role === "user").map(({ content }) => content));
    response.writeHead(200, { "content-type": "text/event-stream" });
    /**
     * @param {object} choice - Part of the reply.
     * @returns {boolean} Whether more can be written.
     */
    const send = (choice) => response.write(`data: ${JSON.stringify({ choices: [choice] })}\n\n`);
    if (requests.length > 1) {
      send({ delta: { content: "Final reply" }, finish_reason: "stop" });
      response.end();
      return;
    }
    // This reply never ends: only a cancellation closes it.
    response.on("close", cancelled.resolve);
    send({ delta: { content: "Endless reply " } });
  });
  await new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve(undefined));
  });
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "paser-typing-"));
  t.after(async () => {
    server.closeAllConnections();
    server.close();
    await fs.rm(home, { recursive: true, force: true });
  });
  const { port } = /** @type {import("node:net").AddressInfo} */ (server.address());
  await fs.mkdir(path.join(home, ".paser-mini"));
  await fs.mkdir(path.join(home, "project"));
  await fs.writeFile(
    path.join(home, ".paser-mini", "config.json"),
    JSON.stringify({
      provider: "COMPATIBLE",
      compatible_base_url: `http://127.0.0.1:${port}/v1`,
      model_name: "fixture",
      rpm_limit: 60000,
    }),
  );
  const env = { PATH: process.env.PATH, HOME: home, TERM: "xterm", LANG: "C.UTF-8", PASER_MINI_LOG_LEVEL: "off" };
  const h = new Terminal(t, [MAIN, "--no-system-instruction"], { cwd: path.join(home, "project"), env });

  await h.until(/> /);
  h.process.write(`First question${ENTER}`);
  await h.until(/Endless reply/);
  h.process.write(`${paste("/exit\rsecond question\r")}${ENTER}`);
  await cancelled.promise;
  await h.until(/<assistant> Final reply/);
  // The pasted text is a message, although it starts with the name of a command.
  assert.deepEqual(requests, [["First question"], ["First question\n\n/exit\nsecond question"]]);
  // Clearing the screen resets the terminal, so the marks have to be requested again.
  h.process.write(`/clear${ENTER}`);
  await h.until(/\x1bc\x1b\[\?2004h/); // eslint-disable-line no-control-regex
  h.process.write(`/exit${ENTER}`);
  assert.equal((await h.exit).exitCode, 0);
  assert.ok(h.output.lastIndexOf("\x1b[?2004l") > h.output.lastIndexOf("\x1b[?2004h"));
});
