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
 * Builds the thinking level and the output limit that goes with it.
 * @param {string} level - The thinking level.
 * @param {number|null} configuredLimit - The max_tokens setting, which replaces the automatic limit.
 * @returns {{thinkingConfig: {thinkingLevel: string}, maxOutputTokens: number|undefined}} Generation settings.
 */
export default function thinkingSettings(level, configuredLimit) {
  return { thinkingConfig: { thinkingLevel: level }, maxOutputTokens: configuredLimit ?? OUTPUT_LIMITS.get(level) };
}
