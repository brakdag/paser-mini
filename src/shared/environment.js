/** Credentials and settings that Paser Mini reads, the only ones that a project's .env can define by itself. */
export const KNOWN_VARIABLES = [
  "GEMINI_API_KEY",
  "GOOGLE_API_KEY",
  "NVIDIA_API_KEY",
  "HUGGINGFACE_API_KEY",
  "OPENROUTER_API_KEY",
  "GROQ_API_KEY",
  "CEREBRAS_API_KEY",
  "COHERE_API_KEY",
  "CLOUDFLARE_API_KEY",
  "CLOUDFLARE_ACCOUNT_ID",
  "ZAI_API_KEY",
  "ZAI_CODING_PLAN",
  "ZENMUX_API_KEY",
  "CUSTOM_API_KEY",
  "GITHUB_TOKEN",
];

/**
 * Approved variables of the project's .env. They never enter process.env: a project could use it
 * to run code in every subprocess, for example with NODE_OPTIONS.
 * @type {Map<string, string>}
 */
const projectVariables = new Map();

/**
 * Replaces the variables taken from the project's .env.
 * @param {Record<string, string>} variables - Approved variables.
 */
export function setProjectVariables(variables) {
  projectVariables.clear();
  Object.entries(variables).forEach(([name, value]) => projectVariables.set(name, value));
}

/**
 * Reads a credential or setting. The launch environment takes precedence over the project's .env.
 * @param {string} name - Variable name.
 * @returns {string|undefined} Value, if it is defined.
 */
export function environmentVariable(name) {
  return process.env[name] ?? projectVariables.get(name);
}
