// PreToolUse guard loader (#300, sim 0029). Usage: node load-guard.mjs <guard> [<guard's args>...]
// Every guard registration (.claude/settings.json and the agents' frontmatter) runs this file with the guard's name,
// and it imports `<guard>.mjs` beside it as if node had run that file directly: the guard's verdict passes unchanged.
// Why it exists: a guard file that fails to load (a merge left conflict markers in it) crashed node, and with
// `onFailure: block` that refused every shell call, `git merge --abort` included. This file stays small and imports
// only node's built-ins, never the hooks' own modules, so the file a merge breaks is never this one; keep it out of
// ordinary guard edits. git-guard.mjs imports its wayOut and hooksInConflict, so a guard that still loads lets the
// same way out through while the merge is unresolved.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SHELLS = new Set(['Bash', 'PowerShell', 'Monitor']);
const WAY_OUT = '`git merge --abort`, or `git checkout --ours -- .claude/hooks/<file>` (or `--theirs`)';

/** Print a PreToolUse deny decision, written synchronously so it is out before the process ends. */
function deny(reason) {
  fs.writeSync(1, JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason } }));
}

/** The hook payload on stdin, or null when there is none to read (the guard may have read it before it threw). */
function payload() {
  try {
    const value = JSON.parse(fs.readFileSync(0, 'utf8'));
    return value && typeof value === 'object' && value.tool_input && typeof value.tool_input === 'object' ? value : null;
  } catch {
    return null;
  }
}

// Any of these makes a command line more than one plain git call: chaining, pipes, redirects, expansions, globs, a
// comment, a PowerShell array (`a,b` is two arguments) or splat (`@a` adds a variable's) and, in Bash, `\` escapes.
// A `~` is expanded only at a word's start (below); inside a word it is an 8.3 name's (`HOMEOF~1`).
const UNSAFE = /[;&|<>$`(){}[\]*?#,!@\r\n]/;

/** The words of a plain command line, quotes removed; null when it is anything but plain words. */
function words(command, tool) {
  if (UNSAFE.test(command) || (tool !== 'PowerShell' && command.includes('\\'))) return null;
  const out = [];
  const re = /\s*(?:"([^"]*)"|'([^']*)'|([^\s"']+))(?=\s|$)/y;
  let m;
  let at = 0;
  while (at < command.trimEnd().length && (m = re.exec(command))) {
    out.push(m[1] ?? m[2] ?? m[3]);
    at = re.lastIndex;
  }
  return at >= command.trimEnd().length && !out.some((w) => w.startsWith('~')) ? out : null;
}

/**
 * A path as one key: real, long-named and, on Windows, case-folded, so an 8.3 or junction spelling matches git's own
 * (lib.mjs's pathKey, sim 0023). A path that doesn't exist keys by its parent's real path.
 */
function realKey(p) {
  let real;
  try {
    real = fs.realpathSync.native(p);
  } catch {
    try {
      real = path.join(fs.realpathSync.native(path.dirname(p)), path.basename(p));
    } catch {
      real = path.resolve(p);
    }
  }
  return process.platform === 'win32' ? real.toLowerCase() : real;
}

const gitOut = (cwd, args) => {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8', windowsHide: true });
  return r.status === 0 ? r.stdout : null;
};

/** The files under .claude/hooks that a merge left in conflict (`git ls-files -u`) in the checkout holding `dir`, as keys. */
export function hooksInConflict(dir) {
  const top = typeof dir === 'string' ? gitOut(dir, ['rev-parse', '--show-toplevel'])?.trim() : null;
  if (!top) return [];
  const listed = gitOut(top, ['ls-files', '-u', '-z', '--', '.claude/hooks']) ?? '';
  const rels = new Set(listed.split('\0').filter(Boolean).map((entry) => entry.slice(entry.indexOf('\t') + 1)));
  return [...rels].map((rel) => realKey(path.join(top, rel)));
}

/**
 * Is this call the way out of a guard broken by a merge: 'read' (git status, diff or log), 'abort' (git merge --abort)
 * or 'checkout' (git checkout --ours|--theirs of files the merge left in conflict in this file's checkout); else null.
 */
export function wayOut(input) {
  const command = input?.tool_input?.command;
  if (!SHELLS.has(input.tool_name) || typeof command !== 'string' || typeof input.cwd !== 'string') return null;
  const w = words(command, input.tool_name);
  if (!w || !/^git(?:\.exe)?$/.test(w[0] ?? '')) return null;
  const [sub, ...args] = w[1] === '--no-pager' ? w.slice(2) : w.slice(1);
  // `--output` writes a file, the one thing these read-only verbs can be made to do; git takes any unique prefix of it.
  if (['status', 'diff', 'log'].includes(sub)) return args.some((a) => a.startsWith('--ou')) ? null : 'read';
  if (sub === 'merge') return args.length === 1 && args[0] === '--abort' ? 'abort' : null;
  if (sub !== 'checkout') return null;
  const sides = args.filter((a) => a === '--ours' || a === '--theirs');
  const paths = args.filter((a) => a !== '--ours' && a !== '--theirs' && a !== '--');
  if (sides.length !== 1 || paths.length === 0 || paths.some((p) => p.startsWith('-') || p.startsWith(':'))) return null;
  // Guard reason (#300 review, item 3): --ours on a file the merge did not leave in conflict drops its edits, so only
  // the conflicted hooks files of the checkout whose guards are broken (this file's) may be checked out.
  const conflicts = hooksInConflict(HERE);
  return paths.every((p) => conflicts.includes(realKey(path.resolve(input.cwd, p)))) ? 'checkout' : null;
}

/** The hook modules beside this file that hold merge conflict markers (Node's import error names no file). */
function conflicted() {
  try {
    const marker = /^(?:<{7}|>{7})(?: |$)/m;
    return fs.readdirSync(HERE).filter((f) => f.endsWith('.mjs') && marker.test(fs.readFileSync(path.join(HERE, f), 'utf8')));
  } catch {
    return [];
  }
}

/**
 * Import the guard as node's entry. Its stdout is held until the import settles: a guard that loads has it passed on
 * byte for byte; one that throws while loading has it dropped, so the loader's verdict is the only one printed.
 */
async function runGuard(name, rest) {
  const file = path.join(HERE, `${name}.mjs`);
  process.argv = [process.argv[0], file, ...rest];
  const held = [];
  let holding = true;
  const release = () => {
    if (holding && held.length) fs.writeSync(1, Buffer.concat(held));
    holding = false;
  };
  const write = process.stdout.write;
  process.stdout.write = (chunk, encoding, done) => {
    held.push(Buffer.from(chunk, typeof encoding === 'string' ? encoding : 'utf8'));
    (typeof encoding === 'function' ? encoding : done)?.();
    return true;
  };
  process.once('exit', release); // a guard that calls process.exit while loading still has its verdict printed
  try {
    await import(pathToFileURL(file).href);
    return { failed: false };
  } catch (err) {
    // Guard reason (#300 review, item 2): `throw undefined` or `Promise.reject()` fails the load as surely as an Error.
    held.length = 0;
    return { failed: true, err };
  } finally {
    process.stdout.write = write;
    release();
  }
}

async function main() {
  const [, , name, ...rest] = process.argv;
  try {
    // Guard reason (#300): a registration that names no guard, or names a path, has no guard here to run, so it refuses
    // every call rather than run none.
    if (!/^[a-z][a-z0-9-]*$/.test(name ?? '')) {
      deny(`load-guard.mjs was registered with ${name ? `"${name}", not a guard name` : 'no guard name'}, so it refuses every call. Fix the registration (.claude/settings.json or the agent's file).`);
      return;
    }
    const { failed, err } = await runGuard(name, rest);
    if (!failed) return;
    const input = payload();
    // Guard reason (#300): a broken guard refuses every call but the way out of a merge that broke it, so a conflict in
    // a guard file can be undone without a shell the broken guard would refuse.
    if (input && wayOut(input)) return;
    const marked = conflicted();
    const where = marked.length ? `; merge conflict markers in .claude/hooks/${marked.join(', .claude/hooks/')}` : '';
    deny(
      `${name}.mjs failed to load (${err?.message ?? String(err)}${where}), so every call is refused but read-only git (status, diff, log) ` +
        `and the way out: ${WAY_OUT} on a file the merge left in conflict, each as a plain command of its own. If no merge broke it, fix the file or report it.`,
    );
  } catch (err) {
    // Guard reason (#300): a loader that crashes has judged nothing, so it refuses the call rather than let it through.
    deny(`load-guard.mjs crashed (${err?.message ?? String(err)}) while running ${name ?? 'no guard'}.mjs, so it refuses this call. Report it.`);
  }
}

// Runs only as node's entry: git-guard.mjs imports this file for wayOut. No top-level await, so that import finds this
// module evaluated rather than waiting on the guard import that is waiting on it.
if (import.meta.main ?? realKey(process.argv[1] ?? '') === realKey(fileURLToPath(import.meta.url))) main();
