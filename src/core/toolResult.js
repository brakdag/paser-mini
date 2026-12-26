import { contentBlocks, describeBlock } from "../infrastructure/contentBlocks.js";

/** Approximate size of an interrupted batch in the history: a larger one could make every later request fail. */
const MAX_NOTE_CHARS = 20_000;
const MIN_BLOCK_CHARS = 200;

/**
 * Normalizes tool returns while keeping remote metadata and local control actions separate.
 * @param {unknown} value - Raw tool return.
 * @param {boolean} [success] - Local execution status.
 * @returns {{kind: string, isError: boolean, content: Array<object>, metadata: object, action: object|null}} Tool result.
 */
export function normalizeToolResult(value, success = true) {
  /** @type {Record<string, unknown>} */
  const object = value && typeof value === "object" ? { ...value } : {};
  const action =
    typeof object.content === "string" &&
    typeof object.type === "string" &&
    ["FOUNTAIN_INJECTION", "QR_DISPLAY"].includes(object.type)
      ? { type: object.type, content: object.content }
      : null;
  const { content, isError, ...metadata } = object;
  let payload = value;
  if (
    value &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    !Array.isArray(content) &&
    !("mime_type" in object)
  ) {
    payload = JSON.stringify(value);
  }
  if (Array.isArray(content)) payload = content;
  if (action) payload = action.content;
  return {
    kind: "tool-result",
    isError: !success || isError === true,
    content: contentBlocks(payload),
    metadata: Array.isArray(content) ? structuredClone(metadata) : {},
    action,
  };
}

/**
 * Formats a terminal-safe textual view, leaving the original blocks intact.
 * @param {object} outcome - Normalized result.
 * @returns {string} Textual result.
 */
export function toolResultText(outcome) {
  return outcome.content.map((block) => describeBlock(block, "terminal")).join("\n");
}

/**
 * Lists the blocks of every result, each tool preceded by its status.
 * @param {Array} results - Executed results or parser errors.
 * @returns {Array<object>} Ordered, lossless blocks.
 */
function resultBlocks(results) {
  return results.flatMap((entry) => {
    if (typeof entry === "string") return contentBlocks(entry);
    if (!entry.outcome) return contentBlocks(entry.result?.mime_type ? entry.result : entry.response);
    const { outcome } = entry;
    const metadata = Object.keys(outcome.metadata).length
      ? [{ type: "text", text: `[Tool metadata] ${JSON.stringify(outcome.metadata)}` }]
      : [];
    return [
      { type: "text", text: `[${entry.name || "tool"}] ${outcome.isError ? "✗ ERROR" : "✓ OK"}` },
      ...outcome.content,
      ...metadata,
    ];
  });
}

/**
 * Builds ordered model input with explicit status and lossless blocks per tool.
 * @param {Array} results - Executed results or parser errors.
 * @returns {string|Array<object>} Model input.
 */
export function toolResultsContent(results) {
  const blocks = resultBlocks(results);
  return blocks.every((block) => block.type === "text") ? blocks.map((block) => block.text).join("\n\n") : blocks;
}

/**
 * Replaces the middle of a long text, keeping both ends.
 * @param {string} text - Complete text.
 * @param {number} limit - Approximate length to keep.
 * @returns {string} Text within the limit.
 */
function shorten(text, limit) {
  if (text.length <= limit) return text;
  const half = Math.floor(limit / 2);
  return `${text.slice(0, half)}\n[... ${text.length - half * 2} characters omitted ...]\n${text.slice(-half)}`;
}

/**
 * Tells the model what an interrupted batch did, because its results were never sent.
 * Every status is kept, long texts are shortened and media is only named.
 * @param {Array} results - Executed results or parser errors, in call order.
 * @param {Array<{data?: {name: string}|null}>} pending - Calls that did not run.
 * @returns {string} Note for the conversation history.
 */
export function interruptedBatchNote(results, pending) {
  const blocks = resultBlocks(results);
  const limit = Math.max(MIN_BLOCK_CHARS, Math.floor(MAX_NOTE_CHARS / blocks.length));
  const texts = blocks.map((block) => (block.type === "text" ? shorten(block.text, limit) : `[${block.type} omitted]`));
  const names = pending.map((call) => call.data?.name ?? "invalid call").join(", ");
  return ["[The user interrupted the turn]", ...texts, names && `Not executed: ${names}.`].filter(Boolean).join("\n\n");
}
