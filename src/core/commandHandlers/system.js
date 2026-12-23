import fsp from "fs/promises";
import path from "path";
import SmartToolParser from "../smartParser.js";
import promptManager from "../systemPromptManager.js";
import mcpManager from "../../infrastructure/McpManager.js";
import { normalizeToolResult, toolResultsContent, toolResultText } from "../toolResult.js";
import { SystemTools } from "../../tools/systemTools.js";

/**
 * Handles system-level commands such as clearing the terminal, 
 * exiting the application, and resetting the session.
 */
class SystemCommands {
  /**
   * Initializes the SmartToolParser instance for direct tool execution.
   */
  static parser = new SmartToolParser();

  /**
   * Clears the terminal screen.
   * @returns {boolean} True if the operation succeeded.
   */
  static handleClear() {
    process.stdout.write("\x1Bc");
    return true;
  }

  /**
   * Requests exit through the application resource owner.
   * @param {object} chatManager The chat manager instance.
   * @returns {void}
   */
  static handleExit(chatManager) {
    chatManager.requestExit();

  }

  /**
   * Performs a hard reset of the assistant's state.
   * @param {object} chatManager The chat manager instance.
   * @param {object} ui The terminal UI instance.
   * @returns {Promise<boolean>} True if the operation succeeded.
   */
  static async handleReset(chatManager, ui) {
    ui.displayInfo("Reset");
    chatManager.assistant.hardReset();
    return true;
  }

  /**
   * Toggles or sets the state of bash execution, persisting it to the configuration.
   * @param {object} chatManager The chat manager instance.
   * @param {object} ui The terminal UI instance.
   * @param {string} args The arguments ('on', 'off', or empty for toggle).
   * @returns {Promise<boolean>} True if the operation succeeded.
   */
  static async handleExecute(chatManager, ui, args) {
    const currentStatus = ui.bashEnabled;
    let targetStatus = !currentStatus; // Default to toggle

    if (args) {
      const lowerArgs = args.toLowerCase();
      if (lowerArgs === "on") targetStatus = true;
      else if (lowerArgs === "off") targetStatus = false;
    }

    if (targetStatus === currentStatus) {
      ui.displayInfo(`Bash execution is already ${targetStatus ? "ENABLED" : "DISABLED"}.`);
      return true;
    }

    ui.setBashEnabled(targetStatus);
    chatManager.configManager.save("execute_enabled", targetStatus);
    ui.displayInfo(`Bash execution ${targetStatus ? "ENABLED" : "DISABLED"}.`);

    const stateChangeMsg = targetStatus
      ? "SYSTEM UPDATE: /execute is enabled. The tools `execute`, `eslint` and `inspect` are available and run with user permissions."
      : "SYSTEM UPDATE: /execute is disabled. The tools `execute`, `eslint` and `inspect` are not available.";
    
    chatManager.assistant.injectMessage("server", ui.formatSystemMessage(stateChangeMsg));
    return true;
  }

  /**
   * Handles /trunc with an soft context budget and automatic text truncation.
   * @param {object} chatManager The chat manager instance.
   * @param {object} ui The terminal UI instance.
   * @param {string} input The arguments (e.g., 8000).
   * @returns {Promise<boolean>} True if the operation succeeded.
   */
  static async handleTrunc(chatManager, ui, input) {
    const args = input.trim().split(/\s+/).filter(Boolean);
    if (args.length !== 1) {
      ui.displayError("Usage: /trunc <limit_in_tokens> (use 0 to disable)");
      return true;
    }
    const limit = Number(args[0]);
    if (!Number.isSafeInteger(limit) || limit < 0) {
      ui.displayError("Truncation limit must be a positive integer, or 0 to disable.");
      return true;
    }
    try {
      chatManager.setContextWindowLimit(limit);
    } catch (error) {
      ui.displayError(error.message);
      return true;
    }

    // Apply the accepted truncation policy immediately.
    if (limit > 0 && chatManager.assistant && typeof chatManager.assistant._enforceContextLimit === "function") {
      chatManager.assistant._enforceContextLimit();
    }

    if (limit === 0) {
      ui.displayInfo("Context truncation DISABLED. Provider context limits still apply.");
    } else {
      ui.displayInfo(`Context truncation ENABLED. Approximate complete-turn budget: ${limit} tokens; active text is shortened if needed, with a minimum for instructions and response reserve.`);
    }
    return true;
  }

  /**
   * Handles the /rpm command for setting the Rate Per Minute limit.
   * @param {object} chatManager The chat manager instance.
   * @param {object} ui The terminal UI instance.
   * @param {string} input The arguments (e.g., 60).
   * @returns {Promise<boolean>} True if the operation succeeded.
   */
  static async handleRpm(chatManager, ui, input) {
    const parts = input.trim().split(/\s+/).filter(Boolean);
    if (parts.length !== 1) {
      ui.displayError("Usage: /rpm <limit>");
      return true;
    }
    const rpm = parseInt(parts[0], 10);
    if (Number.isNaN(rpm) || rpm < 1) {
      ui.displayError("RPM limit must be a positive integer.");
      return true;
    }
    chatManager.configManager.save("rpm_limit", rpm);
    ui.displayInfo(`RPM limit set to: ${rpm}`);
    return true;
  }

  /**
   * Forces a cache rebuild and hot-reloads the system prompt and tools.
   * @param {object} chatManager The chat manager instance.
   * @param {object} ui The terminal UI instance.
   * @returns {Promise<boolean>} True if the operation succeeded.
   */
  static async handleCache(chatManager, ui) {
    try {
      ui.displayInfo("Forcing system cache rebuild...");
      const { systemInstruction, filteredTools, pureMode } = await promptManager.rebuildCache();

      await chatManager.updateSystemContext(systemInstruction, filteredTools, pureMode);

      promptManager.saveCache();
      ui.displayInfo("Cache rebuilt and updated successfully.");
    } catch (e) {
      ui.displayError(`Failed to rebuild cache: ${e.message}`);
    }
    return true;
  }

  /**
   * Changes the agent nickname using the shared identity object.
   * @param {object} chatManager The chat manager instance.
   * @param {object} ui The terminal UI instance.
   * @param {string} newNick The new nickname.
   * @returns {Promise<boolean>} True if the operation succeeded.
   */
  static async handleNick(chatManager, ui, newNick) {
    chatManager.updateModelNickname(newNick);
    ui.displayInfo(`Agent nickname successfully changed to '${newNick}'`);
    return true;
  }

  /**
   * Displays the current system prompt to the user.
   * @param {object} chatManager The chat manager instance.
   * @param {object} ui The terminal UI instance.
   * @returns {Promise<boolean>} True if the operation succeeded.
   */
  static async handleShowSystemPrompt(chatManager, ui) {
    const { systemInstruction } = chatManager;
    ui.displayInfo("--- CURRENT SYSTEM PROMPT ---");
    ui.displayMessage(systemInstruction);
    ui.displayInfo("----------------------------");
    return true;
  }

  /**
   * Sends a message to the agent and measures response latency in milliseconds.
   * @param {object} chatManager The chat manager instance.
   * @param {object} ui The terminal UI instance.
   * @param {string} message The message to send to the agent.
   * @returns {Promise<boolean>} True if the operation succeeded.
   */
  static async handlePing(chatManager, ui, message) {
    if (!message) {
      ui.displayError("Usage: /ping <message>");
      return true;
    }
    ui.displayChatMessage(chatManager.user.nickname, message);
    const start = Date.now();
    await chatManager.processTurn(message);
    const elapsed = Date.now() - start;
    ui.displayInfo(`${elapsed}ms pong`);
    return true;
  }

  /**
   * Executes an agent tool directly and shares its result with conversation history.
   * @param {object} chatManager The chat manager instance.
   * @param {object} ui The terminal UI instance.
   * @param {string} rawToolCall The raw tool call expression (e.g. read("file.js")).
   * @returns {Promise<boolean>} True if the operation succeeded.
   */
  static async handleTool(chatManager, ui, rawToolCall) {
    const { data, error } = SystemCommands.parser.parseCall(rawToolCall);
    if (error || !data) {
      ui.displayError(`Tool Parse Error: ${error || "Invalid format"}`);
      return true;
    }

    try {
      ui.displayInfo(`Executing tool: ${data.name}`);
      const execution = await chatManager.engine.executeToolCall(
        data.name,
        data.args,
      );
      
      const output = toolResultText(execution.outcome);
      ui.displayMessage(`\n[Tool Output]\n${output}\n`);
      chatManager.assistant.injectMessage("user", [
        { type: "text", text: `User invoked /tool ${rawToolCall}` },
        ...SystemCommands.manualResultBlocks(data.name, execution),
      ]);
    } catch (e) {
      ui.displayError(`Execution Error: ${e.message}`);
    }
    return true;
  }

  /**
   * Keeps status, metadata and multimodal output in manually invoked tool results.
   * @param {string} name The invoked tool name.
   * @param {object} execution The engine result.
   * @returns {Array<object>} Model content blocks.
   */
  static manualResultBlocks(name, execution) {
    const content = toolResultsContent([{ name, ...execution }]);
    return typeof content === "string" ? [{ type: "text", text: content }] : content;
  }

  /**
   * Executes a user-written shell command and asks the agent for guidance.
   * @param {object} chatManager The chat manager instance.
   * @param {object} ui The terminal UI instance.
   * @param {string} command The shell command, passed without tool-expression parsing.
   * @returns {Promise<boolean>} True when handled.
   */
  static async handleRun(chatManager, ui, command) {
    if (!command.trim()) {
      ui.displayError("Usage: ! <shell command> (alias: /run)");
      return true;
    }
    ui.displayChatMessage(chatManager.user.nickname, `! ${command}`);
    // This is a user action, independent of the agent's tool catalog and permissions.
    const result = await new SystemTools().execute(command, { loginShell: true });
    const execution = { outcome: normalizeToolResult(result) };
    ui.displayMessage(`\n[Shell Output]\n${toolResultText(execution.outcome)}\n`);
    // Store the result before requesting guidance so it survives provider failures.
    chatManager.assistant.injectMessage("user", [
      { type: "text", text: `User invoked ! ${command}` },
      ...SystemCommands.manualResultBlocks("execute", execution),
    ]);
    await chatManager.processTurn(
      "Explain the result of my ! shell command and guide me through the next step. " +
      "I am typing the shell commands myself; suggest commands for me to run and wait for me. " +
      "Do not execute more commands unless I explicitly ask you to.",
    );
    return true;
  }

  /**
   * Manages a persistent, manually controlled remote shell and shares command results.
   * @param {object} chatManager - Chat owning the SSH session.
   * @param {object} ui - Interactive user interface.
   * @param {string} payload - SSH subcommand and its literal arguments.
   * @returns {Promise<boolean>} Whether handled.
   */
  static async handleSsh(chatManager, ui, payload) {
    const [, action = "status", argument = ""] = /^(\S+)?(?:\s+([\s\S]*))?$/.exec(payload) || [];
    const session = chatManager.sshSession;
    if (action.toLowerCase() === "status") {
      ui.displayInfo(session.terminal ? `SSH connected: ${session.target}` : "SSH disconnected. ! executes locally.");
      return true;
    }
    if (action.toLowerCase() === "disconnect") {
      const { target } = session;
      session.disconnect();
      ui.displayInfo(`SSH disconnected${target ? `: ${target}` : ""}. ! executes locally.`);
      chatManager.assistant.injectMessage("user", [{ type: "text", text: `User disconnected SSH session: ${target || "none"}.` }]);
      return true;
    }
    if (!["connect", "run"].includes(action.toLowerCase()) || !argument.trim()) {
      ui.displayError("Usage: /ssh connect [user@]host | /ssh run <command> | /ssh status | /ssh disconnect");
      return true;
    }
    let result;
    try {
      if (!ui.withTerminal) throw new Error("/ssh requires an interactive terminal.");
      ui.displayInfo(`SSH ${action.toLowerCase() === "connect" ? argument : session.target || "disconnected"} — Ctrl+] disconnects and returns to chat.`);
      if (action.toLowerCase() === "connect") {
        result = await ui.withTerminal(session, output => session.connect(argument, output));
        if (result.error || result.code !== 0) throw new Error(result.error || "SSH connection failed.");
        ui.displayInfo(`SSH connected: ${session.target}. Use /ssh run <command>; ! executes locally.`);
        // Authentication conversation and keystrokes never enter model history.
        chatManager.assistant.injectMessage("user", [{ type: "text",
          text: `User connected a persistent SSH shell to ${session.target}. Remote commands use /ssh run; ! remains local.` }]);
        return true;
      }
      ui.displayChatMessage(chatManager.user.nickname, `/ssh run ${argument}`);
      result = await ui.withTerminal(session, output => session.run(argument, output));
    } catch (error) {
      ui.displayError(`SSH: ${error.message}`);
      return true;
    }
    const text = `Remote SSH host: ${result.target}\nCommand: ${argument}\nExit code: ${result.code ?? "unknown"}\n` +
      `${result.error}\n${result.output}${result.truncated ? "\n[Output truncated to 1M characters]" : ""}`;
    // Save before requesting guidance, so provider failures do not lose the remote result.
    chatManager.assistant.injectMessage("user", [{ type: "text", text }]);
    await chatManager.processTurn(
      "Explain the result of my remote /ssh run command and guide me through the next step. " +
      "I type the commands myself; suggest /ssh run commands and wait for me. " +
      "! <command> executes on my local PC. Do not execute more commands unless I explicitly ask you to.",
    );
    return true;
  }

  /**
   * Lists, enables, disables, or removes MCP servers configured in mcp.json.
   * @param {object} chatManager The chat manager instance.
   * @param {object} ui The terminal UI instance.
   * @param {string} payload The arguments (e.g., '-1', 'on 1', 'off 2').
   * @returns {Promise<boolean>} True if the operation succeeded.
   */
  static async handleMcp(chatManager, ui, payload) {
    const configPath = path.join(process.cwd(), ".paser-mini", "config", "mcp.json");
    let config;

    try {
      const content = await fsp.readFile(configPath, "utf8");
      config = JSON.parse(content);
    } catch (e) {
      ui.displayError(`Could not read mcp.json: ${e.message}`);
      return true;
    }

    const serverNames = Object.keys(config.mcpServers || {});

    if (payload) {
      const parts = payload.split(/\s+/);
      const action = parts[0].toLowerCase();
      
      if (action === "on" || action === "off") {
        if (parts.length < 2) {
          ui.displayError("Usage: /mcp <on|off> <index>");
          return true;
        }
        const index = parseInt(parts[1], 10) - 1;
        if (Number.isNaN(index) || index < 0 || index >= serverNames.length) {
          ui.displayError("Invalid index. Use /mcp to list available servers.");
          return true;
        }

        const targetServer = serverNames[index];
        const targetConfig = config.mcpServers[targetServer];
        const desiredState = action === "on";
        const isCurrentlyEnabled = targetConfig.enabled !== false;

        if (isCurrentlyEnabled === desiredState) {
          ui.displayInfo(`MCP server '${targetServer}' is already ${desiredState ? "ENABLED" : "DISABLED"}.`);
          return true;
        }

        targetConfig.enabled = desiredState;

        try {
          await fsp.writeFile(configPath, JSON.stringify(config, null, 2), "utf8");
          
          if (desiredState) {
            await mcpManager.connectServer(targetServer, targetConfig);
          } else {
            await mcpManager.disconnectServer(targetServer);
          }

          // Force hot-reload of system prompt and tools
          const { systemInstruction, filteredTools, pureMode } = await promptManager.rebuildCache();
          await chatManager.updateSystemContext(systemInstruction, filteredTools, pureMode);
          promptManager.saveCache();

          if (desiredState && !mcpManager.clients.has(targetServer)) {
            ui.displayError(`MCP server '${targetServer}' is enabled but not connected: ${mcpManager.errors.get(targetServer) || "unknown error"}`);
          } else {
            ui.displayInfo(`MCP server '${targetServer}' is now ${desiredState ? "ENABLED" : "DISABLED"}.`);
          }
        } catch (e) {
          ui.displayError(`Failed to toggle MCP server: ${e.message}`);
        }
        return true;
      }
      
      if (action.startsWith("-")) {
        const index = parseInt(action.substring(1), 10) - 1; // 0-indexed
        if (Number.isNaN(index) || index < 0 || index >= serverNames.length) {
          ui.displayError("Invalid index. Use /mcp to list available servers.");
          return true;
        }

        const targetServer = serverNames[index];
        delete config.mcpServers[targetServer];

        try {
          await fsp.writeFile(configPath, JSON.stringify(config, null, 2), "utf8");
          await mcpManager.disconnectServer(targetServer);
          const { systemInstruction, filteredTools, pureMode } = await promptManager.rebuildCache();
          await chatManager.updateSystemContext(systemInstruction, filteredTools, pureMode);
          promptManager.saveCache();
          ui.displayInfo(`Removed MCP server '${targetServer}' from configuration.`);
        } catch (e) {
          ui.displayError(`Failed to save mcp.json: ${e.message}`);
        }
        return true;
      }
    }

    if (serverNames.length === 0) {
      ui.displayInfo("No MCP servers configured.");
      return true;
    }

    ui.displayInfo("--- MCP Servers ---");
    serverNames.forEach((name, i) => {
      const server = config.mcpServers[name];
      const status = server.enabled === false ? "[OFF]" : "[ON]";
      const connectionInfo = server.type === "http" 
        ? server.url 
        : `${server.command} ${(server.args || []).join(" ")}`;
      ui.displayMessage(`[${i + 1}] ${status} ${name} (${connectionInfo})`);
    });
    ui.displayInfo("-------------------");
    return true;
  }

  /**
   * Lists all available tools (native and MCP).
   * @param {object} chatManager The chat manager instance.
   * @param {object} ui The terminal UI instance.
   * @returns {Promise<boolean>} True if the operation succeeded.
   */
  static async handleTools(chatManager, ui) {
    const tools = Object.keys(chatManager.tools);
    const nativeTools = tools.filter((t) => !t.startsWith("mcp_")).sort();
    const mcpTools = tools.filter((t) => t.startsWith("mcp_")).sort();

    ui.displayInfo("--- Available Tools ---");

    if (nativeTools.length > 0) {
      ui.displayMessage("\n[Native]");
      nativeTools.forEach((t) => ui.displayMessage(`- ${t}`));
    }

    if (mcpTools.length > 0) {
      ui.displayMessage("\n[MCP]");
      mcpTools.forEach((t) => ui.displayMessage(`- ${t}`));
    }

    if (nativeTools.length === 0 && mcpTools.length === 0) {
      ui.displayMessage("No tools available.");
    }

    ui.displayInfo("-----------------------");
    return true;
  }
}

export default SystemCommands;
