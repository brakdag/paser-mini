import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs, promisify } from "node:util";
import ProviderManager from "../src/infrastructure/providerManager.js";
import { describeTokens } from "../src/infrastructure/tokenUsage.js";
import TASKS, { findProblem } from "./evaluation/tasks.js";

const execFileAsync = promisify(execFile);
const RUNNER = fileURLToPath(new URL("./evaluation/runTask.js", import.meta.url));
const PROJECT_VARIABLES = fileURLToPath(new URL("../.env", import.meta.url));
/** A task takes from one to four requests. A model that repeats itself has to stop long before the usual limit. */
const LIMITS = { maxRequests: 15, maxErrors: 5 };
const DEADLINE_MS = 5 * 60 * 1000;
const HELP = `Usage: npm run evaluate -- [options] [task...]

Asks a model to complete small tasks in temporary projects, and checks the files that it leaves.
It uses your keys, from the environment or from the .env of this repository.

  --provider <name>   Provider (default: gemini)
  --model <id>        Model (default: the one of the provider)
  --endpoint <url>    Your own server, instead of a provider
  --rpm <number>      Requests per minute (default: 15, or no limit with your own server)
  --repeat <number>   Times that each task is done, because a model does not always answer the same (default: 1)
  --prompt <file>     Use this system prompt instead of the current one, to compare both
  --output <file>     Save the results as JSON, to compare them later
  --list              Show the tasks`;

/**
 * Result of a task.
 * @typedef {object} Result
 * @property {string} name - Task.
 * @property {string|null} problem - Why it is not complete, if it is not.
 * @property {string[]} calls - Tools that it used.
 * @property {number} failedCalls - Calls that failed.
 * @property {string[]} rejected - Why some calls did not run, because the model wrote them wrong.
 * @property {object} usage - Tokens, as the provider counts them.
 * @property {number} seconds - Time.
 * @property {string} answer - Last reply.
 */

/**
 * Reads the files of a directory, without following links.
 * @param {string} directory - Directory.
 * @returns {Record<string, string>} Contents by relative path.
 */
function readFiles(directory) {
  const entries = fs.readdirSync(directory, { recursive: true, withFileTypes: true });
  return Object.fromEntries(
    entries
      .filter((entry) => entry.isFile())
      .map((entry) => path.join(entry.parentPath, entry.name))
      .map((file) => [path.relative(directory, file), fs.readFileSync(file, "utf8")]),
  );
}

/**
 * Asks a model to complete a task in a temporary project, and checks what it left.
 * @param {import("./evaluation/tasks.js").Task} task - Task.
 * @param {Record<string, unknown>} settings - Configuration of Paser Mini: provider, model and limits.
 * @param {string} [instruction] - System prompt, instead of the current one.
 * @returns {Promise<Result>} Result.
 */
export async function evaluateTask({ name, files, prompt, expected }, settings, instruction) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "paser-evaluation-"));
  const project = path.join(base, "project");
  try {
    Object.entries(files).forEach(([file, text]) => {
      fs.mkdirSync(path.dirname(path.join(project, file)), { recursive: true });
      fs.writeFileSync(path.join(project, file), text);
    });
    const started = performance.now();
    const { stdout } = await execFileAsync(
      process.execPath,
      [RUNNER, JSON.stringify({ prompt, settings, instruction, limits: LIMITS })],
      // With another HOME, the configuration of the user does not change the result.
      { cwd: project, env: { ...process.env, HOME: base }, timeout: DEADLINE_MS, maxBuffer: 64 * 1024 * 1024 },
    );
    const seconds = (performance.now() - started) / 1000;
    const { answer, calls, rejected, usage, problem } = JSON.parse(stdout);
    const names = calls.map((call) => call.name);
    return {
      name,
      problem: problem ?? findProblem(expected, { answer, calls: names, files: readFiles(project) }),
      calls: names,
      failedCalls: calls.filter(({ success }) => !success).length,
      rejected,
      usage,
      seconds,
      answer,
    };
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
}

/**
 * Reads the arguments.
 * @param {string[]} args - Command-line arguments.
 * @returns {{values: object, tasks: import("./evaluation/tasks.js").Task[], settings: object, repeat: number}} Options.
 * @throws {Error} If a task, a provider or a number is not valid.
 */
export function readOptions(args) {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      provider: { type: "string", default: "gemini" },
      model: { type: "string" },
      endpoint: { type: "string" },
      rpm: { type: "string" },
      repeat: { type: "string", default: "1" },
      prompt: { type: "string" },
      output: { type: "string" },
      list: { type: "boolean" },
      help: { type: "boolean", short: "h" },
    },
  });
  const unknown = positionals.filter((name) => !TASKS.some((task) => task.name === name));
  if (unknown.length) throw new Error(`Unknown task: ${unknown.join(", ")}. Use --list to see them`);
  const id = values.endpoint ? "COMPATIBLE" : values.provider.toUpperCase();
  const provider = new ProviderManager().getProviders().find((one) => one.id === id);
  if (!provider) throw new Error(`Unknown provider: ${values.provider}`);
  const model = values.model ?? provider.defaultModel;
  if (!model) throw new Error("--endpoint needs --model");
  [values.rpm ?? "1", values.repeat].forEach((number) => {
    if (!/^[1-9]\d{0,5}$/.test(number)) throw new Error(`Not a positive integer: ${number}`);
  });
  return {
    values,
    tasks: positionals.length ? TASKS.filter(({ name }) => positionals.includes(name)) : TASKS,
    settings: {
      provider: id,
      model_name: model,
      ...(values.rpm && { rpm_limit: Number(values.rpm) }),
      ...(values.endpoint && { compatible_base_url: values.endpoint }),
    },
    repeat: Number(values.repeat),
  };
}

/**
 * Adds up the tokens of several results.
 * @param {Result[]} results - Results.
 * @returns {object} Total.
 */
function addUsage(results) {
  return results
    .map(({ usage }) => usage)
    .reduce((total, usage) =>
      Object.fromEntries(Object.entries(total).map(([key, count]) => [key, count + usage[key]])),
    );
}

/**
 * Runs the tasks one after another, because free plans limit the requests per minute.
 * @param {string[]} args - Command-line arguments.
 * @returns {Promise<boolean>} Whether every task is complete.
 */
async function main(args) {
  const { values, tasks, settings, repeat } = readOptions(args);
  if (values.help || values.list) {
    console.log(values.help ? HELP : TASKS.map(({ name, goal }) => `${name.padEnd(17)}${goal}`).join("\n"));
    return true;
  }
  if (fs.existsSync(PROJECT_VARIABLES)) process.loadEnvFile(PROJECT_VARIABLES);
  const instruction = values.prompt && fs.readFileSync(values.prompt, "utf8");
  console.log(`${settings.provider} ${settings.model_name}\n`);
  /** @type {Result[]} */
  const results = [];
  for (let index = 0; index < tasks.length * repeat; index += 1) {
    const result = await evaluateTask(tasks[Math.floor(index / repeat)], settings, instruction);
    results.push(result);
    const { name, problem, usage, seconds } = result;
    const detail = [problem, ...result.rejected].filter(Boolean).map((text) => `\n    ${text}`);
    console.log(
      `${problem ? "✗" : "✓"} ${name.padEnd(16)} ${seconds.toFixed(1).padStart(5)} s  ${describeTokens(usage)}${detail.join("")}`,
    );
  }
  const complete = results.filter(({ problem }) => !problem).length;
  const rejected = results.reduce((sum, result) => sum + result.rejected.length, 0);
  console.log(
    `\n${complete} of ${results.length} complete, ${rejected} calls written wrong · ${describeTokens(addUsage(results))}`,
  );
  if (values.output) {
    fs.writeFileSync(
      values.output,
      `${JSON.stringify({ date: new Date().toISOString(), settings, prompt: values.prompt, results }, null, 2)}\n`,
    );
  }
  return complete === results.length;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    if (!(await main(process.argv.slice(2)))) process.exitCode = 1;
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
