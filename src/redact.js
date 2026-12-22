// Redaction: keep the log useful without turning it into a store of secrets
// or client details.
//
// - Secrets: tokens, keys, passwords and credentials in commands are replaced
//   with [REDACTED]. Pattern-based, so it's a strong default, not a guarantee.
// - Client details: if a prompt-guard watchlist exists, its terms are replaced
//   with [CLIENT] everywhere (paths, commands, patterns, tool names), matched the
//   way prompt-guard matches them, so a log can be shown to one client without
//   naming another.

const fs = require('fs');
const os = require('os');
const path = require('path');

const R = '[REDACTED]';

// Known token formats. Each is distinctive enough to redact on sight.
const TOKEN_PATTERNS = [
  /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/g, // GitHub
  /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g,
  /\bsk-[A-Za-z0-9_-]{16,}/g, // OpenAI / Anthropic style
  /\bxox[abposr]-[A-Za-z0-9-]{10,}/g, // Slack
  /\bAKIA[0-9A-Z]{16}\b/g, // AWS access key id
  /\bAIza[0-9A-Za-z_-]{30,}/g, // Google API key
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{4,}/g, // JWT
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g,
];

const SENSITIVE_NAME = '(?:token|secret|passw(?:or)?d|pwd|api[_-]?key|apikey|auth|credential|private[_-]?key|access[_-]?key|session|cookie)';
const SENSITIVE = new RegExp(SENSITIVE_NAME, 'i');

// NAME=value / name: value where the name looks sensitive (API_TOKEN=..., password: ...).
// A name is a whole run of letters, digits, "_", "." and "-" just before = or :. Taking whole
// runs, rather than trying every start inside them, keeps this fast on very long commands.
const NAME = /(?<![A-Za-z0-9_.-])[A-Za-z0-9_.-]+(?=\s*[=:])/g;
// (Skips values already handled: "Authorization: Bearer [REDACTED]" stays readable.)
const VALUE = /(\s*[=:]\s*)(?!(?:bearer|basic|token)\s|\[REDACTED\])("[^"]*"|'[^']*'|[^\s"';&|]+)/iy;

function redactNamedValues(s) {
  let out = '';
  let kept = 0;
  NAME.lastIndex = 0;
  for (let m; (m = NAME.exec(s)); ) {
    if (!SENSITIVE.test(m[0])) continue;
    VALUE.lastIndex = m.index + m[0].length;
    const v = VALUE.exec(s);
    if (!v) continue;
    out += s.slice(kept, VALUE.lastIndex - v[2].length) + R;
    kept = VALUE.lastIndex;
    NAME.lastIndex = kept;
  }
  return out + s.slice(kept);
}

function redactSecrets(text) {
  let s = String(text);
  for (const re of TOKEN_PATTERNS) s = s.replace(re, R);

  // Authorization headers and bearer tokens.
  s = s.replace(/(authorization\s*:\s*(?:bearer|basic|token)\s+)("[^"]*"|'[^']*'|[^\s"']+)/gi, `$1${R}`);
  s = s.replace(/(\bbearer\s+)([A-Za-z0-9._~+/=-]{8,})/gi, `$1${R}`);

  // Credentials inside URLs: https://user:pass@host. (Schemes are short; the limit keeps this fast.)
  s = s.replace(/([a-z][a-z0-9+.-]{0,31}:\/\/)[^\s/:@]+:[^\s/@]+@/gi, `$1${R}@`);

  s = redactNamedValues(s);

  // Command-line flags: --password x, --token=x, -p x is too ambiguous to touch.
  s = s.replace(
    /(--?(?:password|passwd|token|secret|api-?key|auth|key|private-key)(?:=|\s+))("[^"]*"|'[^']*'|[^\s"';&|]+)/gi,
    `$1${R}`,
  );

  // Long random-looking strings (a mix of letters and digits, 32+ characters).
  // Git commit hashes (hex, up to 40) are left alone because they're useful and not secret.
  s = s.replace(/[A-Za-z0-9+_-]{32,}={0,2}/g, (m) => {
    if (/^[0-9a-f]{7,40}$/i.test(m)) return m;
    if (!/[0-9]/.test(m) || !/[A-Za-z]/.test(m)) return m;
    return R;
  });

  return s;
}

/** Read a prompt-guard style watchlist: one term per line, # comments, [Client] headings. */
function loadWatchlist(env = process.env) {
  const file = env.FLIGHT_RECORDER_WATCHLIST || path.join(os.homedir(), '.prompt-guard', 'watchlist.txt');
  if (!fs.existsSync(file)) return [];
  return fs
    .readFileSync(file, 'utf8')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#') && !/^\[.+\]$/.test(l))
    .filter((l) => l.replace(/[^\p{L}\p{N}]/gu, '').length >= 2);
}

// Watchlist terms are matched the way prompt-guard matches them, so the same watchlist hides
// the same names: case, accents and punctuation don't matter, a multi-word term can be run
// together ("AcmeFreight") or plural, and a camelCase join is a word break ("BrambleClient").
const CAMEL = '\uE000'; // marks a camelCase join while matching; never left in the output

/** Text as the patterns see it: accents and invisible characters removed, camelCase joins marked. */
function forMatching(text) {
  return String(text)
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\p{Cf}/gu, '') // soft hyphens, zero-width spaces and other invisible formatting
    .replace(/(\p{Ll})(?=\p{Lu})/gu, `$1${CAMEL}`);
}

// Around and between words: punctuation, a camelCase join, a URL-encoded character
// ("Acme%20Freight") or a regex or shell escape ("\bAcme\s+Freight\b").
const ESCAPE = String.raw`\\[bBdDsSwWntrfv]|%[0-9A-Fa-f]{2}`;
const BREAK = String.raw`(?:${ESCAPE}|[^\p{L}\p{N}])`;
const START = String.raw`(?:(?<![\p{L}\p{N}])|(?<=${ESCAPE}))`;
const END = String.raw`(?![\p{L}\p{N}])`;

/** Build one case-insensitive regex per term. */
function watchlistPatterns(terms) {
  return [...terms]
    .sort((a, b) => b.length - a.length) // longest first, so "Acme Freight" wins over "Acme"
    .map((term) =>
      forMatching(term)
        .split(/[^\p{L}\p{N}]+/u)
        .filter(Boolean)
        .map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')),
    )
    .filter((words) => words.length)
    .map((words) => {
      // Multi-word terms also match run together and as a plural, as in prompt-guard.
      const body = words.length > 1 ? `${words.join(`${BREAK}*`)}s?` : words[0];
      return new RegExp(`${START}${body}${END}`, 'giu');
    });
}

/** Replace watchlist terms with [CLIENT]. If `found` is given, `found.client` becomes true when anything was replaced. */
function redactClients(text, patterns, found) {
  let s = forMatching(text);
  for (const re of patterns) {
    s = s.replace(re, () => {
      if (found) found.client = true;
      return '[CLIENT]';
    });
  }
  return s.split(CAMEL).join('');
}

module.exports = { redactSecrets, loadWatchlist, watchlistPatterns, redactClients, REDACTED: R };
