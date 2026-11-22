import {
  PILOT_TIME_ZONE,
  defaultColourKey,
  isOutsideBranchHours,
  tourAllowedActions,
  type RegularHoursRow,
  type SpecialDate,
} from '@omni/booking-domain';
import { Temporal } from 'temporal-polyfill';
import type { Viewer } from '../booking/load.js';
import { domainActor, factsOf, type TourRow } from './load.js';

/**
 * The Tour projection for one viewer. Everyone who may read a tour reads all of its fields (D380: the acting roles with
 * tours.read see every tour of the branch). The guest and the cancel note are null once the guest is erased, by the
 * worker's sweep or by the 90-day rule alone; the reason, the marks and the time stay. Never the organization id.
 */
export function toTour(
  row: TourRow,
  viewer: Viewer,
  now: Temporal.Instant,
  hours?: { regular: readonly RegularHoursRow[]; specials: readonly SpecialDate[] },
): Record<string, unknown> {
  const startsAt = Temporal.Instant.from(row.starts_at);
  const endsAt = Temporal.Instant.from(row.ends_at);
  const out: Record<string, unknown> = {
    id: row.id,
    branch_id: row.branch_id,
    giver_staff_id: row.giver_staff_id,
    giver_name: row.giver_name ?? '',
    starts_at: startsAt.toString(),
    ends_at: endsAt.toString(),
    status: row.status,
    guest: row.guest_erased || row.guest_name === null || row.guest_phone_e164 === null
      ? null
      : { name: row.guest_name, phone_e164: row.guest_phone_e164 },
    guest_erased: row.guest_erased,
    attended: row.attended,
    joined: row.joined,
    joined_source: row.joined_source,
    cancel_reason: row.cancel_reason,
    cancel_note: row.guest_erased ? null : row.cancel_note,
    created_by_name: row.created_by_name ?? '',
    version: row.version,
    allowed_actions: tourAllowedActions(domainActor(viewer), factsOf(row), now),
    // violet for everyone: a tour has no per-viewer colour override
    colour: { key: defaultColourKey('tour') },
    // D499: a confirmed tour whose giver's access to the branch is off can only be cancelled or handed to another receptionist
    provider_access_off: row.provider_access_off,
  };
  // D154: a confirmed tour the branch hours no longer cover is flagged, as an appointment is.
  if (hours !== undefined && row.status === 'confirmed') {
    out['outside_branch_hours'] = isOutsideBranchHours(startsAt, endsAt, hours.regular, hours.specials, PILOT_TIME_ZONE);
  }
  return out;
}
