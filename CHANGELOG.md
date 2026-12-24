# Changelog

All notable changes to this project are documented in this file.
The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

Earlier work is recorded in `docs/work-history-*.md`.

## [Unreleased]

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

### Fixed

- Messages such as `constructor` or `__proto__` are sent to the model instead of being taken for commands.
- The retired Groq default model has been replaced.
- Closing the terminal no longer leaves a process running at full CPU: a closed error output is ignored instead of being reported to itself.

### Security

- Fixed a leak of the Gemini API key: it is now sent in the `x-goog-api-key` header.
- Fatal error reports no longer include request data.
- Updated transitive `semver` copies to resolve advisory GHSA-rfgr-cjwv-66j6.
