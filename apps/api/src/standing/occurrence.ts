import {
  DomainError,
  PILOT_TIME_ZONE,
  occurrenceDisplayInstant,
  occurrenceRange,
  selectCouplesFunding,
  selectFundingPackage,
  type StandingSkipReason,
  type StandingSlot,
  type Window,
  PROVIDER_KIND,
} from '@omni/booking-domain';
import { sql } from 'drizzle-orm';
import { Temporal } from 'temporal-polyfill';
import { assembleWindows } from '../booking/assemble.js';
import { loadMember, loadProfile, memberBookableOn, loadType, memberPackages, periodsOverlapping, publishedWindows } from '../booking/load.js';
import type { Tx } from '../db/client.js';

// The shared booker for ONE occurrence of a standing series (D188-D191). The series-save path (app_api) and the
// weekly worker (app_worker) both call it inside their own transaction, so the two can never disagree about what an
// occurrence needs. It reads only what app_worker may read and never calls an app_api-only function (the booking
// scope lock, app.lock_booking_scope, is deliberately not used): the SQL lock below serialises the occurrence itself.

export type OccurrenceOutcome =
  | { localDate: string; localTime: string; outcome: 'booked'; appointmentId: string }
  | { localDate: string; localTime: string; outcome: 'skipped'; reason: StandingSkipReason }
  | { localDate: string; localTime: string; outcome: 'settled' | 'inactive' | 'reassigned' };

type Locked = {
  status: 'ok' | 'settled' | 'inactive' | 'reassigned';
  series_id: string;
  member_id: string;
  partner_member_id: string | null;
  provider_profile_id: string;
  appointment_type_id: string;
  local_time: string;
  duration_minutes: number;
  period_ids: string[];
  branch_id: string;
  provider_staff_id: string;
};

/**
 * Books (or settles as a skip) the occurrence of `slotId` on `localDate`, in the caller's transaction. A
 * `reassigned` outcome is returned, not thrown: the lock already stopped the series, and the caller must COMMIT that.
 * A FUNDING_CHANGED raise from the SQL booking means the lock order is broken and propagates untouched.
 */
export async function bookStandingOccurrence(
  tx: Tx,
  slotId: string,
  localDate: Temporal.PlainDate,
  opts: { notifySkip: boolean; now: Temporal.Instant },
): Promise<OccurrenceOutcome> {
  const date = localDate.toString();
  const rows = await tx.execute<Locked>(sql`
    select l.status, l.series_id::text as series_id, l.member_id::text as member_id,
           l.partner_member_id::text as partner_member_id,
           l.provider_profile_id::text as provider_profile_id, l.appointment_type_id::text as appointment_type_id,
           to_char(l.local_time, 'HH24:MI') as local_time, l.duration_minutes::int as duration_minutes,
           l.period_ids::text[] as period_ids, s.branch_id::text as branch_id,
           l.trainer_staff_id::text as provider_staff_id
    from app.lock_standing_occurrence(${slotId}::uuid, ${date}::date) l
    left join app.standing_series s on s.id = l.series_id`);
  const lock = rows[0];
  if (lock === undefined) throw new DomainError('NOT_FOUND');
  const at = { localDate: date, localTime: lock.local_time };
  if (lock.status !== 'ok') return { ...at, outcome: lock.status };
  // D499: access switched off between the scan and now. Not a skip: nothing is recorded, so the date is due again once access
  // is back on. The worker drops this quietly; the series-save path answers it to the manager.
  const off = await tx.execute<{ off: boolean }>(sql`
    select exists (select 1 from app.staff_branch_access_off o
                    where o.staff_id = ${lock.provider_staff_id}::uuid and o.branch_id = ${lock.branch_id}::uuid) as off`);
  if (off[0]?.off === true) throw new DomainError('PROVIDER_ACCESS_OFF');

  const slot: StandingSlot = {
    weekday: localDate.dayOfWeek % 7,
    localTime: Temporal.PlainTime.from(lock.local_time),
    durationMinutes: lock.duration_minutes,
  };

  const skip = async (reason: StandingSkipReason, startsAt: Temporal.Instant): Promise<OccurrenceOutcome> => {
    await tx.execute(sql`
      select app.record_standing_skip(${slotId}::uuid, ${date}::date, ${startsAt.toString()}::timestamptz,
                                      ${reason}::text, ${opts.notifySkip}::boolean)`);
    return { ...at, outcome: 'skipped', reason };
  };

  const range = occurrenceRange(localDate, slot, PILOT_TIME_ZONE);
  if (!range.ok) {
    // the wall-clock time does not exist (spring gap): the notice shows the instant the clocks jump to
    return skip('INVALID_LOCAL_TIME', occurrenceDisplayInstant(localDate, slot, PILOT_TIME_ZONE));
  }
  if (Temporal.Instant.compare(range.startsAt, opts.now) <= 0) throw new DomainError('INVALID_REQUEST');

  // book.ts order: member, type, provider, containment, funding
  const member = await loadMember(tx, lock.member_id);
  if (member === undefined) throw new DomainError('NOT_FOUND');
  if (!memberBookableOn(member, localDate)) return skip('MEMBER_INACTIVE', range.startsAt);
  // a couples series: the second member must be bookable too (the skip reason is the same, D190)
  if (lock.partner_member_id !== null) {
    const partner = await loadMember(tx, lock.partner_member_id);
    if (partner === undefined) throw new DomainError('NOT_FOUND');
    if (!memberBookableOn(partner, localDate)) return skip('MEMBER_INACTIVE', range.startsAt);
  }
  const type = await loadType(tx, lock.appointment_type_id);
  if (type === undefined) throw new DomainError('NOT_FOUND');
  if (!type.enabled) return skip('TYPE_DISABLED', range.startsAt);
  // the same three conditions as book.ts; app_worker may read these columns (provider_profiles, staff_members state,
  // staff_role_grants), so the check stays on the TypeScript side
  const profile = await loadProfile(tx, lock.branch_id, lock.provider_staff_id, PROVIDER_KIND.trainer);
  if (profile === undefined || !profile.enabled || profile.state !== 'active' || !profile.granted) {
    return skip('PROVIDER_UNAVAILABLE', range.startsAt);
  }

  const locked = new Set(lock.period_ids);
  const periods = (await periodsOverlapping(tx, lock.branch_id, lock.provider_profile_id, localDate, localDate)).filter((p) =>
    locked.has(p.id),
  );
  const windows: Window[] = await assembleWindows(tx, {
    branchId: lock.branch_id,
    providerStaffId: lock.provider_staff_id,
    profileId: lock.provider_profile_id,
    periods,
    from: range.startsAt,
    to: range.endsAt,
    fromDate: localDate,
    toDateInclusive: localDate,
    includeDrafts: true,
  });
  const contains = (w: Window): boolean =>
    Temporal.Instant.compare(w.startsAt, range.startsAt) <= 0 && Temporal.Instant.compare(w.endsAt, range.endsAt) >= 0;
  const window = windows.find(contains);
  if (window === undefined) {
    // same decision as containment.ts: a published window covering the range that the branch hours clipped away
    const raw = await publishedWindows(tx, lock.branch_id, lock.provider_staff_id, range.startsAt, range.endsAt);
    return skip(raw.some(contains) ? 'OUTSIDE_BRANCH_HOURS' : 'OUTSIDE_AVAILABILITY', range.startsAt);
  }

  // Funding: one personal package, or one couples package from each member (the first member's failure is reported
  // first; the reasons are the same either way). Neither package is debited unless both can fund.
  let funding: { packageId: string };
  let partnerPackageId: string | null = null;
  if (lock.partner_member_id === null) {
    const single = selectFundingPackage(await memberPackages(tx, lock.member_id, 'personal'), localDate);
    if (!single.ok) return skip(single.code, range.startsAt);
    funding = single;
  } else {
    const both = selectCouplesFunding(
      await memberPackages(tx, lock.member_id, 'couples'),
      await memberPackages(tx, lock.partner_member_id, 'couples'),
      localDate,
    );
    if (!both.a.ok) return skip(both.a.code, range.startsAt);
    if (!both.b.ok) return skip(both.b.code, range.startsAt);
    funding = both.a;
    partnerPackageId = both.b.packageId;
  }

  const booked = await tx.execute<{ appointment_id: string | null; skip_reason: StandingSkipReason | null }>(sql`
    select b.appointment_id::text as appointment_id, b.skip_reason
    from app.book_standing_occurrence(${slotId}::uuid, ${date}::date, ${range.startsAt.toString()}::timestamptz,
                                      ${range.endsAt.toString()}::timestamptz, ${window.periodId}::uuid,
                                      ${window.windowId}::uuid, ${funding.packageId}::uuid,
                                      ${opts.notifySkip}::boolean, ${partnerPackageId}::uuid) b`);
  const result = booked[0];
  if (result === undefined) throw new DomainError('INTERNAL_ERROR');
  if (result.appointment_id !== null) return { ...at, outcome: 'booked', appointmentId: result.appointment_id };
  if (result.skip_reason === null) throw new DomainError('INTERNAL_ERROR');
  return { ...at, outcome: 'skipped', reason: result.skip_reason };
}
