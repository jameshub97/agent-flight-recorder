// All secrets and client names here are invented.

const test = require('node:test');
const assert = require('node:assert/strict');
const { redactSecrets, watchlistPatterns, redactClients } = require('../src/redact');
const { target } = require('../src/describe');

const R = '[REDACTED]';

test('redacts known token formats', () => {
  const fakes = [
    'ghp_' + 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8',
    'github_pat_' + '11ABCDEFG0123456789_abcdefghijklmnop',
    'sk-ant-' + 'api03-abcdefghijklmnopqrstuvwxyz012345',
    'xoxb-' + '1234567890-abcdefghij',
    'AKIA' + 'ABCDEFGHIJKLMNOP',
    'AIza' + 'SyA1234567890abcdefghijklmnopqrstu',
  ];
  for (const token of fakes) {
    const out = redactSecrets(`deploy --flag ${token} now`);
    assert.ok(!out.includes(token), `should hide ${token.slice(0, 6)}…: ${out}`);
  }
});

test('redacts bearer tokens and authorization headers', () => {
  const out = redactSecrets('curl -H "Authorization: Bearer abc.def.ghi123456" https://api.example.invalid');
  assert.ok(!out.includes('abc.def.ghi123456'), out);
  assert.match(out, /Authorization: Bearer \[REDACTED\]/);
});

test('redacts credentials in URLs', () => {
  assert.equal(
    redactSecrets('git clone https://alex:hunter2@git.example.invalid/repo.git'),
    `git clone https://${R}@git.example.invalid/repo.git`,
  );
});

test('redacts sensitive NAME=value pairs and flags', () => {
  assert.equal(redactSecrets('API_TOKEN=abc123 npm run deploy'), `API_TOKEN=${R} npm run deploy`);
  assert.equal(redactSecrets('export DB_PASSWORD="p@ss word"'), `export DB_PASSWORD=${R}`);
  assert.equal(redactSecrets('tool --password hunter2 --verbose'), `tool --password ${R} --verbose`);
  assert.equal(redactSecrets('tool --api-key=xyz'), `tool --api-key=${R}`);
});

test('redacts long random-looking strings but keeps git hashes', () => {
  const random = 'Zx9' + 'Q2w8E4r6T1y3U5i7O9p0A2s4D6f8G0h';
  assert.equal(redactSecrets(`echo ${random}`), `echo ${R}`);
  const sha = '9e945be1c3a2f4d5e6b7a8c9d0e1f2a3b4c5d6e7';
  assert.equal(redactSecrets(`git show ${sha}`), `git show ${sha}`);
});

test('leaves ordinary commands and paths alone', () => {
  for (const cmd of [
    'npm test',
    'git status && git diff --stat',
    'ls -la /Users/demo/Documents/coding_work/prompt-guard/bin',
    'node --test test/redact.test.js',
    'grep -rn "session_id" src/',
  ]) {
    assert.equal(redactSecrets(cmd), cmd);
  }
});

test('replaces watchlist terms with [CLIENT], however they are written', () => {
  const patterns = watchlistPatterns(['Acme Freight', 'Acme', 'Jo Bloggs']);
  assert.equal(redactClients('/Users/demo/Clients/acme-freight/notes.md', patterns), '/Users/demo/Clients/[CLIENT]/notes.md');
  assert.equal(redactClients('email jo.bloggs about ACME', patterns), 'email [CLIENT] about [CLIENT]');
  assert.equal(redactClients('acmeish and freighters', patterns), 'acmeish and freighters');
});

test('target() records where, never contents', () => {
  const write = target('Write', { file_path: '/tmp/x.md', content: 'TOP SECRET CONTENT' });
  assert.equal(write, '/tmp/x.md');
  const edit = target('Edit', { file_path: '/tmp/x.md', old_string: 'aaa', new_string: 'SECRET EDIT' });
  assert.ok(!edit.includes('SECRET'));
  assert.equal(target('WebFetch', { url: 'https://example.invalid/reset?token=abc123', prompt: 'x' }), 'https://example.invalid');
  assert.equal(target('WebSearch', { query: 'Acme Freight layoffs' }), '(query not recorded)');
  assert.equal(target('mcp__slack__send', { text: 'hello' }), '');
});

test('command modes: redacted (default), name, off', () => {
  const cmd = 'API_TOKEN=abc npm run deploy && git push';
  assert.equal(target('Bash', { command: cmd }), `API_TOKEN=${R} npm run deploy && git push`);
  // "name" mode must skip the VAR=value prefix, not record it as the program.
  assert.equal(target('Bash', { command: cmd }, { commands: 'name' }), 'npm && git');
  assert.equal(target('Bash', { command: cmd }, { commands: 'off' }), '(command not recorded)');
});

// Gaps found by the audit (AUDIT.md). Each test names the row it covers.

test("command mode 'name' records program names only, never parts of quoted text or heredocs (AUDIT 2a)", () => {
  const name = (command) => target('Bash', { command }, { commands: 'name' });
  assert.equal(name('DB_PASSWORD="correct horse battery staple" psql -h db.example.invalid'), 'psql');
  assert.equal(name("grep 'x; hunter2' config.ini && npm test"), 'grep && npm');
  assert.equal(name("echo 'a | quiet word' | wc -l"), 'echo | wc');
  assert.equal(name("cat > notes.md <<'EOF'\nMeeting; discount agreed | confidential\nEOF"), 'cat');
});

test('replaces watchlist terms in the other forms prompt-guard catches (AUDIT 5b)', () => {
  const patterns = watchlistPatterns(['Acme Freight', 'Bramble']);
  const cases = [
    ['/work/Clients/AcmeFreight/plan.md', '/work/Clients/[CLIENT]/plan.md'], // run together
    ['https://www.acmefreight.example', 'https://www.[CLIENT].example'],
    ['/work/notes/acme-freights-2026.md', '/work/notes/[CLIENT]-2026.md'], // plural
    ['/work/src/BrambleClient.js', '/work/src/[CLIENT]Client.js'], // camelCase
    ['curl "https://crm.example.invalid/search?q=Acme%20Freight"', 'curl "https://crm.example.invalid/search?q=[CLIENT]"'],
    ['/work/Ac\u00adme Freight/x.md', '/work/[CLIENT]/x.md'], // invisible soft hyphen
  ];
  for (const [text, want] of cases) assert.equal(redactClients(text, patterns), want);
  // Still whole words: a single word stays exact, and a longer word isn't a match.
  assert.equal(redactClients('brambles at acmefreightliner', patterns), 'brambles at acmefreightliner');
});

test('replaces watchlist terms inside regex search patterns (AUDIT 5c)', () => {
  const clientPatterns = watchlistPatterns(['Acme Freight', 'Bramble']);
  assert.equal(target('Grep', { pattern: '\\bbramble\\b', path: '/work' }, { clientPatterns }), '"\\b[CLIENT]\\b" in /work');
  assert.equal(target('Grep', { pattern: 'Acme\\s+Freight', path: '/work' }, { clientPatterns }), '"[CLIENT]" in /work');
});
