import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { DomainError } from '@omni/booking-domain';
import { createApp, type AppDeps } from '../src/app.js';
import type { Db } from '../src/db/client.js';
import { mapPgError, PinInvalidError, toProblem } from '../src/http/problem.js';
import { memoryObjectStore } from '../src/media/store.js';
import { DisabledCodeSender } from '../src/verification/code-sender.js';

function testDeps(): AppDeps {
  return {
    env: {
      API_DATABASE_URL: 'postgres://localhost/test',
      SUPABASE_URL: 'http://127.0.0.1:54321',
      SUPABASE_JWT_ISSUER: 'http://127.0.0.1:54321/auth/v1',
      REQUEST_DIGEST_KEY: 'k'.repeat(32),
      PUSH_TOKEN_KEY: Buffer.alloc(32, 7).toString('base64'),
      VERIFY_MODE: 'fake',
      STORAGE_MODE: 'memory',
      WHATSAPP_GRAPH_VERSION: 'v27.0',
      APPLE_ENABLED: false,
    },
    db: {} as Db,
    verifyJwt: async () => {
      throw new DomainError('UNAUTHENTICATED');
    },
    codeSender: new DisabledCodeSender(),
    codeKey: Buffer.alloc(32, 9),
    store: memoryObjectStore(),
    newCode: () => '123456',
  };
}

describe('problem+json mapping', () => {
  let errorLog: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    errorLog = vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => {
    errorLog.mockRestore();
  });

  it('unknown route → 404 problem+json', async () => {
    const app = createApp(testDeps());
    const res = await app.request('/nope');
    expect(res.status).toBe(404);
    expect(res.headers.get('content-type')).toMatch(/^application\/problem\+json/);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.code).toBe('NOT_FOUND');
    expect(body.type).toBe('about:blank');
    expect(body.status).toBe(404);
    expect(body.request_id).toBe(res.headers.get('x-request-id'));
  });

  it('echoes a valid inbound x-request-id and replaces an invalid one', async () => {
    const app = createApp(testDeps());
    const id = crypto.randomUUID();
    const echoed = await app.request('/nope', { headers: { 'x-request-id': id } });
    expect(echoed.headers.get('x-request-id')).toBe(id);
    const replaced = await app.request('/nope', { headers: { 'x-request-id': 'not-a-uuid' } });
    expect(replaced.headers.get('x-request-id')).not.toBe('not-a-uuid');
  });

  it("DomainError('VERSION_CONFLICT') thrown in a route → 409", async () => {
    const app = createApp(testDeps());
    app.get('/_boom', () => {
      throw new DomainError('VERSION_CONFLICT');
    });
    const res = await app.request('/_boom');
    expect(res.status).toBe(409);
    expect(res.headers.get('content-type')).toMatch(/^application\/problem\+json/);
    expect(((await res.json()) as { code: string }).code).toBe('VERSION_CONFLICT');
  });

  it('PinInvalidError → 401 with attempts_left', async () => {
    const res = toProblem(new PinInvalidError(3), 'r1');
    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({ code: 'PIN_INVALID', attempts_left: 3 });
  });

  it('success responses carry request id and no-store', async () => {
    const app = createApp(testDeps());
    app.get('/_ok', (c) => c.json({ ok: true }));
    const res = await app.request('/_ok');
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    expect(res.headers.get('x-request-id')).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('mapPgError maps P0001 messages equal to §6 codes', () => {
    expect(mapPgError({ code: 'P0001', message: 'NO_CREDIT' }).code).toBe('NO_CREDIT');
  });

  it('mapPgError maps 23P01 to SLOT_UNAVAILABLE', () => {
    expect(mapPgError({ code: '23P01' }).code).toBe('SLOT_UNAVAILABLE');
  });

  it('mapPgError maps LEDGER_MISMATCH to INTERNAL_ERROR (an internal guard, never exposed)', () => {
    expect(mapPgError({ code: 'P0001', message: 'LEDGER_MISMATCH' }).code).toBe('INTERNAL_ERROR');
    expect(errorLog).toHaveBeenCalledWith(expect.stringContaining('internal_guard_violation'));
  });

  it('mapPgError maps FUNDING_MISMATCH to INTERNAL_ERROR (500) and hides its name', async () => {
    expect(mapPgError({ code: 'P0001', message: 'FUNDING_MISMATCH' }).code).toBe('INTERNAL_ERROR');
    expect(errorLog).toHaveBeenCalledWith(expect.stringContaining('internal_guard_violation'));
    const app = createApp(testDeps());
    app.get('/_funding', () => {
      throw Object.assign(new Error('FUNDING_MISMATCH'), { code: 'P0001' });
    });
    const res = await app.request('/_funding');
    expect(res.status).toBe(500);
    const text = await res.text();
    expect(JSON.parse(text).code).toBe('INTERNAL_ERROR');
    expect(text).not.toContain('FUNDING');
  });

  it('unknown P0001 message → TEMPORARILY_UNAVAILABLE', () => {
    expect(mapPgError({ code: 'P0001', message: 'SOMETHING_NEW' }).code).toBe('TEMPORARILY_UNAVAILABLE');
  });

  it('STAFF_NUMBER_FIXED and CLIENT_NUMBER_REQUIRED are internal guards: INTERNAL_ERROR, not a retryable 503', () => {
    for (const message of ['STAFF_NUMBER_FIXED', 'CLIENT_NUMBER_REQUIRED']) {
      const err = mapPgError({ code: 'P0001', message });
      expect(err.code, message).toBe('INTERNAL_ERROR');
      expect(errorLog).toHaveBeenCalledWith(expect.stringContaining(message));
    }
  });

  it('an internal guard code becomes INTERNAL_ERROR (500), is logged, and never shows its name', async () => {
    expect(mapPgError({ code: 'P0001', message: 'CHALLENGE_IMMUTABLE' }).code).toBe('INTERNAL_ERROR');
    expect(errorLog).toHaveBeenCalledWith(expect.stringContaining('internal_guard_violation'));
    const app = createApp(testDeps());
    app.get('/_guard', () => {
      throw Object.assign(new Error('CHALLENGE_IMMUTABLE'), { code: 'P0001' });
    });
    const res = await app.request('/_guard');
    expect(res.status).toBe(500);
    const text = await res.text();
    expect(JSON.parse(text).code).toBe('INTERNAL_ERROR');
    expect(text).not.toContain('IMMUTABLE');
  });

  it('42501 permission denied → TEMPORARILY_UNAVAILABLE and does not leak SQL text', async () => {
    const app = createApp(testDeps());
    app.get('/_pg', () => {
      throw Object.assign(new Error('permission denied for table appointments'), { code: '42501' });
    });
    const res = await app.request('/_pg');
    expect(res.status).toBe(503);
    const text = await res.text();
    expect(JSON.parse(text).code).toBe('TEMPORARILY_UNAVAILABLE');
    expect(text).not.toContain('permission');
    expect(text).not.toContain('appointments');
  });

  it('finds the SQLSTATE on a wrapped cause (drizzle wraps driver errors)', () => {
    const wrapped = new Error('Failed query', { cause: { code: '23P01' } });
    expect(mapPgError(wrapped).code).toBe('SLOT_UNAVAILABLE');
  });
});
