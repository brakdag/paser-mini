import { BlockList, isIP } from "node:net";
import OpenAICompatibleAdapter from "../openAICompatibleAdapter.js";
import { customCredential } from "../../shared/environment.js";

/** @import {ProviderUi, Settings} from "../../shared/contracts.js" */

/**
 * Validates the user-defined endpoint before opening any connection.
 * @param {Settings} configManager - Configuration storage.
 * @returns {object} Connection for OpenAICompatibleAdapter.
 */
function endpoint(configManager) {
  const base = configManager.get("compatible_base_url");
  let url;
  try {
    url = new URL(String(base));
  } catch {
    throw new Error("compatible_base_url must be an HTTP(S) URL");
  }
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw new Error("compatible_base_url must be HTTP(S), without credentials, query or fragment");
  }
  const model = configManager.get("model_name");
  if (typeof model !== "string" || !model.trim()) throw new Error("COMPATIBLE requires model_name");
  const keyEnv = configManager.get("compatible_api_key_env");
  if (keyEnv != null && (typeof keyEnv !== "string" || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(keyEnv))) {
    throw new Error("compatible_api_key_env must name an environment variable");
  }
  const key = customCredential(String(keyEnv || "CUSTOM_API_KEY"));
  if (keyEnv && !key) throw new Error("Configured compatible API credential is missing");
  if (key != null && (typeof key !== "string" || /[\r\n]/.test(key))) {
    throw new Error("Compatible API key must be a single-line string");
  }
  return {
    label: "Compatible",
    baseURL: url.href.replace(/\/$/, ""),
    defaultModel: model,
    apiKey: key,
  };
}

/** Addresses of this computer and of private networks. */
const PRIVATE_ADDRESSES = new BlockList();
PRIVATE_ADDRESSES.addSubnet("127.0.0.0", 8);
PRIVATE_ADDRESSES.addSubnet("10.0.0.0", 8);
PRIVATE_ADDRESSES.addSubnet("172.16.0.0", 12);
PRIVATE_ADDRESSES.addSubnet("192.168.0.0", 16);
PRIVATE_ADDRESSES.addAddress("::1", "ipv6");
PRIVATE_ADDRESSES.addSubnet("fc00::", 7, "ipv6");

/**
 * @param {string} address - Endpoint.
 * @returns {boolean} Whether it is a server of the user, in this computer or network.
 */
function isOwnServer(address) {
  const host = new URL(address).hostname.replace(/^\[|\]$/g, "");
  const family = isIP(host);
  if (!family) return host === "localhost" || host.endsWith(".local");
  return PRIVATE_ADDRESSES.check(host, family === 6 ? "ipv6" : "ipv4");
}

/** Adapter for a user-configured endpoint. */
export default class CompatibleAdapter extends OpenAICompatibleAdapter {
  asksForUsage = true;

  /**
   * @param {object} session - Session dependencies; see OpenAICompatibleAdapter.
   * @param {ProviderUi} session.ui - The UI interface.
   * @param {Settings} session.configManager - The configuration manager.
   * @param {string} [session.userNickname] - The user's nickname.
   * @param {string} [session.agentNickname] - The agent's nickname.
   */
  constructor(session) {
    super(session, endpoint(session.configManager));
    // A server of the user has no quota, and waiting four seconds between requests would only slow it down.
    if (isOwnServer(this.client.defaults.baseURL)) this.defaultRpm = Infinity;
  }

  /**
   * @returns {Promise<string[]>} The configured model, because the endpoint may have no catalog.
   */
  async _fetchModels() {
    return [this.currentModel];
  }
}
