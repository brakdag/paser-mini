import { test } from "node:test";
import assert from "node:assert/strict";
import { generateSystemInstruction } from "../src/infrastructure/registry.js";
import ExecutionEngine from "../src/core/executionEngine.js";
import SmartToolParser from "../src/core/smartParser.js";

test("the catalog always lists execute with its activation requirement", () => {
  assert.match(generateSystemInstruction(["read", "execute"]), /\nexecute\(command\) /);
  assert.match(generateSystemInstruction(["read", "execute"]), /\nOnly if the user enabled \/execute: execute\n/);
  assert.match(generateSystemInstruction(["inspect", "eslint", "read"]), /enabled \/execute: inspect, eslint\n/);
  assert.doesNotMatch(generateSystemInstruction(["read"]), /\/execute/);
});

test("tools able to run code stay blocked until /execute is enabled", async () => {
  const calls = [];
  const ui = { bashEnabled: false, startToolMonitoring() {}, endToolMonitoring() {} };
  const tools = Object.fromEntries(
    ["execute", "eslint", "inspect", "read"].map((name) => [
      name,
      async () => {
        calls.push(name);
        return "ok";
      },
    ]),
  );
  const engine = new ExecutionEngine(tools, new SmartToolParser(), ui);
  /** @type {Array<[string, object]>} */
  const requests = [
    ["execute", { command: "id" }],
    ["eslint", { path: "a.js" }],
    ["inspect", { path: "a.js" }],
  ];
  for (let i = 0; i < requests.length; i += 1) {
    const blocked = await engine.executeToolCall(...requests[i]);
    assert.equal(blocked.success, false);
    assert.match(String(blocked.result), /run \/execute/);
  }
  assert.deepEqual(calls, []);
  assert.equal((await engine.executeToolCall("read", { path: "a.js" })).success, true);
  ui.bashEnabled = true;
  for (let i = 0; i < requests.length; i += 1) {
    assert.equal((await engine.executeToolCall(...requests[i])).success, true);
  }
  assert.deepEqual(calls, ["read", "execute", "eslint", "inspect"]);
});
