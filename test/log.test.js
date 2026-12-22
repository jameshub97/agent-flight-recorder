// Hook and log tests: run the hook the way Claude Code does (JSON on stdin),
// then check the log, the chain and the CLI. Invented data only.

const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync, spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const HOOK = path.join(ROOT, 'bin', 'claude-hook.js');
const AFR = path.join(ROOT, 'bin', 'afr.js');
const TIMEOUT = 15000; // every child process gets closed stdin and is stopped after this, so no test can hang

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'afr-'));
  const watchlist = path.join(dir, 'watchlist.txt');
  fs.writeFileSync(watchlist, '[Acme Freight]\nAcme Freight\n');
  const env = { ...process.env, FLIGHT_RECORDER_DIR: path.join(dir, 'rec'), FLIGHT_RECORDER_WATCHLIST: watchlist };
  const hook = (input) => spawnSync('node', [HOOK], { input: JSON.stringify(input), env, encoding: 'utf8', timeout: TIMEOUT });
  const afr = (...args) => spawnSync('node', [AFR, ...args], { input: '', env, encoding: 'utf8', timeout: TIMEOUT });
  const logFiles = () => fs.readdirSync(path.join(dir, 'rec', 'log')).sort().map((f) => path.join(dir, 'rec', 'log', f));
  const lines = () => logFiles().flatMap((f) => fs.readFileSync(f, 'utf8').split('\n').filter(Boolean));
  return { dir, env, hook, afr, logFiles, lines };
}

const pre = (tool, input, id) => ({
  hook_event_name: 'PreToolUse', session_id: 'sess-1234abcd', cwd: '/work/app', tool_name: tool, tool_input: input, tool_use_id: id,
});
const post = (tool, input, id) => ({ ...pre(tool, input, id), hook_event_name: 'PostToolUse', tool_response: { content: 'SECRET OUTPUT' } });

// A three-day log written by version 0.1.0 (invented data). It passes 0.1.0's own `afr verify`.
const OLD_LOG = {
  '2026-12-01': [
    '{"v":1,"ts":"2026-12-01T09:14:02.000Z","event":"session-start","session":"sess-old-0001","project":"/work/app","target":"startup","prev":"genesis","hash":"01d99e2be80855fa90dd6f20dfe86c7b3e5dcfa5c86e87cdba1f8adf027eaf26"}',
    '{"v":1,"ts":"2026-12-01T09:14:20.000Z","event":"attempt","session":"sess-old-0001","project":"/work/app","tool":"Read","target":"/work/app/src/export.js","id":"toolu_old_1","prev":"01d99e2be80855fa90dd6f20dfe86c7b3e5dcfa5c86e87cdba1f8adf027eaf26","hash":"0bb6781b85abf6c26563d4aa96e8c4c415a05d05461eedccb0d84959ff525d4b"}',
  ],
  '2026-12-02': [
    '{"v":1,"ts":"2026-12-02T10:02:11.000Z","event":"attempt","session":"sess-old-0001","project":"/work/app","tool":"Bash","target":"npm test","id":"toolu_old_2","prev":"0bb6781b85abf6c26563d4aa96e8c4c415a05d05461eedccb0d84959ff525d4b","hash":"02b4e1464b6e2071341e977100d89d4fc532c2925c008ad9fc6aa4f25ae27e25"}',
    '{"v":1,"ts":"2026-12-02T10:02:15.000Z","event":"done","session":"sess-old-0001","project":"/work/app","tool":"Bash","target":"npm test","id":"toolu_old_2","prev":"02b4e1464b6e2071341e977100d89d4fc532c2925c008ad9fc6aa4f25ae27e25","hash":"6d80a5433b22e09d5786ca26b3f1927663c64d02a2401bd4394a3fd266a3f90d"}',
  ],
  '2026-12-04': [
    '{"v":1,"ts":"2026-12-04T16:40:00.000Z","event":"attempt","session":"sess-old-0001","project":"/work/app","tool":"Edit","target":"/work/app/src/export.js","id":"toolu_old_3","prev":"6d80a5433b22e09d5786ca26b3f1927663c64d02a2401bd4394a3fd266a3f90d","hash":"9f6fba8c6d140c373a80979c09cfcb38a7635e56a4e2bbc0250dc1aaa14a03c1"}',
    '{"v":1,"ts":"2026-12-04T16:40:01.000Z","event":"done","session":"sess-old-0001","project":"/work/app","tool":"Edit","target":"/work/app/src/export.js","id":"toolu_old_3","prev":"9f6fba8c6d140c373a80979c09cfcb38a7635e56a4e2bbc0250dc1aaa14a03c1","hash":"5b765dbcf69b553e98a108c9acc271bdb81312031cf53bcb1e36324ab87f9053"}',
  ],
};

function writeOldLog(dir) {
  const logDir = path.join(dir, 'rec', 'log');
  fs.mkdirSync(logDir, { recursive: true });
  for (const [day, lines] of Object.entries(OLD_LOG)) fs.writeFileSync(path.join(logDir, `${day}.jsonl`), lines.join('\n') + '\n');
  return logDir;
}

test('records an attempt and its completion, and never prints or blocks', () => {
  const { hook, lines } = setup();
  const a = hook(pre('Read', { file_path: '/work/app/README.md' }, 't1'));
  const b = hook(post('Read', { file_path: '/work/app/README.md' }, 't1'));
  for (const r of [a, b]) {
    assert.equal(r.status, 0);
    assert.equal(r.stdout, ''); // hook output can be read by Claude Code, so print nothing
  }
  const entries = lines().map((l) => JSON.parse(l));
  assert.deepEqual(entries.map((e) => e.event), ['attempt', 'done']);
  assert.equal(entries[0].target, '/work/app/README.md');
  assert.ok(!lines().join('\n').includes('SECRET OUTPUT'));
});

test('never stores file contents, edits or secrets', () => {
  const { hook, lines } = setup();
  hook(pre('Write', { file_path: '/work/app/a.txt', content: 'CONTENT-NEVER-STORED' }, 'w1'));
  hook(pre('Edit', { file_path: '/work/app/a.txt', old_string: 'x', new_string: 'EDIT-NEVER-STORED' }, 'e1'));
  hook(pre('Bash', { command: 'API_TOKEN=tok_live_123 ./deploy.sh' }, 'b1'));
  const all = lines().join('\n');
  for (const s of ['CONTENT-NEVER-STORED', 'EDIT-NEVER-STORED', 'tok_live_123']) assert.ok(!all.includes(s), s);
});

test('replaces watchlist terms in paths and commands', () => {
  const { hook, lines } = setup();
  hook({ ...pre('Read', { file_path: '/work/Clients/Acme-Freight/plan.md' }, 'r1'), cwd: '/work/acme freight' });
  const e = JSON.parse(lines()[0]);
  assert.equal(e.target, '/work/Clients/[CLIENT]/plan.md');
  assert.equal(e.project, '/work/[CLIENT]');
});

test('bad input is logged as an error, and the agent is never interrupted', () => {
  const { dir, env } = setup();
  const r = spawnSync('node', [HOOK], { input: 'not json', env, encoding: 'utf8', timeout: TIMEOUT });
  assert.equal(r.status, 0);
  assert.equal(r.stdout, '');
  assert.ok(fs.readFileSync(path.join(dir, 'rec', 'errors.log'), 'utf8').length > 0);
});

test('verify passes on an untouched log', () => {
  const { hook, afr } = setup();
  for (let i = 0; i < 5; i++) hook(pre('Bash', { command: `echo ${i}` }, `x${i}`));
  const r = afr('verify');
  assert.equal(r.status, 0, r.stdout);
  assert.match(r.stdout, /OK: 5 entries/);
});

test('verify catches an edited entry', () => {
  const { hook, afr, logFiles } = setup();
  for (let i = 0; i < 3; i++) hook(pre('Bash', { command: `echo ${i}` }, `x${i}`));
  const file = logFiles()[0];
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('echo 1', 'echo 9'));
  const r = afr('verify');
  assert.equal(r.status, 1);
  assert.match(r.stdout, /line 2 was changed/);
});

test('verify catches a removed entry', () => {
  const { hook, afr, logFiles } = setup();
  for (let i = 0; i < 3; i++) hook(pre('Bash', { command: `echo ${i}` }, `x${i}`));
  const file = logFiles()[0];
  const kept = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean);
  kept.splice(1, 1);
  fs.writeFileSync(file, kept.join('\n') + '\n');
  const r = afr('verify');
  assert.equal(r.status, 1);
  assert.match(r.stdout, /removed, inserted or reordered/);
});

test('verify catches a whole day deleted from the middle', () => {
  const { afr, dir } = setup();
  const logDir = writeOldLog(dir); // three real days (renaming files to fake days now counts as tampering)
  assert.equal(afr('verify').status, 0);
  fs.unlinkSync(path.join(logDir, '2026-12-02.jsonl'));
  assert.equal(afr('verify').status, 1);
});

test('parallel hooks keep the chain intact', { timeout: 2 * TIMEOUT }, async () => {
  const { env, afr, lines } = setup();
  const runs = Array.from({ length: 20 }, (_, i) =>
    new Promise((resolve) => {
      const child = spawn('node', [HOOK], { env, timeout: TIMEOUT });
      child.on('exit', resolve);
      child.stdin.end(JSON.stringify(pre('Read', { file_path: `/work/app/f${i}.md` }, `p${i}`)));
    }),
  );
  await Promise.all(runs);
  assert.equal(lines().length, 20);
  assert.equal(afr('verify').status, 0);
});

test('show marks actions that started but never completed', () => {
  const { hook, afr } = setup();
  hook({ hook_event_name: 'SessionStart', session_id: 'sess-1234abcd', cwd: '/work/app', source: 'startup' });
  hook(pre('Read', { file_path: '/work/app/ok.md' }, 'ok1'));
  hook(post('Read', { file_path: '/work/app/ok.md' }, 'ok1'));
  hook(pre('Read', { file_path: '/work/Clients/blocked.md' }, 'no1')); // blocked: no PostToolUse
  const r = afr('show');
  assert.equal(r.status, 0);
  assert.match(r.stdout, /started \(startup\)/);
  assert.match(r.stdout, /✗ .*Read +\/work\/Clients\/blocked\.md/);
  assert.doesNotMatch(r.stdout, /✗ .*ok\.md/);
});

test('summary lists files changed and actions that did not complete', () => {
  const { hook, afr } = setup();
  hook(pre('Edit', { file_path: '/work/app/a.js', old_string: '1', new_string: '2' }, 'e1'));
  hook(post('Edit', { file_path: '/work/app/a.js', old_string: '1', new_string: '2' }, 'e1'));
  hook(pre('Bash', { command: 'rm -rf build' }, 'b1'));
  const r = afr('summary');
  assert.match(r.stdout, /Actions: 2 +Didn't complete: 1/);
  assert.match(r.stdout, /^Touched something on your watchlist: 0 actions$/m);
  assert.match(r.stdout, /Files changed \(1\):\n {2}\/work\/app\/a\.js/);
});

test('log files are readable only by you', { skip: process.platform === 'win32' }, () => {
  const { hook, logFiles } = setup();
  hook(pre('Read', { file_path: '/x' }, 'm1'));
  assert.equal(fs.statSync(logFiles()[0]).mode & 0o777, 0o600);
});

test('a watchlisted path sets the client flag, and the term itself is never stored', () => {
  const { hook, lines } = setup();
  hook(pre('Read', { file_path: '/work/Clients/Acme Freight/plan.md' }, 'r1'));
  hook(pre('Read', { file_path: '/work/app/README.md' }, 'r2'));
  const [flagged, plain] = lines().map((l) => JSON.parse(l));
  assert.equal(flagged.client, true);
  assert.equal(flagged.target, '/work/Clients/[CLIENT]/plan.md');
  assert.ok(!('client' in plain)); // no match, no field
  assert.ok(!/acme|freight/i.test(lines().join('\n')));
});

test('verify passes on logs with and without the client flag, and the flag is fingerprinted', () => {
  const { dir, hook, afr, logFiles } = setup();
  writeOldLog(dir); // written before the flag existed
  hook(pre('Read', { file_path: '/work/Clients/acme-freight/plan.md' }, 'n1'));
  hook(pre('Read', { file_path: '/work/app/README.md' }, 'n2'));
  const r = afr('verify');
  assert.equal(r.status, 0, r.stdout);
  assert.match(r.stdout, /OK: 8 entries across 4 day\(s\)/);
  const file = logFiles().at(-1);
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace(',"client":true', ''));
  assert.equal(afr('verify').status, 1);
});

test('summary counts actions that touched the watchlist, and show --client lists only those', () => {
  const { hook, afr } = setup();
  hook(pre('Read', { file_path: '/work/Clients/Acme Freight/plan.md' }, 'c1'));
  hook(post('Read', { file_path: '/work/Clients/Acme Freight/plan.md' }, 'c1'));
  hook(pre('Bash', { command: 'ls ~/Clients/acme-freight' }, 'c2'));
  hook(pre('Read', { file_path: '/work/app/README.md' }, 'c3'));
  assert.match(afr('summary').stdout, /^Touched something on your watchlist: 2 actions$/m);
  const shown = afr('show', '--client').stdout;
  assert.match(shown, /Read +\/work\/Clients\/\[CLIENT\]\/plan\.md/);
  assert.match(shown, /Bash +ls ~\/Clients\/\[CLIENT\]/);
  assert.doesNotMatch(shown, /README/);
});

// Gaps found by the audit (AUDIT.md). Each test names the row it covers.

test('a file written through Bash keeps the command but not the contents (AUDIT 1a)', () => {
  const { hook, lines } = setup();
  const command = "cat > /work/app/notes.md <<'EOF'\nCONTENT-NEVER-STORED\nsecond line\nEOF";
  hook(pre('Bash', { command }, 'h1'));
  const e = JSON.parse(lines()[0]);
  assert.ok(!lines().join('\n').includes('CONTENT-NEVER-STORED'), e.target);
  assert.ok(e.target.startsWith("cat > /work/app/notes.md <<'EOF'"), e.target);
});

test('an unexpected FLIGHT_RECORDER_COMMANDS value records less, not more (AUDIT 2b)', () => {
  for (const value of ['OFF', 'Off', ' off ', 'none']) {
    const { env, lines } = setup();
    const input = JSON.stringify(pre('Bash', { command: 'deploy --notes "rotate keys tonight"' }, 'c1'));
    spawnSync('node', [HOOK], { input, env: { ...env, FLIGHT_RECORDER_COMMANDS: value }, encoding: 'utf8', timeout: TIMEOUT });
    assert.equal(JSON.parse(lines()[0]).target, '(command not recorded)', `FLIGHT_RECORDER_COMMANDS=${JSON.stringify(value)}`);
  }
});

test('watchlist terms are replaced in tool names too (AUDIT 5a)', () => {
  const { hook, lines } = setup();
  hook(pre('mcp__acme-freight-crm__search', { query: 'open invoices' }, 'm1')); // MCP servers are named by the user
  assert.equal(JSON.parse(lines()[0]).tool, 'mcp__[CLIENT]-crm__search');
  assert.ok(!/acme|freight/i.test(lines().join('\n')));
});

test('verify catches a day file renamed to another date, or an entry moved to another day (AUDIT 6a)', () => {
  {
    const { dir, afr } = setup();
    const logDir = writeOldLog(dir);
    assert.equal(afr('verify').status, 0);
    // The 2nd's activity would show under the 3rd, and nothing under the 2nd.
    fs.renameSync(path.join(logDir, '2026-12-02.jsonl'), path.join(logDir, '2026-12-03.jsonl'));
    const r = afr('verify');
    assert.equal(r.status, 1, r.stdout);
    assert.match(r.stdout, /2026-12-03\.jsonl line 1/);
  }
  {
    const { dir, afr } = setup();
    const logDir = writeOldLog(dir);
    const first = OLD_LOG['2026-12-01'];
    fs.writeFileSync(path.join(logDir, '2026-12-01.jsonl'), first.slice(0, -1).join('\n') + '\n');
    fs.writeFileSync(path.join(logDir, '2026-12-02.jsonl'), [first.at(-1), ...OLD_LOG['2026-12-02']].join('\n') + '\n');
    const r = afr('verify');
    assert.equal(r.status, 1, r.stdout);
    assert.match(r.stdout, /2026-12-02\.jsonl line 1/);
  }
});

test('verify reports a line that is not a log entry, rather than crashing (AUDIT 6b)', () => {
  const { dir, afr } = setup();
  const logDir = writeOldLog(dir);
  const [a, b] = OLD_LOG['2026-12-02'];
  fs.writeFileSync(path.join(logDir, '2026-12-02.jsonl'), [a, 'null', b].join('\n') + '\n');
  const r = afr('verify');
  assert.equal(r.status, 1);
  assert.match(r.stdout, /Problem: 2026-12-02\.jsonl line 2 /);
  assert.equal(r.stderr, '');
});

test('a very long command does not hold up the agent (AUDIT 7a)', () => {
  const { env, lines } = setup();
  const command = `echo ${'auth.session.token.'.repeat(1700)}`; // about 32 KB
  const input = JSON.stringify(pre('Bash', { command }, 'long1'));
  const r = spawnSync('node', [HOOK], { input, env, encoding: 'utf8', timeout: 5000 });
  assert.equal(r.signal, null, 'the hook was still running after 5 seconds');
  assert.equal(r.status, 0);
  assert.equal(lines().length, 1);
});
