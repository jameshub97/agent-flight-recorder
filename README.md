# agent-flight-recorder

A local, tamper-evident record of what your AI coding agent did, without recording file contents or your prompts.

When an AI agent works in your codebase, it's easy to lose track of what it actually touched. This keeps a simple log on your own machine: which files it read or changed, which commands it ran, when, and which actions didn't complete because something blocked them.

- **Actions, not contents.** It records *what* and *where*, never file contents, edits, tool output, web pages or search queries.
- **Secrets removed.** Tokens, keys and passwords in commands are replaced with `[REDACTED]` before anything is written.
- **Client names removed.** If you use [prompt-guard](https://github.com/jameshub97/prompt-guard), its watchlist terms are replaced with `[CLIENT]`, so a log can be shown to one client without naming another. `afr summary` also tells you when the agent touched something on your watchlist.
- **Tamper-evident.** Every entry is chained to the one before it, so `afr verify` shows if anything was edited, removed or inserted.
- **Never gets in the way.** It doesn't block anything, and if it hits a problem it notes it quietly rather than interrupting the agent.
- **Local only, no dependencies.** Plain Node.js (20 or later). Nothing is sent anywhere.

Works with Claude Code, using its hooks.

## What it looks like

```text
$ afr show

Session 7f3a9c21  ~/Documents/coding_work/my-app
  09:14:02  started (startup)
  09:14:20  Read         ~/Documents/coding_work/my-app/src/export.js
  09:14:41  Grep         "formatDate" in ~/Documents/coding_work/my-app/src
  09:15:03  Edit         ~/Documents/coding_work/my-app/src/export.js
  09:15:30  Bash         npm test
✗ 09:16:12  Read         ~/Clients/[CLIENT]/notes.md
  09:17:45  ended (prompt_input_exit)

✗ = started but didn't complete: blocked by a hook, denied by you, or failed.
```

```text
$ afr verify
OK: 412 entries across 6 day(s). Nothing changed or removed.
Latest fingerprint: 3b7e…c91a
```

## Set up

### 1. Connect it to Claude Code

Add this to `~/.claude/settings.json`, using the real path to this folder. If you already have a `hooks` section (for example from prompt-guard), add these entries alongside the existing ones.

```json
{
  "hooks": {
    "PreToolUse": [
      { "matcher": "*", "hooks": [{ "type": "command", "command": "node /path/to/agent-flight-recorder/bin/claude-hook.js" }] }
    ],
    "PostToolUse": [
      { "matcher": "*", "hooks": [{ "type": "command", "command": "node /path/to/agent-flight-recorder/bin/claude-hook.js" }] }
    ],
    "SessionStart": [
      { "hooks": [{ "type": "command", "command": "node /path/to/agent-flight-recorder/bin/claude-hook.js" }] }
    ],
    "SessionEnd": [
      { "hooks": [{ "type": "command", "command": "node /path/to/agent-flight-recorder/bin/claude-hook.js" }] }
    ]
  }
}
```

Start Claude Code and type `/hooks` to check they're listed.

### 2. Add the `afr` command

Add an alias to `~/.zshrc` (use your real path), then open a new terminal:

```bash
alias afr='node /path/to/agent-flight-recorder/bin/afr.js'
```

## Use it

Today's activity, grouped by session:

```bash
afr show
```

A particular day, everything, or one session (the first few characters of its ID are enough):

```bash
afr show --date 2026-12-05
afr show --all
afr show --session 7f3a
```

Counts, files changed, actions that didn't complete, and how many actions touched something on your watchlist:

```bash
afr summary
```

Only the actions that touched something on your watchlist (works with `--date`, `--all` and `--session` too):

```bash
afr show --client
```

Check nothing in the log has been changed or removed:

```bash
afr verify
```

## Settings (environment variables)

| Variable | Default | What it does |
|---|---|---|
| `FLIGHT_RECORDER_DIR` | `~/.agent-flight-recorder` | Where the log is kept |
| `FLIGHT_RECORDER_COMMANDS` | `redacted` | `redacted`: full commands with secrets removed. `name`: program names only (`git && npm`). `off`: commands not recorded. Any other value counts as `off` |
| `FLIGHT_RECORDER_WATCHLIST` | `~/.prompt-guard/watchlist.txt` | Terms to replace with `[CLIENT]` |

## What's recorded

| Tool | Recorded | Never recorded |
|---|---|---|
| Read, Write, Edit | File path | File contents, the edit itself |
| Bash | The command, secrets removed (or less, see settings) | Its output, and the body of a heredoc (`<<EOF`) |
| Grep, Glob | The search pattern and folder | The results |
| WebFetch | The website (e.g. `https://example.com`) | The page path, query string, the page itself |
| WebSearch | That a search happened | The query |
| Other tools (MCP and so on) | The tool's name | Its inputs and output |

Each entry also has a time (UTC), the session ID and the project folder. If a watchlist term was replaced anywhere in an entry, the entry is marked `"client": true`. Which term it was isn't stored. Log files are stored one per day, readable only by you.

Watchlist terms are replaced in every field, including tool names, and matched the way prompt-guard matches them: `Acme Freight`, `acme-freight`, `AcmeFreight` and `Acme%20Freight` all become `[CLIENT]`.

## How the tamper evidence works

Each entry stores a fingerprint (SHA-256) of itself plus the entry before it, so the entries form a chain that runs across days. Change one character in an old entry, delete a line, insert one, move one into another day's file, or delete a whole day from the middle, and `afr verify` reports where the chain breaks.

## Limits (be honest about these)

- **Tamper-evident, not tamper-proof.** Anyone who can edit the log could also delete it entirely, or remove the most recent entries without leaving a break. `afr verify` prints the latest fingerprint: note it somewhere else (an email to yourself, a ticket) if you may need to prove later that nothing was removed from the end.
- **Redaction is pattern-based.** It catches common secret formats and sensitive `NAME=value` pairs, but an unusual secret in an unusual place could get through. Set `FLIGHT_RECORDER_COMMANDS=name` or `off` if your commands often carry secrets.
- **Commands are recorded as typed.** Text that a command writes into a file, such as `echo "…" > notes.md` or `sed -i 's/old/new/'`, is part of the command, so `redacted` mode records it. Heredoc bodies are left out. Use `name` or `off` if that matters.
- **It records actions, not reasoning.** It shows what the agent did, not why, and not what it read inside files. That's deliberate: recording contents would create a new store of sensitive data.
- **Claude Code only.** Other agents and chat tools aren't recorded.
- **It's not a compliance certificate.** It supports good governance and honest conversations about AI use, but it doesn't make anyone compliant with anything on its own.

## Tests

```bash
npm test
```

33 tests with invented data: redaction of secrets and client names (including the forms prompt-guard catches), nothing stored from file contents, heredocs or tool output, command modes, tamper detection (edited, removed, inserted, moved and deleted-day cases), 20 hooks writing at once, a very long command, the watchlist flag, and the `show` and `summary` output.

## Status

Open core. The recorder, the log format and `afr verify` are open source under Apache 2.0 and free to use. Paid extras from TFM Labs, such as alerts and signed exports, are built on top and are optional.
