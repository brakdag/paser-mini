import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import { fileURLToPath } from "node:url";
import parseCliOptions from "../src/core/cliOptions.js";
import { SystemPromptManager } from "../src/core/systemPromptManager.js";
import mcpManager from "../src/infrastructure/mcpManager.js";

["--no-system-instruction", "-nsi"].forEach((flag) => {
  test(`${flag} selects pure mode and bypasses MCP and prompt files`, async (t) => {
    const options = parseCliOptions(["node", "paser-mini", flag, "-fsi", "/missing/injection.txt"]);
    assert.equal(options.pureMode, true);
    assert.equal(options.systemInstruction, undefined);
    const initialize = t.mock.method(mcpManager, "initialize", async () => {
      throw new Error("Pure mode must not initialize MCP");
    });
    const context = await new SystemPromptManager().buildPrompt(options);
    assert.deepEqual(context, { systemInstruction: "", filteredTools: {}, pureMode: true });
    assert.equal(initialize.mock.callCount(), 0);
  });
});

test("normal mode initializes MCP and preserves an explicitly empty custom prompt", async (t) => {
  const initialize = t.mock.method(mcpManager, "initialize", async () => undefined);
  t.mock.method(mcpManager, "getTools", () => ({}));
  t.mock.method(mcpManager, "getSchemas", () => ({}));
  const manager = new SystemPromptManager();
  const context = await manager.buildPrompt(parseCliOptions(["node", "paser-mini", "-si", ""]));
  assert.equal(context.systemInstruction, "");
  assert.equal(context.pureMode, false);
  assert.equal(typeof context.filteredTools.read, "function");
  assert.equal(initialize.mock.callCount(), 1);
  const pure = await manager.buildPrompt(parseCliOptions(["node", "paser-mini", "-nsi"]));
  assert.equal(pure.pureMode, true);
  assert.equal(initialize.mock.callCount(), 1);
  assert.deepEqual(await manager.rebuildPrompt(), pure);
  assert.equal(initialize.mock.callCount(), 1);
});

test("only a turn that nobody can interrupt has limits, unless the user asks for one", () => {
  /**
   * @param {...string} args - Command-line arguments.
   * @returns {object} Limits of a turn.
   */
  const limits = (...args) => parseCliOptions(["node", "paser-mini", ...args]).limits;
  assert.deepEqual(limits(), {});
  assert.deepEqual(limits("--pipeline"), { maxRequests: 100, maxErrors: 10 });
  assert.deepEqual(limits("--github-mode"), { maxRequests: 100, maxErrors: 10 });
  assert.deepEqual(limits("--github-mode", "--max-requests", "300"), { maxRequests: 300, maxErrors: 10 });
  assert.deepEqual(limits("--max-requests", "20"), { maxRequests: 20 });
  ["0", "-1", "1.5", "ten", "", "9".repeat(20)].forEach((value) =>
    assert.throws(() => limits(`--max-requests=${value}`), /must be a positive integer/, value),
  );
});

test("--continue goes with a message, and only where the user can write", () => {
  const parse = (...args) => parseCliOptions(["node", "paser-mini", ...args]);
  assert.equal(parse().continue, undefined);
  assert.equal(parse("--continue").continue, true);
  const { continue: isContinued, message } = parse("-c", "go", "on");
  assert.deepEqual([isContinued, message], [true, "go on"]);
  ["--pipeline", "--github-mode"].forEach((mode) =>
    assert.throws(() => parse("--continue", mode), /cannot be combined with --pipeline or --github-mode/),
  );
});

test("reset is not offered when there is only one turn", async (t) => {
  t.mock.method(mcpManager, "initialize", async () => undefined);
  t.mock.method(mcpManager, "getTools", () => ({}));
  t.mock.method(mcpManager, "getSchemas", () => ({}));
  /**
   * @param {...string} args - Command-line arguments.
   * @returns {Promise<{filteredTools: object, systemInstruction: string}>} Prompt and tools of the session.
   */
  const build = (...args) => new SystemPromptManager().buildPrompt(parseCliOptions(["node", "paser-mini", ...args]));
  const [interactive, ...others] = await Promise.all([build(), build("--pipeline"), build("--github-mode")]);
  assert.equal(typeof interactive.filteredTools.reset, "function");
  assert.match(interactive.systemInstruction, /\nreset\(/);
  others.forEach(({ filteredTools, systemInstruction }) => {
    assert.equal(filteredTools.reset, undefined);
    assert.equal(typeof filteredTools.read, "function");
    assert.doesNotMatch(systemInstruction, /\nreset\(/);
  });
});

test("default and custom system instructions do not imply pure mode", () => {
  assert.equal(parseCliOptions(["node", "paser-mini"]).pureMode, false);
  const options = parseCliOptions([
    "node",
    "paser-mini",
    "-si",
    "Custom",
    "-isi",
    "Role",
    "-m",
    "Hello",
    "--github-mode",
  ]);
  assert.equal(options.pureMode, false);
  assert.equal(options.systemInstruction, "Custom");
  assert.equal(options.injectSystemInstruction, "Role");
  assert.equal(options.message, "Hello");
  assert.equal(options.githubMode, true);
  assert.equal(parseCliOptions(["node", "paser-mini", "-si", ""]).pureMode, false);
});

test("aliases of several letters are expanded only where an option is expected", () => {
  /**
   * @param {string[]} args - User arguments.
   * @returns {object} Parsed options.
   */
  const parse = (...args) => parseCliOptions(["node", "paser-mini", ...args]);
  assert.equal(parse("-fsi", "role.md").fileSystemInstruction, "role.md");
  assert.equal(parse("-m", "-nsi").message, "-nsi");
  assert.equal(parse("-m", "-nsi").pureMode, false);
  assert.equal(parse("-si", "-isi").systemInstruction, "-isi");
  assert.equal(parse("-m", "Hello", "-nsi").pureMode, true);
  assert.equal(parse("--", "-nsi").pureMode, false);
  assert.equal(parse("extra", "-nsi").pureMode, true);
});

test("the words after the options are the initial message", () => {
  /**
   * @param {...string} args - User arguments.
   * @returns {string|undefined} Initial message.
   */
  const message = (...args) => parseCliOptions(["node", "paser-mini", ...args]).message;
  assert.equal(message(), undefined);
  assert.equal(message("hola"), "hola");
  assert.equal(message("Explain", "this", "--max-requests", "3", "project"), "Explain this project");
  assert.equal(message("--pipeline", "Summarize"), "Summarize");
  assert.equal(message("--", "-nsi"), "-nsi");
  assert.throws(() => message("-m", "one", "two"), /Give the initial message once/);
});

test("--version shows the version of the package and ends", async () => {
  const main = fileURLToPath(new URL("../src/main.js", import.meta.url));
  const { version } = JSON.parse(await fs.readFile(new URL("../package.json", import.meta.url), "utf8"));
  ["--version", "-v"].forEach((flag) => {
    const result = spawnSync(process.execPath, [main, flag], { encoding: "utf8" });
    assert.deepEqual([result.status, result.stdout, result.stderr], [0, `${version}\n`, ""]);
  });
});

test("the last system instruction option wins when positive and negative flags are combined", () => {
  const disabled = parseCliOptions(["node", "paser-mini", "-si", "Custom", "-nsi"]);
  assert.equal(disabled.pureMode, true);
  assert.equal(disabled.systemInstruction, undefined);
  const custom = parseCliOptions(["node", "paser-mini", "-nsi", "-si", "Custom"]);
  assert.equal(custom.pureMode, false);
  assert.equal(custom.systemInstruction, "Custom");
});
