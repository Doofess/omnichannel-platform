// Shared helpers for the project's Claude Code hooks. Node built-ins only.
// The command parsing below reads what the guards' promise covers, not every shell spelling (CLAUDE.md, The guards'
// promise).
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

// ---------- input / output ----------

export function readInput() {
  try {
    const text = fs.readFileSync(0, 'utf8');
    return text.trim() ? JSON.parse(text) : {};
  } catch {
    return {};
  }
}

/** Print a PreToolUse deny decision. Exit code stays 0 so the JSON is honoured. */
export function printDeny(reason) {
  process.stdout.write(
    JSON.stringify({
      hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason },
    }),
  );
}

/** Print a PostToolUse block decision. */
export function printBlock(reason) {
  process.stdout.write(JSON.stringify({ decision: 'block', reason }));
}

export function warn(message) {
  process.stderr.write(`[hook warning] ${message}\n`);
}

/** stdin as `{ input }`, or `{ problem }` saying why it is no hook payload (empty, not JSON, not an object, no `tool_input` object). */
function readPayload() {
  let value;
  try {
    const text = fs.readFileSync(0, 'utf8');
    if (!text.trim()) return { problem: 'the hook payload is empty' };
    value = JSON.parse(text);
  } catch {
    return { problem: 'the hook payload is not valid JSON' };
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return { problem: 'the hook payload is not a JSON object' };
  if (!value.tool_input || typeof value.tool_input !== 'object') return { problem: 'the hook payload has no tool_input' };
  return { input: value };
}

/**
 * Run a PreToolUse handler: fn(input) returns a deny reason (string) or nothing.
 * failClosed: a crash, or a payload it cannot read, denies instead of letting the tool call through.
 */
export function runPre(fn, { failClosed = false } = {}) {
  let input;
  if (failClosed) {
    const read = readPayload();
    // Guard reason (#286): a cut-off or empty payload gives the guard nothing to judge, so a fail-closed guard refuses it.
    if (read.problem) return printDeny(`${read.problem}, so this guard cannot judge the call and refuses it. Retry the call; if it repeats, report it.`);
    input = read.input;
  } else input = readInput();
  let reason;
  try {
    reason = fn(input);
  } catch (err) {
    const error = err && err.message ? err.message : err;
    const hook = path.basename(process.argv[1] ?? 'this hook');
    // Guard reason (owner, 2026-12-04): a guard that crashes has judged nothing, so a fail-closed one refuses the call.
    if (failClosed) reason = `${hook} crashed (${error}), so it cannot judge this call and refuses it. Fix it in .claude/hooks (the throw may come from a module it imports) or report it.`;
    else warn(`${hook} crashed: ${error}`);
  }
  if (reason) printDeny(reason);
}

// ---------- paths ----------

/** Git Bash `/c/dev/x` and `/cygdrive/c/dev/x` become `C:/dev/x` on Windows. */
export function normalizePath(p) {
  if (typeof p !== 'string') return p;
  const s = p.trim();
  if (process.platform === 'win32') {
    const m = /^\/(?:cygdrive\/)?([a-zA-Z])(?:\/(.*))?$/.exec(s);
    if (m) return `${m[1].toUpperCase()}:/${m[2] ?? ''}`;
  }
  return s;
}

export function absPath(p, base) {
  return path.resolve(normalizePath(base ?? process.cwd()), normalizePath(p));
}

// Guard reason (#282 review 2): cmd and PowerShell read `C:\repo.` and `C:\repo. .` as C:\repo, and PowerShell reads
// `FileSystem::C:\repo` as C:\repo, so a shell's path is judged as they read it, not as Node's file calls would.
const FS_PROVIDER = /^(?:Microsoft\.PowerShell\.Core\\)?FileSystem::/i;
/** A path a shell names, as Windows shells read it: no FileSystem:: prefix, and on Windows no part's trailing dots or spaces. */
export function shellPath(p) {
  if (typeof p !== 'string') return p;
  const s = p.replace(FS_PROVIDER, '');
  if (process.platform !== 'win32') return s;
  // A part left empty (`...`, `. .`) names the folder it is in, as `.` does.
  return s.split(/([\\/])/).map((part, i) => (i % 2 || part === '.' || part === '..' ? part : part.replace(/[. ]+$/, ''))).join('');
}

/** Is `p` a PowerShell provider path other than the file system's (`Registry::...`, `Env::...`)? */
export const otherProviderPath = (p) => typeof p === 'string' && shellPath(p).includes('::');

export const toPosix = (p) => p.replaceAll('\\', '/');

/**
 * Walk from `start` up to the filesystem root: the first answer `fn(dir)` gives that is not undefined, else undefined.
 * Stops after 64 folders, so a looping link cannot hang a hook.
 */
export function walkUp(start, fn) {
  let d = path.resolve(start);
  for (let i = 0; i < 64; i += 1) {
    const found = fn(d);
    if (found !== undefined) return found;
    const up = path.dirname(d);
    if (up === d) return undefined;
    d = up;
  }
  return undefined;
}

const isDir = (d) => {
  try {
    return fs.statSync(d).isDirectory();
  } catch {
    return false;
  }
};

const nearestExistingDir = (p) => walkUp(p, (d) => (isDir(d) ? d : undefined)) ?? null;

/**
 * `abs` resolved through links: the file itself when it exists (a file link is judged by its target), otherwise its
 * nearest existing folder resolved through links plus the part below it that does not exist yet.
 */
// Guard reason: Windows 8.3 short names (C:/dev/OMNICH~1) and links must not hide a path from a check that compares it with the repo's real path.
export function realPathOf(abs) {
  let exists = false;
  try {
    fs.lstatSync(abs);
    exists = true;
  } catch {
    /* not there yet: walk up to the nearest existing folder */
  }
  if (exists) {
    try {
      return fs.realpathSync.native(abs);
    } catch {
      return null; // a dangling link: a write through it lands somewhere unknown
    }
  }
  const dir = nearestExistingDir(path.dirname(abs));
  return dir ? path.join(fs.realpathSync.native(dir), path.relative(dir, abs)) : abs;
}

/** A path as a comparable key: resolved through links and short names, `/`-separated, case-folded on Windows. */
export function pathKey(p) {
  const abs = path.resolve(normalizePath(p));
  const real = toPosix(realPathOf(abs) ?? abs);
  return process.platform === 'win32' ? real.toLowerCase() : real;
}

export const samePath = (a, b) => pathKey(a) === pathKey(b);

// ---------- git ----------

export function git(args, { cwd, env, buffer = false, input } = {}) {
  const r = spawnSync('git', args, {
    cwd,
    env: env ? { ...process.env, ...env } : process.env,
    encoding: buffer ? 'buffer' : 'utf8',
    input,
    maxBuffer: 512 * 1024 * 1024,
    windowsHide: true,
  });
  return { ok: r.status === 0 && !r.error, status: r.status, stdout: r.stdout, stderr: r.stderr, error: r.error };
}

/** Absolute git top-level for `dir` (or its nearest existing parent), else null. */
export function topLevel(dir) {
  if (!dir) return null;
  const d = nearestExistingDir(normalizePath(dir));
  if (!d) return null;
  const r = git(['rev-parse', '--show-toplevel'], { cwd: d });
  const out = r.ok ? r.stdout.trim() : '';
  return out ? path.resolve(out) : null;
}

/**
 * Absolute git common dir (where the repo keeps its refs, index and config) for `dir` (or its nearest existing parent),
 * else null. A linked worktree, or a copy of one, has its top level in one place and this in the main checkout's .git.
 */
export function commonDir(dir) {
  if (!dir) return null;
  const d = nearestExistingDir(normalizePath(dir));
  if (!d) return null;
  const r = git(['rev-parse', '--path-format=absolute', '--git-common-dir'], { cwd: d });
  const out = r.ok ? r.stdout.trim() : '';
  return out ? path.resolve(out) : null;
}

// ---------- gitleaks ----------

// One source for where gitleaks is looked for: pre-commit.mjs scans with it, session-start.mjs warns when it is absent.
export const GITLEAKS_INSTALL = 'winget install Gitleaks.Gitleaks -e --accept-source-agreements --accept-package-agreements';

/** The gitleaks binary on PATH, else (Windows) in WinGet's folder under LOCALAPPDATA; null when neither has it. */
export function findGitleaks() {
  const win = process.platform === 'win32';
  const exe = win ? 'gitleaks.exe' : 'gitleaks';
  for (const dir of (process.env.PATH ?? '').split(path.delimiter)) {
    if (dir && fs.existsSync(path.join(dir, exe))) return path.join(dir, exe);
  }
  if (win && process.env.LOCALAPPDATA && !process.env.CLAUDE_HOOK_NO_GITLEAKS_FALLBACK) {
    // winget adds the install to PATH for new processes only; a running Claude Code session may predate it.
    const winget = path.join(process.env.LOCALAPPDATA, 'Microsoft', 'WinGet');
    const link = path.join(winget, 'Links', exe);
    if (fs.existsSync(link)) return link;
    try {
      const pkgs = path.join(winget, 'Packages');
      for (const d of fs.readdirSync(pkgs)) {
        const p = path.join(pkgs, d, exe);
        if (d.startsWith('Gitleaks.Gitleaks') && fs.existsSync(p)) return p;
      }
    } catch {
      /* not installed */
    }
  }
  return null;
}

/** The branch worktree-create.mjs makes for the worktree named `name`: the branch that worktree starts on. */
export const worktreeBranch = (name) => `worktree-${name}`;

/**
 * The main checkout of the repo holding `dir` (the folder whose `.git` every worktree shares), resolved through links,
 * else null: outside a repo, or a common git dir that is not a `.git` folder (a bare repo).
 */
export function mainCheckoutOf(dir) {
  const d = dir ? nearestExistingDir(normalizePath(dir)) : null;
  if (!d) return null;
  const r = git(['rev-parse', '--path-format=absolute', '--git-common-dir'], { cwd: d });
  const common = r.ok ? r.stdout.trim() : '';
  if (!common || path.basename(common).toLowerCase() !== '.git') return null;
  try {
    return fs.realpathSync.native(path.dirname(common));
  } catch {
    return null;
  }
}

// ---------- shell command parsing ----------

const OPS = ['&&', '||', ';', '|', '&', '\n'];

// Stands for a dropped heredoc in the parsed text, around its body in base64: a private-use character no command holds.
// The body travels inside the mark, so a wrapper shell's script (`bash -c "python3 <<'PY' ..."`) keeps it when parsed again.
const DOC_MARK = '\uE000';
// A whole mark, `<<` then the base64 body between two DOC_MARKs; a stray DOC_MARK in a command is text.
const DOC_AT = /<<\uE000([A-Za-z0-9+/=]*)\uE000/y;
/** The heredoc marked at `i` in `s`: its body and the index after its mark, else null. */
const docMarkAt = (s, i) => {
  DOC_AT.lastIndex = i;
  const m = DOC_AT.exec(s);
  return m ? { body: Buffer.from(m[1], 'base64').toString('utf8'), end: DOC_AT.lastIndex } : null;
};
// A heredoc: its opener (`<<EOF`, `<<-'EOF'`), the rest of the opener's line, and its body up to the terminator line.
const HEREDOC = /(<<-?\s*(['"]?)([A-Za-z_]\w*)\2)([^\n]*)\n([\s\S]*?)\n[ \t]*\3(?=\n|$)/g;

/**
 * `command` with each heredoc's opener and body replaced by `replace({ opener, quoted, body })`, the rest of the
 * opener's line kept after it. The one heredoc reader for every guard (lib, guard-bash, gh-reads).
 * Guard reason (#302): Bash runs the rest of the opener's line (`cat <<'EOF' && pkill node`, `git commit -F - <<'EOF'
 * && git push --force`), so it stays command text for the guards to judge; dropping it hid the chained command. Openers
 * on that rest (`cat <<A <<B`) take the next bodies in turn, so each pass reads the openers the last one left.
 */
export function replaceHeredocs(command, replace) {
  let s = String(command ?? '');
  for (;;) {
    const next = s.replace(HEREDOC, (_m, opener, q, _tag, rest, body) => replace({ opener, quoted: Boolean(q), body }) + rest);
    if (next === s) return s;
    s = next;
  }
}

/** `command` with each heredoc (to the end of its terminator) replaced by `<<` and its body, marked. */
function stripHeredocs(command) {
  return replaceHeredocs(command, ({ body }) => `<<${DOC_MARK}${Buffer.from(body, 'utf8').toString('base64')}${DOC_MARK}`);
}

/**
 * Split a Bash/PowerShell command line into segments of words.
 * Quotes group words, heredoc bodies are dropped from the words (each is kept as the `body` of an input redirect),
 * backslashes stay literal (Windows paths), and `>`/`>>`/`&>` targets are collected as redirects. An unquoted `(` where
 * a command starts, and its `)`, end a segment and are kept as `{ group: '(' | ')' }` markers, so `analyze` can scope a subshell's `cd`. `$(...)` and backticks
 * are crafted spellings, outside what the guards promise to read (agent-wiki SIM 0005).
 */
export function parseCommand(command) {
  const s = stripHeredocs(String(command ?? ''));
  const segments = [];
  let words = [];
  let redirects = [];
  let buf = '';
  let have = false;
  let pendingRedirect = null;
  const parens = []; // each open `(`: 'group' (a subshell) or 'word' (text)

  const pushWord = () => {
    if (!have) return;
    if (pendingRedirect) {
      redirects.push({ op: pendingRedirect, target: buf });
      pendingRedirect = null;
    } else {
      words.push(buf);
    }
    buf = '';
    have = false;
  };
  // `op`: the operator that ends the segment (`|`, `&`, `&&`, ...); one after a subshell's `)` goes on that marker.
  const endSegment = (op = null) => {
    pushWord();
    if (words.length || redirects.length) segments.push({ words, redirects, op });
    else if (op && segments.at(-1)?.group === ')') segments.at(-1).op = op;
    words = [];
    redirects = [];
    pendingRedirect = null;
  };

  for (let i = 0; i < s.length; i += 1) {
    const c = s[i];
    if (c === "'") {
      have = true;
      const end = s.indexOf("'", i + 1);
      const stop = end === -1 ? s.length : end;
      buf += s.slice(i + 1, stop);
      i = stop;
    } else if (c === '"') {
      have = true;
      let j = i + 1;
      while (j < s.length && s[j] !== '"') {
        if (s[j] === '\\' && s[j + 1] === '"') j += 1;
        buf += s[j];
        j += 1;
      }
      i = j;
    } else if (c === ' ' || c === '\t' || c === '\r') {
      pushWord();
    } else if (c === '(' || c === ')') {
      // Guard reason: `(cd <dir> && git ...)` runs git in <dir>, so a subshell's bounds must be seen to judge it there.
      // Only a `(` where a command starts opens one; elsewhere (PowerShell's `Get-Content (Join-Path a .env)`) it and
      // its `)` stay in the word, so the reader and its file stay one command for the other guards.
      const opensGroup = c === '(' && !have && !words.length && !redirects.length && !pendingRedirect;
      const kind = c === '(' ? (opensGroup ? 'group' : 'word') : parens.pop();
      if (c === '(') parens.push(kind);
      if (kind === 'group') {
        endSegment();
        segments.push({ words: [], redirects: [], group: c });
      } else {
        have = true;
        buf += c;
      }
    } else if (c === '<' && docMarkAt(s, i)) {
      // A heredoc: its body is the command's stdin, kept on an input redirect for a guard that reads the script in it.
      const doc = docMarkAt(s, i);
      pushWord();
      redirects.push({ op: '<', target: 'HEREDOC', body: doc.body });
      i = doc.end - 1;
    } else if (c === '&' && s[i + 1] === '>') {
      // Bash's `&>` and `&>>` redirect stdout and stderr together: a redirect, not a background step.
      pushWord();
      pendingRedirect = s[i + 2] === '>' ? '>>' : '>';
      i += pendingRedirect.length;
    } else if (c === '>' || (c === '<' && s[i + 1] !== '<')) {
      // Guard reason (#282 review 3): PowerShell's `*>` (every stream) is a redirect like `2>`, so its `*` is no word;
      // the op keeps the `*` (`*>`), and recursive-delete judges that `*` where Bash would read it as a glob.
      const star = have && buf === '*' && c === '>';
      if (have && (/^\d$/.test(buf) || star) && c === '>') {
        buf = '';
        have = false;
      }
      pushWord();
      let op = star ? '*>' : c;
      if (c === '>' && s[i + 1] === '>') {
        op = star ? '*>>' : '>>';
        i += 1;
      }
      if (s[i + 1] === '&') i += 1;
      pendingRedirect = op;
    } else {
      const op = OPS.find((o) => s.startsWith(o, i));
      if (op) {
        endSegment(op);
        i += op.length - 1;
      } else {
        have = true;
        buf += c;
      }
    }
  }
  endSegment();
  return segments;
}

/** A command word's program name, as every guard compares it: its last path part, lowercased, without .exe, .cmd or .bat. */
export const commandName = (w) => String(w ?? '').replaceAll('\\', '/').split('/').pop().toLowerCase().replace(/\.(?:exe|cmd|bat)$/, '');

export const CD_COMMANDS = new Set(['cd', 'chdir', 'pushd', 'set-location', 'sl', 'push-location']);
const PUSHES = new Set(['pushd', 'push-location']);
export const POPS = new Set(['popd', 'pop-location']);

// Guard reason (#274): a command after a shell keyword (`then cd x`, `do cd x`, `{ cd x`, `! cd x`, PowerShell's
// `if (...) { cd x`, `} else { cd x`) still runs, so the keywords are read past to the command name.
const KEYWORDS = new Set(['then', 'do', 'else', 'elif', 'if', 'while', 'until', 'time', '!', '{', '}', 'try', 'finally']);
// PowerShell's block statements: the command starts after the `{` that follows their condition.
const BLOCK_OPENERS = new Set(['if', 'elseif', 'while', 'until', 'for', 'foreach', 'foreach-object', '%', 'catch', 'switch']);
/**
 * A parsed segment as the commands it holds: leading keywords dropped, and a block statement's condition
 * (`foreach ($p in Get-Process node)`) kept as a segment of its own before the block's first command, so the other
 * guards still read it.
 */
function splitKeywords(seg) {
  const out = [];
  let w = seg.words;
  for (let n = 0; n < 16 && w.length; n += 1) {
    const first = w[0].toLowerCase();
    const brace = BLOCK_OPENERS.has(first) ? w.indexOf('{') : -1;
    if (brace > 0) {
      out.push({ words: w.slice(0, brace), redirects: [] });
      w = w.slice(brace + 1);
    } else if (KEYWORDS.has(first)) w = w.slice(1);
    else break;
  }
  out.push({ ...seg, words: w });
  return out;
}

// Guard reason (#274): `~`, `-`, a bare `cd` and a variable or glob name a folder this parser cannot know, so the folder
// becomes unknown (null) and git-guard refuses a git write there rather than judge it in the folder it guessed.
const unresolvable = (t) => t === null || t === '-' || t.startsWith('~') || /[$%`*?]/.test(t) || otherProviderPath(t);
/** `target` resolved from `base`; null (unknown) when the target is unresolvable, or relative to an unknown base. */
export function resolveFrom(target, base) {
  if (unresolvable(target)) return null;
  const t = shellPath(target);
  if (base === null && !path.isAbsolute(normalizePath(t))) return null;
  return absPath(t, base);
}

/** The folder a `cd`-like command's arguments name: null when none is named, false when it can't be known. */
function cdTarget(words) {
  // Git Bash's `cd C:/Users/Home\ Office`: a `/` path's trailing `\` escapes the space, so it continues into the next word.
  const args = [];
  for (const w of words) {
    const last = args.at(-1);
    if (last !== undefined && /\/.*\\$/.test(last) && !w.startsWith('-')) args[args.length - 1] = `${last.slice(0, -1)} ${w}`;
    else args.push(w);
  }
  let cmdDrive = false;
  for (let k = 0; k < args.length; k += 1) {
    if (/^-(path|literalpath)$/i.test(args[k])) return args[k + 1] ?? null;
    // cmd's `cd /d <dir>`: `/d` also changes drive. In Git Bash `/d` alone is the D: drive, so only a following word makes it cmd's.
    if (/^\/d$/i.test(args[k]) && k + 1 < args.length) {
      cmdDrive = true;
      continue;
    }
    if (args[k].startsWith('-')) continue;
    const more = args.slice(k + 1);
    const end = more.findIndex((a) => a.startsWith('-')); // PowerShell's parameters after the folder (`-ErrorAction Stop`)
    const words = (end < 0 ? more : more.slice(0, end)).filter((a) => !/^[)}]+$/.test(a)); // a block's closing `}` or `)`
    if (!words.length) return args[k];
    // Guard reason (#282 review 2): cmd's cd takes the rest of its line as one folder (`cd /d C:\Users\Home Office`),
    // while Bash and PowerShell fail a cd given two words, so only cmd's `/d` form is joined and any other is unknown.
    return cmdDrive ? [args[k], ...words].join(' ') : false;
  }
  return null;
}

// The variables that make git act on a repo or work tree other than the folder it runs in.
const RELOCATING_VARS = /^(?:GIT_DIR|GIT_WORK_TREE|GIT_COMMON_DIR)$/i;
/** The relocating variables among `NAME=value` words. */
export const relocatingVars = (words) =>
  words.map((w) => /^([A-Za-z_]\w*)=/.exec(w)?.[1]).filter((n) => n && RELOCATING_VARS.test(n));

/**
 * Analyse each segment: effective directory after leading `cd`s, and for git
 * segments the `-C` directory, subcommand and arguments. A `cd` inside `( ... )` lasts until its `)`, and the operator
 * after that `)` becomes the `op` of the subshell's last segment.
 * `assignments`: the segment's leading `NAME=value` words.
 * `relocatedBy` (on each segment and its git call) names what points git away from that directory: a `GIT_DIR=`-style
 * prefix, one set by an earlier `export`, `set` or `$env:` in the command, or git's `--git-dir`, `--work-tree` or
 * `-c core.worktree`.
 */
export function analyze(command, cwd) {
  // `cwd` null is an unknown folder (a wrapped script after an unresolvable `cd`); undefined is this process's folder.
  let dir = cwd === null ? null : normalizePath(cwd ?? process.cwd());
  const out = [];
  const outer = []; // the folder each open `(` returns to
  const starts = []; // how many segments were out when each open `(` came
  const pushed = []; // the folders pushd and Push-Location left, for popd and Pop-Location
  const exported = []; // relocating variables an earlier segment set; they last to the command's end (fail closed)
  for (const seg of parseCommand(command).flatMap((s) => (s.group ? [s] : splitKeywords(s)))) {
    if (seg.group === '(') {
      outer.push(dir);
      starts.push(out.length);
      continue;
    }
    if (seg.group === ')') {
      if (outer.length) dir = outer.pop();
      // Guard reason (PR #290 review, item 1): `(cat x.sh) | bash` pipes the subshell's output into bash, so the `|`
      // after its `)` goes on the subshell's last command, where a guard asking "is the next command piped into?" looks.
      const start = starts.pop();
      if (seg.op && start !== undefined && out.length > start) out.at(-1).op = seg.op;
      continue;
    }
    let words = seg.words.slice();
    const prefix = [];
    while (words.length && /^[A-Za-z_]\w*=/.test(words[0])) prefix.push(words.shift());
    const name = words.length ? commandName(words[0]) : '';
    const relocatedBy = [...new Set([...exported, ...relocatingVars(prefix)])];
    const info = { ...seg, words, name, dir, git: null, relocatedBy, assignments: prefix };
    // Bash `export GIT_DIR=x`, cmd `set GIT_DIR=x`, PowerShell `$env:GIT_DIR = x`: later git in this command uses it.
    const psVar = /^\$env:([A-Za-z_]\w*)(?:=|$)/i.exec(words[0] ?? '')?.[1];
    if (psVar && RELOCATING_VARS.test(psVar)) exported.push(psVar);
    if (name === 'export' || name === 'set') exported.push(...relocatingVars(words.slice(1)));
    if (CD_COMMANDS.has(name)) {
      const t = cdTarget(words.slice(1));
      if (PUSHES.has(name)) pushed.push(dir);
      // Push-Location with no folder pushes and stays; a bare cd or pushd goes home or swaps folders (unknown).
      if (t === false) dir = null;
      else if (!(t === null && name === 'push-location')) dir = resolveFrom(t, dir);
      info.dir = dir;
    } else if (POPS.has(name)) {
      // Guard reason (#274): popd returns to the folder pushd left; with nothing pushed in this command, or with an
      // argument, the folder it lands in is unknown.
      dir = words.length === 1 && pushed.length ? pushed.pop() : null;
      info.dir = dir;
    } else if (name === 'git') {
      let gdir = dir;
      const moved = [...relocatedBy];
      let i = 1;
      while (i < words.length) {
        const w = words[i];
        const opt = /^(--git-dir|--work-tree)(?:=|$)/.exec(w)?.[1];
        if (opt) moved.push(opt);
        if ((w === '-c' && /^core\.worktree=/i.test(words[i + 1] ?? '')) || /^--config-env=core\.worktree=/i.test(w)) moved.push('-c core.worktree');
        if (w === '-C') {
          gdir = resolveFrom(words[i + 1] ?? '.', gdir);
          i += 2;
        } else if (w === '-c' || w === '--git-dir' || w === '--work-tree' || w === '--namespace' || w === '--exec-path') {
          i += 2;
        } else if (w.startsWith('-')) {
          i += 1;
        } else {
          break;
        }
      }
      info.git = { dir: gdir, sub: words[i] ?? null, args: words.slice(i + 1), relocatedBy: [...new Set(moved)] };
    }
    out.push(info);
  }
  return out;
}

// A word after which a new command starts inside one segment: a script block, a loop, an assignment.
const STARTS_AFTER = new Set(['{', 'in', '=', 'do', 'then', 'else']);

/** Each command inside a segment's words, as `{ name, args }`: the segment's own and those after `{`, `in`, `=`, `do` or `(`. */
export function commandsIn(words) {
  const cmds = [];
  let cur = null;
  words.forEach((w, i) => {
    // cmd's `for ... in ('tasklist ^| findstr node')`: that bracketed script is read as commands of its own. Only after
    // `in`, so a commit message that starts with `(` stays text.
    if (/^\(/.test(w) && /\s/.test(w) && String(words[i - 1]).toLowerCase() === 'in') {
      for (const seg of parseCommand(w)) if (!seg.group) cmds.push(...commandsIn(seg.words));
      cur = null;
      return;
    }
    if (w === '}') {
      cur = null;
      return;
    }
    if (i === 0 || /^\(/.test(w) || STARTS_AFTER.has(String(words[i - 1]).toLowerCase())) {
      cur = { name: w.replace(/^\(+/, '').toLowerCase().replace(/\.exe$/, ''), args: [] };
      cmds.push(cur);
    } else if (cur) cur.args.push(w);
  });
  return cmds;
}

/**
 * Absolute git top-level a command targets: honours a leading `cd <dir> &&`,
 * `cd "<dir>" &&` and `git -C <dir>`; otherwise the top-level of `cwd`.
 */
export function resolveRepo(command, cwd) {
  const segs = analyze(command, cwd);
  const g = segs.find((s) => s.git);
  if (g) return topLevel(g.git.dir) ?? topLevel(cwd);
  const last = segs.length ? segs[segs.length - 1].dir : cwd;
  return topLevel(last) ?? topLevel(cwd);
}

// ---------- wrapper shells ----------

const POSIX_SHELLS = new Set(['bash', 'sh', 'zsh', 'dash', 'ksh']);
const PWSH = new Set(['pwsh', 'powershell', 'pwsh-preview']);
const START = new Set(['start-process', 'saps', 'start']);
// powershell.exe accepts any unambiguous prefix of -Command (`-c` … `-Command`), with `-` or `/`.
export const PS_COMMAND = /^[-/]c(?:o(?:m(?:m(?:a(?:n(?:d)?)?)?)?)?)?$/i;
export const PS_ENCODED = /^[-/](?:e|ec|en\w*)$/i; // -EncodedCommand and its prefixes: base64 of UTF-16LE text
const PS_FILE = /^[-/](?:f|fi|fil|file)$/i;
export const PS_VALUED = /^[-/](?:ex\w*|ep|w|wi\w*|wd|wo\w*|config\w*|of|ou\w*|if|inp\w*|settingsfile|psconsolefile|v|ver\w*)$/i;
const START_VALUED = /^-(?:verb|windowstyle|wo\w*|wd|redirectstandard\w*|rs[eio]|cred\w*|environment)$/i;

// Guard reason (#282): the parser drops quotes, so when several words are rejoined into a script a word holding a space
// is quoted again, or `cmd /c rd /s /q "C:\Users\Home Office\x"` would be judged as two paths. One word is the script.
const rejoin = (list) => (list.length === 1 ? list[0] : list.map((w) => (/\s/.test(w) && !/"/.test(w) ? `"${w}"` : w)).join(' '));

/** The script one segment hands to a wrapper shell, or null. */
function wrappedScript({ name, words }) {
  const args = words.slice(1);
  if (POSIX_SHELLS.has(name)) {
    // `bash -c '<script>'`, `bash -lc '<script>'`: the word after the option holding `c` is the script.
    const k = args.findIndex((a) => /^-[a-zA-Z]*c[a-zA-Z]*$/.test(a));
    return k >= 0 && k + 1 < args.length ? args[k + 1] : null;
  }
  if (PWSH.has(name)) {
    for (let k = 0; k < args.length; k += 1) {
      const a = args[k];
      if (PS_COMMAND.test(a)) return rejoin(args.slice(k + 1)); // the rest of the line is the command
      if (PS_ENCODED.test(a)) return args[k + 1] ? Buffer.from(args[k + 1], 'base64').toString('utf16le') : null;
      if (PS_FILE.test(a)) return null; // a script file: its text is not on the line
      if (PS_VALUED.test(a)) k += 1;
      else if (!/^[-/]/.test(a)) return name === 'powershell' ? rejoin(args.slice(k)) : null; // Windows PowerShell's default is -Command, pwsh's is -File
    }
    return null;
  }
  if (name === 'cmd') {
    // `cmd /c <line>`, `cmd //c` from Git Bash, `/k` keeps the window but runs the line all the same.
    const k = args.findIndex((a) => /^[/-]{1,2}[ck]$/i.test(a));
    return k >= 0 ? rejoin(args.slice(k + 1)) : null;
  }
  if (START.has(name)) {
    // Start-Process <file> [<argument list>]: the list is a PowerShell array (`'/IM','node.exe'`) or one string.
    let file = null;
    const list = [];
    for (let k = 0; k < args.length; k += 1) {
      const a = args[k];
      if (/^-(?:filepath|path|fp)$/i.test(a)) file = args[(k += 1)] ?? file;
      else if (/^-(?:argumentlist|args|al)$/i.test(a)) list.push(args[(k += 1)] ?? '');
      else if (START_VALUED.test(a)) k += 1;
      else if (/^-/.test(a)) continue; // a switch: -Wait, -NoNewWindow, -PassThru
      else if (a === '' && name === 'start' && file === null) continue; // cmd's `start "" <program>`: the empty title
      else if (file === null) file = a;
      else list.push(a);
    }
    return file ? [file, ...list.flatMap((l) => l.split(','))].join(' ') : null;
  }
  if (['eval', 'iex', 'invoke-expression'].includes(name)) return rejoin(args); // PowerShell's iex is its eval
  return null;
}

// Guard reason: wrapping a refused command in another shell is the obvious next try after a refusal, so a guard judges
// the wrapped script as well (`bash -c`, `pwsh -c|-Command`, `cmd /c`, `Start-Process`, `eval`, `iex`, nested up to 3 deep).
const WRAP_DEPTH = 3;

/**
 * Every script `command` runs, as `{ command, cwd }`: the command itself first, then the script each wrapper shell in it
 * is handed, nested wrappers included. A guard runs its checks on each one.
 */
export function shellScripts(command, cwd, depth = 0) {
  const out = [{ command: String(command ?? ''), cwd }];
  if (depth >= WRAP_DEPTH) return out;
  for (const seg of analyze(command, cwd)) {
    const inner = wrappedScript(seg);
    if (inner && inner.trim()) out.push(...shellScripts(inner, seg.dir, depth + 1));
  }
  return out;
}

// ---------- applied migrations ----------

const MIGRATION_RE = /^supabase\/migrations\/[^/]+\.sql$/;

/**
 * Is this absolute file an already-applied migration, i.e. present on origin/main
 * (else main)? Returns {isMigration, applied, rel, repo, ref}; applied is null when
 * neither ref exists.
 */
export function migrationStatus(file) {
  const given = path.resolve(normalizePath(file));
  const real = realPathOf(given);
  // Guard reason: a dangling link has no real path, so a write through it lands somewhere unknown; judge the given
  // path and fail closed (unresolved) rather than crash, because a crashing PreToolUse hook lets the call through.
  // Guard reason (#288): git names the repo by its long path, so a dangling link spelled short (C:/Users/HOMEOF~1/...)
  // is placed by its own folder's real path; else it falls outside the repo and passes as no migration.
  const abs = real ?? path.join(realPathOf(path.dirname(given)) ?? path.dirname(given), path.basename(given));
  const repo = topLevel(path.dirname(abs));
  if (!repo) return { isMigration: false, applied: false };
  const rel = toPosix(path.relative(repo, abs));
  if (!real && MIGRATION_RE.test(rel)) return { isMigration: true, applied: true, unresolved: true, rel, repo };
  if (!MIGRATION_RE.test(rel)) return { isMigration: false, applied: false, rel, repo };
  for (const ref of ['origin/main', 'main']) {
    const exists = git(['rev-parse', '--verify', '--quiet', `${ref}^{commit}`], { cwd: repo });
    if (!exists.ok) continue;
    const has = git(['cat-file', '-e', `${ref}:${rel}`], { cwd: repo });
    return { isMigration: true, applied: has.ok, rel, repo, ref };
  }
  return { isMigration: true, applied: null, rel, repo };
}

export function appliedMigrationReason(rel, ref, unresolved = false) {
  if (unresolved) return `${rel} is a link whose target can't be resolved, so a write through it lands somewhere unknown and is refused.`;
  return (
    `${rel} already exists on ${ref ?? 'origin/main'}, so it is applied and must never change. ` +
    'Leave it alone and add a new migration (`npx supabase migration new <name>`) with the follow-up change instead.'
  );
}

// ---------- env files ----------

/** `.env`, `.env.local`, `.env.staging`, ... but not `.env.example`, `.env.*.example`, `.env.op`, `.env.*.op`. */
export function isBlockedEnvName(name) {
  if (!/^\.env(\..+)?$/.test(name)) return false;
  // `.env.op` and `.env.<anything>.op` hold op:// references only and are tracked (.gitignore's `!.env.*.op`, #286).
  if (name === '.env.op' || /^\.env\..+\.op$/.test(name)) return false;
  if (name === '.env.example' || /^\.env\..+\.example$/.test(name)) return false;
  return true;
}

export function isBlockedEnvPath(p) {
  return isBlockedEnvName(path.basename(String(p).replaceAll('\\', '/')));
}

export const ENV_REASON = (p) =>
  `${p} can hold real secrets, so Claude must not read it. Read the .env.example next to it for the variable names, ` +
  'or apps/api/.env.op for the op:// references, and fetch values with the 1Password `op` CLI only when a command needs them.';

// Representative blocked names used to decide whether a glob can select a secret env file.
const ENV_SAMPLES = [
  '.env', '.env.local', '.env.production', '.env.staging', '.env.development', '.env.test',
  '.env.production.local', '.env.staging.local', '.env.development.local', '.env.test.local',
];

/** Bash's brace expansion of one word: `a/{b,c}` is `a/b` and `a/c`. */
export function expandBraces(p) {
  const m = /\{([^{}]*)\}/.exec(p);
  if (!m) return [p];
  return m[1].split(',').flatMap((alt) => expandBraces(p.slice(0, m.index) + alt + p.slice(m.index + m[0].length)));
}

function globToRegex(p) {
  let out = '';
  for (let i = 0; i < p.length; i += 1) {
    const c = p[i];
    if (c === '*') {
      while (p[i + 1] === '*') i += 1;
      out += '[^/]*';
    } else if (c === '?') out += '[^/]';
    else if (c === '[') {
      const end = p.indexOf(']', i + 2);
      if (end === -1) out += '\\[';
      else {
        const neg = p[i + 1] === '!';
        out += `[${neg ? '^' : ''}${p.slice(neg ? i + 2 : i + 1, end).replace(/\\/g, '\\\\')}]`;
        i = end;
      }
    } else out += c.replace(/[.+^$()|\\/-]/g, '\\$&');
  }
  return new RegExp(`^${out}$`, 'i');
}

/**
 * Can this glob (or shell word with wildcards) select a blocked env file such as `.env` or `.env.local`?
 * Only the last path segment is judged. Negated globs (`!...`) never select. With `dotfiles: false`
 * (shell globbing) a wildcard does not match a leading dot, so the segment must start with a literal dot.
 */
export function globMayMatchBlockedEnv(glob, { dotfiles = true } = {}) {
  const g = String(glob ?? '').trim().replaceAll('\\', '/');
  if (!g || g.startsWith('!')) return false;
  for (const alt of expandBraces(g)) {
    const seg = alt.slice(alt.lastIndexOf('/') + 1);
    if (!dotfiles && !seg.startsWith('.')) continue;
    let re;
    try {
      re = globToRegex(seg);
    } catch {
      continue;
    }
    if (ENV_SAMPLES.some((n) => re.test(n))) return true;
  }
  return false;
}
