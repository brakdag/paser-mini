import { contentBlocks } from "./contentBlocks.js";
/**
 * Shared utilities for normalizing chat history across AI adapters.
 */

/**
 * Normalizes the role of a message sender to the API-compatible role.
 * @param {string} role - The original role.
 * @param {string} userNickname - The user's nickname.
 * @param {string} agentNickname - The agent's nickname.
 * @returns {string} The normalized role.
 */
export function normalizeRole(role, userNickname, agentNickname) {
  if (role === userNickname) return "user";
  if (role === agentNickname || role === "model") return "assistant";
  if (role === "server") return "user";
  return role;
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
