/** @import {Message} from "../shared/contracts.js" */

/** Estimated tokens of an image or another file, whose size says nothing about them. */
const MEDIA_TOKENS = 2048;

/** Estimated tokens of what each provider adds to a request. */
export const PROTOCOL_TOKENS = 500;

/**
 * Normalizes provider message shapes without flattening content blocks.
 * @param {Message} message - Raw or formatted message.
 * @returns {Message} Common budget representation.
 */
export function normalizeBudgetMessage(message) {
  const role = message.role === "model" ? "assistant" : message.role;
  return {
    role,
    content: message.content ?? message.parts ?? message.text ?? "",
    ...(message.tool_calls ? { tool_calls: message.tool_calls } : {}),
    ...(message.tool_call_id ? { tool_call_id: message.tool_call_id } : {}),
  };
}

/**
 * Counts media blocks for an explicit additional heuristic charge.
 * @param {unknown} value - Content tree.
 * @returns {number} Number of media blocks.
 */
function mediaCount(value) {
  if (!value || typeof value !== "object") return 0;
  if (Array.isArray(value)) return value.reduce((sum, item) => sum + mediaCount(item), 0);
  if (
    "inline_data" in value ||
    "inlineData" in value ||
    "image_url" in value ||
    ("type" in value && ["image", "audio", "video", "document", "input_audio"].includes(String(value.type)))
  )
    return 1;
  return Object.values(value).reduce((sum, item) => sum + mediaCount(item), 0);
}

/**
 * Leaves the files in base64 out of a serialized size.
 * @param {string} key - Field.
 * @param {unknown} value - Its value.
 * @returns {unknown} The same value, or an empty text if it is a file.
 */
function withoutFiles(key, value) {
  const isFile = ["data", "blob"].includes(key) || (key === "url" && String(value).startsWith("data:"));
  return isFile && typeof value === "string" ? "" : value;
}

/**
 * @param {object} content - Part of a request.
 * @param {number} charsPerToken - Positive heuristic ratio.
 * @returns {number} Estimated tokens, without rounding.
 */
const tokensOf = (content, charsPerToken) =>
  JSON.stringify(content, withoutFiles).length / charsPerToken + mediaCount(content) * MEDIA_TOKENS;

/**
 * @param {Message} message - Message in any supported provider shape.
 * @param {number} charsPerToken - Positive heuristic ratio.
 * @returns {number} Estimated tokens that it adds to a request, without rounding.
 */
export const messageTokens = (message, charsPerToken) => tokensOf(normalizeBudgetMessage(message), charsPerToken);

/**
 * Estimates serialized content, framing and media; never claims tokenizer accuracy.
 * @param {Message[]} messages - Messages in any supported provider shape.
 * @param {string|null|undefined} systemInstruction - Separate system text, if not in messages.
 * @param {number} charsPerToken - Positive heuristic ratio.
 * @param {object} [extra] - Additional payload fields, including tool schemas.
 * @returns {number} Estimated input tokens.
 */
export function estimateContextTokens(messages, systemInstruction, charsPerToken, extra = {}) {
  const normalized = messages.map(normalizeBudgetMessage);
  const system = normalized.some((message) => message.role === "system" && message.content === systemInstruction)
    ? ""
    : systemInstruction || "";
  return Math.ceil(tokensOf({ messages: normalized, ...(system ? { system } : {}), ...extra }, charsPerToken));
}

/**
 * Validates the local budget and generation allowance without permissive parseInt.
 * @param {unknown} limit - Local context setting; zero disables trimming.
 * @param {unknown} output - Requested generation allowance.
 * @param {number} charsPerToken - Heuristic ratio.
 * @returns {{limit: number, output: number, charsPerToken: number}} Valid policy.
 */
export function contextSettings(limit, output, charsPerToken) {
  const parsedLimit = Number(limit);
  const parsedOutput = Number(output);
  if (
    [limit, output].some(
      (value) => typeof value !== "number" && !(typeof value === "string" && /^\d+$/u.test(value.trim())),
    ) ||
    !Number.isSafeInteger(parsedLimit) ||
    parsedLimit < 0 ||
    !Number.isSafeInteger(parsedOutput) ||
    parsedOutput < 1 ||
    !Number.isFinite(charsPerToken) ||
    charsPerToken <= 0
  ) {
    throw new Error(
      "CONTEXT_CONFIG: expected a nonnegative integer limit, positive integer output reserve and positive token ratio",
    );
  }
  return { limit: parsedLimit, output: parsedOutput, charsPerToken };
}
