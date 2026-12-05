import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { JDK, SYSTEM_IMAGE } from '../../../scripts/android/sdk.mjs';
import { KOTLIN_LSP_VERSION as KOTLIN_VERSION } from '../../skills/kotlin-lsp/kotlin-lsp.mjs';
import { cleanup, git, hook, isWin, makeRepo, pathWithoutGitleaks, run, tmpDir, write } from './_helpers.mjs';

after(cleanup);

const SCRIPT = hook('session-start.mjs');
// The pin itself is checked in kotlin-lsp.test.mjs; here it only names the folder the warning looks for.
const KOTLIN_NOT_INSTALLED = new RegExp(`kotlin-lsp ${KOTLIN_VERSION.replaceAll('.', '\\.')} is not installed`);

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

// Windows keeps PATH under whatever case it was created with ('Path' as a rule); a second key would be a second PATH.
const PATH_KEY = Object.keys(process.env).find((k) => k.toUpperCase() === 'PATH') ?? 'PATH';
const GITLEAKS_EXE = process.platform === 'win32' ? 'gitleaks.exe' : 'gitleaks';

/** PATH with a stand-in gitleaks first (the hook only looks for the file), so the note doesn't depend on the PC's. */
function gitleaksOnPath() {
  const dir = tmpDir('ss-gitleaks-');
  fs.writeFileSync(path.join(dir, GITLEAKS_EXE), '');
  return { [PATH_KEY]: `${dir}${path.delimiter}${process.env[PATH_KEY] ?? ''}` };
}

function ctxOf(cwd, { env = {}, lad = localAppData(), home = homeDir() } = {}) {
  const r = run(
    SCRIPT,
    { cwd, hook_event_name: 'SessionStart' },
    { env: { LOCALAPPDATA: lad, USERPROFILE: home, HOME: home, CLAUDE_CONFIG_DIR: '', ...gitleaksOnPath(), ...env } },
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

  it('says nothing about plan ledgers left in the checkout or its worktrees (#258)', () => {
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
    assert.match(ctx, KOTLIN_NOT_INSTALLED);
    assert.match(ctx, /npx -y pnpm@12.4.1 setup:kotlin-lsp/);
  });

  it('warns when the install folder exists without the server binary (an interrupted install)', () => {
    const dir = repo();
    assert.match(ctxOf(dir, { lad: localAppData({ installed: 'folder' }) }), KOTLIN_NOT_INSTALLED);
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
function sdkDir(packages, dir = tmpDir('ss-sdk-')) {
  for (const p of packages) write(dir, `${p.replaceAll(';', '/')}/package.xml`, '<package/>\n');
  return dir;
}

// Everything `pnpm setup:android` installs for the Android app above.
const GATE_PACKAGES = ['platforms;android-99.0', 'build-tools;99.0.1'];
const ALL_PACKAGES = [...GATE_PACKAGES, 'platform-tools', 'emulator', SYSTEM_IMAGE];

/** A folder of virtual devices; `device` puts the omni_pixel device there as avdmanager leaves it. */
function avdDir({ device = true } = {}) {
  const dir = tmpDir('ss-avd-');
  if (device) {
    write(dir, 'omni_pixel.ini', 'path=x\n');
    write(dir, 'omni_pixel.avd/config.ini', 'hw.keyboard=yes\n');
  }
  return dir;
}

/** A PATH whose first `java` is node, which answers `-version` with an error, so PATH has no Java 17. */
function noJavaPath() {
  const dir = tmpDir('ss-java-');
  const java = path.join(dir, process.platform === 'win32' ? 'java.exe' : 'java');
  try {
    fs.linkSync(process.execPath, java);
  } catch {
    fs.copyFileSync(process.execPath, java);
  }
  return `${dir}${path.delimiter}${gitleaksOnPath()[PATH_KEY]}`;
}

/**
 * The note for the Android checkout on a PC whose SDK holds `packages`, whose device folder has omni_pixel unless
 * `device` is false, and which has setup:android's Java 17 unless `java` is false (then PATH's java is not 17 either).
 */
function androidCtx({ packages = ALL_PACKAGES, device = true, java = true, sdkHome = true } = {}) {
  const lad = localAppData();
  if (java) write(lad, `omni/jdk/${JDK.release}/bin/java.exe`, '');
  const env = { ANDROID_AVD_HOME: avdDir({ device }), ANDROID_USER_HOME: '' };
  if (sdkHome) env.ANDROID_HOME = sdkDir(packages);
  else {
    env.ANDROID_HOME = '';
    sdkDir(packages, path.join(lad, 'Android', 'Sdk'));
  }
  if (!java) env[PATH_KEY] = noJavaPath();
  return ctxOf(androidRepo(), { lad, env });
}

/** What the Android warning says is missing, or '' when there is no Android warning. */
const lacking = (ctx) => /^Android here lacks (.*) \(SDK folder /m.exec(ctx)?.[1] ?? '';

describe('session-start: Android toolchain warning', () => {
  it('warns when there is no SDK, naming every package setup:android installs and the installer', () => {
    const ctx = androidCtx({ packages: [] });
    for (const p of ALL_PACKAGES) assert.ok(lacking(ctx).includes(p), `${p} not named in: ${ctx}`);
    assert.match(ctx, /npx -y pnpm@12\.4\.1 setup:android/);
  });

  it('warns about only the pinned package that is missing', () => {
    assert.equal(lacking(androidCtx({ packages: ALL_PACKAGES.filter((p) => p !== 'build-tools;99.0.1') })), 'build-tools;99.0.1');
  });

  it('warns when the emulator or its pinned system image is missing', () => {
    const ctx = androidCtx({ packages: [...GATE_PACKAGES, 'platform-tools'] });
    assert.equal(lacking(ctx), `emulator and ${SYSTEM_IMAGE}`);
    assert.match(ctx, /setup:android/);
  });

  it('warns when the omni_pixel device is missing', () => {
    const ctx = androidCtx({ device: false });
    assert.equal(lacking(ctx), 'the omni_pixel device');
    assert.match(ctx, /setup:android/);
  });

  it('warns when there is no Java 17, neither on PATH nor where setup:android puts one', () => {
    const ctx = androidCtx({ java: false });
    assert.equal(lacking(ctx), 'a Java 17');
    assert.match(ctx, /setup:android/);
  });

  it('is quiet when the SDK packages, the device and setup:android\'s Java 17 are all there', () => {
    assert.doesNotMatch(androidCtx(), /Android|setup:android/);
  });

  it('looks in %LOCALAPPDATA%\\Android\\Sdk when ANDROID_HOME is not set, as the gate does', () => {
    assert.doesNotMatch(androidCtx({ sdkHome: false }), /setup:android/);
    assert.match(androidCtx({ sdkHome: false, packages: [] }), /setup:android/);
  });

  it('is quiet in a checkout without the Android app', () => {
    assert.doesNotMatch(ctxOf(repo(), { env: { ANDROID_HOME: tmpDir('ss-nosdk-') } }), /Android|setup:android/);
  });
});

// With no gitleaks the pre-commit hook refuses every commit (#291 story 38). "Missing" means where that hook looks:
// PATH, then on Windows WinGet's folder under LOCALAPPDATA (CLAUDE_HOOK_NO_GITLEAKS_FALLBACK turns that look off).
const NO_GITLEAKS = { ...pathWithoutGitleaks(), LOCALAPPDATA: '', CLAUDE_HOOK_NO_GITLEAKS_FALLBACK: '1' };

describe('session-start: gitleaks warning', () => {
  it('warns when gitleaks is neither on PATH nor in WinGet\'s folder, and gives the install command', () => {
    const ctx = ctxOf(repo(), { env: NO_GITLEAKS });
    assert.match(ctx, /^gitleaks is not installed/m);
    assert.match(ctx, /winget install Gitleaks\.Gitleaks -e/);
  });

  it('is quiet when gitleaks is on PATH', () => {
    assert.doesNotMatch(ctxOf(repo()), /gitleaks/);
  });

  for (const where of ['Links', 'Packages/Gitleaks.Gitleaks_Microsoft.Winget.Source_8wekyb3d8bbwe']) {
    it(`is quiet when gitleaks is only in WinGet's ${where.split('/')[0]} folder, where the pre-commit hook finds it`, { skip: !isWin && 'WinGet is Windows only' }, () => {
      const lad = localAppData();
      write(lad, `Microsoft/WinGet/${where}/gitleaks.exe`, '');
      const { CLAUDE_HOOK_NO_GITLEAKS_FALLBACK, LOCALAPPDATA, ...env } = NO_GITLEAKS;
      assert.doesNotMatch(ctxOf(repo(), { lad, env: { ...env, CLAUDE_HOOK_NO_GITLEAKS_FALLBACK: '' } }), /gitleaks/);
    });
  }
});

// A clone carries no user.email of its own, and with none in the global config either a writer's first commit fails
// (#291 story 39). The global and system config files are swapped for an empty one, so the PC's own can't fill the gap.
function identityEnv() {
  return { GIT_CONFIG_GLOBAL: write(tmpDir('ss-gitcfg-'), 'gitconfig', ''), GIT_CONFIG_NOSYSTEM: '1' };
}

/** A clone of a temp repo: git copies no local config, so its user.email is unset. */
function cloneOf(src) {
  const dir = path.join(tmpDir('ss-clone-'), 'clone');
  git(src, 'clone', '-q', '-c', 'core.autocrlf=false', src, dir);
  return dir;
}

describe('session-start: commit identity warning', () => {
  it('warns in a clone with no user.email, and gives the git config command', () => {
    const ctx = ctxOf(cloneOf(repo()), { env: identityEnv() });
    assert.match(ctx, /^This clone has no git user\.email/m);
    assert.match(ctx, /git config user\.email "/);
  });

  it('warns when user.email is set but empty', () => {
    const dir = repo();
    git(dir, 'config', 'user.email', '');
    assert.match(ctxOf(dir, { env: identityEnv() }), /^This clone has no git user\.email/m);
  });

  it('is quiet when the clone sets user.email', () => {
    assert.doesNotMatch(ctxOf(repo(), { env: identityEnv() }), /user\.email/);
  });

  it('is quiet when only the global config sets user.email, since git commits with it', () => {
    const env = identityEnv();
    fs.writeFileSync(env.GIT_CONFIG_GLOBAL, '[user]\n\temail = t@example.com\n');
    assert.doesNotMatch(ctxOf(cloneOf(repo()), { env }), /user\.email/);
  });

  it('with gitleaks and user.email both present, gives neither warning', () => {
    const ctx = ctxOf(repo(), { env: identityEnv() });
    assert.doesNotMatch(ctx, /gitleaks|user\.email/);
    assert.equal(ctx, 'Branch work, 0 uncommitted files.');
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
    const r = run(path.join(hooksDir, 'session-start.mjs'), { cwd: dir }, { env: { LOCALAPPDATA: localAppData({ installed: false }), USERPROFILE: home, HOME: home, ...gitleaksOnPath() } });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.json.hookSpecificOutput.additionalContext, 'Branch work, 0 uncommitted files.');
  });
});

// #276: the launcher leaves a marker in the install folder when the pinned build reports that it has expired.
const kotlinLsp = await import(new URL('../../skills/kotlin-lsp/kotlin-lsp.mjs', import.meta.url).href);

describe('session-start: kotlin-lsp expired warning', () => {
  it('warns while the pinned install carries the expiry marker, and points at the bump steps', () => {
    const lad = localAppData();
    const marker = kotlinLsp.expiryMarker(kotlinLsp.installDir({ LOCALAPPDATA: lad }));
    fs.writeFileSync(marker, 'expired\n');
    const ctx = ctxOf(repo(), { lad });
    assert.match(ctx, /kotlin-lsp \S+ has expired, so Kotlin diagnostics are off/);
    assert.match(ctx, /\.claude\/skills\/kotlin-lsp\/VENDOR\.md/);
    // Named in full, so a false alarm can be cleared by deleting it.
    assert.ok(ctx.includes(marker), `marker path missing from: ${ctx}`);
    assert.doesNotMatch(ctx, /is not installed/);
  });

  it('is quiet when only an older install folder carries the marker (the pin was bumped)', () => {
    const lad = localAppData();
    const old = kotlinLsp.installDir({ LOCALAPPDATA: lad }, '0.0.1');
    fs.mkdirSync(old, { recursive: true });
    fs.writeFileSync(kotlinLsp.expiryMarker(old), 'expired\n');
    assert.doesNotMatch(ctxOf(repo(), { lad }), /kotlin-lsp/);
  });
});
