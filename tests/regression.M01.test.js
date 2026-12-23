import { test } from "node:test";
import assert from "node:assert/strict";
import PasteCommands from "../src/core/commandHandlers/paste.js";

test("M01 /paste keeps indentation and leaves turn errors to the chat loop", async () => {
  const errors = [];
  const turns = [];
  const ui = {
    displayError(text) {
      errors.push(text);
    },
    displayChatMessage() {},
  };
  /** @returns {Promise<{stdout: string}>} Clipboard fixture. */
  const clipboard = async () => ({ stdout: "    indented\n  code\n" });
  const manager = {
    user: { nickname: "user" },
    async processTurn(text) {
      turns.push(text);
    },
  };
  await PasteCommands.handlePaste(manager, ui, clipboard);
  assert.ok(turns[0].includes("<clipboard>\n    indented\n  code\n"));

  /** @returns {Promise<never>} Provider failure. */
  manager.processTurn = async () => {
    throw Object.assign(new Error("quota"), { name: "APIError" });
  };
  await assert.rejects(PasteCommands.handlePaste(manager, ui, clipboard), { name: "APIError", message: "quota" });
  assert.deepEqual(errors, []);
});
