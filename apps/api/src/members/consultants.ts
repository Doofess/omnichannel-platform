import { sql } from 'drizzle-orm';
import type { Tx } from '../db/client.js';

// The member's assigned consultant (plan 21, ruling 6). Task 6 adds the assignment writes and reads to this file.

/** The member's current consultant (database clock), if the actor may see the assignment. */
export async function currentConsultant(tx: Tx, memberId: string): Promise<string | null> {
  const rows = await tx.execute<{ consultant: string }>(sql`
    select ca.consultant_staff_id::text as consultant from app.consultant_assignments ca
    where ca.member_id = ${memberId}::uuid and ca.valid_from <= now() and (ca.valid_until is null or ca.valid_until > now())
    order by ca.valid_from desc limit 1`);
  return rows[0]?.consultant ?? null;
}

/** The current consultant with the name to show. The name is empty when the actor cannot read the staff row. */
export async function currentConsultantCard(tx: Tx, memberId: string): Promise<{ staff_id: string; display_name: string } | null> {
  const rows = await tx.execute<{ consultant: string; name: string | null }>(sql`
    select ca.consultant_staff_id::text as consultant,
           (select s.display_name from app.staff_members s where s.id = ca.consultant_staff_id) as name
    from app.consultant_assignments ca
    where ca.member_id = ${memberId}::uuid and ca.valid_from <= now() and (ca.valid_until is null or ca.valid_until > now())
    order by ca.valid_from desc limit 1`);
  const row = rows[0];
  return row === undefined ? null : { staff_id: row.consultant, display_name: row.name ?? '' };
}
