import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import {
  randomPhone,
  registerPhone,
  seedBranch,
  seedMember,
  seedStaffActor,
  type Branch,
} from '../../../tests/integration/db/support/fixtures.js';
import { owner } from '../../../tests/integration/db/support/db.js';
import { testApp, tokenFor } from './support/harness.js';

// The staff side of the desk (D201, D378): list the open requests, approve one, decline one. The person's own requests are
// made the way the person's app makes them (POST /auth/desk-sign-in); the member's old attach request is gone (plan R).

const { app, db } = testApp();
afterAll(async () => {
  await db.$client.end({ timeout: 1 });
});

const OPEN = '/api/v1/auth/desk-sign-in';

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

/**
 * An open sign_in request of a person at the desk, made the way the person's own app makes it (the public P1 route).
 * Returns the reference the person's screen shows.
 */
async function openRequest(b: Branch, phone: string): Promise<string> {
  const res = await app.request(OPEN, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ branch_id: b.branchId, phone_e164: phone, install_id: randomUUID(), client: 'android' }),
  });
  expect(res.status).toBe(201);
  return (await json(res)).data?.['reference'] as string;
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

describe('desk verification over the API (D201, D378): the staff side', () => {
  it('lists an open sign-in request, and a receptionist approves it with the typed reference', async () => {
    const b = await seedBranch();
    const m = await registered(b);
    const rec = await staff(b, 'receptionist');
    const reference = await openRequest(b, m.phone);

    const items = await listItems(b, rec.token, 'receptionist');
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      phone_e164: m.phone,
      kind: 'sign_in',
      client: 'android',
      member: { id: m.memberId, display_name: `member-${m.customerId}` },
    });
    expect(Object.keys(items[0] ?? {}).sort()).toEqual([
      'client',
      'id',
      'kind',
      'member',
      'phone_e164',
      'requested_at',
      'staff',
      'version',
    ]);
    expect(items[0]?.['staff']).toBeNull();
    const id = items[0]?.['id'] as string;

    const approved = await send(
      'POST',
      `${listPath(b)}/${id}/approve`,
      rec.token,
      { member_id: m.memberId, staff_id: null, reference },
      { role: 'receptionist' },
    );
    expect(approved.status).toBe(200);
    expect((await json(approved)).data).toEqual({ state: 'approved', member_id: m.memberId, staff_id: null });
    expect(await listItems(b, rec.token, 'receptionist')).toHaveLength(0);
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
    const reference = await openRequest(b, phone);
    const requestId = (await listItems(b, rec.token, 'receptionist'))[0]?.['id'] as string;
    const path = `${listPath(b)}/${requestId}/approve`;
    const refused = await send('POST', path, rec.token, { member_id: null, staff_id: id, reference }, { role: 'receptionist' });
    expect(refused.status).toBe(403);
    expect((await json(refused)).code).toBe('ROLE_GRANT_FORBIDDEN');
    const [still] = await owner`select state from app.desk_verification_requests where id = ${requestId}`;
    expect(still?.['state']).toBe('open');
    const ok = await send('POST', path, mgr.token, { member_id: null, staff_id: id, reference }, { role: 'area_manager' });
    expect(ok.status).toBe(200);
    const [after] = await owner`select state from app.desk_verification_requests where id = ${requestId}`;
    expect(after?.['state']).toBe('approved');
  });

  it('the approve body needs at least one subject and a reference, and rejects unknown fields (INVALID_REQUEST)', async () => {
    const b = await seedBranch();
    const rec = await staff(b, 'receptionist');
    const path = `${listPath(b)}/${randomUUID()}/approve`;
    for (const body of [{ member_id: null, staff_id: null, reference: 'A1B2C3' }, {}, { member_id: randomUUID(), reference: 'A1B2C3' }, { member_id: randomUUID(), staff_id: null }, { member_id: null, staff_id: randomUUID(), reference: 'A1B2C3', x: 1 }]) {
      const res = await send('POST', path, rec.token, body, { role: 'receptionist' });
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect((await json(res)).code).toBe('INVALID_REQUEST');
    }
  });

  it('a trainer cannot list, approve or decline (STAFF_GRANT_REQUIRED)', async () => {
    const b = await seedBranch();
    const m = await registered(b);
    await openRequest(b, m.phone);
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
    const mgr = await staff(b, 'manager');
    const reference = await openRequest(b, m.phone);
    const id = (await listItems(b, mgr.token, 'manager'))[0]?.['id'] as string;
    const key = randomUUID();
    const path = `${listPath(b)}/${id}/approve`;
    const body = { member_id: m.memberId, staff_id: null, reference };
    const first = await send('POST', path, mgr.token, body, { role: 'manager', key });
    const replay = await send('POST', path, mgr.token, body, { role: 'manager', key });
    expect(first.status).toBe(200);
    expect(replay.status).toBe(200);
    expect(await json(replay)).toMatchObject({ data: { state: 'approved', member_id: m.memberId } });
    const again = await send('POST', path, mgr.token, body, { role: 'manager' });
    expect(again.status).toBe(409);
    expect((await json(again)).code).toBe('DESK_REQUEST_CLOSED');
  });

  it('decline closes the request', async () => {
    const b = await seedBranch();
    const m = await registered(b);
    const rec = await staff(b, 'receptionist');
    await openRequest(b, m.phone);
    const id = (await listItems(b, rec.token, 'receptionist'))[0]?.['id'] as string;
    const declined = await send('POST', `${listPath(b)}/${id}/decline`, rec.token, {}, { role: 'receptionist' });
    expect(declined.status).toBe(200);
    expect((await json(declined)).data).toEqual({ state: 'declined' });
    expect(await listItems(b, rec.token, 'receptionist')).toHaveLength(0);
  });
});
