import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import parseCliOptions from "../src/core/cliOptions.js";
import { SystemPromptManager } from "../src/core/systemPromptManager.js";
import mcpManager from "../src/infrastructure/mcpManager.js";
import logger from "../src/shared/logger.js";

/**
 * Installs a stable empty MCP catalogue for prompt tests.
 * @param {import("node:test").TestContext} t - Test context.
 */
function emptyCatalog(t) {
  t.mock.method(mcpManager, "initialize", async () => {});
  t.mock.method(mcpManager, "getTools", () => ({}));
  t.mock.method(mcpManager, "getSchemas", () => ({}));
}

/**
 * Creates a temporary directory that the test removes, and works in it as the project.
 * @param {import("node:test").TestContext} t - Test context.
 * @returns {Promise<string>} Its path.
 */
async function project(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "paser-prompt-"));
  const previous = process.cwd();
  t.after(async () => {
    process.chdir(previous);
    await fs.rm(dir, { recursive: true, force: true });
  });
  process.chdir(dir);
  return dir;
}

test("the instruction file is read each time, also if its date did not change", async (t) => {
  emptyCatalog(t);
  const file = path.join(await project(t), "role.txt");
  const timestamp = new Date("2026-01-01T00:00:00Z");
  const options = { fileSystemInstruction: file, systemInstruction: "Base" };
  await fs.writeFile(file, "Original role");
  await fs.utimes(file, timestamp, timestamp);
  const manager = new SystemPromptManager();
  assert.match((await manager.buildPrompt(options)).systemInstruction, /Original role/);
  await fs.writeFile(file, "Modified role");
  await fs.utimes(file, timestamp, timestamp);
  const next = await manager.buildPrompt(options);
  assert.match(next.systemInstruction, /Modified role/);
  assert.doesNotMatch(next.systemInstruction, /Original role/);
});

test("no copy of the prompt is read from the project or saved in it", async (t) => {
  // The project could bring that copy, and replace the prompt without the approval of the user.
  emptyCatalog(t);
  const dir = await project(t);
  const read = t.mock.method(fs, "readFile");
  await new SystemPromptManager().buildPrompt({ systemInstruction: "Base" });
  assert.deepEqual(
    read.mock.calls.map(({ arguments: [file] }) => file),
    [],
  );
  assert.deepEqual(await fs.readdir(dir), []);
});

test("disconnected MCP tools are removed from prompts without mutating the bundled registry", async (t) => {
  t.mock.method(mcpManager, "initialize", async () => {});
  const tool = { execute() {} };
  let connected = true;
  t.mock.method(mcpManager, "getTools", () => (connected ? { mcp_fixture_echo: tool } : {}));
  t.mock.method(mcpManager, "getSchemas", () => (connected ? { mcp_fixture_echo: { properties: {} } } : {}));
  const manager = new SystemPromptManager();
  const first = await manager.buildPrompt({ injectSystemInstruction: "Fixture role" });
  assert.equal(first.filteredTools.mcp_fixture_echo, tool);
  assert.match(first.systemInstruction, /mcp_fixture_echo/);
  connected = false;
  const next = await manager.buildPrompt({ injectSystemInstruction: "Fixture role" });
  assert.equal(next.filteredTools.mcp_fixture_echo, undefined);
  assert.doesNotMatch(next.systemInstruction, /mcp_fixture_echo/);
  const { AVAILABLE_TOOLS } = await import("../src/infrastructure/registry.js");
  assert.equal(AVAILABLE_TOOLS.mcp_fixture_echo, undefined);
});

test("each prompt has the date of today and the current schemas of the MCP tools", async (t) => {
  t.mock.method(mcpManager, "initialize", async () => {});
  t.mock.method(mcpManager, "getTools", () => ({ mcp_fixture_echo() {} }));
  let description = "Original schema";
  t.mock.method(mcpManager, "getSchemas", () => ({
    mcp_fixture_echo: { description, properties: {} },
  }));
  let date = "Fixture day one";
  t.mock.method(Date.prototype, "toDateString", () => date);
  const manager = new SystemPromptManager();
  const options = { injectSystemInstruction: "Fixture role" };
  const first = await manager.buildPrompt(options);
  assert.match(first.systemInstruction, /Original schema/);
  assert.match(first.systemInstruction, /Fixture day one/);

  description = "Updated schema";
  const updated = await manager.buildPrompt(options);
  assert.match(updated.systemInstruction, /Updated schema/);
  assert.doesNotMatch(updated.systemInstruction, /Original schema/);

  date = "Fixture day two";
  const nextDay = await manager.buildPrompt(options);
  assert.match(nextDay.systemInstruction, /Fixture day two/);
  assert.doesNotMatch(nextDay.systemInstruction, /Fixture day one/);
});

test("pure mode skips MCP discovery", async (t) => {
  const initialize = t.mock.method(mcpManager, "initialize", async () => {});
  const pure = await new SystemPromptManager().buildPrompt({ pureMode: true, injectSystemInstruction: "Role" });
  assert.deepEqual(pure, { systemInstruction: "", filteredTools: {}, pureMode: true });
  assert.equal(initialize.mock.callCount(), 0);
});

test("composes the injected role and base instruction with the exact envelope, and uses the base alone without injection", async (t) => {
  emptyCatalog(t);
  await project(t);
  const manager = new SystemPromptManager();
  const bare = await manager.buildPrompt({ systemInstruction: "Only base" });
  assert.equal(bare.systemInstruction, "Only base");
  const composed = await manager.buildPrompt({ injectSystemInstruction: "Role text", systemInstruction: "Base text" });
  assert.equal(
    composed.systemInstruction,
    `PERSON AND ROLE:\nRole text\n\nCORE OPERATIONAL PROTOCOLS:\nBase text\n\n DATE:${new Date().toDateString()}`,
  );
});

test("TOOLS_AVAILABLE in an instruction file filters built-in tools and warns on malformed lists", async (t) => {
  emptyCatalog(t);
  const { AVAILABLE_TOOLS } = await import("../src/infrastructure/registry.js");
  const [keep] = Object.keys(AVAILABLE_TOOLS);
  const warnings = [];
  t.mock.method(logger, "warn", (message) => warnings.push(message));
  const file = path.join(await project(t), "role.txt");
  const manager = new SystemPromptManager();

  await fs.writeFile(file, `Role\nTOOLS_AVAILABLE = ["${keep}"]\n`);
  const filtered = await manager.buildPrompt({ fileSystemInstruction: file, systemInstruction: "Base" });
  assert.deepEqual(Object.keys(filtered.filteredTools), [keep]);

  await fs.writeFile(file, "Role\nTOOLS_AVAILABLE = [not json]\n");
  const malformed = await manager.buildPrompt({ fileSystemInstruction: file, systemInstruction: "Base" });
  assert.deepEqual(Object.keys(malformed.filteredTools), Object.keys(AVAILABLE_TOOLS));
  assert.ok(warnings.some((message) => message.startsWith(`Could not parse TOOLS_AVAILABLE array in ${file}:`)));
});

test("rebuildPrompt uses the options of the session and what changed on disk", async (t) => {
  emptyCatalog(t);
  const file = path.join(await project(t), "role.txt");
  const manager = new SystemPromptManager();
  await assert.rejects(manager.rebuildPrompt(), /was not initialized with options/);
  await fs.writeFile(file, "Role one");
  await manager.buildPrompt({ fileSystemInstruction: file, systemInstruction: "Base" });
  await fs.writeFile(file, "Role two");
  const rebuilt = await manager.rebuildPrompt();
  assert.match(rebuilt.systemInstruction, /^PERSON AND ROLE:\nRole two\n\nCORE OPERATIONAL PROTOCOLS:\nBase\n/);
});

test("the default staff log is used as the injection when no file option is given", async (t) => {
  emptyCatalog(t);
  const dir = await project(t);
  await fs.mkdir(path.join(dir, ".paser-mini", "staff"), { recursive: true });
  await fs.writeFile(path.join(dir, ".paser-mini", "staff", "default.log"), "Staff role");
  const result = await new SystemPromptManager().buildPrompt({ systemInstruction: "Base" });
  assert.match(result.systemInstruction, /^PERSON AND ROLE:\nStaff role\n\nCORE OPERATIONAL PROTOCOLS:\nBase/);
});

test("the model is asked to say what it found before its calls, for the session log", async (t) => {
  emptyCatalog(t);
  await project(t);
  const { systemInstruction } = await new SystemPromptManager().buildPrompt({});
  assert.match(systemInstruction, /\n\* Before your calls, write one short sentence: what you found, .+ session\.log/);
});

test("only the GitHub mode tells the model that it works alone on an issue", async (t) => {
  emptyCatalog(t);
  const directory = await project(t);
  /**
   * @param {string[]} args - Command-line arguments.
   * @returns {Promise<string>} System prompt of that session.
   */
  const promptFor = async (args) => {
    const options = parseCliOptions(["node", "paser-mini", ...args]);
    return (await new SystemPromptManager().buildPrompt(options)).systemInstruction;
  };
  const alone = "You work alone on one issue, and nobody can answer until you finish.";
  const github = await promptFor(["--github-mode"]);
  assert.ok(
    github.endsWith(`

## GitHub mode
${alone}
- Before you change files, publish a short plan with post(issue_number, body).
- Your last message is published in the issue by itself, so do not post it. Say what you changed, what you could not check and what is left.`),
    github.slice(-500),
  );
  // The arguments are the ones that the catalog shows.
  assert.match(github, /\npost\(issue_number, body, repo\?\) /);
  assert.doesNotMatch(await promptFor([]), /GitHub mode/);
  assert.doesNotMatch(await promptFor(["--pipeline"]), /GitHub mode/);
  assert.equal(await promptFor(["--github-mode", "--no-system-instruction"]), "");
  assert.equal(await promptFor(["--github-mode", "--system-instruction", "Only this"]), "Only this");

  // A role can leave the model without the tool that publishes the plan.
  const role = path.join(directory, "role.md");
  await fs.writeFile(role, 'TOOLS_AVAILABLE = ["read", "write"]');
  const limited = await promptFor(["--github-mode", "--file-system-instruction", role]);
  assert.ok(limited.includes(alone));
  assert.doesNotMatch(limited, /post\(|short plan/);
  assert.match(limited, /\n- Your last message is published in the issue by itself/);
});
