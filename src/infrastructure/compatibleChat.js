import { addAbortSignal } from "node:stream";
import readChatStream from "./chatStream.js";
import IRCFormatter from "../utils/ircFormatter.js";
import { normalizeRole, normalizeContent } from "./historyNormalizer.js";
import logger from "../core/logger.js";

/**
 * Appends raw content using the shared chat-completions history contract.
 * @param {object} adapter - Owner of identities and mutable history.
 * @param {string} role - Sender identity or API role.
 * @param {string|object|Array} content - Raw content, including media blocks.
 * @param {string|null} [timestamp] - Optional timestamp.
 */
export function appendChatMessage(adapter, role, content, timestamp = null) {
  const apiRole = normalizeRole(role, adapter.user.nickname, adapter.model.nickname);
  adapter.history.push({
    role: apiRole, content: normalizeContent(content, apiRole, adapter.immersionMode && adapter.renderingMode === "IRC"),
    timestamp: timestamp || IRCFormatter.getTimestamp(),
  });
}

/**
 * Resets history with one leading system message and without mutating an override.
 * @param {object} adapter - History owner.
 * @param {Array|null} [override] - Replacement conversation.
 */
export function resetChatHistory(adapter, override = null) {
  const owner = adapter;
  owner.history = structuredClone(override || []);
  adapter.updateSystemInstruction(adapter.systemInstruction);
  logger.info(`[${adapter.constructor.name}] History hard reset`);
}

/**
 * Preserves cancellation and HTTP metadata used by the common retry policy.
 * @param {object} error - Transport or response failure.
 * @returns {Error} Public API error.
 */
export function normalizeApiError(error) {
  if (["AbortError", "UserInterruptException", "TimeoutError"].includes(error.name) || error.code === "ERR_CANCELED") return error;
  const data = error.response?.data;
  // NVIDIA reports problem details (RFC 9457) instead of an OpenAI error object.
  const detail = typeof data?.detail === "string" ? data.detail : "";
  return Object.assign(new Error(data?.error?.message || detail || error.message), {
    name: "APIError", response: error.response, code: error.code,
  });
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
  const streaming = adapter.configManager.get("streaming_enabled", true) === true
    && typeof adapter.ui?.previewResponse === "function" && adapter.ui.streaming !== false;
  const response = await adapter.client.post("/chat/completions", streaming ? { ...payload, stream: true } : payload,
    streaming ? { signal, responseType: "stream" } : { signal });
  signal?.throwIfAborted();
  /**
   * @param {string} text - Transient accumulated response.
   * @returns {void} Updates the temporary terminal preview.
   */
  const preview = text => adapter.ui.previewResponse(text);
  return streaming && response.data?.[Symbol.asyncIterator]
    ? readChatStream(response.data, { signal, preview, finishReasons })
    : response.data?.choices?.[0]?.message?.content || "";
}

/**
 * Composes compatible wire transport with the adapter's own formatting/context policy.
 * History rollback and the total deadline belong to BaseAdapter.sendMessage.
 * @param {object} adapter - Adapter providing client, identities and context methods.
 * @param {string|object|Array} message - Raw input.
 * @param {string} role - Sender role.
 * @param {object} options - Shared request budget and cancellation.
 * @param {AbortSignal} [options.signal] - Cancels requests and waits.
 * @param {import("../utils/requestBudget.js").default} [options.budget] - Request deadline.
 * @returns {Promise<string>} Assistant text.
 */
export async function sendChatCompletion(adapter, message, role, { signal, budget }) {
  adapter.injectMessage(role, message, IRCFormatter.getTimestamp());
  adapter._enforceContextLimit();
  const payload = {
    model: adapter.currentModel,
    messages: adapter.getHistory().map(({ role: sender, content, timestamp }) => ({
      role: sender, content: adapter.formatTextForPayload(sender, content, timestamp),
    })),
    temperature: adapter.temperature,
    max_tokens: adapter.getMaxOutputTokens(),
    ...adapter.getPayloadExtras?.(),
  };
  adapter._validateContextPayload(payload);
  const owner = adapter;
  owner.lastPayload = payload;
  await adapter._applyRateLimit(signal);
  const name = adapter.constructor.name.replace(/Adapter$/, "");
  return adapter.retryHandler.execute(async () => {
    try {
      const raw = await requestChatText(adapter, payload, { signal, finishReasons: adapter.finishReasons });
      const content = adapter.normalizeResponseText(raw);
      if (!content) throw new Error(`Empty response from ${name}`);
      adapter.injectMessage("assistant", content, IRCFormatter.getTimestamp());
      return content;
    } catch (error) {
      await readErrorBody(error, signal);
      signal?.throwIfAborted();
      throw normalizeApiError(error);
    }
  }, {
    signal, budget, recoverableErrors: adapter.recoverableErrors,
    /**
     * Reports one retry without logging conversation contents.
     * @param {number} attempt - Attempt number.
     * @param {Error} error - Failure.
     * @param {string} delay - Human-readable wait.
     */
    onRetry(attempt, error, delay) {
      logger.warn(`[${name}Adapter] Retrying in ${delay} (${attempt}/${adapter.retryHandler.maxRetries}): ${error.message}`);
      adapter.ui?.displayInfo?.(`Retrying ${name} in ${delay}... (${attempt}/${adapter.retryHandler.maxRetries}) | Error: ${error.message}`);
    },
  });
}
