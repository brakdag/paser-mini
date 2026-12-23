import { test } from "node:test";
import assert from "node:assert/strict";
import EvalTools from "../src/tools/evalTools.js";

["await Promise.resolve(42)", "await Promise.resolve(42);", "const x = await Promise.resolve(42); return x;"].forEach(
  (code) => {
    test(`M03 run returns the awaited value: ${code}`, async () => {
      assert.equal(JSON.parse(await new EvalTools().executeJS(code)).result, 42);
    });
  },
);
