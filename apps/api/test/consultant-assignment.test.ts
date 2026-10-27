import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { owner } from '../../../tests/integration/db/support/db.js';
import { assignConsultant, seedMemberActor, seedStaffActor, type Actor } from '../../../tests/integration/db/support/fixtures.js';
import { seedBookingWorld, type BookingWorld, type MemberPerson, type Person } from './support/booking.js';
import { testApp, tokenFor } from './support/harness.js';

// Plan 21, Task 6: the assigned consultant over HTTP, against the real database (ruling 6). Notices for the event are
// asserted in worker-events.test.ts. A staff id without a live consultant grant is PROVIDER_UNAVAILABLE (422), the same
// answer reassignTrainer gives for a non-trainer (the database trigger raises it).

const { app, db } = testApp({ now: () => new Date('2027-01-03T06:00:00Z') });
let w: BookingWorld;
let other: Person; // a second consultant of the branch

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
type Res = { status: number; body: Json };

beforeAll(async () => {
  w = await seedBookingWorld();
  other = (await seedStaffActor(w.b, 'consultant', { write: true })) as Person;
}, 120_000);
afterAll(async () => {
  await db.$client.end({ timeout: 1 });
});

async function send(method: 'GET' | 'POST', actor: Actor, role: string, memberId: string, body?: Record<string, unknown>): Promise<Res> {
  const headers: Record<string, string> = { authorization: `Bearer ${await tokenFor(actor)}`, 'x-acting-role': role };
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (method !== 'GET') headers['idempotency-key'] = randomUUID();
  const res = await app.request(`/api/v1/branches/${w.b.branchId}/members/${memberId}/consultant-assignments`, {
    method,
    headers,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: res.status, body: (await res.json()) as Json };
}
const expectProblem = (res: Res, status: number, code: string): void => {
  expect({ status: res.status, code: res.body['code'] }).toEqual({ status, code });
};
const newMember = async (): Promise<MemberPerson> => (await seedMemberActor(w.b)) as MemberPerson;
const versionOf = async (memberId: string): Promise<number> =>
  (await owner`select version::int as v from app.member_records where id = ${memberId}`)[0]!['v'] as number;
const body = async (memberId: string, consultant: string): Promise<Record<string, unknown>> => ({
  consultant_staff_id: consultant,
  expected_member_version: await versionOf(memberId),
  reason: 'regular counselling slot',
});
const rowsOf = (memberId: string) => owner`
  select consultant_staff_id::text as consultant, valid_until, actor_role from app.consultant_assignments
  where member_id = ${memberId} order by valid_from`;

describe('consultant assignment', () => {
  it('receptionist assigns the first consultant', async () => {
    const m = await newMember();
    const res = await send('POST', w.receptionist, 'receptionist', m.memberId, await body(m.memberId, w.consultant.staffId));
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body['data']).toMatchObject({ id: m.memberId, assigned_consultant: { staff_id: w.consultant.staffId } });
    expect(res.body['data']['version']).toBe(await versionOf(m.memberId));
    const [event] = await owner`
      select payload from app.outbox_events where aggregate_id = ${m.memberId} and event_kind = 'member.consultant_reassigned'`;
    expect(event!['payload']).toEqual({ member_id: m.memberId, from_staff_id: null, to_staff_id: w.consultant.staffId });
    const list = await send('GET', w.manager, 'manager', m.memberId);
    expect(list.status).toBe(200);
    expect(list.body['data']).toHaveLength(1);
    expect(list.body['data'][0]).toMatchObject({ consultant_staff_id: w.consultant.staffId, valid_until: null, reason: 'regular counselling slot' });
  });

  it('reassign notifies old and new consultant', async () => {
    const m = await newMember();
    await assignConsultant(w.b, m.memberId, w.consultant.staffId);
    const res = await send('POST', w.consultant, 'consultant', m.memberId, await body(m.memberId, other.staffId));
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body['data']['assigned_consultant']).toMatchObject({ staff_id: other.staffId });
    const rows = await rowsOf(m.memberId);
    expect(rows).toHaveLength(2);
    expect(rows[0]!['valid_until']).not.toBeNull();
    const [event] = await owner`
      select payload from app.outbox_events where aggregate_id = ${m.memberId} and event_kind = 'member.consultant_reassigned'`;
    expect(event!['payload']).toEqual({ member_id: m.memberId, from_staff_id: w.consultant.staffId, to_staff_id: other.staffId });
    const audit = await owner`select actor_role from app.audit_log where subject_id = ${m.memberId} and action = 'member.reassign_consultant'`;
    expect(audit).toHaveLength(1);
  });

  it('the same consultant again is INVALID_REQUEST', async () => {
    const m = await newMember();
    await assignConsultant(w.b, m.memberId, w.consultant.staffId);
    const res = await send('POST', w.manager, 'manager', m.memberId, await body(m.memberId, w.consultant.staffId));
    expectProblem(res, 400, 'INVALID_REQUEST');
  });

  it('trainer gets FORBIDDEN', async () => {
    const m = await newMember();
    const res = await send('POST', w.trainerA, 'trainer', m.memberId, await body(m.memberId, w.consultant.staffId));
    expectProblem(res, 403, 'FORBIDDEN');
    expect(await rowsOf(m.memberId)).toHaveLength(0);
  });

  it('non-consultant staff id gets PROVIDER_UNAVAILABLE (as reassignTrainer does for a non-trainer)', async () => {
    const m = await newMember();
    for (const who of [w.trainerA.staffId, w.receptionist.staffId]) {
      expectProblem(await send('POST', w.manager, 'manager', m.memberId, await body(m.memberId, who)), 422, 'PROVIDER_UNAVAILABLE');
    }
    expect(await rowsOf(m.memberId)).toHaveLength(0);
  });

  it('booked sessions stay with the old consultant', async () => {
    const m = w.mNone;
    await assignConsultant(w.b, m.memberId, w.consultant.staffId);
    const res = await send('POST', w.receptionist, 'receptionist', m.memberId, await body(m.memberId, other.staffId));
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const [appt] = await owner`select provider_staff_id::text as p, status from app.appointments where id = ${w.appts.cOne}`;
    expect(appt).toMatchObject({ p: w.consultant.staffId, status: 'confirmed' });
  });

  it('version conflict', async () => {
    const m = await newMember();
    const b = await body(m.memberId, w.consultant.staffId);
    const res = await send('POST', w.manager, 'manager', m.memberId, { ...b, expected_member_version: (b['expected_member_version'] as number) + 5 });
    expectProblem(res, 409, 'VERSION_CONFLICT');
    expect(await rowsOf(m.memberId)).toHaveLength(0);
  });
});
