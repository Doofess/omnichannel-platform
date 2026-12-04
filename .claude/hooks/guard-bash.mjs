// PreToolUse (Bash|PowerShell|Monitor): block kills by process name, recursive deletes of dangerous targets
// (recursive-delete.mjs), reads of secret .env files and shell edits of applied migrations.
// What it promises to catch: CLAUDE.md (The guards' promise). Known limits, not judged here (recursive-delete.mjs
// names its own):
// - a .env read by anything but the readers it lists (READERS: cat, Get-Content, grep, rg, sed, ...): an input
//   redirect (`sort < .env`), a copy (`cp .env x`) or interpreter code (`node -e`, `[IO.File]::ReadAllText`);
// - an applied migration written by anything but an output redirect, the commands it lists (MUTATORS, COPIERS,
//   RENAMERS, `sed -i`, `perl -i`, `git rm`, `git mv`): interpreter code that writes it passes; with neither origin/main
//   nor main to tell, it allows with a warning;
// - a kill by name inside interpreter code (`node -e`, `python -c`) or a script file (`bash x.sh`, `pwsh -File x.ps1`),
//   and in a script fed to a shell on stdin more than two levels deep (fedScripts).
import path from 'node:path';
import { ENV_REASON, absPath, analyze, appliedMigrationReason, commandName, commandsIn, globMayMatchBlockedEnv, isBlockedEnvPath, migrationStatus, replaceHeredocs, runPre, shellScripts, warn } from './lib.mjs';
import { deleteReason, mayDelete } from './recursive-delete.mjs';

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
  // Guard reason (#302): a heredoc's body is text, but the rest of its opener's line runs (`cat <<'EOF' && pkill node`),
  // so replaceHeredocs keeps that rest for the kill patterns below.
  return replaceHeredocs(command, () => ' ')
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
// Guard reason (PR #290 review, item 4): a pid the shell names for itself, by the kill command it is given to: Bash's
// `kill $!` stops the job this shell started, and PowerShell's `Stop-Process -Id $PID` the shell itself. Bash's `$PID`
// and `$pid` are any variable (its own pid is `$$`), so `kill $PID` is judged as one.
const ownPid = (cmd, a) => (cmd.name === 'kill' ? a === '$!' : ['stop-process', 'spps'].includes(cmd.name) && /^\$pid$/i.test(a));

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
  // Guard reason (PR #290 review, item 4): the shell's own job or itself is named as surely as a literal pid, so
  // `kill $!` beside a `ps` passes; any other variable may hold pids a by-name listing chose.
  const named = cmd.args.some((a) => /^\d+(?:,\d+)*$/.test(a) || ownPid(cmd, a));
  // Guard reason (PR #290 review round 2, item 2): a backtick word is a command's output, as `$(...)` is, so `kill 1234
  // `pgrep node`` kills unnamed pids too.
  return !named || cmd.args.some((a) => /[$%`]/.test(a) && !ownPid(cmd, a));
}

// Guard reason (PR #290 review round 2, item 2): `kill $(pgrep node)` and `kill `pgrep node`` hand the kill what a
// by-name listing selects, as a pipe does, so a word opening `$(` or a backtick also opens a command for the listing check.
const SUBSTITUTION = /^(?:\$\(|`)/;

// Guard reason: `Get-Process node | ForEach-Object { Stop-Process -Id $_.Id }` follows the by-pid hint and still stops
// every node.exe, so a by-name listing and a kill of a non-literal pid in one command are a kill by name.
function selectionKill(segments) {
  const plain = segments.filter((s) => !s.group);
  const cmds = plain.flatMap((s) => commandsIn(s.words));
  // The kill keeps the substitution word among its arguments (`kill 1234 $(pgrep node)`), so only listings are read here.
  const opened = plain.flatMap((s) => commandsIn(s.words.map((w) => w.replace(SUBSTITUTION, '('))));
  return opened.some(selectsByName) && cmds.some(killsUnnamedPid);
}

// Guard reason (#286): a search tool's pattern is text to find, so `rg -n "\.env" scripts` reads no secret; only the
// words it reads as files are judged. Only options known to take a value are listed: a switch listed here would hand
// the pattern slot to the next word, so a file operand such as `.env` would go unjudged.
const GREP_SHORT_VALUED = 'ABCDdefm';
const GREP_LONG_VALUED = /^--(?:regexp|file|max-count|after-context|before-context|context|devices|directories|label|include|exclude|exclude-from|exclude-dir|binary-files|group-separator)$/;
const RG_SHORT_VALUED = 'ABCdEefgjMmrTt';
const RG_LONG_VALUED = /^--(?:regexp|file|glob|iglob|type|type-not|type-add|type-clear|replace|max-count|max-depth|context|after-context|before-context|sort|sortr|colors|color|encoding|engine|pre|pre-glob|threads|max-filesize|max-columns|path-separator|ignore-file|context-separator)$/;
// The option values a grep-like tool reads as a file (a pattern file) or as a filter on the files it reads.
const GREP_FILE_SHORT = 'fg';
const GREP_FILE_LONG = /^--(?:file|glob|iglob|include)$/;

/** The words grep, egrep, fgrep or rg reads as files or file globs: its operands but the pattern, and -f/-g/--include values. */
function grepFileWords(name, args) {
  const shortValued = name === 'rg' ? RG_SHORT_VALUED : GREP_SHORT_VALUED;
  const longValued = name === 'rg' ? RG_LONG_VALUED : GREP_LONG_VALUED;
  const files = [];
  const operands = [];
  let patternGiven = false;
  let endOfOptions = false;
  for (let k = 0; k < args.length; k += 1) {
    const a = args[k];
    if (endOfOptions || !/^-./.test(a)) operands.push(a);
    else if (a === '--') endOfOptions = true;
    else if (a.startsWith('--')) {
      const eq = a.indexOf('=');
      const opt = eq === -1 ? a : a.slice(0, eq);
      const value = eq === -1 ? (longValued.test(opt) ? args[(k += 1)] : undefined) : a.slice(eq + 1);
      if (opt === '--regexp' || opt === '--file') patternGiven = true;
      if (GREP_FILE_LONG.test(opt)) files.push(value);
    } else {
      // A cluster of short options (`-rn`, `-A2`, `-ne KEY`): the first valued letter takes the rest, or the next word.
      for (let j = 1; j < a.length; j += 1) {
        if (!shortValued.includes(a[j])) continue;
        const value = j + 1 < a.length ? a.slice(j + 1) : args[(k += 1)];
        if (a[j] === 'e' || a[j] === 'f') patternGiven = true;
        if (GREP_FILE_SHORT.includes(a[j])) files.push(value);
        break;
      }
    }
  }
  return [...files, ...(patternGiven ? operands : operands.slice(1))].filter((w) => w !== undefined);
}

/** The words findstr reads as files: its operands but the search strings (unless /c: or /g: gives them), and /g:, /f: files. */
function findstrFileWords(args) {
  const files = [];
  const operands = [];
  let patternGiven = false;
  for (const a of args) {
    const m = /^[/-]{1,2}(?:([cgfda]):(.*)|[a-z]+)$/i.exec(a);
    if (!m) operands.push(a);
    else if (m[1]) {
      const letter = m[1].toLowerCase();
      if (letter === 'c' || letter === 'g') patternGiven = true;
      if (letter === 'g' || letter === 'f') files.push(m[2]);
    }
  }
  return [...files, ...(patternGiven ? operands : operands.slice(1))];
}

const SLS_PARAMS = ['pattern', 'path', 'literalpath', 'pspath', 'lp', 'inputobject', 'encoding', 'context', 'include', 'exclude', 'culture',
  'simplematch', 'casesensitive', 'allmatches', 'notmatch', 'quiet', 'list', 'noemphasis', 'raw'];
const SLS_VALUED = new Set(['pattern', 'path', 'literalpath', 'pspath', 'lp', 'inputobject', 'encoding', 'context', 'include', 'exclude', 'culture']);
const SLS_FILES = new Set(['path', 'literalpath', 'pspath', 'lp', 'include']);
/** A Select-String parameter's full name from what was typed (a name, an alias or an unambiguous prefix), else null. */
function slsParam(typed) {
  const t = typed.toLowerCase();
  if (SLS_PARAMS.includes(t)) return t;
  const hits = SLS_PARAMS.filter((p) => p.startsWith(t));
  return hits.length === 1 ? hits[0] : null;
}

/** The words Select-String reads as files: -Path, -LiteralPath and -Include values, and the operands after the pattern. */
function selectStringFileWords(args) {
  const files = [];
  const operands = [];
  let patternGiven = false;
  for (let k = 0; k < args.length; k += 1) {
    const m = /^-([a-z]+)(?::(.*))?$/i.exec(args[k]);
    const param = m ? slsParam(m[1]) : null;
    if (!m) operands.push(args[k]);
    else if (param && SLS_VALUED.has(param)) {
      const value = m[2] ?? args[(k += 1)];
      if (param === 'pattern') patternGiven = true;
      if (SLS_FILES.has(param)) files.push(value);
    }
  }
  // Positionally, the first operand is the pattern unless -Pattern named it; the rest are paths.
  return [...files, ...(patternGiven ? operands : operands.slice(1))].filter((w) => w !== undefined);
}

/** The words a reader reads as files or file globs. */
function readWords(seg) {
  const args = seg.words.slice(1);
  if (['grep', 'egrep', 'fgrep', 'rg'].includes(seg.name)) return grepFileWords(seg.name, args);
  if (seg.name === 'findstr') return findstrFileWords(args);
  if (seg.name === 'select-string' || seg.name === 'sls') return selectStringFileWords(args);
  return args;
}

function envReason(segments) {
  for (const seg of segments) {
    if (!READERS.has(seg.name)) continue;
    // Guard reason (#286): PowerShell's `Get-Content (Join-Path $PWD '.env')` keeps the brackets and quotes on the word.
    const bad = readWords(seg).map((word) => word.replace(/^[('"]+|[)'"]+$/g, '')).find((w) => {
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
    // Guard reason (#286): GNU sed's `-i<suffix>` (`-i.bak`) takes the rest of the word as the backup suffix and still edits in place.
    const inPlace =
      (seg.name === 'sed' && seg.words.some((w) => /^(-[a-zA-Z]*i.*|--in-place(=.*)?)$/.test(w))) ||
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

// The shells and interpreters that run a script fed to them on stdin.
const STDIN_RUNNERS = new Set(['bash', 'sh', 'zsh', 'dash', 'ksh', 'pwsh', 'powershell', 'pwsh-preview', 'cmd', 'node', 'python', 'python3', 'py', 'perl']);

// Guard reason (#279 fix pass, item 5): `bash <<'EOF'` runs its heredoc's body, so a kill by name there stops every
// node.exe as a plain one does; the body is judged as a script whenever a word of its command names a shell or an
// interpreter (`timeout 30 bash <<EOF`), and stays text for any other command (`git commit -F - <<EOF`).
function fedScripts(command, cwd, depth = 0) {
  const out = [];
  for (const s of shellScripts(command, cwd)) {
    out.push(s);
    if (depth >= 2) continue;
    for (const seg of analyze(s.command, s.cwd)) {
      if (!seg.words.some((w) => STDIN_RUNNERS.has(commandName(w)))) continue;
      for (const r of seg.redirects) if (r.body !== undefined) out.push(...fedScripts(r.body, seg.dir ?? s.cwd, depth + 1));
    }
  }
  return out;
}

runPre((input) => {
  const command = input.tool_input?.command;
  if (!command || typeof command !== 'string') return undefined;
  const segments = analyze(command, input.cwd);
  // Guard reason: `powershell -Command "Stop-Process -Name node"` stops every node.exe just as the plain one does.
  const wrappedKill = fedScripts(command, input.cwd).map((s) => killReason(s.command, analyze(s.command, s.cwd))).find(Boolean);
  return wrappedKill ?? (mayDelete(command, input.cwd) ? deleteReason(command, input.cwd) : null) ?? envReason(segments) ?? migrationReason(segments, input.cwd ?? process.cwd());
  // Guard reason (owner, 2026-12-04): a payload this guard cannot read, or a crash while judging one, refuses the call.
}, { failClosed: true });

