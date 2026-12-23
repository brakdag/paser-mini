# Paser Mini — Repository Summary

This document is a briefing for an agent that will write `TODO.md`. It describes what the repository is, how it is organized, how its main flows work, what the quality gates are, and where the existing documentation is unreliable. It was written from reading the code and docs at `main` (HEAD `9b71c1f`); the test suite and lint were **not executed** while writing it.

Language note: the repository's `docs/documentation_policy.md` requires architectural and planning documents to be written in English, so this summary is in English. The existing `TODO.md` and work-history files are in Spanish.

## 1. What the project is

- **Paser Mini** (`package.json` name `paser_mini`, version 3.5.0, MIT license) is a **terminal AI agent** for Debian/Linux.
- It runs a **ReAct loop** (reason → call tools → observe → continue) against LLM providers, working on local files, git, search, web, binaries, MCP servers, and remote shells.
- Stated goals: efficient token use, minimal terminal UI with Markdown and NerdFonts.
- Runtime: **Node 24.x or 26.x**, ES modules (`"type": "module"`). Entry point `src/main.js`; launcher `bin/paser-mini` (a bash script that runs `node src/main.js "$@"` from the real path). `install.sh` installs the launcher into `~/.local/bin`.
- Main dependencies: `@modelcontextprotocol/sdk`, `axios` (+ `axios-retry`), `commander`, `zod`, `node-pty`, `ora`, `chalk`, `acorn`, `jszip`, `qrcode`, `ignore`, `typescript` (used for type-checking), `eslint`, `jsdoc`.

## 2. Repository layout

| Path | Contents |
| --- | --- |
| `src/main.js` | Startup: parse CLI options, load config and prompt, choose GitHub batch mode or the interactive/pipeline UI, own shutdown via `ApplicationLifecycle`. |
| `src/core/` | "Brain": chat orchestration, turn processing, tool-call parsing and execution, UI, config, commands, SSH session, logging. About 40 modules. |
| `src/core/commandHandlers/` | Slash-command handlers: `ai.js`, `config.js`, `favorites.js`, `interface.js`, `models.js`, `paste.js`, `session.js`, `system.js`. |
| `src/core/exceptions/` | Custom errors (e.g. `TurnLimitError`). |
| `src/infrastructure/` | "Nerves": provider adapters, provider registry/factory, MCP client manager, tool definitions registry, context budget, history normalization, the system instruction. |
| `src/infrastructure/<provider>/` | One folder per provider with an `adapter.js`: `cerebras`, `cloudflare`, `cohere`, `compatible`, `gemini`, `github`, `groq`, `huggingface`, `nvidia`, `nvidia-minimax`, `openrouter`, `zai`, `zenmux`. |
| `src/infrastructure/system_instruction.json` | The agent's persona, protocol and tool-usage rules (contains a `{TOOL_CATALOG}` placeholder). |
| `src/tools/` | "Hands": about 22 tool modules (file, git, GitHub, search, web, AST, JSON, zip, binary/image, eval, inspect, memory, notification, system, utilities, fountain screenplay, QR, perf, loader). |
| `src/formats/` | Output/format plugins: `CleanFormat`, `IRCFormat`, `FountainFormat`, shared `FormatPlugin` base. |
| `src/utils/` | Path validation (`pathValidator.js`), retry handler, request budget, text utilities, git patch path helpers, IRC formatter, app root resolution. |
| `tests/` | 58 `*.test.js` files plus fixtures (`tests/errores/` for error-handling samples) and two `guardian_*.js` helper scripts. |
| `scripts/` | `test.js` (isolated test runner), `typecheck.js` (type-debt baseline check). |
| `docs/` | Technical references (see §8) plus `work-history-*.md` archives. |
| `qms/` | ISO 9001:2015 quality-management documents (scope, policy, objectives, audit plan, non-conformities, document control, gap analysis). |
| `website/` | Static project site (`index.html`, `style.css`, `favicon.svg`, README); deployed by `.github/workflows/pages.yml`. |
| `report_1.md`, `report_2.md`, `report_1_response.md`, `report_2_response.md` | A review cycle: reviewer reports on an earlier patch and the author's responses. They are committed records, not active tasks. |
| `typecheck-baseline.json` | Reviewed baseline of existing TypeScript/JSDoc diagnostics. |
| `.github/workflows/checks.yml` | CI: `npm ci --ignore-scripts`, installs `bubblewrap` and `util-linux`, then runs the checks on Node 24 and 26. |
| `.paser-mini/` | **Local runtime state, git-ignored.** Contains `config/` (`config.json`, `mcp.json`, `model_cache.json`), `cache/`, `log/`, `staff/`. Do not commit or copy it. |

Git-ignored items: `node_modules/`, `.env`, `.env.*` (except `.env.example`), `.paser-mini/`, `mcp.json`, `last_request.json`, `/docs/api/`, `*.heapsnapshot`, `bin/bunpani`.

Two lockfiles exist: `package-lock.json` and `bun.lock`. `bun_install.sh` is an alternative installer. Treat `npm ci` as the documented path.

## 3. Startup and main flow

1. `main.js` loads `dotenv/config` (reads project `.env`) and parses CLI options (`core/cliOptions.js`, Commander-based).
2. `ConfigManager` migrates global keys; `systemPromptManager` builds the system prompt and filtered tool list (`buildPrompt(options)`). `--no-system-instruction` yields a pure-chat mode.
3. If `--github-mode` is set, `GitHubModeOrchestrator` runs an issue-driven batch and returns.
4. Otherwise a UI is created: `PipelineUI` (when piped input is used; see `core/pipeline.js`) or `TerminalUI`. `sessionFactory.createSession` builds the `ChatManager`.
5. `ChatManager` is the central orchestrator. It owns the conversation state, configuration, commands, repetition detection, SSH session, and turn processing.

## 4. The ReAct turn (core loop)

Data flow as documented in `docs/ARCHITECTURE.md`, consistent with the code layout:

`User input` → `TerminalUI` → `TurnProcessor` → `ApiCommunicator` → `ProviderManager` → provider `Adapter` → (response) → `SmartToolParser` (extracts tool calls) → `ExecutionEngine` / `ToolExecutor` → tools → results appended to history → `TurnProcessor` loops until a final answer → `TerminalUI`.

Key pieces:
- `core/turnProcessor.js`: runs one turn including the tool loop; uses `TurnControl` for limits and `RepetitionDetector` to catch repeated AI output. Handles Gemini safety and empty-response errors.
- `core/ApiCommunicator.js`: sends requests through the provider; retries via `utils/retryHandler.js` and `utils/requestBudget.js`.
- `core/smartParser.js`: parses **tool calls embedded in model text** (see §5), not only native function-calling.
- `core/executionEngine.js` and `core/toolExecutor.js`: validate arguments (`toolArguments.js`, `schemaValidator.js`, `schemas.js`, `schemaRegistry.js`) and run tools; results are wrapped by `toolResult.js` and `infrastructure/contentBlocks.js`.
- `core/toolTracker.js`, `core/toolDetailExtractor.js`, `core/thoughtExtractor.js`: UI/diagnostics helpers.
- `infrastructure/historyNormalizer.js`, `conversationState.js`, `contextBudget.js`: keep history valid per provider and within token budgets.

Interactive controls (from `README.md`): `/models`, `/rewrite`, `/reload`, `/execute` (shell access for the AI), `/run` (user shell command shared with the AI), `/ssh connect|run|status|disconnect` (persistent remote shell), `/tool` (manual tool call added to context), `/paste` (clipboard as a user turn, via `xclip`), `/exit`. Ctrl+] disconnects SSH during interaction.

## 5. Tool-call protocol and tools

- The system instruction defines a **"Schwa" protocol**: the model writes an uppercase schwa symbol (`[[S]]`) before a tool name and passes JavaScript-like positional arguments, e.g. `[[S]]write("test.txt", "test")`. Calls are executed only in the final response, multiple sequential calls are preferred, and tools return `undefined` on success. An optional `[[E]]` closes the marker. The schwa character must not appear inside arguments.
- `infrastructure/toolDefinitions.js` and `infrastructure/registry.js` hold the **central tool catalog**; argument schemas are validated through `core/schemaValidator.js` (zod is a dependency). `registry.js` maps module names to files in `src/tools/` (`fileTools`, `systemTools`, `utilTools`, `searchTools`, `memoryTools`, `jsonTools`, `githubTools`, `gitTools`, `notificationTools`, `fountainTools`, `zipTools`, …) and loads them dynamically. `shutdownTools` releases resources.
- Tool-set changes at runtime are applied with `/reload`, which also rebuilds MCP configuration.
- **Path policy:** `utils/pathValidator.js` and the tests `filePathPolicy`, `pathValidator`, `pathPolicyConsumers`, `destructivePaths`, `gitPathPolicy` define which paths tools may touch. Project-root containment is a security-relevant invariant; see `docs/local-tools.md#project-path-policy`.
- **Run policy:** the `run` tool executes commands isolated with **Bubblewrap** (Linux only, needs unprivileged user namespaces). See `docs/local-tools.md#run-execution-policy`.
- **MCP:** `infrastructure/McpManager.js` connects to MCP servers (commands or HTTP) configured in `.paser-mini/config/mcp.json`. Tests: `mcpManager.test.js`.
- **Media/results:** `docs/tool-results.md` describes content blocks, resources and provider support.

## 6. Providers

- `infrastructure/providerManager.js` is a factory with a static `PROVIDERS` registry (name, default model, adapter path). Defaults are in `providerDefaults.js`; all adapters extend `baseAdapter.js`, and `compatibleChat.js` / `payloadMapper.js` handle OpenAI-style payloads.
- Providers present in code: Gemini (`GOOGLE_API_KEY` or `GEMINI_API_KEY`), NVIDIA, NVIDIA MiniMax, HuggingFace, OpenRouter, Groq, Cerebras, Cohere, Cloudflare, GitHub, Z.ai, ZenMux, and a generic `compatible` endpoint (configurable chat-completions URL).
- Credentials are read from environment variables (table in `docs/operations.md#executables-and-credentials`). `.env` is loaded automatically but must stay out of git.

## 7. Configuration, persistence and logs

- Configuration scopes are documented in `docs/operations.md#configuration-scopes` (global vs project `.paser-mini/config/`).
- History/session persistence and diagnostics: `docs/runtime.md#session-history-and-diagnostics`. `/s` captures the exact raw payload sent to the server (forensic auditing; `last_request.json` is git-ignored).
- Logs live in `.paser-mini/log/` (`core/logger.js`, `core/SessionLogger.js`).
- Request retries and deadlines: `docs/runtime.md#request-retries-and-deadlines`. Unlimited turns and interruption: `docs/runtime.md#unlimited-turns-and-interruption`.
- Turn limits are enforced by `TurnControl` and `TurnLimitError`.

## 8. Documentation map

| Document | Covers |
| --- | --- |
| `README.md` | Quick start, usage, command table, dev commands. |
| `docs/operations.md` | Executables, credentials, config scopes, argument names, history/context, generated files. |
| `docs/runtime.md` | Diagnostics, persistence, MCP environment, CLI args, GitHub batch mode, model switching, retries, turn limits. |
| `docs/local-tools.md` | Tool call contract, file indexing/batch loading, path policy, run policy, analysis tools. |
| `docs/cli-composition.md` | Unix pipelines, compatible endpoints, progressive preview, personal shortcuts, startup/incomplete turns. |
| `docs/tool-results.md` | Content blocks, resources, provider media support. |
| `docs/ARCHITECTURE.md` | High-level architecture (provider list is partial; see §10). |
| `docs/development.md` | Checks, test isolation, deadlines, CI parity. |
| `docs/typechecking.md` | Type-debt baseline policy. |
| `docs/documentation_policy.md` | Language (English) and storage rules for plans (`docs/plans/`). |
| `docs/cleanCode.md`, `docs/maintainable_software_principles.md` | Coding principles. |
| `docs/nvidia_kvcache.md` | Notes on NVIDIA KV-cache behaviour. |
| `docs/library/iso_9001_2015/` | Reference material for the QMS. |
| `docs/audits/2026-11-09/` | Audit folder from 2026-11-09. |
| `docs/work-history-*.md` | Dated records of completed work (2026-11-09, 11-10, 11-12, 12-20). |

## 9. Quality gates

- `npm run check` = `npm run lint && npm run typecheck && npm test`.
  - **lint**: `eslint --max-warnings=0 src tests scripts` with `eslint.config.js` (Airbnb-based, ESLint 9). Zero warnings allowed.
  - **typecheck**: `scripts/typecheck.js` checks for *new* diagnostics against `typecheck-baseline.json`. It does **not** mean the codebase has zero TypeScript errors; `npm run typecheck:raw` shows all of them.
  - **test**: `scripts/test.js` creates a temporary project and HOME, copies only inputs and code, links dependencies, strips credentials from the environment, and removes the copy afterwards. Per-test deadline 60 s; subprocess deadline 3 min. No real provider, GitHub, MCP or audio service is contacted; those are replaced by local fakes.
- Tests needing `run` require Linux, Bubblewrap, util-linux and user namespaces; CI installs them.
- Git and GNU grep are required by tests.
- CI (`checks.yml`) runs on push and pull request, Node 24 and 26.

## 10. Known discrepancies in the existing documentation

Verified against the code during this review:

1. `docs/ARCHITECTURE.md`'s provider list is partial. The authoritative list is `providerManager.js` (§6).

## 11. Current state of the task list

- `TODO.md` lists only open tasks. The 2026-12-23 review fixes are complete and archived in `docs/work-history-2026-12-23.md`.
- Completed work is archived in `docs/work-history-*.md`. Each archive records scope, evidence and acceptance criteria. The `docs/work-history-2026-12-20.md` archive records:
  - removal of a 105.96 MB binary (`bin/bunpani`) from git history, now git-ignored;
  - implementation of `/paste` in `src/core/commandHandlers/paste.js` (reads the clipboard with `xclip`, injects it as one user turn), with tests in `tests/pasteCommand.test.js`;
  - test stabilization: POSIX locale forced for git commands (`LC_ALL=C`), and removal of the decommissioned provider from tests.
- Git: branch `main`, clean working tree at the time the session started. Recent commits: `9b71c1f funciando`, `4e12145 check`, `cf64562 feat: clean implementation without binary artifacts`, `ee91fd8 added /paste`, `de8686c ssh session`.

### Conventions for the TODO

- Task format used in `TODO.md`: `- [ ] **ID · Priority · Title**`, followed by sub-bullets `Alcance` (scope) and `Criterios` (acceptance criteria). IDs look like `P01` (feature/priority series); earlier archives use `T12`, `T19`, `A01–A07`, `F01–F04`.
- Completed tasks move to a dated `docs/work-history-YYYY-MM-DD.md` archive; `TODO.md` keeps only pending work plus a pointer list to archives.
- Plans go in `docs/plans/` and must be in English (`docs/documentation_policy.md`). Planning mode forbids editing source code.
- Work is validated with `npm run check`; reviews are recorded as `report_N.md` / `report_N_response.md`.

## 12. Things to be careful about

- **Never commit** `.env`, `.paser-mini/` (contains per-user config, logs and `staff/` boot files), `mcp.json`, or `last_request.json`.
- **Path policy and Bubblewrap isolation are security boundaries.** Changes to `pathValidator.js`, `systemTools.js`, `evalTools.js`, `gitTools.js`, or the `run` tool need the matching tests in `tests/*PathPolicy*`, `destructivePaths`, `pathValidator`, and `evalTools.isolation`.
- **Schwa protocol**: changes to `system_instruction.json` or `smartParser.js` affect how every model calls tools. Keep `[[S]]` out of tool arguments.
- **Provider changes** touch `providerManager.js`, `providerDefaults.js`, the adapter folder, `docs/operations.md` (credentials table), and the adapter contract tests (`adapterContracts.test.js`, `adapterPrompt.test.js`).
- **Type debt**: `typecheck` passes if no new diagnostics are added; it does not require fixing old ones. Do not regenerate `typecheck-baseline.json` casually.
- Node version: only 24.x and 26.x are supported (`engines`).
- Some tests depend on `git`, GNU `grep`, and permission to spawn subprocesses; a sandbox that blocks `spawnSync` yields `EPERM` that is not a filesystem fault.
- `.paser-mini/staff/` holds personal-looking files; they are not part of the project and should not be read into summaries or published.

## 13. Test inventory (by area)

- Turn and loop: `turnLimits`, `turnRecovery`, `executionEngine.toolArgs`, `modelRecovery`, `providerRetries`, `retryHandler`.
- Tools: `fileTools`, `searchTools`, `gitTools`, `githubTools`, `webTools`, `astTools`, `binaryTools`, `jsonTools`, `zipTools`, `evalTools` (+ `.deadline`, `.isolation`), `inspectTools`, `memoryTools`, `systemTools`, `utilTools`, `notificationTools`, `perfTools`, `fountainTools`, `loadTools`, `toolCatalog`, `toolNaming`, `toolResults`, `tool_boundary`, `toolArguments`.
- Safety: `pathValidator`, `filePathPolicy`, `pathPolicyConsumers`, `destructivePaths`, `gitPathPolicy`, `sshSession`.
- Config and session: `configManager`, `cliOptions`, `sessionCommands`, `sessionReconfiguration`, `nicknameCommands`, `applicationLifecycle`, `installation`, `mcpManager`, `systemPromptManager`, `mementoManager`, `contextBudget`, `historyNormalizer`, `backlogFeatures`, `pasteCommand`.
- Formats and IO: `ircImmersion`, `smartParser`, `logger`, `typecheck`, `auditBacklog`, `adapterContracts`, `adapterPrompt`.

## 14. Suggested reading order for the next agent

1. `README.md`, then `docs/ARCHITECTURE.md` (with the caveats in §10).
2. `src/main.js` → `src/core/chatManager.js` → `src/core/turnProcessor.js`.
3. `src/infrastructure/system_instruction.json` and `src/core/smartParser.js` (the tool protocol).
4. `src/infrastructure/registry.js`, `toolDefinitions.js`, and one tool module such as `src/tools/fileTools.js`.
5. `src/utils/pathValidator.js` and `docs/local-tools.md` (safety).
6. `docs/development.md`, `eslint.config.js`, `scripts/test.js`.
7. `TODO.md` and the latest `docs/work-history-*.md`.
