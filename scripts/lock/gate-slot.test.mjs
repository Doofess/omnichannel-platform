// scripts/gate.sh runs its database and API suites against the local stack every worktree shares, so it holds the
// 'supabase' slot around them, and only them (#251). The gate runs from a copy beside a stand-in slot helper and a
// stand-in npx, so no real check, stack or lock is touched.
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

// The stand-in slot helper records how it was called, then runs the command as the real one does: with the slot
// marked held, so the command's own npx calls say they ran inside it.
const SLOT_STANDIN = `import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
const [slot, cmd, ...args] = process.argv.slice(2);
fs.appendFileSync(new URL('./slot-calls.log', import.meta.url), JSON.stringify(process.argv.slice(2)) + '\\n');
const held = [process.env.OMNI_LOCK_HELD, slot].filter(Boolean).join(',');
const r = spawnSync(cmd, args, { stdio: 'inherit', env: { ...process.env, OMNI_LOCK_HELD: held } });
process.exit(r.status ?? 1);
`;

/** A copy of the gate in a tree whose slot helper and npx only record how they were called; npx exits `npxStatus`. */
function gateTree(npxStatus = 1) {
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'gate-slot-')));
  made.push(dir);
  fs.mkdirSync(path.join(dir, 'scripts', 'lock'), { recursive: true });
  fs.copyFileSync(path.join(REPO, 'scripts', 'gate.sh'), path.join(dir, 'scripts', 'gate.sh'));
  fs.writeFileSync(path.join(dir, 'scripts', 'lock', 'slot.mjs'), SLOT_STANDIN);
  const bin = path.join(dir, 'bin');
  fs.mkdirSync(bin);
  const log = path.join(dir, 'npx.log').replaceAll('\\', '/');
  fs.writeFileSync(path.join(bin, 'npx'), `#!/bin/sh\necho "held=\${OMNI_LOCK_HELD:-} npx $*" >> "${log}"\nexit ${npxStatus}\n`, { mode: 0o755 });
  return dir;
}

function runGate(dir, held, extra = {}) {
  const env = { ...process.env, GATE_LOG_DIR: path.join(dir, 'logs') };
  const key = Object.keys(env).find((k) => k.toUpperCase() === 'PATH') ?? 'PATH';
  env[key] = `${path.join(dir, 'bin')}${path.delimiter}${env[key]}`;
  delete env.OMNI_LOCK_HELD;
  delete env.GATE_ANDROID;
  delete env.GATE_RESET;
  delete env.SUPABASE_SECRET_KEY;
  delete env.SUPABASE_PUBLISHABLE_KEY;
  if (held) env.OMNI_LOCK_HELD = held;
  Object.assign(env, extra);
  return spawnSync(BASH, ['scripts/gate.sh'], { cwd: dir, env, encoding: 'utf8', timeout: 60_000, windowsHide: true });
}

const lines = (file) => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n').filter(Boolean) : []);
const npxCalls = (dir) => lines(path.join(dir, 'npx.log'));
const slotCalls = (dir) => lines(path.join(dir, 'scripts', 'lock', 'slot-calls.log')).map((l) => JSON.parse(l));

/** The one npx call matching `what`, or a failure naming every call. */
function call(calls, what) {
  const found = calls.filter((c) => what.test(c));
  assert.equal(found.length, 1, `${what} in:\n${calls.join('\n')}`);
  return found[0];
}

const STACK = [/supabase status/, /vitest run --project db\b/, /vitest run --project api\b/];
const OFF_STACK = [/ typecheck$/, /vitest run --project domain\b/, / test:desktop$/, / test:hooks$/];

test("the gate holds the 'supabase' slot once, around the key read and the db and api suites only", { skip: !BASH && 'no Git Bash' }, () => {
  const dir = gateTree();
  const r = runGate(dir);
  const slots = slotCalls(dir);
  assert.equal(slots.length, 1, `slot calls: ${JSON.stringify(slots)}\n${r.stdout}${r.stderr}`);
  assert.equal(slots[0][0], 'supabase');
  assert.match(slots[0][1], /bash(\.exe)?$/i);
  assert.equal(slots[0][2], 'scripts/gate.sh');
  const calls = npxCalls(dir);
  for (const what of STACK) assert.match(call(calls, what), /^held=supabase /, `${what} ran outside the slot`);
  for (const what of OFF_STACK) assert.match(call(calls, what), /^held= /, `${what} ran inside the slot`);
  assert.equal(r.status, 1, 'the stand-in npx fails every check, so the gate must fail');
});

// The reset and the suites after it share one hold, so no other worktree's reset swaps the schema in between (migrations.md).
test("with GATE_RESET=1 the gate resets the stack first inside that one hold, and runs the rest outside it", { skip: !BASH && 'no Git Bash' }, () => {
  const dir = gateTree(0);
  const r = runGate(dir, undefined, { GATE_RESET: '1' });
  assert.equal(slotCalls(dir).length, 1, `${r.stdout}${r.stderr}`);
  const calls = npxCalls(dir);
  const reset = call(calls, /supabase db reset/);
  assert.match(reset, /^held=supabase /, 'the reset ran outside the slot');
  assert.ok(STACK.every((what) => calls.indexOf(call(calls, what)) > calls.indexOf(reset)), `the reset came after a stack step:\n${calls.join('\n')}`);
  for (const what of STACK) assert.match(call(calls, what), /^held=supabase /, `${what} ran outside the slot`);
  for (const what of OFF_STACK) assert.match(call(calls, what), /^held= /, `${what} ran inside the slot`);
  assert.equal(r.status, 0, `${r.stdout}${r.stderr}`);
});

test('a failed reset stops the db and api suites and fails the gate; the rest still runs', { skip: !BASH && 'no Git Bash' }, () => {
  const dir = gateTree(1);
  const r = runGate(dir, undefined, { GATE_RESET: '1' });
  const calls = npxCalls(dir);
  call(calls, /supabase db reset/);
  for (const what of STACK) assert.ok(!calls.some((c) => what.test(c)), `${what} ran after a failed reset`);
  for (const what of OFF_STACK) call(calls, what);
  assert.match(r.stdout, /db reset FAILED/);
  assert.equal(r.status, 1);
});

test('inside the slot already, the gate goes straight on', { skip: !BASH && 'no Git Bash' }, () => {
  const dir = gateTree();
  runGate(dir, 'android,supabase');
  assert.deepEqual(slotCalls(dir), [], 'took the slot it already holds');
  const calls = npxCalls(dir);
  for (const what of [...STACK, ...OFF_STACK]) call(calls, what);
});
