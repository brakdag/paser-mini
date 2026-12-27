import fsp from "fs/promises";
import { AVAILABLE_TOOLS, generateSystemInstruction, githubInstruction } from "../infrastructure/registry.js";
import mcpManager from "../infrastructure/mcpManager.js";
import { instructionsSection, readInstructions } from "./projectInstructions.js";
import { ROLE_FILE } from "./projectTrust.js";
import logger from "../shared/logger.js";

/** @import {CliOptions} from "./cliOptions.js" */
/** @import {Tools} from "../shared/contracts.js" */

/**
 * System prompt, the tools that it describes, and whether they are all disabled.
 * @typedef {{systemInstruction: string, filteredTools: Tools, pureMode: boolean}} SessionPrompt
 */

/**
 * Keeps built-in tools named in the list, plus every MCP tool.
 * @param {Tools} availableTools - Built-in and MCP tools.
 * @param {string[]} names - Built-in tool names to keep.
 * @returns {Tools} Filtered tools.
 */
function selectTools(availableTools, names) {
  return Object.fromEntries(
    Object.entries(availableTools).filter(([name]) => names.includes(name) || name.startsWith("mcp_")),
  );
}

/**
 * Applies a TOOLS_AVAILABLE list found in an instruction file, keeping all tools if it cannot be parsed.
 * @param {string} injection - Instruction file text.
 * @param {string} injectionFile - Instruction file path, used in warnings.
 * @param {Tools} availableTools - Built-in and MCP tools.
 * @returns {Tools} Allowed tools.
 */
function toolsForInjection(injection, injectionFile, availableTools) {
  const toolsMatch = injection.match(/TOOLS_AVAILABLE\s*=\s*(\[.*?\])/s);
  if (toolsMatch) {
    try {
      return selectTools(availableTools, JSON.parse(toolsMatch[1]));
    } catch (e) {
      logger.warn(`Could not parse TOOLS_AVAILABLE array in ${injectionFile}: ${e.message}`);
    }
  }
  return { ...availableTools };
}

/**
 * Reads the instruction file or inline injection and derives the tools it allows.
 * @param {Partial<CliOptions>} options - The parsed CLI options.
 * @param {string | null} injectionFile - Instruction file in use, if any.
 * @param {Tools} availableTools - Built-in and MCP tools.
 * @returns {Promise<{injection: string, filteredTools: Tools}>} Injected text and allowed tools.
 */
async function readInjection(options, injectionFile, availableTools) {
  if (options.injectSystemInstruction) {
    return { injection: options.injectSystemInstruction, filteredTools: { ...availableTools } };
  }
  if (!injectionFile) {
    return { injection: "", filteredTools: { ...availableTools } };
  }
  const injection = await fsp.readFile(injectionFile, "utf8");
  return { injection, filteredTools: toolsForInjection(injection, injectionFile, availableTools) };
}

/**
 * Wraps the base instruction with the injected role and today's date.
 * @param {string} injection - Injected role text, empty when absent.
 * @param {string} baseInstr - Base operational instruction.
 * @returns {string} Final system instruction.
 */
function composeInstruction(injection, baseInstr) {
  return injection
    ? `PERSON AND ROLE:\n${injection}\n\nCORE OPERATIONAL PROTOCOLS:\n${baseInstr}\n\n DATE:${new Date().toDateString()}`
    : baseInstr;
}

/**
 * Builds the system prompt from the command-line options, the role of the project and the available tools.
 * It is built in every start: reading a saved copy took as long, and could give an old prompt.
 */
export class SystemPromptManager {
  /** Starts without options, which buildPrompt() receives. */
  constructor() {
    this._options = null;
    /** @type {import("./projectTrust.js").default|null} User's decisions about the project; embedded callers may omit it. */
    this.trust = null;
  }

  /**
   * Helper method to check file existence asynchronously.
   * @param {string} filePath - The file path to check.
   * @returns {Promise<boolean>} True if exists, false otherwise.
   * @private
   */
  async _exists(filePath) {
    try {
      await fsp.access(filePath);
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Checks whether the project has a default role that the user accepted.
   * @returns {Promise<boolean>} Whether to add it to the prompt.
   * @private
   */
  async _hasApprovedRole() {
    if (!(await this._exists(ROLE_FILE))) return false;
    return !this.trust || this.trust.allowsRole(await fsp.readFile(ROLE_FILE, "utf8"));
  }

  /** @returns {string[]} Section with the instructions of the project, if it has some and the user accepted them. */
  #approvedInstructions() {
    const text = readInstructions();
    const isApproved = text !== null && (!this.trust || this.trust.allowsInstructions(text));
    return isApproved ? [instructionsSection(text)] : [];
  }

  /**
   * Builds the system prompt and selects the tools that the model can use.
   * @param {Partial<CliOptions>} options - The parsed CLI options from commander.
   * @returns {Promise<SessionPrompt>} The prompt, tools and explicit execution mode.
   */
  async buildPrompt(options) {
    this._options = options;

    if (options.pureMode) return { systemInstruction: "", filteredTools: {}, pureMode: true };

    await mcpManager.initialize();
    const availableTools = { ...AVAILABLE_TOOLS, ...mcpManager.getTools() };
    // With a single turn, it would erase the only message, and nobody would send another one.
    if (options.pipeline || options.githubMode) delete availableTools.reset;

    const injectionFile = options.fileSystemInstruction || ((await this._hasApprovedRole()) ? ROLE_FILE : null);
    const { injection, filteredTools } = await readInjection(options, injectionFile, availableTools);
    const names = Object.keys(filteredTools);
    const parts = [generateSystemInstruction(names, mcpManager.getSchemas())];
    if (options.githubMode) parts.push(githubInstruction(names));
    const baseInstr = options.systemInstruction ?? [...parts, ...this.#approvedInstructions()].join("\n\n");

    return { systemInstruction: composeInstruction(injection, baseInstr), filteredTools, pureMode: false };
  }

  /**
   * Builds the prompt again with the same options, to use what changed in the role and the MCP servers.
   * @returns {Promise<SessionPrompt>} The new prompt, tools and execution mode.
   * @throws {Error} If no prompt was built before.
   */
  async rebuildPrompt() {
    if (!this._options)
      throw new Error("Cannot rebuild the prompt: SystemPromptManager was not initialized with options.");
    // The role and the servers may have changed since the user approved them.
    await this.trust?.review();
    return this.buildPrompt(this._options);
  }
}

/**
 * Singleton instance of the SystemPromptManager.
 * @type {SystemPromptManager}
 */
const promptManager = new SystemPromptManager();
export default promptManager;
