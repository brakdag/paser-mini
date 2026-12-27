import { test } from "node:test";
import assert from "node:assert/strict";
import createSession from "../src/core/sessionFactory.js";
import ProviderManager from "../src/infrastructure/providerManager.js";
import { SystemTools } from "../src/tools/systemTools.js";
import stub from "./stub.js";

const EXPECTED = {
  GEMINI: "GEMINI_API_KEY or GOOGLE_API_KEY",
  CLOUDFLARE: "CLOUDFLARE_API_KEY, CLOUDFLARE_ACCOUNT_ID",
};

/**
 * Lists the environment variables a provider reads, so tests can remove them.
 * @param {string} id - Provider identifier.
 * @returns {string[]} Variable names.
 */
function variablesFor(id) {
  return EXPECTED[id] ? EXPECTED[id].split(/, | or /) : [`${id}_API_KEY`];
}

/**
 * Removes variables for the duration of a test and restores them afterwards.
 * @param {import("node:test").TestContext} t - Test context.
 * @param {string[]} names - Variables to delete.
 */
function withoutEnv(t, names) {
  names.forEach((name) => {
    const previous = process.env[name];
    // Already removed by this test: a second hook would delete the restored value.
    if (previous === undefined) return;
    t.after(() => {
      process.env[name] = previous;
    });
    delete process.env[name];
  });
}

/**
 * Creates a ui and configuration pair for direct adapter construction.
 * @param {object} [values] - Configuration overrides.
 * @returns {{ui: object, configManager: object, info: string[], errors: string[]}} Fixtures.
 */
function adapterFixture(values = {}) {
  const info = [];
  const errors = [];
  const ui = {
    displayInfo(message) {
      info.push(message);
    },
    displayError(message) {
      errors.push(message);
    },
  };
  const configManager = {
    get(key, fallback) {
      return key in values ? values[key] : fallback;
    },
    save() {},
  };
  return { ui, configManager, info, errors };
}

/**
 * Counts every transport call made through an adapter's HTTP client.
 * @param {object} adapter - Adapter under test.
 * @returns {() => number} Reader for the number of dispatched requests.
 */
function countRequests(adapter) {
  let count = 0;
  const { client } = adapter;
  ["get", "post", "put", "request"].forEach((method) => {
    if (typeof client?.[method] === "function") {
      /**
       * Records a dispatch attempt and fails it.
       * @throws {Error} Always, because no request may be sent.
       */
      client[method] = async () => {
        count += 1;
        throw new Error("request must not be dispatched");
      };
    }
  });
  return () => count;
}

const providers = new ProviderManager().getProviders().filter(({ id }) => id !== "COMPATIBLE");

providers.forEach(({ id, defaultModel }) => {
  /**
   * Checks one provider with its credentials removed.
   * @param {import("node:test").TestContext} t - Test context.
   */
  test(`${id}: missing credentials fail locally before any request`, async (t) => {
    withoutEnv(t, variablesFor(id));
    const fixture = adapterFixture();
    const adapter = await new ProviderManager().createAdapter({ providerId: id, ...fixture });
    assert.doesNotThrow(() => adapter.startChat(adapter.currentModel, "System"));
    const requests = countRequests(adapter);
    const history = structuredClone(adapter.getHistory());

    const error = await adapter.sendMessage("hello").catch((failure) => failure);
    assert.equal(error.name, "MissingCredentialError");
    assert.equal(
      error.message,
      `Missing credentials: ${EXPECTED[id] ?? `${id}_API_KEY`}. Set it in the environment or in .env and restart.`,
    );
    assert.equal(requests(), 0);
    assert.deepEqual(adapter.getHistory(), history);
  });

  /**
   * Checks availability and model listing with credentials removed.
   * @param {import("node:test").TestContext} t - Test context.
   */
  test(`${id}: availability checks and model listing do not reach the provider`, async (t) => {
    withoutEnv(t, variablesFor(id));
    const fixture = adapterFixture();
    const adapter = await new ProviderManager().createAdapter({ providerId: id, ...fixture });
    const requests = countRequests(adapter);

    await assert.rejects(adapter.checkAvailability(adapter.currentModel), { name: "MissingCredentialError" });
    const models = await adapter.getAvailableModels();
    assert.ok(Array.isArray(models));
    assert.equal(requests(), 0);
    // Nvidia offers no list. The others start with the default, so that both change together.
    if (id !== "NVIDIA") assert.equal(models[0].replace(/^models\//, ""), defaultModel);
    assert.equal(new Set(models).size, models.length);
    // The user has to know that this list is not the one of the provider.
    const known = models.length ? " Showing the ones that Paser Mini knows\\." : "";
    assert.equal(fixture.info.length, 1);
    assert.match(
      fixture.info[0],
      new RegExp(`^Could not fetch the list of [\\w. ]+ models: Missing credentials: .+ and restart\\.${known}$`),
    );
  });
});

/**
 * Checks the account variable alone.
 * @param {import("node:test").TestContext} t - Test context.
 */
test("CLOUDFLARE names the account variable when only the account is missing", async (t) => {
  withoutEnv(t, ["CLOUDFLARE_ACCOUNT_ID"]);
  const adapter = await new ProviderManager().createAdapter({ providerId: "CLOUDFLARE", ...adapterFixture() });
  assert.deepEqual(adapter.missingCredentials, ["CLOUDFLARE_ACCOUNT_ID"]);
  assert.throws(() => adapter.assertCredentials(), /Missing credentials: CLOUDFLARE_ACCOUNT_ID\./);
});

test("COMPATIBLE without a key sends no Authorization header and still works", async () => {
  const configValues = {
    compatible_base_url: "http://localhost:9999/v1",
    model_name: "local-model",
    streaming_enabled: false,
  };
  const { ui, configManager } = adapterFixture(configValues);
  const adapter = await new ProviderManager().createAdapter({ providerId: "COMPATIBLE", ui, configManager });
  assert.deepEqual(adapter.missingCredentials, []);
  assert.equal(adapter.client.defaults.headers.Authorization, undefined);
  const seen = [];
  /**
   * Answers the single request and records its headers.
   * @param {string} url - Request path.
   * @param {object} payload - Request body.
   * @param {object} options - Transport options.
   * @returns {Promise<object>} Canned chat response.
   */
  adapter.client.post = async (url, payload, options) => {
    seen.push({ url, headers: adapter.client.defaults.headers, options });
    return { data: { choices: [{ message: { content: "Local answer" } }] } };
  };
  assert.equal(await adapter.sendMessage("hello"), "Local answer");
  assert.equal(seen.length, 1);
  assert.equal(seen[0].headers.Authorization, undefined);
});

/**
 * Checks that a rejected switch keeps the active assistant.
 * @param {import("node:test").TestContext} t - Test context.
 */
test("switching to a provider without credentials keeps the previous assistant", async (t) => {
  withoutEnv(t, variablesFor("GROQ"));
  const values = {
    provider: "GEMINI",
    model_name: "old-model",
    execute_enabled: true,
    compatible_base_url: "http://localhost:9999/v1",
  };
  const info = [];
  const errors = [];
  const configManager = {
    get(key, fallback) {
      return key in values ? values[key] : fallback;
    },
    save(key, value) {
      values[key] = value;
    },
    setTemporary(key, value) {
      values[key] = value;
    },
  };
  const ui = {
    inputQueue: [],
    setBashEnabled() {},
    setCommandHandler() {},
    startToolMonitoring() {},
    endToolMonitoring() {},
    setRenderingMode() {},
    setIdentities() {},
    displayInfo(message) {
      info.push(message);
    },
    displayError(message) {
      errors.push(message);
    },
  };
  const system = new SystemTools();
  const holders = {
    systemTools: system,
    memoryTools: { setMemoryContext() {} },
    utilTools: { setIdentityContext() {} },
  };
  const manager = await createSession({
    ui: stub(ui),
    configManager,
    providerManager: new ProviderManager(),
    systemInstruction: "Session prompt",
    tools: {},
    async resolveTool(name) {
      return holders[name];
    },
  });
  await manager.initializeSession();
  const previous = manager.assistant;

  await assert.rejects(manager.switchProvider({ providerId: "GROQ", modelName: "llama-test", temp: 0.2 }), {
    name: "MissingCredentialError",
    message: /GROQ_API_KEY/,
  });
  assert.equal(manager.assistant, previous);
  assert.equal(previous.providerId, "GEMINI");
});
