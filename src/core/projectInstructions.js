import fs from "node:fs";
import PathValidator from "../utils/pathValidator.js";

/** Instructions for any agent, which many projects keep in their root. See https://agents.md */
export const INSTRUCTIONS_FILE = "AGENTS.md";

/** Characters that go in the system prompt, which every request carries: about 3,000 tokens. */
const MAX_CHARS = 10_000;

/**
 * Reads the instructions that a project has for any agent.
 * @param {string} [root] - Folder of the project.
 * @returns {string|null} Text, or null if there is none.
 */
export function readInstructions(root = process.cwd()) {
  try {
    // A link could lead to a private file, whose contents would reach the provider.
    const text = fs.readFileSync(new PathValidator({ root }).getSafePath(INSTRUCTIONS_FILE), "utf8");
    return text.trim() ? text : null;
  } catch {
    return null;
  }
}

/**
 * Writes the instructions for the system prompt. If they are long, the model reads the rest when it needs it.
 * @param {string} text - Contents of the file.
 * @returns {string} Section of the prompt.
 */
export function instructionsSection(text) {
  const heading =
    `## Project instructions\n` +
    `The project has these instructions for agents in ${INSTRUCTIONS_FILE}. Follow them, unless the user says otherwise.`;
  if (text.length <= MAX_CHARS) return `${heading}\n\n${text.trim()}`;
  const lines = text.slice(0, MAX_CHARS).split("\n").slice(0, -1);
  return `${heading}\n\n${lines.join("\n").trim()}\n\n[It goes on: read("${INSTRUCTIONS_FILE}", ${lines.length + 1}) shows the rest.]`;
}
