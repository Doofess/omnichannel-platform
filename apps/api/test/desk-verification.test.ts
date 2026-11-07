import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import {
  randomPhone,
  registerPhone,
  seedAccount,
  seedBranch,
  seedMember,
  seedSession,
  seedStaff,
  seedStaffActor,
  type Actor,
  type Branch,
} from '../../../tests/integration/db/support/fixtures.js';
import { owner } from '../../../tests/integration/db/support/db.js';
import { testApp, tokenFor } from './support/harness.js';

const { app, db } = testApp();
afterAll(async () => {
  await db.$client.end({ timeout: 1 });
});

const OPEN = '/api/v1/auth/desk-verification';

interface Json {
  code?: string;
  data?: Record<string, unknown>;
}

async function send(
  method: string,
  path: string,
  token: string,
  body?: unknown,
  opts: { key?: string; role?: string } = {},
): Promise<Response> {
  const headers: Record<string, string> = { 'content-type': 'application/json', authorization: `Bearer ${token}` };
  if (opts.role !== undefined) headers['x-acting-role'] = opts.role;
  if (method !== 'GET') headers['idempotency-key'] = opts.key ?? randomUUID();
  return app.request(path, { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
}
const json = async (res: Response): Promise<Json> => (await res.json()) as Json;

/** A member waiting for a code: an account with a session and no verified phone. */
async function waiting(): Promise<Actor & { token: string }> {
  const accountId = await seedAccount();
  const sessionId = await seedSession(accountId);
  const actor: Actor = { accountId, sessionId, role: 'account' };
  return { ...actor, token: await tokenFor(actor) };
}
async function registered(b: Branch) {
  const phone = randomPhone();
  const { memberId, customerId } = await seedMember(b, { phone });
  await registerPhone(b, memberId);
  return { memberId, customerId, phone };
}
async function staff(b: Branch, role: 'receptionist' | 'manager' | 'trainer' | 'area_manager') {
  const s = await seedStaffActor(b, role, { write: true });
  return { ...s, token: await tokenFor(s) };
}
const listPath = (b: Branch) => `/api/v1/branches/${b.branchId}/desk-verifications`;
async function listItems(b: Branch, token: string, role: string): Promise<Record<string, unknown>[]> {
  const res = await send('GET', listPath(b), token, undefined, { role });
  expect(res.status).toBe(200);
  return (await json(res)).data?.['items'] as Record<string, unknown>[];
}

describe('desk verification over the API (D201)', () => {
  it('a member opens a request, a receptionist approves it, and the member is admitted', async () => {
    const b = await seedBranch();
    const m = await registered(b);
    const member = await waiting();
    const rec = await staff(b, 'receptionist');

    const opened = await send('POST', OPEN, member.token, { branch_id: b.branchId, phone_e164: m.phone });
    expect(opened.status).toBe(201);
    const openedBody = await json(opened);
    expect(openedBody.data).toMatchObject({ state: 'open' });
    expect(typeof openedBody.data?.['requested_at']).toBe('string');
    expect(openedBody.data?.['reference']).toMatch(/^[0-9A-F]{6}$/);

    const mine = await json(await send('GET', '/api/v1/me', member.token));
    expect(mine.data).toMatchObject({
      phone_verification_required: true,
      desk_verification: {
        state: 'open',
        branch_id: b.branchId,
        phone_e164: m.phone,
        reference: openedBody.data?.['reference'],
      },
    });

    const items = await listItems(b, rec.token, 'receptionist');
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      phone_e164: m.phone,
      member: { id: m.memberId, display_name: `member-${m.customerId}` },
    });
    expect(Object.keys(items[0] ?? {}).sort()).toEqual([
      'client',
      'id',
      'kind',
      'member',
      'phone_e164',
      'reference',
      'requested_at',
      'staff',
      'version',
    ]);
    expect(items[0]).toMatchObject({ kind: 'attach', client: null });
    expect(items[0]?.['staff']).toBeNull();
    const meDesk = mine.data?.['desk_verification'] as Record<string, unknown>;
    expect(items[0]?.['reference']).toBe(meDesk['reference']);
    const id = items[0]?.['id'] as string;

    const approved = await send(
      'POST',
      `${listPath(b)}/${id}/approve`,
      rec.token,
      { member_id: m.memberId, staff_id: null },
      { role: 'receptionist' },
    );
    expect(approved.status).toBe(200);
    expect((await json(approved)).data).toEqual({ state: 'approved', member_id: m.memberId, staff_id: null });

    const after = await json(await send('GET', '/api/v1/me', member.token));
    expect(after.data).toMatchObject({ phone_verification_required: false, desk_verification: null });
    expect((after.data?.['branches'] as Record<string, unknown>[])[0]).toMatchObject({
      branch_id: b.branchId,
      admission: 'admitted',
      member_id: m.memberId,
    });
    expect(await listItems(b, rec.token, 'receptionist')).toHaveLength(0);
  });

  it('lists a staff subject, and a staff-only approval verifies the phone without a member (D203)', async () => {
    const b = await seedBranch();
    const phone = randomPhone();
    const staffId = await seedStaff(b.orgId, phone);
    await owner`insert into app.staff_role_grants (organization_id, branch_id, staff_id, role, can_read, can_write)
                values (${b.orgId}, ${b.branchId}, ${staffId}, 'trainer', true, false)`;
    const member = await waiting();
    const rec = await staff(b, 'receptionist');
    await send('POST', OPEN, member.token, { branch_id: b.branchId, phone_e164: phone });
    const items = await listItems(b, rec.token, 'receptionist');
    expect(items[0]).toMatchObject({ member: null, staff: { id: staffId, display_name: 'staff-' + staffId } });
    const approved = await send(
      'POST',
      `${listPath(b)}/${items[0]?.['id'] as string}/approve`,
      rec.token,
      { member_id: null, staff_id: staffId },
      { role: 'receptionist' },
    );
    expect(approved.status).toBe(200);
    expect((await json(approved)).data).toEqual({ state: 'approved', member_id: null, staff_id: staffId });
    const after = await json(await send('GET', '/api/v1/me', member.token));
    expect(after.data).toMatchObject({ phone_verification_required: false, desk_verification: null });
  });

  it('a staff-only invited phone is approved at the desk and its row is linked; an account already linked in the organization is 409 STAFF_PHONE_TAKEN (D306, D203)', async () => {
    const b = await seedBranch();
    const rec = await staff(b, 'receptionist');
    const invite = async (phone: string) => {
      const id = randomUUID();
      await owner`insert into app.staff_members (id, organization_id, display_name, state, phone_e164)
        values (${id}, ${b.orgId}, 'invited', 'invited', ${phone})`;
      await owner`insert into app.staff_role_grants (organization_id, branch_id, staff_id, role, can_read, can_write)
        values (${b.orgId}, ${b.branchId}, ${id}, 'trainer', true, true)`;
      return id;
    };
    const approveFor = async (phone: string, staffId: string, prelink?: (accountId: string) => Promise<void>) => {
      const member = await waiting();
      await prelink?.(member.accountId);
      expect((await send('POST', OPEN, member.token, { branch_id: b.branchId, phone_e164: phone })).status).toBe(201);
      const item = (await listItems(b, rec.token, 'receptionist')).find((i) => i['phone_e164'] === phone);
      expect(item?.['member']).toBeNull();
      expect((item?.['staff'] as Record<string, unknown>)?.['id']).toBe(staffId);
      const res = await send('POST', `${listPath(b)}/${item?.['id'] as string}/approve`, rec.token, { member_id: null, staff_id: staffId }, { role: 'receptionist' });
      return { member, res };
    };

    const phone = randomPhone();
    const invited = await invite(phone);
    const done = await approveFor(phone, invited);
    expect(done.res.status).toBe(200);
    expect((await json(done.res)).data).toEqual({ state: 'approved', member_id: null, staff_id: invited });
    const [linked] = await owner`select state, account_id from app.staff_members where id = ${invited}`;
    expect(linked).toMatchObject({ state: 'active', account_id: done.member.accountId });

    const phone2 = randomPhone();
    const row = await invite(phone2);
    // the account is already a staff member of this organization under another phone
    const refused = await approveFor(phone2, row, async (accountId) => {
      const existing = await seedStaff(b.orgId);
      await owner`update app.staff_members set account_id = ${accountId} where id = ${existing}`;
    });
    expect(refused.res.status).toBe(409);
    expect((await json(refused.res)).code).toBe('STAFF_PHONE_TAKEN');
    const [still] = await owner`select verified_phone_e164 from app.app_accounts where id = ${refused.member.accountId}`;
    expect(still?.['verified_phone_e164']).toBeNull();
  });

  it('a receptionist cannot desk-approve an invited manager row (403 ROLE_GRANT_FORBIDDEN); an area manager can (D297)', async () => {
    const b = await seedBranch();
    const rec = await staff(b, 'receptionist');
    const mgr = await staff(b, 'area_manager');
    const phone = randomPhone();
    const id = randomUUID();
    await owner`insert into app.staff_members (id, organization_id, display_name, state, phone_e164)
      values (${id}, ${b.orgId}, 'invited', 'invited', ${phone})`;
    await owner`insert into app.staff_role_grants (organization_id, branch_id, staff_id, role, can_read, can_write)
      values (${b.orgId}, ${b.branchId}, ${id}, 'manager', true, true)`;
    const member = await waiting();
    expect((await send('POST', OPEN, member.token, { branch_id: b.branchId, phone_e164: phone })).status).toBe(201);
    const requestId = (await listItems(b, rec.token, 'receptionist'))[0]?.['id'] as string;
    const path = `${listPath(b)}/${requestId}/approve`;
    const refused = await send('POST', path, rec.token, { member_id: null, staff_id: id }, { role: 'receptionist' });
    expect(refused.status).toBe(403);
    expect((await json(refused)).code).toBe('ROLE_GRANT_FORBIDDEN');
    const [row] = await owner`select state, account_id from app.staff_members where id = ${id}`;
    expect(row).toMatchObject({ state: 'invited', account_id: null });
    const ok = await send('POST', path, mgr.token, { member_id: null, staff_id: id }, { role: 'area_manager' });
    expect(ok.status).toBe(200);
    const [after] = await owner`select state, account_id from app.staff_members where id = ${id}`;
    expect(after).toMatchObject({ state: 'active', account_id: member.accountId });
  });

  it('the approve body needs at least one subject and rejects unknown fields (INVALID_REQUEST)', async () => {
    const b = await seedBranch();
    const rec = await staff(b, 'receptionist');
    const path = `${listPath(b)}/${randomUUID()}/approve`;
    for (const body of [{ member_id: null, staff_id: null }, {}, { member_id: randomUUID() }, { member_id: null, staff_id: randomUUID(), x: 1 }]) {
      const res = await send('POST', path, rec.token, body, { role: 'receptionist' });
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect((await json(res)).code).toBe('INVALID_REQUEST');
    }
  });

  it('a trainer cannot list, approve or decline (STAFF_GRANT_REQUIRED)', async () => {
    const b = await seedBranch();
    const m = await registered(b);
    const member = await waiting();
    await send('POST', OPEN, member.token, { branch_id: b.branchId, phone_e164: m.phone });
    const trainer = await staff(b, 'trainer');
    const list = await send('GET', listPath(b), trainer.token, undefined, { role: 'trainer' });
    expect(list.status).toBe(403);
    expect((await json(list)).code).toBe('STAFF_GRANT_REQUIRED');
    const approve = await send(
      'POST',
      `${listPath(b)}/${randomUUID()}/approve`,
      trainer.token,
      { member_id: m.memberId, staff_id: null },
      { role: 'trainer' },
    );
    expect(approve.status).toBe(403);
    expect((await json(approve)).code).toBe('STAFF_GRANT_REQUIRED');
    const decline = await send('POST', `${listPath(b)}/${randomUUID()}/decline`, trainer.token, {}, { role: 'trainer' });
    expect(decline.status).toBe(403);
    expect((await json(decline)).code).toBe('STAFF_GRANT_REQUIRED');
  });

  it('replaying an approve with the same key returns the same 200; another key finds it closed', async () => {
    const b = await seedBranch();
    const m = await registered(b);
    const member = await waiting();
    const mgr = await staff(b, 'manager');
    await send('POST', OPEN, member.token, { branch_id: b.branchId, phone_e164: m.phone });
    const id = (await listItems(b, mgr.token, 'manager'))[0]?.['id'] as string;
    const key = randomUUID();
    const path = `${listPath(b)}/${id}/approve`;
    const first = await send('POST', path, mgr.token, { member_id: m.memberId, staff_id: null }, { role: 'manager', key });
    const replay = await send('POST', path, mgr.token, { member_id: m.memberId, staff_id: null }, { role: 'manager', key });
    expect(first.status).toBe(200);
    expect(replay.status).toBe(200);
    expect(await json(replay)).toMatchObject({ data: { state: 'approved', member_id: m.memberId } });
    const again = await send('POST', path, mgr.token, { member_id: m.memberId, staff_id: null }, { role: 'manager' });
    expect(again.status).toBe(409);
    expect((await json(again)).code).toBe('DESK_REQUEST_CLOSED');
  });

  it('decline closes the request and the member can open a new one', async () => {
    const b = await seedBranch();
    const m = await registered(b);
    const member = await waiting();
    const rec = await staff(b, 'receptionist');
    await send('POST', OPEN, member.token, { branch_id: b.branchId, phone_e164: m.phone });
    const id = (await listItems(b, rec.token, 'receptionist'))[0]?.['id'] as string;
    const declined = await send('POST', `${listPath(b)}/${id}/decline`, rec.token, {}, { role: 'receptionist' });
    expect(declined.status).toBe(200);
    expect((await json(declined)).data).toEqual({ state: 'declined' });
    const declinedMe = (await json(await send('GET', '/api/v1/me', member.token))).data?.['desk_verification'];
    expect(declinedMe).toEqual({ state: 'declined', decided_at: expect.any(String) });
    expect((await send('POST', OPEN, member.token, { branch_id: b.branchId, phone_e164: m.phone })).status).toBe(201);
    expect((await json(await send('GET', '/api/v1/me', member.token))).data?.['desk_verification']).toMatchObject({
      state: 'open',
    });
  });

  it('an expired request reads as expired in /me and the member can open a new one', async () => {
    const b = await seedBranch();
    const m = await registered(b);
    const member = await waiting();
    await send('POST', OPEN, member.token, { branch_id: b.branchId, phone_e164: m.phone });
    await owner`update app.desk_verification_requests set created_at = now() - interval '25 hours'
                 where account_id = ${member.accountId}`;
    const me = (await json(await send('GET', '/api/v1/me', member.token))).data?.['desk_verification'];
    expect(me).toEqual({ state: 'expired', requested_at: expect.any(String) });
    expect((await send('POST', OPEN, member.token, { branch_id: b.branchId, phone_e164: m.phone })).status).toBe(201);
    expect((await json(await send('GET', '/api/v1/me', member.token))).data?.['desk_verification']).toMatchObject({
      state: 'open',
    });
  });

  it('the member can withdraw', async () => {
    const b = await seedBranch();
    const member = await waiting();
    await send('POST', OPEN, member.token, { branch_id: b.branchId, phone_e164: randomPhone() });
    const res = await send('POST', `${OPEN}/withdraw`, member.token, {});
    expect(res.status).toBe(200);
    expect((await json(res)).data).toEqual({ state: 'withdrawn' });
    expect((await json(await send('GET', '/api/v1/me', member.token))).data?.['desk_verification']).toBeNull();
  });

  it('withdrawing with nothing open is 409 DESK_REQUEST_CLOSED', async () => {
    const b = await seedBranch();
    const member = await waiting();
    const never = await send('POST', `${OPEN}/withdraw`, member.token, {});
    expect(never.status).toBe(409);
    expect((await json(never)).code).toBe('DESK_REQUEST_CLOSED');
    await send('POST', OPEN, member.token, { branch_id: b.branchId, phone_e164: randomPhone() });
    expect((await send('POST', `${OPEN}/withdraw`, member.token, {})).status).toBe(200);
    const twice = await send('POST', `${OPEN}/withdraw`, member.token, {});
    expect(twice.status).toBe(409);
    expect((await json(twice)).code).toBe('DESK_REQUEST_CLOSED');
  });

  it('answers a registered and an unregistered phone alike (D181)', async () => {
    const b = await seedBranch();
    const m = await registered(b);
    const a = await waiting();
    const c = await waiting();
    const known = await send('POST', OPEN, a.token, { branch_id: b.branchId, phone_e164: m.phone });
    const unknown = await send('POST', OPEN, c.token, { branch_id: b.branchId, phone_e164: randomPhone() });
    expect(unknown.status).toBe(known.status);
    const kb = await json(known);
    const ub = await json(unknown);
    expect(Object.keys(ub.data ?? {}).sort()).toEqual(Object.keys(kb.data ?? {}).sort());
    expect(ub.data?.['state']).toBe(kb.data?.['state']);
  });

  it('a malformed phone is PHONE_INVALID and an unknown field is INVALID_REQUEST', async () => {
    const b = await seedBranch();
    const member = await waiting();
    const bad = await send('POST', OPEN, member.token, { branch_id: b.branchId, phone_e164: '0500000000' });
    expect(bad.status).toBe(400);
    expect((await json(bad)).code).toBe('PHONE_INVALID');
    const extra = await send('POST', OPEN, member.token, { branch_id: b.branchId, phone_e164: randomPhone(), x: 1 });
    expect((await json(extra)).code).toBe('INVALID_REQUEST');
  });

  it('the sixth open in ten minutes is 429 with Retry-After', async () => {
    const b = await seedBranch();
    const member = await waiting();
    const statuses: number[] = [];
    let last: Response | undefined;
    for (let i = 0; i < 6; i += 1) {
      last = await send('POST', OPEN, member.token, { branch_id: b.branchId, phone_e164: randomPhone() });
      statuses.push(last.status);
    }
    expect(statuses).toEqual([201, 201, 201, 201, 201, 429]);
    expect(last?.headers.get('retry-after')).toBe('60');
    expect((await json(last!)).code).toBe('RATE_LIMITED');
    // another account is not affected
    const other = await waiting();
    expect((await send('POST', OPEN, other.token, { branch_id: b.branchId, phone_e164: randomPhone() })).status).toBe(201);
  });
});
