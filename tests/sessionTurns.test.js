import { test } from "node:test";
import assert from "node:assert/strict";
import ChatManager from "../src/core/chatManager.js";
import TerminalUI from "../src/core/terminalUI.js";
import CerebrasAdapter from "../src/infrastructure/cerebras/adapter.js";
import { currentSignal } from "../src/shared/cancellation.js";
import logger from "../src/shared/logger.js";
import { SystemTools } from "../src/tools/systemTools.js";
import stub from "./stub.js";

/** @returns {object} Offline session with the real asynchronous adapter. */
function harness() {
  const errors = [];
  const messages = [];
  const configManager = {
    get(key, fallback) {
      return key === "rpm_limit" ? 60000000 : fallback;
    },
    save() {},
    setTemporary() {},
  };
  const ui = {
    inputQueue: [],
    setBashEnabled(value) {
      this.bashEnabled = value;
    },
    setCommandHandler() {},
    setRenderingMode() {},
    setIdentities(user, model) {
      this.model = model;
    },
    displayChatMessage(nick, text) {
      messages.push([nick, text]);
    },
    displayError(text) {
      errors.push(text);
    },
    displayInfo() {},
    startToolMonitoring() {},
    endToolMonitoring() {},
    initInput() {},
    requestInput() {
      return null;
    },
    getLogOpenedString() {
      return "log";
    },
    close() {},
  };
  const assistant = new CerebrasAdapter({ ui: stub(ui), configManager });
  const payloads = [];
  Object.assign(assistant.client, {
    /**
     * Provides an offline transport response.
     * @param {string} _url - Unused request route.
     * @param {object} payload - Captured request payload.
     * @returns {Promise<object>} Simulated operation result.
     */
    post: async (_url, payload) => {
      payloads.push(payload);
      return { data: { choices: [{ message: { content: "answer" } }] } };
    },
  });
  const manager = new ChatManager({
    assistant,
    ui: stub(ui),
    configManager,
    tools: {},
    systemInstruction: "POLICY",
    user: { nickname: "human" },
    model: { nickname: "bot", name: "fixture", temperature: 0.7 },
  });
  return { manager, assistant, ui, payloads, errors, messages };
}

["runOnce", "run"].forEach((mode) => {
  test(`${mode} waits for startup and includes the first system prompt`, async () => {
    const h = harness();
    const startup = Promise.withResolvers();
    const startChat = h.assistant.startChat.bind(h.assistant);
    /**
     * Holds adapter startup until the fixture releases it.
     * @param {...unknown} args - Arguments forwarded to the real startup.
     * @returns {Promise<void>} Completes after the real startup.
     */
    h.assistant.startChat = async (...args) => {
      await startup.promise;
      return startChat(...args);
    };
    const running = h.manager[mode]("question");
    await new Promise((resolve) => {
      setImmediate(resolve);
    });
    assert.equal(h.payloads.length, 0);
    startup.resolve();
    await running;
    assert.equal(h.payloads[0].messages[0].content, "POLICY");
  });

  test(`${mode} propagates startup rejection without sending`, async () => {
    const h = harness();
    /**
     * Simulates adapter startup.
     * @returns {Promise<void>} Simulated operation result.
     */
    h.assistant.startChat = async () => {
      throw new Error("startup failure");
    };
    await assert.rejects(h.manager[mode]("question"), /startup failure/);
    assert.equal(h.payloads.length, 0);
    assert.equal(h.manager._initialization, null);
  });

  test(`${mode} exits promptly while startup remains pending`, async () => {
    const h = harness();
    /** @type {AbortSignal|undefined} */
    let signal;
    /**
     * Holds adapter startup open so only the session cancellation can end it.
     * @param {string} _model - Unused model name.
     * @param {string} _systemInstruction - Unused system prompt.
     * @param {number} _temperature - Unused temperature.
     * @param {object} options - Startup cancellation options.
     * @returns {Promise<void>} Never resolves.
     */
    h.assistant.startChat = (_model, _systemInstruction, _temperature, options) => {
      signal = options.signal;
      return new Promise(() => {});
    };
    const running = h.manager[mode]("question");
    await new Promise((resolve) => {
      setImmediate(resolve);
    });
    h.manager.requestExit();
    if (mode === "runOnce") await assert.rejects(running, /cancelled/);
    else await running;
    assert.ok(signal);
    assert.equal(signal.aborted, true);
    assert.equal(h.payloads.length, 0);
  });
});

test("synchronous startup and a rejected async startup have an explicit completion contract", async () => {
  const h = harness();
  /**
   * Simulates adapter startup.
   * @returns {void} Simulated operation result.
   */
  h.assistant.startChat = () => {
    h.assistant.updateSystemInstruction("SYNC");
  };
  await h.manager.runOnce("question");
  assert.equal(h.payloads[0].messages[0].content, "SYNC");
});

["success", "failure", "cancel"].forEach((outcome) => {
  test(`overlap preserves active ownership and releases after ${outcome}`, async () => {
    const h = harness();
    await h.manager.initializeSession();
    const pending = Promise.withResolvers();
    /**
     * Provides an offline transport response.
     * @returns {Promise<object>} Simulated operation result.
     */
    h.assistant.client.post = () => pending.promise;
    const first = h.manager.processTurn("first");
    await new Promise((resolve) => {
      setImmediate(resolve);
    });
    const before = structuredClone(h.assistant.getHistory());
    const { control } = h.manager.turnProcessor;
    await assert.rejects(h.manager.processTurn("second"), /already active/);
    assert.equal(h.manager._turnInProgress, true);
    assert.equal(h.manager.turnProcessor.control, control);
    assert.deepEqual(h.assistant.getHistory(), before);
    await assert.rejects(h.manager.updateSystemContext("changed", {}), /active turn/);
    await assert.rejects(h.manager.switchProvider({ providerId: "FIXTURE", modelName: "m", temp: 0.2 }), /active turn/);
    assert.equal(await h.manager.rewriteLastTurn("changed"), false);
    if (outcome === "success") {
      pending.resolve({ data: { choices: [{ message: { content: "answer" } }] } });
      await first;
    } else {
      if (outcome === "cancel") h.manager.turnProcessor.cancelPendingTurn();
      pending.reject(new Error("fixture failed"));
      await assert.rejects(first);
    }
    assert.equal(h.manager._turnInProgress, false);
    assert.equal(h.manager.turnProcessor.control, null);
    /**
     * Provides an offline transport response.
     * @returns {Promise<object>} Simulated operation result.
     */
    h.assistant.client.post = async () => ({ data: { choices: [{ message: { content: "next" } }] } });
    await h.manager.processTurn("next");
  });
});

["", "partial"].forEach((stdout) => {
  [{ code: 7 }, { code: null, signal: "SIGTERM" }, { code: null, signal: "SIGTERM", killed: true }].forEach((state) => {
    test(`execute retains failure with ${JSON.stringify({ stdout, ...state })}`, async () => {
      const system = new SystemTools({
        /**
         * Simulates a failed subprocess with captured output.
         * @returns {Promise<never>} Simulated operation result.
         */
        execRunner: async () => {
          throw Object.assign(new Error("failed"), state, { stdout, stderr: "diagnostic" });
        },
      });
      const h = harness();
      /**
       * Routes shell execution through the real tool.
       * @param {string} command - Shell command.
       * @returns {Promise<string|object>} Simulated operation result.
       */
      h.manager.engine.tools.execute = (command) => system.execute(command);
      h.ui.bashEnabled = true;
      const result = await h.manager.engine.executeToolCall("execute", { command: "fixture" });
      assert.equal(result.success, false);
      assert.equal(result.outcome.isError, true);
      // Each output goes once, in the text.
      assert.deepEqual(result.outcome.metadata, {
        exitCode: state.code,
        signal: state.signal ?? null,
        timedOut: state.killed === true,
      });
      const text = ["Bash error: failed", stdout, "diagnostic"].filter(Boolean).join("\n");
      assert.deepEqual(result.outcome.content, [{ type: "text", text }]);
      assert.equal(h.manager.engine.toolTracker.outcomes.size, 0);
    });
  });
});

test("real shell nonzero stdout fails and exit zero with stderr succeeds", async () => {
  const system = new SystemTools();
  const result = await system.execute("printf partial; printf reason >&2; exit 7");
  if (typeof result === "string") throw new Error("Expected failure metadata");
  assert.equal(result.isError, true);
  assert.equal(result.exitCode, 7);
  assert.deepEqual(result.content, [{ type: "text", text: "Bash error: Exit code 7\npartial\nreason" }]);
  assert.equal(await system.execute("printf diagnostic >&2"), "diagnostic");
});

["requests", "actions", "errors", "duration", "repetition"].forEach((kind) => {
  test(`failed rewrite restores history and tracking after ${kind} limit`, async () => {
    const h = harness();
    await h.manager.runOnce("original");
    const before = structuredClone(h.assistant.getHistory());
    const original = h.manager._lastTurn;
    h.manager.engine.toolTracker.recordAttempt("read", { path: "earlier" });
    const attempts = structuredClone(h.manager.engine.toolTracker.attempts);
    const repetition = structuredClone(h.manager.repetitionDetector.buffer);
    const limits = {
      requests: { maxRequests: 1 },
      actions: { maxActions: 1 },
      errors: { maxErrors: 1 },
      duration: { maxDurationMs: 1 },
      repetition: {},
    };
    h.manager.turnProcessor.limits = limits[kind];
    /**
     * Simulates a tool result for the scheduling limit.
     * @returns {Promise<string>} Simulated operation result.
     */
    h.manager.tools.read = async () => "ok";
    if (kind === "errors")
      /**
       * Simulates a tool result for the scheduling limit.
       * @returns {Promise<string>} Simulated operation result.
       */
      h.manager.tools.read = async () => {
        throw new Error("read failed");
      };
    h.manager.engine.toolTracker.maxAttempts = kind === "repetition" ? 1 : 100;
    /**
     * Allows prose so the test reaches the tool limit.
     * @returns {boolean} Simulated operation result.
     */
    h.manager.repetitionDetector.addText = () => true;
    /**
     * Provides an offline transport response.
     * @returns {Promise<object>} Simulated operation result.
     */
    h.assistant.client.post = async () => {
      if (kind === "duration")
        await new Promise((resolve) => {
          setTimeout(resolve, 5);
        });
      return { data: { choices: [{ message: { content: 'Əread("fixture") Əread("fixture")' } }] } };
    };
    await assert.rejects(h.manager.rewriteLastTurn("replacement"), { name: "TurnLimitError" });
    assert.deepEqual(h.assistant.getHistory(), before);
    assert.equal(h.manager._lastTurn, original);
    assert.deepEqual(h.manager.engine.toolTracker.attempts, attempts);
    assert.deepEqual(h.manager.repetitionDetector.buffer, repetition);
    assert.equal(h.manager._turnInProgress, false);
  });
});

test("startup timeout is finite even when an adapter ignores cancellation", async (t) => {
  const h = harness();
  t.mock.timers.enable({ apis: ["setTimeout"] });
  /** @returns {Promise<void>} Simulates a non-cooperating adapter. */
  h.assistant.startChat = () => new Promise(() => {});
  const running = h.manager.runOnce("question");
  const failed = assert.rejects(running, /startup timed out/);
  await Promise.resolve();
  t.mock.timers.tick(10000);
  await failed;
  assert.equal(h.payloads.length, 0);
  assert.equal(h.manager._initialization, null);
});

test("interactive initial turn limit leaves the next input available", async () => {
  const h = harness();
  h.manager.turnProcessor.limits = { maxRequests: 1 };
  /** @returns {Promise<string>} Supplies the first turn tool result. */
  h.manager.tools.read = async () => "fixture";
  let requests = 0;
  /** @returns {Promise<object>} Stops the first turn, then completes the second. */
  h.assistant.client.post = async () => {
    requests += 1;
    const content = requests === 1 ? 'Əread("fixture")' : "next answer";
    return { data: { choices: [{ message: { content } }] } };
  };
  const input = ["next", null];
  /** @returns {string|null} A new user request, then EOF. */
  h.ui.requestInput = () => input.shift();
  await h.manager.run("initial");
  assert.equal(requests, 2);
  assert.ok(h.errors.some((error) => error.includes("request limit")));
  assert.ok(h.messages.some(([nick, text]) => nick === "bot" && text === "next answer"));
});

/** @type {Array<[string, RegExp, string[]]>} What the user asks for, what the conversation keeps, and what is shown. */
const interruptible = [
  ["question", /question/, ["Waiting for the model", "Stopping. Press Ctrl+C again to exit.", "", ""]],
  ["/ping question", /question/, ["Waiting for the model", "Stopping. Press Ctrl+C again to exit.", "", ""]],
  ["/models", /^$/, ["Asking for the list of models", "Stopping. Press Ctrl+C again to exit.", ""]],
  ["/mchk", /^$/, ["Asking for the list of models", "", "Stopping. Press Ctrl+C again to exit.", ""]],
  [
    '/tool read("file")',
    /User invoked \/tool.*Interrupted by the user\./s,
    ["Stopping. Press Ctrl+C again to exit.", ""],
  ],
];
interruptible.forEach(([input, kept, notices]) => {
  test(`${input} can be interrupted once, and the session goes on`, { timeout: 5000 }, async () => {
    const h = harness();
    const { loop } = h.manager;
    const started = Promise.withResolvers();
    /**
     * @param {AbortSignal} [signal] - Cancellation.
     * @returns {Promise<never>} Work that only ends when it is cancelled.
     */
    const endless = (signal) =>
      new Promise((_, reject) => {
        signal?.addEventListener("abort", () => reject(new Error("canceled")), { once: true });
        started.resolve();
      });
    h.manager.tools.read = () => endless(currentSignal());
    h.assistant.client.get = async (_url, { signal }) =>
      input === "/mchk" ? { data: { data: [{ id: "first" }, { id: "second" }] } } : endless(signal);
    const { post } = h.assistant.client;
    h.assistant.client.post = (url, payload, { signal }) =>
      JSON.stringify(payload).includes("next") ? post(url, payload) : endless(signal);
    const infos = [];
    h.ui.displayInfo = (text) => infos.push(text);
    h.ui.displayMessage = () => {};
    const activities = [];
    h.ui.showActivity = (text) => activities.push(text);
    const inputs = [input, "next", null];
    const idle = [];
    h.ui.requestInput = () => {
      idle.push(loop.interrupt());
      return inputs.shift();
    };
    const running = h.manager.run();
    await started.promise;
    assert.equal(loop.interrupt(), true);
    assert.equal(loop.interrupt(), false, "it is already stopping");
    await running;
    assert.deepEqual(idle, [false, false, false], "there is nothing to stop at the prompt");
    assert.deepEqual(h.errors, []);
    // A tool gives its own explanation.
    assert.equal(infos.includes("Interrupted."), !input.startsWith("/tool"));
    assert.equal(h.payloads.length, 1);
    const request = h.payloads[0].messages.at(-1).content;
    assert.match(request.replace(/\n*next$/, ""), kept);
    assert.deepEqual(h.messages.at(-1), ["bot", "answer"]);
    // An empty notice ends the previous one: first the request, and then everything that the user asked for.
    assert.deepEqual(activities, [...notices, "Waiting for the model", "", ""]);
  });
});

test("a session without a log does not announce one, and a failed command says why", async (t) => {
  const h = harness();
  logger.sessionFailed = true;
  t.after(() => {
    logger.sessionFailed = false;
  });
  h.ui.getLogOpenedString = TerminalUI.prototype.getLogOpenedString;
  h.manager.commandHandler.handle = async () => {
    throw new Error("no space left");
  };
  const inputs = ["/nick Ana", null];
  h.ui.requestInput = () => inputs.shift();
  await h.manager.run();
  assert.deepEqual(h.messages, []);
  assert.deepEqual(h.errors, ["Unexpected error: no space left"]);
});

test("exiting stops the command in progress, without waiting for it", { timeout: 2000 }, async () => {
  const h = harness();
  const signals = [];
  const started = Promise.withResolvers();
  h.manager.tools.read = () =>
    new Promise((_, reject) => {
      signals.push(currentSignal());
      currentSignal().addEventListener("abort", () => reject(new Error("canceled")), { once: true });
      started.resolve();
    });
  h.ui.displayMessage = () => {};
  h.ui.requestInput = () => '/tool read("file")';
  const running = h.manager.run();
  await started.promise;
  h.manager.requestExit();
  await running;
  assert.deepEqual(
    signals.map(({ aborted }) => aborted),
    [true],
  );
});
