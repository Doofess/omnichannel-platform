import { randomUUID } from 'node:crypto';
import type {
  CoupleRequest,
  CoupleRequestAnswered,
  CreateCoupleRequestBody,
  DeskAnswerCoupleRequestBody,
  MemberCoupleRequest,
  WithdrawCoupleRequestBody,
} from '@omni/api-contract';
import { DomainError } from '@omni/booking-domain';
import { sql } from 'drizzle-orm';
import { loadViewer } from '../booking/load.js';
import type { ActorContext, Tx } from '../db/client.js';
import { InvalidRequestError } from '../http/problem.js';
import { lockMemberPair } from '../members/packages.js';
import { currentTrainers } from './link.js';
import { requirePermission, mayAnswerAtDesk } from '../auth/permissions.js';

// Couple link requests (plan 21, Task 7; rulings 7-10, D201, D224). Linking is no longer one staff command: a consultant
// or manager asks, each member confirms in the app (or a receptionist or manager records the answer at the desk), and the
// second confirmation links the pair inside app.couple_request_answer (a definer function, which re-checks ruling 7 and
// writes the same rows linkCouple used to). This file creates and withdraws requests and calls that function.
//
// Lock order (the plan's Global Constraints): both member rows FOR UPDATE in ascending id order, then the request row.
// Creating a request takes the member locks BEFORE the insert, so two creators for one member serialise and the deferred
// "one open request per member" trigger sees the first one's row (Task 4).

const TS = `YYYY-MM-DD"T"HH24:MI:SS.US"Z"`;

type Staff = { org: string; branch: string; staffId: string };

/** A consultant or manager with a write grant (like trainer assignment, D124). */
async function requester(tx: Tx, actor: ActorContext): Promise<Staff> {
  const org = actor.orgId;
  const branch = actor.branchId;
  if (org === undefined || branch === undefined) throw new DomainError('FORBIDDEN');
  requirePermission(actor.role, 'members.couples');
  const viewer = await loadViewer(tx, actor);
  if (viewer.staffId === null) throw new DomainError('STAFF_GRANT_REQUIRED');
  return { org, branch, staffId: viewer.staffId };
}

// ------------------------------------------------------------------------------------------------------ create

/** Asks two members of one trainer to link (ruling 7). Both must confirm; nothing is linked yet. */
export async function createCoupleRequest(
  tx: Tx,
  actor: ActorContext,
  body: CreateCoupleRequestBody,
): Promise<CoupleRequest> {
  const who = await requester(tx, actor);
  const given = body.member_ids.map((i) => i.toLowerCase()) as [string, string];
  if (given[0] === given[1]) {
    throw new InvalidRequestError([{ field: 'member_ids', message: 'A couple needs two different members.' }]);
  }
  const [memberA, memberB] = [...given].sort() as [string, string];

  // Both members first (an id the actor cannot see is NOT_FOUND), then everything below sees a settled pair.
  await lockMemberPair(tx, [memberA, memberB]);
  // Ruling 8: a past-due open request counts as expired; mark them so the one-open-request rule no longer sees them.
  await tx.execute(sql`
    update app.couple_link_requests
    set state = 'expired', closed_at = now()
    where state = 'open' and expires_at <= now()
      and (member_a in (${memberA}::uuid, ${memberB}::uuid) or member_b in (${memberA}::uuid, ${memberB}::uuid))`);

  const members = await tx.execute<{ id: string; admission_state: string; couple_id: string | null }>(sql`
    select m.id::text as id, m.admission_state, m.couple_id::text as couple_id
    from app.member_records m where m.id in (${memberA}::uuid, ${memberB}::uuid)`);
  if (members.some((m) => m.admission_state !== 'registered')) {
    throw new InvalidRequestError([{ field: 'member_ids', message: 'Both members must be registered.' }]);
  }
  if (members.some((m) => m.couple_id !== null)) throw new DomainError('MEMBER_ALREADY_LINKED');
  const open = await tx.execute<{ id: string }>(sql`
    select r.id::text as id from app.couple_link_requests r
    where r.state = 'open' and (r.member_a in (${memberA}::uuid, ${memberB}::uuid) or r.member_b in (${memberA}::uuid, ${memberB}::uuid))
    limit 1`);
  if (open[0] !== undefined) throw new DomainError('COUPLE_REQUEST_OPEN');
  const trainers = await currentTrainers(tx, [memberA, memberB]);
  const [t0, t1] = [trainers.get(memberA), trainers.get(memberB)];
  if (t0 === undefined || t1 === undefined || t0 !== t1) throw new DomainError('COUPLE_TRAINER_MISMATCH');

  const requestId = randomUUID();
  // requested_at and expires_at come from one now(): the table checks expires_at = requested_at + 7 days
  await tx.execute(sql`
    insert into app.couple_link_requests
      (id, organization_id, branch_id, member_a, member_b, requested_by_staff_id, requested_at, expires_at)
    values (${requestId}::uuid, ${who.org}::uuid, ${who.branch}::uuid, ${memberA}::uuid, ${memberB}::uuid,
            ${who.staffId}::uuid, now(), now() + interval '7 days')`);
  // No RETURNING: the outbox is not readable by the API role.
  await tx.execute(sql`
    insert into app.outbox_events
      (id, organization_id, branch_id, aggregate_kind, aggregate_id, aggregate_version, event_kind, payload_version,
       payload, dedup_key, occurred_at, available_at)
    values (${randomUUID()}::uuid, ${who.org}::uuid, ${who.branch}::uuid, 'couple_request', ${requestId}::uuid, 1,
            'couple_request.created', 1,
            ${JSON.stringify({ request_id: requestId, member_a: memberA, member_b: memberB, requested_by_staff_id: who.staffId })}::text::jsonb,
            ${`couple_request.created:${requestId}`}, now(), now())`);
  return loadCoupleRequest(tx, requestId);
}

// ---------------------------------------------------------------------------------------------------- withdraw

/** Closes an open request (ruling 9); consultants and managers. Nobody is told (ruling 10). */
export async function withdrawCoupleRequest(
  tx: Tx,
  actor: ActorContext,
  requestId: string,
  body: WithdrawCoupleRequestBody,
): Promise<CoupleRequest> {
  const who = await requester(tx, actor);
  const peek = await tx.execute<{ member_a: string; member_b: string; state: string; past_due: boolean }>(sql`
    select r.member_a::text as member_a, r.member_b::text as member_b, r.state, r.expires_at <= now() as past_due
    from app.couple_link_requests r where r.id = ${requestId}::uuid`);
  if (peek[0] === undefined) throw new DomainError('NOT_FOUND');
  // a closed row is not updatable (and so not lockable) under the row policy: answer before taking any lock
  if (peek[0].state !== 'open' || peek[0].past_due) throw new DomainError('COUPLE_REQUEST_CLOSED');
  await lockMemberPair(tx, [peek[0].member_a, peek[0].member_b]);
  const rows = await tx.execute<{ state: string; past_due: boolean; version: number }>(sql`
    select r.state, r.expires_at <= now() as past_due, r.version::int as version
    from app.couple_link_requests r where r.id = ${requestId}::uuid for update`);
  // closed by someone else while this waited for the locks
  const row = rows[0];
  if (row === undefined || row.state !== 'open' || row.past_due) throw new DomainError('COUPLE_REQUEST_CLOSED');
  if (row.version !== body.expected_version) throw new DomainError('VERSION_CONFLICT');
  await tx.execute(sql`
    update app.couple_link_requests
    set state = 'withdrawn', closed_at = now(), withdrawn_by_staff_id = ${who.staffId}::uuid
    where id = ${requestId}::uuid`);
  return loadCoupleRequest(tx, requestId);
}

// ----------------------------------------------------------------------------------------------------- answer

type Answered = { state: string; couple_id: string | null };

async function answer(
  tx: Tx,
  requestId: string,
  memberId: string,
  choice: 'confirmed' | 'declined',
  via: 'app' | 'desk',
  operationId: string,
): Promise<Answered> {
  const rows = await tx.execute<Answered>(sql`
    select state, couple_id::text as couple_id
    from app.couple_request_answer(${requestId}::uuid, ${memberId}::uuid, ${choice}, ${via}, ${operationId}::uuid)`);
  const row = rows[0];
  if (row === undefined) throw new DomainError('INTERNAL_ERROR');
  return row;
}

/** A member answers their own side in the app. A request that does not name them is NOT_FOUND (the database says so). */
export async function answerOwnRequest(
  tx: Tx,
  actor: ActorContext,
  requestId: string,
  choice: 'confirmed' | 'declined',
  operationId: string,
): Promise<CoupleRequestAnswered> {
  if (actor.role !== 'member') throw new DomainError('FORBIDDEN');
  const viewer = await loadViewer(tx, actor);
  if (viewer.memberId === null) throw new DomainError('FORBIDDEN');
  const out = await answer(tx, requestId, viewer.memberId, choice, 'app', operationId);
  return { id: requestId, state: out.state, couple_id: out.couple_id };
}

/** A receptionist or manager records a member's answer given at the desk (D201). */
export async function answerAtDesk(
  tx: Tx,
  actor: ActorContext,
  requestId: string,
  body: DeskAnswerCoupleRequestBody,
  operationId: string,
): Promise<CoupleRequest> {
  if (!mayAnswerAtDesk(actor.role)) throw new DomainError('FORBIDDEN');
  await answer(tx, requestId, body.member_id.toLowerCase(), body.answer === 'confirm' ? 'confirmed' : 'declined', 'desk', operationId);
  return loadCoupleRequest(tx, requestId);
}

// -------------------------------------------------------------------------------------------------------- read

/** The member's open, unexpired requests they have not answered (partner names come from a definer function, D225). */
export async function listOwnRequests(tx: Tx, actor: ActorContext): Promise<MemberCoupleRequest[]> {
  if (actor.role !== 'member') throw new DomainError('FORBIDDEN');
  return tx.execute<MemberCoupleRequest>(sql`
    select request_id::text as id, partner_name, to_char(expires_at at time zone 'UTC', ${TS}) as expires_at
    from app.member_couple_requests()`);
}

type Row = {
  id: string;
  state: string;
  member_a: string;
  member_b: string;
  a_name: string;
  b_name: string;
  a_answer: string | null;
  a_via: string | null;
  b_answer: string | null;
  b_via: string | null;
  requested_by_staff_id: string;
  requested_at: string;
  expires_at: string;
  couple_id: string | null;
  version: number;
};

/** One request as staff read it. An open request past its expiry reads as `expired` (ruling 8). */
export async function loadCoupleRequest(tx: Tx, requestId: string): Promise<CoupleRequest> {
  const rows = await tx.execute<Row>(sql`
    select r.id::text as id,
           case when r.state = 'open' and r.expires_at <= now() then 'expired' else r.state end as state,
           r.member_a::text as member_a, r.member_b::text as member_b, ca.display_name as a_name, cb.display_name as b_name,
           r.a_answer, r.a_via, r.b_answer, r.b_via, r.requested_by_staff_id::text as requested_by_staff_id,
           to_char(r.requested_at at time zone 'UTC', ${TS}) as requested_at,
           to_char(r.expires_at at time zone 'UTC', ${TS}) as expires_at,
           r.couple_id::text as couple_id, r.version::int as version
    from app.couple_link_requests r
    join app.member_records ma on ma.id = r.member_a join app.customers ca on ca.id = ma.customer_id
    join app.member_records mb on mb.id = r.member_b join app.customers cb on cb.id = mb.customer_id
    where r.id = ${requestId}::uuid`);
  const r = rows[0];
  if (r === undefined) throw new DomainError('NOT_FOUND');
  return {
    id: r.id,
    state: r.state,
    member_a: { member_id: r.member_a, display_name: r.a_name, answer: r.a_answer, via: r.a_via },
    member_b: { member_id: r.member_b, display_name: r.b_name, answer: r.b_answer, via: r.b_via },
    requested_by_staff_id: r.requested_by_staff_id,
    requested_at: r.requested_at,
    expires_at: r.expires_at,
    couple_id: r.couple_id,
    version: r.version,
  };
}
