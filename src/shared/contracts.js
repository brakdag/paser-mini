/**
 * What several layers expect from each other. It is only for the type control: nothing here runs.
 */

/**
 * Who writes in a conversation. A session shares the same object with all its parts, so everyone sees a change.
 * @typedef {object} Identity
 * @property {string} nickname - Name in the conversation.
 */

/**
 * The agent, with the model that answers.
 * @typedef {object} ModelIdentity
 * @property {string} nickname - Name in the conversation.
 * @property {string} [name] - Model of the provider.
 * @property {number} [temperature] - Sampling temperature.
 */

/**
 * Settings that can be read. They are unknown because a person writes them by hand: check them before using them.
 * @typedef {Pick<import("./configManager.js").default, "get">} Settings
 */

/**
 * Settings that a session can also change.
 * @typedef {Pick<import("./configManager.js").default, "get"|"save"|"setTemporary">} SettingsStore
 */

/**
 * Tools that the model can call, by name.
 * @typedef {{[name: string]: (...args: unknown[]) => unknown}} Tools
 */

/**
 * Whether the model can run commands with the permissions of the user: always, never, or after asking about each one.
 * @typedef {boolean|"ask"} ShellAccess
 */

/**
 * What a session needs to show its work, in a terminal, in a pipeline or in a GitHub issue. The optional members
 * are the ones that only make sense where a person can answer. The commands of the terminal need the whole TerminalUI.
 * @typedef {object} Ui
 * @property {ShellAccess} bashEnabled - Whether the model can run commands.
 * @property {ModelIdentity} model - Agent that signs its messages.
 * @property {boolean} [streaming] - False if only complete responses are useful.
 * @property {string[]} [inputQueue] - Messages that wait until the turn ends.
 * @property {(nickname: string, text: string, time?: string|null) => unknown} displayChatMessage - Shows a message of the conversation, now or with the time when it was written.
 * @property {(text: string) => unknown} displayRawMessage - Shows a text as it is.
 * @property {(text: string) => void} [displayThought] - Reports what the model says around its calls. A terminal does not show it: it is in the session log.
 * @property {(text: string) => void} displayInfo - Shows a notice.
 * @property {(text: string) => void} displayError - Shows a problem.
 * @property {(name: string, detail?: string) => void} startToolMonitoring - Reports a tool that starts.
 * @property {(name: string, success: boolean, detail?: string) => void} endToolMonitoring - Reports a tool that ended.
 * @property {(enabled: ShellAccess) => void} setBashEnabled - Lets the model run commands, or not.
 * @property {(action: string) => Promise<{isAllowed: boolean, reason?: string}>} [askPermission] - Shows what a tool would run and asks the user, who can write a reason to refuse it.
 * @property {(handler: object) => void} setCommandHandler - Receives who runs the slash commands.
 * @property {(user: Identity, model: ModelIdentity) => void} setIdentities - Receives who takes part.
 * @property {(mode: string) => void} setRenderingMode - Chooses the format of the messages.
 * @property {(prompt?: string) => string|null|Promise<string|null>} requestInput - Waits for a message.
 * @property {() => string} getLogOpenedString - First line of the session, or nothing without a log.
 * @property {(text: string) => void} [previewResponse] - Shows a response while it arrives, or erases it if it is empty.
 * @property {(text: string) => void} [showActivity] - Says what is happening, until it ends, with an empty text.
 * @property {() => void} [initInput] - Starts reading what the user types.
 * @property {(text: string) => string} [expandPastes] - Puts back the pasted texts that a line mentions.
 * @property {() => Promise<void>} [flush] - Waits until everything is published.
 * @property {() => void} [close] - Releases the terminal.
 */

/**
 * What a provider shows: notices, problems, and the response while it arrives.
 * @typedef {Pick<Ui, "displayInfo"|"displayError"|"previewResponse"|"streaming">} ProviderUi
 */

/**
 * What a provider receives from the session.
 * @typedef {object} AdapterOptions
 * @property {ProviderUi} ui - Where it shows its notices and the response.
 * @property {Settings} configManager - Settings of the user and of the project.
 * @property {string} [userNickname] - Name of the user in the conversation.
 * @property {string} [agentNickname] - Name of the agent in the conversation.
 */

/**
 * Entry of a conversation, in the shape of any provider.
 * @typedef {object} Message
 * @property {string} role - Who wrote it: user, assistant or model, system or tool.
 * @property {string|object} [content] - Text or blocks.
 * @property {string|null} [timestamp] - When it was written.
 * @property {unknown} [parts] - Blocks, in Gemini.
 * @property {object} [sourceContent] - Original blocks, in Gemini, if they were not only text.
 * @property {string} [text] - Text, in some old histories.
 * @property {string} [contextTurn] - Its turn, to leave out complete ones.
 * @property {unknown} [tool_calls] - Calls of the assistant.
 * @property {string} [tool_call_id] - Call that it answers.
 */

/**
 * Part of a message or of the result of a tool, in the shape of MCP or of a chat-completions API.
 * @typedef {object} ContentBlock
 * @property {string} type - Kind of content.
 * @property {string} [text]
 * @property {string} [data] - Binary content in base64.
 * @property {string} [mimeType] - Format of the binary content.
 * @property {{url: string}} [image_url] - Image.
 * @property {{uri?: string, text?: string, blob?: string}} [resource] - Embedded file.
 */

/**
 * JSON Schema, as the servers of MCP describe the arguments of their tools.
 * @typedef {object} JsonSchema
 * @property {string|string[]} [type] - Accepted types.
 * @property {string} [description] - Text for the model.
 * @property {Record<string, JsonSchema>} [properties] - Fields of an object.
 * @property {string[]} [required] - Fields that cannot be left out.
 * @property {JsonSchema} [items] - Elements of a list.
 * @property {unknown[]} [enum] - The only accepted values.
 * @property {unknown} [const] - The only accepted value.
 * @property {JsonSchema[]} [anyOf] - Alternatives.
 * @property {JsonSchema[]} [oneOf] - Alternatives.
 * @property {string} [$ref] - Definition that describes it.
 */

/**
 * Server of MCP, as it is written in mcp.json.
 * @typedef {object} ServerConfig
 * @property {string} [type] - `http`, or nothing for a local program.
 * @property {string} [url] - Address, with `http`.
 * @property {Record<string, string>} [headers] - Headers of each request, with `http`.
 * @property {string} [command] - Program.
 * @property {string[]} [args] - Its arguments.
 * @property {Record<string, string>} [env] - Its variables.
 * @property {boolean} [enabled] - False to leave it out.
 */

export {};
