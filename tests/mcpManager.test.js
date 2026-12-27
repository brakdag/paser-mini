import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import mcpManager, { McpManager } from "../src/infrastructure/mcpManager.js";
import { SystemPromptManager } from "../src/core/systemPromptManager.js";
import { runCancellable } from "../src/shared/cancellation.js";
import logger from "../src/shared/logger.js";

test("stdio MCP receives resolved environment overrides without changing the parent environment", async (t) => {
  t.mock.method(Client.prototype, "connect", async () => {});
  t.mock.method(Client.prototype, "listTools", async () => ({ tools: [] }));
  let received;
  const manager = new McpManager({
    createStdioTransport(options) {
      received = options;
      return { stderr: new PassThrough() };
    },
  });
  const originalPath = process.env.PATH;
  const config = {
    command: "fixture-command",
    args: ["--fixture"],
    env: { PATH: "/fixture/bin", MCP_VALUE: `prefix-\${PATH}`, MCP_EMPTY: "" },
  };
  await manager.connectServer("fixture", config);
  assert.equal(manager.clients.size, 1);
  assert.equal(received.command, "fixture-command");
  assert.deepEqual(received.args, ["--fixture"]);
  assert.deepEqual(received.env, {
    PATH: "/fixture/bin",
    MCP_VALUE: `prefix-${originalPath}`,
    MCP_EMPTY: "",
  });
  assert.equal(config.env.MCP_VALUE, `prefix-\${PATH}`);
  assert.equal(process.env.PATH, originalPath);
});

test("stdio MCP without env preserves the SDK default environment behavior", async (t) => {
  t.mock.method(Client.prototype, "connect", async () => {});
  t.mock.method(Client.prototype, "listTools", async () => ({ tools: [] }));
  let received;
  const manager = new McpManager({
    createStdioTransport(options) {
      received = options;
      return { stderr: new PassThrough() };
    },
  });
  await manager.connectServer("fixture", { command: "fixture-command" });
  assert.equal(manager.clients.size, 1);
  assert.equal(received.env, undefined);
  assert.deepEqual(received.args, []);
});

/**
 * Creates a manager whose transports never start a process.
 * @returns {McpManager} Isolated manager with simulated stdio.
 */
function fixtureManager() {
  return new McpManager({
    /**
     * Creates a transport stub without spawning processes.
     * @returns {object} Simulated transport with a diagnostic stream.
     */
    createStdioTransport() {
      return { stderr: new PassThrough() };
    },
  });
}

/**
 * Installs a small remote tool catalogue using the SDK client seam.
 * @param {object} t - Test context.
 * @param {string[]} names - Remote tool names.
 */
function mockServer(t, names = ["echo"]) {
  t.mock.method(Client.prototype, "connect", async () => {});
  t.mock.method(Client.prototype, "listTools", async () => ({
    tools: names.map((name) => ({ name, inputSchema: { type: "object" } })),
  }));
  t.mock.method(Client.prototype, "close", async () => {});
  t.mock.method(Client.prototype, "callTool", async ({ name }) => ({ content: [{ text: name }] }));
}

test("failed discovery closes the unpublished client and permits a successful retry", async (t) => {
  mockServer(t);
  let attempts = 0;
  t.mock.method(Client.prototype, "listTools", async () => {
    attempts += 1;
    if (attempts === 1) throw new Error("discovery unavailable");
    return { tools: [{ name: "echo", inputSchema: {} }] };
  });
  const manager = fixtureManager();
  await manager.connectServer("fixture", { command: "fake" });
  assert.equal(manager.clients.size, 0);
  assert.deepEqual(manager.getTools(), {});
  assert.equal(Client.prototype.close.mock.callCount(), 1);
  await manager.connectServer("fixture", { command: "fake" });
  assert.deepEqual(await manager.getTools().mcp_fixture_echo({}), { content: [{ text: "echo" }] });
  await manager.shutdown();
});

test("failed handshake closes the client and does not block reconnection", async (t) => {
  mockServer(t);
  t.mock.method(Client.prototype, "connect", async () => {
    throw new Error("connect failed");
  });
  const manager = fixtureManager();
  await manager.connectServer("fixture", { command: "fake" });
  assert.equal(manager.clients.size, 0);
  assert.equal(Client.prototype.close.mock.callCount(), 1);
  t.mock.method(Client.prototype, "connect", async () => {});
  await manager.connectServer("fixture", { command: "fake" });
  assert.equal(manager.clients.size, 1);
  await manager.shutdown();
});

test("server and tool normalization collisions never overwrite active tools", async (t) => {
  mockServer(t);
  const manager = fixtureManager();
  await manager.connectServer("a-b", { command: "fake" });
  const original = manager.getTools().mcp_a_b_echo;
  await manager.connectServer("a.b", { command: "fake" });
  assert.equal(manager.clients.size, 1);
  assert.equal(manager.getTools().mcp_a_b_echo, original);
  t.mock.method(Client.prototype, "listTools", async () => ({
    tools: [
      { name: "x-y", inputSchema: {} },
      { name: "x.y", inputSchema: {} },
    ],
  }));
  await manager.connectServer("other", { command: "fake" });
  assert.equal(manager.clients.size, 1);
  assert.deepEqual(Object.keys(manager.getTools()), ["mcp_a_b_echo"]);
  await manager.shutdown();
});

test("disconnect removes exact ownership and invalidates tools copied into an engine", async (t) => {
  mockServer(t, ["echo", "child_echo"]);
  const manager = fixtureManager();
  await manager.connectServer("a", { command: "fake" });
  // Same final name across different server/tool boundaries must also be rejected.
  await manager.connectServer("a_child", { command: "fake" });
  assert.equal(manager.clients.size, 1);
  t.mock.method(Client.prototype, "listTools", async () => ({ tools: [{ name: "other", inputSchema: {} }] }));
  await manager.connectServer("a_child", { command: "fake" });
  const copied = manager.getTools().mcp_a_echo;
  await manager.disconnectServer("a");
  assert.deepEqual(Object.keys(manager.getTools()), ["mcp_a_child_other"]);
  assert.deepEqual(Object.keys(manager.getSchemas()), ["mcp_a_child_other"]);
  await assert.rejects(async () => copied({}), /disconnected/);
  assert.deepEqual(await manager.getTools().mcp_a_child_other({}), { content: [{ text: "other" }] });
  await manager.shutdown();
});

test("shutdown clears catalog even on close errors and remains idempotent", async (t) => {
  mockServer(t);
  const manager = fixtureManager();
  await manager.connectServer("fixture", { command: "fake" });
  const copied = manager.getTools().mcp_fixture_echo;
  t.mock.method(Client.prototype, "close", async () => {
    throw new Error("close failed");
  });
  await manager.shutdown();
  await manager.shutdown();
  assert.equal(manager.clients.size, 0);
  assert.deepEqual(manager.getTools(), {});
  assert.deepEqual(manager.getSchemas(), {});
  await assert.rejects(async () => copied({}), /disconnected/);
  assert.equal(Client.prototype.close.mock.callCount(), 1);
});

test("unexpected close removes tools and a stale close cannot retire a replacement", async (t) => {
  mockServer(t);
  const manager = fixtureManager();
  await manager.connectServer("fixture", { command: "fake" });
  const oldClient = manager.clients.get("fixture");
  const copied = manager.getTools().mcp_fixture_echo;
  oldClient.onclose();
  assert.equal(manager.clients.size, 0);
  assert.deepEqual(manager.getTools(), {});
  assert.deepEqual(manager.getSchemas(), {});
  await assert.rejects(async () => copied({}), /disconnected/);
  await manager.connectServer("fixture", { command: "fake" });
  oldClient.onclose();
  await assert.rejects(async () => copied({}), /disconnected/);
  assert.deepEqual(await manager.getTools().mcp_fixture_echo({}), { content: [{ text: "echo" }] });
  await manager.shutdown();
});

test("disconnect queued during discovery prevents late publication and duplicate connections", async (t) => {
  mockServer(t);
  let release;
  const discovery = new Promise((resolve) => {
    release = resolve;
  });
  t.mock.method(Client.prototype, "listTools", () => discovery);
  const manager = fixtureManager();
  const first = manager.connectServer("fixture", { command: "fake" });
  const second = manager.connectServer("fixture", { command: "fake" });
  const disconnect = manager.disconnectServer("fixture");
  release({ tools: [{ name: "echo", inputSchema: {} }] });
  await Promise.all([first, second, disconnect]);
  assert.equal(Client.prototype.connect.mock.callCount(), 1);
  assert.equal(Client.prototype.close.mock.callCount(), 1);
  assert.deepEqual(manager.getTools(), {});
  assert.equal(manager.clients.size, 0);
});

test("a server does not start if the application closes while the SDK is loading", async (t) => {
  const connect = t.mock.method(Client.prototype, "connect", async () => {});
  const manager = fixtureManager();
  const transport = { close: t.mock.fn() };
  /** @returns {Promise<object>} Transport that is ready after the shutdown, which had nothing to wait for. */
  manager.createStdioTransport = async () => {
    await manager.shutdown();
    return transport;
  };
  await manager.connectServer("fixture", { command: "fake" });
  assert.equal(connect.mock.callCount(), 0);
  assert.equal(transport.close.mock.callCount(), 1);
  assert.match(manager.errors.get("fixture"), /shutting down/);
});

test("close during discovery cannot publish a dead connection", async (t) => {
  mockServer(t);
  t.mock.method(Client.prototype, "listTools", async function discover() {
    this.onclose();
    return { tools: [{ name: "echo", inputSchema: {} }] };
  });
  const manager = fixtureManager();
  await manager.connectServer("fixture", { command: "fake" });
  assert.equal(manager.clients.size, 0);
  assert.deepEqual(manager.getTools(), {});
});

test("configuration reload reconciles changed, disabled, removed and missing servers", async (t) => {
  mockServer(t);
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "paser-mcp-lifecycle-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const manager = fixtureManager();
  manager.configPath = path.join(dir, "mcp.json");
  await fs.writeFile(
    manager.configPath,
    JSON.stringify({
      mcpServers: {
        first: { command: "fake" },
        second: { command: "fake" },
        third: { command: "fake" },
      },
    }),
  );
  await manager.initialize();
  t.mock.method(mcpManager, "initialize", () => manager.initialize());
  t.mock.method(mcpManager, "getTools", () => manager.getTools());
  t.mock.method(mcpManager, "getSchemas", () => manager.getSchemas());
  const prompt = new SystemPromptManager();
  const options = { injectSystemInstruction: "Fixture role" };
  const initialPrompt = await prompt.buildPrompt(options);
  const copied = initialPrompt.filteredTools.mcp_second_echo;
  assert.deepEqual(await copied({}), { content: [{ text: "echo" }] });
  assert.match(initialPrompt.systemInstruction, /mcp_second_echo/);
  const previous = manager.clients.get("first");
  await manager.initialize();
  assert.equal(Client.prototype.connect.mock.callCount(), 3);
  await fs.writeFile(
    manager.configPath,
    JSON.stringify({
      mcpServers: {
        first: { command: "changed" },
        second: { command: "fake", enabled: false },
      },
    }),
  );
  await manager.initialize();
  assert.equal(manager.clients.size, 1);
  assert.notEqual(manager.clients.get("first"), previous);
  assert.deepEqual(Object.keys(manager.getTools()), ["mcp_first_echo"]);
  const refreshed = await prompt.buildPrompt(options);
  assert.equal(refreshed.filteredTools.mcp_second_echo, undefined);
  assert.equal(refreshed.filteredTools.mcp_third_echo, undefined);
  assert.doesNotMatch(refreshed.systemInstruction, /mcp_second_echo|mcp_third_echo/);
  await assert.rejects(async () => copied({}), /disconnected/);
  await fs.unlink(manager.configPath);
  await manager.initialize();
  assert.equal(manager.clients.size, 0);
  assert.deepEqual(manager.getTools(), {});
});

test("normalized tool identifiers still invoke the original remote tool name", async (t) => {
  mockServer(t, ["echo.value"]);
  const manager = fixtureManager();
  await manager.connectServer("fixture-server", { command: "fake" });
  assert.deepEqual(await manager.getTools().mcp_fixture_server_echo_value({}), { content: [{ text: "echo.value" }] });
  assert.deepEqual(Object.keys(manager.getSchemas()), ["mcp_fixture_server_echo_value"]);
  await manager.shutdown();
});

["handshake", "discovery"].forEach((phase) => {
  test(`shutdown closes an unpublished MCP ${phase} without waiting in the lifecycle queue`, async (t) => {
    mockServer(t);
    const entered = Promise.withResolvers();
    const pending = Promise.withResolvers();
    t.mock.method(Client.prototype, phase === "handshake" ? "connect" : "listTools", async () => {
      entered.resolve();
      return pending.promise;
    });
    const close = t.mock.method(Client.prototype, "close", async () => {
      pending.resolve({ tools: [{ name: "late", inputSchema: {} }] });
    });
    const manager = fixtureManager();
    const connecting = manager.connectServer("fixture", { command: "fake" });
    await entered.promise;
    const stopped = manager.shutdown();
    assert.equal(manager.shutdown(), stopped);
    await stopped;
    await connecting;
    assert.ok(close.mock.callCount() >= 1);
    assert.equal(manager.connecting.size, 0);
    assert.equal(manager.clients.size, 0);
    assert.deepEqual(manager.getTools(), {});
    await manager.connectServer("after", { command: "fake" });
    assert.deepEqual(manager.getTools(), {});
  });
});

["none", "collision", "error", "repeat", "endless", "close"].forEach((failure) => {
  test(`paginated discovery is atomic: ${failure}`, async (t) => {
    mockServer(t);
    const close = t.mock.method(Client.prototype, "close", async () => {});
    const cursors = [];
    let pages = 0;
    t.mock.method(Client.prototype, "listTools", async function listPage(params) {
      cursors.push(params?.cursor ?? null);
      pages += 1;
      if (pages === 1) return { tools: [{ name: "first", inputSchema: { type: "object" } }], nextCursor: "two" };
      if (failure === "error") throw new Error("page failed");
      if (failure === "close") this.onclose();
      let nextCursor;
      if (failure === "repeat") nextCursor = "two";
      if (failure === "endless") nextCursor = String(pages);
      return {
        tools: [
          {
            name: failure === "collision" ? "first" : `last${pages}`,
            inputSchema: { type: "object", properties: { value: { type: "string" } } },
          },
        ],
        ...(nextCursor ? { nextCursor } : {}),
      };
    });
    const manager = fixtureManager();
    await manager.connectServer("fixture", { command: "fake" });
    if (failure === "none") {
      assert.deepEqual(cursors, [null, "two"]);
      const result = Object(await manager.getTools().mcp_fixture_last2({}));
      assert.equal(result.content[0].text, "last2");
      assert.deepEqual(manager.getSchemas().mcp_fixture_last2.properties, { value: { type: "string" } });
    } else {
      assert.equal(manager.clients.size, 0);
      assert.deepEqual(manager.getTools(), {});
      assert.deepEqual(manager.getSchemas(), {});
      assert.equal(close.mock.callCount(), 1);
      assert.ok(pages <= 100);
    }
    await manager.shutdown();
  });
});

test("HTTP MCP servers use the remote transport and never spawn a local process", async (t) => {
  mockServer(t);
  let spawned = 0;
  const manager = new McpManager({
    createStdioTransport() {
      spawned += 1;
      return { stderr: new PassThrough() };
    },
  });
  await manager.connectServer("remote", { type: "http", url: "http://127.0.0.1:9/mcp", headers: { "X-Key": "v" } });
  assert.equal(spawned, 0);
  assert.deepEqual(Object.keys(manager.getTools()), ["mcp_remote_echo"]);
  await manager.shutdown();
});

test("malformed discovery responses and invalid cursors are recorded as errors and publish nothing", async (t) => {
  const close = t.mock.method(Client.prototype, "close", async () => {});
  t.mock.method(Client.prototype, "connect", async () => {});
  const responses = [{}, { tools: [], nextCursor: 5 }];
  for (let index = 0; index < responses.length; index += 1) {
    t.mock.method(Client.prototype, "listTools", async () => responses[index]);
    const manager = fixtureManager();
    await manager.connectServer("fixture", { command: "fake" });
    assert.equal(manager.clients.size, 0);
    assert.deepEqual(manager.getTools(), {});
    assert.match(
      manager.errors.get("fixture"),
      /Invalid (MCP tool discovery response|or repeated MCP discovery cursor)/,
    );
  }
  assert.equal(close.mock.callCount(), 2);
});

test("stderr from local servers is forwarded as warnings, and cleanup failures are logged without throwing", async (t) => {
  const warnings = [];
  /**
   * Records a warning message.
   * @param {string} message Logged text.
   */
  t.mock.method(logger, "warn", (message) => warnings.push(message));
  t.mock.method(Client.prototype, "connect", async () => {});
  t.mock.method(Client.prototype, "listTools", async () => {
    throw new Error("discovery unavailable");
  });
  t.mock.method(Client.prototype, "close", async () => {
    throw new Error("close refused");
  });
  const stderr = new PassThrough();
  const manager = new McpManager({
    /**
     * Supplies a transport whose stderr is the given stream.
     * @returns {object} Transport stub.
     */
    createStdioTransport: () => ({ stderr }),
  });
  const connecting = manager.connectServer("fixture", { command: "fake" });
  await connecting;
  assert.equal(manager.errors.get("fixture"), "discovery unavailable");
  assert.ok(warnings.some((message) => message.includes("Failed to clean up fixture: close refused")));

  const live = new PassThrough();
  t.mock.method(Client.prototype, "listTools", async () => ({ tools: [] }));
  const second = new McpManager({
    /**
     * Supplies a transport whose stderr is the given stream.
     * @returns {object} Transport stub.
     */
    createStdioTransport: () => ({ stderr: live }),
  });
  await second.connectServer("logged", { command: "fake" });
  live.write("  boot line  \n");
  await new Promise((resolve) => {
    setImmediate(resolve);
  });
  assert.ok(warnings.some((message) => message === "[MCP:logged] boot line"));
  await second.shutdown();
});

/**
 * Creates a manager that reads its servers from a temporary file and records what the user sees.
 * @param {object} t - Test context.
 * @param {object} mcpServers - Servers. Their command says how they behave.
 * @returns {Promise<{manager: McpManager, started: string[], errors: string[], activities: string[][], save: (text: string) => Promise<void>}>} The manager and what it did.
 */
async function reportingManager(t, mcpServers) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "paser-mcp-report-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const started = [];
  const errors = [];
  const activities = [];
  const configPath = path.join(dir, "mcp.json");
  const manager = new McpManager({
    configPath,
    createStdioTransport({ command }) {
      started.push(command);
      return { stderr: new PassThrough(), command };
    },
  });
  manager.ui = {
    displayError(text) {
      errors.push(text);
    },
    showActivity(...args) {
      activities.push(args);
    },
  };
  const save = (text) => fs.writeFile(configPath, text);
  await save(JSON.stringify({ mcpServers }));
  return { manager, started, errors, activities, save };
}

test("the user learns which server is being connected, and why one cannot be used", async (t) => {
  mockServer(t);
  t.mock.method(Client.prototype, "connect", async ({ command }) => {
    if (command === "silent") throw new Error("MCP error -32001: Request timed out");
  });
  const servers = {
    works: { command: "works" },
    fails: { command: "silent" },
    off: { command: "silent", enabled: false },
    declined: { command: "silent" },
  };
  const { manager, errors, activities, save } = await reportingManager(t, servers);
  manager.trust = {
    allowsServer(name) {
      return name !== "declined";
    },
    approveServer() {},
  };
  await manager.initialize();
  assert.deepEqual(activities, [
    ["Connecting to the MCP server works", "Ctrl+C exits."],
    [""],
    ["Connecting to the MCP server fails", "Ctrl+C exits."],
    [""],
  ]);
  assert.deepEqual(errors, ["MCP server 'fails' is not connected: Request timed out. /reload tries again."]);

  await save(JSON.stringify({ mcpServers: { works: servers.works } }));
  await manager.initialize();
  assert.equal(errors.length, 1, "a server that is not wanted any more is not a failure");
  assert.equal(manager.errors.size, 0);
  manager.clients.get("works").onclose();
  assert.equal(manager.errors.get("works"), "it closed the connection");

  await save("{ not json");
  await manager.initialize();
  assert.match(errors[1], /^The MCP servers did not change, because mcp\.json cannot be read: .*JSON/);
});

/** @type {Array<"connect"|"listTools">} */
const phases = ["connect", "listTools"];
phases.forEach((phase) => {
  test(`an interruption during ${phase} goes on without the servers`, { timeout: 5000 }, async (t) => {
    mockServer(t);
    const waiting = Promise.withResolvers();
    t.mock.method(
      Client.prototype,
      phase,
      (_params, { signal }) =>
        new Promise((_, reject) => {
          signal.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
          waiting.resolve();
        }),
    );
    const { manager, started, errors, activities } = await reportingManager(t, {
      first: { command: "first" },
      second: { command: "second" },
    });
    const controller = new AbortController();
    const running = runCancellable(() => manager.initialize(), controller.signal);
    await waiting.promise;
    controller.abort();
    await running;
    assert.deepEqual(started, ["first"]);
    assert.deepEqual(
      errors,
      ["first", "second"].map((name) => `MCP server '${name}' is not connected: interrupted. /reload tries again.`),
    );
    // During a command, the hint is the common one: Ctrl+C stops it.
    assert.deepEqual(activities[0], ["Connecting to the MCP server first", undefined]);
    assert.equal(manager.clients.size, 0);
  });
});

test("nobody is told about the servers when the application closes", async (t) => {
  mockServer(t);
  const { manager, errors } = await reportingManager(t, { first: { command: "first" } });
  t.mock.method(Client.prototype, "connect", async () => {
    manager.shutdown();
    throw new Error("Connection closed");
  });
  await manager.initialize();
  assert.deepEqual(errors, []);
});
