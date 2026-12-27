import { test } from "node:test";
import assert from "node:assert/strict";
import { isTooLong, sizeThatFits } from "../src/infrastructure/contextOverflow.js";

/**
 * @param {number|undefined} status - HTTP status.
 * @param {string} message - Explanation.
 * @param {object} [data] - Body of the response.
 * @returns {Error & {response: object}} Failure of a request.
 */
const failure = (status, message, data) => Object.assign(new Error(message), { response: { status, data } });

/**
 * Real messages, with what the provider accepts and what it received. The second one is missing if it does not say it.
 * @type {Array<[string, number, string, number?, number?]>}
 */
const cases = [
  [
    "Groq, quota per minute",
    413,
    "Request too large for model `openai/gpt-oss-20b` in organization " +
      "`org_01m7d0e44dew6tmyfgs7dj8ty0` service tier `on_demand` on tokens per minute (TPM): Limit " +
      "8000, Requested 10109, please reduce your message size and try again. Need more tokens? Upgrade " +
      "to Dev Tier today at https://console.groq.com/settings/billing",
    8000,
    10109,
  ],
  ["Groq, context", 400, "Please reduce the length of the messages or completion."],
  [
    "Cerebras",
    400,
    "Please reduce the length of the messages or completion. Current length is 70000 while limit is 65536",
    65536,
    70000,
  ],
  [
    "Cloudflare",
    413,
    "AiError: Ai: The estimated number of input and maximum output tokens (101276) exceeded this model context window limit (24000).",
    24000,
    101276,
  ],
  [
    "Gemini",
    400,
    "The input token count (1200000) exceeds the maximum number of tokens allowed (1048576).",
    1048576,
    1200000,
  ],
  ["Gemini, older", 400, "The input token count exceeds the maximum number of tokens allowed 1048576.", 1048576],
  [
    "Cohere",
    400,
    "too many tokens: total number of tokens in the prompt cannot exceed 4081 - received 4292. Try using a shorter prompt, or enabling prompt truncating.",
    4081,
    4292,
  ],
  ["Cohere, only the excess", 400, "too many tokens: size limit exceeded by 11326 tokens. Try using shorter inputs."],
  [
    "OpenRouter",
    400,
    "[HTTP 400] This endpoint's maximum context length is 8192 tokens. However, you requested about " +
      "12490 tokens (8394 of text input, 4096 in the output). Please reduce the length of either one, " +
      'or use the "middle-out" transform to compress your prompt automatically.',
    8192,
    12490,
  ],
  [
    "OpenAI",
    400,
    "This model's maximum context length is 128000 tokens. However, your messages resulted in 142310 tokens.",
    128000,
    142310,
  ],
  [
    "OpenAI, quota per minute",
    429,
    "Request too large for gpt-5.4 in organization org-abc on tokens per min (TPM): Limit 30000, " +
      "Requested 45120. The input or output tokens must be reduced in order to run successfully.",
    30000,
    45120,
  ],
  [
    "SGLang, in NVIDIA",
    400,
    "Requested token count exceeds the model's maximum context length of 262144 tokens. You " +
      "requested a total of 272586 tokens: 197046 tokens from the input messages and 75540 tokens for " +
      "the completion.",
    262144,
    272586,
  ],
  [
    "vLLM",
    400,
    "'max_tokens' or 'max_completion_tokens' is too large: 21333. This model's maximum context " +
      "length is 196608 tokens and your request has 175808 input tokens (21333 > 196608 - 175808).",
    196608,
  ],
  [
    "llama.cpp",
    400,
    "request (16605 tokens) exceeds the available context size (4096 tokens), try increasing it",
    4096,
    16605,
  ],
  ["llama.cpp, older", 400, "the request exceeds the available context size, try increasing it"],
  [
    "LM Studio",
    400,
    "Trying to keep the first 15857 tokens when context the overflows. However, the model is loaded with context length of only 4096 tokens, which is not enough.",
    4096,
    15857,
  ],
  [
    "Text Generation Inference",
    422,
    "Input validation error: `inputs` tokens + `max_new_tokens` must be <= 8193. Given: 7000 `inputs` tokens and 2048 `max_new_tokens`",
    8193,
  ],
  ["DeepInfra", 400, "Requested input length 600010 exceeds maximum input length 131071", 131071, 600010],
  [
    "Together",
    400,
    "The input (140000 tokens) is longer than the model's context length (131072 tokens).",
    131072,
    140000,
  ],
  [
    "Mistral",
    400,
    "Prompt contains 40000 tokens and 0 draft tokens, too large for model with 32768 maximum context length",
    32768,
    40000,
  ],
  ["Anthropic", 400, "prompt is too long: 213,462 tokens > 200,000 maximum", 200000, 213462],
  ["Qwen", 400, "Range of input length should be [1, 129024]", 129024],
  ["Kimi", 400, "Your request exceeded model token limit: 262144 (requested: 300000)", 262144, 300000],
  ["Ollama", 400, "prompt too long; exceeded max context length by 668997 tokens"],
];

/** Real tokens in each estimated one. */
const RATIO = 1.1;

cases.forEach(([name, status, message, accepted, received]) => {
  test(`${name}: the next request fits, with room for the answer`, () => {
    assert.ok(isTooLong(failure(status, message)));
    if (!received) {
      // It is not known how far it was from fitting, but the next one is shorter.
      const sent = { input: (accepted ?? 9000) * 0.9, answer: 100 };
      const { input, answer } = sizeThatFits(message, sent);
      assert.ok(input <= sent.input * 0.8 && input >= sent.input * 0.7 && answer === 100, `${input}`);
      if (accepted) {
        const { input: next } = sizeThatFits(message, { input: accepted * 2, answer: 100 });
        assert.equal(next, accepted * 0.95 - 100);
      }
      return;
    }
    // Some count the room for the answer and others do not, and the next request fits in both cases.
    [received * 0.4, 0].forEach((counted) => {
      const sent = { input: (received - counted) / RATIO, answer: received * 0.4 };
      const { input, answer } = sizeThatFits(message, sent);
      const total = input * RATIO + answer;
      assert.ok(total <= accepted && total > accepted * 0.9, `${total} of ${accepted}`);
      assert.ok(answer <= accepted / 3);
    });
  });
});

test("a short answer keeps its length, and the conversation loses as little as possible", () => {
  const message = "maximum context length is 100000 tokens. However, you requested 120000 tokens";
  const { input, answer } = sizeThatFits(message, { input: 116_000 / RATIO, answer: 4000 });
  assert.equal(answer, 4000);
  assert.ok(input * RATIO + answer <= 100_000 && input * RATIO + answer > 90_000);
});

test("a shorter answer can be enough", () => {
  const sent = { input: 3500, answer: 4096 };
  const next = sizeThatFits("Limit 7000, Requested 7596", sent);
  assert.ok(next.input > sent.input, String(next.input));
  assert.ok(next.answer < 2400);
  // Without knowing how long the request was, it is also the first thing to try.
  assert.ok(sizeThatFits("maximum context length is 7000 tokens", sent).input > sent.input);
  // If the answer cannot be shorter, the conversation is.
  assert.equal(sizeThatFits("maximum context length is 7000 tokens", { input: 3500, answer: 1000 }).input, 2800);
});

test("a provider that counts in another way still gets something to answer", () => {
  const { input, answer } = sizeThatFits("Limit 4000, Requested 5000", { input: 1000, answer: 8192 });
  assert.ok(input > 0 && answer > 0, `${input}, ${answer}`);
});

test("a number in the name of a model is not the size of a request", () => {
  const sent = { input: 8000, answer: 1000 };
  const message = "has a maximum context length of 8192 tokens, and you requested 9000 tokens";
  assert.deepEqual(sizeThatFits(`The model long-16000 ${message}`, sent), sizeThatFits(`The model ${message}`, sent));
});

test("a number that is not a size does not change how much is sent", () => {
  const message = "This model's maximum context length is 8192 tokens (request id: 20261227173948123456)";
  assert.deepEqual(sizeThatFits(message, { input: 10_000, answer: 1000 }), { input: 8192 * 0.95 - 1000, answer: 1000 });
});

/** @type {Array<[string, object]>} */
const codes = [
  ["its code", { error: { code: "context_length_exceeded" } }],
  ["its type", { error: { type: "exceed_context_size_error" } }],
  ["its code, out of an error", { code: "context_length_exceeded" }],
];
codes.forEach(([name, data]) => {
  test(`a rejection for the length is recognized by ${name}`, () => {
    assert.ok(isTooLong(failure(400, "Bad request", data)));
    // In the middle of a response there may be no status.
    assert.ok(isTooLong(failure(undefined, "Bad request", data)));
  });
});

/** @type {Array<[number, string]>} */
const others = [
  [400, "Invalid value for temperature"],
  [
    400,
    "max_tokens is too large: 8192. This model supports at most 4096 completion tokens, whereas you provided 8192.",
  ],
  [
    400,
    "`max_completion_tokens` must be less than or equal to `8192`, the maximum value for `max_completion_tokens` is less than the `context_window` for this model",
  ],
  [
    400,
    "too many tokens: max tokens must be less than or equal to 4096, the maximum output for this model - received 8192.",
  ],
  [401, "Invalid API key for this context window"],
  [
    429,
    "Rate limit reached for model `openai/gpt-oss-20b` on tokens per minute (TPM): Limit 8000, Used 6020, Requested 4100. Please try again in 15.9s.",
  ],
  [429, "Too many tokens, please wait before trying again."],
  [503, "The model is overloaded: context window service"],
];
others.forEach(([status, message]) => {
  test(`a shorter conversation is not the answer to: ${message.slice(0, 60)}`, () => {
    assert.equal(isTooLong(failure(status, message)), false);
  });
});

test("a failure of the network is not about the length", () => {
  assert.equal(isTooLong(new Error("context length of the socket")), false);
});
