import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiNetworkError, ApiProblem, createApiClient, newIdempotencyKey } from '../src/index.js';

interface Recorded {
  url: string;
  init: RequestInit;
}

const headers = (r: Recorded) => new Headers(r.init.headers);
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

function setup(respond: () => Response | Promise<Response>, token: string | null = 'tok') {
  const calls: Recorded[] = [];
  const fetchStub = (async (url: string, init: RequestInit) => {
    calls.push({ url: String(url), init });
    return respond();
  }) as unknown as typeof fetch;
  const client = createApiClient({ baseUrl: 'http://x:1', getAccessToken: async () => token, fetch: fetchStub });
  return { client, calls };
}

const prefs = { language: 'he', version: 1, updated_at: '2026-10-22T00:00:00Z' };
const okPrefs = { data: prefs, request_id: 'r1' };

describe('phone sign-in client calls', () => {
  const ID = '11111111-1111-4111-8111-111111111111';
  const wrapped = (data: unknown, status = 200) => json({ data, request_id: 'r' }, status);

  it('signInStartCode posts to /api/v1/auth/sign-in/codes with an Idempotency-Key and no Authorization header', async () => {
    const issued = { challenge_id: ID, expires_at: '2026-11-07T10:10:00Z', resend_after: '2026-11-07T10:01:00Z' };
    const { client, calls } = setup(() => wrapped(issued, 201));
    const body = { phone_e164: '+972501234567', install_id: ID, locale: 'he', client: 'android' } as const;
    expect(await client.signInStartCode(body)).toEqual(issued);
    expect(calls[0]!.url).toBe('http://x:1/api/v1/auth/sign-in/codes');
    expect(calls[0]!.init.method).toBe('POST');
    expect(headers(calls[0]!).get('authorization')).toBeNull();
    expect(headers(calls[0]!).get('idempotency-key')).toMatch(/^[\x21-\x7e]{16,128}$/);
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual(body);
  });

  it('signInVerify posts the code to the challenge without Authorization or an idempotency key', async () => {
    const done = { session: { access_token: 'a', refresh_token: 'r', expires_in: 3600 }, account_id: ID };
    const { client, calls } = setup(() => wrapped(done));
    expect(await client.signInVerify(ID, { code: '123456', install_id: ID })).toEqual(done);
    expect(calls[0]!.url).toBe(`http://x:1/api/v1/auth/sign-in/codes/${ID}/verify`);
    expect(headers(calls[0]!).get('authorization')).toBeNull();
    expect(headers(calls[0]!).get('idempotency-key')).toBeNull();
  });

  it('deskSignInStatus posts the pickup token without Authorization', async () => {
    const { client, calls } = setup(() => wrapped({ state: 'open' }));
    const token = 'A'.repeat(43);
    expect(await client.deskSignInStatus(token)).toEqual({ state: 'open' });
    expect(calls[0]!.url).toBe('http://x:1/api/v1/auth/desk-sign-in/status');
    expect(calls[0]!.init.method).toBe('POST');
    expect(headers(calls[0]!).get('authorization')).toBeNull();
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({ pickup_token: token });
  });

  it('deskSignInOpen and deskSignInWithdraw are public posts', async () => {
    const open = setup(() => wrapped({ reference: 'AB12CD', pickup_token: 'A'.repeat(43), expires_at: '2026-11-07T10:10:00Z' }, 201));
    await open.client.deskSignInOpen({ branch_id: ID, phone_e164: '+972501234567', install_id: ID, client: 'windows' });
    const withdraw = setup(() => wrapped({ state: 'withdrawn' }));
    await withdraw.client.deskSignInWithdraw('A'.repeat(43));
    expect(open.calls[0]!.url).toBe('http://x:1/api/v1/auth/desk-sign-in');
    expect(withdraw.calls[0]!.url).toBe('http://x:1/api/v1/auth/desk-sign-in/withdraw');
    for (const { calls } of [open, withdraw]) expect(headers(calls[0]!).get('authorization')).toBeNull();
  });

  it('revokeStaffSessions posts to /branches/B/staff/S/sessions/revoke with the acting role', async () => {
    const { client, calls } = setup(() => wrapped({ revoked_sessions: 2, revoked_devices: 1 }));
    expect(await client.revokeStaffSessions('B', 'S', { reason: 'lost phone' }, 'manager')).toEqual({
      revoked_sessions: 2,
      revoked_devices: 1,
    });
    expect([calls[0]!.init.method, calls[0]!.url]).toEqual(['POST', 'http://x:1/api/v1/branches/B/staff/S/sessions/revoke']);
    expect(headers(calls[0]!).get('x-acting-role')).toBe('manager');
    expect(headers(calls[0]!).get('authorization')).toBe('Bearer tok');
    expect(headers(calls[0]!).get('idempotency-key')).toMatch(/^[\x21-\x7e]{16,128}$/);
  });

  it('revokeMemberSessions posts to /branches/B/members/M/sessions/revoke', async () => {
    const { client, calls } = setup(() => wrapped({ revoked_sessions: 0, revoked_devices: 0 }));
    await client.revokeMemberSessions('B', 'M', { reason: 'lost phone' }, 'manager');
    expect(calls[0]!.url).toBe('http://x:1/api/v1/branches/B/members/M/sessions/revoke');
  });

  it('recoverAccount posts to /branches/B/recoveries', async () => {
    const started = { recovery_id: ID, state: 'awaiting_verification', revoked_sessions: 1, revoked_devices: 0 };
    const { client, calls } = setup(() => wrapped(started, 201));
    const body = { member_id: ID, staff_id: null, new_phone_e164: '+972501234568', id_checked: true, reason: 'new number' } as const;
    expect(await client.recoverAccount('B', body, 'manager')).toEqual(started);
    expect([calls[0]!.init.method, calls[0]!.url]).toEqual(['POST', 'http://x:1/api/v1/branches/B/recoveries']);
    expect(headers(calls[0]!).get('x-acting-role')).toBe('manager');
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual(body);
  });
});

describe('api client', () => {
  it('has no putSignupProfile (D464)', () => {
    const { client } = setup(() => json(okPrefs));
    expect(client).not.toHaveProperty('putSignupProfile');
  });

  it('reads the branch price list with the acting role and parses the response envelope', async () => {
    const prices = [{ price_id: 'p1', kind: 'personal', size: 12, level: 2, price_minor: 210000, version: 1 }];
    const { client, calls } = setup(() => json({ data: { prices }, request_id: 'r1' }));
    expect(await client.priceList('b/1', 'consultant')).toEqual({ prices });
    expect(calls[0]!.url).toBe('http://x:1/api/v1/branches/b%2F1/price-list');
    expect(calls[0]!.init.method).toBe('GET');
    expect(headers(calls[0]!).get('x-acting-role')).toBe('consultant');
  });

  it('targets /api/v1 with a bearer token', async () => {
    const { client, calls } = setup(() => json(okPrefs));
    await client.patchPreferences({ language: 'he', expected_version: 1 });
    expect(calls[0]!.url).toBe('http://x:1/api/v1/me/preferences');
    expect(headers(calls[0]!).get('authorization')).toBe('Bearer tok');
  });

  it('sends no Authorization header for a null token', async () => {
    const { client, calls } = setup(() => json({ data: {}, request_id: 'r' }), null);
    await client.authConfiguration().catch(() => undefined);
    expect(headers(calls[0]!).get('authorization')).toBeNull();
  });

  it('sends a generated or the given idempotency key', async () => {
    const { client, calls } = setup(() => json(okPrefs));
    await client.patchPreferences({ language: 'he', expected_version: 1 });
    expect(headers(calls[0]!).get('idempotency-key')).toMatch(/^[\x21-\x7e]{16,128}$/);
    await client.patchPreferences({ language: 'he', expected_version: 1 }, { idempotencyKey: 'k'.repeat(20) });
    expect(headers(calls[1]!).get('idempotency-key')).toBe('k'.repeat(20));
  });

  it('putMyDetails sends PUT /me/details with an Idempotency-Key and parses the result', async () => {
    const details = { kind: 'staff', name_he: 'דנה', name_en: 'Dana', gender: 'female', birth_date: '1990-02-03', email: 'd@x.test', home_address: { country: 'IL', city_code: 5000, city_he: 'תל אביב - יפו', city_en: 'Tel Aviv - Yafo', street: 'דיזנגוף', house_number: '1' }, missing: [], locked: [] };
    const { client, calls } = setup(() => json({ data: { account_version: 5, details }, request_id: 'r' }));
    const body = { name_he: 'דנה', name_en: 'Dana', gender: 'female', birth_date: '1990-02-03', email: 'd@x.test', home_address: { city_code: 5000, street: 'דיזנגוף', house_number: '1' }, expected_version: 4 } as const;
    expect(await client.putMyDetails(body, { idempotencyKey: 'k'.repeat(20) })).toEqual({ account_version: 5, details });
    expect(calls[0]!.url).toBe('http://x:1/api/v1/me/details');
    expect(calls[0]!.init.method).toBe('PUT');
    expect(headers(calls[0]!).get('idempotency-key')).toBe('k'.repeat(20));
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual(body);
  });

  it('patchMyDetails sends PATCH /me/details with an Idempotency-Key and parses the result', async () => {
    const details = { kind: 'staff', name_he: 'דנה', name_en: 'Dana', gender: 'female', birth_date: '1990-02-03', email: 'new@x.test', home_address: { country: 'IL', city_code: 3000, city_he: 'ירושלים', city_en: 'Jerusalem', street: 'הרצל', house_number: null }, missing: [], locked: [] };
    const { client, calls } = setup(() => json({ data: { account_version: 6, details }, request_id: 'r' }));
    const body = { email: 'new@x.test', home_address: { city_code: 3000, street: 'הרצל' }, expected_version: 5 } as const;
    expect(await client.patchMyDetails(body, { idempotencyKey: 'k'.repeat(20) })).toEqual({ account_version: 6, details });
    expect(calls[0]!.url).toBe('http://x:1/api/v1/me/details');
    expect(calls[0]!.init.method).toBe('PATCH');
    expect(headers(calls[0]!).get('idempotency-key')).toBe('k'.repeat(20));
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual(body);
  });

  it('localities reads GET /localities and parses the list', async () => {
    const localities = [{ code: 3000, name_he: 'ירושלים', name_en: 'Jerusalem' }, { code: 1, name_he: 'יישוב', name_en: null }];
    const { client, calls } = setup(() => json({ data: { localities }, request_id: 'r' }));
    expect(await client.localities()).toEqual({ localities });
    expect(calls[0]!.url).toBe('http://x:1/api/v1/localities');
    expect(calls[0]!.init.method).toBe('GET');
  });

  it('reads the personal colours and writes them without an idempotency key', async () => {
    const types = [{ appointment_type_id: '11111111-1111-4111-8111-111111111111', kind: 'trainer_session', name_he: 'אימון', name_en: null, colour: { key: 'blue', source: 'default' } }];
    const read = setup(() => json({ data: { types }, request_id: 'r' }));
    expect(await read.client.myColours()).toEqual({ types });
    expect(read.calls[0]!.url).toBe('http://x:1/api/v1/me/colours');
    const write = setup(() => new Response(null, { status: 204 }));
    await write.client.setTypeColour('t/1', 'violet');
    await write.client.setAppointmentColour('a1', null);
    expect(write.calls.map((c) => [c.init.method, c.url])).toEqual([
      ['PUT', 'http://x:1/api/v1/me/colours/types/t%2F1'],
      ['PUT', 'http://x:1/api/v1/appointments/a1/my-colour'],
    ]);
    expect(write.calls.map((c) => JSON.parse(String(c.init.body)))).toEqual([{ colour_key: 'violet' }, { colour_key: null }]);
    for (const c of write.calls) expect(headers(c).get('idempotency-key')).toBeNull();
  });

  it('a colour write on a row the caller cannot read is an ApiProblem', async () => {
    const { client } = setup(() => json({ type: 't', title: 'Not found', status: 404, code: 'NOT_FOUND', detail: 'x', request_id: 'r' }, 404));
    await expect(client.setAppointmentColour('a1', 'orange')).rejects.toMatchObject({ status: 404, code: 'NOT_FOUND' });
  });

  it('setMemberColour sends PUT with the acting role and colour_key null', async () => {
    const { client, calls } = setup(() => new Response(null, { status: 204 }));
    await client.setMemberColour('b/1', 'm1', null, 'trainer');
    expect(calls[0]!.init.method).toBe('PUT');
    expect(calls[0]!.url).toBe('http://x:1/api/v1/branches/b%2F1/members/m1/my-colour');
    expect(headers(calls[0]!).get('x-acting-role')).toBe('trainer');
    expect(headers(calls[0]!).get('idempotency-key')).toBeNull();
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({ colour_key: null });
  });

  it('setCoupleColour sends PUT to the couple with the acting role', async () => {
    const { client, calls } = setup(() => new Response(null, { status: 204 }));
    await client.setCoupleColour('b1', 'c1', 'violet', 'trainer');
    expect(calls[0]!.init.method).toBe('PUT');
    expect(calls[0]!.url).toBe('http://x:1/api/v1/branches/b1/couples/c1/my-colour');
    expect(headers(calls[0]!).get('x-acting-role')).toBe('trainer');
    expect(headers(calls[0]!).get('idempotency-key')).toBeNull();
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({ colour_key: 'violet' });
  });

  it('a private colour write answered 404 is an ApiProblem', async () => {
    const { client } = setup(() => json({ type: 't', title: 'Not found', status: 404, code: 'NOT_FOUND', detail: 'x', request_id: 'r' }, 404));
    await expect(client.setMemberColour('b1', 'm1', 'orange', 'member')).rejects.toMatchObject({ status: 404, code: 'NOT_FOUND' });
    await expect(client.setCoupleColour('b1', 'c1', 'orange', 'member')).rejects.toMatchObject({ status: 404, code: 'NOT_FOUND' });
  });

  it('newIdempotencyKey is 32 lowercase hex chars', () => {
    expect(newIdempotencyKey()).toMatch(/^[0-9a-f]{32}$/);
  });

  it('sends X-Acting-Role on branch routes', async () => {
    const { client, calls } = setup(() =>
      json({ data: [], page: { next_cursor: null, has_more: false, as_of: 'a' }, request_id: 'r' }),
    );
    await client.notifications('b1', 'member');
    expect(calls[0]!.url).toBe('http://x:1/api/v1/branches/b1/me/notifications');
    expect(headers(calls[0]!).get('x-acting-role')).toBe('member');
  });

  it('sends the given acting role on every staff desk call', async () => {
    const { client, calls } = setup(() => json({ data: {}, request_id: 'r' }));
    await client.listDeskRequests('b1', 'manager').catch(() => undefined);
    await client.approveDeskRequest('b1', 'r1', { member_id: 'm', staff_id: null, reference: 'A1B2C3' }, 'manager').catch(() => undefined);
    await client.declineDeskRequest('b1', 'r1', 'receptionist').catch(() => undefined);
    expect(calls.map((c) => headers(c).get('x-acting-role'))).toEqual(['manager', 'manager', 'receptionist']);
  });

  it('maps a 429 problem to ApiProblem', async () => {
    const { client } = setup(() =>
      json(
        { type: 't', title: 'T', status: 429, code: 'RATE_LIMITED', detail: 'd', request_id: 'r', retry_after_seconds: 30 },
        429,
      ),
    );
    const e = await client.me().catch((x: unknown) => x);
    expect(e).toBeInstanceOf(ApiProblem);
    expect((e as ApiProblem).code).toBe('RATE_LIMITED');
    expect((e as ApiProblem).retryAfterSeconds).toBe(30);
  });

  it('rejects a 200 body that fails its schema, naming the route but not the body', async () => {
    const { client } = setup(() => json({ data: { secret_value: 'SECRET' }, request_id: 'r' }));
    const e = (await client.me().catch((x: unknown) => x)) as Error;
    expect(e).toBeInstanceOf(Error);
    expect(e.message).toContain('/api/v1/me');
    expect(e.message).not.toContain('SECRET');
  });

  it('maps a thrown TypeError to ApiNetworkError', async () => {
    const { client } = setup(() => {
      throw new TypeError('Network request failed');
    });
    await expect(client.me()).rejects.toBeInstanceOf(ApiNetworkError);
  });

  it('maps a non-JSON 502 to TEMPORARILY_UNAVAILABLE', async () => {
    const { client } = setup(() => new Response('<html>bad gateway</html>', { status: 502 }));
    const e = (await client.me().catch((x: unknown) => x)) as ApiProblem;
    expect(e).toBeInstanceOf(ApiProblem);
    expect(e.status).toBe(502);
    expect(e.code).toBe('TEMPORARILY_UNAVAILABLE');
  });

  it('keeps one-time codes out of error messages', async () => {
    const { client } = setup(() => new Response('nope', { status: 500 }));
    const e = (await client.signInVerify('c1', { code: '123456', install_id: '3f2c1d4e-5a6b-4c7d-8e9f-0a1b2c3d4e5f' }).catch((x: unknown) => x)) as Error;
    expect(e.message).not.toContain('123456');
  });

  describe('onProblem', () => {
    const unauthenticated = () =>
      json({ type: 't', title: 'T', status: 401, code: 'UNAUTHENTICATED', detail: 'd', request_id: 'r' }, 401);

    it('is called with the problem before it is thrown', async () => {
      const seen: ApiProblem[] = [];
      const client = createApiClient({
        baseUrl: 'http://x:1',
        getAccessToken: async () => 'tok',
        fetch: (async () => unauthenticated()) as unknown as typeof fetch,
        onProblem: (p) => seen.push(p),
      });
      const e = await client.me().catch((x: unknown) => x);
      expect(seen).toEqual([e]);
      expect((e as ApiProblem).code).toBe('UNAUTHENTICATED');
    });

    it('also sees the synthetic problem for an unreadable error body', async () => {
      const seen: ApiProblem[] = [];
      const client = createApiClient({
        baseUrl: 'http://x:1',
        getAccessToken: async () => 'tok',
        fetch: (async () => new Response('<html>', { status: 502 })) as unknown as typeof fetch,
        onProblem: (p) => seen.push(p),
      });
      await client.me().catch(() => undefined);
      expect(seen.map((p) => p.code)).toEqual(['TEMPORARILY_UNAVAILABLE']);
    });

    it('is not called for successes or network failures, and a throwing hook does not hide the problem', async () => {
      const onProblem = vi.fn(() => {
        throw new Error('hook bug');
      });
      const ok = createApiClient({
        baseUrl: 'http://x:1',
        getAccessToken: async () => 'tok',
        fetch: (async () => json(okPrefs)) as unknown as typeof fetch,
        onProblem,
      });
      await ok.patchPreferences({ language: 'he', expected_version: 1 });
      const down = createApiClient({
        baseUrl: 'http://x:1',
        getAccessToken: async () => 'tok',
        fetch: (async () => {
          throw new TypeError('offline');
        }) as unknown as typeof fetch,
        onProblem,
      });
      await expect(down.me()).rejects.toBeInstanceOf(ApiNetworkError);
      expect(onProblem).not.toHaveBeenCalled();

      const bad = createApiClient({
        baseUrl: 'http://x:1',
        getAccessToken: async () => 'tok',
        fetch: (async () => unauthenticated()) as unknown as typeof fetch,
        onProblem,
      });
      await expect(bad.me()).rejects.toBeInstanceOf(ApiProblem);
      expect(onProblem).toHaveBeenCalledTimes(1);
    });
  });

  describe('timeout', () => {
    afterEach(() => vi.useRealTimers());

    /** A fetch that never answers on its own and only ends when the request is aborted, as the platform's does. */
    const abortAware = ((_url: string, init: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
      })) as unknown as typeof fetch;

    it('ends a stalled request with a retryable ApiNetworkError after the default 30 s', async () => {
      vi.useFakeTimers();
      const client = createApiClient({ baseUrl: 'http://x:1', getAccessToken: async () => 'tok', fetch: abortAware });
      const result = client.me().catch((x: unknown) => x);
      await vi.advanceTimersByTimeAsync(29_999);
      let settled = false;
      void result.then(() => (settled = true));
      await vi.advanceTimersByTimeAsync(0);
      expect(settled).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(await result).toBeInstanceOf(ApiNetworkError);
      expect(vi.getTimerCount()).toBe(0);
    });

    it('honours timeoutMs and aborts the request it started', async () => {
      vi.useFakeTimers();
      let signal: AbortSignal | undefined;
      const client = createApiClient({
        baseUrl: 'http://x:1',
        getAccessToken: async () => 'tok',
        timeoutMs: 50,
        fetch: ((u: string, init: RequestInit) => {
          signal = init.signal ?? undefined;
          return abortAware(u, init);
        }) as unknown as typeof fetch,
      });
      const result = client.me().catch((x: unknown) => x);
      await vi.advanceTimersByTimeAsync(50);
      expect(await result).toBeInstanceOf(ApiNetworkError);
      expect(signal?.aborted).toBe(true);
    });

    it('also ends a response whose body never arrives', async () => {
      vi.useFakeTimers();
      const client = createApiClient({
        baseUrl: 'http://x:1',
        getAccessToken: async () => 'tok',
        timeoutMs: 50,
        fetch: ((_u: string, init: RequestInit) => {
          const res = {
            ok: true,
            status: 200,
            json: () =>
              new Promise((_resolve, reject) => {
                init.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
              }),
          } as unknown as Response;
          return Promise.resolve(res);
        }) as unknown as typeof fetch,
      });
      const result = client.me().catch((x: unknown) => x);
      await vi.advanceTimersByTimeAsync(50);
      expect(await result).toBeInstanceOf(ApiNetworkError);
    });

    it('clears the timer after a success and after a problem', async () => {
      vi.useFakeTimers();
      const ok = createApiClient({
        baseUrl: 'http://x:1',
        getAccessToken: async () => 'tok',
        fetch: (async () => json(okPrefs)) as unknown as typeof fetch,
      });
      await ok.patchPreferences({ language: 'he', expected_version: 1 });
      expect(vi.getTimerCount()).toBe(0);
      const bad = createApiClient({
        baseUrl: 'http://x:1',
        getAccessToken: async () => 'tok',
        fetch: (async () => new Response('x', { status: 500 })) as unknown as typeof fetch,
      });
      await bad.me().catch(() => undefined);
      expect(vi.getTimerCount()).toBe(0);
    });
  });

  describe('card and branch page calls (plan 17)', () => {
    const media = { media_id: 'm1', url: 'https://x/y', expires_at: '2026-10-25T00:15:00Z', content_type: 'image/png', byte_size: 5 };
    const card = {
      staff_id: 's1',
      display_name: 'Dana',
      roles: ['trainer'],
      bio: null,
      photo: media,
      background: null,
      certificates: [],
      social_links: [],
      phone: null,
      version: 2,
      media_complete: true,
    };
    const day = {
      local_date: '2026-10-25',
      weekday: 0,
      closed: false,
      windows: [{ local_start: '06:00', local_end: '23:00' }],
      special: false,
    };
    const branch = {
      branch_id: 'b1',
      name_he: 'a',
      name_en: 'a',
      address_he: 'x',
      address_en: 'x',
      location: null,
      map_links: null,
      phones: { customer_service: null, whatsapp: null },
      whatsapp_url: null,
      background: null,
      gallery: [],
      hours: { timezone: 'Asia/Jerusalem', days: [day] },
      version: 3,
      media_complete: true,
    };
    const certificate = { id: 'c1', title: 'T', file: media, preview: media, position: 1, version: 1 };
    const teamMember = { staff_id: 's1', display_name: 'Dana', roles: ['trainer'], photo: null };
    const page = { next_cursor: null, has_more: false, as_of: 'a' };
    const KEY = /^[0-9a-f]{32}$/;

    const read = async (call: (c: ReturnType<typeof createApiClient>) => Promise<unknown>, data: unknown, list = false) => {
      const { client, calls } = setup(() => json(list ? { data, page, request_id: 'r' } : { data, request_id: 'r' }));
      const out = await call(client);
      const h = headers(calls[0]!);
      return { out, call: calls[0]!, role: h.get('x-acting-role'), key: h.get('idempotency-key') };
    };

    it('publicBranch is GET /public/branches/:id with no acting role and no key, and unwraps the branch', async () => {
      const r = await read((c) => c.publicBranch('b1'), { branch });
      expect(r.call.init.method).toBe('GET');
      expect(r.call.url).toBe('http://x:1/api/v1/public/branches/b1');
      expect(r.role).toBeNull();
      expect(r.key).toBeNull();
      expect(r.out).toEqual(branch);
    });

    it('team is GET /branches/:id/team with the role, and unwraps the list', async () => {
      const r = await read((c) => c.team('b1', 'member'), [teamMember], true);
      expect(r.call.init.method).toBe('GET');
      expect(r.call.url).toBe('http://x:1/api/v1/branches/b1/team');
      expect(r.role).toBe('member');
      expect(r.key).toBeNull();
      expect(r.out).toEqual([teamMember]);
    });

    it('card is GET /branches/:id/staff/:staff/card and unwraps the card', async () => {
      const r = await read((c) => c.card('b1', 's1', 'manager'), { card });
      expect(r.call.init.method).toBe('GET');
      expect(r.call.url).toBe('http://x:1/api/v1/branches/b1/staff/s1/card');
      expect(r.role).toBe('manager');
      expect(r.key).toBeNull();
      expect(r.out).toEqual(card);
    });

    it('myCard is GET /branches/:id/me/card', async () => {
      const r = await read((c) => c.myCard('b1', 'trainer'), { card });
      expect(r.call.init.method).toBe('GET');
      expect(r.call.url).toBe('http://x:1/api/v1/branches/b1/me/card');
      expect(r.role).toBe('trainer');
      expect(r.key).toBeNull();
      expect(r.out).toEqual(card);
    });

    it('saveCard is PATCH .../card with the body, the role and a key (the given one when passed)', async () => {
      const body = { bio: 'hi', expected_version: 2 };
      const r = await read((c) => c.saveCard('b1', 's1', body, 'trainer', { idempotencyKey: 'k'.repeat(20) }), { card });
      expect(r.call.init.method).toBe('PATCH');
      expect(r.call.url).toBe('http://x:1/api/v1/branches/b1/staff/s1/card');
      expect(JSON.parse(String(r.call.init.body))).toEqual(body);
      expect(r.role).toBe('trainer');
      expect(r.key).toBe('k'.repeat(20));
      expect(r.out).toEqual(card);
    });

    it('addCertificate is POST .../certificates and returns the certificate with the card', async () => {
      const body = { title: 'T', file_media_id: 'f', preview_media_id: 'p' };
      const r = await read((c) => c.addCertificate('b1', 's1', body, 'trainer'), { certificate, card });
      expect(r.call.init.method).toBe('POST');
      expect(r.call.url).toBe('http://x:1/api/v1/branches/b1/staff/s1/card/certificates');
      expect(JSON.parse(String(r.call.init.body))).toEqual(body);
      expect(r.role).toBe('trainer');
      expect(r.key).toMatch(KEY);
      expect(r.out).toEqual({ certificate, card });
    });

    it('patchCertificate is PATCH .../certificates/:id and unwraps the card', async () => {
      const body = { title: 'New', expected_version: 1 };
      const r = await read((c) => c.patchCertificate('b1', 's1', 'c1', body, 'manager'), { card });
      expect(r.call.init.method).toBe('PATCH');
      expect(r.call.url).toBe('http://x:1/api/v1/branches/b1/staff/s1/card/certificates/c1');
      expect(JSON.parse(String(r.call.init.body))).toEqual(body);
      expect(r.role).toBe('manager');
      expect(r.key).toMatch(KEY);
      expect(r.out).toEqual(card);
    });

    it('removeCertificate is POST .../certificates/:id/remove and unwraps the card', async () => {
      const body = { expected_version: 1, reason: 'wrong file' };
      const r = await read((c) => c.removeCertificate('b1', 's1', 'c1', body, 'manager'), { card });
      expect(r.call.init.method).toBe('POST');
      expect(r.call.url).toBe('http://x:1/api/v1/branches/b1/staff/s1/card/certificates/c1/remove');
      expect(JSON.parse(String(r.call.init.body))).toEqual(body);
      expect(r.role).toBe('manager');
      expect(r.key).toMatch(KEY);
      expect(r.out).toEqual(card);
    });

    it('setVisibility is POST .../visibility and unwraps the card', async () => {
      const body = { target: 'photo' as const, hidden: true, reason: 'blurry', expected_version: 2 };
      const r = await read((c) => c.setVisibility('b1', 's1', body, 'manager'), { card });
      expect(r.call.init.method).toBe('POST');
      expect(r.call.url).toBe('http://x:1/api/v1/branches/b1/staff/s1/card/visibility');
      expect(JSON.parse(String(r.call.init.body))).toEqual(body);
      expect(r.role).toBe('manager');
      expect(r.key).toMatch(KEY);
      expect(r.out).toEqual(card);
    });

    it('reserveUpload is POST /branches/:id/media-uploads and returns the upload', async () => {
      const body = { purpose: 'staff_photo' as const, content_type: 'image/png' as const, byte_size: 100 };
      const upload = { media_id: 'm9', upload_url: 'https://up/x', expires_at: '2026-10-25T00:15:00Z' };
      const r = await read((c) => c.reserveUpload('b1', body, 'trainer'), upload);
      expect(r.call.init.method).toBe('POST');
      expect(r.call.url).toBe('http://x:1/api/v1/branches/b1/media-uploads');
      expect(JSON.parse(String(r.call.init.body))).toEqual(body);
      expect(r.role).toBe('trainer');
      expect(r.key).toMatch(KEY);
      expect(r.out).toEqual(upload);
    });

    it('saveBranchInfo is PUT .../branch-info; an omitted background_media_id stays off the wire', async () => {
      const body = {
        address_he: 'x',
        address_en: 'x',
        customer_service_phone_e164: null,
        whatsapp_phone_e164: '+972500000009',
        expected_version: 3,
      };
      const r = await read((c) => c.saveBranchInfo('b1', body, 'manager', { idempotencyKey: 'k'.repeat(20) }), { branch });
      expect(r.call.init.method).toBe('PUT');
      expect(r.call.url).toBe('http://x:1/api/v1/branches/b1/branch-info');
      expect(JSON.parse(String(r.call.init.body))).toEqual(body);
      expect(r.role).toBe('manager');
      expect(r.key).toBe('k'.repeat(20));
      expect(r.out).toEqual(branch);
    });

    it('saveBranchLocation is PUT .../branch-info/location and unwraps the branch', async () => {
      const body = { location: { lat: 32.07, lng: 34.78 }, expected_version: 3 };
      const r = await read((c) => c.saveBranchLocation('b1', body, 'manager'), { branch });
      expect(r.call.init.method).toBe('PUT');
      expect(r.call.url).toBe('http://x:1/api/v1/branches/b1/branch-info/location');
      expect(JSON.parse(String(r.call.init.body))).toEqual(body);
      expect(r.role).toBe('manager');
      expect(r.key).toMatch(KEY);
      expect(r.out).toEqual(branch);
    });

    it('saveBranchGallery is PUT .../branch-info/gallery and unwraps the branch', async () => {
      const body = { media_ids: ['3f2c1d4e-5a6b-4c7d-8e9f-0a1b2c3d4e5f'], expected_version: 3 };
      const r = await read((c) => c.saveBranchGallery('b1', body, 'manager'), { branch });
      expect(r.call.init.method).toBe('PUT');
      expect(r.call.url).toBe('http://x:1/api/v1/branches/b1/branch-info/gallery');
      expect(JSON.parse(String(r.call.init.body))).toEqual(body);
      expect(r.role).toBe('manager');
      expect(r.key).toMatch(KEY);
      expect(r.out).toEqual(branch);
    });

    it('a card from an older server without media_complete reads as complete', async () => {
      const { media_complete: _drop, ...older } = card;
      const r = await read((c) => c.card('b1', 's1', 'member'), { card: older });
      expect((r.out as { media_complete: boolean }).media_complete).toBe(true);
    });
  });
});

describe('appointment client (plan 18)', () => {
  const ID = '3f2c1d4e-5a6b-4c7d-8e9f-0a1b2c3d4e5f';
  const appt = (n: number) => ({
    id: `a${n}`,
    branch_id: 'b1',
    member: { id: ID },
    couple_id: null,
    partner_member_id: null,
    partner_display_name: null,
    provider: { staff_id: ID, kind: 'trainer' },
    type: { id: ID, name_he: 'x', name_en: null, color: '#ffd400' },
    colour: { key: 'blue', source: 'default' },
    starts_at: '2026-11-01T07:00:00Z',
    ends_at: '2026-11-01T08:00:00Z',
    duration_minutes: 60,
    status: 'confirmed',
    version: 1,
    unfunded_legacy: false,
    history: false,
    allowed_actions: [],
  });
  const problemBody = (extra: Record<string, unknown>) => ({
    type: 't',
    title: 'x',
    status: 409,
    code: 'X',
    detail: 'd',
    request_id: 'r',
    ...extra,
  });

  it('calendar follows next_cursor until has_more is false', async () => {
    const pages = [
      { data: [appt(1), appt(2)], page: { next_cursor: 'c1', has_more: true, as_of: 'a' }, request_id: 'r' },
      { data: [appt(3)], page: { next_cursor: null, has_more: false, as_of: 'a' }, request_id: 'r' },
    ];
    let i = 0;
    const { client, calls } = setup(() => json(pages[i++]));
    const out = await client.calendar('b1', 'manager', { from: '2026-11-01T00:00:00Z', to: '2026-11-02T00:00:00Z' });
    expect(out).toHaveLength(3);
    expect(calls).toHaveLength(2);
    expect(calls[0]!.url).toContain('limit=100');
    expect(calls[1]!.url).toContain('cursor=c1');
  });

  it('appointmentsInRange asks for confirmed rows of every view and follows next_cursor', async () => {
    const pages = [
      { data: [appt(1)], page: { next_cursor: 'c1', has_more: true, as_of: 'a' }, request_id: 'r' },
      { data: [appt(2)], page: { next_cursor: null, has_more: false, as_of: 'a' }, request_id: 'r' },
    ];
    let i = 0;
    const { client, calls } = setup(() => json(pages[i++]));
    const out = await client.appointmentsInRange('b1', 'member', { from: '2026-11-01T00:00:00Z', to: '2026-12-01T00:00:00Z' });
    expect(out).toHaveLength(2);
    expect(calls).toHaveLength(2);
    expect(calls[0]!.url).toContain('/branches/b1/appointments?');
    expect(calls[0]!.url).toContain('view=all');
    expect(calls[0]!.url).toContain('status=confirmed');
    expect(calls[0]!.url).toContain('from=2026-11-01');
    expect(calls[0]!.url).toContain('to=2026-12-01');
    expect(calls[1]!.url).toContain('cursor=c1');
  });

  it('book sends idempotency-key from the given mutation', async () => {
    const { client, calls } = setup(() => json({ data: appt(1), request_id: 'r' }, 201));
    await client.book(
      'b1',
      { provider_staff_id: ID, appointment_type_id: ID, starts_at: '2026-11-01T07:00:00Z' },
      'manager',
      { idempotencyKey: 'k1' },
    );
    expect(headers(calls[0]!).get('idempotency-key')).toBe('k1');
    expect(calls[0]!.url).toBe('http://x:1/api/v1/branches/b1/appointments');
  });

  it('book problem carries overlapConfirmation and conflicts', async () => {
    const { client } = setup(() =>
      json(
        problemBody({
          code: 'MEMBER_OVERLAP_CONFIRMATION_REQUIRED',
          overlap_confirmation: 'tok',
          conflicts: [{ starts_at: '2026-11-01T07:00:00Z', ends_at: '2026-11-01T08:00:00Z' }],
        }),
        409,
      ),
    );
    const e = await client
      .book('b1', { provider_staff_id: ID, appointment_type_id: ID, starts_at: '2026-11-01T07:00:00Z' }, 'receptionist')
      .catch((x: unknown) => x);
    expect(e).toBeInstanceOf(ApiProblem);
    expect((e as ApiProblem).overlapConfirmation).toBe('tok');
    expect((e as ApiProblem).conflicts.length).toBe(1);
  });

  it('book problem carries the assigned consultant of CONSULTANT_CONFIRMATION_REQUIRED', async () => {
    const { client } = setup(() =>
      json(problemBody({ code: 'CONSULTANT_CONFIRMATION_REQUIRED', assigned_consultant: { staff_id: ID, display_name: 'Noa' } }), 409),
    );
    const e = await client
      .book('b1', { provider_staff_id: ID, appointment_type_id: ID, starts_at: '2026-11-01T07:00:00Z' }, 'receptionist')
      .catch((x: unknown) => x);
    expect((e as ApiProblem).code).toBe('CONSULTANT_CONFIRMATION_REQUIRED');
    expect((e as ApiProblem).assignedConsultant).toEqual({ staff_id: ID, display_name: 'Noa' });
  });

  it('book sends other_consultant_confirmed', async () => {
    const { client, calls } = setup(() => json({ data: appt(1), request_id: 'r' }, 201));
    await client.book(
      'b1',
      { provider_staff_id: ID, appointment_type_id: ID, starts_at: '2026-11-01T07:00:00Z', other_consultant_confirmed: true },
      'receptionist',
    );
    expect(JSON.parse(String(calls[0]!.init.body))).toMatchObject({ other_consultant_confirmed: true });
  });

  it('cancel VERSION_CONFLICT carries currentVersion', async () => {
    const { client } = setup(() => json(problemBody({ code: 'VERSION_CONFLICT', current_version: 4 }), 409));
    const e = await client
      .cancelAppointment('b1', 'a1', { expected_version: 3, confirmed: true, reason: 'r' }, 'manager')
      .catch((x: unknown) => x);
    expect((e as ApiProblem).currentVersion).toBe(4);
    expect((e as ApiProblem).conflicts).toEqual([]);
  });

  it('availability encodes from/to and member_id in the query', async () => {
    const body = {
      data: {
        provider_staff_id: ID,
        appointment_type_id: ID,
        duration_minutes: 60,
        timezone: 'Asia/Jerusalem',
        from: 'f',
        to: 't',
        free_windows: [],
        eligibility: { bookable: true, reason_codes: [] },
      },
      request_id: 'r',
    };
    const { client, calls } = setup(() => json(body));
    await client.availability('b1', 'receptionist', {
      provider_staff_id: ID,
      appointment_type_id: ID,
      from: '2026-11-01T00:00:00+02:00',
      to: '2026-11-02T00:00:00Z',
      member_id: ID,
      exclude_appointment_id: ID,
    });
    const u = new URL(calls[0]!.url);
    expect(u.pathname).toBe('/api/v1/branches/b1/availability');
    expect(u.searchParams.get('exclude_appointment_id')).toBe(ID);
    expect(u.searchParams.get('from')).toBe('2026-11-01T00:00:00+02:00');
    expect(u.searchParams.get('to')).toBe('2026-11-02T00:00:00Z');
    expect(u.searchParams.get('member_id')).toBe(ID);
    expect(calls[0]!.url).toContain('from=2026-11-01T00%3A00%3A00%2B02%3A00');
  });
});

describe('appointment action client (plan 19)', () => {
  const ID = '3f2c1d4e-5a6b-4c7d-8e9f-0a1b2c3d4e5f';
  const slots = [{ id: ID, weekday: 1, local_time: '19:00', duration_minutes: 60 }];
  const series = {
    id: ID,
    version: 1,
    member_id: ID,
    member_name: 'Dana',
    partner_member_id: null,
    partner_name: null,
    appointment_type_id: ID,
    books_from: '2027-01-03',
    state: 'active',
    stop_reason: null,
    slots,
  };
  const partner = { member_id: ID, display_name: 'Dana' };
  const couple = { id: ID, member_a: partner, member_b: partner, linked_at: 'x', unlinked_at: null, version: 1 };
  const memberCard = {
    id: ID, branch_id: 'b1', display_name: 'Dana', form_of_address: null, phone_e164: '+972501234567', active: true,
    membership_expires_on: null, membership_current: true, bookable: true, admission_state: 'registered',
    assigned_trainer: null, credit: null, couples_credit: null, counselling_credit: null, assigned_consultant: null,
    couple_id: null, partner: null, version: 1,
  };
  const wrap = (data: unknown, status = 200) => json({ data, request_id: 'r' }, status);

  it('standingSeries unwraps the series array and sends the acting role', async () => {
    const { client, calls } = setup(() => wrap({ series: [series] }));
    const out = await client.standingSeries('b1', 'p1', 'trainer');
    expect(out).toHaveLength(1);
    expect(calls[0]!.init.method).toBe('GET');
    expect(calls[0]!.url).toBe('http://x:1/api/v1/branches/b1/providers/p1/standing-series');
    expect(headers(calls[0]!).get('x-acting-role')).toBe('trainer');
  });

  it('createSeries, changeSeries and stopSeries use their method and path with a key', async () => {
    const { client, calls } = setup(() => wrap({ series, occurrences: [], cancelled: [] }));
    const slot = { weekday: 1, local_time: '19:00' };
    await client.createSeries('b1', 'p1', { member_id: ID, appointment_type_id: ID, slots: [slot] }, 'manager', { idempotencyKey: 'k1' });
    await client.changeSeries('b1', 'p1', 's1', { expected_version: 1, slots: [slot] }, 'manager', { idempotencyKey: 'k2' });
    await client.stopSeries('b1', 'p1', 's1', { expected_version: 2, booked_future: 'cancel' }, 'manager', { idempotencyKey: 'k3' });
    expect(calls.map((c) => [c.init.method, new URL(c.url).pathname])).toEqual([
      ['POST', '/api/v1/branches/b1/providers/p1/standing-series'],
      ['PUT', '/api/v1/branches/b1/providers/p1/standing-series/s1'],
      ['POST', '/api/v1/branches/b1/providers/p1/standing-series/s1/stop'],
    ]);
    expect(calls.map((c) => headers(c).get('idempotency-key'))).toEqual(['k1', 'k2', 'k3']);
    expect(headers(calls[2]!).get('x-acting-role')).toBe('manager');
  });

  it('changeDuration PATCHes /duration and returns the appointment', async () => {
    const appt = {
      id: 'a1', branch_id: 'b1', member: { id: ID }, couple_id: null, partner_member_id: null, partner_display_name: null,
      provider: { staff_id: ID, kind: 'trainer' }, type: { id: ID, name_he: 'x', name_en: null, color: '#ffd400' },
      colour: { key: 'blue', source: 'default' },
      starts_at: '2026-11-01T07:00:00Z', ends_at: '2026-11-01T08:30:00Z', duration_minutes: 90, status: 'confirmed',
      version: 2, unfunded_legacy: false, history: false, allowed_actions: [],
    };
    const { client, calls } = setup(() => wrap(appt));
    const out = await client.changeDuration('b1', 'a1', { duration_minutes: 90, expected_version: 1, confirmed: true, reason: 'r' }, 'trainer', { idempotencyKey: 'k' });
    expect(out.duration_minutes).toBe(90);
    expect(calls[0]!.init.method).toBe('PATCH');
    expect(calls[0]!.url).toBe('http://x:1/api/v1/branches/b1/appointments/a1/duration');
    expect(headers(calls[0]!).get('idempotency-key')).toBe('k');
  });

  it('couple, linkCouple and unlinkCouple', async () => {
    const { client, calls } = setup(() => wrap(couple));
    expect((await client.couple('b1', 'c1', 'consultant')).id).toBe(ID);
    const { client: c1, calls: calls1 } = setup(() => wrap({ couple, members: [memberCard, memberCard] }, 201));
    const linked = await c1.linkCouple('b1', { member_ids: [ID, ID], expected_member_versions: [1, 2] }, 'consultant', { idempotencyKey: 'k1' });
    expect(linked.couple.id).toBe(ID);
    expect(calls1.map((c) => [c.init.method, new URL(c.url).pathname])).toEqual([['POST', '/api/v1/branches/b1/couples']]);
    expect(JSON.parse(calls1[0]!.init.body as string)).toEqual({ member_ids: [ID, ID], expected_member_versions: [1, 2] });
    expect(headers(calls1[0]!).get('idempotency-key')).toBe('k1');
    expect(headers(calls1[0]!).get('x-acting-role')).toBe('consultant');
    const { client: c2, calls: calls2 } = setup(() => wrap({ couple, members: [memberCard, memberCard] }));
    await c2.unlinkCouple('b1', 'c1', { reason: 'r', expected_version: 1 }, 'manager', { idempotencyKey: 'k2' });
    expect(calls[0]!.url).toBe('http://x:1/api/v1/branches/b1/couples/c1');
    expect(calls2.map((c) => [c.init.method, new URL(c.url).pathname])).toEqual([['POST', '/api/v1/branches/b1/couples/c1/unlink']]);
    expect(headers(calls2[0]!).get('idempotency-key')).toBe('k2');
    expect(headers(calls2[0]!).get('x-acting-role')).toBe('manager');
  });

  it('the couple link request methods are gone (plan 33, D321)', () => {
    const { client } = setup(() => wrap({}));
    for (const name of ['createCoupleRequest', 'withdrawCoupleRequest', 'deskAnswerCoupleRequest', 'myCoupleRequests', 'confirmCoupleRequest', 'declineCoupleRequest']) {
      expect(name in client, name).toBe(false);
    }
  });

  it('listPackages, createPackage and extendPackageExpiry (plan 21)', async () => {
    const pkg = {
      id: ID, member_id: ID, count: 5, used: 1, remaining: 4, expires_on: null, expired_now: false, price_per_workout_minor: null,
      kind: 'counselling', couple_purchase_id: null, purchased_at: null, version: 1,
    };
    const page = { data: [pkg], page: { next_cursor: null, has_more: false, as_of: 'a' }, request_id: 'r' };
    let n = 0;
    const { client, calls } = setup(() => (n++ === 0 ? json(page) : wrap({ package: pkg, member: memberCard }, 201)));
    const listed = await client.listPackages('b1', 'm1', 'receptionist');
    expect(listed.map((p) => p.kind)).toEqual(['counselling']);
    expect(new URL(calls[0]!.url).pathname).toBe('/api/v1/branches/b1/members/m1/packages');
    expect(headers(calls[0]!).get('x-acting-role')).toBe('receptionist');
    const created = await client.createPackage('b1', 'm1', { kind: 'counselling', count: 5, expected_member_version: 1 }, 'receptionist', {
      idempotencyKey: 'k1',
    });
    expect('package' in created && created.package.kind).toBe('counselling');
    expect(calls[1]!.init.method).toBe('POST');
    expect(headers(calls[1]!).get('idempotency-key')).toBe('k1');
    expect(JSON.parse(String(calls[1]!.init.body))).toEqual({ kind: 'counselling', count: 5, expected_member_version: 1 });
    const { client: c2, calls: calls2 } = setup(() => wrap(pkg));
    const extended = await c2.extendPackageExpiry('b1', 'm1', 'p1', { expires_on: '2027-06-01', expected_version: 1, reason: 'r' }, 'manager', {
      idempotencyKey: 'k2',
    });
    expect(extended.id).toBe(ID);
    expect(new URL(calls2[0]!.url).pathname).toBe('/api/v1/branches/b1/members/m1/packages/p1/extend-expiry');
    expect(headers(calls2[0]!).get('x-acting-role')).toBe('manager');
  });

  it('registerMember returns the card with restored (D500): true when a hidden client card came back', async () => {
    const { client } = setup(() => wrap({ ...memberCard, restored: true }, 200));
    const card = await client.registerMember('b1', { display_name: 'N', phone_e164: '+972521234567', client_number: '12345' }, 'receptionist');
    expect(card.restored).toBe(true);
    expect(card.id).toBe(memberCard.id);
  });

  it('a staff write the client move has to confirm carries the client of CLIENT_MOVE_CONFIRMATION_REQUIRED (D500)', async () => {
    const { client } = setup(() =>
      json(
        {
          type: 't', title: 'x', status: 409, code: 'CLIENT_MOVE_CONFIRMATION_REQUIRED', detail: 'd', request_id: 'r',
          client: { member_id: 'm9', name: 'Dana', workouts_left: 3 },
        },
        409,
      ),
    );
    const e = await client
      .createStaff('b1', { phone_e164: '+972501234567', roles: ['trainer'] }, 'manager')
      .catch((x: unknown) => x);
    expect(e).toBeInstanceOf(ApiProblem);
    expect((e as ApiProblem).code).toBe('CLIENT_MOVE_CONFIRMATION_REQUIRED');
    expect((e as ApiProblem).client).toEqual({ member_id: 'm9', name: 'Dana', workouts_left: 3 });
  });

  it('createStaff, setStaffAccess and changeStaffRoles send move_client when given (D500)', async () => {
    const row = { staff_id: 's1', staff_number: 1, display_name: 'A', phone_e164: null, state: 'active', roles: ['trainer'], version: 1 };
    const { client, calls } = setup(() => wrap(row));
    await client.createStaff('b1', { phone_e164: '+972501234567', roles: ['trainer'], move_client: true }, 'manager');
    await client.setStaffAccess('b1', 's1', { access: 'on', expected_version: 2, move_client: true }, 'manager');
    await client.changeStaffRoles('b1', 's1', { add: ['trainer'], remove: [], reason: 'r', expected_version: 1, move_client: true }, 'manager');
    expect(calls.map((c) => JSON.parse(c.init.body as string).move_client)).toEqual([true, true, true]);
  });

  it('the member administration writes send the method, path, body and key (plan 38)', async () => {
    const { client, calls } = setup(() => wrap({ ...memberCard, restored: false }));
    const k = (i: number) => ({ idempotencyKey: `k${i}` });
    await client.registerMember('b1', { display_name: 'N', phone_e164: '+972521234567', client_number: '12345' }, 'receptionist', k(1));
    await client.updateClientNumber('b1', 'm1', { client_number: '23456', reason: 'r', expected_member_version: 2 }, 'manager', k(2));
    await client.setMemberActivity('b1', 'm1', { active: true, expected_version: 2, reason: 'r' }, 'manager', k(3));
    await client.setMembershipExpiry('b1', 'm1', { expires_on: null, expected_version: 2, reason: 'r' }, 'manager', k(4));
    const want: [string, string, unknown][] = [
      ['POST', '/api/v1/branches/b1/members', { display_name: 'N', phone_e164: '+972521234567', client_number: '12345' }],
      ['PATCH', '/api/v1/branches/b1/members/m1/client-number', { client_number: '23456', reason: 'r', expected_member_version: 2 }],
      ['POST', '/api/v1/branches/b1/members/m1/activity', { active: true, expected_version: 2, reason: 'r' }],
      ['POST', '/api/v1/branches/b1/members/m1/membership-expiry', { expires_on: null, expected_version: 2, reason: 'r' }],
    ];
    want.forEach(([method, path, body], i) => {
      expect(calls[i]!.init.method).toBe(method);
      expect(new URL(calls[i]!.url).pathname).toBe(path);
      expect(headers(calls[i]!).get('idempotency-key')).toBe(`k${i + 1}`);
      expect(JSON.parse(String(calls[i]!.init.body))).toEqual(body);
    });
    expect(String(calls[3]!.init.body)).toContain('"expires_on":null');
  });

  it('the names writes send PATCH, path, body and key (L16)', async () => {
    const { client, calls } = setup(() => wrap(memberCard));
    await client.updateMemberNames('b1', 'm1', { name_he: 'דנה לוי', name_en: null, expected_member_version: 2 }, 'manager', { idempotencyKey: 'k1' });
    const row = { staff_id: 's1', staff_number: 1, display_name: 'A', phone_e164: null, state: 'active', roles: ['trainer'], version: 1 };
    const { client: c2, calls: w } = setup(() => wrap(row));
    await c2.updateStaffNames('b1', 's1', { name_he: null, name_en: 'Tali', expected_version: 1 }, 'manager', { idempotencyKey: 'k2' });
    expect([calls[0]!.init.method, new URL(calls[0]!.url).pathname]).toEqual(['PATCH', '/api/v1/branches/b1/members/m1/names']);
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({ name_he: 'דנה לוי', name_en: null, expected_member_version: 2 });
    expect(headers(calls[0]!).get('idempotency-key')).toBe('k1');
    expect([w[0]!.init.method, new URL(w[0]!.url).pathname]).toEqual(['PATCH', '/api/v1/branches/b1/staff/s1/names']);
    expect(JSON.parse(String(w[0]!.init.body))).toEqual({ name_he: null, name_en: 'Tali', expected_version: 1 });
    expect(headers(w[0]!).get('x-acting-role')).toBe('manager');
  });

  it('the details writes send PATCH, path, body and key (D467)', async () => {
    const { client, calls } = setup(() => wrap(memberCard));
    await client.updateMemberDetails('b1', 'm1', { gender: 'female', birth_date: '2000-06-15', expected_version: 2 }, 'receptionist', { idempotencyKey: 'k1' });
    const row = { staff_id: 's1', staff_number: 1, display_name: 'A', phone_e164: null, state: 'active', roles: ['trainer'], version: 1 };
    const { client: c2, calls: w } = setup(() => wrap(row));
    await c2.updateStaffDetails('b1', 's1', { gender: null, birth_date: null, expected_version: 1 }, 'manager', { idempotencyKey: 'k2' });
    expect([calls[0]!.init.method, new URL(calls[0]!.url).pathname]).toEqual(['PATCH', '/api/v1/branches/b1/members/m1/details']);
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({ gender: 'female', birth_date: '2000-06-15', expected_version: 2 });
    expect(headers(calls[0]!).get('idempotency-key')).toBe('k1');
    expect([w[0]!.init.method, new URL(w[0]!.url).pathname]).toEqual(['PATCH', '/api/v1/branches/b1/staff/s1/details']);
    expect(JSON.parse(String(w[0]!.init.body))).toEqual({ gender: null, birth_date: null, expected_version: 1 });
    expect(headers(w[0]!).get('x-acting-role')).toBe('manager');
  });

  it('members sends phone_e164 and active=false (plan 38)', async () => {
    const { client, calls } = setup(() => json({ data: [], page: { next_cursor: null, has_more: false, as_of: 'a' }, request_id: 'r' }));
    await client.members('b1', 'manager', { phone_e164: '+972521234567', active: false });
    const q = new URL(calls[0]!.url).search;
    expect(q).toContain('phone_e164=%2B972521234567');
    expect(q).toContain('active=false');
  });

  it('members sends with_workouts=true (D472)', async () => {
    const { client, calls } = setup(() => json({ data: [], page: { next_cursor: null, has_more: false, as_of: 'a' }, request_id: 'r' }));
    await client.members('b1', 'trainer', { assigned_trainer_id: 't1', with_workouts: true });
    expect(new URL(calls[0]!.url).searchParams.get('with_workouts')).toBe('true');
    await client.members('b1', 'trainer', { assigned_trainer_id: 't1' });
    expect(new URL(calls[1]!.url).searchParams.has('with_workouts')).toBe(false);
  });

  it('memberPhotos GETs members/photos with the ids as one comma list (D471)', async () => {
    const entry = { member_id: 'm1', url: 'https://x/a?t=1', small_url: null, expires_at: '2026-11-21T10:00:00Z' };
    const { client, calls } = setup(() => json({ data: [entry], page: { next_cursor: null, has_more: false, as_of: 'a' }, request_id: 'r' }));
    const out = await client.memberPhotos('b1', ['m1', 'm2'], 'manager');
    expect(new URL(calls[0]!.url).pathname).toBe('/api/v1/branches/b1/members/photos');
    expect(new URL(calls[0]!.url).searchParams.get('ids')).toBe('m1,m2');
    expect(headers(calls[0]!).get('x-acting-role')).toBe('manager');
    expect(out.data).toEqual([entry]);
  });

  it('consultantAssignments GETs the list and reassignConsultant POSTs consultant-assignments', async () => {
    const row = {
      id: ID, member_id: ID, consultant_staff_id: ID, consultant_display_name: 'C', valid_from: '2027-01-03', valid_until: null, reason: 'r',
    };
    const { client, calls } = setup(() => json({ data: [row], page: { next_cursor: null, has_more: false, as_of: 'a' }, request_id: 'r' }));
    const list = await client.consultantAssignments('b1', 'm1', 'receptionist');
    expect(list[0]!.consultant_staff_id).toBe(ID);
    expect(new URL(calls[0]!.url).pathname).toBe('/api/v1/branches/b1/members/m1/consultant-assignments');
    expect(headers(calls[0]!).get('x-acting-role')).toBe('receptionist');

    const { client: c2, calls: calls2 } = setup(() => wrap(memberCard));
    const out = await c2.reassignConsultant('b1', 'm1', { consultant_staff_id: ID, expected_member_version: 1, reason: 'r' }, 'receptionist', { idempotencyKey: 'k' });
    expect(out.id).toBe(memberCard.id);
    expect(calls2[0]!.init.method).toBe('POST');
    expect(calls2[0]!.url).toBe('http://x:1/api/v1/branches/b1/members/m1/consultant-assignments');
    expect(headers(calls2[0]!).get('idempotency-key')).toBe('k');
  });

  it('reassignTrainer POSTs trainer-assignments', async () => {
    const assignment = {
      id: ID, member_id: ID, trainer_staff_id: ID, trainer_display_name: 'T', valid_from: '2027-01-03', valid_until: null, reason: 'r',
    };
    const { client, calls } = setup(() => wrap({ assignment, member: memberCard }));
    const out = await client.reassignTrainer('b1', 'm1', { trainer_staff_id: ID, expected_member_version: 1, reason: 'r' }, 'consultant', { idempotencyKey: 'k' });
    expect(out.assignment.trainer_staff_id).toBe(ID);
    expect(calls[0]!.init.method).toBe('POST');
    expect(calls[0]!.url).toBe('http://x:1/api/v1/branches/b1/members/m1/trainer-assignments');
    expect(headers(calls[0]!).get('idempotency-key')).toBe('k');
  });
  describe('credit requests and free workouts (plan 34)', () => {
    const req = {
      id: 'r1', kind: 'free_workout', state: 'open', member: { member_id: ID, display_name: 'M' }, partner: null, workout_kind: 'personal',
      appointment: null, reason: 'x', requested_by: { staff_id: ID, display_name: 'S' }, requested_role: 'trainer', decided_by: null,
      decision_note: null, created_at: '2026-11-01T08:00:00Z', decided_at: null, sale_id: null, version: 1,
    };
    const path = (c: Recorded) => new URL(c.url).pathname + new URL(c.url).search;

    it('creditRequests unwraps the list and sends state and role', async () => {
      const { client, calls } = setup(() => wrap({ requests: [req] }));
      const out = await client.creditRequests('b1', 'manager', { state: 'approved' });
      expect(out).toHaveLength(1);
      expect([calls[0]!.init.method, path(calls[0]!)]).toEqual(['GET', '/api/v1/branches/b1/credit-requests?state=approved']);
      expect(headers(calls[0]!).get('x-acting-role')).toBe('manager');
    });

    it('creditRequest reads one row', async () => {
      const { client, calls } = setup(() => wrap(req));
      expect((await client.creditRequest('b1', 'r1', 'manager')).id).toBe('r1');
      expect([calls[0]!.init.method, path(calls[0]!)]).toEqual(['GET', '/api/v1/branches/b1/credit-requests/r1']);
      expect(headers(calls[0]!).get('x-acting-role')).toBe('manager');
    });

    it('approve, reject and withdraw POST their body with a key and the role', async () => {
      const { client, calls } = setup(() => wrap(req));
      await client.approveCreditRequest('b1', 'r1', { expected_version: 1, note: 'ok' }, 'manager', { idempotencyKey: 'k1' });
      await client.rejectCreditRequest('b1', 'r1', { expected_version: 1, note: 'no' }, 'manager', { idempotencyKey: 'k2' });
      await client.withdrawCreditRequest('b1', 'r1', { expected_version: 1 }, 'trainer', { idempotencyKey: 'k3' });
      expect(calls.map((c) => [c.init.method, path(c)])).toEqual([
        ['POST', '/api/v1/branches/b1/credit-requests/r1/approve'],
        ['POST', '/api/v1/branches/b1/credit-requests/r1/reject'],
        ['POST', '/api/v1/branches/b1/credit-requests/r1/withdraw'],
      ]);
      expect(calls.map((c) => JSON.parse(c.init.body as string))).toEqual([
        { expected_version: 1, note: 'ok' }, { expected_version: 1, note: 'no' }, { expected_version: 1 },
      ]);
      expect(calls.map((c) => headers(c).get('idempotency-key'))).toEqual(['k1', 'k2', 'k3']);
      expect(calls.map((c) => headers(c).get('x-acting-role'))).toEqual(['manager', 'manager', 'trainer']);
    });

    it('requestFreeWorkout POSTs the request', async () => {
      const { client, calls } = setup(() => wrap(req, 201));
      await client.requestFreeWorkout('b1', 'm1', { kind: 'personal', reason: 'why' }, 'receptionist', { idempotencyKey: 'k' });
      expect([calls[0]!.init.method, path(calls[0]!)]).toEqual(['POST', '/api/v1/branches/b1/members/m1/free-workout-requests']);
      expect(JSON.parse(calls[0]!.init.body as string)).toEqual({ kind: 'personal', reason: 'why' });
      expect(headers(calls[0]!).get('idempotency-key')).toBe('k');
      expect(headers(calls[0]!).get('x-acting-role')).toBe('receptionist');
    });

    it('giveFreeWorkout POSTs and returns the package result', async () => {
      const pkg = {
        id: ID, member_id: ID, count: 1, used: 0, remaining: 1, expires_on: null, expired_now: false, price_per_workout_minor: null,
        kind: 'personal', couple_purchase_id: null, purchased_at: null, version: 1,
      };
      const { client, calls } = setup(() => wrap({ package: pkg, member: memberCard }, 201));
      const out = await client.giveFreeWorkout('b1', 'm1', { kind: 'personal', reason: 'r', expected_member_version: 1 }, 'manager', { idempotencyKey: 'k' });
      expect('package' in out && out.package.id).toBe(ID);
      expect([calls[0]!.init.method, path(calls[0]!)]).toEqual(['POST', '/api/v1/branches/b1/members/m1/free-workouts']);
      expect(headers(calls[0]!).get('idempotency-key')).toBe('k');
      expect(headers(calls[0]!).get('x-acting-role')).toBe('manager');
    });
    describe('sales (plan 35)', () => {
      const entry = { price_id: 'p1', kind: 'personal', size: 12, level: 2, price_minor: 210000, version: 1 };
      const kt = { packages: 0, workouts: 0 };

      it('createPrice, updatePrice and retirePrice send their body, role and a key', async () => {
        const { client, calls } = setup(() => wrap(entry));
        await client.createPrice('b1', { kind: 'personal', size: 12, level: 2, price_minor: 210000, reason: 'r' }, 'chain_admin', { idempotencyKey: 'k1' });
        await client.updatePrice('b1', 'p1', { price_minor: 200000, reason: 'r', expected_version: 1 }, 'chain_admin', { idempotencyKey: 'k2' });
        await client.retirePrice('b1', 'p1', { reason: 'r', expected_version: 1 }, 'chain_admin', { idempotencyKey: 'k3' });
        expect(calls.map((c) => [c.init.method, path(c)])).toEqual([
          ['POST', '/api/v1/branches/b1/price-list'],
          ['PATCH', '/api/v1/branches/b1/price-list/p1'],
          ['POST', '/api/v1/branches/b1/price-list/p1/retire'],
        ]);
        expect(calls.map((c) => JSON.parse(c.init.body as string))).toEqual([
          { kind: 'personal', size: 12, level: 2, price_minor: 210000, reason: 'r' },
          { price_minor: 200000, reason: 'r', expected_version: 1 },
          { reason: 'r', expected_version: 1 },
        ]);
        expect(calls.map((c) => headers(c).get('idempotency-key'))).toEqual(['k1', 'k2', 'k3']);
        expect(calls.map((c) => headers(c).get('x-acting-role'))).toEqual(['chain_admin', 'chain_admin', 'chain_admin']);
      });

      it('staff methods send their method, path, body, role and a key (plan 36)', async () => {
        const row = { staff_id: 's1', staff_number: 1, display_name: 'A', phone_e164: null, state: 'active', roles: ['trainer'], version: 1 };
        const { client, calls } = setup(() => wrap({ staff: [row] }));
        await client.staffList('b1', 'manager');
        const { client: c2, calls: w } = setup(() => wrap(row));
        await c2.createStaff('b1', { display_name: 'A', phone_e164: '+972501234567', roles: ['trainer'] }, 'manager', { idempotencyKey: 'k1' });
        await c2.changeStaffRoles('b1', 's1', { add: ['consultant'], remove: [], reason: 'r', expected_version: 1 }, 'manager', { idempotencyKey: 'k2' });
        await c2.setStaffAccess('b1', 's1', { access: 'off', expected_version: 2 }, 'manager', { idempotencyKey: 'k3' });
        expect([calls[0]!.init.method, path(calls[0]!)]).toEqual(['GET', '/api/v1/branches/b1/staff']);
        expect(headers(calls[0]!).get('x-acting-role')).toBe('manager');
        expect(w.map((c) => [c.init.method, path(c)])).toEqual([
          ['POST', '/api/v1/branches/b1/staff'],
          ['POST', '/api/v1/branches/b1/staff/s1/roles'],
          ['PUT', '/api/v1/branches/b1/staff/s1/access'],
        ]);
        expect(w.map((c) => JSON.parse(c.init.body as string))).toEqual([
          { display_name: 'A', phone_e164: '+972501234567', roles: ['trainer'] },
          { add: ['consultant'], remove: [], reason: 'r', expected_version: 1 },
          { access: 'off', expected_version: 2 },
        ]);
        expect(w.map((c) => headers(c).get('idempotency-key'))).toEqual(['k1', 'k2', 'k3']);
        expect(w.map((c) => headers(c).get('x-acting-role'))).toEqual(['manager', 'manager', 'manager']);
      });

      it('purchases reads the member history with the role', async () => {
        const body = { sales: [], totals: { personal: kt, couples: kt, free_workouts: { personal: 0, couples: 0 } } };
        const { client, calls } = setup(() => wrap(body));
        expect(await client.purchases('b1', 'm1', 'receptionist')).toEqual(body);
        expect([calls[0]!.init.method, path(calls[0]!)]).toEqual(['GET', '/api/v1/branches/b1/members/m1/purchases']);
        expect(headers(calls[0]!).get('x-acting-role')).toBe('receptionist');
      });

      it('monthlyTotals sends from and to', async () => {
        const { client, calls } = setup(() => wrap({ months: [] }));
        expect(await client.monthlyTotals('b1', { from: '2025-02', to: '2026-01' }, 'manager')).toEqual({ months: [] });
        expect([calls[0]!.init.method, path(calls[0]!)]).toEqual(['GET', '/api/v1/branches/b1/reports/monthly?from=2025-02&to=2026-01']);
        expect(headers(calls[0]!).get('x-acting-role')).toBe('manager');
      });
    });
  });
});
