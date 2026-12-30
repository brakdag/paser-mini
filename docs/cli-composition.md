# CLI composition, compatible endpoints and shortcuts

## Whole-document pipelines

```sh
paser-mini --pipeline --message 'Summarize these notes' < notes.txt > summary.txt
cat notes.txt | paser-mini --pipeline --message 'Extract the action items'
```

`--pipeline` reads UTF-8 stdin through EOF as one document. Lines such as `/quit`
are document content. An optional `--message` instruction precedes the unchanged
document, separated by two newlines. Empty or whitespace-only stdin is an error.
This explicit mode cannot be combined with `--github-mode`. It cannot ask questions either: approve the
project once in a terminal, or add `--trust-project`. See [project trust](operations.md#project-trust).

Only the completed assistant reply and a final newline go to stdout. Information,
thoughts, tool output and errors go to stderr. There are no terminal prompts,
banners, spinners or renderer escape sequences in stdout. Streaming previews are
disabled in this mode, so failed or incomplete turns publish no reply. Tool side
effects already performed are retained. Terminal control sequences are disarmed in stderr, and in
stdout only when it is a terminal: a redirected reply is not modified. The mode exits with 0 after completion;
startup failures, [turn limits](runtime.md#unlimited-turns-and-interruption), an output pipe closing early, and interruptions
exit nonzero. SIGINT, SIGTERM and SIGHUP request cleanup and return 130.

The input document and final reply are buffered in memory. This mode does not
stream arbitrarily large input documents. Normal interactive input remains line
oriented.

## Configurable chat-completions endpoint

Add to the project's `.paser-mini/config/config.json` and restart Paser:

```json
{
  "provider": "COMPATIBLE",
  "compatible_base_url": "http://localhost:8080/v1",
  "model_name": "my-local-model"
}
```

For a server requiring a bearer credential:

```json
{
  "provider": "COMPATIBLE",
  "compatible_base_url": "https://inference.example.org/team/v1",
  "model_name": "my-model",
  "compatible_api_key_env": "MY_INFERENCE_API_KEY"
}
```

Set `MY_INFERENCE_API_KEY` in the process environment. The configuration stores
its variable name, and request diagnostics exclude authorization headers. Omit
`compatible_api_key_env` to use `CUSTOM_API_KEY` by default (unset or empty means
no authentication). API keys are read only from environment variables; plaintext
`compatible_api_key` configuration values are ignored. A named but unset or empty
credential is an error. URLs must use HTTP(S), without userinfo, query parameters
or fragments. Prefixes are retained: `/team/v1` receives POST requests at
`/team/v1/chat/completions`. The model must be explicit; model discovery is not
required. Configure these fields before selecting `COMPATIBLE` with `/connect`.

You can also configure the endpoint interactively with `/custom "http://localhost:8080/v1"`
and select an exact model with `/model "my-local-model"`. `/custom` accepts only the
endpoint and uses `CUSTOM_API_KEY` for optional Bearer authentication. Define it
before starting Paser; the command never accepts or saves an API key. A successful
`/custom` clears a legacy plaintext key from the active project configuration.

The supported protocol uses `model`, `messages`, `temperature`, and `max_tokens`,
and reads `choices[0].message.content` for full responses. It reuses the common
history transaction, context estimate, cancellation and retry policy. Text tools
use Paser's existing schwa syntax. Native function/tool-call response objects,
provider-specific APIs and image inputs are outside this initial integration.

## Progressive response preview

The shared compatible chat transport and Gemini request SSE streaming when the UI supports
it and `streaming_enabled` is true (the default). The terminal appends new words to
a transient stderr view: text already shown stays in place, and long lines continue
on the next row. An unfinished word waits for its following space unless it is long.
When the view fills the screen, it is erased and continues on a new page. On
completion the view is erased and the whole response is rendered once through the
normal renderer. Previews are displayed only when stderr is a TTY. Logs and history retain
one complete reply. Failed attempts clear the preview before retrying.

While there is no response, a line with a spinner in the same place says what is happening: `Waiting for the model`, the tool that
runs, or your own `!` command. What you type goes below it, and it is shown again if something else is written
meanwhile. The spinner changes one character, ten times per second, and leaves the cursor where it was. Terminals
that go back to the end with every new output do not let you read what is above while you wait: turn off that
setting, often called "scroll on output". To add another one, call `showActivity` when it starts, and with an
empty text when it ends.

Only the replies of the model are formatted as Markdown. Code, in blocks or inside a line, is shown
exactly as it was written, because it is there to be copied. The output of `!` and `/tool`, and what
the user types, are not formatted at all. Without colours, code inside a line keeps its backticks.

Set `"streaming_enabled": false` in configuration if the server needs full JSON
responses. Adapters with a different transport continue to use complete replies.
Streaming providers are Gemini and those extending `OpenAICompatibleAdapter`, except Z.AI: COMPATIBLE, Cerebras,
Cloudflare, Groq, HuggingFace, NVIDIA, OpenRouter and ZenMux. A reply cut by
`max_tokens` (finish reason `length`) is kept and reported, as in complete responses. NVIDIA parameters that vary by model, such as reasoning options,
live in `src/infrastructure/nvidia/modelProfiles.js`; unlisted models get the base schema.

SSE text deltas must end with a `stop` or `length` finish reason or with `data: [DONE]`. UTF-8 bytes and SSE lines can be
split between network chunks. Truncation, error events, unsupported native tool
calls, and an unaccepted finish reason fail the request without committing a reply.
Tools are parsed only after the complete response, never from preview fragments.
Gemini uses `streamGenerateContent`, and its pieces are joined in the shape of a complete response
(`src/infrastructure/gemini/stream.js`), so blocks, rejected calls and the output limit are treated in the same way. A
response without its reason to stop is asked again.
A stream event is limited to 1 MiB. The common request deadline bounds the whole
request and its retries.

## Personal text shortcuts

Create `.paser-mini/config/shortcuts.json` in the working project:

```json
{
  "corregir": "Correct the spelling and grammar. Preserve the meaning.",
  "resumir": "Summarize the following text in three concise bullet points."
}
```

`/corregir texto` submits the configured instruction followed by a newline and
`texto`. `/corregir` submits the instruction alone. Extra text, including Unicode,
newlines and trailing whitespace, is appended literally after the first separator.
An expansion is sent straight to the model: it is never interpreted as another
CLI command, script, or template.

Names must match `[a-z][a-z0-9_-]*` and must not collide with built-in commands.
Values must be strings. Built-in commands take precedence; invalid JSON or entries
produce a diagnostic when a custom command is requested. Unknown names use the
normal invalid-command diagnostic. No file is required for ordinary use.
The map is read afresh for each custom command, so edits apply to its next use.

## Session startup and incomplete turns

Both session modes await adapter initialization before sending. Startup has a
10-second total wait limit and is cancelled immediately by session exit. Custom
adapters should honor the optional startup `signal`; even if an
adapter ignores it, the session owner stops waiting within the total deadline and
does not send a subsequent request.

`initializeSession()` returns a promise, including for synchronous adapters.
Normal sessions have no automatic turn, duration, consecutive-error or repetition
limits. `processTurn()` and `runOnce()` reject on cancellation and on finite limits
explicitly supplied by programmatic callers. They resolve after a completed turn;
`runOnce()` also waits for UI publications. Interactive input stays available after
an explicitly configured turn limit. Failed
rewrites restore history, the previous rewrite target and repetition/tool tracking;
external tool side effects are retained. Incomplete GitHub issues release their
processing label and receive no completion receipt, allowing retry.
