// PreToolUse (Edit|Write|NotebookEdit), agent-only: keep a roster agent inside its area (agent-areas.mjs).
// Usage: node agent-scope.mjs <android|windows|api|database|setup-writer|docs-writer|scout>
// What it promises to catch, and what it doesn't: CLAUDE.md (The guards' promise).
import { runPre } from './lib.mjs';
import { scopeVerdict } from './agent-areas.mjs';

const area = process.argv[2];

runPre((input) => {
  const ti = input.tool_input ?? {};
  const file = ti.file_path ?? ti.notebook_path;
  if (!file) return undefined;
  return scopeVerdict(area, file, input.cwd);
}, { failClosed: true });
