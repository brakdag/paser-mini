import { test } from "node:test";
import assert from "node:assert/strict";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import CommandHandler from "../src/core/commandHandler.js";
import mcpManager from "../src/infrastructure/mcpManager.js";
import promptManager from "../src/core/systemPromptManager.js";
import stub from "./stub.js";

/**
 * Creates an isolated project directory with an mcp.json file and mocks the working directory.
 * @param {object} t - The test context used for mocks and cleanup.
 * @param {object|string|null} config - The mcp.json content, or null to leave the file missing.
 * @returns {Promise<string>} The configuration file path inside the temporary project.
 */
async function projectWithConfig(t, config) {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), "paser-mcp-cmd-"));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  t.mock.method(process, "cwd", () => root);
  const configPath = path.join(root, ".paser-mini", "config", "mcp.json");
  if (config !== null) {
    await fsp.mkdir(path.dirname(configPath), { recursive: true });
    await fsp.writeFile(configPath, typeof config === "string" ? config : JSON.stringify(config, null, 2), "utf8");
  }
  return configPath;
}

/**
 * Mocks the MCP manager and the prompt so no real server is touched.
 * @param {object} t - The test context used for mocks.
 * @returns {{disconnect: object, rebuild: object}} The recorded mocks.
 */
function mockRuntime(t) {
  const disconnect = t.mock.method(mcpManager, "disconnectServer", async () => {});
  const rebuild = t.mock.method(promptManager, "rebuildPrompt", async () => ({
    systemInstruction: "",
    filteredTools: {},
    pureMode: false,
  }));
  return { disconnect, rebuild };
}

/**
 * Creates a chat manager stub and a UI that records every message.
 * @param {object} t - The test context used for mocks.
 * @returns {{chat: object, ui: object, infos: string[], errors: string[], messages: string[]}} The stubs and captured output.
 */
function harness(t) {
  const infos = [];
  const errors = [];
  const messages = [];
  const chat = { updateSystemContext: t.mock.fn(async () => undefined) };
  const ui = {
    displayInfo(text) {
      infos.push(text);
    },
    displayError(text) {
      errors.push(text);
    },
    displayMessage(text) {
      messages.push(text);
    },
  };
  return { chat, ui, infos, errors, messages };
}

/**
 * Sends a slash command through the public command router, as the terminal does.
 * @param {{chat: object, ui: object}} h - The harness returned by harness().
 * @param {string} input - The complete command line, such as "/mcp on 1".
 * @returns {Promise<boolean|void>} The router result.
 */
function runCommand(h, input) {
  return new CommandHandler(h.chat, h.ui).handle(input);
}

const sampleConfig = {
  mcpServers: {
    alpha: { command: "node", args: ["server.js", "--fast"] },
    beta: { type: "http", url: "http://localhost:9000/mcp", enabled: false },
  },
};

/**
 * Makes some servers look connected.
 * @param {object} t - The test context used for cleanup.
 * @param {...string} names - Servers.
 */
function connected(t, ...names) {
  names.forEach((name) => mcpManager.clients.set(name, stub({})));
  t.after(() => names.forEach((name) => mcpManager.clients.delete(name)));
}

test("/mcp lists the configured servers with their real state and connection details", async (t) => {
  const { alpha, beta } = sampleConfig.mcpServers;
  await projectWithConfig(t, {
    mcpServers: { alpha, beta, broken: { command: "missing" }, added: { command: "new" } },
  });
  connected(t, "alpha");
  mcpManager.errors.set("broken", "spawn missing ENOENT");
  t.after(() => mcpManager.errors.delete("broken"));
  const h = harness(t);
  assert.equal(await runCommand(h, "/mcp "), true);
  assert.deepEqual(h.infos, ["--- MCP Servers ---", "-------------------"]);
  assert.deepEqual(h.messages, [
    "[1] [ON] alpha (node server.js --fast)",
    "[2] [OFF] beta (http://localhost:9000/mcp)",
    "[3] [NOT CONNECTED] broken (missing): spawn missing ENOENT",
    "[4] [NOT CONNECTED] added (new): /reload connects it",
  ]);
});

test("/mcp reports when no servers are configured", async (t) => {
  await projectWithConfig(t, { mcpServers: {} });
  const h = harness(t);
  assert.equal(await runCommand(h, "/mcp "), true);
  assert.deepEqual(h.infos, ["No MCP servers configured. Add them to .paser-mini/config/mcp.json."]);
  assert.deepEqual(h.messages, []);
});

test("/mcp reports an unreadable or invalid mcp.json without throwing", async (t) => {
  // process.cwd is mocked once per test; a second mock would leak into other test files.
  const configPath = await projectWithConfig(t, null);
  const missing = harness(t);
  assert.equal(await runCommand(missing, "/mcp "), true);
  assert.deepEqual(missing.infos, ["No MCP servers configured. Add them to .paser-mini/config/mcp.json."]);
  await runCommand(missing, "/mcp on 1");
  assert.deepEqual(missing.errors, ["Invalid index. Use /mcp to list available servers."]);

  await fsp.mkdir(path.dirname(configPath), { recursive: true });
  await fsp.writeFile(configPath, "{ not json", "utf8");
  const malformed = harness(t);
  assert.equal(await runCommand(malformed, "/mcp on 1"), true);
  assert.match(malformed.errors[0], /^Could not read mcp\.json: /);

  await fsp.writeFile(configPath, "null", "utf8");
  const empty = harness(t);
  assert.equal(await runCommand(empty, "/mcp "), true);
  assert.match(empty.infos[0], /^No MCP servers configured/);
});

test("/mcp on without an index shows usage and changes nothing", async (t) => {
  await projectWithConfig(t, sampleConfig);
  const runtime = mockRuntime(t);
  const h = harness(t);
  assert.equal(await runCommand(h, "/mcp on"), true);
  assert.deepEqual(h.errors, ["Usage: /mcp <on|off> <index>"]);
  assert.equal(runtime.rebuild.mock.callCount(), 0);
});

test("/mcp rejects out-of-range and non-numeric indexes", async (t) => {
  await projectWithConfig(t, sampleConfig);
  const runtime = mockRuntime(t);
  const payloads = ["on 3", "off 0", "off abc", "-9"];
  const outcomes = await Promise.all(
    payloads.map(async (payload) => {
      const h = harness(t);
      return { handled: await runCommand(h, `/mcp ${payload}`), errors: h.errors };
    }),
  );
  outcomes.forEach(({ handled, errors }, i) => {
    assert.equal(handled, true, payloads[i]);
    assert.deepEqual(errors, ["Invalid index. Use /mcp to list available servers."], payloads[i]);
  });
  assert.equal(runtime.disconnect.mock.callCount(), 0);
  assert.equal(runtime.rebuild.mock.callCount(), 0);
});

test("/mcp on reports an already enabled server and does not rewrite the config", async (t) => {
  const configPath = await projectWithConfig(t, sampleConfig);
  connected(t, "alpha");
  const runtime = mockRuntime(t);
  const h = harness(t);
  assert.equal(await runCommand(h, "/mcp on 1"), true);
  assert.deepEqual(h.infos, ["MCP server 'alpha' is already ENABLED."]);
  assert.equal(runtime.rebuild.mock.callCount(), 0);
  assert.deepEqual(JSON.parse(await fsp.readFile(configPath, "utf8")), sampleConfig);
});

test("/mcp off disables the server, persists it, disconnects and reloads the prompt", async (t) => {
  const configPath = await projectWithConfig(t, sampleConfig);
  const runtime = mockRuntime(t);
  const h = harness(t);
  assert.equal(await runCommand(h, "/mcp off 1"), true);
  const saved = JSON.parse(await fsp.readFile(configPath, "utf8"));
  assert.equal(saved.mcpServers.alpha.enabled, false);
  assert.deepEqual(runtime.disconnect.mock.calls[0].arguments, ["alpha"]);
  assert.equal(runtime.rebuild.mock.callCount(), 1);
  assert.equal(h.chat.updateSystemContext.mock.callCount(), 1);
  assert.deepEqual(h.infos, ["MCP server 'alpha' is now DISABLED."]);
  assert.deepEqual(h.errors, []);
});

test("/mcp -<index> removes the server from the config and disconnects it", async (t) => {
  const configPath = await projectWithConfig(t, sampleConfig);
  const runtime = mockRuntime(t);
  const h = harness(t);
  assert.equal(await runCommand(h, "/mcp -2"), true);
  const saved = JSON.parse(await fsp.readFile(configPath, "utf8"));
  assert.deepEqual(Object.keys(saved.mcpServers), ["alpha"]);
  assert.deepEqual(runtime.disconnect.mock.calls[0].arguments, ["beta"]);
  assert.equal(runtime.rebuild.mock.callCount(), 1);
  assert.equal(h.chat.updateSystemContext.mock.callCount(), 1);
  assert.deepEqual(h.infos, ["Removed MCP server 'beta' from configuration."]);
  assert.deepEqual(h.errors, []);
});

test("/mcp reports write failures with the prefix of the failing action", async (t) => {
  await projectWithConfig(t, sampleConfig);
  mockRuntime(t);
  t.mock.method(fsp, "writeFile", async () => {
    throw new Error("disk full");
  });

  const toggle = harness(t);
  assert.equal(await runCommand(toggle, "/mcp off 1"), true);
  assert.deepEqual(toggle.errors, ["Failed to toggle MCP server: disk full"]);

  const remove = harness(t);
  assert.equal(await runCommand(remove, "/mcp -1"), true);
  assert.deepEqual(remove.errors, ["Failed to save mcp.json: disk full"]);
});

test("/mcp with an unknown action falls through to the server list", async (t) => {
  await projectWithConfig(t, sampleConfig);
  connected(t, "alpha");
  const runtime = mockRuntime(t);
  const h = harness(t);
  assert.equal(await runCommand(h, "/mcp bogus 1"), true);
  assert.deepEqual(h.messages, [
    "[1] [ON] alpha (node server.js --fast)",
    "[2] [OFF] beta (http://localhost:9000/mcp)",
  ]);
  assert.deepEqual(h.errors, []);
  assert.equal(runtime.disconnect.mock.callCount(), 0);
});

[true, false].forEach((works) => {
  test(`/mcp on tries again with a server that is not connected: ${works}`, async (t) => {
    await projectWithConfig(t, sampleConfig);
    const runtime = mockRuntime(t);
    t.after(() => {
      mcpManager.clients.delete("alpha");
      mcpManager.errors.delete("alpha");
    });
    // Rebuilding the prompt connects the servers, and explains the failures.
    runtime.rebuild.mock.mockImplementation(async () => {
      if (works) mcpManager.clients.set("alpha", stub({}));
      else mcpManager.errors.set("alpha", "spawn fake ENOENT");
      return { systemInstruction: "", filteredTools: {}, pureMode: false };
    });
    const h = harness(t);
    assert.equal(await runCommand(h, "/mcp on 1"), true);
    assert.equal(runtime.rebuild.mock.callCount(), 1);
    assert.deepEqual(h.infos, works ? ["MCP server 'alpha' is now ENABLED."] : []);
    assert.deepEqual(h.errors, []);
  });
});
