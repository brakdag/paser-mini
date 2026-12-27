import fsp from "fs/promises";
import path from "path";
import mcpManager from "../../infrastructure/mcpManager.js";
import reloadPrompt from "./reloadPrompt.js";

/** @import ChatManager from "../chatManager.js" */
/** @import TerminalUI from "../terminalUI.js" */
/** @import {ServerConfig} from "../../shared/contracts.js" */

const INVALID_INDEX = "Invalid index. Use /mcp to list available servers.";
const CONFIG_FILE = path.join(".paser-mini", "config", "mcp.json");

/**
 * @typedef {object} McpState
 * @property {ChatManager} chatManager The chat manager instance.
 * @property {TerminalUI} ui The terminal UI instance.
 * @property {string} configPath Absolute path of mcp.json.
 * @property {{mcpServers: Record<string, ServerConfig>}} config The parsed mcp.json content.
 * @property {string[]} serverNames Configured server names in display order.
 */

/**
 * Handles the /mcp command: lists, enables, disables and removes MCP servers in mcp.json.
 */
class McpCommands {
  /**
   * Dispatches an /mcp payload to the matching action. Unknown actions list the servers.
   * @param {ChatManager} chatManager The chat manager instance.
   * @param {TerminalUI} ui The terminal UI instance.
   * @param {string} payload The arguments (e.g., '-1', 'on 1', 'off 2').
   */
  static async handleMcp(chatManager, ui, payload) {
    const configPath = path.join(process.cwd(), CONFIG_FILE);
    /** @type {{mcpServers?: Record<string, ServerConfig>}} */
    let config = {};

    try {
      config = Object(JSON.parse(await fsp.readFile(configPath, "utf8")));
    } catch (e) {
      // A project without servers usually has no file.
      if (e.code !== "ENOENT") {
        ui.displayError(`Could not read mcp.json: ${e.message}`);
        return;
      }
    }

    const { mcpServers = {} } = config;
    const state = {
      chatManager,
      ui,
      configPath,
      config: { ...config, mcpServers },
      serverNames: Object.keys(mcpServers),
    };
    const [rawAction = "", ...args] = payload ? payload.split(/\s+/) : [];
    const action = rawAction.toLowerCase();

    if (action === "on" || action === "off") {
      await McpCommands.toggle(state, action === "on", args);
    } else if (action.startsWith("-")) {
      await McpCommands.remove(state, action.substring(1));
    } else {
      McpCommands.list(state);
    }
  }

  /**
   * Resolves a 1-based index into a configured server name.
   * @param {string[]} serverNames Configured server names in display order.
   * @param {string} text The index as typed by the user.
   * @returns {string|null} The server name, or null when the index is missing or out of range.
   */
  static resolveServer(serverNames, text) {
    const index = parseInt(text, 10) - 1;
    if (Number.isNaN(index) || index < 0 || index >= serverNames.length) return null;
    return serverNames[index];
  }

  /**
   * Persists the in-memory configuration to mcp.json.
   * @param {McpState} state The command state.
   * @returns {Promise<void>} Resolves once the file is written.
   */
  static writeConfig(state) {
    return fsp.writeFile(state.configPath, JSON.stringify(state.config, null, 2), "utf8");
  }

  /**
   * Prints the configured servers with their status and connection details.
   * @param {McpState} state The command state.
   * @returns {void}
   */
  static list({ ui, config, serverNames }) {
    if (serverNames.length === 0) {
      ui.displayInfo(`No MCP servers configured. Add them to ${CONFIG_FILE}.`);
      return;
    }

    ui.displayInfo("--- MCP Servers ---");
    serverNames.forEach((name, i) => {
      const server = config.mcpServers[name];
      const connectionInfo = server.type === "http" ? server.url : [server.command, ...(server.args || [])].join(" ");
      const [status, reason] = McpCommands.stateOf(name, server);
      ui.displayMessage(`[${i + 1}] [${status}] ${name} (${connectionInfo})${reason ? `: ${reason}` : ""}`);
    });
    ui.displayInfo("-------------------");
  }

  /**
   * @param {string} name The server name.
   * @param {ServerConfig} config The server configuration.
   * @returns {[string, string?]} Its state in this session, and the reason if it should be connected and is not.
   */
  static stateOf(name, config) {
    if (config.enabled === false) return ["OFF"];
    if (!mcpManager.isApproved(name, config)) return ["NOT APPROVED"];
    if (mcpManager.clients.has(name)) return ["ON"];
    return ["NOT CONNECTED", mcpManager.errors.get(name) ?? "/reload connects it"];
  }

  /**
   * Checks whether a server already has the requested state. An enabled server that is not connected does not.
   * @param {string} name The server name.
   * @param {ServerConfig} config The server configuration.
   * @param {boolean} desiredState True to enable, false to disable.
   * @returns {boolean} Whether there is nothing to change.
   */
  static isSettled(name, config, desiredState) {
    return McpCommands.stateOf(name, config)[0] === (desiredState ? "ON" : "OFF");
  }

  /**
   * Enables or disables one server by its 1-based index, persists it and reconnects or disconnects it.
   * Enabling it also approves its current configuration for this project.
   * @param {McpState} state The command state.
   * @param {boolean} desiredState True to enable, false to disable.
   * @param {string[]} args The arguments after the action; the first is the index.
   * @returns {Promise<void>} Resolves once the change is applied or reported.
   */
  static async toggle(state, desiredState, args) {
    const { ui, config, chatManager } = state;
    if (args.length < 1) {
      ui.displayError("Usage: /mcp <on|off> <index>");
      return;
    }
    const targetServer = McpCommands.resolveServer(state.serverNames, args[0]);
    if (targetServer === null) {
      ui.displayError(INVALID_INDEX);
      return;
    }

    const targetConfig = config.mcpServers[targetServer];
    if (McpCommands.isSettled(targetServer, targetConfig, desiredState)) {
      ui.displayInfo(`MCP server '${targetServer}' is already ${desiredState ? "ENABLED" : "DISABLED"}.`);
      return;
    }

    targetConfig.enabled = desiredState;
    try {
      await McpCommands.writeConfig(state);
      if (desiredState) mcpManager.trust?.approveServer(targetServer, targetConfig);
      else await mcpManager.disconnectServer(targetServer);
      // It also connects the server, and tells the user if it cannot.
      await reloadPrompt(chatManager);
      if (mcpManager.errors.has(targetServer)) return;
      ui.displayInfo(`MCP server '${targetServer}' is now ${desiredState ? "ENABLED" : "DISABLED"}.`);
    } catch (e) {
      ui.displayError(`Failed to toggle MCP server: ${e.message}`);
    }
  }

  /**
   * Removes one server by its 1-based index from mcp.json and disconnects it.
   * @param {McpState} state The command state.
   * @param {string} indexText The index as typed after the leading '-'.
   * @returns {Promise<void>} Resolves once the removal is applied or reported.
   */
  static async remove(state, indexText) {
    const { ui, config, chatManager } = state;
    const targetServer = McpCommands.resolveServer(state.serverNames, indexText);
    if (targetServer === null) {
      ui.displayError(INVALID_INDEX);
      return;
    }

    delete config.mcpServers[targetServer];
    try {
      await McpCommands.writeConfig(state);
      await mcpManager.disconnectServer(targetServer);
      await reloadPrompt(chatManager);
      ui.displayInfo(`Removed MCP server '${targetServer}' from configuration.`);
    } catch (e) {
      ui.displayError(`Failed to save mcp.json: ${e.message}`);
    }
  }
}

export default McpCommands;
