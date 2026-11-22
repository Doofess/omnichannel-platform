import type { Member, UpdateClientNumberBody } from '@omni/api-contract';
import { DomainError } from '@omni/booking-domain';
import { sql } from 'drizzle-orm';
import type { Temporal } from 'temporal-polyfill';
import type { ActorContext, Tx } from '../db/client.js';
import { loadMemberView } from './project.js';
import { throwIfClientNumberTaken } from './register.js';
import { audit, whoIs } from './status.js';

// Changing a member's client ID number later (D305): members.edit_client_number (branch manager, vice manager, area
// manager, chain admin), a reason, the member card version the caller saw, and an audit row. The member row is locked
// first (the lock order of .claude/rules/migrations.md), then the number is updated. Repeating the current number is a
// no-op: the Member is returned as it is, nothing is written and the version is not looked at.

/**
 * Changes the number. The member's own version moves with it, since the Member body carries the number and a stale card
 * must not overwrite the change. An unknown member, or one the actor cannot read, is NOT_FOUND.
 */
export async function updateClientNumber(
  tx: Tx,
  actor: ActorContext,
  memberId: string,
  body: UpdateClientNumberBody,
  operationId: string,
  today: Temporal.PlainDate,
): Promise<Member> {
  const who = await whoIs(tx, actor, 'members.edit_client_number');
  const rows = await tx.execute<{ version: number; customer_id: string; client_number: string | null }>(sql`
    select m.version::int as version, m.customer_id::text as customer_id, cn.client_number
    from app.member_records m
    left join app.customer_numbers cn on cn.customer_id = m.customer_id
    where m.id = ${memberId}::uuid and m.hidden_at is null
    for update of m`);
  const state = rows[0];
  if (state === undefined || state.client_number === null) throw new DomainError('NOT_FOUND');
  if (state.client_number === body.client_number) return loadMemberView(tx, actor, memberId, today);
  if (state.version !== body.expected_member_version) throw new DomainError('VERSION_CONFLICT');

  // A savepoint: the unique violation becomes the business answer, told apart from any other by its constraint name.
  try {
    const changed = await tx.transaction(async (sp) =>
      sp.execute<{ customer_id: string }>(sql`
        update app.customer_numbers set client_number = ${body.client_number}
        where customer_id = ${state.customer_id}::uuid returning customer_id::text as customer_id`),
    );
    if (changed.length === 0) throw new DomainError('FORBIDDEN'); // the row policy hid it: not allowed
  } catch (err) {
    throwIfClientNumberTaken(err);
    throw err;
  }
  await tx.execute(sql`update app.member_records set updated_at = now() where id = ${memberId}::uuid`);
  await audit(tx, actor, who, {
    memberId,
    action: 'member.client_number',
    before: { client_number: state.client_number },
    after: { client_number: body.client_number },
    reason: body.reason,
    operationId,
  });
  return loadMemberView(tx, actor, memberId, today);
}
