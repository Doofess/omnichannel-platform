import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { owner } from '../../../tests/integration/db/support/db.js';
import {
  seedAuthSession,
  seedBranch,
  seedBranchIn,
  seedMemberActor,
  seedStaffActor,
  seedType,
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

// S03 part 1: a manager's sign-out of a person who also has another branch ends the login to that branch only.

/** A branch route of the acting role: the trainer's team list, or the member's own notifications. */
async function at(actor: Actor, branch: Branch, role: string): Promise<Res> {
  const path = role === 'member' ? 'me/notifications' : 'team';
  const res = await app.request(`/api/v1/branches/${branch.branchId}/${path}`, {
    headers: { authorization: `Bearer ${await tokenFor(actor)}`, 'x-acting-role': role },
  });
  return { status: res.status, body: (await res.json()) as Json };
}

async function grantIn(branch: Branch, staffId: string, role: string = 'trainer'): Promise<void> {
  await owner`
    insert into app.staff_role_grants (organization_id, branch_id, staff_id, role, can_read, can_write)
    values (${branch.orgId}, ${branch.branchId}, ${staffId}, ${role}, true, false)`;
}

/** A trainer of this branch who also has a grant in a second branch of the organization. */
async function twoBranchTrainer() {
  const other = await seedBranchIn(b.orgId);
  const person = (await seedStaffActor(b, 'trainer')) as Actor & { staffId: string };
  await grantIn(other, person.staffId);
  return { other, person };
}

describe('a sign-out of one branch', () => {
  it("a manager's sign-out of a two-branch staff member: 403 BRANCH_SIGNED_OUT at this branch, 200 at the other, same token", async () => {
    const { other, person } = await twoBranchTrainer();
    expect((await at(person, b, 'trainer')).status).toBe(200);
    const res = await revoke(manager, 'manager', 'staff', person.staffId);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expectProblem(await at(person, b, 'trainer'), 403, 'BRANCH_SIGNED_OUT');
    expect((await at(person, other, 'trainer')).status).toBe(200);
    expect((await meAs(person)).status).toBe(200);
  });

  it('the answer of the revoke route has only revoked_sessions and revoked_devices', async () => {
    const { person } = await twoBranchTrainer();
    const res = await revoke(manager, 'manager', 'staff', person.staffId);
    expect(Object.keys(res.body['data']).sort()).toEqual(['revoked_devices', 'revoked_sessions']);
    expect(res.body['data']).toEqual({ revoked_sessions: 1, revoked_devices: 0 });
  });

  it('after a new code sign-in the branch opens again', async () => {
    const { person } = await twoBranchTrainer();
    await revoke(manager, 'manager', 'staff', person.staffId);
    expectProblem(await at(person, b, 'trainer'), 403, 'BRANCH_SIGNED_OUT');
    const fresh = await seedAuthSession(person.accountId);
    await owner`select app.session_register_for(${person.accountId}::uuid, ${fresh}::uuid, 'code')`;
    expect((await at({ ...person, sessionId: fresh }, b, 'trainer')).status).toBe(200);
    // the old session stays signed out
    expectProblem(await at(person, b, 'trainer'), 403, 'BRANCH_SIGNED_OUT');
  });

  it('a one-branch staff member is signed out everywhere (SESSION_REVOKED), as before', async () => {
    const trainer = await seedStaffActor(b, 'trainer');
    expect((await at(trainer, b, 'trainer')).status).toBe(200);
    await revoke(manager, 'manager', 'staff', trainer.staffId!);
    expectProblem(await at(trainer, b, 'trainer'), 401, 'SESSION_REVOKED');
    expect((await meAs(trainer)).status).toBe(401);
  });

  it('access off wins over the sign-out (STAFF_ACCESS_OFF)', async () => {
    const { other, person } = await twoBranchTrainer();
    await revoke(manager, 'manager', 'staff', person.staffId);
    await owner`insert into app.staff_branch_access_off (organization_id, branch_id, staff_id)
                values (${b.orgId}, ${b.branchId}, ${person.staffId})`;
    expectProblem(await at(person, b, 'trainer'), 403, 'STAFF_ACCESS_OFF');
    expect((await at(person, other, 'trainer')).status).toBe(200);
  });

  it('a missing verified phone wins over the sign-out (PHONE_NOT_VERIFIED); no grant stays STAFF_GRANT_REQUIRED', async () => {
    const { person } = await twoBranchTrainer();
    await revoke(manager, 'manager', 'staff', person.staffId);
    expectProblem(await at(person, b, 'receptionist'), 403, 'STAFF_GRANT_REQUIRED');
    await owner`update app.app_accounts set verified_phone_e164 = null, phone_verified_at = null where id = ${person.accountId}`;
    expectProblem(await at(person, b, 'trainer'), 403, 'PHONE_NOT_VERIFIED');
  });

  it("a member who is staff elsewhere: BRANCH_SIGNED_OUT at the member's branch, a hidden card wins (MEMBER_NOW_STAFF)", async () => {
    const other = await seedBranchIn(b.orgId);
    const member = await seedMemberActor(b);
    const staffId = randomUUID();
    await owner`
      insert into app.staff_members (id, organization_id, account_id, display_name, state, phone_e164)
      select ${staffId}, ${b.orgId}, a.id, ${'staff-' + staffId}, 'active', a.verified_phone_e164
        from app.app_accounts a where a.id = ${member.accountId}`;
    await grantIn(other, staffId);
    expect((await at(member, b, 'member')).status).toBe(200);
    const res = await revoke(manager, 'manager', 'members', member.memberId);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expectProblem(await at(member, b, 'member'), 403, 'BRANCH_SIGNED_OUT');
    expect((await at(member, other, 'trainer')).status).toBe(200);
    await owner`update app.member_records set hidden_at = now(), hidden_staff_id = ${staffId}, active = false, activity_changed_at = now()
                 where id = ${member.memberId}`;
    expectProblem(await at(member, b, 'member'), 403, 'MEMBER_NOW_STAFF');
  });
});

describe('account-level routes leave out a signed-out branch (S03)', () => {
  it('/me/colours lists the types of the open branch only, and a colour write for the closed branch is NOT_FOUND', async () => {
    const { other, person } = await twoBranchTrainer();
    const typeHere = await seedType(b, 'trainer_session');
    const typeThere = await seedType(other, 'trainer_session');
    const colours = async (): Promise<string[]> => {
      const res = await app.request('/api/v1/me/colours', { headers: { authorization: `Bearer ${await tokenFor(person)}` } });
      expect(res.status).toBe(200);
      return (((await res.json()) as Json)['data']['types'] as Json[]).map((t) => t['appointment_type_id'] as string).sort();
    };
    expect(await colours()).toEqual([typeHere, typeThere].sort());
    await revoke(manager, 'manager', 'staff', person.staffId);
    expect(await colours()).toEqual([typeThere]);
    const put = await app.request(`/api/v1/me/colours/types/${typeHere}`, {
      method: 'PUT',
      headers: { authorization: `Bearer ${await tokenFor(person)}`, 'content-type': 'application/json' },
      body: JSON.stringify({ colour_key: 'blue' }),
    });
    expect(put.status).toBe(404);
  });
});
