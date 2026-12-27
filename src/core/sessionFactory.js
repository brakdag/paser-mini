import ChatManager from "./chatManager.js";
import ProviderManager from "../infrastructure/providerManager.js";
import { getToolInstance } from "../infrastructure/registry.js";

/** @import {SettingsStore, Tools, Ui} from "../shared/contracts.js" */

/**
 * Creates a session and binds the tool contexts shared by terminal and GitHub modes.
 * @param {object} options - Session dependencies, prompt and execution mode.
 * @param {Ui} options.ui - Session UI.
 * @param {SettingsStore} options.configManager - Configuration storage.
 * @param {string} options.systemInstruction - Session prompt.
 * @param {Tools} options.tools - Tool registry.
 * @param {boolean} [options.pureMode] - Whether tools are disabled.
 * @param {Pick<ProviderManager, "getProviders"|"createAdapter">} [options.providerManager] - Adapter factory and provider metadata.
 * @param {(name: string) => Promise<object>} [options.resolveTool] - Tool instance resolver.
 * @param {boolean} [options.instanceMode] - Whether configuration changes stay in memory.
 * @param {{maxRequests?: number, maxErrors?: number}} [options.limits] - When a turn stops by itself.
 * @returns {Promise<ChatManager>} The configured session, ready to start.
 */
export default async function createSession({
  ui,
  configManager,
  systemInstruction,
  tools,
  pureMode = false,
  providerManager = new ProviderManager(),
  resolveTool = getToolInstance,
  instanceMode = false,
  limits = {},
}) {
  const providerId = String(configManager.get("provider", "GEMINI"));
  const provider = providerManager.getProviders().find((entry) => entry.id === providerId);
  if (!provider) throw new Error(`Unsupported provider: ${providerId}`);
  const user = { nickname: String(configManager.get("user_nickname", "user")) };
  const model = {
    nickname: String(configManager.get("agent_nickname", "assistant")),
    name: String(configManager.get("model_name") || provider.defaultModel || ""),
    temperature: Number.parseFloat(String(configManager.get("default_temperature", 0.7))),
  };
  const assistant = await providerManager.createAdapter({
    providerId,
    ui,
    configManager,
    userNickname: user.nickname,
    agentNickname: model.nickname,
  });
  const session = new ChatManager({
    assistant,
    tools,
    systemInstruction,
    pureMode,
    ui,
    user,
    model,
    configManager,
    instanceMode,
  });
  session.providerManager = providerManager;
  session.turnProcessor.limits = limits;
  /** Loads and binds contexts only when tools are first enabled. */
  session.prepareToolContexts = async () => {
    if (session.toolContexts) return;
    const names = ["memoryTools", "systemTools", "utilTools"];
    const [memory, system, util] = await Promise.all(names.map((name) => resolveTool(name)));
    session.toolContexts = Object({ memory, system, util });
    session.bindToolContexts();
  };
  if (!pureMode) await session.prepareToolContexts();
  return session;
}
