import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import { stripVTControlCharacters } from "node:util";

const source = fileURLToPath(new URL("../", import.meta.url));
const INPUTS = ["src", "tests", "scripts", "package.json", "install.sh", "jsconfig.json", "eslint.config.js", "typecheck-baseline.json"];
const EXCLUDED = new Set([".paser-mini", ".git", ".codex", ".agents", ".aws", ".env"]);
const INHERITED = ["PATH", "TMPDIR", "TEMP", "TMP", "LANG", "LC_ALL", "TERM", "CI", "NO_COLOR", "FORCE_COLOR"];
// Dummy credentials keep providers constructible; tests use fake transports, never these values.
const CREDENTIALS = ["GEMINI_API_KEY", "GROQ_API_KEY", "CEREBRAS_API_KEY", "HUGGINGFACE_API_KEY", "ZENMUX_API_KEY",
  "CLOUDFLARE_API_KEY", "CLOUDFLARE_ACCOUNT_ID", "NVIDIA_API_KEY", "OPENROUTER_API_KEY", "ZAI_API_KEY", "COHERE_API_KEY"];
const MAX_GROUPS = 4;
const DEADLINE_MS = 180000;
// Approximate seconds of the slowest files, only to balance groups; a stale value costs time, not correctness.
const SLOW_FILES = {
  "applicationLifecycle.test.js": 45, "backlogFeatures.test.js": 25, "systemTools.test.js": 16, "evalTools.test.js": 8,
  "evalTools.isolation.test.js": 8, "typecheck.test.js": 6, "evalTools.deadline.test.js": 5, "auditBacklog.test.js": 3,
};

/**
 * Excludes application state and leftover test fixtures from the disposable copy.
 * @param {string} entry - Source file or directory.
 * @returns {boolean} Whether the entry belongs in the test project.
 */
const belongs = entry => !EXCLUDED.has(path.basename(entry)) && !path.basename(entry).startsWith("tmp-");

/**
 * Runs test files in one process, inside a disposable project with its own HOME.
 * @param {string[]} args - Test files and Node test options.
 * @param {"inherit"|"pipe"} output - Whether to show output live or collect it.
 * @returns {Promise<{passed: boolean, output: string}>} Outcome and collected output.
 */
async function runIsolated(args, output) {
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), "paser-tests-"));
  try {
    const project = path.join(temporary, "project");
    const home = path.join(temporary, "home");
    fs.mkdirSync(project);
    fs.mkdirSync(home);
    INPUTS.forEach(name => fs.cpSync(path.join(source, name), path.join(project, name), { recursive: true, filter: belongs }));
    fs.symlinkSync(path.join(source, "node_modules"), path.join(project, "node_modules"), "dir");
    const env = {
      ...Object.fromEntries(CREDENTIALS.map(name => [name, "test-credential"])),
      ...Object.fromEntries(INHERITED.filter(name => process.env[name] !== undefined).map(name => [name, process.env[name]])),
      HOME: home, PASER_MINI_LOG_LEVEL: "off",
    };
    const child = spawn(process.execPath, ["--test", "--test-isolation=none", "--test-timeout=60000", ...args], {
      cwd: project, env, stdio: ["inherit", output, output], timeout: DEADLINE_MS, killSignal: "SIGKILL",
    });
    const chunks = [];
    [child.stdout, child.stderr].forEach(stream => stream?.on("data", chunk => chunks.push(chunk)));
    const { code, signal } = await new Promise((resolve, reject) => {
      child.once("error", reject);
      child.once("close", (exitCode, exitSignal) => resolve({ code: exitCode, signal: exitSignal }));
    });
    if (signal) chunks.push(Buffer.from(`Test process terminated by ${signal}.\n`));
    if (signal && output === "inherit") console.error(`Test process terminated by ${signal}.`);
    return { passed: code === 0, output: Buffer.concat(chunks).toString("utf8") };
  } finally {
    fs.rmSync(temporary, { recursive: true, force: true });
  }
}

/**
 * Distributes every test file, slowest first, always to the group with the least work.
 * @param {number} count - Number of groups.
 * @returns {string[][]} Test files of each group.
 */
function balancedGroups(count) {
  const groups = Array.from({ length: count }, () => ({ seconds: 0, files: [] }));
  fs.readdirSync(path.join(source, "tests"), { recursive: true, encoding: "utf8" })
    .filter(name => name.endsWith(".test.js"))
    .map(name => ({ name, seconds: SLOW_FILES[path.basename(name)] ?? 0.5 }))
    .sort((left, right) => right.seconds - left.seconds || left.name.localeCompare(right.name))
    .forEach(({ name, seconds }) => {
      const [group] = groups.toSorted((left, right) => left.seconds - right.seconds);
      group.files.push(`tests/${name}`);
      group.seconds += seconds;
    });
  return groups.map(group => group.files);
}

/**
 * Runs the complete suite in parallel groups, printing each one when it finishes.
 * @returns {Promise<boolean>} Whether every group passed.
 */
async function runSuite() {
  const started = performance.now();
  const groups = balancedGroups(Math.min(MAX_GROUPS, os.availableParallelism()));
  const results = await Promise.all(groups.map(async (files, index) => {
    const result = await runIsolated(["--test-reporter=spec", ...files], "pipe");
    console.log(`${result.output}\nGroup ${index + 1}/${groups.length}: ${result.passed ? "passed" : "FAILED"}\n`);
    return result;
  }));
  /**
   * @param {string} name - Counter printed by the spec reporter.
   * @returns {number} Total across groups.
   */
  const total = name => results.reduce((sum, { output }) => sum + Number(new RegExp(`^\\S+ ${name} (\\d+)$`, "mu").exec(stripVTControlCharacters(output))?.[1] ?? 0), 0);
  const failed = results.flatMap(({ passed }, index) => passed ? [] : [index + 1]);
  console.log(`Total: ${total("pass")} passed, ${total("fail")} failed, ${total("cancelled")} cancelled in ${Math.round((performance.now() - started) / 1000)} s.`);
  if (failed.length) console.error(`Failed groups: ${failed.join(", ")}. Details are in their output above.`);
  return failed.length === 0;
}

// Explicit files or options run in one process with live output.
const args = process.argv.slice(2);
const passed = args.length ? (await runIsolated(args, "inherit")).passed : await runSuite();
process.exitCode = passed ? 0 : 1;
