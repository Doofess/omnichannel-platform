import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { owner } from '../../../tests/integration/db/support/db.js';
import {
  seedBranch,
  seedMemberActor,
  seedStaffActor,
  type Actor,
  type Branch,
} from '../../../tests/integration/db/support/fixtures.js';
import { newUser, testApp, tokenFor } from './support/harness.js';

// Phone sign-in server plan, Task 3: an authenticated call slides its session to 90 days, and a manager revokes the
// sessions of a staff member or a member over HTTP.

const { app, db } = testApp();
let b: Branch;
let manager: Actor;
let receptionist: Actor;

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
type Res = { status: number; body: Json };

beforeAll(async () => {
  b = await seedBranch();
  manager = await seedStaffActor(b, 'manager', { write: true });
  receptionist = await seedStaffActor(b, 'receptionist', { write: true });
}, 120_000);
afterAll(async () => {
  await db.$client.end({ timeout: 1 });
});

const meAs = async (actor: Actor): Promise<Response> =>
  app.request('/api/v1/me', { headers: { authorization: `Bearer ${await tokenFor(actor)}` } });

async function revoke(
  actor: Actor,
  role: string,
  kind: 'staff' | 'members',
  id: string,
  body: Record<string, unknown> = { reason: 'lost phone' },
  key: string = randomUUID(),
): Promise<Res> {
  const res = await app.request(`/api/v1/branches/${b.branchId}/${kind}/${id}/sessions/revoke`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${await tokenFor(actor)}`,
      'x-acting-role': role,
      'content-type': 'application/json',
      'idempotency-key': key,
    },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: (await res.json()) as Json };
}

function expectProblem(res: Res, status: number, code: string): void {
  expect(res.status, JSON.stringify(res.body)).toBe(status);
  expect(res.body['code']).toBe(code);
}

describe('sliding sessions', () => {
  it('an authenticated call slides a session last seen two days ago to 90 days', async () => {
    const { sessionId, token } = await newUser();
    const first = await app.request('/api/v1/me', { headers: { authorization: `Bearer ${token}` } });
    expect(first.status).toBe(200);
    await owner`
      update app.session_access
         set last_seen_at = now() - interval '2 days', expires_at = now() + interval '10 days'
       where id = ${sessionId}`;
    const second = await app.request('/api/v1/me', { headers: { authorization: `Bearer ${token}` } });
    expect(second.status).toBe(200);
    const [r] = await owner`
      select expires_at > now() + interval '89 days' as long, last_seen_at > now() - interval '1 minute' as seen_now
        from app.session_access where id = ${sessionId}`;
    expect(r).toMatchObject({ long: true, seen_now: true });
  });

  it('a call from a session seen today leaves the expiry alone', async () => {
    const { sessionId, token } = await newUser();
    await app.request('/api/v1/me', { headers: { authorization: `Bearer ${token}` } });
    await owner`update app.session_access set expires_at = now() + interval '10 days' where id = ${sessionId}`;
    expect((await app.request('/api/v1/me', { headers: { authorization: `Bearer ${token}` } })).status).toBe(200);
    const [r] = await owner`select expires_at < now() + interval '11 days' as same from app.session_access where id = ${sessionId}`;
    expect(r!['same']).toBe(true);
  });
});

describe('POST /branches/:b/staff/:id/sessions/revoke', () => {
  it("by a manager answers the counts, and the trainer's next call is SESSION_REVOKED", async () => {
    const trainer = await seedStaffActor(b, 'trainer');
    expect((await meAs(trainer)).status).toBe(200);
    const res = await revoke(manager, 'manager', 'staff', trainer.staffId!);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body['data']).toEqual({ revoked_sessions: 1, revoked_devices: 0 });
    expect((await meAs(trainer)).status).toBe(401);
  });

  it('replaying the same Idempotency-Key returns the first answer', async () => {
    const trainer = await seedStaffActor(b, 'trainer');
    const key = randomUUID();
    const first = await revoke(manager, 'manager', 'staff', trainer.staffId!, { reason: 'twice' }, key);
    const second = await revoke(manager, 'manager', 'staff', trainer.staffId!, { reason: 'twice' }, key);
    expect(second.status).toBe(200);
    expect(second.body['data']).toEqual(first.body['data']);
    expect(first.body['data']).toEqual({ revoked_sessions: 1, revoked_devices: 0 });
    const [audit] = await owner`
      select count(*)::int as n from app.audit_log where subject_id = ${trainer.staffId!} and action = 'account.sessions_revoked'`;
    expect(audit!['n']).toBe(1);
  });

  it('a receptionist is STAFF_GRANT_REQUIRED (403)', async () => {
    const trainer = await seedStaffActor(b, 'trainer');
    expectProblem(await revoke(receptionist, 'receptionist', 'staff', trainer.staffId!), 403, 'STAFF_GRANT_REQUIRED');
    expect((await meAs(trainer)).status).toBe(200);
  });

  it('a body without a reason is INVALID_REQUEST', async () => {
    const trainer = await seedStaffActor(b, 'trainer');
    expectProblem(await revoke(manager, 'manager', 'staff', trainer.staffId!, {}), 400, 'INVALID_REQUEST');
    expectProblem(await revoke(manager, 'manager', 'staff', trainer.staffId!, { reason: '   ' }), 400, 'INVALID_REQUEST');
    expect((await meAs(trainer)).status).toBe(200);
  });
});

describe('POST /branches/:b/members/:id/sessions/revoke', () => {
  it('by a receptionist is STAFF_GRANT_REQUIRED (403)', async () => {
    const member = await seedMemberActor(b);
    expectProblem(await revoke(receptionist, 'receptionist', 'members', member.memberId), 403, 'STAFF_GRANT_REQUIRED');
    expect((await meAs(member)).status).toBe(200);
  });

  it("by a manager answers the counts, and the member's next call is SESSION_REVOKED", async () => {
    const member = await seedMemberActor(b);
    expect((await meAs(member)).status).toBe(200);
    const res = await revoke(manager, 'manager', 'members', member.memberId);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body['data']).toEqual({ revoked_sessions: 1, revoked_devices: 0 });
    expect((await meAs(member)).status).toBe(401);
  });
});
