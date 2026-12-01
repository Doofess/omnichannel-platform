// scripts/gate.sh runs its database and API suites against the local stack every worktree shares, so it holds the
// 'supabase' slot (#251). The gate runs from a copy beside a stand-in slot helper and a stand-in npx, so no real
// check, stack or lock is touched.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const made = [];
after(() => {
  for (const d of made) fs.rmSync(d, { recursive: true, force: true });
});

// Git Bash by its own path on Windows, where a bare `bash` from a PowerShell parent can be WSL's.
function gitBash() {
  if (process.platform !== 'win32') return 'bash';
  const r = spawnSync('git', ['--exec-path'], { encoding: 'utf8', windowsHide: true });
  if (r.status !== 0) return null;
  const bash = path.resolve(r.stdout.trim(), '..', '..', '..', 'bin', 'bash.exe');
  return fs.existsSync(bash) ? bash : null;
}
const BASH = gitBash();

/** A copy of the gate in a tree whose slot helper and npx only record how they were called. */
function gateTree() {
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'gate-slot-')));
  made.push(dir);
  fs.mkdirSync(path.join(dir, 'scripts', 'lock'), { recursive: true });
  fs.copyFileSync(path.join(REPO, 'scripts', 'gate.sh'), path.join(dir, 'scripts', 'gate.sh'));
  fs.writeFileSync(
    path.join(dir, 'scripts', 'lock', 'slot.mjs'),
    "import fs from 'node:fs';\nfs.writeFileSync(new URL('./slot-args.json', import.meta.url), JSON.stringify(process.argv.slice(2)));\n",
  );
  const bin = path.join(dir, 'bin');
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, 'npx'), `#!/bin/sh\necho "npx $*" >> "${path.join(dir, 'npx.log').replaceAll('\\', '/')}"\nexit 1\n`, { mode: 0o755 });
  return dir;
}

function runGate(dir, held) {
  const env = { ...process.env, GATE_LOG_DIR: path.join(dir, 'logs') };
  const key = Object.keys(env).find((k) => k.toUpperCase() === 'PATH') ?? 'PATH';
  env[key] = `${path.join(dir, 'bin')}${path.delimiter}${env[key]}`;
  delete env.OMNI_LOCK_HELD;
  delete env.GATE_ANDROID;
  delete env.SUPABASE_SECRET_KEY;
  delete env.SUPABASE_PUBLISHABLE_KEY;
  if (held) env.OMNI_LOCK_HELD = held;
  return spawnSync(BASH, ['scripts/gate.sh'], { cwd: dir, env, encoding: 'utf8', timeout: 60_000, windowsHide: true });
}

const npxCalls = (dir) => (fs.existsSync(path.join(dir, 'npx.log')) ? fs.readFileSync(path.join(dir, 'npx.log'), 'utf8') : '');

test("the gate re-runs itself inside the 'supabase' slot before it reads the stack or runs a check", { skip: !BASH && 'no Git Bash' }, () => {
  const dir = gateTree();
  const r = runGate(dir);
  const args = JSON.parse(fs.readFileSync(path.join(dir, 'scripts', 'lock', 'slot-args.json'), 'utf8'));
  assert.equal(args[0], 'supabase', r.stdout + r.stderr);
  assert.match(args[1], /bash(\.exe)?$/i);
  assert.equal(args[2], 'scripts/gate.sh');
  assert.equal(npxCalls(dir), '', 'ran npx outside the slot');
});

test('inside the slot already, the gate goes straight on', { skip: !BASH && 'no Git Bash' }, () => {
  const dir = gateTree();
  runGate(dir, 'android,supabase');
  assert.ok(!fs.existsSync(path.join(dir, 'scripts', 'lock', 'slot-args.json')), 'took the slot it already holds');
  assert.match(npxCalls(dir), /vitest run --project db/);
});
