import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { INSTRUCTIONS_FILE, instructionsSection, readInstructions } from "../src/core/projectInstructions.js";
import { SystemPromptManager } from "../src/core/systemPromptManager.js";
import mcpManager from "../src/infrastructure/mcpManager.js";
import { startChat } from "./terminalHarness.js";

/**
 * Works in a temporary project during one test.
 * @param {import("node:test").TestContext} t - Test context.
 * @returns {{base: string, root: string}} Its folder, and the one that contains it.
 */
function project(t) {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "paser-instructions-")));
  const root = path.join(base, "project");
  fs.mkdirSync(root);
  const previous = process.cwd();
  process.chdir(root);
  t.after(() => {
    process.chdir(previous);
    fs.rmSync(base, { recursive: true, force: true });
  });
  t.mock.method(mcpManager, "initialize", async () => {});
  t.mock.method(mcpManager, "getTools", () => ({}));
  t.mock.method(mcpManager, "getSchemas", () => ({}));
  return { base, root };
}

test("the prompt ends with the instructions of the project", async (t) => {
  project(t);
  const manager = new SystemPromptManager();
  const { systemInstruction: usual } = await manager.buildPrompt({});
  assert.doesNotMatch(usual, /Project instructions/);

  fs.writeFileSync(INSTRUCTIONS_FILE, "\nRun `make test` before you finish.\n");
  const expected =
    "\n\n## Project instructions\nThe project has these instructions for agents in AGENTS.md. " +
    "Follow them, unless the user says otherwise.\n\nRun `make test` before you finish.";
  assert.equal((await manager.buildPrompt({})).systemInstruction, usual + expected);
  const alone = await manager.buildPrompt({ githubMode: true });
  assert.match(alone.systemInstruction, /GitHub mode[^]*## Project instructions[^]*make test/);
  // Who writes the whole prompt decides everything that it says.
  assert.equal((await manager.buildPrompt({ systemInstruction: "Only this" })).systemInstruction, "Only this");
  assert.equal((await manager.buildPrompt({ pureMode: true })).systemInstruction, "");

  fs.writeFileSync(INSTRUCTIONS_FILE, " \n");
  assert.equal((await manager.buildPrompt({})).systemInstruction, usual);
});

test("the instructions that the user did not accept stay out of the prompt", async (t) => {
  project(t);
  fs.writeFileSync(INSTRUCTIONS_FILE, "Accepted");
  const manager = new SystemPromptManager();
  Object.assign(manager, {
    trust: { allowsRole: () => false, allowsInstructions: (/** @type {string} */ text) => text === "Accepted" },
  });
  assert.match((await manager.buildPrompt({})).systemInstruction, /Accepted$/);
  fs.writeFileSync(INSTRUCTIONS_FILE, "Changed");
  assert.doesNotMatch((await manager.buildPrompt({})).systemInstruction, /Changed/);
});

test("long instructions say where the rest is", () => {
  // The first lines also count, or the model would read others.
  const lines = ["", "", ...Array.from({ length: 900 }, (_, index) => `Rule ${index + 1} of the project`)];
  const section = instructionsSection(lines.join("\n"));
  const [, next] = /\n\n\[It goes on: read\("AGENTS\.md", (\d+)\) shows the rest\.\]$/.exec(section) ?? [];
  assert.ok(Number(next) > 100, section.slice(-200));
  assert.ok(section.includes(`\n${lines[Number(next) - 2]}\n\n[It goes on`));
  assert.ok(!section.includes(lines[Number(next) - 1]));
  assert.ok(section.length < 10_500);
  const short = lines.slice(0, 20).join("\n");
  assert.ok(instructionsSection(short).endsWith(short));
  assert.match(instructionsSection("x".repeat(20_000)), /read\("AGENTS\.md", 1\)/);
});

test("a link cannot bring a private file into the prompt", (t) => {
  const { base, root } = project(t);
  fs.writeFileSync(path.join(base, "private.txt"), "secret");
  fs.writeFileSync(".env", "KEY=secret");
  fs.writeFileSync("CLAUDE.md", "Shared rules");
  /** @type {Array<[string, string|null]>} */
  const links = [
    ["../private.txt", null],
    [".env", null],
    ["missing.md", null],
    ["CLAUDE.md", "Shared rules"],
  ];
  links.forEach(([target, expected]) => {
    fs.symlinkSync(target, INSTRUCTIONS_FILE);
    assert.equal(readInstructions(root), expected, target);
    fs.unlinkSync(INSTRUCTIONS_FILE);
  });
});

test("the user decides once whether to use the instructions of a project", { timeout: 30000 }, async (t) => {
  const h = await startChat(t, ["Hello.", "Hello again."], {
    files: { "AGENTS.md": "Always answer in verse." },
    ready: /Allow all of it\?/,
  });
  assert.match(h.output, /- Instructions: AGENTS\.md tells the agent how to work: Always answer in verse\./);
  h.type("y");
  await h.until(/> $/);
  h.type("hi");
  await h.until(/Hello\./);
  assert.match(h.conversations[0][0].content, /## Project instructions[^]*Always answer in verse\.$/);
  h.type("/exit");
  await h.exit;

  const next = h.reopen();
  await next.until(/> $/);
  next.type("hi");
  await next.until(/Hello again\./);
  assert.doesNotMatch(next.output, /Allow all of it/);
  assert.match(h.conversations[1][0].content, /Always answer in verse\.$/);
});
