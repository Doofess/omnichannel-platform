import { ROLE_PERMISSIONS, type StaffRole } from '@omni/booking-domain';
import { staffPowers, type StaffPowers } from '@omni/client-core/staff';

/** The staff powers /me would give an acting role: its permissions from the matrix (synthetic, same as the server's). */
export const powersOf = (role: string | null | undefined): StaffPowers =>
  staffPowers(role ? [...(ROLE_PERMISSIONS[role as StaffRole] ?? [])] : undefined, role);

/** The /me `role_permissions` entries for the roles given. */
export const rolePermissions = (roles: readonly StaffRole[]) =>
  roles.map((role) => ({ role, permissions: [...ROLE_PERMISSIONS[role]] }));
