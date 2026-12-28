import serverEvents from "./serverEvents.js";

/** Finish reasons of a usable reply: complete, or cut by the output limit. */
const USABLE_FINISH_REASONS = new Set(["stop", "length"]);

/**
 * Finds the count of tokens. Groq gives it apart. The others, in the last event, which may have no choices.
 * @param {object} event - Parsed event.
 * @returns {object|undefined} Tokens, if this event has them.
 */
const usageOf = (event) => Object(event).usage ?? Object(event).x_groq?.usage;

/**
 * Interprets the data of one SSE event.
 * @param {string} value - Joined data fields.
 * @returns {{fragment: string, reason: string|undefined, usage: object|undefined}} Reply text, finish reason and tokens, if any.
 * @throws {Error} If the provider reports a failure or the reply cannot be used.
 */
function parseEvent(value) {
  const parsed = JSON.parse(value);
  if (parsed.error) {
    // Mid-stream failures arrive after HTTP 200; expose them like an ordinary error response.
    const status = Number(parsed.error.code) || undefined;
    throw Object.assign(new Error("Chat stream returned an error"), {
      response: { status, data: { error: parsed.error } },
    });
  }
  const choice = parsed.choices?.[0];
  if (choice?.delta?.tool_calls || choice?.delta?.function_call)
    throw new Error("Native tool streaming is unsupported; use text tools");
  const reason = choice?.finish_reason;
  if (reason && !USABLE_FINISH_REASONS.has(reason)) throw new Error(`Incomplete chat stream: ${reason}`);
  const fragment = choice?.delta?.content;
  if (fragment != null && typeof fragment !== "string") throw new Error("Invalid chat text fragment");
  return { fragment: fragment || "", reason, usage: usageOf(parsed) };
}

/**
 * Reads SSE chat text without exposing incomplete arguments to the tool parser.
 * @param {import("node:stream").Readable} stream - Response body.
 * @param {object} [options] - Observer and cancellation.
 * @param {AbortSignal} [options.signal] - Cancels the response.
 * @param {(text: string) => void} [options.preview] - Transient accumulated text.
 * @param {(reason: string) => void} [options.onFinish] - Receives the finish reason of the reply.
 * @param {(usage: object) => void} [options.onUsage] - Receives the tokens that the provider counts, maybe several times.
 * @returns {Promise<string>} Complete text, once the provider marks its end.
 */
export default async function readChatStream(stream, options = {}) {
  const { signal, preview = () => {}, onFinish = () => {}, onUsage = () => {} } = options;
  let text = "";
  let finished = false;
  try {
    for await (const event of serverEvents(stream, signal)) {
      if (event === "[DONE]") return text;
      const { fragment, reason, usage } = parseEvent(event);
      if (usage) onUsage(usage);
      if (reason) {
        finished = true;
        onFinish(reason);
      }
      if (fragment) {
        text += fragment;
        preview(text);
      }
    }
    // Some servers close after the finish reason without [DONE], or without its final blank line.
    if (finished) return text;
    throw new Error("Chat stream ended before [DONE]");
  } finally {
    // Async iteration closes the source on early return or failure.
    preview("");
  }
}
