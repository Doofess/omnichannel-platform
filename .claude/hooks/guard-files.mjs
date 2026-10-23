// PreToolUse (Read|Edit|Write|NotebookEdit): protect applied migrations and secret .env files.
import { ENV_REASON, absPath, appliedMigrationReason, isBlockedEnvPath, migrationStatus, runPre, warn } from './lib.mjs';

runPre((input) => {
  const ti = input.tool_input ?? {};
  const file = ti.file_path ?? ti.notebook_path;
  if (!file) return undefined;
  const tool = input.tool_name;
  const abs = absPath(file, input.cwd);

  // Read shows the contents; Edit echoes the surrounding lines back in its result.
  if ((tool === 'Read' || tool === 'Edit') && isBlockedEnvPath(abs)) return ENV_REASON(file);

  if (tool !== 'Read') {
    const m = migrationStatus(abs);
    if (m.isMigration && m.applied) return appliedMigrationReason(m.rel, m.ref);
    if (m.isMigration && m.applied === null) {
      warn(`neither origin/main nor main exists in ${m.repo}; cannot tell whether ${m.rel} is applied, allowing the edit.`);
    }
  }
  return undefined;
});
