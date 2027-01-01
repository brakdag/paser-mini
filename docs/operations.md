# Operating reference

Paser Mini targets Debian/Linux and Node 26.x. Run `npm ci --ignore-scripts`
inside the clone; run `npm start` there or use the launcher installed by
`bash install.sh`. Run `paser-mini` from the project you want the agent to access:
project paths and state are based on that working directory, while bundled code
is resolved from the installation. The installer requires an existing clone;
piping its script into a shell from an unrelated directory does not clone it.
`paser_mini` remains an alias in npm's bin mapping. Do not assume bundled default
model names are currently offered by a provider; select an available model using
`/models` and configure credentials for that provider.

## Executables and credentials

| Feature | Required executable or configuration |
| --- | --- |
| CLI and installer | Node 26, npm; installer also uses Bash, `readlink -f`, `dirname`, `mkdir`, `ln`, `chmod` |
| Git tools and test fixtures | `git` 2.26 or later. See the [Git repository policy](local-tools.md#git-repository-policy) |
| Web search and HTML rendering | `elinks`; search queries contact DuckDuckGo with Brave fallback |
| PDF text extraction | `pdftotext` (Debian package `poppler-utils`) |
| Image conversion and cropping | ImageMagick `convert` and `identify` |
| Sound notification | `aplay`, `afplay` or `play`. The sound comes with Paser Mini |
| `/paste` | `xclip`, in a graphical session |
| JS/TS analysis, lint, documentation | Declared local TypeScript, ESLint and JSDoc dependencies; no implicit `npx` installation |
| Node inspection | `node` on PATH; the inspector launches it as a child process |
| MCP | Commands or HTTP endpoints configured by the user in `.paser-mini/config/mcp.json` |

Missing feature-specific executables fail when that tool is used; they are not
all needed for ordinary chat. Tests replace network, image and sound services
with local fakes. Tests still need Git and permission to start local
subprocesses. A sandbox blocking `spawnSync` can produce `EPERM`; that failure
alone does not indicate a filesystem mounted read-only or a damaged device.

Credentials are read from the launch environment, and then from the project `.env` if you
[approve it](#project-trust). The agent cannot open that file, and its commands
[do not receive them](local-tools.md#files-with-credentials). Keep credentials out of version control.

A provider whose required variables are missing still starts, but its requests fail locally with a `Missing credentials` error that names the variables, before any request is sent; `/connect` keeps the current provider in that case.

| Provider ID | Environment variables |
| --- | --- |
| `GEMINI` | `GEMINI_API_KEY`, falling back to `GOOGLE_API_KEY` |
| `NVIDIA` | `NVIDIA_API_KEY` |
| `HUGGINGFACE` | `HUGGINGFACE_API_KEY` |
| `OPENROUTER` | `OPENROUTER_API_KEY` |
| `GROQ` | `GROQ_API_KEY` |
| `CEREBRAS` | `CEREBRAS_API_KEY` |
| `COHERE` | `COHERE_API_KEY` |
| `CLOUDFLARE` | `CLOUDFLARE_API_KEY`, `CLOUDFLARE_ACCOUNT_ID` |
| `ZAI` | `ZAI_API_KEY`; optional `ZAI_BASE_URL` and `ZAI_CODING_PLAN` |
| `ZENMUX` | `ZENMUX_API_KEY` |
| `COMPATIBLE`, [your own endpoint](cli-composition.md#configurable-chat-completions-endpoint) | Optional: `CUSTOM_API_KEY`, or the one named in `compatible_api_key_env` |
| GitHub tools/batch mode | `GITHUB_TOKEN` and a repository Git remote, or an explicit repository argument |

## Configuration scopes

Global keys are `favorites`, `fetch_headers`, `unavailable_models`,
`user_nickname` and `agent_nickname`. They live in `~/.paser-mini/config.json`;
legacy project values are readable until startup migrates them, and existing
global values win. Other settings live in `.paser-mini/config/config.json`:
`provider`, `model_name`, `default_temperature`, `rendering_mode`,
`immersion_mode`, `execute_enabled`, `rpm_limit`, `context_window_limit`,
`thinking_level` and `max_tokens`. Embedded callers can set temporary values without saving them.
Changing files externally does not reload an existing ConfigManager;
`/reload` rebuilds the prompt/catalog, not this JSON configuration instance.
Without `rpm_limit`, set with `/rpm <n>`, there are up to 15 requests per minute, which fits in
most free plans. A custom endpoint in this computer or in a private network has no limit.
`/config` shows the one in use.
`/mchk` stores `unavailable_models` as lists keyed by provider ID and replaces only
the current provider's list. It hides models rejected with HTTP 400, 403, 404, 405,
410 or 422; quota, credential, server and network failures keep them listed. Lists
saved in the former unkeyed format are ignored; run `/mchk` again to rebuild them.
The shared `model.temperature` is the session's temperature source;
`session.temperature` remains a read-only accessor for existing integrations.

With `/true` enabled in IRC mode, the model still receives timestamps and nicks
on conversation messages. Leading `[HH:mm] <agent>` headers echoed by the model
(also accepting seconds) are removed before its reply is stored or displayed;
the application adds one header when formatting the message. Repeated leading
headers matching the exact current agent nick are removed. Quoted/fenced or
indented code, other speakers and headers inside the body remain untouched.
Old duplicated assistant text is also normalized when preparing IRC payloads;
existing log files are not rewritten. This normalization is specific to immersed
IRC and does not alter CLEAN, Fountain or non-immersive responses.

`timestamps_enabled`, `safemode` and `instance_timeout` do not control current
execution; old saved values are left untouched. Shell execution is gated by
`execute_enabled`; pure mode disables tool execution. Neither flag creates an
operating-system sandbox. Persistence and concurrent-writer limitations are
documented in the [runtime reference](runtime.md#configuration-persistence); use one writer process per project.

## Web headers

`fetch_headers`, in `~/.paser-mini/config.json`, adds headers to the pages that `fetch` and `url`
open. They are grouped by site, because they may include a token and the agent can open any address:

```json
{
  "fetch_headers": {
    "https://gitlab.example.com": { "PRIVATE-TOKEN": "..." },
    "*": { "Accept-Language": "es" }
  }
}
```

A site is a protocol, a host and a port. Without a protocol it means `https://`, the path is ignored,
and each subdomain is another site. `*` means every site, so do not put credentials there.

If a page redirects to another site, that one does not receive the headers of the first, nor those that
the agent added to the call, except the ones that every browser sends, such as `Accept`.

## Project trust

A project can come from anyone, so opening it is not enough to use everything in it. Paser Mini
lists what its files would activate and asks first:

| File | What needs approval |
| --- | --- |
| `.paser-mini/config/mcp.json` | Each enabled server, because it runs a command or contacts an address |
| `.paser-mini/config/config.json` | `execute_enabled`, `compatible_base_url`, `compatible_api_key_env`, `zai_base_url` and `fetch_headers` |
| `.paser-mini/staff/default.log` | The role, because it is added to the system prompt |
| `AGENTS.md` | [The instructions](#project-instructions), for the same reason |
| `.env` | Each credential that Paser Mini would use, and `ZAI_BASE_URL` |
| Links inside `.paser-mini` | The ones that lead out of the project, because logs and settings are written there |

Other settings, such as the model or the thinking level, only affect the project and need no approval.
Text shortcuts are only sent when you type them.

Approvals are kept in `~/.paser-mini/config.json` for each project path and exact content. If something
changes, only that is asked again. What you decline is ignored for the session, except a link out
of the project, which prevents the start. `/execute on` or `ask`, `/custom` and `/mcp on <n>` approve what you
enable with them, and `/reload` asks about files that changed.

Without a terminal there is nobody to ask. `--pipeline` and `--github-mode` ignore what is not approved
and report it on stderr. They stop with an error if the project's own endpoint is not approved, because
the conversation would go to another provider. `--trust-project` accepts everything for one run and
remembers nothing.

The variables of `.env` do not enter the environment, so commands and other subprocesses do not inherit
them. Only credentials and the names used by an approved item are read. Set anything else, such as a
proxy, `NODE_OPTIONS` or `PASER_MINI_LOG_LEVEL`, in the launch environment.

## Project instructions

If the project has an `AGENTS.md`, [the file that many agents share](https://agents.md), what it says goes at the end
of the system prompt once you [approve](#project-trust) it. You are asked again if it changes, because it can come from
anyone who sends a change to the project.

- The prompt has its first 10,000 characters, about 3,000 tokens, because every request carries it. The model is told
  from which line it can read the rest.
- Only the one in the folder where Paser Mini starts is used. The model can read those of other folders like any file.
- `/reload` reads it again and `/sp` shows the complete prompt. `--system-instruction` and `--no-system-instruction`
  leave it out.
- A link that leads out of the project, or to a file with credentials, is ignored.

## Argument names and compatibility

New single-resource tools use `path`; names with multiple meanings use explicit
camelCase names. Positional calls keep their order and meaning. The generated
catalog advertises the canonical names below; named callers use the schema
registry to normalize supported legacy names before validation. The parser's
positional builder also accepts these names for existing engine callers.

| Tool | Canonical arguments | Supported legacy named arguments |
| --- | --- | --- |
| `restore`, `zip` | `path` | `restore.filepath`, `zip.filePath` |
| `tail` | `path, lines` | `tail` → `lines` |
| `bin` | `action, path, offset, length, end, endianness, outputFile, pattern, hexString, type` | `filePath` → `path` |
| `structure`, `node` | `filePath, nodePath` | `file_path` → `filePath`, `path` → `nodePath` |
| `update` | `filePath, nodePath, value` | Same JSON aliases |

For example, `node("config.json", "items.0")` is unchanged. Named input
`{file_path: "config.json", path: "items.0"}` normalizes to
`{filePath: "config.json", nodePath: "items.0"}`. Duplicate names with equal
values are accepted; different values are rejected before invocation. Other
unknown fields remain subject to each tool's schema. These aliases are deliberate
compatibility, not additional tool names. `eval`, `real`, `ls` and `difference`
are not tool names. GitHub fields such as `issue_number` retain the established
API contract; existing non-path names have not been changed cosmetically.

## History, context and tool effects

History is kept in memory by the adapter, and saved after each answer to
[go on with it later](runtime.md#going-on-with-a-conversation). `session.log` records conversation and
tool events, and `memento.log` stores distilled memory. Startup does not replay
those logs automatically; `/c` asks the agent to read the session log. `/reset`
clears conversation history and retains the current system prompt. The model's
`reset(user_message)` tool also queues a new user message and resets its tool
tracker. `/rewrite` replaces the last tracked complete turn and restores its
history if replacement fails; it does not undo filesystem, network or command
effects. `/connect`, `/models` and loading a favorite prepare a replacement adapter
before publishing it. They retain identities, rendering/immersion, tool policy,
catalog and execution permission. A creation, initialization or context-budget
failure leaves the previous adapter and conversation usable. No remote health
probe or provider metadata request is performed during initialization.
Credentials and generation availability are checked on the next model request.

Changing the model, the temperature or the provider preserves the conversation, including media and
turn identifiers. Another provider, or another endpoint of `/custom`, receives all of it with the next
message, in its own format. A notice says so with its approximate size, and `/reset` starts another
conversation before anything is sent. A successful switch clears the `/rewrite` target and
tool/repetition tracking. Reconfiguration requires an idle session (overlapping
operations are rejected). Reloading prompt/tools preserves history and updates the
pure-mode execution policy together; tools are loaded lazily when leaving pure
mode. Adapter initialization and prompt/tool reconfiguration are awaited.

`/trunc n` sets a common estimated budget across all eleven providers. The
allowance includes normalized serialized content, framing, the actual output
reserve and 500 protocol tokens. An image counts as 2,048 tokens, whatever its
size. These are heuristics, not tokenizer counts or guarantees of provider
acceptance. All `parts`, text and content blocks participate in the estimate;
final provider payloads are checked again, including formatting, system fields
and tool schemas.

What does not fit is left out of the request, but not of the conversation: with a
higher limit or with another model, it is sent again, and it is also
[saved](runtime.md#going-on-with-a-conversation) complete. This is the order, always from the oldest one:

1. The results of the tools of older turns are shortened.
2. Those turns are left out, each one complete. The model reads a note that says so, and that it can look for them in
   `session.log`, instead of guessing.
3. The results of the turn in progress are shortened, except the last one.
4. If the task has so many steps that not even so they fit, the first ones are left out. The model is told that it has
   already worked on it, so that it does not start again. A last result that takes more than half of the room is
   shortened before.
5. Only if that is not enough, the last result is shortened, then what the user wrote and then what the model answered.

What the model has not answered yet, such as the output of `!` or a note about
tools that were stopped, belongs to the turn of the next message. A shortened text
keeps its beginning and its end, with a `[Context truncated]` mark, and at least
128 characters. When something has to be left out, a quarter of the room for the
conversation is made free at once, so that the start of the next requests does not
change and the provider can read it from its cache. Groq, for example,
[does not count it](https://console.groq.com/docs/rate-limits) against its limits.

The final formatted request is shortened again when formatting adds overhead. This policy
also applies to imported history. System/developer instructions, media, tool
schemas and protocol structure are preserved. These mandatory fields and the
output/protocol reserve impose a soft minimum, so very small limits may be
exceeded. The final request check
reports the estimated total including reserves when this happens. The notices about
what is left out and about that minimum appear once per active turn and budget
setting, including retries. A local budget never raises `CONTEXT_BUDGET` or stops
the agent loop. Provider limits and transport errors still apply, and a failed
request leaves the conversation as it was. Already completed tool effects
persist. `max_tokens`, set with `/budget <n>`, must be a positive integer or `null`; any nonnegative integer local
budget is accepted, including values below the output reserve.

### When the conversation does not fit in the model

Without `/trunc`, each request carries the whole conversation until the provider rejects one for its length. Then
Paser Mini learns how much the model accepts, leaves out what does not fit in the order above, and sends the message
again. A notice says it the first time, and `/config` shows the limit. It is not saved: another model, or the next
session, starts without it. A lower limit of `/trunc` still applies.

- The new size comes from the numbers of the error, such as `Limit 8000, Requested 12203` in Groq. Without them, each
  request is a third shorter than the previous one. After five of them, or when the next one would not be shorter, the
  error is shown and the conversation stays as it was.
- A third of what a small model accepts is kept for its answer, instead of the usual 4096 tokens. A free plan of
  8,000 tokens per minute then leaves two thirds for the conversation, and not half.
- In the free plan of Gemini, the limit can be the tokens per minute, 250,000 in many models, instead of what the model
  accepts. A request that is larger would never work, so it is not repeated as it is.
- A rejection is recognized by the status 413, or by the words or the code of the error with 400 and 422. The ways of
  each provider are in `src/infrastructure/contextOverflow.js`. Some servers, such as Ollama, do not reject anything:
  they silently ignore the beginning, so set their context to a size that is enough.

### Room to think and answer

`/budget <n>` sets how many tokens the model has to think and answer, together, from the next request on. It is saved as
`max_tokens` and applies to every provider. `/budget 0` goes back to the limit of each model, and `/budget` alone or
`/config` shows the current one.

- `/think` chooses how much the model wants to think. A lower budget does not make it think less: if it runs out
  while thinking, there is no answer.
- `/trunc` includes the budget, so what one takes is not left for the conversation. With `/trunc 60000` and
  `/budget 15000`, about 44,500 tokens are left. A notice says how much is left when the budget takes more than a half.

Gemini counts thinking tokens against its output limit, so the limit follows
`thinking_level`, set with `/think <level>`: 17408 tokens for `minimal`, 20480 for
`low` and 32768 for `medium`, the default, and `high`. With `high`, some models
think until 96% of the limit even to choose a simple tool call. A configured
`max_tokens` replaces the automatic limit. The context reserve stays at 4096
unless `max_tokens` is set. A response cut at the limit is kept and reported with
the tokens used for thinking.

Other models follow `thinking_level` with the efforts they accept:

| Models | `minimal` | `low` | `medium` | `high` | Output limit |
| --- | --- | --- | --- | --- | --- |
| NVIDIA Nemotron 3.5 Super | `none` | `low` | `high` | `high` | 32768 |
| NVIDIA Nemotron 3 Ultra | does not think | `medium` | `medium` | `high` | 8192 |
| OpenRouter | `minimal` | `low` | `medium` | `high` | 8192 |
| GPT-OSS on Groq | `low` | `low` | `medium` | `high` | 4096 |
| Z.AI | `low` | `low` | `high` | `high` | 8192 |

Z.AI stays at `low` until a level is set. The limits include thoughts, and `max_tokens`
replaces them; OpenRouter keeps the 4096 context reserve, like Gemini. The other
compatible providers request 4096 tokens: some of them count the whole limit against the
quota, and some models have only 8000 tokens of context.

Every provider that uses the chat-completions protocol keeps a response cut at the limit
and reports it. If nothing was left for the answer, the error says so and the request is
not repeated.

### Tokens that the provider counts

`/usage` shows the tokens of the last turn and of the session, which adds up every provider. The input includes what
came from the cache of the provider, and the output includes the thoughts. A response that is empty, blocked or cut
also counts. If the provider says nothing, or the response is interrupted, the request is listed as `without data`
instead of guessing.

| Providers | How they count a streamed response |
| --- | --- |
| Gemini, Groq, Cerebras and OpenRouter | Always |
| HuggingFace, Cloudflare, ZenMux and custom endpoints | Only if the request has `stream_options.include_usage`. If a server rejects that field, the message is sent again without it, and it is not used in the rest of the session |
| NVIDIA | Not counted: its default model, among others, does not accept that field |

Cohere and Z.AI do not use streaming, and always count them. The numbers of `/config`, of `/trunc` and of the
`token` tool are still estimates of the conversation, which is sent complete with every request.

### Local budget

`0` disables the local budget; the UI says so without a percentage against an
invented model capacity. With a limit enabled, or [learned from the provider](#when-the-conversation-does-not-fit-in-the-model),
the UI includes the output and protocol reserve in its estimate. See the
[result/media contract](tool-results.md) for block preservation, adapter
projections and explicit unsupported-content responses.

| Operation | Observable effects |
| --- | --- |
| File, JSON, binary extraction, patch and Git restore tools | Modify project files; path policy applies, with protected metadata exclusions |
| `run` | Requires Linux/Bubblewrap/prlimit; fresh isolated process per call, writable project, read-only top-level protected metadata/runtime, no host network/environment; terminates namespace processes within 5 seconds; completed file effects persist. See the [execution policy](local-tools.md#run-execution-policy) for limits and project inode caveats |
| `execute`, inspector commands | Execute with user permissions; arbitrary code can access resources beyond convenience path helpers |
| `doc` | Writes generated HTML to the requested validated destination |
| `fetch`, `url`, `search` | Make network requests and may start renderers; results use the documented limits and cache policies. `url` converts up to 1 MB of a page, without counting scripts, styles and drawings, because `elinks` needs up to 250 times that memory |
| GitHub create/edit/close/post | Publish changes to the selected remote repository |
| `notify` | Plays a sound, and waits until it ends |
| `sleep` | Waits from 1 to 60 seconds, for example between two calls of a browser connected by MCP. It does not need `/execute`, and interrupting the turn ends it |
| `push` | Appends to memory and may update ranks of referenced entries |
| `/continue [n]` | Replaces the conversation with a saved one; the current one stays saved |
| `/s [file]` | Saves the last request payload, including conversation content, to JSON; defaults to `last_request.json` |
| `/reload` | Rebuild prompt/catalog from startup options and role/MCP files; preserve conversation; no JS module reload |

Only `/execute` controls the shell tool; it does not gate every tool that can
execute code or modify files. Completed effects persist when a turn fails or
is cancelled. Model requests share five total attempts and a ten-minute deadline
covering transport and waits; [submitting something else](runtime.md#writing-while-the-agent-works) cancels them for
every provider. See the
[request retry policy](runtime.md#request-retries-and-deadlines) for programmatic limits and remote generation effects.
EOF, `/exit` (and its aliases), SIGINT/SIGTERM, a terminal or an SSH connection that closes (SIGHUP), startup
failures and unhandled process errors use one idempotent application shutdown. EOF drains queued input
and the current turn before shutdown; `/exit` and termination signals cancel the
active turn and [stop its command](runtime.md#stopping-commands-and-tools). Shutdown closes readline and
MCP (including connections still being discovered), closes instantiated tool resources, deletes the
[results that were saved for the agent](tool-results.md#size-limit) and awaits the session log flush. Normal exits use status 0, handled termination signals 130
and fatal failures 1. Cleanup failure or timeout also uses 1.
The total cleanup deadline is 7.5 seconds; the last fifth is reserved for
log flushing if another resource stalls. The executable terminates after cleanup,
so a stalled resource cannot keep the CLI alive. A forced deadline or externally
sent SIGKILL cannot guarantee buffered writes complete. `run` also has its own
terminating OS deadline. User commands that intentionally launch independent
background services retain their external effects.

Each terminal UI owns its input. Importing application/domain modules does not
open a session file or install process exception/signal handlers. The executable
starts logging explicitly; programmatic callers can start the logger or let the
first accepted write open it, and await `shutdownStreams()` when done.

Providers using the OpenAI chat-completions protocol extend
`openAICompatibleAdapter.js`, which owns transport, retries and history; each
subclass declares its connection and overrides only its differences. Consecutive
messages of one role stay separate in the history and are joined in the request,
because some models only accept alternating roles. Gemini and
Cohere have their own protocols and mapping. Local default model choices live in
`providerDefaults.js`, are shared by the factory and adapters, and start the list offered
when a catalog is unavailable. A weekly job [compares them with public catalogs](development.md#default-models),
which does not prove that they answer.

## Generated files and quality configuration

`eslint.config.js` is the only lint configuration; `jsconfig.json` and the
reviewed type baseline provide incremental JS type control. Run
`npm run check` before integration. Its test runner uses a temporary project and
HOME; local credentials and state are excluded. No generated credentials or
logs are removed as part of maintenance.

Node keeps the compiled modules of Paser Mini in `~/.paser-mini/compile-cache/`, about 3 MB, so that the next
start is faster. It can be deleted at any time, and `NODE_DISABLE_COMPILE_CACHE=1` turns it off.
The [last conversations](runtime.md#going-on-with-a-conversation) of each project are in `~/.paser-mini/conversations/`.

`.gitignore` excludes `.paser-mini/` at any depth (including old state under
`src/core`), `.env` files except `.env.example`, default payload JSON,
`docs/api/`, heap snapshots and `node_modules/`. Custom output paths are the
caller's responsibility. `bin/paser-mini` is a tracked portable launcher;
the installer recreates the same wrapper and creates a local symlink outside
the checkout. Ignoring a path does not remove already tracked files or delete
existing logs. Keep session/memory logs unless deliberately managing that data.
