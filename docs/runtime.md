# Runtime reference

Configuration persistence, diagnostics, MCP connections and request limits. For
installation, credentials and configuration scopes, see the [operating reference](operations.md).

## Session history and diagnostics

`.paser-mini/log/session.log` keeps the conversation and model tool events for context recovery. What the model says around its tool calls appears there as `* thought:`, and not in the terminal; its internal reasoning is not kept. Only your user can read it. When it reaches 5 MB, the next start begins another one and keeps the previous one as `session.log.1`. In a folder that cannot be written, the session goes on without a log, and says so when it starts.

The technical file `.paser-mini/log/paser_mini.log` is **disabled by default**. Existing technical logs are left untouched in normal use. Enable diagnostics explicitly when investigating a problem:

```bash
PASER_MINI_LOG_LEVEL=debug paser_mini
```

Available levels: `off` (default), `error`, `warn`, `info`, `debug`. Unknown values disable diagnostics. Set the variable in the launch environment. Diagnostics retain at most three files of 1 MiB each (`paser_mini.log`, `.1`, `.2`), with entries capped at 16 KiB. Enabling diagnostics discards oversized legacy technical logs. Full request payload dumps have been removed from Cohere, OpenRouter and ZenMux.

Technical writes are synchronous and bounded, with no pending write queue. Concurrent instances skip diagnostic entries while another writer holds `.paser-mini/log/paser_mini.log.lock`. If a process is forcibly killed while holding that lock, remove the leftover lock only after stopping all Paser Mini instances in that project. Technical I/O failures disable diagnostics for that process and print one warning; session logging continues independently.

To reclaim space from old diagnostics, stop Paser Mini and delete only `paser_mini.log`, `paser_mini.log.1` and `paser_mini.log.2` inside `.paser-mini/log/`. Keep `session.log` and `memento.log` for context and memory.

Memory writes to `memento.log` are serialized per log directory within one process,
including separate manager instances and directory symlinks. Concurrent calls keep
their entry IDs and reference ranks in order. A failed operation rejects its caller
and allows subsequent calls to proceed. This is not a cross-process lock: run only
one Paser Mini process per project when storing memories. Writes are not transactional
across disk failures; a failed append can leave reference ranks already updated.

## Going on with a conversation

`paser-mini --continue` opens the last conversation of the project where it was: the model receives all of it again,
with the results of its tools, and the terminal shows how it ended. The words after the option are the first message,
as in `paser-mini --continue Now add the tests`. In a session, `/continue` shows the other conversations of the
project and goes on with the one that you choose.

- The provider, the model and the system prompt are the current ones, whatever the conversation used before.
- The model learns that the conversation was closed, so that it reads the files again before it changes them.
- It is saved after each answer of the model. If the process dies in the middle of a task, only the results of the last
  tools are lost, and the model is told which ones.
- `/reset` starts another conversation, and the previous one stays saved. So does the one in progress after `/continue`.
- `--pipeline` and `--github-mode` do not save theirs.

They are in `~/.paser-mini/conversations/`, in a folder for each project, because a repository could bring one of its
own. Each project keeps its last ten, and they can be deleted at any time. They contain everything that the model
received, such as the contents of files, so only your user can read them, and the tools of the agent cannot open them.

## Configuration persistence

Global settings live in `~/.paser-mini/config.json`; project settings live in
`.paser-mini/config/config.json`. Missing files start with empty settings. Invalid
JSON, a root other than an object, or a read error stops startup with the file path;
the existing file is preserved for repair.

Saving writes and synchronizes a unique temporary file in the destination directory
before replacing the JSON with an atomic rename. A failed write leaves the previous
file and the manager's saved values intact, and removes the temporary file when
cleanup succeeds. New files use permissions `0600`; replacements preserve existing
permission bits and follow existing file symlinks. Constructing `ConfigManager`
only reads; it does not create directories or migrate settings. CLI startup
explicitly calls `migrateGlobalKeys()` to move legacy global keys out of project
configuration. Embedded callers can invoke that method when appropriate; legacy
values remain readable without migration, with global settings taking precedence.
The global copy is saved before removing local keys, so an interrupted migration
can resume on the next startup. Repeating a completed migration does not write files.

Each file is replaced independently. This does not coordinate concurrent writers or
provide a transaction across both files or a durability guarantee after power loss.
A forcibly terminated process may leave a `.paser-config-*.tmp` file beside the
configuration; with Paser Mini stopped, such leftover temporary files can be removed.

## MCP server environment

Local stdio servers in `.paser-mini/config/mcp.json` can define an `env` object:

```json
{
  "mcpServers": {
    "local": {
      "command": "my-mcp-server",
      "env": { "API_KEY": "${MY_MCP_API_KEY}", "MODE": "local" }
    }
  }
}
```

Each server needs your [approval](operations.md#project-trust) before it is started for the first time.
Values such as `${MY_MCP_API_KEY}` resolve from the Paser Mini process environment, or from the
project's `.env` once the server is approved.
The MCP SDK adds its default inherited variables (including `PATH`); explicit
`env` entries override those defaults for the child process only. Omitting `env`
keeps the SDK defaults. Unset references remain literal and emit a diagnostic
warning when warning logs are enabled. HTTP servers use `headers` instead.

MCP connections are reconciled whenever the system prompt is built or rebuilt.
Disabling or removing a server (including removing `mcp.json`) retires its tools;
changing its resolved connection settings reconnects it. Invalid configuration
keeps existing connections and logs a diagnostic. Failed connection or discovery
attempts close the client and can be retried on the next prompt rebuild. There is
no background reconnection loop. An unexpected connection close immediately
retires its executable tools; the prompt catalog refreshes on its next rebuild.

Servers connect one after another, and each one has 60 seconds to answer. The terminal says which one it is
connecting. If one cannot be used, it says why, and the session goes on without it. `/mcp` shows it as
`[NOT CONNECTED]`, and `/reload` or `/mcp on <n>` try again. During these two commands, `Ctrl+C` goes on without
the servers that have not answered; when Paser Mini starts, it exits. What you type while it starts waits for the
conversation.

Names exposed to the model use `mcp_<server>_<tool>`, replacing characters outside
`A-Z`, `a-z`, `0-9` and `_` with `_`. The original remote tool name is used for
requests. Colliding normalized server names, duplicate tool names and collisions
across server/tool boundaries reject the new connection without overwriting an
active one. Servers are initialized in configuration order. Discovery publishes
all tools together; disconnect and shutdown remove only that connection's tools
and invalidate previously copied functions. MCP lifecycle operations are
serialized to prevent duplicate connections and late discovery after disconnect.
See the [operating reference](operations.md#history-context-and-tool-effects) for
the application-wide shutdown deadline and resource cleanup.

Tool results preserve ordered content blocks and remote error status through the
engine, terminal and adapters. Image transmission is implemented for Gemini and
OpenRouter; other adapters explain unsupported media and retain originals in
in-memory history. See [tool results and media](tool-results.md) for the
contract, resource handling and Fountain/QR behavior.

## Command Line Arguments
| Argument | Short | Description |
| :--- | :--- | :--- |
| `--message` | `-m` | Initial message to send. The words after the options are the same: `paser-mini Explain this project` |
| `--continue` | `-c` | [Go on](#going-on-with-a-conversation) with the last conversation of the project |
| `--version` | `-v` | Show the version |
| `--system-instruction` | `-si` | Provide custom system instructions |
| `--inject-system-instruction` | `-isi` | Inject instruction at the start of system prompt |
| `--file-system-instruction` | `-fsi` | Path to file for system instruction injection |
| `--no-system-instruction` | `-nsi` | Pure chat: no system prompt, tools or MCP startup |
| `--github-mode` | | Run in GitHub mode (process issues with #ai-assistance) |
| `--max-requests` | | Stop a turn after this many requests to the model: 100 with `--pipeline` and `--github-mode`, no limit otherwise |
| `--trust-project` | | Use everything that [needs approval](operations.md#project-trust) in the project, only in this run |

An expected problem, such as a missing key, is explained on one line. The place in the code is only shown for a
defect, or with [diagnostics](#session-history-and-diagnostics) on.

`--no-system-instruction` skips prompt injections and MCP initialization. Tool
syntax in replies is displayed as text. An explicitly empty custom prompt
(`--system-instruction ""`) keeps tools enabled. If both positive and negative
system instruction flags are present, the last one wins.

Use `/rewrite <message>` (or `/r <message>`) to replace the latest turn, including
its tool exchanges. It works while the agent is still answering, so a message with a
mistake can be corrected at once. If the replacement fails, the previous conversation
history is restored. Rewriting changes conversation
history; it does not undo file changes, commands or other tool side effects.
Imported, reset or manually changed history requires a new completed turn before
rewriting is available.

## GitHub batch mode

`--github-mode` takes one snapshot of open issues containing `#ai-assistance`,
processes each eligible issue through one complete agent turn, and exits. It uses
`GITHUB_TOKEN` and the repository's Git remote. Pull requests and issues already
labeled `paser-processing` are skipped. Only issues and comments whose GitHub
`author_association` is `OWNER`, `MEMBER` or `COLLABORATOR` are used. Shell access
stays disabled in this mode, even if `execute_enabled` is saved. Issues and comments
are paginated.

The system prompt tells the model that it works alone and that its last message is published by
itself, and asks for a short plan, as a comment, before it changes files. `--system-instruction`
replaces that text too.

Sessions use the configured provider, model, temperature and identities; without
`model_name`, the selected provider's bundled default is used. Tool contexts are
initialized as in terminal mode. `--no-system-instruction` also disables tools
in GitHub mode. No terminal input is requested, so add `--trust-project` if the repository
defines MCP servers, an endpoint or a role that the run needs.

Comments finish publishing before the processing label is removed. Success adds
a completion receipt based on the issue title/body and comments from accounts
other than the authenticated bot. Unchanged completed inputs are skipped on
later runs; edits or new comments allow another turn. Use a dedicated bot account
so human discussion is included. Failures receive an error comment when possible,
release the label and cause a nonzero exit after the remaining issues are tried.

Receipts prevent repeat processing after completed publications. They do not make
tool effects transactional: a failed publication or interrupted run can leave
partial work that is retried. Processing labels are advisory, so run one worker
per repository. API requests have a 30-second timeout; list traversal fails
explicitly after 1,000 pages rather than silently dropping further results.

## Writing while the agent works

Whatever you submit interrupts the turn at once. With any provider, the pending request is
cancelled, including rate-limit and retry waits; the provider may still count what it had
generated. The tool in progress [is stopped](#stopping-commands-and-tools) and no other starts.
Only `/help`, `/config`, `/usage`, `/tools`, `/sp`, `/clear`, `/think`, `/budget` and `/rpm` run without interrupting.

The interrupted message stays in the history, so the next one can complete or correct it. To
withdraw it, use `/rewrite`. See [what happens with tool results](#unlimited-turns-and-interruption).

Several pasted lines are one message. The line shows `[Pasted #1: 12 lines]` instead of the text:
you can write before and after it, and nothing is sent until you press Enter. The pasted lines
never run as a command, but they can complete one that you type, such as `/rewrite` or `!`. This
needs a terminal with bracketed paste, which most have. In the others each line is submitted on
its own, so check for lines that start with `!` or `/`; the model receives all the messages with
the last one.

## Keys

| Key | What it does |
| --- | --- |
| `Enter` | Sends the line, also [while the agent works](#writing-while-the-agent-works) |
| `Ctrl+C` | [Stops](#stopping-with-ctrlc) the agent or a command. With nothing in progress, press it twice to exit |
| `Ctrl+D` | Exits, if the line is empty and nothing is in progress |
| `Ctrl+Z` | Suspends Paser Mini and goes back to the shell. `fg` returns to it |
| `Ctrl+]` | Disconnects `/ssh` and returns to the chat |
| `↑` / `↓` | Go through the lines that you sent before |
| `Ctrl+A` / `Ctrl+E` | Go to the beginning or the end of the line |
| `Ctrl+W` | Erases the word before the cursor |
| `Ctrl+U` / `Ctrl+K` | Erase from the cursor to the beginning or the end of the line |

## Stopping with Ctrl+C

`Ctrl+C` stops the message or command in progress, also your own `!`, and the conversation goes on. As when you
[write while the agent works](#writing-while-the-agent-works), the model keeps your message and learns what was
done until then. What you were typing stays in the line.

If something takes long to stop, a notice says so, and another `Ctrl+C` exits. With nothing in progress, the first
one only warns you, because a response may have ended just before, and the second one exits. Any other key withdraws
the warning.

It exits at once in `--pipeline` and `--github-mode`, and before the conversation starts. During `/ssh`, it goes to
the [remote terminal](local-tools.md#local-tool-call-contract).

## Pausing the agent

Any message gives the turn back to the model, even one that asks it to stop. `/pause` stops the agent, as `Ctrl+C`
does, and nothing is sent until you write again. Meanwhile you can use the browser or change a file yourself.

`/resume` asks the model to go on, and to look at the current state first, because you may have changed it. To tell
it what you did or what to do now, write a message instead.

What was running [is stopped](#stopping-commands-and-tools), not suspended: the model decides whether to repeat it.
To go on with a conversation after closing, use [`/continue`](#going-on-with-a-conversation).

## Stopping commands and tools

Interrupting a turn stops its command, download, MCP tool or `run` code. The model receives what a
command had printed until then. Operations on files and Git, and writes in GitHub, are completed,
because half of one would be worse. If something has not stopped after three seconds, the turn
goes on without it, and the model is told that it may still finish.

A command is stopped together with every process that it started, also in the background or in
another session. They receive `SIGTERM` and, if they are still running two seconds later,
`SIGKILL`. The same happens to a command that reaches its 60 seconds. Processes of another user,
such as those started with `sudo`, cannot be stopped. A command that ends by itself leaves its
background processes running, provided that they do not keep its output:
`npm run dev > dev.log 2>&1 &`.

`Ctrl+C` and exiting also stop your own `!` command, with the same rules. A message does not stop it: it
waits until the command ends.

Commands have an empty standard input, but they keep the terminal, where `sudo` can ask for your
password. The variable `PASER_MINI_COMMAND` identifies their processes, which are found in `/proc`.

## Switching models

Use `/models` to list the models of the active provider. If a request is pending, it is cancelled.
Select one with `/models <index>`, or switch directly with
`/models models/<model-name> [temperature]`. Switching by name does not require
fetching the model list. The conversation history remains available, including the message of
a cancelled request: ask the new model to go on, or send another message.

Gemini restores the history from before a failed send. If it blocks a message or a response for its content,
the error gives its reason, such as `PROHIBITED_CONTENT` or `RECITATION`, and the model is asked once to
rephrase. An empty response for any other reason sends the same message again, up to two times. A failed
rephrase is propagated without further recovery. Transport errors retain their original
cause, HTTP response and error code; interruptions propagate without rephrasing.

## Request retries and deadlines

`RetryHandler` is the only transport retry layer for all eleven providers;
`ApiCommunicator` sends once and Z.AI no longer installs Axios retry interceptors.
Each `sendMessage` permits **five total transport attempts** and **ten minutes
total**, including rate limiting, requests and backoff. The monotonic budget is
created before preparing the request and never resets between attempts. The
existing per-transport timeout may end an individual attempt sooner. Programmatic
callers can set `adapter.retryHandler.maxRetries` (total attempts), `maxDelay`
(local backoff cap) and `maxElapsedMs` before sending; time must be a positive
integer within Node's timer range. These are not CLI/config-file options.

Retryable failures are HTTP 429/500/502/503/504, recognized connection errors and
provider-specific degraded/empty-response policies. Other HTTP statuses and
cancellation are terminal, even when their text matches a recoverable error. A request that is
[too long for the model](operations.md#when-the-conversation-does-not-fit-in-the-model) is sent again without a part of
the conversation, within the same ten minutes.
Backoff starts at two seconds and doubles to a five-minute cap. `Retry-After`
accepts seconds or an HTTP date and is a minimum delay, even beyond that cap. So is the wait that Gemini gives in
the body of the error. If its daily quota is used up, the request fails at once and says when the quota
resets, because Gemini suggests waiting a few seconds even then.
If the required delay cannot fit in the remaining budget, the request fails
with `TimeoutError` immediately, without retrying early or waiting uselessly.
No retry is announced or delayed after the final attempt.

Cancellation and expiry reach Axios, rate limiting and
backoff. Failed/cancelled requests restore the prior history, including messages
removed by context preparation; late responses are discarded before committing
history. If the user cancelled the request, the turn then adds the message that was not answered. A custom transport that ignores `AbortSignal` must settle before the
adapter is released, so it cannot later overwrite a new request's history.
Production transports use Axios cancellation. Timers are cleared after settlement.

The retry policy explicitly allows repeating model-generation POST requests:
a connection failure can leave a generation running remotely, and retrying may
create another billable generation. Local tool execution is outside this layer
and is never replayed by transport retries. Model/domain recovery remains a
separate model exchange with its own transport retry budget.

## Unlimited turns and interruption

Normal sessions have no automatic limit on tool calls, model exchanges,
elapsed turn duration, consecutive tool errors, or repeated calls and responses.
Tool and argument errors are returned to the model so it can continue.
The agent continues until it produces a response without tool calls or the user
interrupts it. Every new user turn starts with fresh counters. Disabled repetition
detectors do not retain attempt maps, result fingerprints or prose buffers.

A turn also stops when you [submit something else](#writing-while-the-agent-works).
Each model request has the separate [transport deadline](#request-retries-and-deadlines);
`run` has its own [OS termination policy](local-tools.md#run-execution-policy). Completed tool effects are not rolled
back when a turn stops. If the user interrupts, a request fails or a limit is reached before the model
receives the results of its tools, the history keeps a note with what each one returned and the calls
that did not run. Send another message to go on: the model will not repeat what is done.
The note holds about 20,000 characters: longer results are shortened and media is only named.
When the results themselves may be the problem, the note only has the status of each call, because their
content would make every later request fail. That is the case of the HTTP statuses 400, 403, 413 and 422, of a
safety block and of repeated empty responses. If they are only too long, the model receives them shortened and the turn
goes on.
Programmatic callers can explicitly opt into finite limits
using positive integers as the final `TurnProcessor` constructor argument;
`Infinity` disables each limit. Interactive sessions do not enable these limits, unless you start them with
`--max-requests`.

In `--pipeline` and `--github-mode` nobody can interrupt a model that repeats itself. A turn stops there after
100 requests to the model or 10 failed calls in a row, and says why. `--max-requests` changes the first limit.
The `reset` tool is not offered in them, because it would erase the only message.
