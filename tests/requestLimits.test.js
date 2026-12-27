import { test } from "node:test";
import assert from "node:assert/strict";
import axios from "axios";
import ConfigCommands from "../src/core/commandHandlers/config.js";
import ProviderManager from "../src/infrastructure/providerManager.js";
import { runCancellable } from "../src/shared/cancellation.js";
import stub from "./stub.js";

/**
 * @param {string} providerId - Provider.
 * @param {object} [settings] - Configuration.
 * @returns {Promise<object>} Real adapter.
 */
function create(providerId, settings = {}) {
  const values = { model_name: "fixture", compatible_base_url: "http://localhost:9999/v1", ...settings };
  const configManager = {
    get(key, fallback = null) {
      return values[key] ?? fallback;
    },
  };
  return new ProviderManager().createAdapter({ providerId, ui: stub({}), configManager });
}

/** @type {Array<[string, string, object, number, string]>} */
const limits = [
  ["a provider", "GROQ", {}, 15, "15 (default)"],
  ["a provider, chosen with /rpm", "GROQ", { rpm_limit: 30 }, 30, "30"],
  ["a wrong value", "GROQ", { rpm_limit: "none" }, 1, "1"],
  ["a server of this computer", "COMPATIBLE", {}, Infinity, "None (own server)"],
  [
    "a server of this network",
    "COMPATIBLE",
    { compatible_base_url: "http://192.168.0.5:8080/v1" },
    Infinity,
    "None (own server)",
  ],
  [
    "another address of this computer",
    "COMPATIBLE",
    { compatible_base_url: "http://[::1]:8080" },
    Infinity,
    "None (own server)",
  ],
  ["a server of this computer, with /rpm", "COMPATIBLE", { rpm_limit: 5 }, 5, "5"],
  ["a server on the Internet", "COMPATIBLE", { compatible_base_url: "https://api.example.com/v1" }, 15, "15 (default)"],
  ["an address on the Internet", "COMPATIBLE", { compatible_base_url: "http://8.8.8.8/v1" }, 15, "15 (default)"],
  [
    "a name that only looks private",
    "COMPATIBLE",
    { compatible_base_url: "https://10.example.com/v1" },
    15,
    "15 (default)",
  ],
];
limits.forEach(([label, provider, settings, expected, shown]) => {
  test(`the limit of requests of ${label} is ${expected}, and /config shows it`, async () => {
    const assistant = await create(provider, settings);
    assert.equal(assistant.getRpmLimit(), expected);
    const panels = [];
    const chatManager = {
      assistant,
      configManager: assistant.configManager,
      model: {},
      ui: {},
      getTokenCount() {
        return "";
      },
    };
    const ui = {
      displayInfoPanel(_title, rows) {
        panels.push(rows);
      },
    };
    await ConfigCommands.handleConfig(stub(chatManager), stub(ui));
    assert.equal(Object.fromEntries(panels[0])["RPM Limit"], shown);
  });
});

test("an own server does not wait between requests, and a provider does", async () => {
  const own = await create("COMPATIBLE");
  const started = performance.now();
  await own._applyRateLimit();
  await own._applyRateLimit();
  assert.ok(performance.now() - started < 1000);
  const provider = await create("GROQ", { rpm_limit: 600 });
  await provider._applyRateLimit();
  const waiting = performance.now();
  await provider._applyRateLimit();
  assert.ok(performance.now() - waiting >= 90);
});

test("no list of models can wait as long as a response", async (t) => {
  const previous = axios.defaults.adapter;
  t.after(() => {
    axios.defaults.adapter = previous;
  });
  const requests = [];
  /**
   * @param {object} config - Request.
   * @returns {Promise<never>} The catalog is not available.
   */
  axios.defaults.adapter = async (config) => {
    requests.push(config);
    throw Object.assign(new Error("timeout"), { code: "ECONNABORTED", config });
  };
  // A custom endpoint has no catalog.
  const providers = new ProviderManager().getProviders().filter(({ id }) => id !== "COMPATIBLE");
  await Promise.all(providers.map(async ({ id }) => (await create(id)).getAvailableModels()));
  assert.equal(requests.length, providers.length);
  requests.forEach(({ timeout, baseURL, url }) => assert.equal(timeout, 15000, `${baseURL ?? ""}${url}`));
});

["GEMINI", "COHERE"].forEach((id) => {
  test(`${id} lists the models of its own catalog, without notices`, async (t) => {
    const adapter = await create(id);
    const infos = [];
    adapter.ui.displayInfo = (text) => infos.push(text);
    t.mock.method(adapter.client, "get", async () => ({ data: { models: [{ name: "second" }, { name: "first" }] } }));
    assert.deepEqual(await adapter.getAvailableModels(), ["second", "first"]);
    assert.deepEqual(infos, []);
  });
});

test("an interruption stops the request for a list of models, and the check of one", async (t) => {
  const previous = axios.defaults.adapter;
  t.after(() => {
    axios.defaults.adapter = previous;
  });
  /**
   * @param {import("axios").InternalAxiosRequestConfig} config - Request.
   * @returns {Promise<never>} It only ends when it is cancelled.
   */
  axios.defaults.adapter = ({ signal }) =>
    new Promise((_, reject) => {
      signal?.addEventListener?.("abort", () => reject(new Error("canceled")), { once: true });
    });
  const providers = new ProviderManager().getProviders().filter(({ id }) => id !== "COMPATIBLE");
  const outcomes = providers.flatMap(({ id }) =>
    ["getAvailableModels", "checkAvailability"].map(async (method) => {
      const adapter = await create(id);
      const controller = new AbortController();
      setTimeout(() => controller.abort(new Error("interrupted")), 50);
      const { message } = Object(
        await runCancellable(() => adapter[method]("model"), controller.signal, 1000).catch((error) => error),
      );
      return [`${id} ${method}`, message];
    }),
  );
  const results = await Promise.all(outcomes);
  assert.deepEqual(
    results,
    results.map(([name]) => [name, "interrupted"]),
  );
  assert.equal(results.length, providers.length * 2);
});
