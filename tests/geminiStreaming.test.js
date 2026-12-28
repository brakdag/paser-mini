import { test } from "node:test";
import assert from "node:assert/strict";
import { Readable } from "node:stream";
import GeminiAdapter from "../src/infrastructure/gemini/adapter.js";
import ProviderManager from "../src/infrastructure/providerManager.js";
import stub from "./stub.js";

/**
 * @param {string} text - New text of the response.
 * @param {object} [details] - Other fields of the candidate, such as the reason to stop.
 * @returns {object} Piece of a response.
 */
const piece = (text, details = {}) => ({
  candidates: [{ content: { parts: [{ text }], role: "model" }, index: 0, ...details }],
});

/** Last piece of a response, which often has no text. */
const END = {
  ...piece("", { finishReason: "STOP" }),
  usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 20, thoughtsTokenCount: 5 },
};

/**
 * Writes a response as Gemini sends it.
 * @param {object[]} pieces - Pieces.
 * @param {number} [size] - Bytes of each part that arrives, whatever they contain.
 * @returns {Readable} Body of the response.
 */
function streamed(pieces, size = 7) {
  const bytes = Buffer.from(pieces.map((entry) => `data: ${JSON.stringify(entry)}\r\n\r\n`).join(""));
  const parts = Array.from({ length: Math.ceil(bytes.length / size) }, (_, index) =>
    bytes.subarray(index * size, (index + 1) * size),
  );
  return Readable.from(parts, { objectMode: false });
}

/**
 * @param {Array<() => object>} replies - What the transport gives to each attempt.
 * @param {object} [settings] - Settings of the user.
 * @param {object} [ui] - Other members of the interface.
 * @returns {object} Adapter, with what it sent and showed.
 */
function fixture(replies, settings = {}, ui = {}) {
  const previews = [];
  const problems = [];
  const requests = [];
  const values = { rpm_limit: 60_000_000, ...settings };
  const adapter = new GeminiAdapter({
    ui: stub({
      previewResponse(text) {
        previews.push(text);
      },
      displayInfo() {},
      displayError(text) {
        problems.push(text);
      },
      ...ui,
    }),
    configManager: { get: (key, fallback = null) => values[key] ?? fallback },
  });
  adapter.retryHandler.maxDelay = 0;
  adapter.startChat("models/fixture", "POLICY");
  Object.assign(adapter.client, {
    post: async (url, _payload, options) => {
      requests.push({ url, options });
      return replies[requests.length - 1]();
    },
  });
  return { adapter, previews, problems, requests };
}

test("Gemini shows the response while it arrives, and keeps it once", async () => {
  const { adapter, previews, requests } = fixture([
    () => ({ data: streamed([piece("¿Qué "), piece("tal? 🦉"), piece(' Əlist(".")'), END]) }),
  ]);
  assert.equal(await adapter.sendMessage("Hola"), '¿Qué tal? 🦉 Əlist(".")');
  assert.deepEqual(previews, ["¿Qué ", "¿Qué tal? 🦉", '¿Qué tal? 🦉 Əlist(".")', ""]);
  assert.match(requests[0].url, /\/models\/fixture:streamGenerateContent\?alt=sse$/);
  assert.equal(requests[0].options.responseType, "stream");
  assert.deepEqual(
    adapter.getHistory().map(({ role, parts }) => [role, parts[0].text]),
    [
      ["user", "Hola"],
      ["model", '¿Qué tal? 🦉 Əlist(".")'],
    ],
  );
  const { requests: count, input, output, thinking } = adapter.usage.session;
  assert.deepEqual([count, input, output, thinking], [1, 100, 25, 5]);
});

test("a streamed response keeps the reason to stop, and what comes with it", async () => {
  const rejected = {
    candidates: [
      { finishReason: "MALFORMED_FUNCTION_CALL", finishMessage: 'Malformed function call: call:Əlist(".")ə', index: 0 },
    ],
  };
  const { adapter } = fixture([() => ({ data: streamed([piece("Let me see."), rejected]) })]);
  assert.equal(await adapter.sendMessage("Hi"), 'Let me see.\nƏlist(".")ə');

  const usageMetadata = { promptTokenCount: 1, candidatesTokenCount: 2, thoughtsTokenCount: 900 };
  const cut = fixture([
    () => ({
      data: streamed([piece("Half an "), { ...piece("answer", { finishReason: "MAX_TOKENS" }), usageMetadata }]),
    }),
  ]);
  assert.equal(await cut.adapter.sendMessage("Hi"), "Half an answer");
  assert.match(cut.problems[0], /cut the response at the output limit \(900 tokens used for thinking\)/);

  const blocked = fixture([() => ({ data: streamed([{ promptFeedback: { blockReason: "PROHIBITED_CONTENT" } }]) })]);
  await assert.rejects(blocked.adapter.sendMessage("Hi"), {
    name: "ModelSafetyError",
    message: "Gemini blocked the message (PROHIBITED_CONTENT)",
  });
});

/** @type {Array<[string, () => object]>} */
const interruptions = [
  [
    "an error of the server",
    () => ({ data: streamed([piece("Lost"), { error: { code: 503, message: "The model is overloaded" } }]) }),
  ],
  ["a connection that ends", () => ({ data: streamed([piece("Lost")]) })],
];
interruptions.forEach(([name, reply]) => {
  test(`Gemini starts the response again after ${name} in the middle`, async () => {
    const { adapter, previews, requests } = fixture([reply, () => ({ data: streamed([piece("Complete"), END]) })]);
    assert.equal(await adapter.sendMessage("Hi"), "Complete");
    assert.deepEqual(previews, ["Lost", "", "Complete", ""]);
    assert.equal(requests.length, 2);
    assert.equal(adapter.getHistory().length, 2);
  });
});

test("an error before the response is explained, although it arrives as a stream", async () => {
  const violations = [{ quotaId: "GenerateRequestsPerDayPerProjectPerModel-FreeTier", quotaValue: "250" }];
  const details = [{ "@type": "type.googleapis.com/google.rpc.QuotaFailure", violations }];
  const body = JSON.stringify({ error: { code: 429, message: "You exceeded your current quota", details } });
  const { adapter, requests, previews } = fixture([
    () => {
      throw Object.assign(new Error("Request failed with status code 429"), {
        response: { status: 429, data: Readable.from([Buffer.from(body)]) },
      });
    },
  ]);
  await assert.rejects(adapter.sendMessage("Hi"), /The daily quota of this model is used up \(250\)/);
  assert.equal(requests.length, 1);
  assert.deepEqual(previews, []);
});

test("an interruption closes the response, and counts what it took", async () => {
  const controller = new AbortController();
  const usageMetadata = { promptTokenCount: 30, candidatesTokenCount: 4 };
  const body = new Readable({ read() {} });
  body.push(`data: ${JSON.stringify({ ...piece("Endless"), usageMetadata })}\n\n`);
  const { adapter } = fixture(
    [() => ({ data: body })],
    {},
    {
      previewResponse(text) {
        if (text) controller.abort(new Error("Stopped by the user"));
      },
    },
  );
  await assert.rejects(adapter.sendMessage("Hi", "user", { signal: controller.signal }), /Stopped by the user/);
  assert.ok(body.destroyed);
  assert.deepEqual(adapter.getHistory(), []);
  assert.equal(adapter.usage.session.input, 30);
});

/** @type {Array<[string, object, object]>} */
const complete = [
  ["in a pipeline", {}, { streaming: false }],
  ["if the interface cannot show it", {}, { previewResponse: undefined }],
  ["if the user turns it off", { streaming_enabled: false }, {}],
];
complete.forEach(([name, settings, ui]) => {
  test(`Gemini gives the whole response at once ${name}`, async () => {
    const data = { ...piece("Answer", { finishReason: "STOP" }), usageMetadata: END.usageMetadata };
    const { adapter, requests } = fixture([() => ({ data })], settings, ui);
    assert.equal(await adapter.sendMessage("Hi"), "Answer");
    assert.match(requests[0].url, /:generateContent$/);
    assert.equal(requests[0].options.responseType, undefined);
    assert.equal(adapter.usage.session.input, 100);
  });
});

["", "\n\n"].forEach((ending) => {
  test(`a piece that is too large is refused, ${ending ? "complete" : "or without an end"}`, async () => {
    const { adapter } = fixture([() => ({ data: Readable.from([`data: ${"x".repeat(1024 * 1024 + 1)}${ending}`]) })]);
    await assert.rejects(adapter.sendMessage("Hi"), /event too large/);
  });
});

test("an error in the middle that would happen again is explained, and not repeated", async () => {
  const { adapter, requests } = fixture([
    () => ({ data: streamed([piece("Lost"), { error: { code: 400, message: "Invalid argument" } }]) }),
  ]);
  await assert.rejects(adapter.sendMessage("Hi"), { name: "APIError", message: "Invalid argument" });
  assert.equal(requests.length, 1);
});

test("only the providers that can send a response by parts are asked to do it", async () => {
  const providers = new ProviderManager().getProviders();
  const values = { model_name: "fixture", compatible_base_url: "http://localhost:9999/v1" };
  const configManager = { get: (key, fallback = null) => values[key] ?? fallback };
  const adapters = await Promise.all(
    providers.map(({ id }) =>
      new ProviderManager().createAdapter({ providerId: id, ui: stub({ previewResponse() {} }), configManager }),
    ),
  );
  const others = adapters.filter(({ canStream }) => !canStream).map(({ providerId }) => providerId);
  assert.deepEqual(others.sort(), ["COHERE", "ZAI"]);
});
