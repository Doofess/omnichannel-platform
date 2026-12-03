#!/usr/bin/env node
// Machine-wide slot lock (#259): `node scripts/lock/slot.mjs <slot> <command...>` runs the command while holding the slot,
// so two worktrees or sessions on one PC never use the local Supabase stack, or run the Android gate, at the same time.
// The lock is a file outside any checkout (OMNI_LOCK_DIR, else %LOCALAPPDATA%\omni\locks, else ~/.cache/omni/locks),
// created exclusively and holding the holder's pid; a lock whose pid no longer runs is recovered. Node built-ins only.
import { spawn } from 'node:child_process';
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

function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === 'EPERM'; // exists, owned by someone else
  }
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

function isDead(owner) {
  if (owner.empty) return Date.now() - owner.mtime > EMPTY_GRACE_MS;
  return !alive(owner.pid);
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
  if (!tryCreate(guard, { pid: process.pid, token: randomUUID() })) {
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
      : `pid ${o.pid} (${o.command}) in ${o.cwd}, since ${o.since}`;

export async function acquire(slot, command, { giveUpMs = GIVE_UP_MS } = {}) {
  const dir = lockDir();
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${slot}.lock`);
  const me = { pid: process.pid, token: randomUUID(), command, cwd: process.cwd(), since: new Date().toISOString() };
  let said = 0;
  let failing = 0; // when the current run of transient errors on the lock or guard file began
  for (;;) {
    let owner;
    let dead;
    try {
      if (tryCreate(file, me)) {
        if (said) console.error(`lock: got slot '${slot}'`);
        return { file, token: me.token };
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
  child.on('error', (e) => {
    console.error(`lock: could not start ${command}: ${e.message}`);
    process.exit(1);
  });
  child.on('close', (code, signal) => process.exit(code ?? (signal ? 1 : 0)));
}

if (import.meta.main) await main();
