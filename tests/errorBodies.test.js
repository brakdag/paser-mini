import { test } from "node:test";
import assert from "node:assert/strict";
import { Readable } from "node:stream";
import CompatibleAdapter from "../src/infrastructure/compatible/adapter.js";
import stub from "./stub.js";

/** @type {Array<[string, RegExp]>} */
const cases = [
  ['{"error":{"message":"bad model"}}', /^bad model$/],
  ["<html>", /^HTTP 400$/],
];
cases.forEach(([body, expected]) => {
  test(`streamed error bodies keep the provider message: ${body}`, async () => {
    const config = { compatible_base_url: "http://localhost:9999/v1", model_name: "fixture", rpm_limit: 60000000 };
    const adapter = new CompatibleAdapter({
      ui: stub({ previewResponse() {} }),
      configManager: {
        get(key, fallback) {
          return key in config ? config[key] : fallback;
        },
      },
    });
    adapter.retryHandler.maxRetries = 1;
    adapter.startChat("fixture", "POLICY");
    /** @returns {Promise<never>} HTTP failure with an unread body. */
    adapter.client.post = async () => {
      throw Object.assign(new Error("HTTP 400"), {
        response: { status: 400, data: Readable.from([Buffer.from(body)]) },
      });
    };
    await assert.rejects(
      adapter.sendMessage("question"),
      (/** @type {{message: string, response: {status: number}}} */ error) => {
        assert.match(error.message, expected);
        assert.equal(error.response.status, 400);
        return true;
      },
    );
  });
});
