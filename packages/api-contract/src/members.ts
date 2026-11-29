import { z } from 'zod';
import { TraineeColourSchema } from './colours.js';
import { PHONE_E164 } from './requests.js';
import { OkList } from './envelope.js';
import { NAME_MAX } from './names.js';
import { NAME_PART_MAX } from './name-parts.js';
import { Gender } from './details.js';

// Member administration (plan 14). Request schemas are strict, responses tolerant (see envelope.ts).

const open = <const T extends readonly [string, ...string[]]>(known: T) => z.union([z.enum(known), z.string()]);

export const MEMBER_ADMISSION_STATES = ['registered', 'revoked'] as const;
/** The gym's own member number (D286, D305): 4 or 5 digits, leading zeros kept, so always text. */
export const CLIENT_NUMBER = /^[0-9]{4,5}$/;
/** One name field of a person (L16): trimmed, 1 to NAME_MAX characters. The letter rule is checked by hand (NAME_INVALID). */
export const PersonName = z.string().trim().min(1).max(NAME_MAX);
/** One part of a name (Q1, D543): a first or a last name, trimmed, 1 to NAME_PART_MAX characters. Letters are checked by hand. */
export const PersonNamePart = z.string().trim().min(1).max(NAME_PART_MAX);

export const MemberCredit = z.object({
  available: z.number().int(),
  expired_unused: z.number().int(),
  override_consumptions: z.number().int(),
  bought: z.boolean(),
});
export type MemberCredit = z.output<typeof MemberCredit>;

/**
 * The other member of a couple. A member viewer gets the name only and never reads the partner's card (D225); staff
 * also get the partner's usable couples workouts (D472), and partners always share the trainer (D224).
 */
export const CouplePartner = z.object({
  member_id: z.string(),
  display_name: z.string(),
  /**
   * Staff viewers only: the partner's usable couples workouts on the request's local date (D472); null where the viewer
   * does not see the member's credit (D133). Left out for a member viewer (D225) and in couple-link results.
   */
  couples_available: z.number().int().nullable().optional(),
});
export type CouplePartner = z.output<typeof CouplePartner>;

/** Signed read links for one member's photo; `small_url` is null when the picture has no small version (D429). */
export const MemberPhoto = z.object({ url: z.string(), small_url: z.string().nullable(), expires_at: z.string() });
export type MemberPhoto = z.output<typeof MemberPhoto>;

/**
 * A member as the actor may see them. `credit` is null for a receptionist and for a trainer who is not the member's
 * current trainer (D133). `counselling_credit` (plan 21) is shown to receptionists, consultants, managers and the member
 * themself, and is null for trainers. `bookable` is the active switch and the membership expiry on the request's local date
 * (D213, D221); `membership_current` is the expiry alone.
 */
export const Member = z.object({
  id: z.string(),
  branch_id: z.string(),
  display_name: z.string(),
  form_of_address: z.string().nullable(),
  phone_e164: z.string(),
  /**
   * The client ID number (D286), 4 or 5 digits. Staff responses only: the key is left out for a member viewer, and for
   * every account acting as member.
   */
  client_number: z.string().optional(),
  active: z.boolean(),
  membership_expires_on: z.string().nullable(),
  membership_current: z.boolean(),
  bookable: z.boolean(),
  admission_state: open(MEMBER_ADMISSION_STATES),
  assigned_trainer: z.object({ staff_id: z.string(), display_name: z.string() }).nullable(),
  credit: MemberCredit.nullable(),
  /** The same figures over the member's couples packages (plan 15); null where `credit` is. */
  couples_credit: MemberCredit.nullable(),
  /** The same figures over the member's counselling packages (plan 21); null for a trainer. */
  counselling_credit: MemberCredit.nullable(),
  /** The member's current consultant (plan 21); null when none is assigned. */
  assigned_consultant: z.object({ staff_id: z.string(), display_name: z.string() }).nullable(),
  /** The live couple's id; null when the member has no partner. */
  couple_id: z.string().nullable(),
  /** The live partner; null when the member has none. */
  partner: CouplePartner.nullable(),
  version: z.number().int(),
  /**
   * The Hebrew and English names (L16), staff responses only and left out when empty. `display_name` is the one in the
   * viewer's language. Declared last so that the generated Kotlin constructor keeps its positional order.
   */
  name_he: z.string().optional(),
  name_en: z.string().optional(),
  /**
   * The trainer's own colour for this member (D469). Present only when the viewer acts as trainer and is the member's
   * current trainer; `key` is null when none is set. Declared last so that the generated Kotlin constructor keeps its order.
   */
  trainee_colour: TraineeColourSchema.optional(),
  /**
   * The trainer's colour for the member's couple (D469), the same on both partners' bodies. Present only under the same
   * condition as `trainee_colour` and only while the member has a live couple (`couple_id` not null).
   */
  couple_colour: TraineeColourSchema.optional(),
  /**
   * The details of D464-D467, last so that the generated Kotlin constructor keeps its order, and all optional so that an
   * older body still parses. `gender` and `age` go to every staff viewer who can see the member and to the member
   * themself; `age` is whole years on the request's local date (Asia/Jerusalem), never stored. `birth_date` (YYYY-MM-DD)
   * and `email` go only to staff who may edit the member's names (a trainer only for their own trainees) and to the member
   * themself: elsewhere the keys are left out, not null, so a client cannot tell hidden from empty.
   */
  gender: z.string().nullable().optional(),
  age: z.number().int().nullable().optional(),
  birth_date: z.string().optional(),
  email: z.string().optional(),
  /**
   * The member's own photo (D464), signed links. Only the member reading themself gets the key (null when there is no
   * photo, or left out when the photo exists but its links could not be made now); every other viewer, staff included,
   * gets it left out. Staff read photos through `GET /members/photos`. Last, after the details.
   */
  photo: MemberPhoto.nullable().optional(),
  /**
   * Q1 (D542): the first and last names in Hebrew and in English, staff responses only and each left out when empty, like
   * `name_he` and `name_en`, which stay the composed full names ("first last"). Last so that the generated Kotlin
   * constructor keeps its order; optional so that an older server still parses.
   */
  first_name_he: z.string().optional(),
  last_name_he: z.string().optional(),
  first_name_en: z.string().optional(),
  last_name_en: z.string().optional(),
});
export type Member = z.output<typeof Member>;

/** D500: the answer of registering a member. `restored` is true (status 200) when the number's hidden client card came back, false (201) for a new card. */
export const RegisteredMember = Member.extend({ restored: z.boolean() });
export type RegisteredMember = z.output<typeof RegisteredMember>;

export const MemberList = OkList(Member);
export type MemberList = z.output<typeof MemberList>;

/** The most member ids one `GET /members/photos` call takes. */
export const MEMBER_PHOTOS_MAX = 50;

/**
 * `PUT /members/me/photo`, acting role `member`: the member's own photo, or null to remove it. `photo_media_id` is a
 * pending upload of purpose `member_photo` made by this member; the small version is read from the database, never named.
 */
export const MemberPhotoBody = z.strictObject({
  photo_media_id: z.guid().nullable(),
  expected_version: z.number().int().min(0),
});
export type MemberPhotoBody = z.output<typeof MemberPhotoBody>;

/** `GET /members/photos?ids=`: 1 to 50 member ids, comma separated; repeated ids count towards the 50. */
export const MemberPhotosQuery = z.strictObject({
  ids: z
    .string()
    .refine((v) => {
      const parts = v.split(',');
      return parts.length >= 1 && parts.length <= MEMBER_PHOTOS_MAX && parts.every((p) => z.guid().safeParse(p).success);
    }, `Must be 1 to ${MEMBER_PHOTOS_MAX} member ids separated by commas.`),
});
export type MemberPhotosQuery = z.output<typeof MemberPhotosQuery>;

/** One member's photo links; a member without a photo has no entry. */
export const MemberPhotoEntry = MemberPhoto.extend({ member_id: z.string() });
export type MemberPhotoEntry = z.output<typeof MemberPhotoEntry>;
export const MemberPhotoList = OkList(MemberPhotoEntry);
export type MemberPhotoList = z.output<typeof MemberPhotoList>;

/**
 * The phone is checked by hand first (a malformed number is PHONE_INVALID), then the client number (CLIENT_NUMBER_INVALID);
 * a new member starts inactive (D220). `client_number` is required (D286): staff type in the gym's own member number.
 * The names are checked by hand after the phone (NAME_INVALID): `name_he` and `name_en`, at least one (L16). `display_name`
 * is the older single field, used only when neither new name is sent, and placed by its letters.
 */
export const RegisterMemberBody = z.strictObject({
  display_name: z.string().trim().min(1).max(120).optional(),
  phone_e164: z.string().regex(PHONE_E164, 'Must be an E.164 number.'),
  client_number: z.string().regex(CLIENT_NUMBER, 'Must be 4 or 5 digits.'),
  name_he: PersonName.optional(),
  name_en: PersonName.optional(),
  /**
   * Optional at registration (D466). The rules are applied by hand (DETAILS_INVALID): a birth date is a real date from
   * 1900-01-01 to today in Asia/Jerusalem, an email matches the shared email rule. A gender sets the form of address (D464).
   */
  gender: Gender.optional(),
  birth_date: z.string().optional(),
  email: z.string().optional(),
  /**
   * Q1 (D542): the first and last names. A language that has any part needs both (NAME_INVALID, checked by hand with the
   * letter rule). When a language sends neither part, its `name_he` or `name_en` is split at its first space; the legacy
   * `display_name` is used only when none of the six name keys is sent.
   */
  first_name_he: PersonNamePart.optional(),
  last_name_he: PersonNamePart.optional(),
  first_name_en: PersonNamePart.optional(),
  last_name_en: PersonNamePart.optional(),
});
export type RegisterMemberBody = z.output<typeof RegisterMemberBody>;

/** Member list query string; every value is text on the wire. `limit` (1-100) and `cursor` are checked by the API. */
export const MemberListQuery = z.strictObject({
  /** Matches the name anywhere, the phone by prefix (also typed in the local form, 050..., which the server reads as +972..., with 00 for the plus or +972 (0), and with spaces or hyphens in any form), and, when the term is all digits, the client number by prefix. The term is read without white space at either end, and invisible and direction marks are ignored in it and in the stored names. */
  search: z.string().optional(),
  phone_e164: z.string().regex(PHONE_E164, 'Must be an E.164 number.').optional(),
  assigned_trainer_id: z.guid().optional(),
  active: z.enum(['true', 'false'], { error: 'Must be true or false.' }).optional(),
  /**
   * Only members who can be booked for a workout now (D472): usable personal workouts, or a linked member whose partner
   * and who themselves hold usable couples workouts, on the request's local date. A trainer gets only their own current
   * trainees; consultants and managers may use it too, a receptionist may not.
   */
  with_workouts: z.enum(['true'], { error: 'Must be true.' }).optional(),
  cursor: z.string().optional(),
  limit: z.string().regex(/^[0-9]{1,4}$/, 'Must be an integer.').optional(),
});
export type MemberListQuery = z.output<typeof MemberListQuery>;

// Packages and credit (plan 14, Task 5). The price is informational only: never summed or charged (D217).

/** One workout or counselling package of a member. `expired_now` is the inclusive local-date expiry rule (D135). */
export const PACKAGE_KINDS = ['personal', 'couples', 'counselling'] as const;
/** The kind a request names. The OpenAPI document keeps this closed enum for requests and opens the response side. */
export const PackageKindInput = z.enum(PACKAGE_KINDS);

export const Package = z.object({
  id: z.string(),
  member_id: z.string(),
  count: z.number().int(),
  used: z.number().int(),
  remaining: z.number().int(),
  expires_on: z.string().nullable(),
  expired_now: z.boolean(),
  price_per_workout_minor: z.number().int().nullable(),
  /** A couples package is one of the two equal rows of a couples purchase (plan 15, D205). */
  kind: z.enum(PACKAGE_KINDS),
  couple_purchase_id: z.string().nullable(),
  /** Null for a package that was imported without a purchase time. */
  purchased_at: z.string().nullable(),
  version: z.number().int(),
});
export type Package = z.output<typeof Package>;

export const PackageList = OkList(Package);

export const CREDIT_ENTRY_KINDS = ['opening', 'consume', 'return', 'override_consume', 'override_return', 'import_used'] as const;

/**
 * One credit ledger row. `reason` and `actor` are staff-facing: they are left out when the member reads their own
 * credit. `actor` is the staff member who did it, when there was one.
 */
export const CreditEntry = z.object({
  id: z.string(),
  package_id: z.string().nullable(),
  appointment_id: z.string().nullable(),
  kind: open(CREDIT_ENTRY_KINDS),
  delta: z.number().int(),
  reason: z.string().optional(),
  actor: z.object({ id: z.string(), role: z.string() }).optional(),
  /** The kind and purchase of the package the entry belongs to; null without a package (an override). */
  package_kind: z.enum(PACKAGE_KINDS).nullable(),
  couple_purchase_id: z.string().nullable(),
  created_at: z.string(),
});
export type CreditEntry = z.output<typeof CreditEntry>;

export const CreditEntryList = OkList(CreditEntry);

const LOCAL_DATE = z.iso.date({ error: 'Must be a date as YYYY-MM-DD.' });
const REASON = z.string().trim().min(1).max(500);

/**
 * Change a member's client number (D305): members.edit_client_number, a reason, and the member card version the caller
 * saw. The new number is checked by hand first (CLIENT_NUMBER_INVALID).
 */
export const UpdateClientNumberBody = z.strictObject({
  client_number: z.string().regex(CLIENT_NUMBER, 'Must be 4 or 5 digits.'),
  reason: REASON,
  expected_member_version: z.number().int().min(1),
});
export type UpdateClientNumberBody = z.output<typeof UpdateClientNumberBody>;

/**
 * Change a member's names (L16, D442, Q1 D542): members.edit_names and the member card version the caller saw. For each
 * language: its first and last name when either key is sent (null or blank empties a part); else its legacy full name
 * (`name_he`, `name_en`), kept as stored when it equals the stored full name and otherwise split at its first space; else
 * the stored names stay. A language with any part needs both, and at least one language must stay (NAME_INVALID, checked
 * by hand). A part that equals the stored one is not checked again by its letters, and a stored one-word name passes while
 * its language is untouched.
 */
export const UpdateMemberNamesBody = z.strictObject({
  name_he: z.string().nullable().optional(),
  name_en: z.string().nullable().optional(),
  expected_member_version: z.number().int().min(1),
  first_name_he: z.string().nullable().optional(),
  last_name_he: z.string().nullable().optional(),
  first_name_en: z.string().nullable().optional(),
  last_name_en: z.string().nullable().optional(),
});
export type UpdateMemberNamesBody = z.output<typeof UpdateMemberNamesBody>;

/**
 * Change a member's gender and birth date (D467): members.edit_names, a trainer only for their own trainees. Both fields
 * are sent; null clears one. There is no `email`: after registration only the client changes it, in Settings, so the
 * strict body refuses the key (INVALID_REQUEST). A birth date that is not a real date from 1900-01-01 to today in
 * Asia/Jerusalem is DETAILS_INVALID, checked by hand. `expected_version` is the member card's `version`.
 */
export const UpdateMemberDetailsBody = z.strictObject({
  gender: Gender.nullable(),
  birth_date: z.string().nullable(),
  expected_version: z.number().int().min(1),
});
export type UpdateMemberDetailsBody = z.output<typeof UpdateMemberDetailsBody>;

/**
 * Enter a purchased package (D101). A `personal` or `couples` entry is sold from the branch price list (plan 31): it names
 * a `price_id`, takes no `count` or `price_per_workout_minor`, and the entry's own kind decides whether it is a personal
 * or a couples sale (a `kind` that disagrees is refused). A couples sale credits both partners of the member's live couple
 * with the entry's size and needs a partner. For a member with no partner yet, `partner_member_id` and
 * `expected_partner_version` (sent together, only with a couples entry; plan 33, D316) link the pair in the same
 * transaction as the sale, and `expected_member_version` is then the member's own side of the link. A `counselling` entry (plan 21) takes a `count` and no `price_id`, credits
 * fitness counselling sessions to the member alone, and receptionists may enter it. `first_trainer_staff_id` is required
 * exactly when a personal sale goes to a member with no current trainer. `count` stays optional so older clients compile;
 * the server refuses it on a priced sale.
 */
export const CreatePackageBody = z.strictObject({
  kind: PackageKindInput.optional(),
  price_id: z.guid().optional(),
  count: z.number().int().min(1).max(500).optional(),
  expires_on: LOCAL_DATE.optional(),
  price_per_workout_minor: z.number().int().min(0).max(10_000_000).optional(),
  first_trainer_staff_id: z.guid().optional(),
  partner_member_id: z.guid().optional(),
  expected_partner_version: z.number().int().min(1).optional(),
  expected_member_version: z.number().int().min(1),
  reason: REASON.optional(),
});
export type CreatePackageBody = z.output<typeof CreatePackageBody>;

/**
 * A free workout given by the manager family (plan 31, D303, D308, D309): one workout for the member, or one couples
 * workout for each partner of the member's live couple. No price and no trainer are involved; the reason is required and
 * `expires_on` is optional (none means no expiry; a couples workout gives both partners the same date). The answer has
 * the shape of a package entry.
 */
export const FreeWorkoutKind = z.enum(['personal', 'couples']);
export const FreeWorkoutBody = z.strictObject({
  kind: FreeWorkoutKind,
  reason: REASON,
  expires_on: LOCAL_DATE.optional(),
  expected_member_version: z.number().int().min(1),
});
export type FreeWorkoutBody = z.output<typeof FreeWorkoutBody>;

/** A personal entry returns `package`; a couples entry returns `packages`: the requested member's row, then the partner's. */
export const createPackageResultOf = <P extends z.ZodType, M extends z.ZodType = typeof Member>(pkg: P, member: M = Member as unknown as M) =>
  z.union([z.object({ package: pkg, member }), z.object({ packages: z.tuple([pkg, pkg]), member })]);
export const CreatePackageResult = createPackageResultOf(Package);
export type CreatePackageResult = z.output<typeof CreatePackageResult>;

/** A manager moves a package's expiry later, or removes it with null (D115, D222); the reason is always required. */
export const ExtendExpiryBody = z.strictObject({
  expires_on: LOCAL_DATE.nullable(),
  expected_version: z.number().int().min(1),
  reason: REASON,
});
export type ExtendExpiryBody = z.output<typeof ExtendExpiryBody>;

/** Cursor query of the package and credit lists; every value is text on the wire. */
export const MemberPageQuery = z.strictObject({
  cursor: z.string().optional(),
  limit: z.string().regex(/^[0-9]{1,4}$/, 'Must be an integer.').optional(),
});
export type MemberPageQuery = z.output<typeof MemberPageQuery>;

// Trainer assignments (plan 14, Task 6; D124). A reassignment closes the current row and opens a new one.

/** One trainer assignment of a member; `valid_until` is null on the current one. `reason` is staff-facing: null for the member. */
export const Assignment = z.object({
  id: z.string(),
  member_id: z.string(),
  trainer_staff_id: z.string(),
  trainer_display_name: z.string(),
  valid_from: z.string(),
  valid_until: z.string().nullable(),
  reason: z.string().nullable(),
});
export type Assignment = z.output<typeof Assignment>;

export const AssignmentList = OkList(Assignment);

/** A consultant or a manager (re)assigns the member's trainer; the reason is always required. */
export const ReassignBody = z.strictObject({
  trainer_staff_id: z.guid(),
  expected_member_version: z.number().int().min(1),
  reason: REASON,
});
export type ReassignBody = z.output<typeof ReassignBody>;

export const ReassignResult = z.object({ assignment: Assignment, member: Member });
export type ReassignResult = z.output<typeof ReassignResult>;

// Assigned consultant (plan 21, Task 6; ruling 6). Same shape as the trainer assignment, with the consultant's id and name.

/** One consultant assignment of a member; `valid_until` is null on the current one. */
export const ConsultantAssignment = z.object({
  id: z.string(),
  member_id: z.string(),
  consultant_staff_id: z.string(),
  consultant_display_name: z.string(),
  valid_from: z.string(),
  valid_until: z.string().nullable(),
  reason: z.string(),
});
export type ConsultantAssignment = z.output<typeof ConsultantAssignment>;

export const ConsultantAssignmentList = OkList(ConsultantAssignment);

/** A receptionist, consultant or manager (re)assigns the member's consultant; the reason is always required. */
export const ReassignConsultantBody = z.strictObject({
  consultant_staff_id: z.guid(),
  expected_member_version: z.number().int().min(1),
  reason: REASON,
});
export type ReassignConsultantBody = z.output<typeof ReassignConsultantBody>;

// Activity, membership expiry and admission revocation (plan 14, Task 7). Manager only; the reason is always required.

/** A manager switches a member on or off (D098, D220). The same value again changes nothing. */
export const ActivityBody = z.strictObject({
  active: z.boolean(),
  expected_version: z.number().int().min(1),
  reason: REASON,
});
export type ActivityBody = z.output<typeof ActivityBody>;

/** A manager sets the membership's last day, or removes it with null (D213, D221); an earlier date is allowed. */
export const MembershipExpiryBody = z.strictObject({
  expires_on: LOCAL_DATE.nullable(),
  expected_version: z.number().int().min(1),
  reason: REASON,
});
export type MembershipExpiryBody = z.output<typeof MembershipExpiryBody>;

/** A manager withdraws the member's admission; appointments stay as they are. */
export const RevokeBody = z.strictObject({
  expected_version: z.number().int().min(1),
  reason: REASON,
});
export type RevokeBody = z.output<typeof RevokeBody>;
