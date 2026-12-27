import { test } from "node:test";
import assert from "node:assert/strict";
import AICommands from "../src/core/commandHandlers/ai.js";
import ProviderManager from "../src/infrastructure/providerManager.js";
import stub from "./stub.js";

const providers = new ProviderManager().getProviders();

/** @type {Array<[string, string|undefined]>} What the user types after /connect, and the provider. */
const choices = [
  ["groq", "GROQ"],
  ["Z.AI", "ZAI"],
  ["zai", "ZAI"],
  ["cerebras.ai", "CEREBRAS"],
  ["hugging face", "HUGGINGFACE"],
  ["open", "OPENROUTER"],
  ["compatible", "COMPATIBLE"],
  ["0", providers[0].id],
  [String(providers.length - 1), providers.at(-1).id],
  [String(providers.length), undefined],
  // These ones used to connect to the first provider that had something in common.
  [".", undefined],
  ["¿?", undefined],
  ["c", undefined],
  ["a", undefined],
  ["another", undefined],
];
choices.forEach(([text, expected]) => {
  test(`/connect ${text} chooses ${expected ?? "nothing"}`, async () => {
    const connected = [];
    const errors = [];
    const chatManager = {
      providerManager: new ProviderManager(),
      model: { temperature: 0.5 },
      configManager: {
        get(_key, fallback) {
          return fallback;
        },
      },
      saveConfig() {},
      async switchProvider({ providerId }) {
        connected.push(providerId);
      },
    };
    const ui = {
      displayInfo() {},
      displayError(message) {
        errors.push(message);
      },
    };
    await AICommands.handleConnect(stub(chatManager), stub(ui), text);
    assert.deepEqual(connected, expected ? [expected] : []);
    assert.deepEqual(errors, expected ? [] : [`Unknown provider: ${text}`]);
  });
});
