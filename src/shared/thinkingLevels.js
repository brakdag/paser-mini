/** Values of the thinking_level setting; each provider maps them to its own parameters. */
export const THINKING_LEVELS = ["minimal", "low", "medium", "high"];

const DEFAULT_THINKING_LEVEL = "medium";

/**
 * Reads the configured thinking level.
 * @param {{get: (key: string, fallback: unknown) => unknown}} configManager - The configuration manager.
 * @returns {string} A known level; an unknown value uses the default.
 */
export function thinkingLevel(configManager) {
  const configured = configManager.get("thinking_level", DEFAULT_THINKING_LEVEL);
  return THINKING_LEVELS.find((level) => level === configured) ?? DEFAULT_THINKING_LEVEL;
}
