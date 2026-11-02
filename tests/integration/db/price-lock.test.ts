import { describe, expect, it } from 'vitest';
import { asApi, owner, type ApiContext } from './support/db.js';
import { seedBranch, seedBranchIn, seedStaffActor, type Actor, type Branch } from './support/fixtures.js';
import type { StaffRole } from '../../../packages/booking-domain/src/roles.js';

/**
 * Plan 31, Task 4: app.lock_price_for_sale takes the price row FOR SHARE for a seller (row locking as app_api would
 * need the chain admin's UPDATE policy) and returns nothing to anyone who may not sell in this branch.
 */

const ctxOf = (b: Branch, actor: Actor): ApiContext => ({ orgId: b.orgId, branchId: b.branchId, actor });
const priceOf = async (b: Branch): Promise<string> =>
  (await owner`select id::text as id from app.package_prices
               where branch_id = ${b.branchId} and kind = 'personal' and size = 12 and level = 2 and retired_at is null`)[0]![
    'id'
  ] as string;

describe('app.lock_price_for_sale', () => {
  it('returns the live row to every role that may sell, and nothing to the others', async () => {
    const b = await seedBranch();
    const id = await priceOf(b);
    for (const role of ['consultant', 'manager', 'vice_manager', 'chain_admin'] as StaffRole[]) {
      const actor = await seedStaffActor(b, role, { write: true });
      const rows = await asApi(ctxOf(b, actor), (tx) => tx`select id::text as id, price_minor::int as p from app.lock_price_for_sale(${id}::uuid)`);
      expect([role, rows.length, rows[0]?.['p']]).toEqual([role, 1, 210000]);
    }
    for (const role of ['trainer', 'receptionist'] as StaffRole[]) {
      const actor = await seedStaffActor(b, role, { write: true });
      const rows = await asApi(ctxOf(b, actor), (tx) => tx`select id from app.lock_price_for_sale(${id}::uuid)`);
      expect([role, rows.length]).toEqual([role, 0]);
    }
  });

  it('a seller of another branch or organization gets nothing; a retired row still comes back, marked retired', async () => {
    const b = await seedBranch();
    const id = await priceOf(b);
    const sameOrg = await seedBranchIn(b.orgId);
    const sellerElsewhere = await seedStaffActor(sameOrg, 'consultant', { write: true });
    expect(await asApi(ctxOf(sameOrg, sellerElsewhere), (tx) => tx`select id from app.lock_price_for_sale(${id}::uuid)`)).toHaveLength(0);
    const otherOrg = await seedBranch();
    const sellerOtherOrg = await seedStaffActor(otherOrg, 'consultant', { write: true });
    expect(await asApi(ctxOf(otherOrg, sellerOtherOrg), (tx) => tx`select id from app.lock_price_for_sale(${id}::uuid)`)).toHaveLength(0);

    await owner`update app.package_prices set retired_at = now() where id = ${id}::uuid`;
    const seller = await seedStaffActor(b, 'consultant', { write: true });
    const rows = await asApi(ctxOf(b, seller), (tx) => tx`select retired_at is not null as retired from app.lock_price_for_sale(${id}::uuid)`);
    expect(rows).toEqual([{ retired: true }]);
  });

  it('is SECURITY DEFINER with an empty search_path, executable by app_api and not by PUBLIC', async () => {
    const [r] = await owner`
      select p.prosecdef as definer, p.proconfig as config,
             has_function_privilege('app_api', p.oid, 'execute') as api,
             has_function_privilege('public', p.oid, 'execute') as pub
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'app' and p.proname = 'lock_price_for_sale'`;
    expect(r).toMatchObject({ definer: true, api: true, pub: false });
    expect(r!['config']).toContain('search_path=""');
  });
});
