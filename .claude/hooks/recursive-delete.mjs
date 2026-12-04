// Recursive deletes of dangerous targets (#282). guard-bash.mjs runs the every-session rules for every shell command;
// git-guard.mjs, which each roster agent's frontmatter runs with the agent's name, adds a writer's own-places rule.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { absPath, analyze, commandsIn, git, mainCheckoutOf, pathKey, shellScripts, topLevel } from './lib.mjs';

// The names that delete in Bash, PowerShell (every alias of Remove-Item) and cmd.
const DELETERS = new Set(['rm', 'remove-item', 'ri', 'del', 'erase', 'rd', 'rmdir']);
const COMPUTERS = new Set(['xargs', 'find']); // commands that run a delete on paths they compute
const RM_RECURSIVE = /^-[rRfivdI]*[rR][rRfivdI]*$/; // GNU rm's short options holding -r or -R: -rf, -fR, -r
const PS_RECURSE = /^-r(?:e(?:c(?:u(?:r(?:s(?:e)?)?)?)?)?)?(?::.*)?$/i; // -Recurse and every prefix of it, -Recurse:$x
const CMD_RECURSIVE = /^\/s$/i; // rd /s, rmdir /s, del /s
const PS_PATH = /^-(?:path|pspath|literalpath|lp)$/i;
const PS_PATH_GLUED = /^-(?:path|pspath|literalpath|lp):(.*)$/i;
const PS_VALUED = /^-(?:filter|include|exclude|credential|stream)$/i;

const nameOf = (word) => path.basename(String(word).replaceAll('\\', '/')).toLowerCase().replace(/\.exe$/, '');

const isRecursive = (args) => args.some((a) => a === '--recursive' || RM_RECURSIVE.test(a) || PS_RECURSE.test(a) || CMD_RECURSIVE.test(a));

/** The paths a delete names: its operands, `-Path`/`-LiteralPath` values and each item of a PowerShell `a,b` list. */
function targetsOf(args) {
  const out = [];
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    let m;
    if (a === '--') {
      out.push(...args.slice(i + 1));
      break;
    }
    if (PS_PATH.test(a)) out.push(args[(i += 1)] ?? '');
    else if ((m = PS_PATH_GLUED.exec(a))) out.push(m[1]);
    else if (PS_VALUED.test(a)) i += 1;
    else if (!/^-./.test(a) && !/^\/[a-z]$/i.test(a)) out.push(a);
  }
  return out.flatMap((t) => (t.includes(',') ? t.split(',') : [t]));
}

const VARIABLE = /[$`]|%[^%\s]+%/; // Bash and PowerShell `$X`, `${X}`, `$env:X`, `$(...)`, backticks; cmd's `%X%`

// Guard reason: an unset variable expands to nothing, so `rm -rf "$SCRATCH/"*` deletes from the folder above it; a
// variable-built target can't be judged before it runs, and the owner has lost a backup to one.
function variableTarget(target) {
  if (!target.trim()) return 'an empty target';
  if (VARIABLE.test(target)) return `${target}, a path built from a variable`;
  return null;
}

/** Does the glob segment `seg` match the file name `name`? (`*`, `?` and `[...]`, case-insensitive as on Windows) */
function globMatches(seg, name) {
  const re = seg.replace(/[.+^${}()|\\]/g, '\\$&').replaceAll('*', '.*').replaceAll('?', '.').replace(/\[!/g, '[^');
  try {
    return new RegExp(`^${re}$`, 'i').test(name);
  } catch {
    return true; // an unreadable glob may match anything
  }
}

/**
 * The folder a target deletes, as an absolute path: `~` is the home folder and Git Bash's `/tmp` the OS temp folder.
 * A glob that can match any name, `.git` or `.claude` (`dist/*`, `.g*`) is judged as the folder it is in, since it
 * empties that folder or takes what guards it; a narrower one (`*.log`) as a path inside that folder.
 */
function resolveTarget(target, dir) {
  let t = target.replace(/^~(?=$|[\\/])/, () => os.homedir());
  if (process.platform === 'win32') t = t.replace(/^\/tmp(?=$|\/)/, () => os.tmpdir());
  const parts = t.split(/[\\/]/);
  const wild = parts.findIndex((p) => /[*?[]/.test(p));
  if (wild >= 0 && ['name', '.git', '.claude'].some((n) => globMatches(parts[wild], n))) {
    t = wild === 0 ? '.' : `${parts.slice(0, wild).join('/')}/`;
  }
  return absPath(t || '.', dir);
}

const within = (key, outer) => key === outer || key.startsWith(outer.endsWith('/') ? outer : `${outer}/`);

/** The places no session deletes, each `{ key, what, inside }`: `inside` also refuses what is in it. */
function protectedPlaces(cwd) {
  const places = [{ key: pathKey(path.join(os.homedir(), '.claude')), what: '~/.claude, which holds the Claude Code setup', inside: true }];
  const mains = new Set([cwd, process.env.CLAUDE_PROJECT_DIR].filter(Boolean).map(mainCheckoutOf).filter(Boolean));
  for (const main of mains) {
    places.push({ key: pathKey(main), what: `the main checkout (${main}), which holds the owner's work` });
    const list = git(['worktree', 'list', '--porcelain'], { cwd: main });
    for (const line of list.ok ? list.stdout.split('\n') : []) {
      const wt = /^worktree (.+)$/.exec(line.trim())?.[1];
      if (wt) places.push({ key: pathKey(wt), what: `a checkout (${wt}) with its uncommitted work` });
    }
  }
  return places;
}

/** Why deleting `target`, the folder `abs`, is refused for every session, or null. */
function protectedTarget(target, abs, places) {
  const key = pathKey(abs);
  // Guard reason: a `.git` folder holds a checkout's history and every worktree's link to it (`apps/*/.git` too).
  if (/(?:^|[\\/])\.git(?:[\\/]|$)/i.test(`${key}/${target}`)) return `${target}, inside a .git folder, which holds the repo's history`;
  // Guard reason: deleting a folder deletes what is under it, so a protected place's parents are refused with it.
  for (const p of places) if (within(p.key, key) || (p.inside && within(key, p.key))) return `${abs}, which is or holds ${p.what}`;
  // Guard reason: a checkout's root holds its uncommitted work, in any repo on the PC.
  const top = fs.existsSync(abs) ? topLevel(abs) : null;
  if (top && pathKey(top) === key) return `${abs}, a checkout's root, with its uncommitted work`;
  return null;
}

/** Every recursive delete in `command`, wrapped shells included, as `{ targets, dir }`. */
function recursiveDeletes(command, cwd) {
  const out = [];
  for (const script of shellScripts(command, cwd)) {
    for (const seg of analyze(script.command, script.cwd)) {
      if (seg.group) continue;
      for (const cmd of commandsIn(seg.words)) {
        if (DELETERS.has(nameOf(cmd.name))) {
          if (isRecursive(cmd.args)) out.push({ targets: targetsOf(cmd.args), dir: seg.dir });
          continue;
        }
        // `xargs rm -rf`, `find -exec rm -rf {} +`: the delete's own words are this command's arguments.
        if (!COMPUTERS.has(nameOf(cmd.name))) continue;
        const k = cmd.args.findIndex((a) => DELETERS.has(nameOf(a)));
        if (k >= 0 && isRecursive(cmd.args.slice(k + 1))) out.push({ computed: true, dir: seg.dir });
      }
    }
  }
  return out;
}

const DELETE_WORD = /(?:^|[^\w-])(?:rm|rd|rmdir|del|erase|ri|remove-item)(?:\.exe)?(?![\w-])/i;
/** Whether `command` (or a script it wraps) names a delete: the hooks judge only those, so a crash can't stop the rest. */
export const mayDelete = (command, cwd) => shellScripts(command, cwd).some((s) => DELETE_WORD.test(s.command));

const refusal = (problem) =>
  `Refused by the recursive-delete guard: a recursive delete of ${problem}. ` +
  'Name the literal path of a folder inside your own worktree or your scratch folder. ' +
  'If you need this delete itself, report it; do not route around the guard.';

/** The every-session verdict on `command` run from `cwd`: a refusal, or null. */
export function deleteReason(command, cwd) {
  let places = null; // read once, and only when a literal target needs it
  for (const del of recursiveDeletes(command, cwd)) {
    // Guard reason (#282's call on xargs, which #281 left open): xargs and find -exec hand the delete paths this guard
    // can't see before they run, like a variable; delete each literal path, or with `find -delete` from your own folder.
    if (del.computed) return refusal('targets another command computes (xargs, find -exec), which this guard cannot judge');
    // Guard reason: with no target named, the targets come from a pipe, which this guard can't read.
    if (!del.targets.length) return refusal('no target named (its targets come from a pipe, or it is empty), which this guard cannot judge');
    for (const t of del.targets) {
      const problem = variableTarget(t) ?? protectedTarget(t, resolveTarget(t, del.dir), (places ??= protectedPlaces(cwd)));
      if (problem) return refusal(problem);
    }
  }
  return null;
}

/** The writer's own worktree as a path key: the checkout it works in, unless that is the main or the lead's checkout. */
function ownWorktree(cwd) {
  const top = cwd ? topLevel(cwd) : null;
  if (!top) return null;
  const others = [mainCheckoutOf(cwd), topLevel(process.env.CLAUDE_PROJECT_DIR)].filter(Boolean).map(pathKey);
  return others.includes(pathKey(top)) ? null : pathKey(top);
}

/** A writer's verdict, beside the every-session one: a refusal unless each target is inside its own places, or null. */
export function writerDeleteReason(command, cwd) {
  const own = ownWorktree(cwd);
  const temp = pathKey(os.tmpdir());
  for (const del of recursiveDeletes(command, cwd)) {
    if (del.computed || !del.targets.length) return refusal('targets this guard cannot see');
    for (const t of del.targets) {
      const problem = variableTarget(t);
      if (problem) return refusal(problem);
      const key = pathKey(resolveTarget(t, del.dir));
      // Guard reason: a writer cleans only its own places, its worktree and the OS temp folder (never either folder
      // itself), so a slip can't reach another agent's worktree, the owner's files or the shared temp folder.
      if ((own && key !== own && within(key, own)) || (key !== temp && within(key, temp))) continue;
      return refusal(`${t}, outside your own worktree (${own ?? 'none: you are not in one'}) and the OS temp folder (${os.tmpdir()})`);
    }
  }
  return null;
}
