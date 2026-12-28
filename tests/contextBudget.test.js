import { test } from "node:test";
import assert from "node:assert/strict";
import { contextSettings, estimateContextTokens } from "../src/infrastructure/contextBudget.js";
import planContext from "../src/infrastructure/contextPlan.js";
import ChatManager from "../src/core/chatManager.js";
import TurnProcessor from "../src/core/turnProcessor.js";
import ExecutionEngine from "../src/core/executionEngine.js";
import SmartToolParser from "../src/core/smartParser.js";
import RepetitionDetector from "../src/core/repetitionDetector.js";

/**
 * @param {object[]} messages - Conversation.
 * @param {{limit: number, output: number, charsPerToken: number}} settings - Policy.
 * @param {string} system - Prompt.
 * @param {object} [extra] - Other fields of the request.
 * @returns {object[]} Messages that the request carries.
 */
const messagesToSend = (messages, settings, system, extra) => planContext(messages, settings, system, extra).messages;

const providers = [
  "gemini",
  "nvidia",
  "cohere",
  "zai",
  "groq",
  "cerebras",
  "cloudflare",
  "openrouter",
  "huggingface",
  "zenmux",
];

/**
 * Creates a real adapter with simulated transport and mutable local settings.
 * @param {import('node:test').TestContext} t - Mock owner.
 * @param {string} provider - Provider module.
 * @returns {Promise<object>} Adapter, settings and sent payloads.
 */
async function fixture(t, provider = "gemini") {
  const { default: Adapter } = await import(`../src/infrastructure/${provider}/adapter.js`);
  const settings = { context_window_limit: 0, max_tokens: 64, rpm_limit: 60000000 };
  const information = [];
  const adapter = new Adapter({
    ui: {
      displayInfo(message) {
        information.push(message);
      },
    },
    configManager: {
      get(key, fallback) {
        return settings[key] ?? fallback;
      },
    },
  });
  adapter.updateSystemInstruction("System prompt");
  const payloads = [];
  const data = {
    choices: [{ message: { content: "Answer" } }],
    candidates: [{ content: { parts: [{ text: "Answer" }] } }],
    message: { content: [{ text: "Answer" }] },
  };
  t.mock.method(adapter.client, "post", async (_url, payload) => {
    payloads.push(structuredClone(payload));
    return { data };
  });
  return { adapter, settings, payloads, information };
}

providers.forEach((provider) => {
  test(`${provider}: truncates oversized current input and continues through transport`, async (t) => {
    const { adapter, settings, payloads, information } = await fixture(t, provider);
    adapter.injectMessage("user", "Earlier question");
    adapter.injectMessage("model", "Earlier answer");
    settings.context_window_limit = adapter.getMaxOutputTokens() + 800;
    assert.equal(await adapter.sendMessage(`${"CURRENT_SOURCE_".repeat(2000)}LATEST_END`), "Answer");
    assert.equal(payloads.length, 1);
    const serialized = JSON.stringify(payloads[0]);
    assert.ok(serialized.includes("[Context truncated]"));
    assert.ok(serialized.includes("LATEST_END"));
    assert.ok(serialized.length < 4000);
    assert.ok(information.length > 0);
    assert.equal(await adapter.sendMessage("Short question"), "Answer");
    assert.equal(payloads.length, 2);
  });

  test(`${provider}: leaves complete older turns out of the request, but not out of the conversation`, async (t) => {
    const { adapter, settings, payloads, information } = await fixture(t, provider);
    await adapter.sendMessage("OLD_UNIT_".repeat(500));
    settings.context_window_limit = adapter.getMaxOutputTokens() + 900;
    const current = "const result = wholeFunction(); // Preserve every character";
    assert.equal(await adapter.sendMessage(current), "Answer");
    const payload = payloads.at(-1);
    const serialized = JSON.stringify(payload);
    assert.ok(serialized.includes(current));
    assert.ok(!serialized.includes("OLD_UNIT_"));
    assert.ok(!serialized.includes("contextTurn"));
    assert.match(serialized, /The oldest part of this conversation does not fit/);
    assert.deepEqual(information, [
      `Limit of ${settings.context_window_limit} tokens: the model receives the conversation without the 2 oldest messages. Nothing is erased.`,
    ]);

    const kept = JSON.stringify(adapter.getHistory());
    assert.ok(kept.includes("OLD_UNIT_".repeat(500)));
    assert.doesNotMatch(kept, /does not fit/);
    assert.equal(adapter.getHistory().filter((message) => message.role !== "system").length, 4);
    settings.context_window_limit = 0;
    await adapter.sendMessage("Now with a larger model");
    assert.ok(JSON.stringify(payloads.at(-1)).includes("OLD_UNIT_".repeat(500)));
  });

  test(`${provider}: truncates formatting overhead before transport`, async (t) => {
    const { adapter, settings, payloads } = await fixture(t, provider);
    settings.context_window_limit = adapter.getMaxOutputTokens() + 900;
    t.mock.method(adapter, "formatTextForPayload", (role, text) =>
      role === "system" ? text : "formatting".repeat(3000),
    );
    assert.equal(await adapter.sendMessage("Short question"), "Answer");
    assert.equal(payloads.length, 1);
    assert.ok(JSON.stringify(payloads[0]).includes("[Context truncated]"));
    assert.ok(JSON.stringify(payloads[0]).length < 4000);
    const { messages, contents, ...extra } = payloads[0];
    const input = estimateContextTokens(messages || contents, "", adapter.getCharsPerToken(), extra);
    assert.ok(input + adapter.getMaxOutputTokens() + 500 <= settings.context_window_limit);
  });
});

/**
 * @param {object} adapter - Real adapter.
 * @param {string} text - Part of a message.
 * @returns {string|undefined} Turn of the message, which is removed with all the others of that turn.
 */
const turnOf = (adapter, text) =>
  adapter.getHistory().find((message) => JSON.stringify(message).includes(text)).contextTurn;

providers.forEach((provider) => {
  test(`${provider}: removes older turns before what the user has just obtained`, async (t) => {
    const { adapter, settings, payloads } = await fixture(t, provider);
    /**
     * Adds the output of a command of the user, as `!` does before asking about it.
     * @param {string} output - Output.
     */
    const run = (output) => {
      adapter.injectMessage("user", [
        { type: "text", text: "User invoked ! ls" },
        { type: "text", text: output },
      ]);
    };
    run("FIRST_OUTPUT");
    await adapter.sendMessage("Explain it");
    await adapter.sendMessage("OLDER_TURN_".repeat(300));
    await adapter.sendMessage("RECENT_TURN_".repeat(100));
    run("LAST_OUTPUT_".repeat(300));
    settings.context_window_limit = adapter.getMaxOutputTokens() + 2600;
    await adapter.sendMessage("Explain the last one");
    const sent = JSON.stringify(payloads.at(-1));
    assert.ok(sent.includes("LAST_OUTPUT_".repeat(300)));
    assert.ok(sent.includes("RECENT_TURN_".repeat(100)));
    assert.doesNotMatch(sent, /FIRST_OUTPUT|OLDER_TURN_/);
  });
});

// Gemini, Cohere and the chat-completions protocol keep the conversation in three different ways.
["gemini", "cohere", "groq"].forEach((provider) => {
  test(`${provider}: every message has the turn where the model needs it`, async (t) => {
    const { adapter } = await fixture(t, provider);
    // An imported conversation has no turns, and it is removed at once.
    adapter.injectMessage("user", "Imported question");
    adapter.injectMessage("model", "Imported answer");
    adapter.injectMessage("user", "Output of a command");
    await adapter.sendMessage("First question");
    assert.equal(turnOf(adapter, "Imported question"), undefined);
    assert.equal(turnOf(adapter, "Imported answer"), undefined);
    assert.equal(turnOf(adapter, "Output of a command"), turnOf(adapter, "First question"));

    // Nobody answered the note about its tools nor the interrupted message: they go with the next one.
    await adapter.sendMessage("Second question");
    adapter.injectMessage("user", "Note about the tools");
    adapter.injectMessage("user", "Interrupted question");
    await adapter.sendMessage("Correction");
    assert.equal(turnOf(adapter, "Note about the tools"), turnOf(adapter, "Correction"));
    assert.equal(turnOf(adapter, "Interrupted question"), turnOf(adapter, "Correction"));
    assert.equal(adapter.getHistory().at(-1).contextTurn, turnOf(adapter, "Correction"));
    const turns = ["First question", "Second question", "Correction"].map((text) => turnOf(adapter, text));
    assert.equal(new Set(turns).size, 3);

    // `/paim` writes in the name of the model. Some providers join it to the previous answer.
    adapter.injectMessage("model", "Simulated answer");
    await adapter.sendMessage("Third question");
    assert.notEqual(turnOf(adapter, "Simulated answer"), undefined);

    // A conversation of another provider can end with a question, and some providers join the next one to it.
    adapter.continueConversation([{ role: "user", content: "Unanswered", contextTurn: "of the other provider" }]);
    await adapter.sendMessage("Fourth question");
    assert.equal(turnOf(adapter, "Fourth question"), adapter.getHistory().at(-1).contextTurn);
  });
});

test("a second request is refused until the first one ends", async (t) => {
  const { adapter } = await fixture(t);
  const first = adapter.sendMessage("First");
  await assert.rejects(adapter.sendMessage("Second"), /already active/);
  assert.equal(await first, "Answer");
  assert.equal(await adapter.sendMessage("Third"), "Answer");
});

test("truncation preserves structured blocks, pinned instructions and payload schemas", () => {
  const media = { inline_data: { mime_type: "image/png", data: "YWJj".repeat(1000) } };
  const messages = [
    { role: "system", content: "System rules ".repeat(1000) },
    { role: "developer", content: "Developer rules ".repeat(1000) },
    { role: "user", parts: [{ text: `HEAD${" output ".repeat(10000)}TAIL` }, media], contextTurn: "active" },
  ];
  const extra = { tools: [{ name: "example", description: "Schema ".repeat(1000) }] };
  const before = structuredClone({ messages, extra });
  const retained = messagesToSend(messages, contextSettings(1, 4096, 3.5), "", extra);
  assert.deepEqual(retained.slice(0, 2), messages.slice(0, 2));
  assert.deepEqual(retained[2].parts[1], media);
  assert.match(retained[2].parts[0].text, /^HEAD.*\[Context truncated\].*TAIL$/s);
  assert.equal(retained[2].contextTurn, "active");
  assert.deepEqual({ messages, extra }, before);
});

test("common normalization measures content, text and all parts and counts system once", () => {
  const shape = [[{ role: "user", content: "abcdefgh" }], [{ role: "user", text: "abcdefgh" }]];
  assert.equal(estimateContextTokens(shape[0], "system", 3.5), estimateContextTokens(shape[1], "system", 3.5));
  const messages = [{ role: "system", content: "system" }, ...shape[0]];
  assert.equal(estimateContextTokens(messages, "system", 3.5), estimateContextTokens(messages, "", 3.5));
  assert.ok(estimateContextTokens(messages, "different system", 3.5) > estimateContextTokens(messages, "", 3.5));
  const parts = [{ role: "user", parts: [{ text: "a".repeat(100) }, { text: "b".repeat(100) }] }];
  assert.ok(estimateContextTokens(parts, "", 3.5) > 200 / 3.5);
  const before = structuredClone(parts);
  assert.ok(estimateContextTokens(messagesToSend(parts, contextSettings(600, 64, 3.5), ""), "", 3.5) <= 100);
  assert.deepEqual(parts, before);
});

test("media and wire framing carry an explicit estimate, including extra tool schemas", () => {
  const image = [
    { role: "user", parts: [{ text: "Look" }, { inline_data: { mime_type: "image/png", data: "YWJj" } }] },
  ];
  const text = [{ role: "user", parts: [{ text: "Look" }] }];
  assert.ok(estimateContextTokens(image, "", 3.5) >= estimateContextTokens(text, "", 3.5) + 2048);
  assert.deepEqual(messagesToSend(image, contextSettings(1000, 64, 3.5), ""), image);
  assert.ok(estimateContextTokens(text, "", 3.5, { tools: "schema".repeat(500) }) > 800);
});

test("impossible local limits preserve instructions and allow a soft minimum", () => {
  const messages = [{ role: "user", content: "unchanged", contextTurn: "current" }];
  const before = structuredClone(messages);
  assert.deepEqual(messagesToSend(messages, contextSettings(1000, 64, 3.5), "system".repeat(1000)), messages);
  assert.deepEqual(messages, before);
  assert.equal(contextSettings(100, 64, 3.5).limit, 100);
  [0, -1, 1.5, Infinity, NaN, "12x", true, null, ""].forEach((value) => {
    assert.throws(() => contextSettings(8000, value, 3.5), /CONTEXT_CONFIG/);
  });
  assert.deepEqual(messagesToSend(messages, contextSettings(0, 64, 3.5), "x".repeat(10000)), messages);
});

test("an oversized tool result is shortened and the active turn continues", async (t) => {
  const { adapter, settings, payloads } = await fixture(t);
  await adapter.sendMessage("Older turn");
  settings.context_window_limit = 1000;
  adapter.beginContextTurn();
  t.after(() => adapter.endContextTurn());
  await adapter.sendMessage("Current original question");
  await adapter.sendMessage("Tool result");
  const current = adapter
    .getHistory()
    .filter((message) => message.contextTurn === adapter.getHistory().at(-1).contextTurn);
  assert.equal(current.length, 4);
  const calls = payloads.length;
  assert.equal(await adapter.sendMessage("Huge tool result".repeat(1000)), "Answer");
  assert.equal(payloads.length, calls + 1);
  assert.ok(JSON.stringify(payloads.at(-1)).includes("[Context truncated]"));
  assert.equal(await adapter.sendMessage("Continue with next tool result"), "Answer");
});

[{ maxActions: 2 }, { maxRequests: 2 }].forEach((limits) => {
  test(`OpenRouter resumes tools after ${JSON.stringify(limits)} with an 80000-token truncated history`, async (t) => {
    const { adapter, settings, payloads, information } = await fixture(t, "openrouter");
    settings.context_window_limit = 80000;
    adapter.currentModel = "baidu/ernie-5.5-flash-preview";
    const errors = [];
    const messages = [];
    Object.assign(adapter.ui, {
      model: { nickname: "agent" },
      inputQueue: [],
      displayError(message) {
        errors.push(message);
      },
      displayChatMessage(_nickname, message) {
        messages.push(message);
      },
      startToolMonitoring() {},
      endToolMonitoring() {},
    });
    let calls = 0;
    let resumed = false;
    let content = 'Əread("a")';
    const tools = {
      async read() {
        calls += 1;
        if (resumed) content = "finished";
        return `START${"large tool output ".repeat(25000)}END`;
      },
    };
    t.mock.method(adapter.client, "post", async (_url, payload) => {
      payloads.push(structuredClone(payload));
      return { data: { choices: [{ message: { content } }] } };
    });
    const parser = new SmartToolParser();
    const processor = new TurnProcessor(
      adapter,
      tools,
      parser,
      new ExecutionEngine(tools, parser, adapter.ui),
      adapter.ui,
      new RepetitionDetector(),
      limits,
    );

    await assert.rejects(processor.process("initial request"), { name: "TurnLimitError" });
    assert.equal(calls, 2);
    assert.ok(
      information.some((message) => /^Limit of 80000 tokens: .* with some long texts shortened\. /.test(message)),
    );
    assert.ok(JSON.stringify(payloads.at(-1)).includes("[Context truncated]"));
    const stoppedTurn = adapter.getHistory().at(-1).contextTurn;
    const previousRequests = payloads.length;
    resumed = true;
    content = 'Əread("a")';

    await processor.process("continue");

    assert.equal(calls, 3);
    assert.equal(payloads.length, previousRequests + 2);
    // The model learns what the stopped turn had done, joined to the new message.
    assert.match(payloads[previousRequests].messages.at(-1).content, /^\[The turn reached a limit[^]*\n\ncontinue$/);
    assert.notEqual(adapter.getHistory().at(-1).contextTurn, stoppedTurn);
    assert.deepEqual(messages, ["finished"]);
    assert.equal(errors.length, 1);
    assert.equal(processor.control, null);
  });
});

test("a turn with hundreds of steps goes on without the first ones", async (t) => {
  const { adapter, settings, payloads, information } = await fixture(t);
  settings.context_window_limit = 30000;
  adapter.beginContextTurn();
  t.after(() => adapter.endContextTurn());
  await adapter.sendMessage("Original task");
  const { contextTurn } = adapter.getHistory().at(-1);
  payloads.length = 0;
  // They are of one turn, so none of them is of an older one, and their texts cannot be shorter.
  for (let index = 0; index < 800; index += 1) {
    adapter.injectMessage(index % 2 ? "model" : "user", "x".repeat(128));
    adapter.getHistory().at(-1).contextTurn = contextTurn;
  }
  await adapter.sendMessage("Latest tool result");
  const { contents, ...extra } = payloads.at(-1);
  const total =
    estimateContextTokens(contents, "", adapter.getCharsPerToken(), extra) + adapter.getMaxOutputTokens() + 500;
  assert.ok(total <= 30000 && total > 20000, String(total));
  assert.match(
    contents[0].parts.map(({ text }) => text).join("\n"),
    /^Original task\n\[You have already worked on this/,
  );
  assert.equal(information.length, 1);
  assert.match(information[0], /^Limit of 30000 tokens: the model receives the conversation without the \d+ oldest/);
  const notices = information.length;
  await adapter.sendMessage("Next tool result");
  assert.equal(information.length, notices);
  assert.equal(payloads.length, 2);
  assert.ok(JSON.stringify(payloads.at(-1)).includes("Next tool result"));
  assert.equal(adapter.getHistory().length, 806);
});

test("a format that adds a lot of text is also said when it only removes messages", async (t) => {
  const { adapter, settings, information } = await fixture(t, "groq");
  settings.context_window_limit = 3000;
  const messages = Array.from({ length: 1000 }, (_, index) => ({
    role: index % 2 ? "assistant" : "user",
    content: "x",
  }));
  adapter._validateContextPayload({ messages });
  assert.equal(information.length, 1);
  assert.match(information[0], /the model receives the conversation without the \d+ oldest messages\. Nothing/);
});

test("a request that cannot be shorter is sent anyway, and it is said once in each turn", async (t) => {
  const { adapter, settings, payloads, information } = await fixture(t);
  adapter.updateSystemInstruction("Preserve these instructions. ".repeat(1000));
  settings.context_window_limit = 2000;
  const minimum = /^Limit of 2000 tokens: the shortest request takes ~\d+, .* It is sent anyway\.$/;
  for (const text of ["First", "Second"]) {
    information.length = 0;
    adapter.beginContextTurn();
    await adapter.sendMessage(text);
    await adapter.sendMessage("Tool result");
    adapter.endContextTurn();
    assert.equal(information.filter((message) => minimum.test(message)).length, 1);
  }
  assert.equal(payloads.length, 4);
});

test("history and formatted payload trimming share one notice through tool exchanges and retries", async (t) => {
  const { adapter, settings, payloads, information } = await fixture(t);
  settings.context_window_limit = 1000;
  adapter.beginContextTurn();
  t.after(() => adapter.endContextTurn());
  await adapter.sendMessage("Huge snapshot ".repeat(2000));
  await adapter.sendMessage("Another snapshot ".repeat(2000));
  assert.deepEqual(information, [
    "Limit of 1000 tokens: the model receives the conversation with some long texts shortened. Nothing is erased.",
  ]);
  const payload = structuredClone(payloads.at(-1));
  adapter._validateContextPayload(payload);
  adapter._validateContextPayload(payload);
  assert.equal(information.length, 1);
  settings.context_window_limit = 900;
  await adapter.sendMessage("Changed limit snapshot ".repeat(2000));
  assert.ok(information.some((message) => message.startsWith("Limit of 900 tokens:")));
});

test("text already at its preserved minimum is unchanged even above budget", () => {
  const messages = [{ role: "user", parts: [{ text: "x".repeat(128) }], contextTurn: "active" }];
  const retained = messagesToSend(messages, contextSettings(1, 64, 3.5), "");
  assert.equal(retained[0], messages[0]);
  assert.equal(retained[0].parts, messages[0].parts);
});

test("transport failure still restores history after truncation", async (t) => {
  const { adapter, settings } = await fixture(t, "nvidia");
  await adapter.sendMessage("Earlier question".repeat(500));
  settings.context_window_limit = adapter.getMaxOutputTokens() + 900;
  const before = structuredClone(adapter.getHistory());
  t.mock.method(adapter.client, "post", async () => {
    throw new Error("Transport failed");
  });
  t.mock.method(adapter.retryHandler, "execute", async (operation) => operation());
  await assert.rejects(adapter.sendMessage("Huge result".repeat(1000)), /Transport failed/);
  assert.deepEqual(adapter.getHistory(), before);
});

test("a failed request does not change what the next one leaves in the conversation", async (t) => {
  const { adapter, settings } = await fixture(t, "groq");
  await adapter.sendMessage("Earlier question".repeat(500));
  settings.context_window_limit = adapter.getMaxOutputTokens() + 900;
  const { post } = adapter.client;
  adapter.client.post = async () => {
    throw Object.assign(new Error("Transport failed"), { response: { status: 401 } });
  };
  await assert.rejects(adapter.sendMessage("Failed question"), /Transport failed/);
  adapter.client.post = post;
  settings.context_window_limit = 0;
  await adapter.sendMessage("Next question");
  const texts = adapter.getHistory().map(({ content }) => content.slice(0, 16));
  assert.deepEqual(texts, ["System prompt", "Earlier question", "Answer", "Next question", "Answer"]);
});

test("context usage indicator labels disabled limits and shares the reserve", async (t) => {
  const { adapter, settings } = await fixture(t);
  const manager = Object.create(ChatManager.prototype);
  manager.assistant = adapter;
  manager.systemInstruction = adapter.systemInstruction;
  manager.contextWindowLimit = 0;
  assert.match(manager.getTokenCount(), /local limit disabled/);
  assert.doesNotMatch(manager.getTokenCount(), /250000|%/);
  settings.context_window_limit = 8000;
  const usage = adapter.getContextUsage();
  assert.ok(manager.getTokenCount().includes(`~${usage.input + 564}/8000`));
  assert.match(manager.getTokenCount(), /564 reserved/);
});

test("small budgets are saved without changing history during validation", async (t) => {
  const { adapter } = await fixture(t);
  const manager = Object.create(ChatManager.prototype);
  manager.assistant = adapter;
  manager.contextWindowLimit = 0;
  let saved;
  /**
   * Records persistence without writing user configuration.
   * @param {string} key - Setting name.
   * @param {number} value - New limit.
   */
  manager.saveConfig = (key, value) => {
    saved = [key, value];
  };
  const before = structuredClone(adapter.getHistory());
  manager.setContextWindowLimit(50);
  assert.equal(manager.contextWindowLimit, 50);
  assert.deepEqual(saved, ["context_window_limit", 50]);
  assert.deepEqual(adapter.getHistory(), before);
});

test("shortening a text never leaves half an emoji", () => {
  // With some of these lengths, a cut falls inside a pair.
  ["", "a", "ab", "abc"].forEach((prefix) => {
    const message = { role: "user", content: `${prefix}${"🦉".repeat(20_000)}` };
    const [{ content }] = messagesToSend([message], contextSettings(6000, 1000, 4), "");
    assert.match(content, /\[Context truncated\]/);
    assert.ok(content.isWellFormed(), JSON.stringify(prefix));
  });
});

providers.forEach((provider) => {
  test(`${provider}: tiny budget and large system prompt never block sending`, async (t) => {
    const { adapter, settings, payloads } = await fixture(t, provider);
    const system = "Preserve these instructions. ".repeat(1000).trim();
    adapter.updateSystemInstruction(system);
    settings.context_window_limit = 1;
    assert.equal(await adapter.sendMessage("Large tool output ".repeat(1000)), "Answer");
    assert.ok(JSON.stringify(payloads[0]).includes(system));
    assert.ok(JSON.stringify(payloads[0]).includes("[Context truncated]"));
  });
});
