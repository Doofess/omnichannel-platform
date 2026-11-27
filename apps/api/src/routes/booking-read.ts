import {
  DomainError,
  PILOT_TIME_ZONE,
  freeWindows,
  isWorkoutKind,
  localDateOf,
  offeredStarts,
  packageKindFor,
  selectCouplesFunding,
  selectFundingPackage,
  type FundingPackage,
  type FundingResult,
  type Window,
  PROVIDER_KIND,
} from '@omni/booking-domain';
import { sql, type SQL } from 'drizzle-orm';
import { Hono } from 'hono';
import { Temporal } from 'temporal-polyfill';
import type { AppDeps, AppEnv } from '../app.js';
import {
  CURSOR_NAME_ID,
  CURSOR_TS_ID,
  CURSOR_TS_ID_AS_OF,
  accountBranches,
  busyRanges,
  withoutOwnRange,
  currentTrainer,
  decodeCursor,
  getAppointment,
  liveCoupleOf,
  loadBranch,
  loadMember,
  memberBookableOn,
  membershipExpiry,
  loadProfile,
  loadType,
  loadViewer,
  lockCouplePackages,
  memberDirectory,
  staffAccessOn,
  memberOwnConfirmed,
  memberPackages,
  paginate,
  parseLimit,
  partnerActiveOn,
  periodsOverlapping,
  selectAppointments,
  selectStaffProviders,
  selectTypes,
  type BranchRow,
  type TypeRow,
  type Viewer,
} from '../booking/load.js';
import { INSTANT, assembleWindows } from '../booking/assemble.js';
import { withPackageDetails } from '../booking/credit-package.js';
import { toAppointment } from '../booking/project.js';
import { waUrl } from '../booking/whatsapp.js';
import { currentConsultantCard } from '../members/consultants.js';
import { assertNotHidden } from '../members/packages.js';
import { withActor, type Tx } from '../db/client.js';
import { UUID, idParam } from '../http/body.js';
import { InvalidRequestError } from '../http/problem.js';
import { ok, okList } from '../http/respond.js';

// Booking read endpoints (plan 3, Task 4). Everything is read through withActor, so RLS decides visibility; the three
// definer helpers (provider_busy, member_provider_directory, actor_branches) cover what RLS withholds on purpose.

const MAX_RANGE_DAYS = 31;
const RANGE_NS = BigInt(MAX_RANGE_DAYS) * 86_400n * 1_000_000_000n;
const KINDS = [PROVIDER_KIND.trainer, PROVIDER_KIND.consultant] as const;
const TYPE_KINDS = ['trainer_session', 'couples_session', 'consultant_meeting'] as const;
const VIEWS = ['upcoming', 'history', 'all'] as const;
const STATUSES = ['confirmed', 'cancelled'] as const;

type Query = Record<string, string>;

export function invalid(field: string, message: string): never {
  throw new InvalidRequestError([{ field, message }]);
}
export function uuidParam(q: Query, name: string): string | undefined {
  const v = q[name];
  if (v === undefined) return undefined;
  if (!UUID.test(v)) invalid(name, 'Must be a UUID.');
  return v.toLowerCase();
}
function requiredUuid(q: Query, name: string): string {
  return uuidParam(q, name) ?? invalid(name, 'Required.');
}
function enumParam<T extends string>(q: Query, name: string, allowed: readonly T[]): T | undefined {
  const v = q[name];
  if (v === undefined) return undefined;
  if (!(allowed as readonly string[]).includes(v)) invalid(name, `Must be one of ${allowed.join(', ')}.`);
  return v as T;
}
function boolParam(q: Query, name: string): boolean | undefined {
  const v = q[name];
  if (v === undefined) return undefined;
  if (v !== 'true' && v !== 'false') invalid(name, 'Must be true or false.');
  return v === 'true';
}
/** An RFC 3339 instant with an explicit offset; a bare local time is not an instant. */
export function instantParam(q: Query, name: string, required: boolean): Temporal.Instant | undefined {
  const v = q[name];
  if (v === undefined) return required ? invalid(name, 'Required.') : undefined;
  if (!INSTANT.test(v)) invalid(name, 'Must be an RFC 3339 timestamp with an offset.');
  try {
    return Temporal.Instant.from(v);
  } catch {
    return invalid(name, 'Must be an RFC 3339 timestamp with an offset.');
  }
}
/** `from < to`, and a span of at most 31 days when `capped` (X12: TIME_RANGE_INVALID). */
export function assertRange(from: Temporal.Instant, to: Temporal.Instant, capped: boolean): void {
  if (Temporal.Instant.compare(from, to) >= 0) throw new DomainError('TIME_RANGE_INVALID');
  if (capped && to.epochNanoseconds - from.epochNanoseconds > RANGE_NS) throw new DomainError('TIME_RANGE_INVALID');
}
export function nowOf(deps: Pick<AppDeps, 'now'>): Temporal.Instant {
  return Temporal.Instant.fromEpochMilliseconds((deps.now?.() ?? new Date()).getTime());
}
export function ts(i: Temporal.Instant): string {
  return i.toString();
}
const later = (a: Temporal.Instant, b: Temporal.Instant): Temporal.Instant => (Temporal.Instant.compare(a, b) >= 0 ? a : b);
const earlier = (a: Temporal.Instant, b: Temporal.Instant): Temporal.Instant => (Temporal.Instant.compare(a, b) <= 0 ? a : b);

function branchProjection(b: BranchRow): Record<string, unknown> {
  const out: Record<string, unknown> = { id: b.id, name_he: b.name_he };
  if (b.name_en !== null) out['name_en'] = b.name_en;
  out['timezone'] = b.timezone;
  out['whatsapp_contact_url'] = b.whatsapp_phone_e164 === null ? null : waUrl(b.whatsapp_phone_e164);
  return out;
}

function typeProjection(t: TypeRow): Record<string, unknown> {
  return {
    id: t.id,
    branch_id: t.branch_id,
    kind: t.kind,
    name_he: t.name_he,
    name_en: t.name_en,
    color: t.color,
    default_duration_minutes: t.default_duration_minutes,
    enabled: t.enabled,
    version: t.version,
  };
}

type Eligibility = { bookable: boolean; reason_codes: string[]; min_notice_hours?: number | null };

export function bookingReadRoutes(deps: AppDeps): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();

  // ------------------------------------------------------------------------------------------------ branches (X8)
  routes.get('/branches', async (c) => {
    const q = c.req.query();
    const limit = parseLimit(q['limit']);
    const after = decodeCursor(q['cursor'], CURSOR_NAME_ID);
    const asOf = nowOf(deps);
    const all = await withActor(deps.db, c.get('actor'), (tx) => accountBranches(tx));
    const start =
      after === null ? 0 : all.findIndex((b) => b.name_he > after[0]! || (b.name_he === after[0]! && b.id > after[1]!));
    const rest = start < 0 ? [] : all.slice(start, start + limit + 1);
    const p = paginate(rest, limit, (b) => [b.name_he, b.id]);
    return okList(c, p.rows.map(branchProjection), { next_cursor: p.next_cursor, has_more: p.has_more, as_of: ts(asOf) });
  });

  routes.get('/branches/:branch_id', async (c) => {
    const actor = c.get('actor');
    const branchId = c.req.param('branch_id');
    if (branchId === undefined || actor.branchId !== branchId) throw new DomainError('NOT_FOUND');
    const row = await withActor(deps.db, actor, (tx) => loadBranch(tx, branchId));
    if (row === undefined) throw new DomainError('NOT_FOUND');
    return ok(c, branchProjection(row));
  });

  // ---------------------------------------------------------------------------------- appointment types (X11)
  routes.get('/branches/:branch_id/appointment-types', async (c) => {
    const actor = c.get('actor');
    const q = c.req.query();
    const limit = parseLimit(q['limit']);
    const after = decodeCursor(q['cursor'], CURSOR_NAME_ID);
    const kind = enumParam(q, 'kind', TYPE_KINDS);
    const enabled = boolParam(q, 'enabled');
    const asOf = nowOf(deps);
    const result = await withActor(deps.db, actor, async (tx) => {
      const viewer = await loadViewer(tx, actor);
      // a member is offered only the enabled workout types (the couples one only while it has a partner); its filters
      // can narrow that, never widen it
      const member = viewer.role === 'member';
      let memberKinds: string[] | undefined;
      if (member) {
        const linked = (await liveCoupleOf(tx, viewer, viewer.memberId!)) != null;
        memberKinds = linked ? ['trainer_session', 'couples_session'] : ['trainer_session'];
        if (kind !== undefined) memberKinds = memberKinds.filter((k) => k === kind);
        if (memberKinds.length === 0 || enabled === false) return { rows: [], next_cursor: null, has_more: false };
      }
      const rows = await selectTypes(tx, {
        kind: member ? undefined : kind,
        kinds: memberKinds,
        enabled: member ? true : enabled,
        after,
        limit: limit + 1,
      });
      return paginate(rows, limit, (t) => [t.name_he, t.id]);
    });
    return okList(c, result.rows.map(typeProjection), {
      next_cursor: result.next_cursor,
      has_more: result.has_more,
      as_of: ts(asOf),
    });
  });

  // ---------------------------------------------------------------------------------------- providers (X7)
  routes.get('/branches/:branch_id/providers', async (c) => {
    const actor = c.get('actor');
    const branchId = actor.branchId!;
    const q = c.req.query();
    let kind = enumParam(q, 'kind', KINDS);
    const typeId = uuidParam(q, 'appointment_type_id');
    const memberId = uuidParam(q, 'member_id');
    const asOf = nowOf(deps);

    const data = await withActor(deps.db, actor, async (tx) => {
      const viewer = await loadViewer(tx, actor);
      if (typeId !== undefined) {
        const type = await loadType(tx, typeId);
        if (type === undefined || (viewer.role === 'member' && (!type.enabled || !isWorkoutKind(type.kind)))) {
          throw new DomainError('NOT_FOUND');
        }
        if (viewer.role === 'member' && type.kind === 'couples_session' && (await liveCoupleOf(tx, viewer, viewer.memberId!)) == null) {
          throw new DomainError('COUPLE_REQUIRED');
        }
        const implied = isWorkoutKind(type.kind) ? PROVIDER_KIND.trainer : PROVIDER_KIND.consultant;
        if (kind !== undefined && kind !== implied) return [];
        kind = implied;
      }
      if (viewer.role === 'member') {
        // a member sees its assigned trainer and nobody else
        if (kind === PROVIDER_KIND.consultant) return [];
        const dir = (await memberDirectory(tx)).filter(
          (r) => r.assigned && r.profile_id !== null && r.provider_kind === PROVIDER_KIND.trainer && r.enabled === true && r.eligible,
        );
        // D499: an assigned trainer whose access is off is still shown, so the member sees why there are no times
        const out = [];
        for (const r of dir) {
          out.push({
            id: r.staff_id,
            display_name: r.display_name,
            taking_bookings: await staffAccessOn(tx, r.staff_id, branchId),
            provider_profiles: [{ id: r.profile_id, branch_id: branchId, kind: PROVIDER_KIND.trainer, enabled: true }],
          });
        }
        return out;
      }
      let trainerOnlyFor: string | null | undefined;
      if (memberId !== undefined) {
        if ((await loadMember(tx, memberId)) === undefined) throw new DomainError('NOT_FOUND');
        await assertNotHidden(tx, memberId); // D500: a hidden card is out of every staff read
        trainerOnlyFor = (await currentTrainer(tx, memberId)) ?? '00000000-0000-0000-0000-000000000000';
      }
      const rows = await selectStaffProviders(tx, branchId, { kind, trainerOnlyFor });
      const byStaff = new Map<string, Record<string, unknown>>();
      for (const r of rows) {
        let entry = byStaff.get(r.id);
        if (entry === undefined) {
          entry = { id: r.id, display_name: r.display_name };
          if (r.form_of_address !== null) entry['form_of_address'] = r.form_of_address;
          entry['state'] = r.state;
          entry['version'] = r.version;
          entry['provider_profiles'] = [];
          byStaff.set(r.id, entry);
        }
        (entry['provider_profiles'] as unknown[]).push({
          id: r.profile_id,
          branch_id: branchId,
          kind: r.provider_kind,
          enabled: r.enabled,
        });
      }
      return [...byStaff.values()];
    });
    return okList(c, data, { next_cursor: null, has_more: false, as_of: ts(asOf) });
  });

  // ------------------------------------------------------------------------------------------ availability
  routes.get('/branches/:branch_id/availability', async (c) => {
    const actor = c.get('actor');
    const branchId = actor.branchId!;
    const q = c.req.query();
    const providerId = requiredUuid(q, 'provider_staff_id');
    const typeId = requiredUuid(q, 'appointment_type_id');
    const memberParam = uuidParam(q, 'member_id');
    const excludeId = uuidParam(q, 'exclude_appointment_id');
    const from = instantParam(q, 'from', true)!;
    const to = instantParam(q, 'to', true)!;
    let durationParam: number | undefined;
    if (q['duration_minutes'] !== undefined) {
      const n = /^[0-9]{1,5}$/.test(q['duration_minutes']) ? Number(q['duration_minutes']) : NaN;
      if (!Number.isInteger(n) || n < 1 || n > 1440) invalid('duration_minutes', 'Must be an integer from 1 to 1440.');
      durationParam = n;
    }
    assertRange(from, to, true);
    const now = nowOf(deps);

    const data = await withActor(deps.db, actor, async (tx) => {
      const viewer = await loadViewer(tx, actor);
      const isMember = viewer.role === 'member';
      if (isMember && excludeId !== undefined) invalid('exclude_appointment_id', 'Not allowed for a member.');
      const type = await loadType(tx, typeId);
      if (type === undefined || !type.enabled || (isMember && !isWorkoutKind(type.kind))) {
        throw new DomainError('NOT_FOUND');
      }
      const isCouples = type.kind === 'couples_session';
      // a member without a partner has no couples session to look for (staff get the reason code instead, below)
      if (isMember && isCouples && (await liveCoupleOf(tx, viewer, viewer.memberId!)) == null) {
        throw new DomainError('COUPLE_REQUIRED');
      }
      const providerKind = isWorkoutKind(type.kind) ? PROVIDER_KIND.trainer : PROVIDER_KIND.consultant;
      const duration = isMember ? type.default_duration_minutes : (durationParam ?? type.default_duration_minutes);
      const head = {
        provider_staff_id: providerId,
        appointment_type_id: typeId,
        duration_minutes: duration,
        timezone: PILOT_TIME_ZONE,
        from: ts(from),
        to: ts(to),
      };

      let profileId: string;
      let targetMemberId: string | null;
      let minNotice: number | null = null;
      if (isMember) {
        targetMemberId = viewer.memberId;
        const assigned = (await memberDirectory(tx)).find((r) => r.assigned && r.provider_kind === PROVIDER_KIND.trainer);
        if (assigned === undefined || assigned.staff_id !== providerId) {
          // Any other provider looks the same whether it exists or not: no windows, no detail.
          return {
            ...head,
            free_windows: [],
            offered_starts: [],
            eligibility: { bookable: false, reason_codes: ['TRAINER_NOT_ASSIGNED'] },
          };
        }
        if (assigned.profile_id === null || assigned.enabled !== true || !assigned.eligible) throw new DomainError('PROVIDER_UNAVAILABLE');
        profileId = assigned.profile_id;
        minNotice = assigned.min_notice_hours;
      } else {
        const profile = await loadProfile(tx, branchId, providerId, providerKind);
        if (profile === undefined || !profile.enabled || profile.state !== 'active' || !profile.granted) {
          throw new DomainError('PROVIDER_UNAVAILABLE');
        }
        profileId = profile.profile_id;
        targetMemberId = memberParam ?? null;
      }
      // D499: no open times for a provider whose access to the branch is off, for a member or for staff; only staff hear why
      if (!(await staffAccessOn(tx, providerId, branchId))) {
        return {
          ...head,
          free_windows: [],
          offered_starts: [],
          eligibility: { bookable: false, reason_codes: [isMember ? 'TRAINER_UNAVAILABLE' : 'PROVIDER_ACCESS_OFF'] },
        };
      }

      const reasons: string[] = [];
      let packages: FundingPackage[] | null = null; // set for a workout session with a known member
      let partnerPackages: FundingPackage[] | null = null; // a couples session: the other partner's couples packages
      let couplePair: { memberA: string; memberB: string } | null = null;
      let membershipEnds: Temporal.PlainDate | null = null; // no start after this local date is offered (D213)
      if (targetMemberId !== null) {
        const member = await loadMember(tx, targetMemberId);
        if (member === undefined) throw new DomainError('NOT_FOUND');
        if (!isMember) await assertNotHidden(tx, targetMemberId); // D500: a hidden card is out of every staff read
        if (!memberBookableOn(member, localDateOf(now, PILOT_TIME_ZONE))) reasons.push('MEMBER_INACTIVE');
        membershipEnds = membershipExpiry(member);
        if (type.kind === 'consultant_meeting') {
          // as booking does (plan 21, ruling 6): a counselling meeting needs an assigned consultant and a counselling
          // package (expiry and balance are judged below, per start, by the same funding rules)
          if ((await currentConsultantCard(tx, targetMemberId)) === null) reasons.push('CONSULTANT_REQUIRED');
          packages = await memberPackages(tx, targetMemberId, packageKindFor(type.kind)!);
        }
        if (isWorkoutKind(type.kind)) {
          if (!isMember && (await currentTrainer(tx, targetMemberId)) !== providerId) reasons.push('TRAINER_NOT_ASSIGNED');
          const packageKind = packageKindFor(type.kind)!;
          packages = await memberPackages(tx, targetMemberId, packageKind);
          if (isCouples) {
            const couple = await liveCoupleOf(tx, viewer, targetMemberId);
            if (couple == null) {
              reasons.push('COUPLE_REQUIRED');
            } else {
              couplePair = couple;
              const partnerId = couple.memberA === targetMemberId ? couple.memberB : couple.memberA;
              if (!(await partnerActiveOn(tx, actor.orgId!, branchId, partnerId, localDateOf(now, PILOT_TIME_ZONE)))) {
                reasons.push('PARTNER_INACTIVE');
              }
              if (isMember) {
                // the partner's packages are visible to a member only through the definer that also locks them
                partnerPackages = await lockCouplePackages(tx);
              } else {
                if ((await currentTrainer(tx, partnerId)) !== providerId && !reasons.includes('TRAINER_NOT_ASSIGNED')) {
                  reasons.push('TRAINER_NOT_ASSIGNED');
                }
                partnerPackages = await memberPackages(tx, partnerId, packageKind);
              }
            }
          }
        }
      }
      if (isMember && minNotice === null) reasons.push('NOTICE_NOT_CONFIGURED');

      // Periods overlapping the range, by local date (ends_on is exclusive).
      const fromDate = localDateOf(from, PILOT_TIME_ZONE);
      const toDate = localDateOf(to.subtract({ nanoseconds: 1 }), PILOT_TIME_ZONE);
      const periods = await periodsOverlapping(tx, branchId, profileId, fromDate, toDate);
      const published = periods.filter((p) => p.state === 'published_locked');
      if (isMember ? published.length === 0 : periods.length === 0) reasons.push('PERIOD_UNPUBLISHED');

      // Funding is judged as the booking command does: per start, by the start's local date against the package
      // expiry (D135, inclusive). Eligibility carries the code booking would report (NO_CREDIT, PACKAGE_EXPIRED or
      // POLICY_UNRESOLVED) when NO start of the range can be funded, judged at the first offered start (or, with none,
      // at the first day of the range that is not past).
      // A couples session is funded on both sides: the requested member's code as for any session, the partner's with the
      // PARTNER_* codes. The first failing side is reported (the requested member first).
      const fundingAt = (date: Temporal.PlainDate): FundingResult | { ok: false; code: string } => {
        if (packages === null) return { ok: true, packageId: '' };
        if (partnerPackages === null || couplePair === null) return selectFundingPackage(packages, date, packageKindFor(type.kind)!);
        const requestedIsA = couplePair.memberA === targetMemberId;
        const both = selectCouplesFunding(
          requestedIsA ? packages : partnerPackages,
          requestedIsA ? partnerPackages : packages,
          date,
        );
        const own = requestedIsA ? both.a : both.b;
        const other = requestedIsA ? both.b : both.a;
        if (!own.ok) return own;
        if (!other.ok) {
          const code =
            other.code === 'NO_CREDIT' ? 'PARTNER_NO_CREDIT' : other.code === 'PACKAGE_EXPIRED' ? 'PARTNER_PACKAGE_EXPIRED' : other.code;
          return { ok: false, code };
        }
        return own;
      };
      const fundable = (start: Temporal.Instant): boolean =>
        packages === null || fundingAt(localDateOf(start, PILOT_TIME_ZONE)).ok;
      const eligibilityFor = (offeredStartsAt: Temporal.Instant[]): Eligibility => {
        const out = [...reasons];
        if (packages !== null && !offeredStartsAt.some(fundable)) {
          const today = localDateOf(now, PILOT_TIME_ZONE);
          const judged =
            offeredStartsAt.length > 0
              ? localDateOf(offeredStartsAt[0]!, PILOT_TIME_ZONE)
              : Temporal.PlainDate.compare(fromDate, today) > 0
                ? fromDate
                : today;
          const funding = fundingAt(judged);
          if (!funding.ok) out.push(funding.code);
        }
        const e: Eligibility = { bookable: out.length === 0, reason_codes: out };
        if (isMember) e.min_notice_hours = minNotice;
        return e;
      };

      // Without a configured notice a member has nothing to book against.
      if (isMember && minNotice === null) return { ...head, free_windows: [], offered_starts: [], eligibility: eligibilityFor([]) };

      // Candidate windows: published rows for every viewer, draft periods (template, override or branch hours) for staff.
      const windows: Window[] = await assembleWindows(tx, {
        branchId,
        providerStaffId: providerId,
        profileId,
        periods,
        from,
        to,
        fromDate,
        toDateInclusive: toDate,
        includeDrafts: !isMember,
      });

      const clipped = windows
        .map((w) => ({ ...w, startsAt: later(w.startsAt, from), endsAt: earlier(w.endsAt, to) }))
        .filter((w) => Temporal.Instant.compare(w.startsAt, w.endsAt) < 0)
        .sort((a, b) => Temporal.Instant.compare(a.startsAt, b.startsAt));
      let busy = await busyRanges(tx, providerId, from, to);
      // A move may reuse the appointment's own time: its exact range stops counting as busy, for its own provider only.
      if (excludeId !== undefined) {
        const own = await getAppointment(tx, excludeId, now);
        if (own === undefined) throw new DomainError('NOT_FOUND');
        if (own.status === 'confirmed' && own.provider_staff_id === providerId) {
          busy = withoutOwnRange(busy, { startsAt: Temporal.Instant.from(own.starts_at), endsAt: Temporal.Instant.from(own.ends_at) });
        }
      }
      // A member cannot double-book itself (MEMBER_SELF_BOOKING_OVERLAP), so its own confirmed appointments with any
      // provider are subtracted too. Staff may book an overlap with the confirmation token: their view is unchanged.
      if (isMember) {
        for (const r of await memberOwnConfirmed(tx, targetMemberId!, from, to)) {
          busy.push({ startsAt: Temporal.Instant.from(r.starts_at), endsAt: Temporal.Instant.from(r.ends_at) });
        }
      }
      // Nothing earlier than now (plus the member's notice) is offered; offeredStarts does not drop the past by itself
      // when no notice applies (staff), so starts at or before now are removed here for everyone.
      const lower = isMember ? now.add({ hours: minNotice! }) : now;
      const free = freeWindows(clipped, busy)
        .map((w) => ({ ...w, startsAt: later(w.startsAt, lower) }))
        .filter((w) => Temporal.Instant.compare(w.startsAt, w.endsAt) < 0);
      const offered = offeredStarts(free, duration, {
        now,
        minNoticeHours: isMember ? minNotice : null,
        gridMinutes: 30,
        timeZone: PILOT_TIME_ZONE,
      }).filter((o) => Temporal.Instant.compare(o.startsAt, now) > 0);
      const eligibility = eligibilityFor(offered.map((o) => o.startsAt));
      // Only starts the member's packages can fund are offered (a window lies within one local day, so a window either
      // keeps all its starts or none).
      const withinMembership = (start: Temporal.Instant): boolean =>
        membershipEnds === null || Temporal.PlainDate.compare(localDateOf(start, PILOT_TIME_ZONE), membershipEnds) <= 0;
      const servable = offered.filter((o) => fundable(o.startsAt) && withinMembership(o.startsAt));
      const usable = new Set(servable.map((o) => o.window));
      const free_windows = free
        .filter((w) => usable.has(w))
        .map((w) => ({
          period_id: w.periodId,
          state: w.state,
          ...(w.windowId === null ? {} : { window_id: w.windowId }),
          period_version: w.periodVersion,
          starts_at: ts(w.startsAt),
          ends_at: ts(w.endsAt),
        }));
      // The same starts the windows can serve, so clients need not re-derive the grid (chronological: windows are sorted).
      const offered_starts = servable.map((o) => ({
        starts_at: ts(o.startsAt),
        state: o.window.state,
        period_id: o.window.periodId,
        ...(o.window.windowId === null ? {} : { window_id: o.window.windowId }),
      }));
      return { ...head, free_windows, offered_starts, eligibility };
    });
    return ok(c, data);
  });

  // ---------------------------------------------------------------------------------- appointments and calendar
  routes.get('/branches/:branch_id/appointments', async (c) => {
    const actor = c.get('actor');
    const q = c.req.query();
    const limit = parseLimit(q['limit']);
    const after = decodeCursor(q['cursor'], CURSOR_TS_ID_AS_OF);
    const view = enumParam(q, 'view', VIEWS) ?? 'upcoming';
    const status = enumParam(q, 'status', STATUSES);
    const providerId = uuidParam(q, 'provider_staff_id');
    const memberId = uuidParam(q, 'member_id');
    const from = instantParam(q, 'from', false);
    const to = instantParam(q, 'to', false);
    if ((from === undefined) !== (to === undefined)) invalid(from === undefined ? 'from' : 'to', 'from and to go together.');
    if (from !== undefined && to !== undefined) assertRange(from, to, false);
    const now = nowOf(deps);
    // Every page of one listing judges upcoming/history at the first page's as_of, or a row that ends between two
    // requests would vanish from the list (C10). The cursor is not signed: RLS still scopes every page.
    let listAsOf = now;
    if (after !== null) {
      try {
        listAsOf = Temporal.Instant.from(after[2]!);
      } catch {
        throw new DomainError('INVALID_CURSOR');
      }
    }

    const result = await withActor(deps.db, actor, async (tx) => {
      const viewer = await loadViewer(tx, actor);
      const where: SQL[] = [];
      const asOf = ts(listAsOf);
      if (view === 'upcoming') where.push(sql`a.status = 'confirmed' and a.ends_at > ${asOf}::timestamptz`);
      if (view === 'history') where.push(sql`(a.status = 'cancelled' or a.ends_at <= ${asOf}::timestamptz)`);
      if (status !== undefined) where.push(sql`a.status = ${status}`);
      if (providerId !== undefined) where.push(sql`a.provider_staff_id = ${providerId}::uuid`);
      // a member's member_id filter cannot reach anyone else: RLS already limits it to its own rows. A couples session
      // belongs to both of its members.
      if (memberId !== undefined && viewer.role !== 'member') {
        where.push(sql`(a.member_id = ${memberId}::uuid or a.partner_member_id = ${memberId}::uuid)`);
      }
      if (from !== undefined && to !== undefined) {
        where.push(sql`a.starts_at < ${ts(to)}::timestamptz and a.ends_at > ${ts(from)}::timestamptz`);
      }
      const rows = await selectAppointments(tx, {
        asOf: now,
        where,
        order: view === 'history' ? 'desc' : 'asc',
        after,
        limit: limit + 1,
      });
      const p = paginate(rows, limit, (r) => [r.starts_at, r.id, asOf]);
      return { ...p, items: p.rows.map((r) => toAppointment(r, viewer, now)) };
    });
    return okList(c, result.items, { next_cursor: result.next_cursor, has_more: result.has_more, as_of: ts(listAsOf) });
  });

  routes.get('/branches/:branch_id/calendar', async (c) => {
    const actor = c.get('actor');
    if (actor.role === 'member') throw new DomainError('STAFF_GRANT_REQUIRED');
    const q = c.req.query();
    const limit = parseLimit(q['limit']);
    const after = decodeCursor(q['cursor'], CURSOR_TS_ID);
    const from = instantParam(q, 'from', true)!;
    const to = instantParam(q, 'to', true)!;
    assertRange(from, to, true);
    const providerId = uuidParam(q, 'provider_staff_id');
    const typeId = uuidParam(q, 'appointment_type_id');
    const now = nowOf(deps);

    const result = await withActor(deps.db, actor, async (tx) => {
      const viewer = await loadViewer(tx, actor);
      const where: SQL[] = [
        sql`a.status = 'confirmed'`,
        sql`a.starts_at < ${ts(to)}::timestamptz and a.ends_at > ${ts(from)}::timestamptz`,
      ];
      if (providerId !== undefined) where.push(sql`a.provider_staff_id = ${providerId}::uuid`);
      if (typeId !== undefined) where.push(sql`a.appointment_type_id = ${typeId}::uuid`);
      const rows = await selectAppointments(tx, { asOf: now, where, order: 'asc', after, limit: limit + 1 });
      const p = paginate(rows, limit, (r) => [r.starts_at, r.id]);
      return { ...p, items: p.rows.map((r) => toAppointment(r, viewer, now)) };
    });
    return okList(c, result.items, { next_cursor: result.next_cursor, has_more: result.has_more, as_of: ts(now) });
  });

  routes.get('/branches/:branch_id/appointments/:id', async (c) => {
    const actor = c.get('actor');
    const id = idParam(c);
    const now = nowOf(deps);
    const item = await withActor(deps.db, actor, async (tx: Tx) => {
      const viewer: Viewer = await loadViewer(tx, actor);
      const row = await getAppointment(tx, id, now);
      if (row === undefined) throw new DomainError('NOT_FOUND');
      return withPackageDetails(tx, row, viewer, toAppointment(row, viewer, now));
    });
    return ok(c, item);
  });

  return routes;
}
