// PreToolUse (Edit|Write|NotebookEdit), agent-only: keep a domain agent inside its folders.
// Usage: node agent-scope.mjs <android|desktop|backend>
import { runPre } from './lib.mjs';
import { scopeVerdict } from './agent-areas.mjs';

const area = process.argv[2];

runPre((input) => {
  const ti = input.tool_input ?? {};
  const file = ti.file_path ?? ti.notebook_path;
  if (!file) return undefined;
  return scopeVerdict(area, file, input.cwd);
}, { failClosed: true });
