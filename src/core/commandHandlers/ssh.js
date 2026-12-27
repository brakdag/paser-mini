import limitResult from "../resultLimit.js";
import { normalizeToolResult } from "../toolResult.js";

/** @import ChatManager from "../chatManager.js" */
/** @import TerminalUI from "../terminalUI.js" */

/**
 * Handles the /ssh command: a persistent, manually controlled remote shell whose results are shared with the agent.
 */
class SshCommands {
  /**
   * Dispatches an /ssh subcommand. Unknown or incomplete subcommands show usage.
   * @param {ChatManager} chatManager - Chat owning the SSH session.
   * @param {TerminalUI} ui - Interactive user interface.
   * @param {string} payload - SSH subcommand and its literal arguments.
   * @returns {Promise<boolean>} Whether handled.
   */
  static async handleSsh(chatManager, ui, payload) {
    const [, action = "status", argument = ""] = /^(\S+)?(?:\s+([\s\S]*))?$/.exec(payload) || [];
    const session = chatManager.sshSession;
    const subcommand = action.toLowerCase();

    if (subcommand === "status") {
      SshCommands.status(ui, session);
    } else if (subcommand === "disconnect") {
      SshCommands.disconnect(chatManager, ui, session);
    } else if (subcommand === "connect" && argument.trim()) {
      await SshCommands.connect(chatManager, ui, session, argument);
    } else if (subcommand === "run" && argument.trim()) {
      await SshCommands.run(chatManager, ui, session, argument);
    } else {
      ui.displayError("Usage: /ssh connect [user@]host | /ssh run <command> | /ssh status | /ssh disconnect");
    }
    return true;
  }

  /**
   * Reports whether the persistent SSH shell is connected.
   * @param {TerminalUI} ui - Interactive user interface.
   * @param {object} session - The SSH session owned by the chat.
   * @returns {void}
   */
  static status(ui, session) {
    ui.displayInfo(session.terminal ? `SSH connected: ${session.target}` : "SSH disconnected. ! executes locally.");
  }

  /**
   * Closes the SSH session and tells the agent that it was closed.
   * @param {ChatManager} chatManager - Chat owning the SSH session.
   * @param {TerminalUI} ui - Interactive user interface.
   * @param {object} session - The SSH session owned by the chat.
   * @returns {void}
   */
  static disconnect(chatManager, ui, session) {
    const { target } = session;
    session.disconnect();
    ui.displayInfo(`SSH disconnected${target ? `: ${target}` : ""}. ! executes locally.`);
    chatManager.assistant.injectMessage("user", [
      { type: "text", text: `User disconnected SSH session: ${target || "none"}.` },
    ]);
  }

  /**
   * Opens the remote shell in the interactive terminal and records only the target in history.
   * @param {ChatManager} chatManager - Chat owning the SSH session.
   * @param {TerminalUI} ui - Interactive user interface.
   * @param {object} session - The SSH session owned by the chat.
   * @param {string} target - The [user@]host argument of /ssh connect.
   * @returns {Promise<void>} Resolves when the connection attempt has been reported.
   */
  static async connect(chatManager, ui, session, target) {
    try {
      if (!ui.withTerminal) throw new Error("/ssh requires an interactive terminal.");
      ui.displayInfo(`SSH ${target} — Ctrl+] disconnects and returns to chat.`);
      const result = await ui.withTerminal(session, (output) => session.connect(target, output));
      if (result.error || result.code !== 0) throw new Error(result.error || "SSH connection failed.");
      ui.displayInfo(`SSH connected: ${session.target}. Use /ssh run <command>; ! executes locally.`);
      // Authentication conversation and keystrokes never enter model history.
      chatManager.assistant.injectMessage("user", [
        {
          type: "text",
          text: `User connected a persistent SSH shell to ${session.target}. Remote commands use /ssh run; ! remains local.`,
        },
      ]);
    } catch (error) {
      ui.displayError(`SSH: ${error.message}`);
    }
  }

  /**
   * Runs one command in the remote shell and asks the agent for guidance on its output.
   * @param {ChatManager} chatManager - Chat owning the SSH session.
   * @param {TerminalUI} ui - Interactive user interface.
   * @param {object} session - The SSH session owned by the chat.
   * @param {string} command - The literal remote command.
   * @returns {Promise<void>} Resolves after the guidance turn completes.
   */
  static async run(chatManager, ui, session, command) {
    let result;
    try {
      if (!ui.withTerminal) throw new Error("/ssh requires an interactive terminal.");
      ui.displayInfo(`SSH ${session.target || "disconnected"} — Ctrl+] disconnects and returns to chat.`);
      ui.displayChatMessage(chatManager.user.nickname, `/ssh run ${command}`);
      result = await ui.withTerminal(session, (output) => session.run(command, output));
    } catch (error) {
      ui.displayError(`SSH: ${error.message}`);
      return;
    }

    const text =
      `Remote SSH host: ${result.target}\nCommand: ${command}\nExit code: ${result.code ?? "unknown"}\n` +
      `${result.error}\n${result.output}${result.truncated ? "\n[Output truncated to 1M characters]" : ""}`;
    // Save before requesting guidance, so provider failures do not lose the remote result.
    chatManager.assistant.injectMessage("user", limitResult(normalizeToolResult(text)).content);
    await chatManager.processTurn(
      "Explain the result of my remote /ssh run command and guide me through the next step. " +
        "I type the commands myself; suggest /ssh run commands and wait for me. " +
        "! <command> executes on my local PC. Do not execute more commands unless I explicitly ask you to.",
    );
  }
}

export default SshCommands;
