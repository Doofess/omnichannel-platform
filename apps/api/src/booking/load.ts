import {
  DomainError,
  PILOT_TIME_ZONE,
  PROVIDER_KIND,
  ROLE,
  type ProviderKind,
  type ColourKey,
  memberActiveOn,
  type FundingPackage,
  type PackageKind,
  type OffsetWindow,
  type RegularHoursRow,
  type SpecialDate,
  type Window,
} from '@omni/booking-domain';
import { sql, type SQL } from 'drizzle-orm';
import { Temporal } from 'temporal-polyfill';
import type { ActingRole, ActorContext, Tx } from '../db/client.js';
import { UUID } from '../http/body.js';
import { InvalidRequestError } from '../http/problem.js';

// Row loaders shared by the booking read endpoints and the command endpoints that follow. Every loader runs inside
// withActor, so RLS decides what a row is visible; nothing here widens that. Timestamps come out of SQL as UTC text
// with microseconds ('YYYY-MM-DD"T"HH24:MI:SS.US"Z"'), so a cursor round-trips exactly.

export const DEFAULT_LIMIT = 50;
export const MAX_LIMIT = 100;
export const TS = `YYYY-MM-DD"T"HH24:MI:SS.US"Z"`;
const TS_CURSOR = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;

/** The viewer's identity inside the branch: a member id for a member, a staff id for staff. */
export type Viewer = {
  role: Exclude<ActingRole, 'account'>;
  accountId: string;
  staffId: string | null;
  memberId: string | null;
};

export async function loadViewer(tx: Tx, actor: ActorContext): Promise<Viewer> {
  const role = actor.role as Viewer['role'];
  if (role === 'member') {
    const rows = await tx.execute<{ id: string | null }>(sql`select app.actor_member_id()::text as id`);
    return { role, accountId: actor.accountId, staffId: null, memberId: rows[0]?.id ?? null };
  }
  const rows = await tx.execute<{ id: string | null }>(sql`select app.actor_staff_id()::text as id`);
  return { role, accountId: actor.accountId, staffId: rows[0]?.id ?? null, memberId: null };
}

// ---------------------------------------------------------------------------------------------- cursors and limits

/** An opaque cursor: base64url of a JSON array of strings, each checked against `shape` on the way back in. */
export function encodeCursor(parts: readonly string[]): string {
  return Buffer.from(JSON.stringify(parts), 'utf8').toString('base64url');
}

export const TEXT_ANY = /^[\s\S]*$/;
export const CURSOR_TS_ID: readonly RegExp[] = [TS_CURSOR, UUID];
/** Row position plus the as_of of the first page: later pages evaluate the view predicates at that same time (C10). */
const CURSOR_AS_OF = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,9})?Z$/;
export const CURSOR_TS_ID_AS_OF: readonly RegExp[] = [TS_CURSOR, UUID, CURSOR_AS_OF];
export const CURSOR_NAME_ID: readonly RegExp[] = [TEXT_ANY, UUID];

/** Undefined means "first page". Anything that is not a cursor this API issued is INVALID_CURSOR. */
export function decodeCursor(raw: string | undefined, shape: readonly RegExp[]): string[] | null {
  if (raw === undefined) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8'));
  } catch {
    throw new DomainError('INVALID_CURSOR');
  }
  if (
    !Array.isArray(parsed) ||
    parsed.length !== shape.length ||
    !parsed.every((p, i) => typeof p === 'string' && shape[i]!.test(p))
  ) {
    throw new DomainError('INVALID_CURSOR');
  }
  return parsed as string[];
}

/** `limit` is an integer 1-100, 50 when absent. */
export function parseLimit(raw: string | undefined): number {
  if (raw === undefined) return DEFAULT_LIMIT;
  const n = /^[0-9]{1,4}$/.test(raw) ? Number(raw) : NaN;
  if (!Number.isInteger(n) || n < 1 || n > MAX_LIMIT) {
    throw new InvalidRequestError([{ field: 'limit', message: `Must be an integer from 1 to ${MAX_LIMIT}.` }]);
  }
  return n;
}

/** Splits `limit + 1` fetched rows into the page and its cursor. */
export function paginate<T>(
  fetched: readonly T[],
  limit: number,
  cursorOf: (row: T) => string[],
): { rows: T[]; next_cursor: string | null; has_more: boolean } {
  const hasMore = fetched.length > limit;
  const rows = fetched.slice(0, limit);
  const last = rows[rows.length - 1];
  return { rows, next_cursor: hasMore && last !== undefined ? encodeCursor(cursorOf(last)) : null, has_more: hasMore };
}

// ------------------------------------------------------------------------------------------------ appointment types

export type TypeRow = {
  id: string;
  branch_id: string;
  kind: 'trainer_session' | 'couples_session' | 'consultant_meeting';
  name_he: string;
  name_en: string | null;
  color: string | null;
  default_duration_minutes: number;
  enabled: boolean;
  version: number;
};

const TYPE_COLUMNS = sql`t.id::text as id, t.branch_id::text as branch_id, t.kind, t.name_he, t.name_en, t.color,
  t.default_duration_minutes::int as default_duration_minutes, t.enabled, t.version::int as version`;

export async function loadType(tx: Tx, id: string): Promise<TypeRow | undefined> {
  const rows = await tx.execute<TypeRow>(sql`select ${TYPE_COLUMNS} from app.appointment_types t where t.id = ${id}::uuid`);
  return rows[0];
}

/** Types in (name_he, id) order. `limit` rows are fetched as given (callers ask for one more than the page). */
export async function selectTypes(
  tx: Tx,
  q: {
    kind?: string | undefined;
    kinds?: string[] | undefined;
    enabled?: boolean | undefined;
    after: string[] | null;
    limit: number;
  },
): Promise<TypeRow[]> {
  const where: SQL[] = [sql`true`];
  if (q.kind !== undefined) where.push(sql`t.kind = ${q.kind}`);
  if (q.kinds !== undefined) where.push(sql`t.kind in (${sql.join(q.kinds.map((k) => sql`${k}`), sql`, `)})`);
  if (q.enabled !== undefined) where.push(sql`t.enabled = ${q.enabled}`);
  if (q.after !== null) where.push(sql`(t.name_he, t.id) > (${q.after[0]!}::text, ${q.after[1]!}::uuid)`);
  const rows = await tx.execute<TypeRow>(sql`
    select ${TYPE_COLUMNS} from app.appointment_types t
    where ${sql.join(where, sql` and `)}
    order by t.name_he, t.id
    limit ${q.limit}`);
  return [...rows];
}

// ------------------------------------------------------------------------------------------ members and assignments

export type MemberRow = { id: string; active: boolean; membership_expires_on: string | null; display_name: string | null };

export async function loadMember(tx: Tx, id: string): Promise<MemberRow | undefined> {
  // Also runs as app_worker (standing/occurrence.ts), which may call app.name_in but not app.shown_name: the same pick,
  // spelled out. The worker sets no viewer language, so it gets the Hebrew-first name.
  const rows = await tx.execute<MemberRow>(sql`
    select m.id::text as id, m.active, m.membership_expires_on::text as membership_expires_on,
           (select app.name_in(c.name_he, c.name_en, pg_catalog.current_setting('app.viewer_lang', true))
              from app.customers c where c.id = m.customer_id) as display_name
    from app.member_records m where m.id = ${id}::uuid`);
  return rows[0];
}

export function membershipExpiry(member: MemberRow): Temporal.PlainDate | null {
  return member.membership_expires_on === null ? null : Temporal.PlainDate.from(member.membership_expires_on);
}

/** Whether new bookings may start on this local date: switch on and membership not expired (D213, D221). */
export function memberBookableOn(member: MemberRow, localDate: Temporal.PlainDate): boolean {
  return memberActiveOn({ active: member.active, membershipExpiresOn: membershipExpiry(member) }, localDate);
}

/** The member's trainer right now (database clock), if the actor may see the assignment. */
export async function currentTrainer(tx: Tx, memberId: string): Promise<string | null> {
  const rows = await tx.execute<{ trainer: string }>(sql`
    select ta.trainer_staff_id::text as trainer from app.trainer_assignments ta
    where ta.member_id = ${memberId}::uuid and ta.valid_from <= now() and (ta.valid_until is null or ta.valid_until > now())
    order by ta.valid_from desc limit 1`);
  return rows[0]?.trainer ?? null;
}

/** The package kind of a database value; anything unknown is personal. */
export function packageKindOf(kind: string): PackageKind {
  return kind === 'couples' ? 'couples' : kind === 'counselling' ? 'counselling' : 'personal';
}

/** The member's packages (of one kind when given, otherwise all) in the shape the funding rule takes. */
export async function memberPackages(tx: Tx, memberId: string, kind?: PackageKind): Promise<FundingPackage[]> {
  const rows = await tx.execute<{ id: string; kind: string; count: number; used: number; expires_on: string | null; purchased_at: string | null }>(sql`
    select p.id::text as id, p.kind, p.count::int as count, p.used::int as used, p.expires_on::text as expires_on,
           to_char(p.purchased_at at time zone 'UTC', ${TS}) as purchased_at
    from app.workout_packages p where p.member_id = ${memberId}::uuid
      ${kind === undefined ? sql`` : sql`and p.kind = ${kind}`}`);
  return rows.map((r) => ({
    id: r.id,
    kind: packageKindOf(r.kind),
    count: r.count,
    used: r.used,
    expiresOn: r.expires_on === null ? null : Temporal.PlainDate.from(r.expires_on),
    purchasedAt: r.purchased_at === null ? null : Temporal.Instant.from(r.purchased_at),
  }));
}

export type CoupleRef = { coupleId: string; memberA: string; memberB: string };

/**
 * The live couple `memberId` is in: null when the member has no partner, undefined when the actor cannot read that
 * member (a member reads only its own couple, through the definer app.member_partner; staff read the couple row).
 * `memberA` is the smaller id, the canonical first member.
 */
export async function liveCoupleOf(tx: Tx, viewer: Viewer, memberId: string): Promise<CoupleRef | null | undefined> {
  if (viewer.role === 'member') {
    if (viewer.memberId !== memberId) return undefined;
    const rows = await tx.execute<{ couple_id: string; partner_id: string }>(sql`
      select p.couple_id::text as couple_id, p.member_id::text as partner_id from app.member_partner() p`);
    const r = rows[0];
    if (r === undefined) return null;
    const [memberA, memberB] = [memberId, r.partner_id].sort() as [string, string];
    return { coupleId: r.couple_id, memberA, memberB };
  }
  const rows = await tx.execute<{ couple_id: string | null; member_a: string | null; member_b: string | null }>(sql`
    select c.id::text as couple_id, c.member_a::text as member_a, c.member_b::text as member_b
    from app.member_records m
    left join app.couples c on c.id = m.couple_id and c.unlinked_at is null
    where m.id = ${memberId}::uuid`);
  const r = rows[0];
  if (r === undefined) return undefined;
  if (r.couple_id === null || r.member_a === null || r.member_b === null) return null;
  return { coupleId: r.couple_id, memberA: r.member_a, memberB: r.member_b };
}

/**
 * The live partner's couples packages with the whole of both partners' packages locked FOR UPDATE in one ascending id
 * order (app.lock_couple_packages; a member's policies show neither). Member actors only.
 */
export async function lockCouplePackages(tx: Tx): Promise<FundingPackage[]> {
  const rows = await tx.execute<{ id: string; kind: string; count: number; used: number; expires_on: string | null; purchased_at: string | null }>(sql`
    select l.id::text as id, l.kind, l.count::int as count, l.used::int as used, l.expires_on::text as expires_on,
           to_char(l.purchased_at at time zone 'UTC', ${TS}) as purchased_at
    from app.lock_couple_packages() l order by l.id`);
  return rows.map((r) => ({
    id: r.id,
    kind: 'couples' as const,
    count: r.count,
    used: r.used,
    expiresOn: r.expires_on === null ? null : Temporal.PlainDate.from(r.expires_on),
    purchasedAt: r.purchased_at === null ? null : Temporal.Instant.from(r.purchased_at),
  }));
}

/**
 * Whether the other partner of the acting member's couple can be booked for on this local date (app.partner_active_on, a
 * definer that answers only inside the session's own branch). A member learns nothing beyond this boolean (D225).
 */
export async function partnerActiveOn(
  tx: Tx,
  orgId: string,
  branchId: string,
  partnerId: string,
  date: Temporal.PlainDate,
): Promise<boolean> {
  const rows = await tx.execute<{ ok: boolean }>(sql`
    select app.partner_active_on(${orgId}::uuid, ${branchId}::uuid, ${partnerId}::uuid, ${date.toString()}::date) as ok`);
  return rows[0]?.ok === true;
}

/** Whether the acting member's live partner has a confirmed appointment overlapping [from, to) (only the boolean leaves). */
export async function partnerHasOverlap(
  tx: Tx,
  from: Temporal.Instant,
  to: Temporal.Instant,
  exclude: string | null,
): Promise<boolean> {
  const rows = await tx.execute<{ hit: boolean }>(sql`
    select app.partner_has_overlap(${from.toString()}::timestamptz, ${to.toString()}::timestamptz, ${exclude}::uuid) as hit`);
  return rows[0]?.hit === true;
}

/** The database clock now (clock_timestamp(): the moment of the call, not of the statement or transaction start). */
export async function dbClock(tx: Tx): Promise<Temporal.Instant> {
  const rows = await tx.execute<{ t: string }>(sql`select to_char(clock_timestamp() at time zone 'UTC', ${TS}) as t`);
  return Temporal.Instant.from(rows[0]!.t);
}

// -------------------------------------------------------------------------------------------------------- providers

export type ProfileRow = { staff_id: string; profile_id: string; provider_kind: ProviderKind; enabled: boolean; state: string; granted: boolean };

/** The provider's profile in this branch with the staff state and whether a live role grant of the kind exists (C2); RLS lets staff read it, members never. */
export async function loadProfile(tx: Tx, branchId: string, staffId: string, kind: ProviderKind): Promise<ProfileRow | undefined> {
  const rows = await tx.execute<ProfileRow>(sql`
    select pp.staff_id::text as staff_id, pp.id::text as profile_id, pp.provider_kind, pp.enabled, sm.state,
           exists (select 1 from app.staff_role_grants g
                    where g.staff_id = pp.staff_id and g.branch_id = pp.branch_id and g.role = pp.provider_kind
                      and g.revoked_at is null) as granted
    from app.provider_profiles pp join app.staff_members sm on sm.id = pp.staff_id
    where pp.staff_id = ${staffId}::uuid and pp.branch_id = ${branchId}::uuid and pp.provider_kind = ${kind}`);
  return rows[0];
}

export type StaffProviderRow = {
  id: string;
  display_name: string;
  form_of_address: string | null;
  state: string;
  version: number;
  profile_id: string;
  provider_kind: ProviderKind;
  enabled: boolean;
};

/** Active staff with an enabled provider profile in the branch, one row per profile. */
export async function selectStaffProviders(
  tx: Tx,
  branchId: string,
  f: { kind?: ProviderKind | undefined; trainerOnlyFor?: string | null | undefined },
): Promise<StaffProviderRow[]> {
  const where: SQL[] = [sql`pp.branch_id = ${branchId}::uuid`, sql`pp.enabled`, sql`sm.state = 'active'`,
    // a live role grant of the profile's kind in this branch (C2)
    sql`exists (select 1 from app.staff_role_grants g where g.staff_id = pp.staff_id and g.branch_id = pp.branch_id
                 and g.role = pp.provider_kind and g.revoked_at is null)`,
  ];
  // D499: nobody whose access to the branch is off is offered
  where.push(sql`app.staff_access_on(pp.staff_id, pp.branch_id)`);
  if (f.kind !== undefined) where.push(sql`pp.provider_kind = ${f.kind}`);
  if (f.trainerOnlyFor !== undefined) {
    // a member filter narrows trainer profiles to that member's current trainer; other kinds are not affected
    where.push(sql`(pp.provider_kind <> ${PROVIDER_KIND.trainer} or pp.staff_id = ${f.trainerOnlyFor}::uuid)`);
  }
  const rows = await tx.execute<StaffProviderRow>(sql`
    select sm.id::text as id, app.shown_name(sm.name_he, sm.name_en) as display_name, sm.form_of_address, sm.state, sm.version::int as version,
           pp.id::text as profile_id, pp.provider_kind, pp.enabled
    from app.provider_profiles pp join app.staff_members sm on sm.id = pp.staff_id
    where ${sql.join(where, sql` and `)}
    order by app.shown_name(sm.name_he, sm.name_en), sm.id, pp.provider_kind`);
  return [...rows];
}

/** D499: whether the staff member's access to the branch is on (the definer reads the table for any role). */
export async function staffAccessOn(tx: Tx, staffId: string, branchId: string): Promise<boolean> {
  const rows = await tx.execute<{ on: boolean }>(sql`select app.staff_access_on(${staffId}::uuid, ${branchId}::uuid) as "on"`);
  return rows[0]?.on !== false;
}

export type DirectoryRow = {
  staff_id: string;
  display_name: string;
  profile_id: string | null;
  provider_kind: ProviderKind | null;
  enabled: boolean | null;
  assigned: boolean;
  min_notice_hours: number | null;
  eligible: boolean;
};

/** What a member may know about providers (see app.member_provider_directory); empty for any other role. */
export async function memberDirectory(tx: Tx): Promise<DirectoryRow[]> {
  const rows = await tx.execute<DirectoryRow>(sql`select * from app.member_provider_directory()`);
  return [...rows];
}

// ---------------------------------------------------------------------------------------------------- availability

export type PeriodRow = {
  id: string;
  version: number;
  starts_on: string;
  ends_on: string;
  state: 'draft' | 'published_locked';
  override_mode: 'inherit' | 'replace';
};

/** Periods of a profile that overlap the local dates [fromDate, toDateInclusive]; `ends_on` is exclusive. */
export async function periodsOverlapping(
  tx: Tx,
  branchId: string,
  profileId: string,
  fromDate: Temporal.PlainDate,
  toDateInclusive: Temporal.PlainDate,
): Promise<PeriodRow[]> {
  const rows = await tx.execute<PeriodRow>(sql`
    select p.id::text as id, p.version::int as version, p.starts_on::text as starts_on, p.ends_on::text as ends_on,
           p.state, p.override_mode
    from app.availability_periods p
    where p.branch_id = ${branchId}::uuid and p.provider_profile_id = ${profileId}::uuid
      and p.starts_on <= ${toDateInclusive.toString()}::date and p.ends_on > ${fromDate.toString()}::date
    order by p.starts_on, p.id`);
  return [...rows];
}

/** Published windows of the provider that overlap [from, to). */
export async function publishedWindows(
  tx: Tx,
  branchId: string,
  staffId: string,
  from: Temporal.Instant,
  to: Temporal.Instant,
): Promise<Window[]> {
  const rows = await tx.execute<{ id: string; period_id: string; version: number; s: string; e: string }>(sql`
    select w.id::text as id, w.period_id::text as period_id, p.version::int as version,
           to_char(w.starts_at at time zone 'UTC', ${TS}) as s, to_char(w.ends_at at time zone 'UTC', ${TS}) as e
    from app.published_availability_windows w join app.availability_periods p on p.id = w.period_id
    where w.branch_id = ${branchId}::uuid and w.provider_staff_id = ${staffId}::uuid and p.state = 'published_locked'
      and w.starts_at < ${to.toString()}::timestamptz and w.ends_at > ${from.toString()}::timestamptz
    order by w.starts_at, w.id`);
  return rows.map((r) => ({
    startsAt: Temporal.Instant.from(r.s),
    endsAt: Temporal.Instant.from(r.e),
    periodId: r.period_id,
    periodVersion: r.version,
    state: 'published_locked',
    windowId: r.id,
  }));
}

/** The profile's template windows, or null when it has no template (the branch hours then apply, D147). */
export async function templateWindows(tx: Tx, profileId: string): Promise<OffsetWindow[] | null> {
  const t = await tx.execute<{ id: string }>(sql`
    select t.id::text as id from app.availability_templates t where t.provider_profile_id = ${profileId}::uuid`);
  if (t[0] === undefined) return null;
  const rows = await tx.execute<{ day_offset: number; s: string; e: string }>(sql`
    select w.day_offset::int as day_offset, w.local_start::text as s, w.local_end::text as e
    from app.availability_template_windows w where w.template_id = ${t[0].id}::uuid order by w.day_offset, w.local_start`);
  return rows.map(toOffsetWindow);
}

export async function overrideWindows(tx: Tx, periodId: string): Promise<OffsetWindow[]> {
  const rows = await tx.execute<{ day_offset: number; s: string; e: string }>(sql`
    select w.day_offset::int as day_offset, w.local_start::text as s, w.local_end::text as e
    from app.availability_override_windows w where w.period_id = ${periodId}::uuid order by w.day_offset, w.local_start`);
  return rows.map(toOffsetWindow);
}

function toOffsetWindow(r: { day_offset: number; s: string; e: string }): OffsetWindow {
  return { dayOffset: r.day_offset, start: Temporal.PlainTime.from(r.s), end: Temporal.PlainTime.from(r.e) };
}

/** Regular and special hours of the branch, the inputs of effectiveDraftWindows. */
export async function branchHours(
  tx: Tx,
  branchId: string,
  fromDate: Temporal.PlainDate,
  toDateInclusive: Temporal.PlainDate,
): Promise<{ regular: RegularHoursRow[]; specials: SpecialDate[] }> {
  const regular = await tx.execute<{ weekday: number; s: string; e: string }>(sql`
    select h.weekday::int as weekday, h.local_start::text as s, h.local_end::text as e
    from app.branch_opening_hours h where h.branch_id = ${branchId}::uuid order by h.weekday, h.local_start`);
  const specials = await tx.execute<{ id: string; d: string; closed: boolean }>(sql`
    select s.id::text as id, s.local_date::text as d, s.closed from app.branch_special_hours s
    where s.branch_id = ${branchId}::uuid and s.local_date between ${fromDate.toString()}::date and ${toDateInclusive.toString()}::date`);
  const windows = specials.length === 0 ? [] : await tx.execute<{ sid: string; s: string; e: string }>(sql`
    select w.special_hours_id::text as sid, w.local_start::text as s, w.local_end::text as e
    from app.branch_special_hour_windows w
    where w.special_hours_id in (${sql.join(specials.map((s) => sql`${s.id}::uuid`), sql`, `)})`);
  return {
    regular: regular.map((r) => ({ weekday: r.weekday, start: Temporal.PlainTime.from(r.s), end: Temporal.PlainTime.from(r.e) })),
    specials: specials.map((s) => ({
      date: Temporal.PlainDate.from(s.d),
      closed: s.closed,
      windows: windows
        .filter((w) => w.sid === s.id)
        .map((w) => ({ start: Temporal.PlainTime.from(w.s), end: Temporal.PlainTime.from(w.e) })),
    })),
  };
}

/** The provider's confirmed busy ranges in [from, to), through the definer helper (no ids, no member fields). */
export async function busyRanges(
  tx: Tx,
  staffId: string,
  from: Temporal.Instant,
  to: Temporal.Instant,
): Promise<{ startsAt: Temporal.Instant; endsAt: Temporal.Instant }[]> {
  const rows = await tx.execute<{ s: string; e: string }>(sql`
    select to_char(b.starts_at at time zone 'UTC', ${TS}) as s, to_char(b.ends_at at time zone 'UTC', ${TS}) as e
    from app.provider_busy(${staffId}::uuid, ${from.toString()}::timestamptz, ${to.toString()}::timestamptz) b`);
  return rows.map((r) => ({ startsAt: Temporal.Instant.from(r.s), endsAt: Temporal.Instant.from(r.e) }));
}

type Range = { startsAt: Temporal.Instant; endsAt: Temporal.Instant };

/** `busy` without a range exactly equal to `own` (a moved item's own current time); null `own` changes nothing. */
export function withoutOwnRange<R extends Range>(busy: R[], own: Range | null): R[] {
  if (own === null) return busy;
  return busy.filter((r) => !(Temporal.Instant.compare(r.startsAt, own.startsAt) === 0 && Temporal.Instant.compare(r.endsAt, own.endsAt) === 0));
}

export type MemberBusyRow = { id: string; version: number; starts_at: string; ends_at: string; visible: boolean };

/**
 * A member's own confirmed appointments overlapping [from, to), as the first or the second member of a couples session, read
 * directly (RLS lets a member read its own rows).
 * The booking command's self-overlap check and availability both use this, so they agree.
 */
export async function memberOwnConfirmed(
  tx: Tx,
  memberId: string,
  from: Temporal.Instant,
  to: Temporal.Instant,
): Promise<MemberBusyRow[]> {
  const rows = await tx.execute<{ id: string; version: number; starts_at: string; ends_at: string }>(sql`
    select a.id::text as id, a.version::int as version,
           to_char(a.starts_at at time zone 'UTC', ${TS}) as starts_at,
           to_char(a.ends_at at time zone 'UTC', ${TS}) as ends_at
    from app.appointments a
    where (a.member_id = ${memberId}::uuid or a.partner_member_id = ${memberId}::uuid) and a.status = 'confirmed'
      and a.starts_at < ${to.toString()}::timestamptz and a.ends_at > ${from.toString()}::timestamptz
    order by a.starts_at, a.id`);
  return rows.map((r) => ({ ...r, visible: true }));
}

/**
 * The member's confirmed appointments overlapping [from, to) for staff who see the member, through the definer helper,
 * so appointments the acting role cannot read still count (D123). `visible` says whether the actor may read the row.
 * `exclude` is the appointment being moved (or null when creating).
 */
export async function memberBusy(
  tx: Tx,
  memberId: string,
  from: Temporal.Instant,
  to: Temporal.Instant,
  exclude: string | null,
): Promise<MemberBusyRow[]> {
  const rows = await tx.execute<MemberBusyRow>(sql`
    select b.id::text as id, b.version::int as version,
           to_char(b.starts_at at time zone 'UTC', ${TS}) as starts_at,
           to_char(b.ends_at at time zone 'UTC', ${TS}) as ends_at, b.visible
    from app.member_busy(${memberId}::uuid, ${from.toString()}::timestamptz, ${to.toString()}::timestamptz,
                         ${exclude}::uuid) b
    order by b.starts_at, b.id`);
  return [...rows];
}

// -------------------------------------------------------------------------------------------------------- branches

export type BranchRow = { id: string; name_he: string; name_en: string | null; timezone: string; whatsapp_phone_e164: string | null };

/** The branch the context is in (RLS shows no other). */
export async function loadBranch(tx: Tx, id: string): Promise<BranchRow | undefined> {
  const rows = await tx.execute<BranchRow>(sql`
    select b.id::text as id, b.name_he, b.name_en, b.timezone, b.whatsapp_phone_e164 from app.branches b where b.id = ${id}::uuid`);
  return rows[0];
}

/** Every branch the account is admitted to or holds a read grant in, in (name_he, id) code-point order. */
export async function accountBranches(tx: Tx): Promise<BranchRow[]> {
  const rows = await tx.execute<BranchRow>(sql`
    select a.id::text as id, a.name_he, a.name_en, a.timezone, a.whatsapp_phone_e164 from app.actor_branches() a`);
  return [...rows].sort((x, y) => (x.name_he < y.name_he ? -1 : x.name_he > y.name_he ? 1 : x.id < y.id ? -1 : x.id > y.id ? 1 : 0));
}

// ------------------------------------------------------------------------------------------------------ appointments

export type AppointmentRow = {
  id: string;
  branch_id: string;
  member_id: string;
  member_name: string | null;
  /** The member's saved first name in the viewer's language (Q1); null when the viewer cannot read it or there is none. */
  member_first_name: string | null;
  couple_id: string | null;
  partner_member_id: string | null;
  partner_display_name: string | null;
  provider_staff_id: string;
  provider_name: string | null;
  kind: 'trainer_session' | 'couples_session' | 'consultant_meeting';
  appointment_type_id: string;
  type_name_he: string;
  type_name_en: string | null;
  color: string | null;
  starts_at: string;
  ends_at: string;
  duration_minutes: number;
  status: 'confirmed' | 'cancelled';
  version: number;
  /** A consultant meeting booked before counselling packages (plan 21): no funding, no return choice. */
  unfunded_legacy: boolean;
  cancel_reason: string | null;
  created_by_actor_id: string | null;
  created_by_role: string | null;
  trains_member: boolean;
  credit_found: boolean;
  /** The ledger entry of each credit side (consume or override), for the package detail's numbering. */
  credit_entry_id: string | null;
  credit_partner_entry_id: string | null;
  credit_package_id: string | null;
  credit_package_expired_now: boolean | null;
  credit_returned: boolean;
  /** The second member's side of a couples session (null package id: a manager override); false for other kinds. */
  credit_partner_found: boolean;
  credit_partner_package_id: string | null;
  credit_partner_package_expired_now: boolean | null;
  credit_partner_returned: boolean;
  outside_branch_hours: boolean | null;
  hours_revision: number | null;
  /** D499: confirmed, and the provider's access to the branch is off (only staff read it). */
  provider_access_off: boolean;
  /** The viewer's own colour overrides (plan 22): on this appointment, and on its type. Never another viewer's. */
  my_appointment_colour: ColourKey | null;
  my_type_colour: ColourKey | null;
  /**
   * The trainer-only layer (D469): the viewer's colour for the member and, on a couples session, for the member pair.
   * Row security returns them only to an account acting as trainer in this branch, so they are null for everyone else.
   */
  my_member_colour: ColourKey | null;
  my_couple_colour: ColourKey | null;
  /** The viewer, acting as trainer, is the provider of this appointment: only then does the trainer layer apply. */
  viewer_gives: boolean;
};

export type AppointmentQuery = {
  /** The instant "now" is for the credit's expiry flag (the API clock, not the database's). */
  asOf: Temporal.Instant;
  /** Extra predicates over the alias `a` (app.appointments). */
  where?: SQL[];
  order: 'asc' | 'desc';
  /** The (starts_at, id) of the last row of the previous page. */
  after?: string[] | null;
  limit: number;
};

function appointmentSelect(asOf: Temporal.Instant): SQL {
  return sql`
    select a.id::text as id, a.branch_id::text as branch_id, a.member_id::text as member_id,
      coalesce((select app.shown_name(c.name_he, c.name_en) from app.member_records m join app.customers c on c.id = m.customer_id
                 where m.id = a.member_id),
               -- a partner of a couples session does not read the other's record (D225): the name comes through the definer
               (select n.display_name from app.member_partner_names(array[a.member_id]) n limit 1)) as member_name,
      -- Q1 (D542): the saved first name in the viewer's language, for the staff month; null when not readable or nameless
      (select app.shown_first_name(c.first_name_he, c.first_name_en) from app.member_records m
         join app.customers c on c.id = m.customer_id where m.id = a.member_id) as member_first_name,
      a.couple_id::text as couple_id, a.partner_member_id::text as partner_member_id,
      case when a.partner_member_id is null then null
           when app.ctx_role() = 'member'
             -- the other participant, whichever of the two the viewer is (the function answers only for the one who is not the viewer)
             then (select n.display_name from app.member_partner_names(array[a.member_id, a.partner_member_id]) n limit 1)
           else (select app.shown_name(c.name_he, c.name_en) from app.member_records m join app.customers c on c.id = m.customer_id
                  where m.id = a.partner_member_id) end as partner_display_name,
      a.provider_staff_id::text as provider_staff_id,
      coalesce((select app.shown_name(sm.name_he, sm.name_en) from app.staff_members sm where sm.id = a.provider_staff_id),
               (select d.display_name from dir d where d.staff_id = a.provider_staff_id limit 1)) as provider_name,
      a.kind, a.appointment_type_id::text as appointment_type_id,
      a.type_name_he_snapshot as type_name_he, a.type_name_en_snapshot as type_name_en, a.color_snapshot as color,
      to_char(a.starts_at at time zone 'UTC', ${TS}) as starts_at,
      to_char(a.ends_at at time zone 'UTC', ${TS}) as ends_at,
      a.duration_minutes::int as duration_minutes, a.status, a.version::int as version, a.unfunded_legacy, a.cancel_reason,
      coalesce(a.created_by_staff_id, a.created_by_account_id)::text as created_by_actor_id,
      a.created_by_role,
      case when app.ctx_role() = ${ROLE.trainer}
           then app.actor_trains_member(a.member_id)
                or (a.partner_member_id is not null and app.actor_trains_member(a.partner_member_id))
           else false end as trains_member,
      cons.id is not null as credit_found,
      cons.id::text as credit_entry_id,
      pcons.id::text as credit_partner_entry_id,
      cons.package_id::text as credit_package_id,
      (select p.expires_on < (${asOf.toString()}::timestamptz at time zone ${PILOT_TIME_ZONE})::date
         from app.workout_packages p where p.id = cons.package_id) as credit_package_expired_now,
      coalesce(exists (select 1 from app.credit_ledger r where r.reverses_entry_id = cons.id), false) as credit_returned,
      pcons.id is not null as credit_partner_found,
      pcons.package_id::text as credit_partner_package_id,
      (select p.expires_on < (${asOf.toString()}::timestamptz at time zone ${PILOT_TIME_ZONE})::date
         from app.workout_packages p where p.id = pcons.package_id) as credit_partner_package_expired_now,
      coalesce(exists (select 1 from app.credit_ledger r where r.reverses_entry_id = pcons.id), false) as credit_partner_returned,
      case when app.ctx_role() <> 'member' and (app.role_in_manager_family(app.ctx_role()) or a.provider_staff_id = app.actor_staff_id())
           then app.appointment_outside_branch_hours(a) end as outside_branch_hours,
      case when app.ctx_role() <> 'member' and (app.role_in_manager_family(app.ctx_role()) or a.provider_staff_id = app.actor_staff_id())
           then (select s.hours_revision::int from app.branch_pilot_settings s
                  where s.organization_id = a.organization_id and s.branch_id = a.branch_id) end as hours_revision,
      (a.status = 'confirmed' and not app.staff_access_on(a.provider_staff_id, a.branch_id)) as provider_access_off,
      uac.colour_key as my_appointment_colour, utc.colour_key as my_type_colour,
      umc.colour_key as my_member_colour, ucc.colour_key as my_couple_colour,
      coalesce(app.ctx_role() = ${ROLE.trainer} and a.provider_staff_id = app.actor_staff_id(), false) as viewer_gives
    from app.appointments a
    left join app.user_appointment_colours uac on uac.account_id = app.ctx_account() and uac.appointment_id = a.id
    left join app.user_type_colours utc
      on utc.account_id = app.ctx_account() and utc.appointment_type_id = a.appointment_type_id
    -- D469: the trainee and couple colours of the acting trainer; a couples session stores member_a as member_id and
    -- member_b as partner_member_id (appointments_couple_fk), so the pair matches exactly and other kinds match none.
    left join app.user_member_colours umc on umc.account_id = app.ctx_account() and umc.member_id = a.member_id
    left join app.user_couple_colours ucc
      on ucc.account_id = app.ctx_account() and ucc.member_a = a.member_id and ucc.member_b = a.partner_member_id
    left join lateral (
      select l.id, l.package_id from app.credit_ledger l
      where l.appointment_id = a.id and l.member_id = a.member_id and l.entry_kind in ('consume', 'override_consume')
      order by l.created_at desc, l.id desc limit 1) cons on true
    left join lateral (
      select l.id, l.package_id from app.credit_ledger l
      where a.partner_member_id is not null and l.appointment_id = a.id and l.member_id = a.partner_member_id
        and l.entry_kind in ('consume', 'override_consume')
      order by l.created_at desc, l.id desc limit 1) pcons on true`;
}

/** Appointments the actor can see (RLS), filtered, in (starts_at, id) order, keyset-paged. */
export async function selectAppointments(tx: Tx, q: AppointmentQuery): Promise<AppointmentRow[]> {
  const where: SQL[] = [...(q.where ?? [])];
  if (q.after !== undefined && q.after !== null) {
    const cmp = q.order === 'asc' ? sql`>` : sql`<`;
    where.push(sql`(a.starts_at, a.id) ${cmp} (${q.after[0]!}::timestamptz, ${q.after[1]!}::uuid)`);
  }
  const dir = q.order === 'asc' ? sql`asc` : sql`desc`;
  const rows = await tx.execute<AppointmentRow>(sql`
    with dir as (select * from app.member_provider_directory())
    ${appointmentSelect(q.asOf)}
    ${where.length === 0 ? sql`` : sql`where ${sql.join(where, sql` and `)}`}
    order by a.starts_at ${dir}, a.id ${dir}
    limit ${q.limit}`);
  return [...rows];
}

/** One appointment by id, or undefined when it does not exist or RLS hides it. */
export async function getAppointment(tx: Tx, id: string, asOf: Temporal.Instant): Promise<AppointmentRow | undefined> {
  const rows = await selectAppointments(tx, { asOf, where: [sql`a.id = ${id}::uuid`], order: 'asc', limit: 1 });
  return rows[0];
}
