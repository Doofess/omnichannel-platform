import { randomUUID } from 'node:crypto';
import { Temporal } from 'temporal-polyfill';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { applyApiContext, connect, owner, roleUrl } from '../../../tests/integration/db/support/db.js';
import {
  bookConsultantMeeting,
  actorColumns,
  insertAppointment,
  managerActor,
  seedAccount,
  seedBranch,
  seedMember,
  seedMemberActor,
  seedPackage,
  seedOperation,
  seedPeriod,
  seedRegularHours,
  seedSpecialHours,
  seedStaffActor,
  seedType,
  type Actor,
  type Branch,
} from '../../../tests/integration/db/support/fixtures.js';
import { moveAppointment } from '../src/booking/move.js';
import { createDb, withActor } from '../src/db/client.js';
import { processOutbox } from '../src/worker/outbox.js';
import { emitDueReminders } from '../src/worker/reminders.js';
import { dbWorkerClock } from '../src/worker/db.js';
import { materializePeriods, publishDuePeriods } from '../src/worker/periods.js';
import { addProfile, addTemplate, assignTrainer, SUNDAY, type MemberPerson, type Person } from './support/booking.js';
import { testApp, tokenFor } from './support/harness.js';

// Plan 5, Task 3: the worker step that materializes draft availability periods and publishes the due ones, against the
// real database. The worker clock is injected, but app.worker_publish_period reads the database's own clock (X5), so every
// period that is actually published here lies in the real past (January and March 2026). Materialization only reads the
// injected clock, so it can use the 2027 dates of the pilot launch.

let nowIso = '2026-01-02T09:00:00Z';
const { app, db } = testApp({ now: () => new Date(nowIso) });
const wdb = createDb(roleUrl('app_worker_authenticator', 'local-only-worker'), { max: 8 });
afterAll(async () => {
  await db.$client.end({ timeout: 1 });
  await wdb.$client.end({ timeout: 1 });
});

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const T = (s: string): Temporal.Instant => Temporal.Instant.from(s);
const clockAt = (s: string) => async (): Promise<Temporal.Instant> => T(s);
const iso = (d: unknown): string => new Date(d as string | Date).toISOString().replace('.000Z', 'Z');

// Sunday 2026-01-04 .. Saturday 2026-01-10 (UTC+2); the lock is Friday 2026-01-02 12:00 local = 10:00Z.
const P1 = '2026-01-04';
const P2 = '2026-01-11';
const LOCK1 = '2026-01-02T10:00:00Z';
const LOCK2 = '2026-01-09T10:00:00Z';

type World = {
  b: Branch;
  trainer: Person;
  trainerProfile: string;
  consultant: Person;
  consultantProfile: string;
};

async function newWorld(): Promise<World> {
  const b = await seedBranch();
  await seedRegularHours(b);
  const trainer = (await seedStaffActor(b, 'trainer', { write: true })) as Person;
  const consultant = (await seedStaffActor(b, 'consultant', { write: true })) as Person;
  const trainerProfile = await addProfile(b, trainer.staffId, 'trainer');
  const consultantProfile = await addProfile(b, consultant.staffId, 'consultant');
  return { b, trainer, trainerProfile, consultant, consultantProfile };
}

const materialize = (w: World, now: string, opts: { horizonDays?: number } = {}) =>
  materializePeriods(wdb, clockAt(now), { branchId: w.b.branchId, ...opts });
const publish = (w: World, now: string, limit = 50) =>
  publishDuePeriods(wdb, clockAt(now), randomUUID(), limit, { branchId: w.b.branchId });

async function periodsOf(w: World, profileId: string) {
  const rows = await owner`
    select id, starts_on::text as starts_on, ends_on::text as ends_on, period_kind, state, locks_at, lock_reminder_at
    from app.availability_periods where branch_id = ${w.b.branchId} and provider_profile_id = ${profileId}
    order by starts_on`;
  return rows.map((r) => ({ ...r }));
}
async function windowsOf(periodId: string): Promise<[string, string][]> {
  const rows = await owner`
    select starts_at, ends_at from app.published_availability_windows where period_id = ${periodId} order by starts_at`;
  return rows.map((r) => [iso(r['starts_at']), iso(r['ends_at'])]);
}
/**
 * Puts a period in replace mode with the given windows. The edit guards freeze a period at its lock instant by the real
 * clock, and these periods lie in the real past, so the seeding transaction runs with triggers off (session_replication_role).
 */
async function replaceOverride(periodId: string, windows: readonly (readonly [number, string, string])[]): Promise<void> {
  await owner.begin(async (tx) => {
    await tx`set local session_replication_role = replica`;
    const [p] = await tx`select organization_id, branch_id from app.availability_periods where id = ${periodId}`;
    await tx`update app.availability_periods set override_mode = 'replace' where id = ${periodId}`;
    for (const [offset, start, end] of windows) {
      await tx`
        insert into app.availability_override_windows (organization_id, branch_id, period_id, day_offset, local_start, local_end)
        values (${p!['organization_id']}, ${p!['branch_id']}, ${periodId}, ${offset}, ${start}, ${end})`;
    }
  });
}
const periodState = async (periodId: string) => {
  const [r] = await owner`select state, version::int as version, published_at from app.availability_periods where id = ${periodId}`;
  return { ...r! };
};
const eventsOf = async (periodId: string): Promise<number> =>
  Number((await owner`select count(*)::int as n from app.outbox_events where dedup_key = ${'availability.published:' + periodId}`)[0]!['n']);

// ---------------------------------------------------------------------------------------------------- materialization

describe('materializePeriods', () => {
  it('creates four trainer drafts and three consultant drafts', async () => {
    const w = await newWorld();
    const now = '2027-01-06T08:00:00Z'; // Wednesday 10:00 local
    const first = await materialize(w, now);
    expect(first).toMatchObject({ periods: 7, jobs: 7, errors: [] });

    const trainer = await periodsOf(w, w.trainerProfile);
    expect(trainer.map((p) => p['starts_on'])).toEqual(['2027-01-10', '2027-01-17', '2027-01-24', '2027-01-31']);
    expect(trainer.every((p) => p['period_kind'] === 'weekly' && p['state'] === 'draft')).toBe(true);
    // consultant 01-10 is skipped: its lock (Friday 01-01) has passed
    const consultant = await periodsOf(w, w.consultantProfile);
    expect(consultant.map((p) => [p['starts_on'], p['period_kind']])).toEqual([
      ['2027-01-17', 'weekly_ahead'],
      ['2027-01-24', 'weekly_ahead'],
      ['2027-01-31', 'weekly_ahead'],
    ]);
    for (const p of [...trainer, ...consultant]) {
      expect(p['ends_on']).toBe(Temporal.PlainDate.from(p['starts_on'] as string).add({ days: 7 }).toString());
    }

    const jobs = await owner`
      select p.starts_on::text as starts_on, p.provider_profile_id::text as profile, j.kind, j.state, j.nominal_due_at, j.deliver_after
      from app.reminder_jobs j join app.availability_periods p on p.id = j.period_id
      where j.branch_id = ${w.b.branchId} order by p.starts_on, j.nominal_due_at`;
    expect(jobs).toHaveLength(7);
    for (const j of jobs) {
      expect(j['kind']).toBe('provider_lock');
      expect(j['state']).toBe('scheduled');
      // 18:00 local (UTC+2): the Wednesday 4 days before a trainer week, 11 days before a consultant week
      const lead = j['profile'] === w.consultantProfile ? 11 : 4;
      const day = Temporal.PlainDate.from(j['starts_on'] as string).subtract({ days: lead }).toString();
      expect(iso(j['nominal_due_at'])).toBe(`${day}T16:00:00Z`);
      expect(iso(j['deliver_after'])).toBe(`${day}T16:00:00Z`);
    }
    const first17 = jobs.find((j) => j['profile'] === w.consultantProfile && j['starts_on'] === '2027-01-17');
    expect(iso(first17!['deliver_after'])).toBe('2027-01-06T16:00:00Z');
    expect(first17!['state']).toBe('scheduled');

    expect(await materialize(w, now)).toMatchObject({ periods: 0, jobs: 0, errors: [] });
  });

  it('a period whose lock reminder already passed gets a skipped job', async () => {
    const w = await newWorld();
    await materialize(w, '2027-01-07T08:00:00Z'); // Thursday 10:00 local: the Wednesday reminder of 01-10 is past
    const [row] = await owner`
      select j.state, j.reason_code, p.starts_on::text as starts_on
      from app.reminder_jobs j join app.availability_periods p on p.id = j.period_id
      where j.branch_id = ${w.b.branchId} and p.provider_profile_id = ${w.trainerProfile} and p.starts_on = '2027-01-10'`;
    expect(row).toMatchObject({ state: 'skipped', reason_code: 'offset_passed' });
    const later = await owner`
      select j.state from app.reminder_jobs j join app.availability_periods p on p.id = j.period_id
      where j.branch_id = ${w.b.branchId} and p.provider_profile_id = ${w.trainerProfile} and p.starts_on = '2027-01-17'`;
    expect(later[0]).toMatchObject({ state: 'scheduled' });
  });

  it('never creates a period whose lock has already passed', async () => {
    const w = await newWorld();
    await materialize(w, '2027-01-09T08:00:00Z'); // Saturday: Sunday 01-10 locked on Friday 12:00
    const starts = (await periodsOf(w, w.trainerProfile)).map((p) => p['starts_on']);
    expect(starts).toEqual(['2027-01-17', '2027-01-24', '2027-01-31']);
  });

  it('creates no periods for a disabled provider, one without a live role grant or an inactive staff member', async () => {
    const w = await newWorld();
    const other = (await seedStaffActor(w.b, 'trainer', { write: true })) as Person;
    const otherProfile = await addProfile(w.b, other.staffId, 'trainer');
    const revoked = (await seedStaffActor(w.b, 'trainer', { write: true })) as Person;
    const revokedProfile = await addProfile(w.b, revoked.staffId, 'trainer');
    const inactive = (await seedStaffActor(w.b, 'trainer', { write: true })) as Person;
    const inactiveProfile = await addProfile(w.b, inactive.staffId, 'trainer');
    await owner`update app.provider_profiles set enabled = false where id = ${w.trainerProfile}`;
    await owner`update app.staff_role_grants set revoked_at = now() where staff_id = ${revoked.staffId}`;
    await owner`update app.staff_members set state = 'disabled' where id = ${inactive.staffId}`;
    await materialize(w, '2027-01-06T08:00:00Z');
    expect(await periodsOf(w, w.trainerProfile)).toHaveLength(0);
    expect(await periodsOf(w, revokedProfile)).toHaveLength(0);
    expect(await periodsOf(w, inactiveProfile)).toHaveLength(0);
    expect(await periodsOf(w, otherProfile)).toHaveLength(4);
  });

  it('derives the lock instants across the spring-forward week from the local calendar', async () => {
    const w = await newWorld();
    await materialize(w, '2027-03-22T08:00:00Z');
    const [p] = (await periodsOf(w, w.trainerProfile)).filter((r) => r['starts_on'] === '2027-03-28');
    // Israel springs forward on Friday 2027-03-26 at 02:00: the Friday noon lock is UTC+3, the Wednesday 18:00 reminder UTC+2
    expect(iso(p!['locks_at'])).toBe('2027-03-26T09:00:00Z');
    expect(iso(p!['lock_reminder_at'])).toBe('2027-03-24T16:00:00Z');
  });
});

// -------------------------------------------------------------------------------------------------------- publication

const slotsNoticeRows = async (w: World) =>
  owner`select template_key from app.notification_inbox
        where branch_id = ${w.b.branchId} and template_key like 'slots_published_%'`;

describe('publishDuePeriods', () => {
  it('nothing publishes before Friday 12:00 local', async () => {
    const w = await newWorld();
    const p = await seedPeriod(w.b, w.trainerProfile, P1);
    expect(await publish(w, '2026-01-02T09:59:59Z')).toEqual({ published: 0, failed: 0 });
    expect((await periodState(p)).state).toBe('draft');
    expect(await publish(w, LOCK1)).toEqual({ published: 1, failed: 0 });
    expect((await periodState(p)).state).toBe('published_locked');
  });

  it('one Friday publishes the trainer week after it and the consultant week after that', async () => {
    const w = await newWorld();
    const receptionist = (await seedStaffActor(w.b, 'receptionist', { write: true })) as Person;
    const trainee = await seedMemberActor(w.b);
    await assignTrainer(w.b, trainee.memberId, w.trainer.staffId);
    // trainer week 01-04 and consultant week 01-11 both lock Friday 2026-01-02 12:00 local
    const pt = await seedPeriod(w.b, w.trainerProfile, '2026-01-04');
    const pc = await seedPeriod(w.b, w.consultantProfile, '2026-01-11');
    const locks = await owner`select locks_at from app.availability_periods where id in (${pt}, ${pc})`;
    expect(locks.map((r) => iso(r['locks_at']))).toEqual([LOCK1, LOCK1]);
    expect(await publish(w, '2026-01-02T09:59:59Z')).toEqual({ published: 0, failed: 0 });
    expect(await publish(w, LOCK1)).toEqual({ published: 2, failed: 0 });
    expect(await processOutbox(wdb, dbWorkerClock, randomUUID(), 50, { branchId: w.b.branchId })).toMatchObject({ failed: 0 });
    const inbox = await owner`
      select template_key, recipient_member_id::text as m, recipient_staff_id::text as s from app.notification_inbox
      where branch_id = ${w.b.branchId} and template_key like 'slots_published_%'`;
    expect(inbox.filter((r) => r['template_key'] === 'slots_published_trainer').map((r) => r['m'])).toEqual([trainee.memberId]);
    expect(inbox.filter((r) => r['template_key'] === 'slots_published_consultant').map((r) => r['s'])).toEqual([receptionist.staffId]);
  });

  it('publishes template windows clipped to branch hours, and the assigned trainees get a notice', async () => {
    const w = await newWorld();
    const p = await seedPeriod(w.b, w.trainerProfile, P1);
    // Monday 05:00-12:00 starts before the 06:00 opening; Wednesday 16:00-20:00 is inside the hours
    await addTemplate(w.b, w.trainerProfile, 'weekly', [[1, '05:00', '12:00'], [3, '16:00', '20:00']]);
    const trainees: string[] = [];
    for (let i = 0; i < 2; i++) {
      const m = await seedMemberActor(w.b);
      await assignTrainer(w.b, m.memberId, w.trainer.staffId);
      trainees.push(m.memberId);
    }
    const stranger = await seedMemberActor(w.b);

    expect(await publish(w, LOCK1)).toEqual({ published: 1, failed: 0 });
    expect(await windowsOf(p)).toEqual([
      ['2026-01-05T04:00:00Z', '2026-01-05T10:00:00Z'],
      ['2026-01-07T14:00:00Z', '2026-01-07T18:00:00Z'],
    ]);
    expect(await eventsOf(p)).toBe(1);

    const out = await processOutbox(wdb, dbWorkerClock, randomUUID(), 50, { branchId: w.b.branchId });
    expect(out).toMatchObject({ failed: 0 });
    const inbox = await owner`
      select recipient_member_id::text as m from app.notification_inbox
      where branch_id = ${w.b.branchId} and template_key = 'slots_published_trainer'`;
    expect(inbox.map((r) => r['m']).sort()).toEqual([...trainees].sort());
    expect(inbox.map((r) => r['m'])).not.toContain(stranger.memberId);
  });

  it('a disabled provider period still publishes, but nobody is told about new times', async () => {
    const w = await newWorld();
    const p = await seedPeriod(w.b, w.trainerProfile, P1);
    const m = await seedMemberActor(w.b);
    await assignTrainer(w.b, m.memberId, w.trainer.staffId);
    await owner`update app.provider_profiles set enabled = false where id = ${w.trainerProfile}`;

    expect(await publish(w, LOCK1)).toEqual({ published: 1, failed: 0 });
    expect(await windowsOf(p)).toHaveLength(8);
    expect(await eventsOf(p)).toBe(1);

    const out = await processOutbox(wdb, dbWorkerClock, randomUUID(), 50, { branchId: w.b.branchId });
    expect(out).toMatchObject({ failed: 0 });
    expect(await slotsNoticeRows(w)).toEqual([]);
  });

  it('a publication with zero windows tells nobody about new times', async () => {
    const w = await newWorld();
    const p = await seedPeriod(w.b, w.trainerProfile, P1);
    const m = await seedMemberActor(w.b);
    await assignTrainer(w.b, m.memberId, w.trainer.staffId);
    await replaceOverride(p, []);

    expect(await publish(w, LOCK1)).toEqual({ published: 1, failed: 0 });
    expect(await windowsOf(p)).toEqual([]);

    const out = await processOutbox(wdb, dbWorkerClock, randomUUID(), 50, { branchId: w.b.branchId });
    expect(out).toMatchObject({ failed: 0 });
    expect(await slotsNoticeRows(w)).toEqual([]);
  });

  it('no template publishes the branch hours (D139)', async () => {
    const w = await newWorld();
    const p = await seedPeriod(w.b, w.trainerProfile, P1);
    await publish(w, LOCK1);
    const windows = await windowsOf(p);
    // Sun-Thu 06:00-23:00, Friday 07:00-17:00, Saturday 08:00-13:00 and 17:00-22:00 (UTC+2)
    expect(windows).toHaveLength(8);
    expect(windows[0]).toEqual(['2026-01-04T04:00:00Z', '2026-01-04T21:00:00Z']);
    expect(windows[5]).toEqual(['2026-01-09T05:00:00Z', '2026-01-09T15:00:00Z']);
    expect(windows[7]).toEqual(['2026-01-10T15:00:00Z', '2026-01-10T20:00:00Z']);
  });

  it('a cleared replace override publishes zero windows and still locks the period', async () => {
    const w = await newWorld();
    const p = await seedPeriod(w.b, w.trainerProfile, P1);
    await addTemplate(w.b, w.trainerProfile, 'weekly', [[1, '09:00', '12:00']]);
    await replaceOverride(p, []);
    expect(await publish(w, LOCK1)).toEqual({ published: 1, failed: 0 });
    expect(await windowsOf(p)).toEqual([]);
    expect((await periodState(p)).state).toBe('published_locked');
    expect(await eventsOf(p)).toBe(1);
  });

  it('a replace override publishes its own windows, not the template', async () => {
    const w = await newWorld();
    const p = await seedPeriod(w.b, w.trainerProfile, P1);
    await addTemplate(w.b, w.trainerProfile, 'weekly', [[1, '09:00', '12:00']]);
    await replaceOverride(p, [[2, '10:00', '11:00']]);
    await publish(w, LOCK1);
    expect(await windowsOf(p)).toEqual([['2026-01-06T08:00:00Z', '2026-01-06T09:00:00Z']]);
  });

  it('booked time outside shrunk hours is published and the booking keeps its version (D154)', async () => {
    const w = await newWorld();
    const p = await seedPeriod(w.b, w.consultantProfile, P1);
    const typeId = await seedType(w.b, 'consultant_meeting', 60);
    const { memberId } = await seedMember(w.b);
    const accountId = await seedAccount();
    // Sunday 15:00-16:00 local, booked in draft time
    const appt = await bookConsultantMeeting(owner, w.b, {
      memberId, staffId: w.consultant.staffId, profileId: w.consultantProfile, typeId, periodId: p,
      startsAt: '2026-01-04T15:00:00+02:00', minutes: 60, accountId,
    });
    // a manager then shrinks Sunday to the morning: the booking lies outside the current hours
    await seedSpecialHours(w.b, { date: P1, closed: false, windows: [['06:00', '12:00']] });
    await owner`
      insert into app.reminder_jobs (organization_id, branch_id, appointment_id, appointment_version, kind, nominal_due_at, deliver_after)
      values (${w.b.orgId}, ${w.b.branchId}, ${appt}, 1, 'member_24h', '2026-01-03T13:00:00Z', '2026-01-03T13:00:00Z')`;

    expect(await publish(w, LOCK1)).toEqual({ published: 1, failed: 0 });
    const windows = await windowsOf(p);
    // the shrunk Sunday morning, and the booked interval kept as a window of its own (D154)
    expect(windows).toContainEqual(['2026-01-04T04:00:00Z', '2026-01-04T10:00:00Z']);
    expect(windows).toContainEqual(['2026-01-04T13:00:00Z', '2026-01-04T14:00:00Z']);
    const [a] = await owner`
      select a.status, a.version::int as version, w.starts_at, w.ends_at
      from app.appointments a left join app.published_availability_windows w on w.id = a.availability_window_id
      where a.id = ${appt}`;
    expect(a).toMatchObject({ status: 'confirmed', version: 1 });
    expect([iso(a!['starts_at']), iso(a!['ends_at'])]).toEqual(['2026-01-04T13:00:00Z', '2026-01-04T14:00:00Z']);

    // the reminder job is keyed by the unchanged version, so it still emits
    const emit = await emitDueReminders(wdb, clockAt('2026-01-03T13:00:30Z'), randomUUID(), 50, { branchId: w.b.branchId });
    expect(emit).toMatchObject({ emitted: 1, obsolete: 0, failed: 0 });
  });

  it('a member can book only after publication', async () => {
    const w = await newWorld();
    const p = await seedPeriod(w.b, w.trainerProfile, P1);
    await addTemplate(w.b, w.trainerProfile, 'weekly', [[1, '08:00', '12:00']]); // Monday 2026-01-05
    const typeId = await seedType(w.b, 'trainer_session', 60);
    await owner`insert into app.trainer_settings (organization_id, staff_id, min_notice_hours) values (${w.b.orgId}, ${w.trainer.staffId}, 6)`;
    const m = (await seedMemberActor(w.b)) as MemberPerson;
    await assignTrainer(w.b, m.memberId, w.trainer.staffId);
    await seedPackage(w.b, m.memberId, { count: 3 });

    const get = async () => {
      const q = new URLSearchParams({
        from: '2026-01-03T22:00:00Z', to: '2026-01-10T22:00:00Z', provider_staff_id: w.trainer.staffId, appointment_type_id: typeId,
      });
      const res = await app.request(`/api/v1/branches/${w.b.branchId}/availability?${q}`, {
        headers: { authorization: `Bearer ${await tokenFor(m)}`, 'x-acting-role': 'member' },
      });
      return { status: res.status, body: (await res.json()) as Json };
    };
    const book = async () => {
      const res = await app.request(`/api/v1/branches/${w.b.branchId}/appointments`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${await tokenFor(m)}`, 'x-acting-role': 'member',
          'content-type': 'application/json', 'idempotency-key': randomUUID(),
        },
        body: JSON.stringify({ provider_staff_id: w.trainer.staffId, appointment_type_id: typeId, starts_at: '2026-01-05T09:00:00+02:00' }),
      });
      return { status: res.status, body: (await res.json()) as Json };
    };

    nowIso = '2026-01-02T09:00:00Z'; // Friday 11:00 local: still a draft
    const before = await get();
    expect(before.status, JSON.stringify(before.body)).toBe(200);
    expect(before.body['data']['free_windows']).toEqual([]);
    expect((await book()).status).not.toBe(201);

    expect(await publish(w, LOCK1)).toEqual({ published: 1, failed: 0 });
    nowIso = '2026-01-02T10:05:00Z';
    const after = await get();
    expect(after.status, JSON.stringify(after.body)).toBe(200);
    expect(after.body['data']['free_windows'].map((f: Json) => [f['starts_at'], f['ends_at']])).toEqual([
      ['2026-01-05T06:00:00Z', '2026-01-05T10:00:00Z'],
    ]);
    const booked = await book();
    expect(booked.status, JSON.stringify(booked.body)).toBe(201);
    const [row] = await owner`select availability_period_id::text as p, availability_window_id from app.appointments where id = ${booked.body['data']['id']}`;
    expect(row).toMatchObject({ p });
    expect(row!['availability_window_id']).not.toBeNull();
  });

  it('catches up after downtime: both due periods publish, oldest first, at the late time', async () => {
    const w = await newWorld();
    const p2 = await seedPeriod(w.b, w.trainerProfile, P2);
    const p1 = await seedPeriod(w.b, w.trainerProfile, P1);
    expect(await publish(w, '2026-01-16T09:00:00Z')).toEqual({ published: 2, failed: 0 });
    const a = await periodState(p1);
    const b = await periodState(p2);
    expect(a.state).toBe('published_locked');
    expect(b.state).toBe('published_locked');
    // published_at is the database clock at publication, far after either lock instant; the older period went first
    expect(new Date(a.published_at as string).getTime()).toBeGreaterThan(Date.parse(LOCK2));
    expect(new Date(a.published_at as string).getTime()).toBeLessThanOrEqual(new Date(b.published_at as string).getTime());
    const ev = await owner`
      select aggregate_id::text as id from app.outbox_events
      where branch_id = ${w.b.branchId} and event_kind = 'availability.published' order by occurred_at, id`;
    expect(ev.map((r) => r['id'])).toEqual([p1, p2]);
  });

  it('the limit takes the oldest due periods first', async () => {
    const w = await newWorld();
    const p2 = await seedPeriod(w.b, w.trainerProfile, P2);
    const p1 = await seedPeriod(w.b, w.trainerProfile, P1);
    expect(await publish(w, '2026-01-16T09:00:00Z', 1)).toEqual({ published: 1, failed: 0 });
    expect((await periodState(p1)).state).toBe('published_locked');
    expect((await periodState(p2)).state).toBe('draft');
  });

  it('a booking holding the period lock is included in the publication', async () => {
    const w = await newWorld();
    const p = await seedPeriod(w.b, w.consultantProfile, P1);
    const typeId = await seedType(w.b, 'consultant_meeting', 60);
    const { memberId } = await seedMember(w.b);
    const manager: Actor = await managerActor(w.b);
    const ctx = { orgId: w.b.orgId, branchId: w.b.branchId, actor: manager };
    const counselling = await seedPackage(w.b, memberId, { count: 3, kind: 'counselling' });
    const operationId = await seedOperation(w.b);

    // Connection A is a booking transaction: it takes the booking scope locks, inserts a draft booking, and has not committed.
    const a = connect();
    let apptId = '';
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let held!: () => void;
    const holding = new Promise<void>((r) => (held = r));
    const aDone = a.begin(async (tx) => {
      await tx`SET LOCAL ROLE app_api`;
      await applyApiContext(tx, ctx);
      await tx`select app.lock_booking_scope(${memberId}::uuid, ${w.consultant.staffId}::uuid, ${p}::uuid)`;
      apptId = await insertAppointment(tx, w.b, {
        memberId, staffId: w.consultant.staffId, profileId: w.consultantProfile, typeId, periodId: p,
        startsAt: '2026-01-04T10:00:00+02:00', minutes: 60, accountId: manager.accountId, role: 'consultant',
      });
      // plan 21: a consultant meeting that is not legacy needs one debit: a counselling session, as the manager
      const actor = await actorColumns(tx, { account: manager.accountId, staff: manager.staffId!, role: 'manager' });
      await tx`update app.workout_packages set used = used + 1 where id = ${counselling}`;
      await tx`
        insert into app.credit_ledger
          (organization_id, branch_id, member_id, package_id, appointment_id, entry_kind, delta,
           reason, actor_user_id, actor_staff_id, actor_role, operation_id)
        values (${w.b.orgId}, ${w.b.branchId}, ${memberId}, ${counselling}, ${apptId}, 'consume', -1,
                'booking', ${actor.account}, ${actor.staff}, ${actor.role}, ${operationId})`;
      held();
      await gate;
    });
    try {
      await holding;
      // the publication starts now and queues behind A's FOR SHARE hold on the period
      let settled = false;
      const pub = publish(w, LOCK1).finally(() => (settled = true));
      await waitFor(async () => {
        const blocked = await owner`
          select 1 from pg_stat_activity
          where usename = 'app_worker_authenticator' and wait_event_type = 'Lock' and query ilike '%worker_lock_period%'`;
        return blocked.length > 0;
      });
      expect(settled).toBe(false);
      expect((await periodState(p)).state).toBe('draft');

      release();
      await aDone;
      expect(await pub).toEqual({ published: 1, failed: 0 });
    } finally {
      release();
      await aDone.catch(() => {});
      await a.end({ timeout: 1 });
    }
    const [row] = await owner`
      select a.status, a.version::int as version, w.starts_at, w.ends_at
      from app.appointments a left join app.published_availability_windows w on w.id = a.availability_window_id
      where a.id = ${apptId}`;
    expect(row).toMatchObject({ status: 'confirmed', version: 1 });
    expect(row!['starts_at']).not.toBeNull();
    expect(new Date(row!['starts_at'] as Date).getTime()).toBeLessThanOrEqual(Date.parse('2026-01-04T08:00:00Z'));
    expect(new Date(row!['ends_at'] as Date).getTime()).toBeGreaterThanOrEqual(Date.parse('2026-01-04T09:00:00Z'));
    expect((await periodState(p)).state).toBe('published_locked');
  });

  it('publishes across the spring-forward week', async () => {
    const w = await newWorld();
    const p = await seedPeriod(w.b, w.trainerProfile, '2026-03-29');
    // Israel sprang forward on Friday 2026-03-27 at 02:00: Friday noon is UTC+3, so the lock is 09:00Z, not 10:00Z
    const [lock] = await owner`select locks_at from app.availability_periods where id = ${p}`;
    expect(iso(lock!['locks_at'])).toBe('2026-03-27T09:00:00Z');
    expect(await publish(w, '2026-03-27T08:59:59Z')).toEqual({ published: 0, failed: 0 });
    expect(await publish(w, '2026-03-27T09:00:00Z')).toEqual({ published: 1, failed: 0 });
    const windows = await windowsOf(p);
    // Sunday 2026-03-29 is UTC+3: 06:00-23:00 local is 03:00Z-20:00Z, 17 hours
    expect(windows[0]).toEqual(['2026-03-29T03:00:00Z', '2026-03-29T20:00:00Z']);
    expect(T(windows[0]![1]).epochMilliseconds - T(windows[0]![0]).epochMilliseconds).toBe(17 * 3_600_000);
    expect(windows).toHaveLength(8);
  });

  it('publishes across the fall-back week', async () => {
    const w = await newWorld();
    const p = await seedPeriod(w.b, w.trainerProfile, '2025-10-26');
    // Israel fell back on Sunday 2025-10-26 at 02:00: the Friday before is still UTC+3, so the lock is 09:00Z
    const [lock] = await owner`select locks_at from app.availability_periods where id = ${p}`;
    expect(iso(lock!['locks_at'])).toBe('2025-10-24T09:00:00Z');
    expect(await publish(w, '2025-10-24T08:59:59Z')).toEqual({ published: 0, failed: 0 });
    expect(await publish(w, '2025-10-24T09:00:00Z')).toEqual({ published: 1, failed: 0 });
    const windows = await windowsOf(p);
    // Sunday 2025-10-26 is UTC+2 after the change: 06:00-23:00 local is 04:00Z-21:00Z, still 17 hours
    expect(windows[0]).toEqual(['2025-10-26T04:00:00Z', '2025-10-26T21:00:00Z']);
    expect(T(windows[0]![1]).epochMilliseconds - T(windows[0]![0]).epochMilliseconds).toBe(17 * 3_600_000);
    // no window of the week drifted by the repeated hour: every one starts and ends on a local whole hour of the day it opens
    for (const [s, e] of windows) {
      const ls = T(s!).toZonedDateTimeISO('Asia/Jerusalem');
      const le = T(e!).toZonedDateTimeISO('Asia/Jerusalem');
      expect([ls.minute, le.minute]).toEqual([0, 0]);
      expect(ls.hour).toBeGreaterThanOrEqual(6);
      expect(le.toPlainDate().equals(ls.toPlainDate()) || le.hour === 0).toBe(true);
    }
  });

  it("a disabled provider's draft still publishes", async () => {
    const w = await newWorld();
    const p = await seedPeriod(w.b, w.trainerProfile, P1);
    await owner`update app.provider_profiles set enabled = false where id = ${w.trainerProfile}`;
    expect(await publish(w, LOCK1)).toEqual({ published: 1, failed: 0 });
    expect((await periodState(p)).state).toBe('published_locked');
    expect(await windowsOf(p)).toHaveLength(8);
  });

  it('a second pass is a no-op', async () => {
    const w = await newWorld();
    const p = await seedPeriod(w.b, w.trainerProfile, P1);
    expect(await publish(w, LOCK1)).toEqual({ published: 1, failed: 0 });
    const before = { windows: await windowsOf(p), events: await eventsOf(p), state: await periodState(p) };
    expect(await publish(w, LOCK1)).toEqual({ published: 0, failed: 0 });
    expect({ windows: await windowsOf(p), events: await eventsOf(p), state: await periodState(p) }).toEqual(before);
  });
});

// ------------------------------------------------------------------------------------- failing publications

/** A confirmed draft booking outside its period's dates: no window the publication stores can hold it, so publishing the period throws. */
async function poisonPeriod(w: World, periodId: string): Promise<void> {
  const typeId = await seedType(w.b, 'consultant_meeting', 60);
  const { memberId } = await seedMember(w.b);
  const manager: Actor = await managerActor(w.b);
  await owner.begin(async (tx) => {
    await tx`set local session_replication_role = replica`;
    await insertAppointment(tx, w.b, {
      memberId, staffId: w.consultant.staffId, profileId: w.consultantProfile, typeId, periodId,
      startsAt: '2026-02-10T10:00:00+02:00', minutes: 60, accountId: manager.accountId, role: 'consultant',
    });
  });
}
const failureRow = async (periodId: string) =>
  (await owner`
    select attempts::int as attempts, last_error_code, last_failed_at, retry_after
    from app.period_publish_failures where period_id = ${periodId}`)[0];

describe('publication failures', () => {
  it('a failing period is logged by id and code, recorded, and not retried before retry_after', async () => {
    const w = await newWorld();
    const p = await seedPeriod(w.b, w.consultantProfile, P1);
    await poisonPeriod(w, p);
    const logged: string[] = [];
    const spy = vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => void logged.push(args.join(' ')));
    try {
      expect(await publish(w, LOCK1)).toEqual({ published: 0, failed: 1 });
    } finally {
      spy.mockRestore();
    }
    const first = await failureRow(p);
    expect(first).toMatchObject({ attempts: 1 });
    expect(first!['last_error_code']).toMatch(/^[A-Z0-9_]{4,64}$/);
    expect(iso(first!['last_failed_at'])).toBe(LOCK1);
    expect(iso(first!['retry_after'])).toBe('2026-01-02T10:02:00Z'); // 2^1 minutes
    expect(logged).toHaveLength(1);
    expect(logged[0]).toContain(p);
    expect(logged[0]).toContain(first!['last_error_code'] as string);
    expect(logged[0]).not.toMatch(/outside|violates|detail/i); // a code, never the message
    expect((await periodState(p)).state).toBe('draft');

    // inside the backoff the period is not even a candidate
    expect(await publish(w, '2026-01-02T10:01:59Z')).toEqual({ published: 0, failed: 0 });
    expect((await failureRow(p))!['attempts']).toBe(1);
    // after it the period is tried again and the backoff doubles
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      expect(await publish(w, '2026-01-02T10:02:00Z')).toEqual({ published: 0, failed: 1 });
    } finally {
      vi.restoreAllMocks();
    }
    const second = await failureRow(p);
    expect(second!['attempts']).toBe(2);
    expect(iso(second!['retry_after'])).toBe('2026-01-02T10:06:00Z'); // 2^2 minutes
  });

  it('the backoff is capped at one hour', async () => {
    const w = await newWorld();
    const p = await seedPeriod(w.b, w.consultantProfile, P1);
    await poisonPeriod(w, p);
    await owner`
      insert into app.period_publish_failures (organization_id, branch_id, period_id, attempts, last_error_code, last_failed_at, retry_after)
      values (${w.b.orgId}, ${w.b.branchId}, ${p}, 9, 'SOME_CODE', '2026-01-02T10:00:00Z', '2026-01-02T10:00:00Z')`;
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      expect(await publish(w, '2026-01-02T10:00:00Z')).toEqual({ published: 0, failed: 1 });
    } finally {
      vi.restoreAllMocks();
    }
    const row = await failureRow(p);
    expect(row!['attempts']).toBe(10);
    expect(iso(row!['retry_after'])).toBe('2026-01-02T11:00:00Z');
  });

  it('with a small limit an older failing period does not block a newer due one', async () => {
    const w = await newWorld();
    const bad = await seedPeriod(w.b, w.consultantProfile, P1); // locks first
    const good = await seedPeriod(w.b, w.trainerProfile, P2);
    await poisonPeriod(w, bad);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      expect(await publish(w, '2026-01-16T09:00:00Z', 1)).toEqual({ published: 0, failed: 1 });
      expect((await periodState(good)).state).toBe('draft');
      expect(await publish(w, '2026-01-16T09:00:00Z', 1)).toEqual({ published: 1, failed: 0 });
    } finally {
      vi.restoreAllMocks();
    }
    expect((await periodState(good)).state).toBe('published_locked');
    expect((await periodState(bad)).state).toBe('draft');
  });

  it('materialize reports a branch exception by code, never by message', async () => {
    const w = await newWorld();
    const boom = async (): Promise<Temporal.Instant> => {
      throw Object.assign(new Error('secret detail 4711'), { code: 'XX777' });
    };
    const out = await materializePeriods(wdb, boom, { branchId: w.b.branchId });
    expect(out.failures).toEqual(['XX777']);
    expect(JSON.stringify(out)).not.toContain('secret');
    expect(out.errors).toEqual([]);
  });
});

// ------------------------------------------------------------------------------------- move versus publication

describe('a move against a publication of its period', () => {
  it('takes the source period lock before the appointment row, so neither side deadlocks (40P01)', async () => {
    const w = await newWorld();
    const p = await seedPeriod(w.b, w.consultantProfile, P1);
    // Monday 2026-01-05 09:00-17:00 local, the draft window a staff move may use
    await addTemplate(w.b, w.consultantProfile, 'weekly_ahead', [[1, '09:00', '17:00']]);
    const typeId = await seedType(w.b, 'consultant_meeting', 60);
    const { memberId } = await seedMember(w.b);
    const manager: Actor = await managerActor(w.b);
    const apptId = await insertAppointment(owner, w.b, {
      memberId, staffId: w.consultant.staffId, profileId: w.consultantProfile, typeId, periodId: p,
      startsAt: '2026-01-05T10:00:00+02:00', minutes: 60, accountId: manager.accountId, role: 'consultant',
    });
    const ctx = { accountId: manager.accountId, sessionId: manager.sessionId, role: 'manager' as const, orgId: w.b.orgId, branchId: w.b.branchId };

    const operationId = randomUUID();
    await owner`
      insert into app.api_operations
        (id, organization_id, branch_id, request_principal_id, account_id, operation_kind, idempotency_key, request_hash,
         state, lease_until, replay_until)
      values (${operationId}, ${w.b.orgId}, ${w.b.branchId}, ${manager.accountId}, ${manager.accountId}, 'appointment.move',
              ${operationId}, decode('00', 'hex'), 'processing', now() + interval '1 hour', now() + interval '24 hours')`;
    // The clock read that follows the appointment row lock holds the move there until the publication is queued.
    let held!: () => void;
    const holding = new Promise<void>((r) => (held = r));
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let reads = 0;
    const gatedClock = async (): Promise<Temporal.Instant> => {
      if (reads++ === 0) {
        held();
        await gate;
      }
      return T('2026-01-02T09:00:00Z');
    };
    const body = {
      starts_at: '2026-01-05T12:00:00+02:00', expected_version: 1, confirmed: true, reason: 'race', overlap_confirmation: undefined,
    };
    const move = withActor(db, ctx, (tx) =>
      moveAppointment(tx, ctx, apptId, body, T('2026-01-02T09:00:00Z'), gatedClock, operationId, 'k'.repeat(32)),
    );
    const moved = move.then(
      (row) => ({ ok: true as const, row }),
      (err: unknown) => ({ ok: false as const, err }),
    );
    try {
      await Promise.race([holding, moved.then((r) => { throw new Error('move ended early: ' + JSON.stringify(r)); })]);
      const pub = publish(w, LOCK1);
      // the publication queues behind the move: on the period (new order) or on the appointment row (old order)
      await waitFor(async () => {
        const blocked = await owner`
          select 1 from pg_stat_activity
          where usename = 'app_worker_authenticator' and wait_event_type = 'Lock' and query ilike '%worker_%_period%'`;
        return blocked.length > 0;
      });
      release();
      const outcome = await moved;
      expect(outcome.ok ? 'ok' : String((outcome.err as { cause?: { code?: string; message?: string } }).cause?.code ?? outcome.err) + ' ' + String((outcome.err as { cause?: { message?: string } }).cause?.message)).toBe('ok');
      expect(await pub).toEqual({ published: 1, failed: 0 });
    } finally {
      release();
      await moved;
    }
    // the move landed first, so the publication reflects the moved interval
    const [row] = await owner`
      select a.starts_at, a.version::int as version, w.starts_at as w_start, w.ends_at as w_end
      from app.appointments a left join app.published_availability_windows w on w.id = a.availability_window_id
      where a.id = ${apptId}`;
    expect(iso(row!['starts_at'])).toBe('2026-01-05T10:00:00Z');
    expect(row!['version']).toBe(2);
    expect(row!['w_start']).not.toBeNull();
    expect(new Date(row!['w_start'] as Date).getTime()).toBeLessThanOrEqual(Date.parse('2026-01-05T10:00:00Z'));
    expect(new Date(row!['w_end'] as Date).getTime()).toBeGreaterThanOrEqual(Date.parse('2026-01-05T11:00:00Z'));
  });
});

async function waitFor(check: () => Promise<boolean>, timeoutMs = 10_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error('waitFor: condition not met');
    await new Promise((r) => setTimeout(r, 25));
  }
}
