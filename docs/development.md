# Development and quality checks

Use Debian/Linux with Node **26.x** and npm. This is the supported line
in the [Node release schedule](https://nodejs.org/en/about/previous-releases).
Install the locked dependencies with `npm ci --ignore-scripts`, then run
`npm start`. Git must be available for the CLI tools and test suite;
audio, ImageMagick and network services are replaced by local fakes in tests.
The `run` tests require Linux, Bubblewrap, util-linux and enabled unprivileged
user namespaces. See the [run execution policy](local-tools.md#run-execution-policy) for dependencies and limits.

`npm run check` runs the format check, lint, the reviewed JS type baseline and the complete test
suite. They can also be run separately as `npm run lint`, `npm run typecheck` and
`npm test`. CI runs the same checks on Node 26 and builds `node-pty` with
`npm rebuild node-pty` after `npm ci --ignore-scripts`. Locally, `npm run check` keeps the results of
the files that did not change in `node_modules/.cache/`, which saves more than a minute. A few rules look at several
files, such as the one for import cycles, so only the complete run of CI is final. `eslint.config.js` is the
only lint configuration and imports its size limits from `eslint.limits.js`. ESLint 9 is retained for Airbnb 3 compatibility.

`npm test` splits the suite into up to four parallel groups, prints each group when
it finishes and ends with the total. `npm test -- tests/name.test.js` runs only the
given files, in one process with live output. If one file becomes much slower, update
`SLOW_FILES` in `scripts/test.js` to keep the groups balanced. Files of a group share
one process, so tests must restore any global state they change.

`npm run coverage` runs the same suite and fails when fewer lines of `src` are covered
than the minimum in `scripts/coverage.js`; CI uses it instead of `npm test`. Code that
runs in other processes, such as `evalWorker.js`, is not measured.

Prettier formats the JavaScript: run `npm run format` before committing;
`npm run format:check` is part of `npm run check` and CI. To hide bulk formatting
commits from blame, run `git config blame.ignoreRevsFile .git-blame-ignore-revs`.

## Default models

Providers retire models often, and a default that no longer exists makes the first message fail.
`npm run check:models` looks for every model named in `src/infrastructure/providerDefaults.js` in public
catalogs, without any key. It fails if a model is not there, if its retirement has been announced, or if a
catalog cannot be read.

| Where it looks | Providers |
| --- | --- |
| Their own catalog | OpenRouter, HuggingFace, NVIDIA, ZenMux and Cerebras |
| Their documentation repository | Cloudflare |
| [models.dev](https://models.dev), a community database | Gemini, Groq, Cohere and Z.AI, whose catalogs need a key |

GitHub runs it every Monday, and in the pull requests that change those names
(`.github/workflows/models.yml`). When it fails, GitHub emails the person who last changed its schedule. After
60 days without activity in the repository, GitHub disables the schedule and it has to be enabled again.

A model that passes exists, but it may not answer: providers cut their free plans without notice, and only a
real request can tell. `npm run check:models -- --live` sends one short question to the default model of each
provider, in the same way as a session, and shows how long it takes, its tokens or the error:

```text
✓ GROQ openai/gpt-oss-20b: 0.8 s, 1 request · 81 input · 25 output (15 thinking)
✗ OPENROUTER google/gemma-4-31b-it:free: 0.5 s, [HTTP 429] Rate limit exceeded
- COHERE was not asked: COHERE_API_KEY not defined
```

It uses your keys, from the environment or from the `.env` of this repository, and only asks the providers that have
one. Add their names to ask only some: `npm run check:models -- --live groq gemini`. CI never runs it.

## Does the agent complete tasks?

The tests check the code, not the agent. Changing the prompt, the catalog of tools or the protocol of the calls can
make a model fail more often, and no test would notice. `npm run evaluate` asks a real model to complete 14 small
tasks, such as correcting a line, renaming a function in several files or writing quotes and accents:

```bash
npm run evaluate -- --provider groq --repeat 3 --output before.json
npm run evaluate -- --endpoint http://localhost:11434/v1 --model gemma4 rename quotes
npm run evaluate -- --list
```

Each task runs in a temporary project, and the check reads the files that the model leaves. It never runs what the
model wrote, and the agent has no shell access. For each task it shows the time, the requests, the tokens, and the
calls that the model wrote wrong, which say what the prompt does not explain well.

It uses your keys, like `check:models -- --live`, and CI never runs it. A complete round takes about 40 requests. A
model does not always answer the same, so compare several rounds before drawing a conclusion. To compare another
system prompt without changing the code, save it in a file and add `--prompt file.txt`. `/sp` shows the current one.

To add a task, write it in `scripts/evaluation/tasks.js` with the replies that complete it. The test suite uses them,
with a simulated model, to prove that the task can be completed, and that doing nothing is not enough.

## Maintenance

Dependabot (`.github/dependabot.yml`) proposes npm and GitHub Actions updates every week,
with minor and patch versions grouped. CI runs `npm audit` in its own job, which fails on
any known vulnerability.

File names use camelCase, including modules that export a class: `mcpManager.js` exports
`McpManager`. Identifiers keep the usual JavaScript conventions.

ESLint limits the complexity, length, depth and parameters of each function, and rejects
import cycles. `eslint.limits.js` lists the files that already exceeded a limit, with
their worst value: lower or delete entries after simplifying, and never raise them.

Each group creates a temporary project and HOME, copies only test inputs and
application code, and links the installed dependencies. It does not copy project
configuration, logs, `.env` or user credentials, and does not pass credential
environment variables to the test process. It passes dummy provider
keys instead, and removes the temporary project on completion. Tests have a 60-second deadline and each group has a three-minute
deadline; no provider, GitHub, MCP or audio service is contacted.

Type control currently checks for changes against existing debt. It does **not**
mean TypeScript has zero errors. `npm run typecheck:raw` reports all existing
diagnostics and exits nonzero; [the reviewed baseline](typechecking.md)
describes its scope, limitations and review process.

To add a slash command, add one entry to `COMMANDS` in `src/core/commandRegistry.js` with its names, argument rule (`none`, `optional` or `required`), help rows and `run`; dispatch, `/help` and the reserved shortcut names follow from that entry.
