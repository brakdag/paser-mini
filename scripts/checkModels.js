import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { BUNDLED_MODELS } from "../src/infrastructure/providerDefaults.js";
import reportAnswers from "./askModels.js";

const TIMEOUT_MS = 30000;
const ATTEMPTS = 3;
const RETRY_MS = 5000;
/** Community database that follows the providers whose own catalog needs a key. */
const MODELS_DEV = "https://raw.githubusercontent.com/anomalyco/models.dev/dev/providers";
const CLOUDFLARE_DOCS =
  "https://raw.githubusercontent.com/cloudflare/cloudflare-docs/production/src/content/workers-ai-models";

/**
 * Where to look for the models of a provider, and how to read it.
 * @typedef {object} Source
 * @property {(model: string) => string} address - Public file that mentions a model.
 * @property {(text: string|null, model: string) => string|null} problem - What is wrong with the model, if anything. The text is null if the file does not exist.
 */

/**
 * A model in a catalog, with the fields that some providers add to announce that it will be retired.
 * @typedef {object} Entry
 * @property {string} id - Name.
 * @property {string|null} [expiration_date] - Last day, in OpenRouter.
 * @property {boolean} [deprecated] - Announcement of Cerebras.
 * @property {Array<{status: string}>} [providers] - Companies that serve it in HuggingFace.
 */

/**
 * One file with every model, in the format of OpenAI.
 * @param {string} url - Catalog.
 * @param {(entry: Entry) => string|false|null|undefined} [retirement] - Explains why a model will not last, if it is so.
 * @returns {Source} Source.
 */
const catalog = (url, retirement = () => null) => ({
  /** @returns {string} The same file for every model. */
  address: () => url,
  problem(text, model) {
    /** @type {Entry[]|null} */
    const models = text && JSON.parse(text).data;
    // Otherwise a change of address or format would look like the end of every model.
    if (!models?.length) throw new Error("it is empty or has another format");
    const entry = models.find(({ id }) => id === model);
    return entry ? retirement(entry) || null : "not found";
  },
});

/**
 * One file for each model, which disappears with it.
 * @param {(model: string) => string} address - File of a model.
 * @param {(text: string) => boolean} isDeprecated - Reads the announcement that it will be retired.
 * @returns {Source} Source.
 */
const files = (address, isDeprecated) => ({
  address,
  problem(text) {
    if (text === null) return "not found";
    return isDeprecated(text) ? "deprecated" : null;
  },
});

/**
 * @param {string} provider - Name of the provider in models.dev.
 * @returns {Source} Source.
 */
const modelsDev = (provider) =>
  files(
    (model) => `${MODELS_DEV}/${provider}/models/${model}.toml`,
    (text) => /^status = "deprecated"/m.test(text),
  );

/** @type {Record<string, Source>} */
const SOURCES = {
  GEMINI: modelsDev("google"),
  NVIDIA: catalog("https://integrate.api.nvidia.com/v1/models"),
  HUGGINGFACE: catalog(
    "https://router.huggingface.co/v1/models",
    ({ providers }) => !providers.some(({ status }) => status === "live") && "no company serves it",
  ),
  OPENROUTER: catalog(
    "https://openrouter.ai/api/v1/models",
    ({ expiration_date: date }) => date && `will be retired on ${date}`,
  ),
  ZENMUX: catalog("https://zenmux.ai/api/v1/models"),
  GROQ: modelsDev("groq"),
  CEREBRAS: catalog("https://api.cerebras.ai/public/v1/models", ({ deprecated }) => deprecated && "deprecated"),
  COHERE: modelsDev("cohere"),
  CLOUDFLARE: files(
    (model) => `${CLOUDFLARE_DOCS}/${path.posix.basename(model)}.json`,
    (text) => JSON.parse(text).deprecated,
  ),
  ZAI: modelsDev("zai"),
};

/**
 * Downloads a public file, trying again if the network or the server fails.
 * @param {string} url - Address.
 * @param {number} retryMs - Time between attempts.
 * @returns {Promise<string|null>} Its text, or null if it does not exist.
 * @throws {Error} If every attempt fails.
 */
async function download(url, retryMs) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
      const text = await response.text();
      if (response.status === 404) return null;
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return text;
    } catch (error) {
      if (attempt === ATTEMPTS) throw error;
      await sleep(retryMs);
    }
  }
}

/**
 * Looks for the models named in the code in public catalogs. It needs no key, so it only says whether a model
 * exists: not whether it answers, nor the limits of a free plan.
 * @param {object} [options] - Settings.
 * @param {number} [options.retryMs] - Time between attempts.
 * @returns {Promise<Array<{provider: string, model: string, url: string, problem: string|null}>>} Result for each model.
 */
export default async function checkModels({ retryMs = RETRY_MS } = {}) {
  /** @type {Map<string, Promise<string|null>>} */
  const downloads = new Map();
  /**
   * @param {string} provider - Provider identifier.
   * @param {string} model - Model name.
   * @returns {Promise<{provider: string, model: string, url: string, problem: string|null}>} Result.
   */
  const check = async (provider, model) => {
    const { address, problem } = SOURCES[provider];
    const url = address(model);
    if (!downloads.has(url)) downloads.set(url, download(url, retryMs));
    try {
      return { provider, model, url, problem: problem(await downloads.get(url), model) };
    } catch (error) {
      // The message of a network failure is in its cause.
      return { provider, model, url, problem: `could not be checked, ${error.cause?.message || error.message}` };
    }
  };
  return Promise.all(
    Object.entries(BUNDLED_MODELS).flatMap(([provider, models]) => models.map((model) => check(provider, model))),
  );
}

/** Shows every result. A source that cannot be read also fails, or nobody would notice that it stopped working. */
async function main() {
  const results = await checkModels();
  results.forEach(({ provider, model, url, problem }) =>
    console.log(`${problem ? "✗" : "✓"} ${provider} ${model}${problem ? `: ${problem} (${url})` : ""}`),
  );
  const failed = results.filter(({ problem }) => problem).length;
  console.log(`${results.length} models, ${failed} with problems.`);
  if (!failed) return;
  console.log("Replace them in src/infrastructure/providerDefaults.js. See docs/development.md.");
  process.exitCode = 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [mode, ...providers] = process.argv.slice(2);
  if (mode === "--live") {
    if (!(await reportAnswers(providers))) process.exitCode = 1;
  } else await main();
}
