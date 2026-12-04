// PreToolUse (Edit|Write|NotebookEdit), agent-only: keep a roster agent inside its area (agent-areas.mjs).
// Usage: node agent-scope.mjs <android|windows|api|database|setup-writer|docs-writer|scout>
// What it promises to catch: CLAUDE.md (The guards' promise). Known limits, not judged here:
// - a shell write (a redirect, `cp`, `sed -i`, a script): this hook sees file tools only; git-guard refuses a writer's
//   commit that would record a file outside its area (areaProblem), and guard-bash refuses only its own cases (an
//   applied migration, a dangerous recursive delete);
// - a file under the OS temp folder outside any repo: it passes wherever it is, another agent's scratch folder included;
// - a session without an area: only the roster files that register it (the six writers and scout) run it.
import { runPre } from './lib.mjs';
import { scopeVerdict } from './agent-areas.mjs';

const area = process.argv[2];

runPre((input) => {
  const ti = input.tool_input ?? {};
  const file = ti.file_path ?? ti.notebook_path;
  if (!file) return undefined;
  return scopeVerdict(area, file, input.cwd);
}, { failClosed: true });
