/**
 * Output limit for each thinking level: room for a long response plus the thoughts of that level.
 * Gemini counts thoughts against the limit. High thinking can loop until 96% of any limit, even to choose
 * a simple tool call, so its limit is also the brake: a higher one wastes tokens and a lower one cuts responses.
 * @type {Map<string, number>}
 */
const OUTPUT_LIMITS = new Map([
  ["minimal", 17408],
  ["low", 20480],
  ["medium", 32768],
  ["high", 32768],
]);

/**
 * @param {string} level - Known thinking level.
 * @returns {number} Its output limit.
 */
export default function outputLimitOf(level) {
  return /** @type {number} */ (OUTPUT_LIMITS.get(level));
}
