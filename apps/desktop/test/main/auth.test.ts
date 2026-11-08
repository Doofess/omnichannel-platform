import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inspect } from 'node:util';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApiBridge } from '../../src/main/api-bridge';
import { createAuthService, type AuthService, type SupabaseLike } from '../../src/main/auth';
import { createRememberedStore, type RememberedStore } from '../../src/main/remembered';
import type { SessionEndReason } from '../../src/shared/bridge';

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
  phone_verification_required: false,
  branches: [{ branch_id: BRANCH, admission: 'admitted', staff_roles: staffRoles }],
  capabilities: [],
  passkey_enrollment_available: false,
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
    signInResult: null as null | { error: { code?: string; name?: string; message: string } },
    signUpSession: null as null | object,
    signOutHangs: false,
    setSessionError: null as null | { code: string },
    refreshCalls: 0,
    /** When set, setSession and refreshSession answer with this user instead of the signed-in one. */
    sessionUserId: null as null | string,
    /** The email of the session's user (the server gives phone accounts a placeholder one). */
    sessionEmail: 'dana@example.com',
  };
  const session = () => ({ access_token: ACCESS, refresh_token: REFRESH, expires_at: 9_999_999_999, user: { id: ACCOUNT, email: state.sessionEmail } });
  const create = (): SupabaseLike => {
    state.created += 1;
    let current: ReturnType<typeof session> | null = null;
    return {
      auth: {
        signInWithPassword: async () => {
          if (state.signInResult) return { data: { user: null, session: null }, error: state.signInResult.error };
          current = session();
          return { data: { user: current.user, session: current }, error: null };
        },
        signUp: async () => {
          const s = state.signUpSession as ReturnType<typeof session> | null;
          current = s;
          return { data: { user: { id: ACCOUNT }, session: s }, error: null };
        },
        resetPasswordForEmail: async () => ({ error: null }),
        setSession: async (tokens) => {
          state.setSessionCalls.push(tokens);
          if (state.setSessionError) return { data: { user: null, session: null }, error: state.setSessionError };
          const base = session();
          const user = state.sessionUserId ? { ...base.user, id: state.sessionUserId } : base.user;
          current = { ...base, user, access_token: tokens.access_token, refresh_token: tokens.refresh_token };
          return { data: { user: current.user, session: current }, error: null };
        },
        refreshSession: async () => {
          state.refreshCalls += 1;
          if (!current) return { data: { user: null, session: null }, error: { code: 'session_not_found' } };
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

function harness(routes: Record<string, Handler>, opts: { idleMinutes?: number; onSignedIn?: () => void } = {}) {
  const net = fakeNetwork(routes);
  const supa = fakeSupabase();
  const ended: SessionEndReason[] = [];
  const warnings: number[] = [];
  const auth: AuthService = createAuthService({
    config: { apiUrl: API, supabaseUrl: 'http://supa.test', supabasePublishableKey: 'pub', pilotBranchId: BRANCH },
    remembered,
    createSupabase: supa.create,
    fetch: net.fetchFn,
    photoToDataUrl: () => 'data:image/jpeg;base64,PHOTO',
    emitSessionEnded: (r) => ended.push(r),
    emitIdleWarning: (s) => warnings.push(s),
    idleMinutes: () => opts.idleMinutes ?? 15,
    power: new EventEmitter(),
    ...(opts.onSignedIn ? { onSignedIn: opts.onSignedIn } : {}),
  });
  const api = createApiBridge(() => auth.client(), { adoptSession: (t) => auth.adoptSession(t) });
  return { auth, api, net, supa, ended, warnings };
}

const baseRoutes = (): Record<string, Handler> => ({
  'GET /me': () => ok(200, me()),
  [`GET /branches/${BRANCH}/me/card`]: () => ok(200, card()),
  'POST /auth/desktop/sign-in-challenges': () => ok(201, { challenge_id: CHALLENGE, resend_after: FUTURE_ISO }),
  ['POST /auth/desktop/sign-in-challenges/' + CHALLENGE + '/verify']: () => ok(200, { verified: true }),
  'POST /auth/desktop/devices': () => ok(201, { device_token: DEVICE_1, expires_at: FUTURE_ISO }),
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

// ---- tests ----------------------------------------------------------------------------------------------------

describe('password sign-in', () => {
  it('maps a Supabase auth failure to its code', async () => {
    const h = harness(baseRoutes());
    h.supa.state.signInResult = { error: { code: 'invalid_credentials', name: 'AuthApiError', message: 'Invalid login credentials' } };
    expect(await h.auth.signIn('a@b.c', 'pw')).toEqual({ ok: false, auth: 'invalid_credentials' });
    expect(h.auth.client()).toBeNull();
  });

  it('a fetch failure inside Supabase is a network failure', async () => {
    const h = harness(baseRoutes());
    h.supa.state.signInResult = { error: { name: 'AuthRetryableFetchError', message: 'Failed to fetch' } };
    expect(await h.auth.signIn('a@b.c', 'pw')).toEqual({ ok: false, network: true });
  });

  it('succeeds with the account id and opens an API session', async () => {
    const h = harness(baseRoutes());
    expect(await h.auth.signIn('a@b.c', 'pw')).toEqual({ ok: true, data: { accountId: ACCOUNT } });
    const r = await h.api.call('me', []);
    expect(r.ok).toBe(true);
    expect(h.net.calls.find((c) => c.key === 'GET /me')?.headers.get('authorization')).toBe(`Bearer ${ACCESS}`);
  });

  it('signUp reports checkEmail when no session came back', async () => {
    const h = harness(baseRoutes());
    expect(await h.auth.signUp('a@b.c', 'pw')).toEqual({ ok: true, data: { checkEmail: true } });
    expect(h.auth.client()).toBeNull();
  });

  it('signUp with a session answers the account id and opens the API session (no second sign-in)', async () => {
    const h = harness(baseRoutes());
    h.supa.state.signUpSession = { access_token: ACCESS, refresh_token: REFRESH, expires_at: 9_999_999_999, user: { id: ACCOUNT, email: 'dana@example.com' } };
    expect(await h.auth.signUp('a@b.c', 'pw')).toEqual({ ok: true, data: { checkEmail: false, accountId: ACCOUNT } });
    expect(h.auth.client()).not.toBeNull();
    expect((await h.api.call('me', [])).ok).toBe(true);
  });

  it('resetPassword answers ok', async () => {
    const h = harness(baseRoutes());
    expect(await h.auth.resetPassword('a@b.c')).toEqual({ ok: true, data: null });
  });
});

describe('full sign-in and remembering', () => {
  it('verifyDesktopCode issues a device for this install and remembers the user with name and photo', async () => {
    const routes = baseRoutes();
    routes[`GET /branches/${BRANCH}/me/card`] = () => ok(200, card('https://storage.test/photo.jpg'));
    routes['GET https://storage.test/photo.jpg'] = () => new Response(new Uint8Array([1, 2, 3]), { status: 200 });
    const h = harness(routes);
    await h.auth.signIn('a@b.c', 'pw');
    const started = await h.auth.startDesktopCode('he');
    expect(started).toEqual({ ok: true, data: { challengeId: CHALLENGE, resendAfter: FUTURE_ISO } });
    expect(await h.auth.verifyDesktopCode(CHALLENGE, '123456')).toEqual({ ok: true, data: { remembered: true } });
    expect(h.net.calls.find((c) => c.key === 'POST /auth/desktop/devices')?.body).toEqual({ install_id: await remembered.installId() });
    expect(await remembered.token(ACCOUNT)).toBe(DEVICE_1);
    expect(await h.auth.remembered()).toEqual({
      ok: true,
      data: [
        {
          accountId: ACCOUNT,
          displayName: 'Dana Levi',
          photoDataUrl: 'data:image/jpeg;base64,PHOTO',
          lastUsedAt: expect.any(String),
        },
      ],
    });
  });

  it('a photo that cannot be fetched leaves the entry without one', async () => {
    const routes = baseRoutes();
    routes[`GET /branches/${BRANCH}/me/card`] = () => ok(200, card('https://storage.test/photo.jpg'));
    routes['GET https://storage.test/photo.jpg'] = () => new Response('no', { status: 403 });
    const h = harness(routes);
    await h.auth.signIn('a@b.c', 'pw');
    await h.auth.verifyDesktopCode(CHALLENGE, '123456');
    const list = await h.auth.remembered();
    expect(list.ok && list.data[0]?.photoDataUrl).toBeNull();
    expect(list.ok && list.data[0]?.displayName).toBe('Dana Levi');
  });

  it('an account without a staff grant is signed in but not remembered', async () => {
    const routes = baseRoutes();
    routes['POST /auth/desktop/devices'] = () => problem(403, 'FORBIDDEN');
    const h = harness(routes);
    await h.auth.signIn('a@b.c', 'pw');
    expect(await h.auth.verifyDesktopCode(CHALLENGE, '123456')).toEqual({ ok: true, data: { remembered: false } });
    expect(await remembered.list()).toEqual([]);
    expect((await h.api.call('me', [])).ok).toBe(true);
  });

  it('a wrong code is passed on as a problem and nothing is issued', async () => {
    const routes = baseRoutes();
    routes['POST /auth/desktop/sign-in-challenges/' + CHALLENGE + '/verify'] = () =>
      problem(400, 'INVALID_CODE', { field_errors: [{ field: 'code', message: 'Wrong code.' }] });
    const h = harness(routes);
    await h.auth.signIn('a@b.c', 'pw');
    const r = await h.auth.verifyDesktopCode(CHALLENGE, '000000');
    expect(r).toMatchObject({ ok: false, problem: { status: 400, code: 'INVALID_CODE', fieldErrors: [{ field: 'code', message: 'Wrong code.' }] } });
    expect(h.net.count('POST /auth/desktop/devices')).toBe(0);
  });

  it('a rate limit carries retryAfterSeconds', async () => {
    const routes = baseRoutes();
    routes['POST /auth/desktop/sign-in-challenges'] = () => problem(429, 'RATE_LIMITED', { retry_after_seconds: 30 }, );
    const h = harness(routes);
    await h.auth.signIn('a@b.c', 'pw');
    expect(await h.auth.startDesktopCode('he')).toMatchObject({ ok: false, problem: { status: 429, code: 'RATE_LIMITED', retryAfterSeconds: 30 } });
  });
});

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
    await h.auth.signIn('a@b.c', 'pw');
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
    routes['GET /me'] = () => problem(401, 'SESSION_REVOKED');
    const h = harness(routes);
    await h.auth.signIn('a@b.c', 'pw');
    expect(await h.api.call('me', [])).toMatchObject({ ok: false, problem: { status: 401, code: 'SESSION_REVOKED' } });
    await vi.waitFor(() => expect(h.ended).toEqual(['revoked']));
    expect(await h.api.call('me', [])).toMatchObject({ ok: false, problem: { code: 'UNAUTHENTICATED' } });
    // The server session is already gone: no sign-out request goes out for it.
    expect(h.net.count('POST /auth/signout')).toBe(0);
  });

  it('Supabase dropping the session on its own ends it as revoked', async () => {
    const h = harness(baseRoutes());
    await h.auth.signIn('a@b.c', 'pw');
    for (const handler of h.supa.state.handlers) handler('SIGNED_OUT', null);
    await vi.waitFor(() => expect(h.ended).toEqual(['revoked']));
  });

  it('quit with network down finishes within 3 seconds', async () => {
    const routes = baseRoutes();
    const h = harness(routes);
    await h.auth.signIn('a@b.c', 'pw');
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
    await h.auth.signIn('a@b.c', 'pw');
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
    await h.auth.signIn('a@b.c', 'pw');
    for (let i = 0; i < 4; i++) {
      await vi.advanceTimersByTimeAsync(3 * 60_000);
      h.auth.touch();
    }
    expect(h.ended).toEqual([]);
    expect(h.warnings).toEqual([]);
  });

  it('a new sign-in replaces the previous session quietly', async () => {
    const h = harness(baseRoutes());
    await h.auth.signIn('a@b.c', 'pw');
    await h.auth.signIn('a@b.c', 'pw');
    expect(h.supa.state.created).toBe(2);
    expect(h.ended).toEqual([]);
    await vi.waitFor(() => expect(h.supa.state.signOutCalls).toBe(1));
  });

  it('every teardown signs out with scope local, never global (the phone app stays signed in)', async () => {
    const h = harness(baseRoutes());
    await h.auth.signIn('a@b.c', 'pw');
    await h.auth.signIn('a@b.c', 'pw');
    await vi.waitFor(() => expect(h.supa.state.signOutCalls).toBe(1));
    await h.auth.signOut();
    expect(h.supa.state.signOutCalls).toBe(2);
    expect(h.supa.state.signOutScopes).toEqual(['local', 'local']);
  });

  it('a session the server already ended is also forgotten with scope local', async () => {
    const h = harness(baseRoutes());
    await h.auth.signIn('a@b.c', 'pw');
    h.supa.state.handlers.forEach((cb) => cb('SIGNED_OUT', null));
    await vi.waitFor(() => expect(h.supa.state.signOutScopes).toEqual(['local']));
  });
});

describe('phone step session', () => {
  const PHONE_CHALLENGE = '5b0d7b0e-0f3b-4d07-9f6a-222222222222';
  const NEW_ACCESS = 'NEW-ACCESS-ccc';
  const NEW_REFRESH = 'NEW-REFRESH-ddd';
  const verifyKey = `POST /auth/phone-challenges/${PHONE_CHALLENGE}/verify`;
  const withSession = () =>
    ok(200, {
      verified: true,
      next: 'admission',
      session: { access_token: NEW_ACCESS, refresh_token: NEW_REFRESH, expires_at: 9_999_999_999, expires_in: 3600, token_type: 'bearer' },
    });

  it('the phone step tokens become the main session and stay out of the renderer', async () => {
    const routes = { ...baseRoutes(), [verifyKey]: withSession };
    const h = harness(routes);
    await h.auth.signIn('a@b.c', 'pw');
    const r = await h.api.call('verifyPhoneChallenge', [PHONE_CHALLENGE, { code: '123456' }, { idempotencyKey: 'k1' }]);
    expect(r).toEqual({ ok: true, data: { verified: true, next: 'admission' } });
    expect(JSON.stringify(r)).not.toMatch(/NEW-ACCESS|NEW-REFRESH/);
    expect(h.supa.state.setSessionCalls).toContainEqual({ access_token: NEW_ACCESS, refresh_token: NEW_REFRESH });
    await h.api.call('me', []);
    const meCall = h.net.calls.filter((c) => c.key === 'GET /me').at(-1);
    expect(meCall?.headers.get('authorization')).toBe(`Bearer ${NEW_ACCESS}`);
  });

  it('an idempotent replay without tokens refreshes the session', async () => {
    const routes = { ...baseRoutes(), [verifyKey]: () => ok(200, { verified: true, next: 'admission' }) };
    const h = harness(routes);
    await h.auth.signIn('a@b.c', 'pw');
    const r = await h.api.call('verifyPhoneChallenge', [PHONE_CHALLENGE, { code: '123456' }, { idempotencyKey: 'k1' }]);
    expect(r).toEqual({ ok: true, data: { verified: true, next: 'admission' } });
    expect(h.supa.state.refreshCalls).toBe(1);
  });

  it('tokens for another account end the session instead of switching to it', async () => {
    const routes = { ...baseRoutes(), [verifyKey]: withSession };
    const h = harness(routes);
    await h.auth.signIn('a@b.c', 'pw');
    h.supa.state.sessionUserId = 'someone-else';
    const r = await h.api.call('verifyPhoneChallenge', [PHONE_CHALLENGE, { code: '123456' }, { idempotencyKey: 'k1' }]);
    expect(r).toMatchObject({ ok: false, problem: { status: 503, code: 'TEMPORARILY_UNAVAILABLE' } });
    await vi.waitFor(() => expect(h.ended).toContain('revoked'));
    expect(h.auth.client()).toBeNull();
  });

  it('a first-time phone step counts as signed in and starts the toast poller', async () => {
    const routes = { ...baseRoutes(), [verifyKey]: withSession };
    const onSignedIn = vi.fn();
    const h = harness(routes, { onSignedIn });
    await h.auth.signIn('a@b.c', 'pw');
    expect(onSignedIn).not.toHaveBeenCalled();
    await h.api.call('verifyPhoneChallenge', [PHONE_CHALLENGE, { code: '123456' }, { idempotencyKey: 'k1' }]);
    expect(onSignedIn).toHaveBeenCalledTimes(1);
  });

  it('the phone step remembers a staff user on this PC, as the desktop code does', async () => {
    const routes = { ...baseRoutes(), [verifyKey]: withSession };
    const h = harness(routes);
    await h.auth.signIn('a@b.c', 'pw');
    const r = await h.api.call('verifyPhoneChallenge', [PHONE_CHALLENGE, { code: '123456' }, { idempotencyKey: 'k1' }]);
    expect(r).toEqual({ ok: true, data: { verified: true, next: 'admission' } });
    expect(h.net.count('POST /auth/desktop/devices')).toBe(1);
    expect(await remembered.token(ACCOUNT)).toBe(DEVICE_1);
    expect(await remembered.list()).toMatchObject([{ accountId: ACCOUNT, displayName: 'Dana Levi' }]);
    // The new session's token signs the device request, not the first session's.
    expect(h.net.calls.find((c) => c.key === 'POST /auth/desktop/devices')?.headers.get('authorization')).toBe(`Bearer ${NEW_ACCESS}`);
  });

  it('profileOf uses the branch staff_display_name when the card read fails', async () => {
    const withName = {
      ...me(['manager']),
      branches: [{ branch_id: BRANCH, admission: 'admitted', staff_roles: ['manager'], staff_id: 's1', staff_display_name: 'Dana Manager' }],
    };
    const routes = {
      ...baseRoutes(),
      [verifyKey]: withSession,
      'GET /me': () => ok(200, withName),
      [`GET /branches/${BRANCH}/me/card`]: () => problem(500, 'INTERNAL'),
    };
    const h = harness(routes);
    await h.auth.signIn('a@b.c', 'pw');
    await h.api.call('verifyPhoneChallenge', [PHONE_CHALLENGE, { code: '123456' }, { idempotencyKey: 'k1' }]);
    expect(await remembered.list()).toMatchObject([{ accountId: ACCOUNT, displayName: 'Dana Manager' }]);
  });

  it('a failed remember still answers the phone step as ok (no staff grant yet, or the server is down)', async () => {
    const routes = { ...baseRoutes(), [verifyKey]: withSession, 'POST /auth/desktop/devices': () => problem(403, 'STAFF_GRANT_REQUIRED') };
    const onSignedIn = vi.fn();
    const h = harness(routes, { onSignedIn });
    await h.auth.signIn('a@b.c', 'pw');
    const r = await h.api.call('verifyPhoneChallenge', [PHONE_CHALLENGE, { code: '123456' }, { idempotencyKey: 'k1' }]);
    expect(r).toEqual({ ok: true, data: { verified: true, next: 'admission' } });
    expect(onSignedIn).toHaveBeenCalledTimes(1);
    expect(await remembered.list()).toEqual([]);
    expect(h.auth.client()).not.toBeNull();
  });

  it('a failed adoption does not remember anyone', async () => {
    const routes = { ...baseRoutes(), [verifyKey]: withSession };
    const h = harness(routes);
    await h.auth.signIn('a@b.c', 'pw');
    h.supa.state.sessionUserId = 'someone-else';
    await h.api.call('verifyPhoneChallenge', [PHONE_CHALLENGE, { code: '123456' }, { idempotencyKey: 'k1' }]);
    expect(h.net.count('POST /auth/desktop/devices')).toBe(0);
  });

  it('a failed adoption does not start the toast poller', async () => {
    const routes = { ...baseRoutes(), [verifyKey]: withSession };
    const onSignedIn = vi.fn();
    const h = harness(routes, { onSignedIn });
    await h.auth.signIn('a@b.c', 'pw');
    h.supa.state.sessionUserId = 'someone-else';
    await h.api.call('verifyPhoneChallenge', [PHONE_CHALLENGE, { code: '123456' }, { idempotencyKey: 'k1' }]);
    expect(onSignedIn).not.toHaveBeenCalled();
  });

  it('with nobody signed in there is nothing to adopt', async () => {
    const h = harness(baseRoutes());
    expect(await h.auth.adoptSession({ access_token: NEW_ACCESS, refresh_token: NEW_REFRESH })).toBe(false);
    expect(h.supa.state.setSessionCalls).toEqual([]);
  });
});

describe('phone code sign-in', () => {
  const START = 'POST /auth/sign-in/codes';
  const VERIFY = `POST /auth/sign-in/codes/${CHALLENGE}/verify`;
  const keysOf = (h: ReturnType<typeof harness>) => h.net.headers(START).map((x) => x.get('idempotency-key'));

  it('a_verified_code_remembers_the_pc_and_signs_in', async () => {
    const h = harness(baseRoutes());
    const INSTALL = await remembered.installId();
    expect(await h.auth.signInStart(PHONE, 'he')).toEqual({ ok: true, data: { challengeId: CHALLENGE, resendAfter: FUTURE_ISO } });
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
  /** Signs in through a quick code, so set and change have a session without touching the email paths. */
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
      expect(Object.keys(tile ?? {}).sort()).toEqual(['accountId', 'displayName', 'lastUsedAt', 'photoDataUrl']);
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
      // The older email paths, until they go.
      await record(h.auth.signUp('a@b.c', 'pw'));
      await record(h.auth.resetPassword('a@b.c'));
      await record(h.auth.signIn('a@b.c', 'pw'));
      await record(h.auth.startDesktopCode('he'));
      await record(h.auth.verifyDesktopCode(CHALLENGE, '123456'));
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
    expect(seen.length).toBeGreaterThan(30);
  });
});
