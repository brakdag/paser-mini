import { fileURLToPath } from "node:url";
import ProviderManager from "../src/infrastructure/providerManager.js";
import { describeTokens } from "../src/infrastructure/tokenUsage.js";
import { hideCredentials } from "../src/shared/environment.js";

const TIMEOUT_MS = 60000;
const PROJECT_VARIABLES = fileURLToPath(new URL("../.env", import.meta.url));

/** Settings of a new installation. */
const NO_SETTINGS = {
  /**
   * @param {string} _key - Setting.
   * @param {unknown} [fallback] - Default value.
   * @returns {unknown} The default value.
   */
  get: (_key, fallback = null) => fallback,
};

/**
 * Answer of a model, or why there is none.
 * @typedef {object} Answer
 * @property {string} provider - Provider identifier.
 * @property {string} model - Default model.
 * @property {string[]} missing - Variables of the credentials that are not defined. Without them it is not asked.
 * @property {string|null} problem - Why it did not answer, if it was asked.
 * @property {number} seconds - Time until the complete answer.
 * @property {string} tokens - Tokens, as the provider counts them.
 */

/**
 * Asks the default model of a provider one short question, in the same way as a session: streaming, thinking level
 * and limits included. It is not repeated, so the first error is the one that is shown.
 * @param {{id: string, defaultModel: string}} provider - Provider.
 * @param {number} timeoutMs - Longest wait.
 * @returns {Promise<Answer>} Result.
 */
async function ask({ id, defaultModel }, timeoutMs) {
  const notices = [];
  const ui = {
    previewResponse() {},
    displayInfo() {},
    // A problem that does not prevent the answer, such as one that was cut.
    displayError(text) {
      notices.push(text);
    },
  };
  const adapter = await new ProviderManager().createAdapter({ providerId: id, ui, configManager: NO_SETTINGS });
  const answer = { provider: id, model: defaultModel, missing: adapter.missingCredentials, problem: null };
  const started = performance.now();
  if (!adapter.missingCredentials.length) {
    adapter.retryHandler.maxRetries = 1;
    try {
      await adapter.startChat(defaultModel, "Answer with a single word.");
      await adapter.sendMessage("Is water wet?", "user", { signal: AbortSignal.timeout(timeoutMs) });
      answer.problem = notices[0] ?? null;
    } catch (error) {
      answer.problem = error.name === "TimeoutError" ? `no answer in ${timeoutMs / 1000} seconds` : error.message;
    }
  }
  return {
    ...answer,
    // Some providers repeat part of the key in the error.
    problem: answer.problem && hideCredentials(answer.problem),
    seconds: (performance.now() - started) / 1000,
    tokens: describeTokens(adapter.usage.session),
  };
}

/**
 * Asks the default model of every provider at the same time.
 * @param {object} [options] - Settings.
 * @param {string[]} [options.providers] - Only these ones, or all if it is empty.
 * @param {number} [options.timeoutMs] - Longest wait.
 * @returns {Promise<Answer[]>} Results, in the order of the providers.
 * @throws {Error} If a provider does not exist.
 */
export async function askModels({ providers = [], timeoutMs = TIMEOUT_MS } = {}) {
  const all = new ProviderManager().getProviders().filter(({ defaultModel }) => defaultModel);
  const names = providers.map((name) => name.toUpperCase());
  const unknown = names.filter((name) => !all.some(({ id }) => id === name));
  if (unknown.length)
    throw new Error(`Unknown provider: ${unknown.join(", ")}. Use ${all.map(({ id }) => id).join(", ")}`);
  return Promise.all(all.filter(({ id }) => !names.length || names.includes(id)).map((one) => ask(one, timeoutMs)));
}

/**
 * Shows which default models answer.
 * @param {string[]} providers - Only these ones, or all if it is empty.
 * @returns {Promise<boolean>} Whether some model was asked, and all of them answered.
 */
export default async function reportAnswers(providers) {
  try {
    // The variables that are already defined take precedence.
    process.loadEnvFile(PROJECT_VARIABLES);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  const answers = await askModels({ providers });
  const asked = answers.filter(({ missing }) => !missing.length);
  asked.forEach(({ provider, model, problem, seconds, tokens }) =>
    console.log(`${problem ? "✗" : "✓"} ${provider} ${model}: ${seconds.toFixed(1)} s, ${problem ?? tokens}`),
  );
  answers
    .filter(({ missing }) => missing.length)
    .forEach(({ provider, missing }) =>
      console.log(`- ${provider} was not asked: ${missing.join(" and ")} not defined`),
    );
  const failed = asked.filter(({ problem }) => problem).length;
  console.log(`${asked.length} asked, ${failed} with problems.`);
  return asked.length > 0 && failed === 0;
}
