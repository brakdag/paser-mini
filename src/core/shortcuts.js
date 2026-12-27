import { readFile } from "node:fs/promises";
import path from "node:path";
import { RESERVED_NAMES } from "./commandRegistry.js";

const NAME_PATTERN = /^[a-z][a-z0-9_-]*$/;

/**
 * Reads and validates the personal shortcuts file of the working project.
 * @returns {Promise<Record<string, string>|null>} The validated shortcut map, or null when the file does not exist.
 * @throws {Error} When the file cannot be read, is not a JSON object or contains an invalid entry.
 */
async function readShortcuts() {
  let text;
  try {
    text = await readFile(path.join(process.cwd(), ".paser-mini", "config", "shortcuts.json"), "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
  const shortcuts = JSON.parse(text);
  if (!shortcuts || typeof shortcuts !== "object" || Array.isArray(shortcuts)) {
    throw new Error("Expected a JSON object");
  }
  Object.entries(shortcuts).forEach(([name, value]) => {
    if (!NAME_PATTERN.test(name) || RESERVED_NAMES.has(`/${name}`) || typeof value !== "string") {
      throw new Error(`Invalid or reserved shortcut: ${name}`);
    }
  });
  return shortcuts;
}

/**
 * Expands a personal shortcut typed as a slash command. Arguments follow the instruction after a newline.
 * @param {string} userInput - The raw input line, before trimming.
 * @returns {Promise<string|undefined>} The text to send, or undefined when no shortcut matches.
 * @throws {Error} When the shortcuts file is unreadable or invalid.
 */
async function expandShortcut(userInput) {
  const shortcuts = await readShortcuts();
  const match = /^\/(\S+)(?:[ \t]|\r?\n)?([\s\S]*)$/.exec(userInput.trimStart());
  if (!shortcuts || !match) return undefined;
  const name = match[1].toLowerCase();
  if (!Object.hasOwn(shortcuts, name)) return undefined;
  return shortcuts[name] + (match[2] ? `\n${match[2]}` : "");
}

export default expandShortcut;
