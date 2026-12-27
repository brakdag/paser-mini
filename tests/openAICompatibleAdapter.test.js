import { test } from "node:test";
import assert from "node:assert/strict";
import { Readable } from "node:stream";
import ProviderManager from "../src/infrastructure/providerManager.js";
import stub from "./stub.js";

/**
 * @param {object} choice - First choice of the event.
 * @returns {string} SSE event.
 */
const event = (choice) => `data: ${JSON.stringify({ choices: [choice] })}\n\n`;

/**
 * Creates an offline adapter that answers every request with the same transport result.
 * @param {string} providerId - Provider to create.
 * @param {() => object} reply - Transport result.
 * @param {object} [settings] - Configuration values.
 * @returns {Promise<{adapter: object, payloads: object[], errors: string[]}>} Adapter and captured activity.
 */
async function fixture(providerId, reply, settings = {}) {
  const payloads = [];
  const errors = [];
  const values = {
    rpm_limit: 60000000,
    model_name: "fixture",
    compatible_base_url: "http://localhost:9999/v1",
    ...settings,
  };
  const adapter = await new ProviderManager().createAdapter({
    providerId,
    ui: stub({
      previewResponse() {},
      displayInfo() {},
      displayError(message) {
        errors.push(message);
      },
    }),
    configManager: {
      get(key, fallback = null) {
        return values[key] ?? fallback;
      },
    },
  });
  adapter.startChat("fixture", "POLICY");
  Object.assign(adapter.client, {
    /**
     * @param {string} _url - Unused route.
     * @param {object} payload - Request body.
     * @returns {Promise<object>} Simulated response.
     */
    post: async (_url, payload) => {
      payloads.push(structuredClone(payload));
      return reply();
    },
  });
  return { adapter, payloads, errors };
}

/** @returns {object} Transport result with a short complete reply. */
const answer = () => ({ data: { choices: [{ message: { content: "ok" }, finish_reason: "stop" }] } });

const STREAMING = ["NVIDIA", "OPENROUTER", "GROQ", "CEREBRAS", "HUGGINGFACE", "ZENMUX", "CLOUDFLARE", "COMPATIBLE"];

STREAMING.forEach((providerId) => {
  test(`${providerId} keeps and reports a streamed reply cut by the output limit`, async () => {
    const { adapter, errors } = await fixture(providerId, () => ({
      data: Readable.from([
        event({ delta: { content: "Half an answer" } }),
        event({ delta: {}, finish_reason: "length" }),
        "data: [DONE]\n\n",
      ]),
    }));
    assert.equal(await adapter.sendMessage("question"), "Half an answer");
    assert.equal(adapter.getHistory().at(-1).content, "Half an answer");
    assert.equal(errors.length, 1);
    assert.match(errors[0], /reached the output limit of \d+ tokens and the response is cut/);
    assert.match(errors[0], /max_tokens in \.paser-mini\/config\/config\.json/);
  });
});

test("a finish reason that is not usable still discards the streamed reply", async () => {
  const { adapter } = await fixture("GROQ", () => ({
    data: Readable.from([event({ delta: { content: "bad" }, finish_reason: "content_filter" }), "data: [DONE]\n\n"]),
  }));
  await assert.rejects(adapter.sendMessage("question"), /Incomplete chat stream: content_filter/);
  assert.equal(adapter.getHistory().length, 1);
});

/** @type {Array<[string, string]>} */
const endings = [
  ["without [DONE]", ""],
  ["with [DONE] but no final blank line", "data: [DONE]"],
];
endings.forEach(([label, ending]) => {
  test(`a finished stream that closes ${label} is a complete reply`, async () => {
    const { adapter } = await fixture("COMPATIBLE", () => ({
      data: Readable.from([event({ delta: { content: "Complete" }, finish_reason: "stop" }), ending]),
    }));
    assert.equal(await adapter.sendMessage("question"), "Complete");
  });
});

test("a stream that closes before its finish reason is still an error", async () => {
  const { adapter } = await fixture("COMPATIBLE", () => ({
    data: Readable.from([event({ delta: { content: "Trunc" } })]),
  }));
  await assert.rejects(adapter.sendMessage("question"), /ended before \[DONE\]/);
});

/** @type {Array<[string, string, string|undefined, unknown]>} */
const efforts = [
  ["OPENROUTER", "any/model", undefined, { effort: "medium" }],
  ["OPENROUTER", "any/model", "minimal", { effort: "minimal" }],
  ["OPENROUTER", "any/model", "high", { effort: "high" }],
  ["GROQ", "openai/gpt-oss-20b", undefined, "medium"],
  ["GROQ", "openai/gpt-oss-120b", "minimal", "low"],
  ["GROQ", "openai/gpt-oss-20b", "high", "high"],
  // Other Groq models use other values, and Qwen would add its thoughts to the reply.
  ["GROQ", "qwen/qwen3.8-27b", "high", undefined],
  // Z.AI stays at its low effort until a level is set, and recent models only accept low, high and max.
  ["ZAI", "glm-5.3", undefined, "low"],
  ["ZAI", "glm-5.3", "minimal", "low"],
  ["ZAI", "glm-5.3", "medium", "high"],
  ["ZAI", "glm-5.3", "high", "high"],
];
efforts.forEach(([providerId, model, level, expected]) => {
  test(`${providerId} ${model} with /think ${level ?? "unset"} sends ${JSON.stringify(expected)}`, async () => {
    const { adapter, payloads } = await fixture(providerId, answer, { thinking_level: level });
    adapter.startChat(model, "POLICY");
    await adapter.sendMessage("question");
    assert.deepEqual(payloads[0].reasoning ?? payloads[0].reasoning_effort, expected);
  });
});

/** @type {Array<[string, number|undefined, number, number]>} */
const limits = [
  // OpenRouter gives thinking about half of the limit, but the context reserve stays at the common value.
  ["OPENROUTER", undefined, 8192, 4096],
  ["OPENROUTER", 2000, 2000, 2000],
  ["ZAI", undefined, 8192, 8192],
  ["ZAI", 2000, 2000, 2000],
  // The others keep the common limit: some count all of it against the quota, or have little context.
  ["GROQ", undefined, 4096, 4096],
  ["CLOUDFLARE", undefined, 4096, 4096],
];
limits.forEach(([providerId, configured, limit, reserve]) => {
  test(`${providerId} with max_tokens ${configured ?? "unset"} requests ${limit} tokens`, async () => {
    const { adapter, payloads } = await fixture(providerId, answer, { max_tokens: configured });
    await adapter.sendMessage("question");
    assert.equal(payloads[0].max_tokens, limit);
    assert.equal(adapter.getContextUsage().output, reserve);
  });
});

test("consecutive messages of one role are sent as one, because some models require alternating roles", async () => {
  const { adapter, payloads } = await fixture("COMPATIBLE", answer);
  adapter.injectMessage("user", "User invoked ! ls");
  await adapter.sendMessage("Explain the result");
  adapter.injectMessage("assistant", "Simulated reply");
  await adapter.sendMessage("Next");
  assert.deepEqual(payloads[1].messages, [
    { role: "system", content: "POLICY" },
    { role: "user", content: "User invoked ! ls\n\nExplain the result" },
    { role: "assistant", content: "ok\n\nSimulated reply" },
    { role: "user", content: "Next" },
  ]);
  // The history keeps every message, because only the request joins them.
  assert.deepEqual(
    adapter.getHistory().map(({ content }) => content),
    ["POLICY", "User invoked ! ls", "Explain the result", "ok", "Simulated reply", "Next", "ok"],
  );
});

test("joining messages keeps their images in order", async () => {
  const { adapter, payloads } = await fixture("OPENROUTER", answer);
  const image = { type: "image", mimeType: "image/png", data: "YWJj" };
  adapter.injectMessage("user", [{ type: "text", text: "Look" }, image]);
  await adapter.sendMessage("What is it?");
  assert.deepEqual(payloads[0].messages.at(-1), {
    role: "user",
    content: [
      { type: "text", text: "Look" },
      { type: "image_url", image_url: { url: "data:image/png;base64,YWJj" } },
      { type: "text", text: "What is it?" },
    ],
  });
});
