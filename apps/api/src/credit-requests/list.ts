import type { CreditRequest, CreditRequestListQuery } from '@omni/api-contract';
import { DomainError } from '@omni/booking-domain';
import { sql, type SQL } from 'drizzle-orm';
import type { ActorContext, Tx } from '../db/client.js';

// Reading credit requests (plan 32, Task 4). Who sees which request is the row policy's job: the requester sees their
// own, and an acting role that may decide a kind sees that kind in the branch (so a vice manager sees free-workout
// requests and not no-charge ones). Joins are LEFT joins so that a name or row hidden from the reader cannot drop a request.

const TS = `YYYY-MM-DD"T"HH24:MI:SS.US"Z"`;
const LIMIT = 100;

export type CreditRequestRow = {
  id: string;
  kind: string;
  state: string;
  member_id: string;
  member_name: string | null;
  partner_id: string | null;
  partner_name: string | null;
  workout_kind: string | null;
  appointment_id: string | null;
  appointment_starts_at: string | null;
  appointment_kind: string | null;
  reason: string;
  requested_by: string;
  requested_by_name: string | null;
  requested_role: string;
  decided_by: string | null;
  decided_by_name: string | null;
  decision_note: string | null;
  created_at: string;
  decided_at: string | null;
  sale_id: string | null;
  version: number;
};

export function selectCreditRequests(where: SQL, tail: SQL): SQL {
  return sql`
    select r.id::text as id, r.kind, r.state, r.member_id::text as member_id, case when mc.id is not null then app.shown_name(mc.name_he, mc.name_en) end as member_name,
           pm.id::text as partner_id, case when pc.id is not null then app.shown_name(pc.name_he, pc.name_en) end as partner_name, r.workout_kind,
           a.id::text as appointment_id, to_char(a.starts_at at time zone 'UTC', ${TS}) as appointment_starts_at,
           a.kind as appointment_kind, r.reason,
           r.requested_by_staff_id::text as requested_by, case when rb.id is not null then app.shown_name(rb.name_he, rb.name_en) end as requested_by_name, r.requested_role,
           r.decided_by_staff_id::text as decided_by, case when db.id is not null then app.shown_name(db.name_he, db.name_en) end as decided_by_name, r.decision_note,
           to_char(r.created_at at time zone 'UTC', ${TS}) as created_at,
           to_char(r.decided_at at time zone 'UTC', ${TS}) as decided_at,
           r.sale_id::text as sale_id, r.version::int as version
    from app.credit_requests r
    left join app.member_records m on m.id = r.member_id
    left join app.customers mc on mc.id = m.customer_id
    left join app.couples c on c.id = r.couple_id
    left join app.member_records pm on pm.id = (case when c.member_a = r.member_id then c.member_b else c.member_a end)
    left join app.customers pc on pc.id = pm.customer_id
    left join app.appointments a on a.id = r.appointment_id
    left join app.staff_members rb on rb.id = r.requested_by_staff_id
    left join app.staff_members db on db.id = r.decided_by_staff_id
    where ${where}
    ${tail}`;
}

export function toRequest(r: CreditRequestRow): CreditRequest {
  return {
    id: r.id,
    kind: r.kind,
    state: r.state,
    member: { member_id: r.member_id, display_name: r.member_name ?? '' },
    partner: r.partner_id === null ? null : { member_id: r.partner_id, display_name: r.partner_name ?? '' },
    workout_kind: r.workout_kind,
    appointment:
      r.appointment_id === null || r.appointment_starts_at === null || r.appointment_kind === null
        ? null
        : { id: r.appointment_id, starts_at: r.appointment_starts_at, kind: r.appointment_kind },
    reason: r.reason,
    requested_by: { staff_id: r.requested_by, display_name: r.requested_by_name ?? '' },
    requested_role: r.requested_role,
    decided_by: r.decided_by === null ? null : { staff_id: r.decided_by, display_name: r.decided_by_name ?? '' },
    decision_note: r.decision_note,
    created_at: r.created_at,
    decided_at: r.decided_at,
    sale_id: r.sale_id,
    version: r.version,
  };
}

/** One request as the acting staff member reads it; NOT_FOUND when the row policy hides it. */
export async function loadCreditRequest(tx: Tx, requestId: string): Promise<CreditRequest> {
  const rows = await tx.execute<CreditRequestRow>(selectCreditRequests(sql`r.id = ${requestId}::uuid`, sql``));
  if (rows[0] === undefined) throw new DomainError('NOT_FOUND');
  return toRequest(rows[0]);
}

/** The requests in one state (default open), newest first, at most 100: what the row policy shows the acting staff member. */
export async function listCreditRequests(tx: Tx, actor: ActorContext, query: CreditRequestListQuery): Promise<CreditRequest[]> {
  if (actor.orgId === undefined || actor.branchId === undefined) throw new DomainError('FORBIDDEN');
  const state = query.state ?? 'open';
  const rows = await tx.execute<CreditRequestRow>(
    selectCreditRequests(
      sql`r.organization_id = ${actor.orgId}::uuid and r.branch_id = ${actor.branchId}::uuid and r.state = ${state}`,
      sql`order by r.created_at desc, r.id desc limit ${LIMIT}`,
    ),
  );
  return rows.map(toRequest);
}
