import { test } from "node:test";
import assert from "node:assert/strict";
import TurnProcessor from "../src/core/turnProcessor.js";
import SystemCommands from "../src/core/commandHandlers/system.js";
import SmartToolParser from "../src/core/smartParser.js";
import RepetitionDetector from "../src/core/repetitionDetector.js";
import GeminiAdapter from "../src/infrastructure/gemini/adapter.js";
import { normalizeToolResult } from "../src/core/toolResult.js";
import { ModelSafetyError, ModelEmptyResponseError, UserInterruptException } from "../src/shared/exceptions.js";
import stub from "./stub.js";

const TOOL_CALL = 'Əread("fixture.txt")';

/**
 * Builds an offline turn using the real parser, communicator and Gemini adapter.
 * @param {object} t - The test context.
 * @param {(url: string, payload: object, options: object) => Promise<object>} post - The simulated HTTP transport.
 * @returns {object} The adapter, processor and captured UI/tool events.
 */
function harness(t, post) {
  const errors = [];
  const messages = [];
  const calls = [];
  const ui = {
    model: { nickname: "agent" },
    displayError(message) {
      errors.push(message);
    },
    displayChatMessage(nick, message) {
      messages.push({ nick, message });
    },
    displayInfo() {},
    displayThought() {},
  };
  const adapter = new GeminiAdapter({
    ui: stub(ui),
    configManager: {
      get(key, fallback) {
        return key === "rpm_limit" ? 60000000 : fallback;
      },
    },
  });
  adapter.injectMessage("user", "Earlier question");
  adapter.injectMessage("model", "Earlier answer");
  adapter.retryHandler.maxRetries = 2;
  adapter.retryHandler.maxDelay = 0;
  const transport = t.mock.method(adapter.client, "post", post);
  const pop = t.mock.method(adapter, "popLastMessage");
  const engine = {
    toolTracker: { reset() {} },
    async executeToolCall(name, args) {
      calls.push({ name, args });
      return {
        response: "Tool result",
        result: null,
        outcome: normalizeToolResult("Tool result"),
        success: true,
        terminate: false,
      };
    },
  };
  const processor = new TurnProcessor(
    adapter,
    {},
    new SmartToolParser(),
    stub(engine),
    stub(ui),
    new RepetitionDetector(),
  );
  return { adapter, processor, transport, pop, errors, messages, calls };
}

/**
 * Creates a successful Gemini response.
 * @param {string} text - The generated text.
 * @returns {object} The HTTP response.
 */
function reply(text) {
  return { data: { candidates: [{ content: { parts: [{ text }] } }] } };
}

/**
 * Creates a retryable transport error without a real network request.
 * @returns {Error} The network error.
 */
function networkError() {
  return Object.assign(new Error("Connection reset"), { code: "ECONNRESET" });
}

/**
 * @type {Array<[
 *   string,
 *   {promptFeedback?: {blockReason: string}, candidates?: Array<{finishReason?: string, content?: object}>},
 *   typeof ModelSafetyError | typeof ModelEmptyResponseError
 * ]>}
 */
const invalidResponses = [
  ["safety", { candidates: [{ finishReason: "SAFETY" }] }, ModelSafetyError],
  ["a blocked message", { promptFeedback: { blockReason: "PROHIBITED_CONTENT" } }, ModelSafetyError],
  ["recitation", { candidates: [{ finishReason: "RECITATION" }] }, ModelSafetyError],
  ["an unknown reason", { candidates: [{ finishReason: "OTHER" }] }, ModelEmptyResponseError],
  ["missing candidates", { candidates: [] }, ModelEmptyResponseError],
  ["missing parts", { candidates: [{ content: { parts: [] } }] }, ModelEmptyResponseError],
  ["blank text", { candidates: [{ content: { parts: [{ text: " " }] } }] }, ModelEmptyResponseError],
];

test("everything that the model writes around its calls is shown, once and in order", async (t) => {
  const texts = ['First I read.\nƏread("a.txt")ə\nThen the other.\nƏread("b.txt")ə And I wait.', "Done"];
  const h = harness(t, async () => reply(texts.shift()));
  const show = t.mock.method(h.processor.ui, "displayThought");
  await h.processor.process("go");
  assert.deepEqual(
    show.mock.calls.map(({ arguments: [text] }) => text.replace(/\s+/g, " ")),
    ["First I read.", "Then the other. And I wait."],
  );
  assert.equal(h.calls.length, 2);
  assert.deepEqual(h.messages, [{ nick: "agent", message: "Done" }]);
});

[false, true].forEach((afterTools) => {
  const phase = afterTools ? "after tools" : "initial request";

  invalidResponses.forEach(([label, data, ErrorType]) => {
    test(`${phase}: ${label} recovers once without deleting earlier history`, { timeout: 2000 }, async (t) => {
      const payloads = [];
      let step = 0;
      const h = harness(t, async (_url, payload) => {
        payloads.push(payload);
        step += 1;
        if (afterTools && step === 1) return reply(TOOL_CALL);
        if (step === (afterTools ? 2 : 1)) return { data };
        return reply("Recovered answer");
      });
      const before = structuredClone(h.adapter.getHistory());
      const processResponse = t.mock.method(h.adapter, "_processApiResponse");

      await h.processor.process("Current question");

      const expectedPrefix = afterTools
        ? [
            ...before,
            { role: "user", parts: [{ text: "Current question" }] },
            { role: "model", parts: [{ text: TOOL_CALL }] },
          ]
        : before;
      const history = h.adapter.getHistory();
      assert.deepEqual(history.slice(0, before.length), before);
      assert.deepEqual(
        history.slice(0, expectedPrefix.length).map(({ role, parts }) => ({ role, parts })),
        expectedPrefix.map(({ role, parts }) => ({ role, parts })),
      );
      assert.equal(history.length, expectedPrefix.length + 2);
      if (ErrorType === ModelSafetyError && afterTools) {
        // What the tools returned may have caused the block, but the model has to know that they ran.
        assert.match(history.at(-2).parts[0].text, /^\[Model Error: [^\]]+\]\n\n\[read\] ✓ OK$/);
      } else if (ErrorType === ModelSafetyError) {
        assert.match(history.at(-2).parts[0].text, /Model Error.*[Pp]lease rephrase/);
      } else {
        // An empty response says nothing about the message, so the same one is sent again.
        assert.deepEqual(payloads.at(-1).contents, payloads.at(-2).contents);
        assert.match(history.at(-2).parts[0].text, afterTools ? /Tool result/ : /^Current question$/);
      }
      assert.equal(history.at(-1).parts[0].text, "Recovered answer");
      assert.equal(h.transport.mock.callCount(), afterTools ? 3 : 2);
      assert.equal(h.errors.length, 1);
      assert.match(h.errors[0], /Model Error/);
      const reason = data.promptFeedback?.blockReason ?? data.candidates[0]?.finishReason;
      if (reason) assert.ok(h.errors[0].includes(`(${reason})`), h.errors[0]);
      assert.deepEqual(h.messages, [{ nick: "agent", message: "Recovered answer" }]);
      assert.equal(h.calls.length, afterTools ? 1 : 0);
      assert.equal(h.pop.mock.callCount(), 0);
      const failedCall = processResponse.mock.calls[afterTools ? 1 : 0];
      assert.ok(failedCall.error instanceof ErrorType);
      assert.equal(payloads.at(-1).contents.length, expectedPrefix.length + 1);
    });
  });

  test(`${phase}: repeated empty responses stop after two resends`, { timeout: 2000 }, async (t) => {
    let step = 0;
    const h = harness(t, async () => {
      step += 1;
      return afterTools && step === 1 ? reply(TOOL_CALL) : reply(" ");
    });

    const { length } = h.adapter.getHistory();

    await assert.rejects(h.processor.process("Current question"), ModelEmptyResponseError);

    assert.equal(h.transport.mock.callCount(), afterTools ? 4 : 3);
    const added = h.adapter.getHistory().slice(length);
    assert.equal(added.length, afterTools ? 3 : 0);
    if (afterTools) assert.match(added[2].parts[0].text, /Only their status follows[^\]]*\]\n\n\[read\] ✓ OK$/);
    assert.equal(h.errors.length, 2);
    assert.deepEqual(h.messages, []);
  });

  test(`${phase}: exhausted network failures preserve cause and history`, { timeout: 2000 }, async (t) => {
    const cause = networkError();
    let step = 0;
    const h = harness(t, async () => {
      step += 1;
      if (afterTools && step === 1) return reply(TOOL_CALL);
      throw cause;
    });
    const before = structuredClone(h.adapter.getHistory());

    await assert.rejects(h.processor.process("Current question"), (error) => {
      assert.equal(error.name, "APIError");
      assert.equal(error.code, cause.code);
      assert.equal(error.cause, cause);
      return true;
    });

    const history = h.adapter.getHistory();
    assert.deepEqual(history.slice(0, before.length), before);
    // The user sends the message again, but only the history can say that the tools already ran.
    assert.equal(history.length, before.length + (afterTools ? 3 : 0));
    if (afterTools) {
      assert.equal(
        history.at(-1).parts[0].text,
        "[The request with these results failed, so you have not seen them]\n\n[read] ✓ OK\n\nTool result",
      );
    }
    assert.equal(h.transport.mock.callCount(), afterTools ? 3 : 2);
    assert.equal(h.errors.filter((message) => message.startsWith("Model Error")).length, 0);
    assert.deepEqual(h.messages, []);
    assert.equal(h.pop.mock.callCount(), 0);
    assert.equal(h.processor.api.pendingRequest, null);
  });

  test(`${phase}: interruption propagates unchanged without a recovery request`, { timeout: 2000 }, async (t) => {
    const interruption = new UserInterruptException("User chose another model");
    let step = 0;
    const h = harness(t, async () => {
      step += 1;
      if (afterTools && step === 1) return reply(TOOL_CALL);
      throw interruption;
    });
    const before = structuredClone(h.adapter.getHistory());

    await assert.rejects(h.processor.process("Current question"), (error) => error === interruption);

    const history = h.adapter.getHistory();
    assert.deepEqual(history.slice(0, before.length), before);
    // What the cancelled request carried stays for the next message: the tool results or the question.
    assert.equal(history.length, before.length + (afterTools ? 3 : 1));
    assert.equal(
      history.at(-1).parts[0].text,
      afterTools ? "[The user interrupted the turn]\n\n[read] ✓ OK\n\nTool result" : "Current question",
    );
    assert.equal(h.transport.mock.callCount(), afterTools ? 2 : 1);
    assert.deepEqual(h.errors, []);
    assert.deepEqual(h.messages, []);
    assert.equal(h.pop.mock.callCount(), 0);
  });

  test(
    `${phase}: a failed recovery is propagated without recursively retrying recovery`,
    { timeout: 2000 },
    async (t) => {
      let step = 0;
      const h = harness(t, async () => {
        step += 1;
        if (afterTools && step === 1) return reply(TOOL_CALL);
        return { data: { candidates: [{ finishReason: "SAFETY" }] } };
      });
      const before = structuredClone(h.adapter.getHistory());

      await assert.rejects(h.processor.process("Current question"), ModelSafetyError);

      assert.deepEqual(h.adapter.getHistory().slice(0, before.length), before);
      assert.equal(h.adapter.getHistory().length, before.length + (afterTools ? 3 : 0));
      if (afterTools) assert.match(h.adapter.getHistory().at(-1).parts[0].text, /\]\n\n\[read\] ✓ OK$/);
      assert.equal(h.transport.mock.callCount(), afterTools ? 3 : 2);
      assert.equal(h.errors.length, 1);
      assert.deepEqual(h.messages, []);
    },
  );
});

test("an interruption between tools tells the model what ran and what did not", async (t) => {
  const h = harness(t, async () => reply('Əwrite("a.txt", "1") Əread("b.txt") Əread()'));
  t.mock.method(h.processor.engine, "executeToolCall", async (name) => {
    h.calls.push(name);
    h.processor.cancelPendingTurn();
    return { response: "[a.txt] ✓ written", result: null };
  });

  await assert.rejects(h.processor.process("Current question"), UserInterruptException);

  assert.equal(h.calls.length, 1);
  assert.equal(h.transport.mock.callCount(), 1);
  const last = h.adapter.getHistory().at(-1);
  assert.equal(last.role, "user");
  assert.equal(
    last.parts[0].text,
    "[The user interrupted the turn]\n\n[a.txt] ✓ written\n\nNot executed: read, invalid call.",
  );
});

/** @type {Array<[string, string, string]>} */
const interruptedReplies = [
  ["with tool calls says that none ran", TOOL_CALL, "[The user interrupted the turn]\n\nNot executed: read."],
  ["without tool calls adds nothing", "Plain answer", "Plain answer"],
];
interruptedReplies.forEach(([label, text, expected]) => {
  test(`an interruption right after a reply ${label}`, async (t) => {
    const h = harness(t, async () => {
      // The cancellation arrives when the answer is already complete.
      h.processor.control.cancel();
      return reply(text);
    });
    await assert.rejects(h.processor.process("Current question"), UserInterruptException);
    assert.equal(h.calls.length, 0);
    assert.equal(h.adapter.getHistory().at(-1).parts[0].text, expected);
  });
});

test("results behind a safety block are not kept when its recovery is interrupted", async (t) => {
  const steps = [
    async () => reply(TOOL_CALL),
    async () => ({ data: { candidates: [{ finishReason: "SAFETY" }] } }),
    async () => {
      throw new UserInterruptException();
    },
  ];
  const h = harness(t, async () => steps.shift()());
  await assert.rejects(h.processor.process("Current question"), UserInterruptException);
  assert.equal(h.adapter.getHistory().at(-1).parts[0].text, "[The user interrupted the turn]\n\n[read] ✓ OK");
});

[400, 403, 413, 422, 401, 402, 404, 429, 500].forEach((status) => {
  const isRejected = [400, 403, 413, 422].includes(status);
  test(`HTTP ${status} after tools keeps ${isRejected ? "only their status" : "their results"}`, async (t) => {
    let isFailing = true;
    const h = harness(t, async () => {
      if (h.transport.mock.callCount() === 0) return reply('Əwrite("a.txt", "1") Əread("secret.txt")');
      // A request that is too long is sent again shorter, and that one does not fit either.
      if (isFailing) throw Object.assign(new Error("Request failed"), { response: { status, data: {} } });
      return reply("Going on");
    });
    h.adapter.retryHandler.maxRetries = 1;
    t.mock.method(h.processor.engine, "executeToolCall", async (name) => ({
      response: "",
      result: null,
      outcome: normalizeToolResult(name === "write" ? "Written" : "ENOENT: secret.txt", name === "write"),
    }));
    await assert.rejects(h.processor.process("Question"), { name: "APIError" });
    isFailing = false;
    await h.processor.process("Go on");
    const sent = h.transport.mock.calls
      .at(-1)
      .arguments[1].contents.slice(-2)
      .map(({ parts }) => parts[0].text);
    assert.equal(sent[1], "Go on");
    const [reason, ...rest] = sent[0].split("\n\n");
    assert.match(reason, isRejected ? /did not accept .* Do not repeat/ : /have not seen them/);
    assert.deepEqual(
      rest,
      isRejected
        ? ["[write] ✓ OK", "[read] ✗ ERROR"]
        : ["[write] ✓ OK", "Written", "[read] ✗ ERROR", "ENOENT: secret.txt"],
    );
  });
});

test("a message behind a safety block is not kept when its recovery is interrupted", async (t) => {
  const steps = [
    async () => ({ data: { candidates: [{ finishReason: "SAFETY" }] } }),
    async () => {
      throw new UserInterruptException();
    },
  ];
  const h = harness(t, async () => steps.shift()());
  const before = structuredClone(h.adapter.getHistory());
  await assert.rejects(h.processor.process("Blocked question"), UserInterruptException);
  assert.deepEqual(h.adapter.getHistory(), before);
});

test("a message interrupted before its request is sent stays for the next one", async (t) => {
  const h = harness(t, async () => reply("Answer"));
  h.processor.ui.inputQueue = ["Second question"];
  await assert.rejects(h.processor.process("First question"), UserInterruptException);
  assert.equal(h.transport.mock.callCount(), 0);
  h.processor.ui.inputQueue = [];
  await h.processor.process("Second question");
  assert.deepEqual(
    h.transport.mock.calls[0].arguments[1].contents.slice(-2).map(({ parts }) => parts[0].text),
    ["First question", "Second question"],
  );
});

test("a turn stopped by a limit also tells the model what it had done", async (t) => {
  const h = harness(t, async () => reply('Əread("a.txt") Əread("b.txt")'));
  h.processor.limits = { maxActions: 1 };
  await assert.rejects(h.processor.process("Question"), { name: "TurnLimitError" });
  assert.match(
    h.adapter.getHistory().at(-1).parts[0].text,
    /^\[The turn reached a limit[^\]]*\]\n\n\[read\] ✓ OK\n\nTool result\n\nNot executed: read\.$/,
  );
});

test("an unexpected failure in a batch does not claim that its calls did not run", async (t) => {
  const h = harness(t, async () => reply('Əwrite("a.txt", "1") Əread("b.txt")'));
  t.mock.method(h.processor.engine, "executeToolCall", async (name) => {
    if (name === "read") throw new Error("Defect");
    return { response: "", result: null, outcome: normalizeToolResult("") };
  });
  await assert.rejects(h.processor.process("Question"), /Defect/);
  assert.equal(h.adapter.getHistory().at(-1).role, "model");
});

test("the reset tool leaves an empty history, although it also stops the turn", async (t) => {
  const h = harness(t, async () => reply('Əread("a.txt") Əreset("Summary") Əread("b.txt")'));
  t.mock.method(h.processor.engine, "executeToolCall", async (name) => {
    if (name === "reset") {
      h.adapter.hardReset();
      h.processor.cancelPendingTurn();
    }
    return { response: "Tool result", result: null };
  });
  await assert.rejects(h.processor.process("Current question"), UserInterruptException);
  assert.deepEqual(h.adapter.getHistory(), []);
});

test("a turn after an interruption starts without results left from it", async (t) => {
  const answers = [TOOL_CALL, "Answer"];
  const h = harness(t, async () => reply(answers.shift()));
  t.mock.method(h.processor.engine, "executeToolCall", async () => {
    h.processor.cancelPendingTurn();
    return { response: "Tool result", result: null };
  });
  await assert.rejects(h.processor.process("First"), UserInterruptException);
  const { length } = h.adapter.getHistory();
  await h.processor.process("Second");
  assert.deepEqual(
    h.adapter
      .getHistory()
      .slice(length)
      .map(({ parts }) => parts[0].text),
    ["Second", "Answer"],
  );
});

test("failed requests restore history removed by context preparation", async (t) => {
  const cause = Object.assign(new Error("Bad request"), { response: { status: 400 } });
  const h = harness(t, async () => {
    throw cause;
  });
  /**
   * Forces context preparation to discard earlier messages.
   * @param {string} key - The configuration key.
   * @param {unknown} fallback - The default setting.
   * @returns {unknown} The context limit, output reserve or default.
   */
  h.adapter.configManager.get = (key, fallback) => {
    if (key === "context_window_limit") return 800;
    if (key === "max_tokens") return 1;
    return fallback;
  };
  h.adapter.getHistory()[0].parts[0].text = "Earlier question ".repeat(400);
  const before = structuredClone(h.adapter.getHistory());

  await assert.rejects(h.processor.process("Current question"), { name: "APIError", cause });

  assert.deepEqual(h.adapter.getHistory(), before);
  assert.equal(h.transport.mock.calls[0].arguments[1].contents.length, 1);
});

test("context preparation errors roll back the pending message before any HTTP request", async (t) => {
  const cause = new Error("Invalid context configuration");
  const h = harness(t, async () => reply("Unused"));
  const before = structuredClone(h.adapter.getHistory());
  t.mock.method(h.adapter, "_enforceContextLimit", () => {
    throw cause;
  });

  await assert.rejects(h.processor.process("Current question"), (error) => error === cause);

  assert.deepEqual(h.adapter.getHistory(), before);
  assert.equal(h.transport.mock.callCount(), 0);
});

test("transport error text does not trigger domain recovery", async (t) => {
  const cause = new Error("Response blocked by safety filters.");
  const h = harness(t, async () => {
    throw cause;
  });
  h.adapter.getHistory()[0].parts[0].text = "Earlier question ".repeat(400);
  const before = structuredClone(h.adapter.getHistory());

  await assert.rejects(h.processor.process("Current question"), { name: "APIError", cause });

  assert.deepEqual(h.adapter.getHistory(), before);
  assert.equal(h.transport.mock.callCount(), 1);
  assert.deepEqual(h.errors, []);
});

test("a transient network failure retries the same pending message and records one answer", async (t) => {
  const payloads = [];
  const h = harness(t, async (_url, payload) => {
    payloads.push(payload);
    if (payloads.length === 1) throw networkError();
    return reply("Answer");
  });
  const before = structuredClone(h.adapter.getHistory());

  await h.processor.process("Current question");

  assert.deepEqual(payloads[0], payloads[1]);
  assert.deepEqual(h.adapter.getHistory().slice(0, before.length), before);
  assert.equal(h.adapter.getHistory().length, before.length + 2);
  assert.equal(h.adapter.getHistory().at(-2).parts[0].text, "Current question");
  assert.deepEqual(h.messages, [{ nick: "agent", message: "Answer" }]);
});

[ModelSafetyError, ModelEmptyResponseError, UserInterruptException].forEach((ErrorType) => {
  test(`Gemini preserves the identity and cause of ${ErrorType.name}`, async (t) => {
    const cause = new Error("Original cause");
    const domainError = Object.assign(new ErrorType("Typed failure"), { cause });
    const h = harness(t, async () => {
      throw domainError;
    });
    const before = structuredClone(h.adapter.getHistory());

    await assert.rejects(h.adapter.sendMessage("Current question"), (error) => {
      assert.equal(error, domainError);
      assert.equal(error.cause, cause);
      return true;
    });

    assert.deepEqual(h.adapter.getHistory(), before);
    assert.equal(h.transport.mock.callCount(), 1);
  });
});

test("HTTP status and provider details survive wrapping with the original cause", async (t) => {
  const cause = Object.assign(new Error("HTTP failure"), {
    code: "ERR_BAD_REQUEST",
    response: { status: 400, data: { error: { message: "Provider details" } } },
  });
  const h = harness(t, async () => {
    throw cause;
  });
  const before = structuredClone(h.adapter.getHistory());

  await assert.rejects(h.processor.process("Current question"), (error) => {
    assert.equal(error.name, "APIError");
    assert.equal(error.message, "Provider details");
    assert.equal(error.cause, cause);
    assert.equal(error.response, cause.response);
    assert.equal(error.code, cause.code);
    return true;
  });

  assert.deepEqual(h.adapter.getHistory(), before);
  assert.equal(h.transport.mock.callCount(), 1);
  assert.deepEqual(h.errors, []);
});

test("independent turns do not inherit repetition history", async (t) => {
  const h = harness(t, async () => reply("same answer"));
  h.processor.repetitionDetector = new RepetitionDetector(2, 2);

  await h.processor.process("First question");
  await h.processor.process("Second question");

  assert.equal(h.transport.mock.callCount(), 2);
  assert.deepEqual(h.errors, []);
  assert.deepEqual(h.messages, [
    { nick: "agent", message: "same answer" },
    { nick: "agent", message: "same answer" },
  ]);
  assert.deepEqual(h.processor.repetitionDetector.buffer, ["same", "answer"]);
});

/**
 * Creates the response Gemini sends when it rejects a schwa call as a malformed native call.
 * @param {string} finishMessage - The provider message holding the rejected call.
 * @param {string} [text] - Text generated before the call.
 * @returns {object} The HTTP response.
 */
function malformed(finishMessage, text = "") {
  const candidate = { finishReason: "MALFORMED_FUNCTION_CALL", finishMessage, content: { parts: [{ text }] } };
  return { data: { candidates: [candidate] } };
}

// The first four messages were captured from gemini-3.1-flash-lite and gemini-3.5-flash-lite.
[
  { call: 'call:Əlist(".")', names: ["list"] },
  { call: 'call:list(".")ə', names: ["list"] },
  { call: 'call:Əglob(".paser-mini/**/*")\n', names: ["glob"] },
  { call: 'call:list(".")ə call:read("carta_vecinos.txt")ə', names: ["list", "read"] },
  { call: 'call:Əwrite("notes.txt", "ask: call:read(1)")ə', names: ["write"] },
].forEach(({ call, names }) => {
  test(`Gemini recovers the rejected call ${call.trim()}`, { timeout: 2000 }, async (t) => {
    let step = 0;
    const h = harness(t, async () => {
      step += 1;
      return step === 1 ? malformed(`Malformed function call: ${call}`) : reply("Done");
    });

    await h.processor.process("Current question");

    assert.deepEqual(
      h.calls.map(({ name }) => name),
      names,
    );
    assert.equal(h.transport.mock.callCount(), 2);
    assert.deepEqual(h.errors, []);
    assert.deepEqual(h.messages, [{ nick: "agent", message: "Done" }]);
    assert.equal(h.adapter.getHistory()[2].parts[0].text, "Current question");
  });
});

test("Gemini keeps the text written before a rejected call", async (t) => {
  let step = 0;
  const h = harness(t, async () => {
    step += 1;
    return step === 1 ? malformed('Malformed function call: call:Əlist(".")ə', "Let me look.") : reply("Done");
  });

  await h.processor.process("Current question");

  assert.equal(h.adapter.getHistory()[3].parts[0].text, 'Let me look.\nƏlist(".")ə');
  assert.equal(h.calls.length, 1);
});

test("a rejected call cut in half is reported to the model and never executed", async (t) => {
  let step = 0;
  const h = harness(t, async () => {
    step += 1;
    return step === 1 ? malformed('Malformed function call: call:Əwrite("notes.txt", "half of the') : reply("Done");
  });

  await h.processor.process("Current question");

  assert.deepEqual(h.calls, []);
  assert.deepEqual(h.messages, [{ nick: "agent", message: "Done" }]);
});

test("a rejected call in another syntax resends the message", async (t) => {
  let step = 0;
  const h = harness(t, async () => {
    step += 1;
    return step === 1 ? malformed('Malformed function call: call:default_api:list{path:"."}') : reply("Done");
  });

  await h.processor.process("Current question");

  assert.deepEqual(h.calls, []);
  assert.equal(h.errors.length, 1);
  assert.equal(h.adapter.getHistory().at(-2).parts[0].text, "Current question");
});

[
  { settings: {}, level: "medium", limit: 32768 },
  { settings: { thinking_level: "minimal" }, level: "minimal", limit: 17408 },
  { settings: { thinking_level: "low" }, level: "low", limit: 20480 },
  { settings: { thinking_level: "medium" }, level: "medium", limit: 32768 },
  { settings: { thinking_level: "high" }, level: "high", limit: 32768 },
  { settings: { thinking_level: "extreme" }, level: "medium", limit: 32768 },
  { settings: { thinking_level: "low", max_tokens: 2000 }, level: "low", limit: 2000 },
].forEach(({ settings, level, limit }) => {
  test(`Gemini output limit follows the thinking level: ${JSON.stringify(settings)}`, async (t) => {
    const payloads = [];
    const h = harness(t, async (_url, payload) => {
      payloads.push(payload);
      return reply("Answer");
    });
    const { get } = h.adapter.configManager;
    t.mock.method(h.adapter.configManager, "get", (key, fallback) => settings[key] ?? get(key, fallback));

    await h.processor.process("Current question");

    const { maxOutputTokens, thinkingConfig } = payloads[0].generationConfig;
    assert.equal(maxOutputTokens, limit);
    assert.deepEqual(thinkingConfig, { thinkingLevel: level });
    // The context reserve does not grow with the room given to thinking.
    assert.equal(h.adapter.getMaxOutputTokens(), settings.max_tokens ?? 4096);
  });
});

[
  { input: "", saved: [], channel: "info", message: /Thinking level: medium\. Available: minimal, low, medium, high/ },
  { input: " LOW ", saved: [["thinking_level", "low"]], channel: "info", message: /set to: low/ },
  { input: "extreme", saved: [], channel: "error", message: /Unknown thinking level/ },
].forEach(({ input, saved, channel, message }) => {
  test(`/think handles ${JSON.stringify(input)}`, async (t) => {
    const configManager = { get: t.mock.fn((_key, fallback) => fallback), save: t.mock.fn() };
    const ui = { displayInfo: t.mock.fn(), displayError: t.mock.fn() };

    await SystemCommands.handleThink(stub({ configManager }), stub(ui), input);

    assert.deepEqual(
      configManager.save.mock.calls.map((call) => call.arguments),
      saved,
    );
    const [shown, silent] = channel === "info" ? [ui.displayInfo, ui.displayError] : [ui.displayError, ui.displayInfo];
    assert.match(shown.mock.calls[0].arguments[0], message);
    assert.equal(silent.mock.callCount(), 0);
  });
});

test("a response stopped for its content is kept if it has text, and the user learns why", async (t) => {
  const h = harness(t, async () => ({
    data: { candidates: [{ content: { parts: [{ text: "Once upon a" }] }, finishReason: "RECITATION" }] },
  }));
  await h.processor.process("Tell me a story");
  assert.deepEqual(h.errors, ["Gemini stopped in the middle of the response (RECITATION)."]);
  assert.deepEqual(h.messages, [{ nick: "agent", message: "Once upon a" }]);
});

test("a response cut at the output limit is kept and reported", async (t) => {
  const h = harness(t, async () => ({
    data: {
      candidates: [{ finishReason: "MAX_TOKENS", content: { parts: [{ text: "Half an ans" }] } }],
      usageMetadata: { thoughtsTokenCount: 16000 },
    },
  }));

  await h.processor.process("Current question");

  assert.deepEqual(h.messages, [{ nick: "agent", message: "Half an ans" }]);
  assert.equal(h.errors.length, 1);
  assert.match(h.errors[0], /cut the response at the output limit \(16000 tokens used for thinking\)/);
});
