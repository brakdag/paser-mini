import { test } from "node:test";
import assert from "node:assert/strict";
import { shouldRetryRequest } from "../src/tools/githubTools.js";

test("M09 a POST with an unknown outcome is not repeated", () => {
  const lost = { code: "ECONNRESET", config: { method: "post" } };
  assert.equal(shouldRetryRequest(lost), false);
  assert.equal(shouldRetryRequest({ ...lost, config: { method: "get" } }), true);
  assert.equal(shouldRetryRequest({ config: { method: "post" }, response: { status: 429 } }), true);
  assert.equal(shouldRetryRequest({ config: { method: "post" }, response: { status: 503 } }), false);
});
