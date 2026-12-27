import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import checkModels from "../scripts/checkModels.js";
import DEFAULT_MODELS, { BUNDLED_MODELS } from "../src/infrastructure/providerDefaults.js";
import ProviderManager from "../src/infrastructure/providerManager.js";

const SCRIPT = fileURLToPath(new URL("../scripts/checkModels.js", import.meta.url));

/**
 * Simulates the public catalogs. Every model exists and is healthy, unless the test changes an answer.
 * @param {object} t - Test context.
 * @param {(url: string, attempt: number) => Response|undefined} [change] - Different answer for a request.
 * @returns {string[]} Addresses requested.
 */
function simulateCatalogs(t, change = () => undefined) {
  const requested = [];
  const healthy = { expiration_date: null, deprecated: false, providers: [{ status: "error" }, { status: "live" }] };
  const data = Object.values(BUNDLED_MODELS)
    .flat()
    .map((id) => ({ id, ...healthy }));
  t.mock.method(globalThis, "fetch", async (url) => {
    requested.push(url);
    const changed = change(url, requested.filter((other) => other === url).length);
    if (changed) return changed;
    if (url.endsWith(".toml")) return new Response('schema = 2\nname = "Model"\n');
    return Response.json(url.includes("cloudflare") ? { deprecated: false } : { data });
  });
  return requested;
}

/**
 * @param {string} provider - Provider identifier.
 * @param {object} fields - Fields of each model.
 * @returns {Response} Catalog with the models of that provider.
 */
const catalogOf = (provider, fields) =>
  Response.json({ data: BUNDLED_MODELS[provider].map((id) => ({ id, ...fields })) });

test("every model named in the code is checked, and each file is downloaded once", async (t) => {
  const requested = simulateCatalogs(t);
  const results = await checkModels();
  assert.deepEqual(
    results.map(({ provider, model }) => [provider, model]),
    Object.entries(BUNDLED_MODELS).flatMap(([provider, models]) => models.map((model) => [provider, model])),
  );
  results.forEach(({ model, problem }) => assert.equal(problem, null, model));
  assert.equal(new Set(requested).size, requested.length);
  const providers = new ProviderManager().getProviders().filter(({ id }) => id !== "COMPATIBLE");
  assert.deepEqual(
    providers.map(({ id, defaultModel }) => [id, defaultModel]),
    Object.entries(BUNDLED_MODELS).map(([id, [first]]) => [id, first]),
  );
  assert.equal(DEFAULT_MODELS.GROQ, "openai/gpt-oss-20b");
  // The names have to fit in the addresses.
  assert.ok(requested.some((url) => url.endsWith("/providers/groq/models/openai/gpt-oss-20b.toml")));
  assert.ok(requested.some((url) => url.endsWith("/workers-ai-models/gemma-4-26b-a4b-it.json")));
});

/** @type {Array<[string, string, () => Response, string]>} */
const retirements = [
  ["GEMINI", "/google/", () => new Response("404: Not Found", { status: 404 }), "not found"],
  ["GROQ", "/groq/", () => new Response('name = "Model"\nstatus = "deprecated"\n'), "deprecated"],
  ["NVIDIA", "nvidia.com", () => Response.json({ data: [{ id: "another/model" }] }), "not found"],
  [
    "OPENROUTER",
    "openrouter.ai",
    () => catalogOf("OPENROUTER", { expiration_date: "2027-01-28" }),
    "will be retired on 2027-01-28",
  ],
  [
    "HUGGINGFACE",
    "huggingface.co",
    () => catalogOf("HUGGINGFACE", { providers: [{ status: "error" }] }),
    "no company serves it",
  ],
  ["CEREBRAS", "cerebras.ai", () => catalogOf("CEREBRAS", { deprecated: true }), "deprecated"],
  ["CLOUDFLARE", "cloudflare", () => Response.json({ deprecated: true }), "deprecated"],
];
retirements.forEach(([provider, address, answer, expected]) => {
  test(`${provider}: a model that was retired, or will be, is reported`, async (t) => {
    simulateCatalogs(t, (url) => (url.includes(address) ? answer() : undefined));
    const results = await checkModels();
    results.forEach((result) =>
      assert.equal(
        result.problem,
        result.provider === provider ? expected : null,
        `${result.provider} ${result.model}`,
      ),
    );
  });
});

test("a source is tried three times before giving up", async (t) => {
  /** @returns {Response} Answer of a server with problems. */
  const unavailable = () => new Response("Service Unavailable", { status: 503 });
  const requested = simulateCatalogs(t, (url, attempt) => {
    if (url.includes("zenmux") && attempt < 3) return unavailable();
    return url.includes("nvidia.com") ? unavailable() : undefined;
  });
  const results = await checkModels({ retryMs: 1 });
  assert.equal(results.find(({ provider }) => provider === "ZENMUX").problem, null);
  assert.equal(results.find(({ provider }) => provider === "NVIDIA").problem, "could not be checked, HTTP 503");
  assert.equal(requested.filter((url) => url.includes("nvidia.com")).length, 3);
});

test("a network failure gives its reason", async (t) => {
  simulateCatalogs(t, (url) => {
    if (!url.includes("nvidia.com")) return undefined;
    throw new TypeError("fetch failed", { cause: new Error("getaddrinfo ENOTFOUND") });
  });
  const { problem } = (await checkModels({ retryMs: 1 })).find(({ provider }) => provider === "NVIDIA");
  assert.equal(problem, "could not be checked, getaddrinfo ENOTFOUND");
});

test("a catalog that moved or changed is not taken for the end of its models", async (t) => {
  const answers = {
    "nvidia.com": new Response("Not Found", { status: 404 }),
    "zenmux.ai": Response.json({ models: [] }),
    "openrouter.ai": Response.json({ data: [] }),
    "cerebras.ai": new Response("<!DOCTYPE html>"),
  };
  simulateCatalogs(t, (url) => answers[Object.keys(answers).find((address) => url.includes(address))]);
  const results = (await checkModels({ retryMs: 1 })).filter(({ problem }) => problem);
  assert.deepEqual([...new Set(results.map(({ provider }) => provider))].sort(), [
    "CEREBRAS",
    "NVIDIA",
    "OPENROUTER",
    "ZENMUX",
  ]);
  results.forEach(({ problem }) => assert.match(problem, /^could not be checked, (it is empty|Unexpected token)/));
});

test("the command fails if there is a problem, and says where to look", (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "paser-models-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const names = new URL("../src/infrastructure/providerDefaults.js", import.meta.url).href;
  const simulation = path.join(directory, "fetch.mjs");
  fs.writeFileSync(
    simulation,
    `import { BUNDLED_MODELS } from ${JSON.stringify(names)};
    const data = Object.values(BUNDLED_MODELS).flat().map((id) => ({ id, providers: [{ status: "live" }] }));
    globalThis.fetch = async (url) =>
      process.env.RETIRED && url.includes("/zai/") ? new Response("", { status: 404 })
      : url.endsWith(".toml") ? new Response("schema = 2") : Response.json({ data });`,
  );
  /**
   * @param {object} env - Additional variables.
   * @returns {{status: number|null, stdout: string}} Result of the command.
   */
  const run = (env) =>
    spawnSync(process.execPath, ["--import", simulation, SCRIPT], {
      encoding: "utf8",
      env: { PATH: process.env.PATH, ...env },
    });
  const total = Object.values(BUNDLED_MODELS).flat().length;
  const healthy = run({});
  assert.equal(healthy.status, 0);
  assert.match(healthy.stdout, new RegExp(`✓ ZAI glm-4\\.7-flash\\n[^]*\\n${total} models, 0 with problems\\.\\n$`));
  const failed = run({ RETIRED: "1" });
  assert.equal(failed.status, 1);
  assert.match(failed.stdout, /✗ ZAI glm-4\.7-flash: not found \(https:\/\/raw\.githubusercontent\.com\/.*\.toml\)\n/);
  assert.match(failed.stdout, new RegExp(`${total} models, ${BUNDLED_MODELS.ZAI.length} with problems`));
  assert.match(failed.stdout, /providerDefaults\.js/);
});
