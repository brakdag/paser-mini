import { addAbortSignal } from "node:stream";

/**
 * Rejects an unusable finish reason and reports an accepted one.
 * @param {string} reason - Finish reason sent by the provider.
 * @param {object} options - Options of readChatStream.
 * @param {string[]} [options.finishReasons] - Finish reasons accepted as a usable reply.
 * @param {(reason: string) => void} [options.onFinish] - Receives the accepted reason.
 */
function finish(reason, { finishReasons = ["stop"], onFinish = () => {} }) {
  if (!finishReasons.includes(reason)) throw new Error(`Incomplete chat stream: ${reason}`);
  onFinish(reason);
}

/**
 * Reads SSE chat text without exposing incomplete arguments to the tool parser.
 * @param {import("node:stream").Readable} stream - Response body.
 * @param {object} [options] - Observer and cancellation.
 * @param {AbortSignal} [options.signal] - Cancels the response.
 * @param {(text: string) => void} [options.preview] - Transient accumulated text.
 * @param {string[]} [options.finishReasons] - Finish reasons accepted as a usable reply.
 * @param {(reason: string) => void} [options.onFinish] - Receives the finish reason of the reply.
 * @returns {Promise<string>} Complete text after the completion sentinel.
 */
export default async function readChatStream(stream, options = {}) {
  const { signal, preview = () => {} } = options;
  if (signal) addAbortSignal(signal, stream);
  const decoder = new TextDecoder();
  let pending = "";
  let text = "";
  let data = [];
  let done = false;
  /** Consumes one SSE event, including multi-line data fields. */
  const event = () => {
    if (!data.length) return;
    const value = data.join("\n");
    data = [];
    if (Buffer.byteLength(value, "utf8") > 1024 * 1024) throw new Error("Chat stream event too large");
    if (value === "[DONE]") {
      done = true;
      return;
    }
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
    if (choice?.finish_reason) finish(choice.finish_reason, options);
    const fragment = choice?.delta?.content;
    if (fragment != null && typeof fragment !== "string") throw new Error("Invalid chat text fragment");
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
      if (pending.length + data.join("").length > 1024 * 1024) throw new Error("Chat stream event too large");
    }
    throw new Error("Chat stream ended before [DONE]");
  } finally {
    // Async iteration closes the source on early return or failure.
    preview("");
  }
}
