// SessionStart hook: tells a starting, resuming or compacted session which branch it is on and which local setup is
// missing. Node built-ins and ./lib.mjs. Fails open: any error exits 0 with no note.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { findGitleaks, git, GITLEAKS_INSTALL, readInput } from './lib.mjs';

const gitOut = (cwd, args) => {
  const r = git(args, { cwd });
  return r.ok ? r.stdout : null;
};

function findCheckout(start) {
  let dir = start;
  for (;;) {
    if (existsSync(path.join(dir, '.git'))) return dir;
    const up = path.dirname(dir);
    if (up === dir) return null;
    dir = up;
  }
}

// Settings files may carry a BOM (Windows editors write one).
function readJson(file) {
  return JSON.parse(readFileSync(file, 'utf8').replace(/^﻿/, ''));
}

// The two switches that hide claude.ai's synced skills and plugins are read only from the untracked
// .claude/settings.local.json, so a new clone or worktree can lack them without any sign.
const LOCAL_SWITCHES = ['syncClaudeAiSkills', 'syncClaudeAiPlugins'];

function localSettingsWarning(root) {
  if (!existsSync(path.join(root, '.claude', 'settings.json'))) return null;
  let local = null;
  try {
    local = readJson(path.join(root, '.claude', 'settings.local.json'));
  } catch {
    local = null;
  }
  const missing = LOCAL_SWITCHES.filter((k) => !(local && typeof local === 'object' && local[k] === false));
  if (missing.length === 0) return null;
  const keys = missing.map((k) => `"${k}": false`).join(' and ');
  return `.claude/settings.local.json lacks ${keys}, so claude.ai's synced skills or plugins load here (the file is untracked: add the keys).`;
}

// The kotlin-lsp plugin's launcher exits at once when the server is not installed; say so at session start.
// The install path comes from the skill's own module (one source); if it cannot be imported, no warning.
async function kotlinWarning() {
  try {
    if (!process.env.LOCALAPPDATA) return null;
    const skillModule = new URL('../skills/kotlin-lsp/kotlin-lsp.mjs', import.meta.url);
    const { expiryMarker, installDir, serverCommand, KOTLIN_LSP_VERSION } = await import(skillModule.href);
    const dir = installDir();
    if (!existsSync(serverCommand(dir).command)) {
      return `kotlin-lsp ${KOTLIN_LSP_VERSION} is not installed, so Kotlin diagnostics are off: run npx -y pnpm@12.4.1 setup:kotlin-lsp.`;
    }
    // Guard: an expired build still has its binary but exits 7 at every start, and the plugin fails without a word (#276).
    const marker = expiryMarker(dir);
    if (existsSync(marker)) {
      return `kotlin-lsp ${KOTLIN_LSP_VERSION} has expired, so Kotlin diagnostics are off: bump the pin by the steps in .claude/skills/kotlin-lsp/VENDOR.md. A false alarm clears by deleting ${marker}.`;
    }
    return null;
  } catch {
    return null;
  }
}

// Without what `pnpm setup:android` installs (the SDK packages the app's Gradle file pins, the emulator and its image,
// the omni_pixel device, a Java 17), the Android gate can't build or the emulator can't run here. What it installs
// comes from the installer's own module (one source); if it cannot be imported, no warning.
async function androidWarning(root) {
  try {
    const { AVD, avdExists, gateJavaReady, missingPackages, sdkRoot, toolchainPackages } = await import(
      new URL('../../scripts/android/sdk.mjs', import.meta.url).href
    );
    const packages = toolchainPackages(root);
    const sdk = sdkRoot();
    if (!packages || !sdk) return null;
    const missing = missingPackages(sdk, packages);
    if (!avdExists()) missing.push(`the ${AVD.name} device`);
    if (!gateJavaReady()) missing.push('a Java 17');
    if (missing.length === 0) return null;
    const list = missing.length === 1 ? missing[0] : `${missing.slice(0, -1).join(', ')} and ${missing.at(-1)}`;
    return `Android here lacks ${list} (SDK folder ${sdk}), so the Android gate or the emulator can't run: run npx -y pnpm@12.4.1 setup:android.`;
  } catch {
    return null;
  }
}

// Without gitleaks the pre-commit hook refuses every commit, and nothing says so before the first one (#291 story 38).
// It looks where that hook looks (lib.mjs's findGitleaks), so the two can't disagree.
function gitleaksWarning() {
  if (findGitleaks()) return null;
  return `gitleaks is not installed (not on PATH or in WinGet's folder), so the pre-commit hook refuses every commit here: run ${GITLEAKS_INSTALL}.`;
}

// A fresh clone has no user.email of its own; with none in the global config either, a writer's first commit fails
// (#291 story 39). Reads the value git commits with, so one set globally counts.
function identityWarning(cwd) {
  if ((gitOut(cwd, ['config', '--get', 'user.email']) ?? '').trim()) return null;
  return 'This clone has no git user.email, so a commit here fails: run git config user.email "<your email>" in the main checkout (its worktrees share it).';
}

// The pre-merge gate command registered in .claude/settings.json (one source: the warnings follow the registration),
// split into words; double quotes group a word. Null when no PreToolUse hook runs pre-merge-review's gate.py.
function gateCommand(root) {
  const groups = readJson(path.join(root, '.claude', 'settings.json'))?.hooks?.PreToolUse;
  for (const group of Array.isArray(groups) ? groups : []) {
    for (const h of Array.isArray(group?.hooks) ? group.hooks : []) {
      if (typeof h?.command !== 'string' || !/pre-merge-review[\\/]gate\.py/.test(h.command)) continue;
      return [...h.command.matchAll(/"([^"]*)"|(\S+)/g)].map((m) => m[1] ?? m[2]);
    }
  }
  return null;
}

// The gate is registered fail-closed (onFailure: block, #256): if its script or its interpreter is missing, the hook
// fails and every shell command here is refused with no reason given. Say which, and the fix.
function gateWarnings(root) {
  let words = null;
  try {
    words = gateCommand(root);
  } catch {
    return [];
  }
  if (!words) return [];
  const out = [];
  const script = words.find((w) => /pre-merge-review[\\/]gate\.py$/.test(w));
  if (script && !existsSync(script.replace(/^~(?=[\\/])/, os.homedir()))) {
    out.push(`The pre-merge gate script ${script} is missing, so the gate hook refuses every shell command here: run claude-setup's install.ps1.`);
  }
  // Guard: the hook's SessionStart timeout in .claude/settings.json stays above the probes' own timeouts summed (this
  // one's, and javaMajor's in scripts/android/sdk.mjs, run up to twice), since Claude Code drops the note of a hook it
  // cancels (PR #240 review, 5). Raise it with them rather than cut a probe below a cold JVM start.
  // `--version` exits non-zero from Windows' Store alias stub, which a PATH lookup alone would take for Python.
  const probe = spawnSync(words[0], ['--version'], { stdio: 'ignore', timeout: 2000, windowsHide: true });
  if (probe.error || probe.status !== 0) {
    out.push(`Python (${words[0]}) does not run, so the pre-merge gate hook refuses every shell command here: install Python so that ${words[0]} runs.`);
  }
  return out;
}

// True when `p` is `dir` or inside it (case-insensitively on Windows); reads nothing, so a removed worktree matches.
function isUnder(p, dir) {
  const rel = path.relative(path.resolve(dir), path.resolve(p));
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

// Claude Code doesn't download a plugin that only project settings enable, and no hook reports one that is missing
// (2026-12-01), so read its own registry. The file is undocumented: one that is absent means nothing is installed,
// one that can't be read gives no warning, rather than a wrong one.
function pluginWarning(root, mainCheckout) {
  let enabled = [];
  try {
    const on = readJson(path.join(root, '.claude', 'settings.json'))?.enabledPlugins ?? {};
    // `@skills-dir` plugins are vendored in .claude/skills and load from the checkout itself.
    enabled = Object.keys(on).filter((id) => on[id] === true && !id.endsWith('@skills-dir'));
  } catch {
    return null;
  }
  if (enabled.length === 0) return null;
  const configDir = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
  const registry = path.join(configDir, 'plugins', 'installed_plugins.json');
  let installed = {};
  if (existsSync(registry)) {
    try {
      installed = readJson(registry).plugins;
    } catch {
      return null;
    }
    if (!installed || typeof installed !== 'object') return null;
  }
  // A project install covers the clone it was made from and every worktree of it, wherever it ran (claude-setup's
  // install.ps1 records this for Claude Code 2.1.332); a user install covers every project.
  const covers = (e) =>
    (e?.scope === 'user' || (typeof e?.projectPath === 'string' && isUnder(e.projectPath, mainCheckout))) &&
    (typeof e?.installPath !== 'string' || existsSync(e.installPath));
  const missing = enabled.filter((id) => !(Array.isArray(installed[id]) && installed[id].some(covers)));
  if (missing.length === 0) return null;
  return `${missing.join(' and ')} ${missing.length === 1 ? 'is' : 'are'} enabled in .claude/settings.json but not installed for this clone, so ${missing.length === 1 ? 'its' : 'their'} skills don't load: run claude-setup's install.ps1 -Project ${mainCheckout}.`;
}

// The main checkout is the parent of the common git dir; a checkout without one counts as its own.
function mainCheckoutOf(cwd, root) {
  const common = gitOut(cwd, ['rev-parse', '--git-common-dir']);
  if (!common) return root;
  try {
    const dir = realpathSync.native(path.resolve(cwd, common.trim()));
    return path.basename(dir) === '.git' ? path.dirname(dir) : root;
  } catch {
    return root;
  }
}

async function main() {
  const input = readInput();
  if (!input || typeof input.cwd !== 'string' || input.cwd === '') return;
  const cwd = realpathSync.native(input.cwd);
  const root = findCheckout(cwd);
  if (!root) return;

  const branch = (gitOut(cwd, ['rev-parse', '--abbrev-ref', 'HEAD']) ?? '').trim();
  if (!branch) return;
  const status = gitOut(cwd, ['--no-optional-locks', 'status', '--porcelain']) ?? '';
  const count = status.split(/\r?\n/).filter((l) => l.trim() !== '').length;
  const out = [`Branch ${branch}, ${count} uncommitted files.`];
  const warnings = [localSettingsWarning(root), await kotlinWarning(), await androidWarning(root), ...gateWarnings(root), pluginWarning(root, mainCheckoutOf(cwd, root)), gitleaksWarning(), identityWarning(cwd)];
  for (const warning of warnings) if (warning) out.push(warning);

  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: out.join('\n') } }));
}

try {
  await main();
} catch {
  // fail open: no output
}
process.exit(0);
