/** @import {TransportError} from "../shared/exceptions/apiError.js" */

/**
 * Ways of saying that a request does not fit in the model, also in the code of the error. Most providers say it with
 * a status 400, which is the one of any other mistake too.
 */
const TOO_LONG =
  /context.{0,20}(length|window|limit|size)|too (long|large|many tokens)|(exceed|maximum).{0,60}tokens|reduce the length|(input|prompt) length|token limit|max_new_tokens/i;

/** The same words, but about the length of the answer. A shorter conversation would not help. */
const ANSWER_TOO_LONG = /max\w*[ _]tokens\W{0,3}must be less|supports at most [\d,]+ (completion|output)/i;

/** Where each provider writes how much it accepts. The first one that appears is the right one. */
const LIMITS = [
  // Groq, Cerebras, Cloudflare
  /\blimit(?: is| of)?:? \(?(\d[\d,]*)/i,
  // OpenAI, OpenRouter, NVIDIA, vLLM, SGLang
  /\bmax(?:imum)? (?:\w+ )*?length(?: is| of)?:? \(?(\d[\d,]*)/i,
  // llama.cpp, LM Studio, Together
  /\bcontext (?:length|size)(?: is| of)?(?: only)? \(?(\d[\d,]*)/i,
  // Gemini, Cohere, Text Generation Inference, Anthropic
  /(?:tokens allowed|cannot exceed|must be <=|>) \(?(\d[\d,]*)/i,
  // Mistral
  /(\d[\d,]*) maximum context length/i,
  // Qwen
  /length should be \[1, (\d[\d,]*)\]/i,
];

/** A number that stands alone, not a part of a name such as gpt-oss-20b. */
const NUMBERS = /(?<![\w.-])\d[\d,]*(?![\w-]|\.\d)/g;

/**
 * @param {string} text - Digits, maybe with separators.
 * @returns {number} Their value.
 */
const valueOf = (text) => Number(text.replaceAll(",", ""));

/**
 * Tells whether a provider has rejected a request for its length. Sending it again would fail in the same way.
 * @param {TransportError} error - Failure of the request.
 * @returns {boolean} Whether a shorter request may work.
 */
export function isTooLong({ message, response }) {
  if (!response) return false;
  const { status } = response;
  if (status === 413) return true;
  // Any other limit of a status 429 is about all the requests of a minute or of a day.
  if (status === 429) return /request too large/i.test(message);
  // An error in the middle of a response may have no status.
  if (status && ![400, 422].includes(status)) return false;
  const { data } = Object(response);
  const { code, type } = Object(Object(data).error ?? data);
  return TOO_LONG.test(`${message} ${code} ${type}`) && !ANSWER_TOO_LONG.test(message);
}

/**
 * Calculates how many real tokens there are in each estimated one. Some providers count the room for the answer as a
 * part of the request and others do not, and few of them say it.
 * @param {number} received - Tokens that the provider counted.
 * @param {RequestSize} sent - The same request, as it was estimated.
 * @returns {number} Proportion.
 */
function realTokens(received, { input, answer }) {
  const ratio = received / input;
  // The estimate is hardly ever that low, so the rest is the room for the answer.
  return ratio > 1.35 && received > answer ? (received - answer) / input : ratio;
}

/**
 * Size of a request.
 * @typedef {object} RequestSize
 * @property {number} input - Estimated tokens of everything that is sent.
 * @property {number} answer - Tokens that are kept for the answer.
 */

/**
 * Calculates the next request after a rejection. It is always smaller, and has room for an answer even if the provider
 * does not ask for it: otherwise the answer would be cut.
 * @param {string} message - Explanation of the provider.
 * @param {RequestSize} sent - Rejected request.
 * @returns {RequestSize} Request that should fit.
 */
export function sizeThatFits(message, sent) {
  const accepted = LIMITS.map((pattern) => valueOf(pattern.exec(message)?.[1] ?? "0")).find((limit) => limit > 0);
  if (!accepted) return { input: sent.input * 0.7, answer: Math.min(sent.answer, sent.input * 0.35) };
  const answer = Math.min(sent.answer, accepted / 3);
  // Other numbers can be an identifier or a date.
  const received = Array.from(message.matchAll(NUMBERS), ([digits]) => valueOf(digits)).filter(
    (number) => number > accepted && number < (sent.input + sent.answer) * 5,
  );
  const ratio = received.length ? realTokens(Math.max(...received), sent) : 1;
  const input = (accepted * 0.95 - answer) / ratio;
  return { input: input < sent.input || answer < sent.answer ? input : sent.input * 0.8, answer };
}
