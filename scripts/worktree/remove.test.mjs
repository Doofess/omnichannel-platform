// Tests for the worktree removal script (scripts/worktree/remove.mjs), through its command line, on temp repos made
// here: a main checkout with worktrees under its .claude/worktrees folder, as worktree-create.mjs makes them.
// The temp repos live in this checkout's scratch folder (<OS temp>\omni-scratch\<checkout folder>\), the one temp
// place a writer may delete (.claude/hooks/recursive-delete.mjs). Never point this script at a real worktree here.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SCRIPT = path.join(HERE, 'remove.mjs');
const SCRATCH = path.join(os.tmpdir(), 'omni-scratch', path.basename(path.resolve(HERE, '..', '..')));
const made = [];
after(() => {
  for (const d of made) fs.rmSync(d, { recursive: true, force: true });
});

function git(cwd, ...args) {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8', windowsHide: true });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${r.stderr}`);
  return r.stdout;
}

function tmp(prefix) {
  fs.mkdirSync(SCRATCH, { recursive: true });
  const d = fs.realpathSync.native(fs.mkdtempSync(path.join(SCRATCH, prefix)));
  made.push(d);
  return d;
}

/** A main checkout on `main` whose node_modules are ignored, as this repo's are. */
function mainRepo() {
  const dir = tmp('wt-remove-');
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'config', 'user.email', 't@example.com');
  git(dir, 'config', 'user.name', 'T');
  git(dir, 'config', 'commit.gpgsign', 'false');
  fs.writeFileSync(path.join(dir, '.gitignore'), 'node_modules/\n');
  fs.writeFileSync(path.join(dir, 'a.txt'), 'a\n');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'init');
  return dir;
}

/** A worktree `name` on branch `branch`, under the main checkout's worktree folder unless `parent` says otherwise. */
function addWorktree(main, name, { branch = `t-${name}`, parent = path.join(main, '.claude', 'worktrees') } = {}) {
  const dir = path.join(parent, name);
  git(main, 'worktree', 'add', '-q', '-b', branch, dir, 'HEAD');
  return dir;
}

/** A pnpm-style junction in the worktree's ignored node_modules, pointing at `target`. */
function junction(wt, name, target) {
  const link = path.join(wt, 'node_modules', name);
  fs.mkdirSync(path.dirname(link), { recursive: true });
  fs.symlinkSync(target, link, 'junction');
  return link;
}

/** The worktree's own pnpm store folder, which its junctions point into. */
function store(wt) {
  const dir = path.join(wt, 'node_modules', '.pnpm', 'pkg@1.0.0', 'node_modules', 'pkg');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'index.js'), 'module.exports = 1;\n');
  return dir;
}

function remove(main, ...args) {
  return spawnSync(process.execPath, [SCRIPT, ...args], { cwd: main, encoding: 'utf8', windowsHide: true });
}

const listed = (main) =>
  git(main, 'worktree', 'list', '--porcelain')
    .split(/\r?\n/)
    .filter((l) => l.startsWith('worktree '))
    .map((l) => path.resolve(l.slice(9)).toLowerCase());

describe('worktree removal', () => {
  it('removes a worktree whose junctions point inside it, folder included', () => {
    const main = mainRepo();
    const wt = addWorktree(main, 'inside');
    junction(wt, 'pkg', store(wt));
    const r = remove(main, wt);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(fs.existsSync(wt), false, 'the folder is gone');
    assert.ok(!listed(main).includes(wt.toLowerCase()), 'git no longer lists it');
  });

  // Windows only: elsewhere a path has no 260-character limit, so plain `git worktree remove` already passes.
  it('removes a worktree holding a path past 260 characters (sim 0021)', { skip: process.platform !== 'win32' }, () => {
    const main = mainRepo();
    const wt = addWorktree(main, 'long');
    const deep = path.join(wt, 'node_modules', '.pnpm', ...Array.from({ length: 6 }, (_, i) => `${'d'.repeat(50)}${i}`));
    fs.mkdirSync(deep, { recursive: true });
    fs.writeFileSync(path.join(deep, 'index.js'), '1\n');
    assert.ok(path.join(deep, 'index.js').length > 260);
    const r = remove(main, wt);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(fs.existsSync(wt), false, 'the folder is gone');
  });

  it('refuses a worktree holding a junction that points outside it, and deletes nothing', () => {
    const main = mainRepo();
    const wt = addWorktree(main, 'outside');
    const own = store(wt);
    junction(wt, 'pkg', own);
    const elsewhere = tmp('wt-remove-target-');
    fs.writeFileSync(path.join(elsewhere, 'keep.txt'), 'keep\n');
    // Deep, as pnpm's links sit under node_modules/.pnpm/<pkg>/node_modules.
    junction(wt, path.join('.pnpm', 'pkg@1.0.0', 'node_modules', 'dep'), elsewhere);
    const r = remove(main, wt);
    assert.equal(r.status, 1);
    assert.match(r.stderr, /refused: nothing was deleted: .*point outside/);
    assert.match(r.stderr, /dep/);
    assert.ok(listed(main).includes(wt.toLowerCase()), 'git still lists it');
    assert.ok(fs.existsSync(path.join(wt, 'a.txt')), 'its tracked files stay');
    assert.ok(fs.existsSync(path.join(own, 'index.js')), 'its own store stays');
    assert.equal(fs.readFileSync(path.join(elsewhere, 'keep.txt'), 'utf8'), 'keep\n', 'the outside folder stays');
  });

  it('refuses a path not directly under the main checkout\'s worktree folder, and deletes nothing', () => {
    const main = mainRepo();
    const inside = addWorktree(main, 'kept');
    fs.mkdirSync(path.join(inside, 'sub'));
    const beside = addWorktree(main, 'beside', { parent: path.join(main, 'other') });
    for (const p of [main, beside, path.join(inside, 'sub'), path.join(main, '.claude', 'worktrees')]) {
      const r = remove(main, p);
      assert.equal(r.status, 1, p);
      assert.match(r.stderr, /refused: .*not directly under/, p);
      assert.ok(fs.existsSync(p), `${p} stays`);
    }
    assert.ok(listed(main).includes(beside.toLowerCase()), 'git still lists the worktree outside the folder');
    assert.ok(fs.existsSync(path.join(beside, 'a.txt')));
  });

  it('refuses a folder under the worktree folder that git does not list, and deletes nothing', () => {
    const main = mainRepo();
    const stray = path.join(main, '.claude', 'worktrees', 'stray');
    fs.mkdirSync(stray, { recursive: true });
    fs.writeFileSync(path.join(stray, 'keep.txt'), 'keep\n');
    const r = remove(main, stray);
    assert.equal(r.status, 1);
    assert.match(r.stderr, /refused: .*git worktree list/);
    assert.ok(fs.existsSync(path.join(stray, 'keep.txt')));
  });

  describe('the worktree\'s branch', () => {
    const branchExists = (main, b) => spawnSync('git', ['rev-parse', '--verify', '-q', `refs/heads/${b}`], { cwd: main }).status === 0;
    /** A worktree on `t1` with a commit of its own, and an integration branch `spec` that has it merged or not. */
    function ticket({ merged }) {
      const main = mainRepo();
      const wt = addWorktree(main, 'ticket', { branch: 't1' });
      git(wt, 'commit', '-q', '--allow-empty', '-m', 'ticket work');
      git(main, 'branch', 'spec', merged ? 't1' : 'main');
      return { main, wt };
    }

    it('is deleted when the integration branch contains it', () => {
      const { main, wt } = ticket({ merged: true });
      const r = remove(main, wt, 'spec');
      assert.equal(r.status, 0, r.stderr);
      assert.equal(branchExists(main, 't1'), false);
      assert.equal(fs.existsSync(wt), false);
    });

    it('is kept, with a note, when the integration branch lacks it', () => {
      const { main, wt } = ticket({ merged: false });
      const r = remove(main, wt, 'spec');
      assert.equal(r.status, 0, r.stderr);
      assert.equal(branchExists(main, 't1'), true);
      assert.match(r.stdout, /kept branch t1/);
      assert.equal(fs.existsSync(wt), false);
    });

    it('is kept when no integration branch is named', () => {
      const { main, wt } = ticket({ merged: true });
      const r = remove(main, wt);
      assert.equal(r.status, 0, r.stderr);
      assert.equal(branchExists(main, 't1'), true);
    });

    // PR #309 review: a worktree on the integration branch itself is contained by it, yet deleting it would lose the
    // integration branch and any merge not pushed yet. Named plainly or as a full ref, it is the same branch.
    for (const named of ['spec', 'refs/heads/spec', 'heads/spec']) {
      it(`is kept when it is the integration branch itself, named ${named}`, () => {
        const main = mainRepo();
        const wt = addWorktree(main, 'integration', { branch: 'spec' });
        git(wt, 'commit', '-q', '--allow-empty', '-m', 'merge not pushed yet');
        const tip = git(wt, 'rev-parse', 'HEAD').trim();
        const r = remove(main, wt, named);
        assert.equal(r.status, 0, r.stderr);
        assert.equal(fs.existsSync(wt), false);
        assert.equal(branchExists(main, 'spec'), true);
        assert.equal(git(main, 'rev-parse', 'refs/heads/spec').trim(), tip);
        assert.match(r.stdout, /kept branch spec: it is the integration branch/);
      });
    }

    // PR #309 review round 2: `origin/spec` resolves to a remote ref, so the keep above never matched and the local
    // integration branch was deleted; an integration name outside refs/heads/ is refused before anything is deleted.
    it('refuses an integration branch named by its remote ref, and deletes nothing', () => {
      const main = mainRepo();
      const wt = addWorktree(main, 'integration', { branch: 'spec' });
      git(main, 'update-ref', 'refs/remotes/origin/spec', 'refs/heads/spec');
      const r = remove(main, wt, 'origin/spec');
      assert.equal(r.status, 1);
      assert.match(r.stderr, /refused: .*origin\/spec.*local integration branch/);
      assert.ok(fs.existsSync(path.join(wt, 'a.txt')), 'the worktree stays');
      assert.equal(branchExists(main, 'spec'), true);
    });

    // PR #309 review round 2: main contains nothing new, so any integration branch "contains" it.
    for (const trunk of ['main', 'master']) {
      it(`is never deleted when it is ${trunk}`, () => {
        const main = mainRepo();
        git(main, 'branch', '-m', 'main', 'base');
        const wt = addWorktree(main, trunk, { branch: trunk });
        git(main, 'branch', 'spec', trunk);
        const r = remove(main, wt, 'spec');
        assert.equal(r.status, 0, r.stderr);
        assert.equal(fs.existsSync(wt), false);
        assert.equal(branchExists(main, trunk), true);
        assert.match(r.stdout, new RegExp(`kept branch ${trunk}: `));
      });
    }

    it('refuses an integration branch git cannot find, and deletes nothing', () => {
      const { main, wt } = ticket({ merged: true });
      const r = remove(main, wt, 'no-such-branch');
      assert.equal(r.status, 1);
      assert.match(r.stderr, /refused: .*no-such-branch/);
      assert.ok(fs.existsSync(path.join(wt, 'a.txt')));
      assert.equal(branchExists(main, 't1'), true);
    });
  });

  it('keeps a worktree with uncommitted changes, as git refuses it', () => {
    const main = mainRepo();
    const wt = addWorktree(main, 'dirty');
    fs.writeFileSync(path.join(wt, 'a.txt'), 'changed\n');
    const r = remove(main, wt);
    assert.equal(r.status, 1);
    assert.match(r.stderr, /refused: git worktree remove failed, and the worktree is kept/);
    assert.equal(fs.readFileSync(path.join(wt, 'a.txt'), 'utf8'), 'changed\n');
  });

  it('refuses a call made from inside the worktree it removes', () => {
    const main = mainRepo();
    const wt = addWorktree(main, 'here');
    const r = spawnSync(process.execPath, [SCRIPT, wt], { cwd: wt, encoding: 'utf8', windowsHide: true });
    assert.equal(r.status, 1);
    assert.match(r.stderr, /refused: run it from outside/);
    assert.ok(fs.existsSync(path.join(wt, 'a.txt')));
  });

  it('refuses a call without a worktree path', () => {
    const r = remove(mainRepo());
    assert.equal(r.status, 1);
    assert.match(r.stderr, /refused: .*usage/);
  });
});
