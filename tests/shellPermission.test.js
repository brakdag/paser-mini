import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { PassThrough } from "node:stream";
import { setTimeout as sleep } from "node:timers/promises";
import ChatManager from "../src/core/chatManager.js";
import SystemCommands from "../src/core/commandHandlers/system.js";
import ExecutionEngine from "../src/core/executionEngine.js";
import PipelineUI from "../src/core/pipelineUI.js";
import SmartToolParser from "../src/core/smartParser.js";
import { TerminalInput } from "../src/core/terminalInput.js";
import TerminalUI from "../src/core/terminalUI.js";
import visibleText from "../src/utils/visibleText.js";
import stub from "./stub.js";
import { startChat } from "./terminalHarness.js";

const QUESTION = /The agent wants to run:/g;

/**
 * Starts the application asking before each command.
 * @param {object} t - Test context.
 * @param {string[]} commands - Commands that the model tries, one in each request.
 * @returns {Promise<object>} Running chat, and how to wait for each question.
 */
async function askingChat(t, commands) {
  const calls = commands.map((command) => `Əexecute(${JSON.stringify(command)})`);
  const h = await startChat(t, [...calls, "Finished."], { config: { execute_enabled: "ask" } });
  /**
   * @param {number} count - Questions until now.
   * @returns {Promise<unknown>} The last one is waiting for an answer.
   */
  const asked = (count) => h.until(new RegExp(`(wants to run:[^]*){${count}}what to do instead\\s+> $`));
  h.type("go");
  await asked(1);
  return Object.assign(h, { asked });
}

test("each command waits for the user, who can refuse it and say why", { timeout: 30000 }, async (t) => {
  const h = await askingChat(t, ["echo 1 > one.txt", "echo 2 > two.txt", "echo 3 > three.txt"]);
  assert.match(h.screen, /⚠ The agent wants to run:\n {4}echo 1 > one\.txt\ny: yes · a: always/);
  assert.equal(fs.existsSync(path.join(h.project, "one.txt")), false);
  h.type("y");
  await h.asked(2);
  assert.equal(fs.readFileSync(path.join(h.project, "one.txt"), "utf8"), "1\n");
  assert.match(h.requests[1], /^\[execute\] ✓ OK/);

  h.type("");
  await h.asked(3);
  assert.match(h.requests[2], /^\[execute\] ✗ ERROR\n\nThe user did not allow it\. Do not look for another way/);
  // The reason can have a pasted text of several lines.
  h.process.write("Use these: \x1b[200~a.txt\nb.txt\x1b[201~\r");
  await h.until(/Finished\./);
  assert.match(h.requests[3], /The user did not allow it, and said: Use these: a\.txt\nb\.txt$/);
  assert.deepEqual(
    fs.readdirSync(h.project).filter((name) => name.endsWith(".txt")),
    ["one.txt"],
  );
  assert.match(
    fs.readFileSync(path.join(h.project, ".paser-mini/log/session.log"), "utf8"),
    /ALLOWED: echo 1 > one\.txt[^]*NOT ALLOWED: echo 2 > two\.txt[^]*NOT ALLOWED: echo 3/,
  );
});

test("one answer can allow all the commands of the session", { timeout: 30000 }, async (t) => {
  const h = await askingChat(t, ["echo 1 > one.txt", "echo 2 > two.txt"]);
  h.type("a");
  await h.until(/Finished\./);
  assert.equal(h.output.match(QUESTION).length, 1);
  assert.equal(fs.existsSync(path.join(h.project, "two.txt")), true);
  h.type("/exit");
  await h.exit;
  // It was not saved.
  const next = h.reopen();
  await next.until(/> $/);
  next.type("/config");
  await next.until(/Execute +ASKS BEFORE EACH COMMAND/);
});

test("a question does not take what the user was typing", { timeout: 30000 }, async (t) => {
  /** @type {(value?: unknown) => void} */
  let answer;
  const typed = new Promise((resolve) => {
    answer = resolve;
  });
  const replies = [
    async () => {
      await typed;
      return 'Əexecute("echo 1 > one.txt")';
    },
    "Finished.",
    "Goodbye.",
  ];
  const h = await startChat(t, replies, { config: { execute_enabled: "ask" } });
  h.type("go");
  await h.until(/Waiting for the model/);
  h.process.write("then say ");
  await h.until(/then say /);
  answer();
  await h.until(/what to do instead\s+> $/);
  h.type("y");
  // It is in the line again, without the spaces that a row has at its end.
  await h.until(/Finished\.\n> then say$/, () => h.screen);
  assert.equal(fs.existsSync(path.join(h.project, "one.txt")), true);
  h.type("goodbye");
  await h.until(/Goodbye\./);
  assert.equal(h.requests[2], "then say goodbye");
});

test("Ctrl+C and the commands of the user are not an answer: they stop the agent", { timeout: 30000 }, async (t) => {
  const h = await askingChat(t, ["echo 1 > one.txt", "echo 2 > two.txt"]);
  h.process.write("\x03");
  await h.until(/Interrupted\.[^]*> $/);
  h.type("go on");
  await h.asked(2);
  assert.match(h.requests[1], /The user interrupted the turn[^]*go on$/);
  assert.doesNotMatch(h.requests[1], /did not allow it/);
  h.type("/exit");
  assert.equal((await h.exit).exitCode, 0);
  assert.deepEqual(
    fs.readdirSync(h.project).filter((name) => name.endsWith(".txt")),
    [],
  );
});

test("the question shows the whole command, also what tries to hide", () => {
  const command = "ls\n# \u202Etxt.exe\u200B\x1b[2Jrm -rf ~\ttab 🦉 ñ";
  assert.equal(visibleText(command), "ls\n# \\u{202e}txt.exe\\u{200b}\\u{1b}[2Jrm -rf ~\ttab 🦉 ñ");
});

test("only a clear yes allows a command, and the rest is a reason", async (t) => {
  const ui = new TerminalUI();
  /** @type {string|null} */
  let answer = null;
  const questions = [];
  t.mock.method(process.stdout, "write", () => true);
  t.mock.method(ui, "writeToLog", () => {});
  t.mock.method(ui.input, "ask", async (question) => {
    questions.push(question);
    return answer;
  });
  /** @type {Array<[string|null, object, boolean|"ask"]>} */
  const cases = [
    [null, { isAllowed: false }, "ask"],
    ["", { isAllowed: false }, "ask"],
    ["N", { isAllowed: false }, "ask"],
    ["no", { isAllowed: false }, "ask"],
    ["not now", { isAllowed: false, reason: "not now" }, "ask"],
    ["yes, but first save it", { isAllowed: false, reason: "yes, but first save it" }, "ask"],
    ["y", { isAllowed: true }, "ask"],
    ["Sí", { isAllowed: true }, "ask"],
    ["a", { isAllowed: true }, true],
  ];
  for (const [text, expected, access] of cases) {
    answer = text;
    ui.setBashEnabled("ask");
    assert.deepEqual(await ui.askPermission("rm \u202Etxt.a"), expected, String(text));
    assert.equal(ui.bashEnabled, access, String(text));
  }
  assert.match(questions[0], /\n {4}rm \\u\{202e\}txt\.a\n/);
});

test("a question without a terminal has no answer, instead of taking the next message", async (t) => {
  const { createInterface } = readline;
  t.mock.method(readline, "createInterface", () =>
    createInterface({ input: new PassThrough(), output: new PassThrough(), terminal: false }),
  );
  t.mock.method(process.stdout, "write", () => true);
  const input = new TerminalInput();
  t.after(() => input.close());
  input.init();
  assert.equal(await Promise.race([input.ask("Allow it?"), sleep(300, "still waiting")]), null);
});

test("what the user runs with /tool does not ask", async () => {
  const origins = [];
  const outcome = { kind: "tool-result", content: [], metadata: {}, isError: false, action: null };
  const execution = { response: "", result: null, outcome, success: true, terminate: false };
  const session = {
    engine: {
      executeToolCall: async (/** @type {unknown[]} */ ...args) => {
        origins.push(args[3]);
        return execution;
      },
    },
    assistant: { injectMessage() {} },
  };
  await SystemCommands.handleTool(stub(session), stub({ displayInfo() {}, displayMessage() {} }), 'execute("id")');
  assert.deepEqual(origins, [{ isOwn: true }]);
});

test("only the tools that run code ask, with all their arguments", async () => {
  const asked = [];
  const ui = {
    bashEnabled: /** @type {const} */ ("ask"),
    startToolMonitoring() {},
    endToolMonitoring() {},
    askPermission: async (/** @type {string} */ action) => {
      asked.push(action);
      return { isAllowed: true };
    },
  };
  const names = ["execute", "eslint", "inspect", "read"];
  const tools = Object.fromEntries(names.map((name) => [name, async () => "ok"]));
  const engine = new ExecutionEngine(tools, new SmartToolParser(), stub(ui));
  await engine.executeToolCall("read", { path: "a.js" });
  await engine.executeToolCall("execute", { command: `echo ${"long ".repeat(50)}end` });
  await engine.executeToolCall("eslint", { path: "a.js" });
  await engine.executeToolCall("inspect", { path: undefined, command: "cont" });
  assert.deepEqual(asked, [`echo ${"long ".repeat(50)}end`, 'eslint("a.js")', 'inspect("cont")']);
  // What the user writes with /tool has been decided already.
  await engine.executeToolCall("execute", { command: "id" }, undefined, { isOwn: true });
  assert.equal(asked.length, 3);
  // Somebody has to answer.
  const alone = new ExecutionEngine(tools, new SmartToolParser(), stub({ ...ui, askPermission: undefined }));
  const { success, result } = await alone.executeToolCall("execute", { command: "id" });
  assert.equal(success, false);
  assert.match(String(result), /did not allow it/);
});

test("without a person who answers, asking is refusing", () => {
  const ui = new PipelineUI();
  /** @type {Array<[boolean|"ask", boolean]>} */
  const cases = [
    ["ask", false],
    [true, true],
    [false, false],
  ];
  cases.forEach(([access, expected]) => {
    ui.setBashEnabled(access);
    assert.equal(ui.bashEnabled, expected);
  });
});

test("a value of the settings that is not known gives no access", () => {
  /** @type {Array<[unknown, boolean|"ask"]>} */
  const cases = [
    ["ask", "ask"],
    [true, true],
    ["true", false],
    ["always", false],
    [1, false],
    [undefined, false],
  ];
  cases.forEach(([value, expected]) => {
    let access;
    const ui = stub({
      setBashEnabled(/** @type {boolean|"ask"} */ enabled) {
        access = enabled;
      },
      setCommandHandler() {},
      setIdentities() {},
      setRenderingMode() {},
    });
    const configManager = { get: (key, fallback) => (key === "execute_enabled" ? value : fallback) };
    const model = { nickname: "a", name: "m", temperature: 1 };
    assert.ok(new ChatManager(stub({ assistant: {}, tools: {}, ui, user: { nickname: "u" }, model, configManager })));
    assert.equal(access, expected, String(value));
  });
});
