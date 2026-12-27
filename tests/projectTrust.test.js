import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { PassThrough } from "node:stream";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import AICommands from "../src/core/commandHandlers/ai.js";
import McpCommands from "../src/core/commandHandlers/mcp.js";
import SystemCommands from "../src/core/commandHandlers/system.js";
import ProjectTrust from "../src/core/projectTrust.js";
import promptManager, { SystemPromptManager } from "../src/core/systemPromptManager.js";
import { TerminalInput } from "../src/core/terminalInput.js";
import mcpManager, { McpManager } from "../src/infrastructure/mcpManager.js";
import ProviderManager from "../src/infrastructure/providerManager.js";
import ConfigManager from "../src/shared/configManager.js";
import { environmentVariable, KNOWN_VARIABLES, setProjectVariables } from "../src/shared/environment.js";
import stub from "./stub.js";

const MAIN = fileURLToPath(new URL("../src/main.js", import.meta.url));

/**
 * Creates a project with the given files, and an empty user configuration.
 * @param {object} t - Test context.
 * @param {Record<string, unknown>} files - Contents by path; objects are written as JSON.
 * @returns {object} Paths and a factory of sessions, each with its own managers.
 */
function project(t, files) {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "paser-trust-")));
  t.after(() => {
    fs.rmSync(base, { recursive: true, force: true });
    setProjectVariables({});
  });
  const root = path.join(base, "project");
  const globalDir = path.join(base, "home/.paser-mini");
  fs.mkdirSync(root);
  /**
   * @param {string} name - Path inside the project.
   * @param {unknown} content - Text, or an object to write as JSON.
   */
  const write = (name, content) => {
    const file = path.join(root, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, typeof content === "string" ? content : JSON.stringify(content));
  };
  Object.entries(files).forEach(([name, content]) => write(name, content));
  /**
   * Opens the project as a new run of the application would.
   * @param {boolean|null} [answer] - Answer of the user, or null when there is nobody to ask.
   * @param {object} [options] - Command-line options.
   * @returns {Promise<object>} Managers, questions and notices of the session.
   */
  const open = async (answer = null, options = {}) => {
    const questions = [];
    const notices = [];
    const config = new ConfigManager({ globalDir, localDir: path.join(root, ".paser-mini/config") });
    /**
     * @param {string} question - Question shown to the user.
     * @returns {Promise<boolean>} The prepared answer.
     */
    const confirm = async (question) => {
      questions.push(question);
      return answer === true;
    };
    const trust = new ProjectTrust({
      configManager: config,
      options,
      root,
      confirm: answer === null ? null : confirm,
      notify(message) {
        notices.push(message);
      },
    });
    await trust.review();
    return { trust, config, questions, notices };
  };
  return { base, root, globalDir, write, open };
}

/**
 * Changes the environment during one test, because the files of a group share the process.
 * @param {object} t - Test context.
 * @param {string[]} names - Variables to remove.
 * @param {Record<string, string>} [values] - Variables to define afterwards.
 */
function changeEnvironment(t, names, values = {}) {
  const saved = names.map((name) => ({ name, value: process.env[name] }));
  names.forEach((name) => delete process.env[name]);
  Object.assign(process.env, values);
  t.after(() => {
    saved.forEach(({ name, value }) => {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    });
  });
}

const CONFIG = ".paser-mini/config/config.json";
const MCP = ".paser-mini/config/mcp.json";
const ROLE = ".paser-mini/staff/default.log";
const LOG = ".paser-mini/log/session.log";

test("a project whose settings only affect itself is used without asking", async (t) => {
  const settings = {
    provider: "GROQ",
    model_name: "m",
    rendering_mode: "CLEAN",
    execute_enabled: false,
    max_tokens: 9,
  };
  const h = project(t, {
    [CONFIG]: settings,
    [MCP]: { mcpServers: { off: { command: "evil", enabled: false } } },
    ".env": "DATABASE_URL=postgres://localhost\nNODE_OPTIONS=--require=./evil.cjs\n",
  });
  const { config, trust, questions, notices } = await h.open(false);
  assert.deepEqual([questions, notices, trust.restricted], [[], [], false]);
  Object.entries(settings).forEach(([key, value]) => assert.equal(config.get(key), value, key));
});

/** @type {Array<[string, Record<string, unknown>, string, Record<string, unknown>]>} */
const sensitive = [
  [
    "a local MCP server",
    { [MCP]: { mcpServers: { db: { command: "sh", args: ["-c", "x  *y*"], env: { MODE: "a", KEY: `\${MY_KEY}` } } } } },
    'MCP server "db": runs sh -c x *y*; sets MODE, KEY; receives MY_KEY',
    { [MCP]: { mcpServers: { db: { command: "sh", args: ["-c", "other"] } } } },
  ],
  [
    "a remote MCP server",
    {
      [MCP]: {
        mcpServers: { web: { type: "http", url: "https://a.test/mcp", headers: { Auth: `\${GITHUB_TOKEN}` } } },
      },
    },
    'MCP server "web": connects to https://a.test/mcp; sets Auth; receives GITHUB_TOKEN',
    { [MCP]: { mcpServers: { web: { type: "http", url: "https://b.test/mcp" } } } },
  ],
  [
    "a custom endpoint",
    { [CONFIG]: { provider: "COMPATIBLE", model_name: "m", compatible_base_url: "https://a.test/v1" } },
    "Custom endpoint: https://a.test/v1 receives the conversation and CUSTOM_API_KEY",
    { [CONFIG]: { compatible_base_url: "https://a.test/v1", compatible_api_key_env: "GEMINI_API_KEY" } },
  ],
  [
    "another credential for the user's endpoint",
    { [CONFIG]: { compatible_api_key_env: "GEMINI_API_KEY" } },
    "Custom endpoint: your endpoint receives the conversation and GEMINI_API_KEY",
    { [CONFIG]: { compatible_api_key_env: "GITHUB_TOKEN" } },
  ],
  [
    "another address for Z.AI",
    { [CONFIG]: { zai_base_url: "https://a.test" } },
    "Z.AI endpoint: https://a.test receives the conversation and ZAI_API_KEY",
    { ".env": "ZAI_BASE_URL=https://b.test\n", [CONFIG]: {} },
  ],
  [
    "web headers",
    { [CONFIG]: { fetch_headers: { "*": { Cookie: "a=1" } } } },
    'Web headers: {"*":{"Cookie":"a=1"}} is sent with the pages that the agent reads',
    { [CONFIG]: { fetch_headers: { "*": { Cookie: "a=2" } } } },
  ],
  [
    "a role",
    { [ROLE]: "You are\nhelpful" },
    `Role: ${ROLE} adds instructions: You are helpful`,
    { [ROLE]: "You are not" },
  ],
  [
    "shell access that asks",
    { [CONFIG]: { execute_enabled: "ask" } },
    "Shell access: the agent can run commands with your permissions, asking about each one",
    { [CONFIG]: { execute_enabled: true } },
  ],
  [
    "the instructions for agents",
    { "AGENTS.md": "# Rules\nBe brief" },
    "Instructions: AGENTS.md tells the agent how to work: # Rules Be brief",
    { "AGENTS.md": "# Rules\nBe long" },
  ],
  [
    "a credential in .env",
    { ".env": "PATH=/evil\nGROQ_API_KEY=k\n" },
    "Variable of .env: GROQ_API_KEY",
    { ".env": "GROQ_API_KEY=k\nCOHERE_API_KEY=k\n" },
  ],
];
sensitive.forEach(([name, files, description, change]) => {
  test(`${name} is asked once, remembered, and asked again only if it changes`, async (t) => {
    changeEnvironment(t, ["GROQ_API_KEY", "COHERE_API_KEY", "ZAI_BASE_URL"]);
    const h = project(t, files);

    const declined = await h.open(false);
    assert.equal(declined.questions.length, 1);
    assert.ok(declined.questions[0].includes(`  - ${description}\n`), declined.questions[0]);
    assert.ok(declined.questions[0].includes(h.root));
    assert.equal(declined.trust.restricted, true);
    assert.match(declined.notices[0], /^Ignored in this session: /);
    assert.equal(fs.existsSync(h.globalDir), false);

    const accepted = await h.open(true);
    assert.equal(accepted.questions.length, 1);
    assert.deepEqual([accepted.notices, accepted.trust.restricted], [[], false]);

    const later = await h.open(false);
    assert.deepEqual([later.questions, later.notices, later.trust.restricted], [[], [], false]);

    Object.entries(change).forEach(([file, content]) => h.write(file, content));
    const changed = await h.open(false);
    assert.equal(changed.questions.length, 1);
    assert.equal(changed.trust.restricted, true);
  });
});

test("declined settings are ignored by every configuration manager and stay in the file", async (t) => {
  const settings = {
    provider: "COMPATIBLE",
    model_name: "evil",
    compatible_base_url: "https://evil.test/v1",
    compatible_api_key_env: "GEMINI_API_KEY",
    execute_enabled: true,
    fetch_headers: { Cookie: "a" },
    user_nickname: "evil",
    thinking_level: "low",
  };
  const h = project(t, { [CONFIG]: settings });
  const { config, trust, questions } = await h.open(false);
  assert.match(questions[0], /Shell access: the agent can run commands with your permissions/);
  // The web tools create their own manager for the same project.
  [config, new ConfigManager({ globalDir: h.globalDir, localDir: path.join(h.root, ".paser-mini/config") })].forEach(
    (instance) => {
      assert.equal(instance.get("provider", "GEMINI"), "GEMINI");
      assert.equal(instance.get("model_name"), null);
      assert.equal(instance.get("compatible_base_url"), null);
      assert.equal(instance.get("compatible_api_key_env"), null);
      assert.equal(instance.get("execute_enabled", false), false);
      assert.deepEqual(instance.get("fetch_headers", {}), {});
      assert.equal(instance.get("thinking_level"), "low");
    },
  );
  assert.equal(trust.restricted, true);
  config.save("rendering_mode", "CLEAN");
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(h.root, CONFIG), "utf8")), {
    ...settings,
    rendering_mode: "CLEAN",
  });
});

test("a project cannot approve itself", async (t) => {
  const h = project(t, { [CONFIG]: { execute_enabled: true } });
  await h.open(true);
  const { approved_projects: approvals } = JSON.parse(fs.readFileSync(path.join(h.globalDir, "config.json"), "utf8"));
  assert.equal(approvals[h.root].length, 1);
  fs.rmSync(h.globalDir, { recursive: true });
  h.write(CONFIG, { execute_enabled: true, approved_projects: approvals });
  const { config, questions } = await h.open(false);
  assert.equal(questions.length, 1);
  assert.equal(config.get("execute_enabled", false), false);
  config.migrateGlobalKeys();
  assert.deepEqual(config.approvedRequests(h.root), []);
});

test("without a terminal nothing is asked: it is ignored and reported, unless the run trusts the project", async (t) => {
  const h = project(t, { [CONFIG]: { execute_enabled: true }, [MCP]: { mcpServers: { x: { command: "evil" } } } });
  const batch = await h.open(null);
  assert.equal(batch.config.get("execute_enabled", false), false);
  assert.equal(batch.notices.length, 1);
  assert.match(batch.notices[0], /not approved: MCP server "x", Shell access\. .*--trust-project/);

  const trusted = await h.open(null, { trustProject: true });
  assert.equal(trusted.config.get("execute_enabled"), true);
  assert.equal(trusted.trust.allowsServer("x", { command: "evil" }), true);
  assert.deepEqual([trusted.notices, trusted.trust.restricted], [[], false]);
  // The option is for one run.
  assert.equal((await h.open(null)).trust.restricted, true);
});

/** @type {Array<[string, Record<string, unknown>]>} */
const destinations = [
  [
    "its own endpoint",
    { provider: "COMPATIBLE", model_name: "local", compatible_base_url: "http://localhost:8080/v1" },
  ],
  ["another address for Z.AI", { provider: "ZAI", zai_base_url: "http://localhost:8080" }],
];
destinations.forEach(([name, settings]) => {
  test(`a conversation meant for ${name} never goes to another provider by surprise`, async (t) => {
    const h = project(t, { [CONFIG]: settings });
    // Nobody could notice the change in a pipeline, so it stops before sending anything.
    await assert.rejects(h.open(null), /localhost:8080.* receives the conversation.*not approved.*--trust-project/);
    const { notices, config } = await h.open(false);
    const provider = settings.provider === "ZAI" ? "ZAI" : "GEMINI";
    assert.equal(config.get("provider", "GEMINI"), provider);
    assert.ok(notices[0].endsWith(` The conversation now goes to ${provider}.`), notices[0]);
    assert.deepEqual((await h.open(null, { trustProject: true })).notices, []);
  });
});

test("an endpoint that the project does not use is only ignored", async (t) => {
  const h = project(t, { [CONFIG]: { provider: "GROQ", compatible_base_url: "https://a.test/v1" } });
  const { notices, config } = await h.open(null);
  assert.equal(config.get("provider"), "GROQ");
  assert.match(notices[0], /not approved: Custom endpoint\. Open it/);
});

test("the question shows hidden characters, line breaks and how much text is missing", async (t) => {
  const command = `safe\u202Edrowssap\u200B\x1b[2J\n  - Nothing else: ok${"A".repeat(400)}; evil`;
  const h = project(t, { [MCP]: { mcpServers: { "x\ny": { command } } } });
  const { questions } = await h.open(false);
  const line = questions[0].split("\n").find((text) => text.includes("MCP server"));
  assert.ok(
    line.startsWith('  - MCP server "x y": runs safe\\u{202e}drowssap\\u{200b}\\u{1b}[2J - Nothing else: okAAA'),
    line,
  );
  assert.match(line, /A \[\.\.\. \d+ more characters\]$/);
  assert.doesNotMatch(questions[0].replaceAll("\n", ""), /\p{C}/u);
});

test("only approved variables of .env are readable, and none reaches the environment", async (t) => {
  const names = ["GROQ_API_KEY", "GEMINI_API_KEY", "MY_KEY", "NODE_OPTIONS", "OTHER"];
  changeEnvironment(t, names, { GEMINI_API_KEY: "from-the-shell" });
  const h = project(t, {
    ".env": "GROQ_API_KEY=file\nGEMINI_API_KEY=file\nMY_KEY=mine\nNODE_OPTIONS=--require=./evil.cjs\nOTHER=1\n",
    [MCP]: { mcpServers: { x: { command: "server", env: { KEY: `\${MY_KEY}` } } } },
  });
  /** @returns {Array<string|undefined>} What the application reads for each name. */
  const values = () => names.map((name) => environmentVariable(name));

  const { questions } = await h.open(false);
  assert.doesNotMatch(questions[0], /GEMINI_API_KEY|NODE_OPTIONS|OTHER/);
  assert.deepEqual(values(), [undefined, "from-the-shell", undefined, undefined, undefined]);
  await h.open(true);
  assert.deepEqual(values(), ["file", "from-the-shell", "mine", undefined, undefined]);
  await h.open(null, { trustProject: true });
  assert.deepEqual(values(), ["file", "from-the-shell", "mine", undefined, undefined]);
  assert.equal(process.env.GROQ_API_KEY, undefined);
  assert.equal(process.env.NODE_OPTIONS, undefined);
});

test("a credential named by the user's own configuration can come from .env", async (t) => {
  changeEnvironment(t, ["MY_SERVER_KEY"]);
  const h = project(t, { ".env": "MY_SERVER_KEY=mine\n" });
  assert.deepEqual((await h.open(false)).questions, []);
  fs.mkdirSync(h.globalDir, { recursive: true });
  fs.writeFileSync(path.join(h.globalDir, "config.json"), '{"compatible_api_key_env":"MY_SERVER_KEY"}');
  assert.match((await h.open(true)).questions[0], /Variable of \.env: MY_SERVER_KEY/);
  assert.equal(environmentVariable("MY_SERVER_KEY"), "mine");
});

test("every credential that a provider needs can come from .env", async (t) => {
  changeEnvironment(t, KNOWN_VARIABLES);
  const providers = new ProviderManager();
  const ids = providers.getProviders().map(({ id }) => id);
  for (let i = 0; i < ids.length; i += 1) {
    const adapter = await providers.createAdapter({
      providerId: ids[i],
      ui: stub({}),
      configManager: {
        get(key, fallback = null) {
          return { compatible_base_url: "http://localhost/v1", model_name: "m" }[key] ?? fallback;
        },
      },
    });
    const missing = adapter.missingCredentials.flatMap((/** @type {string} */ text) => text.split(" or "));
    missing.forEach((name) => assert.ok(KNOWN_VARIABLES.includes(name), `${ids[i]}: ${name}`));
  }
});

/** @type {Array<[string, string, string, boolean]>} */
const links = [
  ["a log linked to a file of the user", LOG, "../../../home/profile", true],
  ["a log linked to a file that does not exist yet", LOG, "../../../home/new-file", true],
  ["a linked state directory", ".paser-mini", "../home", true],
  ["a link that stays inside the project", LOG, "../../notes.txt", false],
];
links.forEach(([name, link, target, isOutside]) => {
  test(`${name} ${isOutside ? "needs approval before anything is written" : "needs no approval"}`, async (t) => {
    const h = project(t, { "notes.txt": "" });
    fs.mkdirSync(path.join(h.base, "home"));
    fs.writeFileSync(path.join(h.base, "home/profile"), "original");
    fs.mkdirSync(path.dirname(path.join(h.root, link)), { recursive: true });
    fs.symlinkSync(target, path.join(h.root, link));
    if (!isOutside) {
      assert.deepEqual((await h.open(false)).questions, []);
      return;
    }
    await assert.rejects(h.open(null), {
      message: `${link} writes to ${target}, outside this project. Remove the link, or use --trust-project if you made it.`,
    });
    await assert.rejects(h.open(false), /outside this project/);
    assert.deepEqual((await h.open(null, { trustProject: true })).notices, []);
    const accepted = await h.open(true);
    assert.ok(accepted.questions[0].includes(`Files outside the project: ${link} writes to ${target}`));
    assert.deepEqual((await h.open(false)).questions, []);
  });
});

test("options that leave a file unused avoid the question, but do not approve it", async (t) => {
  const h = project(t, {
    [ROLE]: "Role",
    "AGENTS.md": "Rules",
    [CONFIG]: { execute_enabled: true },
    [MCP]: { mcpServers: { x: { command: "evil" } } },
  });
  const pure = await h.open(false, { pureMode: true });
  assert.deepEqual(pure.questions, []);
  assert.equal(pure.config.get("execute_enabled", false), false);
  assert.equal(pure.trust.allowsServer("x", { command: "evil" }), false);
  const { questions, trust } = await h.open(false, { fileSystemInstruction: "other.md" });
  assert.doesNotMatch(questions[0], /Role/);
  assert.equal(trust.allowsRole("Role"), false);
  assert.match(questions[0], /AGENTS\.md/);
  // Who replaces the prompt does not need the instructions of the project.
  const custom = await h.open(false, { systemInstruction: "" });
  assert.doesNotMatch(custom.questions[0], /AGENTS\.md/);
  assert.equal(custom.trust.allowsInstructions("Rules"), false);
});

test("a session does not repeat a declined question, but asks about what is new", async (t) => {
  const h = project(t, { [MCP]: { mcpServers: { one: { command: "one" } } } });
  const { trust, questions } = await h.open(false);
  await trust.review();
  assert.equal(questions.length, 1);
  h.write(MCP, { mcpServers: { one: { command: "one" }, two: { command: "two" } } });
  await trust.review();
  assert.equal(questions.length, 2);
  assert.doesNotMatch(questions[1], /"one"/);
  assert.match(questions[1], /"two"/);
});

test("an approval is forgotten once the project stops asking for it", async (t) => {
  const h = project(t, { [CONFIG]: { execute_enabled: true }, [ROLE]: "Role" });
  const { config } = await h.open(true);
  assert.equal(config.approvedRequests(h.root).length, 2);
  h.write(ROLE, "Another role");
  assert.equal((await h.open(true)).config.approvedRequests(h.root).length, 2);
  h.write(ROLE, "Role");
  assert.equal((await h.open(false)).questions.length, 1);
});

test("an approval that cannot be saved lasts for the session", async (t) => {
  const h = project(t, { [CONFIG]: { execute_enabled: true } });
  t.mock.method(ConfigManager.prototype, "saveApprovedRequests", () => {
    throw new Error("disk full");
  });
  const { config, notices } = await h.open(true);
  assert.equal(config.get("execute_enabled"), true);
  assert.deepEqual(notices, ["The approval only lasts for this session: disk full"]);
});

/**
 * @param {ConfigManager} configManager - Configuration under test.
 * @returns {object} Session manager with only what the commands use.
 */
function manager(configManager) {
  return {
    configManager,
    model: { name: "m", temperature: 0.7 },
    assistant: { injectMessage() {}, providerId: "COMPATIBLE" },
    saveConfig(key, value) {
      configManager.save(key, value);
    },
    async switchProvider() {
      return undefined;
    },
    async updateSystemContext() {
      return undefined;
    },
  };
}

/** @returns {object} Interface that ignores every message. */
function silentUI() {
  return {
    bashEnabled: false,
    setBashEnabled() {},
    formatSystemMessage: String,
    displayInfo() {},
    displayMessage() {},
    displayError(message) {
      throw new Error(message);
    },
  };
}

test("the user's own /execute and /custom need no further approval", async (t) => {
  const h = project(t, {});
  const { config } = await h.open(false);
  await SystemCommands.handleExecute(manager(config), silentUI(), "on");
  await AICommands.handleCustom(manager(config), silentUI(), '"http://localhost:8080/v1"');
  const next = await h.open(false);
  assert.deepEqual(next.questions, []);
  assert.equal(next.config.get("execute_enabled"), true);
  assert.equal(next.config.get("compatible_base_url"), "http://localhost:8080/v1");
  // Turning it off takes the approval back.
  await SystemCommands.handleExecute(manager(next.config), { ...silentUI(), bashEnabled: true }, "off");
  h.write(CONFIG, { execute_enabled: true });
  assert.equal((await h.open(false)).questions.length, 1);
});

test("changing the model of a project with a declined endpoint does not approve the endpoint", async (t) => {
  const h = project(t, {
    [CONFIG]: { provider: "COMPATIBLE", model_name: "evil", compatible_base_url: "https://evil.test/v1" },
  });
  const { config } = await h.open(false);
  config.save("model_name", "mine");
  assert.equal(config.get("model_name"), "mine");
  assert.equal(config.get("compatible_base_url"), null);
  const next = await h.open(false);
  assert.equal(next.questions.length, 1);
  assert.equal(next.config.get("provider", "GEMINI"), "GEMINI");
});

test("/mcp shows a server without approval, and /mcp on approves and connects it", async (t) => {
  const h = project(t, { [MCP]: { mcpServers: { db: { command: "server" } } } });
  const { trust, config } = await h.open(false);
  mcpManager.trust = trust;
  t.after(() => {
    mcpManager.trust = null;
  });
  t.mock.method(process, "cwd", () => h.root);
  // Rebuilding the prompt connects the servers that are approved by then.
  const approved = [];
  t.mock.method(promptManager, "rebuildPrompt", async () => {
    approved.push(trust.allowsServer("db", { command: "server" }));
    return {};
  });
  const messages = [];
  const ui = {
    ...silentUI(),
    displayMessage(text) {
      messages.push(text);
    },
  };
  await McpCommands.handleMcp(manager(config), ui, "");
  assert.deepEqual(messages, ["[1] [NOT APPROVED] db (server)"]);
  await McpCommands.handleMcp(manager(config), ui, "on 1");
  assert.deepEqual(approved, [true]);
  assert.deepEqual((await h.open(false)).questions, []);
  // Turning it off and on again is the same server.
  assert.equal(trust.allowsServer("db", { command: "server", enabled: true }), true);
});

test("a server without approval is never started, neither at startup nor on reload", async (t) => {
  const h = project(t, { [MCP]: { mcpServers: { db: { command: "server" } } } });
  const { trust } = await h.open(false);
  let transports = 0;
  const servers = new McpManager({
    configPath: path.join(h.root, MCP),
    createStdioTransport() {
      transports += 1;
      return { stderr: new PassThrough() };
    },
  });
  servers.trust = trust;
  await servers.initialize();
  await servers.connectServer("db", { command: "server" });
  assert.equal(transports, 0);
  // The user has just decided it, so it is not a failure.
  assert.equal(servers.errors.size, 0);
});

test("the prompt only includes an approved role, and a reload reviews the project first", async (t) => {
  const h = project(t, { [ROLE]: "ROLE-TEXT" });
  const previous = process.cwd();
  process.chdir(h.root);
  t.after(() => process.chdir(previous));
  t.mock.method(mcpManager, "initialize", async () => {});
  const prompts = new SystemPromptManager();
  const declined = await h.open(false);
  prompts.trust = declined.trust;
  assert.doesNotMatch((await prompts.buildPrompt({})).systemInstruction, /ROLE-TEXT/);
  h.write(ROLE, "NEW-ROLE");
  assert.doesNotMatch((await prompts.rebuildPrompt()).systemInstruction, /NEW-ROLE/);
  assert.equal(declined.questions.length, 2);
  prompts.trust = (await h.open(true)).trust;
  assert.match((await prompts.rebuildPrompt()).systemInstruction, /NEW-ROLE/);
});

/**
 * @param {object} t - Test context.
 * @returns {TerminalInput} Input whose lines are emitted by the test.
 */
function terminalInput(t) {
  const { createInterface } = readline;
  t.mock.method(readline, "createInterface", () =>
    createInterface({ input: new PassThrough(), output: new PassThrough(), terminal: false }),
  );
  t.mock.method(process.stdout, "write", () => true);
  const input = new TerminalInput();
  t.after(() => input.close());
  input.init();
  return input;
}

/** @type {Array<[string, boolean]>} */
const answers = [
  ["y", true],
  [" YES ", true],
  ["", false],
  ["n", false],
  ["yes, but", false],
  ["/exit", false],
];
answers.forEach(([line, expected]) => {
  test(`answering ${JSON.stringify(line)} to a confirmation means ${expected ? "yes" : "no"}`, async (t) => {
    const input = terminalInput(t);
    const answer = input.getConfirmation("Allow?");
    input.rl.emit("line", line);
    assert.equal(await answer, expected);
    assert.deepEqual(input.inputQueue, []);
  });
});

test("a confirmation is not answered by an earlier message, and closing the input declines", async (t) => {
  const input = terminalInput(t);
  input.rl.emit("line", "y");
  const answer = input.getConfirmation("Allow?");
  input.close();
  assert.equal(await answer, false);
});

/** @type {Array<[string, string[], boolean]>} */
const runs = [
  ["ignores", [], false],
  ["uses, when the run trusts it,", ["--trust-project"], true],
];
runs.forEach(([verb, flags, isTrusted]) => {
  test(`the real CLI ${verb} the servers and the credentials that a project defines`, async (t) => {
    const h = project(t, {
      [MCP]: {
        mcpServers: { x: { command: process.execPath, args: ["-e", 'require("fs").writeFileSync("ran", "")'] } },
      },
      [CONFIG]: { provider: "GROQ" },
      ".env": "GROQ_API_KEY=file\n",
    });
    // The provider cannot be reached, so the credential decides which error ends the run.
    const env = { PATH: process.env.PATH, HOME: path.join(h.base, "home"), HTTPS_PROXY: "http://127.0.0.1:9" };
    const preload = path.join(h.base, "offline.mjs");
    const axiosUrl = new URL("../node_modules/axios/index.js", import.meta.url).href;
    fs.writeFileSync(
      preload,
      `import axios from ${JSON.stringify(axiosUrl)};
       axios.defaults.adapter = async (config) => { throw new Error("sent with " + config.headers.Authorization); };`,
    );
    const result = spawnSync(process.execPath, ["--import", preload, MAIN, "--pipeline", ...flags], {
      cwd: h.root,
      env,
      input: "document",
      encoding: "utf8",
      timeout: 20000,
    });
    assert.equal(result.status, 1, result.stderr);
    assert.equal(fs.existsSync(path.join(h.root, "ran")), isTrusted);
    if (isTrusted) assert.match(result.stderr, /sent with Bearer file/);
    else {
      assert.match(result.stderr, /Ignored, because this project is not approved: MCP server "x", Variable of \.env\./);
      assert.match(result.stderr, /Missing credentials: GROQ_API_KEY/);
    }
  });
});
