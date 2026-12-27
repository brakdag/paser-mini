import { isDeepStrictEqual } from "node:util";
import { contentBlocks, describeBlock } from "../infrastructure/contentBlocks.js";

/** Approximate size of an interrupted batch in the history: a larger one could make every later request fail. */
const MAX_NOTE_CHARS = 20_000;
const MIN_BLOCK_CHARS = 200;

/**
 * @param {string} text - Text of a block.
 * @returns {unknown} Its value if it is JSON, or the same text.
 */
function valueOf(text) {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

/**
 * Removes the structured result of an MCP server if its text says the same. The protocol asks servers to
 * send both, for older clients, and its Python SDK wraps simple values and lists as {"result": value}.
 * @param {Record<string, unknown>} metadata - Fields next to the content.
 * @param {Array<object>} blocks - Normalized content.
 * @returns {Record<string, unknown>} Metadata that adds something to the content.
 */
function withoutCopy(metadata, blocks) {
  const { structuredContent, ...others } = metadata;
  const texts = blocks.filter(({ type }) => type === "text").map(({ text }) => text);
  if (!structuredContent || !texts.length) return metadata;
  const values = texts.map(valueOf);
  const shown = [texts, values, ...texts, ...values];
  const keys = Object.keys(structuredContent);
  const candidates = [structuredContent, ...(keys.join() === "result" ? Object.values(structuredContent) : [])];
  const repeated = candidates.some((value) => shown.some((other) => isDeepStrictEqual(value, other)));
  return repeated ? others : metadata;
}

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
  const blocks = contentBlocks(payload);
  return {
    kind: "tool-result",
    isError: !success || isError === true,
    content: blocks,
    metadata: Array.isArray(content) ? structuredClone(withoutCopy(metadata, blocks)) : {},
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
 * Writes the metadata of a result for the model.
 * @param {object} outcome - Normalized result.
 * @returns {string} Text, empty if there is none.
 */
export function metadataText(outcome) {
  return Object.keys(outcome.metadata).length ? `[Tool metadata] ${JSON.stringify(outcome.metadata)}` : "";
}

/**
 * Lists the blocks of every result, each tool preceded by its status.
 * @param {Array} results - Executed results or parser errors.
 * @returns {Array<object>} Ordered blocks.
 */
function resultBlocks(results) {
  return results.flatMap((entry) => {
    if (typeof entry === "string") return contentBlocks(entry);
    if (!entry.outcome) return contentBlocks(entry.result?.mime_type ? entry.result : entry.response);
    const { outcome } = entry;
    const metadata = metadataText(outcome);
    return [
      { type: "text", text: `[${entry.name || "tool"}] ${outcome.isError ? "✗ ERROR" : "✓ OK"}` },
      ...outcome.content,
      ...(metadata ? [{ type: "text", text: metadata }] : []),
    ];
  });
}

/**
 * Builds ordered model input with explicit status and every block of each tool.
 * @param {Array} results - Executed results or parser errors.
 * @returns {string|Array<object>} Model input.
 */
export function toolResultsContent(results) {
  const blocks = resultBlocks(results);
  return blocks.every((block) => block.type === "text") ? blocks.map((block) => block.text).join("\n\n") : blocks;
}

/**
 * Replaces the middle of a long text, keeping both ends. Half a line could pass for a complete one, so it
 * cuts between lines unless they are very long.
 * @param {string} text - Complete text.
 * @param {number} limit - Approximate length to keep.
 * @returns {string} Text within the limit.
 */
export function shorten(text, limit) {
  if (text.length <= limit) return text;
  const half = Math.floor(limit / 2);
  const start = text.slice(0, half);
  const end = text.slice(-half);
  const lastBreak = start.lastIndexOf("\n");
  const firstBreak = end.indexOf("\n");
  const head = lastBreak > half / 2 ? start.slice(0, lastBreak) : start;
  const tail = firstBreak >= 0 && firstBreak < half / 2 ? end.slice(firstBreak + 1) : end;
  const omitted = text.length - head.length - tail.length;
  // A cut can also split an emoji, and half of one is not valid text.
  return `${head}\n[... ${omitted} characters omitted ...]\n${tail}`.toWellFormed();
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
