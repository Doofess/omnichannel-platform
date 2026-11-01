import { z } from 'zod';

// Standing weekly appointments as the phone reads and writes them (plan 19). Requests are strict and match
// apps/api/src/standing/series.ts field for field; responses are tolerant (see envelope.ts).

const open = <const T extends readonly [string, ...string[]]>(known: T) => z.union([z.enum(known), z.string()]);

const HHMM = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const uuid = z.string().regex(UUID_RE, 'Must be a UUID.');
/** What happens to the dates already booked when a series is changed or stopped. */
export const SeriesBookedFuture = z.enum(['keep', 'cancel']);

export const SERIES_STATES = ['active', 'stopped'] as const;
export const OCCURRENCE_OUTCOMES = ['booked', 'skipped'] as const;
/** What became of one date of a series; open, so a client tolerates an outcome the server adds later. */
export const StandingOccurrenceOutcome = open(OCCURRENCE_OUTCOMES);

/** One weekly time of a request: weekday 0 (Sunday) to 6, a local `HH:MM`; the duration defaults to the type's. */
export const StandingSlotBody = z.strictObject({
  weekday: z.number().int().min(0).max(6),
  local_time: z.string().regex(HHMM, 'Must be a time, HH:MM.'),
  duration_minutes: z.number().int().optional(),
});
export type StandingSlotBody = z.output<typeof StandingSlotBody>;

export const CreateSeriesBody = z.strictObject({
  member_id: uuid,
  appointment_type_id: uuid,
  books_from: z.string().regex(DATE, 'Must be a date, YYYY-MM-DD.').optional(),
  slots: z.array(StandingSlotBody),
  reason: z.string().optional(),
});
export type CreateSeriesBody = z.output<typeof CreateSeriesBody>;

export const ChangeSeriesBody = z.strictObject({
  expected_version: z.number().int().min(1),
  slots: z.array(StandingSlotBody),
  booked_future: SeriesBookedFuture.optional(),
  reason: z.string().optional(),
});
export type ChangeSeriesBody = z.output<typeof ChangeSeriesBody>;

export const StopSeriesBody = z.strictObject({
  expected_version: z.number().int().min(1),
  booked_future: SeriesBookedFuture.optional(),
  reason: z.string().optional(),
});
export type StopSeriesBody = z.output<typeof StopSeriesBody>;

export const StandingSlot = z.object({
  id: z.string(),
  weekday: z.number().int(),
  local_time: z.string(),
  duration_minutes: z.number().int(),
});
export type StandingSlot = z.output<typeof StandingSlot>;

/** One date of a series: booked, or skipped with the refusal code in `reason`. */
export const StandingOccurrence = z.object({
  local_date: z.string(),
  local_time: z.string(),
  outcome: StandingOccurrenceOutcome,
  reason: z.string().optional(),
  appointment_id: z.string().optional(),
  // null when the viewer cannot see the appointment (e.g. that date was handed off to another trainer).
  appointment_status: z.string().nullish(),
});
export type StandingOccurrence = z.output<typeof StandingOccurrence>;

export const StandingSeries = z.object({
  id: z.string(),
  version: z.number().int(),
  member_id: z.string(),
  member_name: z.string().nullable(),
  partner_member_id: z.string().nullable(),
  partner_name: z.string().nullable(),
  appointment_type_id: z.string(),
  books_from: z.string(),
  state: open(SERIES_STATES),
  stop_reason: z.string().nullable(),
  slots: z.array(StandingSlot),
  /** Present on the list (from today on); absent on a write's `series`. */
  occurrences: z.array(StandingOccurrence).optional(),
});
export type StandingSeries = z.output<typeof StandingSeries>;

export const SeriesList = z.object({ series: z.array(StandingSeries) });
export type SeriesList = z.output<typeof SeriesList>;

/** `occurrences` on create and change; `cancelled` (appointment ids) on change and stop. */
export const SeriesWriteResult = z.object({
  series: StandingSeries,
  occurrences: z.array(StandingOccurrence).optional(),
  cancelled: z.array(z.string()).optional(),
});
export type SeriesWriteResult = z.output<typeof SeriesWriteResult>;
