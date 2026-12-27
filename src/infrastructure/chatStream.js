import { addAbortSignal } from "node:stream";

/** Finish reasons of a usable reply: complete, or cut by the output limit. */
const USABLE_FINISH_REASONS = new Set(["stop", "length"]);
const MAX_EVENT_BYTES = 1024 * 1024;

/**
 * Finds the count of tokens. Groq gives it apart. The others, in the last event, which may have no choices.
 * @param {object} event - Parsed event.
 * @returns {object|undefined} Tokens, if this event has them.
 */
const usageOf = (event) => event.usage ?? event.x_groq?.usage;

/**
 * Interprets the data of one SSE event.
 * @param {string} value - Joined data fields.
 * @returns {{fragment: string, reason: string|undefined, usage: object|undefined}} Reply text, finish reason and tokens, if any.
 * @throws {Error} If the provider reports a failure or the reply cannot be used.
 */
function parseEvent(value) {
  if (Buffer.byteLength(value, "utf8") > MAX_EVENT_BYTES) throw new Error("Chat stream event too large");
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
  if (signal) addAbortSignal(signal, stream);
  const decoder = new TextDecoder();
  let pending = "";
  let text = "";
  let data = [];
  let done = false;
  let finished = false;
  /** Consumes one SSE event, including multi-line data fields. */
  const event = () => {
    if (!data.length) return;
    const value = data.join("\n");
    data = [];
    if (value === "[DONE]") {
      done = true;
      return;
    }
    const { fragment, reason, usage } = parseEvent(value);
    if (usage) onUsage(usage);
    if (reason) {
      finished = true;
      onFinish(reason);
    }
    if (fragment) {
      text += fragment;
      preview(text);
    }
  };
  try {
    // eslint-disable-next-line no-restricted-syntax -- Decode streamed chunks with backpressure and automatic iterator cleanup.
    for await (const chunk of stream) {
      signal?.throwIfAborted();
      pending += typeof chunk === "string" ? chunk : decoder.decode(chunk, { stream: true });
      while (pending.includes("\n")) {
        const boundary = pending.indexOf("\n");
        const line = pending.slice(0, boundary).replace(/\r$/, "");
        pending = pending.slice(boundary + 1);
        if (!line) event();
        else if (line.startsWith("data:")) data.push(line.slice(5).replace(/^ /, ""));
        if (done) return text;
      }
      if (pending.length + data.join("").length > MAX_EVENT_BYTES) throw new Error("Chat stream event too large");
    }
    // Some servers close after the finish reason without [DONE], or without its final blank line.
    if (finished) return text;
    throw new Error("Chat stream ended before [DONE]");
  } finally {
    // Async iteration closes the source on early return or failure.
    preview("");
  }
}
