import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inspect } from 'node:util';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApiBridge } from '../../src/main/api-bridge';
import { createAuthService, type AuthService, type SupabaseLike } from '../../src/main/auth';
import { createRememberedStore, type RememberedStore } from '../../src/main/remembered';
import type { BranchEndReason, SessionEndReason } from '../../src/shared/bridge';

const BRANCH = '00000000-0000-4000-8000-000000000001';
const API = 'http://api.test';
const ACCESS = 'ACCESS-TOKEN-aaa';
const REFRESH = 'REFRESH-TOKEN-bbb';
const DEVICE_1 = 'DEVICE-TOKEN-one';
const DEVICE_2 = 'DEVICE-TOKEN-two';
const DEVICE_3 = 'DEVICE-TOKEN-three';
const CODE = '483920';
const PIN = '8642';
const NEW_PIN = '9731';
const PICKUP = 'P'.repeat(43);
const PHONE = '+972509700001';
/** Labelled, so a failing assertion names the leak and never prints the value. */
const SECRETS = [
  { label: 'access token', value: ACCESS },
  { label: 'refresh token', value: REFRESH },
  { label: 'device token', value: DEVICE_1 },
  { label: 'rotated device token', value: DEVICE_2 },
  { label: 'second rotated device token', value: DEVICE_3 },
  { label: 'code', value: CODE },
  { label: 'pickup token', value: PICKUP },
  { label: 'pin', value: PIN },
  { label: 'new pin', value: NEW_PIN },
];
const leaks = (text: string) => SECRETS.filter((s) => text.includes(s.value)).map((s) => s.label);
const ACCOUNT = 'acct-1';
const CHALLENGE = '5b0d7b0e-0f3b-4d07-9f6a-111111111111';
const FUTURE_ISO = new Date(Date.now() + 30 * 86_400_000).toISOString();

// ---- fakes ----------------------------------------------------------------------------------------------------

const xor = (b: Buffer) => Buffer.from(b.map((x) => x ^ 0x5a));
const fakeCrypto = {
  encrypt: async (s: string) => xor(Buffer.from(s, 'utf8')),
  decrypt: async (b: Buffer) => xor(b).toString('utf8'),
};

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
const ok = (status: number, data: unknown) => json(status, { data, request_id: 'req-1' });
const problem = (status: number, code: string, extra: Record<string, unknown> = {}) =>
  json(status, { type: 'about:blank', title: code, status, code, detail: code, request_id: 'req-1', ...extra });

const me = (staffRoles: string[] = ['trainer']) => ({
  account_id: ACCOUNT,
  account_version: 1,
  language: 'he',
  profile_completion_required: false,
  verified_phone_e164: null,
  branches: [{ branch_id: BRANCH, admission: 'admitted', staff_roles: staffRoles }],
  capabilities: [],
  passkey_enrollment_available: false,
  pin_set: true,
  details: null,
});
const card = (photoUrl: string | null = null) => ({
  card: {
    staff_id: 's1',
    display_name: 'Dana Levi',
    roles: ['trainer'],
    bio: null,
    photo: photoUrl && { media_id: 'm1', url: photoUrl, expires_at: FUTURE_ISO, content_type: 'image/jpeg', byte_size: 3 },
    background: null,
    certificates: [],
    social_links: [],
    phone: null,
    version: 1,
  },
});

/** A full public branch page (the client validates the whole body), with the two names a test cares about. */
const branchBody = (nameHe: string, nameEn: string) => ({
  branch_id: BRANCH,
  name_he: nameHe,
  name_en: nameEn,
  address_he: 'כתובת',
  address_en: '1 Example St',
  location: null,
  map_links: null,
  phones: { customer_service: null, whatsapp: null },
  whatsapp_url: null,
  background: null,
  gallery: [],
  hours: { timezone: 'Asia/Jerusalem', days: [] },
  version: 1,
  media_complete: true,
});

type Handler = (req: { url: string; method: string; headers: Headers; body: unknown }) => Response | Promise<Response>;
function fakeNetwork(routes: Record<string, Handler>) {
  const calls: { key: string; headers: Headers; body: unknown }[] = [];
  const fetchFn = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    const path = url.replace(API, '').replace('/api/v1', '').split('?')[0];
    const key = `${method} ${url.startsWith(API) ? path : url}`;
    const headers = new Headers(init?.headers);
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
    calls.push({ key, headers, body });
    const handler = routes[key];
    if (!handler) return problem(404, 'NOT_FOUND');
    return handler({ url, method, headers, body });
  }) as typeof fetch;
  return {
    fetchFn,
    calls,
    count: (key: string) => calls.filter((c) => c.key === key).length,
    /** The body of the latest call to `key` (a route without the /api/v1 prefix). */
    body: (key: string) => calls.filter((c) => c.key === key).at(-1)?.body,
    headers: (key: string) => calls.filter((c) => c.key === key).map((c) => c.headers),
    routes,
  };
}

function fakeSupabase() {
  const state = {
    signOutCalls: 0,
    /** The scope each signOut call asked for (auth-js defaults to global when none is given). */
    signOutScopes: [] as (string | undefined)[],
    setSessionCalls: [] as { access_token: string; refresh_token: string }[],
    created: 0,
    handlers: [] as ((event: string, session: unknown) => void)[],
    signOutHangs: false,
    setSessionError: null as null | { code: string },
    /** The email of the session's user (the server gives phone accounts a placeholder one). */
    sessionEmail: 'dana@example.com',
  };
  const session = () => ({ access_token: ACCESS, refresh_token: REFRESH, expires_at: 9_999_999_999, user: { id: ACCOUNT, email: state.sessionEmail } });
  const create = (): SupabaseLike => {
    state.created += 1;
    let current: ReturnType<typeof session> | null = null;
    return {
      auth: {
        setSession: async (tokens) => {
          state.setSessionCalls.push(tokens);
          if (state.setSessionError) return { data: { user: null, session: null }, error: state.setSessionError };
          current = { ...session(), access_token: tokens.access_token, refresh_token: tokens.refresh_token };
          return { data: { user: current.user, session: current }, error: null };
        },
        signOut: async (options) => {
          state.signOutCalls += 1;
          state.signOutScopes.push(options?.scope);
          if (state.signOutHangs) return new Promise<never>(() => {});
          current = null;
          return { error: null };
        },
        getSession: async () => ({ data: { session: current }, error: null }),
        onAuthStateChange: (cb) => {
          state.handlers.push(cb as never);
          return { data: { subscription: { unsubscribe: () => {} } } };
        },
        stopAutoRefresh: async () => {},
      },
    };
  };
  return { state, create };
}

// ---- harness --------------------------------------------------------------------------------------------------

let dir: string;
let remembered: RememberedStore;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'omni-auth-'));
  remembered = createRememberedStore(dir, fakeCrypto);
});
afterEach(() => {
  vi.useRealTimers();
  rmSync(dir, { recursive: true, force: true });
});

function harness(
  routes: Record<string, Handler>,
  opts: {
    idleMinutes?: number;
    onSignedIn?: () => void;
    onSignedOut?: () => void;
    onBranchChosen?: (branchId: string) => void;
    onBranchLeft?: () => void;
  } = {},
) {
  const net = fakeNetwork(routes);
  const supa = fakeSupabase();
  const ended: SessionEndReason[] = [];
  const branchEnded: BranchEndReason[] = [];
  const warnings: number[] = [];
  const auth: AuthService = createAuthService({
    config: { apiUrl: API, supabaseUrl: 'http://supa.test', supabasePublishableKey: 'pub', pilotBranchId: BRANCH },
    remembered,
    createSupabase: supa.create,
    fetch: net.fetchFn,
    photoToDataUrl: () => 'data:image/jpeg;base64,PHOTO',
    emitSessionEnded: (r) => ended.push(r),
    emitBranchEnded: (r) => branchEnded.push(r),
    emitIdleWarning: (s) => warnings.push(s),
    idleMinutes: () => opts.idleMinutes ?? 15,
    power: new EventEmitter(),
    ...(opts.onSignedIn ? { onSignedIn: opts.onSignedIn } : {}),
    ...(opts.onSignedOut ? { onSignedOut: opts.onSignedOut } : {}),
    ...(opts.onBranchChosen ? { onBranchChosen: opts.onBranchChosen } : {}),
    ...(opts.onBranchLeft ? { onBranchLeft: opts.onBranchLeft } : {}),
  });
  const api = createApiBridge(() => auth.client());
  return { auth, api, net, supa, ended, branchEnded, warnings };
}

const baseRoutes = (): Record<string, Handler> => ({
  'GET /me': () => ok(200, me()),
  [`GET /branches/${BRANCH}/me/card`]: () => ok(200, card()),
  'POST /auth/desktop/quick-challenges': () => ok(201, { challenge_id: CHALLENGE, resend_after: FUTURE_ISO }),
  'POST /auth/desktop/quick-sessions': () =>
    ok(200, { access_token: ACCESS, refresh_token: REFRESH, expires_at: 9_999_999_999, device_token: DEVICE_2, device_expires_at: FUTURE_ISO }),
  'POST /auth/desktop/pin-sessions': () =>
    ok(200, { access_token: ACCESS, refresh_token: REFRESH, expires_at: 9_999_999_999, device_token: DEVICE_2, device_expires_at: FUTURE_ISO }),
  'PUT /auth/desktop/pin': () => ok(200, { pin_set: true }),
  'POST /auth/desktop/pin/change': () => ok(200, { pin_changed: true }),
  'POST /auth/desktop/devices/revoke': () => ok(200, { revoked: true }),
  'POST /auth/signout': () => ok(200, {}),
  'POST /auth/sign-in/codes': () => ok(201, { challenge_id: CHALLENGE, expires_at: FUTURE_ISO, resend_after: FUTURE_ISO }),
  [`POST /auth/sign-in/codes/${CHALLENGE}/verify`]: () =>
    ok(200, { session: { access_token: ACCESS, refresh_token: REFRESH, expires_in: 3600 }, account_id: ACCOUNT, device: { device_token: DEVICE_1, expires_at: FUTURE_ISO } }),
  'POST /auth/desk-sign-in': () => ok(201, { reference: 'A1B2C3', pickup_token: PICKUP, expires_at: FUTURE_ISO }),
  'POST /auth/desk-sign-in/status': () => ok(200, { state: 'open' }),
  'POST /auth/desk-sign-in/withdraw': () => ok(200, { state: 'withdrawn' }),
});

async function seedRemembered(token = DEVICE_1) {
  await remembered.upsert({ accountId: ACCOUNT, displayName: 'Dana Levi', photoDataUrl: null }, token, FUTURE_ISO);
}

/** Opens a session through the quick sign-in (it reads no profile, so no API call happens at sign-in). */
async function signedIn(h: ReturnType<typeof harness>) {
  await seedRemembered();
  expect(await h.auth.quickVerify(ACCOUNT, CHALLENGE, '123456')).toEqual({ ok: true, data: null });
}

// ---- tests ----------------------------------------------------------------------------------------------------

describe('quick sign-in', () => {
  it('unknown device removes the remembered user', async () => {
    const routes = baseRoutes();
    routes['POST /auth/desktop/quick-challenges'] = () => problem(401, 'DESKTOP_DEVICE_UNKNOWN');
    const h = harness(routes);
    await seedRemembered();
    const r = await h.auth.quickStart(ACCOUNT, 'he');
    expect(r).toMatchObject({ ok: false, problem: { status: 401, code: 'DESKTOP_DEVICE_UNKNOWN' } });
    expect(await remembered.list()).toEqual([]);
    expect(h.net.calls.length).toBe(1);
    // Nothing is sent for it any more.
    const again = await h.auth.quickStart(ACCOUNT, 'he');
    expect(again).toMatchObject({ ok: false, problem: { status: 401, code: 'DESKTOP_DEVICE_UNKNOWN' } });
    expect(await h.auth.quickVerify(ACCOUNT, CHALLENGE, '123456')).toMatchObject({ ok: false, problem: { code: 'DESKTOP_DEVICE_UNKNOWN' } });
    expect(h.net.calls.length).toBe(1);
  });

  it('unknown device at the session step also removes the remembered user', async () => {
    const routes = baseRoutes();
    routes['POST /auth/desktop/quick-sessions'] = () => problem(401, 'DESKTOP_DEVICE_UNKNOWN');
    const h = harness(routes);
    await seedRemembered();
    expect(await h.auth.quickVerify(ACCOUNT, CHALLENGE, '123456')).toMatchObject({ ok: false, problem: { code: 'DESKTOP_DEVICE_UNKNOWN' } });
    expect(await remembered.list()).toEqual([]);
  });

  it('sends the stored device token in the body and no authorization header', async () => {
    const h = harness(baseRoutes());
    await seedRemembered();
    await h.auth.quickStart(ACCOUNT, 'en');
    const call = h.net.calls[0]!;
    expect(call.body).toEqual({ device_token: DEVICE_1, locale: 'en' });
    expect(call.headers.get('authorization')).toBeNull();
  });

  it('quick verify replaces the stored token', async () => {
    const h = harness(baseRoutes());
    await seedRemembered();
    expect(await h.auth.quickVerify(ACCOUNT, CHALLENGE, '123456')).toEqual({ ok: true, data: null });
    expect(await remembered.token(ACCOUNT)).toBe(DEVICE_2);
    expect(h.supa.state.setSessionCalls).toEqual([{ access_token: ACCESS, refresh_token: REFRESH }]);
    expect(h.net.calls[0]?.body).toEqual({ device_token: DEVICE_1, challenge_id: CHALLENGE, code: '123456' });
    expect((await h.api.call('me', [])).ok).toBe(true);
  });

  it('a quick sign-in refreshes the tile: name, branch, roles and form of address', async () => {
    const routes = baseRoutes();
    routes['GET /me'] = () => ok(200, { ...me(['manager']), form_of_address: 'feminine', verified_phone_e164: PHONE });
    routes[`GET /public/branches/${BRANCH}`] = () => ok(200, { branch: branchBody('חדש', 'New') });
    const h = harness(routes);
    await seedRemembered();
    expect(await h.auth.quickVerify(ACCOUNT, CHALLENGE, '123456')).toEqual({ ok: true, data: null });
    expect(await remembered.list()).toMatchObject([
      { displayName: 'Dana Levi', branchNameHe: 'חדש', branchNameEn: 'New', staffRoles: ['manager'], formOfAddress: 'feminine' },
    ]);
    expect(await remembered.token(ACCOUNT)).toBe(DEVICE_2);
  });

  it('a quick sign-in whose profile read fails still signs in', async () => {
    const routes = baseRoutes();
    routes['GET /me'] = () => {
      throw new Error('offline');
    };
    const h = harness(routes);
    await seedRemembered();
    expect(await h.auth.quickVerify(ACCOUNT, CHALLENGE, '123456')).toEqual({ ok: true, data: null });
    expect(h.auth.client()).not.toBeNull();
    expect(await remembered.list()).toMatchObject([{ displayName: 'Dana Levi' }]);
    expect(await remembered.token(ACCOUNT)).toBe(DEVICE_2);
  });

  it('the new device token is stored before the session is set', async () => {
    const h = harness(baseRoutes());
    h.supa.state.setSessionError = { code: 'bad_jwt' };
    await seedRemembered();
    expect(await h.auth.quickVerify(ACCOUNT, CHALLENGE, '123456')).toEqual({ ok: false, auth: 'bad_jwt' });
    expect(await remembered.token(ACCOUNT)).toBe(DEVICE_2);
    expect(h.auth.client()).toBeNull();
  });

  it('a 503 keeps the old token so the same challenge can be retried', async () => {
    let first = true;
    const routes = baseRoutes();
    const good = routes['POST /auth/desktop/quick-sessions']!;
    routes['POST /auth/desktop/quick-sessions'] = (req) => {
      if (first) {
        first = false;
        return problem(503, 'TEMPORARILY_UNAVAILABLE');
      }
      return good(req);
    };
    const h = harness(routes);
    await seedRemembered();
    expect(await h.auth.quickVerify(ACCOUNT, CHALLENGE, '123456')).toMatchObject({ ok: false, problem: { status: 503, code: 'TEMPORARILY_UNAVAILABLE' } });
    expect(await remembered.token(ACCOUNT)).toBe(DEVICE_1);
    expect(await h.auth.quickVerify(ACCOUNT, CHALLENGE, '123456')).toEqual({ ok: true, data: null });
    expect(await remembered.token(ACCOUNT)).toBe(DEVICE_2);
  });

  it('an expired challenge and a rate limit are plain problems; the remembered user stays', async () => {
    const routes = baseRoutes();
    routes['POST /auth/desktop/quick-sessions'] = () => problem(401, 'CHALLENGE_EXPIRED');
    routes['POST /auth/desktop/quick-challenges'] = () => problem(429, 'RATE_LIMITED', { retry_after_seconds: 9 });
    const h = harness(routes);
    await seedRemembered();
    expect(await h.auth.quickVerify(ACCOUNT, CHALLENGE, '123456')).toMatchObject({ ok: false, problem: { code: 'CHALLENGE_EXPIRED' } });
    expect(await h.auth.quickStart(ACCOUNT, 'he')).toMatchObject({ ok: false, problem: { code: 'RATE_LIMITED', retryAfterSeconds: 9 } });
    expect((await remembered.list()).length).toBe(1);
  });
});

describe('forget', () => {
  it('deletes locally, then revokes the device', async () => {
    const h = harness(baseRoutes());
    await seedRemembered();
    expect(await h.auth.forget(ACCOUNT)).toEqual({ ok: true, data: null });
    expect(await remembered.list()).toEqual([]);
    expect(h.net.calls[0]).toMatchObject({ key: 'POST /auth/desktop/devices/revoke', body: { device_token: DEVICE_1 } });
  });

  it('still succeeds when the revoke fails', async () => {
    const routes = baseRoutes();
    routes['POST /auth/desktop/devices/revoke'] = () => {
      throw new Error('offline');
    };
    const h = harness(routes);
    await seedRemembered();
    expect(await h.auth.forget(ACCOUNT)).toEqual({ ok: true, data: null });
    expect(await remembered.list()).toEqual([]);
  });

  it('an unknown account sends nothing', async () => {
    const h = harness(baseRoutes());
    expect(await h.auth.forget('nobody')).toEqual({ ok: true, data: null });
    expect(h.net.calls.length).toBe(0);
  });
});

describe('ending the session', () => {
  it('signOut signs out of the API and of Supabase, drops the client and reports signed_out', async () => {
    const h = harness(baseRoutes());
    await signedIn(h);
    expect(await h.auth.signOut()).toEqual({ ok: true, data: null });
    expect(h.net.calls.find((c) => c.key === 'POST /auth/signout')?.headers.get('authorization')).toBe(`Bearer ${ACCESS}`);
    expect(h.supa.state.signOutCalls).toBe(1);
    expect(h.ended).toEqual(['signed_out']);
    expect(await h.api.call('me', [])).toMatchObject({ ok: false, problem: { code: 'UNAUTHENTICATED' } });
  });

  it('signOut with nobody signed in is fine', async () => {
    const h = harness(baseRoutes());
    expect(await h.auth.signOut()).toEqual({ ok: true, data: null });
    expect(h.ended).toEqual([]);
  });

  it('a 401 SESSION_REVOKED from any API call ends the session as revoked', async () => {
    const routes = baseRoutes();
    // The quick sign-in's own profile read answers first; the revocation comes with the later call.
    let reads = 0;
    routes['GET /me'] = () => (++reads === 1 ? ok(200, me()) : problem(401, 'SESSION_REVOKED'));
    const h = harness(routes);
    await signedIn(h);
    expect(await h.api.call('me', [])).toMatchObject({ ok: false, problem: { status: 401, code: 'SESSION_REVOKED' } });
    await vi.waitFor(() => expect(h.ended).toEqual(['revoked']));
    expect(await h.api.call('me', [])).toMatchObject({ ok: false, problem: { code: 'UNAUTHENTICATED' } });
    // The server session is already gone: no sign-out request goes out for it.
    expect(h.net.count('POST /auth/signout')).toBe(0);
  });

  it('a 403 STAFF_ACCESS_OFF from any API call ends the session as access_off', async () => {
    const routes = baseRoutes();
    let reads = 0;
    routes['GET /me'] = () => (++reads === 1 ? ok(200, me()) : problem(403, 'STAFF_ACCESS_OFF'));
    const h = harness(routes);
    await signedIn(h);
    expect(await h.api.call('me', [])).toMatchObject({ ok: false, problem: { status: 403, code: 'STAFF_ACCESS_OFF' } });
    await vi.waitFor(() => expect(h.ended).toEqual(['access_off']));
    // The server session is closed too (remote teardown), so the phone push token cannot keep serving this PC.
    await vi.waitFor(() => expect(h.net.count('POST /auth/signout')).toBe(1));
    expect(await h.api.call('me', [])).toMatchObject({ ok: false, problem: { code: 'UNAUTHENTICATED' } });
    // The PC stays enrolled: only the session ends.
    expect(await remembered.token(ACCOUNT)).toBe(DEVICE_2);
  });

  it('a me read whose pilot branch entry has staff_access_off ends the session as access_off', async () => {
    const routes = baseRoutes();
    let reads = 0;
    const off = () => ({ ...me(), branches: [{ branch_id: BRANCH, admission: 'admitted', staff_roles: [], staff_access_off: true }] });
    routes['GET /me'] = () => ok(200, ++reads === 1 ? me() : off());
    const h = harness(routes);
    await signedIn(h);
    expect((await h.api.call('me', [])).ok).toBe(true);
    await vi.waitFor(() => expect(h.ended).toEqual(['access_off']));
    expect(h.auth.client()).toBeNull();
  });

  it('a sign-in whose profile read shows staff_access_off ends the session as access_off', async () => {
    const routes = baseRoutes();
    routes['GET /me'] = () => ok(200, { ...me(), branches: [{ branch_id: BRANCH, admission: 'admitted', staff_roles: [], staff_access_off: true }] });
    const h = harness(routes);
    await signedIn(h);
    await vi.waitFor(() => expect(h.ended).toEqual(['access_off']));
    expect(await remembered.token(ACCOUNT)).toBe(DEVICE_2);
  });

  it('Supabase dropping the session on its own ends it as revoked', async () => {
    const h = harness(baseRoutes());
    await signedIn(h);
    for (const handler of h.supa.state.handlers) handler('SIGNED_OUT', null);
    await vi.waitFor(() => expect(h.ended).toEqual(['revoked']));
  });

  it('quit with network down finishes within 3 seconds', async () => {
    const routes = baseRoutes();
    const h = harness(routes);
    await signedIn(h);
    vi.useFakeTimers();
    // From here the network is dead: requests never answer, and neither does Supabase.
    routes['POST /auth/signout'] = () => new Promise<Response>(() => {});
    h.supa.state.signOutHangs = true;
    let done = false;
    const pending = h.auth.signOut().then((r) => {
      done = true;
      return r;
    });
    await vi.advanceTimersByTimeAsync(2900);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(100);
    expect(done).toBe(true);
    expect(await pending).toEqual({ ok: true, data: null });
    expect(h.ended).toEqual(['signed_out']);
    expect(h.auth.client()).toBeNull();
  });

  it('idle expiry warns, then ends the session as idle', async () => {
    vi.useFakeTimers();
    const h = harness(baseRoutes(), { idleMinutes: 5 });
    await signedIn(h);
    await vi.advanceTimersByTimeAsync(4 * 60_000);
    expect(h.warnings).toEqual([60]);
    h.auth.stay();
    await vi.advanceTimersByTimeAsync(4 * 60_000);
    expect(h.ended).toEqual([]);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(h.ended).toEqual(['idle']);
    expect(h.auth.client()).toBeNull();
  });

  it('activity keeps the session alive', async () => {
    vi.useFakeTimers();
    const h = harness(baseRoutes(), { idleMinutes: 5 });
    await signedIn(h);
    for (let i = 0; i < 4; i++) {
      await vi.advanceTimersByTimeAsync(3 * 60_000);
      h.auth.touch();
    }
    expect(h.ended).toEqual([]);
    expect(h.warnings).toEqual([]);
  });

  it('a new sign-in replaces the previous session quietly', async () => {
    const h = harness(baseRoutes());
    await signedIn(h);
    await signedIn(h);
    expect(h.supa.state.created).toBe(2);
    expect(h.ended).toEqual([]);
    await vi.waitFor(() => expect(h.supa.state.signOutCalls).toBe(1));
  });

  it('every teardown signs out with scope local, never global (the phone app stays signed in)', async () => {
    const h = harness(baseRoutes());
    await signedIn(h);
    await signedIn(h);
    await vi.waitFor(() => expect(h.supa.state.signOutCalls).toBe(1));
    await h.auth.signOut();
    expect(h.supa.state.signOutCalls).toBe(2);
    expect(h.supa.state.signOutScopes).toEqual(['local', 'local']);
  });

  it('a session the server already ended is also forgotten with scope local', async () => {
    const h = harness(baseRoutes());
    await signedIn(h);
    h.supa.state.handlers.forEach((cb) => cb('SIGNED_OUT', null));
    await vi.waitFor(() => expect(h.supa.state.signOutScopes).toEqual(['local']));
  });
});

describe('phone code sign-in', () => {
  const START = 'POST /auth/sign-in/codes';
  const VERIFY = `POST /auth/sign-in/codes/${CHALLENGE}/verify`;
  const keysOf = (h: ReturnType<typeof harness>) => h.net.headers(START).map((x) => x.get('idempotency-key'));

  it('a_verified_code_remembers_the_pc_and_signs_in', async () => {
    const h = harness(baseRoutes());
    const INSTALL = await remembered.installId();
    expect(await h.auth.signInStart(PHONE, 'he')).toEqual({ ok: true, data: { challengeId: CHALLENGE, resendAfter: FUTURE_ISO, expiresAt: FUTURE_ISO } });
    const r = await h.auth.signInVerify(CHALLENGE, CODE);
    expect(r).toEqual({ ok: true, data: { accountId: ACCOUNT } });
    expect(await remembered.token(ACCOUNT)).toBe(DEVICE_1);
    expect(h.net.body(START)).toEqual({ client: 'windows', install_id: INSTALL, phone_e164: PHONE, locale: 'he' });
    expect(h.net.body(VERIFY)).toEqual({ code: CODE, install_id: INSTALL });
    expect(h.supa.state.setSessionCalls).toEqual([{ access_token: ACCESS, refresh_token: REFRESH }]);
    expect(h.net.headers(START)[0]?.get('authorization')).toBeNull();
    expect(h.auth.client()).not.toBeNull();
    expect(leaks(JSON.stringify(r))).toEqual([]);
  });

  it('a_lost_code_answer_retries_with_the_same_key', async () => {
    const routes = baseRoutes();
    const good = routes[START]!;
    let lost = true;
    routes[START] = (req) => {
      if (lost) {
        lost = false;
        throw new Error('offline');
      }
      return good(req);
    };
    const h = harness(routes);
    expect(await h.auth.signInStart(PHONE, 'he')).toEqual({ ok: false, network: true });
    expect((await h.auth.signInStart(PHONE, 'he')).ok).toBe(true);
    const [first, second] = keysOf(h);
    expect(first).toBeTruthy();
    expect(second).toBe(first);
    // A deliberate resend after a success is a new request.
    await h.auth.signInStart(PHONE, 'he');
    expect(keysOf(h)[2]).not.toBe(first);
  });

  it('a_server_error_keeps_the_key_and_another_answer_clears_it', async () => {
    const routes = baseRoutes();
    const good = routes[START]!;
    // A 429 is undecided now (F12), so the answer that decides is a refusal.
    const answers = [() => problem(503, 'TEMPORARILY_UNAVAILABLE'), () => problem(403, 'DESK_SIGN_IN_REQUIRED')];
    routes[START] = (req) => (answers.length ? answers.shift()!() : good(req));
    const h = harness(routes);
    await h.auth.signInStart(PHONE, 'he');
    await h.auth.signInStart(PHONE, 'he');
    await h.auth.signInStart(PHONE, 'he');
    const keys = keysOf(h);
    expect(keys[1]).toBe(keys[0]);
    expect(keys[2]).not.toBe(keys[1]);
  });

  it('a_key_is_never_reused_for_another_phone', async () => {
    const routes = baseRoutes();
    routes[START] = () => {
      throw new Error('offline');
    };
    const h = harness(routes);
    await h.auth.signInStart(PHONE, 'he');
    await h.auth.signInStart('+972509700002', 'he');
    const keys = keysOf(h);
    expect(keys[1]).not.toBe(keys[0]);
  });

  it('a_retry_in_another_language_gets_a_new_key', async () => {
    const routes = baseRoutes();
    routes[START] = () => {
      throw new Error('offline');
    };
    const h = harness(routes);
    await h.auth.signInStart(PHONE, 'he');
    await h.auth.signInStart(PHONE, 'en');
    await h.auth.signInStart(PHONE, 'en');
    const keys = keysOf(h);
    expect(keys[1]).not.toBe(keys[0]);
    // The same phone and language still retries the same request.
    expect(keys[2]).toBe(keys[1]);
  });

  it('a_gateway_timeout_or_throttle_keeps_the_code_request_key', async () => {
    const routes = baseRoutes();
    const answers = [() => new Response('Request Timeout', { status: 408 }), () => problem(429, 'SOMETHING_ELSE')];
    routes[START] = (req) => (answers.length ? answers.shift()!() : baseRoutes()[START]!(req));
    const h = harness(routes);
    await h.auth.signInStart(PHONE, 'he');
    await h.auth.signInStart(PHONE, 'he');
    await h.auth.signInStart(PHONE, 'he');
    const keys = keysOf(h);
    expect(keys[1]).toBe(keys[0]);
    expect(keys[2]).toBe(keys[1]);
  });

  it('the_device_token_is_kept_when_the_session_cannot_be_set', async () => {
    const h = harness(baseRoutes());
    h.supa.state.setSessionError = { code: 'bad_jwt' };
    await h.auth.signInStart(PHONE, 'he');
    const r = await h.auth.signInVerify(CHALLENGE, CODE);
    expect(r).toEqual({ ok: false, auth: 'bad_jwt' });
    expect(await remembered.token(ACCOUNT)).toBe(DEVICE_1);
    expect((await remembered.list())[0]?.displayName).toBe('••• 0001');
    expect(h.auth.client()).toBeNull();
    expect(leaks(JSON.stringify(r))).toEqual([]);
  });

  it('a_tile_is_never_named_after_the_sign_in_email_or_the_whole_number', async () => {
    const routes = baseRoutes();
    routes['GET /me'] = () => ok(200, { ...me(), verified_phone_e164: PHONE });
    routes[`GET /branches/${BRANCH}/me/card`] = () => problem(500, 'INTERNAL');
    const h = harness(routes);
    h.supa.state.sessionEmail = `${ACCOUNT}@accounts.invalid`;
    await h.auth.signInStart(PHONE, 'he');
    await h.auth.signInVerify(CHALLENGE, CODE);
    const list = await remembered.list();
    expect(list[0]?.displayName).toBe('••• 0001');
    const text = JSON.stringify(list);
    expect(['@accounts.invalid', '509700001'].filter((bad) => text.includes(bad))).toEqual([]);
  });

  it('a_tile_without_a_sign_in_phone_uses_the_verified_phone_of_me', async () => {
    const routes = baseRoutes();
    routes['GET /me'] = () => ok(200, { ...me(), verified_phone_e164: '+972509700007' });
    routes[`GET /branches/${BRANCH}/me/card`] = () => problem(500, 'INTERNAL');
    const h = harness(routes);
    // No signInStart in this run (the challenge came from an earlier one): main knows no phone for it.
    await h.auth.signInVerify(CHALLENGE, CODE);
    expect((await remembered.list())[0]?.displayName).toBe('••• 0007');
  });

  it('the_tile_is_renamed_from_the_profile_after_sign_in', async () => {
    const withName = {
      ...me(['manager']),
      branches: [{ branch_id: BRANCH, admission: 'admitted', staff_roles: ['manager'], staff_id: 's1', staff_display_name: 'Dana Manager' }],
    };
    const routes = baseRoutes();
    routes['GET /me'] = () => ok(200, withName);
    const h = harness(routes);
    await h.auth.signInStart(PHONE, 'he');
    await h.auth.signInVerify(CHALLENGE, CODE);
    expect(await remembered.list()).toMatchObject([{ accountId: ACCOUNT, displayName: 'Dana Manager' }]);
    expect(await remembered.token(ACCOUNT)).toBe(DEVICE_1);
  });

  it('a_refused_verify_remembers_nothing', async () => {
    const routes = baseRoutes();
    routes[VERIFY] = () => problem(403, 'DESK_SIGN_IN_REQUIRED');
    const onSignedIn = vi.fn();
    const h = harness(routes, { onSignedIn });
    await h.auth.signInStart(PHONE, 'he');
    expect(await h.auth.signInVerify(CHALLENGE, CODE)).toMatchObject({ ok: false, problem: { status: 403, code: 'DESK_SIGN_IN_REQUIRED' } });
    expect(await remembered.list()).toEqual([]);
    expect(h.supa.state.setSessionCalls).toEqual([]);
    expect(onSignedIn).not.toHaveBeenCalled();
  });

  it('a_wrong_code_passes_its_tries_left_through', async () => {
    const routes = baseRoutes();
    routes[VERIFY] = () => problem(400, 'INVALID_CODE', { attempts_left: 3 });
    const h = harness(routes);
    await h.auth.signInStart(PHONE, 'he');
    expect(await h.auth.signInVerify(CHALLENGE, CODE)).toMatchObject({ ok: false, problem: { code: 'INVALID_CODE', attemptsLeft: 3 } });
  });

  it('a_verified_code_signs_in_and_starts_the_poller', async () => {
    const onSignedIn = vi.fn();
    const h = harness(baseRoutes(), { onSignedIn });
    await h.auth.signInStart(PHONE, 'he');
    await h.auth.signInVerify(CHALLENGE, CODE);
    expect(onSignedIn).toHaveBeenCalledTimes(1);
  });
});

describe('desk sign-in', () => {
  const OPEN = 'POST /auth/desk-sign-in';
  const STATUS = 'POST /auth/desk-sign-in/status';
  const WITHDRAW = 'POST /auth/desk-sign-in/withdraw';
  const approved = () =>
    ok(200, {
      state: 'approved',
      session: { access_token: ACCESS, refresh_token: REFRESH, expires_in: 3600 },
      account_id: ACCOUNT,
      device: { device_token: DEVICE_1, expires_at: FUTURE_ISO },
    });

  it('a_desk_request_is_opened_for_this_install_and_branch', async () => {
    const h = harness(baseRoutes());
    const INSTALL = await remembered.installId();
    const r = await h.auth.deskOpen(PHONE);
    expect(r).toEqual({ ok: true, data: { reference: 'A1B2C3', expiresAt: FUTURE_ISO } });
    expect(h.net.body(OPEN)).toEqual({ branch_id: BRANCH, phone_e164: PHONE, install_id: INSTALL, client: 'windows' });
    expect(leaks(JSON.stringify(r))).toEqual([]);
    expect(await h.auth.deskStatus()).toEqual({ ok: true, data: { state: 'open' } });
    expect(h.net.body(STATUS)).toEqual({ pickup_token: PICKUP });
  });

  it('opening_a_second_request_withdraws_the_first', async () => {
    const h = harness(baseRoutes());
    await h.auth.deskOpen(PHONE);
    await h.auth.deskOpen(PHONE);
    expect(h.net.count(WITHDRAW)).toBe(1);
    expect(h.net.body(WITHDRAW)).toEqual({ pickup_token: PICKUP });
    // The withdraw goes out before the second open.
    expect(h.net.calls.map((c) => c.key).filter((k) => k === OPEN || k === WITHDRAW)).toEqual([OPEN, WITHDRAW, OPEN]);
  });

  it('an_approved_desk_request_signs_in_and_remembers', async () => {
    const routes = baseRoutes();
    routes[STATUS] = approved;
    const onSignedIn = vi.fn();
    const h = harness(routes, { onSignedIn });
    await h.auth.deskOpen(PHONE);
    const r = await h.auth.deskStatus();
    expect(r).toEqual({ ok: true, data: { state: 'signed_in', accountId: ACCOUNT } });
    expect(await remembered.token(ACCOUNT)).toBe(DEVICE_1);
    expect(h.supa.state.setSessionCalls).toEqual([{ access_token: ACCESS, refresh_token: REFRESH }]);
    expect(onSignedIn).toHaveBeenCalledTimes(1);
    expect(h.auth.client()).not.toBeNull();
    expect((await remembered.list())[0]?.displayName).toBe('Dana Levi');
    expect(leaks(JSON.stringify(r))).toEqual([]);
    // The ticket is spent: nothing more is polled.
    expect(await h.auth.deskStatus()).toEqual({ ok: true, data: { state: 'none' } });
    expect(h.net.count(STATUS)).toBe(1);
  });

  it('an_approved_desk_request_keeps_the_device_token_when_the_session_cannot_be_set', async () => {
    const routes = baseRoutes();
    routes[STATUS] = approved;
    const h = harness(routes);
    h.supa.state.setSessionError = { code: 'bad_jwt' };
    await h.auth.deskOpen(PHONE);
    expect(await h.auth.deskStatus()).toEqual({ ok: false, auth: 'bad_jwt' });
    expect(await remembered.token(ACCOUNT)).toBe(DEVICE_1);
    expect((await remembered.list())[0]?.displayName).toBe('••• 0001');
    expect(await h.auth.deskStatus()).toEqual({ ok: true, data: { state: 'none' } });
  });

  it('concurrent_desk_polls_claim_once', async () => {
    const routes = baseRoutes();
    routes[STATUS] = async () => {
      await new Promise((r) => setTimeout(r, 20));
      return approved();
    };
    const h = harness(routes);
    await h.auth.deskOpen(PHONE);
    const [a, b] = await Promise.all([h.auth.deskStatus(), h.auth.deskStatus()]);
    expect(h.net.count(STATUS)).toBe(1);
    expect(h.supa.state.setSessionCalls.length).toBe(1);
    expect(a).toEqual(b);
    expect(a).toEqual({ ok: true, data: { state: 'signed_in', accountId: ACCOUNT } });
  });

  it('an_approval_that_lands_after_the_request_was_withdrawn_signs_nothing_in', async () => {
    for (const end of ['withdraw', 'signOut', 'reopen'] as const) {
      const routes = baseRoutes();
      let answer!: () => void;
      routes[STATUS] = () =>
        new Promise<Response>((resolve) => {
          answer = () => resolve(approved());
        });
      const h = harness(routes);
      await h.auth.deskOpen(PHONE);
      const poll = h.auth.deskStatus();
      await vi.waitFor(() => expect(h.net.count(STATUS)).toBe(1));
      if (end === 'withdraw') await h.auth.deskWithdraw();
      if (end === 'signOut') await h.auth.signOut();
      if (end === 'reopen') await h.auth.deskOpen(PHONE);
      answer();
      const r = await poll;
      expect({ end, r }).toEqual({ end, r: { ok: true, data: { state: 'withdrawn' } } });
      expect({ end, setSession: h.supa.state.setSessionCalls.length }).toEqual({ end, setSession: 0 });
      expect({ end, token: await remembered.token(ACCOUNT) }).toEqual({ end, token: null });
      expect(h.auth.client()).toBeNull();
      // The session and the device the server minted for the late approval are revoked, not left alive.
      await vi.waitFor(() => expect(h.net.count('POST /auth/desktop/devices/revoke')).toBe(1));
      expect(h.net.body('POST /auth/desktop/devices/revoke')).toEqual({ device_token: DEVICE_1 });
      await vi.waitFor(() =>
        expect(h.net.calls.some((c) => c.key === 'POST /auth/signout' && c.headers.get('authorization') === `Bearer ${ACCESS}`)).toBe(true),
      );
      expect(leaks(JSON.stringify(r))).toEqual([]);
    }
  });

  it('a_withdraw_while_the_approval_is_being_completed_ends_that_session', async () => {
    for (const end of ['withdraw', 'signOut', 'reopen'] as const) {
      const routes = baseRoutes();
      routes[STATUS] = approved;
      let answerMe!: () => void;
      routes['GET /me'] = () =>
        new Promise<Response>((resolve) => {
          answerMe = () => resolve(ok(200, me()));
        });
      const onSignedOut = vi.fn();
      const h = harness(routes, { onSignedOut });
      await h.auth.deskOpen(PHONE);
      const poll = h.auth.deskStatus();
      // The claim has opened the session and is reading the profile to name the tile.
      await vi.waitFor(() => expect(h.net.count('GET /me')).toBe(1));
      if (end === 'withdraw') await h.auth.deskWithdraw();
      if (end === 'signOut') await h.auth.signOut();
      if (end === 'reopen') await h.auth.deskOpen(PHONE);
      answerMe();
      expect({ end, r: await poll }).toEqual({ end, r: { ok: true, data: { state: 'withdrawn' } } });
      // Nobody waits for that session: it is closed here and on the server, and whatever runs beside it stops.
      expect({ end, client: h.auth.client() }).toEqual({ end, client: null });
      expect({ end, stopped: onSignedOut.mock.calls.length > 0 }).toEqual({ end, stopped: true });
      await vi.waitFor(() =>
        expect(h.net.calls.some((c) => c.key === 'POST /auth/signout' && c.headers.get('authorization') === `Bearer ${ACCESS}`)).toBe(true),
      );
      // Only a sign-out is something the window asked for; a withdraw or a new request ends it without a notice.
      expect({ end, ended: h.ended }).toEqual({ end, ended: end === 'signOut' ? ['signed_out'] : [] });
      // The person was proved at reception: the tile stays.
      expect({ end, token: await remembered.token(ACCOUNT) }).toEqual({ end, token: DEVICE_1 });
    }
  });

  it('a_closed_desk_request_clears_the_ticket', async () => {
    for (const [answer, state] of [
      ['declined', 'declined'],
      ['withdrawn', 'withdrawn'],
      ['expired', 'expired'],
      ['claimed', 'closed'],
    ] as const) {
      const routes = baseRoutes();
      routes[STATUS] = () => ok(200, { state: answer });
      const h = harness(routes);
      await h.auth.deskOpen(PHONE);
      expect(await h.auth.deskStatus()).toEqual({ ok: true, data: { state } });
      expect(await h.auth.deskStatus()).toEqual({ ok: true, data: { state: 'none' } });
      expect(h.net.count(STATUS)).toBe(1);
    }
    // A refusal on the poll ends the ticket and reaches the caller.
    const routes = baseRoutes();
    routes[STATUS] = () => problem(403, 'STAFF_GRANT_REQUIRED');
    const h = harness(routes);
    await h.auth.deskOpen(PHONE);
    expect(await h.auth.deskStatus()).toMatchObject({ ok: false, problem: { status: 403, code: 'STAFF_GRANT_REQUIRED' } });
    expect(h.supa.state.setSessionCalls).toEqual([]);
    expect(await h.auth.deskStatus()).toEqual({ ok: true, data: { state: 'none' } });
  });

  it('a_network_failure_keeps_the_ticket', async () => {
    const routes = baseRoutes();
    const answers: (() => Response)[] = [
      () => {
        throw new Error('offline');
      },
      () => problem(503, 'TEMPORARILY_UNAVAILABLE'),
      () => problem(429, 'RATE_LIMITED', { retry_after_seconds: 5 }),
    ];
    routes[STATUS] = () => (answers.length ? answers.shift()!() : ok(200, { state: 'open' }));
    const h = harness(routes);
    await h.auth.deskOpen(PHONE);
    expect(await h.auth.deskStatus()).toEqual({ ok: false, network: true });
    expect(await h.auth.deskStatus()).toMatchObject({ ok: false, problem: { status: 503 } });
    expect(await h.auth.deskStatus()).toMatchObject({ ok: false, problem: { status: 429, code: 'RATE_LIMITED' } });
    expect(await h.auth.deskStatus()).toEqual({ ok: true, data: { state: 'open' } });
  });

  it('a_gateway_timeout_or_throttle_keeps_the_ticket', async () => {
    const cases: [string, () => Response][] = [
      ['408 from a gateway', () => new Response('Request Timeout', { status: 408 })],
      ['429 with a foreign code', () => problem(429, 'SOMETHING_ELSE')],
      ['429 without a body', () => new Response('', { status: 429 })],
    ];
    for (const [label, answer] of cases) {
      const routes = baseRoutes();
      let first = true;
      routes[STATUS] = () => {
        if (!first) return ok(200, { state: 'open' });
        first = false;
        return answer();
      };
      const h = harness(routes);
      await h.auth.deskOpen(PHONE);
      const r = await h.auth.deskStatus();
      expect({ label, failed: !r.ok }).toEqual({ label, failed: true });
      expect({ label, again: await h.auth.deskStatus() }).toEqual({ label, again: { ok: true, data: { state: 'open' } } });
      expect({ label, polls: h.net.count(STATUS) }).toEqual({ label, polls: 2 });
      expect({ label, sameToken: h.net.calls.filter((c) => c.key === STATUS).every((c) => (c.body as { pickup_token: string }).pickup_token === PICKUP) }).toEqual({ label, sameToken: true });
    }
  });

  it('with_no_ticket_the_state_is_none_and_nothing_is_sent', async () => {
    const h = harness(baseRoutes());
    expect(await h.auth.deskStatus()).toEqual({ ok: true, data: { state: 'none' } });
    expect(await h.auth.deskWithdraw()).toEqual({ ok: true, data: null });
    expect(h.net.calls.length).toBe(0);
  });

  it('withdrawing_sends_the_pickup_token_and_forgets_the_ticket', async () => {
    const h = harness(baseRoutes());
    await h.auth.deskOpen(PHONE);
    expect(await h.auth.deskWithdraw()).toEqual({ ok: true, data: null });
    expect(h.net.body(WITHDRAW)).toEqual({ pickup_token: PICKUP });
    expect(await h.auth.deskStatus()).toEqual({ ok: true, data: { state: 'none' } });
  });

  it('a_refused_open_leaves_no_ticket', async () => {
    const routes = baseRoutes();
    routes[OPEN] = () => problem(429, 'RATE_LIMITED', { retry_after_seconds: 30 });
    const h = harness(routes);
    expect(await h.auth.deskOpen(PHONE)).toMatchObject({ ok: false, problem: { code: 'RATE_LIMITED', retryAfterSeconds: 30 } });
    expect(await h.auth.deskStatus()).toEqual({ ok: true, data: { state: 'none' } });
  });

  describe('an open that is still in flight', () => {
    const FIRST_PICKUP = 'F'.repeat(43);
    /** The first open answers when `release` is called; any later open answers at once with PICKUP. */
    function heldOpen() {
      const routes = baseRoutes();
      let calls = 0;
      let release!: () => void;
      routes[OPEN] = () => {
        calls += 1;
        if (calls > 1) return ok(201, { reference: 'B2C3D4', pickup_token: PICKUP, expires_at: FUTURE_ISO });
        return new Promise<Response>((resolve) => {
          release = () => resolve(ok(201, { reference: 'A1B2C3', pickup_token: FIRST_PICKUP, expires_at: FUTURE_ISO }));
        });
      };
      return { routes, release: () => release() };
    }
    const closed = { ok: false, problem: { status: 409, code: 'DESK_REQUEST_CLOSED' } };

    it('two_overlapping_opens_leave_one_request', async () => {
      const { routes, release } = heldOpen();
      const h = harness(routes);
      const first = h.auth.deskOpen(PHONE);
      await vi.waitFor(() => expect(h.net.count(OPEN)).toBe(1));
      const second = await h.auth.deskOpen(PHONE);
      expect(second).toEqual({ ok: true, data: { reference: 'B2C3D4', expiresAt: FUTURE_ISO } });
      release();
      expect(await first).toMatchObject(closed);
      // The first request is withdrawn at once, the second one is the ticket.
      await vi.waitFor(() => expect(h.net.count(WITHDRAW)).toBe(1));
      expect(h.net.body(WITHDRAW)).toEqual({ pickup_token: FIRST_PICKUP });
      expect(await h.auth.deskStatus()).toEqual({ ok: true, data: { state: 'open' } });
      expect(h.net.body(STATUS)).toEqual({ pickup_token: PICKUP });
    });

    it('a_withdraw_during_an_open_withdraws_that_request', async () => {
      const { routes, release } = heldOpen();
      const h = harness(routes);
      const open = h.auth.deskOpen(PHONE);
      await vi.waitFor(() => expect(h.net.count(OPEN)).toBe(1));
      expect(await h.auth.deskWithdraw()).toEqual({ ok: true, data: null });
      release();
      expect(await open).toMatchObject(closed);
      await vi.waitFor(() => expect(h.net.count(WITHDRAW)).toBe(1));
      expect(h.net.body(WITHDRAW)).toEqual({ pickup_token: FIRST_PICKUP });
      expect(await h.auth.deskStatus()).toEqual({ ok: true, data: { state: 'none' } });
    });

    it('sign_out_during_an_open_withdraws_that_request', async () => {
      const { routes, release } = heldOpen();
      const h = harness(routes);
      const open = h.auth.deskOpen(PHONE);
      await vi.waitFor(() => expect(h.net.count(OPEN)).toBe(1));
      expect(await h.auth.signOut()).toEqual({ ok: true, data: null });
      release();
      expect(await open).toMatchObject(closed);
      await vi.waitFor(() => expect(h.net.count(WITHDRAW)).toBe(1));
      expect(h.net.body(WITHDRAW)).toEqual({ pickup_token: FIRST_PICKUP });
      expect(await h.auth.deskStatus()).toEqual({ ok: true, data: { state: 'none' } });
    });
  });

  it('signing_out_withdraws_an_open_ticket_within_the_cap', async () => {
    const routes = baseRoutes();
    const h = harness(routes);
    await h.auth.deskOpen(PHONE);
    vi.useFakeTimers();
    routes[WITHDRAW] = () => new Promise<Response>(() => {});
    let done = false;
    const pending = h.auth.signOut().then((r) => {
      done = true;
      return r;
    });
    await vi.advanceTimersByTimeAsync(2900);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(100);
    expect(done).toBe(true);
    expect(await pending).toEqual({ ok: true, data: null });
    expect(h.net.body(WITHDRAW)).toEqual({ pickup_token: PICKUP });
    expect(await h.auth.deskStatus()).toEqual({ ok: true, data: { state: 'none' } });
  });
});

describe('PIN sign-in, set and change', () => {
  const PIN_SESSIONS = 'POST /auth/desktop/pin-sessions';
  const SET_PIN = 'PUT /auth/desktop/pin';
  const CHANGE_PIN = 'POST /auth/desktop/pin/change';
  const QUICK_SESSIONS = 'POST /auth/desktop/quick-sessions';
  const OLD_NAME = 'Old Name';
  const seedNamed = () =>
    remembered.upsert({ accountId: ACCOUNT, displayName: OLD_NAME, photoDataUrl: null }, DEVICE_1, FUTURE_ISO);
  /** Signs in through a quick code, so set and change have a session. */
  async function signedIn(routes: Record<string, Handler>, opts: Parameters<typeof harness>[1] = {}) {
    const h = harness(routes, opts);
    await seedRemembered();
    expect(await h.auth.quickVerify(ACCOUNT, CHALLENGE, '123456')).toEqual({ ok: true, data: null });
    return h;
  }

  it('a_right_pin_rotates_the_token_and_signs_in', async () => {
    const onSignedIn = vi.fn();
    const h = harness(baseRoutes(), { onSignedIn });
    await seedNamed();
    const r = await h.auth.pinSignIn(ACCOUNT, PIN);
    expect(r).toEqual({ ok: true, data: null });
    expect(h.net.body(PIN_SESSIONS)).toEqual({ device_token: DEVICE_1, pin: PIN });
    expect(h.net.headers(PIN_SESSIONS)[0]?.get('authorization')).toBeNull();
    expect(await remembered.token(ACCOUNT)).toBe(DEVICE_2);
    expect(h.supa.state.setSessionCalls).toEqual([{ access_token: ACCESS, refresh_token: REFRESH }]);
    expect(onSignedIn).toHaveBeenCalledTimes(1);
    expect(h.auth.client()).not.toBeNull();
    // The tile is renamed from the profile and keeps the rotated token.
    expect(await remembered.list()).toMatchObject([{ accountId: ACCOUNT, displayName: 'Dana Levi' }]);
    expect(leaks(JSON.stringify(r))).toEqual([]);
  });

  it('a_rotated_pin_token_is_kept_when_the_session_cannot_be_set', async () => {
    const h = harness(baseRoutes());
    h.supa.state.setSessionError = { code: 'bad_jwt' };
    await seedNamed();
    const r = await h.auth.pinSignIn(ACCOUNT, PIN);
    expect(r).toEqual({ ok: false, auth: 'bad_jwt' });
    expect(await remembered.token(ACCOUNT)).toBe(DEVICE_2);
    expect(h.auth.client()).toBeNull();
    expect(leaks(JSON.stringify(r))).toEqual([]);
  });

  it('a_wrong_pin_reports_the_tries_left_and_keeps_the_tile', async () => {
    const routes = baseRoutes();
    routes[PIN_SESSIONS] = () => problem(401, 'PIN_INVALID', { attempts_left: 3 });
    const h = harness(routes);
    await seedNamed();
    const r = await h.auth.pinSignIn(ACCOUNT, PIN);
    expect(r).toMatchObject({ ok: false, problem: { status: 401, code: 'PIN_INVALID', attemptsLeft: 3 } });
    expect((await remembered.list()).length).toBe(1);
    expect(await remembered.token(ACCOUNT)).toBe(DEVICE_1);
    expect(h.auth.client()).toBeNull();
    expect(h.supa.state.created).toBe(0);
    expect(leaks(JSON.stringify(r))).toEqual([]);
  });

  it('an_unknown_device_drops_the_tile', async () => {
    const routes = baseRoutes();
    routes[PIN_SESSIONS] = () => problem(401, 'DESKTOP_DEVICE_UNKNOWN');
    const h = harness(routes);
    await seedNamed();
    expect(await h.auth.pinSignIn(ACCOUNT, PIN)).toMatchObject({ ok: false, problem: { status: 401, code: 'DESKTOP_DEVICE_UNKNOWN' } });
    expect(await remembered.list()).toEqual([]);
    // With no tile left nothing more is sent.
    expect(await h.auth.pinSignIn(ACCOUNT, PIN)).toMatchObject({ ok: false, problem: { code: 'DESKTOP_DEVICE_UNKNOWN' } });
    expect(h.net.count(PIN_SESSIONS)).toBe(1);
  });

  it('a_pin_unlock_refused_with_staff_access_off_ends_as_access_off_and_keeps_the_pin_and_device', async () => {
    const routes = baseRoutes();
    routes[PIN_SESSIONS] = () => problem(403, 'STAFF_ACCESS_OFF');
    const h = harness(routes);
    await seedNamed();
    expect(await h.auth.pinSignIn(ACCOUNT, PIN)).toMatchObject({ ok: false, problem: { status: 403, code: 'STAFF_ACCESS_OFF' } });
    expect(h.ended).toEqual(['access_off']);
    expect(await remembered.token(ACCOUNT)).toBe(DEVICE_1);
    expect((await remembered.list()).length).toBe(1);
  });

  it('a_forgot_pin_code_request_refused_with_staff_access_off_ends_as_access_off_and_keeps_the_pin_and_device', async () => {
    const routes = baseRoutes();
    routes['POST /auth/desktop/quick-challenges'] = () => problem(403, 'STAFF_ACCESS_OFF');
    const h = harness(routes);
    await seedNamed();
    expect(await h.auth.quickStart(ACCOUNT, 'en')).toMatchObject({ ok: false, problem: { status: 403, code: 'STAFF_ACCESS_OFF' } });
    expect(h.ended).toEqual(['access_off']);
    expect(await remembered.token(ACCOUNT)).toBe(DEVICE_1);
    expect((await remembered.list()).length).toBe(1);
  });

  it('a_forgot_pin_code_refused_with_staff_access_off_ends_as_access_off_and_keeps_the_pin_and_device', async () => {
    const routes = baseRoutes();
    routes[QUICK_SESSIONS] = () => problem(403, 'STAFF_ACCESS_OFF');
    const h = harness(routes);
    await seedNamed();
    expect(await h.auth.quickVerify(ACCOUNT, CHALLENGE, '123456')).toMatchObject({ ok: false, problem: { status: 403, code: 'STAFF_ACCESS_OFF' } });
    expect(h.ended).toEqual(['access_off']);
    expect(await remembered.token(ACCOUNT)).toBe(DEVICE_1);
    expect((await remembered.list()).length).toBe(1);
  });

  it('a_locked_pin_passes_desktop_code_required_through', async () => {
    const routes = baseRoutes();
    routes[PIN_SESSIONS] = () => problem(403, 'DESKTOP_CODE_REQUIRED');
    const h = harness(routes);
    await seedNamed();
    expect(await h.auth.pinSignIn(ACCOUNT, PIN)).toMatchObject({ ok: false, problem: { status: 403, code: 'DESKTOP_CODE_REQUIRED' } });
    expect(await remembered.token(ACCOUNT)).toBe(DEVICE_1);
    // A person who never set a PIN is passed through the same way.
    routes[PIN_SESSIONS] = () => problem(403, 'PIN_NOT_SET');
    expect(await h.auth.pinSignIn(ACCOUNT, PIN)).toMatchObject({ ok: false, problem: { status: 403, code: 'PIN_NOT_SET' } });
    expect((await remembered.list()).length).toBe(1);
  });

  it('set_and_change_need_a_session', async () => {
    const h = harness(baseRoutes());
    expect(await h.auth.setPin(PIN)).toMatchObject({ ok: false, problem: { status: 401, code: 'UNAUTHENTICATED' } });
    expect(await h.auth.changePin(PIN, NEW_PIN)).toMatchObject({ ok: false, problem: { status: 401, code: 'UNAUTHENTICATED' } });
    expect(h.net.calls).toEqual([]);
  });

  it('set_pin_sends_the_pin_with_the_session', async () => {
    const h = await signedIn(baseRoutes());
    expect(await h.auth.setPin(PIN)).toEqual({ ok: true, data: null });
    expect(h.net.body(SET_PIN)).toEqual({ pin: PIN });
    expect(h.net.headers(SET_PIN)[0]?.get('authorization')).toBeTruthy();
  });

  it('change_pin_sends_both_pins', async () => {
    const h = await signedIn(baseRoutes());
    expect(await h.auth.changePin(PIN, NEW_PIN)).toEqual({ ok: true, data: null });
    expect(h.net.body(CHANGE_PIN)).toEqual({ current_pin: PIN, pin: NEW_PIN });
    expect(h.net.headers(CHANGE_PIN)[0]?.get('authorization')).toBeTruthy();
  });

  it('a_wrong_current_pin_keeps_the_session', async () => {
    const routes = baseRoutes();
    routes[CHANGE_PIN] = () => problem(401, 'PIN_INVALID', { attempts_left: 2 });
    const h = await signedIn(routes);
    const r = await h.auth.changePin(PIN, NEW_PIN);
    expect(r).toMatchObject({ ok: false, problem: { status: 401, code: 'PIN_INVALID', attemptsLeft: 2 } });
    expect(h.ended).toEqual([]);
    expect(h.auth.client()).not.toBeNull();
    expect((await h.api.call('me', [])).ok).toBe(true);
    // A locked PIN keeps the session too.
    routes[CHANGE_PIN] = () => problem(403, 'DESKTOP_CODE_REQUIRED');
    expect(await h.auth.changePin(PIN, NEW_PIN)).toMatchObject({ ok: false, problem: { code: 'DESKTOP_CODE_REQUIRED' } });
    expect(h.ended).toEqual([]);
    expect(h.auth.client()).not.toBeNull();
  });

  it('a_quick_code_while_signed_in_replaces_the_session_without_an_ended_event', async () => {
    const onSignedIn = vi.fn();
    const h = await signedIn(baseRoutes(), { onSignedIn });
    expect(await h.auth.quickVerify(ACCOUNT, CHALLENGE, '123456')).toEqual({ ok: true, data: null });
    expect(h.supa.state.created).toBe(2);
    expect(h.ended).toEqual([]);
    expect(h.auth.client()).not.toBeNull();
    await vi.waitFor(() => expect(h.supa.state.signOutCalls).toBe(1));
    expect(h.ended).toEqual([]);
    expect(h.net.count(QUICK_SESSIONS)).toBe(2);
  });

  it('a_pin_sign_in_while_signed_in_replaces_the_session_without_an_ended_event', async () => {
    const h = await signedIn(baseRoutes());
    expect(await h.auth.pinSignIn(ACCOUNT, PIN)).toEqual({ ok: true, data: null });
    expect(h.supa.state.created).toBe(2);
    expect(h.ended).toEqual([]);
    expect(h.auth.client()).not.toBeNull();
  });

  describe('the tile after a PIN sign-in', () => {
    const PHOTO_URL = 'https://storage.test/photo.jpg';
    const STORED_PHOTO = 'data:image/png;base64,STORED';
    const seedWithPhoto = () =>
      remembered.upsert({ accountId: ACCOUNT, displayName: OLD_NAME, photoDataUrl: STORED_PHOTO }, DEVICE_1, FUTURE_ISO);
    /** A /me that knows the phone, so a degraded profile would carry a (masked) name instead of an empty one. */
    const meWithPhone = () => ok(200, { ...me(), verified_phone_e164: PHONE });

    it('a_pin_sign_in_keeps_the_tile_when_the_card_cannot_be_read', async () => {
      const failures: [string, (routes: Record<string, Handler>) => void][] = [
        ['card', (r) => void (r[`GET /branches/${BRANCH}/me/card`] = () => problem(500, 'INTERNAL'))],
        [
          'me',
          (r) =>
            void (r['GET /me'] = () => {
              throw new Error('offline');
            }),
        ],
      ];
      for (const [what, fail] of failures) {
        const routes = baseRoutes();
        routes['GET /me'] = meWithPhone;
        fail(routes);
        const h = harness(routes);
        await seedWithPhoto();
        expect(await h.auth.pinSignIn(ACCOUNT, PIN)).toEqual({ ok: true, data: null });
        expect({ what, list: await remembered.list() }).toMatchObject({
          what,
          list: [{ accountId: ACCOUNT, displayName: OLD_NAME, photoDataUrl: STORED_PHOTO }],
        });
        expect({ what, rotated: (await remembered.token(ACCOUNT)) === DEVICE_2 }).toEqual({ what, rotated: true });
      }
    });

    it('a_pin_sign_in_keeps_the_photo_when_the_photo_cannot_be_fetched', async () => {
      const routes = baseRoutes();
      routes['GET /me'] = meWithPhone;
      routes[`GET /branches/${BRANCH}/me/card`] = () => ok(200, card(PHOTO_URL));
      routes[`GET ${PHOTO_URL}`] = () => {
        throw new Error('offline');
      };
      const h = harness(routes);
      await seedWithPhoto();
      expect(await h.auth.pinSignIn(ACCOUNT, PIN)).toEqual({ ok: true, data: null });
      expect(await remembered.list()).toMatchObject([{ accountId: ACCOUNT, displayName: OLD_NAME, photoDataUrl: STORED_PHOTO }]);
      expect(await remembered.token(ACCOUNT)).toBe(DEVICE_2);
    });

    it('a_pin_sign_in_keeps_the_photo_when_the_photo_answer_is_an_error', async () => {
      const routes = baseRoutes();
      routes['GET /me'] = meWithPhone;
      routes[`GET /branches/${BRANCH}/me/card`] = () => ok(200, card(PHOTO_URL));
      routes[`GET ${PHOTO_URL}`] = () => new Response('unavailable', { status: 503 });
      const h = harness(routes);
      await seedWithPhoto();
      expect(await h.auth.pinSignIn(ACCOUNT, PIN)).toEqual({ ok: true, data: null });
      expect(await remembered.list()).toMatchObject([{ accountId: ACCOUNT, photoDataUrl: STORED_PHOTO }]);
      expect(await remembered.token(ACCOUNT)).toBe(DEVICE_2);
    });

    const branchRoute = `GET /public/branches/${BRANCH}`;

    it('the profile carries both branch names', async () => {
      const routes = baseRoutes();
      routes['GET /me'] = meWithPhone;
      routes[branchRoute] = () => ok(200, { branch: branchBody('לנדמרק', ' ') });
      const h = harness(routes);
      await seedWithPhoto();
      expect(await h.auth.pinSignIn(ACCOUNT, PIN)).toEqual({ ok: true, data: null });
      expect(await remembered.list()).toMatchObject([{ branchNameHe: 'לנדמרק', branchNameEn: null }]);
    });

    it('a failed branch read keeps the tile branch', async () => {
      await remembered.upsert(
        { accountId: ACCOUNT, displayName: OLD_NAME, photoDataUrl: STORED_PHOTO, branchNameHe: 'ישן', branchNameEn: 'Old' },
        DEVICE_1,
        FUTURE_ISO,
      );
      const routes = baseRoutes();
      routes['GET /me'] = meWithPhone;
      routes[branchRoute] = () => problem(500, 'INTERNAL');
      const h = harness(routes);
      expect(await h.auth.pinSignIn(ACCOUNT, PIN)).toEqual({ ok: true, data: null });
      expect(await remembered.list()).toMatchObject([{ displayName: 'Dana Levi', branchNameHe: 'ישן', branchNameEn: 'Old' }]);
    });

    it('a branch read that never answers holds the sign-in at most 5 seconds and keeps the tile branch', async () => {
      await remembered.upsert(
        { accountId: ACCOUNT, displayName: OLD_NAME, photoDataUrl: STORED_PHOTO, branchNameHe: 'ישן', branchNameEn: 'Old' },
        DEVICE_1,
        FUTURE_ISO,
      );
      const routes = baseRoutes();
      routes['GET /me'] = meWithPhone;
      routes[branchRoute] = () => new Promise<Response>(() => {});
      const h = harness(routes);
      vi.useFakeTimers();
      let done = false;
      const pending = h.auth.pinSignIn(ACCOUNT, PIN).then((r) => {
        done = true;
        return r;
      });
      await vi.advanceTimersByTimeAsync(4900);
      expect(done).toBe(false);
      await vi.advanceTimersByTimeAsync(200);
      expect(done).toBe(true);
      expect(await pending).toEqual({ ok: true, data: null });
      expect(await remembered.list()).toMatchObject([{ branchNameHe: 'ישן', branchNameEn: 'Old' }]);
    });

    it('no role at the branch clears the branch', async () => {
      await remembered.upsert(
        { accountId: ACCOUNT, displayName: OLD_NAME, photoDataUrl: null, branchNameHe: 'ישן', branchNameEn: 'Old' },
        DEVICE_1,
        FUTURE_ISO,
      );
      const routes = baseRoutes();
      routes['GET /me'] = () => ok(200, { ...me([]), branches: [], verified_phone_e164: PHONE });
      routes[branchRoute] = () => ok(200, { branch: branchBody('לנדמרק', 'Landmark') });
      const h = harness(routes);
      expect(await h.auth.pinSignIn(ACCOUNT, PIN)).toEqual({ ok: true, data: null });
      expect(await remembered.list()).toMatchObject([{ branchNameHe: null, branchNameEn: null }]);
    });

    it('the profile stores the staff roles in rank order and the form of address', async () => {
      const routes = baseRoutes();
      routes['GET /me'] = () => ok(200, { ...me(['trainer', 'manager']), form_of_address: 'feminine', verified_phone_e164: PHONE });
      const h = harness(routes);
      await seedWithPhoto();
      expect(await h.auth.pinSignIn(ACCOUNT, PIN)).toEqual({ ok: true, data: null });
      expect(await remembered.list()).toMatchObject([{ staffRoles: ['manager', 'trainer'], formOfAddress: 'feminine' }]);
    });

    it('no role at the branch stores no staff roles', async () => {
      await remembered.upsert(
        { accountId: ACCOUNT, displayName: OLD_NAME, photoDataUrl: null, staffRoles: ['manager'], formOfAddress: 'masculine' },
        DEVICE_1,
        FUTURE_ISO,
      );
      const routes = baseRoutes();
      routes['GET /me'] = () => ok(200, { ...me([]), branches: [], verified_phone_e164: PHONE });
      const h = harness(routes);
      expect(await h.auth.pinSignIn(ACCOUNT, PIN)).toEqual({ ok: true, data: null });
      expect(await remembered.list()).toMatchObject([{ staffRoles: [] }]);
    });

    it('a PIN refresh from an incomplete profile keeps the staff roles and the form', async () => {
      await remembered.upsert(
        { accountId: ACCOUNT, displayName: OLD_NAME, photoDataUrl: STORED_PHOTO, staffRoles: ['manager'], formOfAddress: 'feminine' },
        DEVICE_1,
        FUTURE_ISO,
      );
      const routes = baseRoutes();
      routes['GET /me'] = () => problem(500, 'INTERNAL');
      const h = harness(routes);
      expect(await h.auth.pinSignIn(ACCOUNT, PIN)).toEqual({ ok: true, data: null });
      expect(await remembered.list()).toMatchObject([{ staffRoles: ['manager'], formOfAddress: 'feminine' }]);
    });

    it('a PIN sign-in whose photo download fails keeps the name and photo but takes the new branch and roles', async () => {
      await remembered.upsert(
        { accountId: ACCOUNT, displayName: OLD_NAME, photoDataUrl: STORED_PHOTO, branchNameHe: 'ישן', branchNameEn: 'Old', staffRoles: ['manager'], formOfAddress: 'masculine' },
        DEVICE_1,
        FUTURE_ISO,
      );
      const routes = baseRoutes();
      routes['GET /me'] = () => ok(200, { ...me(['trainer']), form_of_address: 'feminine', verified_phone_e164: PHONE });
      routes[`GET /branches/${BRANCH}/me/card`] = () => ok(200, card(PHOTO_URL));
      routes[`GET ${PHOTO_URL}`] = () => new Response('unavailable', { status: 503 });
      routes[branchRoute] = () => ok(200, { branch: branchBody('חדש', 'New') });
      const h = harness(routes);
      expect(await h.auth.pinSignIn(ACCOUNT, PIN)).toEqual({ ok: true, data: null });
      expect(await remembered.list()).toMatchObject([
        { displayName: OLD_NAME, photoDataUrl: STORED_PHOTO, branchNameHe: 'חדש', branchNameEn: 'New', staffRoles: ['trainer'], formOfAddress: 'feminine' },
      ]);
    });

    it('a PIN sign-in whose /me read fails leaves the tile as it was', async () => {
      await remembered.upsert(
        { accountId: ACCOUNT, displayName: OLD_NAME, photoDataUrl: STORED_PHOTO, branchNameHe: 'ישן', branchNameEn: 'Old', staffRoles: ['manager'], formOfAddress: 'masculine' },
        DEVICE_1,
        FUTURE_ISO,
      );
      const routes = baseRoutes();
      routes['GET /me'] = () => problem(500, 'INTERNAL');
      routes[branchRoute] = () => ok(200, { branch: branchBody('חדש', 'New') });
      const h = harness(routes);
      expect(await h.auth.pinSignIn(ACCOUNT, PIN)).toEqual({ ok: true, data: null });
      expect(await remembered.list()).toMatchObject([
        { displayName: OLD_NAME, photoDataUrl: STORED_PHOTO, branchNameHe: 'ישן', branchNameEn: 'Old', staffRoles: ['manager'], formOfAddress: 'masculine' },
      ]);
    });

    it('a_pin_sign_in_refreshes_the_tile_from_a_full_profile', async () => {
      const routes = baseRoutes();
      routes['GET /me'] = meWithPhone;
      routes[`GET /branches/${BRANCH}/me/card`] = () => ok(200, card(PHOTO_URL));
      routes[`GET ${PHOTO_URL}`] = () => new Response(new Uint8Array([1, 2, 3]), { status: 200 });
      const h = harness(routes);
      await seedWithPhoto();
      expect(await h.auth.pinSignIn(ACCOUNT, PIN)).toEqual({ ok: true, data: null });
      const [tile] = await remembered.list();
      expect(tile).toMatchObject({ accountId: ACCOUNT, displayName: 'Dana Levi', photoDataUrl: 'data:image/jpeg;base64,PHOTO' });
      // The bookkeeping flag of a profile read never reaches the stored record.
      expect(Object.keys(tile ?? {}).sort()).toEqual(['accountId', 'branchNameEn', 'branchNameHe', 'displayName', 'formOfAddress', 'lastBranchId', 'lastUsedAt', 'photoDataUrl', 'staffRoles']);
      expect(await remembered.token(ACCOUNT)).toBe(DEVICE_2);
    });
  });
});

describe('secrets', () => {
  it('no_flow_puts_a_secret_in_a_result_an_event_or_a_log', async () => {
    const VERIFY = `POST /auth/sign-in/codes/${CHALLENGE}/verify`;
    const STATUS = 'POST /auth/desk-sign-in/status';
    const PIN_SESSIONS = 'POST /auth/desktop/pin-sessions';
    const CHANGE_PIN = 'POST /auth/desktop/pin/change';
    const approved = () =>
      ok(200, {
        state: 'approved',
        session: { access_token: ACCESS, refresh_token: REFRESH, expires_in: 3600 },
        account_id: ACCOUNT,
        device: { device_token: DEVICE_1, expires_at: FUTURE_ISO },
      });
    const routes = baseRoutes();
    routes['GET https://storage.test/photo.jpg'] = () => new Response(new Uint8Array([1]), { status: 200 });
    routes[`GET /branches/${BRANCH}/me/card`] = () => ok(200, card('https://storage.test/photo.jpg'));
    const h = harness(routes);
    const logs: string[] = [];
    for (const method of ['log', 'info', 'warn', 'error', 'debug'] as const) {
      vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
        logs.push(inspect(args, { depth: 6 }));
      });
    }
    const seen: unknown[] = [];
    const record = async <T>(p: Promise<T>): Promise<T> => {
      const r = await p;
      seen.push(r);
      return r;
    };
    const reseed = async () => {
      await remembered.remove(ACCOUNT);
      await seedRemembered();
    };
    try {
      // Phone code: start, verify ok, verify refused.
      await record(h.auth.signInStart(PHONE, 'he'));
      await record(h.auth.signInVerify(CHALLENGE, CODE));
      routes[VERIFY] = () => problem(400, 'INVALID_CODE', { attempts_left: 3 });
      await record(h.auth.signInStart(PHONE, 'he'));
      await record(h.auth.signInVerify(CHALLENGE, CODE));
      routes[VERIFY] = () => problem(403, 'DESK_SIGN_IN_REQUIRED');
      await record(h.auth.signInVerify(CHALLENGE, CODE));
      // Reception: approved, claimed, network failure.
      await record(h.auth.deskOpen(PHONE));
      routes[STATUS] = approved;
      await record(h.auth.deskStatus());
      routes[STATUS] = () => ok(200, { state: 'claimed' });
      await record(h.auth.deskOpen(PHONE));
      await record(h.auth.deskStatus());
      routes[STATUS] = () => {
        throw new Error('offline');
      };
      await record(h.auth.deskOpen(PHONE));
      await record(h.auth.deskStatus());
      await record(h.auth.deskWithdraw());
      // PIN sign-in: ok, wrong, unknown device, a session that cannot be set.
      await reseed();
      await record(h.auth.pinSignIn(ACCOUNT, PIN));
      routes[PIN_SESSIONS] = () => problem(401, 'PIN_INVALID', { attempts_left: 3 });
      await record(h.auth.pinSignIn(ACCOUNT, PIN));
      routes[PIN_SESSIONS] = () => problem(401, 'DESKTOP_DEVICE_UNKNOWN');
      await record(h.auth.pinSignIn(ACCOUNT, PIN));
      routes[PIN_SESSIONS] = baseRoutes()[PIN_SESSIONS]!;
      await reseed();
      h.supa.state.setSessionError = { code: 'bad_jwt' };
      await record(h.auth.pinSignIn(ACCOUNT, PIN));
      h.supa.state.setSessionError = null;
      // Quick code, then set and change the PIN.
      await reseed();
      await record(h.auth.quickStart(ACCOUNT, 'he'));
      await record(h.auth.quickVerify(ACCOUNT, CHALLENGE, CODE));
      await record(h.auth.setPin(PIN));
      routes[CHANGE_PIN] = () => problem(401, 'PIN_INVALID', { attempts_left: 2 });
      await record(h.auth.changePin(PIN, NEW_PIN));
      routes[CHANGE_PIN] = () => problem(403, 'DESKTOP_CODE_REQUIRED');
      await record(h.auth.changePin(PIN, NEW_PIN));
      await record(h.auth.remembered());
      await record(h.api.call('me', []));
      await record(h.api.call('myCard', [BRANCH, 'trainer']));
      // Ending: forget and sign out.
      await record(h.auth.forget(ACCOUNT));
      await record(h.auth.signOut());
      // A revoked session ends with an event.
      await reseed();
      await record(h.auth.pinSignIn(ACCOUNT, PIN));
      routes['GET /me'] = () => problem(401, 'SESSION_REVOKED');
      await record(h.api.call('me', []));
      await vi.waitFor(() => expect(h.ended).toContain('revoked'));
      await h.auth.signOut();
    } finally {
      vi.restoreAllMocks();
    }

    const text = inspect([seen, h.ended, h.warnings, logs], { depth: 12, maxStringLength: null, maxArrayLength: null, breakLength: Infinity });
    expect(SECRETS.filter((s) => text.includes(s.value)).map((s) => s.label)).toEqual([]);
    expect(text).not.toMatch(/access_token|refresh_token|device_token|pickup_token/);
    expect(seen.length).toBeGreaterThan(25);
  });
});

describe('BRANCH_SIGNED_OUT (S03)', () => {
  const PIN_SESSIONS = 'POST /auth/desktop/pin-sessions';
  const QUICK_SESSIONS = 'POST /auth/desktop/quick-sessions';
  const DEVICE_REVOKE = 'POST /auth/desktop/devices/revoke';
  const signedOutMe = () => ({
    ...me(),
    branches: [{ branch_id: BRANCH, admission: 'admitted', staff_roles: ['trainer'], signed_out: true }],
  });
  const seedNamed = () => remembered.upsert({ accountId: ACCOUNT, displayName: 'Dana Levi', photoDataUrl: null }, DEVICE_1, FUTURE_ISO);

  /** The server's state: a manager signed this person out of the branch, so /me says so until a code is proved on this PC. */
  function signedOutRoutes() {
    const state = { signedOut: true };
    const routes = baseRoutes();
    routes['GET /me'] = () => ok(200, state.signedOut ? signedOutMe() : me());
    return { routes, state };
  }

  it('signed_out at the branch after a PIN sign-in: the session ends with the BRANCH_SIGNED_OUT text, the device and the remembered entry stay', async () => {
    const { routes } = signedOutRoutes();
    const h = harness(routes);
    await seedNamed();
    expect(await h.auth.pinSignIn(ACCOUNT, PIN)).toMatchObject({ ok: false, problem: { status: 403, code: 'BRANCH_SIGNED_OUT' } });
    expect(h.ended).toEqual(['branch_signed_out']);
    expect(h.auth.client()).toBeNull();
    // The rotated device token and the tile stay; no device revoke goes out.
    expect(await remembered.token(ACCOUNT)).toBe(DEVICE_2);
    expect((await remembered.list()).length).toBe(1);
    expect(h.net.count(DEVICE_REVOKE)).toBe(0);
  });

  it('a later BRANCH_SIGNED_OUT answer from any API call ends the session the same way', async () => {
    const routes = baseRoutes();
    let reads = 0;
    routes['GET /me'] = () => (++reads === 1 ? ok(200, me()) : problem(403, 'BRANCH_SIGNED_OUT'));
    const h = harness(routes);
    await seedNamed();
    expect(await h.auth.pinSignIn(ACCOUNT, PIN)).toEqual({ ok: true, data: null });
    expect(await h.api.call('me', [])).toMatchObject({ ok: false, problem: { status: 403, code: 'BRANCH_SIGNED_OUT' } });
    await vi.waitFor(() => expect(h.ended).toEqual(['branch_signed_out']));
    expect(h.auth.client()).toBeNull();
    expect(await remembered.token(ACCOUNT)).toBe(DEVICE_2);
    expect(h.net.count(DEVICE_REVOKE)).toBe(0);
    // The person's next PIN is not tried.
    expect(await h.auth.pinSignIn(ACCOUNT, PIN)).toMatchObject({ ok: false, problem: { code: 'BRANCH_SIGNED_OUT' } });
    expect(h.net.count(PIN_SESSIONS)).toBe(1);
  });

  it('the next sign-in of that person asks for a WhatsApp code', async () => {
    const { routes } = signedOutRoutes();
    const h = harness(routes);
    await seedNamed();
    await h.auth.pinSignIn(ACCOUNT, PIN);
    // The PIN is not sent to the server again; the code step is open as it is today.
    expect(await h.auth.pinSignIn(ACCOUNT, PIN)).toMatchObject({ ok: false, problem: { status: 403, code: 'BRANCH_SIGNED_OUT' } });
    expect(h.net.count(PIN_SESSIONS)).toBe(1);
    expect(await h.auth.quickStart(ACCOUNT, 'he')).toMatchObject({ ok: true, data: { challengeId: CHALLENGE } });
    expect(h.net.count('POST /auth/desktop/quick-challenges')).toBe(1);
  });

  it('after the code, establish succeeds', async () => {
    const { routes, state } = signedOutRoutes();
    const h = harness(routes);
    await seedNamed();
    await h.auth.pinSignIn(ACCOUNT, PIN);
    // The code is proved on this PC: the server no longer reports the sign-out, and the session stays open.
    state.signedOut = false;
    expect(await h.auth.quickVerify(ACCOUNT, CHALLENGE, '123456')).toEqual({ ok: true, data: null });
    expect(h.auth.client()).not.toBeNull();
    expect(h.ended).toEqual(['branch_signed_out']);
    // The PIN works again.
    await h.auth.signOut();
    expect(await h.auth.pinSignIn(ACCOUNT, PIN)).toEqual({ ok: true, data: null });
    expect(h.net.count(PIN_SESSIONS)).toBe(2);
    expect(h.auth.client()).not.toBeNull();
    expect(h.ended).toEqual(['branch_signed_out', 'signed_out']);
  });

  it('a code through the phone number step also frees the PIN', async () => {
    const { routes, state } = signedOutRoutes();
    const h = harness(routes);
    await seedNamed();
    await h.auth.pinSignIn(ACCOUNT, PIN);
    state.signedOut = false;
    expect((await h.auth.signInStart(PHONE, 'he')).ok).toBe(true);
    expect(await h.auth.signInVerify(CHALLENGE, '123456')).toMatchObject({ ok: true });
    await h.auth.signOut();
    expect(await h.auth.pinSignIn(ACCOUNT, PIN)).toEqual({ ok: true, data: null });
  });

  it('SESSION_REVOKED still ends as before', async () => {
    const routes = baseRoutes();
    let reads = 0;
    routes['GET /me'] = () => (++reads === 1 ? ok(200, me()) : problem(401, 'SESSION_REVOKED'));
    const h = harness(routes);
    await seedNamed();
    expect(await h.auth.pinSignIn(ACCOUNT, PIN)).toEqual({ ok: true, data: null });
    expect(await h.api.call('me', [])).toMatchObject({ ok: false, problem: { status: 401, code: 'SESSION_REVOKED' } });
    await vi.waitFor(() => expect(h.ended).toEqual(['revoked']));
    expect(h.net.count('POST /auth/signout')).toBe(0);
    // Not a sign-out of the branch: the PIN is tried at the server as usual.
    routes['GET /me'] = () => ok(200, me());
    expect(await h.auth.pinSignIn(ACCOUNT, PIN)).toEqual({ ok: true, data: null });
    expect(h.net.count(PIN_SESSIONS)).toBe(2);
  });

  it('an answer still in flight from the old session does not end the new one', async () => {
    const routes = baseRoutes();
    let reads = 0;
    let release: (r: Response) => void = () => {};
    const stalled = new Promise<Response>((resolve) => {
      release = resolve;
    });
    // Read 1 is the first sign-in's profile, read 2 is the call left in flight, the rest answer normally.
    routes['GET /me'] = () => (++reads === 2 ? stalled : ok(200, me()));
    const h = harness(routes);
    await seedNamed();
    expect(await h.auth.quickVerify(ACCOUNT, CHALLENGE, '123456')).toEqual({ ok: true, data: null });
    const late = h.api.call('me', []);
    await vi.waitFor(() => expect(reads).toBe(2));
    // A new code replaces the session while that call is out; then the old answer arrives.
    expect(await h.auth.quickVerify(ACCOUNT, CHALLENGE, '123456')).toEqual({ ok: true, data: null });
    release(problem(403, 'BRANCH_SIGNED_OUT'));
    await late;
    await new Promise((r) => setTimeout(r, 20));
    expect(h.ended).toEqual([]);
    expect(h.auth.client()).not.toBeNull();
    // And it left no mark: the PIN is still tried at the server.
    await h.auth.signOut();
    expect(await h.auth.pinSignIn(ACCOUNT, PIN)).toEqual({ ok: true, data: null });
  });

  it('a stale refusal that lands between the code answer and the new session leaves no mark', async () => {
    const routes = baseRoutes();
    let reads = 0;
    let release: (r: Response) => void = () => {};
    const stalled = new Promise<Response>((resolve) => {
      release = resolve;
    });
    routes['GET /me'] = () => (++reads === 2 ? stalled : ok(200, me()));
    // The session step of the new code answers only when the test lets it, so the old answer can arrive first.
    let answerSession: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      answerSession = resolve;
    });
    const sessionStep = routes[QUICK_SESSIONS]!;
    routes[QUICK_SESSIONS] = async (req) => {
      if (reads >= 2) await gate;
      return sessionStep(req);
    };
    const h = harness(routes);
    await seedNamed();
    expect(await h.auth.quickVerify(ACCOUNT, CHALLENGE, '123456')).toEqual({ ok: true, data: null });
    const late = h.api.call('me', []);
    await vi.waitFor(() => expect(reads).toBe(2));
    const second = h.auth.quickVerify(ACCOUNT, CHALLENGE, '123456');
    await vi.waitFor(() => expect(h.net.count(QUICK_SESSIONS)).toBe(2));
    release(problem(403, 'BRANCH_SIGNED_OUT')); // the old session ends here, before the code answer is used
    await late;
    answerSession();
    expect(await second).toEqual({ ok: true, data: null });
    // The code was proved after that refusal, so the mark it left is gone and the new session stays.
    expect(h.auth.client()).not.toBeNull();
    await h.auth.signOut();
    expect(await h.auth.pinSignIn(ACCOUNT, PIN)).toEqual({ ok: true, data: null });
  });
});

describe("the session's chosen branch", () => {
  const BRANCH_B = '00000000-0000-4000-8000-000000000002';
  const PIN_SESSIONS = 'POST /auth/desktop/pin-sessions';
  type Entry = Record<string, unknown>;
  const usable = (id: string, role: string): Entry => ({ branch_id: id, admission: 'admitted', staff_roles: [role] });
  const signedOutAt = (id: string, role: string): Entry => ({ ...usable(id, role), signed_out: true });
  const accessOff = (id: string): Entry => ({ branch_id: id, admission: 'admitted', staff_roles: [], staff_access_off: true });
  const meOf = (a: Entry, b: Entry) => ({ ...me(), branches: [a, b] });
  const both = () => meOf(usable(BRANCH, 'trainer'), usable(BRANCH_B, 'manager'));

  /** A /me whose answer the test changes, and a way to make the next read a refusal. */
  function twoBranches() {
    const state = { me: both() as unknown, deny: null as string | null };
    const routes = baseRoutes();
    routes['GET /me'] = () => {
      if (state.deny !== null) {
        const code = state.deny;
        state.deny = null;
        return problem(403, code);
      }
      return ok(200, state.me);
    };
    routes[`GET /public/branches/${BRANCH}`] = () => ok(200, { branch: { ...branchBody('א', 'A'), branch_id: BRANCH } });
    routes[`GET /public/branches/${BRANCH_B}`] = () => ok(200, { branch: { ...branchBody('ב', 'B'), branch_id: BRANCH_B } });
    return { routes, state };
  }
  const tile = async () => (await remembered.list())[0];

  /** Signs in by quick code, chooses `first`, then ends the session with a BRANCH_SIGNED_OUT that leaves no usable branch. */
  async function endedAt(first: string) {
    const t = twoBranches();
    const h = harness(t.routes);
    await signedIn(h);
    expect(await h.auth.chooseBranch(first)).toEqual({ ok: true, data: null });
    t.state.me = meOf(signedOutAt(BRANCH, 'trainer'), signedOutAt(BRANCH_B, 'manager'));
    t.state.deny = 'BRANCH_SIGNED_OUT';
    await h.api.call('me', []);
    await vi.waitFor(() => expect(h.ended).toEqual(['branch_signed_out']));
    // The server forgets the sign-out once a code is proved: from here /me lists both branches as usable again.
    t.state.me = both();
    return { ...t, h };
  }

  it("chooseBranch sets the session branch and writes lastBranchId and that branch's names and roles to the tile", async () => {
    const t = twoBranches();
    const chosen: string[] = [];
    const h = harness(t.routes, { onBranchChosen: (b) => chosen.push(b) });
    await signedIn(h);
    expect(h.auth.branch()).toBeNull();
    expect(await h.auth.chooseBranch(BRANCH_B)).toEqual({ ok: true, data: null });
    expect(h.auth.branch()).toBe(BRANCH_B);
    expect(chosen).toEqual([BRANCH_B]);
    expect(await tile()).toMatchObject({ lastBranchId: BRANCH_B, branchNameHe: 'ב', branchNameEn: 'B', staffRoles: ['manager'] });
    expect(await remembered.token(ACCOUNT)).toBe(DEVICE_2);
    expect(h.ended).toEqual([]);
    expect(h.branchEnded).toEqual([]);
  });

  it('chooseBranch refuses a signed-out branch with BRANCH_SIGNED_OUT and keeps the session', async () => {
    const t = twoBranches();
    const chosen: string[] = [];
    const h = harness(t.routes, { onBranchChosen: (b) => chosen.push(b) });
    await signedIn(h);
    t.state.me = meOf(usable(BRANCH, 'trainer'), signedOutAt(BRANCH_B, 'manager'));
    expect(await h.auth.chooseBranch(BRANCH_B)).toMatchObject({ ok: false, problem: { status: 403, code: 'BRANCH_SIGNED_OUT' } });
    expect(h.auth.client()).not.toBeNull();
    expect(h.auth.branch()).toBeNull();
    expect(h.ended).toEqual([]);
    expect(chosen).toEqual([]);
    expect((await tile())?.lastBranchId).toBeNull();
    // The usable branch is still open to it.
    expect(await h.auth.chooseBranch(BRANCH)).toEqual({ ok: true, data: null });
  });

  it('chooseBranch refuses an access-off branch and an unlisted one, and keeps the session and the branch in use', async () => {
    const t = twoBranches();
    const h = harness(t.routes);
    await signedIn(h);
    expect(await h.auth.chooseBranch(BRANCH)).toEqual({ ok: true, data: null });
    t.state.me = meOf(usable(BRANCH, 'trainer'), accessOff(BRANCH_B));
    expect(await h.auth.chooseBranch(BRANCH_B)).toMatchObject({ ok: false, problem: { status: 403, code: 'STAFF_ACCESS_OFF' } });
    expect(await h.auth.chooseBranch('00000000-0000-4000-8000-0000000000ff')).toMatchObject({
      ok: false,
      problem: { status: 403, code: 'STAFF_GRANT_REQUIRED' },
    });
    // A member-only listing is not a staff branch on Windows.
    t.state.me = meOf(usable(BRANCH, 'trainer'), { branch_id: BRANCH_B, admission: 'admitted', staff_roles: [] });
    expect(await h.auth.chooseBranch(BRANCH_B)).toMatchObject({ ok: false, problem: { status: 403, code: 'STAFF_GRANT_REQUIRED' } });
    expect(h.auth.branch()).toBe(BRANCH);
    expect(h.auth.client()).not.toBeNull();
    expect(h.ended).toEqual([]);
  });

  it('chooseBranch with nobody signed in is UNAUTHENTICATED', async () => {
    const h = harness(twoBranches().routes);
    expect(await h.auth.chooseBranch(BRANCH)).toMatchObject({ ok: false, problem: { status: 401, code: 'UNAUTHENTICATED' } });
  });

  it('a new sign-in starts with no branch chosen', async () => {
    const t = twoBranches();
    const h = harness(t.routes);
    await signedIn(h);
    await h.auth.chooseBranch(BRANCH_B);
    expect(await h.auth.quickVerify(ACCOUNT, CHALLENGE, '123456')).toEqual({ ok: true, data: null });
    expect(h.auth.branch()).toBeNull();
  });

  it('STAFF_ACCESS_OFF with another usable staff branch emits branchEnded and keeps the session', async () => {
    const t = twoBranches();
    const left: number[] = [];
    const h = harness(t.routes, { onBranchLeft: () => left.push(1) });
    await signedIn(h);
    expect(await h.auth.chooseBranch(BRANCH)).toEqual({ ok: true, data: null });
    t.state.me = meOf(accessOff(BRANCH), usable(BRANCH_B, 'manager'));
    t.state.deny = 'STAFF_ACCESS_OFF';
    expect(await h.api.call('me', [])).toMatchObject({ ok: false, problem: { status: 403, code: 'STAFF_ACCESS_OFF' } });
    await vi.waitFor(() => expect(h.branchEnded).toEqual(['access_off']));
    expect(h.ended).toEqual([]);
    expect(h.auth.client()).not.toBeNull();
    expect(h.auth.branch()).toBeNull();
    expect(left).toEqual([1]);
    // The session is the same one: nothing was signed out on the server.
    expect(h.net.count('POST /auth/signout')).toBe(0);
    // And the other branch can be chosen on it.
    expect(await h.auth.chooseBranch(BRANCH_B)).toEqual({ ok: true, data: null });
    expect(h.auth.branch()).toBe(BRANCH_B);
  });

  it('a me read that shows the branch in use signed out, with another usable staff branch, emits branchEnded and keeps the session', async () => {
    const t = twoBranches();
    const h = harness(t.routes);
    await signedIn(h);
    await h.auth.chooseBranch(BRANCH);
    t.state.me = meOf(signedOutAt(BRANCH, 'trainer'), usable(BRANCH_B, 'manager'));
    expect((await h.api.call('me', [])).ok).toBe(true);
    await vi.waitFor(() => expect(h.branchEnded).toEqual(['branch_signed_out']));
    expect(h.ended).toEqual([]);
    expect(h.auth.branch()).toBeNull();
    expect(h.auth.client()).not.toBeNull();
  });

  it('BRANCH_SIGNED_OUT at the last usable branch ends the session and marks that branch only', async () => {
    const { h } = await endedAt(BRANCH_B);
    expect(h.branchEnded).toEqual([]);
    expect(h.auth.client()).toBeNull();
    expect(await remembered.token(ACCOUNT)).toBe(DEVICE_2);
    // The tile's last branch is B: its PIN is not sent.
    expect(await h.auth.pinSignIn(ACCOUNT, PIN)).toMatchObject({ ok: false, problem: { status: 403, code: 'BRANCH_SIGNED_OUT' } });
    expect(h.net.count(PIN_SESSIONS)).toBe(0);
    // Branch A carries no mark.
    await remembered.setBranch(ACCOUNT, { lastBranchId: BRANCH });
    expect(await h.auth.pinSignIn(ACCOUNT, PIN)).toEqual({ ok: true, data: null });
    expect(h.net.count(PIN_SESSIONS)).toBe(1);
  });

  it('an access-off read that leaves no usable branch ends the session as today', async () => {
    const t = twoBranches();
    const h = harness(t.routes);
    await signedIn(h);
    await h.auth.chooseBranch(BRANCH);
    t.state.me = meOf(accessOff(BRANCH), accessOff(BRANCH_B));
    expect((await h.api.call('me', [])).ok).toBe(true);
    await vi.waitFor(() => expect(h.ended).toEqual(['access_off']));
    expect(h.branchEnded).toEqual([]);
    expect(h.auth.client()).toBeNull();
  });

  it('a refused re-read during the check ends the session as today', async () => {
    const t = twoBranches();
    const h = harness(t.routes);
    await signedIn(h);
    await h.auth.chooseBranch(BRANCH);
    // Both the call and the re-read are refused.
    t.routes['GET /me'] = () => problem(403, 'STAFF_ACCESS_OFF');
    await h.api.call('me', []);
    await vi.waitFor(() => expect(h.ended).toEqual(['access_off']));
    expect(h.branchEnded).toEqual([]);
  });

  it('a late BRANCH_SIGNED_OUT about the branch left before keeps the chosen branch', async () => {
    const t = twoBranches();
    const left: number[] = [];
    const h = harness(t.routes, { onBranchLeft: () => left.push(1) });
    await signedIn(h);
    await h.auth.chooseBranch(BRANCH);
    await h.auth.chooseBranch(BRANCH_B);
    // A request made for A answers late; /me now says A is signed out and B is fine.
    t.state.me = meOf(signedOutAt(BRANCH, 'trainer'), usable(BRANCH_B, 'manager'));
    t.state.deny = 'BRANCH_SIGNED_OUT';
    expect(await h.api.call('me', [])).toMatchObject({ ok: false, problem: { code: 'BRANCH_SIGNED_OUT' } });
    await new Promise((r) => setTimeout(r, 30));
    expect(h.auth.branch()).toBe(BRANCH_B);
    expect(h.ended).toEqual([]);
    expect(h.branchEnded).toEqual([]);
    expect(left).toEqual([]);
    expect(h.auth.client()).not.toBeNull();
    // The same for a late access-off answer.
    t.state.me = meOf(accessOff(BRANCH), usable(BRANCH_B, 'manager'));
    t.state.deny = 'STAFF_ACCESS_OFF';
    await h.api.call('me', []);
    await new Promise((r) => setTimeout(r, 30));
    expect(h.auth.branch()).toBe(BRANCH_B);
    expect(h.ended).toEqual([]);
    expect(h.branchEnded).toEqual([]);
  });

  it("a mark for branch A does not stop the PIN when the tile's last branch is B", async () => {
    const { h } = await endedAt(BRANCH);
    await remembered.setBranch(ACCOUNT, { lastBranchId: BRANCH_B });
    expect(await h.auth.pinSignIn(ACCOUNT, PIN)).toEqual({ ok: true, data: null });
    expect(h.net.count(PIN_SESSIONS)).toBe(1);
    expect(h.auth.client()).not.toBeNull();
  });

  it("a mark for the tile's last branch stops the PIN with BRANCH_SIGNED_OUT", async () => {
    const { h } = await endedAt(BRANCH);
    expect((await tile())?.lastBranchId).toBe(BRANCH);
    expect(await h.auth.pinSignIn(ACCOUNT, PIN)).toMatchObject({ ok: false, problem: { status: 403, code: 'BRANCH_SIGNED_OUT' } });
    expect(h.net.count(PIN_SESSIONS)).toBe(0);
  });

  it('a PIN sign-in keeps the marks; a code or quick-code sign-in clears the account\'s marks', async () => {
    for (const how of ['quick', 'code'] as const) {
      const { h } = await endedAt(BRANCH_B);
      // The PIN gets in on branch A and leaves B's mark alone.
      await remembered.setBranch(ACCOUNT, { lastBranchId: BRANCH });
      expect(await h.auth.pinSignIn(ACCOUNT, PIN)).toEqual({ ok: true, data: null });
      await h.auth.signOut();
      await remembered.setBranch(ACCOUNT, { lastBranchId: BRANCH_B });
      const pins = h.net.count(PIN_SESSIONS);
      expect(await h.auth.pinSignIn(ACCOUNT, PIN)).toMatchObject({ ok: false, problem: { code: 'BRANCH_SIGNED_OUT' } });
      expect(h.net.count(PIN_SESSIONS)).toBe(pins);
      // A proved code clears it.
      if (how === 'quick') expect(await h.auth.quickVerify(ACCOUNT, CHALLENGE, '123456')).toEqual({ ok: true, data: null });
      else {
        expect((await h.auth.signInStart(PHONE, 'he')).ok).toBe(true);
        expect(await h.auth.signInVerify(CHALLENGE, '123456')).toMatchObject({ ok: true });
      }
      await h.auth.signOut();
      expect(await h.auth.pinSignIn(ACCOUNT, PIN)).toEqual({ ok: true, data: null });
      expect(h.net.count(PIN_SESSIONS)).toBe(pins + 1);
      await h.auth.signOut();
    }
  });

  it('the tile after a PIN sign-in names the last-used branch', async () => {
    const t = twoBranches();
    const h = harness(t.routes);
    await seedRemembered();
    await remembered.setBranch(ACCOUNT, { lastBranchId: BRANCH_B });
    expect(await h.auth.pinSignIn(ACCOUNT, PIN)).toEqual({ ok: true, data: null });
    expect(await tile()).toMatchObject({ lastBranchId: BRANCH_B, branchNameHe: 'ב', branchNameEn: 'B', staffRoles: ['manager'] });
    // Nothing is chosen yet: the PIN sign-in only names the tile.
    expect(h.auth.branch()).toBeNull();
  });

  it("a one-branch person keeps today's outcome with no branch chosen", async () => {
    // Access off at the only branch: the session ends as access_off, not as a branch end.
    const routes = baseRoutes();
    let reads = 0;
    const off = () => ({ ...me(), branches: [accessOff(BRANCH)] });
    routes['GET /me'] = () => ok(200, ++reads === 1 ? me() : off());
    const h = harness(routes);
    await signedIn(h);
    expect((await h.api.call('me', [])).ok).toBe(true);
    await vi.waitFor(() => expect(h.ended).toEqual(['access_off']));
    expect(h.branchEnded).toEqual([]);
  });
});
