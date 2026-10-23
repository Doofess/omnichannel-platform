// PreToolUse (Bash|PowerShell): block kills by process name, reads of secret .env files
// and shell edits of applied migrations.
import { ENV_REASON, absPath, analyze, appliedMigrationReason, isBlockedEnvPath, migrationStatus, runPre, warn } from './lib.mjs';

const KILL_REASON =
  'Killing processes by image name also stops other sessions, dev servers and tools. ' +
  'Find the PID you started (`Get-Process`, `netstat -ano | findstr :<port>`) and stop the specific PID: ' +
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
  for (const seg of segments) {
    if (seg.name !== 'stop-process' && seg.name !== 'spps') continue;
    // Stop-Process <pid>, -Id/-InputObject are specific; -Name or a bare pipe is by image name.
    const args = seg.words.slice(1);
    const specific = args.some((a) => /^-(id|inputobject)$/i.test(a)) || args.some((a) => /^\d+$/.test(a));
    if (!specific) return KILL_REASON;
  }
  return null;
}

function envReason(segments) {
  for (const seg of segments) {
    if (!READERS.has(seg.name)) continue;
    const bad = seg.words.slice(1).find((w) => !w.startsWith('-') && isBlockedEnvPath(w));
    if (bad) return ENV_REASON(bad);
  }
  return null;
}

function migrationReason(segments, cwd) {
  const check = (token, dir) => {
    const m = migrationStatus(absPath(token, dir));
    if (m.isMigration && m.applied) return appliedMigrationReason(m.rel, m.ref);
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
  return killReason(command, segments) ?? envReason(segments) ?? migrationReason(segments, input.cwd ?? process.cwd());
});

