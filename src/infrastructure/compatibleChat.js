import { addAbortSignal } from "node:stream";
import readChatStream from "./chatStream.js";
import { compatibleTokens } from "./tokenUsage.js";
import { ApiError } from "../shared/exceptions.js";

/** @import OpenAICompatibleAdapter from "./openAICompatibleAdapter.js" */
/** @import {TransportError} from "../shared/exceptions/apiError.js" */

/**
 * Preserves cancellation and HTTP metadata used by the common retry policy.
 * @param {TransportError} error - Transport or response failure.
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
 * @param {TransportError} error - Axios error, possibly holding a response stream.
 * @param {AbortSignal} [signal] - Caller cancellation.
 * @returns {Promise<void>} The body was read, or left unavailable.
 */
export async function readErrorBody(error, signal) {
  const stream = Object(error.response?.data);
  if (!stream[Symbol.asyncIterator] || typeof stream.destroy !== "function") return;
  const timeout = AbortSignal.timeout(5000);
  addAbortSignal(signal ? AbortSignal.any([signal, timeout]) : timeout, stream);
  const chunks = [];
  let size = 0;
  let data = null;
  try {
    for await (const chunk of stream) {
      chunks.push(Buffer.from(chunk));
      size += chunk.length;
      if (size > 64 * 1024) break;
    }
    data = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    // Keep the HTTP status message when the body is unavailable or is not JSON.
  }
  Object.assign(Object(error.response), { data });
}

/**
 * Reads a reply delivered as one JSON body.
 * @param {object} [data] - Response body.
 * @returns {{text: string, cut: boolean}} Raw reply and whether the output limit cut it.
 */
function completeReply(data) {
  const choice = Object(data).choices?.[0];
  return { text: choice?.message?.content || "", cut: choice?.finish_reason === "length" };
}

/**
 * Posts a payload. If the server rejects it, sends it again without asking for the count of tokens: some servers
 * refuse any field that they do not know, and the count is not worth a failed message.
 * @param {OpenAICompatibleAdapter} adapter - Adapter providing the client.
 * @param {Record<string, unknown>} payload - Wire payload.
 * @param {object} options - Axios options.
 * @returns {Promise<import("axios").AxiosResponse>} Axios response.
 */
async function postChat(adapter, payload, options) {
  try {
    return await adapter.client.post("/chat/completions", payload, options);
  } catch (error) {
    if (!payload.stream_options || ![400, 422].includes(error.response?.status)) throw error;
    error.response.data?.destroy?.();
    const known = { ...payload };
    delete known.stream_options;
    const response = await adapter.client.post("/chat/completions", known, options);
    // It works without the field, so it is not sent again. Otherwise the problem was another.
    adapter.stopAskingForUsage();
    return response;
  }
}

/**
 * @param {OpenAICompatibleAdapter} adapter - Adapter providing configuration and UI.
 * @returns {boolean} Whether the terminal can show the reply while it arrives.
 */
function canStream(adapter) {
  return (
    adapter.supportsStreaming &&
    adapter.configManager.get("streaming_enabled", true) === true &&
    typeof adapter.ui?.previewResponse === "function" &&
    adapter.ui.streaming !== false
  );
}

/**
 * Performs one chat-completions attempt, streaming a transient preview when the UI supports it.
 * @param {OpenAICompatibleAdapter} adapter - Adapter providing client, configuration and UI.
 * @param {Record<string, unknown>} payload - Wire payload without the stream flag.
 * @param {object} [options] - Attempt policy.
 * @param {AbortSignal} [options.signal] - Cancels the request.
 * @returns {Promise<{text: string, cut: boolean}>} Raw reply, possibly empty, and whether the output limit cut it.
 */
export async function requestChatText(adapter, payload, { signal } = {}) {
  const streaming = canStream(adapter);
  const streamFields = { stream: true, ...(adapter.asksForUsage && { stream_options: { include_usage: true } }) };
  const { data } = await postChat(
    adapter,
    streaming ? { ...payload, ...streamFields } : payload,
    streaming ? { signal, responseType: "stream" } : { signal },
  );
  let usage = data?.usage;
  try {
    signal?.throwIfAborted();
    /**
     * @param {string} text - Transient accumulated response.
     * @returns {void} Updates the temporary terminal preview.
     */
    const preview = (text) => adapter.ui.previewResponse?.(text);
    if (!streaming || !data?.[Symbol.asyncIterator]) return completeReply(data);
    let cut = false;
    /** @param {string} reason - Finish reason of the reply. */
    const onFinish = (reason) => {
      cut = reason === "length";
    };
    /** @param {object} count - Tokens until now. */
    const onUsage = (count) => {
      usage = count;
    };
    const text = await readChatStream(data, { signal, preview, onFinish, onUsage });
    return { text, cut };
  } finally {
    // A response that was cut or interrupted also took tokens.
    adapter.usage.add(compatibleTokens(usage));
  }
}
