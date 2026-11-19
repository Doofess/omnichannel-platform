import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { owner } from '../../../../tests/integration/db/support/db.js';
import { Temporal } from 'temporal-polyfill';
import { landmarkExists, localSeedMain, parseSeedArgs } from '../../src/local-seed/cli.js';
import { buildRoster, LOCAL_PHONES } from '../../src/local-seed/roster.js';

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

describe('--members', () => {
  it('--members 2000 builds 2000 members with unique phones and client numbers', () => {
    const parsed = parseSeedArgs(['--members', '2000']);
    expect(parsed).toEqual({ memberCount: 2000 });
    const roster = buildRoster({
      today: Temporal.PlainDate.from('2026-11-19'),
      phones: LOCAL_PHONES,
      ...parsed,
    });
    expect(roster.members).toHaveLength(2000);
    expect(new Set(roster.members.map((m) => m.phone)).size).toBe(2000);
    expect(new Set(roster.members.map((m) => m.clientNumber)).size).toBe(2000);
    const staffPhones = new Set(roster.staff.map((s) => s.phone));
    expect(roster.members.some((m) => staffPhones.has(m.phone))).toBe(false);
  });

  it('no argument keeps the default and 1 to 5000 are accepted', () => {
    expect(parseSeedArgs([])).toEqual({});
    expect(parseSeedArgs(['--members', '1'])).toEqual({ memberCount: 1 });
    expect(parseSeedArgs(['--members', '5000'])).toEqual({ memberCount: 5000 });
  });

  it('--members 0 and --members 5001 print usage and return 2', async () => {
    for (const n of ['0', '5001']) {
      const lines: string[] = [];
      expect(await localSeedMain((l) => lines.push(l), {}, ['--members', n])).toBe(2);
      expect(lines.join('\n')).toContain('Usage');
    }
  });

  it('an unknown argument prints usage and returns 2', async () => {
    const lines: string[] = [];
    expect(await localSeedMain((l) => lines.push(l), {}, ['--bogus'])).toBe(2);
    expect(lines.join('\n')).toContain('Usage');
    expect(parseSeedArgs(['--members'])).toBeNull();
    expect(parseSeedArgs(['--members', '12x'])).toBeNull();
  });
});
