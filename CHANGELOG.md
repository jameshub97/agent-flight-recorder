# Changelog

## Unreleased

- Open core: the recorder, the log format and `afr verify` are open source under Apache 2.0. Added `LICENSE`, `NOTICE`, `CONTRIBUTING.md` and `SECURITY.md`.
- Entries where a watchlist term was replaced are marked `"client": true`. Which term it was isn't stored. The flag is part of the fingerprint, and older logs without it still pass `afr verify`.
- `afr summary` says how many actions touched something on your watchlist, and `afr show --client` lists only those.
- Fixes from the audit (see `AUDIT.md`):
  - Heredoc bodies (`<<EOF`) are no longer recorded. They're usually file contents.
  - `name` mode reads quotes and heredocs properly, so words inside them are never recorded as program names.
  - An unrecognised `FLIGHT_RECORDER_COMMANDS` value records no commands, rather than full ones.
  - Watchlist terms are replaced in tool names (such as MCP server names) too, and in the forms prompt-guard catches: run together, camelCase, plural, URL-encoded, and next to regex escapes such as `\b`.
  - `afr verify` reports an entry in the wrong day's file (a renamed day or a moved entry), and reports a line that isn't an entry instead of crashing.
  - Redaction no longer slows down on very long commands. A 12 KB command used to hold the hook for over 20 seconds.

## 0.1.0 (December 2026)

First version (private).

- Claude Code hooks record what the agent did: files read and changed, commands run, searches, websites visited, and session start and end. Never file contents, edits, tool output, page paths or search queries.
- Secrets in commands are replaced with `[REDACTED]`. Terms from a prompt-guard watchlist are replaced with `[CLIENT]`.
- Command recording modes: `redacted` (default), `name` (program names only) and `off`.
- Tamper-evident: every entry is chained to the one before it, across days. `afr verify` reports any edited, removed or inserted entry, and prints the latest fingerprint.
- Never blocks or interrupts the agent; problems are written to `errors.log`.
- `afr show`, `afr summary` and `afr verify` commands. `show` marks actions that started but didn't complete (blocked, denied or failed).
