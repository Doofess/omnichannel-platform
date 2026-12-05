#!/usr/bin/env node
// Removes one spec worktree (#297): `node scripts/worktree/remove.mjs <worktree path> [<integration branch>]`, run from
// the main checkout or any of its worktrees. Plain `git worktree remove` fails on this clone's long pnpm paths and
// leaves the folder as a shell of pnpm junctions (sim 0021). Node built-ins only.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

function git(args, cwd) {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8', windowsHide: true });
  return { ok: r.status === 0 && !r.error, stdout: r.stdout ?? '', stderr: (r.stderr ?? '').trim() };
}

function refuse(reason) {
  process.stderr.write(`[worktree-remove] refused: ${reason}\n`);
  process.exit(1);
}
// Guard reason: a folder that can't be read or deleted stops the run where it is, with the error named, never past it.
process.on('uncaughtException', (err) => refuse(`stopped on ${err.code ?? 'an error'}: ${err.message}`));

const isWin = process.platform === 'win32';
const key = (p) => {
  const s = path.resolve(p).replaceAll('\\', '/');
  return isWin ? s.toLowerCase() : s;
};
/** The path with links and 8.3 short names resolved; a path that doesn't exist (a dangling link's target) stays as written. */
function real(p) {
  try {
    return fs.realpathSync.native(p);
  } catch {
    return path.resolve(p);
  }
}
const within = (child, parent) => child === parent || child.startsWith(parent.endsWith('/') ? parent : `${parent}/`);

/**
 * Every link under `root` (junction or symlink, never followed) whose target lies outside it, as `link -> target`.
 * A target is judged after its own links resolve, so a link to an inside link that leads out counts as outside.
 */
function linksOutside(root) {
  const rootKey = key(real(root));
  const out = [];
  const stack = [root];
  while (stack.length) {
    const d = stack.pop();
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isSymbolicLink()) {
        const target = path.resolve(d, fs.readlinkSync(p).replace(/^\\\\\?\\/, ''));
        if (!within(key(real(target)), rootKey)) out.push(`${p} -> ${target}`);
      } else if (e.isDirectory()) stack.push(p);
    }
  }
  return out;
}

function outsideRefusal(links, when) {
  const shown = links.slice(0, 5).join('; ') + (links.length > 5 ? `; and ${links.length - 5} more` : '');
  return `${when} ${links.length} link(s) in the folder point outside it (${shown}), and a delete that follows one would reach there`;
}

const USAGE = 'usage: node scripts/worktree/remove.mjs <worktree path> [<integration branch>]';
const [target, integration, ...extra] = process.argv.slice(2);
// Guard reason: the path names the one folder this script deletes, so it is never guessed or defaulted.
if (!target || extra.length) refuse(`${USAGE}`);
const cwd = process.cwd();
const common = git(['rev-parse', '--path-format=absolute', '--git-common-dir'], cwd);
const commonDir = common.ok ? common.stdout.trim() : '';
// Guard reason: the worktree folder is found from the main checkout, so a caller outside any non-bare checkout has none.
if (!commonDir || path.basename(commonDir).toLowerCase() !== '.git') refuse(`run it inside the repo's main checkout or one of its worktrees; ${USAGE}`);
const main = path.dirname(commonDir);
const worktrees = path.join(main, '.claude', 'worktrees');
const dir = path.resolve(cwd, target);

let stat = null;
try {
  stat = fs.lstatSync(dir);
} catch {
  /* judged below */
}
// Guard reason (#297): only a folder directly under the main checkout's worktree folder, where worktree-create.mjs makes
// them, is a spec worktree; the main checkout, a sibling's subfolder or any other path is never deleted here.
if (!stat || key(real(path.dirname(dir))) !== key(real(worktrees)))
  refuse(`${dir} is not directly under the main checkout's worktree folder ${worktrees}`);
// Guard reason: a link there would make the delete act on its target, which may be anywhere.
if (stat.isSymbolicLink() || !stat.isDirectory()) refuse(`${dir} is a link or a file, not a worktree folder`);

const list = git(['worktree', 'list', '--porcelain'], main);
const entry = list.ok
  ? list.stdout
      .split(/\r?\n\r?\n/)
      .map((block) => block.split(/\r?\n/))
      .find((lines) => lines.some((l) => l.startsWith('worktree ') && key(real(l.slice(9))) === key(real(dir))))
  : undefined;
// Guard reason (#297): a folder git doesn't list is not a worktree git can remove; deleting it by hand is the owner's call.
if (!entry) refuse(`${dir} is not in \`git worktree list\` for ${main}`);
// Guard reason: Windows can't delete the folder a process stands in, and git would stop halfway.
if (within(key(real(cwd)), key(real(dir)))) refuse(`run it from outside ${dir}, such as the main checkout ${main}`);
const branch = entry.find((l) => l.startsWith('branch refs/heads/'))?.slice('branch refs/heads/'.length) ?? null;
const into = integration ? git(['rev-parse', '--verify', '-q', `${integration}^{commit}`], main) : null;
// Guard reason: a misspelt integration branch would silently keep every branch, so it stops the run before any delete.
if (into && !into.ok) refuse(`git finds no integration branch ${integration}; nothing was deleted`);
// The ref the integration branch's name resolves to, compared as a ref, so `spec`, `heads/spec` and `refs/heads/spec`
// all name the same branch.
const intoRef = into ? git(['rev-parse', '--symbolic-full-name', integration], main).stdout.trim() : '';
// Guard reason (PR #309 review round 2): a remote ref, tag or commit (`origin/spec`) is not the local branch the keep
// below compares, so the local integration branch would be deleted as one it contains itself; it stops the run first.
if (into && !intoRef.startsWith('refs/heads/'))
  refuse(`${integration} is not a local branch (it resolves to ${intoRef || 'a commit'}); name the local integration branch; nothing was deleted`);
// Guard reason (sim 0021): the folder is deleted whole, so a junction leading out of it is refused before git or this
// script deletes anything; nothing here may reach past the worktree's own folder.
const before = linksOutside(dir);
if (before.length) refuse(outsideRefusal(before, 'nothing was deleted:'));
// core.longpaths: without it git can't delete pnpm's paths past 260 characters, and stops with the folder half deleted (sim 0021).
const removed = git(['-c', 'core.longpaths=true', 'worktree', 'remove', dir], main);
const stillListed = () => {
  const again = git(['worktree', 'list', '--porcelain'], main);
  return !again.ok || again.stdout.split(/\r?\n/).some((l) => l.startsWith('worktree ') && key(real(l.slice(9))) === key(real(dir)));
};
// Guard reason: git refuses a worktree with changes or a lock before deleting anything; that refusal stands, since
// forcing it would lose the uncommitted work. A failure after git dropped the entry (a partial delete) goes on below.
if (!removed.ok && stillListed()) refuse(`git worktree remove failed, and the worktree is kept: ${removed.stderr}`);
if (fs.existsSync(dir)) {
  // Guard reason (sim 0021): what git leaves behind is deleted whole, so each link left is checked again first.
  const left = linksOutside(dir);
  if (left.length) refuse(outsideRefusal(left, 'git removed the worktree, but the folder is kept:'));
  fs.rmSync(dir, { recursive: true, force: true });
}
process.stdout.write(`[worktree-remove] removed ${dir}\n`);

// Guard reason (PR #309 review): a worktree on the integration branch itself passes the containment check (a branch
// contains itself), and deleting it would lose the integration branch and any merge not pushed yet.
if (into && branch && intoRef === `refs/heads/${branch}`) {
  process.stdout.write(`[worktree-remove] kept branch ${branch}: it is the integration branch, and only the worktree goes\n`);
} else if (into && branch && (branch === 'main' || branch === 'master')) {
  // Guard reason (PR #309 review round 2): every integration branch contains main, so the check below would delete it.
  process.stdout.write(`[worktree-remove] kept branch ${branch}: this script never deletes main or master\n`);
} else if (into && branch) {
  if (git(['merge-base', '--is-ancestor', `refs/heads/${branch}`, into.stdout.trim()], main).ok) {
    // -D, since this script has just checked the branch against the named integration branch, which `branch -d`
    // doesn't know (it checks HEAD and the upstream).
    const del = git(['branch', '-D', branch], main);
    process.stdout.write(
      del.ok ? `[worktree-remove] deleted branch ${branch}: ${integration} contains it\n` : `[worktree-remove] kept branch ${branch}: ${del.stderr}\n`,
    );
    if (!del.ok) process.exitCode = 1;
  } else process.stdout.write(`[worktree-remove] kept branch ${branch}: ${integration} doesn't contain it\n`);
} else if (branch) process.stdout.write(`[worktree-remove] kept branch ${branch}: no integration branch named\n`);
