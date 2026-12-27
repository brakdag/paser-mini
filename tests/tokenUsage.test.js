import { test } from "node:test";
import assert from "node:assert/strict";
import { Readable } from "node:stream";
import createSession from "../src/core/sessionFactory.js";
import ProviderManager from "../src/infrastructure/providerManager.js";
import TokenUsage, { describeTokens } from "../src/infrastructure/tokenUsage.js";
import stub from "./stub.js";

const COUNTED = {
  prompt_tokens: 900,
  completion_tokens: 60,
  prompt_tokens_details: { cached_tokens: 800 },
  completion_tokens_details: { reasoning_tokens: 40 },
};
const TOTAL = { requests: 1, unreported: 0, input: 900, cached: 800, output: 60, thinking: 40 };

/**
 * @param {object} data - Chunk of a chat-completions stream.
 * @returns {string} SSE event.
 */
const event = (data) => `data: ${JSON.stringify(data)}\n\n`;

/**
 * @param {...object} chunks - Chunks that go with the text.
 * @returns {object} Transport result with a short streamed reply.
 */
const stream = (...chunks) => ({
  data: Readable.from([
    event({ choices: [{ delta: { content: "ok" } }], usage: null }),
    ...chunks.map(event),
    "data: [DONE]\n\n",
  ]),
});

const LAST = { choices: [{ delta: {}, finish_reason: "stop" }] };

/**
 * Starts a session whose providers answer without a network.
 * @param {string} provider - Initial provider.
 * @param {Array<object|Error|((config: object) => object)>} replies - Result of each request, in order.
 * @returns {Promise<object>} The session, the payloads and what the terminal shows.
 */
async function fixture(provider, replies) {
  const values = { provider, model_name: "fixture", rpm_limit: 6e7, compatible_base_url: "http://localhost:9999/v1" };
  const configManager = {
    get(key, fallback = null) {
      return values[key] ?? fallback;
    },
    save(key, value) {
      values[key] = value;
    },
    setTemporary() {},
  };
  const panels = [];
  const errors = [];
  const ui = {
    previewResponse() {},
    setBashEnabled() {},
    setCommandHandler() {},
    setRenderingMode() {},
    setIdentities(_user, model) {
      this.model = model;
    },
    displayInfo() {},
    displayChatMessage() {},
    displayError(message) {
      errors.push(message);
    },
    displayInfoPanel(title, rows) {
      panels.push({ title, rows });
    },
  };
  const payloads = [];
  const providerManager = new ProviderManager();
  const create = providerManager.createAdapter.bind(providerManager);
  /**
   * @param {object} params - Adapter options.
   * @returns {Promise<object>} Real adapter without a network.
   */
  providerManager.createAdapter = async (params) => {
    const adapter = await create(params);
    adapter.retryHandler.maxRetries = 1;
    /**
     * @param {string} _url - Unused route.
     * @param {object} payload - Request body.
     * @returns {Promise<object>} Next reply.
     */
    adapter.client.post = async (_url, payload) => {
      payloads.push(structuredClone(payload));
      const reply = replies.shift();
      if (reply instanceof Error) throw reply;
      return reply;
    };
    return adapter;
  };
  const manager = await createSession({
    ui: stub(ui),
    configManager,
    providerManager,
    systemInstruction: "Policy",
    tools: {},
    pureMode: true,
  });
  await manager.initializeSession();
  return { manager, payloads, panels, errors };
}

/**
 * @param {number} status - HTTP status.
 * @returns {Error} Rejection of a provider.
 */
const rejection = (status) =>
  Object.assign(new Error(`HTTP ${status}`), { response: { status, data: { error: { message: "unknown field" } } } });

/** @type {Array<[string, () => object, object]>} Final chunks, as each provider documents them. */
const formats = [
  ["OPENROUTER", () => stream({ ...LAST, usage: COUNTED }), TOTAL],
  ["GROQ", () => stream({ ...LAST, x_groq: { id: "req_1", usage: COUNTED } }), TOTAL],
  ["CEREBRAS", () => stream({ ...LAST, usage: COUNTED }), TOTAL],
  ["HUGGINGFACE", () => stream({ ...LAST, usage: null }, { choices: [], usage: COUNTED }), TOTAL],
  ["CLOUDFLARE", () => stream(LAST, { choices: [], usage: COUNTED }), TOTAL],
  ["ZENMUX", () => stream(LAST, { choices: [], usage: COUNTED }), TOTAL],
  ["COMPATIBLE", () => stream(LAST, { choices: [], usage: COUNTED }), TOTAL],
  ["NVIDIA", () => stream(LAST), { ...TOTAL, unreported: 1, input: 0, cached: 0, output: 0, thinking: 0 }],
  [
    "ZAI",
    () => ({ data: { choices: [{ message: { content: "ok" }, finish_reason: "stop" }], usage: COUNTED } }),
    TOTAL,
  ],
  [
    "GEMINI",
    () => ({
      data: {
        candidates: [{ content: { parts: [{ text: "ok" }] }, finishReason: "STOP" }],
        usageMetadata: {
          promptTokenCount: 900,
          cachedContentTokenCount: 800,
          candidatesTokenCount: 20,
          thoughtsTokenCount: 40,
          totalTokenCount: 960,
        },
      },
    }),
    TOTAL,
  ],
  [
    "COHERE",
    () => ({
      data: {
        message: { content: [{ text: "ok" }] },
        usage: {
          billed_units: { input_tokens: 5 },
          tokens: { input_tokens: 900, output_tokens: 60 },
          cached_tokens: 800,
        },
      },
    }),
    { ...TOTAL, thinking: 0 },
  ],
];

formats.forEach(([provider, reply, expected]) => {
  test(`${provider}: the tokens are the ones that the provider counts`, async () => {
    const { manager, payloads } = await fixture(provider, [reply()]);
    await manager.processTurn("question");
    assert.deepEqual(manager.usage.session, expected);
    // The others count them anyway, or reject a field that is not in their schema, like NVIDIA.
    const asks = ["HUGGINGFACE", "CLOUDFLARE", "ZENMUX", "COMPATIBLE"].includes(provider);
    assert.deepEqual(payloads[0].stream_options, asks ? { include_usage: true } : undefined);
  });
});

[400, 422].forEach((status) => {
  test(`a server that rejects the count with ${status} still answers, and is not asked again`, async () => {
    const { manager, payloads, errors } = await fixture("COMPATIBLE", [rejection(status), stream(LAST), stream(LAST)]);
    await manager.processTurn("one");
    await manager.processTurn("two");
    assert.deepEqual(
      payloads.map((payload) => [payload.stream, "stream_options" in payload]),
      [
        [true, true],
        [true, false],
        [true, false],
      ],
    );
    assert.deepEqual({ ...payloads[0], stream_options: undefined }, { ...payloads[1], stream_options: undefined });
    assert.deepEqual(errors, []);
    assert.equal(manager.usage.session.requests, 2);
  });
});

test("another rejection is reported, and the count is still asked for", async () => {
  const replies = [rejection(400), rejection(400), rejection(401), stream(LAST, { choices: [], usage: COUNTED })];
  const { manager, payloads } = await fixture("COMPATIBLE", replies);
  await assert.rejects(manager.processTurn("too long"), /unknown field/);
  await assert.rejects(manager.processTurn("without a key"), /unknown field/);
  await manager.processTurn("question");
  assert.deepEqual(
    payloads.map((payload) => "stream_options" in payload),
    [true, false, true, true],
  );
  assert.deepEqual(manager.usage.session, TOTAL);
});

test("a response that is cut, blocked or interrupted also took tokens", async () => {
  const cut = stream({ choices: [{ delta: {}, finish_reason: "length" }] }, { choices: [], usage: COUNTED });
  const broken = { data: Readable.from([event({ choices: [{ delta: { content: "half" } }] })]) };
  const compatible = await fixture("COMPATIBLE", [cut, broken]);
  await compatible.manager.processTurn("one");
  await assert.rejects(compatible.manager.processTurn("two"), /ended before/);
  assert.deepEqual(compatible.manager.usage.session, { ...TOTAL, requests: 2, unreported: 1 });
  assert.deepEqual(compatible.manager.usage.turn.unreported, 1);

  const blocked = { promptFeedback: { blockReason: "OTHER" }, usageMetadata: { promptTokenCount: 7 } };
  const gemini = await fixture("GEMINI", [{ data: blocked }, { data: blocked }, { data: blocked }]);
  await gemini.manager.processTurn("question").catch(() => {});
  assert.equal(gemini.manager.usage.session.input, 7 * gemini.payloads.length);
  assert.ok(gemini.payloads.length > 0);
});

test("the session adds up every provider, and /usage shows it next to the last turn", async () => {
  const { manager, panels } = await fixture("GROQ", [
    stream({ ...LAST, x_groq: { usage: COUNTED } }),
    { data: { choices: [{ message: { content: "ok" } }], usage: { prompt_tokens: 1000, completion_tokens: 5 } } },
  ]);
  await manager.commandHandler.handle("/usage");
  await manager.processTurn("one");
  await manager.switchProvider({ providerId: "ZAI", modelName: "glm", temp: 0.5 });
  await manager.processTurn("two");
  assert.equal(await manager.commandHandler.handle("/usage"), true);
  assert.deepEqual(panels, [
    {
      title: "Token Usage",
      rows: [
        ["Last turn", "No requests yet"],
        ["Session", "No requests yet"],
      ],
    },
    {
      title: "Token Usage",
      rows: [
        ["Last turn", "1 request · 1,000 input · 5 output"],
        ["Session", "2 requests · 1,900 input (800 from the cache) · 65 output (40 thinking)"],
      ],
    },
  ]);
});

test("a total says what the provider does not count", () => {
  const usage = new TokenUsage();
  usage.add(null);
  assert.equal(describeTokens(usage.session), "1 request · the provider does not say how many tokens");
  usage.add({ input: 10, output: undefined });
  assert.equal(describeTokens(usage.session), "2 requests · the provider does not say how many tokens");
  usage.add({ input: 1234567, output: 8 });
  assert.equal(describeTokens(usage.session), "3 requests · 1,234,567 input · 8 output · 2 without data");
  usage.startTurn();
  assert.equal(describeTokens(usage.turn), "No requests yet");
  assert.equal(usage.session.requests, 3);
});
