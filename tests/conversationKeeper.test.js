import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import ChatManager from "../src/core/chatManager.js";
import ConversationKeeper from "../src/core/conversationKeeper.js";
import ConversationStore from "../src/core/conversationStore.js";
import CerebrasAdapter from "../src/infrastructure/cerebras/adapter.js";
import GeminiAdapter from "../src/infrastructure/gemini/adapter.js";
import ProviderManager from "../src/infrastructure/providerManager.js";
import stub from "./stub.js";

/**
 * A computer where the application is opened several times in the same project.
 * @param {import("node:test").TestContext} t - Test context.
 * @returns {{open: (replies: Array<string|Error>, options?: object) => object, saved: () => object[]}} How to open a session, and what the next one would find.
 */
function computer(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "paser-keeper-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const store = () => new ConversationStore({ home, project: "/project" });
  /**
   * @param {Array<string|Error>} replies - Answers of the model, or failures.
   * @param {object} [options] - What changes from one session to another.
   * @param {typeof CerebrasAdapter|typeof GeminiAdapter} [options.Adapter] - Provider.
   * @param {object} [options.tools] - Tools.
   * @param {boolean} [options.pureMode] - Whether there are no tools.
   * @param {ConversationStore} [options.keepIn] - Where it saves the conversation.
   * @returns {object} Session, what the model receives and what the terminal shows.
   */
  const open = (replies, { Adapter = CerebrasAdapter, tools = {}, pureMode = false, keepIn = store() } = {}) => {
    const [payloads, shown, infos, errors, menus] = [[], [], [], [], []];
    const ui = {
      inputQueue: [],
      setBashEnabled() {},
      setCommandHandler() {},
      setRenderingMode() {},
      setIdentities(_user, model) {
        this.model = model;
      },
      displayChatMessage: (...message) => shown.push(message),
      displayInfo: (text) => infos.push(text),
      displayError: (text) => errors.push(text),
      displayMenu: (_title, rows) => menus.push(rows),
      displayThought() {},
      startToolMonitoring() {},
      endToolMonitoring() {},
      formatSystemMessage: (text) => text,
      getLogOpenedString: () => "",
    };
    const configManager = { get: (key, fallback) => (key === "rpm_limit" ? 60000000 : fallback), save() {} };
    const assistant = new Adapter({ ui: stub(ui), configManager });
    assistant.providerId = Adapter === GeminiAdapter ? "GEMINI" : "CEREBRAS";
    Object.assign(assistant.client, {
      post: async (_url, payload) => {
        payloads.push(payload);
        const text = replies.shift();
        if (text instanceof Error) throw text;
        return {
          data: { choices: [{ message: { content: text } }], candidates: [{ content: { parts: [{ text }] } }] },
        };
      },
    });
    const manager = new ChatManager({
      assistant,
      ui: stub(ui),
      configManager: stub(configManager),
      tools,
      systemInstruction: "POLICY",
      pureMode,
      user: { nickname: "human" },
      model: { nickname: "bot", name: "fixture", temperature: 0.7 },
    });
    manager.providerManager = new ProviderManager();
    manager.loop.conversation = new ConversationKeeper(manager, keepIn);
    /**
     * Writes some lines, one after the other, and closes the session.
     * @param {Array<string|null|(() => string)>} lines - What the user writes.
     * @param {object} [conversation] - Conversation to go on with.
     * @returns {Promise<void>} The session has ended.
     */
    const write = async (lines, conversation) => {
      Object.assign(ui, {
        requestInput() {
          const line = lines.shift() ?? null;
          return typeof line === "function" ? line() : line;
        },
      });
      await manager.run(null, conversation);
    };
    return { manager, assistant, write, payloads, shown, infos, errors, menus };
  };
  return { open, saved: () => store().saved().toArray() };
}

const NOTE =
  "[The user closed this conversation and has opened it again. Files may have changed since then: read them again before you change them.]";

test("a closed conversation goes on where it was, also with another provider", async (t) => {
  const { open, saved } = computer(t);
  const tools = { read: async () => "hello" };
  const first = open(['On it. Əread("note.txt")', "It says hello."], { tools });
  await first.write(["read the note"]);
  assert.equal(first.manager.loop.conversation.isSaved, true);
  const [conversation, ...others] = saved();
  assert.deepEqual(others, []);
  assert.equal(conversation.title, "read the note");

  const second = open(["Still hello."], { Adapter: GeminiAdapter, tools });
  await second.write(["and now?"], conversation);
  assert.match(
    second.infos[0],
    /^Going on with the conversation of \d{1,2} \w+, \d\d:\d\d\. GEMINI will receive all of it, ~\d+ tokens\.$/,
  );
  const [question, answer, ...later] = second.shown;
  assert.deepEqual(
    [question.slice(0, 2), answer.slice(0, 2)],
    [
      ["human", "read the note"],
      ["bot", "It says hello."],
    ],
  );
  [question, answer].forEach(([, , time]) => assert.match(time, /^\d\d:\d\d$/));
  assert.deepEqual(
    later.map(([nickname, text]) => [nickname, text]),
    [
      ["human", "and now?"],
      ["bot", "Still hello."],
    ],
  );
  const [{ contents, systemInstruction }] = second.payloads;
  assert.equal(systemInstruction.parts[0].text, "POLICY");
  assert.deepEqual(
    contents.map(({ role, parts }) => [role, parts[0].text]),
    [
      ["user", "read the note"],
      ["model", 'On it. Əread("note.txt")'],
      ["user", "[read] ✓ OK\n\nhello"],
      ["model", "It says hello."],
      ["user", NOTE],
      ["user", "and now?"],
    ],
  );

  // It is still the same conversation, and not a copy.
  const [longer, ...copies] = saved();
  assert.deepEqual(copies, []);
  assert.equal(longer.title, "read the note");
  assert.deepEqual(
    longer.ending.map(({ text }) => text),
    ["and now?", "Still hello."],
  );
});

test("a session that dies while a tool runs only loses its result", async (t) => {
  const { open, saved } = computer(t);
  const found = [];
  const tools = {
    async write() {
      found.push(...saved());
      return "written";
    },
  };
  await open(["Hi.", 'Writing it. Əwrite("a.txt", "text")', "Done."], { tools }).write(["hello", "write a file"]);
  const [atDeath] = found;
  assert.deepEqual(
    atDeath.ending.map(({ role, text }) => [role, text]),
    [
      ["user", "write a file"],
      ["assistant", "Writing it."],
    ],
  );
  const next = open(["I will check it."], { tools });
  await next.write(["go on"], atDeath);
  assert.equal(
    next.payloads[0].messages.at(-1).content,
    `${NOTE.slice(0, -1)} The session ended before you received the results of write: they may have run or not.]\n\ngo on`,
  );
});

test("opening a conversation without writing anything does not change it", async (t) => {
  const { open, saved } = computer(t);
  await open(["Answer"]).write(["question"]);
  const [before] = saved();
  const session = open([]);
  await session.write(["/think high", "/nick Ana"], before);
  assert.deepEqual(saved(), [before]);
  assert.equal(session.manager.loop.conversation.isSaved, true);
});

test("without tools, the model receives nothing about the files", async (t) => {
  const { open, saved } = computer(t);
  await open(["Answer"], { pureMode: true }).write(["question"]);
  const next = open(["Another answer"], { pureMode: true });
  await next.write(["another question"], saved()[0]);
  assert.deepEqual(
    next.payloads[0].messages.slice(1).map(({ content }) => content),
    ["question", "Answer", "another question"],
  );
});

test("a conversation starts with a question, and /reset starts another one", async (t) => {
  const { open, saved } = computer(t);
  const silent = open([]);
  await silent.write(["/execute on", "/paim I am the model", "/reset"]);
  assert.deepEqual(saved(), []);
  assert.equal(silent.manager.loop.conversation.isSaved, false);

  const h = open(["One.", "Two.", "Three."]);
  await h.write(["first", "/execute on", "still the first", "/reset", "second"]);
  const conversations = saved();
  assert.deepEqual(conversations.map(({ title }) => title).sort(), ["first", "second"]);
  const { ending, messages } = conversations.find(({ title }) => title === "first");
  assert.deepEqual(
    ending.map(({ text }) => text),
    ["still the first", "Two."],
  );
  assert.equal(messages.filter(({ content }) => /execute is enabled/.test(String(content))).length, 1);
});

test("the end of a conversation is the last question that the model received", async (t) => {
  const { open, saved } = computer(t);
  const failure = Object.assign(new Error("Bad request"), { response: { status: 400, data: {} } });
  const h = open(["One.", failure]);
  const texts = () => saved()[0].ending.map(({ text }) => text);
  await h.write(["first", "lost", "/connect groq", "/help"]);
  assert.match(h.errors[0], /Bad request/);
  assert.equal(h.manager.assistant.providerId, "GROQ");
  assert.deepEqual(texts(), ["first", "One."]);

  const other = open(["Two."]);
  // The second message is interrupted before the model answers it.
  other.assistant.client.post = async (_url, _payload, { signal }) => {
    if (other.payloads.push(null) === 1) return { data: { choices: [{ message: { content: "Two." } }] } };
    queueMicrotask(() => other.manager.loop.interrupt());
    return new Promise((_, reject) => {
      signal.addEventListener("abort", () => reject(new Error("canceled")), { once: true });
    });
  };
  await other.write(["second", "interrupted"], saved()[0]);
  assert.deepEqual(texts(), ["interrupted"]);
  assert.equal(saved()[0].messages.at(-1).content, "interrupted");
});

test("/continue offers the other conversations, by number or from a menu", async (t) => {
  const { open, saved } = computer(t);
  const alone = open(["Nothing yet."]);
  await alone.write(["the only one", "/continue"]);
  assert.deepEqual(alone.infos, ["There is no other conversation saved in this project."]);

  await open(["Older."]).write([`${"a very long   title ".repeat(10)}🦊`]);
  const h = open(["Current.", "Back again."]);
  const before = saved().map(({ title }) => title);
  assert.equal(before.length, 2);
  const position = before.indexOf("the only one");
  await h.write([
    "current",
    ...["/continue 2", "/continue one", "/continue", "nonsense", "/continue", null],
    ...["/continue", String(position), "go on"],
  ]);
  assert.equal(h.menus.length, 3);
  assert.match(h.menus[0][position], /^\d{1,2} \w+, \d\d:\d\d {2}the only one$/);
  assert.match(h.menus[0][1 - position], / {2}a very long title a very long title a very long ti$/);
  const invalid = "Invalid conversation. Use its number in the menu of /continue.";
  assert.deepEqual(h.errors, [invalid, invalid, invalid]);
  assert.deepEqual(
    h.payloads
      .at(-1)
      .messages.slice(1)
      .map(({ content }) => content),
    ["the only one", "Nothing yet.", `${NOTE}\n\ngo on`],
  );
  // The one that was in progress stays saved.
  assert.deepEqual(
    saved()
      .map(({ title, ending }) => `${title.slice(0, 12)}: ${ending[1].text}`)
      .sort(),
    ["a very long : Older.", "current: Current.", "the only one: Back again."],
  );
});

test("a conversation that cannot be saved goes on, and the user learns it once", async (t) => {
  const { open } = computer(t);
  const keepIn = new ConversationStore({ home: "/dev/null", project: "/project" });
  const h = open(["One.", "Two."], { keepIn });
  await h.write(["first", "second"]);
  assert.equal(h.payloads.length, 2);
  assert.equal(h.errors.length, 1);
  assert.match(h.errors[0], /^This conversation is not being saved: ENOTDIR/);
  assert.equal(h.manager.loop.conversation.isSaved, false);
});
