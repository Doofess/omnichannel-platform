import { describe, expect, it } from 'vitest';
import { STAFF_ROLES } from '@omni/booking-domain';
import { mayManageCards } from '../src/auth/permissions.js';

// Plan 37b, Task 2: one helper answers "may this acting role manage staff cards" for the four server call sites.

describe('mayManageCards', () => {
  it('is true for the five manager-family roles', () => {
    for (const r of ['manager', 'vice_manager', 'fitness_manager', 'area_manager', 'chain_admin']) {
      expect(mayManageCards(r), r).toBe(true);
    }
  });

  it('is false for trainer, consultant, receptionist, member and account', () => {
    for (const r of ['trainer', 'consultant', 'receptionist', 'member', 'account']) {
      expect(mayManageCards(r), r).toBe(false);
    }
  });

  it('is false for an unknown role', () => {
    expect(mayManageCards('nobody')).toBe(false);
  });

  it('covers every staff role', () => {
    expect(STAFF_ROLES.filter((r) => mayManageCards(r))).toHaveLength(5);
  });
});
