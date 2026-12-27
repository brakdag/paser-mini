import { estimateContextTokens } from "../infrastructure/contextBudget.js";

/** @import BaseAdapter from "../infrastructure/baseAdapter.js" */

const DEFAULT_CHARS_PER_TOKEN = 3.5;
const DEFAULT_OUTPUT_RESERVE = 4096;
const DEFAULT_PROTOCOL_OVERHEAD = 500;

/**
 * Describes estimated token usage relative to the context window limit.
 * @param {BaseAdapter} assistant - Active adapter.
 * @param {string} systemInstruction - System prompt.
 * @param {number} sessionLimit - Session limit, used when the adapter reports none.
 * @returns {string} Current usage, limit and percentage.
 */
export default function describeContextUsage(assistant, systemInstruction, sessionLimit) {
  const usage = assistant.getContextUsage?.();
  const count =
    usage?.input ??
    estimateContextTokens(
      assistant.getHistory?.() ?? [],
      systemInstruction || "",
      assistant.getCharsPerToken?.() ?? DEFAULT_CHARS_PER_TOKEN,
    );
  const limit = usage?.limit ?? sessionLimit;
  if (!limit) return `~${count} input tokens (local limit disabled)`;
  const reserved = (usage?.output ?? DEFAULT_OUTPUT_RESERVE) + (usage?.overhead ?? DEFAULT_PROTOCOL_OVERHEAD);
  const total = count + reserved;
  return `~${total}/${limit}(${((total / limit) * 100).toFixed(1)}%; ${reserved} reserved)`;
}
