// PreToolUse (Read|Edit|Write|NotebookEdit|Grep): protect applied migrations and secret .env files.
// What it promises to catch: CLAUDE.md (The guards' promise). Known limits, not judged here:
// - a .env file under another name: it judges the name it is given, so a link or copy of one is read freely;
// - a Grep over a folder with no glob, or with only a `type`: whether it reads a .env there is up to the Grep tool's
//   own ignore rules (the test "allows Grep without a glob or with a plain directory");
// - a migration applied from a branch that hasn't reached main: "applied" means on origin/main, else local main, and
//   with neither it allows the edit with a warning;
// - a shell edit of a migration or read of a .env: guard-bash.mjs judges those.
import fs from 'node:fs';
import { ENV_REASON, absPath, appliedMigrationReason, globMayMatchBlockedEnv, isBlockedEnvPath, migrationStatus, runPre, warn } from './lib.mjs';

const isFile = (p) => {
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
};

runPre((input) => {
  const ti = input.tool_input ?? {};
  const tool = input.tool_name;

  if (tool === 'Grep') {
    // Grep prints matching lines, so it reads secret files like Read does: by path, or by a glob over a directory.
    if (ti.path) {
      const abs = absPath(ti.path, input.cwd);
      if (isBlockedEnvPath(abs)) return ENV_REASON(ti.path);
      if (isFile(abs)) return undefined; // an explicit file ignores the glob
    }
    if (ti.glob && globMayMatchBlockedEnv(ti.glob)) return ENV_REASON(`Grep glob "${ti.glob}" (it can select .env files)`);
    return undefined;
  }

  const file = ti.file_path ?? ti.notebook_path;
  if (!file) return undefined;
  const abs = absPath(file, input.cwd);

  // Read shows the contents; Edit echoes the surrounding lines back in its result.
  if ((tool === 'Read' || tool === 'Edit') && isBlockedEnvPath(abs)) return ENV_REASON(file);

  if (tool !== 'Read') {
    const m = migrationStatus(abs);
    if (m.isMigration && m.applied) return appliedMigrationReason(m.rel, m.ref, m.unresolved);
    if (m.isMigration && m.applied === null) {
      warn(`neither origin/main nor main exists in ${m.repo}; cannot tell whether ${m.rel} is applied, allowing the edit.`);
    }
  }
  return undefined;
  // Guard reason (owner, 2026-12-04): a payload this guard cannot read, or a crash while judging one, refuses the call.
}, { failClosed: true });
