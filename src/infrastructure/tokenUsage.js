/**
 * Tokens of one request, as its provider counts them. What the provider does not say is undefined.
 * @typedef {object} RequestTokens
 * @property {number} [input] - Everything that was sent, including what came from the cache.
 * @property {number} [cached] - Part of the input that the provider had in its cache.
 * @property {number} [output] - Everything that was generated, including thoughts.
 * @property {number} [thinking] - Part of the output that was thoughts.
 */

/**
 * @typedef {object} TokenTotal
 * @property {number} requests - Answered requests.
 * @property {number} unreported - Requests whose provider did not say how many tokens they took.
 * @property {number} input - See RequestTokens.
 * @property {number} cached - See RequestTokens.
 * @property {number} output - See RequestTokens.
 * @property {number} thinking - See RequestTokens.
 */

/** @returns {TokenTotal} Total without requests. */
const emptyTotal = () => ({ requests: 0, unreported: 0, input: 0, cached: 0, output: 0, thinking: 0 });

/**
 * @param {object} [usage] - `usage` of the chat-completions protocol.
 * @returns {RequestTokens|null} Tokens, or null if there is no data.
 */
export function compatibleTokens(usage) {
  if (!usage) return null;
  const { prompt_tokens: input, completion_tokens: output, ...details } = Object(usage);
  return {
    input,
    cached: details.prompt_tokens_details?.cached_tokens,
    output,
    thinking: details.completion_tokens_details?.reasoning_tokens,
  };
}

/**
 * @param {object} [metadata] - `usageMetadata` of Gemini, which counts the thoughts apart from the response.
 * @returns {RequestTokens|null} Tokens, or null if there is no data.
 */
export function geminiTokens(metadata) {
  if (!metadata) return null;
  const {
    promptTokenCount,
    cachedContentTokenCount,
    candidatesTokenCount = 0,
    thoughtsTokenCount = 0,
  } = Object(metadata);
  return {
    input: promptTokenCount,
    cached: cachedContentTokenCount,
    output: candidatesTokenCount + thoughtsTokenCount,
    thinking: thoughtsTokenCount,
  };
}

/**
 * @param {object} [usage] - `usage` of Cohere, which does not count the thoughts apart.
 * @returns {RequestTokens|null} Tokens, or null if there is no data.
 */
export function cohereTokens(usage) {
  const { tokens, cached_tokens: cached } = Object(usage);
  return tokens ? { input: tokens.input_tokens, cached, output: tokens.output_tokens } : null;
}

/**
 * @param {TokenTotal} total - Total until now.
 * @param {RequestTokens|null} tokens - What the provider says about another request, or null if it says nothing.
 * @returns {TokenTotal} Total with that request.
 */
function addRequest(total, tokens) {
  const isReported = Number.isFinite(tokens?.input) && Number.isFinite(tokens?.output);
  const {
    input = 0,
    cached = 0,
    output = 0,
    thinking = 0,
  } = /** @type {Partial<RequestTokens>} */ (isReported ? tokens : {});
  return {
    requests: total.requests + 1,
    unreported: total.unreported + (isReported ? 0 : 1),
    input: total.input + input,
    cached: total.cached + (cached ?? 0),
    output: total.output + output,
    thinking: total.thinking + (thinking ?? 0),
  };
}

/** Adds up the tokens of the last turn and of the whole session, also when the provider changes. */
export default class TokenUsage {
  /** Tokens of the turn in progress, or of the last one. */
  turn = emptyTotal();

  /** Tokens since the start of the session. */
  session = emptyTotal();

  /** Starts to count another turn. */
  startTurn() {
    this.turn = emptyTotal();
  }

  /**
   * Adds an answered request. A blocked, empty or interrupted response also took tokens.
   * @param {RequestTokens|null} tokens - What the provider says, or null if it says nothing.
   */
  add(tokens) {
    this.turn = addRequest(this.turn, tokens);
    this.session = addRequest(this.session, tokens);
  }
}

/**
 * Describes a total on one line.
 * @param {TokenTotal} total - Tokens of a turn or of the session.
 * @returns {string} Such as `2 requests · 9,120 input (8,192 from the cache) · 310 output (250 thinking)`.
 */
export function describeTokens({ requests, unreported, input, cached, output, thinking }) {
  if (!requests) return "No requests yet";
  /**
   * @param {number} value - Tokens.
   * @returns {string} Number with thousands separators.
   */
  const show = (value) => value.toLocaleString("en-US");
  const answered = `${show(requests)} ${requests === 1 ? "request" : "requests"}`;
  if (unreported === requests) return `${answered} · the provider does not say how many tokens`;
  const parts = [
    answered,
    `${show(input)} input${cached ? ` (${show(cached)} from the cache)` : ""}`,
    `${show(output)} output${thinking ? ` (${show(thinking)} thinking)` : ""}`,
    unreported && `${show(unreported)} without data`,
  ];
  return parts.filter(Boolean).join(" · ");
}
