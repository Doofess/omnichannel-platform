import { randomUUID } from 'node:crypto';
import { Temporal } from 'temporal-polyfill';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { owner, roleUrl } from '../../../tests/integration/db/support/db.js';
import {
  bookTrainerSession,
  seedBranch,
  seedBranchIn,
  seedMemberActor,
  seedPackage,
  seedPeriod,
  seedRegularHours,
  seedStaffActor,
  type Actor,
} from '../../../tests/integration/db/support/fixtures.js';
import { createDb } from '../src/db/client.js';
import { processOutbox } from '../src/worker/outbox.js';
import { addProfile, addWindow, assignTrainer, at, seedBookingWorld, type BookingWorld, type MemberPerson, type Person } from './support/booking.js';
import { testApp, tokenFor } from './support/harness.js';

// Plan 32, Task 5 (D311-D314): the notices of credit requests. `credit_request.created` reaches the deciders of the request's
// kind in its branch, `credit_request.decided` the requester. Over HTTP against the real database; the outbox worker runs as
// app_worker (the inbox only, nothing is sent). Time is pinned to Sunday 2027-01-03 08:00 local.

const { app, db } = testApp({ now: () => new Date('2027-01-03T06:00:00Z') });
const wdb = createDb(roleUrl('app_worker_authenticator', 'local-only-worker'), { max: 6 });
const clock = async (): Promise<Temporal.Instant> => Temporal.Instant.from('2027-01-03T06:00:30Z');

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
type Res = { status: number; body: Json };

let w: BookingWorld;
let vice: Person;
let fitness: Person;
let manager2: Person;
let period = '';
let window = '';
let alienManager: Person;

beforeAll(async () => {
  w = await seedBookingWorld();
  period = await seedPeriod(w.b, w.profA, '2027-01-17', { state: 'published_locked' });
  window = await addWindow(w.b, period, w.trainerA.staffId, at('2027-01-18', '08:00'), at('2027-01-18', '20:00'));
  vice = (await seedStaffActor(w.b, 'vice_manager', { write: true })) as Person;
  fitness = (await seedStaffActor(w.b, 'fitness_manager', { write: true })) as Person;
  manager2 = (await seedStaffActor(w.b, 'manager', { write: true })) as Person;
  // another branch of another organization: its manager must never hear of this branch's requests
  const alien = await seedBranch();
  await seedRegularHours(alien);
  alienManager = (await seedStaffActor(alien, 'manager', { write: true })) as Person;
  await owner`update app.outbox_events set state = 'processed', processed_at = now() where branch_id = ${w.b.branchId}::uuid`;
}, 120_000);
afterAll(async () => {
  await db.$client.end({ timeout: 1 });
  await wdb.$client.end({ timeout: 1 });
});

async function http(method: string, path: string, actor: Actor, role: string, body?: Record<string, unknown>): Promise<Res> {
  const res = await app.request(`/api/v1/branches/${w.b.branchId}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${await tokenFor(actor)}`,
      'content-type': 'application/json',
      'x-acting-role': role,
      'idempotency-key': randomUUID(),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: res.status, body: (await res.json()) as Json };
}
const run = () => processOutbox(wdb, clock, randomUUID(), 50, { branchId: w.b.branchId });

let slot = 0;
async function newMember(): Promise<MemberPerson & { pkg: string }> {
  const m = (await seedMemberActor(w.b)) as MemberPerson;
  await assignTrainer(w.b, m.memberId, w.trainerA.staffId);
  return Object.assign(m, { pkg: await seedPackage(w.b, m.memberId, { count: 3 }) });
}
const nameOf = async (memberId: string): Promise<string> =>
  (await owner`select c.display_name from app.member_records m join app.customers c on c.id = m.customer_id where m.id = ${memberId}`)[0]![
    'display_name'
  ] as string;

/** A free-workout request filed by the receptionist (or `by`). */
async function freeRequest(m: MemberPerson, by: Actor = w.receptionist, role = 'receptionist'): Promise<string> {
  const res = await http('POST', `/members/${m.memberId}/free-workout-requests`, by, role, { kind: 'personal', reason: 'make-good' });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body['data']['id'] as string;
}
/** A trainer-A session cancelled keeping the credit with a no-charge request; returns the ids and the start. */
async function noChargeRequest(m: MemberPerson & { pkg: string }, by: Actor = w.trainerA, role = 'trainer') {
  const startsAt = at('2027-01-18', `${String(8 + slot++).padStart(2, '0')}:00`);
  const appointmentId = await bookTrainerSession(owner, w.b, {
    packageId: m.pkg, memberId: m.memberId, staffId: w.trainerA.staffId, profileId: w.profA, typeId: w.typeT,
    periodId: period, startsAt, windowId: window, minutes: 60, accountId: w.trainerA.accountId,
  });
  const res = await http('POST', `/appointments/${appointmentId}/cancel`, by, role, {
    expected_version: 1, confirmed: true, reason: 'ill', return_credit: false, no_charge_request: { reason: 'injured' },
  });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  const [r] = await owner`select id::text as id from app.credit_requests where appointment_id = ${appointmentId}`;
  return { appointmentId, requestId: r!['id'] as string, startsAt };
}

/** The inbox rows of this request's events, sorted. */
const noticesOf = async (requestId: string) =>
  (await owner`
    select n.template_key, n.template_args, n.kind, n.target_kind, n.target_id::text as target_id,
           n.recipient_member_id::text as member, n.recipient_staff_id::text as staff
    from app.notification_inbox n join app.outbox_events e on e.id = n.source_event_id
    where e.aggregate_kind = 'credit_request' and e.aggregate_id = ${requestId}::uuid
    order by n.template_key, n.recipient_staff_id`) as Json[];
const staffOfNotices = (rows: Json[], key: string): string[] => rows.filter((r) => r['template_key'] === key).map((r) => r['staff'] as string).sort();
const events = (requestId: string) =>
  owner`
    select event_kind, aggregate_kind, aggregate_version::int as v, dedup_key, state from app.outbox_events
    where aggregate_id = ${requestId}::uuid order by aggregate_version`;
const sorted = (...p: Person[]): string[] => p.map((x) => x.staffId).sort();

describe('credit request created', () => {
  it('a free-workout request reaches every decider of the branch except the requester', async () => {
    const m = await newMember();
    const id = await freeRequest(m);
    expect(await events(id)).toEqual([
      { event_kind: 'credit_request.created', aggregate_kind: 'credit_request', v: 1, dedup_key: `credit_request.created:${id}`, state: 'pending' },
    ]);
    expect(await run()).toMatchObject({ failed: 0 });
    const rows = await noticesOf(id);
    expect(staffOfNotices(rows, 'credit_request_free_workout')).toEqual(sorted(w.manager, manager2, vice, fitness));
    expect(rows.every((r) => r['member'] === null && r['kind'] === 'credit' && r['target_kind'] === 'credit_request' && r['target_id'] === id)).toBe(true);
    expect(rows[0]!['template_args']).toEqual({ member_name: await nameOf(m.memberId), requester_name: `staff-${w.receptionist.staffId}` });
    // nobody of another branch, and not the requester, trainers or consultants
    expect(rows.map((r) => r['staff'])).not.toContain(alienManager.staffId);
    expect(rows.map((r) => r['staff'])).not.toContain(w.receptionist.staffId);
  });

  it('a no-charge request reaches only the roles that decide it, with the start of the session', async () => {
    const m = await newMember();
    const { requestId, startsAt } = await noChargeRequest(m);
    expect(await run()).toMatchObject({ failed: 0 });
    const rows = await noticesOf(requestId);
    expect(staffOfNotices(rows, 'credit_request_no_charge')).toEqual(sorted(w.manager, manager2));
    expect(rows[0]!['template_args']).toEqual({
      member_name: await nameOf(m.memberId),
      requester_name: `staff-${w.trainerA.staffId}`,
      starts_at: Temporal.Instant.from(startsAt).toString(),
    });
  });

  it('a person holding two deciding roles gets one notice; the requester never, whatever role they hold', async () => {
    const both = (await seedStaffActor(w.b, 'vice_manager', { write: true })) as Person;
    await owner`
      insert into app.staff_role_grants (organization_id, branch_id, staff_id, role, can_read, can_write)
      values (${w.b.orgId}, ${w.b.branchId}, ${both.staffId}, 'manager', true, true)`;
    // a trainer who also holds the manager role asks as the trainer
    const trainerManager = (await seedStaffActor(w.b, 'trainer', { write: true })) as Person;
    await owner`
      insert into app.staff_role_grants (organization_id, branch_id, staff_id, role, can_read, can_write)
      values (${w.b.orgId}, ${w.b.branchId}, ${trainerManager.staffId}, 'manager', true, true)`;
    const m = (await seedMemberActor(w.b)) as MemberPerson;
    await addProfile(w.b, trainerManager.staffId, 'trainer');
    await assignTrainer(w.b, m.memberId, trainerManager.staffId);
    const id = await freeRequest(m, trainerManager, 'trainer');
    await run();
    const got = staffOfNotices(await noticesOf(id), 'credit_request_free_workout');
    expect(got.filter((s) => s === both.staffId)).toHaveLength(1);
    expect(got).not.toContain(trainerManager.staffId);
    expect(got).toEqual(sorted(w.manager, manager2, vice, fitness, both));
  });

  it('a revoked grant or an disabled staff member gets nothing', async () => {
    const gone = (await seedStaffActor(w.b, 'manager', { write: true })) as Person;
    const disabled = (await seedStaffActor(w.b, 'manager', { write: true })) as Person;
    await owner`update app.staff_role_grants set revoked_at = now() where staff_id = ${gone.staffId}`;
    await owner`update app.staff_members set state = 'disabled' where id = ${disabled.staffId}`;
    const id = await freeRequest(await newMember());
    await run();
    const got = staffOfNotices(await noticesOf(id), 'credit_request_free_workout');
    expect(got).not.toContain(gone.staffId);
    expect(got).not.toContain(disabled.staffId);
    expect(got).toContain(w.manager.staffId);
  });
});

describe('credit request decided', () => {
  it('approval and rejection reach the requester only', async () => {
    const m = await newMember();
    const approved = await freeRequest(m);
    const rejected = await freeRequest(m);
    expect((await http('POST', `/credit-requests/${approved}/approve`, w.manager, 'manager', { expected_version: 1, note: 'ok' })).status).toBe(200);
    expect((await http('POST', `/credit-requests/${rejected}/reject`, vice, 'vice_manager', { expected_version: 1 })).status).toBe(200);
    expect(await events(approved)).toMatchObject([{ v: 1 }, { event_kind: 'credit_request.decided', v: 2, dedup_key: `credit_request.decided:${approved}` }]);
    await run();
    const name = await nameOf(m.memberId);
    const a = (await noticesOf(approved)).filter((r) => r['template_key'].startsWith('credit_request_a'));
    expect(a).toMatchObject([{ staff: w.receptionist.staffId, kind: 'credit', template_args: { member_name: name, request_kind: 'free_workout', note: 'ok' } }]);
    const r = (await noticesOf(rejected)).filter((x) => x['template_key'] === 'credit_request_rejected');
    expect(r).toMatchObject([{ staff: w.receptionist.staffId, template_args: { member_name: name, request_kind: 'free_workout', note: null } }]);
  });

  it('the requester still hears after losing the role (D314), not once their staff record is disabled', async () => {
    const lost = (await seedStaffActor(w.b, 'receptionist', { write: true })) as Person;
    const idle = (await seedStaffActor(w.b, 'receptionist', { write: true })) as Person;
    const first = await freeRequest(await newMember(), lost);
    const second = await freeRequest(await newMember(), idle);
    await owner`update app.staff_role_grants set revoked_at = now() where staff_id = ${lost.staffId}`;
    await owner`
      insert into app.staff_role_grants (organization_id, branch_id, staff_id, role, can_read, can_write)
      values (${w.b.orgId}, ${w.b.branchId}, ${lost.staffId}, 'consultant', true, true)`;
    await owner`update app.staff_members set state = 'disabled' where id = ${idle.staffId}`;
    for (const id of [first, second]) {
      expect((await http('POST', `/credit-requests/${id}/reject`, w.manager, 'manager', { expected_version: 1, note: 'no' })).status).toBe(200);
    }
    await run();
    expect(staffOfNotices(await noticesOf(first), 'credit_request_rejected')).toEqual([lost.staffId]);
    expect(staffOfNotices(await noticesOf(second), 'credit_request_rejected')).toEqual([]);
  });

  it('a decided event naming staff outside the branch writes no notice; a requester whose grant was only revoked still hears (D314)', async () => {
    const lost = (await seedStaffActor(w.b, 'receptionist', { write: true })) as Person;
    const sameOrg = (await seedStaffActor(await seedBranchIn(w.b.orgId), 'manager', { write: true })) as Person;
    const real = await freeRequest(await newMember(), lost);
    const forgedOrg = await freeRequest(await newMember());
    const forgedBranch = await freeRequest(await newMember());
    await owner`update app.staff_role_grants set revoked_at = now() where staff_id = ${lost.staffId}`;
    for (const id of [real, forgedOrg, forgedBranch]) {
      expect((await http('POST', `/credit-requests/${id}/reject`, w.manager, 'manager', { expected_version: 1, note: 'no' })).status).toBe(200);
    }
    // the decided events are forged to name staff with no grant, ever, in this branch: another organization's, and this one's other branch
    for (const [id, staffId] of [[forgedOrg, alienManager.staffId], [forgedBranch, sameOrg.staffId]] as const) {
      await owner`
        update app.outbox_events set payload = jsonb_set(payload, '{requested_by_staff_id}', to_jsonb(${staffId}::text))
        where aggregate_id = ${id}::uuid and event_kind = 'credit_request.decided'`;
    }
    await run();
    expect(staffOfNotices(await noticesOf(real), 'credit_request_rejected')).toEqual([lost.staffId]);
    expect(staffOfNotices(await noticesOf(forgedOrg), 'credit_request_rejected')).toEqual([]);
    expect(staffOfNotices(await noticesOf(forgedBranch), 'credit_request_rejected')).toEqual([]);
  });

  it('a no-charge request names its kind in words', async () => {
    const m = await newMember();
    const { requestId } = await noChargeRequest(m);
    expect((await http('POST', `/credit-requests/${requestId}/approve`, w.manager, 'manager', { expected_version: 1 })).status).toBe(200);
    await run();
    const rows = (await noticesOf(requestId)).filter((r) => r['template_key'] === 'credit_request_approved');
    expect(rows).toMatchObject([{ staff: w.trainerA.staffId, template_args: { request_kind: 'no_charge_cancel', note: null } }]);
  });
});

describe('credit request notices belong to the worker', () => {
  it('a replayed event writes no second inbox row', async () => {
    const id = await freeRequest(await newMember());
    await run();
    const before = await noticesOf(id);
    expect(before.length).toBeGreaterThan(0);
    await owner`update app.outbox_events set state = 'pending', lease_owner = null, lease_until = null, processed_at = null where aggregate_id = ${id}::uuid`;
    expect(await run()).toMatchObject({ failed: 0 });
    expect(await noticesOf(id)).toEqual(before);
  });

  it('a notice that cannot be written never undoes the decision', async () => {
    const m = await newMember();
    const id = await freeRequest(m);
    // the decision is committed before the worker ever sees the event
    const res = await http('POST', `/credit-requests/${id}/approve`, w.manager, 'manager', { expected_version: 1 });
    expect(res.status).toBe(200);
    // break the decided event so its handler fails
    await owner`update app.outbox_events set payload = '{}'::jsonb where aggregate_id = ${id}::uuid and event_kind = 'credit_request.decided'`;
    const result = await run();
    expect(result.failed).toBeGreaterThan(0);
    expect((await owner`select state from app.credit_requests where id = ${id}`)[0]!['state']).toBe('approved');
  });
});
