import { test } from "node:test";
import assert from "node:assert/strict";
import ChatManager from "../src/core/chatManager.js";
import GeminiAdapter from "../src/infrastructure/gemini/adapter.js";
import stub from "./stub.js";

/**
 * Runs a session whose first request fails, and whose second one works.
 * @param {object} response - HTTP response of the failure.
 * @returns {Promise<{requests: number, errors: string[], messages: string[]}>} What the user saw.
 */
async function runAfterFailure(response) {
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
  const assistant = new GeminiAdapter({ ui: stub(ui), configManager });
  assistant.retryHandler.maxRetries = 1;
  let requests = 0;
  /** @returns {Promise<object>} One API failure, then a normal reply. */
  assistant.client.post = async () => {
    requests += 1;
    if (requests === 1) throw Object.assign(new Error("bad model."), { response });
    return { data: { candidates: [{ content: { parts: [{ text: "recovered" }] } }] } };
  };
  const manager = new ChatManager({
    assistant,
    ui: stub(ui),
    configManager,
    tools: {},
    systemInstruction: "Test",
    user: { nickname: "user" },
    model: { nickname: "bot", name: "fixture", temperature: 0.7 },
  });
  await manager.run("initial");
  return { requests, errors, messages };
}

test("an API error in the initial message keeps the session available", async () => {
  const { requests, errors, messages } = await runAfterFailure({ status: 400 });
  assert.equal(requests, 2);
  assert.deepEqual(errors, [
    "AI connection error (400): bad model. The session remains active; " +
      "change the message, or choose another model with /models.",
  ]);
  assert.ok(messages.includes("recovered"));
});

test("the user is not told to try again when the daily quota is used up", async () => {
  const violations = [{ quotaId: "GenerateRequestsPerDayPerProjectPerModel-FreeTier" }];
  const details = [{ "@type": "type.googleapis.com/google.rpc.QuotaFailure", violations }];
  const { errors, messages } = await runAfterFailure({ status: 429, data: { error: { message: "Quota", details } } });
  assert.deepEqual(errors, [
    "AI connection error (429): The daily quota of this model is used up. It resets at midnight Pacific time. " +
      "Go on with another model with /models, or with another provider with /connect. The session remains active.",
  ]);
  // Another model can answer at once.
  assert.ok(messages.includes("recovered"));
});
