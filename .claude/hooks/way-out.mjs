// The way out of a merge that left hook files in conflict (#300, sim 0029): which shell calls pass while a guard is
// broken. load-guard.mjs imports it only after a guard failed to load, and git-guard.mjs lets the same calls through
// while a guard module (GUARD_MODULES, below) is in conflict in the call's checkout; a conflict in any other hook module
// opens nothing (owner, 2026-12-05, #312 item 1). It lives apart from the loader so an edit here never touches the
// loader, and it imports only node's built-ins, so a conflict in another hook module never breaks it; if a conflict
// breaks this file, the loader falls back to an exact `git merge --abort` or `git status`.
// What it promises to catch: CLAUDE.md (The guards' promise). Known limits:
// - only a merge has its abort on the list: a rebase, cherry-pick, revert or stash pop that leaves a hook module in
//   conflict gets the reads and `git checkout --ours`, and a guard broken without a conflict (a bad edit, a missing
//   module) gets the reads; `git merge --abort` passes in either case too, in any state (a no-op with no merge);
// - `git diff` and `git log` still run any program the repo's own config names (`diff.external`, a textconv driver).
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SHELLS = new Set(['Bash', 'PowerShell', 'Monitor']);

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

// Guard reason (owner, 2026-12-05, #312 item 1; #300 round 2, item 3): the way out opens only when a guard is broken,
// so only a guard module counts: the loader, each guard it runs for any registration (any event and tool, in
// settings.json and the agent files), and the .claude/hooks modules those import, directly or not; so the loader's
// refusal, which offers this way out, and git-guard always agree. A conflict in a hook module the loader never runs
// (session-start, worktree-create, after-edit-check), or in a test or doc, breaks no guard, so it opens nothing.
// A list, not a computation: the merge that broke a guard may have left settings.json, an agent file or the modules
// themselves in conflict, and parsing those then would close the way out exactly when it is needed;
// test/load-guard.test.mjs ("way-out.mjs's guard modules") keeps the list equal to the registrations and their imports.
export const GUARD_MODULES = Object.freeze([
  'agent-areas.mjs',
  'agent-scope.mjs',
  'gh-reads.mjs',
  'git-guard.mjs',
  'guard-bash.mjs',
  'guard-files.mjs',
  'lib.mjs',
  'line-endings.mjs',
  'load-guard.mjs',
  'pre-commit.mjs',
  'recursive-delete.mjs',
  'script-git.mjs',
  'way-out.mjs',
]);
const GUARD_PATHS = new Set(GUARD_MODULES.map((f) => `.claude/hooks/${f}`));

/** The guard modules (GUARD_MODULES) a merge left in conflict (`git ls-files -u`) in the checkout holding `dir`, as keys. */
export function guardsInConflict(dir) {
  const top = typeof dir === 'string' ? gitOut(dir, ['rev-parse', '--show-toplevel'])?.trim() : null;
  if (!top) return [];
  const listed = gitOut(top, ['ls-files', '-u', '-z', '--', '.claude/hooks']) ?? '';
  const rels = new Set(listed.split('\0').filter(Boolean).map((entry) => entry.slice(entry.indexOf('\t') + 1)));
  return [...rels].filter((rel) => GUARD_PATHS.has(rel)).map((rel) => realKey(path.join(top, rel)));
}

/**
 * Is this call the way out of a guard broken by a merge: 'read' (git status, diff or log), 'abort' (git merge --abort)
 * or 'checkout' (git checkout --ours of hook modules the merge left in conflict in this file's checkout); else null.
 */
export function wayOut(input) {
  const command = input?.tool_input?.command;
  if (!SHELLS.has(input.tool_name) || typeof command !== 'string' || typeof input.cwd !== 'string') return null;
  const w = words(command, input.tool_name);
  if (!w || !/^git(?:\.exe)?$/.test(w[0] ?? '')) return null;
  const [sub, ...args] = w[1] === '--no-pager' ? w.slice(2) : w.slice(1);
  // `--output` writes a file, the one thing these read-only verbs can be made to do; git takes any unique prefix of it.
  if (['status', 'diff', 'log'].includes(sub)) return args.some((a) => a.startsWith('--ou')) ? null : 'read';
  // Guard reason (owner, 2026-12-05, #312 item 1, replacing 2026-12-04): the abort is a way out only while a guard is
  // broken: the loader asks only once a guard failed to load, and git-guard only while a guard module is in conflict in
  // the call's checkout (guardsInConflict); then any agent can end the merge, in any checkout, the lead's included, and
  // the loader's refusal names the broken checkout. Otherwise git-guard keeps it the merger's (#274's reason).
  if (sub === 'merge') return args.length === 1 && args[0] === '--abort' ? 'abort' : null;
  if (sub !== 'checkout') return null;
  // Guard reason (#300 round 2, item 2): --theirs takes the merged-in side whole, which can silently drop the other
  // side's guard change; --ours restores the guard this checkout already ran, so only --ours is a way out.
  const sides = args.filter((a) => a === '--ours' || a === '--theirs');
  const paths = args.filter((a) => a !== '--ours' && a !== '--theirs' && a !== '--');
  if (sides.length !== 1 || sides[0] !== '--ours' || paths.length === 0 || paths.some((p) => p.startsWith('-') || p.startsWith(':'))) return null;
  // Guard reason (#300 review, item 3; owner, 2026-12-05, #312 item 1): --ours on a file the merge did not leave in
  // conflict drops its edits, and a conflicted module the loader never runs breaks no guard, so only the conflicted
  // guard modules of the checkout whose guards are broken (this file's) may be checked out.
  const conflicts = guardsInConflict(HERE);
  return paths.every((p) => conflicts.includes(realKey(path.resolve(input.cwd, p)))) ? 'checkout' : null;
}
