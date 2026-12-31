import { test } from "node:test";
import assert from "node:assert/strict";
import ConfigCommands from "../src/core/commandHandlers/config.js";
import SystemCommands from "../src/core/commandHandlers/system.js";
import ProviderManager from "../src/infrastructure/providerManager.js";
import stub from "./stub.js";

const SUPER = "nvidia/nemotron-3.5-super-vl-120b-a12b";

/**
 * @param {import("node:test").TestContext} t - Test context.
 * @param {string} providerId
 * @param {object} [settings] - Configuration.
 * @returns {Promise<object>} Session with a real adapter, and what it shows, saves and sends.
 */
async function session(t, providerId, settings = {}) {
  const values = {
    model_name: "fixture",
    compatible_base_url: "http://localhost:9999/v1",
    rpm_limit: 1e8,
    ...settings,
  };
  const [infos, errors, panels, payloads] = [[], [], [], []];
  const configManager = {
    // As the real one, a saved null is a value.
    get: (key, fallback = null) => (key in values ? values[key] : fallback),
  };
  const ui = stub({
    displayInfo: (text) => infos.push(text),
    displayError: (text) => errors.push(text),
    displayInfoPanel: (_title, rows) => panels.push(Object.fromEntries(rows)),
  });
  const assistant = await new ProviderManager().createAdapter({ providerId, ui: stub({}), configManager });
  if (settings.model_name) assistant.currentModel = settings.model_name;
  const data = {
    choices: [{ message: { content: "ok" }, finish_reason: "stop" }],
    candidates: [{ content: { parts: [{ text: "ok" }] } }],
    message: { content: [{ text: "ok" }] },
  };
  t.mock.method(assistant.client, "post", async (_url, payload) => {
    payloads.push(payload);
    return { data };
  });
  const chat = stub({
    assistant,
    configManager,
    model: { temperature: 1 },
    getTokenCount: () => "",
    saveConfig: (key, value) => Object.assign(values, { [key]: value }),
    setContextWindowLimit: (limit) => Object.assign(values, { context_window_limit: limit }),
  });
  return {
    values,
    infos,
    errors,
    /**
     * @param {string} input - Argument of the command.
     * @returns {Promise<void>} When it ends.
     */
    budget: (input) => SystemCommands.handleBudget(chat, ui, input),
    /**
     * @param {string} input - Argument of the command.
     * @returns {Promise<void>} When it ends.
     */
    trunc: (input) => SystemCommands.handleTrunc(chat, ui, input),
    /** @returns {Promise<string>} What /config shows. */
    async shown() {
      await ConfigCommands.handleConfig(chat, ui);
      return panels.at(-1)["Output Budget"];
    },
    /** @returns {Promise<number>} Output limit that the provider receives. */
    async sent() {
      await assistant.sendMessage("question");
      return payloads.at(-1).max_tokens ?? payloads.at(-1).generationConfig.maxOutputTokens;
    },
  };
}

new ProviderManager().getProviders().forEach(({ id }) => {
  test(`${id}: /budget changes the next request, /budget 0 goes back, and /config shows what is sent`, async (t) => {
    const h = await session(t, id);
    const usual = await h.sent();
    assert.equal(await h.shown(), `${usual} tokens (default)`);
    await h.budget("5000");
    assert.equal(h.values.max_tokens, 5000);
    assert.equal(await h.sent(), 5000);
    assert.equal(await h.shown(), "5000 tokens");
    await h.budget(" 0 ");
    assert.equal(await h.sent(), usual);
    assert.equal(await h.shown(), `${usual} tokens (default)`);
    assert.deepEqual(h.errors, []);
  });
});

test("/budget alone shows the current one and changes nothing", async (t) => {
  const h = await session(t, "NVIDIA", { model_name: SUPER });
  const before = { ...h.values };
  await h.budget("");
  assert.deepEqual(h.values, before);
  assert.match(h.infos[0], /^Output budget: 32768 tokens \(default\), to think and answer\./);
});

["-1", "1.5", "many", "5000 6000", "1e4", "99999999999999999999"].forEach((input) => {
  test(`/budget rejects ${input}`, async (t) => {
    const h = await session(t, "GROQ");
    await h.budget(input);
    assert.equal("max_tokens" in h.values, false);
    assert.deepEqual(h.errors, ["Usage: /budget [tokens] (0 uses the one of each model)"]);
  });
});

test("/budget and /trunc say how much is left when the answer takes more than a half", async (t) => {
  const h = await session(t, "NVIDIA", { model_name: SUPER, context_window_limit: 60000 });
  const notices = () => h.infos.filter((text) => text.includes("are left"));
  await h.budget("15000");
  assert.deepEqual(notices(), []);
  await h.budget("0");
  assert.match(notices()[0], /^The output budget takes 32768 of the 60000 tokens of \/trunc: ~26732 are left /);
  await h.trunc("25000");
  assert.match(notices()[1], /^The output budget takes 32768 of the 25000 tokens of \/trunc: ~0 are left /);
  await h.trunc("0");
  assert.equal(notices().length, 2);
});
