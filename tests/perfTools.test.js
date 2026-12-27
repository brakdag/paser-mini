import { describe, it } from "node:test";
import assert from "node:assert";
import PerfTools from "../src/tools/perfTools.js";

describe("perfTools", () => {
  it("should return metrics as valid JSON", async () => {
    const perfTools = new PerfTools();
    const result = JSON.parse(await perfTools.metrics());
    assert.ok(result.memory);
    assert.ok(result.cpu);
    assert.ok(result.uptime);
    assert.ok(typeof result.memory.rss === "string");
  });
});
