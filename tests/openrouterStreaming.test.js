import { test } from "node:test";
import assert from "node:assert/strict";
import { Readable } from "node:stream";
import OpenRouterAdapter from "../src/infrastructure/openrouter/adapter.js";
import stub from "./stub.js";

/**
 * @param {object} choice - First choice of the event.
 * @returns {string} SSE event.
 */
const event = (choice) => `data: ${JSON.stringify({ choices: [choice] })}\n\n`;
const DONE = "data: [DONE]\n\n";

/**
 * @param {Array<(options: object) => object>} replies - One transport result per attempt.
 * @param {object} [config] - Configuration overrides.
 * @returns {object} Offline adapter with captured previews and requests.
 */
function fixture(replies, config = {}) {
  const previews = [];
  const requests = [];
  const values = { rpm_limit: 60000000, ...config };
  const adapter = new OpenRouterAdapter({
    ui: stub({
      previewResponse(text) {
        previews.push(text);
      },
      displayInfo() {},
    }),
    configManager: {
      get(key, fallback) {
        return values[key] ?? fallback;
      },
    },
  });
  adapter.retryHandler.maxRetries = replies.length;
  adapter.retryHandler.maxDelay = 0;
  adapter.startChat("fixture", "POLICY");
  Object.assign(adapter.client, {
    /**
     * @param {string} _url - Unused route.
     * @param {object} payload - Request body.
     * @param {object} options - Transport options.
     * @returns {Promise<object>} Simulated response.
     */
    post: async (_url, payload, options) => {
      requests.push({ payload, options });
      return replies[requests.length - 1](options);
    },
  });
  return { adapter, previews, requests };
}

test("OpenRouter previews the stream, ignoring keep-alives and reasoning, and stores one reply", async () => {
  const { adapter, previews, requests } = fixture([
    () => ({
      data: Readable.from([
        ": OPENROUTER PROCESSING\n\n",
        event({ delta: { content: "", reasoning: "thinking" } }),
        event({ delta: { content: "Hola " } }),
        event({ delta: { content: "mundo" }, finish_reason: "stop" }),
        DONE,
      ]),
    }),
  ]);
  assert.equal(await adapter.sendMessage("question"), "Hola mundo");
  assert.deepEqual(previews, ["Hola ", "Hola mundo", ""]);
  assert.equal(requests[0].payload.stream, true);
  assert.equal(requests[0].options.responseType, "stream");
  assert.deepEqual(
    adapter.getHistory().map((entry) => entry.content),
    ["POLICY", "question", "Hola mundo"],
  );
});

test("OpenRouter keeps a reply cut by max_tokens", async () => {
  const { adapter } = fixture([
    () => ({
      data: Readable.from([
        event({ delta: { content: "partial" } }),
        event({ delta: {}, finish_reason: "length" }),
        DONE,
      ]),
    }),
  ]);
  assert.equal(await adapter.sendMessage("question"), "partial");
});

test("OpenRouter retries a transient mid-stream provider error", async () => {
  const { adapter, previews } = fixture([
    () => ({
      data: Readable.from([
        event({ delta: { content: "stale" } }),
        `data: ${JSON.stringify({ error: { code: 502, message: "disconnected" }, choices: [{ finish_reason: "error" }] })}\n\n`,
      ]),
    }),
    () => ({ data: Readable.from([event({ delta: { content: "fresh" } }), DONE]) }),
  ]);
  assert.equal(await adapter.sendMessage("question"), "fresh");
  assert.deepEqual(previews, ["stale", "", "fresh", ""]);
});

test("OpenRouter reports the provider error from a streamed HTTP error body and rolls back", async () => {
  const { adapter } = fixture([
    () => {
      const body = Readable.from([
        Buffer.from(
          JSON.stringify({ error: { message: "generic", metadata: { raw: "model overloaded", provider_name: "P" } } }),
        ),
      ]);
      throw Object.assign(new Error("Request failed"), { response: { status: 400, data: body } });
    },
  ]);
  const before = structuredClone(adapter.getHistory());
  await assert.rejects(adapter.sendMessage("question"), /\[HTTP 400\] model overloaded/);
  assert.deepEqual(adapter.getHistory(), before);
});

test("OpenRouter requests complete JSON when streaming is disabled", async () => {
  const { adapter, previews, requests } = fixture(
    [() => ({ data: { choices: [{ message: { content: "Answer" } }] } })],
    { streaming_enabled: false },
  );
  assert.equal(await adapter.sendMessage("question"), "Answer");
  assert.equal(requests[0].payload.stream, undefined);
  assert.deepEqual(previews, []);
});
