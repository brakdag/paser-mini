import { addAbortSignal } from "node:stream";
import readChatStream from "./chatStream.js";
import { ApiError } from "../shared/exceptions.js";

/**
 * Preserves cancellation and HTTP metadata used by the common retry policy.
 * @param {object} error - Transport or response failure.
 * @returns {Error} Public API error.
 */
export function normalizeApiError(error) {
  if (["AbortError", "UserInterruptException", "TimeoutError"].includes(error.name) || error.code === "ERR_CANCELED")
    return error;
  const data = error.response?.data;
  // NVIDIA reports problem details (RFC 9457) instead of an OpenAI error object.
  const detail = typeof data?.detail === "string" ? data.detail : "";
  return new ApiError(data?.error?.message || detail || error.message, { response: error.response, code: error.code });
}

/**
 * Replaces a streamed error body with bounded JSON, so its message can be reported.
 * @param {object} error - Axios error, possibly holding a response stream.
 * @param {AbortSignal} [signal] - Caller cancellation.
 * @returns {Promise<void>} The body was read, or left unavailable.
 */
export async function readErrorBody(error, signal) {
  const stream = error.response?.data;
  if (!stream?.[Symbol.asyncIterator] || typeof stream.destroy !== "function") return;
  const timeout = AbortSignal.timeout(5000);
  addAbortSignal(signal ? AbortSignal.any([signal, timeout]) : timeout, stream);
  const chunks = [];
  let size = 0;
  let data = null;
  try {
    // eslint-disable-next-line no-restricted-syntax -- Bounded read with automatic stream cleanup.
    for await (const chunk of stream) {
      chunks.push(Buffer.from(chunk));
      size += chunk.length;
      if (size > 64 * 1024) break;
    }
    data = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    // Keep the HTTP status message when the body is unavailable or is not JSON.
  }
  Object.assign(error.response, { data });
}

/**
 * Performs one chat-completions attempt, streaming a transient preview when the UI supports it.
 * @param {object} adapter - Adapter providing client, configuration and UI.
 * @param {object} payload - Wire payload without the stream flag.
 * @param {object} [options] - Attempt policy.
 * @param {AbortSignal} [options.signal] - Cancels the request.
 * @param {string[]} [options.finishReasons] - Stream finish reasons accepted as a usable reply.
 * @returns {Promise<string>} Raw reply text, possibly empty.
 */
export async function requestChatText(adapter, payload, { signal, finishReasons } = {}) {
  const streaming =
    adapter.supportsStreaming &&
    adapter.configManager.get("streaming_enabled", true) === true &&
    typeof adapter.ui?.previewResponse === "function" &&
    adapter.ui.streaming !== false;
  const response = await adapter.client.post(
    "/chat/completions",
    streaming ? { ...payload, stream: true } : payload,
    streaming ? { signal, responseType: "stream" } : { signal },
  );
  signal?.throwIfAborted();
  /**
   * @param {string} text - Transient accumulated response.
   * @returns {void} Updates the temporary terminal preview.
   */
  const preview = (text) => adapter.ui.previewResponse(text);
  return streaming && response.data?.[Symbol.asyncIterator]
    ? readChatStream(response.data, { signal, preview, finishReasons })
    : response.data?.choices?.[0]?.message?.content || "";
}
