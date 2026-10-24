import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { owner } from '../../../tests/integration/db/support/db.js';
import { seedMemberActor, seedStaffActor, type Actor } from '../../../tests/integration/db/support/fixtures.js';
import { assignTrainer, seedBookingWorld, type BookingWorld, type MemberPerson } from './support/booking.js';
import { testApp, tokenFor } from './support/harness.js';

// Plan 14, Task 6: trainer assignments and reassignment over HTTP, against the real database (D124). The outbox row is
// asserted here; the notices it produces are asserted in worker-events.test.ts.

const { app, db } = testApp({ now: () => new Date('2027-01-03T06:00:00Z') });
let w: BookingWorld;

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
type Res = { status: number; body: Json };

beforeAll(async () => {
  w = await seedBookingWorld();
}, 120_000);
afterAll(async () => {
  await db.$client.end({ timeout: 1 });
});

async function send(
  method: 'GET' | 'POST',
  actor: Actor,
  role: string,
  path: string,
  body?: Record<string, unknown>,
  query = '',
  key: string = randomUUID(),
): Promise<Res> {
  const headers: Record<string, string> = { authorization: `Bearer ${await tokenFor(actor)}`, 'x-acting-role': role };
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (method !== 'GET') headers['idempotency-key'] = key;
  const res = await app.request(`/api/v1/branches/${w.b.branchId}/${path}${query}`, {
    method,
    headers,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: res.status, body: (await res.json()) as Json };
}

function expectProblem(res: Res, status: number, code: string): void {
  expect({ status: res.status, code: res.body['code'] }).toEqual({ status, code });
}

async function newMember(trainer: string | null = w.trainerA.staffId): Promise<MemberPerson> {
  const m = (await seedMemberActor(w.b)) as MemberPerson;
  if (trainer !== null) await assignTrainer(w.b, m.memberId, trainer);
  return m;
}
const versionOf = async (memberId: string): Promise<number> =>
  (await owner`select version::int as v from app.member_records where id = ${memberId}`)[0]!['v'] as number;
const reassign = async (actor: Actor, role: string, memberId: string, body: Record<string, unknown>, key?: string): Promise<Res> =>
  send('POST', actor, role, `members/${memberId}/trainer-assignments`, body, '', key);
const body = async (memberId: string, trainer: string, extra: Record<string, unknown> = {}): Promise<Record<string, unknown>> => ({
  trainer_staff_id: trainer,
  expected_member_version: await versionOf(memberId),
  reason: 'moved to a trainer with a free evening',
  ...extra,
});
const assignmentsOf = (memberId: string) => owner`
  select id::text as id, trainer_staff_id::text as trainer, valid_from, valid_until, reason, actor_role,
         actor_staff_id::text as staff
  from app.trainer_assignments where member_id = ${memberId} order by valid_from`;

describe('reassign', () => {
  it('a consultant moves a member from trainer A to trainer B; the future session with A stays with A (D124)', async () => {
    const m = w.mA;
    const before = await versionOf(m.memberId);
    const res = await reassign(w.consultant, 'consultant', m.memberId, {
      trainer_staff_id: w.trainerB.staffId,
      expected_member_version: before,
      reason: 'prefers evenings',
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const { assignment, member } = res.body['data'];
    expect(assignment).toMatchObject({
      member_id: m.memberId,
      trainer_staff_id: w.trainerB.staffId,
      trainer_display_name: `staff-${w.trainerB.staffId}`,
      valid_until: null,
      reason: 'prefers evenings',
    });
    expect(assignment['valid_from']).toEqual(expect.any(String));
    expect(member).toMatchObject({ id: m.memberId, assigned_trainer: { staff_id: w.trainerB.staffId } });
    expect(member['version']).toBeGreaterThan(before);
    expect(member['version']).toBe(await versionOf(m.memberId));

    const rows = await assignmentsOf(m.memberId);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ trainer: w.trainerA.staffId });
    expect(rows[0]!['valid_until']).not.toBeNull();
    expect(rows[1]).toMatchObject({ id: assignment['id'], trainer: w.trainerB.staffId, valid_until: null, actor_role: 'consultant', staff: w.consultant.staffId });
    // the old row ends exactly when the new one starts: no gap and no overlap
    expect(new Date(rows[0]!['valid_until'] as string).getTime()).toBe(new Date(rows[1]!['valid_from'] as string).getTime());

    const events = await owner`
      select event_kind, aggregate_kind, aggregate_version::int as v, payload, dedup_key, state
      from app.outbox_events where aggregate_id = ${m.memberId} and event_kind = 'member.trainer_reassigned'`;
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      aggregate_kind: 'member',
      state: 'pending',
      v: member['version'],
      dedup_key: `member.trainer_reassigned:${assignment['id']}`,
      payload: { member_id: m.memberId, from_trainer_staff_id: w.trainerA.staffId, to_trainer_staff_id: w.trainerB.staffId },
    });
    const audit = await owner`
      select action, subject_kind, actor_role, reason from app.audit_log where subject_id = ${m.memberId} and action = 'member.reassign_trainer'`;
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({ subject_kind: 'member', actor_role: 'consultant', reason: 'prefers evenings' });

    // the session already booked with A stays booked with A
    const [appt] = await owner`select provider_staff_id::text as p, status from app.appointments where id = ${w.appts.aMine}`;
    expect(appt).toMatchObject({ p: w.trainerA.staffId, status: 'confirmed' });
  });

  it('a manager may reassign too, and a member with no trainer gets a first assignment', async () => {
    const m = await newMember(null);
    const res = await reassign(w.manager, 'manager', m.memberId, await body(m.memberId, w.trainerB.staffId));
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body['data']['member']['assigned_trainer']).toMatchObject({ staff_id: w.trainerB.staffId });
    expect(await assignmentsOf(m.memberId)).toHaveLength(1);
    const [event] = await owner`
      select payload from app.outbox_events where aggregate_id = ${m.memberId} and event_kind = 'member.trainer_reassigned'`;
    expect(event!['payload']).toEqual({ member_id: m.memberId, from_trainer_staff_id: null, to_trainer_staff_id: w.trainerB.staffId });
  });

  it('to the current trainer is INVALID_REQUEST (field trainer_staff_id), with nothing written', async () => {
    const m = await newMember();
    const res = await reassign(w.consultant, 'consultant', m.memberId, await body(m.memberId, w.trainerA.staffId));
    expectProblem(res, 400, 'INVALID_REQUEST');
    expect(res.body['field_errors']).toEqual([expect.objectContaining({ field: 'trainer_staff_id' })]);
    expect(await assignmentsOf(m.memberId)).toHaveLength(1);
    const n = (await owner`select count(*)::int as n from app.outbox_events where aggregate_id = ${m.memberId}`)[0]!['n'];
    expect(n).toBe(0);
  });

  it('a staff member without an enabled trainer profile is PROVIDER_UNAVAILABLE', async () => {
    const m = await newMember();
    const noProfile = (await seedStaffActor(w.b, 'trainer', { write: true })) as Actor & { staffId: string };
    const disabled = (await seedStaffActor(w.b, 'trainer', { write: true })) as Actor & { staffId: string };
    await owner`
      insert into app.provider_profiles (organization_id, branch_id, staff_id, provider_kind, enabled, whatsapp_opt_in)
      values (${w.b.orgId}, ${w.b.branchId}, ${disabled.staffId}, 'trainer', false, false)`;
    for (const who of [noProfile.staffId, disabled.staffId, w.receptionist.staffId, w.consultant.staffId]) {
      expectProblem(await reassign(w.consultant, 'consultant', m.memberId, await body(m.memberId, who)), 422, 'PROVIDER_UNAVAILABLE');
    }
    expect(await assignmentsOf(m.memberId)).toHaveLength(1);
  });

  it('a receptionist, a trainer and a member are FORBIDDEN, whatever the body says', async () => {
    const m = await newMember();
    const ok = await body(m.memberId, w.trainerB.staffId);
    expectProblem(await reassign(w.receptionist, 'receptionist', m.memberId, ok), 403, 'FORBIDDEN');
    expectProblem(await reassign(w.trainerA, 'trainer', m.memberId, ok), 403, 'FORBIDDEN');
    expectProblem(await reassign(w.trainerB, 'trainer', m.memberId, ok), 403, 'FORBIDDEN');
    expectProblem(await reassign(m, 'member', m.memberId, ok), 403, 'FORBIDDEN');
    expect(await assignmentsOf(m.memberId)).toHaveLength(1);
  });

  it('a stale expected_member_version is VERSION_CONFLICT; bad bodies are INVALID_REQUEST; an unknown member is NOT_FOUND', async () => {
    const m = await newMember();
    const v = await versionOf(m.memberId);
    expectProblem(
      await reassign(w.consultant, 'consultant', m.memberId, { trainer_staff_id: w.trainerB.staffId, expected_member_version: v + 3, reason: 'x' }),
      409,
      'VERSION_CONFLICT',
    );
    for (const bad of [
      { trainer_staff_id: w.trainerB.staffId, expected_member_version: v },
      { trainer_staff_id: w.trainerB.staffId, expected_member_version: v, reason: '   ' },
      { trainer_staff_id: w.trainerB.staffId, expected_member_version: v, reason: 'x'.repeat(501) },
      { trainer_staff_id: 'nope', expected_member_version: v, reason: 'x' },
      { trainer_staff_id: w.trainerB.staffId, expected_member_version: 0, reason: 'x' },
      { expected_member_version: v, reason: 'x' },
      { trainer_staff_id: w.trainerB.staffId, expected_member_version: v, reason: 'x', bogus: 1 },
    ]) {
      expectProblem(await reassign(w.consultant, 'consultant', m.memberId, bad), 400, 'INVALID_REQUEST');
    }
    expect(await assignmentsOf(m.memberId)).toHaveLength(1);
    expectProblem(await reassign(w.consultant, 'consultant', randomUUID(), { trainer_staff_id: w.trainerB.staffId, expected_member_version: 1, reason: 'x' }), 404, 'NOT_FOUND');
    expectProblem(await send('POST', w.consultant, 'consultant', 'members/not-a-uuid/trainer-assignments', { trainer_staff_id: w.trainerB.staffId, expected_member_version: 1, reason: 'x' }), 404, 'NOT_FOUND');
  });

  it('an inactive member may be reassigned (a trainer assignment is not a booking)', async () => {
    const m = await newMember();
    await owner`update app.member_records set active = false where id = ${m.memberId}`;
    const res = await reassign(w.manager, 'manager', m.memberId, await body(m.memberId, w.trainerB.staffId));
    expect(res.status, JSON.stringify(res.body)).toBe(200);
  });

  it('reassign replayed with the same Idempotency-Key returns the same body and writes one assignment row and one outbox event', async () => {
    const m = await newMember();
    const key = randomUUID();
    const payload = await body(m.memberId, w.trainerB.staffId);
    const a = await reassign(w.consultant, 'consultant', m.memberId, payload, key);
    const b = await reassign(w.consultant, 'consultant', m.memberId, payload, key);
    expect([a.status, b.status]).toEqual([200, 200]);
    // same stored result; only the per-request id differs
    expect(b.body['data']).toEqual(a.body['data']);
    expect(b.body['operation_id']).toBe(a.body['operation_id']);
    expect(await assignmentsOf(m.memberId)).toHaveLength(2);
    const n = (await owner`
      select count(*)::int as n from app.outbox_events where aggregate_id = ${m.memberId} and event_kind = 'member.trainer_reassigned'`)[0]!['n'];
    expect(n).toBe(1);
    const audits = (await owner`
      select count(*)::int as n from app.audit_log where subject_id = ${m.memberId} and action = 'member.reassign_trainer'`)[0]!['n'];
    expect(audits).toBe(1);
  });

  it('two reassignments racing on one version: one 200, the other 409, never a 500 or a double row', async () => {
    const m = await newMember();
    const payload = await body(m.memberId, w.trainerB.staffId);
    const [a, b] = await Promise.all([
      reassign(w.consultant, 'consultant', m.memberId, payload),
      reassign(w.manager, 'manager', m.memberId, payload),
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    expect(await assignmentsOf(m.memberId)).toHaveLength(2);
  });
});

describe('history', () => {
  it('member sees current only; trainer A sees only rows naming A; manager sees both rows', async () => {
    // mOther keeps a booked session with trainer A, so A still sees the member after the hand-over
    const m = w.mOther;
    const res = await reassign(w.manager, 'manager', m.memberId, await body(m.memberId, w.trainerB.staffId));
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const nowRow = res.body['data']['assignment'];

    const asMember = await send('GET', m, 'member', `members/${m.memberId}/trainer-assignments`);
    expect(asMember.status, JSON.stringify(asMember.body)).toBe(200);
    expect((asMember.body['data'] as Json[]).map((r) => r['id'])).toEqual([nowRow['id']]);
    expect(asMember.body['data'][0]['reason']).toBeNull();
    const bName = (await owner`select display_name from app.staff_members where id = ${w.trainerB.staffId}`)[0]!['display_name'];
    expect(asMember.body['data'][0]['trainer_display_name']).toBe(bName);

    const asA = await send('GET', w.trainerA, 'trainer', `members/${m.memberId}/trainer-assignments`);
    expect(asA.status, JSON.stringify(asA.body)).toBe(200);
    expect((asA.body['data'] as Json[]).map((r) => r['trainer_staff_id'])).toEqual([w.trainerA.staffId]);
    expect(asA.body['data'][0]['valid_until']).not.toBeNull();

    const asB = await send('GET', w.trainerB, 'trainer', `members/${m.memberId}/trainer-assignments`);
    expect((asB.body['data'] as Json[]).map((r) => r['id'])).toEqual([nowRow['id']]);

    for (const [role, actor] of [['manager', w.manager], ['consultant', w.consultant], ['receptionist', w.receptionist]] as const) {
      const all = await send('GET', actor, role, `members/${m.memberId}/trainer-assignments`);
      expect(all.status, `${role} ${JSON.stringify(all.body)}`).toBe(200);
      expect((all.body['data'] as Json[]).map((r) => r['trainer_staff_id'])).toEqual([w.trainerB.staffId, w.trainerA.staffId]);
      expect(all.body['data'][0]['reason']).toBe('moved to a trainer with a free evening');
      expect(all.body['page']).toMatchObject({ has_more: false, next_cursor: null });
    }
  });

  it('another member, or a trainer who never had the member, gets NOT_FOUND', async () => {
    const m = await newMember();
    const other = await newMember();
    expectProblem(await send('GET', other, 'member', `members/${m.memberId}/trainer-assignments`), 404, 'NOT_FOUND');
    expectProblem(await send('GET', w.trainerB, 'trainer', `members/${m.memberId}/trainer-assignments`), 404, 'NOT_FOUND');
  });

  it('pages with a cursor and refuses bad query values', async () => {
    const m = await newMember();
    for (const trainer of [w.trainerB, w.trainerA, w.trainerB]) {
      expect((await reassign(w.manager, 'manager', m.memberId, await body(m.memberId, trainer.staffId))).status).toBe(200);
    }
    const seen: string[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const res: Res = await send('GET', w.manager, 'manager', `members/${m.memberId}/trainer-assignments`, undefined, `?limit=2${cursor === null ? '' : `&cursor=${cursor}`}`);
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      seen.push(...(res.body['data'] as Json[]).map((r) => r['id']));
      cursor = res.body['page']['next_cursor'];
      pages++;
    } while (cursor !== null && pages < 20);
    expect(pages).toBe(2);
    expect(new Set(seen).size).toBe(4);
    for (const q of ['?limit=0', '?bogus=1']) {
      expectProblem(await send('GET', w.manager, 'manager', `members/${m.memberId}/trainer-assignments`, undefined, q), 400, 'INVALID_REQUEST');
    }
  });
});

// Plan 15, Task 4 (D224): a linked pair always shares one current trainer, so reassigning one partner reassigns both in the
// same transaction.
describe('reassign a linked member', () => {
  async function linkedPair(): Promise<{ a: MemberPerson; b: MemberPerson }> {
    const a = await newMember();
    const b = await newMember();
    const res = await send('POST', w.consultant, 'consultant', 'couples', {
      member_ids: [a.memberId, b.memberId],
      expected_member_versions: [await versionOf(a.memberId), await versionOf(b.memberId)],
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return { a, b };
  }
  const current = (memberId: string) => owner`
    select trainer_staff_id::text as trainer from app.trainer_assignments
    where member_id = ${memberId} and valid_from <= now() and (valid_until is null or valid_until > now())`;

  it('moves the partner too: both on trainer B, closed rows for both, one event per member, audit per member', async () => {
    const { a, b } = await linkedPair();
    const res = await reassign(w.consultant, 'consultant', a.memberId, await body(a.memberId, w.trainerB.staffId));
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body['data']['assignment']).toMatchObject({ member_id: a.memberId, trainer_staff_id: w.trainerB.staffId });
    expect(res.body['data']['member']).toMatchObject({
      id: a.memberId,
      assigned_trainer: { staff_id: w.trainerB.staffId },
      partner: { member_id: b.memberId },
    });
    for (const m of [a, b]) {
      expect((await current(m.memberId)).map((r) => r['trainer'])).toEqual([w.trainerB.staffId]);
      const rows = await assignmentsOf(m.memberId);
      expect(rows.map((r) => r['trainer'])).toEqual([w.trainerA.staffId, w.trainerB.staffId]);
      expect(rows[0]!['valid_until']).not.toBeNull();
      expect(rows[1]!['valid_until']).toBeNull();
      expect(rows[1]!['reason']).toBe('moved to a trainer with a free evening');
      const events = await owner`
        select payload, dedup_key from app.outbox_events where aggregate_id = ${m.memberId} and event_kind = 'member.trainer_reassigned'`;
      expect(events).toHaveLength(1);
      expect(events[0]!['payload']).toMatchObject({
        member_id: m.memberId,
        from_trainer_staff_id: w.trainerA.staffId,
        to_trainer_staff_id: w.trainerB.staffId,
      });
      const audits = (await owner`
        select count(*)::int as n from app.audit_log where subject_id = ${m.memberId} and action = 'member.reassign_trainer'`)[0]!['n'];
      expect(audits).toBe(1);
    }
    const keys = await owner`
      select dedup_key from app.outbox_events where aggregate_id in (${a.memberId}, ${b.memberId}) and event_kind = 'member.trainer_reassigned'`;
    expect(new Set(keys.map((k) => k['dedup_key'])).size).toBe(2);
    const bVersion = await versionOf(b.memberId);
    expect(bVersion).toBeGreaterThan(1);
  });

  it('reassigning B moves A too; the version check applies to the requested member only', async () => {
    const { a, b } = await linkedPair();
    // A's version moves on its own; B's is the one the request names
    await owner`update app.member_records set updated_at = now() where id = ${a.memberId}`;
    const staleForA = await versionOf(a.memberId);
    const res = await reassign(w.manager, 'manager', b.memberId, await body(b.memberId, w.trainerB.staffId));
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body['data']['assignment']).toMatchObject({ member_id: b.memberId });
    expect((await current(a.memberId)).map((r) => r['trainer'])).toEqual([w.trainerB.staffId]);
    expect((await current(b.memberId)).map((r) => r['trainer'])).toEqual([w.trainerB.staffId]);
    expect(await versionOf(a.memberId)).toBeGreaterThan(staleForA);
    // a stale version of the requested member is VERSION_CONFLICT and neither partner moves
    const stale = await reassign(w.consultant, 'consultant', b.memberId, {
      trainer_staff_id: w.trainerA.staffId,
      expected_member_version: 1,
      reason: 'back again',
    });
    expectProblem(stale, 409, 'VERSION_CONFLICT');
    expect((await current(a.memberId)).map((r) => r['trainer'])).toEqual([w.trainerB.staffId]);
    expect(await assignmentsOf(a.memberId)).toHaveLength(2);
    expect(await assignmentsOf(b.memberId)).toHaveLength(2);
  });

  it('a replay with the same Idempotency-Key writes one pair of rows and one pair of events', async () => {
    const { a, b } = await linkedPair();
    const key = randomUUID();
    const payload = await body(a.memberId, w.trainerB.staffId);
    const first = await reassign(w.consultant, 'consultant', a.memberId, payload, key);
    const again = await reassign(w.consultant, 'consultant', a.memberId, payload, key);
    expect([first.status, again.status]).toEqual([200, 200]);
    expect(again.body['data']).toEqual(first.body['data']);
    for (const m of [a, b]) {
      expect(await assignmentsOf(m.memberId)).toHaveLength(2);
      const n = (await owner`
        select count(*)::int as n from app.outbox_events where aggregate_id = ${m.memberId} and event_kind = 'member.trainer_reassigned'`)[0]!['n'];
      expect(n).toBe(1);
    }
  });

  it('an unlinked ex-partner is not moved', async () => {
    const { a, b } = await linkedPair();
    const [couple] = await owner`select couple_id::text as id from app.member_records where id = ${a.memberId}`;
    const [cv] = await owner`select version::int as v from app.couples where id = ${couple!['id']}`;
    const unlinked = await send('POST', w.consultant, 'consultant', `couples/${couple!['id']}/unlink`, {
      reason: 'they stopped training together',
      expected_version: cv!['v'],
    });
    expect(unlinked.status, JSON.stringify(unlinked.body)).toBe(200);
    const res = await reassign(w.consultant, 'consultant', a.memberId, await body(a.memberId, w.trainerB.staffId));
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect((await current(b.memberId)).map((r) => r['trainer'])).toEqual([w.trainerA.staffId]);
    expect(await assignmentsOf(b.memberId)).toHaveLength(1);
  });
});
