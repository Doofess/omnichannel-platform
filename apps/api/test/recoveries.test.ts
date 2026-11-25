import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { owner } from '../../../tests/integration/db/support/db.js';
import {
  randomPhone,
  seedBranch,
  seedMemberActor,
  seedStaffActor,
  type Actor,
  type Branch,
} from '../../../tests/integration/db/support/fixtures.js';
import { FakeMinter } from './support/fake-minter.js';
import { testApp, tokenFor } from './support/harness.js';

// Phone sign-in server plan, Task 6 (D097 as revised): POST /branches/:branch_id/recoveries moves a member or a staff
// member to a new number; the person is bound again only by the next code sign-in for that number.

const minter = new FakeMinter();
const t = testApp({ sessionMinter: minter });
const { app } = t;
afterAll(async () => {
  await t.db.$client.end({ timeout: 1 });
});
beforeEach(() => {
  t.fake.reset();
  minter.minted.length = 0;
  minter.created.length = 0;
  minter.deleted.length = 0;
});

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
type Res = { status: number; body: Json };

async function recover(b: Branch, actor: Actor, role: string, body: Record<string, unknown>, key = randomUUID()): Promise<Res> {
  const res = await app.request(`/api/v1/branches/${b.branchId}/recoveries`, {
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

const full = (over: Record<string, unknown> = {}) => ({
  member_id: null,
  staff_id: null,
  new_phone_e164: randomPhone(),
  id_checked: true,
  reason: 'lost phone',
  ...over,
});

describe('POST /branches/:branch_id/recoveries', () => {
  it('by a manager answers 201 with the recovery and the counts', async () => {
    const b = await seedBranch();
    const manager = await seedStaffActor(b, 'manager', { write: true });
    const member = await seedMemberActor(b);
    const res = await recover(b, manager, 'manager', full({ member_id: member.memberId }));
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(Object.keys(res.body['data']).sort()).toEqual(['recovery_id', 'revoked_devices', 'revoked_sessions', 'state']);
    expect(res.body['data']).toMatchObject({ state: 'awaiting_verification', revoked_sessions: 1, revoked_devices: 0 });
    const [row] = await owner`select state, member_id from app.recovery_requests where id = ${res.body['data']['recovery_id'] as string}`;
    expect(row).toMatchObject({ state: 'awaiting_verification', member_id: member.memberId });
  });

  it('recovers a staff member, and a replay with the same key answers the same recovery', async () => {
    const b = await seedBranch();
    const manager = await seedStaffActor(b, 'manager', { write: true });
    const trainer = await seedStaffActor(b, 'trainer');
    const body = full({ staff_id: trainer.staffId });
    const key = randomUUID();
    const first = await recover(b, manager, 'manager', body, key);
    expect(first.status).toBe(201);
    const again = await recover(b, manager, 'manager', body, key);
    expect(again.status).toBe(201);
    expect(again.body['data']['recovery_id']).toBe(first.body['data']['recovery_id']);
    expect((await owner`select count(*)::int as n from app.recovery_requests where staff_id = ${trainer.staffId!}`)[0]!['n']).toBe(1);
  });

  it('id_checked false is INVALID_REQUEST; both or neither subject is INVALID_REQUEST', async () => {
    const b = await seedBranch();
    const manager = await seedStaffActor(b, 'manager', { write: true });
    const member = await seedMemberActor(b);
    const trainer = await seedStaffActor(b, 'trainer');
    for (const body of [
      full({ member_id: member.memberId, id_checked: false }),
      full({ member_id: member.memberId, staff_id: trainer.staffId }),
      full(),
    ]) {
      const res = await recover(b, manager, 'manager', body);
      expect(res.status, JSON.stringify(res.body)).toBe(400);
      expect(res.body['code']).toBe('INVALID_REQUEST');
    }
    const bad = await recover(b, manager, 'manager', full({ member_id: member.memberId, new_phone_e164: '12345' }));
    expect(bad.status).toBe(400);
    expect(bad.body['code']).toBe('PHONE_INVALID');
  });

  it('a staff number change without the tick is 409 ID_CHECK_REQUIRED when the person has signed in, and 201 when they never have', async () => {
    const b = await seedBranch();
    const manager = await seedStaffActor(b, 'manager', { write: true });
    const signedIn = await seedStaffActor(b, 'trainer');
    const refused = await recover(b, manager, 'manager', full({ staff_id: signedIn.staffId, id_checked: false }));
    expect(refused.status, JSON.stringify(refused.body)).toBe(409);
    expect(refused.body['code']).toBe('ID_CHECK_REQUIRED');
    expect((await owner`select phone_e164 from app.staff_members where id = ${signedIn.staffId!}`)[0]!['phone_e164']).toBe(signedIn.phone);
    expect((await owner`select state from app.session_access where id = ${signedIn.sessionId}`)[0]!['state']).toBe('valid');

    const never = randomUUID();
    await owner`insert into app.staff_members (id, organization_id, display_name, state, phone_e164) values (${never}, ${b.orgId}, ${'staff-' + never}, 'invited', ${randomPhone()})`;
    await owner`
      insert into app.staff_role_grants (organization_id, branch_id, staff_id, role, can_read, can_write)
      values (${b.orgId}, ${b.branchId}, ${never}, 'trainer', true, false)`;
    const newPhone = randomPhone();
    const ok = await recover(b, manager, 'manager', full({ staff_id: never, new_phone_e164: newPhone, id_checked: false }));
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);
    expect(ok.body['data']).toMatchObject({ state: 'completed', revoked_sessions: 0, revoked_devices: 0 });
    expect((await owner`select phone_e164 from app.staff_members where id = ${never}`)[0]!['phone_e164']).toBe(newPhone);

    // A member always needs the tick; the body is refused before the database.
    const member = await seedMemberActor(b);
    const memberRes = await recover(b, manager, 'manager', full({ member_id: member.memberId, id_checked: false }));
    expect(memberRes.status).toBe(400);
    expect(memberRes.body['code']).toBe('INVALID_REQUEST');
  });

  it("after a number change the staff member's session is refused", async () => {
    const b = await seedBranch();
    const manager = await seedStaffActor(b, 'manager', { write: true });
    const trainer = await seedStaffActor(b, 'trainer');
    const token = await tokenFor(trainer);
    expect((await app.request('/api/v1/me', { headers: { authorization: `Bearer ${token}` } })).status).toBe(200);
    const res = await recover(b, manager, 'manager', full({ staff_id: trainer.staffId }));
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect((await app.request('/api/v1/me', { headers: { authorization: `Bearer ${token}` } })).status).toBe(401);
  });

  it("after a number change the member's session is refused", async () => {
    const b = await seedBranch();
    const manager = await seedStaffActor(b, 'manager', { write: true });
    const member = await seedMemberActor(b);
    const token = await tokenFor(member);
    expect((await app.request('/api/v1/me', { headers: { authorization: `Bearer ${token}` } })).status).toBe(200);
    const res = await recover(b, manager, 'manager', full({ member_id: member.memberId }));
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect((await app.request('/api/v1/me', { headers: { authorization: `Bearer ${token}` } })).status).toBe(401);
  });

  it('a fitness manager is STAFF_GRANT_REQUIRED (accounts.recover is not theirs)', async () => {
    const b = await seedBranch();
    const fitness = await seedStaffActor(b, 'fitness_manager', { write: true });
    const member = await seedMemberActor(b);
    const res = await recover(b, fitness, 'fitness_manager', full({ member_id: member.memberId }));
    expect(res.status).toBe(403);
    expect(res.body['code']).toBe('STAFF_GRANT_REQUIRED');
    expect((await owner`select state from app.session_access where id = ${member.sessionId}`)[0]!['state']).toBe('valid');
  });

  it('a receptionist is STAFF_GRANT_REQUIRED', async () => {
    const b = await seedBranch();
    const receptionist = await seedStaffActor(b, 'receptionist', { write: true });
    const member = await seedMemberActor(b);
    const res = await recover(b, receptionist, 'receptionist', full({ member_id: member.memberId }));
    expect(res.body['code']).toBe('STAFF_GRANT_REQUIRED');
  });

  it('the person then signs in with the new number by code and lands in the same account', async () => {
    const b = await seedBranch();
    const manager = await seedStaffActor(b, 'manager', { write: true });
    const member = await seedMemberActor(b);
    const newPhone = randomPhone();
    const res = await recover(b, manager, 'manager', full({ member_id: member.memberId, new_phone_e164: newPhone }));
    expect(res.status).toBe(201);

    const install = randomUUID();
    const start = await app.request('/api/v1/auth/sign-in/codes', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'idempotency-key': randomBytes(16).toString('hex') },
      body: JSON.stringify({ phone_e164: newPhone, install_id: install, locale: 'he', client: 'android' }),
    });
    expect(start.status).toBe(201);
    const challenge = ((await start.json()) as Json)['data']['challenge_id'] as string;
    minter.created.length = 0;
    const verify = await app.request(`/api/v1/auth/sign-in/codes/${challenge}/verify`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code: '123456', install_id: install }),
    });
    expect(verify.status, await verify.clone().text()).toBe(200);
    const data = ((await verify.json()) as Json)['data'];
    expect(data['account_id']).toBe(member.accountId);
    expect(minter.created).toEqual([]);
    expect(
      (await owner`select state, new_account_id from app.recovery_requests where id = ${res.body['data']['recovery_id'] as string}`)[0],
    ).toMatchObject({ state: 'completed', new_account_id: member.accountId });
    const me = await app.request('/api/v1/me', { headers: { authorization: `Bearer ${data['session']['access_token']}` } });
    expect(me.status).toBe(200);
  });
});
