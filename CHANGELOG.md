# Changelog

All notable changes to this project are documented in this file.
The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

Earlier work is recorded in `docs/work-history-*.md`.

## [Unreleased]

### Changed

- `--help` lists the short names `-si`, `-isi`, `-fsi` and `-nsi` as aliases in the option descriptions; they work as before.
- Gemini: the default thinking level is now `medium` instead of a fixed `high`, which could think up to the output limit even for a simple tool call. `high` made fewer mistakes in a long calculation; use `/think high` for that kind of work.

### Added

- `/think [minimal|low|medium|high]` shows or sets how much Gemini models and NVIDIA Nemotron 3.5 Super think. The output limit follows the level automatically.

### Fixed

- Gemini: tool calls written with the schwa protocol that the API rejects as `MALFORMED_FUNCTION_CALL` are recovered and executed instead of being lost.
- An empty model response no longer discards the user message or the tool results. The same message is sent again up to two times; only a confirmed safety block discards it.
- Gemini: long responses are no longer cut. Thinking counts against the output limit, and the fixed 4096 tokens left almost no room for the answer. A cut response is now reported.
- NVIDIA Nemotron 3.5 Super has room to think and answer: its output limit goes from 4096 to 32768 tokens.
- NVIDIA, OpenRouter and the other compatible providers report a response cut at the output limit. If the model spent the whole limit thinking, the error explains it and the same request is no longer repeated.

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
