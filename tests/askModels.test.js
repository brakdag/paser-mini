import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { fileURLToPath } from "node:url";
import axios from "axios";
import { askModels } from "../scripts/askModels.js";
import DEFAULT_MODELS from "../src/infrastructure/providerDefaults.js";

const USAGE = { prompt_tokens: 20, completion_tokens: 3 };

/**
 * Answers the requests of every provider without a network.
 * @param {object} t - Test context.
 * @param {(url: string, config: object) => object|undefined} [change] - Different data for a request.
 * @returns {Array<{url: string, payload: object}>} Requests.
 */
function simulateProviders(t, change = () => undefined) {
  const requests = [];
  const previous = axios.defaults.adapter;
  t.after(() => {
    axios.defaults.adapter = previous;
  });
  /**
   * @param {object} config - Request.
   * @returns {Promise<object>} Response.
   */
  axios.defaults.adapter = async (config) => {
    const url = axios.getUri(config);
    const payload = JSON.parse(config.data);
    requests.push({ url, payload });
    const answer = await change(url, config);
    if (answer) return { status: 200, headers: {}, config, ...answer };
    /** @type {object} */
    let data = { choices: [{ message: { content: "Yes" }, finish_reason: "stop" }], usage: USAGE };
    if (url.includes("googleapis"))
      data = { candidates: [{ content: { parts: [{ text: "Yes" }] } }], usageMetadata: { promptTokenCount: 20 } };
    if (url.includes("cohere")) data = { message: { content: [{ text: "Yes" }] } };
    if (payload.stream)
      data = Readable.from([
        `data: ${JSON.stringify({ choices: [{ delta: { content: "Yes" }, finish_reason: "stop" }], usage: USAGE })}\n\n`,
        "data: [DONE]\n\n",
      ]);
    return { status: 200, headers: {}, config, data };
  };
  return requests;
}

/**
 * Defines variables until the end of the test.
 * @param {object} t - Test context.
 * @param {Record<string, string|undefined>} variables - Values, or undefined to delete them.
 */
function setVariables(t, variables) {
  Object.entries(variables).forEach(([name, value]) => {
    const previous = process.env[name];
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
    t.after(() => {
      process.env[name] = previous;
    });
  });
}

test("every default model is asked once, in the same way as in a session", async (t) => {
  const requests = simulateProviders(t);
  const answers = await askModels();
  assert.deepEqual(
    answers.map(({ provider, model }) => [provider, model]),
    Object.entries(DEFAULT_MODELS),
  );
  answers.forEach(({ provider, problem, missing, seconds, tokens }) => {
    assert.equal(problem, null, provider);
    assert.deepEqual(missing, []);
    assert.ok(seconds > 0 && seconds < 20);
    assert.match(tokens, /^1 request · /);
  });
  assert.equal(requests.length, answers.length);
  const groq = requests.find(({ url }) => url.includes("groq")).payload;
  assert.equal(groq.stream, true);
  assert.equal(groq.reasoning_effort, "medium");
  assert.equal(answers.find(({ provider }) => provider === "GROQ").tokens, "1 request · 20 input · 3 output");
});

test("a provider without its key is not asked, and only the chosen ones are", async (t) => {
  const requests = simulateProviders(t);
  setVariables(t, { GROQ_API_KEY: undefined, CLOUDFLARE_ACCOUNT_ID: undefined });
  const answers = await askModels({ providers: ["groq", "CLOUDFLARE", "Cerebras"] });
  assert.deepEqual(
    answers.map(({ provider, missing, problem }) => [provider, missing, problem]),
    [
      ["GROQ", ["GROQ_API_KEY"], null],
      ["CEREBRAS", [], null],
      ["CLOUDFLARE", ["CLOUDFLARE_ACCOUNT_ID"], null],
    ],
  );
  assert.equal(requests.length, 1);
  await assert.rejects(askModels({ providers: ["groq", "gorq"] }), /Unknown provider: GORQ\. Use GEMINI, .*ZAI$/);
});

test("the first error is shown, without the key, and it is not tried again", async (t) => {
  setVariables(t, { GROQ_API_KEY: "gsk_0123456789" });
  const requests = simulateProviders(t, (url, config) => {
    if (url.includes("groq")) {
      const data = { error: { message: "Invalid key gsk_0123456789" } };
      throw Object.assign(new Error("HTTP 401"), { config, response: { status: 401, headers: {}, data } });
    }
    if (url.includes("cerebras"))
      throw Object.assign(new Error("Service unavailable"), { config, response: { status: 503, headers: {} } });
    if (url.includes("z.ai")) return { data: { choices: [{ message: { content: "Y" }, finish_reason: "length" }] } };
    return undefined;
  });
  const answers = await askModels({ providers: ["GROQ", "CEREBRAS", "ZAI"] });
  assert.equal(answers[0].problem, "Invalid key [GROQ_API_KEY]");
  assert.equal(answers[1].problem, "Service unavailable");
  assert.match(answers[2].problem, /reached the output limit/);
  assert.equal(requests.length, 3);
});

test("a model that takes too long is a problem", async (t) => {
  simulateProviders(
    t,
    (_url, { signal }) =>
      new Promise((_resolve, reject) => {
        signal.addEventListener("abort", () => reject(signal.reason), { once: true });
      }),
  );
  const [{ problem }] = await askModels({ providers: ["ZAI"], timeoutMs: 100 });
  assert.equal(problem, "no answer in 0.1 seconds");
});

test("the command only asks with --live, and fails if a model does not answer or there is no key", async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "paser-ask-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const project = fileURLToPath(new URL("../", import.meta.url));
  ["scripts", "src"].forEach((name) =>
    fs.cpSync(path.join(project, name), path.join(directory, name), { recursive: true }),
  );
  fs.writeFileSync(path.join(directory, "package.json"), '{"type":"module"}');
  const simulation = path.join(directory, "simulation.mjs");
  fs.writeFileSync(simulation, 'globalThis.fetch = async () => new Response("", { status: 404 });');
  /**
   * @param {string[]} args - Arguments of the command.
   * @param {object} [env] - Additional variables.
   * @returns {{status: number|null, stdout: string, stderr: string}} Result of the command.
   */
  const run = (args, env) =>
    spawnSync(process.execPath, ["--import", simulation, path.join(directory, "scripts/checkModels.js"), ...args], {
      encoding: "utf8",
      env: { PATH: process.env.PATH, HOME: directory, ...env },
    });
  // The weekly job of GitHub installs nothing, so without --live it has to work without dependencies.
  const weekly = run([]);
  assert.match(weekly.stdout, /✗ GEMINI .*: not found/, weekly.stderr);

  fs.symlinkSync(path.join(project, "node_modules"), path.join(directory, "node_modules"), "dir");
  const withoutKeys = run(["--live"]);
  assert.equal(withoutKeys.status, 1, withoutKeys.stderr);
  assert.match(withoutKeys.stdout, /- GROQ was not asked: GROQ_API_KEY not defined\n/);
  assert.match(withoutKeys.stdout, /\n0 asked, 0 with problems\.\n$/);

  fs.writeFileSync(
    simulation,
    `import axios from "axios";
    axios.defaults.adapter = async (config) => {
      if (config.headers.Authorization !== "Bearer from-the-file") throw Error("wrong key");
      const content = config.url && process.env.EMPTY ? "" : "Yes";
      return { status: 200, headers: {}, config, data: { choices: [{ message: { content }, finish_reason: "stop" }] } };
    };`,
  );
  fs.writeFileSync(path.join(directory, ".env"), "GROQ_API_KEY=from-the-file\n");
  const answered = run(["--live", "groq"]);
  assert.equal(answered.status, 0, answered.stderr);
  assert.match(answered.stdout, /^✓ GROQ openai\/gpt-oss-20b: \d\.\d s, 1 request · .*\n1 asked, 0 with problems\.\n$/);
  const empty = run(["--live", "groq"], { EMPTY: "1" });
  assert.equal(empty.status, 1);
  assert.match(
    empty.stdout,
    /^✗ GROQ openai\/gpt-oss-20b: \d\.\d s, Empty response from Groq\n1 asked, 1 with problems\.\n$/,
  );
});
