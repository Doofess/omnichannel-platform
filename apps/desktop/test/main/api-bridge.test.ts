import { ApiNetworkError, ApiProblem } from '@omni/api-client';
import { describe, expect, it, vi } from 'vitest';
import { createApiBridge, toBridgeResult } from '../../src/main/api-bridge';
import { ALLOWED_METHODS } from '../../src/shared/bridge';

describe('api bridge', () => {
  it('does not list the retired putSignupProfile (D464)', () => {
    expect(ALLOWED_METHODS as readonly string[]).not.toContain('putSignupProfile');
  });

  it('the localities list (D507) is allowlisted', async () => {
    expect(ALLOWED_METHODS as readonly string[]).toContain('localities');
    const localities = vi.fn(async () => ({ localities: [] }));
    const bridge = createApiBridge(() => ({ localities }));
    expect(await bridge.call('localities', [])).toEqual({ ok: true, data: { localities: [] } });
  });

  it('the staff sign-out of all devices (S06) is allowlisted', () => {
    expect(ALLOWED_METHODS as readonly string[]).toContain('revokeStaffSessions');
  });

  it('the number change of the staff card (S07) is allowlisted', () => {
    expect(ALLOWED_METHODS as readonly string[]).toContain('recoverAccount');
  });

  it('unknown method is refused', async () => {
    const me = vi.fn();
    const bridge = createApiBridge(() => ({ me, secretAdminThing: vi.fn() }));
    for (const name of ['secretAdminThing', 'signOut', 'desktopQuickSession', '__proto__', 'constructor', 'toString', '']) {
      const r = await bridge.call(name, []);
      expect(r).toMatchObject({ ok: false, problem: { status: 400, code: 'INVALID_REQUEST' } });
    }
    expect(me).not.toHaveBeenCalled();
  });

  it('the plan 34 request methods are allowlisted', async () => {
    const creditRequests = vi.fn(async () => []);
    const bridge = createApiBridge(() => ({ creditRequests }));
    expect(await bridge.call('creditRequests', ['b1', 'manager', { state: 'open' }])).toEqual({ ok: true, data: [] });
    expect(creditRequests).toHaveBeenCalledWith('b1', 'manager', { state: 'open' });
  });

  it('the plan 38 member methods are allowlisted', async () => {
    const fns = { registerMember: vi.fn(async () => 1), updateClientNumber: vi.fn(async () => 2), setMemberActivity: vi.fn(async () => 3), setMembershipExpiry: vi.fn(async () => 4) };
    const bridge = createApiBridge(() => fns);
    for (const [name, data] of [['registerMember', 1], ['updateClientNumber', 2], ['setMemberActivity', 3], ['setMembershipExpiry', 4]] as const) {
      expect(await bridge.call(name, ['b1', 'manager', {}])).toEqual({ ok: true, data });
    }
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

  it('before sign-in no method is answered, publicBranch included (D456: no branch links before sign-in)', async () => {
    const bridge = createApiBridge(() => null);
    for (const name of ['publicBranch', 'me']) {
      expect(await bridge.call(name, ['b1'])).toMatchObject({ ok: false, problem: { status: 401, code: 'UNAUTHENTICATED' } });
    }
  });

  it('with a session, publicBranch goes through the session client', async () => {
    const session = { publicBranch: vi.fn(async () => 'session') };
    const bridge = createApiBridge(() => session);
    expect(await bridge.call('publicBranch', ['b1'])).toEqual({ ok: true, data: 'session' });
    expect(session.publicBranch).toHaveBeenCalledWith('b1');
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

describe('api bridge: allowlist and problems', () => {
  it('a_method_that_no_longer_exists_is_refused', async () => {
    const gone = vi.fn();
    const fns = { gone, checkAdmission: vi.fn(async () => ({ ok: 1 })) };
    const bridge = createApiBridge(() => fns);
    expect(await bridge.call('gone', [])).toMatchObject({ ok: false, problem: { code: 'INVALID_REQUEST' } });
    expect(gone).not.toHaveBeenCalled();
    expect(await bridge.call('checkAdmission', [])).toEqual({ ok: true, data: { ok: 1 } });
  });

  describe('full problems', () => {
    const failWith = (init: ConstructorParameters<typeof ApiProblem>[0]) =>
      createApiBridge(() => ({
        book: async () => {
          throw new ApiProblem(init);
        },
      }));

    it('a MEMBER_OVERLAP problem keeps overlapConfirmation and conflicts', async () => {
      const bridge = failWith({
        status: 409,
        code: 'MEMBER_OVERLAP_CONFIRMATION_REQUIRED',
        message: 'm',
        overlapConfirmation: 'tok-1',
        conflicts: [{ appointment_id: 'a1' } as never],
      });
      const r = await bridge.call('book', ['b1', {}, 'trainer']);
      expect(structuredClone(r)).toEqual(r);
      expect(r).toMatchObject({
        ok: false,
        problem: { overlapConfirmation: 'tok-1', conflicts: [{ appointment_id: 'a1' }] },
      });
    });

    it('VERSION_CONFLICT keeps currentVersion', async () => {
      const r = await failWith({ status: 409, code: 'VERSION_CONFLICT', message: 'm', currentVersion: 7 }).call('book', []);
      expect(structuredClone(r)).toEqual(r);
      expect(r).toMatchObject({ ok: false, problem: { code: 'VERSION_CONFLICT', currentVersion: 7 } });
    });

    it('CONSULTANT_CONFIRMATION_REQUIRED keeps assignedConsultant', async () => {
      const assignedConsultant = { staff_id: 's1', display_name: 'Dana' };
      const r = await failWith({ status: 409, code: 'CONSULTANT_CONFIRMATION_REQUIRED', message: 'm', assignedConsultant }).call(
        'book',
        [],
      );
      expect(structuredClone(r)).toEqual(r);
      expect(r).toMatchObject({ ok: false, problem: { assignedConsultant } });
    });

    it('CLIENT_MOVE_CONFIRMATION_REQUIRED keeps the client (D500)', async () => {
      const client = { member_id: 'm1', name: 'Dana Levi', workouts_left: 3 };
      const r = await failWith({ status: 409, code: 'CLIENT_MOVE_CONFIRMATION_REQUIRED', message: 'm', client }).call('book', []);
      expect(structuredClone(r)).toEqual(r);
      expect(r).toMatchObject({ ok: false, problem: { code: 'CLIENT_MOVE_CONFIRMATION_REQUIRED', client } });
    });

    it('a_problem_keeps_its_tries_left', async () => {
      const r = await failWith({ status: 401, code: 'PIN_INVALID', message: 'm', attemptsLeft: 2 }).call('book', []);
      expect(structuredClone(r)).toEqual(r);
      expect(r).toMatchObject({ ok: false, problem: { code: 'PIN_INVALID', attemptsLeft: 2 } });
      const none = await failWith({ status: 401, code: 'PIN_INVALID', message: 'm', attemptsLeft: 0 }).call('book', []);
      expect(none).toMatchObject({ ok: false, problem: { attemptsLeft: 0 } });
    });

    it('an undefined field is not a key', async () => {
      const r = await failWith({ status: 404, code: 'NOT_FOUND', message: 'm' }).call('book', []);
      if (r.ok || !('problem' in r)) throw new Error('expected a problem');
      for (const key of ['overlapConfirmation', 'currentVersion', 'assignedConsultant', 'conflicts', 'retryAfterSeconds', 'requestId', 'attemptsLeft', 'client']) {
        expect(Object.keys(r.problem)).not.toContain(key);
      }
      expect(structuredClone(r)).toEqual(r);
    });
  });

  it('book is allowed; an unlisted method is still refused', async () => {
    const book = vi.fn(async () => ({ id: 'a1' }));
    const unlisted = vi.fn();
    const bridge = createApiBridge(() => ({ book, unlisted }));
    expect(await bridge.call('book', ['b1', {}, 'trainer'])).toEqual({ ok: true, data: { id: 'a1' } });
    expect(await bridge.call('unlisted', [])).toMatchObject({ ok: false, problem: { code: 'INVALID_REQUEST' } });
    expect(unlisted).not.toHaveBeenCalled();
  });

  it('reserveUpload is refused through api.call', async () => {
    const reserveUpload = vi.fn();
    const bridge = createApiBridge(() => ({ reserveUpload }));
    expect(await bridge.call('reserveUpload', ['b1', {}, 'manager'])).toMatchObject({ ok: false, problem: { code: 'INVALID_REQUEST' } });
    expect(reserveUpload).not.toHaveBeenCalled();
  });

  it('priceList is allowed through the bridge', async () => {
    const prices = [{ price_id: 'p1', kind: 'personal', size: 12, level: 2, price_minor: 210000, version: 1 }];
    const priceList = vi.fn(async () => ({ prices }));
    const bridge = createApiBridge(() => ({ priceList }));
    expect(await bridge.call('priceList', ['b1', 'manager'])).toEqual({ ok: true, data: { prices } });
    expect(priceList).toHaveBeenCalledWith('b1', 'manager');
  });

  it('standingSeries and saveBranchGallery are allowed', async () => {
    const standingSeries = vi.fn(async () => []);
    const saveBranchGallery = vi.fn(async () => ({ id: 'b1' }));
    const bridge = createApiBridge(() => ({ standingSeries, saveBranchGallery }));
    expect(await bridge.call('standingSeries', ['b1', 'p1', 'manager'])).toEqual({ ok: true, data: [] });
    expect(await bridge.call('saveBranchGallery', ['b1', {}, 'manager'])).toEqual({ ok: true, data: { id: 'b1' } });
  });
});
