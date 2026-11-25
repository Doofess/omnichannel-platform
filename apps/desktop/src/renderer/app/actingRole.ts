import { useCallback, useState } from 'react';
import { resolveActingRole, STAFF_ORDER } from '@omni/client-core/roles';
import type { ActingRole } from '@omni/api-client';

export type StaffRole = (typeof STAFF_ORDER)[number];

const KEY = 'omni.actingRole.';
const isStaffRole = (v: unknown): v is StaffRole => typeof v === 'string' && (STAFF_ORDER as readonly string[]).includes(v);

// Storage can be blocked or missing (privacy settings, a locked profile); the choice then lasts for this run only.
// The role is kept per (account, branch); the old per-account key is read for the build branch only.
function read(accountId: string, branchId: string, pilotBranchId: string): StaffRole | null {
  try {
    let v = localStorage.getItem(`${KEY}${accountId}.${branchId}`);
    if (v === null && branchId === pilotBranchId) v = localStorage.getItem(KEY + accountId);
    return isStaffRole(v) ? v : null;
  } catch {
    return null;
  }
}
function write(accountId: string, branchId: string, role: StaffRole): void {
  try {
    localStorage.setItem(`${KEY}${accountId}.${branchId}`, role);
  } catch {
    // The choice still applies for this run.
  }
}

/** The role a tile shows for an account at a branch: the stored choice while still held, else the highest (as `useActingRole`). */
export function storedActingRole(accountId: string, branchId: string, staffRoles: readonly string[], pilotBranchId: string): StaffRole | null {
  const held = STAFF_ORDER.filter((r) => staffRoles.includes(r));
  return resolveActingRole(held, read(accountId, branchId, pilotBranchId)) as StaffRole | null;
}

/**
 * The role this window acts as at one branch. The desktop is staff-only, so `member` is left out; with several staff
 * roles the stored choice is used while it is still held, otherwise the highest (STAFF_ORDER).
 */
export function useActingRole(
  roles: readonly ActingRole[],
  accountId: string,
  branchId: string,
  pilotBranchId: string,
): { role: StaffRole | null; staffRoles: StaffRole[]; setRole: (r: StaffRole) => void } {
  const [choice, setChoice] = useState<{ accountId: string; branchId: string; role: StaffRole | null }>(() => ({
    accountId,
    branchId,
    role: read(accountId, branchId, pilotBranchId),
  }));
  const stored = choice.accountId === accountId && choice.branchId === branchId ? choice.role : read(accountId, branchId, pilotBranchId);
  const staffRoles = STAFF_ORDER.filter((r) => roles.includes(r));
  const role = resolveActingRole(staffRoles, stored) as StaffRole | null;
  const setRole = useCallback(
    (r: StaffRole) => {
      setChoice({ accountId, branchId, role: r });
      write(accountId, branchId, r);
    },
    [accountId, branchId],
  );
  return { role, staffRoles, setRole };
}
