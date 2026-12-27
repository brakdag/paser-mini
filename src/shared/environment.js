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

/** Names of the variables with credentials. The user can add one with `compatible_api_key_env`. */
const credentialNames = new Set(KNOWN_VARIABLES.filter((name) => /_(KEY|TOKEN)$/.test(name)));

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

/**
 * Reads a credential with a name chosen by the user, which the commands of the agent will not receive.
 * @param {string} name - Variable name.
 * @returns {string|undefined} Value, if it is defined.
 */
export function customCredential(name) {
  credentialNames.add(name);
  return environmentVariable(name);
}

/**
 * Builds the environment of the commands that the agent runs, without the credentials of Paser Mini.
 * It avoids accidents, such as sending every key to the model with `env`. It is not a barrier: the
 * commands have the permissions of the user and can open other files.
 * @returns {Record<string, string|undefined>} Variables for a subprocess.
 */
export function commandEnvironment() {
  return Object.fromEntries(Object.entries(process.env).filter(([name]) => !credentialNames.has(name)));
}

/**
 * Replaces the credentials of Paser Mini with their names in the output of a command, which reaches
 * the model. Short values are left alone, because they could be any word.
 * @param {string} text - Output of a command.
 * @returns {string} The same text without the credentials.
 */
export function hideCredentials(text) {
  return [...credentialNames].reduce((result, name) => {
    const value = environmentVariable(name);
    return value && value.length >= 8 ? result.replaceAll(value, `[${name}]`) : result;
  }, text);
}
