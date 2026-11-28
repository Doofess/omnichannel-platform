import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { AREAS, ownerOf, scopeVerdict } from '../agent-areas.mjs';
import { cleanup, decisionOf, git, hook, isWin, makeRepo, reasonOf, tmpDir } from './_helpers.mjs';

after(cleanup);

const SCRIPT = hook('agent-scope.mjs');

/** Run agent-scope.mjs with `args` and the hook JSON on stdin. */
function run(script, input, { args = [], cwd, env } = {}) {
  const r = spawnSync(process.execPath, [script, ...args], { input: JSON.stringify(input), encoding: 'utf8', cwd, env, windowsHide: true });
  let json = null;
  try {
    json = r.stdout.trim() ? JSON.parse(r.stdout) : null;
  } catch {
    /* leave null */
  }
  return { status: r.status, stdout: r.stdout, stderr: r.stderr, json };
}

const OTHER = 'worker or the main session';

const repoFor = () =>
  makeRepo({
    'apps/android/app/src/main/x.kt': 'x\n',
    'apps/desktop/src/x.tsx': 'x\n',
    'packages/strings/he.json': '{}\n',
    'supabase/migrations/x.sql': 'select 1;\n',
    'package.json': '{}\n',
  });

describe('agent-areas', () => {
  it('lists prefixes as POSIX folders with a trailing slash, and every area gets .superpowers/', () => {
    for (const [area, prefixes] of Object.entries(AREAS)) {
      assert.ok(prefixes.includes('.superpowers/'), area);
      for (const p of prefixes) assert.ok(p.endsWith('/') && !p.includes('\\'), `${area}: ${p}`);
    }
    assert.deepEqual(Object.keys(AREAS).sort(), ['android', 'backend', 'desktop']);
  });

  it('ownerOf names the first matching area, else worker or the main session', () => {
    assert.equal(ownerOf('apps/android/app/x.kt'), 'android');
    assert.equal(ownerOf('apps/desktop/src/x.tsx'), 'desktop');
    assert.equal(ownerOf('supabase/migrations/x.sql'), 'backend');
    assert.equal(ownerOf('packages/strings/he.json'), 'android');
    assert.equal(ownerOf('package.json'), OTHER);
  });

  it('ownerOf does not treat apps/android-tools/ as apps/android/', () => {
    assert.equal(ownerOf('apps/android-tools/x.kt'), OTHER);
  });
});

describe('scopeVerdict', () => {
  it('allows android its own folders', () => {
    const repo = repoFor();
    assert.equal(scopeVerdict('android', path.join(repo, 'apps/android/app/src/main/x.kt'), repo), undefined);
    assert.equal(scopeVerdict('android', path.join(repo, 'packages/strings/he.json'), repo), undefined);
  });

  it('denies android a desktop file, naming desktop', () => {
    const repo = repoFor();
    const reason = scopeVerdict('android', path.join(repo, 'apps/desktop/src/x.tsx'), repo);
    assert.match(reason, /`android` agent may edit only/);
    assert.match(reason, /apps\/desktop\/src\/x\.tsx belongs to desktop: report it back instead of editing it\./);
  });

  it('denies android a root file, naming worker or the main session', () => {
    const repo = repoFor();
    assert.match(scopeVerdict('android', path.join(repo, 'package.json'), repo), /belongs to worker or the main session/);
  });

  it('allows backend supabase/migrations/x.sql', () => {
    const repo = repoFor();
    assert.equal(scopeVerdict('backend', path.join(repo, 'supabase/migrations/x.sql'), repo), undefined);
  });

  it('allows backend packages/strings/src/errors.ts (a new error code needs its text, migrations.md)', () => {
    const repo = repoFor();
    assert.equal(scopeVerdict('backend', path.join(repo, 'packages/strings/src/errors.ts'), repo), undefined);
  });

  it('allows .superpowers/** for every area', () => {
    const repo = repoFor();
    for (const area of Object.keys(AREAS)) {
      assert.equal(scopeVerdict(area, path.join(repo, '.superpowers/sdd/p/progress.md'), repo), undefined, area);
    }
  });

  it('denies an unknown area', () => {
    const repo = repoFor();
    assert.match(scopeVerdict('nope', path.join(repo, 'apps/android/x.kt'), repo), /nope/);
  });

  it('does not let apps/android-tools/ pass as apps/android/', () => {
    const repo = repoFor();
    assert.match(scopeVerdict('android', path.join(repo, 'apps/android-tools/x.kt'), repo), /belongs to worker or the main session/);
  });

  it('allows a not-yet-existing file in a not-yet-existing folder inside the area', () => {
    const repo = repoFor();
    assert.equal(scopeVerdict('android', path.join(repo, 'apps/android/new/dir/x.kt'), repo), undefined);
    assert.match(scopeVerdict('android', path.join(repo, 'apps/desktop/new/dir/x.tsx'), repo), /belongs to desktop/);
  });

  it('gives one verdict for backslash, forward-slash, Git Bash and relative spellings', () => {
    const repo = repoFor();
    const abs = path.join(repo, 'apps/desktop/src/x.tsx');
    const spellings = [abs, abs.replaceAll('\\', '/'), 'apps/desktop/src/x.tsx', 'apps\\desktop\\src\\x.tsx'];
    if (isWin) spellings.push(abs.replace(/^([A-Za-z]):/, (_, d) => `/${d.toLowerCase()}`).replaceAll('\\', '/'));
    const verdicts = spellings.map((s) => scopeVerdict('android', s, repo));
    for (const v of verdicts) assert.match(v, /apps\/desktop\/src\/x\.tsx belongs to desktop/);
    assert.equal(new Set(verdicts).size, 1);
    const ok = path.join(repo, 'apps/android/app/src/main/x.kt');
    const okSpellings = [ok, ok.replaceAll('\\', '/'), 'apps/android/app/src/main/x.kt'];
    if (isWin) okSpellings.push(ok.replace(/^([A-Za-z]):/, (_, d) => `/${d.toLowerCase()}`).replaceAll('\\', '/'));
    for (const s of okSpellings) assert.equal(scopeVerdict('android', s, repo), undefined, s);
  });

  it('judges a file against the repo that holds it, not against cwd', () => {
    const main = repoFor();
    const other = repoFor();
    // cwd is the main checkout, the file lives in a second repo standing in for a worktree.
    assert.match(scopeVerdict('android', path.join(other, 'apps/desktop/src/x.tsx'), main), /belongs to desktop/);
    assert.equal(scopeVerdict('android', path.join(other, 'apps/android/app/src/main/x.kt'), main), undefined);
  });

  it('resolves a file inside a real git worktree under .claude/worktrees/ against the worktree', () => {
    const main = repoFor();
    const wt = path.join(main, '.claude', 'worktrees', 'feat');
    fs.mkdirSync(path.dirname(wt), { recursive: true });
    git(main, 'worktree', 'add', '-q', '-b', 'feat', wt);
    // Were the main checkout the root, this would read `.claude/worktrees/feat/apps/android/...` and be denied.
    assert.equal(scopeVerdict('android', path.join(wt, 'apps/android/app/src/main/x.kt'), main), undefined);
    assert.match(scopeVerdict('android', path.join(wt, 'apps/desktop/src/x.tsx'), main), /apps\/desktop\/src\/x\.tsx belongs to desktop/);
    assert.equal(scopeVerdict('android', path.join(wt, 'apps/android/new/y.kt'), main), undefined);
  });

  it('allows a scratch file under the OS temp dir (outside any git repo)', () => {
    const scratch = path.join(tmpDir('scope-scratch-'), 'scratch', 'x.txt');
    assert.equal(scopeVerdict('android', scratch, os.tmpdir()), undefined);
  });
});

describe('agent-scope.mjs', () => {
  it('prints a deny for a desktop file under android', () => {
    const repo = repoFor();
    const r = run(SCRIPT, { tool_name: 'Edit', tool_input: { file_path: path.join(repo, 'apps/desktop/src/x.tsx') }, cwd: repo }, { args: ['android'], cwd: repo });
    assert.equal(decisionOf(r), 'deny');
    assert.match(reasonOf(r), /belongs to desktop/);
  });

  it('prints nothing for an android file under android (Write to a new file)', () => {
    const repo = repoFor();
    const r = run(SCRIPT, { tool_name: 'Write', tool_input: { file_path: path.join(repo, 'apps/android/new/dir/x.kt'), content: 'x' }, cwd: repo }, { args: ['android'], cwd: repo });
    assert.equal(r.stdout, '');
    assert.equal(decisionOf(r), null);
  });

  it('reads notebook_path for NotebookEdit', () => {
    const repo = repoFor();
    const r = run(SCRIPT, { tool_name: 'NotebookEdit', tool_input: { notebook_path: path.join(repo, 'apps/desktop/n.ipynb') }, cwd: repo }, { args: ['android'], cwd: repo });
    assert.equal(decisionOf(r), 'deny');
  });

  it('allows (prints nothing) when the tool input has no path', () => {
    const repo = repoFor();
    const r = run(SCRIPT, { tool_name: 'Edit', tool_input: {}, cwd: repo }, { args: ['android'], cwd: repo });
    assert.equal(r.stdout, '');
    assert.equal(r.status, 0);
  });

  it('denies when no area argument is given (fail closed)', () => {
    const repo = repoFor();
    const r = run(SCRIPT, { tool_name: 'Edit', tool_input: { file_path: path.join(repo, 'apps/android/x.kt') }, cwd: repo }, { cwd: repo });
    assert.equal(decisionOf(r), 'deny');
  });
});

describe('fails closed when the repo is unknown (final review I-1)', () => {
  it('denies an edit inside .git, whose hooks and config every worktree shares', () => {
    const repo = repoFor();
    const reason = scopeVerdict('android', path.join(repo, '.git', 'hooks', 'pre-commit'), repo);
    assert.match(reason ?? '', /\.git/);
  });

  it('judges a file link by its target, not by its own path (pre-merge review round 3)', (t) => {
    const repo = repoFor();
    const link = path.join(repo, 'apps/android/link.tsx');
    try {
      fs.symlinkSync(path.join(repo, 'apps/desktop/src/x.tsx'), link, 'file');
    } catch {
      t.skip('this PC cannot create file symlinks (Windows without Developer Mode)');
      return;
    }
    assert.match(scopeVerdict('android', link, repo) ?? '', /belongs to desktop/);
  });

  it('denies a path outside any repo that is not under the temp folder', () => {
    const outside = path.join(path.parse(os.tmpdir()).root, `agent-scope-no-repo-${process.pid}`, 'x.txt');
    assert.match(scopeVerdict('android', outside, os.tmpdir()) ?? '', /cannot tell which repository/);
  });

  it('the script denies when no repo can be found outside the temp folder (git missing or failing lands here too)', () => {
    const outside = path.join(path.parse(os.tmpdir()).root, `agent-scope-no-repo-${process.pid}`, 'x.kt');
    const r = run(SCRIPT, { tool_name: 'Write', tool_input: { file_path: outside }, cwd: os.tmpdir() }, { args: ['android'] });
    assert.equal(decisionOf(r), 'deny');
    assert.match(reasonOf(r), /cannot tell which repository/);
  });
});
