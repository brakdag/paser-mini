import serverEvents from "../serverEvents.js";

/**
 * Understands a piece of a response.
 * @param {string} event - Data of the event.
 * @returns {{fragment: string, details: {finishReason?: string}, fields: {promptFeedback?: {blockReason?: string}, usageMetadata?: object}}}
 *   New text, what is known now about the response of the model, and about the request.
 * @throws {Error} If Gemini reports a failure. The status of the response was already sent, so it is another piece.
 */
function parsePiece(event) {
  const { error, candidates, ...fields } = JSON.parse(event);
  if (error) throw Object.assign(new Error(error.message), { response: { status: error.code, data: { error } } });
  const { content, ...details } = Object(candidates?.[0]);
  const parts = /** @type {Array<{text?: string}>} */ (content?.parts ?? []);
  return { fragment: parts.map(({ text = "" }) => text).join(""), details, fields };
}

/**
 * Joins the pieces of a response in the shape of a complete one, so that both are understood in the same way.
 * @param {import("node:stream").Readable} stream - Response body.
 * @param {object} [options] - Observers and cancellation.
 * @param {AbortSignal} [options.signal] - Cancels the response.
 * @param {(text: string) => void} [options.preview] - Receives the text until now, and nothing when it ends.
 * @param {(usage?: object) => void} [options.onUsage] - Receives the tokens that Gemini has counted until now.
 * @returns {Promise<object>} Response, as generateContent gives it.
 * @throws {Error} If Gemini reports a failure, or the connection ends before the response.
 */
export default async function readGeminiStream(stream, options = {}) {
  const { signal, preview = () => {}, onUsage = () => {} } = options;
  let text = "";
  /** @type {ReturnType<typeof parsePiece>["fields"]} */
  const response = {};
  /** @type {ReturnType<typeof parsePiece>["details"]} */
  const candidate = {};
  try {
    for await (const event of serverEvents(stream, signal)) {
      const { fragment, details, fields } = parsePiece(event);
      // The text is only the new one, and the rest replaces what was known.
      Object.assign(response, fields);
      Object.assign(candidate, details);
      onUsage(response.usageMetadata);
      if (fragment) {
        text += fragment;
        preview(text);
      }
    }
  } finally {
    preview("");
  }
  if (candidate.finishReason) return { ...response, candidates: [{ ...candidate, content: { parts: [{ text }] } }] };
  if (response.promptFeedback?.blockReason) return response;
  // It is worth trying again, like any other connection that is lost.
  throw Object.assign(new Error("Gemini closed the connection before the end of the response"), { code: "ECONNRESET" });
}
