import OpenAICompatibleAdapter from "../openAICompatibleAdapter.js";

/**
 * Validates the user-defined endpoint before opening any connection.
 * @param {object} configManager - Configuration storage.
 * @returns {object} Connection for OpenAICompatibleAdapter.
 */
function endpoint(configManager) {
  const base = configManager.get("compatible_base_url");
  let url;
  try { url = new URL(base); } catch { throw new Error("compatible_base_url must be an HTTP(S) URL"); }
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw new Error("compatible_base_url must be HTTP(S), without credentials, query or fragment");
  }
  const model = configManager.get("model_name");
  if (typeof model !== "string" || !model.trim()) throw new Error("COMPATIBLE requires model_name");
  const keyEnv = configManager.get("compatible_api_key_env");
  if (keyEnv != null && (typeof keyEnv !== "string" || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(keyEnv))) {
    throw new Error("compatible_api_key_env must name an environment variable");
  }
  const key = process.env[keyEnv || "CUSTOM_API_KEY"];
  if (keyEnv && !key) throw new Error("Configured compatible API credential is missing");
  if (key != null && (typeof key !== "string" || /[\r\n]/.test(key))) {
    throw new Error("Compatible API key must be a single-line string");
  }
  return {
    label: "Compatible",
    baseURL: url.href.replace(/\/$/, ""),
    defaultModel: model,
    apiKey: key,
    // Local endpoints may need no credential; an undefined header is not sent.
    headers: { Authorization: key ? `Bearer ${key}` : undefined },
  };
}

/** Adapter for a user-configured endpoint. */
export default class CompatibleAdapter extends OpenAICompatibleAdapter {
  /**
   * @param {object} session - Session dependencies; see OpenAICompatibleAdapter.
   * @param {object} session.ui - The UI interface.
   * @param {object} session.configManager - The configuration manager.
   * @param {string} [session.userNickname] - The user's nickname.
   * @param {string} [session.agentNickname] - The agent's nickname.
   */
  constructor(session) {
    super(session, endpoint(session.configManager));
  }

  /**
   * @returns {Promise<string[]>} The configured model, because the endpoint may have no catalog.
   */
  async _fetchModels() {
    return [this.currentModel];
  }
}
