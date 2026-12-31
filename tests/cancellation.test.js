import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { currentSignal, runCancellable } from "../src/shared/cancellation.js";
import ExecutionEngine from "../src/core/executionEngine.js";
import SmartToolParser from "../src/core/smartParser.js";
import { McpManager } from "../src/infrastructure/mcpManager.js";
import EvalTools from "../src/tools/evalTools.js";
import GithubTools from "../src/tools/githubTools.js";
import WebTools from "../src/tools/webTools.js";
import { startChat } from "./terminalHarness.js";
import stub from "./stub.js";

/**
 * @returns {Promise<unknown>} Resolves when the operation that calls it is cancelled.
 */
const cancelled = () =>
  new Promise((resolve) => {
    currentSignal().addEventListener("abort", resolve, { once: true });
  });

test("an operation finds its signal, and one without a signal finds that of its caller", async () => {
  const { signal } = new AbortController();
  assert.equal(currentSignal(), undefined);
  const nested = await runCancellable(async () => {
    await null;
    return [currentSignal(), await runCancellable(async () => currentSignal(), undefined)];
  }, signal);
  assert.deepEqual(nested, [signal, signal]);
});

test("a cancelled operation can still return what it has, and does not start afterwards", async () => {
  const controller = new AbortController();
  const running = runCancellable(async () => {
    await cancelled();
    return "partial";
  }, controller.signal);
  controller.abort(new Error("reason"));
  assert.equal(await running, "partial");
  await assert.rejects(
    runCancellable(() => assert.fail("must not start"), controller.signal),
    /reason/,
  );
});

test("nobody waits for an operation that does not stop, nor for its later failure", async () => {
  const controller = new AbortController();
  const failure = Promise.withResolvers();
  const running = runCancellable(() => failure.promise, controller.signal, 20);
  controller.abort();
  await assert.rejects(running, { name: "TimeoutError" });
  failure.reject(new Error("too late"));
  await new Promise((resolve) => {
    setImmediate(resolve);
  });
});

test("without a time limit, the caller waits until the operation stops", async () => {
  const controller = new AbortController();
  const stopped = Promise.withResolvers();
  const running = runCancellable(() => stopped.promise, controller.signal, Infinity);
  controller.abort();
  // A timer cannot wait forever: it would end at once.
  setTimeout(() => stopped.resolve("stopped"), 30);
  assert.equal(await running, "stopped");
});

test("the model learns whether an interrupted tool stopped", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const statuses = [];
  const ui = {
    startToolMonitoring() {},
    endToolMonitoring(name, success) {
      statuses.push([name, success]);
    },
  };
  const tools = {
    async read() {
      await cancelled();
      throw Object.assign(new Error("canceled"), { code: "ERR_CANCELED" });
    },
    async list() {
      await cancelled();
      return "complete listing";
    },
    tree() {
      return new Promise(() => {});
    },
  };
  const engine = new ExecutionEngine(tools, new SmartToolParser(), stub(ui));
  /**
   * Runs a tool and cancels its turn.
   * @param {string} name - Tool name.
   * @param {object} args - Tool arguments.
   * @returns {Promise<string>} What the model reads.
   */
  const interrupt = async (name, args) => {
    const controller = new AbortController();
    const running = engine.executeToolCall(name, args, controller.signal);
    controller.abort();
    // The tools that react to the cancellation do it before the time runs out.
    await new Promise((resolve) => {
      setImmediate(resolve);
    });
    t.mock.timers.tick(3000);
    return (await running).outcome.content[0].text;
  };
  assert.equal(await interrupt("read", { path: "a" }), "Interrupted by the user.");
  assert.equal(await interrupt("list", { path: "." }), "complete listing");
  assert.equal(
    await interrupt("tree", {}),
    "Interrupted by the user. It did not stop in time, so it may still finish.",
  );
  assert.deepEqual(statuses, [
    ["read", false],
    ["list", true],
    ["tree", false],
  ]);
});

test("an interruption does not cut a write in GitHub, whose outcome would be unknown", async (t) => {
  process.env.GITHUB_TOKEN = "test-credential";
  t.after(() => delete process.env.GITHUB_TOKEN);
  const signals = [];
  const github = new GithubTools({
    client: stub({
      async post(_url, _data, options) {
        signals.push(options.signal);
        await cancelled();
        return { data: {} };
      },
    }),
  });
  const controller = new AbortController();
  const running = runCancellable(() => github.postComment(1, "text", "owner/repo"), controller.signal);
  setImmediate(() => controller.abort());
  assert.match(await running, /posted/i);
  assert.deepEqual(signals, [undefined]);
});

test("interrupting a turn stops downloads, remote tools and sandboxed code", { timeout: 20000 }, async (t) => {
  // It accepts requests and never answers.
  const server = http.createServer(() => {});
  await new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve(undefined));
  });
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const { port } = /** @type {import("node:net").AddressInfo} */ (server.address());
  const url = `http://127.0.0.1:${port}/`;
  const web = new WebTools({
    configManager: {
      get(_key, fallback) {
        return fallback;
      },
    },
  });
  /**
   * Simulates a request that only ends when it is cancelled.
   * @param {{signal?: AbortSignal}} options
   * @returns {Promise<never>} The cancellation.
   */
  const request = ({ signal }) =>
    new Promise((_, reject) => {
      signal.addEventListener("abort", () => reject(new Error("request cancelled")), { once: true });
    });
  process.env.GITHUB_TOKEN = "test-credential";
  t.after(() => delete process.env.GITHUB_TOKEN);
  const github = new GithubTools({
    client: stub({
      get(_url, options) {
        return request(options);
      },
    }),
  });
  t.mock.method(Client.prototype, "connect", async () => {});
  t.mock.method(Client.prototype, "listTools", async () => ({ tools: [{ name: "slow", inputSchema: {} }] }));
  t.mock.method(Client.prototype, "callTool", async (_call, _schema, options) => request(options));
  const mcp = new McpManager({
    createStdioTransport() {
      return { stderr: { on() {} } };
    },
  });
  await mcp.connectServer("server", { command: "server" });
  const operations = {
    fetch() {
      return web.fetchRaw(url);
    },
    url() {
      return web.renderWeb(url);
    },
    issues() {
      return github.listIssues("owner/repo");
    },
    mcp() {
      return mcp.getTools().mcp_server_slow({});
    },
    run() {
      return new EvalTools().executeJS("while (true);");
    },
  };
  const outcomes = await Promise.all(
    Object.entries(operations).map(async ([name, operation]) => {
      const controller = new AbortController();
      setTimeout(() => controller.abort(), 200);
      const { message } = Object(await runCancellable(operation, controller.signal, 2000).catch((error) => error));
      return [name, message];
    }),
  );
  assert.deepEqual(Object.fromEntries(outcomes), {
    fetch: "canceled",
    url: "Fetch failed: canceled",
    issues: "request cancelled",
    mcp: "request cancelled",
    run: "RUN_INTERRUPTED: the user interrupted the execution",
  });
});

/**
 * Waits for a command to write its process identifier.
 * @param {string} file - File that the command creates.
 * @returns {Promise<number>} Process identifier.
 */
async function startedProcess(file) {
  const text = await fs.readFile(file, "utf8").catch(() => "");
  if (text.endsWith("\n")) return Number(text);
  await new Promise((resolve) => {
    setTimeout(resolve, 50);
  });
  return startedProcess(file);
}

/**
 * @param {number} pid - Process identifier.
 * @returns {Promise<boolean>} Whether it is still running.
 */
async function isRunning(pid) {
  const stat = await fs.readFile(`/proc/${pid}/stat`, "utf8").catch(() => "");
  return stat !== "" && !/^\d+ \(.*\) Z/s.test(stat);
}

test("a message or /exit stops the command of the agent, and /help does not", { timeout: 40000 }, async (t) => {
  const command = 'Əexecute("echo $$ > PID; echo working; sleep 300")';
  const h = await startChat(t, [command.replace("PID", "first"), command.replace("PID", "second")], {
    config: { execute_enabled: true },
  });
  h.type("Go");
  const first = await startedProcess(`${h.project}/first`);
  h.type("/help");
  await h.until(/Available Commands/);
  assert.equal(await isRunning(first), true);
  h.type("Do it again");
  const second = await startedProcess(`${h.project}/second`);
  assert.equal(await isRunning(first), false);
  // The model learns what the command had done until then.
  assert.match(
    h.requests[1],
    /^\[The user interrupted the turn\]\n\n\[execute\] ✗ ERROR\n\nBash error: Interrupted by the user\nworking\n/,
  );
  assert.match(h.requests[1], /\n\nDo it again$/);
  const from = performance.now();
  h.type("/exit");
  assert.equal((await h.exit).exitCode, 0);
  assert.ok(performance.now() - from < 5000, "it must not wait for the command");
  assert.equal(await isRunning(second), false);
  assert.doesNotMatch(h.output.slice(h.output.lastIndexOf("/exit")), /Processing new request|rror:/);
});

test("what the model says before its calls is only in the session log", { timeout: 20000 }, async (t) => {
  const h = await startChat(
    t,
    ['Two files mention it, so I read them.\nƏread("a.txt")\nThen the other.', "Final reply"],
    {
      files: { "a.txt": "text" },
    },
  );
  h.type("Go");
  await h.until(/<assistant> Final reply/);
  assert.doesNotMatch(h.screen, /Two files|Then the other/);
  h.type("/exit");
  await h.exit;
  const log = await fs.readFile(`${h.project}/.paser-mini/log/session.log`, "utf8");
  assert.match(log, /\* thought: Two files mention it, so I read them\.\n[^]*\* thought: Then the other\.\n/);
});

test("/pause stops the agent without asking the model, and /resume goes on", { timeout: 20000 }, async (t) => {
  const h = await startChat(t, ['Əexecute("echo $$ > first; echo working; sleep 300")', "Final reply"], {
    config: { execute_enabled: true },
  });
  h.type("Go");
  const command = await startedProcess(`${h.project}/first`);
  h.type("/pause");
  await h.until(/The agent waits for you\./);
  assert.equal(await isRunning(command), false);
  // Another command shows that the chat is waiting, and that nothing was sent meanwhile.
  h.type("/help");
  await h.until(/Available Commands/);
  assert.equal(h.requests.length, 1);
  h.type("/resume");
  await h.until(/<assistant> Final reply/);
  assert.equal(h.requests.length, 2);
  assert.match(
    h.requests[1],
    /^\[The user interrupted the turn\]\n\n\[execute\][^]*\nworking\n[^]*\n\nGo on with the task\./,
  );
});

test(
  "closing the terminal stops the command, and deletes what was saved for the model",
  { timeout: 20000 },
  async (t) => {
    const h = await startChat(t, ['Əexecute("seq 20000")', 'Əexecute("echo $$ > last; exec sleep 300")'], {
      config: { execute_enabled: true },
    });
    h.type("Go");
    const last = await startedProcess(`${h.project}/last`);
    const results = `${h.project}/.paser-mini/results`;
    assert.equal((await fs.readdir(results)).length, 1);
    h.process.kill("SIGHUP");
    await h.exit;
    assert.equal(await isRunning(last), false);
    assert.deepEqual(await fs.readdir(results), []);
  },
);

test("Ctrl+C stops the user's own command, and exits if it is repeated", { timeout: 40000 }, async (t) => {
  const h = await startChat(t, ["Final reply"], { args: ["--no-system-instruction"] });
  h.type("! echo working; echo $$ > own; sleep 300");
  const own = await startedProcess(`${h.project}/own`);
  h.process.write("\x03");
  await h.until(/Interrupted\.\n>$/, () => h.screen);
  assert.equal(await isRunning(own), false);
  // Nobody asks the model about it, but it learns what happened with the next message.
  assert.deepEqual(h.requests, []);
  h.type("Go on");
  await h.until(/<assistant> Final reply/);
  assert.match(h.requests[0], /^User invoked ! echo working;.*Interrupted by the user\nworking\n.*\n\nGo on$/s);
  // This one takes two seconds to stop, because it has to be killed.
  h.type("! trap '' TERM; echo $$ > stubborn; sleep 300");
  const stubborn = await startedProcess(`${h.project}/stubborn`);
  h.process.write("\x03");
  await h.until(/Stopping\. Press Ctrl\+C again to exit\.$/, () => h.screen);
  h.process.write("\x03");
  assert.equal((await h.exit).exitCode, 130);
  assert.equal(await isRunning(stubborn), false);
  // Its result is of no interest to somebody who is leaving.
  assert.equal(h.requests.length, 1);
  assert.match(h.output, /Paser Mini interrupted/);
  assert.doesNotMatch(h.output, /shutdown|deadline|at .*\.js:/);
});
