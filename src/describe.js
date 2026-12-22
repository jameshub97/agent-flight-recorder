// Turn a Claude Code hook event into a short, safe description.
//
// Records WHAT the agent did and WHERE, never the content: no file contents,
// no edits, no tool output, no web pages, no search queries.

const os = require('os');
const { redactSecrets, redactClients } = require('./redact');

const MAX = 300;
const home = os.homedir();

const tidyPath = (p) => (p && home && p.startsWith(home) ? '~' + p.slice(home.length) : p);
const clip = (s) => (s.length > MAX ? s.slice(0, MAX - 1) + '…' : s);

// Heredoc bodies ("cat > notes.md <<'EOF' … EOF") are usually file contents, so they're never
// kept. `replace(word, ended)` gives the lines to keep instead of each body and its end line.
const HEREDOC = /(?<!<)<<(?!<)(-?)[ \t]*\\?(["']?)([A-Za-z_][\w.-]*)\2/g;

function dropHeredocs(command, replace) {
  const lines = String(command).split('\n');
  const out = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i++];
    out.push(line);
    for (const [, dash, , word] of line.matchAll(HEREDOC)) {
      if (i >= lines.length) break; // nothing follows, so it isn't a heredoc
      let ended = false;
      while (i < lines.length && !ended) {
        const body = lines[i++].replace(/\r$/, '');
        ended = (dash ? body.replace(/^\t+/, '') : body) === word;
      }
      out.push(...replace(word, ended));
    }
  }
  return out.join('\n');
}

const OPERATORS = new Set(['&&', '||', ';', '|']);

// "name" mode: just the programs, so "git status && npm test" is "git && npm". The command is
// read the way a shell reads it, so words inside quotes or a heredoc are never taken for
// programs, and leading VAR=value assignments are skipped ("API_TOKEN=abc npm run x" is "npm").
function programs(command) {
  const s = dropHeredocs(command, () => []);
  const out = [];
  let words = [];
  let word = null; // the word being read, or null between words
  let quote = null;
  const endWord = () => {
    if (word !== null) words.push(word);
    word = null;
  };
  const endCommand = (op) => {
    endWord();
    const program = words.find((w) => !/^[A-Za-z_][A-Za-z0-9_]*=/.test(w));
    words = [];
    if (program) out.push(program);
    if (op && out.length && !OPERATORS.has(out[out.length - 1])) out.push(op);
  };
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quote) {
      if (c === quote) quote = null;
      else if (c === '\\' && quote === '"' && i + 1 < s.length) word += s[++i];
      else word += c;
    } else if (c === '"' || c === "'") {
      quote = c;
      word = word ?? '';
    } else if (c === '\\') {
      if (s[i + 1] === '\n') i++; // a line continuation
      else if (i + 1 < s.length) word = (word ?? '') + s[++i];
    } else if (c === '#' && word === null) {
      while (i + 1 < s.length && s[i + 1] !== '\n') i++; // a comment
    } else if ((c === '&' || c === '|') && s[i + 1] === c) {
      endCommand(c + c);
      i++;
    } else if (c === '|' && s[i - 1] !== '>') {
      endCommand('|');
      if (s[i + 1] === '&') i++; // "|&" pipes errors too
    } else if (c === ';' || c === '\n') {
      endCommand(';');
    } else if (/\s/.test(c) || c === '(' || c === ')' || c === '`') {
      endWord();
    } else {
      word = (word ?? '') + c; // includes redirections such as 2>&1
    }
  }
  endCommand();
  while (OPERATORS.has(out[out.length - 1])) out.pop();
  return out.join(' ').replace(/\s+/g, ' ').trim();
}

function commandText(command, mode) {
  const m = String(mode || '').trim().toLowerCase() || 'redacted';
  if (m === 'redacted') {
    // The full command, with secrets removed and heredoc bodies left out.
    return redactSecrets(dropHeredocs(command, (word, ended) => ['(contents not recorded)', ...(ended ? [word] : [])]));
  }
  if (m === 'name') return redactSecrets(programs(command));
  return '(command not recorded)'; // "off", and any value we don't recognise: record less, not more
}

function originOnly(url) {
  try {
    return new URL(url).origin; // never the path or query string, which can carry tokens
  } catch {
    return '(url not recorded)';
  }
}

/** What the tool was pointed at. Returns a short string, already safe to store. */
function target(toolName, input = {}, { commands = 'redacted', clientPatterns = [], found } = {}) {
  let t;
  switch (toolName) {
    case 'Read':
    case 'Write':
    case 'Edit':
    case 'MultiEdit':
      t = tidyPath(input.file_path || '');
      break;
    case 'NotebookEdit':
      t = tidyPath(input.notebook_path || '');
      break;
    case 'Glob':
      t = `${input.pattern || ''}${input.path ? ` in ${tidyPath(input.path)}` : ''}`;
      break;
    case 'Grep':
      t = `"${redactSecrets(input.pattern || '')}"${input.path ? ` in ${tidyPath(input.path)}` : ''}`;
      break;
    case 'Bash':
      t = commandText(input.command || '', commands);
      break;
    case 'WebFetch':
      t = originOnly(input.url);
      break;
    case 'WebSearch':
      t = '(query not recorded)';
      break;
    case 'Task':
    case 'Agent':
      t = redactSecrets(input.description || 'subagent');
      break;
    case 'TodoWrite':
      t = 'updated the to-do list';
      break;
    default:
      t = ''; // MCP and other tools: the tool name alone
  }
  return clip(redactClients(t, clientPatterns, found));
}

module.exports = { target, tidyPath };
