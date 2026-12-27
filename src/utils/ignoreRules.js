import path from "node:path";
import ignore from "ignore";

/**
 * Rules of one directory.
 * @typedef {{directory: string, matcher: import("ignore").Ignore}} IgnoreLayer
 */

/**
 * Prepares the rules of a .gitignore, which are relative to its directory.
 * @param {string} directory - Absolute directory that holds the file.
 * @param {string} content - Contents of the file.
 * @returns {IgnoreLayer} Rules of one directory.
 */
export function ignoreLayer(directory, content) {
  return { directory, matcher: ignore({ ignorecase: false }).add(content) };
}

/**
 * Applies ancestor rules followed by more specific rules and negations.
 * @param {string} fullPath - Candidate absolute path.
 * @param {boolean} directory - Whether it is a directory.
 * @param {IgnoreLayer[]} layers - Rules from the root downwards.
 * @returns {boolean} Whether to leave it out.
 */
export function isIgnored(fullPath, directory, layers) {
  return layers.reduce((ignored, layer) => {
    const relative = path.relative(layer.directory, fullPath);
    const result = layer.matcher.test(`${relative}${directory ? "/" : ""}`);
    if (result.ignored) return true;
    return result.unignored ? false : ignored;
  }, false);
}
