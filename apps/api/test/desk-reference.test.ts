import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { owner } from '../../../tests/integration/db/support/db.js';
import {
  randomPhone,
  registerPhone,
  seedBranch,
  seedMember,
  seedStaffActor,
  type Branch,
} from '../../../tests/integration/db/support/fixtures.js';
import { deskReferenceDigest, deskReferenceKeyFrom, newDeskReference } from '../src/verification/desk-reference.js';
import { requestIdOf } from './support/desk.js';
import { testApp, testEnv, tokenFor } from './support/harness.js';

// Plan R, Task 4 (D393): the desk reference is made by the API, shown only to the person, kept as a keyed digest, and counted
// on the staff side: the third wrong one closes the request as declined.

// A generous poll limit, so the polls of a test are not rate limited.
const t = testApp({ publicLimits: { deskPollToken: { bucket: `poll:${randomUUID()}`, max: 50, windowSeconds: 3 } } });
const { app } = t;
afterAll(async () => {
  await t.db.$client.end({ timeout: 1 });
});

const OPEN = '/api/v1/auth/desk-sign-in';
interface Json {
  code?: string;
  data?: Record<string, unknown>;
}
const json = async (res: Response): Promise<Json> => (await res.json()) as Json;

async function world() {
  const b = await seedBranch();
  const phone = randomPhone();
  const { memberId } = await seedMember(b, { phone });
  await registerPhone(b, memberId);
  const staff = await seedStaffActor(b, 'receptionist', { write: true });
  return { b, phone, memberId, token: await tokenFor(staff) };
}

async function open(b: Branch, phone: string): Promise<{ reference: string; pickup_token: string }> {
  const res = await app.request(OPEN, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ branch_id: b.branchId, phone_e164: phone, install_id: randomUUID(), client: 'android' }),
  });
  expect(res.status).toBe(201);
  return (await json(res)).data as { reference: string; pickup_token: string };
}

const listPath = (b: Branch) => `/api/v1/branches/${b.branchId}/desk-verifications`;

function approve(b: Branch, token: string, id: string, body: Record<string, unknown>, key: string = randomUUID()) {
  return app.request(`${listPath(b)}/${id}/approve`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${token}`,
      'x-acting-role': 'receptionist',
      'idempotency-key': key,
    },
    body: JSON.stringify(body),
  });
}

const poll = async (pickup: string) =>
  (
    await json(
      await app.request(`${OPEN}/status`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ pickup_token: pickup }),
      }),
    )
  ).data;

const wrongFor = (reference: string) => (reference === '000000' ? '111111' : '000000');
const missesOf = async (id: string) =>
  (await owner`select reference_misses from app.desk_verification_requests where id = ${id}`)[0]!['reference_misses'] as number;

describe('the desk reference', () => {
  it('the reference is random and never listed', async () => {
    const { b, phone, token } = await world();
    const first = await open(b, phone);
    const second = await open(b, phone);
    for (const o of [first, second]) {
      expect(o.reference).toMatch(/^[0-9A-F]{6}$/);
      const id = await requestIdOf(o.pickup_token);
      expect(o.reference).not.toBe(id.replace(/-/g, '').slice(0, 6).toUpperCase());
    }
    expect(first.reference).not.toBe(second.reference);
    const res = await app.request(listPath(b), { headers: { authorization: `Bearer ${token}`, 'x-acting-role': 'receptionist' } });
    expect(res.status).toBe(200);
    const items = (await json(res)).data!['items'] as Record<string, unknown>[];
    expect(items).toHaveLength(2);
    for (const item of items) expect(Object.keys(item)).not.toContain('reference');
  });

  it('the database keeps only the keyed digest of the reference, and it is the digest of the upper-cased reference', async () => {
    const { b, phone } = await world();
    const o = await open(b, phone);
    const id = await requestIdOf(o.pickup_token);
    const [row] = await owner`select reference_digest from app.desk_verification_requests where id = ${id}`;
    const key = deskReferenceKeyFrom(testEnv);
    expect(Buffer.from(row!['reference_digest']).equals(deskReferenceDigest(key, o.reference))).toBe(true);
    expect(deskReferenceDigest(key, o.reference.toLowerCase()).equals(deskReferenceDigest(key, o.reference))).toBe(true);
    expect(deskReferenceDigest(key, o.reference)).toHaveLength(32);
    // the key is not the request-digest key itself, and nothing in the row spells the reference
    expect(key.equals(Buffer.from(testEnv.REQUEST_DIGEST_KEY))).toBe(false);
    const text = JSON.stringify(await owner`select * from app.desk_verification_requests where id = ${id}`);
    expect(text).not.toContain(o.reference);
    expect(newDeskReference()).toMatch(/^[0-9A-F]{6}$/);
  });

  it('a retried wrong reference counts once', async () => {
    const { b, phone, memberId, token } = await world();
    const o = await open(b, phone);
    const id = await requestIdOf(o.pickup_token);
    const key = randomUUID();
    const body = { member_id: memberId, staff_id: null, reference: wrongFor(o.reference) };
    const first = await approve(b, token, id, body, key);
    const replay = await approve(b, token, id, body, key);
    for (const res of [first, replay]) {
      expect(res.status).toBe(422);
      expect((await json(res)).code).toBe('DESK_REFERENCE_MISMATCH');
    }
    expect(await missesOf(id)).toBe(1);
    // the typed reference is never stored in the operation row, in the clear or as a plain hash
    const ops = await owner`
      select safe_problem::text as p, result_reference::text as r from app.api_operations
       where operation_kind = 'desk_request.approve' and idempotency_key = ${key}`;
    expect(JSON.stringify(ops)).not.toContain(body.reference);
  });

  it('the third wrong reference answers DESK_REQUEST_CLOSED and the person poll reads declined', async () => {
    const { b, phone, memberId, token } = await world();
    const o = await open(b, phone);
    const id = await requestIdOf(o.pickup_token);
    const wrong = { member_id: memberId, staff_id: null, reference: wrongFor(o.reference) };
    const codes: [number, string | undefined][] = [];
    for (let i = 0; i < 3; i += 1) {
      const res = await approve(b, token, id, wrong);
      codes.push([res.status, (await json(res)).code]);
    }
    expect(codes).toEqual([
      [422, 'DESK_REFERENCE_MISMATCH'],
      [422, 'DESK_REFERENCE_MISMATCH'],
      [409, 'DESK_REQUEST_CLOSED'],
    ]);
    expect(await poll(o.pickup_token)).toEqual({ state: 'declined' });
    expect(await poll(o.pickup_token)).toEqual({ state: 'declined' });
    // every later check, even with the right reference, finds it closed
    const right = await approve(b, token, id, { member_id: memberId, staff_id: null, reference: o.reference });
    expect([right.status, (await json(right)).code]).toEqual([409, 'DESK_REQUEST_CLOSED']);
    const [row] = await owner`select state, reference_misses, decided_by_staff_id from app.desk_verification_requests where id = ${id}`;
    expect(row).toMatchObject({ state: 'declined', reference_misses: 3 });
    expect(row!['decided_by_staff_id']).not.toBeNull();
    // and it no longer appears in the staff list
    const list = await app.request(listPath(b), { headers: { authorization: `Bearer ${token}`, 'x-acting-role': 'receptionist' } });
    expect((await json(list)).data!['items']).toEqual([]);
  });

  it('two wrong references then the right one still approves', async () => {
    const { b, phone, memberId, token } = await world();
    const o = await open(b, phone);
    const id = await requestIdOf(o.pickup_token);
    for (let i = 0; i < 2; i += 1) {
      const res = await approve(b, token, id, { member_id: memberId, staff_id: null, reference: wrongFor(o.reference) });
      expect(res.status).toBe(422);
    }
    const right = await approve(b, token, id, { member_id: memberId, staff_id: null, reference: o.reference });
    expect(right.status).toBe(200);
    expect(await missesOf(id)).toBe(2);
  });

  it('the right reference typed in lower case approves', async () => {
    const { b, phone, memberId, token } = await world();
    const o = await open(b, phone);
    const id = await requestIdOf(o.pickup_token);
    const res = await approve(b, token, id, { member_id: memberId, staff_id: null, reference: o.reference.toLowerCase() });
    expect(res.status).toBe(200);
    expect((await json(res)).data).toEqual({ state: 'approved', member_id: memberId, staff_id: null });
  });

  it('an approve without a reference, or with a malformed one, is refused before any check (INVALID_REQUEST)', async () => {
    const { b, phone, memberId, token } = await world();
    const o = await open(b, phone);
    const id = await requestIdOf(o.pickup_token);
    for (const body of [
      { member_id: memberId, staff_id: null },
      { member_id: memberId, staff_id: null, reference: '12345' },
      { member_id: memberId, staff_id: null, reference: 'GGGGGG' },
    ]) {
      const res = await approve(b, token, id, body);
      expect([res.status, (await json(res)).code]).toEqual([400, 'INVALID_REQUEST']);
    }
    expect(await missesOf(id)).toBe(0);
  });
});
