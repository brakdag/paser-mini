import { test } from "node:test";
import assert from "node:assert/strict";
import { createTools } from "../src/infrastructure/registry.js";
import ExecutionEngine from "../src/core/executionEngine.js";
import SmartToolParser from "../src/core/smartParser.js";
import ToolExecutor from "../src/core/toolExecutor.js";
import UtilTools from "../src/tools/utilTools.js";
import stub from "./stub.js";

/**
 * Prepares the real tool next to two simulated ones of a browser.
 * @returns {{run: (reply: string, signal?: AbortSignal) => ReturnType<typeof ToolExecutor.execute>, events: string[]}}
 *   Runner of the calls of a reply, and what happened in order.
 */
function browserSession() {
  /** @type {string[]} */
  const events = [];
  const parser = new SmartToolParser();
  const ui = stub({
    bashEnabled: false,
    startToolMonitoring: (name, detail) => events.push(`${name} ${detail}`),
    endToolMonitoring() {},
  });
  const util = new UtilTools();
  const tools = {
    ...createTools(async () => util),
    url: async () => "opened",
    img: async () => "seen",
  };
  const engine = new ExecutionEngine(tools, parser, ui);
  return {
    events,
    run: (reply, signal) =>
      ToolExecutor.execute(
        parser.extractToolCalls(reply),
        engine,
        ui,
        stub({}),
        parser,
        signal && stub({ signal, beforeAction() {}, check() {}, recordResult() {} }),
      ),
  };
}

/** @returns {Promise<void>} Resolves when the pending promises have advanced. */
const settle = () =>
  new Promise((resolve) => {
    setImmediate(resolve);
  });

test("sleep waits between two calls of the same reply, without /execute", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { run, events } = browserSession();
  const running = run('Əurl("example.test")ə Əsleep(10000)ə Əimg("shot.png")ə');
  await settle();
  t.mock.timers.tick(9999);
  await settle();
  assert.deepEqual(events, ["url https://example.test", "sleep 10000"]);
  t.mock.timers.tick(1);
  const { results, executionErrorCount } = await running;
  assert.equal(events.at(-1), "img shot.png");
  assert.equal(executionErrorCount, 0);
  assert.equal(Object(results[1]).result, "Waited 10 s");
});

test("an interruption ends the wait at once", async () => {
  const controller = new AbortController();
  const { run } = browserSession();
  const start = performance.now();
  const running = run("Əsleep(60000)ə", controller.signal);
  await settle();
  controller.abort();
  const { results } = await running;
  assert.equal(Object(results[0]).result, "Interrupted by the user.");
  assert.ok(performance.now() - start < 1000);
});

test("sleep rejects seconds written by mistake and waits of more than a minute", () => {
  const parser = new SmartToolParser();
  ["sleep()", "sleep(10)", "sleep(60001)", 'sleep("10000")'].forEach((raw) => {
    assert.match(parser.parseCall(raw).error, /^Validation: ms: .+Use sleep\(ms: number\)$/, raw);
  });
  assert.deepEqual(parser.parseCall("sleep(30000)").data.args, { ms: 30000 });
});
