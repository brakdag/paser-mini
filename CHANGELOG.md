# Changelog

All notable changes to this project are documented in this file.
The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

Earlier work is recorded in `docs/work-history-*.md`.

## [Unreleased]

### Changed

- `/think` also works with Nemotron 3 Ultra on NVIDIA. With the default level, `medium`, it thinks less than before; `/think high` gives the previous behaviour.
- A spinner moves while the model, a tool or your own command works. The notice no longer mentions `Ctrl+C`: the keys are in [the documentation](docs/runtime.md#keys).
- Changing the provider with `/connect`, `/fav` or `/custom` keeps the conversation, for example when a free quota runs out. It used to start again. The new provider receives everything said so far, and a notice says so: use `/reset` before the next message to start without it.
- When a conversation does not fit in the model, the oldest part is left out and the message is sent again. It used to fail with every new message until you guessed a number for `/trunc`. It works with every provider that says that a request is too long, and also in `--pipeline` and `--github-mode`. A notice says it the first time, `/config` shows what the model accepts, and nothing is erased.
- In a model with little room, or in a free plan with few tokens per minute, the answer takes a third of it at most. It used to keep 4096 tokens, half of the free plan of Groq.
- `/trunc` no longer erases anything from the conversation: what does not fit is left out of each request, and a higher limit or another model receives it again. It starts with the results of the tools of older turns, which take most of the room, and leaves what you wrote for the end. In a very long task, the first steps are also left out. The model is told that something is missing, so that it looks for it instead of guessing.
- `Ctrl+C` stops the response or the command in progress, also your own `!`, and the conversation goes on. It used to close the application. With nothing in progress, press it twice to exit.
- `--help` lists the short names `-si`, `-isi`, `-fsi` and `-nsi` as aliases in the option descriptions; they work as before.
- Gemini: the default thinking level is now `medium` instead of a fixed `high`, which could think up to the output limit even for a simple tool call. `high` made fewer mistakes in a long calculation; use `/think high` for that kind of work.
- OpenRouter: the default output limit goes from 4096 to 8192 tokens, because thinking takes about half of it. Z.AI now honors `max_tokens`.
- `--pipeline` and `--github-mode` ignore project settings that are not approved, and stop if the project's own endpoint is one of them. Approve the project once in a terminal, or use the new `--trust-project` option.
- Only credentials are read from the project's `.env`, and commands no longer inherit them. Set proxies and other variables in the launch environment.
- `diff` no longer reports uncommitted changes inside submodules.
- Tools no longer open `.env` files, `.git/config` or `.paser-mini/config/`. Templates such as `.env.example` are still available. To share one of these files on purpose, type `! cat .env`.
- `fetch_headers` groups the headers by site, such as `{"https://example.com": {"Authorization": "..."}}`, with `*` for every site. Headers without a site are no longer sent, and the web tools explain how to correct them.
- The model receives up to 30,000 characters of each result: the beginning, the end and the path of the complete text, which it can search. It applies to every tool, to `!` and to `/ssh run`. A web page of 5 MB used to arrive whole and could make the turn fail. The terminal still shows the whole output of `!`.
- `--pipeline` and `--github-mode` stop a turn after 100 requests to the model or 10 failed calls in a row, because nobody can interrupt them. `--max-requests` changes the first limit, and also works in an interactive session.
- `read` can take only some lines, as in `read("src/main.js", 20, 40)`. Files of more than 30,000 characters come in parts that say how to go on, instead of failing beyond 100 KiB.
- `grep` answers with lines such as `src/main.js:20: text` instead of JSON, which took a quarter more and escaped the quotes.
- `index` and `load` return up to 128 KiB instead of 512.
- The system prompt is 17 % shorter, and says which arguments of each tool are optional. For MCP tools it also says what they accept, from the schema of the server.
- Paser Mini starts 40 % faster. Node keeps its compiled modules in `~/.paser-mini/compile-cache/`, about 3 MB that can be deleted at any time.
- A rejected tool call tells the model which one it was and how to write it. It used to say `repo: Required` without the name of the tool.
- The words after the options are the initial message, as in `paser-mini Explain this project`. They were ignored.
- A custom endpoint in this computer or in a private network no longer waits between requests. The common limit, 15 per minute, made each one wait four seconds. `/config` shows the limit in use instead of `N/A`.
- After a failed request, the advice depends on the reason: `/reset` if not even the shortest version of the conversation fits, the key, or `/models`. It used to be always to try again.
- An expected problem, such as a missing key, is explained on one line, without the place in the code and without repeating it.
- `post` uses the repository of the project if none is given, like the other GitHub tools. `list`, `diff`, `structure` and `node` can also be called without the argument that has an obvious value.
- `/help`, `/tools`, `/sp`, `/clear`, `/think` and `/rpm` no longer interrupt the agent, like `/config`.
- The standard input of commands is empty. The ones that read it used to wait until their time ran out.
- Pasted text waits until you press Enter. Several lines are shown as `[Pasted #1: 12 lines]` and never run as commands.
- The commands of the agent no longer receive the credentials that Paser Mini uses, including `GITHUB_TOKEN`. For the GitHub CLI, use its own login or `GH_TOKEN`.

### Added

- The model can wait with `sleep(ms)`, from 1 to 60 seconds, for example while a page of the browser loads a video. It does not need `/execute`, and `Ctrl+C` or a message ends the wait.
- `/pause` stops the agent until you write again, for example to do something yourself in the browser that it is using. `/resume` asks it to go on, looking at the current state first.
- Gemini shows the response while it arrives, like the other providers. It used to appear at the end, all at once.
- `/execute ask` shows each command of the agent before it runs, and waits for you. `y` allows it, `a` allows all of them until you exit, and Enter refuses it. If you write something else, the model receives it as the reason. Until now it was all or nothing.
- The model follows the `AGENTS.md` of the project, the file with instructions that many agents share. Paser Mini asks the first time and whenever it changes. The prompt has its first 10,000 characters, and the model can read the rest. `--pipeline` and `--github-mode` only use it if you have approved it, or with `--trust-project`.
- `--continue`, or `-c`, goes on with the last conversation of the project, and `/continue` with one of the last ten. The model receives all of it again, with the results of its tools, also if the process died in the middle of a task. Conversations are saved in `~/.paser-mini/conversations/`, and only your user can read them. If one of your shortcuts is called `/continue`, give it another name.
- `/think [minimal|low|medium|high]` shows or sets how much the model thinks in Gemini, OpenRouter, Z.AI, GPT-OSS on Groq and NVIDIA Nemotron 3.5 Super. In Gemini the output limit follows the level automatically.

- `/budget <n>` sets how many tokens the model has to think and answer, `/budget 0` goes back to the limit of each model, and `/config` shows it. `/budget` and `/trunc` say how much is left for the conversation when the answer takes more than a half.
- `/config` shows the level of `/think`.
- The model is asked to say in one sentence what it found and what it does next, before it uses its tools. `session.log` keeps it as `* thought:`, which helps to recover the context. The terminal no longer shows what the model says around its calls, except while it arrives.
- `/usage` shows the tokens of the last turn and of the session, as the provider counts them: input, cache, output and thinking.
- The terminal says what it is waiting for: the model, the tool that runs, your own `!` or the list of `/models`. Nothing was shown until it ended.
- `--version`, or `-v`.
- `--github-mode` tells the model that it works alone on an issue and that its last message is published by itself, and asks for a short plan before it changes files. That text existed, but the model never received it.
- `npm run evaluate` measures how many of 14 small tasks a real model completes, with its requests, tokens and time.
- `npm run check:models` looks for the default models in public catalogs, and GitHub runs it every week. A retired model is noticed before the first message of somebody fails. With `-- --live`, it asks the default model of each provider that has a key.

### Removed

- GNU grep is no longer needed.
- The `ora` package, for a progress icon that was never shown.
- The saved copy of the system prompt, in `.paser-mini/cache/`, which took as long to read as building the prompt. After updating Paser Mini, the model could still receive the old one. That folder can be deleted. `/cache` still works, as another name for `/reload`.
- The `snapshot` tool, because a heap snapshot contains every API key in memory.
- Five tools that added nothing: `reloadTools`, which left `token`, `reset` and `nickname` failing until the next start; `reloadSchemas`, which changed nothing; `metrics`, about the memory of Paser Mini; `validate`, for a JSON text that the model had to write again; and `arrange`, whose answer `structure` also gives.

### Fixed

- What you type while a response arrives has its own row, below it. It used to be written in the middle of the response, and a row was left when you pressed Enter. The output of `!`, the menus and the panels also start on their own row.
- Gemini: a conversation with more tokens than the free plan gives in a minute goes on without its oldest part. It used to wait and fail five times with each message.
- `/fav` works if `favorites` is not a list in the settings, and `/mcp`, if `mcp.json` only has `null`, instead of failing.
- `/help`, `/config` and the menus fit in the terminal. In one of 80 columns, the borders of `/help` were broken and there was an empty row after each command.
- After `Ctrl+Z` during a response and `fg`, the response starts again below what the shell wrote. It used to go on in the middle, and then erase rows of the shell.
- Gemini: tool calls written with the schwa protocol that the API rejects as `MALFORMED_FUNCTION_CALL` are recovered and executed instead of being lost.
- An empty model response no longer discards the user message or the tool results. The same message is sent again up to two times; only a confirmed safety block discards it.
- Gemini: long responses are no longer cut. Thinking counts against the output limit, and the fixed 4096 tokens left almost no room for the answer. A cut response is now reported.
- NVIDIA Nemotron 3.5 Super has room to think and answer: its output limit goes from 4096 to 32768 tokens.
- Groq, Cerebras, HuggingFace, ZenMux, Cloudflare and custom endpoints no longer discard a streamed response that was cut at the output limit, or whose stream closes without `[DONE]`.
- `grep` finds text with special characters such as `items[0]`, alternatives such as `one|two`, and regular expressions. All of them used to answer that there was nothing. It also covers folders called `log` and files that are not UTF-8.
- `glob` understands `{js,ts}`, and `src/*.js` no longer includes subfolders.
- `grep` and `glob` follow `.gitignore`. An empty answer says what was not searched, and a path given on purpose is always searched.
- The terminal shows code and commands exactly as they were written. It used to remove asterisks and backticks, erase words such as `[file]` and draw a table from any lines that start with `|`. Only the replies of the model are formatted now, not the output of `!` and `/tool` or what you type.
- Tables line up with emojis and wide characters, accept `\|` inside a cell and fit in the terminal.
- The default models of Cerebras, Cloudflare, HuggingFace and OpenRouter had been retired. They are now `gpt-oss-120b`, `@cf/google/gemma-4-26b-a4b-it`, `google/gemma-4-31B-it` and `google/gemma-4-31b-it:free`. A model saved in the configuration does not change; use `/models` to choose another.
- The models offered when a catalog is unavailable are current again. In OpenRouter all of them are free, like the rest of its list.
- Pasting several lines sends one message. Each line used to interrupt the previous one, and only the last one reached the model.
- With `/trunc`, an image counts for what it costs to the model. It counted for the size of its file, and a photograph could leave out almost everything else.
- Cerebras, Cloudflare and some servers of HuggingFace: a rejected request says why. It used to say only `Request failed with status code 400`.
- A message sent while the model answers cancels that request at once. It used to wait for the complete response, which was never shown.
- `/exit` and a new message stop the command in progress, with every process that it started. `/exit` used to wait for it up to a minute.
- A command that exceeds 60 seconds no longer leaves processes running.
- Closing the terminal, or losing an SSH connection, ends Paser Mini in order, like `/exit`. The results that were saved for the model used to stay in the project, and an issue in `--github-mode` kept its label, so nobody took it again.
- Results are not repeated to the model. The output of a failed command was sent two or three times, and the result of `run` and of many MCP tools, twice.
- `issues` sends what matters of each issue, a quarter of the text. Each one used to arrive after a notice that said that it could not be shown.
- `run` no longer fails when the result is a `BigInt`.
- `update` with `undefined` as the value is refused. It deleted the node without saying so.
- `update` only changes the value that it receives. It used to write the whole file again, with two spaces and without the final line.
- `tree` gives names with accents as they are, so the other tools find the files.
- `search` no longer fails if the results mention the word "captcha".
- What the model writes between its calls, or after them, is shown.
- A nickname such as `assistant` or `user` no longer changes who wrote each message for the model.
- `/connect` with something that is not a provider, such as `/connect .`, no longer connects to the first one that has something in common.
- `/mcp` in a project without servers says so, instead of showing an error.
- The terminal says which MCP server it is connecting, and why one cannot be used. With one that did not answer, Paser Mini showed nothing for a minute when it started, and a missing server was only noticed in the log.
- `/mcp` shows the servers that are not connected as `[NOT CONNECTED]`, with the reason, instead of `[ON]`, and `/mcp on <n>` tries again with them.
- `/models` waits up to 15 seconds for a catalog. With some providers it could wait ten minutes, or forever.
- With Gemini and Cohere, `/models` says when the list is not the one of the provider, for example without a key.
- `url` no longer takes up to 890 MB of memory with a page of 5 MB. Beyond 1 MB, it removes what the page does not show and reads its beginning.
- Downloads, MCP tools and the code of `run` also stop when you interrupt the agent.
- An interrupted message stays in the history, also after changing the model, and `/rewrite` can replace it.
- `Ctrl+Z` followed by `fg` no longer ends the session.
- Paser Mini opens in a folder that cannot be written, such as `/etc`, without a log. It used to end with an error.
- What you were typing when a response arrives is shown again next to the prompt.
- Interrupting a turn no longer loses the results of the tools that already ran: the model receives them with the next message, along with the calls that did not run.
- `--github-mode` and `--pipeline` do not offer the `reset` tool, which erased the issue or the document before failing.
- `/trunc` no longer leaves half an emoji where it shortens a text, which is not valid.
- `/trunc` no longer removes what you have just obtained with `!`, `/tool` or `/ssh` before older messages. The model was asked to explain a result that it had not received.
- Gemini: a request waits what the provider asks for when the limit is per minute. If the daily quota is used up, it fails at once and says when it resets, instead of trying five times.
- Gemini: a message or a response blocked for its content gives the reason, such as `PROHIBITED_CONTENT`, and is not sent again unchanged.
- If a request fails after the agent used tools, the model still learns what they did, so it does not repeat a change or a published comment. The same happens after a safety block. `/rewrite` can replace that turn.
- `replace`, `sed` and `update` refuse files that are not UTF-8 instead of damaging their accented letters. `read` shows them with a warning.
- Consecutive messages of one role, such as the output of `!` and the question about it, are joined in the request, because some models reject them.
- `restore` keeps the file when Git cannot read the contents to restore. Git deletes it before finding out.
- Git errors give the reason without the help text of the command.
- NVIDIA, OpenRouter and the other compatible providers report a response cut at the output limit. If the model spent the whole limit thinking, the error explains it and the same request is no longer repeated.

### Security

- Opening a project no longer runs its MCP servers, sends credentials to its endpoint, enables shell access or uses its role and `.env` without asking. Each thing is approved once, and asked again only if it changes.
- Logs and settings are no longer written through links that lead out of the project.
- The agent can no longer read or change files with credentials through its tools, or obtain the API keys of the environment with a command such as `env`.
- The headers configured for a site, which may include a token, are no longer sent to every page that the agent opens, nor to another site after a redirect.
- `.claude`, `.cursor` and `.gemini` are now protected from changes, because their settings can run commands.
- The Git tools no longer run commands defined by the repository, such as `core.fsmonitor`, hooks, external diff programs and filters. Filters in your own Git configuration still work.
- `diff` and `restore` no longer read or write files outside the project when a prepared repository points to them.
- `session.log`, which has your conversations, can only be read by your user, and starts again when it reaches 5 MB.
- `tree`, `diff` and `restore` refuse a `.git` that leads to the repository of another folder, such as a private one. Linked worktrees and submodules still work.
- Text from models, tools and files can no longer send control sequences to the terminal, which could write to the clipboard, change the title or erase the screen.
- Pasting text no longer runs the commands it contains. A line that started with `!` ran in your shell at once, without pressing Enter.
- `/execute` with an unknown argument, such as a typing mistake, shows its usage instead of enabling shell access.
- A project can no longer replace the system prompt with a prepared `.paser-mini/cache/startup.json`.

## [4.0.0] - 2026-12-23

This major version drops Node.js 24.

### Added

- `! <command>` runs your own shell command and shares its output with the AI. `/run` remains as an alias.
- Missing provider credentials are reported before any request is sent, naming the environment variable to set.
- `glob` and `grep` tell the model when their results are truncated.

### Changed

- The default Groq model is now `openai/gpt-oss-20b`, with `openai/gpt-oss-120b` as fallback.
- `/connect` keeps the current provider when the requested one has no credentials.
- OpenRouter notes that its catalog lists only free models.
- Starting the application applies the display mode without writing the configuration; only changes made by the user are saved.

### Removed

- Node.js 24 support. Node.js 26 is required.
- Unused helpers and the Cerebras metadata request sent at startup.
- The fixed location from the session log header.
- The copy of the ISO 9001 standard under `docs/library/`, which is copyrighted.

### Fixed

- Messages such as `constructor` or `__proto__` are sent to the model instead of being taken for commands.
- The retired Groq default model has been replaced.
- Closing the terminal no longer leaves a process running at full CPU: a closed error output is ignored instead of being reported to itself.

### Security

- Fixed a leak of the Gemini API key: it is now sent in the `x-goog-api-key` header.
- Fatal error reports no longer include request data.
- Updated transitive `semver` copies to resolve advisory GHSA-rfgr-cjwv-66j6.

[Unreleased]: https://github.com/brakdag/paser-mini/compare/v4.0.0...HEAD
[4.0.0]: https://github.com/brakdag/paser-mini/releases/tag/v4.0.0
