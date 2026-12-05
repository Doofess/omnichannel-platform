// PostToolUse (Edit|Write): runs the edited file's fast check and hands its errors back as feedback.
// Feedback only, never a block: the edit has already happened, and a later edit may be the fix.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { absPath, readInput, realPathOf, samePath, topLevel, toPosix, walkUp, warn } from './lib.mjs';

const HOOK_REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
// Guard reason: every edit waits for this hook, so a check that runs long is stopped and reported, not waited for (SIM 0008).
const BUDGET_MS = Number(process.env.OMNI_AFTER_EDIT_BUDGET_MS) || 15000;
const MAX_LINES = 20;

/**
 * Stop the process tree this hook started, by its PID. The npm launchers of tsc and the Postgres CLI run their native
 * binary as a child, so stopping only the launcher would leave the check running.
 */
// Guard reason: only the PID this hook spawned and its own children are stopped, never a process by name (environment.md).
function stopTree(child) {
  if (!child.pid) return;
  if (process.platform === 'win32') {
    spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
  } else {
    try {
      process.kill(-child.pid, 'SIGKILL');
    } catch {
      /* already gone */
    }
  }
}

/** Run a node script; resolves { out, ms, timedOut }. At the budget it resolves at once and stops the check. */
function runTool(args, cwd) {
  const started = Date.now();
  return new Promise((resolve) => {
    // POSIX: its own process group, so stopTree reaches the native child too.
    const child = spawn(process.execPath, args, { cwd, windowsHide: true, detached: process.platform !== 'win32' });
    let out = '';
    let stdout = '';
    let settled = false;
    const done = (timedOut) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ out, stdout, ms: Date.now() - started, timedOut });
    };
    child.stdout.on('data', (b) => {
      out += b;
      stdout += b;
    });
    child.stderr.on('data', (b) => (out += b));
    const timer = setTimeout(() => {
      stopTree(child);
      child.stdout.destroy();
      child.stderr.destroy();
      done(true);
    }, BUDGET_MS);
    child.on('error', () => done(false));
    child.on('close', () => done(false));
  });
}

/** The repo whose node_modules holds `rel`: the edited file's own checkout first, then this hook's. */
function toolPath(repo, rel) {
  for (const root of [repo, HOOK_REPO]) {
    const p = root && path.join(root, 'node_modules', rel);
    if (p && fs.existsSync(p)) return p;
  }
  return null;
}

const seconds = (ms) => `${(ms / 1000).toFixed(1)} s`;
const shown = (repo, p) => toPosix(path.relative(repo, p));

// ---------- TypeScript: the nearest tsconfig projects that include the file, the same `tsc -p` the repo's typecheck runs ----------

/** A tsconfig's JSON, read past its comments and trailing commas; null when it can't be read. */
function readJsonc(file) {
  try {
    const text = fs.readFileSync(file, 'utf8');
    let out = '';
    for (let i = 0; i < text.length; i += 1) {
      const c = text[i];
      if (c === '"') {
        const start = i;
        for (i += 1; i < text.length && text[i] !== '"'; i += 1) if (text[i] === '\\') i += 1;
        out += text.slice(start, i + 1);
      } else if (text.startsWith('//', i)) {
        while (i < text.length && text[i] !== '\n') i += 1;
        out += '\n';
      } else if (text.startsWith('/*', i)) {
        const end = text.indexOf('*/', i + 2);
        i = end < 0 ? text.length : end + 1;
      } else out += c;
    }
    return JSON.parse(out.replace(/,(\s*[}\]])/g, '$1'));
  } catch {
    return null;
  }
}

/**
 * The `files`, `include` and `exclude` that decide a config's files, each with the folder its paths are relative to:
 * a config without its own takes them from the config it extends, as tsc does.
 */
function fileSpecs(config, seen = new Set()) {
  const json = readJsonc(config);
  if (!json || seen.has(config)) return null;
  seen.add(config);
  const dir = path.dirname(config);
  const own = (key) => (Array.isArray(json[key]) ? { dir, list: json[key] } : undefined);
  let specs = { files: own('files'), include: own('include'), exclude: own('exclude') };
  const parents = (Array.isArray(json.extends) ? json.extends : [json.extends]).filter((e) => typeof e === 'string' && e.startsWith('.'));
  for (const parent of parents.reverse()) {
    const file = path.resolve(dir, /\.json$/i.test(parent) ? parent : `${parent}.json`);
    const inherited = fileSpecs(file, seen);
    if (inherited) specs = Object.fromEntries(Object.entries(specs).map(([k, v]) => [k, v ?? inherited[k]]));
  }
  return specs;
}

/** A tsconfig path pattern as a whole-path regex: a last segment with no wildcard or extension is a folder. */
function specRegex(dir, spec) {
  let p = toPosix(path.resolve(dir, spec)).replace(/\/$/, '');
  const last = p.slice(p.lastIndexOf('/') + 1);
  const folder = !/[*?]/.test(last) && !last.includes('.');
  if (folder) p += '/**/*';
  const body = p
    .split(/(\*\*\/|\*|\?)/)
    .map((part) => ({ '**/': '(?:[^/]+/)*', '*': '[^/]*', '?': '[^/]' })[part] ?? part.replace(/[.+^${}()|[\]\\]/g, '\\$&'))
    .join('');
  return new RegExp(`^${body}$`, process.platform === 'win32' ? 'i' : '');
}

/** Whether a config's own file list takes in `abs`; a config that can't be read counts as taking it in. */
function includes(config, abs) {
  const specs = fileSpecs(config);
  // Guard reason: a config this check can't read is run rather than skipped, so its errors are never hidden.
  if (!specs) return true;
  const file = toPosix(abs);
  const hit = (s) => s?.list.some((spec) => typeof spec === 'string' && specRegex(s.dir, spec).test(file));
  if (specs.files?.list.some((f) => typeof f === 'string' && samePath(path.resolve(specs.files.dir, f), abs))) return true;
  const include = specs.include ?? (specs.files ? undefined : { dir: path.dirname(config), list: ['**/*'] });
  if (!hit(include)) return false;
  return specs.exclude ? !hit(specs.exclude) : !/\/node_modules\//.test(file);
}

/**
 * The configs whose file lists take in `abs`: one for a file of one part, every one for a file they share.
 * When none does, all of them, since a file that no config lists can still be compiled through an import.
 */
function tsconfigsFor(abs, repo) {
  const near = nearestTsconfigs(abs, repo);
  const own = near.filter((c) => includes(c, abs));
  return own.length ? own : near;
}

function nearestTsconfigs(abs, repo) {
  const found = walkUp(path.dirname(abs), (d) => {
    let names = [];
    try {
      names = fs.readdirSync(d).filter((n) => /^tsconfig.*\.json$/i.test(n) && !/base/i.test(n));
    } catch {
      /* not a folder we can read: keep walking */
    }
    if (names.length) return names.sort().map((n) => path.join(d, n));
    return samePath(d, repo) ? [] : undefined;
  });
  return found ?? [];
}

async function checkTypeScript(abs, repo) {
  const configs = tsconfigsFor(abs, repo);
  const tsc = toolPath(repo, path.join('typescript', 'bin', 'tsc'));
  if (!configs.length || !tsc) return null;
  const runs = await Promise.all(configs.map((c) => runTool([tsc, '-p', c, '--noEmit', '--pretty', 'false'], repo)));
  const label = `TypeScript (tsc -p ${configs.map((c) => shown(repo, c)).join(', ')}, ${seconds(Math.max(...runs.map((r) => r.ms)))})`;
  if (runs.some((r) => r.timedOut)) return `${label}: stopped at the ${seconds(BUDGET_MS)} budget; \`pnpm typecheck\` gives the full result.`;
  const own = new Set();
  const others = new Set();
  for (const r of runs) {
    let current = null;
    for (const line of r.out.split(/\r?\n/)) {
      const m = /^(.+?)\((\d+),(\d+)\): error TS\d+: /.exec(line);
      if (m) {
        const p = path.resolve(repo, m[1]);
        current = { set: samePath(p, abs) ? own : others, text: shown(repo, p) + line.slice(m[1].length) };
        current.set.add(current.text);
      } else if (current && /^\s/.test(line) && line.trim()) {
        current.set.delete(current.text);
        current.text += `\n${line}`;
        current.set.add(current.text);
      }
    }
  }
  if (!own.size && !others.size) return null;
  const parts = [`${label}:`];
  if (own.size) parts.push(...own);
  if (others.size) parts.push(`Other files in the same project report ${others.size} error(s):`, ...others);
  return parts.join('\n');
}

// ---------- SQL: the pinned Postgres language server's syntax check ----------

async function checkSql(abs, repo) {
  const cli = toolPath(repo, path.join('@postgres-language-server', 'cli', 'bin', 'postgres-language-server'));
  if (!cli) return null;
  const config = path.join(repo, 'postgres-language-server.jsonc');
  // --disable-db: with the local stack down, the connection attempt alone takes 5 s; the language server already
  // checks against the live schema when the stack runs, so this check is the part that never waits on a database.
  const args = [cli, 'check', '--disable-db', '--reporter=json', '--colors=off', '--diagnostic-level=error'];
  if (fs.existsSync(config)) args.push(`--config-path=${repo}`);
  const r = await runTool([...args, abs], repo);
  const label = `SQL (postgres-language-server check, ${seconds(r.ms)})`;
  if (r.timedOut) return `${label}: stopped at the ${seconds(BUDGET_MS)} budget.`;
  const json = r.stdout.split(/\r?\n/).find((l) => l.startsWith('{'));
  if (!json) return null;
  const errors = (JSON.parse(json).diagnostics ?? [])
    .filter((d) => d.severity === 'error' || d.severity === 'fatal')
    .map((d) => {
      const at = d.location?.start ? `:${d.location.start.line}:${d.location.start.column}` : '';
      return `${shown(repo, abs)}${at}: ${d.category ?? 'error'}: ${d.message}`;
    });
  return errors.length ? [`${label}:`, ...errors].join('\n') : null;
}

// ---------- Kotlin: bracket, string and comment balance ----------
// A Kotlin type check needs Gradle and the Android SDK (minutes, and absent on some PCs), so it stays with the
// Android gate; this catches the broken edit that leaves a bracket, string or comment open, in milliseconds.

const PAIRS = { ')': '(', ']': '[', '}': '{' };

/** The first imbalance in Kotlin source as { line, col, message }, or null. */
function kotlinImbalance(src) {
  const stack = []; // { kind: '(' | '[' | '{' | 'tmpl' | 'str' | 'raw', line, col }
  let line = 1;
  let col = 1;
  let i = 0;
  const at = () => ({ line, col });
  const step = (n = 1) => {
    for (let k = 0; k < n && i < src.length; k += 1) {
      if (src[i] === '\n') {
        line += 1;
        col = 1;
      } else col += 1;
      i += 1;
    }
  };
  const fail = (pos, message) => ({ ...pos, message });
  while (i < src.length) {
    const c = src[i];
    const top = stack[stack.length - 1];
    if (top && (top.kind === 'str' || top.kind === 'raw')) {
      if (top.kind === 'str' && c === '\\') step(2);
      else if (top.kind === 'str' && c === '"') {
        stack.pop();
        step();
      } else if (top.kind === 'raw' && src.startsWith('"""', i)) {
        stack.pop();
        while (src[i] === '"') step(); // a raw string ends at the last quote of the run
      } else if (c === '$' && src[i + 1] === '{') {
        stack.push({ kind: 'tmpl', ...at() });
        step(2);
      } else if (top.kind === 'str' && c === '\n') return fail(top, 'string is never closed on its line');
      else step();
      continue;
    }
    if (src.startsWith('//', i)) {
      while (i < src.length && src[i] !== '\n') step();
    } else if (src.startsWith('/*', i)) {
      const start = at();
      let depth = 0;
      do {
        if (src.startsWith('/*', i)) {
          depth += 1;
          step(2);
        } else if (src.startsWith('*/', i)) {
          depth -= 1;
          step(2);
        } else step();
      } while (depth > 0 && i < src.length);
      if (depth > 0) return fail(start, 'comment is never closed');
    } else if (src.startsWith('"""', i)) {
      stack.push({ kind: 'raw', ...at() });
      step(3);
    } else if (c === '"') {
      stack.push({ kind: 'str', ...at() });
      step();
    } else if (c === "'" || c === '`') {
      const start = at();
      step();
      while (i < src.length && src[i] !== c && src[i] !== '\n') step(c === "'" && src[i] === '\\' ? 2 : 1);
      if (src[i] !== c) return fail(start, c === "'" ? 'character literal is never closed' : 'backtick name is never closed');
      step();
    } else if (c === '(' || c === '[' || c === '{') {
      stack.push({ kind: c, ...at() });
      step();
    } else if (c in PAIRS) {
      const want = c === '}' && top?.kind === 'tmpl' ? 'tmpl' : PAIRS[c];
      if (!top) return fail(at(), `'${c}' has no opening '${PAIRS[c]}'`);
      if (top.kind !== want) {
        const opened = top.kind === 'tmpl' ? '${' : top.kind;
        return fail(at(), `'${c}' does not match '${opened}' opened at ${top.line}:${top.col}`);
      }
      stack.pop();
      step();
    } else step();
  }
  const open = stack[stack.length - 1];
  if (!open) return null;
  const what = { str: 'string', raw: 'raw string', tmpl: "'${' template" }[open.kind] ?? `'${open.kind}'`;
  return fail(open, `${what} is never closed`);
}

async function checkKotlin(abs, repo) {
  const started = Date.now();
  const found = kotlinImbalance(fs.readFileSync(abs, 'utf8'));
  if (!found) return null;
  const label = `Kotlin (bracket, string and comment balance only; types come from the Android gate, ${seconds(Date.now() - started)})`;
  return `${label}:\n${shown(repo, abs)}:${found.line}:${found.col}: ${found.message}`;
}

// ---------- dispatch ----------

const CHECKS = [
  { test: /\.(ts|tsx|mts|cts)$/i, run: checkTypeScript },
  { test: /\.sql$/i, run: checkSql },
  { test: /\.(kt|kts)$/i, run: checkKotlin },
];

function cap(text) {
  const lines = text.split('\n');
  return lines.length > MAX_LINES ? [...lines.slice(0, MAX_LINES), `(${lines.length - MAX_LINES} more lines)`].join('\n') : text;
}

try {
  const input = readInput();
  const file = input.tool_input?.file_path;
  const check = typeof file === 'string' && CHECKS.find((c) => c.test.test(file));
  if (check) {
    const abs = realPathOf(absPath(file, input.cwd)) ?? absPath(file, input.cwd);
    const repo = topLevel(path.dirname(abs)) ?? path.dirname(abs);
    const found = await check.run(abs, repo);
    if (found) {
      process.stdout.write(
        JSON.stringify({ hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext: `After-edit check, ${cap(found)}` } }),
      );
    }
  }
} catch (err) {
  // A crash must not cost the agent its edit, so it is a warning, not a failure.
  warn(`after-edit check crashed: ${err && err.message ? err.message : err}`);
}
