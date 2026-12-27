import { test } from "node:test";
import assert from "node:assert/strict";
import failureAdvice from "../src/core/failureAdvice.js";

/** @type {Array<[number|undefined, string, RegExp]>} Messages of real providers. */
const cases = [
  [413, "Request Entity Too Large", /\/trunc/],
  [400, "This model's maximum context length is 8192 tokens. However, you requested 9000 tokens", /\/trunc/],
  [400, "The input token count (1200000) exceeds the maximum number of tokens allowed (1048576).", /\/trunc/],
  [400, "Please reduce the length of the messages or completion: context_length_exceeded", /\/trunc/],
  [400, "prompt is too long: 210000 tokens > 200000 maximum", /\/trunc/],
  [
    400,
    "Please reduce the length of the messages or completion. Current length is 70000 while limit is 65536",
    /\/trunc/,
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

test("an error that already says what to do has no other advice", () => {
  assert.equal(failureAdvice(Object.assign(new Error("Quota used up"), { canRetry: false })), "");
});
