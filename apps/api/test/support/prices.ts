import { owner } from '../../../../tests/integration/db/support/db.js';

/** The live price list entry of a branch for one kind, size and level (the seeded defaults, D294). */
export async function priceIdOf(branchId: string, kind: 'personal' | 'couples', size: number, level: number): Promise<string> {
  const rows = await owner`
    select id::text as id from app.package_prices
    where branch_id = ${branchId} and kind = ${kind} and size = ${size} and level = ${level} and retired_at is null`;
  const id = rows[0]?.['id'] as string | undefined;
  if (id === undefined) throw new Error(`no live ${kind} ${size}x L${level} price in branch ${branchId}`);
  return id;
}

/** Seeds the default list into a branch made with seedBranchIn (seedBranch does it itself). */
export async function seedPricesIn(branchId: string): Promise<void> {
  await owner`select app.seed_default_prices(${branchId}::uuid)`;
}

/** A retired entry (personal 6x L9, which the defaults never use) of the branch. */
export async function retiredPriceIn(orgId: string, branchId: string): Promise<string> {
  const rows = await owner`
    insert into app.package_prices (organization_id, branch_id, kind, size, level, price_minor, retired_at)
    values (${orgId}::uuid, ${branchId}::uuid, 'personal', 6, 9, 99000, now())
    returning id::text as id`;
  return rows[0]!['id'] as string;
}
