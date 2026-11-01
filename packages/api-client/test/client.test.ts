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

describe('api client', () => {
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
    await client.approveDeskRequest('b1', 'r1', { member_id: 'm', staff_id: null }, 'manager').catch(() => undefined);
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
    const e = (await client.verifyPhoneChallenge('c1', { code: '123456' }).catch((x: unknown) => x)) as Error;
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
      phones: { reception: null, customer_service: null, whatsapp: null },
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
        reception_phone_e164: null,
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
