import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import TOOL_DEFINITIONS from "./toolDefinitions.js";
import { mcpSignature, toolSignature } from "./toolSignature.js";

/** @import {JsonSchema, Tools} from "../shared/contracts.js" */

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

/** @type {Record<string, string>} */
const MODULE_MAP = {
  fileTools: "../tools/fileTools.js",
  systemTools: "../tools/systemTools.js",
  utilTools: "../tools/utilTools.js",
  searchTools: "../tools/searchTools.js",
  memoryTools: "../tools/memoryTools.js",
  jsonTools: "../tools/jsonTools.js",
  githubTools: "../tools/githubTools.js",
  gitTools: "../tools/gitTools.js",
  notificationTools: "../tools/notificationTools.js",
  fountainTools: "../tools/fountainTools.js",
  zipTools: "../tools/zipTools.js",
  binaryTools: "../tools/binaryTools.js",
  webTools: "../tools/webTools.js",
  evalTools: "../tools/evalTools.js",
  astTools: "../tools/astTools.js",
  inspectTools: "../tools/inspectTools.js",
  loadTools: "../tools/loadTools.js",
  qrTools: "../tools/qrTools.js",
};

/** @type {Record<string, object>} */
let toolCache = {};
const pendingTools = new Map();
/** @type {Promise<void>|null} */
let toolShutdown = null;

/**
 * Retrieves the singleton instance of a tool based on its module key.
 * @param {string} moduleKey The key of the module to instantiate.
 * @returns {Promise<object>} The instantiated tool object.
 */
export async function getToolInstance(moduleKey) {
  if (toolShutdown) throw new Error("Tool registry is shutting down");
  if (toolCache[moduleKey]) return toolCache[moduleKey];
  if (!pendingTools.has(moduleKey)) {
    const pending = (async () => {
      const modulePath = MODULE_MAP[moduleKey];
      if (!modulePath) throw new Error(`Module ${moduleKey} not mapped.`);
      const module = await import(modulePath);
      let className = moduleKey.charAt(0).toUpperCase() + moduleKey.slice(1);
      if (moduleKey === "githubTools") className = "GithubTools";
      const ToolClass = module[className] || module.default;
      if (!ToolClass) throw new Error(`Class ${className} not found in ${modulePath}`);
      if (toolShutdown) throw new Error("Tool registry is shutting down");
      toolCache[moduleKey] = new ToolClass();
      return toolCache[moduleKey];
    })();
    pendingTools.set(moduleKey, pending);
  }
  try {
    return await pendingTools.get(moduleKey);
  } finally {
    pendingTools.delete(moduleKey);
  }
}

/**
 * Closes the tools when the application ends, including the ones that are still loading. No other can start.
 * @returns {Promise<void>} Shared completion for concurrent cleanup requests.
 */
export function shutdownTools() {
  toolShutdown ??= (async () => {
    await Promise.allSettled(pendingTools.values());
    const instances = Object.values(toolCache);
    toolCache = {};
    const results = await Promise.allSettled(
      instances.map((instance) => Promise.resolve().then(() => Object(instance).close?.())),
    );
    const errors = results.filter((result) => result.status === "rejected").map((result) => result.reason);
    if (errors.length) throw new AggregateError(errors, "Tool cleanup failed");
  })();
  return toolShutdown;
}

/**
 * Creates executable wrappers from the shared contracts. Instance resolution is
 * injectable so contract tests never initialize external clients or sessions.
 * @param {(moduleKey: string) => Promise<object>} [resolveInstance] - Tool instance resolver.
 * @returns {Tools} Tool functions keyed by public name.
 */
export function createTools(resolveInstance = getToolInstance) {
  return Object.fromEntries(
    Object.entries(TOOL_DEFINITIONS).map(([name, definition]) => [
      name,
      async (...args) => {
        const instance = await resolveInstance(definition.moduleKey);
        const method = Object(instance)[definition.method];
        if (typeof method !== "function")
          throw new Error(`Method ${definition.method} not found in ${definition.moduleKey}.`);
        const implementationArgs = definition.adaptArguments ? definition.adaptArguments(args) : args;
        return method.apply(instance, implementationArgs);
      },
    ]),
  );
}

export const AVAILABLE_TOOLS = createTools();

const _S = "Ə";
const _E = "ə";
const systemInstrData = JSON.parse(fs.readFileSync(path.join(__dirname, "systemInstruction.json"), "utf8"));

/**
 * @param {string} [description] - Description that an MCP server gives, which can take several paragraphs.
 * @returns {string} Its first sentence, on one line.
 */
const firstSentence = (description = "") => description.replace(/\s+/g, " ").trim().split(". ")[0];

/**
 * Names the tools that depend on a permission of the user.
 * @param {string[]} names - Available tools.
 * @returns {string[]} A line for the prompt, or none.
 */
function permissionLine(names) {
  const restricted = names.filter((name) => TOOL_DEFINITIONS[name]?.requiresBash);
  return restricted.length ? [`Only if the user enabled /execute: ${restricted.join(", ")}`] : [];
}

/**
 * Explains how to work alone on an issue. A role can leave out the tool that publishes the plan, so then it is not
 * asked for.
 * @param {string[]} availableToolNames - Tools that the model can use.
 * @returns {string} Text for the end of the system prompt.
 */
export function githubInstruction(availableToolNames) {
  const lines = String(systemInstrData.github_instruction).split("\n");
  return lines.filter((line) => !line.includes("post(") || availableToolNames.includes("post")).join("\n");
}

/**
 * Generates system instructions for the LLM agent based on the available tools. Every request includes them, so
 * they have the names of the arguments but not their types, which the parser explains after a mistake.
 * @param {string[]} availableToolNames Array of names of tools that are currently available.
 * @param {Record<string, JsonSchema>} [mcpSchemas] Optional map of dynamic JSON schemas for MCP tools.
 * @returns {string} The formatted system instruction string containing the tool catalog.
 */
export function generateSystemInstruction(availableToolNames, mcpSchemas = {}) {
  const native = Object.entries(TOOL_DEFINITIONS)
    .filter(([name]) => availableToolNames.includes(name))
    .map(([name, { fields, description }]) => `${toolSignature(name, fields)} ${description}`.trim());
  const remote = availableToolNames
    .filter((name) => name.startsWith("mcp_") && mcpSchemas[name])
    .map((name) => `${mcpSignature(name, mcpSchemas[name])} ${firstSentence(mcpSchemas[name].description)}`.trim());
  const catalog = [...native, ...permissionLine(availableToolNames), ...remote].join("\n");
  if (!catalog) return "No tools available.";

  return systemInstrData.instruction
    .replace("{TOOL_CATALOG}", () => catalog)
    .replaceAll("[[S]]", _S)
    .replaceAll("[[E]]", _E);
}
