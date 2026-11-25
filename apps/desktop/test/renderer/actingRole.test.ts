// @vitest-environment jsdom
import { act, createElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import type { ActingRole } from '@omni/api-client';
import { storedActingRole, useActingRole } from '../../src/renderer/app/actingRole';
import { cleanup, render } from './helpers';

afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

type Acting = ReturnType<typeof useActingRole>;
function mountRole(roles: readonly ActingRole[], branch: string, pilot: string) {
  const box: { current: Acting | null } = { current: null };
  function Harness() {
    box.current = useActingRole(roles, 'acc1', branch, pilot);
    return null;
  }
  render(createElement(Harness));
  return box as { current: Acting };
}

describe('acting role per branch', () => {
  it('the role is stored per account and branch', () => {
    const roles = ['trainer', 'receptionist'] as const;
    const a = mountRole(roles, 'b2', 'b1');
    act(() => a.current.setRole('trainer'));
    expect(localStorage.getItem('omni.actingRole.acc1.b2')).toBe('trainer');
    expect(localStorage.getItem('omni.actingRole.acc1.b1')).toBeNull();
    cleanup();
    expect(mountRole(roles, 'b2', 'b1').current.role).toBe('trainer');
    cleanup();
    expect(mountRole(roles, 'b3', 'b1').current.role).toBe('receptionist');
    expect(storedActingRole('acc1', 'b2', ['trainer', 'receptionist'], 'b1')).toBe('trainer');
  });

  it('the old per-account key is read for the build branch only', () => {
    localStorage.setItem('omni.actingRole.acc1', 'trainer');
    const roles = ['trainer', 'receptionist'] as const;
    expect(mountRole(roles, 'b1', 'b1').current.role).toBe('trainer');
    cleanup();
    expect(mountRole(roles, 'b2', 'b1').current.role).toBe('receptionist');
    expect(storedActingRole('acc1', 'b1', ['trainer', 'receptionist'], 'b1')).toBe('trainer');
    expect(storedActingRole('acc1', 'b2', ['trainer', 'receptionist'], 'b1')).toBe('receptionist');
  });
});
