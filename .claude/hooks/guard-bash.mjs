// PreToolUse (Bash|PowerShell): block kills by process name, reads of secret .env files
// and shell edits of applied migrations.
import path from 'node:path';
import { ENV_REASON, absPath, analyze, appliedMigrationReason, globMayMatchBlockedEnv, isBlockedEnvPath, migrationStatus, parseCommand, runPre, shellScripts, warn } from './lib.mjs';

const KILL_REASON =
  'Killing processes by image name, or every process a by-name listing selects (piped, looped or `.Kill()`), ' +
  'also stops other sessions, dev servers and tools. ' +
  'Find the PID you started (`Get-Process`, `netstat -ano | findstr :<port>`) and stop the specific PID, written as a number: ' +
  '`taskkill /PID <pid> /F` or `Stop-Process -Id <pid>`.';

const READERS = new Set([
  'cat', 'type', 'get-content', 'gc', 'less', 'more', 'head', 'tail', 'bat', 'nl', 'tac',
  'grep', 'egrep', 'fgrep', 'rg', 'findstr', 'select-string', 'sls', 'awk', 'sed',
]);

// Commands that modify or delete the files they are given.
const MUTATORS = new Set([
  'rm', 'del', 'erase', 'rd', 'ri', 'remove-item', 'mv', 'move', 'move-item', 'mi', 'tee', 'truncate',
  'set-content', 'sc', 'add-content', 'ac', 'out-file', 'clear-content', 'clc', 'shred', 'unlink',
]);

// Commands that write a copy of their source files to a target.
const COPIERS = new Set(['cp', 'copy', 'copy-item', 'cpi']);
// Commands that rename their source (the new name stays in the source's directory).
const RENAMERS = new Set(['ren', 'rename', 'rename-item', 'rni']);

const MIGRATION_TOKEN = /\.sql$/i; // resolved and judged by migrationStatus

/** Remove text that merely mentions a command: heredoc bodies were dropped by the parser; drop -m/--body values here. */
function killRelevantText(command) {
  return String(command)
    .replace(/<<-?\s*(['"]?)([A-Za-z_]\w*)\1[^\n]*\n[\s\S]*?\n[ \t]*\2(?=\n|$)/g, ' ')
    .replace(/(?:^|\s)(?:-m|--message|--body|-b|--title|-t)(?:=|\s+)("(?:[^"\\]|\\.)*"|'[^']*')/g, ' ');
}

function killReason(command, segments) {
  const text = killRelevantText(command);
  if (/(^|[\s;&|(])taskkill(\.exe)?\b[^\n;&|]*?(^|\s)[/-]{1,2}(im|fi)\b/i.test(text)) return KILL_REASON;
  if (/(^|[\s;&|(])(pkill|killall)(\.exe)?(\s|$)/.test(text)) return KILL_REASON;
  for (let i = 0; i < segments.length; i += 1) {
    const seg = segments[i];
    const isStop = seg.name === 'stop-process' || seg.name === 'spps';
    if (!isStop && seg.name !== 'kill') continue; // `kill` is also Stop-Process in PowerShell (and kill 123 in Bash)
    const args = seg.words.slice(1);
    // -Name/-ProcessName is by image name, whatever the alias.
    if (args.some((a) => /^-(name|processname)(:|$)/i.test(a))) return KILL_REASON;
    if (!isStop && args.length > 0) continue; // Bash `kill -9 123`, `kill $pid`
    // Stop-Process <pid>, -Id/-InputObject are specific.
    if (args.some((a) => /^-(id|inputobject)$/i.test(a)) || args.some((a) => /^\d+$/.test(a))) continue;
    // A bare pipe is by PID when the producer emits process ids (OwningProcess, Id, ProcessId, Get-Process -Id).
    const prev = i > 0 ? segments[i - 1].words : [];
    const emitsPids =
      prev.some((w) => /^(owningprocess|id|processid)$/i.test(w) || /^\$_?\.(owningprocess|id|processid)$/i.test(w)) ||
      (['get-process', 'gps', 'ps'].includes(segments[i - 1]?.name) && prev.some((w) => /^-id$/i.test(w)));
    if (!emitsPids) return KILL_REASON;
  }
  return selectionKill(segments) ? KILL_REASON : null;
}

// Commands that list processes. Unless the listing names one pid, what it selects is chosen by name (or is everything).
const LISTERS = new Set(['get-process', 'gps', 'ps', 'get-ciminstance', 'gcim', 'get-wmiobject', 'gwmi', 'wmic', 'tasklist', 'pgrep', 'pidof']);
const KILLERS = new Set(['stop-process', 'spps', 'kill', 'taskkill']);
const CIM_KILLERS = new Set(['remove-ciminstance', 'rcim', 'remove-wmiobject', 'rwmi']); // on a Win32_Process, a terminate
const METHOD_KILL = /\.(?:kill|terminate)\(/i; // `(Get-Process node).Kill()`, `$_.Terminate()`
// A word after which a new command starts inside one segment: a script block, a loop, an assignment.
const STARTS_AFTER = new Set(['{', 'in', '=', 'do', 'then', 'else']);
const OWN_PID = /^\$(?:!|pid)$/i; // `kill $!` stops the job this shell started; `$PID` is the shell itself

/** Each command inside a segment's words, as `{ name, args }`: the segment's own and those after `{`, `in`, `=`, `do` or `(`. */
function commandsIn(words) {
  const cmds = [];
  let cur = null;
  words.forEach((w, i) => {
    // cmd's `for ... in ('tasklist ^| findstr node')`: that bracketed script is read as commands of its own. Only after
    // `in`, so a commit message that starts with `(` stays text.
    if (/^\(/.test(w) && /\s/.test(w) && String(words[i - 1]).toLowerCase() === 'in') {
      for (const seg of parseCommand(w)) if (!seg.group) cmds.push(...commandsIn(seg.words));
      cur = null;
      return;
    }
    if (w === '}') {
      cur = null;
      return;
    }
    if (i === 0 || /^\(/.test(w) || STARTS_AFTER.has(String(words[i - 1]).toLowerCase())) {
      cur = { name: w.replace(/^\(+/, '').toLowerCase().replace(/\.exe$/, ''), args: [] };
      cmds.push(cur);
    } else if (cur) cur.args.push(w);
  });
  return cmds;
}

/** Does this listing pick one literal pid (`Get-Process -Id 1234`, `wmic process where processid=1234`)? */
function listsOnePid({ name, args }) {
  if (['get-process', 'gps', 'ps'].includes(name)) return args.some((a) => /^-(?:id|p|-pid)$/i.test(a));
  return /\b(?:processid|handle)\s*=\s*['"]?\d+/i.test(args.join(' '));
}

/** Is this command a process listing that selects by name, a filter or nothing (all)? */
function selectsByName(cmd) {
  if (!LISTERS.has(cmd.name)) return false;
  const text = cmd.args.join(' ');
  if (cmd.name === 'wmic' && !/\bprocess\b/i.test(text)) return false; // wmic's other aliases (os, service) list no processes
  if (['get-ciminstance', 'gcim', 'get-wmiobject', 'gwmi'].includes(cmd.name) && !/win32_process\b/i.test(text)) return false;
  return !listsOnePid(cmd);
}

/** Is this command a kill whose target is not a literal pid (a variable, the pipeline, `.Kill()`, stdin)? */
function killsUnnamedPid(cmd) {
  if (cmd.args.some((a) => METHOD_KILL.test(a)) || METHOD_KILL.test(cmd.name)) return true;
  if (CIM_KILLERS.has(cmd.name)) return true;
  if (['invoke-cimmethod', 'invoke-wmimethod'].includes(cmd.name)) return cmd.args.some((a) => /^terminate$/i.test(a));
  if (['%', 'foreach-object', 'foreach'].includes(cmd.name) && cmd.args.some((a) => /^kill$/i.test(a))) return true; // `% Kill`
  if (cmd.name === 'wmic') return cmd.args.some((a) => /^(?:delete|terminate)$/i.test(a));
  if (cmd.name === 'xargs') return cmd.args.some((a) => KILLERS.has(a.toLowerCase())); // the pids come from stdin
  if (!KILLERS.has(cmd.name)) return false;
  const literal = cmd.args.some((a) => /^\d+(?:,\d+)*$/.test(a));
  return !literal || cmd.args.some((a) => /[$%]/.test(a) && !OWN_PID.test(a));
}

// Guard reason: `Get-Process node | ForEach-Object { Stop-Process -Id $_.Id }` follows the by-pid hint and still stops
// every node.exe, so a by-name listing and a kill of a non-literal pid in one command are a kill by name.
function selectionKill(segments) {
  const cmds = segments.filter((s) => !s.group).flatMap((s) => commandsIn(s.words));
  return cmds.some(selectsByName) && cmds.some(killsUnnamedPid);
}

function envReason(segments) {
  for (const seg of segments) {
    if (!READERS.has(seg.name)) continue;
    const bad = seg.words.slice(1).find((w) => {
      if (w.startsWith('-')) return false;
      // A wildcard word (`.env*`) is judged by what it can expand to; shell globs skip a leading dot.
      if (/[*?[{]/.test(w)) return globMayMatchBlockedEnv(w, { dotfiles: false });
      return isBlockedEnvPath(w);
    });
    if (bad) return ENV_REASON(bad);
  }
  return null;
}

/** Source and target operands of cp/copy/Copy-Item. Copying FROM a migration is fine; the target is judged. */
function copyOperands(words) {
  const args = words.slice(1);
  const sources = [];
  let dest = null;
  for (let i = 0; i < args.length; i += 1) {
    const w = args[i];
    let m;
    if (/^-dest[a-z]*$/i.test(w) || w === '-t' || w === '--target-directory') dest = args[(i += 1)] ?? dest;
    else if ((m = /^(?:-dest[a-z]*|--target-directory)[=:](.*)$/i.exec(w))) dest = m[1];
    else if (/^-(path|literalpath)$/i.test(w)) sources.push(args[(i += 1)]);
    else if (!w.startsWith('-')) sources.push(w);
  }
  if (dest === null && sources.length >= 2) dest = sources.pop();
  return { sources: sources.filter(Boolean), dest };
}

function copyTargetHit(words, dir, check) {
  const { sources, dest } = copyOperands(words);
  if (!dest) return null;
  if (MIGRATION_TOKEN.test(dest)) return check(dest, dir);
  // A directory target receives each source under its own file name.
  const base = dest.replace(/[\\/]+$/, '');
  for (const src of sources) {
    if (!MIGRATION_TOKEN.test(src)) continue;
    const hit = check(`${base}/${path.basename(src.replaceAll('\\', '/'))}`, dir);
    if (hit) return hit;
  }
  return null;
}

/** ren/Rename-Item: the source disappears and the new name appears next to it; judge both. */
function renameHit(words, dir, check) {
  const args = words.slice(1);
  let src = null;
  let neu = null;
  const pos = [];
  for (let i = 0; i < args.length; i += 1) {
    const w = args[i];
    if (/^-(path|literalpath)$/i.test(w)) src = args[(i += 1)] ?? src;
    else if (/^-newname$/i.test(w)) neu = args[(i += 1)] ?? neu;
    else if (!w.startsWith('-')) pos.push(w);
  }
  src ??= pos.shift() ?? null;
  neu ??= pos.shift() ?? null;
  if (src && MIGRATION_TOKEN.test(src)) {
    const hit = check(src, dir);
    if (hit) return hit;
  }
  if (src && neu && MIGRATION_TOKEN.test(neu)) return check(path.join(path.dirname(absPath(src, dir)), neu), dir);
  return null;
}

function migrationReason(segments, cwd) {
  const check = (token, dir) => {
    const m = migrationStatus(absPath(token, dir));
    if (m.isMigration && m.applied) return appliedMigrationReason(m.rel, m.ref, m.unresolved);
    if (m.isMigration && m.applied === null) warn(`cannot tell whether ${m.rel} is applied (no origin/main or main); allowing.`);
    return null;
  };
  for (const seg of segments) {
    const dir = seg.dir ?? cwd;
    for (const r of seg.redirects) {
      if (r.op !== '<' && MIGRATION_TOKEN.test(r.target)) {
        const hit = check(r.target, dir);
        if (hit) return hit;
      }
    }
    if (COPIERS.has(seg.name)) {
      const hit = copyTargetHit(seg.words, dir, check);
      if (hit) return hit;
      continue;
    }
    if (RENAMERS.has(seg.name)) {
      const hit = renameHit(seg.words, dir, check);
      if (hit) return hit;
      continue;
    }
    const inPlace =
      (seg.name === 'sed' && seg.words.some((w) => /^(-[a-zA-Z]*i[a-zA-Z]*|--in-place(=.*)?)$/.test(w))) ||
      (seg.name === 'perl' && seg.words.some((w) => /^-[a-zA-Z]*i[a-zA-Z.]*$/.test(w)));
    const gitMutation = seg.git && ['rm', 'mv'].includes(seg.git.sub);
    if (!(MUTATORS.has(seg.name) || inPlace || gitMutation)) continue;
    for (const w of seg.words.slice(1)) {
      if (!MIGRATION_TOKEN.test(w)) continue;
      const hit = check(w, seg.git ? seg.git.dir : dir);
      if (hit) return hit;
    }
  }
  return null;
}

runPre((input) => {
  const command = input.tool_input?.command;
  if (!command || typeof command !== 'string') return undefined;
  const segments = analyze(command, input.cwd);
  // Guard reason: `powershell -Command "Stop-Process -Name node"` stops every node.exe just as the plain one does.
  const wrappedKill = shellScripts(command, input.cwd).map((s) => killReason(s.command, analyze(s.command, s.cwd))).find(Boolean);
  return wrappedKill ?? envReason(segments) ?? migrationReason(segments, input.cwd ?? process.cwd());
});

