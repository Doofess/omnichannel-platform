import { randomBytes, randomUUID } from 'node:crypto';
import { DomainError } from '@omni/booking-domain';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { owner } from '../../../tests/integration/db/support/db.js';
import {
  seedBranch,
  seedBranchIn,
  seedMemberActor,
  seedStaffActor,
  type Branch,
} from '../../../tests/integration/db/support/fixtures.js';
import { pinDigest, pinPepperFrom, pinTooSimple } from '../src/desktop/pin.js';
import { FakeMinter } from './support/fake-minter.js';
import { requestIdOf } from './support/desk.js';
import { testApp, testEnv, tokenFor } from './support/harness.js';

// Phone sign-in server plan, Task 5: the Windows PIN. A Windows code or desk sign-in answers a device token; with a
// session that proved a code within ten minutes the person sets a four-digit PIN, and the PIN then signs in on that PC.

const minter = new FakeMinter();
// A wide per-device limit so the tries of a test reach the PIN check; the rate-limit test builds its own app.
const t = testApp({
  sessionMinter: minter,
  publicLimits: {
    pinDevice: { bucket: `pin-device:${randomUUID()}`, max: 100, windowSeconds: 1 },
    pinIpTenMinutes: { bucket: `pin-ip:${randomUUID()}`, max: 1000, windowSeconds: 600 },
  },
});
const { app, fake } = t;
afterAll(async () => {
  await t.db.$client.end({ timeout: 1 });
});
beforeEach(() => {
  fake.reset();
  minter.minted.length = 0;
  minter.revoked.length = 0;
  minter.created.length = 0;
  minter.deleted.length = 0;
  minter.failWith = undefined;
  minter.revokeFails = false;
  minter.afterMint = undefined;
});

type Json = { data: Record<string, unknown>; code?: string; attempts_left?: number };
const json = async (res: Response) => (await res.json()) as Json;

function post(path: string, body: unknown, server = app, headers: Record<string, string> = {}) {
  return server.request(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
}

const PIN_SESSIONS = '/api/v1/auth/desktop/pin-sessions';
const putPin = (token: string, pin: string, server = app) =>
  server.request('/api/v1/auth/desktop/pin', {
    method: 'PUT',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${token}`,
      'idempotency-key': randomBytes(16).toString('hex'),
    },
    body: JSON.stringify({ pin }),
  });
const pinSession = (device: string, pin: string, server = app) => post(PIN_SESSIONS, { device_token: device, pin }, server);

async function me(token: string): Promise<Record<string, unknown>> {
  const res = await app.request('/api/v1/me', { headers: { authorization: `Bearer ${token}` } });
  expect(res.status).toBe(200);
  return (await json(res)).data;
}

type Signed = {
  session: { access_token: string };
  account_id: string;
  device: { device_token: string; expires_at: string };
};

/** A Windows code sign-in of a staff phone: the code request, then the verify (the code is always 123456). */
async function signInWindows(phone: string, server = app, install = randomUUID()): Promise<Signed> {
  const asked = await post(
    '/api/v1/auth/sign-in/codes',
    { phone_e164: phone, install_id: install, locale: 'he', client: 'windows' },
    server,
    { 'idempotency-key': randomBytes(16).toString('hex') },
  );
  expect(asked.status).toBe(201);
  const id = (await json(asked)).data['challenge_id'] as string;
  const res = await post(`/api/v1/auth/sign-in/codes/${id}/verify`, { code: '123456', install_id: install }, server);
  expect(res.status, JSON.stringify(await res.clone().json())).toBe(200);
  return (await json(res)).data as unknown as Signed;
}

async function staff(role: 'trainer' | 'receptionist' = 'trainer') {
  const b = await seedBranch();
  const actor = await seedStaffActor(b, role);
  return { b, actor, phone: actor.phone as string };
}

const listPath = (b: Branch) => `/api/v1/branches/${b.branchId}/desk-verifications`;

/** A Windows desk sign-in for a staff member: open, a manager approves with the typed reference, the person polls. */
async function deskSignInWindows(b: Branch, phone: string, staffId: string, install = randomUUID()): Promise<Signed> {
  const manager = await seedStaffActor(b, 'manager', { write: true });
  const mToken = await tokenFor(manager);
  const opened = await post('/api/v1/auth/desk-sign-in', {
    branch_id: b.branchId,
    phone_e164: phone,
    install_id: install,
    client: 'windows',
  });
  expect(opened.status).toBe(201);
  const o = (await json(opened)).data as { reference: string; pickup_token: string };
  const headers = { authorization: `Bearer ${mToken}`, 'x-acting-role': 'manager' };
  const list = await app.request(listPath(b), { headers });
  const items = (await json(list)).data['items'] as unknown as Record<string, unknown>[];
  const requestId = await requestIdOf(o.pickup_token);
  const item = items.find((i) => i['id'] === requestId);
  expect(item).toBeDefined();
  const approved = await post(
    `${listPath(b)}/${item!['id'] as string}/approve`,
    { member_id: null, staff_id: staffId, reference: o.reference },
    app,
    { ...headers, 'idempotency-key': randomUUID() },
  );
  expect(approved.status, JSON.stringify(await approved.clone().json())).toBe(200);
  const status = await post('/api/v1/auth/desk-sign-in/status', { pickup_token: o.pickup_token });
  const body = await json(status);
  expect(body.data['state']).toBe('approved');
  return body.data as unknown as Signed;
}

describe('the PIN helpers', () => {
  it('pinTooSimple refuses repeated digits and straight runs only', () => {
    for (const p of ['0000', '1111', '9999', '1234', '0123', '6789', '9876', '3210']) expect(pinTooSimple(p), p).toBe(true);
    for (const p of ['1357', '2024', '1123', '7890']) expect(pinTooSimple(p), p).toBe(false);
  });

  it('pinDigest is 32 bytes and changes with the salt and the account', () => {
    const pepper = Buffer.alloc(32, 7);
    const salt = randomBytes(16);
    const account = randomUUID();
    const d = pinDigest(pepper, account, salt, '2580');
    expect(d).toHaveLength(32);
    expect(pinDigest(pepper, account, salt, '2580').equals(d)).toBe(true);
    expect(pinDigest(pepper, account, randomBytes(16), '2580').equals(d)).toBe(false);
    expect(pinDigest(pepper, randomUUID(), salt, '2580').equals(d)).toBe(false);
    expect(pinDigest(pepper, account, salt, '2581').equals(d)).toBe(false);
    expect(pinDigest(Buffer.alloc(32, 8), account, salt, '2580').equals(d)).toBe(false);
  });

  it('pinPepperFrom uses PIN_PEPPER, or else a key derived from REQUEST_DIGEST_KEY', () => {
    const derived = pinPepperFrom(testEnv);
    expect(derived).toHaveLength(32);
    expect(pinPepperFrom({ ...testEnv, PIN_PEPPER: 'p'.repeat(32) }).equals(Buffer.from('p'.repeat(32)))).toBe(true);
    expect(pinPepperFrom({ ...testEnv, PIN_PEPPER: 'p'.repeat(32) }).equals(derived)).toBe(false);
  });
});

describe('the Windows PIN', () => {
  it('Windows code sign-in returns a device; PUT /auth/desktop/pin then answers 204; GET /me says pin_set true', async () => {
    const s = await staff();
    const data = await signInWindows(s.phone);
    expect(Object.keys(data.device).sort()).toEqual(['device_token', 'expires_at']);
    expect((await me(data.session.access_token))['pin_set']).toBe(false);
    expect((await putPin(data.session.access_token, '2580')).status).toBe(204);
    expect((await me(data.session.access_token))['pin_set']).toBe(true);
  });

  it('an Android code sign-in returns no device', async () => {
    const s = await staff();
    const install = randomUUID();
    const asked = await post(
      '/api/v1/auth/sign-in/codes',
      { phone_e164: s.phone, install_id: install, locale: 'he', client: 'android' },
      app,
      { 'idempotency-key': randomBytes(16).toString('hex') },
    );
    const id = (await json(asked)).data['challenge_id'] as string;
    const res = await post(`/api/v1/auth/sign-in/codes/${id}/verify`, { code: '123456', install_id: install });
    expect(res.status).toBe(200);
    expect(Object.keys((await json(res)).data).sort()).toEqual(['account_id', 'session']);
  });

  it('PUT /auth/desktop/pin with 1234 is PIN_TOO_SIMPLE (422)', async () => {
    const s = await staff();
    const data = await signInWindows(s.phone);
    const res = await putPin(data.session.access_token, '1234');
    expect(res.status).toBe(422);
    expect((await json(res)).code).toBe('PIN_TOO_SIMPLE');
    expect((await me(data.session.access_token))['pin_set']).toBe(false);
  });

  it('PUT /auth/desktop/pin refuses a body that is not four digits', async () => {
    const s = await staff();
    const data = await signInWindows(s.phone);
    for (const pin of ['123', '12345', 'abcd', '12 4']) {
      expect((await putPin(data.session.access_token, pin)).status, pin).toBe(400);
    }
  });

  it('the right PIN answers the DesktopQuickSession keys and a new device token', async () => {
    const s = await staff();
    const data = await signInWindows(s.phone);
    await putPin(data.session.access_token, '2580');
    const res = await pinSession(data.device.device_token, '2580');
    expect(res.status, JSON.stringify(await res.clone().json())).toBe(200);
    const out = (await json(res)).data;
    expect(Object.keys(out).sort()).toEqual(['access_token', 'device_expires_at', 'device_token', 'expires_at', 'refresh_token']);
    expect(out['device_token']).not.toBe(data.device.device_token);
    // The new session works, is not assured (it cannot set a PIN), and the old device token is dead.
    expect((await me(out['access_token'] as string))['account_id']).toBe(data.account_id);
    expect((await putPin(out['access_token'] as string, '1357')).status).toBe(403);
    const again = await pinSession(data.device.device_token, '2580');
    expect(again.status).toBe(401);
    expect((await json(again)).code).toBe('DESKTOP_DEVICE_UNKNOWN');
    const [row] = await owner`select proof, assured_at from app.session_access where account_id = ${data.account_id} order by created_at desc limit 1`;
    expect(row?.['proof']).toBe('pin');
    expect(row?.['assured_at']).toBeNull();
  });

  it('a wrong PIN is PIN_INVALID with attempts_left 4; the fifth wrong gives 0; the next is DESKTOP_CODE_REQUIRED', async () => {
    const s = await staff();
    const data = await signInWindows(s.phone);
    await putPin(data.session.access_token, '2580');
    const lefts: (number | undefined)[] = [];
    for (let i = 0; i < 5; i += 1) {
      const res = await pinSession(data.device.device_token, '1357');
      expect(res.status).toBe(401);
      const body = await json(res);
      expect(body.code).toBe('PIN_INVALID');
      lefts.push(body.attempts_left);
    }
    expect(lefts).toEqual([4, 3, 2, 1, 0]);
    // Even the right PIN needs a code now.
    const locked = await pinSession(data.device.device_token, '2580');
    expect(locked.status).toBe(403);
    expect((await json(locked)).code).toBe('DESKTOP_CODE_REQUIRED');
    expect(minter.minted).toHaveLength(1); // only the sign-in's
  });

  const lockoutAudit = (accountId: string) =>
    owner`select branch_id from app.audit_log where subject_id = ${accountId} and action = 'desktop.pin_locked'`;

  it('a_correct_fifth_try_writes_no_lockout_audit', async () => {
    const s = await staff();
    const data = await signInWindows(s.phone);
    await putPin(data.session.access_token, '2580');
    for (let i = 0; i < 4; i += 1) expect((await pinSession(data.device.device_token, '1357')).status).toBe(401);
    const res = await pinSession(data.device.device_token, '2580');
    expect(res.status, JSON.stringify(await res.clone().json())).toBe(200);
    expect(await lockoutAudit(data.account_id)).toHaveLength(0);
    const [pin] = await owner`select failed_count, locked_at from app.desktop_pins where account_id = ${data.account_id}`;
    expect(pin?.['failed_count']).toBe(0);
    expect(pin?.['locked_at']).toBeNull();
  });

  it('a_wrong_fifth_try_writes_the_lockout_audit', async () => {
    const s = await staff();
    const data = await signInWindows(s.phone);
    await putPin(data.session.access_token, '2580');
    for (let i = 0; i < 4; i += 1) expect((await pinSession(data.device.device_token, '1357')).status).toBe(401);
    expect(await lockoutAudit(data.account_id)).toHaveLength(0);
    expect((await pinSession(data.device.device_token, '1357')).status).toBe(401);
    const rows = await lockoutAudit(data.account_id);
    expect(rows.map((r) => r['branch_id'])).toEqual([s.b.branchId]);
    // A sixth try is refused before it reaches the comparison and writes nothing more.
    expect((await pinSession(data.device.device_token, '1357')).status).toBe(403);
    expect(await lockoutAudit(data.account_id)).toHaveLength(1);
  });

  it('a correct fifth try whose session cannot be minted leaves the PIN locked, writes the lockout audit and returns the original error', async () => {
    const s = await staff();
    const data = await signInWindows(s.phone);
    await putPin(data.session.access_token, '2580');
    for (let i = 0; i < 4; i += 1) expect((await pinSession(data.device.device_token, '1357')).status).toBe(401);
    minter.failWith = new DomainError('TEMPORARILY_UNAVAILABLE');
    const res = await pinSession(data.device.device_token, '2580');
    expect(res.status).toBe(503);
    expect((await json(res)).code).toBe('TEMPORARILY_UNAVAILABLE');
    expect(await lockoutAudit(data.account_id)).toHaveLength(1);
    const [pin] = await owner`select locked_at from app.desktop_pins where account_id = ${data.account_id}`;
    expect(pin?.['locked_at']).not.toBeNull();
  });

  it('a PIN sign-in without a PIN set is PIN_NOT_SET, and an unknown device is DESKTOP_DEVICE_UNKNOWN', async () => {
    const s = await staff();
    const data = await signInWindows(s.phone);
    const none = await pinSession(data.device.device_token, '2580');
    expect(none.status).toBe(409);
    expect((await json(none)).code).toBe('PIN_NOT_SET');
    const unknown = await pinSession('nope', '2580');
    expect(unknown.status).toBe(401);
    expect((await json(unknown)).code).toBe('DESKTOP_DEVICE_UNKNOWN');
  });

  it('forgot PIN: the quick code signs in, clears the lock, and PUT /auth/desktop/pin succeeds on that session', async () => {
    const s = await staff();
    const data = await signInWindows(s.phone);
    await putPin(data.session.access_token, '2580');
    for (let i = 0; i < 5; i += 1) await pinSession(data.device.device_token, '1357');
    expect((await pinSession(data.device.device_token, '2580')).status).toBe(403);

    const started = await post('/api/v1/auth/desktop/quick-challenges', { device_token: data.device.device_token, locale: 'he' });
    expect(started.status).toBe(201);
    const challenge = (await json(started)).data['challenge_id'] as string;
    const quick = await post('/api/v1/auth/desktop/quick-sessions', {
      device_token: data.device.device_token,
      challenge_id: challenge,
      code: '123456',
    });
    expect(quick.status, JSON.stringify(await quick.clone().json())).toBe(200);
    const q = (await json(quick)).data;
    const [pin] = await owner`select failed_count, locked_at from app.desktop_pins where account_id = ${data.account_id}`;
    expect(pin?.['failed_count']).toBe(0);
    expect(pin?.['locked_at']).toBeNull();
    // The quick session is registered and assured: it can set a new PIN, and that PIN signs in.
    expect((await putPin(q['access_token'] as string, '2468')).status).toBe(204);
    expect((await pinSession(q['device_token'] as string, '2468')).status).toBe(200);
  });

  it('a sign_in flood on a staff number does not block the PIN-unlock code', async () => {
    const s = await staff();
    const data = await signInWindows(s.phone);
    await putPin(data.session.access_token, '2580');
    // Ten wrong sign_in checks, over two challenges of two installs (a challenge allows five).
    for (let n = 0; n < 2; n += 1) {
      const install = randomUUID();
      const asked = await post(
        '/api/v1/auth/sign-in/codes',
        { phone_e164: s.phone, install_id: install, locale: 'he', client: 'windows' },
        app,
        { 'idempotency-key': randomBytes(16).toString('hex') },
      );
      const id = (await json(asked)).data['challenge_id'] as string;
      for (let i = 0; i < 5; i += 1) {
        const bad = await post(`/api/v1/auth/sign-in/codes/${id}/verify`, { code: '000000', install_id: install });
        expect(bad.status).toBe(401);
        expect((await json(bad)).code).toBe('CHALLENGE_INVALID');
      }
    }
    const paused = await post(
      '/api/v1/auth/sign-in/codes',
      { phone_e164: s.phone, install_id: randomUUID(), locale: 'he', client: 'windows' },
      app,
      { 'idempotency-key': randomBytes(16).toString('hex') },
    );
    expect(paused.status).toBe(429);

    fake.reset();
    const quick = await post('/api/v1/auth/desktop/quick-challenges', { device_token: data.device.device_token, locale: 'he' });
    expect(quick.status).toBe(201);
    expect(fake.sent.map((x) => x.phoneE164)).toEqual([s.phone]);
  });

  it('PIN attempts faster than one per 2 s per device are RATE_LIMITED', async () => {
    const strict = testApp({ sessionMinter: minter });
    try {
      const s = await staff();
      const data = await signInWindows(s.phone, strict.app);
      await putPin(data.session.access_token, '2580', strict.app);
      const first = await pinSession(data.device.device_token, '1357', strict.app);
      expect(first.status).toBe(401);
      const second = await pinSession(data.device.device_token, '2580', strict.app);
      expect(second.status).toBe(429);
      expect((await json(second)).code).toBe('RATE_LIMITED');
      expect(Number(second.headers.get('retry-after'))).toBeGreaterThanOrEqual(1);
      // The refused request reserved no try.
      const [pin] = await owner`select failed_count from app.desktop_pins where account_id = ${data.account_id}`;
      expect(pin?.['failed_count']).toBe(1);
    } finally {
      await strict.db.$client.end({ timeout: 1 });
    }
  });

  it('a member cannot set a PIN: STAFF_GRANT_REQUIRED', async () => {
    const b = await seedBranch();
    const member = await seedMemberActor(b);
      await owner`update app.session_access set assured_at = now() where id = ${member.sessionId}`;
    const res = await putPin(await tokenFor(member), '2580');
    expect(res.status).toBe(403);
    expect((await json(res)).code).toBe('STAFF_GRANT_REQUIRED');
  });
});

describe('Windows desk sign-in', () => {
  it('a Windows desk sign-in claim returns a device too', async () => {
    const s = await staff();
    const data = await deskSignInWindows(s.b, s.phone, s.actor.staffId as string);
    expect(Object.keys(data.device).sort()).toEqual(['device_token', 'expires_at']);
    expect(data.session.access_token).toBeTruthy();
  });

  it('after a Windows desk sign-in, PUT /auth/desktop/pin answers 204 and a PIN sign-in then works', async () => {
    const s = await staff();
    const data = await deskSignInWindows(s.b, s.phone, s.actor.staffId as string);
    expect((await putPin(data.session.access_token, '2580')).status).toBe(204);
    const res = await pinSession(data.device.device_token, '2580');
    expect(res.status, JSON.stringify(await res.clone().json())).toBe(200);
  });

  it('a locked PIN is cleared by a Windows desk sign-in followed by PUT /auth/desktop/pin', async () => {
    const s = await staff();
    const first = await signInWindows(s.phone);
    await putPin(first.session.access_token, '2580');
    for (let i = 0; i < 5; i += 1) await pinSession(first.device.device_token, '1357');
    const locked = await pinSession(first.device.device_token, '2580');
    expect((await json(locked)).code).toBe('DESKTOP_CODE_REQUIRED');

    const desk = await deskSignInWindows(s.b, s.phone, s.actor.staffId as string);
    expect((await putPin(desk.session.access_token, '2468')).status).toBe(204);
    const res = await pinSession(desk.device.device_token, '2468');
    expect(res.status, JSON.stringify(await res.clone().json())).toBe(200);
  });
});

// Changing the PIN with the current PIN (plan P3, Task 2, D391): authenticated, no code, open to any staff session. Wrong
// current PINs spend the same five tries as the tile sign-in.
describe('change PIN', () => {
  const CURRENT = '8642';
  const WRONG = '9731';
  const NEXT = '9731';
  const CHANGE = '/api/v1/auth/desktop/pin/change';
  const SECRETS = [
    { label: 'current pin', value: CURRENT },
    { label: 'wrong pin', value: WRONG },
    { label: 'new pin', value: NEXT },
  ];
  const accounts: string[] = [];
  const logged: string[] = [];
  const spies: MockInstance[] = [];

  beforeAll(() => {
    for (const level of ['log', 'info', 'warn', 'error'] as const) {
      spies.push(vi.spyOn(console, level).mockImplementation((...args: unknown[]) => void logged.push(JSON.stringify(args))));
    }
  });
  afterAll(() => {
    for (const spy of spies) spy.mockRestore();
  });

  const changePin = (token: string | null, body: unknown, key: string = randomBytes(16).toString('hex'), server = app) =>
    server.request(CHANGE, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(token === null ? {} : { authorization: `Bearer ${token}` }),
        'idempotency-key': key,
      },
      body: JSON.stringify(body),
    });
  const wrong = (token: string, key?: string) => changePin(token, { current_pin: WRONG, pin: NEXT }, key);
  const pinCount = async (accountId: string) =>
    (await owner`select failed_count, locked_at from app.desktop_pins where account_id = ${accountId}`)[0];
  const lockoutRows = (accountId: string) =>
    owner`select branch_id from app.audit_log where subject_id = ${accountId} and action = 'desktop.pin_locked'`;

  /** A Windows sign-in, the PIN set to CURRENT, and a second granted branch. */
  async function ready() {
    const s = await staff();
    const second = await seedBranchIn(s.b.orgId);
    await owner`
      insert into app.staff_role_grants (organization_id, branch_id, staff_id, role, can_read, can_write)
      values (${second.orgId}, ${second.branchId}, ${s.actor.staffId as string}, 'trainer', true, false)`;
    const data = await signInWindows(s.phone);
    expect((await putPin(data.session.access_token, CURRENT)).status).toBe(204);
    accounts.push(data.account_id);
    return { s, data, token: data.session.access_token, branches: 2 };
  }

  it('a_too_simple_new_pin_costs_no_try', async () => {
    const { token, data } = await ready();
    const res = await changePin(token, { current_pin: '9999', pin: '1111' });
    expect(res.status).toBe(422);
    expect((await json(res)).code).toBe('PIN_TOO_SIMPLE');
    expect((await pinCount(data.account_id))?.['failed_count']).toBe(0);
    const next = await wrong(token);
    expect(next.status).toBe(401);
    expect((await json(next)).attempts_left).toBe(4);
  });

  it('a_wrong_current_pin_answers_with_the_tries_left', async () => {
    const { token } = await ready();
    const res = await wrong(token);
    expect(res.status).toBe(401);
    const body = await json(res);
    expect(body.code).toBe('PIN_INVALID');
    expect(body.attempts_left).toBe(4);
    // The person stays signed in.
    await me(token);
  });

  it('wrong_tries_here_and_on_the_tile_share_one_count', async () => {
    const { token, data } = await ready();
    expect((await wrong(token)).status).toBe(401);
    expect((await wrong(token)).status).toBe(401);
    const tile = await pinSession(data.device.device_token, WRONG);
    expect(tile.status).toBe(401);
    expect((await json(tile)).attempts_left).toBe(2);
    const here = await wrong(token);
    expect((await json(here)).attempts_left).toBe(1);
  });

  it('a_replayed_wrong_pin_counts_one_try', async () => {
    const { token, data } = await ready();
    const key = randomBytes(16).toString('hex');
    const first = await wrong(token, key);
    const again = await wrong(token, key);
    expect(first.status).toBe(401);
    expect(again.status).toBe(401);
    expect((await json(first)).attempts_left).toBe(4);
    const replayed = await json(again);
    expect(replayed.code).toBe('PIN_INVALID');
    expect(replayed.attempts_left).toBe(4);
    expect((await pinCount(data.account_id))?.['failed_count']).toBe(1);
    expect((await json(await wrong(token))).attempts_left).toBe(3);
  });

  it('the_fifth_wrong_current_pin_locks_and_audits_once', async () => {
    const { token, data, s, branches } = await ready();
    const lefts: (number | undefined)[] = [];
    for (let i = 0; i < 5; i += 1) {
      const res = await wrong(token);
      expect(res.status).toBe(401);
      lefts.push((await json(res)).attempts_left);
      if (i < 4) expect(await lockoutRows(data.account_id)).toHaveLength(0);
    }
    expect(lefts).toEqual([4, 3, 2, 1, 0]);
    const rows = await lockoutRows(data.account_id);
    expect(rows).toHaveLength(branches);
    expect(rows.map((r) => r['branch_id'] as string)).toContain(s.b.branchId);
    const sixth = await wrong(token);
    expect(sixth.status).toBe(403);
    expect((await json(sixth)).code).toBe('DESKTOP_CODE_REQUIRED');
    expect(await lockoutRows(data.account_id)).toHaveLength(branches);
    // Even the right current PIN needs a code now, and the person is still signed in.
    expect((await changePin(token, { current_pin: CURRENT, pin: NEXT })).status).toBe(403);
    await me(token);
  });

  it('a_correct_fifth_try_changes_the_pin_and_writes_no_lockout_audit', async () => {
    const { token, data } = await ready();
    for (let i = 0; i < 4; i += 1) expect((await wrong(token)).status).toBe(401);
    const res = await changePin(token, { current_pin: CURRENT, pin: NEXT });
    expect(res.status, JSON.stringify(await res.clone().text())).toBe(204);
    expect(await lockoutRows(data.account_id)).toHaveLength(0);
    const pin = await pinCount(data.account_id);
    expect(pin?.['failed_count']).toBe(0);
    expect(pin?.['locked_at']).toBeNull();
    const changed = await owner`select 1 from app.audit_log where subject_id = ${data.account_id} and action = 'desktop.pin_changed'`;
    expect(changed).toHaveLength(2);
  });

  it('the_new_pin_signs_in_and_the_old_one_does_not', async () => {
    const { token, data } = await ready();
    const res = await changePin(token, { current_pin: CURRENT, pin: NEXT });
    expect(res.status).toBe(204);
    const old = await pinSession(data.device.device_token, CURRENT);
    expect(old.status).toBe(401);
    expect((await json(old)).code).toBe('PIN_INVALID');
    const fresh = await pinSession(data.device.device_token, NEXT);
    expect(fresh.status, JSON.stringify(await fresh.clone().json())).toBe(200);
  });

  it('the_change_needs_a_session', async () => {
    const { data } = await ready();
    const res = await changePin(null, { current_pin: WRONG, pin: NEXT });
    expect(res.status).toBe(401);
    expect((await json(res)).code).toBe('UNAUTHENTICATED');
    expect((await pinCount(data.account_id))?.['failed_count']).toBe(0);
  });

  it('a_member_and_a_missing_pin_are_refused_before_a_try_is_counted', async () => {
    const b = await seedBranch();
    const member = await seedMemberActor(b);
    const refused = await changePin(await tokenFor(member), { current_pin: WRONG, pin: NEXT });
    expect(refused.status).toBe(403);
    expect((await json(refused)).code).toBe('STAFF_GRANT_REQUIRED');

    const s = await staff();
    const data = await signInWindows(s.phone);
    const none = await changePin(data.session.access_token, { current_pin: WRONG, pin: NEXT });
    expect(none.status).toBe(409);
    expect((await json(none)).code).toBe('PIN_NOT_SET');
  });

  it('a_change_is_rate_limited_per_account_without_counting_a_try', async () => {
    const strict = testApp({ sessionMinter: minter });
    try {
      const s = await staff();
      const data = await signInWindows(s.phone, strict.app);
      expect((await putPin(data.session.access_token, CURRENT, strict.app)).status).toBe(204);
      const first = await changePin(data.session.access_token, { current_pin: WRONG, pin: NEXT }, undefined, strict.app);
      expect(first.status).toBe(401);
      const second = await changePin(data.session.access_token, { current_pin: WRONG, pin: NEXT }, undefined, strict.app);
      expect(second.status).toBe(429);
      expect((await json(second)).code).toBe('RATE_LIMITED');
      expect((await pinCount(data.account_id))?.['failed_count']).toBe(1);
    } finally {
      await strict.db.$client.end({ timeout: 1 });
    }
  });

  it('no_pin_reaches_a_log_line', async () => {
    expect(accounts.length).toBeGreaterThan(0);
    const text = logged.join('\n');
    expect(SECRETS.filter((x) => text.includes(x.value)).map((x) => x.label)).toEqual([]);
    // Nor the idempotency records the changes left behind.
    const records = await owner`
      select safe_problem::text as p, result_reference::text as r
        from app.api_operations where account_id = any(${accounts}::uuid[]) and operation_kind = 'desktop.pin_change'`;
    expect(records.length).toBeGreaterThan(0);
    const stored = JSON.stringify(records);
    expect(SECRETS.filter((x) => stored.includes(x.value)).map((x) => x.label)).toEqual([]);
  });
});

describe('a sign-out of one branch and the PIN (S03)', () => {
  const at = async (token: string, branch: Branch): Promise<Response> =>
    app.request(`/api/v1/branches/${branch.branchId}/team`, { headers: { authorization: `Bearer ${token}`, 'x-acting-role': 'trainer' } });

  it('a PIN sign-in after the sign-out: BRANCH_SIGNED_OUT at that branch; after a quick code on the PC a PIN sign-in gets in', async () => {
    const s = await staff();
    const other = await seedBranchIn(s.b.orgId);
    await owner`
      insert into app.staff_role_grants (organization_id, branch_id, staff_id, role, can_read, can_write)
      values (${other.orgId}, ${other.branchId}, ${s.actor.staffId!}, 'trainer', true, false)`;
    const data = await signInWindows(s.phone);
    expect((await putPin(data.session.access_token, '2580')).status).toBe(204);

    const manager = await seedStaffActor(s.b, 'manager', { write: true });
    const revoked = await app.request(`/api/v1/branches/${s.b.branchId}/staff/${s.actor.staffId!}/sessions/revoke`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${await tokenFor(manager)}`,
        'x-acting-role': 'manager',
        'content-type': 'application/json',
        'idempotency-key': randomUUID(),
      },
      body: JSON.stringify({ reason: 'test' }),
    });
    expect(revoked.status, JSON.stringify(await revoked.clone().json())).toBe(200);
    expect(((await json(revoked)).data as Record<string, number>)['revoked_devices']).toBe(0);

    // The PIN sign-in works (the account is not signed out), but the branch stays closed on it.
    const pin = await pinSession(data.device.device_token, '2580');
    expect(pin.status, JSON.stringify(await pin.clone().json())).toBe(200);
    const pinned = (await json(pin)).data;
    const closed = await at(pinned['access_token'] as string, s.b);
    expect(closed.status).toBe(403);
    expect((await json(closed)).code).toBe('BRANCH_SIGNED_OUT');
    expect((await at(pinned['access_token'] as string, other)).status).toBe(200);

    // A quick code proves WhatsApp on this PC: the branch opens, and so does a later PIN session.
    const started = await post('/api/v1/auth/desktop/quick-challenges', { device_token: pinned['device_token'], locale: 'he' });
    expect(started.status).toBe(201);
    const quick = await post('/api/v1/auth/desktop/quick-sessions', {
      device_token: pinned['device_token'],
      challenge_id: (await json(started)).data['challenge_id'],
      code: '123456',
    });
    expect(quick.status, JSON.stringify(await quick.clone().json())).toBe(200);
    const q = (await json(quick)).data;
    expect((await at(q['access_token'] as string, s.b)).status).toBe(200);
    const again = await pinSession(q['device_token'] as string, '2580');
    expect(again.status, JSON.stringify(await again.clone().json())).toBe(200);
    expect((await at((await json(again)).data['access_token'] as string, s.b)).status).toBe(200);
  });
});
