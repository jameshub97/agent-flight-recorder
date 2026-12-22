#!/usr/bin/env node
// afr: read your agent flight recorder.
//
//   afr show                  today's activity, by session
//   afr show --date 2026-12-05
//   afr show --all
//   afr show --session <id>   one session (the first few characters are enough)
//   afr show --client         only actions that touched something on your watchlist
//   afr summary [--date ...]  counts, files changed, actions that didn't complete
//   afr verify                check nothing in the log was changed or removed

const { logDir, read, verify, listDays, today } = require('../src/log');

const args = process.argv.slice(2);
const cmd = args[0] || 'show';
const opt = (name) => {
  const i = args.indexOf(name);
  return i === -1 ? undefined : args[i + 1];
};
const dir = logDir();

function selectedEntries() {
  let days = args.includes('--all') ? listDays(dir) : [opt('--date') || today()];
  let entries = read(dir, days);
  const session = opt('--session');
  if (session) entries = entries.filter((e) => e.session.startsWith(session));
  return entries;
}

/** Pair each attempt with its completion; anything left unpaired didn't complete. */
function pairUp(entries) {
  const open = new Map(); // key -> attempt entries waiting for "done"
  const rows = [];
  for (const e of entries) {
    if (e.event === 'attempt') {
      const row = { ...e, completed: false };
      rows.push(row);
      const key = e.id || `${e.session}|${e.tool}|${e.target}`;
      if (!open.has(key)) open.set(key, []);
      open.get(key).push(row);
    } else if (e.event === 'done') {
      const key = e.id || `${e.session}|${e.tool}|${e.target}`;
      const waiting = open.get(key);
      if (waiting && waiting.length) {
        const row = waiting.shift();
        row.completed = true;
        if (e.client) row.client = true;
      } else rows.push({ ...e, event: 'attempt', completed: true }); // done without a recorded attempt
    } else {
      rows.push(e);
    }
  }
  return rows;
}

const time = (ts) => new Date(ts).toLocaleTimeString('en-GB', { hour12: false });

function show() {
  const clientOnly = args.includes('--client');
  let rows = pairUp(selectedEntries());
  if (clientOnly) rows = rows.filter((r) => r.event === 'attempt' && r.client);
  if (!rows.length) {
    console.log(clientOnly ? 'Nothing on your watchlist was touched in that period.' : 'Nothing recorded for that period.');
    return;
  }
  let session = null;
  for (const r of rows) {
    if (r.session !== session) {
      session = r.session;
      console.log(`\nSession ${session.slice(0, 8)}  ${r.project || ''}`);
    }
    if (r.event === 'session-start') console.log(`  ${time(r.ts)}  started (${r.target || 'new'})`);
    else if (r.event === 'session-end') console.log(`  ${time(r.ts)}  ended (${r.target || ''})`);
    else if (r.event === 'attempt') {
      const mark = r.completed ? ' ' : '✗';
      console.log(`${mark} ${time(r.ts)}  ${(r.tool || '').padEnd(12)} ${r.target || ''}`);
    }
  }
  if (rows.some((r) => r.event === 'attempt' && !r.completed)) {
    console.log('\n✗ = started but didn\'t complete: blocked by a hook, denied by you, or failed.');
  }
}

function summary() {
  const rows = pairUp(selectedEntries()).filter((r) => r.event === 'attempt');
  const sessions = new Set(rows.map((r) => r.session));
  const byTool = {};
  for (const r of rows) byTool[r.tool] = (byTool[r.tool] || 0) + 1;
  const changed = [...new Set(rows.filter((r) => r.completed && /^(Write|Edit|MultiEdit|NotebookEdit)$/.test(r.tool)).map((r) => r.target))];
  const notDone = rows.filter((r) => !r.completed);
  const touched = rows.filter((r) => r.client).length;

  console.log(`Sessions: ${sessions.size}   Actions: ${rows.length}   Didn't complete: ${notDone.length}`);
  console.log(`Touched something on your watchlist: ${touched} ${touched === 1 ? 'action' : 'actions'}`);
  console.log('\nBy tool:');
  for (const [tool, count] of Object.entries(byTool).sort((a, b) => b[1] - a[1])) console.log(`  ${tool.padEnd(14)} ${count}`);
  console.log(`\nFiles changed (${changed.length}):`);
  for (const f of changed) console.log(`  ${f}`);
  if (notDone.length) {
    console.log('\nDidn\'t complete:');
    for (const r of notDone) console.log(`  ${time(r.ts)}  ${r.tool} ${r.target || ''}`);
  }
}

function check() {
  const result = verify(dir);
  if (result.ok) {
    console.log(`OK: ${result.entries} entries across ${result.days} day(s). Nothing changed or removed.`);
    console.log(`Latest fingerprint: ${result.head}`);
    console.log('(Note it down if you may need to prove later that nothing was deleted from the end.)');
    process.exit(0);
  }
  console.log(`Problem: ${result.problem}.`);
  console.log(`${result.entries} entries checked fine before that point.`);
  process.exit(1);
}

if (cmd === 'show') show();
else if (cmd === 'summary') summary();
else if (cmd === 'verify') check();
else {
  console.log('Usage: afr show [--client] | summary | verify   [--date YYYY-MM-DD | --all] [--session ID]');
  process.exit(2);
}
