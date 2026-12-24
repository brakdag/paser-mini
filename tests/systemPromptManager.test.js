import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { SystemPromptManager } from "../src/core/systemPromptManager.js";
import mcpManager from "../src/infrastructure/mcpManager.js";
import logger from "../src/shared/logger.js";

test("prompt cache distinguishes instruction files with identical modification times", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "paser-prompt-cache-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  t.mock.method(mcpManager, "initialize", async () => {});
  t.mock.method(mcpManager, "getTools", () => ({}));
  t.mock.method(mcpManager, "getSchemas", () => ({}));
  const first = path.join(dir, "first.txt");
  const second = path.join(dir, "second.txt");
  await fs.writeFile(first, "First role");
  await fs.writeFile(second, "Second role");
  const timestamp = new Date("2026-01-01T00:00:00Z");
  await fs.utimes(first, timestamp, timestamp);
  await fs.utimes(second, timestamp, timestamp);
  const manager = new SystemPromptManager({ cacheDir: path.join(dir, "cache") });
  const initial = await manager.buildPrompt({ fileSystemInstruction: first, systemInstruction: "Base" });
  assert.match(initial.systemInstruction, /First role/);
  manager.saveCache();
  const next = await manager.buildPrompt({ fileSystemInstruction: second, systemInstruction: "Base" });
  assert.match(next.systemInstruction, /Second role/);
  assert.doesNotMatch(next.systemInstruction, /First role/);
  manager.saveCache();
  const cached = await manager.buildPrompt({ fileSystemInstruction: second, systemInstruction: "Base" });
  assert.equal(cached.systemInstruction, next.systemInstruction);
  assert.equal(manager._pendingCache, null);
  const stored = JSON.parse(await fs.readFile(manager.cacheFile, "utf8"));
  assert.ok(stored.dependencies.every((file) => path.isAbsolute(file)));
  assert.equal(stored.dependencies.at(-1), second);
  // A bundled source that moved would hash as missing and never invalidate the cache.
  await Promise.all(stored.dependencies.slice(0, 3).map((file) => fs.access(file)));
});

test("prompt cache detects changed contents with a preserved timestamp", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "paser-prompt-content-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  t.mock.method(mcpManager, "initialize", async () => {});
  t.mock.method(mcpManager, "getTools", () => ({}));
  t.mock.method(mcpManager, "getSchemas", () => ({}));
  const file = path.join(dir, "role.txt");
  await fs.writeFile(file, "Original role");
  const timestamp = new Date("2026-01-01T00:00:00Z");
  await fs.utimes(file, timestamp, timestamp);
  const manager = new SystemPromptManager({ cacheDir: path.join(dir, "cache") });
  const options = { fileSystemInstruction: file, systemInstruction: "Base" };
  await manager.buildPrompt(options);
  manager.saveCache();
  await fs.writeFile(file, "Modified role");
  await fs.utimes(file, timestamp, timestamp);
  const next = await manager.buildPrompt(options);
  assert.match(next.systemInstruction, /Modified role/);
  assert.doesNotMatch(next.systemInstruction, /Original role/);
});

test("disconnected MCP tools are removed from prompts without mutating the bundled registry", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "paser-prompt-mcp-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  t.mock.method(mcpManager, "initialize", async () => {});
  const tool = { execute() {} };
  let connected = true;
  t.mock.method(mcpManager, "getTools", () => (connected ? { mcp_fixture_echo: tool } : {}));
  t.mock.method(mcpManager, "getSchemas", () => (connected ? { mcp_fixture_echo: { properties: {} } } : {}));
  const manager = new SystemPromptManager({ cacheDir: path.join(dir, "cache") });
  const first = await manager.buildPrompt({ injectSystemInstruction: "Fixture role" });
  assert.equal(first.filteredTools.mcp_fixture_echo, tool);
  assert.match(first.systemInstruction, /mcp_fixture_echo/);
  manager.saveCache();
  connected = false;
  const next = await manager.buildPrompt({ injectSystemInstruction: "Fixture role" });
  assert.equal(next.filteredTools.mcp_fixture_echo, undefined);
  assert.doesNotMatch(next.systemInstruction, /mcp_fixture_echo/);
  const { AVAILABLE_TOOLS } = await import("../src/infrastructure/registry.js");
  assert.equal(AVAILABLE_TOOLS.mcp_fixture_echo, undefined);
});

test("prompt cache refreshes the date and changed schemas for an existing MCP tool", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "paser-prompt-refresh-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  t.mock.method(mcpManager, "initialize", async () => {});
  t.mock.method(mcpManager, "getTools", () => ({ mcp_fixture_echo() {} }));
  let description = "Original schema";
  t.mock.method(mcpManager, "getSchemas", () => ({
    mcp_fixture_echo: { description, properties: {} },
  }));
  let date = "Fixture day one";
  t.mock.method(Date.prototype, "toDateString", () => date);
  const manager = new SystemPromptManager({ cacheDir: path.join(dir, "cache") });
  const options = { injectSystemInstruction: "Fixture role" };
  const first = await manager.buildPrompt(options);
  assert.match(first.systemInstruction, /Original schema/);
  assert.match(first.systemInstruction, /Fixture day one/);
  manager.saveCache();

  description = "Updated schema";
  const updated = await manager.buildPrompt(options);
  assert.match(updated.systemInstruction, /Updated schema/);
  assert.doesNotMatch(updated.systemInstruction, /Original schema/);
  manager.saveCache();

  date = "Fixture day two";
  const nextDay = await manager.buildPrompt(options);
  assert.match(nextDay.systemInstruction, /Fixture day two/);
  assert.doesNotMatch(nextDay.systemInstruction, /Fixture day one/);
});

/**
 * Installs a stable empty MCP catalogue for prompt tests.
 * @param {import("node:test").TestContext} t - Test context.
 */
function emptyCatalog(t) {
  t.mock.method(mcpManager, "initialize", async () => {});
  t.mock.method(mcpManager, "getTools", () => ({}));
  t.mock.method(mcpManager, "getSchemas", () => ({}));
}

test("pure mode skips MCP discovery and drops any pending cache", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "paser-prompt-pure-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const initialize = t.mock.method(mcpManager, "initialize", async () => {});
  t.mock.method(mcpManager, "getTools", () => ({}));
  t.mock.method(mcpManager, "getSchemas", () => ({}));
  const manager = new SystemPromptManager({ cacheDir: path.join(dir, "cache") });
  await manager.buildPrompt({ injectSystemInstruction: "Role" });
  assert.notEqual(manager._pendingCache, null);
  const pure = await manager.buildPrompt({ pureMode: true });
  assert.deepEqual(pure, { systemInstruction: "", filteredTools: {}, pureMode: true });
  assert.equal(manager._pendingCache, null);
  assert.equal(initialize.mock.callCount(), 1);
});

test("composes the injected role and base instruction with the exact envelope, and uses the base alone without injection", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "paser-prompt-compose-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  emptyCatalog(t);
  const manager = new SystemPromptManager({ cacheDir: path.join(dir, "cache") });
  const bare = await manager.buildPrompt({ systemInstruction: "Only base" });
  assert.equal(bare.systemInstruction, "Only base");
  const composed = await manager.buildPrompt({ injectSystemInstruction: "Role text", systemInstruction: "Base text" });
  assert.equal(
    composed.systemInstruction,
    `PERSON AND ROLE:\nRole text\n\nCORE OPERATIONAL PROTOCOLS:\nBase text\n\n DATE:${new Date().toDateString()}`,
  );
  assert.equal(manager._pendingCache.filteredToolNames.length, Object.keys(composed.filteredTools).length);
});

test("TOOLS_AVAILABLE in an instruction file filters built-in tools and warns on malformed lists", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "paser-prompt-tools-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  emptyCatalog(t);
  const { AVAILABLE_TOOLS } = await import("../src/infrastructure/registry.js");
  const [keep] = Object.keys(AVAILABLE_TOOLS);
  const warnings = [];
  t.mock.method(logger, "warn", (message) => warnings.push(message));
  const file = path.join(dir, "role.txt");
  const manager = new SystemPromptManager({ cacheDir: path.join(dir, "cache") });

  await fs.writeFile(file, `Role\nTOOLS_AVAILABLE = ["${keep}"]\n`);
  const filtered = await manager.buildPrompt({ fileSystemInstruction: file, systemInstruction: "Base" });
  assert.deepEqual(Object.keys(filtered.filteredTools), [keep]);

  await fs.writeFile(file, "Role\nTOOLS_AVAILABLE = [not json]\n");
  const malformed = await manager.buildPrompt({ fileSystemInstruction: file, systemInstruction: "Base" });
  assert.deepEqual(Object.keys(malformed.filteredTools), Object.keys(AVAILABLE_TOOLS));
  assert.ok(warnings.some((message) => message.startsWith(`Could not parse TOOLS_AVAILABLE array in ${file}:`)));
});

test("a corrupt startup cache is reported and rebuilt, and a changed option invalidates the cache", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "paser-prompt-corrupt-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  emptyCatalog(t);
  const warnings = [];
  t.mock.method(logger, "warn", (message) => warnings.push(message));
  const manager = new SystemPromptManager({ cacheDir: path.join(dir, "cache") });
  await fs.mkdir(path.join(dir, "cache"), { recursive: true });
  await fs.writeFile(manager.cacheFile, "{not json");
  const rebuilt = await manager.buildPrompt({ injectSystemInstruction: "Role", systemInstruction: "Base" });
  assert.match(rebuilt.systemInstruction, /PERSON AND ROLE:\nRole/);
  assert.ok(warnings.some((message) => message.startsWith("Cache read failed, rebuilding:")));
  manager.saveCache();

  const changed = await manager.buildPrompt({ injectSystemInstruction: "Role", systemInstruction: "Other" });
  assert.match(changed.systemInstruction, /CORE OPERATIONAL PROTOCOLS:\nOther\n\n DATE:/);
});

test("a cache hit is used until rebuildCache forces fresh reads", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "paser-prompt-force-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  emptyCatalog(t);
  const manager = new SystemPromptManager({ cacheDir: path.join(dir, "cache") });
  await assert.rejects(manager.rebuildCache(), /was not initialized with options/);
  const options = { injectSystemInstruction: "Role", systemInstruction: "Base" };
  await manager.buildPrompt(options);
  manager.saveCache();
  const stored = JSON.parse(await fs.readFile(manager.cacheFile, "utf8"));
  stored.systemInstruction = "TAMPERED";
  await fs.writeFile(manager.cacheFile, JSON.stringify(stored));
  assert.equal((await manager.buildPrompt(options)).systemInstruction, "TAMPERED");
  const fresh = await manager.rebuildCache();
  assert.match(fresh.systemInstruction, /PERSON AND ROLE:\nRole/);
  assert.equal(manager._forceRebuild, false);
});

test("the default staff log is used as the injection when no file option is given", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "paser-prompt-staff-"));
  const previous = process.cwd();
  t.after(async () => {
    process.chdir(previous);
    await fs.rm(dir, { recursive: true, force: true });
  });
  emptyCatalog(t);
  await fs.mkdir(path.join(dir, ".paser-mini", "staff"), { recursive: true });
  await fs.writeFile(path.join(dir, ".paser-mini", "staff", "default.log"), "Staff role");
  process.chdir(dir);
  const manager = new SystemPromptManager({ cacheDir: path.join(dir, "cache") });
  const result = await manager.buildPrompt({ systemInstruction: "Base" });
  assert.match(result.systemInstruction, /^PERSON AND ROLE:\nStaff role\n\nCORE OPERATIONAL PROTOCOLS:\nBase/);
});

test("a cache record without its tool list is rebuilt instead of failing", async (t) => {
  emptyCatalog(t);
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "paser-prompt-incomplete-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const manager = new SystemPromptManager({ cacheDir: dir });
  const options = { systemInstruction: "Base" };
  await manager.buildPrompt(options);
  manager.saveCache();
  const { filteredToolNames, ...incomplete } = JSON.parse(await fs.readFile(manager.cacheFile, "utf8"));
  assert.ok(filteredToolNames.length > 0);
  await fs.writeFile(manager.cacheFile, JSON.stringify(incomplete));
  const rebuilt = await manager.buildPrompt(options);
  assert.deepEqual(Object.keys(rebuilt.filteredTools), filteredToolNames);
  assert.ok(manager._pendingCache);
});
