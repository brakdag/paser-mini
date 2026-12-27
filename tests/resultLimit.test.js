import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import SshCommands from "../src/core/commandHandlers/ssh.js";
import ExecutionEngine from "../src/core/executionEngine.js";
import limitResult, { MAX_RESULT_CHARS } from "../src/core/resultLimit.js";
import { SavedResults } from "../src/core/savedResults.js";
import SmartToolParser from "../src/core/smartParser.js";
import { normalizeToolResult, unsentBatchNote } from "../src/core/toolResult.js";
import TOOL_DEFINITIONS from "../src/infrastructure/toolDefinitions.js";
import { startChat } from "./terminalHarness.js";
import stub from "./stub.js";

const image = { type: "image", mimeType: "image/png", data: "YWJj" };

/**
 * @returns {{texts: string[], save: (text: string) => string}} Storage that only remembers what it receives.
 */
function memory() {
  const texts = [];
  return {
    texts,
    save(text) {
      return `saved-${texts.push(text)}.txt`;
    },
  };
}

/**
 * @param {object} t - Test context.
 * @returns {string} Temporary project.
 */
function temporaryProject(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "paser-results-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}

test("a result within the limit does not change, and one character more is cut", () => {
  const storage = memory();
  const exact = normalizeToolResult("x".repeat(MAX_RESULT_CHARS));
  assert.equal(limitResult(exact, storage), exact);
  assert.deepEqual(storage.texts, []);
  const { content } = limitResult(normalizeToolResult("x".repeat(MAX_RESULT_CHARS + 1)), storage);
  assert.match(content[0].text, /^\[Too long: 30,001 characters\./);
  assert.equal(storage.texts.length, 1);
});

test("a long result keeps complete lines from both ends and says where everything is", () => {
  const storage = memory();
  const lines = Array.from({ length: 50_000 }, (_, index) => `line ${index}`);
  const outcome = limitResult(normalizeToolResult(lines.join("\n"), false), storage);
  assert.equal(outcome.isError, true);
  assert.equal(outcome.content.length, 1);
  const [notice, ...shown] = outcome.content[0].text.split("\n");
  assert.equal(
    notice,
    "[Too long: 538,889 characters. Only the beginning and the end follow. The complete text is in saved-1.txt, for grep or tail.]",
  );
  assert.ok(outcome.content[0].text.length < MAX_RESULT_CHARS + 300);
  const cut = shown.findIndex((line) => line.startsWith("[..."));
  assert.deepEqual(shown.slice(0, cut), lines.slice(0, cut));
  assert.deepEqual(shown.slice(cut + 1), lines.slice(cut + 1 - shown.length));
  const omitted = lines.join("\n").length - shown.toSpliced(cut, 1).join("\n").length + 1;
  assert.equal(shown[cut], `[... ${omitted} characters omitted ...]`);
  assert.deepEqual(storage.texts, [lines.join("\n")]);
});

test("a very long line is cut anywhere, but never through an emoji", () => {
  // Three characters before the first emoji leave the cut inside a pair.
  const { text } = limitResult(normalizeToolResult(`ab\n${"🦉".repeat(40_000)}\nend`), memory()).content[0];
  assert.ok(text.isWellFormed());
  assert.ok(text.length > 29_000, "the line must not disappear for lack of breaks");
  assert.match(text, /\]\nab\n🦉+[^]*🦉\nend$/u);
});

test("text of every kind counts and is saved, while images stay out of the limit", () => {
  const storage = memory();
  const half = "x".repeat(16_000);
  const resource = { type: "resource", resource: { uri: "fixture:///notes", text: half } };
  const small = normalizeToolResult({
    content: [
      { ...image, data: "A".repeat(100_000) },
      { type: "text", text: half },
    ],
  });
  assert.equal(limitResult(small, storage), small);
  const outcome = limitResult(
    normalizeToolResult({ content: [{ type: "text", text: half }, image, resource], structuredContent: { total: 7 } }),
    storage,
  );
  assert.deepEqual(outcome.content[1], image);
  assert.equal(outcome.content.length, 2);
  assert.deepEqual(outcome.metadata, {});
  assert.match(outcome.content[0].text, /\[Tool metadata\] \{"structuredContent":\{"total":7\}\}$/);
  assert.deepEqual(storage.texts, [
    `${half}\n[Resource fixture:///notes]\n${half}\n[Tool metadata] {"structuredContent":{"total":7}}`,
  ]);
  // Remote data can also be long.
  const data = normalizeToolResult({ content: [], structuredContent: { rows: half + half } });
  assert.match(limitResult(data, storage).content[0].text, /^\[Too long: 32,0\d\d characters/);
});

test("a drawing for the terminal is never cut", () => {
  const storage = memory();
  const drawing = normalizeToolResult({ type: "QR_DISPLAY", content: "█".repeat(50_000) });
  assert.equal(limitResult(drawing, storage), drawing);
  assert.deepEqual(storage.texts, []);
});

test("a result that cannot be saved is cut all the same", () => {
  const storage = {
    save() {
      throw new Error("ENOSPC");
    },
  };
  const { text } = limitResult(normalizeToolResult("x".repeat(90_000)), storage).content[0];
  assert.match(text, /^\[Too long: 90,000 characters\. .* The rest could not be saved\.\]\nx+\n\[\.\.\. 60000/);
});

test("the note of a batch that was not sent still says where the complete text is", () => {
  const outcome = limitResult(normalizeToolResult("x".repeat(90_000)), memory());
  const note = unsentBatchNote("Reason", { results: [{ name: "url", outcome }], pending: [] });
  assert.ok(note.length < 21_000);
  assert.match(note, /saved-1\.txt/);
});

test("only the tools that return chosen files escape the common limit, and errors never do", async () => {
  const names = [...Object.keys(TOOL_DEFINITIONS), "mcp_server_tool"];
  const long = "x".repeat(MAX_RESULT_CHARS + 1000);
  const tools = Object.fromEntries(names.map((name) => [name, async () => long]));
  /** @returns {Promise<never>} A failure with a long explanation. */
  tools.write = async () => {
    throw new Error(long);
  };
  const ui = { bashEnabled: true, startToolMonitoring() {}, endToolMonitoring() {} };
  const engine = new ExecutionEngine(tools, new SmartToolParser(), ui);
  const results = await Promise.all(names.map((name) => engine.executeToolCall(name, {})));
  const complete = names.filter((_, index) => results[index].outcome.content[0].text === long);
  assert.deepEqual(complete, ["read", "tail", "index", "load"]);
  const cut = results.filter(({ outcome }) => /^\[Too long: 31,000/.test(outcome.content[0].text));
  assert.equal(cut.length, names.length - complete.length);
  cut.forEach(({ response }) => assert.ok(response.length < MAX_RESULT_CHARS + 400));
});

test("a long output of /ssh run reaches the model within the limit", async () => {
  const injected = [];
  const chatManager = {
    user: { nickname: "user" },
    assistant: {
      injectMessage(_role, content) {
        injected.push(content);
      },
    },
    /** @returns {Promise<void>} The explanation of the model, which does not matter here. */
    processTurn: () => Promise.resolve(),
  };
  const ui = {
    displayInfo() {},
    displayChatMessage() {},
    async withTerminal() {
      return { target: "host", code: 0, error: "", output: "remote line\n".repeat(20_000), truncated: false };
    },
  };
  await SshCommands.run(stub(chatManager), stub(ui), stub({ target: "host" }), "journalctl");
  assert.equal(injected[0].length, 1);
  assert.match(
    injected[0][0].text,
    /^\[Too long: 240,\d{3} .*\]\nRemote SSH host: host\nCommand: journalctl\nExit code: 0\n/,
  );
  assert.ok(injected[0][0].text.length < MAX_RESULT_CHARS + 300);
});

test("saved results are private, last as long as the application and clean up after a crash", (t) => {
  const root = temporaryProject(t);
  const directory = path.join(root, ".paser-mini", "results");
  fs.mkdirSync(directory, { recursive: true });
  const twoDaysAgo = new Date(Date.now() - 48 * 60 * 60 * 1000);
  const [abandoned, recent, foreign] = ["0123abcd-1.txt", "0123abce-1.txt", "notes.txt"].map((name) =>
    path.join(directory, name),
  );
  [abandoned, recent, foreign].forEach((file) => fs.writeFileSync(file, "text"));
  [abandoned, foreign].forEach((file) => fs.utimesSync(file, twoDaysAgo, twoDaysAgo));

  const results = new SavedResults({ root });
  const saved = ["first", "second"].map((text) => results.save(text));
  assert.equal(new Set(saved).size, 2);
  saved.forEach((file, index) => {
    assert.match(file, /^\.paser-mini\/results\/[0-9a-f]{8}-\d\.txt$/);
    assert.equal(fs.readFileSync(path.join(root, file), "utf8"), ["first", "second"][index]);
    // eslint-disable-next-line no-bitwise -- The permissions are the last bits of the mode.
    assert.equal(fs.statSync(path.join(root, file)).mode & 0o777, 0o600);
  });
  assert.deepEqual(
    [abandoned, recent, foreign].map((file) => fs.existsSync(file)),
    [false, true, true],
  );
  results.close();
  assert.deepEqual(fs.readdirSync(directory).sort(), ["0123abce-1.txt", "notes.txt"]);
  assert.throws(() => results.save("late"), /closing/);
  assert.deepEqual(fs.readdirSync(directory).sort(), ["0123abce-1.txt", "notes.txt"]);
});

test("results are never written outside the project", (t) => {
  const root = temporaryProject(t);
  const outside = temporaryProject(t);
  fs.mkdirSync(path.join(root, ".paser-mini"));
  fs.symlinkSync(outside, path.join(root, ".paser-mini", "results"));
  assert.throws(() => new SavedResults({ root }).save("text"), /outside of project root/);
  assert.deepEqual(fs.readdirSync(outside), []);
});

test(
  "the agent finds in the saved text what was left out, and nothing remains on exit",
  { timeout: 40000 },
  async (t) => {
    const PATH = /\.paser-mini\/results\/[0-9a-f]{8}-1\.txt/;
    /**
     * Reads what surrounds the line that grep found.
     * @param {string} message - Answer of grep.
     * @returns {string} Call.
     */
    const readAround = (message) => {
      const [, file, line] = /(\S+):(\d+): /.exec(message);
      return `Əread("${file}", ${Number(line) - 1}, ${Number(line) + 1})`;
    };
    const h = await startChat(
      t,
      [
        'Əexecute("seq 100000")',
        (message) => `Əgrep("^54321$", "${PATH.exec(message)[0]}")`,
        readAround,
        "Found it",
        "Explained",
      ],
      { config: { execute_enabled: true } },
    );
    h.type("Go");
    await h.until(/Found it/);
    assert.match(h.requests[1], /^\[execute\] ✓ OK\n\n\[Too long: 588,895 characters\./);
    assert.match(h.requests[1], /\n1\n2\n3\n[^]*\n99999\n100000\n$/);
    assert.doesNotMatch(h.requests[1], /\n54321\n/);
    assert.ok(h.requests[1].length < MAX_RESULT_CHARS + 300);
    const [saved] = PATH.exec(h.requests[1]);
    assert.match(h.requests[2], new RegExp(`${saved}:54321: 54321$`));
    assert.match(h.requests[3], /\[Lines 54320-54322 of 100000\.\]\n54320\n54321\n54322$/);
    assert.ok(fs.existsSync(path.join(h.project, saved)));
    // The user sees the whole output of an own command.
    h.type("! seq 200000 300000");
    await h.until(/Explained/);
    assert.match(h.output, /\n254321\r?\n/);
    assert.match(h.requests[4], /User invoked ! seq 200000 300000[^]*\[Too long: 700,007 characters\./);
    assert.doesNotMatch(h.requests[4], /\n254321\n/);
    h.type("/exit");
    assert.equal((await h.exit).exitCode, 0);
    assert.deepEqual(fs.readdirSync(path.join(h.project, ".paser-mini", "results")), []);
  },
);
