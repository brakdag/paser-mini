import { test } from "node:test";
import assert from "node:assert/strict";
import { Readable } from "node:stream";
import NvidiaAdapter from "../src/infrastructure/nvidia/adapter.js";
import ModelCommands from "../src/core/commandHandlers/models.js";
import stub from "./stub.js";

/**
 * @param {string} model - Selected model.
 * @param {() => object} reply - Transport result.
 * @param {object} [config] - Configuration overrides.
 * @returns {object} Offline adapter with captured previews and payloads.
 */
function fixture(model, reply, config = {}) {
  const previews = [];
  const payloads = [];
  const values = { rpm_limit: 60000000, ...config };
  const adapter = new NvidiaAdapter({
    ui: stub({
      previewResponse(text) {
        previews.push(text);
      },
    }),
    configManager: {
      get(key, fallback) {
        return values[key] ?? fallback;
      },
    },
  });
  adapter.retryHandler.maxRetries = 1;
  adapter.startChat(model, "POLICY", 0.4);
  Object.assign(adapter.client, {
    /**
     * @param {string} _url - Unused route.
     * @param {object} payload - Request body.
     * @returns {Promise<object>} Simulated response.
     */
    post: async (_url, payload) => {
      payloads.push(payload);
      return reply();
    },
  });
  return { adapter, previews, payloads };
}

/**
 * @param {Array<object>} choices - First choice of each event.
 * @returns {object} Completed SSE response.
 */
const stream = (choices) => ({
  data: Readable.from([
    ...choices.map((choice) => `data: ${JSON.stringify({ choices: [choice] })}\n\n`),
    "data: [DONE]\n\n",
  ]),
});

/** @type {Array<[string, number, object|undefined]>} */
const models = [
  ["minimaxai/minimax-m3.1-flash", 8192, undefined],
  ["z-ai/glm-5.3-flash", 8192, { enable_thinking: true }],
  ["poolside/laguna-xs-2.1", 8192, { enable_thinking: true }],
  ["google/gemma-3-12b-it", 4096, undefined],
];
models.forEach(([model, maxTokens, kwargs]) => {
  test(`NVIDIA sends only parameters documented for ${model}`, async () => {
    const { adapter, payloads } = fixture(model, () => stream([{ delta: { content: "ok" } }]));
    await adapter.sendMessage("question");
    const { messages, ...rest } = payloads[0];
    assert.deepEqual(rest, {
      model,
      temperature: 0.4,
      max_tokens: maxTokens,
      stream: true,
      ...(kwargs ? { chat_template_kwargs: kwargs } : {}),
    });
    assert.deepEqual(
      messages.map((entry) => entry.role),
      ["system", "user"],
    );
  });
});

const NEMOTRON_SUPER = "nvidia/nemotron-3.5-super-vl-120b-a12b";
[
  { config: {}, effort: "high", limit: 32768 },
  { config: { thinking_level: "minimal" }, effort: "none", limit: 32768 },
  { config: { thinking_level: "low" }, effort: "low", limit: 32768 },
  { config: { thinking_level: "high", max_tokens: 9000 }, effort: "high", limit: 9000 },
].forEach(({ config, effort, limit }) => {
  test(`Nemotron 3.5 Super maps the thinking level: ${JSON.stringify(config)}`, async () => {
    const { adapter, payloads } = fixture(NEMOTRON_SUPER, () => stream([{ delta: { content: "ok" } }]), config);
    await adapter.sendMessage("question");
    assert.equal(payloads[0].reasoning_effort, effort);
    assert.equal(payloads[0].max_tokens, limit);
  });
});

[
  { config: {}, kwargs: { enable_thinking: true, medium_effort: true } },
  { config: { thinking_level: "minimal" }, kwargs: { enable_thinking: false } },
  { config: { thinking_level: "low" }, kwargs: { enable_thinking: true, medium_effort: true } },
  { config: { thinking_level: "high" }, kwargs: { enable_thinking: true } },
].forEach(({ config, kwargs }) => {
  test(`Nemotron 3 Ultra maps the thinking level: ${JSON.stringify(config)}`, async () => {
    const model = "nvidia/nemotron-3-ultra-550b-a55b";
    const { adapter, payloads } = fixture(model, () => stream([{ delta: { content: "ok" } }]), config);
    await adapter.sendMessage("question");
    assert.deepEqual(payloads[0].chat_template_kwargs, kwargs);
    assert.equal(payloads[0].reasoning_effort, undefined);
    assert.equal(payloads[0].max_tokens, 8192);
  });
});

/** @type {Array<[string, (content: string) => object]>} */
const cutReplies = [
  ["streamed", (content) => stream([{ delta: { content } }, { delta: {}, finish_reason: "length" }])],
  ["complete", (content) => ({ data: { choices: [{ message: { content }, finish_reason: "length" }] } })],
];
cutReplies.forEach(([kind, reply]) => {
  test(`a ${kind} reply cut by the output limit is kept and reported`, async (t) => {
    const { adapter } = fixture(NEMOTRON_SUPER, () => reply("Half an ans"));
    adapter.ui.displayError = t.mock.fn();
    assert.equal(await adapter.sendMessage("question"), "Half an ans");
    assert.match(adapter.ui.displayError.mock.calls[0].arguments[0], /limit of 32768 tokens and the response is cut/);
  });

  test(`a ${kind} reply spent on thinking explains the cause and is not retried`, async () => {
    const { adapter, payloads } = fixture(NEMOTRON_SUPER, () => reply(""));
    adapter.retryHandler.maxRetries = 3;
    adapter.retryHandler.maxDelay = 0;
    await assert.rejects(adapter.sendMessage("question"), {
      name: "APIError",
      message: /reached the output limit of 32768 tokens before answering/,
    });
    assert.equal(payloads.length, 1);
    assert.deepEqual(
      adapter.getHistory().map((entry) => entry.role),
      ["system"],
    );
  });
});

test("NVIDIA honors a configured max_tokens for every model", () => {
  assert.equal(
    fixture("minimaxai/minimax-m3.1-flash", () => ({}), { max_tokens: 2000 }).adapter.getMaxOutputTokens(),
    2000,
  );
});

test("NVIDIA previews content, ignores separate reasoning and removes inline reasoning", async () => {
  const { adapter, previews } = fixture("minimaxai/minimax-m3.1-flash", () =>
    stream([
      { delta: { role: "assistant", content: null, reasoning_content: "hidden" } },
      { delta: { content: "<think>plan</think>\n\nHola " } },
      { delta: { content: "mundo" }, finish_reason: "length" },
    ]),
  );
  assert.equal(await adapter.sendMessage("question"), "Hola mundo");
  assert.equal(previews.at(-2), "<think>plan</think>\n\nHola mundo");
  assert.equal(previews.at(-1), "");
  assert.equal(adapter.getHistory().at(-1).content, "Hola mundo");
});

test("NVIDIA reports problem details, such as a retired model", async () => {
  const { adapter } = fixture("minimaxai/minimax-m3", () => {
    throw Object.assign(new Error("Request failed"), {
      response: {
        status: 410,
        data: Readable.from([Buffer.from('{"title":"Gone","detail":"Model reached its end of life"}')]),
      },
    });
  });
  await assert.rejects(adapter.sendMessage("question"), /end of life/);
});

test("/mchk scans NVIDIA models, saves the blocked ones and /models hides them", async () => {
  const { adapter } = fixture("ok/model", () => ({}));
  const failures = {
    "retired/model": { response: { status: 404 } },
    "blocked/model": { response: { status: 403 } },
    "slow/model": { code: "ECONNABORTED" },
    "quota/model": { response: { status: 429 } },
    "busy/model": { response: { status: 503 } },
  };
  const requests = [];
  Object.assign(adapter.client, {
    /** @returns {Promise<object>} Simulated model catalog. */
    get: async () => ({
      data: {
        data: ["slow/model", "retired/model", "ok/model", "blocked/model", "quota/model", "busy/model"].map((id) => ({
          id,
        })),
      },
    }),
    /**
     * @param {string} url - Request route.
     * @param {object} payload - Minimal probe.
     * @param {object} options - Transport options.
     * @returns {Promise<object>} Successful probe.
     */
    post: async (url, payload, options) => {
      requests.push({ url, model: payload.model, max_tokens: payload.max_tokens, timeout: options.timeout });
      if (failures[payload.model]) throw Object.assign(new Error("Probe failed"), failures[payload.model]);
      return { data: {} };
    },
  });
  adapter.providerId = "NVIDIA";
  const saved = { unavailable_models: { GROQ: ["ok/model"], NVIDIA: ["old/model"] } };
  const menus = [];
  const manager = {
    assistant: adapter,
    configManager: {
      get(key, fallback) {
        return saved[key] ?? fallback;
      },
      save(key, value) {
        saved[key] = value;
      },
    },
  };
  const ui = {
    displayInfo() {},
    displayError(message) {
      throw new Error(message);
    },
    showActivity() {},
    displayMenu(_title, items) {
      menus.push(items);
    },
  };
  await ModelCommands.handleModelsCheck(stub(manager), stub(ui));
  assert.deepEqual(saved.unavailable_models, { GROQ: ["ok/model"], NVIDIA: ["blocked/model", "retired/model"] });
  assert.equal(requests.length, 6);
  assert.deepEqual(requests[0], { url: "/chat/completions", model: "blocked/model", max_tokens: 1, timeout: 15000 });
  await ModelCommands.handleModels(stub(manager), stub(ui), ["/models"]);
  assert.deepEqual(menus, [["busy/model", "ok/model", "quota/model", "slow/model"]]);
  // A rejected credential must not hide the whole catalog.
  Object.assign(adapter.client, {
    /** @returns {Promise<object>} Rejected probe. */
    post: async () => {
      throw Object.assign(new Error("Forbidden"), { response: { status: 403 } });
    },
  });
  const errors = [];
  await ModelCommands.handleModelsCheck(
    stub(manager),
    stub({
      ...ui,
      displayError(message) {
        errors.push(message);
      },
    }),
  );
  assert.match(errors[0], /credentials/);
  assert.deepEqual(saved.unavailable_models, { GROQ: ["ok/model"], NVIDIA: ["blocked/model", "retired/model"] });
});

test("the former single list hides nothing and is replaced by the next scan", async () => {
  const { adapter } = fixture("ok/model", () => ({ data: {} }));
  adapter.providerId = "NVIDIA";
  Object.assign(adapter.client, {
    /** @returns {Promise<object>} Simulated model catalog. */
    get: async () => ({ data: { data: [{ id: "ok/model" }] } }),
  });
  const saved = { unavailable_models: ["ok/model"] };
  const menus = [];
  const manager = {
    assistant: adapter,
    configManager: {
      get(key, fallback) {
        return saved[key] ?? fallback;
      },
      save(key, value) {
        saved[key] = value;
      },
    },
  };
  const ui = {
    displayInfo() {},
    displayError(message) {
      throw new Error(message);
    },
    showActivity() {},
    displayMenu(_title, items) {
      menus.push(items);
    },
  };
  await ModelCommands.handleModels(stub(manager), stub(ui), ["/models"]);
  assert.deepEqual(menus, [["ok/model"]]);
  await ModelCommands.handleModelsCheck(stub(manager), stub(ui));
  assert.deepEqual(saved.unavailable_models, { NVIDIA: [] });
});
