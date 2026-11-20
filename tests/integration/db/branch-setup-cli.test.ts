import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { main } from '../../../packages/branch-setup/src/cli.js';
import { runSetup } from '../../../packages/branch-setup/src/setup.js';
import { LANDMARK, STAGING, type SetupSpec } from '../../../packages/branch-setup/src/spec.js';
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
const OPERATOR = randomUUID();
const ENV = { SETUP_DATABASE_URL: DATABASE_URL, SETUP_MANAGER_PHONE: '972501234567', SETUP_OPERATOR_ID: OPERATOR };

/** The line printed before connecting: where the run goes and as whom (neither is secret). */
function target(user: string): string {
  const u = new URL(DATABASE_URL);
  return `Target: ${u.hostname}:${u.port || '5432'}/${u.pathname.slice(1) || 'postgres'} as ${user}`;
}

const PROFILE = 'Profile: pilot branch';

describe('branch-setup command', () => {
  it('uses the real pilot details on a local database when no spec is passed', async () => {
    const { code, lines } = await run(PLAN, ENV);
    expect(code).toBe(0);
    expect(lines[0]).toBe(target(new URL(DATABASE_URL).username));
    expect(lines[1]).toBe(PROFILE);
    expect(lines.some((l) => /^(create|keep|differs) branch Gold's Gym Landmark \(/.test(l))).toBe(true);
    expect(lines.some((l) => l.includes('Example'))).toBe(false);
  });

  it('prints the staging profile and no old value for a made-up spec', async () => {
    const real = freshSpec();
    await runSetup(owner, real, { phone: '+972501234567', name: 'שם ישן' }, { apply: true, operatorId: OPERATOR });
    const madeUp: SetupSpec = { ...STAGING, orgId: real.orgId, branchId: real.branchId };

    const { code, lines } = await run(PLAN, ENV, madeUp);

    expect(code).toBe(0);
    expect(lines[0]).toBe(target(new URL(DATABASE_URL).username));
    expect(lines[1]).toBe('Profile: staging (made-up details, D448)');
    expect(lines.some((l) => l.startsWith('differs ') && l.includes('differ (values not shown)'))).toBe(true);
    const printed = lines.join(' | ');
    for (const old of [real.orgName, real.nameHe, real.nameEn, real.whatsapp, real.addressHe, real.addressEn, 'שם ישן']) {
      expect(printed).not.toContain(old);
    }
  });

  it.each([
    ['user', 'postgresql://%zz@127.0.0.1:1/postgres'],
    ['database', 'postgresql://postgres@127.0.0.1:1/%zz'],
  ])('refuses a malformed percent-encoding in the %s as not a database URL, before connecting', async (_label, url) => {
    const { code, lines } = await run(PLAN, { ...ENV, SETUP_DATABASE_URL: url }, freshSpec());
    expect(code).toBe(2);
    expect(lines).toEqual(['Refused: SETUP_DATABASE_URL is not a database URL.']);
  });

  it('shows the code of a database error, not its message, for a made-up spec', async () => {
    // The WhatsApp number must be E.164: the check constraint rejects this branch insert, and its message would name the value.
    const madeUp: SetupSpec = { ...STAGING, orgId: randomUUID(), branchId: randomUUID(), whatsapp: 'not-a-phone-number' };
    const { code, lines } = await run(PLAN, ENV, madeUp);
    expect(code).toBe(1);
    expect(lines.at(-1)).toMatch(/^Failed: [0-9A-Z]{5} [(]database error, message not shown[)][.] Nothing was written[.]$/);
    expect(lines.join(' | ')).not.toContain('not-a-phone-number');
  });

  it.each([
    ['a user key', 'postgresql://postgres@127.0.0.1:1/postgres?user=other'],
    ['a database key', 'postgresql://postgres@127.0.0.1:1/postgres?database=other'],
    ['sslmode with another key', 'postgresql://postgres@127.0.0.1:1/postgres?sslmode=require&options=x'],
  ])('refuses %s in the query, before anything else', async (_label, url) => {
    const { code, lines } = await run(PLAN, { ...ENV, SETUP_DATABASE_URL: url }, freshSpec());
    expect(code).toBe(2);
    expect(lines).toEqual(['Refused: SETUP_DATABASE_URL may carry only sslmode after the "?".']);
  });

  it('refuses an unrecognised remote database without --profile pilot, before the confirm check', async () => {
    const { code, lines } = await run(PLAN, { ...ENV, SETUP_DATABASE_URL: 'postgresql://postgres@db.abcdefghijklmnopqrst.supabase.co:5432/postgres' });
    expect(code).toBe(2);
    expect(lines).toEqual([
      'Refused: this database is not recognised as staging. Add --profile pilot to write the real pilot details, or correct SETUP_DATABASE_URL.',
    ]);
  });

  it('refuses --profile pilot on the staging project', async () => {
    const { code, lines } = await run([...PLAN, '--profile', 'pilot'], {
      ...ENV,
      SETUP_DATABASE_URL: 'postgresql://postgres.gjfthqplmcusedzpkcka@aws-1-eu-central-1.pooler.supabase.com:5432/postgres',
    });
    expect(code).toBe(2);
    expect(lines).toEqual(['Refused: staging takes the made-up details (D448). Remove --profile pilot.']);
  });

  it('with --profile pilot an unrecognised remote database goes on to the confirm check, with the real details', async () => {
    const { code, lines } = await run([...PLAN, '--profile', 'pilot'], { ...ENV, SETUP_DATABASE_URL: 'postgresql://postgres@db.abcdefghijklmnopqrst.supabase.co:5432/postgres' });
    expect(code).toBe(2);
    expect(lines).toEqual(['Refused: add --confirm 58f26f81 for a non-local database.']);
  });

  it('the flag changes nothing on the local database', async () => {
    const { code, lines } = await run([...PLAN, '--profile', 'pilot'], ENV);
    expect(code).toBe(0);
    expect(lines[1]).toBe(PROFILE);
  });

  it('plans against the local database without showing the phone', async () => {
    const spec = freshSpec();
    const { code, lines } = await run(PLAN, ENV, spec);
    expect(code).toBe(0);
    expect(lines[0]).toBe(target(new URL(DATABASE_URL).username));
    expect(lines.some((l) => l.startsWith('create '))).toBe(true);
    expect(lines).toContain('Dry run: nothing written. Run again with apply to write.');
    expect(lines.filter((l) => l.includes('501234567'))).toEqual([]);
    const rows = await owner`select 1 from app.organizations where id = ${spec.orgId}`;
    expect(rows).toHaveLength(0);
  });

  it('refuses a non-local database without --confirm, before connecting', async () => {
    const { code, lines } = await run([...PLAN, '--profile', 'pilot'], { ...ENV, SETUP_DATABASE_URL: 'postgresql://postgres@db.invalid:5432/postgres' });
    expect(code).toBe(2);
    expect(lines).toEqual(['Refused: add --confirm 58f26f81 for a non-local database.']);
  });

  it('refuses a value that is not a phone number', async () => {
    const { code, lines } = await run(PLAN, { ...ENV, SETUP_MANAGER_PHONE: 'abc' }, freshSpec());
    expect(code).toBe(2);
    expect(lines).toEqual(['Refused: SETUP_MANAGER_PHONE is not a phone number.']);
  });

  it.each([undefined, '', 'operator', `${randomUUID()}x`])('refuses the operator id %j, before connecting', async (id) => {
    const { code, lines } = await run(PLAN, { ...ENV, SETUP_OPERATOR_ID: id }, freshSpec());
    expect(code).toBe(2);
    expect(lines).toEqual(['Refused: SETUP_OPERATOR_ID is not a UUID.']);
  });

  it('refuses a login that is not the database owner', async () => {
    const { code, lines } = await run(PLAN, { ...ENV, SETUP_DATABASE_URL: IMPORT_URL }, freshSpec());
    expect(code).toBe(2);
    expect(lines).toEqual([target('app_operator'), PROFILE, 'Refused: run as the database owner (postgres).']);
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
        { ...ENV, SETUP_DATABASE_URL: url.toString(), SETUP_DATABASE_PASSWORD: password },
        freshSpec(),
      );
      expect(lines).toEqual([target('branch_setup_pw_probe'), PROFILE, 'Refused: run as the database owner (postgres).']);
      expect(lines.join('\n')).not.toContain(password);
      expect(code).toBe(2);
    } finally {
      await owner.unsafe('drop role if exists branch_setup_pw_probe');
    }
  });

  it('prints the usage for an unknown command', async () => {
    const { code, lines } = await run(['seed'], ENV);
    expect(code).toBe(2);
    expect(lines[0]).toMatch(/^Usage: pnpm branch-setup plan\|apply/);
  });
});
