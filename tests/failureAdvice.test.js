import { test } from "node:test";
import assert from "node:assert/strict";
import failureAdvice from "../src/core/failureAdvice.js";

/** @type {Array<[number|undefined, string, RegExp]>} Messages of real providers. */
const cases = [
  [413, "Request Entity Too Large", /^start another conversation with \/reset, or .*\/models$/],
  [
    400,
    "This model's maximum context length is 8192 tokens. However, you requested 9000 tokens",
    /^start another conversation with \/reset, or .*\/models$/,
  ],
  [
    400,
    "The input token count (1200000) exceeds the maximum number of tokens allowed (1048576).",
    /^start another conversation with \/reset, or .*\/models$/,
  ],
  [
    400,
    "Please reduce the length of the messages or completion: context_length_exceeded",
    /^start another conversation with \/reset, or .*\/models$/,
  ],
  [
    400,
    "prompt is too long: 210000 tokens > 200000 maximum",
    /^start another conversation with \/reset, or .*\/models$/,
  ],
  [
    400,
    "Please reduce the length of the messages or completion. Current length is 70000 while limit is 65536",
    /^start another conversation with \/reset, or .*\/models$/,
  ],
  [400, "Invalid value for temperature", /^change the message, or choose another model/],
  [401, "Invalid API Key", /^check the key of the provider$/],
  [403, "Forbidden", /key.*\/models/],
  [404, "The model does not exist", /^choose another model with \/models$/],
  [422, "Unprocessable", /^change the message/],
  [429, "Rate limit reached", /^wait a moment, .*\/models or .*\/connect$/],
  [408, "Request timeout", /^please try again in a moment$/],
  [500, "Internal error", /^please try again in a moment$/],
  [503, "The model is overloaded: context window service", /^please try again in a moment$/],
  [undefined, "socket hang up", /^please try again in a moment$/],
];
cases.forEach(([status, message, expected]) => {
  test(`advice after ${status ?? "a network failure"}: ${message}`, () => {
    const error = Object.assign(new Error(message), { response: status && { status } });
    assert.match(failureAdvice(error), expected);
  });
});

test("a request that is too long has the same advice when it is not worth retrying", () => {
  const details = { response: { status: 429 }, canRetry: false };
  const error = Object.assign(new Error("Request too large for gpt-5.4 on tokens per min"), details);
  assert.match(failureAdvice(error), /^start another conversation with \/reset/);
});

test("an error that already says what to do has no other advice", () => {
  assert.equal(failureAdvice(Object.assign(new Error("Quota used up"), { canRetry: false })), "");
});
