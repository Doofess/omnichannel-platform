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
import { randomUUID } from 'node:crypto';

import { planAppointments, seedWeeks, type PlannedAppointment } from '../../src/local-seed/schedule.js';
import {
  deactivateNewInactive,
  emptyReport,
  scopedId,
  seedAppointments,
  seedPeopleAndAvailability,
  type SeedReport,
} from '../../src/local-seed/write.js';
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

// ---------------------------------------------------------------------------------------------------- Task 4

type Full = World & { plan: PlannedAppointment[]; report: SeedReport };

async function fullWorld(): Promise<Full> {
  const w = await world();
  const plan = planAppointments(w.roster, today);
  const report = await seedAppointments(owner, w.b, w.roster, plan, w.first);
  await deactivateNewInactive(owner, w.b, w.roster, report);
  return { ...w, plan, report };
}

describe('seedAppointments', () => {
  let f: Full;
  beforeAll(async () => {
    f = await fullWorld();
    console.log('SeedReport', JSON.stringify({ created: f.report.created, skipped: f.report.skipped }));
  }, 180_000);

  it('appointments: creates some, skips only for credit, windows and funding match', async () => {
    expect(f.report.created['appointments']).toBeGreaterThan(0);
    for (const k of Object.keys(f.report.skipped)) expect(['no_credit', 'package_expired'], k).toContain(k);
    const noWindow = await owner`
      select count(*)::int as n from app.appointments a join app.availability_periods p on p.id = a.availability_period_id
       where a.branch_id = ${f.b.branchId} and p.state = 'published_locked' and a.availability_window_id is null`;
    expect(noWindow[0]!['n']).toBe(0);
    const mismatched = await owner`
      select count(*)::int as n from app.workout_packages p
       where p.branch_id = ${f.b.branchId}
         and p.used <> (select count(*) from app.credit_ledger l where l.package_id = p.id and l.entry_kind = 'consume')`;
    expect(mismatched[0]!['n']).toBe(0);
    const signIn = f.roster.members.find((m) => m.signIn && m.active)!;
    const trainer = f.roster.staff.find((s) => s.role === 'trainer' && s.signIn)!;
    const rows = await owner`
      select (starts_at < now()) as past from app.appointments
       where member_id = ${scopedId(f.b, signIn.key)} and provider_staff_id = ${scopedId(f.b, trainer.key)} and status = 'confirmed'`;
    expect(rows.some((r) => r['past'])).toBe(true);
    expect(rows.some((r) => !r['past'])).toBe(true);
  });

  it('inactive members: roster-inactive members are inactive and have nothing from today on', async () => {
    const inactiveKeys = f.roster.members.filter((m) => !m.active).map((m) => scopedId(f.b, m.key));
    expect(inactiveKeys.length).toBeGreaterThan(0);
    const rows = await owner`select id::text as id, active from app.member_records where branch_id = ${f.b.branchId}`;
    for (const r of rows) expect(r['active']).toBe(!inactiveKeys.includes(r['id'] as string));
    const startOfToday = today.toZonedDateTime({ timeZone: 'Asia/Jerusalem', plainTime: '00:00' }).toInstant().toString();
    const after = await owner`
      select count(*)::int as n from app.appointments
       where member_id in ${owner(inactiveKeys)} and starts_at >= ${startOfToday}::timestamptz`;
    expect(after[0]!['n']).toBe(0);
  });

  it('a second run creates no appointment', async () => {
    const again = await seedAppointments(owner, f.b, f.roster, f.plan, emptyReport());
    expect(again.created['appointments'] ?? 0).toBe(0);
  });
});

describe('seedAppointments on a later day', () => {
  const later = today.add({ days: 7 });

  it('closure between runs: the clashing appointment is skipped, the run resolves', async () => {
    const f = await fullWorld();
    const roster2 = buildRoster({ today: later, phones: f.phones, memberCount: 24 });
    const plan1 = new Set(f.plan.map((p) => p.key));
    const lastDay = seedWeeks(today)[4]!.add({ days: 6 });
    const fresh = planAppointments(roster2, later).filter(
      (p) => !plan1.has(p.key) && Temporal.PlainDate.compare(p.localDate, lastDay) > 0,
    );
    expect(fresh.length).toBeGreaterThan(0);
    const date = fresh[0]!.localDate.toString();
    await owner`
      insert into app.branch_special_hours (id, organization_id, branch_id, local_date, closed)
      values (${randomUUID()}, ${f.b.orgId}, ${f.b.branchId}, ${date}, true)`;
    await seedPeopleAndAvailability(owner, wdb, f.b, roster2, later);
    const report = await seedAppointments(owner, f.b, roster2, planAppointments(roster2, later), emptyReport());
    expect(Object.values(report.skipped).reduce((a, b) => a + b, 0)).toBeGreaterThan(0);
    const onDate = await owner`
      select count(*)::int as n from app.appointments
       where branch_id = ${f.b.branchId} and (starts_at at time zone 'Asia/Jerusalem')::date = ${date}::date`;
    expect(onDate[0]!['n']).toBe(0);
  }, 180_000);

  it('later day: new periods for the new week, nothing thrown', async () => {
    const f = await fullWorld();
    const roster2 = buildRoster({ today: later, phones: f.phones, memberCount: 24 });
    const people = await seedPeopleAndAvailability(owner, wdb, f.b, roster2, later);
    expect(people.created['periods']).toBeGreaterThan(0);
    expect(people.created['staff']).toBe(0);
    const report = await seedAppointments(owner, f.b, roster2, planAppointments(roster2, later), people);
    expect(report.created['appointments']).toBeGreaterThan(0);
  }, 180_000);
});
