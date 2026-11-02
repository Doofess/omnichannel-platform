import { randomUUID } from 'node:crypto';
import { render } from '@omni/booking-domain';
import { Temporal } from 'temporal-polyfill';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { owner, roleUrl } from '../../../tests/integration/db/support/db.js';
import { publishPeriod, seedMemberActor, seedPackage, seedPeriod, seedStaffActor, type Actor } from '../../../tests/integration/db/support/fixtures.js';
import { createDb } from '../src/db/client.js';
import { processOutbox } from '../src/worker/outbox.js';
import { emitDueReminders } from '../src/worker/reminders.js';
import { addProfile, addWindow, assignTrainer, at, seedBookingWorld, type BookingWorld, type MemberPerson, type Person } from './support/booking.js';
import { testApp, tokenFor } from './support/harness.js';

// Plan 4, Task 4: reminder emission and the reminder.due handler, against the real database. Bookings, moves and cancels
// go through the API (pinned clock); the emitter and the outbox worker run as app_worker with an injected clock, so each
// test moves `workerNow` to the instant it wants to examine. Every pass is scoped to the world's branch (shared database).

const { app, db } = testApp({ now: () => new Date('2027-01-03T06:00:00Z') });
const wdb = createDb(roleUrl('app_worker_authenticator', 'local-only-worker'), { max: 8 });
const BASE = Temporal.Instant.from('2027-01-03T06:00:30Z');
let workerNow = BASE;
const clock = async (): Promise<Temporal.Instant> => workerNow;

let w: BookingWorld;

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const WED = '2027-01-06';
const THU = '2027-01-07';
const T = (s: string): Temporal.Instant => Temporal.Instant.from(s);
const iso = (s: string): string => T(s).toString();
/** `hours` before `start`, plus 30 s: just after that reminder's nominal time. */
const justAfter = (start: string, hours: number): Temporal.Instant => T(start).subtract({ hours }).add({ seconds: 30 });

beforeAll(async () => {
  w = await seedBookingWorld();
  await owner`update app.outbox_events set state = 'processed', processed_at = now() where branch_id = ${w.b.branchId}::uuid`;
  for (const day of [WED, THU]) {
    await addWindow(w.b, w.perA1, w.trainerA.staffId, at(day, '08:00'), at(day, '22:00'));
  }
}, 180_000);
// Each test starts with no live jobs: a later clock would otherwise settle the earlier tests' leftover jobs and skew counts.
afterEach(async () => {
  await owner`
    update app.reminder_jobs set state = 'obsolete', reason_code = 'superseded'
    where branch_id = ${w.b.branchId}::uuid and state = 'scheduled'`;
});
afterAll(async () => {
  await db.$client.end({ timeout: 1 });
  await wdb.$client.end({ timeout: 1 });
});

// ------------------------------------------------------------------------------------------------------ fixtures

const slots = [
  ...[9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21].map((h): [string, number] => [WED, h]),
  ...[9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21].map((h): [string, number] => [THU, h]),
];
let nextSlot = 0;
/** A fresh one-hour start of trainer A, later than every earlier one. */
function slot(): string {
  const [day, hour] = slots[nextSlot++]!;
  return at(day, `${String(hour).padStart(2, '0')}:00`);
}

type Seeded = MemberPerson & { customerId: string };
async function newMember(): Promise<Seeded> {
  const m = (await seedMemberActor(w.b)) as MemberPerson;
  await assignTrainer(w.b, m.memberId, w.trainerA.staffId);
  await seedPackage(w.b, m.memberId, { count: 3 });
  const [c] = await owner`select customer_id::text as c from app.member_records where id = ${m.memberId}`;
  return Object.assign(m, { customerId: c!['c'] as string });
}
const memberName = (m: Seeded): string => `member-${m.customerId}`;
const staffName = (p: Person): string => `staff-${p.staffId}`;

async function http(method: string, path: string, actor: Actor, role: string, body: Json): Promise<{ status: number; body: Json }> {
  const res = await app.request(`/api/v1/branches/${w.b.branchId}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${await tokenFor(actor)}`,
      'content-type': 'application/json',
      'x-acting-role': role,
      'idempotency-key': randomUUID(),
    },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: (await res.json()) as Json };
}
/** A manager books a package-funded session for the member; returns the appointment id. */
async function book(m: Seeded, startsAt: string): Promise<string> {
  const res = await http('POST', '/appointments', w.manager, 'manager', {
    member_id: m.memberId,
    provider_staff_id: w.trainerA.staffId,
    appointment_type_id: w.typeT,
    starts_at: startsAt,
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body['data']['id'] as string;
}
async function trainerMove(id: string, version: number, startsAt: string): Promise<void> {
  const res = await http('POST', `/appointments/${id}/move`, w.trainerA, 'trainer', {
    starts_at: startsAt, expected_version: version, confirmed: false, reason: 'rescheduled',
  });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
}
async function trainerCancel(id: string, version: number): Promise<void> {
  const res = await http('POST', `/appointments/${id}/cancel`, w.trainerA, 'trainer', {
    expected_version: version, confirmed: true, reason: 'member is ill', return_credit: false,
  });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
}

const run = () => processOutbox(wdb, clock, randomUUID(), 50, { branchId: w.b.branchId });
const emit = () => emitDueReminders(wdb, clock, randomUUID(), 50, { branchId: w.b.branchId });
/** Books, then lets the outbox worker plan the reminder jobs (at BASE). */
async function bookAndPlan(m: Seeded, startsAt = slot()): Promise<string> {
  const id = await book(m, startsAt);
  workerNow = BASE;
  expect(await run()).toMatchObject({ failed: 0 });
  return id;
}

const TS = `'YYYY-MM-DD"T"HH24:MI:SS"Z"'`;
async function jobsOf(appointmentId: string) {
  return owner.unsafe(
    `select kind, state, reason_code, appointment_version::int as v, emitted_event_id::text as event,
            to_char(deliver_after at time zone 'UTC', ${TS}) as deliver
     from app.reminder_jobs where appointment_id = $1 order by appointment_version, kind`,
    [appointmentId],
  );
}
async function reminderEvents(appointmentId: string) {
  return owner.unsafe(
    `select id::text as id, aggregate_version::int as v, payload, dedup_key, state
     from app.outbox_events where aggregate_id = $1 and event_kind = 'reminder.due' order by aggregate_version, dedup_key`,
    [appointmentId],
  );
}
async function reminderInbox(appointmentId: string) {
  return owner.unsafe(
    `select recipient_member_id::text as member, recipient_staff_id::text as staff, template_key, template_args, target_kind,
            kind, source_event_id::text as src, to_char(not_before at time zone 'UTC', ${TS}) as not_before
     from app.notification_inbox
     where target_id = $1 and template_key in ('reminder_24h', 'reminder_2h') order by template_key, recipient_member_id`,
    [appointmentId],
  );
}

// =============================================================================================================
describe('reminder emission', () => {
  it('a due job emits one event and both inbox rows', async () => {
    const m = await newMember();
    const start = slot();
    const id = await bookAndPlan(m, start);
    workerNow = justAfter(start, 24);
    expect(await emit()).toMatchObject({ emitted: 1, failed: 0 });

    const events = await reminderEvents(id);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      v: 1,
      state: 'pending',
      dedup_key: `reminder:${id}:1:member_24h`,
      payload: { appointment_id: id, appointment_version: 1, kind: 'member_24h' },
    });
    const jobs = await jobsOf(id);
    expect(jobs.map((j) => [j['kind'], j['state']])).toEqual([['member_24h', 'emitted'], ['member_2h', 'scheduled']]);
    expect(jobs[0]!['event']).toBe(events[0]!['id']);
    expect(events[0]!['payload']['job_id']).toBeTypeOf('string');
    expect(await reminderInbox(id)).toHaveLength(0); // the inbox rows come with the event

    expect(await run()).toMatchObject({ failed: 0 });
    const inbox = await reminderInbox(id);
    expect(inbox).toHaveLength(2);
    const forMember = inbox.find((r) => r['member'] === m.memberId)!;
    const forProvider = inbox.find((r) => r['staff'] === w.trainerA.staffId)!;
    expect(forMember).toMatchObject({
      template_key: 'reminder_24h',
      kind: 'appointment',
      target_kind: 'appointment',
      src: events[0]!['id'],
      not_before: jobs[0]!['deliver'],
      template_args: { appointment_kind: 'trainer_session', counterpart_name: staffName(w.trainerA), starts_at: iso(start) },
    });
    expect(forProvider).toMatchObject({
      template_key: 'reminder_24h',
      not_before: jobs[0]!['deliver'],
      template_args: { appointment_kind: 'trainer_session', counterpart_name: memberName(m), starts_at: iso(start) },
    });
    // a second pass changes nothing
    expect(await emit()).toMatchObject({ emitted: 0 });
    expect(await run()).toMatchObject({ processed: 0 });
    expect(await reminderInbox(id)).toHaveLength(2);
  });

  it('a job held to 07:00 is not emitted at 06:59 and is emitted at 07:00', async () => {
    // 08:00 start: the 2 h reminder is nominally due at 06:00, inside quiet hours, so it is held to 07:00 (D109, D174).
    const m = await newMember();
    const start = at(WED, '08:00');
    const id = await bookAndPlan(m, start);
    const held = (await jobsOf(id)).find((j) => j['kind'] === 'member_2h')!;
    expect(held).toMatchObject({ state: 'scheduled', deliver: '2027-01-06T05:00:00Z' }); // 07:00 local

    workerNow = T('2027-01-06T04:59:00Z'); // 06:59 local
    await emit();
    expect(await run()).toMatchObject({ failed: 0 });
    expect((await jobsOf(id)).find((j) => j['kind'] === 'member_2h')).toMatchObject({ state: 'scheduled' });
    expect((await reminderInbox(id)).filter((r) => r['template_key'] === 'reminder_2h')).toHaveLength(0);

    workerNow = T('2027-01-06T05:00:00Z'); // 07:00 local
    expect(await emit()).toMatchObject({ emitted: 1 });
    expect(await run()).toMatchObject({ failed: 0 });
    expect((await jobsOf(id)).find((j) => j['kind'] === 'member_2h')).toMatchObject({ state: 'emitted' });
    const rows = (await reminderInbox(id)).filter((r) => r['template_key'] === 'reminder_2h');
    expect(rows).toHaveLength(2);
    for (const r of rows) expect(r['not_before']).toBe('2027-01-06T05:00:00Z');
  });

  it("appointment moved after planning → old job obsolete, new version's job emits at the new time", async () => {
    const m = await newMember();
    const from = slot();
    const to = slot();
    const id = await bookAndPlan(m, from);
    await trainerMove(id, 1, to); // the move's event is not processed yet: the v1 jobs are still scheduled

    workerNow = justAfter(from, 24);
    expect(await emit()).toMatchObject({ emitted: 0, obsolete: 1 });
    expect((await jobsOf(id))[0]).toMatchObject({ v: 1, kind: 'member_24h', state: 'obsolete', reason_code: 'superseded' });
    expect(await reminderEvents(id)).toHaveLength(0);

    expect(await run()).toMatchObject({ failed: 0 }); // plans the v2 jobs
    expect((await jobsOf(id)).filter((j) => j['v'] === 2).map((j) => [j['kind'], j['state']])).toEqual([
      ['member_24h', 'scheduled'],
      ['member_2h', 'scheduled'],
    ]);
    workerNow = justAfter(to, 24);
    expect(await emit()).toMatchObject({ emitted: 1 });
    expect(await run()).toMatchObject({ failed: 0 });
    const events = await reminderEvents(id);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ v: 2, dedup_key: `reminder:${id}:2:member_24h` });
    const inbox = await reminderInbox(id);
    expect(inbox).toHaveLength(2);
    for (const r of inbox) expect(r['template_args']).toMatchObject({ starts_at: iso(to) });
  });

  it('cancelled → obsolete', async () => {
    const m = await newMember();
    const start = slot();
    const id = await bookAndPlan(m, start);
    await trainerCancel(id, 1);
    workerNow = justAfter(start, 24);
    expect(await emit()).toMatchObject({ emitted: 0, obsolete: 1 });
    expect((await jobsOf(id))[0]).toMatchObject({ kind: 'member_24h', state: 'obsolete', reason_code: 'cancelled' });
    expect(await reminderEvents(id)).toHaveLength(0);
    expect(await run()).toMatchObject({ failed: 0 });
    expect(await reminderInbox(id)).toHaveLength(0);
  });

  it('worker first runs after the start → dropped late_at_start, no inbox row', async () => {
    const m = await newMember();
    const start = slot();
    const id = await bookAndPlan(m, start);
    workerNow = T(start).add({ minutes: 1 });
    expect(await emit()).toMatchObject({ emitted: 0, dropped: 2 });
    expect((await jobsOf(id)).map((j) => [j['kind'], j['state'], j['reason_code']])).toEqual([
      ['member_24h', 'dropped', 'late_at_start'],
      ['member_2h', 'dropped', 'late_at_start'],
    ]);
    expect(await reminderEvents(id)).toHaveLength(0);
    expect(await run()).toMatchObject({ failed: 0 });
    expect(await reminderInbox(id)).toHaveLength(0);
  });

  it('two emitters in parallel → one event', async () => {
    const m = await newMember();
    const start = slot();
    const id = await bookAndPlan(m, start);
    workerNow = justAfter(start, 24);
    const results = await Promise.all([emit(), emit(), emit(), emit()]);
    expect(results.reduce((n, r) => n + r.emitted, 0)).toBe(1);
    expect(results.reduce((n, r) => n + r.failed, 0)).toBe(0);
    expect(await reminderEvents(id)).toHaveLength(1);
    expect(await run()).toMatchObject({ failed: 0 });
    expect(await reminderInbox(id)).toHaveLength(2);
  });

  it('provider reassigned away after planning → provider still gets it if still provider', async () => {
    // the member's trainer assignment ends, but the appointment's provider is unchanged: it is the provider's own session
    const m = await newMember();
    const start = slot();
    const id = await bookAndPlan(m, start);
    await owner`update app.trainer_assignments set valid_until = now() where member_id = ${m.memberId}::uuid`;
    workerNow = justAfter(start, 24);
    expect(await emit()).toMatchObject({ emitted: 1 });
    expect(await run()).toMatchObject({ failed: 0 });
    const inbox = await reminderInbox(id);
    expect(inbox.map((r) => [r['member'], r['staff']]).sort()).toEqual(
      [[m.memberId, null], [null, w.trainerA.staffId]].sort(),
    );
  });

  it('member account revoked → member row skipped, provider row created', async () => {
    const m = await newMember();
    const start = slot();
    const id = await bookAndPlan(m, start);
    await owner`update app.app_accounts set access_state = 'disabled' where id = ${m.accountId}::uuid`;
    workerNow = justAfter(start, 24);
    expect(await emit()).toMatchObject({ emitted: 1 });
    expect(await run()).toMatchObject({ failed: 0 });
    const inbox = await reminderInbox(id);
    expect(inbox).toHaveLength(1);
    expect(inbox[0]).toMatchObject({ member: null, staff: w.trainerA.staffId, template_key: 'reminder_24h' });
  });

  it('a provider whose staff account is disabled gets no reminder row', async () => {
    const m = await newMember();
    const start = slot();
    const id = await bookAndPlan(m, start);
    await owner`update app.app_accounts set access_state = 'disabled' where id = ${w.trainerA.accountId}::uuid`;
    try {
      workerNow = justAfter(start, 24);
      expect(await emit()).toMatchObject({ emitted: 1 });
      expect(await run()).toMatchObject({ failed: 0 });
      const inbox = await reminderInbox(id);
      expect(inbox).toHaveLength(1);
      expect(inbox[0]).toMatchObject({ member: m.memberId, staff: null, template_key: 'reminder_24h' });
    } finally {
      await owner`update app.app_accounts set access_state = 'enabled' where id = ${w.trainerA.accountId}::uuid`;
    }
  });

  it('provider loses the branch grant after planning → member still reminded, provider row skipped (Codex T4)', async () => {
    const m = await newMember();
    const start = slot();
    const id = await bookAndPlan(m, start);
    await owner`update app.staff_role_grants set revoked_at = now() where staff_id = ${w.trainerA.staffId}::uuid and revoked_at is null`;
    try {
      workerNow = justAfter(start, 24);
      expect(await emit()).toMatchObject({ emitted: 1 });
      expect(await run()).toMatchObject({ failed: 0 });
      const inbox = await reminderInbox(id);
      expect(inbox).toHaveLength(1);
      expect(inbox[0]).toMatchObject({ member: m.memberId, staff: null, template_key: 'reminder_24h' });
    } finally {
      await owner`update app.staff_role_grants set revoked_at = null where staff_id = ${w.trainerA.staffId}::uuid`;
    }
  });
});

// ------------------------------------------------------------------------------------------------ provider lock (plan 5, Task 4)

// Period 2027-02-07 (Sunday): the reminder is Wednesday 2027-02-03 18:00 local (16:00Z), the lock Friday 2027-02-05 12:00 local (10:00Z).
const LOCK_REMINDER = T('2027-02-03T16:00:00Z');
const LOCK_AT = T('2027-02-05T10:00:00Z');

// The consultant week 2027-02-14 (weekly_ahead, D183) has the same instants: reminder 11 days and lock 9 days before it.
async function lockJob(kind: 'trainer' | 'consultant' = 'trainer'): Promise<{ staffId: string; profileId: string; periodId: string; jobId: string }> {
  const trainer = (await seedStaffActor(w.b, kind, { write: true })) as Person;
  const profileId = await addProfile(w.b, trainer.staffId, kind);
  const periodId = await seedPeriod(w.b, profileId, kind === 'trainer' ? '2027-02-07' : '2027-02-14');
  const [job] = await owner`
    insert into app.reminder_jobs (organization_id, branch_id, period_id, kind, nominal_due_at, deliver_after, state)
    select organization_id, branch_id, id, 'provider_lock', lock_reminder_at, lock_reminder_at, 'scheduled'
    from app.availability_periods where id = ${periodId}
    returning id::text as id`;
  return { staffId: trainer.staffId, profileId, periodId, jobId: job!['id'] as string };
}
const lockJobRow = async (jobId: string) => {
  const [r] = await owner`select state, reason_code, emitted_event_id::text as event from app.reminder_jobs where id = ${jobId}::uuid`;
  return { ...r! };
};
const lockEvents = async (periodId: string) =>
  owner`select payload, dedup_key, aggregate_kind from app.outbox_events where aggregate_id = ${periodId}::uuid and event_kind = 'reminder.due'`;
const lockInbox = async (periodId: string) =>
  owner`select recipient_member_id::text as member, recipient_staff_id::text as staff, template_key, template_args, target_kind, kind
        from app.notification_inbox where target_id = ${periodId}::uuid and template_key = 'provider_lock_reminder'`;

describe('provider lock reminder', () => {
  it('reaches the trainer on Wednesday 18:00 and nobody else', async () => {
    const j = await lockJob();
    workerNow = LOCK_REMINDER.add({ seconds: 30 });
    expect(await emit()).toMatchObject({ emitted: 1 });
    expect(await lockJobRow(j.jobId)).toMatchObject({ state: 'emitted' });
    const events = await lockEvents(j.periodId);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      aggregate_kind: 'availability_period',
      dedup_key: `reminder:period:${j.periodId}:provider_lock`,
      payload: { job_id: j.jobId, period_id: j.periodId, kind: 'provider_lock' },
    });
    expect(await run()).toMatchObject({ failed: 0 });
    const inbox = await lockInbox(j.periodId);
    expect(inbox).toHaveLength(1);
    expect(inbox[0]).toMatchObject({ member: null, staff: j.staffId, template_key: 'provider_lock_reminder', target_kind: 'period' });
    const args = inbox[0]!['template_args'] as Json;
    expect(args['period_kind']).toBeUndefined();
    expect(T(args['locks_at']).toString()).toBe(LOCK_AT.toString());
    const copy = render('provider_lock_reminder', { period_start: T(args['period_start']), locks_at: LOCK_AT }, { language: 'he', form: 'slash' });
    expect(copy.title).toContain('הזמינות ננעלת');
  });

  it('reaches a consultant for a weekly_ahead period at its Wednesday 18:00, 11 days before the week', async () => {
    const j = await lockJob('consultant');
    expect(await lockJobRow(j.jobId)).toMatchObject({ state: 'scheduled' });
    workerNow = LOCK_REMINDER.add({ seconds: 30 });
    expect(await emit()).toMatchObject({ emitted: 1 });
    expect(await run()).toMatchObject({ failed: 0 });
    const inbox = await lockInbox(j.periodId);
    expect(inbox).toHaveLength(1);
    expect(inbox[0]).toMatchObject({ member: null, staff: j.staffId, template_key: 'provider_lock_reminder' });
    const args = inbox[0]!['template_args'] as Json;
    expect(args['period_kind']).toBeUndefined();
    expect(T(args['period_start']).toString()).toBe(T('2027-02-13T22:00:00Z').toString());
    expect(T(args['locks_at']).toString()).toBe(LOCK_AT.toString());
    const copy = render('provider_lock_reminder', { period_start: T(args['period_start']), locks_at: LOCK_AT }, { language: 'he', form: 'slash' });
    expect(copy.title).toContain('הזמינות ננעלת');
  });

  it('period already published → obsolete/locked, no event, no notice', async () => {
    const j = await lockJob();
    await publishPeriod(w.b, j.periodId);
    workerNow = LOCK_REMINDER.add({ seconds: 30 });
    expect(await emit()).toMatchObject({ emitted: 0, obsolete: 1 });
    expect(await lockJobRow(j.jobId)).toMatchObject({ state: 'obsolete', reason_code: 'locked' });
    expect(await lockEvents(j.periodId)).toHaveLength(0);
    expect(await lockInbox(j.periodId)).toHaveLength(0);
  });

  it('still draft but the lock instant has passed → obsolete/locked', async () => {
    const j = await lockJob();
    workerNow = LOCK_AT.add({ seconds: 1 });
    expect(await emit()).toMatchObject({ emitted: 0, obsolete: 1 });
    expect(await lockJobRow(j.jobId)).toMatchObject({ state: 'obsolete', reason_code: 'locked' });
  });

  it('published between emission and handling → no notice', async () => {
    const j = await lockJob();
    workerNow = LOCK_REMINDER.add({ seconds: 30 });
    expect(await emit()).toMatchObject({ emitted: 1 });
    await publishPeriod(w.b, j.periodId);
    await owner`update app.outbox_events set state = 'processed', processed_at = now() where branch_id = ${w.b.branchId}::uuid and state = 'pending' and event_kind <> 'reminder.due'`; // the fixture's publication event is not under test
    expect(await run()).toMatchObject({ failed: 0 });
    expect(await lockInbox(j.periodId)).toHaveLength(0);
  });

  it('no reminder for a disabled provider (inactive staff, or no live grant)', async () => {
    for (const how of ['inactive', 'grant'] as const) {
      const j = await lockJob();
      if (how === 'inactive') await owner`update app.staff_members set state = 'disabled' where id = ${j.staffId}::uuid`;
      else await owner`update app.staff_role_grants set revoked_at = now() where staff_id = ${j.staffId}::uuid and revoked_at is null`;
      workerNow = LOCK_REMINDER.add({ seconds: 30 });
      expect(await emit()).toMatchObject({ emitted: 1 });
      expect(await run()).toMatchObject({ failed: 0 });
      expect(await lockInbox(j.periodId), how).toHaveLength(0);
    }
  });
});
