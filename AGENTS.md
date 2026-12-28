# Instructions for agents

Paser Mini is a terminal agent for Node 26 on Debian/Linux. This is what you need to work on its code.

## Commands

| Command | What it does |
| --- | --- |
| `npm ci --ignore-scripts && npm rebuild node-pty` | Installs the dependencies |
| `npm start` | Runs the application from the source |
| `npm test -- tests/name.test.js` | Runs one test file |
| `npm test` | Runs every test, in about a minute |
| `npm run check` | Format, lint, types and tests. It has to pass before a pull request |
| `npm run format` | Formats the JavaScript |

Do not run `npm run evaluate` or `npm run check:models -- --live`: they send requests with the keys of a person.

## Where things are

| Path | Contents |
| --- | --- |
| `src/main.js`, `src/app.js` | Entry, and start and end of the application |
| `src/core/` | Conversation, turns, slash commands and terminal |
| `src/infrastructure/` | Providers, MCP, system prompt and tool catalog (`toolDefinitions.js`) |
| `src/tools/` | What each tool does |
| `src/shared/`, `src/utils/`, `src/formats/` | Code that the others use |
| `tests/` | One file for each module or behaviour, without network |
| `docs/` | How it works now. Start with [the architecture](docs/ARCHITECTURE.md), and see [how to make a change](docs/working-procedure.md) |
| `TODO.md` | Pending tasks, with their evidence and a proposal |
| `docs/work-history-*.md`, `docs/audits/` | What was done, and why. Not a description of the current code |

## Conventions

- Paser Mini is mini on purpose: do not add features that the maintainer has not asked for. Propose them in one line, with how much code they add, and wait. An idea in `TODO.md` is not an approval.
- `core` can import `infrastructure` and `tools`, and those can import `shared`, `utils` and `formats`. Never the other way.
- ESLint limits the length and complexity of each function. `eslint.limits.js` lists the files that exceed it: lower their values after simplifying them, and never raise them or add others.
- Name the types instead of writing `object`. The ones that several layers share are in `src/shared/contracts.js`, and `stub()` gives them to the incomplete objects of the tests. See [the type control](docs/typechecking.md#contracts).
- Every function has JSDoc, except the arrow functions that explain themselves. Describe a parameter or a result only if its name and type do not say enough: `@param {string} filePath` needs nothing else. Other comments explain why, not what.
- A change in behaviour needs a test that fails without it, and a line in `CHANGELOG.md`.
- Tests share a process, so they restore any global state that they change. They never use the network, real keys or the configuration of the user.
- Code, commits and `docs/` are in English, and `TODO.md` and the history are in Spanish. See the [documentation policy](docs/documentation_policy.md).
- Commit messages have a prefix: `feat`, `fix`, `perf`, `docs`, `refactor`, `test` or `chore`.

When a task of `TODO.md` is finished, move it to `docs/work-history-<date>.md` with what was done, how it was checked and what is not covered.
