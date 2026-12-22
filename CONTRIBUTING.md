# Contributing

Thanks for helping. A few rules keep agent-flight-recorder trustworthy:

1. **No dependencies.** Plain Node.js only. Every dependency is code people have to trust with a record of their work.
2. **No network calls and no telemetry.** Ever. The log stays on the machine that wrote it.
3. **Never record contents.** Record what the agent did and where, never what was in it: no file contents, edits, prompts, tool output, web pages or search queries.
4. **Invented data only** in tests, examples, fixtures, issues and pull requests. Never real client names, people or details, and never a real log.
5. **Tests for every change.** Run `npm test` before opening a pull request. A new redaction pattern needs a test showing what it catches and a test showing what it leaves alone.
6. **Sign off every commit.** Each commit needs a `Signed-off-by` line under the [Developer Certificate of Origin](https://developercertificate.org). It says you wrote the change, or have the right to submit it under the project's licence. `git commit -s` adds the line for you.

Good first contributions: secret patterns (with tests for false positives), support for other AI tools that have hooks, and clearer `afr` output.

Found a way to get a secret, a file's contents, a prompt or a watchlist term into the log, or to change the log without `afr verify` noticing? Please follow [SECURITY.md](SECURITY.md) instead of opening a public issue.
