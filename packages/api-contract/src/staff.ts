import { z } from 'zod';
import { STAFF_ROLES } from '@omni/booking-domain';
import { PersonName, PersonNamePart } from './members.js';
import { HomeAddressInput, PHONE_E164 } from './requests.js';
import { Gender } from './details.js';
import { HomeAddress } from './localities.js';
import { MediaRef } from './profiles.js';

// Staff administration (plan 30, Task 7; D137, D297, D298). Request schemas are strict, responses tolerant (envelope.ts).

const REASON = z.string().trim().min(1).max(500);
/** A role in a request body. `area_manager` and `chain_admin` parse, and the API refuses them (ROLE_GRANT_FORBIDDEN, D297). */
export const StaffRoleInput = z.enum(STAFF_ROLES);

export const STAFF_STATES = ['invited', 'active', 'disabled'] as const;

/** D499: a staff member's access to one branch. */
export const STAFF_ACCESS = ['on', 'off'] as const;

/** S06, D512b: one branch in `StaffRow.branches`, with its Hebrew name and its English name when it has one. */
export const StaffBranch = z.object({
  id: z.string(),
  name_he: z.string(),
  name_en: z.string().nullable(),
});
export type StaffBranch = z.output<typeof StaffBranch>;

/**
 * One staff member as the branch administrator sees them. `roles` holds the live roles in the branch of the path, not in
 * the other branches. `state` belongs to the organization: `disabled` only when no live grant remains anywhere (D307).
 * `version` is the value a roles or access call sends as `expected_version`.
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
  /**
   * The Hebrew and English names (L16), left out when empty. `display_name` is the one in the viewer's language. Declared
   * last so that the generated Kotlin constructor keeps its positional order.
   */
  name_he: z.string().optional(),
  name_en: z.string().optional(),
  /**
   * The details of D464-D467, last so that the generated Kotlin constructor keeps its order. Only this list (staff.admin)
   * carries them: the card and team reads never do, and a staff member changes their own email and home address through
   * `PATCH /me/details`. All optional so that an older body still parses; a stored-empty value is null.
   */
  gender: z.string().nullable().optional(),
  birth_date: z.string().nullable().optional(),
  email: z.string().nullable().optional(),
  home_address: HomeAddress.nullable().optional(),
  /**
   * D499: whether the person's access to the branch of the path is on or off (a plain string, so a value added later
   * still parses on an installed app). Last so that the generated Kotlin constructor keeps its positional order; optional
   * so that an older server still parses, and read as `on` when absent.
   */
  access: z.union([z.enum(STAFF_ACCESS), z.string()]).optional(),
  /**
   * D510: the date (`YYYY-MM-DD`) the person started working in the chain, kept once for the organization. Like the details
   * above, only this list (staff.admin) carries it; null while a manager has not filled it in. Last so that the generated
   * Kotlin constructor keeps its order; optional so that an older server still parses.
   */
  started_on: z.string().nullable().optional(),
  /**
   * S05, D511: the photo on the person's staff card in the branch of the path (a person in two branches may show a
   * different one in each), as a signed read link; null when there is none, or when it is hidden from this reader. Only
   * this list answer carries it: the answers of writes leave the key out, and the apps reload the list after a write.
   * Last so that the generated Kotlin constructor keeps its order; optional so that an older server still parses.
   */
  photo: MediaRef.nullable().optional(),
  /**
   * S05, D511: whether the card or its picture is hidden. Sent only to a reader who manages cards (`cards.manage`) and to
   * the person themselves, who then also get the hidden picture; absent for every other reader, and for a person with no
   * card in this branch.
   */
  photo_hidden: z.boolean().optional(),
  /**
   * S06, D512b: the branches where the person holds a live grant, limited to the branches the viewer manages (a live grant
   * of a role with `staff.admin` there, and the viewer's own access on, D408): a branch manager never learns of another
   * branch. The branch of the path comes first, then the others by Hebrew name; empty when the person holds no live grant.
   * Every answer that carries a row has it. Last so that the generated Kotlin constructor keeps its order; optional so that an
   * older server still parses.
   */
  branches: z.array(StaffBranch).optional(),
  /**
   * S07, D513: whether the person's account holds this same number as its verified phone. False for a person added and never
   * signed in and for a number changed and not verified since. Every answer that carries a row has it. Last so that the
   * generated Kotlin constructor keeps its order; optional so that an older server still parses.
   */
  phone_verified: z.boolean().optional(),
  /**
   * S07, D516: `true` only for a person one of whose live roles in the branch of the path ranks above the viewer's acting
   * role; then `email`, `home_address` and `birth_date` are absent from the row, not null. A row that is not hidden has no
   * such key. Last so that the generated Kotlin constructor keeps its order; optional so that an older server still parses.
   */
  details_hidden: z.literal(true).optional(),
  /**
   * Q1 (D542): the first and last names in Hebrew and in English, each left out when empty; `name_he` and `name_en` stay the
   * composed full names. Last so that the generated Kotlin constructor keeps its order; optional so that an older server
   * still parses.
   */
  first_name_he: z.string().optional(),
  last_name_he: z.string().optional(),
  first_name_en: z.string().optional(),
  last_name_en: z.string().optional(),
});
export type StaffRow = z.output<typeof StaffRow>;

/**
 * `GET /branches/{branch_id}/staff`: the staff with a live grant in the branch, by staff number, those whose access is on
 * first and those whose access is off after them (D499).
 */
export const StaffList = z.object({ staff: z.array(StaffRow) });
export type StaffList = z.output<typeof StaffList>;

/**
 * Invite a person with their roles in this branch (D137). The phone is checked by hand first (PHONE_INVALID). When the
 * organization already has a staff member with that phone, the call adds the grants in this branch instead (200). Phone and
 * roles are all that is needed (D466): the person gives their name on the first sign-in form. A name that is sent is checked
 * by hand after the phone (NAME_INVALID): `name_he` in Hebrew letters, `name_en` in Latin ones (L16). `display_name` is the
 * older single field, used only when neither new name is sent, and placed by its letters.
 */
export const CreateStaffBody = z.strictObject({
  display_name: z.string().trim().min(1).max(120).optional(),
  phone_e164: z.string().regex(PHONE_E164, 'Must be an E.164 number.'),
  roles: z.array(StaffRoleInput).min(1).max(8),
  name_he: PersonName.optional(),
  name_en: PersonName.optional(),
  /**
   * D500: confirms moving a live client of this branch with this phone to the staff pool. Without it, such a phone is
   * 409 CLIENT_MOVE_CONFIRMATION_REQUIRED (the problem names the client) and nothing is written. D501: a client linked to a
   * partner is 409 CLIENT_LINKED_TO_PARTNER with or without it; the couple link is removed first.
   */
  move_client: z.boolean().optional(),
  /**
   * D510: the date the person started working in the chain, `YYYY-MM-DD`, from 1980-01-01 to one year after today in
   * Asia/Jerusalem, else DETAILS_INVALID (checked by hand). The apps' Add windows require it; the contract keeps it optional so
   * that the operator's import and older callers keep working. A phone that already is staff takes the date sent here
   * (user decision, 2026-11-25); a call without a date leaves the stored one.
   */
  started_on: z.string().optional(),
  /**
   * Q1 (D542): the first and last names, as at member registration. A language that has any part needs both (NAME_INVALID,
   * checked by hand); a language with neither part falls back to its `name_he` or `name_en`, split at its first space.
   */
  first_name_he: PersonNamePart.optional(),
  last_name_he: PersonNamePart.optional(),
  first_name_en: PersonNamePart.optional(),
  last_name_en: PersonNamePart.optional(),
});
export type CreateStaffBody = z.output<typeof CreateStaffBody>;

/** Add and remove roles in this branch in one call. Both lists together must name at least one role, and no role twice. */
export const StaffRolesBody = z
  .strictObject({
    add: z.array(StaffRoleInput).max(8),
    remove: z.array(StaffRoleInput).max(8),
    reason: REASON,
    expected_version: z.number().int().min(1),
    /**
     * D500: confirms the move of a live client of this branch with the person's phone when this adds their first role here.
     * D501: a client linked to a partner is 409 CLIENT_LINKED_TO_PARTNER with or without it.
     */
    move_client: z.boolean().optional(),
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

/**
 * Change a staff member's names (L16, D442, Q1 D542): staff.admin, within the actor's reach. The fields are read as in
 * `UpdateMemberNamesBody`: the parts of a language when either is sent, else its legacy full name, else the stored names.
 * A language with any part needs both, and at least one language must stay (NAME_INVALID, checked by hand).
 */
export const UpdateStaffNamesBody = z.strictObject({
  name_he: z.string().nullable().optional(),
  name_en: z.string().nullable().optional(),
  expected_version: z.number().int().min(1),
  first_name_he: z.string().nullable().optional(),
  last_name_he: z.string().nullable().optional(),
  first_name_en: z.string().nullable().optional(),
  last_name_en: z.string().nullable().optional(),
});
export type UpdateStaffNamesBody = z.output<typeof UpdateStaffNamesBody>;

/**
 * Change a staff member's gender and birth date (D467), and (D512d) their email and home address: staff.admin, within the
 * actor's reach and rank. Gender and birth date are sent; null clears one. `email` and `home_address` are optional: a key
 * left out leaves the value alone. A null (or empty) address clears it; a null or blank email clears nothing (staff need an
 * email: DETAILS_INCOMPLETE when one is stored, no change when none is). The person's own row refuses both
 * keys (403 FORBIDDEN); they change their own in Settings (`PATCH /me/details`). A birth date that is not a real date from
 * 1900-01-01 to today in Asia/Jerusalem, an email that is not an address and an unknown city are DETAILS_INVALID, a street
 * without a city DETAILS_INCOMPLETE, all checked by hand. `expected_version` is the staff row's `version`.
 */
export const UpdateStaffDetailsBody = z.strictObject({
  gender: Gender.nullable(),
  birth_date: z.string().nullable(),
  expected_version: z.number().int().min(1),
  /**
   * D510: absent leaves the start date alone, null clears it, a string sets it (a real date from 1980-01-01 to one year
   * after today in Asia/Jerusalem, else DETAILS_INVALID). Last so that the generated Kotlin constructor keeps its order.
   */
  started_on: z.string().nullable().optional(),
  /** D512d: absent leaves the email alone; null or blank cannot clear a stored one (DETAILS_INCOMPLETE). Last two keys, so the generated Kotlin constructor keeps its order. */
  email: z.string().nullable().optional(),
  /** D512d: absent leaves the address alone, null clears it; the tree is city, then street, then house number (D507). */
  home_address: HomeAddressInput.nullable().optional(),
});
export type UpdateStaffDetailsBody = z.output<typeof UpdateStaffDetailsBody>;

/**
 * Turn a staff member's access to this branch off or on (D499): staff.access (branch manager, area manager, chain admin),
 * never one's own (STAFF_ACCESS_SELF) and never a person holding a role the caller may not grant (ROLE_GRANT_FORBIDDEN).
 * Roles, grants and appointments are not touched. Setting the state the person already has changes nothing and answers 200
 * with the row. `expected_version` is the staff row's `version`.
 */
export const SetStaffAccessBody = z.strictObject({
  access: z.enum(STAFF_ACCESS),
  expected_version: z.number().int().min(1),
  /**
   * D500: confirms the move of a live client of this branch with the person's phone when access is turned on.
   * D501: a client linked to a partner is 409 CLIENT_LINKED_TO_PARTNER with or without it.
   */
  move_client: z.boolean().optional(),
});
export type SetStaffAccessBody = z.output<typeof SetStaffAccessBody>;

/**
 * `GET /branches/{branch_id}/staff/{id}/future-appointments` (staff.access): how many appointments the person has as the
 * provider in this branch that start after now and are not cancelled, tours included. The switch-off dialog names it.
 */
export const FutureAppointmentsCount = z.object({ count: z.number().int() });
export type FutureAppointmentsCount = z.output<typeof FutureAppointmentsCount>;
