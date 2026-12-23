import { test } from "node:test";
import assert from "node:assert/strict";
import { generateSystemInstruction } from "../src/infrastructure/registry.js";

test("B06 the catalog always lists execute with its activation requirement", () => {
  const prompt = generateSystemInstruction(["read", "execute"]);
  assert.match(prompt, /execute\(command\).*\[requires user to enable \/execute\]/);
  assert.doesNotMatch(prompt, /read\(path\).*requires user/);
});
