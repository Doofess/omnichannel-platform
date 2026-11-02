import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import type { Temporal } from 'temporal-polyfill';
import type { Tx } from '../db/client.js';

// Package sales (plan 31, Task 4; D294, D295). A sale is an immutable record of what was sold, at what price, on which
// Jerusalem date and by whom; the workout_packages it credits point back to it through sale_id. The row is written
// first in the transaction, and its packages follow with sale_id set on INSERT (the deferred check_sale_packages
// trigger validates the pair at commit). The database also binds the sale to its price entry (foreign key plus the
// check_sale_price trigger), so a retired or changed entry cannot be sold at a stale price.

export type SaleSource = 'sale' | 'import' | 'free_workout';

export interface SaleInput {
  org: string;
  branch: string;
  source: SaleSource;
  kind: 'personal' | 'couples';
  size: number;
  /** Null only for a free workout (no list entry, no level). */
  level: number | null;
  /** Integer agorot copied from the list entry at the moment of the sale; 0 for a free workout. */
  priceMinor: number;
  priceId: string | null;
  /** The Asia/Jerusalem local date of the sale; monthly totals group by it. */
  soldOn: Temporal.PlainDate;
  memberId: string;
  /** The live couple of a couples sale, null for a personal one. */
  coupleId: string | null;
  /** The seller or giver; the row policy requires it to be the acting staff member. */
  staffId: string;
  /** Required for a free workout. */
  reason: string | null;
}

/** Inserts one `package_sales` row and returns its id. Exported for the free workouts of Task 5 and plan 33. */
export async function insertSale(tx: Tx, s: SaleInput): Promise<string> {
  const id = randomUUID();
  await tx.execute(sql`
    insert into app.package_sales
      (id, organization_id, branch_id, source, kind, size, level, price_minor, price_id, sold_on, member_id, couple_id,
       sold_by_staff_id, reason)
    values (${id}::uuid, ${s.org}::uuid, ${s.branch}::uuid, ${s.source}, ${s.kind}, ${s.size}, ${s.level},
            ${s.priceMinor}, ${s.priceId}::uuid, ${s.soldOn.toString()}::date, ${s.memberId}::uuid, ${s.coupleId}::uuid,
            ${s.staffId}::uuid, ${s.reason})`);
  return id;
}
