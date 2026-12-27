# JavaScript type control

`npm run typecheck` runs the declared TypeScript compiler against `src/**/*.js`,
`tests/**/*.test.js` and `scripts/**/*.js`. It compares semantic diagnostics with
the reviewed inventory in `typecheck-baseline.json`. There are no per-file
`@ts-nocheck` exceptions.

This is a regression control with existing debt, **not a clean TypeScript build**.
`npm run typecheck:raw` prints every diagnostic and currently exits nonzero.
`skipLibCheck` skips checking dependency declaration bodies; application calls to
those APIs are still checked. The tests and the scripts are not [strict](#strict-mode). See [TypeScript's checkJs documentation](https://www.typescriptlang.org/tsconfig/checkJs.html).

## Contracts

`src/shared/contracts.js` describes what the layers expect from each other: the interface (`Ui`), the
settings, who takes part in a conversation and the tools. `TerminalUI` and `GitHubUI` declare that they
implement `Ui`, so a missing method is reported. Where there is a class, such as `ChatManager` or
`BaseAdapter`, use the class. A comment at the beginning of the file brings a type:
`/** @import {Ui} from "../shared/contracts.js" */`.

A setting has the type `unknown`, because a person writes the file by hand: convert it or check it.

In a test, wrap an incomplete object with `stub()`, from `tests/stub.js`. It takes the type that the code
expects there, and the members that it has are still checked.

## Strict mode

The code in `src/` is also checked in strict mode, where `object` has no properties and a value that can be missing
has to be checked. It has no reviewed debt: every diagnostic is an error. Only `useUnknownInCatchVariables` is off,
because checking each caught error would add noise, and a dependency that does not describe its types, such as
`qrcode`, is not reported. The tests and the scripts are not strict: see `STRICT_FOLDERS` in `scripts/typecheck.js`.

Both controls run at the same time if the computer has 1.2 GB of free memory, because together they take 850 MB.
Otherwise the strict one waits for the other, which takes a third more time and 550 MB.

## Reviewed debt (T21, 2026-11-09)

The initial inventory contains **284 existing diagnostics**. It records the relative file, diagnostic code, complete message, source
expression and occurrence count. It ignores line numbers so adding comments does
not require a refresh. New files have no exemptions. New or changed diagnostics,
increased counts, and resolved diagnostics all fail the check. Syntax/configuration
errors and unresolved imports cannot enter the baseline. The compiler version is
pinned and also recorded in the inventory. Node types come from the locked
`@types/node` 26 definitions, which match the Node 26 runtime.

T13 resolves two entries: the communicator now accepts the array payload already
used for tool results, and the command test explicitly types its partial manager
fixture. T22's prompt reload correction resolves 29 more diagnostics: the missing
command handler, the missing base prompt property and history inferred as `void`.
The history hook now declares its existing array contract; message elements remain
untyped. Completing T22 resolves another 25 diagnostics through explicit GitHub
runner fields, correct command/logger calls and an object view for JSON cloning.
T14 declares the session provider manager explicitly and resolves its two missing-field diagnostics.
After T11–T23 the inventory contained **170 diagnostics**. A07 (2026-11-10) reduces it to **150 diagnostics** (46 in production, 104 in tests), with no new debt. T12 removes three occurrences from Z.AI’s obsolete Axios retry interceptor; it adds no exemptions. T11 removes 16 inherited-hook visibility diagnostics by making the shared context policy an explicit adapter contract.

T19/T20 remove 37 occurrences: shared API error construction replaces seven copies (35), MCP shutdown now returns void (1), and the injectable inspector launcher documents the process seam used by fixtures (1). No new diagnostics or exemptions were added.

Splitting `ChatManager` (2026-12-23) removes the undeclared `TurnProcessor.chatManager`
property. The inventory now contains **135 diagnostics** (31 in production, 104 in tests).

Production code (`src/**`) has no retained diagnostics. The remaining inventory is test-only:

| Files | Existing contract or typing debt | Follow-up |
| --- | --- | --- |
| `tests/**/*.test.js` | Intentionally missing arguments, JSON Buffer coercion, `unknown` validation/error results, injected partial interfaces, mock properties and callbacks that TypeScript cannot infer as assigned | Narrow declarations as the corresponding contracts are maintained; retain behavior assertions |

Small annotation defects were corrected during T21 rather than baselined:
constructor return tags, duplicate privacy tags on `#` methods, invalid JSDoc
module paths, and `parseInt`'s string input in `tail`. Newly added type-control,
AST and system-tool tests and scripts have no baseline exemptions.

A07 aligns the twelve adapter constructor options, string timestamps in
the NVIDIA adapter, synchronous/asynchronous terminal
input, and the configuration reads in ChatManager. Its injected configuration
contract names the storage methods the manager actually uses. Base startup now
declares `void | Promise<void>` and optional cancellation; ChatManager awaits it
in both session modes. Turn limits reject through `processTurn` and `runOnce`,
which is also documented in [CLI composition](cli-composition.md).
Only resolved entries were removed: 19 production occurrences and one test
occurrence. The new regression and feature tests introduce no inventory entries,
`any` annotations, or `checkJs` exclusions. Remaining HTTP/OS error metadata and
mock debt stays inventoried for later batches.

Production debt is cleared (2026-12-23). Provider and tool errors now share
`ApiError` (`src/shared/exceptions/apiError.js`) and the `TransportError` typedef for
HTTP/OS metadata; `GitCommandError` in `gitTools.js` declares the git process fields;
the `ExecutionEngine` tool contract is `=> unknown`, matching synchronous tools. The
Cohere `status` and `payload` fields were dropped because nothing read them. The
inventory now contains **104 diagnostics** (0 in production, 104 in tests).

Typing the simulated process and the assertion message in two tests (2026-12-23) leaves
**97 diagnostics**, all in tests. Removing the `snapshot` tool (2026-12-26) leaves **96**,
removing the prompt cache and five tools (2026-12-27), **90**, and describing the contracts, **73**.

## Maintaining the inventory

1. Run `npm run typecheck` and inspect each reported expression. Fix new errors;
   do not regenerate the inventory to silence regressions.
2. After fixing existing debt, remove the corresponding inventory entries or
   reduce their counts. The next check must pass.
3. When deliberately reviewing a compiler/contract migration, run
   `node scripts/typecheck.js --write-baseline`, inspect the entire JSON diff,
   document the reasons and validate the affected contracts. CI never writes it.

The inventory is a temporary aid: identical errors on the same expression in the
same file can replace one another without changing their count. Dynamic values
inferred as `any` are also outside this control. Behavioral tests remain necessary.
