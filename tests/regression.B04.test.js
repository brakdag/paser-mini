import { test } from "node:test";
import assert from "node:assert/strict";
import ChatManager from "../src/core/chatManager.js";
import GeminiAdapter from "../src/infrastructure/gemini/adapter.js";

test("B04 an API error in the initial message keeps the session available", async () => {
  const errors = [];
  const messages = [];
  const inputs = ["next", null];
  const configManager = {
    get(key, fallback) {
      return key === "rpm_limit" ? 60000000 : fallback;
    },
    save() {},
    setTemporary() {},
  };
  const ui = {
    inputQueue: [],
    setBashEnabled() {},
    setCommandHandler() {},
    setRenderingMode() {},
    setIdentities(_user, model) {
      this.model = model;
    },
    displayChatMessage(_nick, text) {
      messages.push(text);
    },
    displayError(text) {
      errors.push(text);
    },
    displayInfo() {},
    initInput() {},
    close() {},
    requestInput() {
      return inputs.shift();
    },
    getLogOpenedString() {
      return "log";
    },
  };
  const assistant = new GeminiAdapter({ ui, configManager });
  assistant.retryHandler.maxRetries = 1;
  let requests = 0;
  /** @returns {Promise<object>} One API failure, then a normal reply. */
  assistant.client.post = async () => {
    requests += 1;
    if (requests === 1) throw Object.assign(new Error("bad model"), { response: { status: 400 } });
    return { data: { candidates: [{ content: { parts: [{ text: "recovered" }] } }] } };
  };
  const manager = new ChatManager({
    assistant,
    ui,
    configManager,
    tools: {},
    systemInstruction: "Test",
    user: { nickname: "user" },
    model: { nickname: "bot", name: "fixture", temperature: 0.7 },
  });
  await manager.run("initial");
  assert.equal(requests, 2);
  assert.match(errors[0], /AI connection error \(400\): bad model/);
  assert.ok(messages.includes("recovered"));
});
