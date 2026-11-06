import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { main } from '../../../packages/branch-setup/src/cli.js';
import { LANDMARK, type SetupSpec } from '../../../packages/branch-setup/src/spec.js';
import { DATABASE_URL, owner } from './support/db.js';
import { IMPORT_URL } from './support/imports.js';

/** LANDMARK with fresh ids, so a local `apply` of the real ids cannot turn the expected `create` lines into `keep`. */
const freshSpec = (): SetupSpec => ({ ...LANDMARK, orgId: randomUUID(), branchId: randomUUID() });

async function run(argv: string[], env: Record<string, string | undefined>, spec?: SetupSpec) {
  const lines: string[] = [];
  const code = await main(argv, env, (line) => lines.push(line), spec);
  return { code, lines };
}

const PLAN = ['plan', '--manager-name', 'בדיקה'];

describe('branch-setup command', () => {
  it('plans against the local database without showing the phone', async () => {
    const spec = freshSpec();
    const { code, lines } = await run(PLAN, { SETUP_DATABASE_URL: DATABASE_URL, SETUP_MANAGER_PHONE: '972501234567' }, spec);
    expect(code).toBe(0);
    expect(lines.some((l) => l.startsWith('create '))).toBe(true);
    expect(lines).toContain('Dry run: nothing written. Run again with apply to write.');
    expect(lines.filter((l) => l.includes('501234567'))).toEqual([]);
    const rows = await owner`select 1 from app.organizations where id = ${spec.orgId}`;
    expect(rows).toHaveLength(0);
  });

  it('refuses a non-local database without --confirm, before connecting', async () => {
    const { code, lines } = await run(PLAN, {
      SETUP_DATABASE_URL: 'postgresql://postgres@db.invalid:5432/postgres',
      SETUP_MANAGER_PHONE: '972501234567',
    });
    expect(code).toBe(2);
    expect(lines).toEqual(['Refused: add --confirm 58f26f81 for a non-local database.']);
  });

  it('refuses a value that is not a phone number', async () => {
    const { code, lines } = await run(PLAN, { SETUP_DATABASE_URL: DATABASE_URL, SETUP_MANAGER_PHONE: 'abc' }, freshSpec());
    expect(code).toBe(2);
    expect(lines).toEqual(['Refused: SETUP_MANAGER_PHONE is not a phone number.']);
  });

  it('refuses a login that is not the database owner', async () => {
    const { code, lines } = await run(PLAN, { SETUP_DATABASE_URL: IMPORT_URL, SETUP_MANAGER_PHONE: '972501234567' }, freshSpec());
    expect(code).toBe(2);
    expect(lines).toEqual(['Refused: run as the database owner (postgres).']);
  });

  it('puts SETUP_DATABASE_PASSWORD into the URL intact, whatever characters it has', async () => {
    // A generated password with URL-special characters, including '%': if it reached the server altered, the login
    // would fail (exit 1). Reaching the owner check (exit 2) proves the password arrived intact.
    const password = 'p@ss%41:/#?w0rd';
    await owner.unsafe('drop role if exists branch_setup_pw_probe');
    await owner.unsafe(`create role branch_setup_pw_probe login password '${password}'`);
    try {
      const url = new URL(DATABASE_URL);
      url.username = 'branch_setup_pw_probe';
      url.password = '';
      const { code, lines } = await run(
        PLAN,
        { SETUP_DATABASE_URL: url.toString(), SETUP_DATABASE_PASSWORD: password, SETUP_MANAGER_PHONE: '972501234567' },
        freshSpec(),
      );
      expect(lines).toEqual(['Refused: run as the database owner (postgres).']);
      expect(code).toBe(2);
    } finally {
      await owner.unsafe('drop role if exists branch_setup_pw_probe');
    }
  });

  it('prints the usage for an unknown command', async () => {
    const { code, lines } = await run(['seed'], { SETUP_DATABASE_URL: DATABASE_URL, SETUP_MANAGER_PHONE: '972501234567' });
    expect(code).toBe(2);
    expect(lines[0]).toMatch(/^Usage: pnpm branch-setup plan\|apply/);
  });
});
