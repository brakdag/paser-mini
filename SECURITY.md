# Security Policy

## Supported versions

Only the latest `main` branch is supported.

## Reporting a vulnerability

Please report vulnerabilities privately, not in public issues.

1. Open the repository's **Security** tab and choose **Report a vulnerability**.
2. If that option is not available, open a public issue that only asks for a private contact channel. Do not include any details of the vulnerability in it.

## Security model

Paser Mini is a terminal agent that runs with your user permissions. Its protections are per tool; the application as a whole is **not sandboxed**.

- **Projects are not trusted by default**: MCP servers, endpoints, shell access, a role or `.env` credentials that come with a project are ignored until you approve them. Links that lead out of the project are not written. See [project trust](docs/operations.md#project-trust).
- **File tools** are limited to the project root and cannot modify `.git`, `.paser-mini` or the settings of other agents, such as `.claude`. See the [path policy](docs/local-tools.md#project-path-policy).
- **Credentials**: tools cannot open `.env` files or the settings where Git and Paser Mini keep tokens, and the commands of the agent do not receive your API keys. With `/execute` on, a command can still open any file of yours. See [files with credentials](docs/local-tools.md#files-with-credentials).
- **Git tools** do not run the commands that a repository defines, such as hooks and filters, because its `.git` folder can come from anyone. See the [Git repository policy](docs/local-tools.md#git-repository-policy).
- **`run`** (JavaScript execution) is the only tool isolated by a sandbox: it uses Bubblewrap with no network access, resource limits and a time limit. See the [run execution policy](docs/local-tools.md#run-execution-policy).
- **Shell access**: `execute`, `eslint` and `inspect` stay disabled until you enable them with `/execute`. With `/execute ask` you see and allow each call. They then run with your permissions and outside any sandbox. `!` and `/ssh` are commands you type yourself.
- **Terminal output**: control sequences in text from models, tools and files are disarmed before they are shown, so they cannot write to the clipboard, change the title or erase the screen. The output of `/ssh` is not filtered.
- **API keys** are read from the environment, or from the project's `.env` if you approve it. See [credentials](docs/operations.md#executables-and-credentials).

For the complete picture, see the "Containment & Security Strategy" section of [the architecture document](docs/ARCHITECTURE.md) and the [local tool reference](docs/local-tools.md).
