import { test } from "node:test";
import assert from "node:assert/strict";
import { generateSystemInstruction } from "../src/infrastructure/registry.js";

test("B06 the catalog always lists execute with its activation requirement", () => {
  assert.match(generateSystemInstruction(["read", "execute"]), /\nexecute\(command\) /);
  assert.match(generateSystemInstruction(["read", "execute"]), /\nOnly if the user enabled \/execute: execute\n/);
  assert.match(generateSystemInstruction(["inspect", "eslint", "read"]), /enabled \/execute: inspect, eslint\n/);
  assert.doesNotMatch(generateSystemInstruction(["read"]), /\/execute/);
});
