import { randomUUID } from 'node:crypto';
import {
  DomainError,
  PILOT_TIME_ZONE,
  ROLE,
  localDateOf,
  nextFreeTourStart,
  type Actor,
  type RegularHoursRow,
  type SpecialDate,
  type TourFacts,
} from '@omni/booking-domain';
import { sql, type SQL } from 'drizzle-orm';
import { Temporal } from 'temporal-polyfill';
import type { ActorContext, Tx } from '../db/client.js';
import { SlotUnavailableError, pgConstraint, pgSqlState } from '../http/problem.js';
import { TS, branchHours, busyRanges, withoutOwnRange, type Viewer } from '../booking/load.js';

// Row loaders and write helpers shared by the tour commands and reads. Every loader runs inside withActor, so RLS decides
// which tours a caller sees (tours.read for the acting role, in the branch); nothing here widens that. The erased state
// is worked out here against the API clock too: a tour that ended 90 days ago reads as erased whether or not the
// worker's sweep has run (D398).

/** The guest columns are returned as stored; `guest_erased` says they must not be shown. */
export type TourRow = {
  id: string;
  branch_id: string;
  giver_staff_id: string;
  giver_name: string | null;
  starts_at: string;
  ends_at: string;
  status: 'confirmed' | 'cancelled';
  guest_name: string | null;
  guest_phone_e164: string | null;
  guest_erased: boolean;
  attended: boolean | null;
  joined: boolean;
  joined_source: 'auto' | 'staff' | null;
  cancel_reason: string | null;
  cancel_note: string | null;
  created_by_name: string | null;
  version: number;
  /** D499: confirmed, and the giver's access to the branch is off. */
  provider_access_off: boolean;
};

export type TourQuery = {
  /** The instant "now" is for the 90-day erase (the API clock, not the database's). */
  asOf: Temporal.Instant;
  /** Extra predicates over the alias `t` (app.tours). */
  where?: SQL[];
  /** The (starts_at, id) of the last row of the previous page. */
  after?: string[] | null;
  /** The direction of the (starts_at, id) order; ascending when absent. */
  order?: 'asc' | 'desc';
  limit: number;
};

/** Tours the actor can see (RLS), filtered, in (starts_at, id) order, keyset-paged. */
export async function selectTours(tx: Tx, q: TourQuery): Promise<TourRow[]> {
  const where: SQL[] = [...(q.where ?? [])];
  const desc = q.order === 'desc';
  if (q.after !== undefined && q.after !== null) {
    const cmp = desc ? sql`<` : sql`>`;
    where.push(sql`(t.starts_at, t.id) ${cmp} (${q.after[0]!}::timestamptz, ${q.after[1]!}::uuid)`);
  }
  const dir = desc ? sql`desc` : sql`asc`;
  const rows = await tx.execute<TourRow>(sql`
    select t.id::text as id, t.branch_id::text as branch_id, t.giver_staff_id::text as giver_staff_id,
      (select app.shown_name(sm.name_he, sm.name_en) from app.staff_members sm where sm.id = t.giver_staff_id) as giver_name,
      to_char(t.starts_at at time zone 'UTC', ${TS}) as starts_at,
      to_char(t.ends_at at time zone 'UTC', ${TS}) as ends_at,
      t.status, e.erased as guest_erased,
      case when e.erased then null else t.guest_name end as guest_name,
      case when e.erased then null else t.guest_phone_e164 end as guest_phone_e164,
      t.attended, t.joined, t.joined_source, t.cancel_reason,
      case when e.erased then null else t.cancel_note end as cancel_note,
      (select app.shown_name(sm.name_he, sm.name_en) from app.staff_members sm where sm.id = t.created_by_staff_id) as created_by_name,
      t.version::int as version,
      (t.status = 'confirmed' and not app.staff_access_on(t.giver_staff_id, t.branch_id)) as provider_access_off
    from app.tours t
    cross join lateral (
      select (t.guest_erased_at is not null
              or t.ends_at <= ${q.asOf.toString()}::timestamptz - interval '90 days') as erased) e
    ${where.length === 0 ? sql`` : sql`where ${sql.join(where, sql` and `)}`}
    order by t.starts_at ${dir}, t.id ${dir}
    limit ${q.limit}`);
  return [...rows];
}

/** One tour by id, or undefined when it does not exist or RLS hides it. */
export async function getTour(tx: Tx, id: string, asOf: Temporal.Instant): Promise<TourRow | undefined> {
  const rows = await selectTours(tx, { asOf, where: [sql`t.id = ${id}::uuid`], limit: 1 });
  return rows[0];
}

/** Row lock for a command; false when the tour is not there for this actor (RLS) any more. */
export async function lockTour(tx: Tx, id: string): Promise<boolean> {
  const locked = await tx.execute<{ id: string }>(sql`select t.id::text as id from app.tours t where t.id = ${id}::uuid for update`);
  return locked[0] !== undefined;
}

export const domainActor = (viewer: Viewer): Actor => ({
  role: viewer.role,
  staffId: viewer.staffId,
  memberId: viewer.memberId,
  trainsMember: false,
});

export const factsOf = (row: TourRow): TourFacts => ({
  giverStaffId: row.giver_staff_id,
  status: row.status,
  startsAt: Temporal.Instant.from(row.starts_at),
  guestErased: row.guest_erased,
});

/** The branch's regular hours and the special dates between the earliest and the latest of `instants`' local dates. */
export async function hoursAround(
  tx: Tx,
  branchId: string,
  instants: readonly Temporal.Instant[],
): Promise<{ regular: RegularHoursRow[]; specials: SpecialDate[] }> {
  const dates = instants.map((i) => localDateOf(i, PILOT_TIME_ZONE));
  const lo = dates.reduce((a, b) => (Temporal.PlainDate.compare(a, b) <= 0 ? a : b));
  const hi = dates.reduce((a, b) => (Temporal.PlainDate.compare(a, b) >= 0 ? a : b));
  return branchHours(tx, branchId, lo, hi);
}

/** Hours for a page of rows (none when the page is empty). */
export async function hoursForRows(
  tx: Tx,
  branchId: string,
  rows: readonly TourRow[],
): Promise<{ regular: RegularHoursRow[]; specials: SpecialDate[] }> {
  if (rows.length === 0) return { regular: [], specials: [] };
  return hoursAround(tx, branchId, rows.flatMap((r) => [Temporal.Instant.from(r.starts_at), Temporal.Instant.from(r.ends_at)]));
}

/** The branch's active receptionists with a writable grant: the only people who can give a tour (D396). */
export async function listGivers(tx: Tx, branchId: string): Promise<{ staff_id: string; display_name: string }[]> {
  const rows = await tx.execute<{ staff_id: string; display_name: string }>(sql`
    select sm.id::text as staff_id, app.shown_name(sm.name_he, sm.name_en) as display_name
    from app.staff_members sm
    where sm.state = 'active'
      and app.staff_access_on(sm.id, ${branchId}::uuid)
      and exists (select 1 from app.staff_role_grants g
                   where g.staff_id = sm.id and g.branch_id = ${branchId}::uuid and g.role = ${ROLE.receptionist}
                     and g.can_write and g.revoked_at is null)
    order by app.shown_name(sm.name_he, sm.name_en), sm.id`);
  return [...rows];
}

// ------------------------------------------------------------------------------------------------ write helpers

/** `own` is the moved tour's current range when its giver stays: the hint must not count it as busy. */
type TourSlot = {
  branchId: string;
  giverStaffId: string;
  startsAt: Temporal.Instant;
  now: Temporal.Instant;
  own?: { startsAt: Temporal.Instant; endsAt: Temporal.Instant };
};

/**
 * Runs one write in a savepoint. An exclusion violation (a tour or a person's appointment already holds the time) leaves
 * the transaction usable and becomes SLOT_UNAVAILABLE carrying the giver's next free start (the hint; the database
 * refusal is authoritative). The hint reads through `app.provider_busy`, which covers the giver's tours and appointments
 * in this branch.
 */
export async function guardedWrite<T>(
  tx: Tx,
  slot: TourSlot,
  write: (sp: Tx) => Promise<T>,
): Promise<T> {
  try {
    return await tx.transaction((sp) => write(sp as unknown as Tx));
  } catch (err) {
    const constraint = pgConstraint(err);
    if (pgSqlState(err) === '23P01' && (constraint === undefined || constraint === 'tours_giver_no_overlap' || constraint === 'staff_time_blocks_no_overlap')) {
      throw new SlotUnavailableError(await nextFreeStart(tx, slot));
    }
    throw err;
  }
}

async function nextFreeStart(tx: Tx, slot: TourSlot): Promise<string | null> {
  const date = localDateOf(slot.startsAt, PILOT_TIME_ZONE);
  const dayStart = date.toZonedDateTime(PILOT_TIME_ZONE).toInstant();
  const dayEnd = date.add({ days: 1 }).toZonedDateTime(PILOT_TIME_ZONE).toInstant();
  const [busy, hours] = await Promise.all([
    busyRanges(tx, slot.giverStaffId, dayStart, dayEnd).then((r) => withoutOwnRange(r, slot.own ?? null)),
    hoursAround(tx, slot.branchId, [slot.startsAt]),
  ]);
  let next = nextFreeTourStart(slot.startsAt, slot.now, busy, hours.regular, hours.specials);
  // A moved tour's own start is free once its own time is left out, but a move there changes nothing: name the next one.
  if (next !== null && slot.own !== undefined && Temporal.Instant.compare(next, slot.own.startsAt) === 0) {
    next = nextFreeTourStart(next.add({ minutes: 5 }), slot.now, busy, hours.regular, hours.specials);
  }
  return next === null ? null : next.toString();
}

export type TourEvent = {
  kind: 'tour.created' | 'tour.moved' | 'tour.cancelled';
  tourId: string;
  version: number;
  giverStaffId: string;
  previousGiverStaffId?: string | undefined;
  actorStaffId: string;
  startsAt: Temporal.Instant;
  from?: Temporal.Instant | undefined;
  to?: Temporal.Instant | undefined;
  at: Temporal.Instant;
};

/** The outbox row. The payload names staff and times only: never the guest's name or phone. */
export async function insertTourOutbox(tx: Tx, actor: ActorContext, e: TourEvent): Promise<void> {
  const payload = JSON.stringify({
    tour_id: e.tourId,
    giver_staff_id: e.giverStaffId,
    ...(e.previousGiverStaffId === undefined ? {} : { previous_giver_staff_id: e.previousGiverStaffId }),
    actor_staff_id: e.actorStaffId,
    starts_at: e.startsAt.toString(),
    ...(e.from === undefined ? {} : { from: e.from.toString() }),
    ...(e.to === undefined ? {} : { to: e.to.toString() }),
  });
  // No RETURNING: the outbox is readable by the operator only.
  await tx.execute(sql`
    insert into app.outbox_events
      (id, organization_id, branch_id, aggregate_kind, aggregate_id, aggregate_version, event_kind, payload_version,
       payload, dedup_key, occurred_at, available_at)
    values (${randomUUID()}::uuid, ${actor.orgId}::uuid, ${actor.branchId}::uuid, 'tour', ${e.tourId}::uuid, ${e.version}::int,
            ${e.kind}, 1, ${payload}::text::jsonb, ${`tour:${e.tourId}:${e.version}`},
            ${e.at.toString()}::timestamptz, ${e.at.toString()}::timestamptz)`);
}

export type TourAudit = {
  action: 'tour_created' | 'tour_moved' | 'tour_cancelled' | 'tour_guest_corrected' | 'tour_marked';
  tourId: string;
  /** Redacted state: staff ids, times, status, marks and the cancel reason. Never the guest or the cancel note. */
  before?: Record<string, unknown> | undefined;
  after: Record<string, unknown>;
  operationId: string;
};

export async function insertTourAudit(tx: Tx, actor: ActorContext, a: TourAudit): Promise<void> {
  const before = a.before === undefined ? null : JSON.stringify(a.before);
  await tx.execute(sql`
    insert into app.audit_log
      (organization_id, branch_id, subject_kind, subject_id, action, actor_user_id, actor_staff_id, actor_role,
       actor_session_id, operation_id, before_redacted, after_redacted)
    values (${actor.orgId}::uuid, ${actor.branchId}::uuid, 'tour', ${a.tourId}::uuid, ${a.action}, app.ctx_account(),
            app.actor_staff_id(), app.ctx_role(), app.ctx_session(), ${a.operationId}::uuid,
            ${before}::text::jsonb, ${JSON.stringify(a.after)}::text::jsonb)`);
}

/** The state an audit row records for a tour. */
export const auditState = (row: TourRow): Record<string, unknown> => ({
  status: row.status,
  version: row.version,
  giver_staff_id: row.giver_staff_id,
  starts_at: row.starts_at,
  attended: row.attended,
  joined: row.joined,
});

export function requireScope(actor: ActorContext): { orgId: string; branchId: string } {
  if (actor.orgId === undefined || actor.branchId === undefined) throw new DomainError('FORBIDDEN');
  return { orgId: actor.orgId, branchId: actor.branchId };
}
