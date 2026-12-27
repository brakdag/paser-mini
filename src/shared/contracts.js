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
 * What a session needs to show its work, in a terminal, in a pipeline or in a GitHub issue. The optional members
 * are the ones that only make sense where a person can answer. The commands of the terminal need the whole TerminalUI.
 * @typedef {object} Ui
 * @property {boolean} bashEnabled - Whether the model can run commands.
 * @property {ModelIdentity} model - Agent that signs its messages.
 * @property {boolean} [streaming] - False if only complete responses are useful.
 * @property {string[]} [inputQueue] - Messages that wait until the turn ends.
 * @property {(nickname: string, text: string) => unknown} displayChatMessage - Shows a message of the conversation.
 * @property {(text: string) => unknown} displayRawMessage - Shows a text as it is.
 * @property {(text: string) => void} displayThought - Shows what the model thought.
 * @property {(text: string) => void} displayInfo - Shows a notice.
 * @property {(text: string) => void} displayError - Shows a problem.
 * @property {(name: string, detail?: string) => void} startToolMonitoring - Reports a tool that starts.
 * @property {(name: string, success: boolean, detail?: string) => void} endToolMonitoring - Reports a tool that ended.
 * @property {(enabled: boolean) => void} setBashEnabled - Lets the model run commands, or not.
 * @property {(handler: object) => void} setCommandHandler - Receives who runs the slash commands.
 * @property {(user: Identity, model: ModelIdentity) => void} setIdentities - Receives who takes part.
 * @property {(mode: string) => void} setRenderingMode - Chooses the format of the messages.
 * @property {(prompt?: string) => string|null|Promise<string|null>} requestInput - Waits for a message.
 * @property {() => string} getLogOpenedString - First line of the session.
 * @property {(text: string) => void} [previewResponse] - Shows a response while it arrives, or erases it if it is empty.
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

export {};
