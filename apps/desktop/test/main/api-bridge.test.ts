import { ApiNetworkError, ApiProblem } from '@omni/api-client';
import { describe, expect, it, vi } from 'vitest';
import { createApiBridge, toBridgeResult } from '../../src/main/api-bridge';

describe('api bridge', () => {
  it('unknown method is refused', async () => {
    const me = vi.fn();
    const bridge = createApiBridge(() => ({ me, secretAdminThing: vi.fn() }));
    for (const name of ['secretAdminThing', 'signOut', 'desktopQuickSession', '__proto__', 'constructor', 'toString', '']) {
      const r = await bridge.call(name, []);
      expect(r).toMatchObject({ ok: false, problem: { status: 400, code: 'INVALID_REQUEST' } });
    }
    expect(me).not.toHaveBeenCalled();
  });

  it('args must be an array', async () => {
    const me = vi.fn();
    const bridge = createApiBridge(() => ({ me }));
    expect(await bridge.call('me', 'x')).toMatchObject({ ok: false, problem: { code: 'INVALID_REQUEST' } });
    expect(await bridge.call('me', { length: 0 })).toMatchObject({ ok: false, problem: { code: 'INVALID_REQUEST' } });
    expect(await bridge.call(42, [])).toMatchObject({ ok: false, problem: { code: 'INVALID_REQUEST' } });
    expect(me).not.toHaveBeenCalled();
  });

  it('forwards the arguments and wraps the data', async () => {
    const notifications = vi.fn(async () => ({ data: [], page: { has_more: false } }));
    const bridge = createApiBridge(() => ({ notifications }));
    const r = await bridge.call('notifications', ['b1', 'trainer', { limit: 5 }]);
    expect(notifications).toHaveBeenCalledWith('b1', 'trainer', { limit: 5 });
    expect(r).toEqual({ ok: true, data: { data: [], page: { has_more: false } } });
  });

  it('without a signed-in session the call is UNAUTHENTICATED', async () => {
    const bridge = createApiBridge(() => null);
    expect(await bridge.call('me', [])).toMatchObject({ ok: false, problem: { status: 401, code: 'UNAUTHENTICATED' } });
  });

  it('ApiProblem becomes a serialisable problem', async () => {
    const problem = new ApiProblem({
      status: 429,
      code: 'RATE_LIMITED',
      message: 'GET /api/v1/me failed: RATE_LIMITED',
      retryAfterSeconds: 12,
      fieldErrors: [{ field: 'code', message: 'Wrong.' }],
      requestId: 'req-1',
      conflicts: [{ appointment_id: 'x' } as never],
    });
    const bridge = createApiBridge(() => ({
      me: async () => {
        throw problem;
      },
    }));
    const r = await bridge.call('me', []);
    expect(structuredClone(r)).toEqual(r);
    expect(r).toEqual({
      ok: false,
      problem: {
        status: 429,
        code: 'RATE_LIMITED',
        retryAfterSeconds: 12,
        fieldErrors: [{ field: 'code', message: 'Wrong.' }],
        requestId: 'req-1',
        conflicts: [{ appointment_id: 'x' }],
      },
    });
    expect(JSON.stringify(r)).not.toContain('stack');
  });

  it('omits optional problem keys that are absent', async () => {
    const r = await toBridgeResult(async () => {
      throw new ApiProblem({ status: 404, code: 'NOT_FOUND', message: 'm' });
    });
    expect(r).toEqual({ ok: false, problem: { status: 404, code: 'NOT_FOUND', fieldErrors: [] } });
    expect(Object.keys((r as { problem: object }).problem).sort()).toEqual(['code', 'fieldErrors', 'status']);
  });

  it('network error becomes network: true', async () => {
    const bridge = createApiBridge(() => ({
      me: async () => {
        throw new ApiNetworkError('Timeout on GET /api/v1/me');
      },
    }));
    expect(await bridge.call('me', [])).toEqual({ ok: false, network: true });
  });

  it('any other error is a generic problem that leaks no message', async () => {
    const r = await toBridgeResult(async () => {
      throw new Error('Contract drift: bearer abc.def.ghi');
    });
    expect(r).toEqual({ ok: false, problem: { status: 500, code: 'INTERNAL_ERROR', fieldErrors: [] } });
  });
});
