// Fails when packages/api-contract/openapi.json is not what the generator produces now (used by the Android gate).
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const committed = join(root, 'packages/api-contract/openapi.json');
const dir = mkdtempSync(join(tmpdir(), 'openapi-'));
const fresh = join(dir, 'openapi.json');
try {
  const run = spawnSync('npx', ['tsx', 'scripts/openapi/generate.ts', fresh], { cwd: root, stdio: 'inherit', shell: true });
  if (run.status !== 0) process.exit(run.status ?? 1);
  const norm = (f) => readFileSync(f, 'utf8').replace(/\r\n/g, '\n');
  if (norm(committed) !== norm(fresh)) {
    console.error('openapi.json is stale: run `pnpm openapi:generate` and commit the result.');
    process.exit(1);
  }
  console.log('openapi.json is current.');
} finally {
  rmSync(dir, { recursive: true, force: true });
}
