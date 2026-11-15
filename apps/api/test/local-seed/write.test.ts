import { Temporal } from 'temporal-polyfill';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { owner, roleUrl } from '../../../../tests/integration/db/support/db.js';
import {
  randomPhone,
  seedAccount,
  seedBranch,
  seedBranchProfile,
  seedRegularHours,
  type Branch,
} from '../../../../tests/integration/db/support/fixtures.js';
import { createDb } from '../../src/db/client.js';
import { randomUUID } from 'node:crypto';

import { planAppointments, planTours, seedWeeks, type PlannedAppointment } from '../../src/local-seed/schedule.js';
import {
  deactivateSeededInactive,
  emptyReport,
  scopedId,
  seedAppointments,
  seedBranchLocation,
  seedTours,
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
  await deactivateSeededInactive(owner, w.b, w.roster);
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

// ------------------------------------------------------------------------------------- final review: finding 1

describe('draft periods follow the database, not the roster', () => {
  const later = today.add({ days: 7 });

  /** A planned appointment of `later` that lands in a draft period, and the trainer's weekday (0 = Sunday) it falls on. */
  async function draftTarget(w: World): Promise<{ plan: PlannedAppointment[]; roster2: Roster; providerKey: string; weekday: number }> {
    const roster2 = buildRoster({ today: later, phones: w.phones, memberCount: 24 });
    const plan = planAppointments(roster2, later);
    const drafts = await owner`
      select starts_on::text as s, ends_on::text as e from app.availability_periods
       where branch_id = ${w.b.branchId} and state = 'draft'`;
    expect(drafts.length).toBeGreaterThan(0);
    const inDraft = (p: PlannedAppointment) =>
      drafts.some((d) => p.localDate.toString() >= (d['s'] as string) && p.localDate.toString() < (d['e'] as string));
    const hit = plan.find((p) => p.kind === 'trainer_session' && inDraft(p))!;
    expect(hit).toBeDefined();
    return { plan, roster2, providerKey: hit.providerKey, weekday: hit.localDate.dayOfWeek % 7 };
  }

  it('a template edited in the app: no new draft appointment on the weekday whose windows were deleted', async () => {
    const w = await world();
    const { plan, roster2, providerKey, weekday } = await draftTarget(w);
    const deleted = await owner`
      delete from app.availability_template_windows
       where day_offset = ${weekday} and template_id = ${scopedId(w.b, providerKey + ':template')}`;
    expect(deleted.count).toBeGreaterThan(0);
    const report = await seedAppointments(owner, w.b, roster2, plan, emptyReport());
    expect(report.skipped['no_window'] ?? 0).toBeGreaterThan(0);
    const onDay = await owner`
      select count(*)::int as n from app.appointments a join app.availability_periods p on p.id = a.availability_period_id
       where a.provider_staff_id = ${scopedId(w.b, providerKey)} and p.state = 'draft'
         and extract(dow from a.starts_at at time zone 'Asia/Jerusalem') = ${weekday}`;
    expect(onDay[0]!['n']).toBe(0);
  }, 180_000);

  it('a disabled provider profile or a disabled staff member is not booked', async () => {
    const w = await world();
    const { plan, roster2 } = await draftTarget(w);
    const trainers = roster2.staff.filter((s) => s.role === 'trainer' && !s.signIn);
    const [off, suspended] = [trainers[0]!, trainers[1]!];
    await owner`update app.provider_profiles set enabled = false where staff_id = ${scopedId(w.b, off.key)}`;
    await owner`update app.staff_members set state = 'disabled' where id = ${scopedId(w.b, suspended.key)}`;
    const report = await seedAppointments(owner, w.b, roster2, plan, emptyReport());
    expect(report.skipped['provider_unavailable'] ?? 0).toBeGreaterThan(0);
    const n = await owner`
      select count(*)::int as n from app.appointments
       where provider_staff_id in (${scopedId(w.b, off.key)}, ${scopedId(w.b, suspended.key)})`;
    expect(n[0]!['n']).toBe(0);
  }, 180_000);
});

// ------------------------------------------------------------------------------------- final review: finding 2

describe('inactive members after a failed run', () => {
  const inactiveIds = (w: World) => w.roster.members.filter((m) => !m.active).map((m) => scopedId(w.b, m.key));
  const activeOf = async (w: World, ids: string[]) =>
    (await owner`select id::text as id, active from app.member_records where id in ${owner(ids)} order by id`).map(
      (r) => r['active'] as boolean,
    );

  it('a crash after phase 3: the next full run deactivates the roster-inactive members', async () => {
    const w = await world(); // phases 1-2 committed every member active; deactivation never ran
    const ids = inactiveIds(w);
    expect(ids.length).toBeGreaterThan(0);
    expect(await activeOf(w, ids)).toEqual(ids.map(() => true));
    const plan = planAppointments(w.roster, today);
    const second = await seedPeopleAndAvailability(owner, wdb, w.b, w.roster, today);
    expect(second.newMemberIds).toEqual([]);
    await seedAppointments(owner, w.b, w.roster, plan, second);
    await deactivateSeededInactive(owner, w.b, w.roster);
    expect(await activeOf(w, ids)).toEqual(ids.map(() => false));
  }, 180_000);

  it('a member reactivated in the app stays active', async () => {
    const f = await fullWorld();
    const ids = inactiveIds(f);
    const [back] = ids;
    await owner.begin(async (tx) => {
      await tx`update app.member_records set active = true, activity_changed_at = now() where id = ${back!}`;
      await tx`
        insert into app.admission_events (organization_id, branch_id, member_id, event_kind, reason, redacted_change, actor_role)
        values (${f.b.orgId}, ${f.b.branchId}, ${back!}, 'reactivate', 'rejoined', '{"active": true}'::jsonb, 'manager')`;
    });
    await seedPeopleAndAvailability(owner, wdb, f.b, f.roster, today);
    await deactivateSeededInactive(owner, f.b, f.roster);
    const states = await owner`select id::text as id, active from app.member_records where id in ${owner(ids)}`;
    for (const r of states) expect(r['active'], r['id'] as string).toBe(r['id'] === back);
  }, 180_000);
});

// ------------------------------------------------------------------------------------- final review: finding 3

describe('trainer settings', () => {
  it('every seeded trainer has one booking-notice row; the sign-in trainer 12 h; a notice already set is kept', async () => {
    const w = await world();
    const trainers = w.roster.staff.filter((s) => s.role === 'trainer');
    const ids = trainers.map((t) => scopedId(w.b, t.key));
    expect(w.first.created['trainer_settings']).toBe(trainers.length);
    const rows = await owner`
      select staff_id::text as staff_id, min_notice_hours::int as h from app.trainer_settings where organization_id = ${w.b.orgId}`;
    expect(rows.map((r) => r['staff_id']).sort()).toEqual([...ids].sort());
    for (const r of rows) expect([6, 12, 24], r['staff_id'] as string).toContain(r['h']);
    const signIn = trainers.find((t) => t.signIn)!;
    expect(rows.find((r) => r['staff_id'] === scopedId(w.b, signIn.key))!['h']).toBe(12);

    // the trainer changed theirs: a re-run keeps it
    const other = trainers.find((t) => !t.signIn)!;
    await owner`update app.trainer_settings set min_notice_hours = 30 where staff_id = ${scopedId(w.b, other.key)}`;
    const second = await seedPeopleAndAvailability(owner, wdb, w.b, w.roster, today);
    expect(second.created['trainer_settings']).toBe(0);
    const after = await owner`
      select staff_id::text as staff_id, min_notice_hours::int as h from app.trainer_settings where organization_id = ${w.b.orgId}`;
    expect(after).toHaveLength(trainers.length);
    expect(after.find((r) => r['staff_id'] === scopedId(w.b, other.key))!['h']).toBe(30);
  }, 180_000);
});

describe('seedTours', () => {
  it('writes the planned tours, erased one included, and a second run adds none', async () => {
    const f = await fullWorld();
    const plan = planTours(f.roster, today);
    const report = await seedTours(owner, f.b, plan, emptyReport());
    expect(report.created['tours']).toBeGreaterThan(0);
    for (const k of Object.keys(report.skipped)) expect(['tour_giver_not_active', 'slot_taken'], k).toContain(k);
    const rows = await owner`
      select giver_staff_id::text as giver, guest_name, guest_phone_e164, guest_erased_at, attended, joined, joined_source
        from app.tours where branch_id = ${f.b.branchId}`;
    expect(rows).toHaveLength(report.created['tours']!);
    const second = rows.find((r) => r['giver'] !== scopedId(f.b, f.roster.staff.find((s) => s.signIn && s.role === 'receptionist')!.key));
    expect(second).toBeDefined();
    const erased = rows.filter((r) => r['guest_erased_at'] !== null);
    expect(erased).toHaveLength(1);
    expect(erased[0]!['guest_name']).toBeNull();
    expect(rows.some((r) => r['joined'] && r['joined_source'] === 'staff')).toBe(true);
    const again = await seedTours(owner, f.b, plan, emptyReport());
    expect(again.created['tours'] ?? 0).toBe(0);
  }, 180_000);
});

describe('seedBranchLocation', () => {
  const pin = (id: string) => owner`
    select latitude::float8 as lat, longitude::float8 as lng, google_place_id, location_verified_by_staff_id::text as by,
           location_verified_at is not null as verified, version::int as version
      from app.branch_profiles where branch_id = ${id}`;

  it('gives the branch page a verified pin without a place id, once, and keeps a pin a manager set', async () => {
    const w = await world();
    await seedBranchProfile(w.b);
    const report = await seedBranchLocation(owner, w.b, w.roster, emptyReport());
    expect(report.created['branch_location']).toBe(1);
    const [row] = await pin(w.b.branchId);
    expect(row!['lat']).toBeCloseTo(32.0707, 4);
    expect(row!['lng']).toBeCloseTo(34.7867, 4);
    expect(row!['google_place_id']).toBeNull();
    expect(row!['verified']).toBe(true);
    expect(row!['by']).toBe(scopedId(w.b, w.roster.staff.find((s) => s.role === 'vice_manager')!.key));
    const again = await seedBranchLocation(owner, w.b, w.roster, emptyReport());
    expect(again.created['branch_location']).toBe(0);
    expect((await pin(w.b.branchId))[0]!['version']).toBe(row!['version']);
    await owner`update app.branch_profiles set latitude = 31.5, longitude = 34.5 where branch_id = ${w.b.branchId}`;
    await seedBranchLocation(owner, w.b, w.roster, emptyReport());
    expect((await pin(w.b.branchId))[0]!['lat']).toBeCloseTo(31.5, 4);
  }, 180_000);

  it('does nothing for a branch with no page yet', async () => {
    const w = await world();
    const report = await seedBranchLocation(owner, w.b, w.roster, emptyReport());
    expect(report.created['branch_location']).toBe(0);
  }, 180_000);
});
