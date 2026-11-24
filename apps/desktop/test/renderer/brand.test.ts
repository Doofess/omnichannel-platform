// @vitest-environment jsdom
import type { Me } from '@omni/api-contract';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BRAND_KEY, brandOf, rememberBrand, rememberedBrand } from '../../src/renderer/app/brand';

afterEach(() => {
  vi.restoreAllMocks();
  window.localStorage.clear();
});

/** A `me` with one entry at branch b1: the given staff roles and admission. */
function withRoles(staffRoles: string[], admission: string | null = null): Me {
  return {
    account_id: 'acc-1',
    account_version: 1,
    language: 'he',
    form_of_address: null,
    profile_completion_required: false,
    pin_set: true,
    branches: [{ branch_id: 'b1', admission, staff_roles: staffRoles }],
    capabilities: [],
    passkey_enrollment_available: false,
  } as unknown as Me;
}

describe('desktop brand', () => {
  it('no key gives gymbro', () => {
    expect(rememberedBrand()).toBe('gymbro');
  });

  it('the golds value gives golds and any other value gives gymbro', () => {
    window.localStorage.setItem(BRAND_KEY, 'golds');
    expect(rememberedBrand()).toBe('golds');
    window.localStorage.setItem(BRAND_KEY, 'x');
    expect(rememberedBrand()).toBe('gymbro');
  });

  it('storage that throws gives gymbro', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    expect(rememberedBrand()).toBe('gymbro');
  });

  it('a signed-in person with a role at the branch is golds whatever is stored (D459)', () => {
    expect(brandOf({ me: withRoles(['trainer']), pilotBranchId: 'b1' })).toBe('golds');
    window.localStorage.setItem(BRAND_KEY, 'x');
    expect(brandOf({ me: withRoles(['trainer']), pilotBranchId: 'b1' })).toBe('golds');
    expect(brandOf({ me: withRoles([], 'admitted'), pilotBranchId: 'b1' })).toBe('golds');
  });

  it('a signed-in person with no role at the branch is gymbro, also on a PC that remembers golds (D459)', () => {
    window.localStorage.setItem(BRAND_KEY, 'golds');
    expect(brandOf({ me: { ...withRoles([]), branches: [] }, pilotBranchId: 'b1' })).toBe('gymbro');
    expect(brandOf({ me: withRoles([], 'pending'), pilotBranchId: 'b1' })).toBe('gymbro');
  });

  it("staff of a non-build branch only gets Gold's", () => {
    expect(brandOf({ me: withRoles(['trainer']), pilotBranchId: 'b2' })).toBe('golds');
  });

  it('with no me (signed out, or while me loads) the PC keeps its remembered look', () => {
    expect(brandOf({ me: undefined, pilotBranchId: 'b1' })).toBe('gymbro');
    window.localStorage.setItem(BRAND_KEY, 'golds');
    expect(brandOf({ me: undefined, pilotBranchId: 'b1' })).toBe('golds');
  });

  it('remembering writes golds, and a write that throws is swallowed', () => {
    rememberBrand();
    expect(rememberedBrand()).toBe('golds');
    window.localStorage.clear();
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('full');
    });
    expect(() => rememberBrand()).not.toThrow();
  });
});
