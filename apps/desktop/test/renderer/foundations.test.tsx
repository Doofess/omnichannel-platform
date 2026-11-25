// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { localDate } from '@omni/client-core';
import { Providers } from '../../src/renderer/app/Providers';
import { answerMayBeLost, failureOf } from '../../src/renderer/app/failure';
import { useActingRole } from '../../src/renderer/app/actingRole';
import { useSubmit } from '../../src/renderer/app/useSubmit';
import { useCalendar } from '../../src/renderer/calendar/useCalendar';
import type { BridgeResult } from '../../src/shared/bridge';
import { installApi } from './calendar/fakeApi';
import { cleanup, render, stubMatchMedia } from './helpers';

beforeEach(() => stubMatchMedia(() => false));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  localStorage.clear();
});

const ok = <T,>(data: T): BridgeResult<T> => ({ ok: true, data });
const network = (): BridgeResult<never> => ({ ok: false, network: true });
const problem = (code: string, extra: Record<string, unknown> = {}): BridgeResult<never> => ({
  ok: false,
  problem: { status: 409, code, fieldErrors: [], ...extra },
});

type Body = { a: number };
type Send = (b: Body, m: { idempotencyKey: string }) => Promise<BridgeResult<string>>;
type Submit = ReturnType<typeof useSubmit<Body, string>>;

function mountSubmit(send: Send) {
  const box: { current: Submit | null } = { current: null };
  function Harness() {
    box.current = useSubmit<Body, string>(send);
    return null;
  }
  render(<Harness />);
  return box as { current: Submit };
}

/** A send that records each Idempotency-Key and answers from a queue. */
function queued(answers: BridgeResult<string>[]) {
  const keys: string[] = [];
  const send = vi.fn(async (_b: Body, m: { idempotencyKey: string }) => {
    keys.push(m.idempotencyKey);
    return answers.shift()!;
  });
  return { keys, send };
}

describe('useSubmit', () => {
  it('two presses while pending send once', async () => {
    let finish: (r: BridgeResult<string>) => void = () => {};
    const send = vi.fn(() => new Promise<BridgeResult<string>>((r) => (finish = r)));
    const s = mountSubmit(send);
    let first: Promise<unknown> = Promise.resolve();
    let second: unknown = 'unset';
    await act(async () => {
      first = s.current.submit({ a: 1 });
      second = await s.current.submit({ a: 1 });
    });
    expect(second).toBeUndefined();
    expect(s.current.pending).toBe(true);
    await act(async () => {
      finish(ok('done'));
      await first;
    });
    expect(send).toHaveBeenCalledTimes(1);
    expect(s.current.pending).toBe(false);
  });

  it('retry of the same body after network reuses the key; after a decided problem (409) a new key', async () => {
    const { keys, send } = queued([network(), problem('VERSION_CONFLICT'), ok('x')]);
    const s = mountSubmit(send);
    for (let i = 0; i < 3; i += 1) await act(async () => void (await s.current.submit({ a: 1 })));
    expect(keys[0]).toBeTruthy();
    expect(keys[1]).toBe(keys[0]);
    expect(keys[2]).not.toBe(keys[1]);
  });

  it.each([
    ['a 502', problem('BAD_GATEWAY', { status: 502 })],
    ['a 500', problem('INTERNAL', { status: 500 })],
    ['OPERATION_IN_PROGRESS', problem('OPERATION_IN_PROGRESS')],
  ])('retry of the same body after %s reuses the key', async (_name, lost) => {
    const { keys, send } = queued([lost, ok('x')]);
    const s = mountSubmit(send);
    for (let i = 0; i < 2; i += 1) await act(async () => void (await s.current.submit({ a: 1 })));
    expect(keys[0]).toBeTruthy();
    expect(keys[1]).toBe(keys[0]);
  });

  it.each([
    ['a 409 VERSION_CONFLICT', problem('VERSION_CONFLICT')],
    ['a 503 CODE_UNAVAILABLE', problem('CODE_UNAVAILABLE', { status: 503 })],
  ])('retry of the same body after %s gets a new key', async (_name, decided) => {
    const { keys, send } = queued([decided, ok('x')]);
    const s = mountSubmit(send);
    for (let i = 0; i < 2; i += 1) await act(async () => void (await s.current.submit({ a: 1 })));
    expect(keys[1]).not.toBe(keys[0]);
  });

  it('a different body after a 502 gets a new key', async () => {
    const { keys, send } = queued([problem('BAD_GATEWAY', { status: 502 }), ok('x')]);
    const s = mountSubmit(send);
    await act(async () => void (await s.current.submit({ a: 1 })));
    await act(async () => void (await s.current.submit({ a: 2 })));
    expect(keys[1]).not.toBe(keys[0]);
  });

  it('answerMayBeLost is true for a dropped connection, a 5xx and OPERATION_IN_PROGRESS, not for CODE_UNAVAILABLE or other answers', () => {
    expect(answerMayBeLost(network())).toBe(true);
    expect(answerMayBeLost(problem('X', { status: 504 }))).toBe(true);
    expect(answerMayBeLost(problem('OPERATION_IN_PROGRESS'))).toBe(true);
    expect(answerMayBeLost(problem('CODE_UNAVAILABLE', { status: 503 }))).toBe(false);
    expect(answerMayBeLost(problem('VERSION_CONFLICT'))).toBe(false);
    expect(answerMayBeLost(ok(1))).toBe(false);
    expect(answerMayBeLost({ ok: false, auth: 'x' })).toBe(false);
  });

  it('a different body after network gets a new key', async () => {
    const { keys, send } = queued([network(), ok('x')]);
    const s = mountSubmit(send);
    await act(async () => void (await s.current.submit({ a: 1 })));
    await act(async () => void (await s.current.submit({ a: 2 })));
    expect(keys[1]).not.toBe(keys[0]);
  });

  it('the write after a success gets a new key even for the same body', async () => {
    const { keys, send } = queued([network(), ok('x'), ok('y')]);
    const s = mountSubmit(send);
    for (let i = 0; i < 3; i += 1) await act(async () => void (await s.current.submit({ a: 1 })));
    expect(keys[1]).toBe(keys[0]);
    expect(keys[2]).not.toBe(keys[1]);
  });

  it('failure keeps problem.overlapConfirmation, and reset clears it', async () => {
    const { send } = queued([problem('MEMBER_OVERLAP_CONFIRMATION_REQUIRED', { overlapConfirmation: 'tok-1' })]);
    const s = mountSubmit(send);
    await act(async () => void (await s.current.submit({ a: 1 })));
    const f = s.current.failure;
    expect(f?.kind).toBe('problem');
    if (f?.kind === 'problem') {
      expect(f.code).toBe('MEMBER_OVERLAP_CONFIRMATION_REQUIRED');
      expect(f.problem.overlapConfirmation).toBe('tok-1');
    }
    act(() => s.current.reset());
    expect(s.current.failure).toBeNull();
  });

  it('failureOf maps each non-ok result and gives null for ok', () => {
    expect(failureOf(ok(1))).toBeNull();
    expect(failureOf(network())).toEqual({ kind: 'network' });
    expect(failureOf({ ok: false, auth: 'x' })).toEqual({ kind: 'other' });
  });
});

describe('useCalendar reload', () => {
  it('reload re-reads the week', async () => {
    const calendar = vi.fn(() => []);
    installApi({ calendar, providers: () => [], observances: () => ({ observances: [] }) });
    const box: { reload: () => void } = { reload: () => {} };
    function Harness() {
      const c = useCalendar({ branchId: 'b1', role: 'manager', day: localDate('2026-10-25T12:00:00Z'), providerId: null });
      box.reload = c.reload;
      return null;
    }
    render(
      <Providers me={{ language: 'en', form_of_address: null }}>
        <Harness />
      </Providers>,
    );
    await vi.waitFor(() => expect(calendar).toHaveBeenCalledTimes(1));
    await act(async () => box.reload());
    await vi.waitFor(() => expect(calendar).toHaveBeenCalledTimes(2));
  });
});

describe('useActingRole', () => {
  type Acting = ReturnType<typeof useActingRole>;
  function mountRole(roles: Parameters<typeof useActingRole>[0]) {
    const box: { current: Acting | null } = { current: null };
    function Harness() {
      box.current = useActingRole(roles, 'acc1', 'b1', 'b1');
      return null;
    }
    render(<Harness />);
    return box as { current: Acting };
  }

  it('trainer+receptionist defaults to receptionist; choosing trainer survives a remount', () => {
    const roles = ['member', 'trainer', 'receptionist'] as const;
    const first = mountRole(roles);
    expect(first.current.role).toBe('receptionist');
    expect(first.current.staffRoles).toEqual(['receptionist', 'trainer']);
    act(() => first.current.setRole('trainer'));
    expect(first.current.role).toBe('trainer');
    cleanup();
    expect(mountRole(roles).current.role).toBe('trainer');
    expect(localStorage.getItem('omni.actingRole.acc1.b1')).toBe('trainer');
  });

  it('a stored role no longer held falls back to the default', () => {
    localStorage.setItem('omni.actingRole.acc1', 'manager');
    expect(mountRole(['trainer', 'receptionist']).current.role).toBe('receptionist');
  });

  it('a stored value that is not a staff role is ignored', () => {
    localStorage.setItem('omni.actingRole.acc1', 'member');
    expect(mountRole(['member', 'trainer']).current.role).toBe('trainer');
  });

  it('a member-only account has no staff role', () => {
    expect(mountRole(['member']).current).toMatchObject({ role: null, staffRoles: [] });
  });

  it('localStorage throwing still gives the default and the choice applies for this run', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    const r = mountRole(['trainer', 'receptionist']);
    expect(r.current.role).toBe('receptionist');
    act(() => r.current.setRole('trainer'));
    expect(r.current.role).toBe('trainer');
  });
});
