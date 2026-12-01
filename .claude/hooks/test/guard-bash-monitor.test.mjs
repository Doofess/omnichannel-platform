import assert from 'node:assert/strict';
import { after, describe, it } from 'node:test';
import { cleanup, decisionOf, git, hook, makeRepo, reasonOf, run } from './_helpers.mjs';

after(cleanup);

// The Monitor tool runs its command in Bash, and settings.json wires the shell guard on it (spec #251, Guards).
const SCRIPT = hook('guard-bash.mjs');
const APPLIED = 'supabase/migrations/20261019000100_foundation.sql';

let shared;
function repo() {
  if (!shared) {
    shared = makeRepo({ [APPLIED]: 'create table a();\n' });
    git(shared, 'checkout', '-q', '-b', 'feature');
  }
  return shared;
}
const send = (tool_name, command) => run(SCRIPT, { tool_name, tool_input: { command }, cwd: repo() });

describe('guard-bash on Monitor refuses what it refuses on Bash', () => {
  const cases = [
    ['a kill by image name', 'taskkill /IM node.exe /F', /stop the specific PID/i],
    ['a read of a secret .env file', 'tail -f apps/api/.env.local', /\.env/],
    ['a shell edit of an applied migration', `rm ${APPLIED}`, /migration/i],
  ];
  for (const [what, command, why] of cases) {
    it(`refuses ${what}`, () => {
      for (const tool of ['Bash', 'Monitor']) {
        const r = send(tool, command);
        assert.equal(decisionOf(r), 'deny', `${tool}: ${command}`);
        assert.match(reasonOf(r), why, `${tool}: ${command}`);
      }
    });
  }

  it('lets an ordinary watch through', () => {
    const r = send('Monitor', 'tail -f apps/api/dev.log');
    assert.equal(decisionOf(r), null);
  });
});
