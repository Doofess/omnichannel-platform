import { sql } from 'drizzle-orm';
import type { ActorContext, Tx } from '../db/client.js';

/**
 * Files a no-charge cancel request for an appointment that was just cancelled keeping its credit (D311): the request
 * (open, filed by the acting staff member in their acting role) and its audit row, in the caller's transaction. The
 * database checks what the row says about the appointment (cancelled, kept the credit, a workout still held, the
 * trainer asking is its provider). Returns the request id.
 */
export async function insertNoChargeRequest(
  tx: Tx,
  actor: ActorContext,
  appointment: { id: string; member_id: string; couple_id: string | null },
  reason: string,
  operationId: string,
): Promise<string> {
  const orgId = actor.orgId;
  const branchId = actor.branchId;
  const trimmed = reason.trim();
  const inserted = await tx.execute<{ id: string }>(sql`
    insert into app.credit_requests
      (organization_id, branch_id, kind, member_id, couple_id, appointment_id, requested_by_staff_id, requested_role, reason)
    values (${orgId}::uuid, ${branchId}::uuid, 'no_charge_cancel', ${appointment.member_id}::uuid,
            ${appointment.couple_id}::uuid, ${appointment.id}::uuid, app.actor_staff_id(), app.ctx_role(), ${trimmed})
    returning id::text as id`);
  const id = inserted[0]!.id;
  const after = JSON.stringify({
    kind: 'no_charge_cancel',
    state: 'open',
    appointment_id: appointment.id,
    member_id: appointment.member_id,
    ...(appointment.couple_id === null ? {} : { couple_id: appointment.couple_id }),
  });
  await tx.execute(sql`
    insert into app.audit_log
      (organization_id, branch_id, subject_kind, subject_id, action, actor_user_id, actor_staff_id, actor_role,
       actor_session_id, operation_id, before_redacted, after_redacted, reason)
    values (${orgId}::uuid, ${branchId}::uuid, 'credit_request', ${id}::uuid, 'credit_request_created',
            app.ctx_account(), app.actor_staff_id(), app.ctx_role(), app.ctx_session(), ${operationId}::uuid,
            null, ${after}::text::jsonb, ${trimmed})`);
  return id;
}
