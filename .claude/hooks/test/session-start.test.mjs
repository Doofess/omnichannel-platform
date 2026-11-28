import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { cleanup, git, hook, makeRepo, run, tmpDir, write } from './_helpers.mjs';

after(cleanup);

const SCRIPT = hook('session-start.mjs');
const KOTLIN_VERSION = '271.2085.0';

/** A LOCALAPPDATA folder; `installed` creates the kotlin-lsp install with its server binary, `'folder'` the folder alone. */
function localAppData({ installed = true } = {}) {
  const dir = tmpDir('ss-lad-');
  if (installed) {
    const bin = path.join(dir, 'omni', 'kotlin-lsp', KOTLIN_VERSION, 'bin');
    fs.mkdirSync(bin, { recursive: true });
    if (installed !== 'folder') fs.writeFileSync(path.join(bin, 'intellij-server.exe'), '');
  }
  return dir;
}

/** A repo on branch `work` that ignores .superpowers/ like the real one. */
function repo() {
  return makeRepo({ 'a.txt': 'a\n', '.gitignore': '.superpowers/\n' }, { branch: 'work' });
}

function ledger(dir, name, body) {
  write(dir, path.join('.superpowers', 'sdd', name, 'progress.md'), body);
}

/** Run the hook in `cwd`; returns the stdout string (empty when the hook prints nothing). */
/** A home folder; `gate` puts claude-setup's pre-merge gate where the hook looks for it. */
function homeDir({ gate = true } = {}) {
  const dir = tmpDir('ss-home-');
  if (gate) write(dir, '.claude/skills/pre-merge-review/gate.py', '# gate\n');
  return dir;
}

function ctxOf(cwd, { env = {}, lad = localAppData(), home = homeDir() } = {}) {
  const r = run(SCRIPT, { cwd, hook_event_name: 'SessionStart' }, { env: { LOCALAPPDATA: lad, USERPROFILE: home, HOME: home, ...env } });
  assert.equal(r.status, 0, r.stderr);
  if (!r.stdout.trim()) return '';
  assert.equal(r.json.hookSpecificOutput.hookEventName, 'SessionStart');
  return r.json.hookSpecificOutput.additionalContext;
}

function claudeSettings(dir, local) {
  write(dir, '.claude/settings.json', '{}\n');
  if (local !== undefined) write(dir, '.claude/settings.local.json', local);
}

const HEAD = '# SDD ledger — plan: docs/superpowers/plans/p.md\n';

describe('session-start: branch and ledgers', () => {
  it('prints the branch, the uncommitted count and the ledger tail', () => {
    const dir = repo();
    write(dir, 'b.txt', 'b\n');
    ledger(
      dir,
      'plan-x',
      '# SDD ledger — plan: docs/superpowers/plans/2026-10-23-plan-x.md\nTask 1: complete (abc)\nnotes\nTask 2: complete (def123)\nruling: something\n',
    );
    const ctx = ctxOf(dir);
    assert.match(ctx, /^Branch work, 1 uncommitted files\./);
    assert.match(ctx, /Ledger \.superpowers\/sdd\/plan-x\/progress\.md: plan 2026-10-23-plan-x\.md;/);
    assert.match(ctx, /last: Task 2: complete \(def123\)/);
    assert.match(ctx, /next: Task 3\./);
    assert.doesNotMatch(ctx, /ruling: something/);
  });

  it('names the first task without a complete line as next', () => {
    const dir = repo();
    ledger(dir, 'gap', `${HEAD}Task 1: complete (a)\nTask 3: complete (c)\nTask 4: complete (d)\n`);
    ledger(dir, 'shuffled', `${HEAD}Task 1: complete (a)\nTask 3: complete (c)\nTask 4: complete (d)\nTask 2: complete (b)\n`);
    const ctx = ctxOf(dir);
    assert.match(ctx, /sdd\/gap\/progress\.md: plan p\.md; done: Tasks 1, 3, 4; last: Task 4: complete \(d\); next: Task 2\./);
    assert.match(ctx, /sdd\/shuffled\/progress\.md: plan p\.md; done: Tasks 1, 2, 3, 4; last: Task 2: complete \(b\); next: Task 5\./);
  });

  it('prints only the branch line when there is no .superpowers/ folder (Review Focus 5)', () => {
    const dir = repo();
    assert.equal(fs.existsSync(path.join(dir, '.superpowers')), false);
    assert.equal(ctxOf(dir), 'Branch work, 0 uncommitted files.');
  });

  it('handles a ledger with no task lines (Review Focus 5)', () => {
    const dir = repo();
    ledger(dir, 'fresh', HEAD);
    const ctx = ctxOf(dir);
    assert.match(ctx, /^Branch work, 0 uncommitted files\./);
    assert.match(ctx, /Ledger \.superpowers\/sdd\/fresh\/progress\.md: plan p\.md; last: none; next: Task 1\./);
  });

  it('handles an empty or headerless ledger (Review Focus 5)', () => {
    const dir = repo();
    ledger(dir, 'empty', '');
    ledger(dir, 'headerless', 'just some notes\n');
    const ctx = ctxOf(dir);
    assert.match(ctx, /^Branch work, 0 uncommitted files\./);
    assert.match(ctx, /sdd\/empty\/progress\.md: plan unknown; last: none; next: Task 1\./);
    assert.match(ctx, /sdd\/headerless\/progress\.md: plan unknown; last: none; next: Task 1\./);
  });

  it('skips a progress.md that is a folder and still prints the branch line (Review Focus 5)', () => {
    const dir = repo();
    fs.mkdirSync(path.join(dir, '.superpowers', 'sdd', 'broken', 'progress.md'), { recursive: true });
    ledger(dir, 'ok', `${HEAD}Task 1: complete (a)\n`);
    const ctx = ctxOf(dir);
    assert.match(ctx, /^Branch work, 0 uncommitted files\./);
    assert.match(ctx, /sdd\/ok\/progress\.md/);
    assert.doesNotMatch(ctx, /broken/);
  });

  it('a worktree lists only its own ledgers, the main checkout lists them all', () => {
    const dir = repo();
    const wt = path.join(dir, '.claude', 'worktrees', 'wt');
    const other = path.join(dir, '.claude', 'worktrees', 'other');
    git(dir, 'worktree', 'add', '-q', '-b', 'wt', wt);
    git(dir, 'worktree', 'add', '-q', '-b', 'other', other);
    ledger(dir, 'main-plan', '# SDD ledger — plan: plans/main-plan.md\n');
    ledger(wt, 'wt-plan', '# SDD ledger — plan: plans/wt-plan.md\n');
    ledger(other, 'other-plan', '# SDD ledger — plan: plans/other-plan.md\n');
    const fromMain = ctxOf(dir);
    assert.match(fromMain, /plan main-plan\.md/);
    assert.match(fromMain, /plan wt-plan\.md/);
    assert.match(fromMain, /plan other-plan\.md/);
    const fromWt = ctxOf(wt);
    assert.match(fromWt, /^Branch wt,/);
    assert.match(fromWt, /plan wt-plan\.md/);
    assert.doesNotMatch(fromWt, /main-plan|other-plan/);
  });

  it('caps the note at 15 lines', () => {
    const dir = repo();
    for (let i = 0; i < 20; i += 1) {
      ledger(dir, `p${String(i).padStart(2, '0')}`, `# SDD ledger — plan: plans/p${i}.md\nTask 1: complete (x)\n`);
    }
    assert.equal(ctxOf(dir).split('\n').length, 15);
  });

  it('caps the note at 15 lines even with both warnings', () => {
    const dir = repo();
    claudeSettings(dir);
    for (let i = 0; i < 20; i += 1) ledger(dir, `p${String(i).padStart(2, '0')}`, `${HEAD}Task 1: complete (x)\n`);
    const ctx = ctxOf(dir, { lad: localAppData({ installed: false }) });
    assert.equal(ctx.split('\n').length, 15);
    assert.match(ctx, /npx -y pnpm@12.4.1 setup:kotlin-lsp/);
  });

  it('fails open: no output and exit 0 outside git, on bad JSON and on empty input', () => {
    const dir = tmpDir('ss-nogit-');
    assert.equal(ctxOf(dir), '');
    for (const input of ['not json', '']) {
      const r = spawnSync(process.execPath, [SCRIPT], { input, encoding: 'utf8', windowsHide: true });
      assert.equal(r.status, 0);
      assert.equal(r.stdout, '');
    }
  });
});

describe('session-start: settings.local.json warning', () => {
  it('warns when both sync keys are missing', () => {
    const dir = repo();
    claudeSettings(dir);
    const ctx = ctxOf(dir);
    assert.match(ctx, /settings\.local\.json lacks "syncClaudeAiSkills": false and "syncClaudeAiPlugins": false/);
  });

  it('warns about only the missing key, and tolerates a BOM', () => {
    const dir = repo();
    claudeSettings(dir, '﻿{ "outputStyle": "default", "syncClaudeAiSkills": false, "syncClaudeAiPlugins": true }\n');
    const ctx = ctxOf(dir);
    assert.match(ctx, /lacks "syncClaudeAiPlugins": false, so/);
    assert.doesNotMatch(ctx, /"syncClaudeAiSkills": false/);
  });

  it('is quiet when both keys are false', () => {
    const dir = repo();
    claudeSettings(dir, '{ "syncClaudeAiSkills": false, "syncClaudeAiPlugins": false }\n');
    const ctx = ctxOf(dir);
    assert.doesNotMatch(ctx, /settings\.local\.json/);
    assert.equal(ctx.split('\n').length, 1);
  });

  it('warns when the file is not JSON', () => {
    const dir = repo();
    claudeSettings(dir, '{ not json');
    assert.match(ctxOf(dir), /lacks "syncClaudeAiSkills": false and "syncClaudeAiPlugins": false/);
  });

  it('does not warn in a checkout without .claude/settings.json', () => {
    const dir = repo();
    assert.doesNotMatch(ctxOf(dir), /settings\.local\.json/);
  });
});

describe('session-start: kotlin-lsp install warning', () => {
  it('names pnpm setup:kotlin-lsp when the install folder is missing', () => {
    const dir = repo();
    const ctx = ctxOf(dir, { lad: localAppData({ installed: false }) });
    assert.match(ctx, /^Branch work, 0 uncommitted files\./);
    assert.match(ctx, /kotlin-lsp 271\.2085\.0 is not installed/);
    assert.match(ctx, /npx -y pnpm@12.4.1 setup:kotlin-lsp/);
  });

  it('warns when the install folder exists without the server binary (an interrupted install)', () => {
    const dir = repo();
    assert.match(ctxOf(dir, { lad: localAppData({ installed: 'folder' }) }), /kotlin-lsp 271\.2085\.0 is not installed/);
  });

  it('is quiet when the server binary is installed', () => {
    const dir = repo();
    assert.doesNotMatch(ctxOf(dir), /kotlin-lsp/);
  });
});

describe('session-start: pre-merge gate warning', () => {
  it('warns when claude-setup\'s gate.py is missing, since the gate hook then lets every merge through', () => {
    const ctx = ctxOf(repo(), { home: homeDir({ gate: false }) });
    assert.match(ctx, /pre-merge gate/);
    assert.match(ctx, /install\.ps1/);
  });

  it('is quiet about the gate when gate.py is there', () => {
    assert.doesNotMatch(ctxOf(repo()), /pre-merge gate/);
  });
});

describe('session-start: import failure', () => {
  it('still prints the note when the kotlin-lsp module cannot be imported', () => {
    // A copy of the hook and lib.mjs with no ../skills/kotlin-lsp next to them.
    const copy = tmpDir('ss-copy-');
    const hooksDir = path.join(copy, '.claude', 'hooks');
    fs.mkdirSync(hooksDir, { recursive: true });
    fs.copyFileSync(SCRIPT, path.join(hooksDir, 'session-start.mjs'));
    fs.copyFileSync(hook('lib.mjs'), path.join(hooksDir, 'lib.mjs'));
    const dir = repo();
    const home = homeDir();
    const r = run(path.join(hooksDir, 'session-start.mjs'), { cwd: dir }, { env: { LOCALAPPDATA: localAppData({ installed: false }), USERPROFILE: home, HOME: home } });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.json.hookSpecificOutput.additionalContext, 'Branch work, 0 uncommitted files.');
  });
});
