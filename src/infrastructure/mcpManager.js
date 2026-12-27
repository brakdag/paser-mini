import fsp from "fs/promises";
import path from "path";
import { currentSignal } from "../shared/cancellation.js";
import { environmentVariable } from "../shared/environment.js";
import logger from "../shared/logger.js";

/** @import {JsonSchema, ServerConfig, Tools, Ui} from "../shared/contracts.js" */
/** @import {Client} from "@modelcontextprotocol/sdk/client/index.js" */

/** @typedef {import("@modelcontextprotocol/sdk/shared/transport.js").Transport & {stderr?: import("node:stream").Stream|null}} Transport */
/** @typedef {{name: string, description?: string, inputSchema?: object}} RemoteTool */

/**
 * Tells whether a resolved server configuration targets a remote Streamable HTTP endpoint.
 * @param {ServerConfig} config - Resolved server configuration.
 * @returns {boolean} Whether the server is reached over HTTP.
 */
function isHttpConfig(config) {
  return config.type === "http" && Boolean(config.url);
}

/**
 * Prepares a local server, which starts when a client connects.
 * @param {object} options - Command, arguments and environment.
 * @returns {Promise<object>} Unconnected transport.
 */
async function localTransport(options) {
  const { StdioClientTransport } = await import("@modelcontextprotocol/sdk/client/stdio.js");
  return new StdioClientTransport(
    /** @type {import("@modelcontextprotocol/sdk/client/stdio.js").StdioServerParameters} */ (options),
  );
}

/**
 * McpManager orchestrates the lifecycle and communication of external MCP servers.
 * It reads the standard MCP configuration, spawns child processes, discovers tools,
 * and exposes them in a format compatible with the Paser Mini execution engine.
 * The SDK is only loaded to connect a server, because it takes half a second and most projects have none.
 */
class McpManager {
  /**
   * Initializes the McpManager with empty maps for clients, tools, and schemas.
   * @param {object} [options] - Injectable transport dependencies.
   * @param {(options: object) => object} [options.createStdioTransport] - Factory for local server transports.
   * @param {string} [options.configPath] - Configuration path for this project.
   */
  constructor({
    createStdioTransport = localTransport,
    configPath = path.join(process.cwd(), ".paser-mini", "config", "mcp.json"),
  } = {}) {
    this.createStdioTransport = createStdioTransport;
    this.configPath = configPath;
    /** @type {Map<string, Client>} */
    this.clients = new Map();
    /** @type {Map<string, {names: string[], safeName: string, config: string}>} */
    this.registrations = new Map();
    /** @type {Map<string, string>} Why a server that should be connected is not. */
    this.errors = new Map();
    /** @type {Pick<Ui, "showActivity"|"displayError">|null} Where it says what it is doing; embedded callers may omit it. */
    this.ui = null;
    this.pending = Promise.resolve();
    this.connecting = new Set();
    this.stopping = false;
    /** @type {Promise<void>|null} */
    this.shutdownPromise = null;
    /** @type {Tools} */
    this.tools = {};
    /** @type {Record<string, JsonSchema>} */
    this.schemas = {};
    /** @type {{allowsServer: (name: string, config: ServerConfig) => boolean, approveServer: (name: string, config: ServerConfig) => void}|null} User's decisions about the servers of the project; embedded callers may omit it. */
    this.trust = null;
  }

  /**
   * Tells whether the user accepted this exact server configuration.
   * @param {string} serverName - Logical server name.
   * @param {ServerConfig} serverConfig - Configuration as written in mcp.json.
   * @returns {boolean} Whether it may be started.
   */
  isApproved(serverName, serverConfig) {
    return !this.trust || this.trust.allowsServer(serverName, serverConfig);
  }

  /**
   * Initializes the manager by reading mcp.json and connecting to all configured servers. It tells the user
   * which ones cannot be used.
   * @returns {Promise<void>}
   */
  initialize() {
    return this._enqueue(async () => {
      let servers;
      try {
        const config = JSON.parse(await fsp.readFile(this.configPath, "utf8"));
        servers = config.mcpServers || {};
        if (typeof servers !== "object" || Array.isArray(servers)) {
          throw new Error("mcpServers must be an object");
        }
      } catch (err) {
        if (err.code !== "ENOENT") {
          logger.error(`[McpManager] Failed to read MCP configuration: ${err.message}`);
          this.ui?.displayError(`The MCP servers did not change, because mcp.json cannot be read: ${err.message}`);
          return;
        }
        servers = {};
      }
      // Reconcile removals, disabled servers and changed connection settings first.
      await Promise.all(
        Array.from(this.clients.keys()).map(async (name) => {
          const config = servers[name];
          if (
            !config ||
            config.enabled === false ||
            this.registrations.get(name)?.config !== JSON.stringify(this._resolveEnvVars(config))
          ) {
            await this._disconnectServer(name);
          }
        }),
      );
      this.errors.clear();
      // Stable configuration order also makes collision diagnostics deterministic.
      for (const [name, config] of Object.entries(servers)) {
        if (config && config.enabled !== false) await this._connectServer(name, config);
      }
      if (this.stopping) return;
      this.errors.forEach((reason, name) =>
        this.ui?.displayError(`MCP server '${name}' is not connected: ${reason}. /reload tries again.`),
      );
    });
  }

  /**
   * Serializes lifecycle changes so discovery cannot publish after a disconnect.
   * @param {() => Promise<void>} operation - Lifecycle operation to perform.
   * @returns {Promise<void>} Completion of this operation.
   * @private
   */
  _enqueue(operation) {
    const result = this.pending.then(operation);
    this.pending = result.catch(() => {});
    return result;
  }

  /**
   * Removes exactly the tools owned by this connection.
   * @param {string} serverName - Registered server name.
   * @private
   */
  _removeRegistration(serverName) {
    const registration = this.registrations.get(serverName);
    if (registration) {
      registration.names.forEach((name) => {
        delete this.tools[name];
        delete this.schemas[name];
      });
    }
    this.registrations.delete(serverName);
    this.clients.delete(serverName);
  }

  /**
   * Disconnects a server and invalidates even previously copied tool functions.
   * @param {string} serverName - Logical server name.
   * @returns {Promise<void>} Completion of cleanup.
   */
  disconnectServer(serverName) {
    return this._enqueue(() => this._disconnectServer(serverName));
  }

  /**
   * Removes registration before attempting transport cleanup, even if close fails.
   * @param {string} serverName - Logical server name.
   * @returns {Promise<void>} Completion of cleanup.
   * @private
   */
  async _disconnectServer(serverName) {
    const client = this.clients.get(serverName);
    this._removeRegistration(serverName);
    if (!client) return;
    try {
      await client.close();
    } catch (err) {
      logger.warn(`[McpManager] Error disconnecting from ${serverName}: ${err.message}`);
    }
  }

  /**
   * Recursively resolves ${ENV_VAR} patterns in strings from the environment and the approved .env.
   * @param {unknown} value - Any config value.
   * @returns {unknown} The resolved value.
   * @private
   */
  _resolveEnvVars(value) {
    if (typeof value === "string") {
      return value.replace(/\$\{([^}]+)\}/g, (match, varName) => {
        const resolved = environmentVariable(varName);
        if (resolved === undefined) {
          logger.warn(`[McpManager] Environment variable '${varName}' is not set. Leaving literal.`);
          return match;
        }
        return resolved;
      });
    }
    if (Array.isArray(value)) {
      return value.map((v) => this._resolveEnvVars(v));
    }
    if (value !== null && typeof value === "object") {
      return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, this._resolveEnvVars(item)]));
    }
    return value;
  }

  /**
   * Connects to a single MCP server, performs the handshake, and registers its tools.
   * Supports both Stdio (local processes) and Streamable HTTP (remote servers).
   * @param {string} serverName - The logical name of the server from mcp.json.
   * @param {ServerConfig} serverConfig - The configuration object.
   * @returns {Promise<void>}
   */
  connectServer(serverName, serverConfig) {
    return this._enqueue(() => this._connectServer(serverName, serverConfig));
  }

  /**
   * Checks whether a server is wanted, approved by the user and not connected yet.
   * @param {string} serverName - Logical server name.
   * @param {ServerConfig} serverConfig - Configuration as written in mcp.json.
   * @returns {boolean} Whether to connect it.
   * @private
   */
  _canConnect(serverName, serverConfig) {
    if (this.stopping || this.clients.has(serverName) || serverConfig.enabled === false) return false;
    if (this.isApproved(serverName, serverConfig)) return true;
    logger.warn(`[McpManager] ${serverName} was not started: it is not approved for this project`);
    return false;
  }

  /**
   * Connects a server, says so meanwhile, and keeps the reason if it cannot.
   * @param {string} serverName - Logical server name.
   * @param {ServerConfig} serverConfig - Transport configuration.
   * @returns {Promise<void>} Completion of connection attempt.
   * @private
   */
  async _connectServer(serverName, serverConfig) {
    if (!this._canConnect(serverName, serverConfig)) return;
    const signal = currentSignal();
    // Before the conversation starts, nobody can go on without the server.
    this.ui?.showActivity?.(`Connecting to the MCP server ${serverName}`, signal ? undefined : "Ctrl+C exits.");
    try {
      signal?.throwIfAborted();
      await this._publishServer(serverName, serverConfig, signal);
      this.errors.delete(serverName);
    } catch (err) {
      this.errors.set(serverName, signal?.aborted ? "interrupted" : err.message.replace(/^MCP error -?\d+: /, ""));
      logger.error(`[McpManager] Failed to connect to ${serverName}: ${err.message}`);
    } finally {
      this.ui?.showActivity?.("");
    }
  }

  /**
   * Publishes a connection only after complete discovery and collision validation.
   * @param {string} serverName - Logical server name.
   * @param {ServerConfig} serverConfig - Transport configuration.
   * @param {AbortSignal} [signal] - Cancellation.
   * @returns {Promise<void>} The tools are available.
   * @throws {Error} If the server cannot be used. It is closed.
   * @private
   */
  async _publishServer(serverName, serverConfig, signal) {
    /** @type {Client|undefined} */
    let client;
    /** @type {Transport|undefined} */
    let transport;
    try {
      const resolvedConfig = /** @type {ServerConfig} */ (this._resolveEnvVars(serverConfig));
      const safeServerName = serverName.replace(/[^a-zA-Z0-9_]/g, "_");
      this._assertServerNameFree(safeServerName);
      const { Client } = await import("@modelcontextprotocol/sdk/client/index.js");
      transport = await this._createTransport(serverName, resolvedConfig);
      // Nobody would close a server that starts after the shutdown.
      if (this.stopping) throw new Error("MCP manager is shutting down");
      if (!isHttpConfig(resolvedConfig)) this._forwardStderr(serverName, transport);

      client = new Client({ name: `paser-mini-${serverName}`, version: "1.0.0" }, { capabilities: {} });

      let closed = false;
      /** Removes the catalog when the SDK reports a closed connection. */
      client.onclose = () => {
        closed = true;
        if (this.clients.get(serverName) !== client) return;
        this._removeRegistration(serverName);
        this.errors.set(serverName, "it closed the connection");
      };
      this.connecting.add(client);
      await client.connect(transport, { signal });
      if (this.stopping) throw new Error("MCP manager is shutting down");
      const discovered = await this._discoverTools(client, () => closed || this.stopping);
      const { tools, schemas } = this._buildRegistrations(serverName, safeServerName, client, discovered);
      if (closed || this.stopping) throw new Error("MCP connection closed during discovery");
      this.clients.set(serverName, client);
      this.registrations.set(serverName, {
        names: Object.keys(tools),
        safeName: safeServerName,
        config: JSON.stringify(resolvedConfig),
      });
      Object.assign(this.tools, tools);
      Object.assign(this.schemas, schemas);
    } catch (err) {
      try {
        await (client ?? transport)?.close();
      } catch (closeError) {
        logger.warn(`[McpManager] Failed to clean up ${serverName}: ${closeError.message}`);
      }
      throw err;
    } finally {
      this.connecting.delete(client);
    }
  }

  /**
   * Rejects a server whose normalized name is already used by an active registration.
   * @param {string} safeServerName - Normalized server name.
   * @throws {Error} If another registration uses the same normalized name.
   * @private
   */
  _assertServerNameFree(safeServerName) {
    if (Array.from(this.registrations.values()).some((entry) => entry.safeName === safeServerName)) {
      throw new Error(`Normalized MCP server name collision: ${safeServerName}`);
    }
  }

  /**
   * Creates the Streamable HTTP or stdio transport for a resolved server configuration.
   * @param {string} serverName - Logical server name.
   * @param {ServerConfig} resolvedConfig - Configuration after environment substitution.
   * @returns {Promise<Transport>} Unconnected transport.
   * @private
   */
  async _createTransport(serverName, resolvedConfig) {
    if (isHttpConfig(resolvedConfig)) {
      logger.info(`[McpManager] Connecting to HTTP MCP server: ${serverName} at ${resolvedConfig.url}...`);
      const { headers } = resolvedConfig;
      const requestInit = headers ? { headers } : {};
      const { StreamableHTTPClientTransport } = await import("@modelcontextprotocol/sdk/client/streamableHttp.js");
      return new StreamableHTTPClientTransport(new URL(String(resolvedConfig.url)), { requestInit });
    }
    logger.info(`[McpManager] Spawning stdio MCP server: ${serverName}...`);
    const transport = await this.createStdioTransport({
      command: resolvedConfig.command ?? "",
      args: resolvedConfig.args || [],
      env: resolvedConfig.env,
      stderr: "pipe",
    });
    return /** @type {Transport} */ (transport);
  }

  /**
   * Logs non-empty stderr lines from a local server process.
   * @param {string} serverName - Logical server name.
   * @param {Transport} transport - Stdio transport with a stderr stream.
   * @private
   */
  _forwardStderr(serverName, transport) {
    transport.stderr?.on("data", (chunk) => {
      const msg = chunk.toString().trim();
      if (msg) logger.warn(`[MCP:${serverName}] ${msg}`);
    });
  }

  /**
   * Lists every tool page, validating cursors and aborting if the connection closes or shutdown begins.
   * @param {Client} client - Connected MCP client.
   * @param {() => boolean} isInterrupted - Reports whether discovery must stop.
   * @returns {Promise<RemoteTool[]>} Tool descriptors from all pages.
   * @throws {Error} On an invalid response, repeated cursor, page overflow or interruption.
   * @private
   */
  async _discoverTools(client, isInterrupted) {
    /** @type {RemoteTool[]} */
    const discovered = [];
    const cursors = new Set();
    /** @type {string|undefined} */
    let cursor;
    for (let page = 0; ; page += 1) {
      if (isInterrupted()) throw new Error("MCP connection closed during discovery");
      if (page >= 100) throw new Error("MCP tool discovery page limit reached");
      const params = cursor === undefined ? undefined : { cursor };
      const response = await client.listTools(params, { signal: currentSignal() });
      if (!Array.isArray(response?.tools)) throw new Error("Invalid MCP tool discovery response");
      discovered.push(...response.tools);
      cursor = response.nextCursor;
      if (cursor === undefined) break;
      if (typeof cursor !== "string" || cursors.has(cursor)) {
        throw new Error("Invalid or repeated MCP discovery cursor");
      }
      cursors.add(cursor);
    }
    return discovered;
  }

  /**
   * Builds the tool functions and schemas for a discovered catalogue without publishing them.
   * @param {string} serverName - Logical server name.
   * @param {string} safeServerName - Normalized server name used in tool identifiers.
   * @param {Client} client - Connected MCP client that owns the tools.
   * @param {RemoteTool[]} discovered - Tool descriptors from discovery.
   * @returns {{tools: Tools, schemas: Record<string, JsonSchema>}} Registrations keyed by normalized tool name.
   * @throws {Error} If two tools normalize to the same name or clash with an active tool.
   * @private
   */
  _buildRegistrations(serverName, safeServerName, client, discovered) {
    /** @type {Tools} */
    const tools = {};
    /** @type {Record<string, JsonSchema>} */
    const schemas = {};
    discovered.forEach((tool) => {
      const safeToolName = tool.name.replace(/[^a-zA-Z0-9_]/g, "_");
      const name = `mcp_${safeServerName}_${safeToolName}`;
      if (Object.hasOwn(tools, name) || Object.hasOwn(this.tools, name)) {
        throw new Error(`Normalized MCP tool name collision: ${name}`);
      }
      tools[name] = this._remoteTool(serverName, client, tool.name);
      schemas[name] = {
        ...tool.inputSchema,
        ...(tool.description ? { description: tool.description } : {}),
      };
    });
    return { tools, schemas };
  }

  /**
   * Wraps one remote tool so it only runs while the discovering connection remains registered.
   * @param {string} serverName - Logical server name.
   * @param {Client} client - Connected MCP client that discovered the tool.
   * @param {string} remoteName - Original tool name on the server.
   * @returns {(args: unknown) => Promise<object>} Tool function.
   * @private
   */
  _remoteTool(serverName, client, remoteName) {
    return async (args) => {
      if (this.clients.get(serverName) !== client) {
        throw new Error(`MCP server '${serverName}' is disconnected`);
      }
      return client.callTool(
        { name: remoteName, arguments: /** @type {Record<string, unknown>} */ (args) },
        undefined,
        { signal: currentSignal() },
      );
    };
  }

  /**
   * Retrieves the dynamically discovered tools in the format expected by the registry.
   * @returns {Tools} A map of tool names to async functions.
   */
  getTools() {
    return this.tools;
  }

  /**
   * Retrieves the dynamically discovered JSON schemas.
   * @returns {Record<string, JsonSchema>} A map of tool names to JSON schemas.
   */
  getSchemas() {
    return this.schemas;
  }

  /**
   * Gracefully terminates all MCP server connections.
   * @returns {Promise<void>}
   */
  shutdown() {
    if (this.shutdownPromise) return this.shutdownPromise;
    this.stopping = true;
    // Do not queue behind a handshake/discovery waiting on an unresponsive server.
    this.shutdownPromise = Promise.allSettled([
      ...Array.from(this.connecting, (client) => client.close()),
      ...Array.from(this.clients.keys(), (name) => this._disconnectServer(name)),
    ]).then((results) => {
      const errors = results.filter((result) => result.status === "rejected").map((result) => result.reason);
      if (errors.length) throw new AggregateError(errors, "MCP shutdown failed");
    });
    return this.shutdownPromise;
  }
}

const mcpManager = new McpManager();
export { McpManager };
export default mcpManager;
