import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createServer } from "node:http";
import os from "node:os";
import { evaluateTask, readOptions } from "../scripts/evaluate.js";
import TASKS, { findProblem } from "../scripts/evaluation/tasks.js";

const WITHOUT_ANSWER = "I do not know.";

/** @type {import("node:http").Server} */
let server;
let settings;

/** System prompts that the model received. */
const instructions = new Set();

/** Replies of each task, by the text of its message. */
const replies = new Map(TASKS.map(({ prompt, solution }) => [prompt.trim(), solution]));

before(async () => {
  server = createServer(async (request, response) => {
    const chunks = [];
    request.on("data", (chunk) => chunks.push(chunk));
    request.on("end", () => {
      const { messages } = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      const [{ content: instruction }, { content: prompt }] = messages;
      instructions.add(instruction);
      const turn = messages.filter(({ role }) => role === "assistant").length;
      const content = replies.get(prompt.trim())?.[turn] ?? WITHOUT_ANSWER;
      const usage = { prompt_tokens: 10, completion_tokens: 1 };
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify({ choices: [{ message: { content }, finish_reason: "stop" }], usage }));
    });
  });
  await new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve(undefined));
  });
  const { port } = /** @type {import("node:net").AddressInfo} */ (server.address());
  settings = readOptions(["--endpoint", `http://127.0.0.1:${port}/v1`, "--model", "simulated"]).settings;
});

after(() => server.close());

/**
 * Runs some tasks, two at a time because each one starts a process.
 * @param {typeof TASKS} tasks - Tasks.
 * @returns {Promise<Array<Awaited<ReturnType<typeof evaluateTask>>>>} Results.
 */
async function evaluateAll(tasks) {
  if (!tasks.length) return [];
  const results = await Promise.all(tasks.slice(0, 2).map((task) => evaluateTask(task, settings)));
  return [...results, ...(await evaluateAll(tasks.slice(2)))];
}

test("every task can be completed, and its solution uses the tools that it says", async () => {
  const results = await evaluateAll(TASKS);
  results.forEach(({ name, problem, calls, rejected, usage, answer, seconds }, index) => {
    const { solution } = TASKS[index];
    assert.equal(problem, null, `${name}: ${problem}`);
    assert.equal(calls.length, solution.join("").split("Ə").length - 1, name);
    assert.deepEqual(rejected, [], name);
    assert.equal(usage.requests, solution.length, name);
    assert.equal(usage.input, 10 * solution.length, name);
    assert.equal(answer, solution.at(-1), name);
    assert.ok(seconds > 0);
  });
  assert.equal(results.find(({ name }) => name === "wrong-path").failedCalls, 1);
  assert.deepEqual(
    fs.readdirSync(os.tmpdir()).filter((name) => name.startsWith("paser-evaluation-")),
    [],
  );
});

test("another system prompt can be compared with the current one", async () => {
  const [task] = TASKS;
  instructions.clear();
  await evaluateTask(task, settings);
  await evaluateTask(task, settings, "Another prompt");
  const [current, other] = instructions;
  assert.match(current, /^Tools:\nread\(path, from\?, to\?\)/);
  assert.equal(other, "Another prompt");
});

test("the calls that a model writes wrong are counted, with the reason", async () => {
  const [task] = TASKS;
  const prompt = "List the files.";
  replies.set(prompt, ['Əls(".")\nƏread("README.md", "one")\nƏlist()', "README.md"]);
  const { problem, calls, rejected } = await evaluateTask(
    { ...task, prompt, expected: { answer: "README" } },
    settings,
  );
  assert.equal(problem, null);
  assert.deepEqual(calls, ["list"]);
  assert.equal(rejected.length, 2);
  assert.equal(rejected[0], "Unknown tool: ls");
  assert.match(rejected[1], /^Validation: from: .* Use read\(path, from\?: number, to\?: number\)$/);
});

TASKS.forEach(({ name, files, expected, solution }) => {
  test(`${name} is not complete if the model does nothing, or only says that it did`, () => {
    const outcome = { calls: [], files };
    assert.equal(typeof findProblem(expected, { ...outcome, answer: WITHOUT_ANSWER }), "string");
    const isQuestion = "answer" in expected || "number" in expected;
    assert.equal(findProblem(expected, { ...outcome, answer: solution.at(-1) }) === null, isQuestion);
  });
});

/** @type {Array<[string, Record<string, string|undefined>, RegExp]>} Almost right. */
const mistakes = [
  [
    "rename",
    { "src/api.js": "export function fetchUser() {}\nexport const fetchUserName = 1;\n" },
    /src\/api\.js has other/,
  ],
  [
    "remove-folder",
    { "older/c.txt": undefined, "old/a.txt": undefined, "old/deep/b.txt": undefined },
    /older\/c\.txt does not exist/,
  ],
  ["wrong-path", { "src/config.js": "export const PORT = 4000;\n" }, /src\/app\/config\.js has other contents/],
  [
    "create-json",
    { "config/app.json": '{"name":"Café «Ñandú»","ports":["8080","8443"],"debug":false}' },
    /other values/,
  ],
  ["create-json", { "config/app.json": "{name: 1}" }, /not valid JSON/],
  ["update-json", { "tsconfig.json": '{"compilerOptions":{"target":"ES2022"}}' }, /other contents/],
  ["schwa", { "symbols.txt": "\\u018f \\u0259" }, /other contents/],
];
mistakes.forEach(([name, changes, problem]) => {
  test(`${name} notices ${problem}`, () => {
    const { files, expected } = TASKS.find((task) => task.name === name);
    const left = Object.entries({ ...files, ...changes }).filter(([, text]) => text !== undefined);
    const outcome = { answer: "Done.", calls: [], files: Object.fromEntries(left) };
    assert.match(findProblem(expected, outcome), problem);
  });
});

test("a question is not complete with tools for nothing, and a number can be written in any way", () => {
  const outcome = { calls: ["search"], files: {} };
  assert.match(
    findProblem({ answer: "Paris", withoutTools: true }, { ...outcome, answer: "Paris" }),
    /used search for/,
  );
  assert.equal(findProblem({ number: 12345 }, { ...outcome, answer: "It is 12,345.00" }), null);
  assert.match(findProblem({ number: 12345 }, { ...outcome, answer: "It is 12,354" }), /does not say 12345/);
});

test("a failure of the provider is the reason, without the key", async () => {
  const [task] = TASKS;
  const broken = { ...settings, provider: "GEMINI", model_name: "" };
  const { GEMINI_API_KEY } = process.env;
  delete process.env.GEMINI_API_KEY;
  try {
    const { problem, usage } = await evaluateTask(task, broken);
    assert.match(problem, /^Missing credentials: GEMINI_API_KEY/);
    assert.equal(usage.requests, 0);
  } finally {
    process.env.GEMINI_API_KEY = GEMINI_API_KEY;
  }
});

test("the options choose the provider, the model and the tasks", () => {
  const {
    settings: chosen,
    tasks,
    repeat,
  } = readOptions(["--provider", "groq", "--rpm", "30", "--repeat", "3", "schwa", "quotes"]);
  assert.deepEqual(chosen, { provider: "GROQ", model_name: "openai/gpt-oss-20b", rpm_limit: 30 });
  assert.deepEqual([tasks.map(({ name }) => name), repeat], [["quotes", "schwa"], 3]);
  assert.equal(readOptions([]).tasks.length, TASKS.length);
  assert.throws(() => readOptions(["other"]), /Unknown task: other/);
  assert.throws(() => readOptions(["--provider", "other"]), /Unknown provider: other/);
  assert.throws(() => readOptions(["--endpoint", "http://localhost/v1"]), /needs --model/);
  assert.throws(() => readOptions(["--repeat", "0"]), /Not a positive integer: 0/);
});
