// Guard loader (#300, sim 0029). Usage: node load-guard.mjs <guard> [<guard's args>...]
// Every guard registration (.claude/settings.json and the agents' frontmatter; PreToolUse, and PostToolUse for
// line-endings) runs this file with the guard's name, and it imports `<guard>.mjs` beside it as if node had run that
// file directly: the guard's verdict passes unchanged.
// Why it exists: a guard file that fails to load (a merge left conflict markers in it) crashed node, and with
// `onFailure: block` that refused every shell call, `git merge --abort` included. This file stays small and imports
// only node's built-ins, never the hooks' own modules, so the file a merge breaks is never this one, and no hook module
// imports it; keep it out of ordinary guard edits. The way out it lets through lives in way-out.mjs (which git-guard.mjs
// shares), imported only once a guard failed; if that import fails too, only an exact match passes (EXACT, below).
// What it promises to catch: CLAUDE.md (The guards' promise). Known limits:
// - it catches only a guard that fails to load (a parse or import error, a throw while loading); a guard that loads
//   and then misjudges or crashes is that guard's own: the PreToolUse guards fail closed (runPre), while line-endings
//   (PostToolUse) fails open, with a stderr warning and no block, when it crashes after loading;
// - a guard that reads stdin and then fails to load leaves no payload to judge, so every call is refused, the way out
//   included;
// - after a tool (PostToolUse) nothing is left to refuse: the block only says the check did not run;
// - a registration made straight to a guard's file skips it: the config test in test/load-guard.test.mjs catches one
//   in settings.json or an agent's frontmatter, nothing at run time.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
// The checkout whose guards are broken: this file's, two folders up from .claude/hooks.
const CHECKOUT = path.resolve(HERE, '..', '..');
const SHELLS = new Set(['Bash', 'PowerShell', 'Monitor']);
const WAY_OUT = '`git merge --abort`, or `git checkout --ours -- .claude/hooks/<file>`';
// Guard reason (#300 round 2, item 1): with way-out.mjs itself broken, the loader judges no paths or shell spellings
// (that code is what failed), so only these two exact command lines pass: the read and the abort that end the merge.
const EXACT = new Set(['git merge --abort', 'git status']);

/** way-out.mjs's wayOut, or null when that module fails to load as well (a throw while judging is not caught here). */
async function loadWayOut() {
  try {
    const { wayOut } = await import(pathToFileURL(path.join(HERE, 'way-out.mjs')).href);
    return typeof wayOut === 'function' ? wayOut : null;
  } catch {
    return null;
  }
}

/** The fallback way out: a shell call whose whole command line is one of EXACT. */
function exactWayOut(input) {
  const command = input.tool_input.command;
  return SHELLS.has(input.tool_name) && typeof input.cwd === 'string' && typeof command === 'string' && EXACT.has(command.trim());
}

/** The payload's hook event, once payload() has read it: 'PostToolUse' or anything else (judged as PreToolUse). */
let event = null;

/**
 * Print a refusal, written synchronously so it is out before the process ends: a PreToolUse deny, or for a PostToolUse
 * payload a top-level block, the shape that event takes (the tool has run; the block tells the model why).
 */
function deny(reason) {
  // Guard reason (#291 fix pass): line-endings runs after Edit and Write through this loader, and a PreToolUse decision
  // means nothing on a PostToolUse event; an unreadable payload keeps the PreToolUse deny, the case that matters.
  const out = event === 'PostToolUse' ? { decision: 'block', reason } : { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason } };
  fs.writeSync(1, JSON.stringify(out));
}

/** The hook payload on stdin, or null when there is none to read (the guard may have read it before it threw). */
function payload() {
  try {
    const value = JSON.parse(fs.readFileSync(0, 'utf8'));
    if (!value || typeof value !== 'object' || !value.tool_input || typeof value.tool_input !== 'object') return null;
    event = value.hook_event_name ?? null;
    return value;
  } catch {
    return null;
  }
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
      payload(); // only for its event, so the refusal takes that event's shape; no guard has read stdin yet
      deny(`load-guard.mjs was registered with ${name ? `"${name}", not a guard name` : 'no guard name'}, so it refuses every call. Fix the registration (.claude/settings.json or the agent's file).`);
      return;
    }
    const { failed, err } = await runGuard(name, rest);
    if (!failed) return;
    const input = payload();
    const marked = conflicted();
    const where = marked.length ? `; merge conflict markers in .claude/hooks/${marked.join(', .claude/hooks/')}` : '';
    if (event === 'PostToolUse') {
      // Guard reason (#291 fix pass): after the tool there is nothing left to refuse, so the block says the edit stands
      // unchecked and how to mend the guard; the shell way out has no call to judge here.
      deny(
        `${name}.mjs failed to load in the checkout ${CHECKOUT} (${err?.message ?? String(err)}${where}), so its check did not run on this ${input.tool_name ?? 'tool'} call, which stands. ` +
          `If a merge broke it, end the merge: ${WAY_OUT} on a file the merge left in conflict, each as a plain command of its own, run in that checkout. Else fix the file or report it.`,
      );
      return;
    }
    const wayOut = await loadWayOut();
    // Guard reason (#300): a broken guard refuses every call but the way out of a merge that broke it, so a conflict in
    // a guard file can be undone without a shell the broken guard would refuse.
    if (input && (wayOut ? wayOut(input) : exactWayOut(input))) return;
    const passes = wayOut
      ? `read-only git (status, diff, log) and the way out: ${WAY_OUT} on a file the merge left in conflict`
      : 'exactly `git status` and `git merge --abort` (way-out.mjs, which judges the rest of the way out, failed to load too)';
    deny(
      `${name}.mjs failed to load in the checkout ${CHECKOUT} (${err?.message ?? String(err)}${where}), so every call is refused but ${passes}, ` +
        `each as a plain command of its own, run in that checkout. If no merge broke it, fix the file or report it.`,
    );
  } catch (err) {
    // Guard reason (#300): a loader that crashes has judged nothing, so it refuses the call rather than let it through.
    deny(`load-guard.mjs crashed (${err?.message ?? String(err)}) while running ${name ?? 'no guard'}.mjs, so it refuses this call. Report it.`);
  }
}

// No hook module imports this file (the test "the loader stays loadable" holds it), so it always runs as node's entry.
main();
