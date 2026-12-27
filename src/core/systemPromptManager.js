import fs from "fs";
import fsp from "fs/promises";
import path from "path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { generateSystemInstruction, AVAILABLE_TOOLS } from "../infrastructure/registry.js";
import mcpManager from "../infrastructure/mcpManager.js";
import { ROLE_FILE } from "./projectTrust.js";
import logger from "../shared/logger.js";

const APP_ROOT = fileURLToPath(new URL("../../", import.meta.url));

/**
 * Keeps built-in tools named in the list, plus every MCP tool.
 * @param {object} availableTools - Built-in and MCP tools.
 * @param {string[]} names - Built-in tool names to keep.
 * @returns {object} Filtered tools.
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
 * @param {object} availableTools - Built-in and MCP tools.
 * @returns {object} Allowed tools.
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
 * @param {object} options - The parsed CLI options.
 * @param {string | null} injectionFile - Instruction file in use, if any.
 * @param {object} availableTools - Built-in and MCP tools.
 * @returns {Promise<{injection: string, filteredTools: object}>} Injected text and allowed tools.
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
 * Builds the startup cache record in its persisted key order.
 * @param {object} fingerprint - Fingerprint from _fingerprint.
 * @param {object} options - The parsed CLI options.
 * @param {object} filteredTools - Tools exposed to the model.
 * @param {string} systemInstruction - Final system instruction.
 * @returns {object} Cache record.
 */
function buildCacheRecord(fingerprint, options, filteredTools, systemInstruction) {
  return {
    date: fingerprint.date,
    catalogKey: fingerprint.catalogKey,
    hashes: fingerprint.hashes,
    dependencies: fingerprint.dependencies,
    mtimes: fingerprint.mtimes,
    options: {
      pureMode: false,
      injectSystemInstruction: options.injectSystemInstruction,
      systemInstruction: options.systemInstruction,
    },
    filteredToolNames: Object.keys(filteredTools),
    systemInstruction,
  };
}

/**
 * SystemPromptManager handles the construction of the system prompt,
 * incorporating CLI injections, filtering tools, and caching the result for fast startup.
 */
export class SystemPromptManager {
  /**
   * Initializes the SystemPromptManager.
   * @param {object} [settings] - Storage settings.
   * @param {string} [settings.cacheDir] - Startup cache directory.
   */
  constructor({ cacheDir = path.join(process.cwd(), ".paser-mini/cache") } = {}) {
    this.cacheDir = cacheDir;
    this.cacheFile = path.join(cacheDir, "startup.json");
    this._pendingCache = null;
    this._options = null;
    this._forceRebuild = false;
    /** @type {import("./projectTrust.js").default|null} User's decisions about the project; embedded callers may omit it. */
    this.trust = null;
  }

  /**
   * Retrieves the file modification times for a list of files.
   * @param {string[]} files - The files to check.
   * @returns {Promise<number[]>} An array of timestamps.
   * @private
   */
  async _getMtimes(files) {
    return Promise.all(
      files.map(async (file) => {
        try {
          const stat = await fsp.stat(file);
          return stat.mtimeMs;
        } catch {
          return 0;
        }
      }),
    );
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

  /**
   * Loads the system prompt from cache if valid, otherwise builds a new one.
   * @param {object} options - The parsed CLI options from commander.
   * @returns {Promise<{systemInstruction: string, filteredTools: object, pureMode: boolean}>} The prompt, tools and explicit execution mode.
   */
  async buildPrompt(options) {
    this._options = options;

    if (options.pureMode) {
      this._pendingCache = null;
      return { systemInstruction: "", filteredTools: {}, pureMode: true };
    }

    // --- MCP Integration ---
    await mcpManager.initialize();
    const availableTools = { ...AVAILABLE_TOOLS, ...mcpManager.getTools() };
    // With a single turn, it would erase the only message, and nobody would send another one.
    if (options.pipeline || options.githubMode) delete availableTools.reset;
    const mcpSchemas = mcpManager.getSchemas();
    // -----------------------

    const injectionFile = options.fileSystemInstruction || ((await this._hasApprovedRole()) ? ROLE_FILE : null);
    const fingerprint = await this._fingerprint(injectionFile, availableTools, mcpSchemas);

    const cacheData = this._forceRebuild ? null : await this._readValidCache(fingerprint, options);
    if (cacheData) {
      this._pendingCache = null;
      return {
        systemInstruction: cacheData.systemInstruction,
        filteredTools: selectTools(availableTools, cacheData.filteredToolNames),
        pureMode: false,
      };
    }

    const { injection, filteredTools } = await readInjection(options, injectionFile, availableTools);
    const baseInstr = options.systemInstruction ?? generateSystemInstruction(Object.keys(filteredTools), mcpSchemas);
    const finalInstruction = composeInstruction(injection, baseInstr);

    this._pendingCache = buildCacheRecord(fingerprint, options, filteredTools, finalInstruction);
    this._forceRebuild = false;

    return {
      systemInstruction: finalInstruction,
      filteredTools,
      pureMode: false,
    };
  }

  /**
   * Collects the dependency paths, hashes, modification times and catalogue key that validate the cache.
   * @param {string | null} injectionFile - Instruction file in use, if any.
   * @param {object} availableTools - Built-in and MCP tools.
   * @param {object} mcpSchemas - MCP tool schemas.
   * @returns {Promise<{date: string, catalogKey: string, hashes: Array<string | null>, dependencies: string[], mtimes: number[]}>} Cache fingerprint.
   * @private
   */
  async _fingerprint(injectionFile, availableTools, mcpSchemas) {
    const dependencies = [
      path.join(APP_ROOT, "src/infrastructure/toolDefinitions.js"),
      path.join(APP_ROOT, "src/shared/schemas.js"),
      path.join(APP_ROOT, "src/infrastructure/systemInstruction.json"),
      path.join(".paser-mini", "config", "mcp.json"),
      ...(injectionFile ? [injectionFile] : []),
    ];

    const dependencyPaths = dependencies.map((file) => path.resolve(file));
    const mtimes = await this._getMtimes(dependencyPaths);
    const hashes = await Promise.all(
      dependencyPaths.map(async (file) => {
        try {
          return createHash("sha256")
            .update(await fsp.readFile(file))
            .digest("hex");
        } catch {
          return null;
        }
      }),
    );
    const catalogKey = JSON.stringify({ names: Object.keys(availableTools).sort(), schemas: mcpSchemas });
    return { date: new Date().toDateString(), catalogKey, hashes, dependencies: dependencyPaths, mtimes };
  }

  /**
   * Reads the startup cache and returns it only when every dependency and option still matches.
   * @param {object} fingerprint - Current fingerprint from _fingerprint.
   * @param {object} options - Current CLI options.
   * @returns {Promise<object | null>} The cached record, or null when it cannot be used.
   * @private
   */
  async _readValidCache(fingerprint, options) {
    try {
      const cacheData = JSON.parse(await fsp.readFile(this.cacheFile, "utf8"));
      const isCacheValid =
        Array.isArray(cacheData.filteredToolNames) &&
        cacheData.date === fingerprint.date &&
        cacheData.catalogKey === fingerprint.catalogKey &&
        JSON.stringify(cacheData.hashes) === JSON.stringify(fingerprint.hashes) &&
        JSON.stringify(cacheData.dependencies) === JSON.stringify(fingerprint.dependencies) &&
        fingerprint.dependencies.every((_, i) => cacheData.mtimes[i] === fingerprint.mtimes[i]);

      const optionsMatch =
        cacheData.options.pureMode === false &&
        cacheData.options.injectSystemInstruction === options.injectSystemInstruction &&
        cacheData.options.systemInstruction === options.systemInstruction;

      return isCacheValid && optionsMatch ? cacheData : null;
    } catch (err) {
      logger.warn(`Cache read failed, rebuilding: ${err.message}`);
      return null;
    }
  }

  /**
   * Forces a bypass of the cache, reads files from disk, and returns the fresh prompt.
   * @returns {Promise<{systemInstruction: string, filteredTools: object, pureMode: boolean}>} The fresh prompt, tools and execution mode.
   */
  async rebuildCache() {
    this._forceRebuild = true;
    if (!this._options) {
      throw new Error("Cannot rebuild cache: SystemPromptManager was not initialized with options.");
    }
    // The role and the servers may have changed since the user approved them.
    await this.trust?.review();
    return this.buildPrompt(this._options);
  }

  /**
   * Saves the startup cache to disk synchronously.
   * Designed to be called on process exit or manually.
   */
  saveCache() {
    if (!this._pendingCache) return;

    try {
      if (!fs.existsSync(this.cacheDir)) {
        fs.mkdirSync(this.cacheDir, { recursive: true });
      }
      fs.writeFileSync(this.cacheFile, JSON.stringify(this._pendingCache), "utf8");
      this._pendingCache = null;
    } catch (err) {
      logger.warn(`Could not write startup cache on exit: ${err.message}`);
    }
  }
}

/**
 * Singleton instance of the SystemPromptManager.
 * @type {SystemPromptManager}
 */
const promptManager = new SystemPromptManager();
export default promptManager;
