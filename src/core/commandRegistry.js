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
 * @property {(context: CommandContext) => Promise<void>|void} run Executes the command.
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
    run: ({ cm, ui }) => ConfigCommands.handleConfig(cm, ui),
  },
  {
    names: ["/usage"],
    args: "none",
    immediate: true,
    help: [["/usage", "Tokens of the last turn and of the session"]],
    run: ({ cm, ui }) => ConfigCommands.handleUsage(cm, ui),
  },
  {
    names: ["/models"],
    args: "optional",
    help: [["/models", "Change AI model and temperature"]],
    run: ({ cm, ui, input }) => ModelCommands.handleModels(cm, ui, input.split(/\s+/)),
  },
  {
    names: ["/model"],
    args: "optional",
    help: [['/model "model-id"', "Set exact model ID; keep temperature"]],
    run: ({ cm, ui, payload }) => ModelCommands.handleModel(cm, ui, payload),
  },
  {
    names: ["/reload", "/cache"],
    args: "none",
    help: [["/reload", "Rebuild system prompt and tools"]],
    run: ({ cm, ui }) => SystemCommands.handleReload(cm, ui),
  },
  {
    names: ["/fav"],
    args: "optional",
    help: [["/fav", "Favorites: + save, -<n> remove, <n> select"]],
    run: ({ cm, ui, input }) => FavoriteCommands.handleFav(cm, ui, input.split(/\s+/)),
  },
  {
    names: ["/fav+"],
    args: "none",
    run: ({ cm, ui }) => FavoriteCommands.handleFav(cm, ui, ["/fav", "+"]),
  },
  {
    names: ["/reset"],
    args: "none",
    help: [["/reset", "Clear history; keep system prompt"]],
    run: ({ cm, ui }) => SystemCommands.handleReset(cm, ui),
  },
  {
    names: ["/continue"],
    args: "optional",
    help: [["/continue [n]", "Go on with another saved conversation"]],
    run: ({ cm, ui, payload }) => SessionCommands.handleContinue(cm, ui, payload),
  },
  {
    names: ["/rewrite", "/r"],
    args: "optional",
    help: [["/rewrite <msg> | /r <msg>", "Replace last turn, including tool calls"]],
    run: ({ cm, ui, payload }) => SessionCommands.handleRewrite(cm, ui, payload),
  },
  {
    // Any command that is not immediate has already stopped the turn when it runs.
    names: ["/pause"],
    args: "none",
    help: [["/pause", "Stop the agent until you write again"]],
    run: ({ ui }) => ui.displayInfo("The agent waits for you. Write to it, or use /resume to go on."),
  },
  {
    names: ["/resume"],
    args: "none",
    help: [["/resume", "Go on with the task after /pause"]],
    run: ({ cm, ui }) => SessionCommands.handleResume(cm, ui),
  },
  {
    names: ["/connect"],
    args: "optional",
    help: [["/connect [provider]", "Select a provider by menu, name or index"]],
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
    run: ({ cm, ui, payload }) => AICommands.handleCustom(cm, ui, payload),
  },
  {
    names: ["/execute"],
    args: "optional",
    help: [["/execute [on|ask|off]", "Let the agent run commands: always, asking you, or never"]],
    run: ({ cm, ui, payload }) => SystemCommands.handleExecute(cm, ui, payload),
  },
  {
    names: ["/trunc"],
    args: "required",
    help: [["/trunc <n>", "Context trim budget in tokens (0 disables)"]],
    run: ({ cm, ui, payload }) => SystemCommands.handleTrunc(cm, ui, payload),
  },
  {
    names: ["/true"],
    args: "none",
    help: [["/true", "Toggle immersion mode (formatted history)"]],
    run: ({ cm, ui }) => InterfaceCommands.handleTrue(cm, ui),
  },
  {
    names: ["/sp"],
    args: "none",
    immediate: true,
    help: [["/sp", "Show current system prompt"]],
    run: ({ cm, ui }) => SystemCommands.handleShowSystemPrompt(cm, ui),
  },
  {
    names: ["/c"],
    args: "none",
    help: [["/c", "Ask AI to read session log for context"]],
    run: ({ cm, ui }) => SessionCommands.handleInjectContext(cm, ui),
  },
  {
    names: ["/mchk"],
    args: "none",
    help: [["/mchk", "Check configured models"]],
    run: ({ cm, ui }) => ModelCommands.handleModelsCheck(cm, ui),
  },
  {
    names: ["/rpm"],
    args: "required",
    immediate: true,
    help: [["/rpm <n>", "Set RPM (Requests Per Minute) limit"]],
    run: ({ cm, ui, payload }) => SystemCommands.handleRpm(cm, ui, payload),
  },
  {
    names: ["/think"],
    args: "optional",
    immediate: true,
    help: [["/think [level]", "Model thinking: minimal, low, medium or high"]],
    run: ({ cm, ui, payload }) => SystemCommands.handleThink(cm, ui, payload),
  },
  {
    names: ["/budget"],
    args: "optional",
    immediate: true,
    help: [["/budget [n]", "Tokens to think and answer (0 uses the one of each model)"]],
    run: ({ cm, ui, payload }) => SystemCommands.handleBudget(cm, ui, payload),
  },
  {
    names: ["/clear"],
    args: "none",
    immediate: true,
    help: [["/clear", "Clear terminal"]],
    run: ({ ui }) => SystemCommands.handleClear(ui),
  },
  {
    names: ["/tools"],
    args: "none",
    immediate: true,
    help: [["/tools", "List all available tools (Native + MCP)"]],
    run: ({ cm, ui }) => SystemCommands.handleTools(cm, ui),
  },
  {
    names: ["/mcp"],
    args: "optional",
    help: [
      ["/mcp", "List configured MCP servers"],
      ["/mcp on|off <n> | /mcp -<n>", "Enable, disable or remove an MCP server"],
    ],
    run: ({ cm, ui, payload }) => McpCommands.handleMcp(cm, ui, payload),
  },
  {
    names: ["/tool"],
    args: "required",
    help: [["/tool <call>", "Call a tool; share call and result with AI"]],
    run: ({ cm, ui, payload }) => SystemCommands.handleTool(cm, ui, payload),
  },
  {
    names: ["!", "/run"],
    args: "optional",
    help: [["! <command> | /run <command>", "Run shell command; get output and AI guidance"]],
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
    run: ({ cm, ui, payload }) => SshCommands.handleSsh(cm, ui, payload),
  },
  {
    names: ["/ping"],
    args: "required",
    help: [["/ping <msg>", "Send a message and measure response latency"]],
    run: ({ cm, ui, payload }) => SystemCommands.handlePing(cm, ui, payload),
  },
  {
    names: ["/fountain"],
    args: "none",
    help: [["/fountain", "Set rendering mode to Screenplay"]],
    run: ({ cm, ui }) => InterfaceCommands.handleFountain(cm, ui),
  },
  {
    names: ["/irc"],
    args: "none",
    help: [["/irc", "Set rendering mode to IRC (default)"]],
    run: ({ cm, ui }) => InterfaceCommands.handleIRC(cm, ui),
  },
  {
    names: ["/clean"],
    args: "none",
    help: [["/clean", "Set rendering mode to Clean (Minimalist)"]],
    run: ({ cm, ui }) => InterfaceCommands.handleClean(cm, ui),
  },
  {
    names: ["/topic"],
    args: "required",
    help: [["/topic <text>", "Change the channel topic"]],
    run: ({ cm, ui, payload }) => InterfaceCommands.handleTopic(cm, ui, payload),
  },
  {
    names: ["/nick"],
    args: "required",
    help: [["/nick <name>", "Change your user nickname"]],
    run: ({ cm, ui, payload }) => InterfaceCommands.handleNick(cm, ui, payload),
  },
  {
    names: ["/me"],
    args: "required",
    help: [["/me <action>", "Perform an action (roleplay)"]],
    run: ({ cm, ui, payload }) => InterfaceCommands.handleMe(cm, ui, payload),
  },
  {
    names: ["/action"],
    args: "required",
    help: [["/action <txt>", "Perform a narrative action (full-width)"]],
    run: ({ cm, ui, payload }) => InterfaceCommands.handleAction(cm, ui, payload),
  },
  {
    names: ["/paim"],
    args: "required",
    help: [["/paim <msg>", "Simulate AI response (Pishin AI Message)"]],
    run: ({ cm, ui, payload }) => AICommands.handlePaim(cm, ui, payload),
  },
  {
    names: ["/join"],
    args: "required",
    help: [["/join <#ch>", "Change channel and mode (#charla, #work)"]],
    run: ({ cm, ui, payload }) => InterfaceCommands.handleJoin(cm, ui, payload),
  },
  {
    names: ["/s"],
    args: "optional",
    help: [["/s [file]", "Save last request payload to JSON"]],
    run: ({ cm, ui, payload }) => SessionCommands.handleSavePayload(cm, ui, payload || "last_request.json"),
  },
  {
    names: ["/paste"],
    args: "none",
    help: [["/paste", "Paste system clipboard content as user turn"]],
    run: ({ cm, ui }) => PasteCommands.handlePaste(cm, ui),
  },
  {
    names: ["/q", "/quit", "/exit", ":q"],
    args: "none",
    exit: true,
    help: [
      ["/q, /quit, /exit", "Exit application"],
      ["Ctrl+C", "Stop the agent or a command; repeat it to exit"],
    ],
    run: ({ cm }) => SystemCommands.handleExit(cm),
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
  none: (payload) => payload === "",
  optional: () => true,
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
  return /** @type {{entry: CommandEntry, payload: string}|undefined} */ (found) ?? null;
}
