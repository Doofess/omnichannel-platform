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

/** A repo on branch `work` that ignores .superpowers/ and .claude/worktrees/ like the real one. */
function repo() {
  return makeRepo({ 'a.txt': 'a\n', '.gitignore': '.superpowers/\n.claude/worktrees/\n' }, { branch: 'work' });
}

/** A home folder; `gate` puts claude-setup's pre-merge gate where the hook looks for it. */
function homeDir({ gate = true } = {}) {
  const dir = tmpDir('ss-home-');
  if (gate) write(dir, '.claude/skills/pre-merge-review/gate.py', '# gate\n');
  return dir;
}

function ctxOf(cwd, { env = {}, lad = localAppData(), home = homeDir() } = {}) {
  const r = run(
    SCRIPT,
    { cwd, hook_event_name: 'SessionStart' },
    { env: { LOCALAPPDATA: lad, USERPROFILE: home, HOME: home, CLAUDE_CONFIG_DIR: '', ...env } },
  );
  assert.equal(r.status, 0, r.stderr);
  if (!r.stdout.trim()) return '';
  assert.equal(r.json.hookSpecificOutput.hookEventName, 'SessionStart');
  return r.json.hookSpecificOutput.additionalContext;
}

function claudeSettings(dir, local) {
  write(dir, '.claude/settings.json', '{}\n');
  if (local !== undefined) write(dir, '.claude/settings.local.json', local);
}

describe('session-start: branch line', () => {
  it('prints the branch and the uncommitted count', () => {
    const dir = repo();
    write(dir, 'b.txt', 'b\n');
    assert.equal(ctxOf(dir), 'Branch work, 1 uncommitted files.');
  });

  it('gives no note about plan ledgers, in the checkout or its worktrees (superpowers is gone, #258)', () => {
    const dir = repo();
    const wt = path.join(dir, '.claude', 'worktrees', 'wt');
    git(dir, 'worktree', 'add', '-q', '-b', 'wt', wt);
    write(dir, '.superpowers/sdd/plan-x/progress.md', '# SDD ledger — plan: docs/superpowers/plans/x.md\nTask 1: complete (a)\n');
    write(wt, '.superpowers/sdd/plan-y/progress.md', '# SDD ledger — plan: docs/superpowers/plans/y.md\n');
    assert.equal(ctxOf(dir), 'Branch work, 0 uncommitted files.');
    assert.equal(ctxOf(wt), 'Branch wt, 0 uncommitted files.');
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

/** A checkout whose .claude/settings.json registers the pre-merge gate, run by `interpreter`, as the real one does. */
function gatedRepo(interpreter) {
  const dir = repo();
  const command = `${interpreter} -I -S ~/.claude/skills/pre-merge-review/gate.py check`;
  const settings = { hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command, onFailure: 'block' }] }] } };
  write(dir, '.claude/settings.json', JSON.stringify(settings));
  return dir;
}

// Node answers `--version` like Python does, so it stands in for an interpreter that runs.
const RUNS = JSON.stringify(process.execPath);
const ABSENT = 'no-such-python-t258';

describe('session-start: pre-merge gate warnings', () => {
  it('warns when the gate script is missing, naming the cause and claude-setup\'s installer', () => {
    const ctx = ctxOf(gatedRepo(RUNS), { home: homeDir({ gate: false }) });
    assert.match(ctx, /pre-merge-review\/gate\.py is missing/);
    assert.match(ctx, /refuses every shell command/);
    assert.match(ctx, /install\.ps1/);
    assert.doesNotMatch(ctx, /install Python/);
  });

  it('warns when the gate\'s interpreter does not run, naming it and the fix', () => {
    const ctx = ctxOf(gatedRepo(ABSENT));
    assert.match(ctx, new RegExp(`Python \\(${ABSENT}\\) does not run`));
    assert.match(ctx, /refuses every shell command/);
    assert.match(ctx, /install Python/);
    assert.doesNotMatch(ctx, /gate\.py is missing/);
  });

  it('gives both warnings when both are missing', () => {
    const ctx = ctxOf(gatedRepo(ABSENT), { home: homeDir({ gate: false }) });
    assert.match(ctx, /gate\.py is missing/);
    assert.match(ctx, /install Python/);
  });

  it('is quiet when the gate script and its interpreter are both there', () => {
    const ctx = ctxOf(gatedRepo(RUNS));
    assert.doesNotMatch(ctx, /gate|Python/);
  });

  it('is quiet in a checkout whose settings register no gate, since nothing is refused there', () => {
    const ctx = ctxOf(repo(), { home: homeDir({ gate: false }) });
    assert.doesNotMatch(ctx, /gate|Python/);
  });
});

const PLUGIN = 'tool@some-market';

/** A checkout whose .claude/settings.json enables `enabled` ({id: bool}). */
function pluginRepo(enabled = { [PLUGIN]: true }) {
  const dir = repo();
  write(dir, '.claude/settings.json', JSON.stringify({ enabledPlugins: enabled }));
  return dir;
}

/** A home folder whose plugin registry lists `entries` for PLUGIN; each entry's installPath exists unless it says so. */
function pluginHome(entries) {
  const home = homeDir();
  const plugins = {
    [PLUGIN]: entries.map(({ gone, ...e }) => {
      const installPath = path.join(home, '.claude', 'plugins', 'cache', 'some-market', 'tool', '1.0.0');
      if (!gone) fs.mkdirSync(installPath, { recursive: true });
      return { installPath, version: '1.0.0', ...e };
    }),
  };
  write(home, '.claude/plugins/installed_plugins.json', JSON.stringify({ version: 2, plugins }));
  return home;
}

describe('session-start: enabled marketplace plugin not installed', () => {
  it('warns when no plugin registry exists, naming the plugin and the installer', () => {
    const dir = pluginRepo();
    const ctx = ctxOf(dir);
    assert.match(ctx, /tool@some-market is enabled in \.claude\/settings\.json but not installed for this clone/);
    assert.match(ctx, /install\.ps1 -Project /);
  });

  it('is quiet when it is installed at project scope from the main checkout, there and in a worktree', () => {
    const dir = pluginRepo();
    git(dir, 'add', '-A');
    git(dir, 'commit', '-q', '-m', 'settings');
    const wt = path.join(dir, '.claude', 'worktrees', 'wt');
    git(dir, 'worktree', 'add', '-q', '-b', 'wt', wt);
    const home = pluginHome([{ scope: 'project', projectPath: dir }]);
    assert.doesNotMatch(ctxOf(dir, { home }), /tool@some-market/);
    assert.doesNotMatch(ctxOf(wt, { home }), /tool@some-market/);
  });

  it('is quiet when it was installed from a worktree of this clone', () => {
    const dir = pluginRepo();
    const home = pluginHome([{ scope: 'project', projectPath: path.join(dir, '.claude', 'worktrees', 'gone') }]);
    assert.doesNotMatch(ctxOf(dir, { home }), /tool@some-market/);
  });

  it('is quiet when it is installed at user scope', () => {
    assert.doesNotMatch(ctxOf(pluginRepo(), { home: pluginHome([{ scope: 'user' }]) }), /tool@some-market/);
  });

  it('reads the registry from CLAUDE_CONFIG_DIR when that is set', () => {
    const config = path.join(pluginHome([{ scope: 'user' }]), '.claude');
    assert.doesNotMatch(ctxOf(pluginRepo(), { env: { CLAUDE_CONFIG_DIR: config } }), /tool@some-market/);
  });

  it('warns when it is installed only for another clone', () => {
    const home = pluginHome([{ scope: 'project', projectPath: tmpDir('ss-other-') }]);
    assert.match(ctxOf(pluginRepo(), { home }), /tool@some-market is enabled/);
  });

  it('warns when its installed files are gone', () => {
    const dir = pluginRepo();
    const home = pluginHome([{ scope: 'project', projectPath: dir, gone: true }]);
    assert.match(ctxOf(dir, { home }), /tool@some-market is enabled/);
  });

  it('checks neither the plugins vendored in .claude/skills nor the ones switched off', () => {
    const ctx = ctxOf(pluginRepo({ 'vendored@skills-dir': true, 'off@some-market': false }));
    assert.doesNotMatch(ctx, /vendored|off@some-market/);
  });

  it('is quiet when the registry cannot be read, since its format is not documented', () => {
    const home = homeDir();
    write(home, '.claude/plugins/installed_plugins.json', '{ not json');
    assert.doesNotMatch(ctxOf(pluginRepo(), { home }), /tool@some-market/);
  });
});

/** A checkout with an Android app whose Gradle file pins compileSdk 99 and build tools 99.0.1. */
function androidRepo() {
  const dir = repo();
  write(dir, 'apps/android/app/build.gradle.kts', 'android {\n    compileSdk = 99\n    buildToolsVersion = "99.0.1"\n}\n');
  return dir;
}

/** An SDK folder holding the packages named by their sdkmanager paths, each marked installed by its package.xml. */
function sdkDir(packages) {
  const dir = tmpDir('ss-sdk-');
  for (const p of packages) write(dir, `${p.replaceAll(';', '/')}/package.xml`, '<package/>\n');
  return dir;
}

describe('session-start: Android SDK warning', () => {
  it('warns when there is no SDK, naming the pinned packages and the installer', () => {
    const ctx = ctxOf(androidRepo(), { env: { ANDROID_HOME: tmpDir('ss-nosdk-') } });
    assert.match(ctx, /platforms;android-99\.0 and build-tools;99\.0\.1/);
    assert.match(ctx, /npx -y pnpm@12\.4\.1 setup:android/);
  });

  it('warns about only the pinned package that is missing', () => {
    const ctx = ctxOf(androidRepo(), { env: { ANDROID_HOME: sdkDir(['platforms;android-99.0', 'build-tools;35.0.0']) } });
    assert.match(ctx, /build-tools;99\.0\.1/);
    assert.doesNotMatch(ctx, /platforms;android-99\.0/);
  });

  it('is quiet when ANDROID_HOME holds the pinned platform and build tools', () => {
    const ctx = ctxOf(androidRepo(), { env: { ANDROID_HOME: sdkDir(['platforms;android-99.0', 'build-tools;99.0.1']) } });
    assert.doesNotMatch(ctx, /Android|setup:android/);
  });

  it('looks in %LOCALAPPDATA%\\Android\\Sdk when ANDROID_HOME is not set, as the gate does', () => {
    const lad = localAppData();
    for (const p of ['platforms/android-99.0', 'build-tools/99.0.1']) write(lad, `Android/Sdk/${p}/package.xml`, '<package/>\n');
    assert.doesNotMatch(ctxOf(androidRepo(), { lad, env: { ANDROID_HOME: '' } }), /setup:android/);
    assert.match(ctxOf(androidRepo(), { env: { ANDROID_HOME: '' } }), /setup:android/);
  });

  it('is quiet in a checkout without the Android app', () => {
    assert.doesNotMatch(ctxOf(repo(), { env: { ANDROID_HOME: tmpDir('ss-nosdk-') } }), /Android|setup:android/);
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
