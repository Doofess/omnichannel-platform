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

async function acquire(slot, command) {
  const dir = lockDir();
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${slot}.lock`);
  const me = { pid: process.pid, token: randomUUID(), command, cwd: process.cwd(), since: new Date().toISOString() };
  let said = 0;
  for (;;) {
    if (tryCreate(file, me)) {
      if (said) console.error(`lock: got slot '${slot}'`);
      return { file, token: me.token };
    }
    const owner = readOwner(file);
    if (!owner) continue;
    if (isDead(owner)) {
      if (recover(file, owner)) {
        console.error(`lock: slot '${slot}' was held by ${describe(owner)}, which is gone; recovered it`);
        continue;
      }
      // Another waiter is recovering it: poll, so this loop never spins while that waiter holds the guard.
    } else if (!said || Date.now() - said >= REPEAT_MS) {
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

// Windows keeps backslashes literal (paths), so only quotes are escaped there; sh also needs \, $ and ` escaped.
const SPECIAL = process.platform === 'win32' ? /(")/g : /(["\\$`])/g;
const quote = (a) => (/^[\w@%+=:,./\\-]+$/.test(a) ? a : `"${a.replace(SPECIAL, '\\$1')}"`);

async function main() {
  const [slot, ...rest] = process.argv.slice(2);
  // One argument is a whole command line, taken as is; several are words, re-quoted where the shell would split them.
  const command = rest.length === 1 ? rest[0] : rest.map(quote).join(' ');
  if (!SLOTS.includes(slot) || !command) {
    console.error(`usage: node scripts/lock/slot.mjs <${SLOTS.join('|')}> <command...>`);
    process.exit(2);
  }
  // Reentrant: a command already running inside this slot (the gate re-running itself through the helper) goes straight on.
  const held = (process.env.OMNI_LOCK_HELD || '').split(',').filter(Boolean);
  const lock = held.includes(slot) ? null : await acquire(slot, command);
  if (lock) process.on('exit', () => release(lock));
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    process.on(sig, () => {}); // the child gets the signal too; this process exits, and releases, when the child does
  }
  const env = { ...process.env, OMNI_LOCK_HELD: [...new Set([...held, slot])].join(',') };
  // The command is the caller's own command line (package scripts, the gate), run by the shell like a package script.
  const child = spawn(command, { stdio: 'inherit', shell: true, env });
  child.on('error', (e) => {
    console.error(`lock: could not start ${command}: ${e.message}`);
    process.exit(1);
  });
  child.on('close', (code, signal) => process.exit(code ?? (signal ? 1 : 0)));
}

if (import.meta.main) await main();
