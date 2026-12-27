import { test } from "node:test";
import assert from "node:assert/strict";
import createSession from "../src/core/sessionFactory.js";
import { neutralConversation } from "../src/infrastructure/historyNormalizer.js";
import ProviderManager from "../src/infrastructure/providerManager.js";
import { SystemTools } from "../src/tools/systemTools.js";

/**
 * Creates a real session with offline configuration and tool contexts.
 * @param {object} [options] - Session options.
 * @returns {Promise<object>} Session fixture.
 */
async function fixture(options = {}) {
  const values = {
    provider: "GEMINI",
    model_name: "old-model",
    execute_enabled: true,
    compatible_base_url: "http://localhost:9999/v1",
  };
  const saved = [];
  const info = [];
  const errors = [];
  const configManager = {
    get(key, fallback) {
      return key in values ? values[key] : fallback;
    },
    save(key, value) {
      values[key] = value;
      saved.push(key);
    },
    setTemporary(key, value) {
      values[key] = value;
    },
  };
  const ui = {
    inputQueue: [],
    setBashEnabled(active) {
      this.bashEnabled = active;
    },
    setCommandHandler() {},
    startToolMonitoring() {},
    endToolMonitoring() {},
    setRenderingMode(mode) {
      this.renderingMode = mode;
    },
    setIdentities() {},
    displayInfo(message) {
      info.push(message);
    },
    displayError(message) {
      errors.push(message);
    },
  };
  const contexts = {};
  const system = new SystemTools();
  const holders = {
    systemTools: system,
    memoryTools: {
      setMemoryContext(manager) {
        contexts.memory = manager;
      },
    },
    utilTools: {
      setIdentityContext(model) {
        contexts.model = model;
      },
    },
  };
  const providerManager = new ProviderManager();
  const create = providerManager.createAdapter.bind(providerManager);
  /**
   * Builds real adapters with offline metadata transport.
   * @param {object} params - Adapter options.
   * @returns {Promise<object>} Offline adapter.
   */
  providerManager.createAdapter = async (params) => {
    const adapter = await create(params);
    if (adapter.client) {
      /**
       * Supplies model metadata without contacting a provider.
       * @returns {Promise<object>} Offline metadata response.
       */
      adapter.client.get = async () => ({ data: { context_length: 8000 } });
    }
    return adapter;
  };
  const manager = await createSession({
    ui,
    configManager,
    providerManager,
    systemInstruction: "Session prompt",
    tools: {},
    async resolveTool(name) {
      return holders[name];
    },
    ...options,
  });
  await manager.initializeSession();
  return { manager, values, saved, info, errors, contexts, system };
}

const providers = new ProviderManager().getProviders();

providers.forEach(({ id, defaultModel }) => {
  test(`switch to ${id} reapplies modes, identities, prompt and reset context`, async () => {
    const h = await fixture();
    const { manager } = h;
    manager.setRenderingMode("FOUNTAIN");
    manager.setImmersionMode(true);
    manager.assistant.injectMessage("user", "Old history");
    const previous = manager.assistant;
    const before = structuredClone(previous.getHistory());
    await manager.switchProvider({ providerId: id, modelName: defaultModel || "old-model", temp: 0.2 });
    let next = manager.assistant;
    assert.notEqual(next, previous);
    assert.equal(next.user, manager.user);
    assert.equal(next.model, manager.model);
    assert.equal(next.currentModel, defaultModel || "old-model");
    assert.equal(next.temperature, 0.2);
    assert.equal(next.renderingMode, "FOUNTAIN");
    assert.equal(next.immersionMode, true);
    assert.equal(next.systemInstruction, "Session prompt");
    assert.equal(manager.turnProcessor.assistant, next);
    assert.equal(manager.turnProcessor.api.assistant, next);
    assert.equal(manager.ui.bashEnabled, true);
    assert.equal(h.contexts.memory, manager);
    assert.equal(h.contexts.model, manager.model);
    if (id === "GEMINI") assert.deepEqual(next.getHistory(), before);
    else assert.deepEqual(neutralConversation(next.getHistory()), neutralConversation(before));
    next.injectMessage("user", "Native history");
    Object.assign(next.getHistory().at(-1), { contextTurn: "kept-turn", attachment: { data: [1, 2, 3] } });
    const nativeHistory = structuredClone(next.getHistory());
    await manager.switchProvider({ providerId: id, modelName: "another-model", temp: 0.4 });
    next = manager.assistant;
    assert.deepEqual(next.getHistory(), nativeHistory);
    next.getHistory().at(-1).attachment.data.push(4);
    assert.deepEqual(nativeHistory.at(-1).attachment.data, [1, 2, 3]);
    next.injectMessage("user", "Reset me");
    await h.system.reset("Continue after reset");
    assert.doesNotMatch(JSON.stringify(next.getHistory()), /Reset me/);
    assert.deepEqual(previous.getHistory(), before);
    assert.deepEqual(manager.ui.inputQueue, ["Continue after reset"]);
  });
});

/** Conversation with everything that a provider keeps: accents, calls, results, images and turns. */
const TALK = [
  { role: "user", content: "¿Qué dice la foto? 🦊", timestamp: "10:01", contextTurn: "first" },
  { role: "assistant", content: 'Əread("foto.png")ə', timestamp: "10:02", contextTurn: "first" },
  {
    role: "user",
    content: [
      { type: "text", text: "[read] ✓ OK" },
      { type: "image", mimeType: "image/png", data: "YWJj" },
    ],
    timestamp: "10:03",
    contextTurn: "first",
  },
  { role: "assistant", content: "Dice «hola».", timestamp: "10:04", contextTurn: "first" },
  { role: "user", content: "Gracias", timestamp: "10:05", contextTurn: "second" },
  { role: "assistant", content: "De nada", timestamp: "10:06", contextTurn: "second" },
];

/** A reply that every protocol can read. */
const REPLY = {
  data: {
    candidates: [{ content: { parts: [{ text: "Reply" }] } }],
    choices: [{ message: { content: "Reply" } }],
    message: { content: [{ text: "Reply" }] },
  },
};

// Gemini, Cohere and the chat-completions protocol keep the conversation in three different ways.
["GEMINI", "COHERE", "GROQ"].forEach((source) => {
  providers
    .filter(({ id }) => id !== source)
    .forEach(({ id: target }) => {
      test(`a conversation with ${source} goes on with ${target}`, async (t) => {
        const { manager, info } = await fixture();
        await manager.switchProvider({ providerId: source, modelName: "source-model", temp: 0.2 });
        assert.deepEqual(info, []);
        manager.assistant.continueConversation(TALK);
        const previous = manager.assistant;
        const before = structuredClone(previous.getHistory());
        assert.deepEqual(neutralConversation(before), TALK);

        await manager.switchProvider({ providerId: target, modelName: "target-model", temp: 0.2 });
        const { assistant } = manager;
        assert.deepEqual(neutralConversation(assistant.getHistory()), TALK);
        assert.equal(info.length, 1);
        assert.match(info[0], new RegExp(`^${target} will receive the conversation so far, ~\\d+ tokens\\. /reset `));

        /** @type {object[]} */
        const requests = [];
        t.mock.method(assistant.client, "post", async (_url, payload) => {
          requests.push(payload);
          return REPLY;
        });
        assert.equal(await assistant.sendMessage("¿Y ahora?"), "Reply");
        const [{ messages, contents }] = requests;
        const talk = (messages ?? contents).filter(({ role }) => role !== "system");
        const written = ["user", "assistant", "user", "assistant", "user", "assistant", "user"];
        assert.deepEqual(
          talk.map(({ role }) => (role === "model" ? "assistant" : role)),
          written,
        );
        assert.match(JSON.stringify(talk[0]), /¿Qué dice la foto\? 🦊/);
        assert.match(JSON.stringify(talk[2]), /YWJj|Unsupported content: image/);
        assert.match(JSON.stringify(talk[6]), /¿Y ahora\?/);
        assert.equal(JSON.stringify(requests[0]).split("Session prompt").length, 2);

        // The previous provider keeps its own copy, in case that it is used again.
        assert.deepEqual(previous.getHistory(), before);
      });
    });
});

test("messages that a provider joins go with the answer to the last one", async () => {
  const { manager } = await fixture();
  // The first message was interrupted, so nobody answered it.
  const [first, , , , second, answer] = TALK;
  manager.assistant.continueConversation([first, second, answer]);
  await manager.switchProvider({ providerId: "COHERE", modelName: "target-model", temp: 0.2 });
  assert.deepEqual(neutralConversation(manager.assistant.getHistory()), [
    { ...second, content: `${first.content}\n${second.content}`, timestamp: first.timestamp },
    answer,
  ]);
});

test("a switch says nothing if there is no conversation, or if it stays in the same provider", async () => {
  const { manager, info } = await fixture();
  await manager.switchProvider({ providerId: "GROQ", modelName: "new-model", temp: 0.2 });
  manager.assistant.continueConversation(TALK);
  await manager.switchProvider({ providerId: "GROQ", modelName: "another-model", temp: 0.2 });
  assert.deepEqual(info, []);
});

test("/custom says that the conversation goes to another endpoint", async () => {
  const { manager, info, errors } = await fixture();
  await manager.commandHandler.handle("/custom http://localhost:8000/v1");
  manager.assistant.continueConversation(TALK);
  await manager.commandHandler.handle("/custom http://localhost:9000/v1");
  assert.deepEqual(errors, []);
  assert.deepEqual(neutralConversation(manager.assistant.getHistory()), TALK);
  assert.equal(info.filter((text) => /^COMPATIBLE will receive the conversation so far/.test(text)).length, 1);
});

["creation", "start", "budget"].forEach((stage) => {
  test(`failed ${stage} preserves the old session and allows a retry`, async (t) => {
    const h = await fixture();
    const { manager } = h;
    const old = manager.assistant;
    old.injectMessage("user", "Keep this conversation");
    const history = structuredClone(old.getHistory());
    const model = structuredClone(manager.model);
    const create = manager.providerManager.createAdapter.bind(manager.providerManager);
    const failure = new Error(`Failed ${stage}`);
    const stub = t.mock.method(manager.providerManager, "createAdapter", async (params) => {
      if (stage === "creation") throw failure;
      const candidate = await create(params);
      if (stage === "start") {
        /** Simulates asynchronous adapter initialization failure. */
        candidate.startChat = async () => {
          candidate.model.nickname = "Broken identity";
          throw failure;
        };
      }
      if (stage === "budget") {
        /** Rejects a candidate whose context policy cannot be applied. */
        candidate.checkContextLimit = () => {
          throw failure;
        };
      }
      return candidate;
    });
    await assert.rejects(
      manager.switchProvider({ providerId: "OPENROUTER", modelName: "new-model", temp: 0.3 }),
      failure,
    );
    assert.equal(manager.assistant, old);
    assert.equal(manager.turnProcessor.api.assistant, old);
    assert.deepEqual(manager.model, model);
    assert.deepEqual(old.getHistory(), history);
    assert.equal(h.values.provider, "GEMINI");
    assert.equal(manager._reconfiguring, false);
    stub.mock.restore();
    await manager.switchProvider({ providerId: "GEMINI", modelName: "recovered", temp: 0.4 });
    assert.deepEqual(manager.assistant.getHistory(), history);
    assert.equal(manager.model.name, "recovered");
  });
});

test("pure session can enable tools and later disable them with matching catalog and policy", async () => {
  const h = await fixture({ pureMode: true });
  assert.deepEqual(h.contexts, {});
  let calls = 0;
  const tools = {
    read() {
      calls += 1;
      return "Contents";
    },
  };
  await h.manager.updateSystemContext("Tools prompt", tools, false);
  assert.equal(h.contexts.memory, h.manager);
  assert.equal(h.manager.engine.tools, tools);
  assert.equal(h.manager.turnProcessor.tools, tools);
  assert.equal((await h.manager.engine.executeToolCall("read", { path: "fixture.txt" })).success, true);
  await h.manager.updateSystemContext("Pure prompt", {}, true);
  assert.equal(h.manager.engine.strictPureMode, true);
  assert.equal((await h.manager.engine.executeToolCall("read", { path: "fixture.txt" })).success, false);
  assert.equal(calls, 1);
});

test("failed prompt update restores history, prompt, tools and mode", async (t) => {
  const { manager } = await fixture();
  const before = structuredClone(manager.assistant.getHistory());
  const { tools } = manager;
  t.mock.method(manager.assistant, "updateSystemInstruction", () => {
    manager.assistant.systemInstruction = "Broken";
    manager.assistant.getHistory().push({ role: "user", parts: [{ text: "Broken" }] });
    throw new Error("Prompt failed");
  });
  await assert.rejects(manager.updateSystemContext("New", { read() {} }, true), /Prompt failed/);
  assert.equal(manager.systemInstruction, "Session prompt");
  assert.equal(manager.assistant.systemInstruction, "Session prompt");
  assert.equal(manager.tools, tools);
  assert.equal(manager.engine.strictPureMode, false);
  assert.deepEqual(manager.assistant.getHistory(), before);
});

test("models and same-provider favorites update shared model and retain history", async () => {
  const h = await fixture();
  h.manager.assistant.injectMessage("user", "Keep history");
  const history = structuredClone(h.manager.assistant.getHistory());
  await h.manager.commandHandler.handle("/models new-model 0.3");
  assert.equal(h.manager.model.name, "new-model");
  assert.equal(h.manager.model.temperature, 0.3);
  assert.deepEqual(h.manager.assistant.getHistory(), history);
  h.values.favorites = [{ provider: "GEMINI", model: "favorite-model", temp: 0.1 }];
  await h.manager.commandHandler.handle("/fav 0");
  assert.equal(h.manager.model.name, "favorite-model");
  assert.equal(h.manager.assistant.currentModel, "favorite-model");
  assert.equal(h.manager.temperature, 0.1);
  assert.deepEqual(h.manager.assistant.getHistory(), history);
  assert.deepEqual(h.errors, []);
});

test("overlapping switches and turns cannot modify a pending reconfiguration", async (t) => {
  const { manager } = await fixture();
  const create = manager.providerManager.createAdapter.bind(manager.providerManager);
  const { promise: gate, resolve: release } = Promise.withResolvers();
  t.mock.method(manager.providerManager, "createAdapter", async (params) => {
    await gate;
    return create(params);
  });
  const change = { providerId: "OPENROUTER", modelName: "new", temp: 0.3 };
  const pending = manager.switchProvider(change);
  await assert.rejects(manager.switchProvider(change), /reconfiguration/);
  await assert.rejects(manager.processTurn("Hello"), /reconfiguration/);
  await assert.rejects(manager.updateSystemContext("New prompt", {}), /reconfiguration/);
  release(undefined);
  await pending;
  manager._turnInProgress = true;
  await assert.rejects(manager.switchProvider(change), /active turn/);
});

test("failed /models leaves model, config and transport usable", async (t) => {
  const h = await fixture();
  const old = h.manager.assistant;
  const start = t.mock.method(h.manager.providerManager, "createAdapter", async () => {
    throw new Error("No connection");
  });
  await h.manager.commandHandler.handle("/models failed-model 0.5");
  assert.equal(h.manager.assistant, old);
  assert.equal(h.manager.model.name, "old-model");
  assert.equal(h.values.model_name, "old-model");
  assert.deepEqual(h.saved, []);
  assert.match(h.errors.at(-1), /No connection/);
  t.mock.method(old.client, "post", async () => ({
    data: { candidates: [{ content: { parts: [{ text: "Still usable" }] } }] },
  }));
  assert.equal(await old.sendMessage("Hello"), "Still usable");
  start.mock.restore();
  const { providerId } = old;
  const invalid = { providerId, modelName: "old-model", temp: Number.NaN };
  await assert.rejects(h.manager.switchProvider(invalid), /finite temperature/);
});

test("failed tool resolution leaves pure session usable and can be retried", async () => {
  let fail = true;
  const h = await fixture({
    pureMode: true,
    async resolveTool() {
      if (fail) throw new Error("Cannot load tools");
      return { setContext() {}, setMemoryContext() {}, setIdentityContext() {} };
    },
  });
  await assert.rejects(h.manager.updateSystemContext("Tools", {}, false), /Cannot load tools/);
  assert.equal(h.manager.pureMode, true);
  assert.equal(h.manager.systemInstruction, "Session prompt");
  assert.equal(h.manager._reconfiguring, false);
  fail = false;
  await h.manager.updateSystemContext("Tools", {}, false);
  assert.equal(h.manager.pureMode, false);
});

test("connect and cross-provider favorite persist selection and retain denied execute permission", async () => {
  const h = await fixture();
  h.manager.ui.setBashEnabled(false);
  await h.manager.commandHandler.handle("/connect OPENROUTER");
  assert.equal(h.manager.assistant.providerId, "OPENROUTER");
  assert.equal(h.values.provider, "OPENROUTER");
  assert.equal(h.values.model_name, h.manager.model.name);
  h.values.favorites = [{ provider: "GEMINI", model: "favorite", temp: 0.6 }];
  await h.manager.commandHandler.handle("/fav 0");
  assert.equal(h.manager.assistant.providerId, "GEMINI");
  assert.equal(h.values.provider, "GEMINI");
  assert.equal(h.manager.model.name, "favorite");
  assert.equal(h.values.default_temperature, 0.6);
  assert.equal(h.manager.ui.bashEnabled, false);
  assert.equal((await h.manager.engine.executeToolCall("execute", { command: "echo blocked" })).success, false);
  assert.deepEqual(h.errors, []);
});

/**
 * Sets the optional custom credential and restores the environment after a test.
 * @param {object} t - Test context.
 * @param {string|undefined} value - Credential or absence.
 */
function customKey(t, value) {
  const previous = process.env.CUSTOM_API_KEY;
  if (value === undefined) delete process.env.CUSTOM_API_KEY;
  else process.env.CUSTOM_API_KEY = value;
  t.after(() => {
    if (previous === undefined) delete process.env.CUSTOM_API_KEY;
    else process.env.CUSTOM_API_KEY = previous;
  });
}

test("/custom and /model configure authenticated transport, preserve exact IDs and survive reconnect", async (t) => {
  customKey(t, "Secret-Key");
  const h = await fixture();
  h.values.compatible_api_key_env = "PASER_NONEXISTENT_CUSTOM_KEY";
  await h.manager.commandHandler.handle('/CUSTOM "http://localhost:8000/prefix/v1"');
  assert.equal(h.manager.assistant.providerId, "COMPATIBLE");
  assert.equal(h.manager.assistant.client.defaults.baseURL, "http://localhost:8000/prefix/v1");
  assert.equal(h.manager.assistant.client.defaults.headers.Authorization, "Bearer Secret-Key");
  assert.equal(h.values.compatible_api_key, undefined);
  assert.doesNotMatch(JSON.stringify(h.values), /Secret-Key/);
  assert.equal(h.values.compatible_api_key_env, null);
  assert.equal(h.values.provider, "COMPATIBLE");
  h.manager.assistant.injectMessage("user", "Keep custom history");
  const history = structuredClone(h.manager.assistant.getHistory());
  await h.manager.commandHandler.handle('/model "Org/Exact Model:Q4"');
  assert.equal(h.manager.model.name, "Org/Exact Model:Q4");
  assert.equal(h.manager.assistant.currentModel, "Org/Exact Model:Q4");
  assert.equal(h.values.model_name, "Org/Exact Model:Q4");
  assert.equal(h.manager.model.temperature, 0.7);
  assert.deepEqual(h.manager.assistant.getHistory(), history);
  const requests = [];
  t.mock.method(h.manager.assistant.client, "post", async (url, payload) => {
    requests.push({ url, payload });
    return { data: { choices: [{ message: { content: "Custom reply" } }] } };
  });
  assert.equal(await h.manager.assistant.sendMessage("Hello"), "Custom reply");
  assert.equal(requests.length, 1);
  assert.equal(requests[0].url, "/chat/completions");
  assert.equal(requests[0].payload.model, "Org/Exact Model:Q4");
  await h.manager.commandHandler.handle("/connect GEMINI");
  await h.manager.commandHandler.handle("/connect compatible");
  assert.equal(h.manager.assistant.client.defaults.headers.Authorization, "Bearer Secret-Key");
  assert.doesNotMatch(JSON.stringify([h.info, h.errors]), /Secret-Key/);
  assert.deepEqual(h.errors, []);
});

test("/custom ignores and clears legacy plaintext credentials when CUSTOM_API_KEY is absent", async (t) => {
  customKey(t, undefined);
  const h = await fixture();
  h.values.compatible_api_key = "legacy-secret";
  await h.manager.commandHandler.handle("/connect compatible");
  assert.equal(h.manager.assistant.client.defaults.headers.Authorization, undefined);
  await h.manager.commandHandler.handle("/custom http://localhost:9000/v1");
  assert.equal(h.values.compatible_api_key, null);
  assert.equal(h.manager.assistant.client.defaults.headers.Authorization, undefined);
  assert.doesNotMatch(JSON.stringify([h.values, h.info, h.errors]), /legacy-secret/);
  assert.deepEqual(h.errors, []);
});

test("/custom treats an empty environment key as unauthenticated and rejects multiline keys", async (t) => {
  customKey(t, "");
  const h = await fixture();
  await h.manager.commandHandler.handle("/custom http://localhost:9000/v1");
  assert.equal(h.manager.assistant.client.defaults.headers.Authorization, undefined);
  const previous = h.manager.assistant;
  const values = structuredClone(h.values);
  process.env.CUSTOM_API_KEY = "secret\nkey";
  await h.manager.commandHandler.handle("/custom http://localhost:8000/v1");
  assert.equal(h.manager.assistant, previous);
  assert.deepEqual(h.values, values);
  assert.deepEqual(h.errors, ["Compatible API key must be a single-line string"]);
});

test("invalid custom or model arguments leave session and saved configuration intact", async () => {
  const h = await fixture();
  const old = h.manager.assistant;
  const values = structuredClone(h.values);
  const saved = [...h.saved];
  const commands = [
    "/custom",
    '/custom "http://localhost/v1" "key" extra',
    '/custom "http://localhost/v1" "secret"',
    '/custom "http://localhost/v1" ""',
    '/custom "http://localhost/v1',
    '/custom "http://localhost/v1"oops',
    '/custom "not-a-url" "secret"',
    '/custom "https://user:secret@localhost/v1"',
    '/custom "http://localhost/v1?token=secret"',
    '/custom "file:///tmp/secret"',
    '/custom "http://localhost/v1" "secret\\nkey"',
    "/model",
    '/model ""',
    '/model "   "',
    '/model "unterminated',
    "/model a b",
  ];
  for (let index = 0; index < commands.length; index += 1) {
    assert.equal(await h.manager.commandHandler.handle(commands[index]), true);
    assert.equal(h.errors.length, index + 1);
    assert.equal(h.manager.assistant, old);
    assert.deepEqual(h.values, values);
    assert.deepEqual(h.saved, saved);
  }
  assert.doesNotMatch(JSON.stringify(h.errors), /secret/);
});

test("failed /custom and /model switches preserve the previous configuration", async (t) => {
  const h = await fixture();
  const old = h.manager.assistant;
  const values = structuredClone(h.values);
  const saved = [...h.saved];
  t.mock.method(h.manager.providerManager, "createAdapter", async () => {
    throw new Error("Cannot initialize adapter");
  });
  await h.manager.commandHandler.handle('/custom "http://localhost:8000/v1"');
  await h.manager.commandHandler.handle('/model "new-model"');
  assert.equal(h.manager.assistant, old);
  assert.deepEqual(h.values, values);
  assert.deepEqual(h.saved, saved);
  assert.deepEqual(h.errors, ["Cannot initialize adapter", "Cannot initialize adapter"]);
});

test("custom and exact model changes respect instance mode and model interruption boundaries", async () => {
  const h = await fixture({ instanceMode: true });
  await h.manager.commandHandler.handle('/custom "http://localhost:8000/v1"');
  await h.manager.commandHandler.handle("/model 'Custom/CaseSensitive'");
  assert.equal(h.values.provider, "COMPATIBLE");
  assert.equal(h.values.model_name, "Custom/CaseSensitive");
  assert.deepEqual(h.saved, []);
  let cancellations = 0;
  /** Records requests to interrupt the active turn. */
  h.manager.turnProcessor.cancelPendingTurn = () => {
    cancellations += 1;
  };
  assert.equal(h.manager.commandHandler.interruptTurn('/model "new"'), true);
  assert.equal(h.manager.commandHandler.interruptTurn("/models"), true);
  assert.equal(h.manager.commandHandler.interruptTurn("/modelExtra"), false);
  assert.equal(cancellations, 3);
  assert.deepEqual(h.errors, []);
});

test("starting a session applies the rendering mode without saving; changing it saves", async () => {
  const h = await fixture();
  assert.equal(h.manager.renderingMode, "IRC");
  assert.equal(h.manager.assistant.renderingMode, "IRC");
  assert.deepEqual(h.saved, []);
  h.manager.setRenderingMode("CLEAN");
  assert.equal(h.manager.assistant.renderingMode, "CLEAN");
  assert.equal(h.values.rendering_mode, "CLEAN");
  assert.deepEqual(h.saved, ["rendering_mode"]);
});
