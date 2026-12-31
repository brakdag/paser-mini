import { test } from "node:test";
import assert from "node:assert/strict";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import CommandHandler from "../src/core/commandHandler.js";
import SystemCommands from "../src/core/commandHandlers/system.js";
import SessionCommands from "../src/core/commandHandlers/session.js";
import InterfaceCommands from "../src/core/commandHandlers/interface.js";
import ModelCommands from "../src/core/commandHandlers/models.js";
import FavoriteCommands from "../src/core/commandHandlers/favorites.js";
import McpCommands from "../src/core/commandHandlers/mcp.js";
import SshCommands from "../src/core/commandHandlers/ssh.js";
import AICommands from "../src/core/commandHandlers/ai.js";
import PasteCommands from "../src/core/commandHandlers/paste.js";
import stub from "./stub.js";

const INVALID = "Invalid command. See /help for available commands.";
const CM = "<chatManager>";
const UI = "<ui>";

/**
 * Creates a fake session whose working directory is mocked once for the test.
 * @param {object} t - The test context used for mocks and cleanup.
 * @param {string} [cwd] - The working directory; a missing folder means no shortcuts file.
 * @returns {object} The handler, the fake chat manager and every UI message recorded.
 */
function session(t, cwd = path.join(os.tmpdir(), "paser-registry-none")) {
  const infos = [];
  const errors = [];
  const panels = [];
  const chat = {
    requestExit: t.mock.fn(() => {}),
    setRenderingMode: t.mock.fn(() => {}),
    setImmersionMode: t.mock.fn(() => {}),
    immersionMode: false,
    getTokenCount() {
      return 42;
    },
    configManager: {
      get(_key, fallback) {
        return fallback;
      },
    },
    assistant: { providerId: "GEMINI", currentModel: "fixture-model", hardReset: t.mock.fn(() => {}) },
    model: { temperature: 0.5 },
    processTurn: t.mock.fn(async () => true),
    turnProcessor: { cancelPendingTurn: t.mock.fn(() => {}) },
    user: { nickname: "tester" },
  };
  const ui = {
    bashEnabled: false,
    renderingMode: "IRC",
    displayInfo(text) {
      infos.push(text);
    },
    displayError(text) {
      errors.push(text);
    },
    displayInfoPanel(title, rows) {
      panels.push({ title, rows });
    },
    displayChatMessage() {},
    displayMessage() {},
    displaySystemMessage() {},
  };
  chat.ui = ui;
  t.mock.method(process, "cwd", () => cwd);
  const manager = /** @type {import("../src/core/chatManager.js").default} */ (/** @type {unknown} */ (chat));
  return { handler: new CommandHandler(manager, stub(ui)), chat, ui, infos, errors, panels };
}

/**
 * Replaces the chat manager and UI references with readable placeholders.
 * @param {unknown[]} args - Arguments received by a mocked handler.
 * @param {object} h - The session returned by session().
 * @returns {unknown[]} The arguments with placeholders.
 */
function readable(args, h) {
  return args.map((value) => {
    if (value === h.chat) return CM;
    if (value === h.ui) return UI;
    return value;
  });
}

/**
 * Rows of handlers replaced by a mock. Each row is [input, owner, method, ...arguments after cm and ui].
 * @type {Array<[string, object, string, ...unknown[]]>}
 */
const DISPATCH = [
  ["/c", SessionCommands, "handleInjectContext"],
  ["/mchk", ModelCommands, "handleModelsCheck"],
  ["/sp", SystemCommands, "handleShowSystemPrompt"],
  ["/cache", SystemCommands, "handleReload"],
  ["/reload", SystemCommands, "handleReload"],
  ["/Cache", SystemCommands, "handleReload"],
  ["/tools", SystemCommands, "handleTools"],
  ["/paste", PasteCommands, "handlePaste"],
  ["/mcp", McpCommands, "handleMcp", ""],
  ["/mcp on 1", McpCommands, "handleMcp", "on 1"],
  ["/MCP   Off 2", McpCommands, "handleMcp", "Off 2"],
  ["/execute", SystemCommands, "handleExecute", ""],
  ["/execute on", SystemCommands, "handleExecute", "on"],
  ["/Execute OFF", SystemCommands, "handleExecute", "OFF"],
  ["/model", ModelCommands, "handleModel", ""],
  ['/model "gpt-x"', ModelCommands, "handleModel", '"gpt-x"'],
  ["/models", ModelCommands, "handleModels", ["/models"]],
  ["/models 2", ModelCommands, "handleModels", ["/models", "2"]],
  ["/MODELS  Foo  bar", ModelCommands, "handleModels", ["/MODELS", "Foo", "bar"]],
  ["/fav", FavoriteCommands, "handleFav", ["/fav"]],
  ["/fav 1", FavoriteCommands, "handleFav", ["/fav", "1"]],
  ["/fav -2", FavoriteCommands, "handleFav", ["/fav", "-2"]],
  ["/fav + ", FavoriteCommands, "handleFav", ["/fav", "+"]],
  ["/fav+", FavoriteCommands, "handleFav", ["/fav", "+"]],
  ["/FAV+", FavoriteCommands, "handleFav", ["/fav", "+"]],
  ["/s", SessionCommands, "handleSavePayload", "last_request.json"],
  ["/s my.json", SessionCommands, "handleSavePayload", "my.json"],
  ["/S  Mixed.json", SessionCommands, "handleSavePayload", "Mixed.json"],
  ["!ls", SystemCommands, "handleRun", "ls"],
  ["!ls -la", SystemCommands, "handleRun", "ls -la"],
  ["! ls", SystemCommands, "handleRun", "ls"],
  ["/run ls", SystemCommands, "handleRun", "ls"],
  ["/RUN   ls -la", SystemCommands, "handleRun", "ls -la"],
  ["!", SystemCommands, "handleRun", ""],
  ["/run", SystemCommands, "handleRun", ""],
  ["/ssh connect  host", SshCommands, "handleSsh", "connect  host"],
  ["/ssh", SshCommands, "handleSsh", ""],
  ["/SSH status", SshCommands, "handleSsh", "status"],
  ["/rewrite new text", SessionCommands, "handleRewrite", "new text"],
  ["/r one\ntwo  ", SessionCommands, "handleRewrite", "one\ntwo"],
  ["/rewrite", SessionCommands, "handleRewrite", ""],
  ["/R\n  a\n b", SessionCommands, "handleRewrite", "a\n b"],
  ["/resume", SessionCommands, "handleResume"],
  ["/topic hola mundo", InterfaceCommands, "handleTopic", "hola mundo"],
  ["/TOPIC Foo", InterfaceCommands, "handleTopic", "Foo"],
  ["/tool call", SystemCommands, "handleTool", "call"],
  ["/ping hi there", SystemCommands, "handlePing", "hi there"],
  ["/nick Ana", InterfaceCommands, "handleNick", "Ana"],
  ["/me waves", InterfaceCommands, "handleMe", "waves"],
  ["/action jumps", InterfaceCommands, "handleAction", "jumps"],
  ["/join #work", InterfaceCommands, "handleJoin", "#work"],
  ["/trunc 500", SystemCommands, "handleTrunc", "500"],
  ["/rpm 30", SystemCommands, "handleRpm", "30"],
  ["/budget", SystemCommands, "handleBudget", ""],
  ["/budget 5000", SystemCommands, "handleBudget", "5000"],
  ["/think", SystemCommands, "handleThink", ""],
  ["/think low", SystemCommands, "handleThink", "low"],
  ["/paim hola", AICommands, "handlePaim", "hola"],
  ["/connect", AICommands, "handleConnect", ""],
  ["/connect compatible", AICommands, "handleConnect", "compatible"],
  ["/custom", AICommands, "handleCustom", ""],
  ['/custom "http://localhost:8000/v1"', AICommands, "handleCustom", '"http://localhost:8000/v1"'],
];

DISPATCH.forEach(([input, owner, method, ...expected]) => {
  test(`dispatch: ${input} calls ${method} with its arguments`, async (t) => {
    const calls = [];
    t.mock.method(owner, method, async (...args) => {
      calls.push(args);
      return true;
    });
    const h = session(t);
    assert.equal(await h.handler.handle(input), true);
    assert.equal(calls.length, 1, "exactly one handler call");
    assert.deepEqual(readable(calls[0], h), [CM, UI, ...expected]);
  });
});

test("/clear clears the terminal through its interface", async (t) => {
  const h = session(t);
  h.ui.clear = t.mock.fn(() => {});
  assert.equal(await h.handler.handle("/CLEAR"), true);
  assert.equal(h.ui.clear.mock.callCount(), 1);
});

[
  ["/quit", "/quit"],
  ["/q", "/q"],
  ["/exit", "/exit"],
  [":q", ":q"],
  ["/Q", "/Q"],
  [":Q", ":Q"],
  ["  /exit  ", "/exit"],
].forEach(([input]) => {
  test(`exit: ${input} requests exit and is handled`, async (t) => {
    const h = session(t);
    assert.equal(await h.handler.handle(input), true);
    assert.equal(h.chat.requestExit.mock.callCount(), 1);
  });
});

test("reset: /reset clears the assistant and reports it", async (t) => {
  const h = session(t);
  assert.equal(await h.handler.handle("/reset"), true);
  assert.equal(h.chat.assistant.hardReset.mock.callCount(), 1);
  assert.deepEqual(h.infos, ["Reset"]);
});

[
  ["/fountain", "FOUNTAIN", "Rendering mode set to Fountain (Screenplay)"],
  ["/irc", "IRC", "Rendering mode set to IRC (Default)"],
  ["/clean", "CLEAN", "Rendering mode set to Clean (Minimalist)"],
].forEach(([input, mode, info]) => {
  test(`rendering: ${input} sets mode ${mode}`, async (t) => {
    const h = session(t);
    assert.equal(await h.handler.handle(input), true);
    assert.deepEqual(h.chat.setRenderingMode.mock.calls[0].arguments, [mode]);
    assert.deepEqual(h.infos, [info]);
  });
});

test("immersion: /true toggles immersion mode", async (t) => {
  const h = session(t);
  assert.equal(await h.handler.handle("/TRUE"), true);
  assert.deepEqual(h.chat.setImmersionMode.mock.calls[0].arguments, [true]);
  assert.deepEqual(h.infos, ["Immersion Mode (Raw Payloads) enabled."]);
});

test("config: /config shows the current configuration panel", async (t) => {
  const h = session(t);
  assert.equal(await h.handler.handle("/config"), true);
  assert.deepEqual(h.panels, [
    {
      title: "Current Configuration",
      rows: [
        ["Provider", "GEMINI"],
        ["Model", "fixture-model"],
        ["Temperature", "0.5"],
        ["Thinking Level", "medium (default)"],
        ["Output Budget", "N/A"],
        ["Rendering Mode", "IRC"],
        ["Truncation Limit", "Disabled (provider limits still apply)"],
        ["RPM Limit", "N/A"],
        ["Execute", "DISABLED"],
        ["Estimated Token Usage", 42],
      ],
    },
  ]);
});

test("config: /config shows the level chosen with /think", async (t) => {
  const h = session(t);
  h.chat.configManager.get = (key, fallback) => (key === "thinking_level" ? "minimal" : fallback);
  await h.handler.handle("/config");
  assert.equal(Object.fromEntries(h.panels[0].rows)["Thinking Level"], "minimal");
});

test("help: /help shows the exact rows of the help panel", async (t) => {
  const h = session(t);
  assert.equal(await h.handler.handle("  /HELP  "), true);
  assert.deepEqual(h.panels, [
    {
      title: "Available Commands",
      rows: [
        ["/help", "Show this help menu"],
        ["/config", "Show current system configuration"],
        ["/usage", "Tokens of the last turn and of the session"],
        ["/models", "Change AI model and temperature"],
        ['/model "model-id"', "Set exact model ID; keep temperature"],
        ["/reload", "Rebuild system prompt and tools"],
        ["/fav", "Favorites: + save, -<n> remove, <n> select"],
        ["/reset", "Clear history; keep system prompt"],
        ["/continue [n]", "Go on with another saved conversation"],
        ["/rewrite <msg> | /r <msg>", "Replace last turn, including tool calls"],
        ["/pause", "Stop the agent until you write again"],
        ["/resume", "Go on with the task after /pause"],
        ["/connect [provider]", "Select a provider by menu, name or index"],
        ['/custom "endpoint"', "Connect custom API; then choose /model"],
        ["Custom endpoint", 'e.g. /custom "http://localhost:8000/v1"'],
        ["Custom URL", "HTTP(S); no credentials, query or fragment"],
        ["Custom API path", "Adds /chat/completions automatically"],
        ["Custom API key", "Optional env: CUSTOM_API_KEY; never saved"],
        ["/connect compatible", "Reconnect saved endpoint and model"],
        ["/execute [on|ask|off]", "Let the agent run commands: always, asking you, or never"],
        ["/trunc <n>", "Context trim budget in tokens (0 disables)"],
        ["/true", "Toggle immersion mode (formatted history)"],
        ["/sp", "Show current system prompt"],
        ["/c", "Ask AI to read session log for context"],
        ["/mchk", "Check configured models"],
        ["/rpm <n>", "Set RPM (Requests Per Minute) limit"],
        ["/think [level]", "Model thinking: minimal, low, medium or high"],
        ["/budget [n]", "Tokens to think and answer (0 uses the one of each model)"],
        ["/clear", "Clear terminal"],
        ["/tools", "List all available tools (Native + MCP)"],
        ["/mcp", "List configured MCP servers"],
        ["/mcp on|off <n> | /mcp -<n>", "Enable, disable or remove an MCP server"],
        ["/tool <call>", "Call a tool; share call and result with AI"],
        ["! <command> | /run <command>", "Run shell command; get output and AI guidance"],
        ["/ssh connect [user@]host", "Open a persistent remote shell (SSH config aliases supported)"],
        ["/ssh run <command>", "Run remotely; keep directory/variables and get AI guidance"],
        ["/ssh status | disconnect", "Show or close SSH; Ctrl+] disconnects during interaction"],
        ["/ping <msg>", "Send a message and measure response latency"],
        ["/fountain", "Set rendering mode to Screenplay"],
        ["/irc", "Set rendering mode to IRC (default)"],
        ["/clean", "Set rendering mode to Clean (Minimalist)"],
        ["/topic <text>", "Change the channel topic"],
        ["/nick <name>", "Change your user nickname"],
        ["/me <action>", "Perform an action (roleplay)"],
        ["/action <txt>", "Perform a narrative action (full-width)"],
        ["/paim <msg>", "Simulate AI response (Pishin AI Message)"],
        ["/join <#ch>", "Change channel and mode (#charla, #work)"],
        ["/s [file]", "Save last request payload to JSON"],
        ["/paste", "Paste system clipboard content as user turn"],
        ["/q, /quit, /exit", "Exit application"],
        ["Ctrl+C", "Stop the agent or a command; repeat it to exit"],
      ],
    },
  ]);
});

[
  "/help foo",
  "/config x",
  "/usage x",
  "/reset now",
  "/clear all",
  "/pause x",
  "/resume x",
  "/c please",
  "/mchk x",
  "/sp x",
  "/cache x",
  "/reload x",
  "/tools x",
  "/paste x",
  "/fountain x",
  "/irc x",
  "/clean x",
  "/true x",
  "/q now",
  "/exit now",
  "/quit now",
  ":q now",
  "/fav+ now",
  "/topic",
  "/tool",
  "/ping",
  "/nick",
  "/me",
  "/action",
  "/join",
  "/trunc",
  "/rpm",
  "/paim",
  "/x",
  "/nope arg",
  "/ help",
  ":x",
  ":",
  "/",
].forEach((input) => {
  test(`invalid: ${JSON.stringify(input)} is reported as an invalid command`, async (t) => {
    const h = session(t);
    assert.equal(await h.handler.handle(input), true);
    assert.deepEqual(h.errors, [INVALID]);
    assert.equal(h.chat.processTurn.mock.callCount(), 0);
  });
});

["hola", "", "ordinary message", "hello /world", "hola !ls", "  padded text  "].forEach((input) => {
  test(`plain text: ${JSON.stringify(input)} is not a command`, async (t) => {
    const h = session(t);
    assert.equal(await h.handler.handle(input), false);
    assert.deepEqual(h.errors, []);
  });
});

test("interrupts: every input stops the turn and only a model change goes first", async (t) => {
  const h = session(t);
  // These only show or save something, so they do not have to interrupt the agent.
  const immediate = ["  /CONFIG ", "/usage", "/help", "/sp", "/tools", "/clear", "/think low", "/budget 9", "/rpm 30"];
  const others = ["/config x", "/models", "/reset", "/execute on", "! ls", "hola", "[Pasted #1: 2 lines]"];
  assert.deepEqual(
    immediate.filter((input) => !h.handler.isNonBlocking(input)),
    [],
  );
  assert.deepEqual(
    others.filter((input) => h.handler.isNonBlocking(input)),
    [],
  );

  assert.equal(h.handler.interruptForExit("  /Quit "), true);
  assert.equal(h.handler.interruptForExit(":q"), true);
  assert.equal(h.handler.interruptForExit("/exit now"), false);
  assert.equal(h.chat.requestExit.mock.callCount(), 2);

  assert.equal(h.handler.interruptTurn("/model gpt"), true);
  assert.equal(h.handler.interruptTurn("/models"), true);
  assert.equal(h.handler.interruptTurn("/modelsx"), false);
  assert.equal(h.handler.interruptTurn("hola"), false);
  assert.equal(h.chat.turnProcessor.cancelPendingTurn.mock.callCount(), 4);
});

test("a command that runs while the agent works reports its failure instead of ending the application", async (t) => {
  const h = session(t);
  t.mock.method(SystemCommands, "handleThink", async () => {
    throw new Error("disk full");
  });
  await h.handler.runNonBlocking("/think low");
  assert.deepEqual(h.errors, ["disk full"]);
});

/**
 * Writes the shortcuts file of the session's working directory.
 * @param {string} dir - The working directory.
 * @param {string} content - The file content.
 * @returns {Promise<void>} Resolves when written.
 */
async function writeShortcuts(dir, content) {
  await fsp.mkdir(path.join(dir, ".paser-mini", "config"), { recursive: true });
  await fsp.writeFile(path.join(dir, ".paser-mini", "config", "shortcuts.json"), content, "utf8");
}

/**
 * Creates a session whose working directory is a temporary folder that the test removes.
 * @param {object} t - The test context.
 * @returns {Promise<object>} The session with the directory path.
 */
async function shortcutSession(t) {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), "paser-registry-"));
  t.after(() => fsp.rm(dir, { recursive: true, force: true }));
  return { ...session(t, dir), dir };
}

test("shortcuts: expand, append arguments after a newline and never re-dispatch", async (t) => {
  const h = await shortcutSession(t);
  await writeShortcuts(h.dir, JSON.stringify({ corregir: "Corrige", salir: "/quit" }));
  assert.equal(await h.handler.handle("/corregir"), true);
  await h.handler.handle("/CORREGIR primera\nsegunda  \n");
  await h.handler.handle("/corregir\nsolo");
  await h.handler.handle("/corregir  dos espacios");
  await h.handler.handle("/salir");
  assert.deepEqual(
    h.chat.processTurn.mock.calls.map((c) => c.arguments[0]),
    ["Corrige", "Corrige\nprimera\nsegunda  \n", "Corrige\nsolo", "Corrige\n dos espacios", "/quit"],
  );
  assert.deepEqual(h.errors, []);
  assert.equal(h.chat.requestExit.mock.callCount(), 0);
});

test("a pasted text completes the arguments of commands and shortcuts, but never runs as a command", async (t) => {
  const h = await shortcutSession(t);
  await writeShortcuts(h.dir, JSON.stringify({ corregir: "Corrige" }));
  const commands = [];
  t.mock.method(SystemCommands, "handleRun", async (_cm, _ui, command) => commands.push(command));
  /**
   * @param {string} text - Typed text.
   * @returns {string} The text with the pasted lines.
   */
  h.ui.expandPastes = (text) => text.replace("[pasted]", "! one\ntwo");
  assert.equal(await h.handler.handle("[pasted]"), false);
  assert.deepEqual(commands, []);
  await h.handler.handle("! cat [pasted]");
  assert.deepEqual(commands, ["cat ! one\ntwo"]);
  await h.handler.handle("/corregir [pasted]");
  assert.deepEqual(h.chat.processTurn.mock.calls[0].arguments, ["Corrige\n! one\ntwo"]);
});

test("shortcuts: every built-in name and invalid entry is rejected", async (t) => {
  const h = await shortcutSession(t);
  const reserved = [
    "help",
    "config",
    "models",
    "model",
    "cache",
    "reload",
    "fav",
    "reset",
    "rewrite",
    "r",
    "connect",
    "custom",
    "execute",
    "trunc",
    "true",
    "sp",
    "c",
    "mchk",
    "rpm",
    "budget",
    "clear",
    "tools",
    "mcp",
    "tool",
    "run",
    "ssh",
    "ping",
    "fountain",
    "irc",
    "clean",
    "topic",
    "nick",
    "me",
    "action",
    "paim",
    "join",
    "s",
    "paste",
    "q",
    "quit",
    "exit",
  ];
  const invalid = [
    ...reserved.map((name) => ({ [name]: "text" })),
    { "fav+": "text" },
    { ":q": "text" },
    { Bad: "text" },
    { "bad name": "text" },
    { fresh: 5 },
  ];
  for (let i = 0; i < invalid.length; i += 1) {
    const entry = invalid[i];
    const name = Object.keys(entry)[0];
    await writeShortcuts(h.dir, JSON.stringify(entry));
    h.errors.length = 0;
    assert.equal(await h.handler.handle("/unknown"), true, name);
    assert.deepEqual(h.errors, [`Shortcuts: Invalid or reserved shortcut: ${name}`], name);
  }
  assert.equal(h.chat.processTurn.mock.callCount(), 0);
});

[
  { content: "{broken", pattern: /^Shortcuts: / },
  { content: "[]", pattern: /^Shortcuts: Expected a JSON object$/ },
  { content: "null", pattern: /^Shortcuts: Expected a JSON object$/ },
  { content: "5", pattern: /^Shortcuts: Expected a JSON object$/ },
].forEach(({ content, pattern }) => {
  test(`shortcuts: malformed file ${JSON.stringify(content)} is diagnosed`, async (t) => {
    const h = await shortcutSession(t);
    await writeShortcuts(h.dir, content);
    assert.equal(await h.handler.handle("/corregir texto"), true);
    assert.equal(h.errors.length, 1);
    assert.match(h.errors[0], pattern);
    assert.equal(h.chat.processTurn.mock.callCount(), 0);
  });
});

test("shortcuts: a missing file leaves unknown commands as invalid", async (t) => {
  const h = await shortcutSession(t);
  assert.equal(await h.handler.handle("/nope"), true);
  assert.deepEqual(h.errors, [INVALID]);
});
