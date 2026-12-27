import SmartToolParser from "../smartParser.js";
import limitResult from "../resultLimit.js";
import { normalizeToolResult, toolResultsContent, toolResultText } from "../toolResult.js";
import { SystemTools } from "../../tools/systemTools.js";
import reloadPrompt from "./reloadPrompt.js";
import { THINKING_LEVELS, thinkingLevel } from "../../shared/thinkingLevels.js";

/** @import ChatManager from "../chatManager.js" */
/** @import TerminalUI from "../terminalUI.js" */

const THINKING_SCOPE = "Gemini, OpenRouter, Z.AI, GPT-OSS on Groq and NVIDIA Nemotron 3.5 Super use it.";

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
   * @param {TerminalUI} ui The terminal UI instance.
   * @returns {boolean} True if the operation succeeded.
   */
  static handleClear(ui) {
    ui.clear();
    return true;
  }

  /**
   * Requests exit through the application resource owner.
   * @param {ChatManager} chatManager The chat manager instance.
   * @returns {void}
   */
  static handleExit(chatManager) {
    chatManager.requestExit();
  }

  /**
   * Performs a hard reset of the assistant's state.
   * @param {ChatManager} chatManager The chat manager instance.
   * @param {TerminalUI} ui The terminal UI instance.
   * @returns {Promise<boolean>} True if the operation succeeded.
   */
  static async handleReset(chatManager, ui) {
    ui.displayInfo("Reset");
    chatManager.assistant.hardReset();
    return true;
  }

  /**
   * Toggles or sets the state of bash execution, persisting it to the configuration.
   * Other arguments change nothing: a typing mistake must not enable shell access.
   * @param {ChatManager} chatManager The chat manager instance.
   * @param {TerminalUI} ui The terminal UI instance.
   * @param {string} args The arguments ('on', 'off', or empty for toggle).
   * @returns {Promise<boolean>} True if the operation succeeded.
   */
  static async handleExecute(chatManager, ui, args) {
    const currentStatus = ui.bashEnabled;
    const action = args.toLowerCase();
    if (!["", "on", "off"].includes(action)) {
      ui.displayError("Usage: /execute [on|off]");
      return true;
    }
    const targetStatus = action ? action === "on" : !currentStatus;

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
   * @param {ChatManager} chatManager The chat manager instance.
   * @param {TerminalUI} ui The terminal UI instance.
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
      ui.displayInfo(
        `Context truncation ENABLED. Approximate complete-turn budget: ${limit} tokens; active text is shortened if needed, with a minimum for instructions and response reserve.`,
      );
    }
    return true;
  }

  /**
   * Handles the /rpm command for setting the Rate Per Minute limit.
   * @param {ChatManager} chatManager The chat manager instance.
   * @param {TerminalUI} ui The terminal UI instance.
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
   * Handles the /think command, which shows or sets how much the model thinks.
   * @param {ChatManager} chatManager The chat manager instance.
   * @param {TerminalUI} ui The terminal UI instance.
   * @param {string} input The thinking level, or nothing to show the current one.
   * @returns {Promise<boolean>} True if the operation succeeded.
   */
  static async handleThink(chatManager, ui, input) {
    const level = input.trim().toLowerCase();
    const levels = THINKING_LEVELS.join(", ");
    if (!level) {
      const current = thinkingLevel(chatManager.configManager);
      ui.displayInfo(`Thinking level: ${current}. Available: ${levels}. ${THINKING_SCOPE}`);
      return true;
    }
    if (!THINKING_LEVELS.includes(level)) {
      ui.displayError(`Unknown thinking level. Use one of: ${levels}.`);
      return true;
    }
    chatManager.configManager.save("thinking_level", level);
    ui.displayInfo(`Thinking level set to: ${level}. The output limit adjusts to it. ${THINKING_SCOPE}`);
    return true;
  }

  /**
   * Builds the system prompt and the tool catalog again, and uses them in the conversation.
   * @param {ChatManager} chatManager The chat manager instance.
   * @param {TerminalUI} ui The terminal UI instance.
   * @returns {Promise<boolean>} True if the operation succeeded.
   */
  static async handleReload(chatManager, ui) {
    try {
      ui.displayInfo("Rebuilding the system prompt and tools...");
      await reloadPrompt(chatManager);
      ui.displayInfo("System prompt and tools updated.");
    } catch (e) {
      ui.displayError(`Failed to rebuild the system prompt: ${e.message}`);
    }
    return true;
  }

  /**
   * Displays the current system prompt to the user.
   * @param {ChatManager} chatManager The chat manager instance.
   * @param {TerminalUI} ui The terminal UI instance.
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
   * @param {ChatManager} chatManager The chat manager instance.
   * @param {TerminalUI} ui The terminal UI instance.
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
   * @param {ChatManager} chatManager The chat manager instance.
   * @param {TerminalUI} ui The terminal UI instance.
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
      const execution = await chatManager.engine.executeToolCall(data.name, data.args);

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
   * @param {ChatManager} chatManager The chat manager instance.
   * @param {TerminalUI} ui The terminal UI instance.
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
    const outcome = normalizeToolResult(result);
    ui.displayMessage(`\n[Shell Output]\n${toolResultText(outcome)}\n`);
    // Store the result before requesting guidance so it survives provider failures.
    chatManager.assistant.injectMessage("user", [
      { type: "text", text: `User invoked ! ${command}` },
      ...SystemCommands.manualResultBlocks("execute", { outcome: limitResult(outcome) }),
    ]);
    await chatManager.processTurn(
      "Explain the result of my ! shell command and guide me through the next step. " +
        "I am typing the shell commands myself; suggest commands for me to run and wait for me. " +
        "Do not execute more commands unless I explicitly ask you to.",
    );
    return true;
  }

  /**
   * Lists all available tools (native and MCP).
   * @param {ChatManager} chatManager The chat manager instance.
   * @param {TerminalUI} ui The terminal UI instance.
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
