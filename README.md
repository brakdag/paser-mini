# Paser Mini

[Project website](https://brakdag.github.io/paser-mini/)

<div align="center">
  <img src="docs/assets/mascot.png" alt="Paser Mini Mascot" width="200"/>
</div>

Paser Mini is a terminal AI agent for Debian/Linux. It uses the ReAct
(Reasoning and Acting) loop to work with local files, tools and MCP servers,
with Gemini and other model providers. Its focus is efficient token use and
a minimal terminal interface with Markdown.

## Quick start

Requires Node **26.x** and npm. Git is needed for the Git tools;
additional tool dependencies are listed in the
[operating reference](docs/operations.md#executables-and-credentials).

```bash
git clone https://github.com/brakdag/paser-mini.git
cd paser-mini
npm ci --ignore-scripts
export GOOGLE_API_KEY="your_google_api_key_here"
npm start
```

To use another provider, see [credentials](docs/operations.md#executables-and-credentials).
Run `bash install.sh` from the clone to install the `paser-mini` launcher in
`~/.local/bin` (add it to PATH). Then run `paser-mini` from the project you want
the agent to access. The `paser_mini` npm command remains available as an alias.

> **Note:** `/ssh` uses `node-pty`, which has no prebuilt Linux binary and is not
> compiled by `npm ci --ignore-scripts`. To use `/ssh`, run `npm rebuild node-pty`
> once after installing (requires Python, `make` and a C++ compiler). Without it,
> `tests/sshSession.test.js` fails. The CI workflow runs this step.

## Usage

```bash
paser-mini "Explain this project"
paser-mini --continue  # Go on with the last conversation of this project
paser-mini --no-system-instruction  # Pure chat
```

You can write while the agent works: the new message interrupts it, stops its command, and the model
receives both messages. Several pasted lines are one message, sent when you press Enter.
See [writing while the agent works](docs/runtime.md#writing-while-the-agent-works).

[`Ctrl+C`](docs/runtime.md#stopping-with-ctrlc) stops the agent or a command, and the conversation goes on. With
nothing in progress, press it twice to exit. See [all the keys](docs/runtime.md#keys).

If a project brings its own [instructions for agents](docs/operations.md#project-instructions) in `AGENTS.md`, MCP
servers, endpoint, shell access, role or `.env` credentials, Paser Mini asks before using them.
See [project trust](docs/operations.md#project-trust).

| Command | Purpose |
| --- | --- |
| `/models` | List models |
| `/models <index>` | Select a listed model |
| `/connect [provider]` | Go on with another provider, for example when a free quota runs out |
| `/continue` | Go on with [one of the last conversations](docs/runtime.md#going-on-with-a-conversation) of the project |
| `/rewrite <message>` | Replace the latest turn, even while it is being answered; tool effects persist |
| `/pause` / `/resume` | [Stop the agent](docs/runtime.md#pausing-the-agent) to do something yourself, and let it go on |
| `/reload` | Rebuild the prompt and tool catalog, including MCP configuration |
| `/usage` | Tokens of the last turn and of the session, as the provider counts them |
| `/execute [on\|ask\|off]` | Let the agent run commands: always, [asking you each time](docs/local-tools.md#local-tool-call-contract), or never |
| `! <command>` | Run your own shell command and share output with the AI for guidance; always available (alias: `/run`) |
| `/ssh connect [user@]host` | Open a persistent remote terminal using SSH (also accepts SSH config aliases) |
| `/ssh run <command>` | Run in the remote shell, preserve directory and variables, and share results with the AI |
| `/ssh status` / `/ssh disconnect` | Inspect or close the remote session; `Ctrl+]` disconnects during interaction |
| `/tool <call>` | Invoke a tool and add its call and result to AI context |
| `/exit` | End the session |

See [CLI arguments](docs/runtime.md#command-line-arguments) for system instruction
options and [GitHub batch mode](docs/runtime.md#github-batch-mode).

## Development

```bash
npm run check
```

Runs lint, the reviewed JS type baseline and the complete test suite.
See [development and quality checks](docs/development.md) for prerequisites,
test isolation and type-checking limitations.

## Documentation

- [Operating reference](docs/operations.md): dependencies, credentials, configuration scopes, history and shutdown.
- [Runtime reference](docs/runtime.md): diagnostics, persistence, MCP, CLI arguments, retries and turn limits.
- [Local tool reference](docs/local-tools.md): call syntax, indexing, batch loading, path policy and `run` isolation.
- [CLI composition](docs/cli-composition.md): Unix pipelines, endpoints, progressive responses and shortcuts.
- [Tool results and media](docs/tool-results.md): content blocks, resources and provider support.
- [Architecture](docs/ARCHITECTURE.md): system structure.
- [Changelog](CHANGELOG.md): notable changes.
- [Contributing](CONTRIBUTING.md): setup, checks and commit conventions.
- [Instructions for agents](AGENTS.md): commands, structure and conventions of the code.
- [Security](SECURITY.md): supported versions, reporting and the security model.

## License

[MIT](LICENSE).
