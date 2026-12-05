// Whether a script's text runs a git commit, merge, cherry-pick, revert or rebase: git-guard's check of the scripts a
// writer runs (#280). Only code that runs git counts: a shell line whose command is git (or names git after xargs, env
// or the like), and git in the literal arguments of an exec, spawn or subprocess call. Comments, prose and strings
// handed to anything else do not, so the hooks' own sources, tests and fixtures run. A command built from variables or
// string concatenation is not read: an honest-mistake guard, not a full parser (CLAUDE.md, The guards' promise).
import { analyze, shellScripts } from './lib.mjs';

export const COMMITTING = new Set(['commit', 'merge', 'cherry-pick', 'revert', 'rebase']);
export const isGitWord = (w) => /^(?:.*[\\/])?git(?:\.exe)?$/i.test(w);

// git's own options before the verb that take the next word as their value (as lib.mjs's analyze reads them).
const GIT_VALUED = new Set(['-C', '-c', '--git-dir', '--work-tree', '--namespace', '--exec-path']);

/** The verb of the git command in `words` (words[0] is git), else undefined. */
function gitVerb(words) {
  for (let i = 1; i < words.length; i += 1) {
    if (GIT_VALUED.has(words[i])) i += 1;
    else if (!words[i].startsWith('-')) return words[i];
  }
  return undefined;
}

/** `text` without its shell comments: a `#` that starts a word, outside quotes, to the end of its line. */
function dropShellComments(text) {
  let out = '';
  let quote = null;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (quote) {
      if (c === '\\' && quote === '"') {
        out += c + (text[i + 1] ?? '');
        i += 1;
        continue;
      }
      if (c === quote) quote = null;
      out += c;
    } else if (c === "'" || c === '"') {
      quote = c;
      out += c;
    } else if (c === '#' && (i === 0 || /\s/.test(text[i - 1]))) {
      const nl = text.indexOf('\n', i);
      if (nl === -1) break;
      i = nl - 1;
    } else {
      out += c;
    }
  }
  return out;
}

// Commands that print their words, so a git named among them is text.
const PRINTERS = new Set(['echo', 'printf', 'write-host', 'write-output', 'write-error', 'write-warning', 'write-verbose', 'write-information']);

/** Whether shell (or PowerShell) text runs a committing git verb, directly or in a wrapper shell's script. */
export function shellCommits(text, dir) {
  for (const s of shellScripts(dropShellComments(text), dir)) {
    for (const seg of analyze(s.command, s.cwd)) {
      if (COMMITTING.has(seg.git?.sub)) return true;
      // `xargs git commit`, `time git merge`: git as a later word of the line runs it all the same, except after a
      // command that only prints its words (`echo then git commit`).
      if (PRINTERS.has(seg.name)) continue;
      if (seg.words.some((w, i) => i > 0 && isGitWord(w) && COMMITTING.has(gitVerb(seg.words.slice(i))))) return true;
    }
  }
  return false;
}

// ---------- code: JavaScript and TypeScript, Python, Perl ----------

// After these words a `/` starts a regular expression, not a division.
const REGEX_AFTER_WORD = new Set(['return', 'typeof', 'case', 'in', 'of', 'new', 'delete', 'void', 'throw', 'else', 'do', 'yield', 'await']);
const ESCAPES = { n: '\n', t: '\t', r: '\r' };
const NAME = /[A-Za-z_$][\w$]*/y;

/**
 * The tokens of source text: strings `{ s }` (a Perl backtick string also has `run: true`), names `{ id }` and
 * punctuation `{ p }`, with comments dropped. `lang`: 'js' (JavaScript and TypeScript), 'py' or 'perl'.
 */
function tokens(text, lang) {
  const out = [];
  const n = text.length;
  let i = text.startsWith('#!') ? text.indexOf('\n') + 1 || n : 0; // a shebang line
  const lineEnd = (k) => {
    const e = text.indexOf('\n', k);
    return e === -1 ? n : e;
  };
  /** The string starting at `k` with quote `q`: { s, end } (end: the index after its closing quote). */
  const readString = (k, q) => {
    let j = k + q.length;
    let s = '';
    while (j < n && !text.startsWith(q, j)) {
      const c = text[j];
      if (c === '\\') {
        s += ESCAPES[text[j + 1]] ?? text[j + 1] ?? '';
        j += 2;
      } else if (q === '`' && lang === 'js' && text.startsWith('${', j)) {
        j = skipBraces(j + 2);
        s += '${}';
      } else if (c === '\n' && q.length === 1 && q !== '`') {
        break; // an unclosed one-line string ends at its line, so one stray quote cannot swallow the file
      } else {
        s += c;
        j += 1;
      }
    }
    return { s, end: Math.min(n, j + q.length) };
  };
  /** The index after the `}` closing a template's `${`, from `k` just inside it. */
  const skipBraces = (k) => {
    let depth = 1;
    while (k < n && depth) {
      const c = text[k];
      if (c === '"' || c === "'" || c === '`') {
        k = readString(k, c).end;
        continue;
      }
      if (c === '{') depth += 1;
      else if (c === '}') depth -= 1;
      k += 1;
    }
    return k;
  };
  const regexAllowed = () => {
    const last = out.at(-1);
    if (!last) return true;
    if (last.id !== undefined) return REGEX_AFTER_WORD.has(last.id);
    return last.p !== undefined && !/[)\]}]/.test(last.p);
  };
  /** The index after the regular expression literal starting at `k`, or -1 when none closes on its line. */
  const skipRegex = (k) => {
    let inClass = false;
    for (let j = k + 1; j < n; j += 1) {
      const c = text[j];
      if (c === '\n') return -1;
      if (c === '\\') j += 1;
      else if (c === '[') inClass = true;
      else if (c === ']') inClass = false;
      else if (c === '/' && !inClass) {
        let e = j + 1;
        while (e < n && /[a-z]/i.test(text[e])) e += 1;
        return e;
      }
    }
    return -1;
  };
  while (i < n) {
    const c = text[i];
    if (c === ' ' || c === '\t' || c === '\r' || c === '\n') {
      i += 1;
    } else if (lang === 'js' && text.startsWith('//', i)) {
      i = lineEnd(i);
    } else if (lang === 'js' && text.startsWith('/*', i)) {
      const e = text.indexOf('*/', i + 2);
      i = e === -1 ? n : e + 2;
    } else if (lang !== 'js' && c === '#') {
      i = lineEnd(i);
    } else if (lang === 'js' && c === '/' && regexAllowed() && skipRegex(i) !== -1) {
      i = skipRegex(i);
      out.push({ p: 'regex' });
    } else if (c === '"' || c === "'" || c === '`') {
      const q = lang === 'py' && text.startsWith(c.repeat(3), i) ? c.repeat(3) : c;
      const { s, end } = readString(i, q);
      out.push(lang === 'perl' && c === '`' ? { s, run: true } : { s });
      i = end;
    } else {
      NAME.lastIndex = i;
      const m = NAME.exec(text);
      if (m) {
        out.push({ id: m[0] });
        i += m[0].length;
      } else {
        out.push({ p: c });
        i += 1;
      }
    }
  }
  return out;
}

// The calls that run a program. Python's need their module before them (`subprocess.run`, `os.system`).
const JS_CALLS = new Set(['exec', 'execSync', 'execFile', 'execFileSync', 'spawn', 'spawnSync', 'execa', 'execaSync', 'execaCommand', 'execaCommandSync']);
const PY_CALLS = {
  subprocess: new Set(['run', 'call', 'check_call', 'check_output', 'Popen', 'getoutput', 'getstatusoutput']),
  os: new Set(['system', 'popen', 'execv', 'execve', 'execvp', 'execvpe', 'execl', 'execlp', 'execle', 'execlpe', 'spawnv', 'spawnvp', 'spawnl', 'spawnlp']),
};
const PY_BARE = new Set(['create_subprocess_exec', 'create_subprocess_shell']);
const PERL_CALLS = new Set(['system', 'exec']);

/** Whether the token at `k` names a call that runs a program. */
function runsProgram(toks, k, lang) {
  const id = toks[k].id;
  if (id === undefined) return false;
  if (lang === 'js') return JS_CALLS.has(id);
  if (lang === 'perl') return PERL_CALLS.has(id);
  if (PY_BARE.has(id)) return true;
  const module = toks[k - 1]?.p === '.' ? toks[k - 2]?.id : undefined;
  return Boolean(module && PY_CALLS[module]?.has(id));
}

/** The verb after a `'git'` word whose next token is at `k`: the first literal word that is not an option, else undefined. */
function argvVerb(toks, k) {
  let skip = false;
  for (; k < toks.length; k += 1) {
    const t = toks[k];
    if (t.p !== undefined && /^[,[\]()]$/.test(t.p)) continue; // the list's own punctuation
    if (skip) {
      skip = false;
      continue;
    }
    if (t.s === undefined) return undefined; // a variable or an expression: the verb can't be read
    if (GIT_VALUED.has(t.s)) skip = true;
    else if (!t.s.startsWith('-')) return t.s;
  }
  return undefined;
}

/**
 * Whether source code in `lang` runs a committing git verb in a call that runs a program: a string inside the `( ... )`
 * of such a call, or of Perl's `system LIST` up to its `;`. A name with no `(` after it (`import { execSync } from
 * ...`) is no call, so the text after it is not read as its arguments. One pass over the tokens, each string judged
 * once, so calls that never close cost no more than closed ones.
 */
export function codeCommits(text, lang, dir) {
  const toks = tokens(text, lang);
  const frames = []; // each open bracket: true for a call's argument list, false for any other; 'list' for Perl's
  let inCall = 0; // the open frames that are calls' arguments
  const close = () => {
    if (frames.pop()) inCall -= 1;
  };
  for (let k = 0; k < toks.length; k += 1) {
    const t = toks[k];
    if (t.run && shellCommits(t.s, dir)) return true; // a Perl backtick runs its text
    if (t.p === '(' || t.p === '[' || t.p === '{') {
      const call = t.p === '(' && k > 0 && runsProgram(toks, k - 1, lang);
      frames.push(call);
      if (call) inCall += 1;
    } else if (t.p === ')' || t.p === ']' || t.p === '}') {
      while (frames.at(-1) === 'list') close(); // a bracket closing round a Perl list ends it
      if (frames.length) close();
    } else if (t.p === ';') {
      while (frames.at(-1) === 'list') close();
    } else if (lang === 'perl' && toks[k + 1]?.p !== '(' && runsProgram(toks, k, lang)) {
      frames.push('list');
      inCall += 1;
    } else if (t.s !== undefined && inCall > 0) {
      if (isGitWord(t.s.trim()) ? COMMITTING.has(argvVerb(toks, k + 1)) : shellCommits(t.s, dir)) return true;
    }
  }
  return false;
}

/** Whether a script in `lang` ('sh' for shell and PowerShell, else as codeCommits) runs a committing git verb. */
export const scriptCommits = (text, lang, dir) => (lang === 'sh' ? shellCommits(text, dir) : codeCommits(text, lang, dir));
