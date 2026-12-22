// The log: one JSON line per event, one file per day (UTC), chained with
// SHA-256 so that editing, removing or inserting an entry shows up when you
// run `afr verify`.
//
// Each entry stores the previous entry's hash ("prev") and its own ("hash"),
// computed over prev plus the entry's fields. The chain runs across days, so
// deleting a whole day in the middle is detected too. Deleting the most recent
// entries can't be detected from the log alone: note the "latest fingerprint"
// that verify prints if you need to prove that later.

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const GENESIS = 'genesis';

function logDir(env = process.env) {
  return env.FLIGHT_RECORDER_DIR || path.join(os.homedir(), '.agent-flight-recorder');
}

const dayFile = (dir, date) => path.join(dir, 'log', `${date}.jsonl`);
const today = () => new Date().toISOString().slice(0, 10);

function hashOf(prev, fields) {
  return crypto.createHash('sha256').update(`${prev}\n${JSON.stringify(fields)}`).digest('hex');
}

function listDays(dir) {
  const d = path.join(dir, 'log');
  if (!fs.existsSync(d)) return [];
  return fs
    .readdirSync(d)
    .filter((f) => /^\d{4}-\d{2}-\d{2}\.jsonl$/.test(f))
    .map((f) => f.slice(0, 10))
    .sort();
}

function lastLine(file) {
  // Logs are small (one line per tool call), so reading the file is fine.
  const lines = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean);
  return lines.length ? lines[lines.length - 1] : null;
}

function latestHash(dir) {
  const days = listDays(dir);
  for (let i = days.length - 1; i >= 0; i--) {
    const line = lastLine(dayFile(dir, days[i]));
    if (line) return JSON.parse(line).hash;
  }
  return GENESIS;
}

// Several hooks can fire at once (Claude Code runs matching hooks in parallel),
// so appends take a short lock to keep the chain in order.
function withLock(dir, fn) {
  const lock = path.join(dir, '.lock');
  const deadline = Date.now() + 5000;
  for (;;) {
    try {
      fs.mkdirSync(lock);
      break;
    } catch (err) {
      if (err.code !== 'EEXIST') throw err;
      try {
        if (Date.now() - fs.statSync(lock).mtimeMs > 10000) fs.rmSync(lock, { recursive: true, force: true }); // stale
      } catch {
        /* lock vanished between checks: just retry */
      }
      if (Date.now() > deadline) throw new Error('could not get the log lock');
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 15);
    }
  }
  try {
    return fn();
  } finally {
    fs.rmSync(lock, { recursive: true, force: true });
  }
}

/** Append one event. `fields` must already be redacted. */
function append(fields, env = process.env) {
  const dir = logDir(env);
  fs.mkdirSync(path.join(dir, 'log'), { recursive: true, mode: 0o700 });
  return withLock(dir, () => {
    const prev = latestHash(dir);
    const entry = { v: 1, ts: new Date().toISOString(), ...fields };
    const line = JSON.stringify({ ...entry, prev, hash: hashOf(prev, entry) });
    fs.appendFileSync(dayFile(dir, entry.ts.slice(0, 10)), line + '\n', { mode: 0o600 });
    return line;
  });
}

/** Read entries for the given days (all days if none given). */
function read(dir, days) {
  const out = [];
  for (const day of days || listDays(dir)) {
    const file = dayFile(dir, day);
    if (!fs.existsSync(file)) continue;
    for (const line of fs.readFileSync(file, 'utf8').split('\n').filter(Boolean)) out.push(JSON.parse(line));
  }
  return out;
}

/** Check the whole chain. Returns { ok, entries, days, head, problem? }. */
function verify(dir) {
  let expected = GENESIS;
  let entries = 0;
  const days = listDays(dir);
  for (const day of days) {
    const lines = fs.readFileSync(dayFile(dir, day), 'utf8').split('\n').filter(Boolean);
    for (let i = 0; i < lines.length; i++) {
      const where = `${day}.jsonl line ${i + 1}`;
      let parsed;
      try {
        parsed = JSON.parse(lines[i]);
      } catch {
        return { ok: false, entries, days: days.length, problem: `${where} is not valid JSON (edited by hand?)` };
      }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return { ok: false, entries, days: days.length, problem: `${where} is not a log entry (edited by hand?)` };
      }
      const { prev, hash, ...fields } = parsed;
      if (prev !== expected) {
        return {
          ok: false,
          entries,
          days: days.length,
          problem: `${where} doesn't follow the entry before it: something was removed, inserted or reordered just before this point`,
        };
      }
      if (hashOf(prev, fields) !== hash) {
        return { ok: false, entries, days: days.length, problem: `${where} was changed after it was recorded` };
      }
      // Each entry is written to the file for its own date, so a mismatch means a renamed file or a moved entry.
      const dated = String(fields.ts).slice(0, 10);
      if (dated !== day) {
        return { ok: false, entries, days: days.length, problem: `${where} is from ${dated}, so the file was renamed or the entry was moved` };
      }
      expected = hash;
      entries += 1;
    }
  }
  return { ok: true, entries, days: days.length, head: expected };
}

module.exports = { logDir, append, read, verify, listDays, today, GENESIS };
