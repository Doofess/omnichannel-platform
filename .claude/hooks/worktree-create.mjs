// WorktreeCreate hook: makes the git worktree Claude Code asked for and readies it before the session or agent starts.
// It replaces Claude Code's own `git worktree add`, which has no step that installs dependencies.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { git, mainCheckoutOf, pathKey, readInput, topLevel, worktreeBranch } from './lib.mjs';
import { scratchFolderOf } from './recursive-delete.mjs';

function fail(message) {
  process.stderr.write(`[worktree-create] ${message}\n`);
  process.exit(1);
}

const input = readInput();
const name = input.name;
// Guard: the name becomes a folder and a branch, so only a plain slug may through; a path in it could put the worktree anywhere.
// Claude Code's names are slugs such as `agent-a1b2` or `bold-oak-a3f2` (a `/` the user types arrives as `+`).
if (typeof name !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._+-]*$/.test(name) || name.includes('..'))
  fail(`refusing the worktree name ${JSON.stringify(name)}: only letters, digits and . _ + - are allowed`);
const source = topLevel(input.cwd || process.cwd());
if (!source) fail(`no git checkout at ${input.cwd}`);

// Worktrees go under the main checkout, where Claude Code puts its own, even when the caller is itself a worktree.
const root = mainCheckoutOf(source);
if (!root) fail(`no main checkout found for ${source} (a bare repo, or git failed)`);
const dir = path.join(root, '.claude', 'worktrees', name);

// A known name reopens its worktree as it stands, as Claude Code does, so a resumed agent finds its own work.
const listed = git(['worktree', 'list', '--porcelain'], { cwd: source });
const entry = listed.ok
  ? listed.stdout.split(/\r?\n\r?\n/).map((block) => block.split(/\r?\n/)).find((lines) => lines.some((l) => l.startsWith('worktree ') && pathKey(l.slice(9)) === pathKey(dir)))
  : undefined;
// Guard: only a live entry whose folder is still a checkout reopens. A folder deleted by hand leaves a `prunable` entry;
// reopening it would start the agent in a bare folder that git resolves to the main checkout (PR #240 review, 2).
const reopen = !!entry && !entry.some((l) => l.startsWith('prunable')) && fs.existsSync(path.join(dir, '.git'));
// A stale entry blocks `git worktree add` at its path and its branch, so it is pruned first; prune drops only entries whose folder is gone.
if (entry && !reopen) git(['worktree', 'prune'], { cwd: source });

if (!reopen) {
  // Base: the caller's HEAD. This hook is the only source of the base: Claude Code's worktree.baseRef setting is not
  // read once a WorktreeCreate hook exists, so settings.json does not set it.
  const branch = worktreeBranch(name);
  const exists = git(['rev-parse', '--verify', '-q', `refs/heads/${branch}^{commit}`], { cwd: source }).ok;
  // The branch outlives `git worktree remove`. Guard: it moves to HEAD only when that loses nothing (HEAD contains it);
  // with commits of its own it is reopened as it stands, as a known name's worktree is.
  const behind = exists && git(['merge-base', '--is-ancestor', branch, 'HEAD'], { cwd: source }).ok;
  const args = !exists ? ['-b', branch, dir, 'HEAD'] : behind ? ['-B', branch, dir, 'HEAD'] : [dir, branch];
  if (exists && !behind) process.stderr.write(`[worktree-create] reopening ${branch} as it stands: it has commits HEAD lacks\n`);
  const add = git(['worktree', 'add', '-q', ...args], { cwd: source });
  if (!add.ok) fail(`git worktree add failed: ${add.stderr}`);
}

// The writer's scratch folder, the one temp place its recursive deletes may reach (recursive-delete.mjs), made here so
// its agent file can name it as ready. Guard: a folder that can't be made fails the creation (exit 1), naming it.
const scratch = scratchFolderOf(dir);
try {
  fs.mkdirSync(scratch, { recursive: true });
} catch (err) {
  fail(`could not make the scratch folder ${scratch} (the worktree is kept): ${err.code ?? 'error'}: ${err.message}`);
}

// .worktreeinclude: Claude Code skips it once a WorktreeCreate hook exists, so the hook copies its files (the local settings among them).
// As in Claude Code, a listed file is copied only when git ignores it, so a tracked file keeps its committed text.
// Each file comes from the caller's checkout, or else from the main checkout (a lead's worktree may lack it).
// Guard: only literal paths are read; a glob fails the creation instead of silently copying nothing.
const includeFile = path.join(source, '.worktreeinclude');
const includes = fs.existsSync(includeFile)
  ? fs.readFileSync(includeFile, 'utf8').split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#'))
  : [];
for (const rel of includes) {
  if (/[*?[\]!\\]/.test(rel) || rel.split('/').includes('..')) fail(`.worktreeinclude: "${rel}" is not a literal path inside the repo`);
  const from = [source, root].find(
    (checkout) => fs.existsSync(path.join(checkout, rel)) && git(['check-ignore', '-q', '--', rel], { cwd: checkout }).ok,
  );
  if (!from || (reopen && fs.existsSync(path.join(dir, rel)))) continue;
  fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
  fs.copyFileSync(path.join(from, rel), path.join(dir, rel));
}

/** Run a fixed command line in the worktree; its output goes to stderr, since stdout carries only the path. */
function sh(command, cwd = dir) {
  const r = spawnSync(command, { cwd, shell: true, stdio: ['ignore', 2, 2], windowsHide: true });
  return r.status === 0 && !r.error;
}

// Guard: a failed install fails the creation, so an agent never starts in a worktree whose tests and LSP can't run.
// The pnpm version comes from package.json's packageManager; it is checked before it reaches a shell.
// A reopened worktree that already has its install keeps it: its lockfile may be mid-change by the agent working there.
const pkgFile = path.join(dir, 'package.json');
if (fs.existsSync(pkgFile) && !(reopen && fs.existsSync(path.join(dir, 'node_modules', '.modules.yaml')))) {
  const pm = JSON.parse(fs.readFileSync(pkgFile, 'utf8')).packageManager ?? '';
  if (!/^pnpm@[0-9A-Za-z.+-]+$/.test(pm)) fail(`package.json's packageManager is not a pnpm version: "${pm}"`);
  if (!sh(`npx -y ${pm} install --frozen-lockfile`)) fail(`pnpm install failed in ${dir} (the worktree is kept)`);
}

// Electron: pnpm here leaves the package without its binary (no path.txt), and the Windows app then stops with "Electron uninstall".
// Its own install.js fetches the binary, from Electron's download cache when it has it.
const store = path.join(dir, 'node_modules', '.pnpm');
for (const entry of fs.existsSync(store) ? fs.readdirSync(store) : []) {
  const electron = path.join(store, entry, 'node_modules', 'electron');
  if (!entry.startsWith('electron@') || fs.existsSync(path.join(electron, 'path.txt'))) continue;
  if (!fs.existsSync(path.join(electron, 'install.js'))) continue;
  if (!sh('node install.js', electron)) fail(`electron's install.js failed in ${electron} (the worktree is kept)`);
}

process.stdout.write(`${dir}\n`);
