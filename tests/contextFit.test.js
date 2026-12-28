import { test } from "node:test";
import assert from "node:assert/strict";
import ProviderManager from "../src/infrastructure/providerManager.js";
import stub from "./stub.js";

/** Body of an answer, in the shape of every provider. */
const ANSWER = {
  choices: [{ message: { content: "Answer" }, finish_reason: "stop" }],
  candidates: [{ content: { parts: [{ text: "Answer" }] } }],
  message: { content: [{ text: "Answer" }] },
};

/**
 * How a provider rejects a request that is too long.
 * @typedef {object} Rejection
 * @property {number} status - HTTP status.
 * @property {(limit: number, received: number) => object} body - Body of the response.
 * @property {boolean} [ignoresAnswer] - Whether the room for the answer is not a part of the request.
 */

/** @type {Record<string, Rejection>} */
const REJECTIONS = {
  GROQ: {
    status: 413,
    body: (limit, received) => ({
      error: {
        message:
          "Request too large for model `openai/gpt-oss-20b` in organization `org_01m7d0e4` on tokens per minute (TPM): " +
          `Limit ${limit}, Requested ${received}, please reduce your message size and try again.`,
        code: "rate_limit_exceeded",
      },
    }),
  },
  CEREBRAS: {
    status: 400,
    body: (limit, received) => ({
      message: `Please reduce the length of the messages or completion. Current length is ${received} while limit is ${limit}`,
      code: "context_length_exceeded",
    }),
  },
  CLOUDFLARE: {
    status: 413,
    body: (limit, received) => ({
      errors: [
        {
          message:
            `AiError: Ai: The estimated number of input and maximum output tokens (${received}) ` +
            `exceeded this model context window limit (${limit}).`,
          code: 5021,
        },
      ],
      success: false,
    }),
  },
  GEMINI: {
    status: 400,
    ignoresAnswer: true,
    body: (limit, received) => ({
      error: {
        message: `The input token count (${received}) exceeds the maximum number of tokens allowed (${limit}).`,
        status: "INVALID_ARGUMENT",
      },
    }),
  },
  COHERE: {
    status: 400,
    ignoresAnswer: true,
    body: (limit, received) => ({
      message: `too many tokens: total number of tokens in the prompt cannot exceed ${limit} - received ${received}.`,
    }),
  },
  OPENROUTER: {
    status: 400,
    body: (limit, received) => ({
      error: {
        code: 400,
        message:
          `This endpoint's maximum context length is ${limit} tokens. ` +
          `However, you requested about ${received} tokens. Please reduce the length of either one.`,
      },
    }),
  },
  NVIDIA: {
    status: 400,
    body: (limit, received) => ({
      error: {
        message:
          `Requested token count exceeds the model's maximum context length of ${limit} tokens. ` +
          `You requested a total of ${received} tokens.`,
        code: 400,
      },
    }),
  },
  // These two do not say how long the request was.
  HUGGINGFACE: {
    status: 422,
    body: (limit) => ({
      error: `Input validation error: \`inputs\` tokens + \`max_new_tokens\` must be <= ${limit}.`,
      error_type: "validation",
    }),
  },
  ZENMUX: { status: 400, body: () => ({ error: { message: "Bad request", code: "context_length_exceeded" } }) },
  COMPATIBLE: {
    status: 400,
    ignoresAnswer: true,
    body: (limit, received) => ({
      error: {
        code: 400,
        message: `request (${received} tokens) exceeds the available context size (${limit} tokens), try increasing it`,
        type: "exceed_context_size_error",
      },
    }),
  },
};

/**
 * Creates an adapter whose provider only accepts short requests. It does not count like Paser Mini: each of its
 * tokens has less characters.
 * @param {string} providerId - Provider.
 * @param {number} limit - Tokens that it accepts.
 * @param {object} [settings] - Settings of the user.
 * @param {Rejection} [rejection] - How it says it.
 * @returns {Promise<object>} Adapter, its settings, every request with its size, and the notices.
 */
async function fixture(providerId, limit, settings = {}, rejection = REJECTIONS[providerId]) {
  const values = {
    rpm_limit: 60_000_000,
    model_name: "fixture",
    compatible_base_url: "http://localhost:9999/v1",
    ...settings,
  };
  const requests = [];
  const notices = [];
  const adapter = await new ProviderManager().createAdapter({
    providerId,
    ui: stub({
      displayInfo(text) {
        notices.push(text);
      },
      displayError(text) {
        notices.push(text);
      },
    }),
    configManager: { get: (key, fallback = null) => values[key] ?? fallback },
  });
  const { status, body: explain, ignoresAnswer } = rejection;
  adapter.client.defaults.adapter = async (config) => {
    const body = JSON.parse(config.data);
    const { max_tokens: answer = 0, ...input } = body;
    const received = Math.ceil(JSON.stringify(input).length / 2.9) + (ignoresAnswer ? 0 : answer);
    requests.push({ body, received });
    if (received <= limit) return { config, status: 200, statusText: "OK", headers: {}, data: ANSWER };
    throw Object.assign(new Error(`Request failed with status code ${status}`), {
      response: { status, data: explain(limit, received) },
    });
  };
  await adapter.startChat("fixture", "Rules");
  return { adapter, values, requests, notices };
}

/** Result of a tool that takes 7,500 characters. */
const RESULT = "text ".repeat(1500);

/**
 * Adds a conversation with three turns, whose tools return long results.
 * @param {object} adapter - Adapter.
 */
function converse(adapter) {
  const turns = ["one", "two", "three"].map((name) => [
    { role: "user", content: `Request ${name}`, contextTurn: name },
    { role: "assistant", content: `Call ${name}`, contextTurn: name },
    { role: "user", content: `<${name}>${RESULT}</${name}>`, contextTurn: name },
    { role: "assistant", content: `Answer ${name}`, contextTurn: name },
  ]);
  adapter.continueConversation(turns.flat());
}

Object.keys(REJECTIONS).forEach((providerId) => {
  test(`${providerId}: a conversation that does not fit goes on without the oldest part`, async () => {
    const limit = 5500;
    const { adapter, requests, notices } = await fixture(providerId, limit, { max_tokens: 1000 });
    converse(adapter);
    assert.equal(await adapter.sendMessage("Last request"), "Answer");
    // With its limit and the size of the request, the first correction is enough.
    if (["HUGGINGFACE", "ZENMUX"].includes(providerId)) assert.ok(requests.length > 1);
    else assert.equal(requests.length, 2);
    const { body, received } = requests.at(-1);
    assert.match(JSON.stringify(body), /Rules.*Last request|Last request.*Rules/s);
    // It does not lose much more than necessary either.
    assert.ok(received > limit / 3, `${received} of ${limit}`);

    assert.equal(notices.length, 1);
    assert.match(
      notices[0],
      /^The whole conversation does not fit in fixture, which receives it with.*\. Nothing is erased\.$/,
    );
    const kept = JSON.stringify(adapter.getHistory());
    ["one", "two", "three"].forEach((name) => assert.ok(kept.includes(`<${name}>${RESULT}</${name}>`)));
    assert.match(kept, /Last request.*Answer/s);

    // The limit is not learned again with each message, nor explained.
    const before = requests.length;
    await adapter.sendMessage("Another request");
    assert.equal(requests.length, before + 1);
    assert.equal(notices.length, 1);
  });
});

test("a long result of a tool reaches the model shortened instead of failing", async () => {
  const { adapter, requests } = await fixture("GROQ", 8000);
  adapter.beginContextTurn();
  await adapter.sendMessage("Read the file");
  await adapter.sendMessage(`<file>${"line of code; ".repeat(3000)}</file>`);
  adapter.endContextTurn();
  const { messages, max_tokens: answer } = requests.at(-1).body;
  assert.match(messages.at(-1).content, /^<file>.*\[Context truncated\].*<\/file>$/s);
  assert.ok(messages.some(({ content }) => content === "Read the file"));
  // The answer cannot take most of what a small model accepts.
  assert.equal(answer, Math.floor(8000 / 3));
  const { limit, output } = adapter.getContextUsage();
  assert.ok(output === answer && limit < 8000, `${limit}, ${output}`);
});

test("a long task goes on in a small model, and each result arrives complete", async () => {
  const { adapter, requests, notices } = await fixture("GROQ", 8000);
  converse(adapter);
  adapter.beginContextTurn();
  await adapter.sendMessage("Find which files use the clock");
  for (let step = 1; step <= 40; step += 1) {
    const result = `<${step}>${"line of code; ".repeat(230)}</${step}>`;
    await adapter.sendMessage(result);
    const { messages } = requests.at(-1).body;
    assert.equal(messages.at(-1).content, result);
    assert.ok(messages.some(({ content }) => content.includes("Find which files use the clock")));
  }
  adapter.endContextTurn();
  // The first rejection teaches the limit, and there is no other in all the task.
  assert.equal(requests.length, 42);
  // It is said when some texts are shortened, and once more when some messages are missing.
  assert.equal(notices.length, 2, notices.join("\n"));
  assert.ok(JSON.stringify(adapter.getHistory()).includes(`<1>${"line of code; ".repeat(230)}</1>`));
});

test("a model that almost has enough room only gives shorter answers", async () => {
  const { adapter, requests, notices } = await fixture("GROQ", 6000);
  adapter.injectMessage("user", "Earlier question. ".repeat(350));
  adapter.injectMessage("assistant", "Earlier answer");
  await adapter.sendMessage("Question");
  assert.equal(requests.length, 2);
  assert.equal(requests[0].body.max_tokens, 4096);
  assert.equal(requests[1].body.max_tokens, 6000 / 3);
  assert.deepEqual(requests[1].body.messages, requests[0].body.messages);
  assert.deepEqual(notices, []);
});

/** @type {Array<[number, RegExp]>} */
const advices = [
  [6000, /Lower \/think if the model uses it, or choose a model with more room with \/models\.$/],
  [30_000, /Lower \/think if the model uses it, or raise max_tokens in \.paser-mini\/config\/config\.json\.$/],
];
advices.forEach(([limit, advice]) => {
  test(`the advice about an answer that is cut depends on who limits it, with ${limit} tokens`, async () => {
    const { adapter, notices } = await fixture("GROQ", limit);
    const send = adapter.client.defaults.adapter;
    adapter.client.defaults.adapter = async (config) => {
      const response = await send(config);
      const choices = [{ message: { content: "Half an answer" }, finish_reason: "length" }];
      return { ...response, data: { choices } };
    };
    await adapter.sendMessage("x".repeat(limit * 4));
    assert.match(notices.at(-1), advice);
  });
});

test("a shorter answer that is not enough is not the last attempt", async () => {
  // This provider does not say how long the request was, and the estimate is lower.
  const { adapter, requests } = await fixture("HUGGINGFACE", 6000);
  adapter.injectMessage("user", "x".repeat(12_000));
  adapter.injectMessage("assistant", "Earlier answer");
  assert.equal(await adapter.sendMessage("Question"), "Answer");
  assert.equal(requests.length, 3);
  assert.deepEqual(requests[1].body.messages, requests[0].body.messages);
  assert.ok(requests[1].body.max_tokens < requests[0].body.max_tokens);
});

test("a loss that is known is not said again in another conversation", async () => {
  const { adapter, notices } = await fixture("GROQ", 5500, { max_tokens: 1000 });
  converse(adapter);
  adapter.injectMessage("user", "x".repeat(20_000));
  adapter.injectMessage("assistant", "Earlier answer");
  await adapter.sendMessage("Last request");
  assert.match(notices.join(), /^The whole conversation does not fit in fixture, which receives it without/);
  adapter.hardReset();
  await adapter.sendMessage("y".repeat(20_000));
  assert.equal(notices.length, 1);
});

test("a large model keeps the length of its answers", async () => {
  const { adapter, requests } = await fixture("GROQ", 30_000);
  adapter.injectMessage("user", "x".repeat(200_000));
  adapter.injectMessage("assistant", "Earlier answer");
  await adapter.sendMessage("Question");
  assert.ok(requests.length > 1);
  requests.forEach(({ body }) => assert.equal(body.max_tokens, 4096));
});

/** @type {Array<[string, RegExp]>} */
const refusals = [
  ["CEREBRAS", /Please reduce the length of the messages/],
  ["GEMINI", /The input token count/],
  ["COHERE", /too many tokens/],
];
refusals.forEach(([providerId, explanation]) => {
  test(`${providerId}: when nothing else can be left out, the error is shown and nothing changes`, async () => {
    const { adapter, requests, notices } = await fixture(providerId, 60);
    converse(adapter);
    // Nobody has answered it, and Cohere joins it to the next message.
    adapter.injectMessage("user", "Output of a command");
    const before = structuredClone(adapter.getHistory());
    await assert.rejects(adapter.sendMessage("Last request"), explanation);
    // The second one has already lost everything that it could, so the third one is not shorter.
    assert.equal(requests.length, 3);
    assert.doesNotMatch(notices.join(), /the shortest request/);
    assert.deepEqual(adapter.getHistory(), before);
    // Maybe the length was not the problem, so the next message does not start from a limit that was not useful.
    assert.equal(adapter.getContextUsage().limit, 0);
  });
});

test("a quota per minute that is smaller than the request is not a reason to wait", async () => {
  const openAI = {
    status: 429,
    body: (/** @type {number} */ limit, /** @type {number} */ received) => ({
      error: {
        message: `Request too large for gpt-5.4 on tokens per min (TPM): Limit ${limit}, Requested ${received}.`,
        code: "rate_limit_exceeded",
      },
    }),
  };
  const { adapter, requests, notices } = await fixture("COMPATIBLE", 5500, {}, openAI);
  converse(adapter);
  await adapter.sendMessage("Last request");
  assert.equal(requests.length, 2);
  assert.doesNotMatch(notices.join(), /Retrying/);
});

test("the number of attempts is limited", async () => {
  const { adapter, requests } = await fixture("ZENMUX", 10);
  await assert.rejects(adapter.sendMessage("y".repeat(1_000_000)), /Bad request/);
  assert.equal(requests.length, 6);
});

test("another failure after a rejection is the one that is shown, and the limit is remembered", async () => {
  const { adapter, requests } = await fixture("GROQ", 5500);
  const reject = adapter.client.defaults.adapter;
  adapter.client.defaults.adapter = async (config) => {
    if (requests.length) throw Object.assign(new Error("Invalid API Key"), { response: { status: 401 } });
    return reject(config);
  };
  converse(adapter);
  const before = structuredClone(adapter.getHistory());
  await assert.rejects(adapter.sendMessage("Last request"), /Invalid API Key/);
  assert.deepEqual(adapter.getHistory(), before);
  assert.ok(adapter.getContextUsage().isLearned);
});

test("the user can stop it before a shorter request is sent", async () => {
  const { adapter, requests } = await fixture("GROQ", 5500);
  const controller = new AbortController();
  const reject = adapter.client.defaults.adapter;
  adapter.client.defaults.adapter = async (config) => {
    controller.abort(new Error("Stopped by the user"));
    return reject(config);
  };
  converse(adapter);
  const before = structuredClone(adapter.getHistory());
  await assert.rejects(
    adapter.sendMessage("Last request", "user", { signal: controller.signal }),
    /Stopped by the user/,
  );
  assert.equal(requests.length, 1);
  assert.deepEqual(adapter.getHistory(), before);
});

test("a lower limit of the user is still the one that applies", async () => {
  const { adapter, values, notices } = await fixture("GROQ", 5500, { max_tokens: 1000 });
  converse(adapter);
  await adapter.sendMessage("Last request");
  const { limit: learned, isLearned } = adapter.getContextUsage();
  assert.ok(isLearned && learned < 5500);
  values.context_window_limit = learned - 1000;
  assert.equal(adapter.getContextUsage().limit, learned - 1000);
  await adapter.sendMessage("Go on");
  assert.match(notices.at(-1), new RegExp(`^Limit of ${learned - 1000} tokens: `));
  values.context_window_limit = learned + 1000;
  assert.equal(adapter.getContextUsage().limit, learned);
});
