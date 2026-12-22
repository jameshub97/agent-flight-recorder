# Security

## What agent-flight-recorder is, and isn't

agent-flight-recorder keeps a local record of what an AI coding agent did. It's tamper-evident, not tamper-proof. Its redaction is pattern-based: it replaces common secret formats and the terms on your watchlist, but an unusual secret in an unusual place can still get through. Please read the "Limits" section of the README before relying on it.

## Reporting a problem

If you find a way for something to reach the log that shouldn't (a secret, a file's contents, a prompt, tool output or a watchlist term), or a way to change the log without `afr verify` noticing, please report it privately rather than in a public issue:

- Email: security@tfmlabs.co.uk, with "agent-flight-recorder" in the subject. <!-- TODO(James): confirm address -->

Please include a minimal example using **invented** names and secrets only. Never send real client data or a real log, including in bug reports.

We'll acknowledge reports within a week and credit you in the fix if you'd like.

## Design commitments

- Runs locally. No network calls, no telemetry.
- Records actions, not contents. File contents, edits, prompts, tool output, web pages and search queries are never recorded. Commands are recorded as typed, with secrets removed, unless you turn that down (see the README).
- No dependencies, so there's nothing in the supply chain to trust beyond Node.js itself.
- Never gets in the way: the hook always exits 0, prints nothing and writes any problem to `errors.log`.
- Log files are readable only by you.

These are checked by the test suite where they can be. If a change would break one of them, it won't be merged.
