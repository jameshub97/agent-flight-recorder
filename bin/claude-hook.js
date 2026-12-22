#!/usr/bin/env node
// Claude Code hook: records what the agent does.
//
// Register it for PreToolUse, PostToolUse, SessionStart and SessionEnd
// (see the README). It:
// - never blocks or changes anything: it always exits 0 and prints nothing,
//   because hook output can be read by Claude Code as instructions;
// - records actions only, never contents (see src/describe.js);
// - if something goes wrong, writes the error to errors.log in the log folder
//   rather than interrupting your work.

const fs = require('fs');
const path = require('path');
const { append, logDir } = require('../src/log');
const { target, tidyPath } = require('../src/describe');
const { loadWatchlist, watchlistPatterns, redactClients } = require('../src/redact');

const EVENTS = {
  PreToolUse: 'attempt',
  PostToolUse: 'done',
  SessionStart: 'session-start',
  SessionEnd: 'session-end',
};

function logError(err) {
  try {
    const dir = logDir();
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    fs.appendFileSync(path.join(dir, 'errors.log'), `${new Date().toISOString()} ${err && err.message}\n`, { mode: 0o600 });
  } catch {
    /* nowhere left to report it; never interrupt the agent */
  }
}

let data = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (c) => (data += c));
process.stdin.on('end', () => {
  try {
    const input = JSON.parse(data);
    const clientPatterns = watchlistPatterns(loadWatchlist());
    const commands = process.env.FLIGHT_RECORDER_COMMANDS || 'redacted';
    // Set when a watchlist term is replaced anywhere in this entry. Which term is never kept.
    const found = { client: false };
    // Text copied from the hook input is checked against the watchlist too. Session and
    // tool-use IDs are random, so they're kept as they are (they pair attempts with results).
    const clean = (value, max) => redactClients(String(value), clientPatterns, found).slice(0, max);
    const event = EVENTS[input.hook_event_name] || (input.hook_event_name ? clean(input.hook_event_name) : 'unknown');

    const fields = {
      event,
      session: String(input.session_id || '').slice(0, 64),
      project: redactClients(tidyPath(input.cwd || ''), clientPatterns, found),
    };
    if (input.tool_name) {
      fields.tool = clean(input.tool_name); // MCP tool names include server names people choose
      fields.target = target(input.tool_name, input.tool_input || {}, { commands, clientPatterns, found });
      if (input.tool_use_id) fields.id = String(input.tool_use_id).slice(0, 64);
    }
    if (event === 'session-start' && input.source) fields.target = clean(input.source, 40);
    if (event === 'session-end' && input.reason) fields.target = clean(input.reason, 40);
    // Only added when true, so entries without a match hash exactly as before.
    if (found.client) fields.client = true;

    append(fields);
  } catch (err) {
    logError(err);
  }
  process.exit(0);
});
