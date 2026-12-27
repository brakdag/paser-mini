import { test } from "node:test";
import assert from "node:assert/strict";
import ChatManager from "../src/core/chatManager.js";
import PasteCommands from "../src/core/commandHandlers/paste.js";
import GeminiAdapter from "../src/infrastructure/gemini/adapter.js";
import stub from "./stub.js";

/**
 * Creates a test harness for the chat manager and assistant.
 * @param {object} t - Test context.
 * @returns {object} Test harness utilities.
 */
function harness(t) {
  const errors = [];
  const messages = [];
  const payloads = [];
  const answers = [];
  const configManager = {
    get(key, fallback) {
      return key === "rpm_limit" ? 60000000 : fallback;
    },
    save() {},
    setTemporary() {},
  };
  const ui = {
    setBashEnabled() {},
    setCommandHandler() {},
    setRenderingMode() {},
    setIdentities(_user, model) {
      this.model = model;
    },
    displayError(message) {
      errors.push(message);
    },
    displayInfo() {},
    displayChatMessage(nick, message) {
      messages.push({ nick, message });
    },
  };
  const assistant = new GeminiAdapter({ ui: stub(ui), configManager });
  t.mock.method(assistant.client, "post", async (_url, payload) => {
    payloads.push(structuredClone(payload));
    const answer = answers.shift();
    assert.equal(typeof answer, "string", "Every request needs an explicit offline response");
    return { data: { candidates: [{ content: { parts: [{ text: answer }] } }] } };
  });
  const manager = new ChatManager({
    assistant,
    ui: stub(ui),
    configManager,
    tools: {},
    systemInstruction: "Test system",
    user: { nickname: "user" },
    model: { nickname: "agent", name: "test-model", temperature: 0.7 },
  });
  assistant.startChat(manager.model.name, manager.systemInstruction);
  return { manager, errors, messages, payloads, answers };
}

test("/paste reads clipboard and sends it as a user turn", async (t) => {
  const h = harness(t);
  h.answers.push("Acknowledged");
  /**
   * Simulates clipboard command execution returning text.
   * @returns {Promise<{stdout: string}>} Simulated command output.
   */
  const fakeExecutor = async () => ({ stdout: "Hello from clipboard" });

  await PasteCommands.handlePaste(h.manager, h.manager.ui, fakeExecutor);

  assert.equal(h.messages.length, 2);
  assert.equal(h.messages[0].message, "Hello from clipboard");
  assert.equal(h.payloads.length, 1);
  assert.match(JSON.stringify(h.payloads[0]), /Hello from clipboard/);
});

test("/paste handles empty clipboard gracefully", async (t) => {
  const h = harness(t);
  /**
   * Simulates clipboard command execution returning empty text.
   * @returns {Promise<{stdout: string}>} Simulated command output.
   */
  const fakeExecutor = async () => ({ stdout: "   " });

  await PasteCommands.handlePaste(h.manager, h.manager.ui, fakeExecutor);

  assert.equal(h.errors.length, 1);
  assert.match(h.errors[0], /Clipboard is empty/);
  assert.equal(h.payloads.length, 0);
});

test("/paste handles clipboard execution errors gracefully", async (t) => {
  const h = harness(t);
  /**
   * Simulates clipboard command execution failing.
   * @returns {Promise<never>} Simulated command failure.
   */
  const fakeExecutor = async () => {
    throw new Error("xclip not found");
  };

  await PasteCommands.handlePaste(h.manager, h.manager.ui, fakeExecutor);

  assert.equal(h.errors.length, 1);
  assert.match(h.errors[0], /Error reading clipboard: xclip not found/);
  assert.equal(h.payloads.length, 0);
});

test("/paste keeps indentation and leaves turn errors to the chat loop", async () => {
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
  await PasteCommands.handlePaste(stub(manager), stub(ui), clipboard);
  assert.ok(turns[0].includes("<clipboard>\n    indented\n  code\n"));

  /** @returns {Promise<never>} Provider failure. */
  manager.processTurn = async () => {
    throw Object.assign(new Error("quota"), { name: "APIError" });
  };
  await assert.rejects(PasteCommands.handlePaste(stub(manager), stub(ui), clipboard), {
    name: "APIError",
    message: "quota",
  });
  assert.deepEqual(errors, []);
});
