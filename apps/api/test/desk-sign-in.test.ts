import { randomUUID } from 'node:crypto';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { owner } from '../../../tests/integration/db/support/db.js';
import {
  randomPhone,
  registerPhone,
  seedAccount,
  seedBranch,
  seedMember,
  seedStaffActor,
  type Branch,
} from '../../../tests/integration/db/support/fixtures.js';
import { FakeMinter } from './support/fake-minter.js';
import { requestIdOf } from './support/desk.js';
import { testApp, testEnv, tokenFor } from './support/harness.js';

// Phone sign-in server plan, Task 4: desk sign-in over the API. The person's three routes are public; the staff
// approve through the existing desk-verification routes, which now also carry sign_in requests and the typed reference.

const minter = new FakeMinter();
// A generous poll limit, so the polls of a test reach the claim; the poll-rate test builds its own app.
const t = testApp({
  sessionMinter: minter,
  publicLimits: { deskPollToken: { bucket: `poll:${randomUUID()}`, max: 10, windowSeconds: 3 } },
});
const { app } = t;
afterAll(async () => {
  await t.db.$client.end({ timeout: 1 });
});
beforeEach(() => {
  minter.minted.length = 0;
  minter.revoked.length = 0;
  minter.created.length = 0;
  minter.deleted.length = 0;
  minter.failWith = undefined;
  minter.revokeFails = false;
  minter.afterMint = undefined;
});

const BASE = '/api/v1/auth/desk-sign-in';
type Json = { data: Record<string, unknown> & { session?: Record<string, unknown> }; code?: string };

function post(path: string, body: unknown, server = app, headers: Record<string, string> = {}) {
  return server.request(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
}
const json = async (res: Response) => (await res.json()) as Json;

async function registered(b: Branch) {
  const phone = randomPhone();
  const { memberId } = await seedMember(b, { phone });
  await registerPhone(b, memberId);
  return { memberId, phone };
}

async function world() {
  const b = await seedBranch();
  const m = await registered(b);
  const staff = await seedStaffActor(b, 'receptionist', { write: true });
  return { b, m, staff, token: await tokenFor(staff) };
}

const openBody = (b: Branch, phone: string, client: 'android' | 'windows' = 'android') => ({
  branch_id: b.branchId,
  phone_e164: phone,
  install_id: randomUUID(),
  client,
});

async function open(b: Branch, phone: string, client: 'android' | 'windows' = 'android') {
  const res = await post(BASE, openBody(b, phone, client));
  expect(res.status).toBe(201);
  return (await json(res)).data as { reference: string; pickup_token: string; expires_at: string };
}

const listPath = (b: Branch) => `/api/v1/branches/${b.branchId}/desk-verifications`;

async function listItems(b: Branch, token: string): Promise<Record<string, unknown>[]> {
  const res = await app.request(listPath(b), { headers: { authorization: `Bearer ${token}`, 'x-acting-role': 'receptionist' } });
  expect(res.status).toBe(200);
  return (await json(res)).data['items'] as unknown as Record<string, unknown>[];
}

function approve(b: Branch, token: string, id: string, body: Record<string, unknown>) {
  return app.request(`${listPath(b)}/${id}/approve`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${token}`,
      'x-acting-role': 'receptionist',
      'idempotency-key': randomUUID(),
    },
    body: JSON.stringify(body),
  });
}

/** Finds the listed request this open call made (by its pickup token; the list shows no reference) and approves it with the body. */
async function approveByReference(b: Branch, token: string, opened: { pickup_token: string }, body: Record<string, unknown>) {
  const id = await requestIdOf(opened.pickup_token);
  const item = (await listItems(b, token)).find((i) => i['id'] === id);
  expect(item).toBeDefined();
  return approve(b, token, id, body);
}

const status = (token: string, server = app) => post(`${BASE}/status`, { pickup_token: token }, server);

describe('POST /auth/desk-sign-in', () => {
  it('the whole desk sign-in: open, the staff list shows it, approve with the reference, status gives the session once, then claimed', async () => {
    const { b, m, token } = await world();
    const opened = await post(BASE, openBody(b, m.phone));
    expect(opened.status).toBe(201);
    const o = (await json(opened)).data;
    expect(Object.keys(o).sort()).toEqual(['expires_at', 'pickup_token', 'reference']);
    expect(o['pickup_token']).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const token43 = o['pickup_token'] as string;
    const requestId = await requestIdOf(token43);

    const items = await listItems(b, token);
    const item = items.find((i) => i['id'] === requestId);
    expect(item).toMatchObject({ kind: 'sign_in', client: 'android', phone_e164: m.phone, member: { id: m.memberId } });

    const open1 = await json(await status(token43));
    expect(open1.data).toEqual({ state: 'open' });

    const approved = await approve(b, token, item!['id'] as string, {
      member_id: m.memberId,
      staff_id: null,
      reference: o['reference'],
    });
    expect(approved.status).toBe(200);

    const s1 = (await json(await status(token43))).data;
    expect(s1['state']).toBe('approved');
    expect(Object.keys(s1.session!).sort()).toEqual(['access_token', 'expires_in', 'refresh_token']);
    expect(typeof s1['account_id']).toBe('string');
    const me = await app.request('/api/v1/me', { headers: { authorization: `Bearer ${s1.session!['access_token']}` } });
    expect(me.status).toBe(200);
    const [proof] = await owner`select proof from app.session_access where account_id = ${s1['account_id'] as string}`;
    expect(proof!['proof']).toBe('desk');

    const s2 = (await json(await status(token43))).data;
    expect(s2).toEqual({ state: 'claimed' });
    expect(minter.minted).toHaveLength(1);
  });

  it('open answers the same 201 keys for a registered and an unlisted number, after the floor', async () => {
    const { b, m } = await world();
    const slow = testApp({ sessionMinter: minter, codeIssueFloorMs: 300 });
    try {
      const timed = async (phone: string) => {
        const started = performance.now();
        const res = await post(BASE, openBody(b, phone), slow.app);
        return { res, ms: performance.now() - started };
      };
      const known = await timed(m.phone);
      const unlisted = await timed(randomPhone());
      expect(known.res.status).toBe(201);
      expect(unlisted.res.status).toBe(201);
      expect(known.ms).toBeGreaterThanOrEqual(290);
      expect(unlisted.ms).toBeGreaterThanOrEqual(290);
      expect(Object.keys((await json(known.res)).data).sort()).toEqual(Object.keys((await json(unlisted.res)).data).sort());

      // a malformed number is PHONE_INVALID, before the floor
      const started = performance.now();
      const bad = await post(BASE, { ...openBody(b, '12345') }, slow.app);
      expect(bad.status).toBe(400);
      expect((await json(bad)).code).toBe('PHONE_INVALID');
      expect(performance.now() - started).toBeLessThan(250);
    } finally {
      await slow.db.$client.end({ timeout: 1 });
    }
  });

  it('open is limited per address and per phone', async () => {
    const { b, m } = await world();
    const limited = testApp({
      sessionMinter: minter,
      publicLimits: { deskPhoneHour: { bucket: `phone:${randomUUID()}`, max: 1, windowSeconds: 3600 } },
    });
    try {
      expect((await post(BASE, openBody(b, m.phone), limited.app)).status).toBe(201);
      const second = await post(BASE, openBody(b, m.phone), limited.app);
      expect(second.status).toBe(429);
      expect(second.headers.get('retry-after')).not.toBeNull();
      // another number is not affected by the first number's limit
      expect((await post(BASE, openBody(b, randomPhone()), limited.app)).status).toBe(201);
    } finally {
      await limited.db.$client.end({ timeout: 1 });
    }
  });

  it("one address using up a number's desk quota does not block the same number from another address", async () => {
    const { b, m } = await world();
    const limited = testApp({
      sessionMinter: minter,
      env: { ...testEnv, VERCEL_ENV: 'preview' },
      publicLimits: { deskPhoneHour: { bucket: `phone:${randomUUID()}`, max: 1, windowSeconds: 3600 } },
    });
    try {
      const from = (ip: string) => post(BASE, openBody(b, m.phone), limited.app, { 'x-real-ip': ip });
      expect((await from('203.0.113.7')).status).toBe(201);
      const again = await from('203.0.113.7');
      expect([again.status, (await json(again)).code]).toEqual([429, 'RATE_LIMITED']);
      expect((await from('203.0.113.8')).status).toBe(201);
    } finally {
      await limited.db.$client.end({ timeout: 1 });
    }
  });

  it("a desk open refused by the number's quota still counts against the address", async () => {
    const { b, m } = await world();
    const limited = testApp({
      sessionMinter: minter,
      env: { ...testEnv, VERCEL_ENV: 'preview' },
      publicLimits: {
        deskIpHour: { bucket: `ip:${randomUUID()}`, max: 2, windowSeconds: 3600 },
        deskPhoneHour: { bucket: `phone:${randomUUID()}`, max: 1, windowSeconds: 3600 },
      },
    });
    try {
      const from = (phone: string) => post(BASE, openBody(b, phone), limited.app, { 'x-real-ip': '203.0.113.7' });
      expect((await from(m.phone)).status).toBe(201);
      expect((await from(m.phone)).status).toBe(429); // refused by the number's quota
      const other = await from(randomPhone());
      expect([other.status, (await json(other)).code]).toEqual([429, 'RATE_LIMITED']); // the address already spent both
    } finally {
      await limited.db.$client.end({ timeout: 1 });
    }
  });

  it('a body with extra fields, or a bad branch, is refused', async () => {
    const { b, m } = await world();
    expect((await post(BASE, { ...openBody(b, m.phone), extra: 1 })).status).toBe(400);
    expect((await post(BASE, { ...openBody(b, m.phone), client: 'ios' })).status).toBe(400);
    expect((await post(BASE, { ...openBody(b, m.phone), branch_id: randomUUID() })).status).toBe(404);
  });
});

describe('approve over the API for a sign_in request', () => {
  it('approve without the reference is INVALID_REQUEST, and with a wrong one DESK_REFERENCE_MISMATCH, for a sign_in request', async () => {
    const { b, m, token } = await world();
    const o = await open(b, m.phone);
    const item = { id: await requestIdOf(o.pickup_token) };
    const without = await approve(b, token, item['id'], { member_id: m.memberId, staff_id: null });
    expect(without.status).toBe(400);
    expect((await json(without)).code).toBe('INVALID_REQUEST');
    const wrongReference = o.reference === '000000' ? '111111' : '000000';
    const wrong = await approve(b, token, item['id'], { member_id: m.memberId, staff_id: null, reference: wrongReference });
    expect(wrong.status).toBe(422);
    expect((await json(wrong)).code).toBe('DESK_REFERENCE_MISMATCH');
    expect((await json(await status(o.pickup_token))).data).toEqual({ state: 'open' });
    const right = await approve(b, token, item['id'], {
      member_id: m.memberId,
      staff_id: null,
      reference: o.reference.toLowerCase(),
    });
    expect(right.status).toBe(200);
  });

  it('a Windows request approved for a member alone is refused and mints nothing', async () => {
    const { b, m, token } = await world();
    const o = await open(b, m.phone, 'windows');
    const res = await approveByReference(b, token, o, { member_id: m.memberId, staff_id: null, reference: o.reference });
    expect(res.status).toBe(403);
    expect((await json(res)).code).toBe('STAFF_GRANT_REQUIRED');
    expect((await json(await status(o.pickup_token))).data).toEqual({ state: 'open' });
    expect(minter.minted).toHaveLength(0);
  });
  it('windows_claim_without_a_live_grant_mints_nothing', async () => {
    const { b, token } = await world();
    const phone = randomPhone();
    const staffId = randomUUID();
    await owner`
      insert into app.staff_members (id, organization_id, display_name, state, phone_e164)
      values (${staffId}, ${b.orgId}, 'invited', 'invited', ${phone})`;
    await owner`
      insert into app.staff_role_grants (organization_id, branch_id, staff_id, role, can_read, can_write)
      values (${b.orgId}, ${b.branchId}, ${staffId}, 'trainer', true, false)`;
    const o = await open(b, phone, 'windows');
    const res = await approveByReference(b, token, o, { member_id: null, staff_id: staffId, reference: o.reference });
    expect(res.status).toBe(200);

    // the grants are revoked between the approval and the person's polls
    await owner`update app.staff_role_grants set revoked_at = now() where staff_id = ${staffId}`;
    for (let poll = 0; poll < 2; poll += 1) {
      const answer = await status(o.pickup_token);
      expect(answer.status).toBe(403);
      expect((await json(answer)).code).toBe('STAFF_GRANT_REQUIRED');
    }
    expect(minter.minted).toHaveLength(0);
    // Scoped to this person (other test files mint sessions in parallel on the shared database): an account's id is its
    // Auth user id, so no session row may belong to a user the minter made or to an account holding the phone.
    const sessions = await owner`
      select s.id from app.session_access s join app.app_accounts a on a.id = s.account_id
      where s.account_id = any(${minter.created}::uuid[]) or a.verified_phone_e164 = ${phone}`;
    expect(sessions).toHaveLength(0);
    // each poll made an Auth user for the person and deleted it again; none remains and no account was made
    expect(minter.created).toHaveLength(2);
    expect([...minter.deleted].sort()).toEqual([...minter.created].sort());
    expect(await owner`select id from auth.users where id = any(${minter.created}::uuid[])`).toHaveLength(0);
    expect(await owner`select id from app.app_accounts where verified_phone_e164 = ${phone}`).toHaveLength(0);
    expect((await owner`select account_id from app.staff_members where id = ${staffId}`)[0]!['account_id']).toBeNull();
    expect((await owner`select state from app.desk_verification_requests where id = ${(await owner`select id from app.desk_verification_requests where phone_e164 = ${phone}`)[0]!['id']}`)[0]!['state']).toBe('approved');
  });
});

describe('POST /auth/desk-sign-in/status', () => {
  it('status polls faster than one per 3 seconds are RATE_LIMITED', async () => {
    const { b, m } = await world();
    const strict = testApp({ sessionMinter: minter });
    try {
      const o = await open(b, m.phone);
      expect((await status(o.pickup_token, strict.app)).status).toBe(200);
      const second = await status(o.pickup_token, strict.app);
      expect(second.status).toBe(429);
      expect(Number(second.headers.get('retry-after'))).toBeGreaterThanOrEqual(1);
    } finally {
      await strict.db.$client.end({ timeout: 1 });
    }
  });

  it('an unknown or malformed token is expired or refused', async () => {
    const unknown = await status('A'.repeat(43));
    expect(unknown.status).toBe(200);
    expect((await json(unknown)).data).toEqual({ state: 'expired' });
    expect((await status('short')).status).toBe(400);
  });

  it('approved but no session minter configured is TEMPORARILY_UNAVAILABLE and the request stays approved', async () => {
    const { b, m, token } = await world();
    const bare = testApp();
    try {
      const o = await open(b, m.phone);
      await approveByReference(b, token, o, { member_id: m.memberId, staff_id: null, reference: o.reference });
      const res = await status(o.pickup_token, bare.app);
      expect(res.status).toBe(503);
      expect((await json(await status(o.pickup_token))).data['state']).toBe('approved');
    } finally {
      await bare.db.$client.end({ timeout: 1 });
    }
  });

  it('a dormant account signs in at the desk and is no longer dormant', async () => {
    const { b, m, token } = await world();
    const holder = await seedAccount();
    await owner`
      update app.app_accounts
         set verified_phone_e164 = ${m.phone}, phone_verified_at = now(), phone_proof_revision = 1,
             created_at = now() - interval '14 months'
       where id = ${holder}`;
    expect((await owner`select dormant from app.sign_in_lookup(${m.phone})`)[0]!['dormant']).toBe(true);
    const o = await open(b, m.phone);
    await approveByReference(b, token, o, { member_id: m.memberId, staff_id: null, reference: o.reference });
    const s = (await json(await status(o.pickup_token))).data;
    expect(s['account_id']).toBe(holder);
    expect(s['state']).toBe('approved');
    expect((await owner`select dormant from app.sign_in_lookup(${m.phone})`)[0]!['dormant']).toBe(false);
    expect(minter.created).toHaveLength(0);
  });

  it('two concurrent status polls after approval give one session; the other poll answers claimed and its minted session is revoked', async () => {
    const { b, m, token } = await world();
    const o = await open(b, m.phone);
    await approveByReference(b, token, o, { member_id: m.memberId, staff_id: null, reference: o.reference });

    // Both polls mint before either registers, so the loser really loses the claim.
    let arrived = 0;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    minter.afterMint = async () => {
      arrived += 1;
      if (arrived >= 2) release();
      let timer: NodeJS.Timeout | undefined;
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('the second poll did not reach mint within 5 s')), 5000);
      });
      try {
        await Promise.race([gate, timeout]);
      } finally {
        clearTimeout(timer);
      }
    };

    const [a, c] = await Promise.all([status(o.pickup_token), status(o.pickup_token)]);
    expect([a.status, c.status]).toEqual([200, 200]);
    const bodies = [(await json(a)).data, (await json(c)).data];
    const winners = bodies.filter((x) => x['state'] === 'approved');
    const losers = bodies.filter((x) => x['state'] === 'claimed');
    expect(winners).toHaveLength(1);
    expect(losers).toEqual([{ state: 'claimed' }]);
    expect(minter.minted).toHaveLength(2);
    expect(minter.revoked).toHaveLength(1);
    expect(minter.revoked[0]).not.toBe(winners[0]!.session!['access_token']);
    const sessions = await owner`
      select count(*)::int as n from app.session_access where account_id = ${winners[0]!['account_id'] as string}`;
    expect(sessions[0]!['n']).toBe(1);
  });
});

describe('POST /auth/desk-sign-in/withdraw', () => {
  it('withdraw closes the request; status then says withdrawn', async () => {
    const { b, m, token } = await world();
    const o = await open(b, m.phone);
    const requestId = await requestIdOf(o.pickup_token);
    expect((await listItems(b, token)).find((i) => i['id'] === requestId)).toBeDefined();
    const res = await post(`${BASE}/withdraw`, { pickup_token: o.pickup_token });
    expect(res.status).toBe(200);
    expect((await json(res)).data).toEqual({ state: 'withdrawn' });
    expect((await json(await status(o.pickup_token))).data).toEqual({ state: 'withdrawn' });
    expect((await listItems(b, token)).find((i) => i['id'] === requestId)).toBeUndefined();
    // withdrawing again, or an unknown token, answers the same
    expect((await json(await post(`${BASE}/withdraw`, { pickup_token: o.pickup_token }))).data).toEqual({ state: 'withdrawn' });
    expect((await json(await post(`${BASE}/withdraw`, { pickup_token: 'B'.repeat(43) }))).data).toEqual({ state: 'withdrawn' });
  });
});
