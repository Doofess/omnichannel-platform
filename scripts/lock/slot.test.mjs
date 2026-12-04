// Tests for the machine-wide slot lock (scripts/lock/slot.mjs), through its command line, and through `recover`'s
// test seam for an interleaving no timing loop can force.
// Each test points the helper at its own lock folder (OMNI_LOCK_DIR) and runs harmless node commands,
// never the real Supabase stack or the Android gate.
import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { acquire, readOwner, recover, tryCreate } from './slot.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SLOT = path.join(HERE, 'slot.mjs');
const made = [];
after(() => {
  for (const d of made) fs.rmSync(d, { recursive: true, force: true });
});

function tmp() {
  const d = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'slot-test-')));
  made.push(d);
  return d;
}

// A fixture script the locked command runs: records start and end times, optionally sleeps and exits with a code.
function fixture(dir) {
  const f = path.join(dir, 'work.mjs');
  fs.writeFileSync(
    f,
    `import fs from 'node:fs';
const [out, ms = '0', code = '0'] = process.argv.slice(2);
fs.writeFileSync(out + '.start', String(Date.now()));
setTimeout(() => { fs.writeFileSync(out + '.end', String(Date.now())); process.exit(Number(code)); }, Number(ms));
`,
  );
  return f;
}

// The command string the helper hands to the shell; JSON quoting keeps paths with spaces whole in cmd and sh.
const cmd = (script, out, ms = 0, code = 0) => `node ${JSON.stringify(script)} ${JSON.stringify(out)} ${ms} ${code}`;
// One sh word, single-quoted, for text with quotes in it.
const shWord = (s) => `'${s.replaceAll("'", `'\\''`)}'`;

function env(lockDir, extra = {}) {
  const e = { ...process.env, OMNI_LOCK_DIR: lockDir, ...extra };
  delete e.OMNI_LOCK_HELD;
  return e;
}

function run(lockDir, slot, command, extra, opts = {}) {
  return spawnSync(process.execPath, [SLOT, slot, command], { env: env(lockDir, extra), encoding: 'utf8', ...opts });
}

function start(lockDir, slot, command) {
  const child = spawn(process.execPath, [SLOT, slot, command], { env: env(lockDir), stdio: ['ignore', 'pipe', 'pipe'] });
  child.out = '';
  child.stdout.on('data', (b) => (child.out += b));
  child.stderr.on('data', (b) => (child.out += b));
  // 'exit', not 'close': a killed helper's orphaned command keeps the pipes open until it ends.
  child.done = new Promise((resolve) => child.on('exit', (code) => resolve(code)));
  return child;
}

async function waitFor(pred, ms = 15000) {
  const until = Date.now() + ms;
  while (!pred()) {
    if (Date.now() > until) throw new Error('timed out waiting');
    await new Promise((r) => setTimeout(r, 50));
  }
}

test('runs the command uncontested and passes its exit code through', () => {
  const dir = tmp();
  const work = fixture(dir);
  const ok = run(path.join(dir, 'locks'), 'supabase', cmd(work, path.join(dir, 'a')));
  assert.equal(ok.status, 0, ok.stderr);
  assert.ok(fs.existsSync(path.join(dir, 'a.end')));
  const bad = run(path.join(dir, 'locks'), 'supabase', cmd(work, path.join(dir, 'b'), 0, 3));
  assert.equal(bad.status, 3, bad.stderr);
});

test('a second caller waits, says what it waits for, and runs after the first releases', async () => {
  const dir = tmp();
  const locks = path.join(dir, 'locks');
  const work = fixture(dir);
  const a = path.join(dir, 'a');
  const b = path.join(dir, 'b');
  const first = start(locks, 'supabase', cmd(work, a, 1500));
  await waitFor(() => fs.existsSync(a + '.start'));
  const second = start(locks, 'supabase', cmd(work, b));
  await waitFor(() => /waiting/i.test(second.out));
  assert.match(second.out, /supabase/);
  assert.match(second.out, new RegExp(`pid ${first.pid}`));
  assert.equal(await first.done, 0, first.out);
  assert.equal(await second.done, 0, second.out);
  assert.ok(Number(fs.readFileSync(b + '.start', 'utf8')) >= Number(fs.readFileSync(a + '.end', 'utf8')));
});

// #272, finding 2: the helper alone is stopped by pid (SIGKILL on POSIX, TerminateProcess on Windows), so it cannot
// release, and its command runs on orphaned. The slot stays held while that command runs, then is recovered. The stop
// comes as soon as the command starts, and again later, once the helper has had time to look up its start times.
for (const [when, delay] of [['as its command starts', 0], ['later in its run', 2500]]) test(`a helper stopped by pid ${when} keeps the slot held until its orphaned command ends`, async () => {
  const dir = tmp();
  const locks = path.join(dir, 'locks');
  const work = fixture(dir);
  const a = path.join(dir, 'a');
  const b = path.join(dir, 'b');
  const holder = start(locks, 'android', cmd(work, a, 7000));
  await waitFor(() => fs.existsSync(a + '.start'));
  await new Promise((r) => setTimeout(r, delay));
  holder.kill('SIGKILL');
  await holder.done;
  const next = start(locks, 'android', cmd(work, b));
  await waitFor(() => /waiting/i.test(next.out) || next.exitCode !== null);
  assert.match(next.out, new RegExp(`waiting for slot 'android'.*pid ${holder.pid}`), next.out);
  assert.equal(await next.done, 0, next.out);
  assert.match(next.out, /recover/i);
  assert.ok(fs.existsSync(a + '.end'), 'ran beside the orphaned command');
  assert.ok(Number(fs.readFileSync(b + '.start', 'utf8')) >= Number(fs.readFileSync(a + '.end', 'utf8')));
});

// The same stop, with a waiter already waiting before it: the command's second step starts after the waiter's first
// look at the holder, so the waiter must look again once the helper is gone, or it misses the step still running.
test('a waiter already waiting still sees a later step of an orphaned command', async () => {
  const dir = tmp();
  const locks = path.join(dir, 'locks');
  const work = fixture(dir);
  const [x, a, b] = ['x', 'a', 'b'].map((n) => path.join(dir, n));
  const holder = start(locks, 'android', `${cmd(work, x, 3000)} && ${cmd(work, a, 5000)}`);
  await waitFor(() => fs.existsSync(x + '.start'));
  const next = start(locks, 'android', cmd(work, b));
  await waitFor(() => fs.existsSync(a + '.start'));
  holder.kill('SIGKILL');
  await holder.done;
  assert.equal(await next.done, 0, next.out);
  assert.ok(fs.existsSync(a + '.end'), `ran beside the orphaned second step: ${next.out}`);
  assert.ok(Number(fs.readFileSync(b + '.start', 'utf8')) >= Number(fs.readFileSync(a + '.end', 'utf8')));
});

// #272, finding 3: a lock naming a pid that now belongs to another process (a reused pid), or written in an earlier
// boot, is dead even though something runs under that pid. The stand-in is a process this test starts and stops.
for (const [what, stale] of [
  ['its pid now belongs to a process with another start time', () => ({ start: 'started-at-another-time', boot: bootTime() })],
  ['it was written in an earlier boot', () => ({ boot: bootTime() - 86_400_000 })],
]) {
  test(`a lock is recovered when ${what}`, async () => {
    const dir = tmp();
    const locks = path.join(dir, 'locks');
    fs.mkdirSync(locks);
    const other = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1e5)'], { stdio: 'ignore' });
    try {
      fs.writeFileSync(path.join(locks, 'supabase.lock'), JSON.stringify({ ...holder(other.pid), ...stale() }));
      const r = run(locks, 'supabase', cmd(fixture(dir), path.join(dir, 'a')), {}, { timeout: 15000 });
      assert.equal(r.status, 0, `${r.error?.code ?? ''} ${r.stderr}`);
      assert.match(r.stderr, new RegExp(`pid ${other.pid}.*recovered`));
      assert.ok(fs.existsSync(path.join(dir, 'a.end')));
    } finally {
      other.kill();
    }
  });
}

// A lock file that can't be read as a holder (NULs from a crash mid-write, or valid JSON that names no pid).
for (const [what, bytes] of [
  ['NUL-filled', Buffer.alloc(16)],
  ['a JSON null', 'null'],
]) {
  test(`an old unreadable lock file (${what}) is recovered by its file time`, () => {
    const dir = tmp();
    const locks = path.join(dir, 'locks');
    fs.mkdirSync(locks);
    const lock = path.join(locks, 'supabase.lock');
    fs.writeFileSync(lock, bytes);
    const old = new Date(Date.now() - 60_000);
    fs.utimesSync(lock, old, old);
    const r = run(locks, 'supabase', cmd(fixture(dir), path.join(dir, 'a')), {}, { timeout: 15000 });
    assert.equal(r.status, 0, `${r.error?.code ?? ''} ${r.stderr}`);
    assert.match(r.stderr, /unreadable lock file.*recover/i);
    assert.ok(fs.existsSync(path.join(dir, 'a.end')));
  });
}

test('a fresh unreadable lock file is waited on for its grace, then recovered', () => {
  const dir = tmp();
  const locks = path.join(dir, 'locks');
  fs.mkdirSync(locks);
  fs.writeFileSync(path.join(locks, 'supabase.lock'), Buffer.alloc(16));
  const began = Date.now();
  const r = run(locks, 'supabase', cmd(fixture(dir), path.join(dir, 'a')), {}, { timeout: 20000 });
  assert.equal(r.status, 0, `${r.error?.code ?? ''} ${r.stderr}`);
  assert.match(r.stderr, /waiting for slot 'supabase'.*unreadable lock file/i);
  assert.ok(Date.now() - began >= 4000, 'recovered a fresh lock file before its grace ended');
});

// A pid that no longer runs: a process that has already exited.
const deadPid = () => spawnSync(process.execPath, ['-e', '']).pid;
function holder(pid) {
  return { pid, token: randomUUID(), command: 'test', cwd: '.', since: new Date().toISOString() };
}
// When this machine booted, by the clock the helper reads it with.
const bootTime = () => Date.now() - os.uptime() * 1000;

// Review of #240, finding 3: waiters A and B both judge a dead holder gone; B recovers it and takes the slot, then A's
// recovery runs. A third waiter C polls at A's every step (the seam), and must never get the slot while B holds it.
test("a late recovery of a dead holder never lets a third waiter in beside the new holder", () => {
  const locks = path.join(tmp(), 'locks');
  fs.mkdirSync(locks);
  const file = path.join(locks, 'supabase.lock');
  const dead = holder(deadPid());
  fs.writeFileSync(file, JSON.stringify(dead));
  recover(file, dead);
  const b = holder(process.pid);
  assert.ok(tryCreate(file, b), 'B takes the recovered slot');
  const c = holder(process.pid);
  let cGot = false;
  recover(file, dead, () => (cGot ||= tryCreate(file, c)));
  assert.equal(cGot, false, 'C took the slot while B held it');
  assert.equal(readOwner(file)?.token, b.token, "B's lock is gone");
});

// A recoverer killed inside its step leaves its guard behind; the next waiter must not wait on it forever.
test("a dead recoverer's guard is recovered too, and the slot with it", () => {
  const dir = tmp();
  const locks = path.join(dir, 'locks');
  fs.mkdirSync(locks);
  const dead = holder(deadPid());
  fs.writeFileSync(path.join(locks, 'supabase.lock'), JSON.stringify(dead));
  fs.writeFileSync(path.join(locks, `supabase.lock.recover-${dead.token}`), JSON.stringify(holder(deadPid())));
  const r = run(locks, 'supabase', cmd(fixture(dir), path.join(dir, 'a')), {}, { timeout: 15000 });
  assert.equal(r.status, 0, `${r.error?.code ?? ''} ${r.stderr}`);
  assert.match(r.stderr, /recovered/i);
  assert.ok(fs.existsSync(path.join(dir, 'a.end')));
  assert.deepEqual(fs.readdirSync(locks), [], 'left a lock or guard file behind');
});

// Review of #240 round 2, finding 4: on Windows, creating a lock or guard file that another process is reading, or
// that is delete-pending, fails with EPERM, EBUSY or EACCES. Such a failure is waited out, never thrown at once and
// never retried in a tight loop; a folder that stays unwritable gives up with its error. The file system is stubbed.
function failCreates(t, codes, which = () => true) {
  const real = fs.writeFileSync;
  const failed = [];
  t.mock.method(fs, 'writeFileSync', (file, ...rest) => {
    if (failed.length < codes.length && which(String(file))) {
      const code = codes[failed.length];
      failed.push(code);
      throw Object.assign(new Error(`${code}: stubbed, open '${file}'`), { code });
    }
    return real(file, ...rest);
  });
  return failed;
}

function lockDirFor(t) {
  const locks = path.join(tmp(), 'locks');
  const before = process.env.OMNI_LOCK_DIR;
  process.env.OMNI_LOCK_DIR = locks;
  t.after(() => (before === undefined ? delete process.env.OMNI_LOCK_DIR : (process.env.OMNI_LOCK_DIR = before)));
  return locks;
}

test('a transient error creating the lock file is waited out', async (t) => {
  const locks = lockDirFor(t);
  const failed = failCreates(t, ['EPERM', 'EBUSY', 'EACCES']);
  const began = Date.now();
  const lock = await acquire('supabase', 'test');
  assert.deepEqual(failed, ['EPERM', 'EBUSY', 'EACCES']);
  assert.equal(readOwner(lock.file)?.token, lock.token);
  assert.equal(path.dirname(lock.file), locks);
  assert.ok(Date.now() - began >= 500, 'retried without waiting');
});

test('a lock folder that stays unwritable gives up with its error, without spinning', async (t) => {
  const locks = lockDirFor(t);
  const failed = failCreates(t, Array(10_000).fill('EPERM'));
  const began = Date.now();
  await assert.rejects(acquire('supabase', 'test', { giveUpMs: 1000 }), (e) => {
    assert.match(e.message, /EPERM/);
    assert.ok(e.message.includes(locks), e.message);
    return true;
  });
  assert.ok(Date.now() - began >= 1000, 'gave up before its bound');
  assert.ok(failed.length <= 10, `tried ${failed.length} times in about a second`);
});

test("a guard file that can't be created for a dead holder is waited out, then gives up", async (t) => {
  const locks = lockDirFor(t);
  fs.mkdirSync(locks);
  const file = path.join(locks, 'supabase.lock');
  fs.writeFileSync(file, JSON.stringify(holder(deadPid())));
  const guard = (f) => f.includes('.recover-');
  const twice = failCreates(t, ['EBUSY', 'EPERM'], guard);
  const lock = await acquire('supabase', 'test');
  assert.deepEqual(twice, ['EBUSY', 'EPERM']);
  assert.equal(readOwner(file)?.token, lock.token, 'did not recover the dead holder');
  fs.writeFileSync(file, JSON.stringify(holder(deadPid())));
  t.mock.restoreAll();
  const always = failCreates(t, Array(10_000).fill('EPERM'), guard);
  await assert.rejects(acquire('supabase', 'test', { giveUpMs: 1000 }), /EPERM/);
  assert.ok(always.length <= 10, `tried the guard ${always.length} times in about a second`);
});

const running = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === 'EPERM';
  }
};

// Review of #240 round 2, finding 1: a stop sent to the helper alone (`timeout`, `kill <pid>`, pnpm forwarding one)
// stops the command and frees the slot. The command is compound, so the shell can't exec into it: the real process
// is the shell's child, and it is the one that must stop.
test('a stop sent to the helper alone stops the whole command and frees the slot', {
  skip: process.platform === 'win32' && 'a Windows stop is TerminateProcess, which runs no signal handler',
}, async () => {
  const dir = tmp();
  const locks = path.join(dir, 'locks');
  const pidFile = path.join(dir, 'pid');
  const work = `require('fs').writeFileSync(${JSON.stringify(pidFile)}, String(process.pid)); setInterval(() => {}, 1e5)`;
  const helper = start(locks, 'supabase', `node -e ${shWord(work)}; echo done`);
  let pid;
  try {
    await waitFor(() => fs.existsSync(pidFile) && fs.readFileSync(pidFile, 'utf8') !== '');
    pid = Number(fs.readFileSync(pidFile, 'utf8'));
    helper.kill('SIGTERM');
    await waitFor(() => helper.exitCode !== null || helper.signalCode !== null, 5000).catch(() => assert.fail('the helper kept running'));
    await waitFor(() => !running(pid), 5000).catch(() => assert.fail(`the command (pid ${pid}) kept running`));
    assert.deepEqual(fs.readdirSync(locks), [], 'the slot is still held');
  } finally {
    for (const p of [pid, helper.pid]) if (p && running(p)) process.kill(p, 'SIGKILL');
  }
});

test('a command already inside the slot runs the slot again without waiting for itself', () => {
  const dir = tmp();
  const locks = path.join(dir, 'locks');
  const work = fixture(dir);
  const inner = `node ${JSON.stringify(SLOT)} android ${cmd(work, path.join(dir, 'b'))}`;
  const outer = spawnSync(process.execPath, [SLOT, 'android', inner], { env: env(locks), encoding: 'utf8', timeout: 15000 });
  assert.equal(outer.status, 0, outer.stderr);
  assert.ok(fs.existsSync(path.join(dir, 'b.end')));
});

// Review of #240, finding 6: extra words (`pnpm test:db -- -t ...`, the gate's own "$@") reach the command intact, run
// as a program file (node, or the gate's bash.exe, by a path with a space) and as a shim found on PATH (vitest, pnpm),
// which on Windows is a .cmd that cmd.exe parses a second time.
const WORDS = [
  '-t', 'say "hi" & more', 'a"&echo INJECTED', '%SLOT_T%', '$SLOT_T', '`echo x`', "it's", 'a\\b', 'trail\\', 'C:\\with space\\',
  '^caret', '(paren)', '!bang!', 'semi;colon', 'pipe|x', '<in>', '*?', 'comma,x', '', 'plain', '--flag=value',
];

function argvTargets() {
  const dir = path.join(tmp(), 'with space');
  fs.mkdirSync(dir);
  const argv = path.join(dir, 'argv.mjs');
  fs.writeFileSync(argv, `import fs from 'node:fs';\nfs.writeFileSync(process.argv[2], JSON.stringify(process.argv.slice(3)));\n`);
  if (process.platform === 'win32') {
    // Shaped like pnpm's node_modules/.bin shim: %* forwarded inside an IF block.
    fs.writeFileSync(path.join(dir, 'argvshim.cmd'), `@SETLOCAL\r\n@IF EXIST "%~dp0\\nothing.exe" (\r\n  "%~dp0\\nothing.exe" %*\r\n) ELSE (\r\n  "${process.execPath}" "%~dp0\\argv.mjs" %*\r\n)\r\n`);
  } else {
    fs.writeFileSync(path.join(dir, 'argvshim'), `#!/bin/sh\nexec "${process.execPath}" "$(dirname "$0")/argv.mjs" "$@"\n`, { mode: 0o755 });
  }
  return { dir, argv };
}

for (const target of ['a program file', 'a shim on PATH']) {
  test(`extra words reach ${target} intact`, () => {
    const { dir, argv } = argvTargets();
    const out = path.join(dir, 'out.json');
    const program = target === 'a program file' ? [process.execPath, argv] : ['argvshim'];
    const e = env(path.join(dir, 'locks'), { SLOT_T: 'EXPANDED' });
    const key = Object.keys(e).find((k) => k.toUpperCase() === 'PATH') ?? 'PATH';
    e[key] = `${dir}${path.delimiter}${e[key]}`;
    const r = spawnSync(process.execPath, [SLOT, 'supabase', ...program, out, ...WORDS], { env: e, encoding: 'utf8', timeout: 15000 });
    assert.equal(r.status, 0, `${r.error?.code ?? ''} ${r.stdout} ${r.stderr}`);
    assert.doesNotMatch(r.stdout, /INJECTED|EXPANDED/, 'a word ran as a command or was expanded');
    assert.deepEqual(JSON.parse(fs.readFileSync(out, 'utf8')), WORDS);
  });
}

test('an unknown slot is refused', () => {
  const dir = tmp();
  const r = run(path.join(dir, 'locks'), 'gradle', cmd(fixture(dir), path.join(dir, 'a')));
  assert.equal(r.status, 2);
  assert.ok(!fs.existsSync(path.join(dir, 'a.start')));
});

// The stack is shared by every worktree on the PC, so a script that starts, stops, resets or seeds it, or runs the
// suites that use it, must hold its slot; a bare one stops or rewrites the stack under another worktree's run.
test("every package script that drives the local Supabase stack holds the 'supabase' slot", () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(HERE, '..', '..', 'package.json'), 'utf8'));
  const drives = /\bsupabase (start|stop|db reset)\b|--project (db|api)\b|\blocal-seed\b/;
  const found = Object.entries(pkg.scripts).filter(([, line]) => drives.test(line));
  assert.ok(found.length >= 6, `expected db:start, db:stop, db:reset, test:db, test:api and seed:local, found ${found.map(([n]) => n)}`);
  for (const [name, line] of found) assert.match(line, /^node scripts\/lock\/slot\.mjs supabase /, `${name}: ${line}`);
});

test('different slots do not wait for each other', async () => {
  const dir = tmp();
  const locks = path.join(dir, 'locks');
  const work = fixture(dir);
  const a = path.join(dir, 'a');
  const first = start(locks, 'supabase', cmd(work, a, 3000));
  await waitFor(() => fs.existsSync(a + '.start'));
  const other = run(locks, 'android', cmd(work, path.join(dir, 'b')));
  assert.equal(other.status, 0, other.stderr);
  assert.ok(!fs.existsSync(a + '.end'), 'android ran while supabase was still held');
  assert.doesNotMatch(other.stderr, /waiting/i);
  await first.done;
});
