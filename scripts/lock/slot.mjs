#!/usr/bin/env node
// Machine-wide slot lock (#259): `node scripts/lock/slot.mjs <slot> <command...>` runs the command while holding the slot,
// so two worktrees or sessions on one PC never use the local Supabase stack, or run the Android gate, at the same time.
// The lock is a file outside any checkout (OMNI_LOCK_DIR, else %LOCALAPPDATA%\omni\locks, else ~/.cache/omni/locks),
// created exclusively. It names the helper's pid and its command's, with their start times and the boot time; once
// neither runs the process it names (isDead, #272), the lock is recovered. Node built-ins only.
import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// One slot each, and slots grow only after a measured run (#251): an unknown name is refused, not silently created.
const SLOTS = ['supabase', 'android'];
const POLL_MS = 250;
const REPEAT_MS = 30_000;
// A lock file still empty or unreadable this long after it was last written belongs to a holder that died writing it.
const EMPTY_GRACE_MS = 5_000;
// What Windows gives for a create beside a process reading the file, or for a delete-pending file: it passes, so a
// caller waits and tries again (tryCreate still throws them; acquire waits them out).
const TRANSIENT = new Set(['EPERM', 'EBUSY', 'EACCES']);
// How long such errors may go on before a caller gives up with the error. A reader's or a delete-pending handle goes
// in milliseconds and a virus scanner's in seconds; past 30 s (REPEAT_MS, one "waiting" note) the folder is broken.
const GIVE_UP_MS = 30_000;

function lockDir() {
  if (process.env.OMNI_LOCK_DIR) return process.env.OMNI_LOCK_DIR;
  if (process.env.LOCALAPPDATA) return path.join(process.env.LOCALAPPDATA, 'omni', 'locks');
  return path.join(process.env.XDG_CACHE_HOME || path.join(os.homedir(), '.cache'), 'omni', 'locks');
}

// A look at the processes on Windows is a PowerShell CIM query (about 0.7 s, measured 2026-12-04), so a waiter looks
// again only this often; a recorded pid that dies is still seen at the next poll, and a reused one within this long.
const LOOK_MS = 10_000;
// os.uptime() moves with clock changes, so a lock counts as from an earlier boot only when it is this much older; the
// boot check is used only where no start time settles it, so a drifting estimate never frees a verified holder.
const BOOT_SLACK_MS = 5 * 60_000;
const FILETIME_EPOCH_MS = 11_644_473_600_000; // from 1601-01-01, where Windows file times count, to 1970-01-01
const WIN = process.platform === 'win32';

const bootTime = () => Date.now() - os.uptime() * 1000;
const fromEarlierBoot = (o) => Number.isFinite(o.boot) && o.boot < bootTime() - BOOT_SLACK_MS;
const msOf = (winStart) => Number(winStart.slice(4)) / 1e4 - FILETIME_EPOCH_MS;

function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === 'EPERM'; // exists, owned by someone else
  }
}

// What the OS says about these pids: `starts`, each one's start time as an opaque string that changes when the pid is
// reused (#272, finding 3), and on Windows `children`, the processes whose parent pid is `parent`. A pid missing from
// `starts` has no start time (gone, not visible, or the query failed) and is judged without one.
// Windows: CIM's Win32_Process, since Node has no process start time, wmic is gone from Windows 11, and Get-Process
// gives no parent (and a finer start time, so the two never compare). Linux: /proc, with the boot time, since its start
// counts from boot. Other POSIX: ps, in UTC and the C locale, so every caller reads it alike.
function processes(pids, parent) {
  const starts = new Map();
  const children = [];
  if (WIN) {
    const ps = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    const where = [...pids.map((p) => `ProcessId=${p}`), ...(Number.isInteger(parent) ? [`ParentProcessId=${parent}`] : [])];
    const script = `Get-CimInstance Win32_Process -Filter '${where.join(' OR ')}' | ForEach-Object { try { '{0} {1} {2}' -f $_.ProcessId, $_.ParentProcessId, $_.CreationDate.ToFileTimeUtc() } catch {} }`;
    const r = spawnSync(ps, ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8', windowsHide: true, timeout: 15_000 });
    for (const line of (r.stdout || '').split(/\r?\n/)) {
      const m = /^(\d+) (\d+) (\d+)$/.exec(line.trim());
      if (!m) continue;
      const [pid, ppid] = [Number(m[1]), Number(m[2])];
      if (pids.includes(pid)) starts.set(pid, `win:${m[3]}`);
      else if (ppid === parent) children.push({ pid, startMs: msOf(`win:${m[3]}`) });
    }
  } else if (fs.existsSync('/proc/self/stat')) {
    const btime = /^btime (\d+)$/m.exec(fs.readFileSync('/proc/stat', 'utf8'))?.[1];
    for (const pid of pids) {
      try {
        const fields = fs.readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ').at(-1).split(' ');
        starts.set(pid, `linux:${btime}:${fields[19]}`); // field 22, starttime, counted from field 3
      } catch {}
    }
  } else {
    for (const pid of pids) {
      const r = spawnSync('ps', ['-o', 'lstart=', '-p', String(pid)], { encoding: 'utf8', env: { ...process.env, LC_ALL: 'C', TZ: 'UTC0' } });
      if (r.status === 0 && r.stdout.trim()) starts.set(pid, `ps:${r.stdout.trim()}`);
    }
  }
  return { starts, children };
}

let myStart; // this process's own start time, looked up once
const selfStart = () => (myStart ??= processes([process.pid]).starts.get(process.pid) ?? null);

// This waiter's last look at a holder's processes, by holder generation. `orphaned` marks a look taken once the helper
// and the shell were both gone: only such a look lists every child the shell left, since a dead shell starts no more.
const looked = new Map();
function look(owner, orphaned = false) {
  const key = generation(owner);
  const last = looked.get(key);
  if (last && Date.now() - last.at < LOOK_MS && (last.orphaned || !orphaned)) return last;
  const now = { at: Date.now(), orphaned, ...processes([owner.pid, owner.child].filter(Number.isInteger), owner.child) };
  looked.set(key, now);
  return now;
}

// Whether a recorded pid still runs the recorded process. A start time decides it where both sides have one; where
// either lacks it (an older lock, a query that failed, the helper still writing it), a lock from an earlier boot is
// dead and any other running pid is live, as before #272.
function runs(pid, start, owner) {
  if (!Number.isInteger(pid) || !alive(pid)) return false;
  const now = start ? look(owner).starts.get(pid) : undefined;
  if (start && now) return now === start;
  return !fromEarlierBoot(owner);
}

// Windows only (#272, round 3): libuv's kill-on-close Job Object ends the command shell, cmd.exe, with a helper stopped
// by pid, but not the command the shell started, which runs on with the dead shell's pid as its parent (both measured
// 2026-12-04). Such a process, started after the shell (or, before the shell's start time is in, after the helper took
// the slot) and before any new process took the shell's pid, is the command still using the slot.
function orphanRuns(owner) {
  if (!WIN || !Number.isInteger(owner.child) || fromEarlierBoot(owner)) return false;
  const seen = look(owner, true);
  const after = owner.childStart ? msOf(owner.childStart) : Date.parse(owner.since);
  const reuser = alive(owner.child) ? seen.starts.get(owner.child) : undefined;
  const before = reuser ? msOf(reuser) : Infinity;
  return seen.children.some((c) => c.startMs >= after && c.startMs < before && alive(c.pid));
}

// The holder a lock file names; null when there is no file. A file that names no holder (empty, half-written, NULs
// after a crash, JSON without a pid) is judged by its own file time, never the reader's clock: stamping it "now"
// on every read kept its grace from ever ending, so every caller waited forever (#251).
export function readOwner(file) {
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (e) {
    if (e.code === 'ENOENT') return null;
    // Not read this time (a Windows sharing violation, say): wait and look again, so a transient error never makes a
    // live holder's lock look dead. Only bytes that were read and name no holder are judged by their file time.
    return { empty: true, mtime: Date.now() };
  }
  let owner = null;
  try {
    owner = JSON.parse(text);
  } catch {
    owner = null;
  }
  if (owner && typeof owner === 'object' && Number.isInteger(owner.pid)) return owner;
  try {
    return { empty: true, unreadable: text !== '', mtime: fs.statSync(file).mtimeMs };
  } catch (e) {
    if (e.code === 'ENOENT') return null;
    return { empty: true, unreadable: true, mtime: Date.now() }; // can't even stat it: wait, and look again
  }
}

// A holder is live while its helper or its command runs (#272, finding 2): a helper stopped by pid leaves its command
// running orphaned, still using the slot.
function isDead(owner) {
  if (owner.empty) return Date.now() - owner.mtime > EMPTY_GRACE_MS;
  return !runs(owner.pid, owner.start, owner) && !runs(owner.child, owner.childStart, owner) && !orphanRuns(owner);
}

export function tryCreate(file, me) {
  try {
    fs.writeFileSync(file, JSON.stringify(me), { flag: 'wx' });
    return true;
  } catch (e) {
    if (e.code === 'EEXIST') return false;
    throw e;
  }
}

// Which holder a lock file names: its token, or for a file that names none, its file time. Safe as a file name part.
const generation = (o) => String(o.empty ? `m${o.mtime}` : (o.token ?? `p${o.pid}`)).replace(/[^\w.-]/g, '_');

// Removes a dead holder's lock in one exclusive step; true when it did. Only the waiter that creates the guard file
// named for that holder may remove the lock, and only while the lock still names that holder: nothing else removes or
// replaces a lock file that names a holder, so the slot is never empty between the look and the removal. An earlier
// move-aside-and-put-back left the slot empty for a moment, and a third waiter got in beside the new holder (review of
// #240, finding 3). The guard is per holder, so a recoverer killed inside the step leaves a guard that is judged by
// its own pid and recovered the same way, never broken by age.
export function recover(file, dead, step = () => {}) {
  const guard = `${file}.recover-${generation(dead)}`;
  if (!tryCreate(guard, { pid: process.pid, start: selfStart(), boot: bootTime(), token: randomUUID() })) {
    const other = readOwner(guard);
    if (other && isDead(other)) recover(guard, other); // its recoverer died inside the step
    return false;
  }
  try {
    const now = readOwner(file);
    step(); // test seam: a test races a third waiter here, between the last look and the removal
    if (!now || generation(now) !== generation(dead) || !isDead(now)) return false;
    fs.rmSync(file, { force: true });
    return true;
  } finally {
    fs.rmSync(guard, { force: true });
  }
}

const describe = (o) =>
  o.unreadable
    ? 'an unreadable lock file'
    : o.empty
      ? 'a holder that is starting'
      : `pid ${o.pid} (${o.command}) in ${o.cwd}, since ${o.since}${o.child ? `, its command pid ${o.child}` : ''}`;

export async function acquire(slot, command, { giveUpMs = GIVE_UP_MS } = {}) {
  const dir = lockDir();
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${slot}.lock`);
  const me = { pid: process.pid, token: randomUUID(), command, cwd: process.cwd(), since: new Date().toISOString(), boot: bootTime() };
  let said = 0;
  let failing = 0; // when the current run of transient errors on the lock or guard file began
  for (;;) {
    let owner;
    let dead;
    try {
      if (tryCreate(file, me)) {
        if (said) console.error(`lock: got slot '${slot}'`);
        return { file, token: me.token, me };
      }
      owner = readOwner(file);
      dead = owner && isDead(owner);
      if (dead && recover(file, owner)) {
        console.error(`lock: slot '${slot}' was held by ${describe(owner)}, which is gone; recovered it`);
        failing = 0;
        continue;
      }
      failing = 0;
    } catch (e) {
      // Review of #240 round 2, finding 4: a Windows sharing violation or delete-pending file is waited out, with a
      // sleep, so it never spins; one that never clears gives up, so an unwritable lock folder never hangs silently.
      if (!TRANSIENT.has(e.code)) throw e;
      failing ||= Date.now();
      if (Date.now() - failing >= giveUpMs) {
        throw new Error(`the lock files in ${dir} still could not be written after ${giveUpMs / 1000} s: ${e.message}`);
      }
      await new Promise((r) => setTimeout(r, POLL_MS));
      continue;
    }
    if (!owner) continue; // the holder released between the create and the read: a transient error never gets here
    // A dead holder that another waiter is recovering is polled, so this loop never spins while that waiter holds the guard.
    if (!dead && (!said || Date.now() - said >= REPEAT_MS)) {
      // SIM 0008: a waiting caller says what it waits for, so a background run reads as waiting, not hanging.
      console.error(`lock: waiting for slot '${slot}' (${lockDir()}), held by ${describe(owner)}`);
      said = Date.now();
    }
    await new Promise((r) => setTimeout(r, POLL_MS));
  }
}

// Adds to this holder's own lock file in place. A reader that meets it half-written sees a holder that is starting,
// which is live for EMPTY_GRACE_MS, so the slot never looks free; a write that fails leaves the lock as it was.
function record(lock, fields) {
  if (readOwner(lock.file)?.token !== lock.token) return;
  Object.assign(lock.me, fields);
  try {
    fs.writeFileSync(lock.file, JSON.stringify(lock.me));
  } catch (e) {
    console.error(`lock: could not record ${Object.keys(fields).join(', ')} in ${lock.file}: ${e.message}`);
  }
}

function release({ file, token }) {
  const owner = readOwner(file);
  if (owner && owner.token === token) fs.rmSync(file, { force: true });
}

// Words joined into one line the shell gives back word for word (review of #240, finding 6). On POSIX each word is
// single-quoted unless it holds only characters sh leaves alone.
const shQuote = (a) => (/^[\w@%+=:,./-]+$/.test(a) ? a : `'${a.replaceAll("'", `'\\''`)}'`);

// On Windows the words go through cmd.exe, since vitest, supabase and pnpm are .cmd shims that only a shell runs
// (spawning one directly fails with EINVAL). Ported from cross-spawn 7.0.6 (lib/util/escape.js, MIT; after
// https://qntm.org/cmd), Node built-ins only: each argument is quoted for the program's own parser, then every cmd
// metacharacter, quotes included, is caret-escaped so cmd never sees an operator, a quote or a %VAR%. A batch file
// parses its %* once more, so its arguments are escaped twice.
const CMD_META = /([()\][%!^"`<>&|;, *?])/g;
function cmdArgument(a, batch) {
  let s = a.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\*)$/, '$1$1');
  s = `"${s}"`.replace(CMD_META, '^$1');
  return batch ? s.replace(CMD_META, '^$1') : s;
}

// The file cmd.exe runs for a program word: the word itself when it names a file, else the first PATHEXT match in
// the current folder and then on PATH, as cmd searches.
function cmdProgram(word) {
  const exts = (process.env.PATHEXT || '.COM;.EXE;.BAT;.CMD').split(';').filter(Boolean);
  const dirs = /[\\/]/.test(word) ? [''] : [process.cwd(), ...(process.env.PATH || '').split(';').filter(Boolean)];
  for (const d of dirs) {
    for (const name of [...(path.extname(word) ? [word] : []), ...exts.map((e) => word + e)]) {
      const f = path.join(d, name);
      if (fs.statSync(f, { throwIfNoEntry: false })?.isFile()) return f;
    }
  }
  return word;
}

function commandLine([program, ...args]) {
  if (process.platform !== 'win32') return [program, ...args].map(shQuote).join(' ');
  const batch = /\.(cmd|bat)$/i.test(cmdProgram(program));
  // A program path is quoted, since the program splits its own path at a bare space. A bare name is not: cmd gives a
  // batch file it found on PATH by a quoted name the wrong %~dp0, and pnpm's shims find their script by it.
  const word = /[\\/]/.test(program) ? cmdArgument(path.normalize(program), false) : program.replace(CMD_META, '^$1');
  return [word, ...args.map((a) => cmdArgument(a, batch))].join(' ');
}

async function main() {
  const [slot, ...rest] = process.argv.slice(2);
  // One argument is a whole command line, taken as is; several are words, escaped so the shell passes each one intact.
  const command = rest.length === 1 ? rest[0] : rest.length ? commandLine(rest) : '';
  if (!SLOTS.includes(slot) || !command) {
    console.error(`usage: node scripts/lock/slot.mjs <${SLOTS.join('|')}> <command...>`);
    process.exit(2);
  }
  // Reentrant: a command already running inside this slot (the gate re-running itself through the helper) goes straight on.
  const held = (process.env.OMNI_LOCK_HELD || '').split(',').filter(Boolean);
  let lock = null;
  if (!held.includes(slot)) {
    try {
      lock = await acquire(slot, rest.join(' ')); // the words as typed, for "held by"
    } catch (e) {
      console.error(`lock: ${e.message}`); // nothing is held yet, so there is nothing to release
      process.exit(1);
    }
  }
  if (lock) process.on('exit', () => release(lock));
  const env = { ...process.env, OMNI_LOCK_HELD: [...new Set([...held, slot])].join(',') };
  // The command is the caller's own command line (package scripts, the gate), run by the shell like a package script.
  // On POSIX the command leads its own process group, so a stop reaches the shell's children as well as the shell:
  // signalling the shell alone left a compound command's real process running (review of #240, round 2, finding 1).
  const posix = process.platform !== 'win32';
  const child = spawn(command, { stdio: 'inherit', shell: true, env, detached: posix });
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    // A stop sent to this process goes on to the command's group; this process exits, and releases, when the command
    // does. Its group no longer has the terminal, so a terminal's Ctrl+C reaches the command only through this.
    // POSIX only: Windows stops a process with TerminateProcess, which runs no handler, and Ctrl+C reaches every
    // process on the console, so there is nothing to forward (child.kill there would cut cmd.exe off from its command).
    process.on(sig, () => {
      if (!posix || !child.pid) return;
      try {
        process.kill(-child.pid, sig);
      } catch {} // the group has already gone: 'close' exits
    });
  }
  if (lock && child.pid) {
    // The command's pid goes in first, at once, so a helper stopped by pid from here on leaves the slot held while its
    // command runs (#272, finding 2); the start times follow, since on Windows they take a PowerShell run.
    record(lock, { child: child.pid });
    const { starts } = processes([process.pid, child.pid]);
    record(lock, { start: starts.get(process.pid) ?? null, childStart: starts.get(child.pid) ?? null });
  }
  child.on('error', (e) => {
    console.error(`lock: could not start ${command}: ${e.message}`);
    process.exit(1);
  });
  child.on('close', (code, signal) => process.exit(code ?? (signal ? 1 : 0)));
}

if (import.meta.main) await main();
