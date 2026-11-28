import { z } from 'zod';
import { Appointment } from './appointments.js';
import { Tour } from './tours.js';

// Appointment search (S31, D538, D539): one keyset-paged list of the confirmed appointments the acting role may see and,
// for a role with tours.read, the confirmed tours that are not erased. Responses are tolerant (see envelope.ts); the
// request is strict and matches apps/api/src/routes/search.ts field for field.

const open = <const T extends readonly [string, ...string[]]>(known: T) => z.union([z.enum(known), z.string()]);

export const APPOINTMENT_SEARCH_KINDS = ['appointment', 'tour'] as const;

/** `search` is read by the server (2 to 100 characters after its invisible marks are dropped); every value is text on the wire. */
export const AppointmentSearchQuery = z.strictObject({
  search: z.string(),
  limit: z.string().optional(),
  cursor: z.string().optional(),
});
export type AppointmentSearchQuery = z.output<typeof AppointmentSearchQuery>;

/**
 * One hit. Exactly one of `appointment` and `tour` is present, the one `kind` names; a client skips a hit whose kind it
 * does not know. `upcoming` says which part of the list the hit is in (it ends after the listing's `as_of`).
 */
export const AppointmentSearchHit = z.object({
  kind: open(APPOINTMENT_SEARCH_KINDS),
  upcoming: z.boolean(),
  appointment: Appointment.optional(),
  tour: Tour.optional(),
});
export type AppointmentSearchHit = z.output<typeof AppointmentSearchHit>;
