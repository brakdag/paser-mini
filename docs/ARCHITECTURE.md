# Detailed Technical Architecture

This project follows a modular ReAct (Reasoning and Acting) architecture designed for extreme token efficiency and zero-overhead execution. Below is the conceptual breakdown of the system:

### 🚪 Entry (`src/main.js`, `src/app.js`)

`main.js` only turns on the cache of compiled modules, because that has to go before loading them, and starts
`app.js`. That one reads the options, asks about [project trust](operations.md#project-trust), builds the prompt and
runs a session, a pipeline or the GitHub mode. `ApplicationLifecycle` closes everything that they open.

### ⚙️ Core Engine (`src/core/`)

The "Brain" of the agent. It handles the conversation loop, state management, and internal commands without coupling to specific LLM APIs or UI implementations.
- **Pattern**: Central Orchestrator (`ChatManager`) delegating to specialized processors (Turn, API, UI).
- **Persistence**: `ConversationKeeper` saves the conversation of a terminal after each answer of the model, in a format that any provider can [go on with](runtime.md#going-on-with-a-conversation).
- **Resilience**: Implements exponential backoff and strict schema validation. Repetition detection is optional and disabled by default (see "Unlimited turns and interruption" in `docs/runtime.md`).

### 💠 Infrastructure (`src/infrastructure/`)

The "Nerves". Decouples the core engine from external services.
- **Multi-Provider**: Uses a factory pattern (`ProviderManager`) to seamlessly switch between LLMs (Gemini, OpenRouter, Groq, Cohere, etc.).
- **Identity**: Hosts the `systemInstruction.json` which defines the agent's persona, cognitive protocols, and tool usage rules.

### 💡 Toolbox (`src/tools/`)

The "Hands". A minimalist, schema-driven toolset.
- **Dynamic Loading**: Tools are loaded dynamically and exposed via central schemas (Zod).
- **Surgicality**: Each tool is designed to perform the smallest possible change to minimize token consumption.

### 🧱 Shared Modules (`src/shared/`)

Logging, configuration storage, errors, tool schemas and [contracts](typechecking.md#contracts) used by every layer. Dependencies
point in one direction, enforced by ESLint (`eslint.limits.js`):

`core` → `infrastructure`, `tools` → `shared`, `utils`, `formats`

Infrastructure and tools never import `core`, and shared modules never import the layers that use them.

### 🛡️ Containment & Security Strategy

Containment depends on the tool; the application as a whole is not sandboxed:
- **Project Trust**: What the files of a project would activate is reviewed before anything else (`src/core/projectTrust.js`). MCP servers, endpoints, shell access, the role and `.env` are ignored until the user approves them. See [project trust](operations.md#project-trust).
- **Path Policy**: File tools are restricted to the project root, cannot modify `.git`, `.paser-mini` or the settings of other agents, and cannot open files with credentials (`src/utils/pathValidator.js`).
- **Credentials**: The commands of the agent start without the API keys of Paser Mini (`src/shared/environment.js`). See [files with credentials](local-tools.md#files-with-credentials).
- **Git Repositories**: `tree`, `diff`, `restore` and `patch` do not run the commands that a repository defines (`src/utils/gitSafety.js`). See the [Git repository policy](local-tools.md#git-repository-policy).
- **JavaScript Execution**: The `run` tool uses Bubblewrap with separate namespaces, no network, resource limits and a five-second deadline. The project remains writable.
- **Shell Access**: `execute`, `eslint` and `inspect` are disabled until the user enables them with `/execute`, which can also [ask about each call](local-tools.md#local-tool-call-contract); they run with the user's permissions, outside any sandbox.
- **Other Subprocesses**: TypeScript analysis and JSDoc run as subprocesses with the user's permissions.

See the [path policy](local-tools.md#project-path-policy) and [run execution policy](local-tools.md#run-execution-policy) for details and limits.

### ⏱️ Temporal Context Protocol

By default, the model receives the text of each message, without the time or the nickname that the terminal shows.
- **Information Symmetry**: With `/true`, it receives the same conversation that the user sees.
- **Semantic Structure**: Those messages follow the `[HH:mm] <Nickname> Content` format, leveraging the model's understanding of chat logs.
- **Forensic Auditing**: The `/s` command captures the exact raw payload dispatched to the server.

### ↻ Data Flow

`User Input` $\rightarrow$ `TerminalUI` $\rightarrow$ `TurnProcessor` $\rightarrow$ `ApiCommunicator` $\rightarrow$ `ProviderManager` $\rightarrow$ `Adapter` $\rightarrow$ `SmartToolParser` (if tool call) $\rightarrow$ `ExecutionEngine` $\rightarrow$ `Tools` $\rightarrow$ `TurnProcessor` (loop) $\rightarrow$ `Final Response` $\rightarrow$ `TerminalUI`.