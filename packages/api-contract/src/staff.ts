import { z } from 'zod';
import { STAFF_ROLES } from '@omni/booking-domain';
import { PHONE_E164 } from './requests.js';

// Staff administration (plan 30, Task 7; D137, D297, D298). Request schemas are strict, responses tolerant (envelope.ts).

const FORM_OF_ADDRESS = z.enum(['masculine', 'feminine', 'prefer_not_to_say']);
const REASON = z.string().trim().min(1).max(500);
/** A role in a request body. `area_manager` and `chain_admin` parse, and the API refuses them (ROLE_GRANT_FORBIDDEN, D297). */
export const StaffRoleInput = z.enum(STAFF_ROLES);

export const STAFF_STATES = ['invited', 'active', 'disabled'] as const;

/**
 * One staff member as the branch administrator sees them. `roles` holds the live roles in the branch of the path, not in
 * the other branches. `state` belongs to the organization: `disabled` only when no live grant remains anywhere (D307).
 * `version` is the value a roles or deactivate call sends as `expected_version`.
 */
export const StaffRow = z.object({
  staff_id: z.string(),
  staff_number: z.number().int(),
  display_name: z.string(),
  phone_e164: z.string().nullable(),
  state: z.union([z.enum(STAFF_STATES), z.string()]),
  /** Role names from STAFF_ROLES, as plain text: a role added later must still parse on an installed app. */
  roles: z.array(z.string()),
  version: z.number().int(),
});
export type StaffRow = z.output<typeof StaffRow>;

/** `GET /branches/{branch_id}/staff`: the staff with a live grant in the branch, by staff number. */
export const StaffList = z.object({ staff: z.array(StaffRow) });
export type StaffList = z.output<typeof StaffList>;

/**
 * Invite a person with their roles in this branch (D137). The phone is checked by hand first (PHONE_INVALID). When the
 * organization already has a staff member with that phone, the call adds the grants in this branch instead (200).
 */
export const CreateStaffBody = z.strictObject({
  display_name: z.string().trim().min(1).max(120),
  phone_e164: z.string().regex(PHONE_E164, 'Must be an E.164 number.'),
  form_of_address: FORM_OF_ADDRESS.optional(),
  roles: z.array(StaffRoleInput).min(1).max(8),
});
export type CreateStaffBody = z.output<typeof CreateStaffBody>;

/** Add and remove roles in this branch in one call. Both lists together must name at least one role, and no role twice. */
export const StaffRolesBody = z
  .strictObject({
    add: z.array(StaffRoleInput).max(8),
    remove: z.array(StaffRoleInput).max(8),
    reason: REASON,
    expected_version: z.number().int().min(1),
  })
  .superRefine((body, ctx) => {
    if (body.add.length + body.remove.length === 0) {
      ctx.addIssue({ code: 'custom', path: ['add'], message: 'Name at least one role to add or remove.' });
    }
    if (body.add.some((role) => body.remove.includes(role))) {
      ctx.addIssue({ code: 'custom', path: ['remove'], message: 'A role cannot be added and removed in one call.' });
    }
  });
export type StaffRolesBody = z.output<typeof StaffRolesBody>;

/** Revoke every live grant of the person in this branch (D307). Future appointments stay. */
export const DeactivateStaffBody = z.strictObject({
  reason: REASON,
  expected_version: z.number().int().min(1),
});
export type DeactivateStaffBody = z.output<typeof DeactivateStaffBody>;
