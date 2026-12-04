// PreToolUse guard loader (#300, sim 0029). Usage: node load-guard.mjs <guard> [<guard's args>...]
// Every guard registration (.claude/settings.json and the agents' frontmatter) runs this file with the guard's name,
// and it imports `<guard>.mjs` beside it as if node had run that file directly: the guard's verdict passes unchanged.
// Why it exists: a guard file that fails to load (a merge left conflict markers in it) crashed node, and with
// `onFailure: block` that refused every shell call, `git merge --abort` included. This file stays small and imports
// only node's built-ins, never the hooks' own modules, so the file a merge breaks is never this one; keep it out of
// ordinary guard edits.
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
const UNSAFE = /[;&|<>$`(){}[\]*?#~,!@\r\n]/;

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
  return at >= command.trimEnd().length ? out : null;
}

const key = (p) => (process.platform === 'win32' ? path.resolve(p).toLowerCase() : path.resolve(p));

/** Is `p`, as git run in `cwd` reads it, the hooks folder of cwd's checkout or inside it? */
function underHooks(p, cwd) {
  const top = spawnSync('git', ['rev-parse', '--show-toplevel'], { cwd, encoding: 'utf8', windowsHide: true });
  if (top.status !== 0 || !top.stdout.trim() || p.startsWith(':') || p.startsWith('-')) return false;
  const hooks = key(path.join(top.stdout.trim(), '.claude', 'hooks'));
  const target = key(path.resolve(cwd, p));
  return target === hooks || target.startsWith(hooks + path.sep);
}

/** Is this call the way out of a broken guard: read-only git, `git merge --abort`, or a checkout of hooks files? */
function wayOut(input) {
  const command = input.tool_input.command;
  if (!SHELLS.has(input.tool_name) || typeof command !== 'string' || typeof input.cwd !== 'string') return false;
  const w = words(command, input.tool_name);
  if (!w || !/^git(?:\.exe)?$/.test(w[0] ?? '')) return false;
  const [sub, ...args] = w[1] === '--no-pager' ? w.slice(2) : w.slice(1);
  // `--output` writes a file, the one thing these read-only verbs can be made to do; git takes any unique prefix of it.
  if (['status', 'diff', 'log'].includes(sub)) return !args.some((a) => a.startsWith('--ou'));
  if (sub === 'merge') return args.length === 1 && args[0] === '--abort';
  if (sub !== 'checkout') return false;
  const sides = args.filter((a) => a === '--ours' || a === '--theirs');
  const paths = args.filter((a) => a !== '--ours' && a !== '--theirs' && a !== '--');
  return sides.length === 1 && paths.length > 0 && paths.every((p) => underHooks(p, input.cwd));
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
    return null;
  } catch (err) {
    held.length = 0;
    return err;
  } finally {
    process.stdout.write = write;
    release();
  }
}

const [, , name, ...rest] = process.argv;
try {
  // Guard reason (#300): a registration that names no guard, or names a path, has no guard here to run, so it refuses
  // every call rather than run none.
  if (!/^[a-z][a-z0-9-]*$/.test(name ?? '')) {
    deny(`load-guard.mjs was registered with ${name ? `"${name}", not a guard name` : 'no guard name'}, so it refuses every call. Fix the registration (.claude/settings.json or the agent's file).`);
  } else {
    const err = await runGuard(name, rest);
    const input = err ? payload() : null;
    // Guard reason (#300): a broken guard refuses every call but the way out of a merge that broke it, so a conflict in
    // a guard file can be undone without a shell the broken guard would refuse.
    if (err && !(input && wayOut(input))) {
      const marked = conflicted();
      const where = marked.length ? `; merge conflict markers in .claude/hooks/${marked.join(', .claude/hooks/')}` : '';
      deny(
        `${name}.mjs failed to load (${err?.message ?? err}${where}), so every call is refused but read-only git (status, diff, log) ` +
          `and the way out: ${WAY_OUT}, each as a plain command of its own. If no merge broke it, fix the file or report it.`,
      );
    }
  }
} catch (err) {
  // Guard reason (#300): a loader that crashes has judged nothing, so it refuses the call rather than let it through.
  deny(`load-guard.mjs crashed (${err?.message ?? err}) while running ${name ?? 'no guard'}.mjs, so it refuses this call. Report it.`);
}
