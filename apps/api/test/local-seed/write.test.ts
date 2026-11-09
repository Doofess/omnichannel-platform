import { Temporal } from 'temporal-polyfill';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { owner, roleUrl } from '../../../../tests/integration/db/support/db.js';
import {
  randomPhone,
  seedAccount,
  seedBranch,
  seedRegularHours,
  type Branch,
} from '../../../../tests/integration/db/support/fixtures.js';
import { createDb } from '../../src/db/client.js';
import { seedPeopleAndAvailability, type SeedReport } from '../../src/local-seed/write.js';
import { buildRoster, type Roster, type RosterPhones } from '../../src/local-seed/roster.js';

const wdb = createDb(roleUrl('app_worker_authenticator', 'local-only-worker'), { max: 4 });
afterAll(async () => {
  await wdb.$client.end({ timeout: 1 });
});

const today = Temporal.Now.instant().toZonedDateTimeISO('Asia/Jerusalem').toPlainDate();
const draw = (n: number): string[] => Array.from({ length: n }, () => randomPhone());

type World = { b: Branch; roster: Roster; phones: RosterPhones; signInPhones: string[]; first: SeedReport };

async function world(): Promise<World> {
  const b = await seedBranch();
  await seedRegularHours(b);
  const signIn = draw(7);
  const staffPhones = draw(10);
  const memberPhones = draw(24);
  const phones: RosterPhones = {
    signIn: {
      trainer: signIn[0]!,
      consultant: signIn[1]!,
      receptionist: signIn[2]!,
      member: signIn[3]!,
      viceManager: signIn[4]!,
      fitnessManager: signIn[5]!,
      inactiveMember: signIn[6]!,
    },
    staff: (i) => staffPhones[i]!,
    member: (i) => memberPhones[i]!,
  };
  const roster = buildRoster({ today, phones, memberCount: 24 });
  const first = await seedPeopleAndAvailability(owner, wdb, b, roster, today);
  return { b, roster, phones, signInPhones: signIn, first };
}

describe('seedPeopleAndAvailability', () => {
  let w: World;
  beforeAll(async () => {
    w = await world();
  }, 120_000);

  it('first run creates staff, members, packages and the three appointment types', async () => {
    expect(w.first.created['staff']).toBe(15);
    expect(w.first.created['members']).toBe(24);
    expect(w.first.created['personal_packages']).toBe(24);
    expect(w.first.newMemberIds).toHaveLength(24);
    const types = await owner`select kind from app.appointment_types where branch_id = ${w.b.branchId} order by kind`;
    expect(types.map((t) => t['kind'])).toEqual(['consultant_meeting', 'couples_session', 'trainer_session']);
  });

  it('publishes every period whose lock has passed and leaves the others as drafts', async () => {
    const rows = await owner`
      select p.state, (p.locks_at <= now()) as due,
             (select count(*)::int from app.published_availability_windows x where x.period_id = p.id) as windows
        from app.availability_periods p where p.branch_id = ${w.b.branchId}`;
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) {
      if (r['due']) {
        expect(r['state']).toBe('published_locked');
        expect(r['windows']).toBeGreaterThan(0);
      } else {
        expect(r['state']).toBe('draft');
      }
    }
  });

  it('every sign-in phone is eligible for a code', async () => {
    for (const phone of w.signInPhones) {
      const [r] = await owner`select app.sign_in_code_eligible(${phone}, 'android') as ok`;
      expect(r!['ok'], phone).toBe(true);
    }
  });

  it('a second run creates nothing', async () => {
    const second = await seedPeopleAndAvailability(owner, wdb, w.b, w.roster, today);
    for (const [k, v] of Object.entries(second.created)) expect(v, k).toBe(0);
    expect(second.newMemberIds).toEqual([]);
  });

  it('linked sign-in kept: a re-run leaves the account and state of a linked sign-in', async () => {
    const trainer = w.roster.staff.find((s) => s.role === 'trainer' && s.signIn)!;
    const account = await seedAccount();
    const [row] = await owner`
      update app.staff_members set account_id = ${account}, state = 'active'
       where organization_id = ${w.b.orgId} and phone_e164 = ${trainer.phone} returning id`;
    expect(row).toBeDefined();
    await seedPeopleAndAvailability(owner, wdb, w.b, w.roster, today);
    const [after] = await owner`select account_id::text as a, state from app.staff_members where id = ${row!['id']}`;
    expect(after).toEqual({ a: account, state: 'active' });
  });
});
