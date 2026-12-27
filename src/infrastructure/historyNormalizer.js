import { contentBlocks } from "./contentBlocks.js";

/** @import {Message} from "../shared/contracts.js" */

/**
 * Shared utilities for normalizing chat history across AI adapters.
 */

/**
 * Roles that the application writes, with the one of the chat-completions protocol.
 * @type {Map<string, string>}
 */
const ROLES = new Map([
  ["user", "user"],
  ["server", "user"],
  ["assistant", "assistant"],
  ["model", "assistant"],
  ["system", "system"],
]);

/**
 * Normalizes the role of a message sender to the API-compatible role. Any nickname can be chosen, also the word of a
 * role, so the roles go first.
 * @param {string} role - The original role.
 * @param {string} userNickname - The user's nickname.
 * @param {string} agentNickname - The agent's nickname.
 * @returns {string} The normalized role.
 */
export function normalizeRole(role, userNickname, agentNickname) {
  const known = ROLES.get(role);
  if (known) return known;
  if (role === userNickname) return "user";
  return role === agentNickname ? "assistant" : role;
}

/**
 * Writes a conversation in a shape that any provider can go on with. It leaves out the system prompt, which each
 * one keeps in its own way.
 * @param {Message[]} history - Conversation, in the shape of a provider.
 * @returns {Message[]} Independent copy, whose roles are user and assistant.
 */
export function neutralConversation(history) {
  /**
   * @param {unknown} parts - Blocks of Gemini. It keeps the original ones next to them, unless they are only text.
   * @returns {string} Their text.
   */
  const textOf = (parts) =>
    /** @type {Array<{text?: string}>} */ (parts ?? []).map(({ text }) => text ?? "").join("\n");
  return history
    .filter(({ role }) => !["system", "developer"].includes(role))
    .map(({ role, content, parts, sourceContent, timestamp, contextTurn }) => {
      const original = content ?? sourceContent ?? textOf(parts);
      return {
        role: role === "model" ? "assistant" : role,
        content: typeof original === "string" ? original : structuredClone(original),
        timestamp,
        contextTurn,
      };
    });
}

/**
 * Joins consecutive messages of one role, such as a command output and the question about it.
 * Some models only accept alternating roles and would reject every later request.
 * @param {Array<{role: string, content: string|Array<object>}>} messages - Wire messages.
 * @returns {Array<{role: string, content: string|Array<object>}>} Messages with alternating roles.
 */
export function joinConsecutiveRoles(messages) {
  /**
   * @param {string|object[]} content - Wire content.
   * @returns {Array<object>} The same content as parts.
   */
  const parts = (content) => (typeof content === "string" ? [{ type: "text", text: content }] : content);
  /** @type {Array<{role: string, content: string|object[]}>} */
  const alternating = [];
  return messages.reduce((joined, { role, content }) => {
    const previous = joined.at(-1);
    if (previous?.role !== role) joined.push({ role, content });
    else if (typeof previous.content === "string" && typeof content === "string") previous.content += `\n\n${content}`;
    else previous.content = [...parts(previous.content), ...parts(content)];
    return joined;
  }, alternating);
}

/**
 * Normalizes message content for the API, handling objects, arrays, and thought filtering.
 * @param {string|object} content - The raw content.
 * @param {string} apiRole - The normalized API role.
 * @param {boolean} [preserveLeadingWhitespace] - Preserve code indentation in immersed IRC replies.
 * @returns {string|object} The normalized content.
 */
export function normalizeContent(content, apiRole, preserveLeadingWhitespace = false) {
  let finalContent = content;
  const image = Object(content);

  if (image.mime_type && image.data) {
    finalContent = [
      { type: "text", text: `Image resolution: ${image.resolution || "unknown"}` },
      { type: "image_url", image_url: { url: `data:${image.mime_type};base64,${image.data}` } },
    ];
  } else if (Array.isArray(content)) {
    finalContent = contentBlocks(content).map((block) =>
      block.type === "text" && apiRole === "assistant"
        ? { ...block, text: (block.text ?? "").replace(/<thought>[\s\S]*?<\/thought>/gi, "").trim() }
        : block,
    );
  }

  if (typeof finalContent === "string" && apiRole === "assistant") {
    const cleaned = finalContent.replace(/<thought>[\s\S]*?<\/thought>/gi, "");
    finalContent = preserveLeadingWhitespace ? cleaned.trimEnd() : cleaned.trim();
  }

  return finalContent;
}
