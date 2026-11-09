import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { owner } from '../../../../tests/integration/db/support/db.js';
import { landmarkExists, localSeedMain } from '../../src/local-seed/cli.js';

describe('refusals', () => {
  it('refuses with a db:start hint when the stack is not running', async () => {
    const lines: string[] = [];
    const code = await localSeedMain((l) => lines.push(l), {
      ownerUrl: 'postgresql://postgres:postgres@127.0.0.1:1/postgres',
    });
    expect(code).toBe(2);
    expect(lines.join('\n')).toContain('db:start');
  });

  it('landmarkExists is false for an unknown branch id', async () => {
    expect(await landmarkExists(owner, randomUUID())).toBe(false);
  });

  it('any argument prints usage and returns 2', async () => {
    const lines: string[] = [];
    expect(await localSeedMain((l) => lines.push(l), {}, ['--url', 'x'])).toBe(2);
    expect(lines.join('\n')).toContain('Usage');
  });
});
