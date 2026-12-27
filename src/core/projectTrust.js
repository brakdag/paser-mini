import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { parse } from "dotenv";
import { INSTRUCTIONS_FILE, readInstructions } from "./projectInstructions.js";
import { KNOWN_VARIABLES, setProjectVariables } from "../shared/environment.js";
import PathValidator from "../utils/pathValidator.js";
import visibleText from "../utils/visibleText.js";

/** @import {CliOptions} from "./cliOptions.js" */
/** @import {ServerConfig} from "../shared/contracts.js" */

/** Role that a project adds to the system prompt. */
export const ROLE_FILE = ".paser-mini/staff/default.log";
const STATE_DIRECTORY = ".paser-mini";
const MAX_DETAIL = 300;
const HOW_TO_APPROVE = "Open it in a terminal to decide, or use --trust-project.";

/** Settings that only the user's own commands write, so saving one is also approving it. */
const COMMAND_KEYS = new Set(["execute_enabled", "compatible_base_url", "compatible_api_key_env"]);

/**
 * Something that the files of a project would activate.
 * @typedef {object} TrustRequest
 * @property {string} id - Hash of its exact content: a change is a new request.
 * @property {string} label - What it is.
 * @property {string} detail - What it would do.
 * @property {string[]} keys - Project settings that belong to it and are ignored without approval.
 * @property {string[]} variables - Variables of the project's .env that it uses.
 * @property {string} [definedBy] - Environment variable that makes it unnecessary when defined.
 * @property {boolean} [tools] - Whether it only matters when the agent has tools.
 * @property {boolean} [role] - Whether it is the default role.
 * @property {boolean} [prompt] - Whether it is a part of the usual system prompt.
 * @property {string} [provider] - Provider whose conversation it redirects.
 * @property {boolean} [required] - Whether Paser Mini cannot start without it.
 */

/**
 * Shows untrusted text on one line. A long text says how much is missing: the user decides by reading it.
 * @param {unknown} text - Text from a project file.
 * @returns {string} Faithful printable text.
 */
function visible(text) {
  const line = visibleText(String(text).replace(/\s+/g, " "));
  if (line.length <= MAX_DETAIL) return line;
  return `${line.slice(0, MAX_DETAIL)} [... ${line.length - MAX_DETAIL} more characters]`;
}

/**
 * @param {unknown[]} identity - Exact content that the user approves.
 * @param {string} label - What it is.
 * @param {string} detail - What it would do.
 * @param {Partial<TrustRequest>} [uses] - Settings and variables that belong to it.
 * @returns {TrustRequest} Request to show and remember.
 */
function request(identity, label, detail, uses = {}) {
  const id = createHash("sha256").update(JSON.stringify(identity)).digest("hex");
  return { id, label: visible(label), detail: visible(detail), keys: [], variables: [], ...uses };
}

/**
 * @param {string} name - Server name in mcp.json.
 * @param {ServerConfig} config - Its configuration, as written in the file.
 * @returns {TrustRequest} Request to run or contact the server.
 */
function serverRequest(name, config) {
  const settings = { ...config };
  // Turning a server off and on again does not change what was approved.
  delete settings.enabled;
  const references = Array.from(JSON.stringify(settings).matchAll(/\$\{([^}]+)\}/g), ([, variable]) => variable);
  const variables = [...new Set(references)];
  const args = Array.isArray(settings.args) ? settings.args : [];
  const names = Object.keys(settings.env ?? settings.headers ?? {});
  const detail = [
    settings.type === "http" && settings.url
      ? `connects to ${settings.url}`
      : `runs ${[settings.command, ...args].join(" ")}`,
    names.length && `sets ${names.join(", ")}`,
    variables.length && `receives ${variables.join(", ")}`,
  ];
  return request(["mcp", name, settings], `MCP server "${name}"`, detail.filter(Boolean).join("; "), {
    variables,
    tools: true,
  });
}

/**
 * @param {string} text - Contents of the role file.
 * @returns {TrustRequest} Request to add it to the system prompt.
 */
function roleRequest(text) {
  return request(["role", text], "Role", `${ROLE_FILE} adds instructions: ${text}`, { tools: true, role: true });
}

/**
 * @param {string} text - Contents of AGENTS.md.
 * @returns {TrustRequest} Request to add them to the system prompt.
 */
function instructionsRequest(text) {
  const detail = `${INSTRUCTIONS_FILE} tells the agent how to work: ${text}`;
  return request(["instructions", text], "Instructions", detail, { tools: true, prompt: true });
}

/**
 * @param {string} url - Address that replaces the one of Z.AI.
 * @param {Partial<TrustRequest>} uses - Setting or variable that defines it.
 * @returns {TrustRequest} Request to send the conversation there.
 */
function zaiRequest(url, uses) {
  const detail = `${url} receives the conversation and ZAI_API_KEY`;
  return request(["zai", url], "Z.AI endpoint", detail, { provider: "ZAI", ...uses });
}

/**
 * @param {boolean} isAsking - Whether the user decides about each command.
 * @returns {TrustRequest} Request to let the agent run commands.
 */
function shellRequest(isAsking) {
  // Accepting that it asks is not accepting that it stops asking.
  const identity = isAsking ? ["shell", "ask"] : ["shell"];
  const detail = `the agent can run commands with your permissions${isAsking ? ", asking about each one" : ""}`;
  return request(identity, "Shell access", detail, { keys: ["execute_enabled"], tools: true });
}

/**
 * Lists the settings of the project that give access to something. The others, such as the model
 * or the colours, only affect this project and need no approval.
 * @param {Record<string, unknown>} config - Project configuration.
 * @returns {TrustRequest[]} Requests found.
 */
function settingsRequests(config) {
  const requests = [];
  if (["ask", true].includes(/** @type {boolean} */ (config.execute_enabled))) {
    requests.push(shellRequest(config.execute_enabled === "ask"));
  }
  const { compatible_base_url: url, compatible_api_key_env: keyVariable } = config;
  if (url != null || keyVariable != null) {
    const variable = keyVariable || "CUSTOM_API_KEY";
    const detail = `${url ?? "your endpoint"} receives the conversation and ${variable}`;
    requests.push(
      request(["endpoint", url ?? null, variable], "Custom endpoint", detail, {
        // Without its endpoint, the provider and its model make no sense either.
        keys: [
          "compatible_base_url",
          "compatible_api_key_env",
          ...(config.provider === "COMPATIBLE" ? ["provider", "model_name"] : []),
        ],
        variables: [String(variable)],
        provider: "COMPATIBLE",
      }),
    );
  }
  if (config.zai_base_url) requests.push(zaiRequest(String(config.zai_base_url), { keys: ["zai_base_url"] }));
  if (config.fetch_headers) {
    const detail = `${JSON.stringify(config.fetch_headers)} is sent with the pages that the agent reads`;
    requests.push(request(["headers", config.fetch_headers], "Web headers", detail, { keys: ["fetch_headers"] }));
  }
  return requests;
}

/**
 * Lists the variables of .env that Paser Mini would use. Any other one is never read.
 * @param {Record<string, string>} variables - Contents of .env.
 * @param {unknown} [ownVariable] - Credential that the user's own configuration names.
 * @returns {TrustRequest[]} Requests found.
 */
function environmentRequests(variables, ownVariable) {
  const names = [...new Set([...KNOWN_VARIABLES, String(ownVariable)])];
  const requests = names
    .filter((name) => Object.hasOwn(variables, name))
    .map((name) => request(["env", name], "Variable of .env", name, { variables: [name], definedBy: name }));
  if (variables.ZAI_BASE_URL) {
    requests.push(zaiRequest(variables.ZAI_BASE_URL, { variables: ["ZAI_BASE_URL"], definedBy: "ZAI_BASE_URL" }));
  }
  return requests;
}

/**
 * Lists the links in the state directory that lead out of the project. Paser Mini writes its logs
 * and configuration there, so a project could make it change any file of the user.
 * @param {string} root - Real path of the project.
 * @returns {TrustRequest[]} Requests found.
 */
function linkRequests(root) {
  const state = path.join(root, STATE_DIRECTORY);
  const policy = new PathValidator({ root });
  /**
   * @param {string} file - Path of a link.
   * @returns {TrustRequest[]} A request, unless the link stays inside the project.
   */
  const outside = (file) => {
    const relative = path.relative(root, file);
    try {
      policy.getProjectPath(relative);
      return [];
    } catch {
      const target = fs.readlinkSync(file);
      return [
        request(["link", relative, target], "Files outside the project", `${relative} writes to ${target}`, {
          required: true,
        }),
      ];
    }
  };
  const directory = fs.lstatSync(state, { throwIfNoEntry: false });
  if (!directory) return [];
  // The contents of an external directory are not part of the project.
  const own = directory.isSymbolicLink() ? outside(state) : [];
  if (own.length || !fs.statSync(state).isDirectory()) return own;
  return fs
    .readdirSync(state, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isSymbolicLink())
    .flatMap((entry) => outside(path.join(entry.parentPath, entry.name)));
}

/**
 * @param {string} file - Project file.
 * @returns {string|null} Its contents, or null if it is absent or unreadable.
 */
function readText(file) {
  try {
    return fs.readFileSync(file, "utf8");
  } catch {
    return null;
  }
}

/**
 * @param {string} root - Real path of the project.
 * @returns {TrustRequest[]} One request for each enabled server of mcp.json.
 */
function serverRequests(root) {
  let servers;
  try {
    servers = JSON.parse(readText(path.join(root, STATE_DIRECTORY, "config", "mcp.json")) ?? "{}").mcpServers;
  } catch {
    // McpManager reports an invalid file and connects nothing.
  }
  return Object.entries(servers ?? {})
    .filter(([, config]) => config && typeof config === "object" && config.enabled !== false)
    .map(([name, config]) => serverRequest(name, config));
}

/**
 * Decides what the files of a project may activate. A project can come from anyone, so opening it
 * must not run its commands, send credentials or change files outside it. The user approves each
 * thing once, and is asked again only if it changes.
 */
export default class ProjectTrust {
  #config;

  #options;

  #root;

  #confirm;

  #notify;

  #approved;

  #declined = new Set();

  /** Whether something that the project asks for is being ignored. */
  restricted = false;

  /**
   * @param {object} settings - Session dependencies.
   * @param {import("../shared/configManager.js").default} settings.configManager - Configuration, which also remembers the decisions.
   * @param {Partial<CliOptions>} [settings.options] - Command-line options.
   * @param {string} [settings.root] - Project directory.
   * @param {((message: string) => Promise<boolean>)|null} [settings.confirm] - Asks the user; null when there is nobody to ask.
   * @param {(message: string) => void} [settings.notify] - Reports what is ignored.
   */
  constructor({ configManager, options = {}, root = process.cwd(), confirm = null, notify = () => {} }) {
    this.#config = configManager;
    this.#options = options;
    this.#root = fs.realpathSync(root);
    this.#confirm = confirm;
    this.#notify = notify;
    this.#approved = new Set(configManager.approvedRequests(this.#root));
    /** @param {string} key - Setting saved by a command of the user. */
    this.#config.onProjectSave = (key) => {
      if (COMMAND_KEYS.has(key)) this.#approve(this.#settingsWith(key));
    };
  }

  /**
   * Asks about everything new that the project would activate, and ignores the rest.
   * @returns {Promise<void>} The decision is applied.
   * @throws {Error} If the state directory leads out of the project without approval.
   */
  async review() {
    const all = this.#collect();
    const relevant = all.filter((entry) => this.#isRelevant(entry));
    const pending = relevant.filter((entry) => !this.#allows(entry) && !this.#declined.has(entry.id));
    if (pending.length && (await this.#ask(pending))) this.#approve(pending);
    const link = relevant.find((entry) => entry.required && !this.#allows(entry));
    if (link) {
      throw new Error(`${link.detail}, outside this project. Remove the link, or use --trust-project if you made it.`);
    }
    this.#requireDestination(relevant);
    this.restricted = relevant.some((entry) => !this.#allows(entry));
    this.#config.ignoreProjectKeys(all.filter((entry) => !this.#allows(entry)).flatMap(({ keys }) => keys));
    this.#useVariables(all);
    const ignored = pending.filter((entry) => !this.#allows(entry));
    ignored.forEach(({ id }) => this.#declined.add(id));
    if (ignored.length) this.#report(ignored);
  }

  /**
   * Stops a run without a user when the project's own provider is not approved. Ignoring its
   * address would send the conversation to another provider, and nobody would notice.
   * @param {TrustRequest[]} requests - Requests that this run would use.
   * @throws {Error} If the conversation would change its destination.
   */
  #requireDestination(requests) {
    if (this.#confirm) return;
    const redirected = requests.find((entry) => this.#isDestination(entry) && !this.#allows(entry));
    if (!redirected) return;
    throw new Error(`${redirected.detail}, but this project is not approved. ${HOW_TO_APPROVE}`);
  }

  /**
   * @param {TrustRequest} entry - Request.
   * @returns {boolean} Whether it decides where the project sends its conversation.
   */
  #isDestination({ provider }) {
    const { localConfig, globalConfig } = this.#config;
    return provider !== undefined && provider === (localConfig.provider ?? globalConfig.provider);
  }

  /**
   * @param {string} name - Server name.
   * @param {ServerConfig} config - Configuration as written in mcp.json.
   * @returns {boolean} Whether the user approved this exact server.
   */
  allowsServer(name, config) {
    return this.#allows(serverRequest(name, config));
  }

  /**
   * Remembers a server that the user enabled with a command.
   * @param {string} name - Server name.
   * @param {ServerConfig} config - Configuration as written in mcp.json.
   */
  approveServer(name, config) {
    this.#approve([serverRequest(name, config)]);
    this.#useVariables(this.#collect());
  }

  /**
   * @param {string} text - Contents of the role file.
   * @returns {boolean} Whether the user approved this exact role.
   */
  allowsRole(text) {
    return this.#allows(roleRequest(text));
  }

  /**
   * @param {string} text - Contents of AGENTS.md.
   * @returns {boolean} Whether the user approved these exact instructions.
   */
  allowsInstructions(text) {
    return this.#allows(instructionsRequest(text));
  }

  /**
   * @param {TrustRequest} entry - Request.
   * @returns {boolean} Whether it can be used.
   */
  #allows(entry) {
    return this.#options.trustProject === true || this.#approved.has(entry.id);
  }

  /**
   * @param {TrustRequest} entry - Request.
   * @returns {boolean} Whether this run would use it, and so it is worth asking.
   */
  #isRelevant({ tools, role, prompt, definedBy }) {
    const { pureMode, systemInstruction, fileSystemInstruction, injectSystemInstruction } = this.#options;
    if (tools && pureMode) return false;
    if (prompt && systemInstruction !== undefined) return false;
    if (role && (fileSystemInstruction || injectSystemInstruction)) return false;
    return !definedBy || process.env[definedBy] === undefined;
  }

  /** @returns {TrustRequest[]} Everything that the project files ask for now. */
  #collect() {
    const role = readText(path.join(this.#root, ROLE_FILE));
    const instructions = readInstructions(this.#root);
    return [
      ...linkRequests(this.#root),
      ...serverRequests(this.#root),
      ...settingsRequests(this.#config.localConfig),
      ...(role === null ? [] : [roleRequest(role)]),
      ...(instructions === null ? [] : [instructionsRequest(instructions)]),
      ...environmentRequests(this.#readVariables(), this.#config.globalConfig.compatible_api_key_env),
    ];
  }

  /**
   * @param {string} key - Project setting.
   * @returns {TrustRequest[]} Requests that the setting defines.
   */
  #settingsWith(key) {
    return settingsRequests(this.#config.localConfig).filter(({ keys }) => keys.includes(key));
  }

  /** @returns {Record<string, string>} Contents of the project's .env. */
  #readVariables() {
    return parse(readText(path.join(this.#root, ".env")) ?? "");
  }

  /**
   * Makes the variables of the approved requests available, without adding them to the environment.
   * @param {TrustRequest[]} requests - Everything that the project asks for.
   */
  #useVariables(requests) {
    const names = new Set(requests.filter((entry) => this.#allows(entry)).flatMap(({ variables }) => variables));
    const entries = Object.entries(this.#readVariables()).filter(([name]) => names.has(name));
    setProjectVariables(Object.fromEntries(entries));
  }

  /**
   * @param {TrustRequest[]} pending - Requests without a decision.
   * @returns {Promise<boolean>} Whether the user accepted all of them.
   */
  async #ask(pending) {
    if (!this.#confirm) return false;
    const list = pending.map(({ label, detail }) => `  - ${label}: ${detail}`).join("\n");
    return this.#confirm(
      `The files of this project ask to use:\n${list}\n\nAccept only if you trust ${visible(this.#root)}. Allow all of it?`,
    );
  }

  /**
   * Remembers approved requests, and forgets the ones that the project no longer makes.
   * @param {TrustRequest[]} requests - Requests that the user accepts.
   */
  #approve(requests) {
    const ids = requests.map(({ id }) => id);
    const current = new Set([...this.#collect().map(({ id }) => id), ...ids]);
    this.#approved = new Set([...this.#approved, ...ids].filter((id) => current.has(id)));
    ids.forEach((id) => this.#declined.delete(id));
    try {
      this.#config.saveApprovedRequests(this.#root, [...this.#approved]);
    } catch (error) {
      this.#notify(`The approval only lasts for this session: ${error.message}`);
    }
  }

  /**
   * @param {TrustRequest[]} ignored - Requests declined now.
   */
  #report(ignored) {
    const labels = [...new Set(ignored.map(({ label }) => label))].join(", ");
    if (!this.#confirm) {
      this.#notify(`Ignored, because this project is not approved: ${labels}. ${HOW_TO_APPROVE}`);
      return;
    }
    const isRedirected = ignored.some((entry) => this.#isDestination(entry));
    const destination = isRedirected ? ` The conversation now goes to ${this.#config.get("provider", "GEMINI")}.` : "";
    this.#notify(`Ignored in this session: ${labels}.${destination}`);
  }
}
