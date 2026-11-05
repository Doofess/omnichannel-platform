import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { owner } from '../../../tests/integration/db/support/db.js';
import { seedMemberActor, seedPackage, type Actor } from '../../../tests/integration/db/support/fixtures.js';
import { addWindow, assignTrainer, at, seedBookingWorld, type BookingWorld, type MemberPerson } from './support/booking.js';
import { testApp, tokenFor } from './support/harness.js';

// Plan 14, Task 7: member activity, membership expiry and admission revocation over HTTP, against the real database
// (D098, D213, D221). Manager only; a repeat of the current value is a no-op that writes no rows.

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
  key: string = randomUUID(),
): Promise<Res> {
  const headers: Record<string, string> = { authorization: `Bearer ${await tokenFor(actor)}`, 'x-acting-role': role };
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (method !== 'GET') headers['idempotency-key'] = key;
  const res = await app.request(`/api/v1/branches/${w.b.branchId}/${path}`, {
    method,
    headers,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: res.status, body: (await res.json()) as Json };
}
function expectProblem(res: Res, status: number, code: string): void {
  expect({ status: res.status, code: res.body['code'] }).toEqual({ status, code });
}

const versionOf = async (memberId: string): Promise<number> =>
  (await owner`select version::int as v from app.member_records where id = ${memberId}`)[0]!['v'] as number;
const rowsOf = async (memberId: string) => ({
  admission: await owner`
    select event_kind, actor_role, actor_staff_id::text as staff, reason from app.admission_events
    where member_id = ${memberId} order by created_at, id`,
  audit: await owner`
    select action, actor_role, reason, before_redacted, after_redacted from app.audit_log
    where subject_id = ${memberId} order by created_at, id`,
});
const activity = async (actor: Actor, role: string, memberId: string, active: boolean, extra: Record<string, unknown> = {}): Promise<Res> =>
  send('POST', actor, role, `members/${memberId}/activity`, {
    active,
    expected_version: await versionOf(memberId),
    reason: 'paid at the desk',
    ...extra,
  });
const expiry = async (actor: Actor, role: string, memberId: string, expiresOn: string | null, extra: Record<string, unknown> = {}): Promise<Res> =>
  send('POST', actor, role, `members/${memberId}/membership-expiry`, {
    expires_on: expiresOn,
    expected_version: await versionOf(memberId),
    reason: 'renewed membership',
    ...extra,
  });
const revoke = async (actor: Actor, role: string, memberId: string, extra: Record<string, unknown> = {}): Promise<Res> =>
  send('POST', actor, role, `members/${memberId}/revoke-admission`, {
    expected_version: await versionOf(memberId),
    reason: 'left the gym',
    ...extra,
  });

describe('activity', () => {
  it('the version register answers is the one activity accepts', async () => {
    const reg = await send('POST', w.manager, 'manager', 'members', {
      display_name: 'Synthetic Chain Member',
      client_number: String(40000 + Math.floor(Math.random() * 50_000)),
      phone_e164: `+9725${Math.floor(10_000_000 + Math.random() * 89_999_999)}`,
    });
    expect(reg.status, JSON.stringify(reg.body)).toBe(201);
    const res = await send('POST', w.manager, 'manager', `members/${reg.body['data']['id']}/activity`, {
      active: true,
      expected_version: reg.body['data']['version'],
      reason: 'Activated at registration',
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body['data']).toMatchObject({ active: true });
    expect(res.body['data']['version']).toBeGreaterThan(reg.body['data']['version'] as number);
  });

  it('a manager switches a new member on: bookable, activity_changed_at moves, reactivate and audit rows exist', async () => {
    const reg = await send('POST', w.receptionist, 'receptionist', 'members', {
      display_name: 'Synthetic New Member',
      client_number: String(40000 + Math.floor(Math.random() * 50_000)),
      phone_e164: `+9725${Math.floor(10_000_000 + Math.random() * 89_999_999)}`,
    });
    expect(reg.status, JSON.stringify(reg.body)).toBe(201);
    const id = reg.body['data']['id'] as string;
    expect(reg.body['data']).toMatchObject({ active: false, bookable: false });
    const [before] = await owner`select activity_changed_at, admission_changed_at from app.member_records where id = ${id}`;

    const res = await activity(w.manager, 'manager', id, true);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body['data']).toMatchObject({ id, active: true, bookable: true });
    expect(res.body['data']['version']).toBe(await versionOf(id));
    const [after] = await owner`select activity_changed_at, admission_changed_at from app.member_records where id = ${id}`;
    expect(new Date(after!['activity_changed_at']).getTime()).toBeGreaterThan(new Date(before!['activity_changed_at']).getTime());
    expect(after!['admission_changed_at']).toEqual(before!['admission_changed_at']);

    const { admission, audit } = await rowsOf(id);
    expect(admission.map((r) => r['event_kind'])).toEqual(['register', 'reactivate']);
    expect(admission[1]).toMatchObject({ actor_role: 'manager', staff: w.manager.staffId, reason: 'paid at the desk' });
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({ action: 'member.activity', actor_role: 'manager', reason: 'paid at the desk' });
    expect(audit[0]!['before_redacted']).toEqual({ active: false });
    expect(audit[0]!['after_redacted']).toEqual({ active: true });
  });

  it('switching off writes set_inactive and leaves the future appointments confirmed (D098)', async () => {
    const id = w.mA.memberId;
    const res = await activity(w.manager, 'manager', id, false, { reason: 'membership lapsed' });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body['data']).toMatchObject({ active: false, bookable: false });
    const { admission } = await rowsOf(id);
    expect(admission.map((r) => r['event_kind'])).toEqual(['set_inactive']);
    const [appt] = await owner`select status from app.appointments where id = ${w.appts.aMine}`;
    expect(appt!['status']).toBe('confirmed');
    // the member still reads their own card and appointments
    const own = await send('GET', w.mA, 'member', `members/${id}`);
    expect(own.status).toBe(200);
  });

  it('the same value again returns the Member unchanged with no new event rows', async () => {
    const id = w.mB.memberId; // active already
    const before = await rowsOf(id);
    const v = await versionOf(id);
    const res = await activity(w.manager, 'manager', id, true);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body['data']).toMatchObject({ id, active: true, version: v });
    expect(await versionOf(id)).toBe(v);
    expect(await rowsOf(id)).toEqual(before);
    // a no-op does not look at the version
    const stale = await activity(w.manager, 'manager', id, true, { expected_version: v + 50 });
    expect(stale.status).toBe(200);
  });

  it('a consultant and a receptionist get FORBIDDEN; a trainer and a member too; bad bodies are INVALID_REQUEST', async () => {
    const id = w.mOther.memberId;
    const v = await versionOf(id);
    for (const [role, actor] of [['consultant', w.consultant], ['receptionist', w.receptionist], ['trainer', w.trainerA]] as const) {
      expectProblem(await activity(actor, role, id, false), 403, 'FORBIDDEN');
    }
    expectProblem(await activity(w.mOther, 'member', id, false), 403, 'FORBIDDEN');
    expect(await versionOf(id)).toBe(v);
    expectProblem(await activity(w.manager, 'manager', id, false, { reason: '   ' }), 400, 'INVALID_REQUEST');
    expectProblem(await activity(w.manager, 'manager', id, 'yes' as unknown as boolean), 400, 'INVALID_REQUEST');
    expectProblem(await activity(w.manager, 'manager', id, false, { reason: undefined }), 400, 'INVALID_REQUEST');
    expectProblem(await activity(w.manager, 'manager', id, false, { expected_version: v + 7 }), 409, 'VERSION_CONFLICT');
    expectProblem(
      await send('POST', w.manager, 'manager', `members/${randomUUID()}/activity`, { active: false, expected_version: 1, reason: 'x' }),
      404,
      'NOT_FOUND',
    );
    expect((await rowsOf(id)).admission).toHaveLength(0);
  });

  it('replaying the same Idempotency-Key returns the same answer and writes one event', async () => {
    const m = (await seedMemberActor(w.b)) as MemberPerson;
    await owner`update app.member_records set active = false where id = ${m.memberId}`;
    const key = randomUUID();
    const body = { active: true, expected_version: await versionOf(m.memberId), reason: 'paid' };
    const first = await send('POST', w.manager, 'manager', `members/${m.memberId}/activity`, body, key);
    const second = await send('POST', w.manager, 'manager', `members/${m.memberId}/activity`, body, key);
    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(second.body['data']).toEqual(first.body['data']);
    expect((await rowsOf(m.memberId)).admission).toHaveLength(1);
  });
});

describe('membership-expiry', () => {
  async function bookable(): Promise<MemberPerson> {
    const m = (await seedMemberActor(w.b)) as MemberPerson;
    await assignTrainer(w.b, m.memberId, w.trainerA.staffId);
    await seedPackage(w.b, m.memberId, { count: 5 });
    return m;
  }
  const book = async (m: MemberPerson, startsAt: string): Promise<Res> =>
    send('POST', m, 'member', 'appointments', {
      provider_staff_id: w.trainerA.staffId,
      appointment_type_id: w.typeT,
      starts_at: startsAt,
    });

  it('a manager sets the expiry: bookable on that date, not the next; null restores it; an earlier date is allowed (D221)', async () => {
    const m = await bookable();
    // the published period of the world covers Thursday and Friday 2027-01-07/08 for trainer A
    await addWindow(w.b, w.perA1, w.trainerA.staffId, at('2027-01-07', '10:00'), at('2027-01-07', '11:00'));
    await addWindow(w.b, w.perA1, w.trainerA.staffId, at('2027-01-08', '10:00'), at('2027-01-08', '11:00'));

    const res = await expiry(w.manager, 'manager', m.memberId, '2027-01-07');
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body['data']).toMatchObject({ membership_expires_on: '2027-01-07', membership_current: true, bookable: true });
    expect(res.body['data']['version']).toBe(await versionOf(m.memberId));
    expectProblem(await book(m, at('2027-01-08', '10:00')), 422, 'MEMBER_INACTIVE');
    expect((await book(m, at('2027-01-07', '10:00'))).status).toBe(201);

    // an earlier date than the current one is allowed
    const earlier = await expiry(w.manager, 'manager', m.memberId, '2027-01-05');
    expect(earlier.status, JSON.stringify(earlier.body)).toBe(200);
    expect(earlier.body['data']).toMatchObject({ membership_expires_on: '2027-01-05', bookable: true });
    // a date already past on the API clock (2027-01-03) turns bookable off
    const past = await expiry(w.manager, 'manager', m.memberId, '2027-01-02');
    expect(past.body['data']).toMatchObject({ membership_expires_on: '2027-01-02', membership_current: false, bookable: false });

    // null removes the expiry
    const cleared = await expiry(w.manager, 'manager', m.memberId, null);
    expect(cleared.body['data']).toMatchObject({ membership_expires_on: null, membership_current: true, bookable: true });
    expect((await book(m, at('2027-01-08', '10:00'))).status).toBe(201);

    const { audit, admission } = await rowsOf(m.memberId);
    const changes = audit.filter((r) => r['action'] === 'member.membership_expiry');
    expect(changes).toHaveLength(4);
    expect(changes[0]).toMatchObject({ actor_role: 'manager', reason: 'renewed membership' });
    expect(changes[0]!['before_redacted']).toEqual({ membership_expires_on: null });
    expect(changes[0]!['after_redacted']).toEqual({ membership_expires_on: '2027-01-07' });
    expect(admission).toHaveLength(0); // an expiry is not an admission change
  });

  it('the same value again is a no-op; a consultant, receptionist and trainer get FORBIDDEN; a bad body is INVALID_REQUEST', async () => {
    const id = w.mNone.memberId;
    await expiry(w.manager, 'manager', id, '2027-03-01');
    const before = await rowsOf(id);
    const v = await versionOf(id);
    const again = await expiry(w.manager, 'manager', id, '2027-03-01');
    expect(again.status).toBe(200);
    expect(again.body['data']).toMatchObject({ membership_expires_on: '2027-03-01', version: v });
    expect(await rowsOf(id)).toEqual(before);

    for (const [role, actor] of [['consultant', w.consultant], ['receptionist', w.receptionist], ['trainer', w.trainerA]] as const) {
      expectProblem(await expiry(actor, role, id, '2027-04-01'), 403, 'FORBIDDEN');
    }
    expect(await versionOf(id)).toBe(v);
    expectProblem(await expiry(w.manager, 'manager', id, '2027-04-01', { reason: undefined }), 400, 'INVALID_REQUEST');
    expectProblem(await expiry(w.manager, 'manager', id, '2027-04-01', { reason: '' }), 400, 'INVALID_REQUEST');
    expectProblem(await expiry(w.manager, 'manager', id, '01/04/2027'), 400, 'INVALID_REQUEST');
    expectProblem(await expiry(w.manager, 'manager', id, '2027-04-01', { expected_version: v + 3 }), 409, 'VERSION_CONFLICT');
  });
});

describe('revoke-admission', () => {
  it('a manager revokes: revoked state, a revoke event, the member session is refused, appointments stay confirmed', async () => {
    const id = w.mOther.memberId;
    const res = await revoke(w.manager, 'manager', id);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body['data']).toMatchObject({ id, admission_state: 'revoked' });
    expect(res.body['data']['version']).toBe(await versionOf(id));

    const { admission, audit } = await rowsOf(id);
    expect(admission).toHaveLength(1);
    expect(admission[0]).toMatchObject({ event_kind: 'revoke', actor_role: 'manager', staff: w.manager.staffId, reason: 'left the gym' });
    expect(audit.filter((r) => r['action'] === 'member.revoke_admission')).toHaveLength(1);
    const [binding] = await owner`
      select revoked_at, revocation_reason from app.member_auth_bindings where member_id = ${id}`;
    expect(binding!['revoked_at']).not.toBeNull();

    // the member's own session no longer acts as a member
    const own = await send('GET', w.mOther, 'member', `members/${id}`);
    expectProblem(own, 403, 'ADMISSION_REQUIRED');
    // their appointments stay confirmed
    const [appt] = await owner`select status from app.appointments where id = ${w.appts.aOther}`;
    expect(appt!['status']).toBe('confirmed');

    // revoking again returns the Member unchanged, with no new rows
    const v = await versionOf(id);
    const again = await revoke(w.manager, 'manager', id);
    expect(again.status).toBe(200);
    expect(again.body['data']).toMatchObject({ admission_state: 'revoked', version: v });
    expect(await versionOf(id)).toBe(v);
    expect((await rowsOf(id)).admission).toHaveLength(1);
  });

  it('a consultant, receptionist and trainer get FORBIDDEN; a stale version is VERSION_CONFLICT; a missing reason is INVALID_REQUEST', async () => {
    const id = w.mNoCredit.memberId;
    const v = await versionOf(id);
    for (const [role, actor] of [['consultant', w.consultant], ['receptionist', w.receptionist], ['trainer', w.trainerA]] as const) {
      expectProblem(await revoke(actor, role, id), 403, 'FORBIDDEN');
    }
    expectProblem(await revoke(w.manager, 'manager', id, { expected_version: v + 5 }), 409, 'VERSION_CONFLICT');
    expectProblem(await revoke(w.manager, 'manager', id, { reason: undefined }), 400, 'INVALID_REQUEST');
    const [row] = await owner`select admission_state from app.member_records where id = ${id}`;
    expect(row!['admission_state']).toBe('registered');
    expect(await versionOf(id)).toBe(v);
  });
});
