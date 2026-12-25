export const DEFAULT_THINKING_LEVEL = "medium";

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

export const THINKING_LEVELS = [...OUTPUT_LIMITS.keys()];

/**
 * Builds the thinking level and the output limit that goes with it.
 * @param {unknown} configuredLevel - The thinking_level setting; an unknown value uses the default.
 * @param {number|null} configuredLimit - The max_tokens setting, which replaces the automatic limit.
 * @returns {{thinkingConfig: {thinkingLevel: string}, maxOutputTokens: number}} Generation settings.
 */
export function thinkingSettings(configuredLevel, configuredLimit) {
  const thinkingLevel = THINKING_LEVELS.find((level) => level === configuredLevel) ?? DEFAULT_THINKING_LEVEL;
  const maxOutputTokens = configuredLimit ?? OUTPUT_LIMITS.get(thinkingLevel);
  return { thinkingConfig: { thinkingLevel }, maxOutputTokens };
}
