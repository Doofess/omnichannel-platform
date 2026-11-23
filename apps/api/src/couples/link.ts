import { randomUUID } from 'node:crypto';
import type { Couple, CoupleResult, LinkCoupleBody, UnlinkCoupleBody } from '@omni/api-contract';
import { DomainError, memberActiveOn } from '@omni/booking-domain';
import { sql } from 'drizzle-orm';
import { Temporal } from 'temporal-polyfill';
import { loadViewer } from '../booking/load.js';
import type { ActorContext, Tx } from '../db/client.js';
import { InvalidRequestError } from '../http/problem.js';
import { loadMemberView } from '../members/project.js';
import { requirePermission } from '../auth/permissions.js';

// Couple link, unlink and the couple read (plan 15, Task 3; plan 33, Task 2; D224-D227, D315, D322-D324). Consultants and the
// manager family (members.couples, D323). Linking is a staff command again: linkPair is the one write, shared by
// POST /couples ('direct') and the couples sale ('sale'). The rules are checked here first so the deferred database
// trigger (app.check_couple_link) is only the final guard; its errors surface at COMMIT and are mapped by the problem
// handler like any other database error.
//
// Lock order (the plan's Global Constraints): both member rows FOR UPDATE in ascending id order, then the couple row.
// A link creates the couple row, so it takes no lock there; an unlink locks it after both members.

const TS = `YYYY-MM-DD"T"HH24:MI:SS.US"Z"`;

type Who = { org: string; branch: string; staffId: string };

async function whoIs(tx: Tx, actor: ActorContext): Promise<Who> {
  const org = actor.orgId;
  const branch = actor.branchId;
  if (org === undefined || branch === undefined) throw new DomainError('FORBIDDEN');
  requirePermission(actor.role, 'members.couples');
  const viewer = await loadViewer(tx, actor);
  if (viewer.staffId === null) throw new DomainError('STAFF_GRANT_REQUIRED');
  return { org, branch, staffId: viewer.staffId };
}

type LockedMember = {
  id: string;
  version: number;
  admission_state: string;
  couple_id: string | null;
  active: boolean;
  membership_expires_on: string | null;
};

/** Both members FOR UPDATE, one at a time in ascending id order. An id the actor cannot see is NOT_FOUND (a hidden card too, unless `allowHidden`). */
async function lockMembers(tx: Tx, ids: readonly string[], allowHidden = false): Promise<Map<string, LockedMember>> {
  const out = new Map<string, LockedMember>();
  for (const id of [...ids].sort()) {
    const rows = await tx.execute<LockedMember>(sql`
      select m.id::text as id, m.version::int as version, m.admission_state, m.couple_id::text as couple_id,
             m.active, m.membership_expires_on::text as membership_expires_on
      from app.member_records m where m.id = ${id}::uuid and (${allowHidden} or m.hidden_at is null) for update`);
    if (rows[0] === undefined) throw new DomainError('NOT_FOUND');
    out.set(id, rows[0]);
  }
  return out;
}

export async function currentTrainers(tx: Tx, ids: readonly string[]): Promise<Map<string, string>> {
  const list = sql.join(ids.map((i) => sql`${i}::uuid`), sql`, `);
  const rows = await tx.execute<{ member_id: string; trainer: string }>(sql`
    select ta.member_id::text as member_id, ta.trainer_staff_id::text as trainer
    from app.trainer_assignments ta
    where ta.member_id in (${list}) and ta.valid_from <= now() and (ta.valid_until is null or ta.valid_until > now())`);
  return new Map(rows.map((r) => [r.member_id, r.trainer]));
}

async function audit(
  tx: Tx,
  actor: ActorContext,
  who: Who,
  a: { memberId: string; action: string; before: unknown; after: unknown; reason: string | null; operationId: string },
): Promise<void> {
  await tx.execute(sql`
    insert into app.audit_log
      (organization_id, branch_id, subject_kind, subject_id, action, actor_user_id, actor_staff_id, actor_role,
       actor_session_id, operation_id, before_redacted, after_redacted, reason)
    values (${who.org}::uuid, ${who.branch}::uuid, 'member', ${a.memberId}::uuid, ${a.action},
            app.ctx_account(), ${who.staffId}::uuid, ${actor.role}, app.ctx_session(), ${a.operationId}::uuid,
            ${JSON.stringify(a.before)}::text::jsonb, ${JSON.stringify(a.after)}::text::jsonb, ${a.reason})`);
}

/** No RETURNING: the outbox is not readable by the API role. */
async function outbox(
  tx: Tx,
  who: Who,
  e: { coupleId: string; version: number; kind: 'couple.linked' | 'couple.unlinked'; payload: unknown },
): Promise<void> {
  await tx.execute(sql`
    insert into app.outbox_events
      (id, organization_id, branch_id, aggregate_kind, aggregate_id, aggregate_version, event_kind, payload_version,
       payload, dedup_key, occurred_at, available_at)
    values (${randomUUID()}::uuid, ${who.org}::uuid, ${who.branch}::uuid, 'couple', ${e.coupleId}::uuid,
            ${e.version}::bigint, ${e.kind}, 1, ${JSON.stringify(e.payload)}::text::jsonb,
            ${`${e.kind}:${e.coupleId}`}, now(), now())`);
}

// ------------------------------------------------------------------------------------------------------- link

/** One member of a link and the card version the caller saw. */
export type LinkSide = { memberId: string; expectedVersion: number };

/**
 * Links two members of one trainer (D224, D322) inside the caller's transaction; `via` says whether staff did it directly
 * or the couples sale did (D316). Checks, after both rows are locked: the same member twice, not registered, already
 * linked, stale version, inactive today (D324), then the trainer. Linking never changes a trainer. `memberA` < `memberB`.
 */
export async function linkPair(
  tx: Tx,
  actor: ActorContext,
  sides: readonly [LinkSide, LinkSide],
  via: 'direct' | 'sale',
  operationId: string,
  today: Temporal.PlainDate,
): Promise<{ coupleId: string; memberA: string; memberB: string; trainerStaffId: string }> {
  const who = await whoIs(tx, actor);
  const given = sides.map((s) => s.memberId.toLowerCase()) as [string, string];
  if (given[0] === given[1]) {
    throw new InvalidRequestError([{ field: 'member_ids', message: 'A couple needs two different members.' }]);
  }

  const locked = await lockMembers(tx, given);
  for (const m of locked.values()) {
    if (m.admission_state !== 'registered') {
      throw new InvalidRequestError([{ field: 'member_ids', message: 'Both members must be registered.' }]);
    }
  }
  for (const m of locked.values()) if (m.couple_id !== null) throw new DomainError('MEMBER_ALREADY_LINKED');
  given.forEach((id, i) => {
    if (locked.get(id)?.version !== sides[i]?.expectedVersion) throw new DomainError('VERSION_CONFLICT');
  });
  for (const m of locked.values()) {
    const expiry = m.membership_expires_on === null ? null : Temporal.PlainDate.from(m.membership_expires_on);
    if (!memberActiveOn({ active: m.active, membershipExpiresOn: expiry }, today)) {
      throw new DomainError('COUPLE_MEMBER_INACTIVE');
    }
  }
  const trainers = await currentTrainers(tx, given);
  const [t0, t1] = [trainers.get(given[0]), trainers.get(given[1])];
  if (t0 === undefined || t1 === undefined || t0 !== t1) throw new DomainError('COUPLE_TRAINER_MISMATCH');

  const [memberA, memberB] = [...given].sort() as [string, string];
  const coupleId = randomUUID();
  await tx.execute(sql`
    insert into app.couples (id, organization_id, branch_id, member_a, member_b, linked_by_staff_id)
    values (${coupleId}::uuid, ${who.org}::uuid, ${who.branch}::uuid, ${memberA}::uuid, ${memberB}::uuid,
            ${who.staffId}::uuid)`);
  // the update bumps both member versions (touch_version), so a stale card is caught by the next write
  await tx.execute(sql`
    update app.member_records set couple_id = ${coupleId}::uuid where id in (${memberA}::uuid, ${memberB}::uuid)`);

  await outbox(tx, who, {
    coupleId,
    version: 1,
    kind: 'couple.linked',
    payload: {
      couple_id: coupleId,
      member_a: memberA,
      member_b: memberB,
      trainer_staff_id: t0,
      linked_by_staff_id: who.staffId,
      via,
    },
  });
  for (const [memberId, partnerId] of [[memberA, memberB], [memberB, memberA]] as const) {
    await audit(tx, actor, who, {
      memberId,
      action: 'couple.link',
      before: { couple_id: null },
      after: { couple_id: coupleId, partner_member_id: partnerId, via },
      reason: null,
      operationId,
    });
  }
  return { coupleId, memberA, memberB, trainerStaffId: t0 };
}

/** Staff link two members directly (D315). The Members come back in the order the request named them. */
export async function linkCouple(
  tx: Tx,
  actor: ActorContext,
  body: LinkCoupleBody,
  operationId: string,
  today: Temporal.PlainDate,
): Promise<CoupleResult> {
  const given = body.member_ids.map((i) => i.toLowerCase()) as [string, string];
  const { coupleId } = await linkPair(
    tx,
    actor,
    [
      { memberId: given[0], expectedVersion: body.expected_member_versions[0] },
      { memberId: given[1], expectedVersion: body.expected_member_versions[1] },
    ],
    'direct',
    operationId,
    today,
  );
  return {
    couple: await loadCouple(tx, actor, coupleId),
    members: [await loadMemberView(tx, actor, given[0], today), await loadMemberView(tx, actor, given[1], today)],
  };
}

// ----------------------------------------------------------------------------------------------------- unlink

/**
 * Ends a live couple: refused while a confirmed couples session starts in the future. Both members' links are cleared and
 * both versions move. Repeating an unlink of an already unlinked couple changes nothing and returns it as it is.
 * The Members come back in ascending id order; a hidden card (D500) is left out, so one or two come back.
 */
export async function unlinkCouple(
  tx: Tx,
  actor: ActorContext,
  coupleId: string,
  body: UnlinkCoupleBody,
  operationId: string,
  today: Temporal.PlainDate,
): Promise<CoupleResult> {
  const who = await whoIs(tx, actor);
  // the members first (ascending), then the couple row; an id the actor may not see is NOT_FOUND
  const peek = await tx.execute<{ member_a: string; member_b: string }>(sql`
    select c.member_a::text as member_a, c.member_b::text as member_b from app.couples c where c.id = ${coupleId}::uuid`);
  if (peek[0] === undefined) throw new DomainError('NOT_FOUND');
  const { member_a: memberA, member_b: memberB } = peek[0];
  // D500: a couple with a hidden partner can still be unlinked, so the visible partner is released
  await lockMembers(tx, [memberA, memberB], true);
  // D500: only a visible card is shown or acted for. A couple whose two cards are both hidden is out of reach (NOT_FOUND),
  // before any write and on a repeat too.
  const visible = (
    await tx.execute<{ id: string }>(sql`
      select m.id::text as id from app.member_records m
      where m.id in (${memberA}::uuid, ${memberB}::uuid) and m.hidden_at is null order by m.id`)
  ).map((r) => r.id);
  if (visible.length === 0) throw new DomainError('NOT_FOUND');
  const rows = await tx.execute<{ version: number; unlinked: boolean }>(sql`
    select c.version::int as version, c.unlinked_at is not null as unlinked
    from app.couples c where c.id = ${coupleId}::uuid for update`);
  const current = rows[0];
  if (current === undefined) throw new DomainError('NOT_FOUND');

  const done = async (): Promise<CoupleResult> => ({
    couple: await loadCouple(tx, actor, coupleId),
    // D500: the visible card only; a hidden partner's card is never returned
    members: await Promise.all(visible.map((id) => loadMemberView(tx, actor, id, today))),
  });
  if (current.unlinked) return done();
  if (current.version !== body.expected_version) throw new DomainError('VERSION_CONFLICT');

  // read as the definer: a consultant's row policy shows only the sessions it booked
  const future = await tx.execute<{ has: boolean }>(sql`
    select app.couple_has_future_sessions(${coupleId}::uuid) as has`);
  if (future[0]?.has === true) throw new DomainError('COUPLE_HAS_FUTURE_SESSIONS');

  const updated = await tx.execute<{ version: number }>(sql`
    update app.couples
    set unlinked_at = now(), unlinked_by_staff_id = ${who.staffId}::uuid, unlink_reason = ${body.reason}
    where id = ${coupleId}::uuid returning version::int as version`);
  const version = updated[0]?.version;
  if (version === undefined) throw new DomainError('INTERNAL_ERROR');
  await tx.execute(sql`
    update app.member_records set couple_id = null where couple_id = ${coupleId}::uuid`);
  // The couple's active standing series stop with 'couple_unlinked' (D189); a definer door only the unlinking staff may use.
  await tx.execute(sql`select app.stop_couple_standing_series(${coupleId}::uuid)`);

  await outbox(tx, who, {
    coupleId,
    version,
    kind: 'couple.unlinked',
    payload: { couple_id: coupleId, member_a: memberA, member_b: memberB },
  });
  for (const [memberId, partnerId] of [[memberA, memberB], [memberB, memberA]] as const) {
    await audit(tx, actor, who, {
      memberId,
      action: 'couple.unlink',
      before: { couple_id: coupleId, partner_member_id: partnerId },
      after: { couple_id: null },
      reason: body.reason,
      operationId,
    });
  }
  return done();
}

// -------------------------------------------------------------------------------------------------------- read

type CoupleRow = {
  id: string;
  member_a: string;
  member_b: string;
  linked_at: string;
  unlinked_at: string | null;
  version: number;
};

/**
 * One couple as the actor may see it: branch staff always; a member only for the live couple they belong to, with the
 * partner's name from app.member_partner() (D225). A couple the actor may not see is NOT_FOUND.
 */
export async function loadCouple(tx: Tx, actor: ActorContext, coupleId: string): Promise<Couple> {
  const rows = await tx.execute<CoupleRow>(sql`
    select c.id::text as id, c.member_a::text as member_a, c.member_b::text as member_b,
           to_char(c.linked_at at time zone 'UTC', ${TS}) as linked_at,
           to_char(c.unlinked_at at time zone 'UTC', ${TS}) as unlinked_at, c.version::int as version
    from app.couples c where c.id = ${coupleId}::uuid`);
  const row = rows[0];
  if (row === undefined) throw new DomainError('NOT_FOUND');
  const viewer = await loadViewer(tx, actor);

  const names = new Map<string, string>();
  if (viewer.role === 'member') {
    if (viewer.memberId === null || row.unlinked_at !== null) throw new DomainError('NOT_FOUND');
    const own = await tx.execute<{ display_name: string }>(sql`
      select app.shown_name(cu.name_he, cu.name_en) as display_name from app.member_records m join app.customers cu on cu.id = m.customer_id
      where m.id = ${viewer.memberId}::uuid`);
    const [partner] = await tx.execute<{ couple_id: string; member_id: string; display_name: string }>(sql`
      select couple_id::text as couple_id, member_id::text as member_id, display_name from app.member_partner()`);
    if (own[0] === undefined || partner === undefined || partner.couple_id !== row.id) throw new DomainError('NOT_FOUND');
    names.set(viewer.memberId, own[0].display_name);
    names.set(partner.member_id, partner.display_name);
  } else {
    // D500: the names stay (the unlink windows need the version), but a couple with no visible card is out of every staff read
    const found = await tx.execute<{ id: string; display_name: string; hidden: boolean }>(sql`
      select m.id::text as id, app.shown_name(cu.name_he, cu.name_en) as display_name, m.hidden_at is not null as hidden
      from app.member_records m join app.customers cu on cu.id = m.customer_id
      where m.id in (${row.member_a}::uuid, ${row.member_b}::uuid)`);
    if (found.length > 0 && found.every((f) => f.hidden)) throw new DomainError('NOT_FOUND');
    for (const f of found) names.set(f.id, f.display_name);
  }
  const a = names.get(row.member_a);
  const b = names.get(row.member_b);
  if (a === undefined || b === undefined) throw new DomainError('NOT_FOUND');
  return {
    id: row.id,
    member_a: { member_id: row.member_a, display_name: a },
    member_b: { member_id: row.member_b, display_name: b },
    linked_at: row.linked_at,
    unlinked_at: row.unlinked_at,
    version: row.version,
  };
}
