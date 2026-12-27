import SystemCommands from "./commandHandlers/system.js";
import McpCommands from "./commandHandlers/mcp.js";
import SshCommands from "./commandHandlers/ssh.js";
import ModelCommands from "./commandHandlers/models.js";
import ConfigCommands from "./commandHandlers/config.js";
import FavoriteCommands from "./commandHandlers/favorites.js";
import SessionCommands from "./commandHandlers/session.js";
import PasteCommands from "./commandHandlers/paste.js";
import InterfaceCommands from "./commandHandlers/interface.js";
import AICommands from "./commandHandlers/ai.js";

/**
 * @typedef {object} CommandContext
 * @property {import("./chatManager.js").default} cm The chat manager.
 * @property {import("./terminalUI.js").default} ui The terminal UI.
 * @property {string} input The trimmed input line.
 * @property {string} payload The trimmed text after the command name.
 */

/**
 * @typedef {object} CommandEntry
 * @property {string[]} names Lowercase names that start the command; "!" needs no whitespace after it.
 * @property {"none"|"optional"|"required"} args Whether arguments are forbidden, optional or mandatory.
 * @property {Array<[string, string]>} [help] Rows shown by /help, in display order.
 * @property {boolean} [exit] Whether the names request the application to exit.
 * @property {boolean} [immediate] Whether it runs at once while the agent works, without interrupting it. The command must not touch the conversation.
 * @property {(context: CommandContext) => Promise<boolean|void>|boolean|void} run Executes the command.
 */

/**
 * Every built-in command, in the order of the /help panel. Names are matched case-insensitively.
 * @type {CommandEntry[]}
 */
export const COMMANDS = [
  {
    names: ["/help"],
    args: "none",
    immediate: true,
    help: [["/help", "Show this help menu"]],
    /**
     * Shows the help panel built from every entry.
     * @param {CommandContext} context The command context.
     * @returns {boolean} Always true.
     */
    run: ({ ui }) =>
      InterfaceCommands.handleHelp(
        ui,
        COMMANDS.flatMap((entry) => entry.help ?? []),
      ),
  },
  {
    names: ["/config"],
    args: "none",
    immediate: true,
    help: [["/config", "Show current system configuration"]],
    /**
     * Shows the current configuration.
     * @param {CommandContext} context The command context.
     * @returns {Promise<boolean>} Always true.
     */
    run: ({ cm, ui }) => ConfigCommands.handleConfig(cm, ui),
  },
  {
    names: ["/usage"],
    args: "none",
    immediate: true,
    help: [["/usage", "Tokens of the last turn and of the session"]],
    /**
     * Shows the tokens that the provider counted.
     * @param {CommandContext} context The command context.
     * @returns {boolean} Always true.
     */
    run: ({ cm, ui }) => ConfigCommands.handleUsage(cm, ui),
  },
  {
    names: ["/models"],
    args: "optional",
    help: [["/models", "Change AI model and temperature"]],
    /**
     * Opens the model selector.
     * @param {CommandContext} context The command context.
     * @returns {Promise<boolean>} Always true.
     */
    run: ({ cm, ui, input }) => ModelCommands.handleModels(cm, ui, input.split(/\s+/)),
  },
  {
    names: ["/model"],
    args: "optional",
    help: [['/model "model-id"', "Set exact model ID; keep temperature"]],
    /**
     * Sets the exact model ID.
     * @param {CommandContext} context The command context.
     * @returns {Promise<boolean>} Always true.
     */
    run: ({ cm, ui, payload }) => ModelCommands.handleModel(cm, ui, payload),
  },
  {
    names: ["/reload", "/cache"],
    args: "none",
    help: [["/reload", "Rebuild system prompt and tools"]],
    /**
     * Rebuilds the system prompt and tools.
     * @param {CommandContext} context The command context.
     * @returns {Promise<boolean>} Always true.
     */
    run: ({ cm, ui }) => SystemCommands.handleReload(cm, ui),
  },
  {
    names: ["/fav"],
    args: "optional",
    help: [["/fav", "Favorites: + save, -<n> remove, <n> select"]],
    /**
     * Lists, saves, removes or selects favorite models.
     * @param {CommandContext} context The command context.
     * @returns {Promise<boolean>} Always true.
     */
    run: ({ cm, ui, input }) => FavoriteCommands.handleFav(cm, ui, input.split(/\s+/)),
  },
  {
    names: ["/fav+"],
    args: "none",
    /**
     * Saves the current model as a favorite.
     * @param {CommandContext} context The command context.
     * @returns {Promise<boolean>} Always true.
     */
    run: ({ cm, ui }) => FavoriteCommands.handleFav(cm, ui, ["/fav", "+"]),
  },
  {
    names: ["/reset"],
    args: "none",
    help: [["/reset", "Clear history; keep system prompt"]],
    /**
     * Clears the history and keeps the system prompt.
     * @param {CommandContext} context The command context.
     * @returns {Promise<boolean>} Always true.
     */
    run: ({ cm, ui }) => SystemCommands.handleReset(cm, ui),
  },
  {
    names: ["/rewrite", "/r"],
    args: "optional",
    help: [["/rewrite <msg> | /r <msg>", "Replace last turn, including tool calls"]],
    /**
     * Replaces the last turn with the given text.
     * @param {CommandContext} context The command context.
     * @returns {Promise<boolean>} Always true.
     */
    run: ({ cm, ui, payload }) => SessionCommands.handleRewrite(cm, ui, payload),
  },
  {
    names: ["/connect"],
    args: "optional",
    help: [["/connect [provider]", "Select a provider by menu, name or index"]],
    /**
     * Selects a provider.
     * @param {CommandContext} context The command context.
     * @returns {Promise<boolean>} Always true.
     */
    run: ({ cm, ui, payload }) => AICommands.handleConnect(cm, ui, payload),
  },
  {
    names: ["/custom"],
    args: "optional",
    help: [
      ['/custom "endpoint"', "Connect custom API; then choose /model"],
      ["Custom endpoint", 'e.g. /custom "http://localhost:8000/v1"'],
      ["Custom URL", "HTTP(S); no credentials, query or fragment"],
      ["Custom API path", "Adds /chat/completions automatically"],
      ["Custom API key", "Optional env: CUSTOM_API_KEY; never saved"],
      ["/connect compatible", "Reconnect saved endpoint and model"],
    ],
    /**
     * Connects a custom OpenAI-compatible endpoint.
     * @param {CommandContext} context The command context.
     * @returns {Promise<boolean>} Always true.
     */
    run: ({ cm, ui, payload }) => AICommands.handleCustom(cm, ui, payload),
  },
  {
    names: ["/execute"],
    args: "optional",
    help: [["/execute [on|off]", "Toggle or set shell command access"]],
    /**
     * Toggles or sets shell command access.
     * @param {CommandContext} context The command context.
     * @returns {Promise<boolean>} Always true.
     */
    run: ({ cm, ui, payload }) => SystemCommands.handleExecute(cm, ui, payload),
  },
  {
    names: ["/trunc"],
    args: "required",
    help: [["/trunc <n>", "Context trim budget in tokens (0 disables)"]],
    /**
     * Sets the context trim budget.
     * @param {CommandContext} context The command context.
     * @returns {Promise<boolean>} Always true.
     */
    run: ({ cm, ui, payload }) => SystemCommands.handleTrunc(cm, ui, payload),
  },
  {
    names: ["/true"],
    args: "none",
    help: [["/true", "Toggle immersion mode (formatted history)"]],
    /**
     * Toggles immersion mode.
     * @param {CommandContext} context The command context.
     * @returns {boolean} Always true.
     */
    run: ({ cm, ui }) => InterfaceCommands.handleTrue(cm, ui),
  },
  {
    names: ["/sp"],
    args: "none",
    immediate: true,
    help: [["/sp", "Show current system prompt"]],
    /**
     * Shows the current system prompt.
     * @param {CommandContext} context The command context.
     * @returns {Promise<boolean>} Always true.
     */
    run: ({ cm, ui }) => SystemCommands.handleShowSystemPrompt(cm, ui),
  },
  {
    names: ["/c"],
    args: "none",
    help: [["/c", "Ask AI to read session log for context"]],
    /**
     * Asks the AI to read the session log.
     * @param {CommandContext} context The command context.
     * @returns {Promise<boolean>} Always true.
     */
    run: ({ cm, ui }) => SessionCommands.handleInjectContext(cm, ui),
  },
  {
    names: ["/mchk"],
    args: "none",
    help: [["/mchk", "Check configured models"]],
    /**
     * Checks the configured models.
     * @param {CommandContext} context The command context.
     * @returns {Promise<boolean>} Always true.
     */
    run: ({ cm, ui }) => ModelCommands.handleModelsCheck(cm, ui),
  },
  {
    names: ["/rpm"],
    args: "required",
    immediate: true,
    help: [["/rpm <n>", "Set RPM (Requests Per Minute) limit"]],
    /**
     * Sets the requests-per-minute limit.
     * @param {CommandContext} context The command context.
     * @returns {Promise<boolean>} Always true.
     */
    run: ({ cm, ui, payload }) => SystemCommands.handleRpm(cm, ui, payload),
  },
  {
    names: ["/think"],
    args: "optional",
    immediate: true,
    help: [["/think [level]", "Model thinking: minimal, low, medium or high"]],
    /**
     * Shows or sets the thinking level.
     * @param {CommandContext} context The command context.
     * @returns {Promise<boolean>} Always true.
     */
    run: ({ cm, ui, payload }) => SystemCommands.handleThink(cm, ui, payload),
  },
  {
    names: ["/clear"],
    args: "none",
    immediate: true,
    help: [["/clear", "Clear terminal"]],
    /**
     * Clears the terminal.
     * @param {CommandContext} context The command context.
     * @returns {boolean} Always true.
     */
    run: ({ ui }) => SystemCommands.handleClear(ui),
  },
  {
    names: ["/tools"],
    args: "none",
    immediate: true,
    help: [["/tools", "List all available tools (Native + MCP)"]],
    /**
     * Lists the available tools.
     * @param {CommandContext} context The command context.
     * @returns {Promise<boolean>} Always true.
     */
    run: ({ cm, ui }) => SystemCommands.handleTools(cm, ui),
  },
  {
    names: ["/mcp"],
    args: "optional",
    help: [
      ["/mcp", "List configured MCP servers"],
      ["/mcp on|off <n> | /mcp -<n>", "Enable, disable or remove an MCP server"],
    ],
    /**
     * Lists, enables, disables or removes MCP servers.
     * @param {CommandContext} context The command context.
     * @returns {Promise<boolean>} Always true.
     */
    run: ({ cm, ui, payload }) => McpCommands.handleMcp(cm, ui, payload),
  },
  {
    names: ["/tool"],
    args: "required",
    help: [["/tool <call>", "Call a tool; share call and result with AI"]],
    /**
     * Calls a tool and shares the result.
     * @param {CommandContext} context The command context.
     * @returns {Promise<boolean>} Always true.
     */
    run: ({ cm, ui, payload }) => SystemCommands.handleTool(cm, ui, payload),
  },
  {
    names: ["!", "/run"],
    args: "optional",
    help: [["! <command> | /run <command>", "Run shell command; get output and AI guidance"]],
    /**
     * Runs a shell command as the user.
     * @param {CommandContext} context The command context.
     * @returns {Promise<boolean>} Always true.
     */
    run: ({ cm, ui, payload }) => SystemCommands.handleRun(cm, ui, payload),
  },
  {
    names: ["/ssh"],
    args: "optional",
    help: [
      ["/ssh connect [user@]host", "Open a persistent remote shell (SSH config aliases supported)"],
      ["/ssh run <command>", "Run remotely; keep directory/variables and get AI guidance"],
      ["/ssh status | disconnect", "Show or close SSH; Ctrl+] disconnects during interaction"],
    ],
    /**
     * Manages the persistent SSH session.
     * @param {CommandContext} context The command context.
     * @returns {Promise<boolean>} Always true.
     */
    run: ({ cm, ui, payload }) => SshCommands.handleSsh(cm, ui, payload),
  },
  {
    names: ["/ping"],
    args: "required",
    help: [["/ping <msg>", "Send a message and measure response latency"]],
    /**
     * Sends a message and measures the response latency.
     * @param {CommandContext} context The command context.
     * @returns {Promise<boolean>} Always true.
     */
    run: ({ cm, ui, payload }) => SystemCommands.handlePing(cm, ui, payload),
  },
  {
    names: ["/fountain"],
    args: "none",
    help: [["/fountain", "Set rendering mode to Screenplay"]],
    /**
     * Sets the Fountain rendering mode.
     * @param {CommandContext} context The command context.
     * @returns {boolean} Always true.
     */
    run: ({ cm, ui }) => InterfaceCommands.handleFountain(cm, ui),
  },
  {
    names: ["/irc"],
    args: "none",
    help: [["/irc", "Set rendering mode to IRC (default)"]],
    /**
     * Sets the IRC rendering mode.
     * @param {CommandContext} context The command context.
     * @returns {boolean} Always true.
     */
    run: ({ cm, ui }) => InterfaceCommands.handleIRC(cm, ui),
  },
  {
    names: ["/clean"],
    args: "none",
    help: [["/clean", "Set rendering mode to Clean (Minimalist)"]],
    /**
     * Sets the Clean rendering mode.
     * @param {CommandContext} context The command context.
     * @returns {boolean} Always true.
     */
    run: ({ cm, ui }) => InterfaceCommands.handleClean(cm, ui),
  },
  {
    names: ["/topic"],
    args: "required",
    help: [["/topic <text>", "Change the channel topic"]],
    /**
     * Changes the channel topic.
     * @param {CommandContext} context The command context.
     * @returns {Promise<boolean>} Always true.
     */
    run: ({ cm, ui, payload }) => InterfaceCommands.handleTopic(cm, ui, payload),
  },
  {
    names: ["/nick"],
    args: "required",
    help: [["/nick <name>", "Change your user nickname"]],
    /**
     * Changes the user nickname.
     * @param {CommandContext} context The command context.
     * @returns {Promise<boolean>} Always true.
     */
    run: ({ cm, ui, payload }) => InterfaceCommands.handleNick(cm, ui, payload),
  },
  {
    names: ["/me"],
    args: "required",
    help: [["/me <action>", "Perform an action (roleplay)"]],
    /**
     * Performs a roleplay action as the user.
     * @param {CommandContext} context The command context.
     * @returns {Promise<boolean>} Always true.
     */
    run: ({ cm, ui, payload }) => InterfaceCommands.handleMe(cm, ui, payload),
  },
  {
    names: ["/action"],
    args: "required",
    help: [["/action <txt>", "Perform a narrative action (full-width)"]],
    /**
     * Performs a narrative action.
     * @param {CommandContext} context The command context.
     * @returns {Promise<boolean>} Always true.
     */
    run: ({ cm, ui, payload }) => InterfaceCommands.handleAction(cm, ui, payload),
  },
  {
    names: ["/paim"],
    args: "required",
    help: [["/paim <msg>", "Simulate AI response (Pishin AI Message)"]],
    /**
     * Injects a simulated AI response.
     * @param {CommandContext} context The command context.
     * @returns {Promise<boolean>} Always true.
     */
    run: ({ cm, ui, payload }) => AICommands.handlePaim(cm, ui, payload),
  },
  {
    names: ["/join"],
    args: "required",
    help: [["/join <#ch>", "Change channel and mode (#charla, #work)"]],
    /**
     * Changes the channel and its mode.
     * @param {CommandContext} context The command context.
     * @returns {Promise<boolean>} Always true.
     */
    run: ({ cm, ui, payload }) => InterfaceCommands.handleJoin(cm, ui, payload),
  },
  {
    names: ["/s"],
    args: "optional",
    help: [["/s [file]", "Save last request payload to JSON"]],
    /**
     * Saves the last request payload to a JSON file.
     * @param {CommandContext} context The command context.
     * @returns {Promise<boolean>} Always true.
     */
    run: ({ cm, ui, payload }) => SessionCommands.handleSavePayload(cm, ui, payload || "last_request.json"),
  },
  {
    names: ["/paste"],
    args: "none",
    help: [["/paste", "Paste system clipboard content as user turn"]],
    /**
     * Pastes the system clipboard as a user turn.
     * @param {CommandContext} context The command context.
     * @returns {Promise<boolean>} Always true.
     */
    run: ({ cm, ui }) => PasteCommands.handlePaste(cm, ui),
  },
  {
    names: ["/q", "/quit", "/exit", ":q"],
    args: "none",
    exit: true,
    help: [["/q, /quit, /exit", "Exit application"]],
    /**
     * Requests the application to exit.
     * @param {CommandContext} context The command context.
     * @returns {boolean} Always true.
     */
    run: ({ cm }) => {
      SystemCommands.handleExit(cm);
      return true;
    },
  },
];

/**
 * Names that may never be used by a personal shortcut.
 * @type {Set<string>}
 */
export const RESERVED_NAMES = new Set(COMMANDS.flatMap((entry) => entry.names));

/**
 * Names that request an immediate exit.
 * @type {string[]}
 */
export const EXIT_NAMES = COMMANDS.filter((entry) => entry.exit).flatMap((entry) => entry.names);

/**
 * Names that do not need whitespace before their arguments.
 * @type {Set<string>}
 */
const NO_BOUNDARY = new Set(["!"]);

/**
 * Accepted argument shapes for each entry.
 * @type {Record<string, (payload: string) => boolean>}
 */
const ARGUMENT_RULES = {
  /**
   * Accepts only an empty payload.
   * @param {string} payload The trimmed arguments.
   * @returns {boolean} Whether the arguments are acceptable.
   */
  none: (payload) => payload === "",
  /**
   * Accepts any payload.
   * @returns {boolean} Always true.
   */
  optional: () => true,
  /**
   * Accepts only a non-empty payload.
   * @param {string} payload The trimmed arguments.
   * @returns {boolean} Whether the arguments are acceptable.
   */
  required: (payload) => payload !== "",
};

/**
 * Returns the trimmed text after a command name when the input starts with that name.
 * @param {string} input - The trimmed input line.
 * @param {string} name - A lowercase command name.
 * @returns {string|null} The arguments, or null when the name does not start the input.
 */
function argumentsAfter(input, name) {
  if (!input.toLowerCase().startsWith(name)) return null;
  const rest = input.slice(name.length);
  if (rest && !NO_BOUNDARY.has(name) && !/^\s/.test(rest)) return null;
  return rest.trim();
}

/**
 * Every name with its entry, in registry order.
 * @type {Array<{name: string, entry: CommandEntry}>}
 */
const NAMED_ENTRIES = COMMANDS.flatMap((entry) => entry.names.map((name) => ({ name, entry })));

/**
 * Finds the command that the trimmed input invokes.
 * @param {string} input - The trimmed input line.
 * @returns {{entry: CommandEntry, payload: string}|null} The entry and its arguments, or null.
 */
export function findCommand(input) {
  const found = NAMED_ENTRIES.map(({ name, entry }) => ({ entry, payload: argumentsAfter(input, name) })).find(
    ({ entry, payload }) => payload !== null && ARGUMENT_RULES[entry.args](payload),
  );
  return found ?? null;
}
