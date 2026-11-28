// SessionStart hook: tells a starting, resuming or compacted session which branch it is on, which plan ledgers
// (.superpowers/sdd/<plan>/progress.md) are active, and which local setup is missing. Node built-ins and ./lib.mjs.
// Fails open: any error exits 0 with at most the lines gathered so far. The note is capped at 15 lines.
import { existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { git, readInput } from './lib.mjs';

const MAX_LINES = 15;
const MAX_LAST = 160;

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

function subdirs(dir) {
  try {
    return readdirSync(dir, { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => path.join(dir, e.name));
  } catch {
    return [];
  }
}

// Every .superpowers/sdd/*/progress.md directly under a checkout root.
function ledgersIn(root) {
  return subdirs(path.join(root, '.superpowers', 'sdd'))
    .map((d) => path.join(d, 'progress.md'))
    .filter((f) => existsSync(f));
}

function describeLedger(file, base) {
  const lines = readFileSync(file, 'utf8').split(/\r?\n/);
  // The first line reads `# SDD ledger — plan: <plan path>`; a ledger without it is `unknown`.
  const planPath = /\bplan:\s*(\S+)/i.exec((lines[0] ?? '').trim())?.[1] ?? '';
  const plan = planPath ? planPath.split(/[\\/]/).pop() : 'unknown';
  // Tasks can finish out of order: the next one is the first without a complete line, `last` the latest such line.
  let last = null;
  const done = new Set();
  for (const line of lines) {
    const m = /Task (\d+): complete/.exec(line);
    if (m) {
      last = line.trim();
      done.add(Number(m[1]));
    }
  }
  let next = 1;
  while (done.has(next)) next += 1;
  const rel = path.relative(base, file).split(path.sep).join('/');
  const tail = last === null ? 'none' : last.slice(0, MAX_LAST);
  const finished = done.size === 0 ? '' : ` done: Tasks ${[...done].sort((a, b) => a - b).join(', ')};`;
  return `Ledger ${rel}: plan ${plan};${finished} last: ${tail}; next: Task ${next}.`;
}

// The two switches that hide claude.ai's synced skills and plugins are read only from the untracked
// .claude/settings.local.json, so a new clone or worktree can lack them without any sign.
const LOCAL_SWITCHES = ['syncClaudeAiSkills', 'syncClaudeAiPlugins'];

function localSettingsWarning(root) {
  if (!existsSync(path.join(root, '.claude', 'settings.json'))) return null;
  let local = null;
  try {
    local = JSON.parse(readFileSync(path.join(root, '.claude', 'settings.local.json'), 'utf8').replace(/^﻿/, ''));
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
    const { installDir, serverCommand, KOTLIN_LSP_VERSION } = await import(skillModule.href);
    if (existsSync(serverCommand(installDir()).command)) return null;
    return `kotlin-lsp ${KOTLIN_LSP_VERSION} is not installed, so Kotlin diagnostics are off: run npx -y pnpm@12.4.1 setup:kotlin-lsp.`;
  } catch {
    return null;
  }
}

// The gate hook in .claude/settings.json runs claude-setup's gate.py and ends in `exit 0`, so without the file every
// merge goes through ungated; say so.
function gateWarning() {
  try {
    if (existsSync(path.join(os.homedir(), '.claude', 'skills', 'pre-merge-review', 'gate.py'))) return null;
    return "The pre-merge gate (~/.claude/skills/pre-merge-review/gate.py) is missing, so merges are not gated here: run claude-setup's install.ps1.";
  } catch {
    return null;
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
  for (const warning of [localSettingsWarning(root), await kotlinWarning(), gateWarning()]) if (warning) out.push(warning);

  // The main checkout is the parent of the common git dir.
  let mainCheckout = null;
  const common = gitOut(cwd, ['rev-parse', '--git-common-dir']);
  if (common) {
    const dir = realpathSync.native(path.resolve(cwd, common.trim()));
    if (path.basename(dir) === '.git') mainCheckout = path.dirname(dir);
  }

  const files = [];
  const seen = new Set();
  const add = (list, base) => {
    for (const f of list) {
      const key = realpathSync.native(f);
      if (seen.has(key)) continue;
      seen.add(key);
      files.push({ f, base });
    }
  };
  add(ledgersIn(root), root);
  // Only a session in the main checkout lists the worktrees' ledgers; a worktree sees its own.
  if (mainCheckout && realpathSync.native(mainCheckout) === realpathSync.native(root)) {
    for (const wt of subdirs(path.join(mainCheckout, '.claude', 'worktrees'))) add(ledgersIn(wt), mainCheckout);
  }
  files.sort((a, b) => a.f.localeCompare(b.f));
  for (const { f, base } of files) {
    if (out.length >= MAX_LINES) break;
    try {
      out.push(describeLedger(f, base));
    } catch {
      // skip an unreadable ledger
    }
  }

  process.stdout.write(
    JSON.stringify({ hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: out.slice(0, MAX_LINES).join('\n') } }),
  );
}

try {
  await main();
} catch {
  // fail open: no output
}
process.exit(0);
