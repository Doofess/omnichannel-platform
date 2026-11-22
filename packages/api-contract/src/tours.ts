import { z } from 'zod';
import { TOUR_CANCEL_REASONS } from '@omni/booking-domain';
import { PHONE_E164 } from './requests.js';

// Receptionist tours (D382, D396-D404): ten-minute visits a receptionist gives to a guest recorded by name and phone only.
// Requests are strict and match apps/api/src/routes/tours.ts field for field; responses are tolerant (see envelope.ts).

const open = <const T extends readonly [string, ...string[]]>(known: T) => z.union([z.enum(known), z.string()]);

export const TOUR_ACTIONS = ['move', 'cancel', 'edit_guest', 'mark', 'prepared_whatsapp'] as const;
export const TOUR_JOINED_SOURCES = ['auto', 'staff'] as const;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const INSTANT_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,9})?)?(Z|[+-]\d{2}:\d{2})$/i;
const uuid = z.string().regex(UUID_RE, 'Must be a UUID.');
const instant = z.string().regex(INSTANT_RE, 'Must be an RFC 3339 instant with an offset.');
const version = z.number().int().min(1);
const GUEST_NAME = z.string().trim().min(1).max(80);
const GUEST_PHONE = z.string().regex(PHONE_E164, 'Must be an E.164 number.');

export const TourGuest = z.object({ name: z.string(), phone_e164: z.string() });
export type TourGuest = z.output<typeof TourGuest>;

/** The server's `toTour` projection. `guest` and `cancel_note` are null once erased, or once the tour ended over 90 days ago. */
export const Tour = z.object({
  id: z.string(),
  branch_id: z.string(),
  giver_staff_id: z.string(),
  giver_name: z.string(),
  starts_at: z.string(),
  ends_at: z.string(),
  status: open(['confirmed', 'cancelled'] as const),
  guest: TourGuest.nullable(),
  guest_erased: z.boolean(),
  /** null: not marked yet. A no-show is false, never a cancellation (D401). */
  attended: z.boolean().nullable(),
  joined: z.boolean(),
  joined_source: open(TOUR_JOINED_SOURCES).nullable(),
  cancel_reason: open(TOUR_CANCEL_REASONS).nullable(),
  cancel_note: z.string().nullable(),
  /** Present on a confirmed tour: true when the branch hours now leave the tour outside them (D154). */
  outside_branch_hours: z.boolean().optional(),
  /** D499: the tour is confirmed and its giver's access to the branch is off, so it can only be cancelled or handed to another receptionist. */
  provider_access_off: z.boolean().optional(),
  created_by_name: z.string(),
  version: z.number().int(),
  allowed_actions: z.array(open(TOUR_ACTIONS)),
  /** Always `violet` today; a newer server may add keys. */
  colour: z.object({ key: z.string() }),
});
export type Tour = z.output<typeof Tour>;

/** One active receptionist who can give a tour; `free` only when the request named `starts_at`. */
export const TourGiver = z.object({ staff_id: z.string(), display_name: z.string(), free: z.boolean().optional() });
export type TourGiver = z.output<typeof TourGiver>;

export const CreateTourBody = z.strictObject({
  /** Defaults to the acting staff member; only a manager-family role may name another receptionist. */
  giver_staff_id: uuid.optional(),
  starts_at: instant,
  guest_name: GUEST_NAME,
  guest_phone_e164: GUEST_PHONE,
});
export type CreateTourBody = z.output<typeof CreateTourBody>;

export const MoveTourBody = z.strictObject({
  starts_at: instant,
  /** Only a manager-family role may change the giver. */
  giver_staff_id: uuid.optional(),
  expected_version: version,
});
export type MoveTourBody = z.output<typeof MoveTourBody>;

export const CancelTourBody = z
  .strictObject({
    expected_version: version,
    reason: z.enum(TOUR_CANCEL_REASONS),
    /** Only with `other`; kept until the guest's details are erased. */
    note: z.string().trim().min(1).max(500).optional(),
  })
  .refine((b) => b.note === undefined || b.reason === 'other', { message: 'A note is only allowed with "other".', path: ['note'] });
export type CancelTourBody = z.output<typeof CancelTourBody>;

export const EditTourGuestBody = z.strictObject({
  guest_name: GUEST_NAME,
  guest_phone_e164: GUEST_PHONE,
  expected_version: version,
});
export type EditTourGuestBody = z.output<typeof EditTourGuestBody>;

export const MarkTourBody = z
  .strictObject({
    /** null clears the mark. */
    attended: z.boolean().nullable().optional(),
    /** Setting it records the staff source; false clears it. */
    joined: z.boolean().optional(),
    expected_version: version,
  })
  .refine((b) => b.attended !== undefined || b.joined !== undefined, { message: 'Give attended, joined or both.', path: ['attended'] });
export type MarkTourBody = z.output<typeof MarkTourBody>;
