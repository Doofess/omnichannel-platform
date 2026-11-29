import { z } from 'zod';
import { AppointmentColourSchema } from './colours.js';

// Appointments, types, providers and availability as the phone reads and writes them (plan 18). Requests are strict and
// match apps/api/src/routes/booking-write.ts field for field; responses are tolerant (see envelope.ts).

const open = <const T extends readonly [string, ...string[]]>(known: T) => z.union([z.enum(known), z.string()]);

export const ALLOWED_ACTIONS = ['move', 'duration', 'cancel', 'contact', 'prepared_reminder'] as const;
export const PROVIDER_KINDS = ['trainer', 'consultant'] as const;
export const TYPE_KINDS = ['trainer_session', 'couples_session', 'consultant_meeting'] as const;

/** Staff only (S19, D532): which session of its package a funded appointment is, and the package's use and expiry. */
const PackageDetail = z.object({
  /** The session's place in booking order: the imported used count plus its rank among the package's kept sessions. */
  number: z.number().int(),
  count: z.number().int(),
  used: z.number().int(),
  /** YYYY-MM-DD, or null for a package with no expiry. */
  expires_on: z.string().nullable(),
  /** A free session (a free-workout package). */
  free: z.boolean(),
});

const Credit = z.object({
  source: open(['package', 'manager_override'] as const),
  package_id: z.string().optional(),
  package_expired_now: z.boolean().optional(),
  returned: z.boolean(),
  /** Staff only, never on a history read or a returned or override credit; left out when the package is not readable. */
  package_detail: PackageDetail.optional(),
});

/** The server's `toAppointment` projection for one viewer; staff-only fields are optional. */
export const Appointment = z.object({
  id: z.string(),
  branch_id: z.string(),
  /** `first_name` (Q1, D542): the member's saved first name in the viewer's language, beside `display_name`; optional. */
  member: z.object({ id: z.string(), display_name: z.string().optional(), first_name: z.string().optional() }),
  couple_id: z.string().nullable(),
  partner_member_id: z.string().nullable(),
  partner_display_name: z.string().nullable(),
  provider: z.object({ staff_id: z.string(), display_name: z.string().optional(), kind: open(PROVIDER_KINDS) }),
  type: z.object({ id: z.string(), name_he: z.string(), name_en: z.string().nullable(), color: z.string() }),
  /** The viewer's resolved colour (plan 22): their override, else the kind default. Never another viewer's. */
  colour: AppointmentColourSchema,
  starts_at: z.string(),
  ends_at: z.string(),
  duration_minutes: z.number().int(),
  status: open(['confirmed', 'cancelled'] as const),
  version: z.number().int(),
  history: z.boolean(),
  /** A consultant meeting booked before counselling packages: it uses no session and cancels without a return choice. */
  unfunded_legacy: z.boolean(),
  allowed_actions: z.array(open(ALLOWED_ACTIONS)),
  credit: Credit.optional(),
  partner_credit: Credit.optional(),
  cancel_reason: z.string().optional(),
  created_by: z.object({ actor_id: z.string(), role: z.string() }).optional(),
  outside_branch_hours: z.boolean().optional(),
  hours_revision: z.union([z.number(), z.string()]).optional(),
  /** Staff only (D499): the appointment is confirmed and its provider's access to the branch is off, so it can only be cancelled or handed to another provider. */
  provider_access_off: z.boolean().optional(),
});
export type Appointment = z.output<typeof Appointment>;

export const AppointmentType = z.object({
  id: z.string(),
  branch_id: z.string(),
  kind: open(TYPE_KINDS),
  name_he: z.string(),
  name_en: z.string().nullable(),
  color: z.string(),
  default_duration_minutes: z.number().int(),
  enabled: z.boolean(),
  version: z.number().int(),
});
export type AppointmentType = z.output<typeof AppointmentType>;

export const Provider = z.object({
  id: z.string(),
  display_name: z.string(),
  form_of_address: z.string().optional(),
  state: z.string().optional(),
  version: z.number().int().optional(),
  /** A member's read only (D499): false while the assigned trainer's access to the branch is off, so nothing can be booked with them. */
  taking_bookings: z.boolean().optional(),
  provider_profiles: z.array(
    z.object({ id: z.string(), branch_id: z.string(), kind: open(PROVIDER_KINDS), enabled: z.boolean() }),
  ),
});
export type Provider = z.output<typeof Provider>;

export const FreeWindow = z.object({
  period_id: z.string(),
  state: open(['draft', 'published_locked'] as const),
  window_id: z.string().optional(),
  period_version: z.number().int(),
  starts_at: z.string(),
  ends_at: z.string(),
});
export type FreeWindow = z.output<typeof FreeWindow>;

export const OfferedStart = z.object({
  starts_at: z.string(),
  state: open(['draft', 'published_locked'] as const),
  period_id: z.string(),
  window_id: z.string().optional(),
});
export type OfferedStart = z.output<typeof OfferedStart>;

export const Availability = z.object({
  provider_staff_id: z.string(),
  appointment_type_id: z.string(),
  duration_minutes: z.number().int(),
  timezone: z.string(),
  from: z.string(),
  to: z.string(),
  free_windows: z.array(FreeWindow),
  /** Bookable starts for `duration_minutes` (plan 27, D274); optional so a response from an older API still parses. */
  offered_starts: z.array(OfferedStart).optional(),
  eligibility: z.object({
    bookable: z.boolean(),
    reason_codes: z.array(z.string()),
    min_notice_hours: z.number().nullable().optional(),
  }),
});
export type Availability = z.output<typeof Availability>;

export const AppointmentContact = z.object({
  destination: open(['trainer', 'branch'] as const),
  whatsapp_url: z.string(),
});
export type AppointmentContact = z.output<typeof AppointmentContact>;

export const PreparedReminder = z.object({
  whatsapp_url: z.string(),
  prepared_text: z.string(),
  delivery_status: z.string(),
});
export type PreparedReminder = z.output<typeof PreparedReminder>;

/** One entry of a problem's `conflicts` for MEMBER_OVERLAP_CONFIRMATION_REQUIRED. */
export const OverlapConflict = z.object({
  appointment_id: z.string().optional(),
  starts_at: z.string(),
  ends_at: z.string(),
});
export type OverlapConflict = z.output<typeof OverlapConflict>;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const INSTANT_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,9})?)?(Z|[+-]\d{2}:\d{2})$/i;
const uuid = z.string().regex(UUID_RE, 'Must be a UUID.');
const instant = z.string().regex(INSTANT_RE, 'Must be an RFC 3339 instant with an offset.');
const duration = z.number().int().min(15).max(240).multipleOf(15);
const reason = z.string().trim().min(1).max(500);
const version = z.number().int().min(1);

export const BookBody = z.strictObject({
  member_id: uuid.optional(),
  provider_staff_id: uuid,
  appointment_type_id: uuid,
  starts_at: instant,
  duration_minutes: duration.optional(),
  overlap_confirmation: z.string().min(1).max(256).optional(),
  /** A counselling meeting with a consultant other than the member's assigned one (CONSULTANT_CONFIRMATION_REQUIRED). */
  other_consultant_confirmed: z.literal(true).optional(),
});
export type BookBody = z.output<typeof BookBody>;

export const MoveBody = z.strictObject({
  starts_at: instant,
  duration_minutes: duration.optional(),
  provider_staff_id: uuid.optional(),
  expected_version: version,
  confirmed: z.boolean(),
  reason,
  overlap_confirmation: z.string().min(1).max(256).optional(),
});
export type MoveBody = z.output<typeof MoveBody>;

export const DurationBody = z.strictObject({
  duration_minutes: duration,
  expected_version: version,
  confirmed: z.literal(true),
  reason,
  overlap_confirmation: z.string().min(1).max(256).optional(),
});
export type DurationBody = z.output<typeof DurationBody>;

export const CancelBody =z.strictObject({
  expected_version: version,
  confirmed: z.literal(true),
  reason,
  return_credit: z.boolean().optional(),
  /** A requester (trainer, consultant, vice or fitness manager) keeps the credit and asks a decider to return it (D311). */
  no_charge_request: z.strictObject({ reason }).optional(),
});
export type CancelBody = z.output<typeof CancelBody>;

/** Appointment list query string; the client sends every value as text. */
export const AppointmentListQuery = z.strictObject({
  view: z.enum(['upcoming', 'history', 'all']).optional(),
  status: z.enum(['confirmed', 'cancelled']).optional(),
  provider_staff_id: z.string().optional(),
  member_id: z.string().optional(),
  from: z.string().optional(),
  to: z.string().optional(),
  limit: z.union([z.string(), z.number()]).optional(),
  cursor: z.string().optional(),
});
export type AppointmentListQuery = z.output<typeof AppointmentListQuery>;
