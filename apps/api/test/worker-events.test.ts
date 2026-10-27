import { randomUUID } from 'node:crypto';
import { nextRetryAt } from '@omni/booking-domain';
import { sql } from 'drizzle-orm';
import { Temporal } from 'temporal-polyfill';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { owner, roleUrl } from '../../../tests/integration/db/support/db.js';
import {
  assignConsultant,
  seedMemberActor,
  seedPackage,
  seedStaffActor,
  type Actor,
} from '../../../tests/integration/db/support/fixtures.js';
import { createDb } from '../src/db/client.js';
import { withWorker } from '../src/worker/db.js';
import { HANDLERS, type Handlers } from '../src/worker/handlers.js';
import { processOutbox } from '../src/worker/outbox.js';
import { resolveRecipient } from '../src/worker/recipients.js';
import {
  addWindow,
  assignTrainer,
  at,
  seedBookingWorld,
  type BookingWorld,
  type MemberPerson,
  type Person,
} from './support/booking.js';
import { testApp, tokenFor } from './support/harness.js';

// Plan 4, Task 3: the outbox worker and the appointment event handlers, against the real database. Bookings, moves and
// cancels go through the API (pinned clock: Sunday 2027-01-03 08:00 local); the worker runs as app_worker through
// app_worker_authenticator with its own injected clock. Every pass is scoped to the world's branch, because the local
// database keeps events of other test files.

const NOW_ISO = '2027-01-03T06:00:00Z';
const { app, db } = testApp({ now: () => new Date(NOW_ISO) });
const wdb = createDb(roleUrl('app_worker_authenticator', 'local-only-worker'), { max: 6 });
let workerNow = Temporal.Instant.from('2027-01-03T06:00:30Z');
const clock = async (): Promise<Temporal.Instant> => workerNow;

let w: BookingWorld;
let w2: BookingWorld; // availability audiences and grant changes: tests that mutate staff or assignments

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
type Res = { status: number; body: Json };
const iso = (s: string): string => Temporal.Instant.from(s).toString();
const WED = '2027-01-06';
const THU = '2027-01-07';
const FRI = '2027-01-08';
const DRAFT_MON = '2027-01-11'; // trainer A's draft period, template window 09:00-12:00

beforeAll(async () => {
  [w, w2] = await Promise.all([seedBookingWorld(), seedBookingWorld()]);
  // the shared fixtures seed 'test_event' rows in each branch; they are not for this worker
  for (const world of [w, w2]) {
    await owner`update app.outbox_events set state = 'processed', processed_at = now() where branch_id = ${world.b.branchId}::uuid`;
  }
  for (const world of [w, w2]) {
    for (const day of [WED, THU]) {
      await addWindow(world.b, world.perA1, world.trainerA.staffId, at(day, '08:00'), at(day, '22:00'));
    }
    await addWindow(world.b, world.perA1, world.trainerA.staffId, at(FRI, '08:00'), at(FRI, '17:00'));
    await addWindow(world.b, world.perB1, world.trainerB.staffId, at(WED, '08:00'), at(WED, '22:00'));
  }
}, 180_000);
afterAll(async () => {
  await db.$client.end({ timeout: 1 });
  await wdb.$client.end({ timeout: 1 });
});

// ------------------------------------------------------------------------------------------------------ fixtures

const slotIndex = new Map<string, number>();
const slotHours = [
  ...[10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21].map((h): [string, number] => [WED, h]),
  ...[10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21].map((h): [string, number] => [THU, h]),
  ...[10, 11, 12, 13, 14, 15, 16].map((h): [string, number] => [FRI, h]),
];
const hh = (h: number): string => `${String(h).padStart(2, '0')}:00`;
/** A fresh one-hour start of trainer A inside the big published windows (never overlapping an earlier one). */
function slot(world: BookingWorld): string {
  const i = slotIndex.get(world.b.branchId) ?? 0;
  slotIndex.set(world.b.branchId, i + 1);
  const [day, hour] = slotHours[i]!;
  return at(day, hh(hour));
}
let bHour = 10;
/** A fresh start of trainer B in the Wednesday window (hand-off targets). */
const slotB = (): string => at(WED, hh(bHour++));
/** Draft-period starts of trainer A on Monday 2027-01-11 (window 09:00-12:00): a 90-minute session at 09:00, then 10:30. */
const DRAFT_EARLY = at(DRAFT_MON, '09:00');
const DRAFT_LATE = at(DRAFT_MON, '10:30');

type Seeded = MemberPerson & { pkgs: string[]; customerId: string };
async function newMember(world: BookingWorld, count: number | null = 3): Promise<Seeded> {
  const m = (await seedMemberActor(world.b)) as MemberPerson;
  await assignTrainer(world.b, m.memberId, world.trainerA.staffId);
  const pkgs: string[] = [];
  if (count !== null) pkgs.push(await seedPackage(world.b, m.memberId, { count }));
  const [c] = await owner`select customer_id::text as c from app.member_records where id = ${m.memberId}`;
  return Object.assign(m, { pkgs, customerId: c!['c'] as string });
}
const memberName = (m: Seeded): string => `member-${m.customerId}`;
const staffName = (p: Person): string => `staff-${p.staffId}`;

async function http(world: BookingWorld, method: string, path: string, actor: Actor, role: string, body: Json): Promise<Res> {
  const res = await app.request(`/api/v1/branches/${world.b.branchId}${path}`, {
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
const bookBody = (world: BookingWorld, m: { memberId: string }, startsAt: string, extra: Json = {}): Json => ({
  member_id: m.memberId,
  provider_staff_id: world.trainerA.staffId,
  appointment_type_id: world.typeT,
  starts_at: startsAt,
  ...extra,
});
/** A manager books a package-funded session for the member; returns the appointment id. */
async function staffBook(world: BookingWorld, m: Seeded, startsAt = slot(world), extra: Json = {}): Promise<string> {
  const res = await http(world, 'POST', '/appointments', world.manager, 'manager', bookBody(world, m, startsAt, extra));
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body['data']['id'] as string;
}
async function selfBook(world: BookingWorld, m: Seeded, startsAt = slot(world)): Promise<string> {
  const res = await http(world, 'POST', '/appointments', m, 'member', {
    provider_staff_id: world.trainerA.staffId,
    appointment_type_id: world.typeT,
    starts_at: startsAt,
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body['data']['id'] as string;
}
async function trainerMove(world: BookingWorld, id: string, version: number, startsAt: string, extra: Json = {}): Promise<void> {
  const res = await http(world, 'POST', `/appointments/${id}/move`, world.trainerA, 'trainer', {
    starts_at: startsAt, expected_version: version, confirmed: false, reason: 'rescheduled', ...extra,
  });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
}
async function trainerCancel(world: BookingWorld, id: string, version: number, returnCredit: boolean): Promise<void> {
  const res = await http(world, 'POST', `/appointments/${id}/cancel`, world.trainerA, 'trainer', {
    expected_version: version, confirmed: true, reason: 'member is ill', return_credit: returnCredit,
  });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
}

const run = (world: BookingWorld, opts: { handlers?: Handlers; limit?: number } = {}) =>
  processOutbox(wdb, clock, randomUUID(), opts.limit ?? 50, {
    branchId: world.b.branchId,
    ...(opts.handlers ? { handlers: opts.handlers } : {}),
  });

const TS = `'YYYY-MM-DD"T"HH24:MI:SS"Z"'`;
async function inboxOf(targetId: string) {
  return owner.unsafe(
    `select recipient_member_id::text as member, recipient_staff_id::text as staff, template_key, template_args,
            target_kind, target_id::text as target, kind, source_event_id::text as src,
            to_char(not_before at time zone 'UTC', ${TS}) as not_before
     from app.notification_inbox where target_id = $1 order by template_key, recipient_member_id, recipient_staff_id`,
    [targetId],
  );
}
async function jobsOf(appointmentId: string) {
  return owner.unsafe(
    `select kind, state, reason_code, appointment_version::int as v,
            to_char(nominal_due_at at time zone 'UTC', ${TS}) as nominal, to_char(deliver_after at time zone 'UTC', ${TS}) as deliver
     from app.reminder_jobs where appointment_id = $1 order by appointment_version, kind`,
    [appointmentId],
  );
}
async function eventsOf(appointmentId: string) {
  return owner.unsafe(
    `select id::text as id, event_kind, aggregate_version::int as v, payload_version::int as pv, payload, state, attempts::int as attempts,
            last_error_code, dedup_key, to_char(occurred_at at time zone 'UTC', ${TS}) as occurred,
            to_char(available_at at time zone 'UTC', ${TS}) as available, to_char(processed_at at time zone 'UTC', ${TS}) as processed
     from app.outbox_events where aggregate_id = $1 order by aggregate_version, event_kind`,
    [appointmentId],
  );
}
const keys = (rows: Json[]): string[] => rows.map((r) => r['template_key'] as string);

// =============================================================================================================
describe('appointment.created', () => {
  it('staff booking: a member inbox row (no member name) and two reminder jobs', async () => {
    const m = await newMember(w);
    const start = slot(w);
    const id = await staffBook(w, m, start);
    expect(await run(w)).toMatchObject({ failed: 0 });
    const inbox = await inboxOf(id);
    expect(inbox).toHaveLength(1);
    expect(inbox[0]).toMatchObject({
      member: m.memberId,
      staff: null,
      template_key: 'appointment_booked_by_staff',
      target_kind: 'appointment',
      target: id,
      not_before: '2027-01-03T06:00:30Z',
      template_args: { appointment_kind: 'trainer_session', provider_name: staffName(w.trainerA), starts_at: iso(start) },
    });
    expect(JSON.stringify(inbox[0]!['template_args'])).not.toContain(memberName(m));
    const jobs = await jobsOf(id);
    expect(jobs).toEqual([
      expect.objectContaining({ kind: 'member_24h', state: 'scheduled', v: 1, nominal: '2027-01-05T08:00:00Z', deliver: '2027-01-05T08:00:00Z' }),
      expect.objectContaining({ kind: 'member_2h', state: 'scheduled', v: 1, nominal: '2027-01-06T06:00:00Z', deliver: '2027-01-06T06:00:00Z' }),
    ]);
    const [ev] = await eventsOf(id);
    expect(ev).toMatchObject({ event_kind: 'appointment.created', state: 'processed', processed: '2027-01-03T06:00:30Z' });
  });

  it('member self-booking: a trainer inbox row, no member notice', async () => {
    const m = await newMember(w);
    const start = slot(w);
    const id = await selfBook(w, m, start);
    await run(w);
    const inbox = await inboxOf(id);
    expect(inbox).toHaveLength(1);
    expect(inbox[0]).toMatchObject({
      member: null,
      staff: w.trainerA.staffId,
      template_key: 'trainee_self_booked',
      target_kind: 'appointment',
      template_args: { member_name: memberName(m), starts_at: iso(start) },
    });
    expect(await jobsOf(id)).toHaveLength(2);
  });

  it('outbox instants are the post-lock clock reading; created is payload version 2 with funding and usable_after', async () => {
    const m = await newMember(w, 3);
    const id = await staffBook(w, m);
    const [ev] = await eventsOf(id);
    expect(ev).toMatchObject({ pv: 2, occurred: NOW_ISO, available: NOW_ISO });
    expect(ev!['payload']).toEqual({
      appointment_id: id,
      member_id: m.memberId,
      funded_by: 'package',
      usable_after: 2,
      partner_member_id: null,
      partner_usable_after: null,
    });
    await trainerMove(w, id, 1, slot(w));
    await trainerCancel(w, id, 2, true);
    for (const e of await eventsOf(id)) expect(e).toMatchObject({ occurred: NOW_ISO, available: NOW_ISO });
  });

  it('booking leaving 1 workout: credit.threshold event, then member credit_low_1; leaving 0: credit_low_0', async () => {
    const m1 = await newMember(w, 2);
    const id1 = await staffBook(w, m1);
    await run(w);
    const derived = (await eventsOf(id1)).filter((e) => e['event_kind'] === 'credit.threshold');
    expect(derived).toHaveLength(1);
    expect(derived[0]).toMatchObject({ dedup_key: `credit.threshold:${id1}`, state: 'pending' });
    await run(w);
    const rows = (await inboxOf(id1)).filter((r) => r['template_key'].startsWith('credit_low'));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ member: m1.memberId, template_key: 'credit_low_1', template_args: { usable: 1 }, target_kind: 'appointment' });

    const m0 = await newMember(w, 1);
    const id0 = await staffBook(w, m0);
    await run(w);
    await run(w);
    const rows0 = (await inboxOf(id0)).filter((r) => r['template_key'].startsWith('credit_low'));
    expect(rows0).toHaveLength(1);
    expect(rows0[0]).toMatchObject({ template_key: 'credit_low_0', template_args: { usable: 0 } });
  });

  it('cancel then rebook to 1 again: a second credit_low_1 (D175)', async () => {
    const m = await newMember(w, 2);
    const first = await staffBook(w, m);
    await run(w);
    await run(w);
    await trainerCancel(w, first, 1, true);
    const second = await staffBook(w, m);
    await run(w);
    await run(w);
    const all = [...(await inboxOf(first)), ...(await inboxOf(second))].filter((r) => r['template_key'] === 'credit_low_1');
    expect(all).toHaveLength(2);
    expect(new Set(all.map((r) => r['src'])).size).toBe(2);
    expect(all.every((r) => r['member'] === m.memberId)).toBe(true);
  });

  it('override-funded booking: no threshold event', async () => {
    const m = await newMember(w, null);
    const id = await staffBook(w, m, DRAFT_LATE, { credit_override: { reason: 'manager approved a one-off session' } });
    const [ev] = await eventsOf(id);
    expect(ev!['payload']).toMatchObject({ funded_by: 'override', usable_after: 0 });
    await run(w);
    await run(w);
    expect((await eventsOf(id)).map((e) => e['event_kind'])).toEqual(['appointment.created']);
    expect(keys(await inboxOf(id))).toEqual(['appointment_booked_by_staff']);
    await trainerCancel(w, id, 1, false); // frees the draft slot for the next test
  });

  it('a consultant meeting is staff-booked: payload funded_by package, member notice names the meeting kind', async () => {
    const m = await newMember(w, null);
    await seedPackage(w.b, m.memberId, { count: 3, kind: 'counselling' });
    await assignConsultant(w.b, m.memberId, w.consultant.staffId);
    const res = await http(w, 'POST', '/appointments', w.receptionist, 'receptionist', {
      member_id: m.memberId,
      provider_staff_id: w.consultant.staffId,
      appointment_type_id: w.typeC,
      starts_at: at(WED, '09:00'),
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const id = res.body['data']['id'] as string;
    expect((await eventsOf(id))[0]!['payload']).toMatchObject({ funded_by: 'package', usable_after: 2 });
    await run(w);
    const inbox = await inboxOf(id);
    expect(inbox).toHaveLength(1);
    expect(inbox[0]).toMatchObject({
      template_key: 'appointment_booked_by_staff',
      template_args: { appointment_kind: 'consultant_meeting', provider_name: staffName(w.consultant) },
    });
    // the cancel of a funded meeting carries the credit outcome, like a trainer session
    const cancel = await http(w, 'POST', `/appointments/${id}/cancel`, w.receptionist, 'receptionist', {
      expected_version: 1, confirmed: true, reason: 'moved to another day', return_credit: true,
    });
    expect(cancel.status, JSON.stringify(cancel.body)).toBe(200);
    await run(w);
    const rows = (await inboxOf(id)).filter((r) => r['template_key'] === 'appointment_cancelled');
    expect(rows).toHaveLength(1);
    expect(rows[0]!['template_args']).toMatchObject({ appointment_kind: 'consultant_meeting', credit_outcome: 'returned' });
  });
});

// =============================================================================================================
describe('appointment.moved, appointment.duration_changed, appointment.cancelled', () => {
  it('move by staff: old jobs obsolete, new jobs planned for the new version, member notice', async () => {
    const m = await newMember(w);
    const from = slot(w);
    const to = slot(w);
    const id = await staffBook(w, m, from);
    await run(w);
    await trainerMove(w, id, 1, to);
    await run(w);
    const jobs = await jobsOf(id);
    expect(jobs.map((j) => [j['v'], j['kind'], j['state']])).toEqual([
      [1, 'member_24h', 'obsolete'],
      [1, 'member_2h', 'obsolete'],
      [2, 'member_24h', 'scheduled'],
      [2, 'member_2h', 'scheduled'],
    ]);
    const moved = (await inboxOf(id)).filter((r) => r['template_key'] === 'appointment_moved');
    expect(moved).toHaveLength(1);
    expect(moved[0]).toMatchObject({
      member: m.memberId,
      template_args: { appointment_kind: 'trainer_session', provider_name: staffName(w.trainerA), from: iso(from), to: iso(to) },
    });
  });

  it('a late appointment.created for a moved appointment plans its jobs already obsolete', async () => {
    const m = await newMember(w);
    const id = await staffBook(w, m);
    await trainerMove(w, id, 1, slot(w));
    // the created event is handled after the move event
    await owner`update app.outbox_events set available_at = available_at + interval '1 minute'
                where aggregate_id = ${id} and event_kind = 'appointment.created'`;
    workerNow = Temporal.Instant.from('2027-01-03T06:00:30Z');
    await run(w);
    expect((await jobsOf(id)).map((j) => [j['v'], j['state']])).toEqual([[2, 'scheduled'], [2, 'scheduled']]);
    workerNow = Temporal.Instant.from('2027-01-03T06:05:00Z');
    await run(w);
    expect((await jobsOf(id)).map((j) => [j['v'], j['state']])).toEqual([
      [1, 'obsolete'], [1, 'obsolete'], [2, 'scheduled'], [2, 'scheduled'],
    ]);
    workerNow = Temporal.Instant.from('2027-01-03T06:00:30Z');
  });

  it('duration change by staff: member notice with the new minutes; jobs replanned', async () => {
    const m = await newMember(w);
    const start = DRAFT_EARLY;
    const id = await staffBook(w, m, start);
    await run(w);
    const res = await http(w, 'PATCH', `/appointments/${id}/duration`, w.trainerA, 'trainer', {
      duration_minutes: 90, expected_version: 1, confirmed: true, reason: 'longer session',
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    await run(w);
    const rows = (await inboxOf(id)).filter((r) => r['template_key'] === 'appointment_duration_changed');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      member: m.memberId,
      template_args: { appointment_kind: 'trainer_session', provider_name: staffName(w.trainerA), starts_at: iso(start), duration_minutes: 90 },
    });
    expect((await jobsOf(id)).filter((j) => j['v'] === 2)).toHaveLength(2);
  });

  it('hand-off: member moved notice, old trainer handed_over_from_you, receiving trainer handed_over_to_you', async () => {
    const m = await newMember(w);
    const from = slot(w);
    const to = slotB();
    const id = await staffBook(w, m, from);
    await run(w);
    await owner.unsafe(`update app.staff_members set form_of_address = 'feminine' where id = $1`, [w.trainerB.staffId]);
    await trainerMove(w, id, 1, to, { provider_staff_id: w.trainerB.staffId, confirmed: true });
    await run(w);
    const rows = (await inboxOf(id)).filter((r) => r['template_key'] !== 'appointment_booked_by_staff');
    const by = Object.fromEntries(rows.map((r) => [r['template_key'], r]));
    expect(Object.keys(by).sort()).toEqual(['appointment_handed_over_from_you', 'appointment_handed_over_to_you', 'appointment_moved']);
    expect(by['appointment_moved']).toMatchObject({
      member: m.memberId,
      template_args: { provider_name: staffName(w.trainerB), from: iso(from), to: iso(to) },
    });
    expect(by['appointment_handed_over_from_you']).toMatchObject({
      staff: w.trainerA.staffId,
      template_args: {
        member_name: memberName(m),
        other_trainer_name: staffName(w.trainerB),
        other_trainer_form: 'feminine',
        starts_at: iso(to),
      },
    });
    expect(by['appointment_handed_over_to_you']).toMatchObject({
      staff: w.trainerB.staffId,
      template_args: { member_name: memberName(m), other_trainer_name: staffName(w.trainerA), starts_at: iso(to) },
    });
    await owner.unsafe(`update app.staff_members set form_of_address = null where id = $1`, [w.trainerB.staffId]);
  });

  it('a substitute trainer who hands a session to another trainer is told (handed_over_from_you)', async () => {
    const m = await newMember(w); // assigned to trainer A; trainer B is a substitute provider of one session
    const from = slotB();
    const to = slot(w);
    const id = await staffBook(w, m, from, { provider_staff_id: w.trainerB.staffId });
    await run(w);
    const res = await http(w, 'POST', `/appointments/${id}/move`, w.manager, 'manager', {
      starts_at: to, expected_version: 1, confirmed: true, reason: 'rescheduled', provider_staff_id: w.trainerA.staffId,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    await run(w);
    const told = (await inboxOf(id)).filter((r) => r['template_key'] === 'appointment_handed_over_from_you');
    expect(told).toHaveLength(1);
    expect(told[0]).toMatchObject({
      staff: w.trainerB.staffId,
      template_args: {
        member_name: memberName(m),
        other_trainer_name: staffName(w.trainerA),
        other_trainer_form: 'slash', // trainer A never chose a form of address
        starts_at: iso(to),
      },
    });
  });

  it('cancel: jobs obsolete and a member notice with the credit outcome (returned, kept, override_reversed)', async () => {
    const start = slot(w);
    const m = await newMember(w);
    const id = await staffBook(w, m, start);
    await run(w);
    await trainerCancel(w, id, 1, true);
    await run(w);
    expect((await jobsOf(id)).map((j) => j['state'])).toEqual(['obsolete', 'obsolete']);
    const rows = (await inboxOf(id)).filter((r) => r['template_key'] === 'appointment_cancelled');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      member: m.memberId,
      template_args: { appointment_kind: 'trainer_session', provider_name: staffName(w.trainerA), starts_at: iso(start), credit_outcome: 'returned' },
    });

    const m2 = await newMember(w);
    const id2 = await staffBook(w, m2);
    await trainerCancel(w, id2, 1, false);
    const m3 = await newMember(w, null);
    const id3 = await staffBook(w, m3, DRAFT_LATE, { credit_override: { reason: 'manager approved a one-off session' } });
    await trainerCancel(w, id3, 1, false);
    await run(w);
    await run(w);
    const outcome = async (x: string) =>
      (await inboxOf(x)).find((r) => r['template_key'] === 'appointment_cancelled')!['template_args']['credit_outcome'];
    expect(await outcome(id2)).toBe('kept');
    expect(await outcome(id3)).toBe('override_reversed');
  });
});

// =============================================================================================================
describe('recipients', () => {
  it('an inactive member still gets the notice (D098)', async () => {
    const m = await newMember(w);
    const id = await staffBook(w, m);
    await owner`update app.member_records set active = false where id = ${m.memberId}`;
    await run(w);
    expect(keys(await inboxOf(id))).toEqual(['appointment_booked_by_staff']);
  });

  it('an unbound member still gets the inbox row (X9); the event is processed', async () => {
    const m = await newMember(w);
    const id = await staffBook(w, m);
    await owner`update app.member_auth_bindings set revoked_at = now(), revocation_reason = 'test' where member_id = ${m.memberId}`;
    const res = await run(w);
    expect(res.failed).toBe(0);
    expect(keys(await inboxOf(id))).toEqual(['appointment_booked_by_staff']);
    expect((await eventsOf(id))[0]).toMatchObject({ state: 'processed' });
  });

  it('a member whose account is disabled gets no new appointment_moved row', async () => {
    const m = await newMember(w);
    const id = await staffBook(w, m);
    await run(w);
    await owner`update app.app_accounts set access_state = 'disabled' where id = ${m.accountId}::uuid`;
    try {
      await trainerMove(w, id, 1, slot(w));
      expect(await run(w)).toMatchObject({ failed: 0 });
      expect(keys(await inboxOf(id))).toEqual(['appointment_booked_by_staff']);
    } finally {
      await owner`update app.app_accounts set access_state = 'enabled' where id = ${m.accountId}::uuid`;
    }
  });

  it('a trainer without a live grant, or not the provider or assigned trainer, gets no self-booking notice', async () => {
    const m = await newMember(w2);
    const id = await selfBook(w2, m);
    await owner`update app.staff_role_grants set revoked_at = now() where staff_id = ${w2.trainerA.staffId}`;
    await run(w2);
    expect(await inboxOf(id)).toHaveLength(0);
    expect((await eventsOf(id))[0]).toMatchObject({ state: 'processed' });
    await owner`update app.staff_role_grants set revoked_at = null where staff_id = ${w2.trainerA.staffId}`;
  });

  it('resolveRecipient: member account binding, staff state and grant', async () => {
    const m = await newMember(w2);
    const staff = (await seedStaffActor(w2.b, 'receptionist', { write: true })) as Person;
    const resolve = (who: { memberId: string } | { staffId: string }) =>
      withWorker(wdb, (tx) => resolveRecipient(tx, who, w2.b.branchId));
    expect(await resolve({ memberId: m.memberId })).toMatchObject({ kind: 'member', id: m.memberId, accountId: m.accountId, language: 'he' });
    expect(await resolve({ staffId: staff.staffId })).toMatchObject({ kind: 'staff', id: staff.staffId, accountId: staff.accountId });
    // revoked binding: still a recipient (business identity), but no account to push to
    await owner`update app.member_auth_bindings set revoked_at = now(), revocation_reason = 'test' where member_id = ${m.memberId}`;
    expect(await resolve({ memberId: m.memberId })).toMatchObject({ kind: 'member', accountId: null });
    // a member of another branch is not a recipient here
    expect(await resolve({ memberId: randomUUID() })).toBeNull();
    // a staff member without a live grant, or not active, is not a recipient
    await owner`update app.staff_role_grants set revoked_at = now() where staff_id = ${staff.staffId}`;
    expect(await resolve({ staffId: staff.staffId })).toBeNull();
    const staff2 = (await seedStaffActor(w2.b, 'receptionist', { write: true })) as Person;
    await owner`update app.staff_members set state = 'disabled' where id = ${staff2.staffId}`;
    expect(await resolve({ staffId: staff2.staffId })).toBeNull();
  });
});

// =============================================================================================================
describe('availability.published', () => {
  async function publish(world: BookingWorld, periodId: string, occurredAt = NOW_ISO): Promise<string> {
    const id = randomUUID();
    await owner`
      insert into app.outbox_events
        (id, organization_id, branch_id, aggregate_kind, aggregate_id, aggregate_version, event_kind, payload_version,
         payload, dedup_key, occurred_at, available_at)
      values (${id}, ${world.b.orgId}, ${world.b.branchId}, 'availability_period', ${periodId}, 1, 'availability.published', 1,
              ${JSON.stringify({ period_id: periodId })}::text::jsonb, ${'availability.published:' + periodId + ':' + id},
              ${occurredAt}::timestamptz, ${occurredAt}::timestamptz)`;
    return id;
  }

  it('a trainer period notifies the trainer\'s trainees as of occurred_at, including inactive members', async () => {
    const early = await newMember(w2); // assigned at the event, reassigned away afterwards
    const late = await newMember(w2); // assigned only after the event
    await owner`update app.trainer_assignments set valid_from = '2026-12-01T00:00:00Z', valid_until = '2027-01-03T06:00:10Z'
                where member_id = ${early.memberId}`;
    await owner`update app.trainer_assignments set valid_from = '2027-01-03T06:00:10Z' where member_id = ${late.memberId}`;
    await owner`update app.member_records set active = false where id = ${w2.mInactive.memberId}`;
    await publish(w2, w2.perA1);
    await run(w2);
    const rows = await inboxOf(w2.perA1);
    const got = new Set(rows.map((r) => r['member']));
    expect(got.has(w2.mA.memberId)).toBe(true);
    expect(got.has(w2.mInactive.memberId)).toBe(true);
    expect(got.has(early.memberId)).toBe(true);
    expect(got.has(late.memberId)).toBe(false);
    expect(got.has(w2.mB.memberId)).toBe(false); // trainer B's trainee
    expect(rows.every((r) => r['staff'] === null && r['template_key'] === 'slots_published_trainer')).toBe(true);
    expect(rows[0]).toMatchObject({
      target_kind: 'period',
      template_args: { trainer_name: staffName(w2.trainerA), period_start: '2027-01-02T22:00:00Z' },
    });
  });

  it('a consultant period notifies receptionists with a live grant, not revoked or disabled ones', async () => {
    const gone = (await seedStaffActor(w2.b, 'receptionist', { write: true })) as Person;
    const disabled = (await seedStaffActor(w2.b, 'receptionist', { write: true })) as Person;
    await owner`update app.staff_role_grants set revoked_at = now() where staff_id = ${gone.staffId}`;
    await owner`update app.staff_members set state = 'disabled' where id = ${disabled.staffId}`;
    // a publication with no windows is not "new times" (plan 5 final review): give the consultant period one
    await addWindow(w2.b, w2.perC1, w2.consultant.staffId, at(WED, '08:00'), at(WED, '12:00'));
    await publish(w2, w2.perC1);
    await run(w2);
    const rows = await inboxOf(w2.perC1);
    const staff = rows.map((r) => r['staff']);
    expect(staff).toContain(w2.receptionist.staffId);
    expect(staff).not.toContain(gone.staffId);
    expect(staff).not.toContain(disabled.staffId);
    expect(rows.every((r) => r['member'] === null && r['template_key'] === 'slots_published_consultant')).toBe(true);
    expect(rows[0]).toMatchObject({ template_args: { consultant_name: staffName(w2.consultant), period_start: '2027-01-02T22:00:00Z' } });
  });
});

// =============================================================================================================
describe('concurrency and failure (Review Focus 1)', () => {
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const slow: Handlers = Object.fromEntries(
    Object.entries(HANDLERS).map(([kind, h]) => [kind, async (ctx: Parameters<typeof h>[0]) => { await sleep(120); return h(ctx); }]),
  );

  it('two processOutbox runs in parallel on the same events: one pass per event, one inbox row per recipient', async () => {
    const ms: Seeded[] = [];
    const ids: string[] = [];
    for (let i = 0; i < 4; i++) {
      const m = await newMember(w);
      ms.push(m);
      ids.push(await staffBook(w, m, slot(w), i < 3 ? {} : {}));
    }
    const [a, b] = await Promise.all([run(w, { handlers: slow }), run(w, { handlers: slow })]);
    expect(a.processed + b.processed).toBe(ids.length);
    expect(a.failed + b.failed).toBe(0);
    for (const [i, id] of ids.entries()) {
      expect(keys(await inboxOf(id))).toEqual(['appointment_booked_by_staff']);
      expect(await jobsOf(id)).toHaveLength(2);
      expect((await eventsOf(id))[0]).toMatchObject({ state: 'processed', attempts: 0 });
      expect((await inboxOf(id))[0]!['member']).toBe(ms[i]!.memberId);
    }
  });

  it('a run that throws mid-event leaves the event pending with attempts=1 and a later run completes it once', async () => {
    const m = await newMember(w);
    const id = await staffBook(w, m);
    const crashing: Handlers = {
      ...HANDLERS,
      'appointment.created': async (ctx) => {
        await HANDLERS['appointment.created']!(ctx); // inbox row and jobs written, then the process "dies"
        throw new Error('boom');
      },
    };
    const first = await run(w, { handlers: crashing });
    expect(first).toEqual({ processed: 0, failed: 1 });
    expect(await inboxOf(id)).toHaveLength(0);
    expect(await jobsOf(id)).toHaveLength(0);
    const retryAt = workerNow.add({ minutes: 1 });
    expect((await eventsOf(id))[0]).toMatchObject({
      state: 'pending',
      attempts: 1,
      last_error_code: 'HANDLER_ERROR',
      available: retryAt.toString({ smallestUnit: 'second' }),
    });
    expect(JSON.stringify((await eventsOf(id))[0])).not.toContain('boom');
    // not due yet
    expect(await run(w)).toEqual({ processed: 0, failed: 0 });
    workerNow = workerNow.add({ minutes: 2 });
    expect(await run(w)).toEqual({ processed: 1, failed: 0 });
    expect(keys(await inboxOf(id))).toEqual(['appointment_booked_by_staff']);
    expect(await jobsOf(id)).toHaveLength(2);
    expect((await eventsOf(id))[0]).toMatchObject({ state: 'processed', attempts: 1 });
    workerNow = Temporal.Instant.from('2027-01-03T06:00:30Z');
  });

  it('a failure is recorded even when another session grabs the event the moment the handler rolls back (Codex T3 #1)', async () => {
    const m = await newMember(w);
    const id = await staffBook(w, m);
    let grab: Promise<unknown> | undefined;
    const contended: Handlers = {
      ...HANDLERS,
      'appointment.created': async () => {
        // queue a row lock behind this transaction; it is granted the instant the handler's work is undone
        grab = owner.begin(async (tx) => {
          await tx`select 1 from app.outbox_events where aggregate_id = ${id}::uuid for update`;
          await new Promise((r) => setTimeout(r, 400));
        });
        await new Promise((r) => setTimeout(r, 150));
        throw new Error('boom');
      },
    };
    expect(await run(w, { handlers: contended })).toEqual({ processed: 0, failed: 1 });
    await grab;
    expect((await eventsOf(id))[0]).toMatchObject({ state: 'pending', attempts: 1, last_error_code: 'HANDLER_ERROR' });
    expect(await inboxOf(id)).toHaveLength(0);
    workerNow = workerNow.add({ minutes: 2 });
    expect(await run(w)).toEqual({ processed: 1, failed: 0 });
    workerNow = Temporal.Instant.from('2027-01-03T06:00:30Z');
  });

  it('an error after the handler (the processed update fails) is still recorded with backoff (security review)', async () => {
    const m = await newMember(w);
    const id = await staffBook(w, m);
    const readOnly: Handlers = {
      ...HANDLERS,
      // succeeds, but leaves the outer transaction unable to write: the processed update fails outside the savepoint
      'appointment.created': async (ctx) => {
        await ctx.tx.execute(sql`set transaction_read_only = on`);
      },
    };
    expect(await run(w, { handlers: readOnly })).toEqual({ processed: 0, failed: 1 });
    expect((await eventsOf(id))[0]).toMatchObject({
      state: 'pending',
      attempts: 1,
      available: workerNow.add({ minutes: 1 }).toString({ smallestUnit: 'second' }),
    });
    expect(await run(w, { handlers: readOnly })).toEqual({ processed: 0, failed: 0 }); // not due yet
    await owner`update app.outbox_events set state = 'processed', processed_at = now() where aggregate_id = ${id}::uuid`;
  });

  it('a failing handler goes through the backoff and ends failed with last_error_code (6 tries in all)', async () => {
    const id = randomUUID();
    const aggregate = randomUUID();
    await owner`
      insert into app.outbox_events
        (id, organization_id, branch_id, aggregate_kind, aggregate_id, aggregate_version, event_kind, payload_version,
         payload, dedup_key, occurred_at, available_at)
      values (${id}, ${w.b.orgId}, ${w.b.branchId}, 'appointment', ${aggregate}, 1, 'nope.unknown', 1, '{}'::text::jsonb,
              ${'nope:' + id}, ${NOW_ISO}::timestamptz, ${NOW_ISO}::timestamptz)`;
    const state = async () =>
      (await owner.unsafe(
        `select state, attempts::int as attempts, last_error_code, to_char(available_at at time zone 'UTC', ${TS}) as available
         from app.outbox_events where id = $1`,
        [id],
      ))[0]!;
    let at0 = Temporal.Instant.from('2027-01-03T07:00:00Z');
    for (let attempt = 1; attempt <= 6; attempt++) {
      workerNow = at0;
      expect(await run(w)).toEqual({ processed: 0, failed: 1 });
      const retry = nextRetryAt('outbox', attempt, at0);
      expect(await state()).toMatchObject(
        retry === null
          ? { state: 'failed', attempts: attempt, last_error_code: 'UNKNOWN_EVENT_KIND' }
          : { state: 'pending', attempts: attempt, last_error_code: 'UNKNOWN_EVENT_KIND', available: retry.toString({ smallestUnit: 'second' }) },
      );
      at0 = at0.add({ hours: 7 });
    }
    expect(await state()).toMatchObject({ state: 'failed', attempts: 6 });
    workerNow = at0.add({ hours: 720 });
    expect(await run(w)).toEqual({ processed: 0, failed: 0 }); // failed is final
    workerNow = Temporal.Instant.from('2027-01-03T06:00:30Z');
  });
});

// =============================================================================================================
describe('member.trainer_reassigned (D124)', () => {
  async function reassignTo(m: Seeded, to: Person): Promise<string> {
    const [v] = await owner`select version::int as v from app.member_records where id = ${m.memberId}`;
    const res = await http(w, 'POST', `/members/${m.memberId}/trainer-assignments`, w.consultant, 'consultant', {
      trainer_staff_id: to.staffId,
      expected_member_version: v!['v'],
      reason: 'rebalancing trainers',
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    return res.body['data']['assignment']['id'] as string;
  }

  it('puts trainee_assigned_to_you for B and trainee_reassigned_from_you for A, once each, also on replay', async () => {
    const m = await newMember(w);
    await reassignTo(m, w.trainerB);
    expect(await run(w)).toMatchObject({ failed: 0 });
    const inbox = await inboxOf(m.memberId);
    expect(inbox).toHaveLength(2);
    const by = Object.fromEntries(inbox.map((r) => [r['template_key'], r]));
    expect(by['trainee_assigned_to_you']).toMatchObject({
      staff: w.trainerB.staffId,
      member: null,
      kind: 'assignment',
      target_kind: 'member',
      template_args: { member_name: memberName(m) },
    });
    expect(by['trainee_reassigned_from_you']).toMatchObject({
      staff: w.trainerA.staffId,
      member: null,
      kind: 'assignment',
      target_kind: 'member',
      template_args: { member_name: memberName(m), new_trainer_name: staffName(w.trainerB) },
    });
    // the member is told nothing; a replay of the event (lost commit) writes nothing new
    await owner`update app.outbox_events set state = 'pending', attempts = 0, processed_at = null, lease_until = null, lease_owner = null
                where aggregate_id = ${m.memberId} and event_kind = 'member.trainer_reassigned'`;
    expect(await run(w)).toMatchObject({ failed: 0 });
    expect(await inboxOf(m.memberId)).toHaveLength(2);
  });

  it('a linked pair moves together: each trainer gets one notice per trainee (plan 15, D224)', async () => {
    const a = await newMember(w);
    const b = await newMember(w);
    const versions = await owner`select id::text as id, version::int as v from app.member_records where id in (${a.memberId}, ${b.memberId})`;
    const v = (id: string): number => versions.find((r) => r['id'] === id)!['v'] as number;
    const linked = await http(w, 'POST', '/couples', w.consultant, 'consultant', {
      member_ids: [a.memberId, b.memberId],
      expected_member_versions: [v(a.memberId), v(b.memberId)],
    });
    expect(linked.status, JSON.stringify(linked.body)).toBe(201);
    await reassignTo(a, w.trainerB);
    expect(await run(w)).toMatchObject({ failed: 0 });
    for (const m of [a, b]) {
      const inbox = await inboxOf(m.memberId);
      expect(keys(inbox)).toEqual(['trainee_assigned_to_you', 'trainee_reassigned_from_you']);
      const by = Object.fromEntries(inbox.map((r) => [r['template_key'], r]));
      expect(by['trainee_assigned_to_you']).toMatchObject({ staff: w.trainerB.staffId, template_args: { member_name: memberName(m) } });
      expect(by['trainee_reassigned_from_you']).toMatchObject({ staff: w.trainerA.staffId, template_args: { member_name: memberName(m) } });
    }
  });

  it('a first assignment (from null) tells only the new trainer', async () => {
    const m = (await seedMemberActor(w.b)) as Seeded;
    const [c] = await owner`select customer_id::text as c from app.member_records where id = ${m.memberId}`;
    m.customerId = c!['c'] as string;
    await reassignTo(m, w.trainerB);
    expect(await run(w)).toMatchObject({ failed: 0 });
    const inbox = await inboxOf(m.memberId);
    expect(keys(inbox)).toEqual(['trainee_assigned_to_you']);
    expect(inbox[0]).toMatchObject({ staff: w.trainerB.staffId, template_args: { member_name: memberName(m) } });
  });

  it('member.consultant_reassigned: counselling_member_assigned_to_you for the new consultant, reassigned_from_you for the old', async () => {
    const m = await newMember(w, null);
    const other = (await seedStaffActor(w.b, 'consultant', { write: true })) as Person;
    for (const [to, role, actor] of [
      [w.consultant, 'receptionist', w.receptionist],
      [other, 'manager', w.manager],
    ] as const) {
      const [v] = await owner`select version::int as v from app.member_records where id = ${m.memberId}`;
      const res = await http(w, 'POST', `/members/${m.memberId}/consultant-assignments`, actor, role, {
        consultant_staff_id: to.staffId,
        expected_member_version: v!['v'],
        reason: 'regular counselling slot',
      });
      expect(res.status, JSON.stringify(res.body)).toBe(200);
    }
    expect(await run(w)).toMatchObject({ failed: 0 });
    const inbox = await inboxOf(m.memberId);
    const mine = inbox.filter((r) => String(r['template_key']).startsWith('counselling_member_'));
    expect(mine).toHaveLength(3);
    expect(
      mine.map((r) => `${r['template_key']}:${r['staff']}`).sort(),
    ).toEqual(
      [
        `counselling_member_assigned_to_you:${w.consultant.staffId}`,
        `counselling_member_assigned_to_you:${other.staffId}`,
        `counselling_member_reassigned_from_you:${w.consultant.staffId}`,
      ].sort(),
    );
    expect(mine[0]).toMatchObject({ member: null, kind: 'assignment', target_kind: 'member', template_args: { member_name: memberName(m) } });
  });

  it('a former trainer whose grant is revoked gets no notice (put skips recipients who may not receive)', async () => {
    const m = await newMember(w2);
    const res = await http(w2, 'POST', `/members/${m.memberId}/trainer-assignments`, w2.consultant, 'consultant', {
      trainer_staff_id: w2.trainerB.staffId,
      expected_member_version: (await owner`select version::int as v from app.member_records where id = ${m.memberId}`)[0]!['v'],
      reason: 'x',
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    await owner`update app.staff_role_grants set revoked_at = now() where staff_id = ${w2.trainerA.staffId}`;
    try {
      expect(await run(w2)).toMatchObject({ failed: 0 });
      expect(keys(await inboxOf(m.memberId))).toEqual(['trainee_assigned_to_you']);
    } finally {
      await owner`update app.staff_role_grants set revoked_at = null where staff_id = ${w2.trainerA.staffId}`;
    }
  });
});
