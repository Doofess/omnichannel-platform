import { randomBytes, randomUUID } from 'node:crypto';
import type postgres from 'postgres';
import { describe, expect, it } from 'vitest';
import { asApi, expectRule, expectSqlState, owner, type ApiContext } from './support/db.js';
import {
  assignTrainer,
  linkCouple,
  operatorActor,
  seedBranch,
  seedBranchIn,
  seedImportBatch,
  seedImportRow,
  seedManager,
  seedMember,
  seedOperation,
  seedPackage,
  seedProvider,
  seedStaff,
  seedStaffActor,
  type Actor,
  type Branch,
} from './support/fixtures.js';
import type { StaffRole } from '../../../packages/booking-domain/src/roles.js';

/**
 * Plan 31, Task 3 (D294-D295): an immutable record of every package that was sold, imported or given free, linked to
 * the workout package rows it credits. Row checks per source, no update or delete for anyone, a deferred check that a
 * sale has exactly the packages it describes, and branch-scoped policies.
 */

const ctxOf = (b: Branch, actor: Actor): ApiContext => ({ orgId: b.orgId, branchId: b.branchId, actor });

type PkgSpec = {
  memberId: string;
  count: number;
  expiresOn?: string | null;
  kind?: 'personal' | 'couples';
  purchaseId?: string | null;
};

type SaleSpec = {
  source?: 'sale' | 'import' | 'free_workout';
  kind?: 'personal' | 'couples';
  size?: number;
  level?: number | null;
  priceMinor?: number;
  priceId?: string | null;
  memberId: string;
  coupleId?: string | null;
  soldBy?: string | null;
  reason?: string | null;
  importRowId?: string | null;
};

/** Two members who share a current trainer (the couple link requires it) and are linked as a couple. */
async function seedCouple(b: Branch) {
  const A = await seedMember(b);
  const B = await seedMember(b);
  const trainer = await seedProvider(b, 'trainer');
  await assignTrainer(b, A.memberId, trainer.staffId);
  await assignTrainer(b, B.memberId, trainer.staffId);
  const c = await linkCouple(b, A.memberId, B.memberId);
  return { A, B, c };
}

/** Defaults make a valid `sale` of a personal 12-pack at level 2. */
async function priceIdOf(b: Branch, kind = 'personal', size = 12, level = 2): Promise<string> {
  const rows = await owner`select id from app.package_prices
    where branch_id = ${b.branchId} and kind = ${kind} and size = ${size} and level = ${level} and retired_at is null`;
  return rows[0]!['id'] as string;
}


async function insertSaleRow(q: postgres.Sql, b: Branch, s: SaleSpec, id = randomUUID()): Promise<string> {
  const source = s.source ?? 'sale';
  const kind = s.kind ?? 'personal';
  const size = s.size ?? (source === 'free_workout' ? 1 : 12);
  const level = s.level === undefined ? (source === 'free_workout' ? null : 2) : s.level;
  const price = s.priceMinor ?? (source === 'free_workout' ? 0 : 210000);
  const priceId =
    s.priceId === undefined ? (source === 'sale' ? await priceIdOf(b, kind, size, level ?? 1) : null) : s.priceId;
  const soldBy = s.soldBy === undefined ? (source === 'import' ? null : await seedStaff(b.orgId)) : s.soldBy;
  const reason = s.reason === undefined ? (source === 'free_workout' ? 'goodwill' : null) : s.reason;
  await q`
    insert into app.package_sales
      (id, organization_id, branch_id, source, kind, size, level, price_minor, price_id, sold_on, member_id,
       couple_id, sold_by_staff_id, reason, import_row_id)
    values (${id}, ${b.orgId}, ${b.branchId}, ${source}, ${kind}, ${size}, ${level}, ${price}, ${priceId},
            '2026-11-02', ${s.memberId}, ${s.coupleId ?? null}, ${soldBy}, ${reason}, ${s.importRowId ?? null})`;
  return id;
}

/** A sale row plus its packages and their opening ledger entries, in one transaction (all deferred checks at COMMIT). */
async function sell(b: Branch, s: SaleSpec, pkgs: PkgSpec[]): Promise<string> {
  const staffId = await seedStaff(b.orgId);
  const operationId = await seedOperation(b);
  return owner.begin(async (tx) => {
    const saleId = await insertSaleRow(tx as unknown as postgres.Sql, b, s);
    for (const p of pkgs) {
      const pid = randomUUID();
      const kind = p.kind ?? 'personal';
      await tx`
        insert into app.workout_packages
          (id, organization_id, branch_id, member_id, count, used, expires_on, source, entered_by_staff_id, kind,
           couple_purchase_id, sale_id)
        values (${pid}, ${b.orgId}, ${b.branchId}, ${p.memberId}, ${p.count}, 0, ${p.expiresOn ?? null},
                'consultant_entry', ${staffId}, ${kind}, ${p.purchaseId ?? null}, ${saleId})`;
      await tx`
        insert into app.credit_ledger
          (organization_id, branch_id, member_id, package_id, entry_kind, delta, reason, actor_staff_id, actor_role,
           operation_id)
        values (${b.orgId}, ${b.branchId}, ${p.memberId}, ${pid}, 'opening', ${p.count}, 'opening balance',
                ${staffId}, 'consultant', ${operationId})`;
    }
    return saleId;
  }) as Promise<string>;
}

const ROLLBACK = 'rollback-sentinel';

/** Runs the insert under the actor and rolls back: resolves when policy lets the row in, rejects with 42501 when not. */
async function tryInsert(ctx: ApiContext, b: Branch, s: SaleSpec): Promise<'allowed'> {
  const soldBy = s.soldBy === undefined && s.source !== 'import' ? (ctx.actor.staffId ?? null) : (s.soldBy ?? null);
  const spec = { ...s, soldBy };
  const priced: SaleSpec =
    spec.source === 'sale' || spec.source === undefined
      ? { ...spec, priceId: spec.priceId ?? (await priceIdOf(b)) }
      : spec;
  try {
    await asApi(ctx, async (tx) => {
      await insertSaleRow(tx as unknown as postgres.Sql, b, priced);
      throw new Error(ROLLBACK);
    });
  } catch (e) {
    if ((e as Error).message === ROLLBACK) return 'allowed';
    throw e;
  }
  throw new Error('unreachable');
}

const forStaff = async (b: Branch, role: StaffRole) => seedStaffActor(b, role, { write: true });

/** A trainer actor that is also an enabled provider (a trainer assignment needs the provider profile). */
async function trainerActor(b: Branch) {
  const actor = await seedStaffActor(b, 'trainer', { write: true });
  await owner`
    insert into app.provider_profiles (organization_id, branch_id, staff_id, provider_kind, enabled, whatsapp_opt_in)
    values (${b.orgId}, ${b.branchId}, ${actor.staffId!}, 'trainer', true, false)`;
  return actor;
}

describe('package_sales: row checks per source', () => {
  it('a valid sale, free workout and import each commit with their one package', async () => {
    const b = await seedBranch();
    const m = await seedMember(b);
    await sell(b, { memberId: m.memberId }, [{ memberId: m.memberId, count: 12 }]);
    await sell(b, { source: 'free_workout', memberId: m.memberId }, [{ memberId: m.memberId, count: 1 }]);
    const batch = await seedImportBatch(b);
    const row = await seedImportRow(b, batch);
    await sell(b, { source: 'import', memberId: m.memberId, importRowId: row, level: 3, size: 24, priceMinor: 400000 }, [
      { memberId: m.memberId, count: 24 },
    ]);
    const n = await owner`select count(*)::int as n from app.package_sales where member_id = ${m.memberId}`;
    expect(n[0]!['n']).toBe(3);
  });

  it('sale: needs price_id, level and sold_by_staff_id, and a positive price', async () => {
    const b = await seedBranch();
    const m = await seedMember(b);
    const base: SaleSpec = { memberId: m.memberId };
    const bad = (s: Partial<SaleSpec>) => expectSqlState(insertSaleRow(owner, b, { ...base, ...s }), '23514', 'package_sales_sale_check');
    await bad({ priceId: null });
    await bad({ level: null, priceId: await priceIdOf(b) });
    await bad({ soldBy: null });
    await expectRule(insertSaleRow(owner, b, { ...base, priceMinor: 0, priceId: await priceIdOf(b) }), 'PRICE_MISMATCH');
  });

  it('free_workout: size 1, no level, price 0, no price_id, a reason and a seller', async () => {
    const b = await seedBranch();
    const m = await seedMember(b);
    const base: SaleSpec = { source: 'free_workout', memberId: m.memberId };
    const bad = (s: Partial<SaleSpec>) =>
      expectSqlState(insertSaleRow(owner, b, { ...base, ...s }), '23514', 'package_sales_free_workout_check');
    await bad({ size: 6 });
    await bad({ level: 1 });
    await bad({ priceMinor: 100 });
    await bad({ priceId: await priceIdOf(b) });
    await bad({ reason: null });
    await bad({ reason: '   ' });
    await bad({ soldBy: null });
  });

  it('import: needs import_row_id and level, and no price_id', async () => {
    const b = await seedBranch();
    const m = await seedMember(b);
    const row = await seedImportRow(b, await seedImportBatch(b));
    const base: SaleSpec = { source: 'import', memberId: m.memberId, importRowId: row, level: 2 };
    const bad = (s: Partial<SaleSpec>) => expectSqlState(insertSaleRow(owner, b, { ...base, ...s }), '23514', 'package_sales_import_check');
    await bad({ importRowId: null });
    await bad({ level: null });
    await bad({ priceId: await priceIdOf(b) });
  });

  it('kind couples needs a couple_id and kind personal must not have one', async () => {
    const b = await seedBranch();
    const { A, B, c } = await seedCouple(b);
    const couplePrice = await priceIdOf(b, 'couples', 12, 1);
    await expectSqlState(
      insertSaleRow(owner, b, { memberId: A.memberId, kind: 'couples', level: 1, priceId: couplePrice, priceMinor: 288000 }),
      '23514',
      'package_sales_couple_check',
    );
    await expectSqlState(
      insertSaleRow(owner, b, { memberId: A.memberId, coupleId: c.coupleId }),
      '23514',
      'package_sales_couple_check',
    );
  });

  it('refuses size 5, level 0 and 10, source and kind outside the lists, and a negative price', async () => {
    const b = await seedBranch();
    const m = await seedMember(b);
    const base: SaleSpec = { memberId: m.memberId, priceId: await priceIdOf(b) };
    await expectSqlState(insertSaleRow(owner, b, { ...base, size: 5 }), '23514', 'package_sales_size_check');
    await expectSqlState(insertSaleRow(owner, b, { ...base, level: 0 }), '23514', 'package_sales_level_check');
    await expectSqlState(insertSaleRow(owner, b, { ...base, level: 10 }), '23514', 'package_sales_level_check');
    await expectSqlState(
      insertSaleRow(owner, b, { ...base, source: 'gift' as 'sale' }),
      '23514',
      'package_sales_source_check',
    );
    await expectSqlState(
      insertSaleRow(owner, b, { ...base, kind: 'counselling' as 'personal' }),
      '23514',
      'package_sales_kind_check',
    );
    const importRow = await seedImportRow(b, await seedImportBatch(b));
    await expectSqlState(
      insertSaleRow(owner, b, { source: 'import', memberId: m.memberId, importRowId: importRow, level: 2, priceMinor: -1 }),
      '23514',
      'package_sales_price_check',
    );
    await expectSqlState(
      insertSaleRow(owner, b, { source: 'import', memberId: m.memberId, importRowId: importRow, level: 2, priceMinor: 100000001 }),
      '23514',
      'package_sales_price_check',
    );
  });

  it('the member, the price, the couple and the import row must exist in the same branch', async () => {
    const b = await seedBranch();
    const b2 = await seedBranchIn(b.orgId);
    const m = await seedMember(b);
    const foreign = await seedMember(b2);
    await expectSqlState(
      insertSaleRow(owner, b, { memberId: foreign.memberId }),
      '23503',
      'package_sales_member_fk',
    );
    await expectSqlState(
      insertSaleRow(owner, b, { memberId: m.memberId, priceId: randomUUID() }),
      '23503',
      'package_sales_price_fk',
    );
    const row2 = await seedImportRow(b2, await seedImportBatch(b2));
    await expectSqlState(
      insertSaleRow(owner, b, { source: 'import', memberId: m.memberId, importRowId: row2, level: 1 }),
      '23503',
      'package_sales_import_row_fk',
    );
  });
});

describe('package_sales: immutable', () => {
  it('update and delete are refused for the owner role as well', async () => {
    const b = await seedBranch();
    const m = await seedMember(b);
    const id = await sell(b, { memberId: m.memberId }, [{ memberId: m.memberId, count: 12 }]);
    await expectRule(owner`update app.package_sales set price_minor = 1 where id = ${id}`, 'APPEND_ONLY');
    await expectRule(owner`update app.package_sales set reason = 'x' where id = ${id}`, 'APPEND_ONLY');
    await expectRule(owner`delete from app.package_sales where id = ${id}`, 'APPEND_ONLY');
  });

  it.each(['chain_admin', 'manager', 'vice_manager', 'consultant', 'receptionist', 'trainer'] as StaffRole[])(
    '%s cannot update or delete (no privilege)',
    async (role) => {
      const b = await seedBranch();
      const m = await seedMember(b);
      await sell(b, { memberId: m.memberId }, [{ memberId: m.memberId, count: 12 }]);
      const actor = await forStaff(b, role);
      await expectSqlState(
        asApi(ctxOf(b, actor), (tx) => tx`update app.package_sales set price_minor = 1`),
        '42501',
      );
      await expectSqlState(asApi(ctxOf(b, actor), (tx) => tx`delete from app.package_sales`), '42501');
    },
  );

  it('the operator cannot update or delete either', async () => {
    const b = await seedBranch();
    const m = await seedMember(b);
    await sell(b, { memberId: m.memberId }, [{ memberId: m.memberId, count: 12 }]);
    const ctx = ctxOf(b, operatorActor());
    await expectSqlState(asApi(ctx, (tx) => tx`update app.package_sales set price_minor = 1`), '42501');
    await expectSqlState(asApi(ctx, (tx) => tx`delete from app.package_sales`), '42501');
  });
});

describe('package_sales: a sale has exactly the packages it describes (deferred)', () => {
  it('a personal sale with no package fails at commit', async () => {
    const b = await seedBranch();
    const m = await seedMember(b);
    await expectRule(sell(b, { memberId: m.memberId }, []), 'INVALID_REQUEST');
  });

  it('a personal sale with two packages fails at commit', async () => {
    const b = await seedBranch();
    const m = await seedMember(b);
    await expectRule(
      sell(b, { memberId: m.memberId }, [
        { memberId: m.memberId, count: 12 },
        { memberId: m.memberId, count: 12 },
      ]),
      'INVALID_REQUEST',
    );
  });

  it('a personal package of another member, or of another count, fails', async () => {
    const b = await seedBranch();
    const m = await seedMember(b);
    const other = await seedMember(b);
    await expectRule(sell(b, { memberId: m.memberId }, [{ memberId: other.memberId, count: 12 }]), 'INVALID_REQUEST');
    await expectRule(sell(b, { memberId: m.memberId }, [{ memberId: m.memberId, count: 11 }]), 'INVALID_REQUEST');
  });

  it('a package of kind couples cannot back a personal sale', async () => {
    const b = await seedBranch();
    const m = await seedMember(b);
    await expectRule(
      sell(b, { memberId: m.memberId }, [{ memberId: m.memberId, count: 12, kind: 'couples', purchaseId: randomUUID() }]),
      'INVALID_REQUEST',
    );
  });

  it('a sale whose package is added after the sale row, in the same transaction, passes', async () => {
    const b = await seedBranch();
    const m = await seedMember(b);
    // sell() already inserts the sale row first; this also covers the free workout and import sources
    const id = await sell(b, { source: 'free_workout', memberId: m.memberId }, [{ memberId: m.memberId, count: 1 }]);
    const linked = await owner`select count(*)::int as n from app.workout_packages where sale_id = ${id}`;
    expect(linked[0]!['n']).toBe(1);
  });

  it('a couples sale: the two partners, equal count, one purchase, equal expiry', async () => {
    const b = await seedBranch();
    const { A, B, c } = await seedCouple(b);
    const spec: SaleSpec = {
      kind: 'couples',
      level: 1,
      priceMinor: 288000,
      priceId: await priceIdOf(b, 'couples', 12, 1),
      memberId: A.memberId,
      coupleId: c.coupleId,
    };
    const pkg = (memberId: string, o: Partial<PkgSpec> = {}): PkgSpec => ({
      memberId,
      count: 12,
      kind: 'couples',
      expiresOn: '2027-06-30',
      ...o,
    });
    // a fresh purchase id per attempt (a partner holds one package per purchase)
    const pair = (second: string, o: Partial<PkgSpec> = {}, firstO: Partial<PkgSpec> = {}): PkgSpec[] => {
      const purchaseId = randomUUID();
      return [pkg(A.memberId, { purchaseId, ...firstO }), pkg(second, { purchaseId, ...o })];
    };
    await sell(b, spec, pair(B.memberId));
    // one package only
    await expectRule(sell(b, spec, pair(B.memberId).slice(0, 1)), 'INVALID_REQUEST');
    // differing count
    await expectRule(sell(b, spec, pair(B.memberId, { count: 11 })), 'INVALID_REQUEST');
    // differing expiry
    await expectRule(sell(b, spec, pair(B.memberId, { expiresOn: '2027-07-01' })), 'INVALID_REQUEST');
    // different purchase ids
    await expectRule(sell(b, spec, pair(B.memberId, { purchaseId: randomUUID() })), 'INVALID_REQUEST');
    // a partner pair that is not the couple's
    const C = await seedMember(b);
    await expectRule(sell(b, spec, pair(C.memberId)), 'INVALID_REQUEST');
  });

  it('the package trigger watches sale_id, count, member_id and expires_on only, never used', async () => {
    const [t] = await owner`select pg_get_triggerdef(oid) as def from pg_trigger
                            where tgname = 'workout_packages_sale_update_trigger'`;
    const def = t!['def'] as string;
    expect(def).toMatch(/UPDATE OF sale_id, count, member_id, expires_on ON app\.workout_packages/);
    expect(def).not.toMatch(/used/);
  });

  it('moving a package to another sale fails; a package without sale_id is never checked', async () => {
    const b = await seedBranch();
    const m = await seedMember(b);
    const other = await seedMember(b);
    const a = await sell(b, { memberId: m.memberId }, [{ memberId: m.memberId, count: 12 }]);
    const c = await sell(b, { memberId: other.memberId }, [{ memberId: other.memberId, count: 12 }]);
    await expectRule(
      owner`update app.workout_packages set sale_id = ${c} where sale_id = ${a}`,
      'INVALID_REQUEST',
    );
    const [still] = await owner`select count(*)::int as n from app.workout_packages where sale_id = ${a}`;
    expect(still!['n']).toBe(1);
    // a plain consultant-entered package (no sale) commits without a sale
    await seedPackage(b, m.memberId, { count: 7 });
  });
});

describe('package_sales: who inserts and reads (RLS)', () => {
  it('a trainer cannot insert; a consultant inserts sale but not free_workout; a vice manager inserts both', async () => {
    const b = await seedBranch();
    const m = await seedMember(b);
    const trainer = await forStaff(b, 'trainer');
    const consultant = await forStaff(b, 'consultant');
    const vice = await forStaff(b, 'vice_manager');
    const sale: SaleSpec = { source: 'sale', memberId: m.memberId };
    const free: SaleSpec = { source: 'free_workout', memberId: m.memberId };
    await expectSqlState(tryInsert(ctxOf(b, trainer), b, sale), '42501');
    await expectSqlState(tryInsert(ctxOf(b, trainer), b, free), '42501');
    expect(await tryInsert(ctxOf(b, consultant), b, sale)).toBe('allowed');
    await expectSqlState(tryInsert(ctxOf(b, consultant), b, free), '42501');
    expect(await tryInsert(ctxOf(b, vice), b, sale)).toBe('allowed');
    expect(await tryInsert(ctxOf(b, vice), b, free)).toBe('allowed');
  });

  it('a receptionist cannot insert; a manager inserts a sale', async () => {
    const b = await seedBranch();
    const m = await seedMember(b);
    const rec = await forStaff(b, 'receptionist');
    const mgr = await forStaff(b, 'manager');
    await expectSqlState(tryInsert(ctxOf(b, rec), b, { memberId: m.memberId }), '42501');
    expect(await tryInsert(ctxOf(b, mgr), b, { memberId: m.memberId })).toBe('allowed');
  });

  it('a staff insert must carry the actor’s own sold_by_staff_id', async () => {
    const b = await seedBranch();
    const m = await seedMember(b);
    const consultant = await forStaff(b, 'consultant');
    const someoneElse = await seedStaff(b.orgId);
    await expectSqlState(
      tryInsert(ctxOf(b, consultant), b, { memberId: m.memberId, soldBy: someoneElse }),
      '42501',
    );
  });

  it('the operator inserts source import only', async () => {
    const b = await seedBranch();
    const m = await seedMember(b);
    const batchId = await seedImportBatch(b);
    const row = await seedImportRow(b, batchId);
    const approver = await seedManager(b);
    const digest = randomBytes(32);
    await owner`
      update app.import_batches
      set state = 'validated', row_count = 1, valid_count = 1, error_count = 0, validated_digest = ${digest},
          approved_by_staff_id = ${approver}, approved_at = now(), approved_digest = ${digest}
      where id = ${batchId}`;
    const ctx = ctxOf(b, operatorActor());
    // Migration B: the import arm needs the approved batch named in the transaction, not just the operator.
    const insertImport = async (named: boolean): Promise<'allowed'> => {
      try {
        await asApi(ctx, async (tx) => {
          if (named) await tx`select set_config('app.import_batch_id', ${batchId}, true)`;
          await insertSaleRow(tx as unknown as postgres.Sql, b, {
            source: 'import',
            memberId: m.memberId,
            importRowId: row,
            level: 2,
          });
          throw new Error(ROLLBACK);
        });
      } catch (e) {
        if ((e as Error).message === ROLLBACK) return 'allowed';
        throw e;
      }
      throw new Error('unreachable');
    };
    expect(await insertImport(true)).toBe('allowed');
    await expectSqlState(insertImport(false), '42501');
    await expectSqlState(tryInsert(ctx, b, { memberId: m.memberId, soldBy: await seedStaff(b.orgId) }), '42501');
  });

  it('a staff actor cannot insert source import', async () => {
    const b = await seedBranch();
    const m = await seedMember(b);
    const row = await seedImportRow(b, await seedImportBatch(b));
    const vice = await forStaff(b, 'vice_manager');
    await expectSqlState(
      tryInsert(ctxOf(b, vice), b, { source: 'import', memberId: m.memberId, importRowId: row, level: 2 }),
      '42501',
    );
  });

  it.each(['consultant', 'receptionist', 'manager', 'vice_manager'] as StaffRole[])(
    '%s sees every sale of the branch',
    async (role) => {
      const b = await seedBranch();
      const m = await seedMember(b);
      const m2 = await seedMember(b);
      await sell(b, { memberId: m.memberId }, [{ memberId: m.memberId, count: 12 }]);
      await sell(b, { memberId: m2.memberId }, [{ memberId: m2.memberId, count: 12 }]);
      const actor = await forStaff(b, role);
      expect(await asApi(ctxOf(b, actor), (tx) => tx`select id from app.package_sales`)).toHaveLength(2);
    },
  );

  it('a trainer sees a trainee sale and not a non-trainee sale', async () => {
    const b = await seedBranch();
    const trainee = await seedMember(b);
    const stranger = await seedMember(b);
    const trainer = await trainerActor(b);
    await assignTrainer(b, trainee.memberId, trainer.staffId!);
    const mine = await sell(b, { memberId: trainee.memberId }, [{ memberId: trainee.memberId, count: 12 }]);
    await sell(b, { memberId: stranger.memberId }, [{ memberId: stranger.memberId, count: 12 }]);
    const rows = await asApi(ctxOf(b, trainer), (tx) => tx`select id from app.package_sales`);
    expect(rows.map((r) => r['id'])).toEqual([mine]);
  });

  it.each(['first', 'second'] as const)(
    'a couples sale is visible to the trainer of the %s partner only, and to no other trainer',
    async (which) => {
      const b = await seedBranch();
      const A = await seedMember(b);
      const B = await seedMember(b);
      const trainer = await trainerActor(b);
      await assignTrainer(b, A.memberId, trainer.staffId!);
      await assignTrainer(b, B.memberId, trainer.staffId!);
      const c = await linkCouple(b, A.memberId, B.memberId);
      const outsider = await trainerActor(b);
      const purchaseId = randomUUID();
      // the sale row stores member A whichever partner stays with the trainer
      const saleId = await sell(
        b,
        {
          kind: 'couples',
          level: 1,
          priceMinor: 288000,
          priceId: await priceIdOf(b, 'couples', 12, 1),
          memberId: A.memberId,
          coupleId: c.coupleId,
        },
        [A, B].map((m) => ({
          memberId: m.memberId,
          count: 12,
          kind: 'couples' as const,
          purchaseId,
          expiresOn: '2027-06-30',
        })),
      );
      // a later unlink (a soft update, the sale keeps its couple) lets one partner leave the trainer
      await owner.begin(async (tx) => {
        await tx`
          update app.couples set unlinked_at = now(), unlinked_by_staff_id = ${await seedStaff(b.orgId)},
                 unlink_reason = 'ended'
          where id = ${c.coupleId}`;
        await tx`update app.member_records set couple_id = null where id in (${A.memberId}, ${B.memberId})`;
      });
      const dropped = which === 'first' ? B : A;
      await owner`update app.trainer_assignments set valid_until = now() - interval '1 hour'
                  where member_id = ${dropped.memberId}`;
      const rows = await asApi(ctxOf(b, trainer), (tx) => tx`select id from app.package_sales`);
      expect(rows.map((r) => r['id'])).toEqual([saleId]);
      expect(await asApi(ctxOf(b, outsider), (tx) => tx`select id from app.package_sales`)).toHaveLength(0);
    },
  );
});

describe('package_sales: branch and organization scope', () => {
  it('a consultant of a second branch (same organization) sees none and cannot insert here', async () => {
    const b = await seedBranch();
    const b2 = await seedBranchIn(b.orgId);
    const m = await seedMember(b);
    await sell(b, { memberId: m.memberId }, [{ memberId: m.memberId, count: 12 }]);
    const c2 = await forStaff(b2, 'vice_manager');
    // acting in the first branch's context without a grant there
    expect(await asApi(ctxOf(b, c2), (tx) => tx`select id from app.package_sales`)).toHaveLength(0);
    await expectSqlState(tryInsert(ctxOf(b, c2), b, { memberId: m.memberId }), '42501');
    // in its own context the first branch's row is invisible too
    expect(await asApi(ctxOf(b2, c2), (tx) => tx`select id from app.package_sales`)).toHaveLength(0);
    // and a row of the first branch cannot be written from the second's context
    await expectSqlState(tryInsert(ctxOf(b2, c2), b, { memberId: m.memberId }), '42501');
  });

  it('an actor of another organization sees none and cannot insert', async () => {
    const b = await seedBranch();
    const foreign = await seedBranch();
    const m = await seedMember(b);
    await sell(b, { memberId: m.memberId }, [{ memberId: m.memberId, count: 12 }]);
    const f = await forStaff(foreign, 'vice_manager');
    expect(await asApi(ctxOf(b, f), (tx) => tx`select id from app.package_sales`)).toHaveLength(0);
    await expectSqlState(tryInsert(ctxOf(b, f), b, { memberId: m.memberId }), '42501');
    await expectSqlState(tryInsert(ctxOf(foreign, f), b, { memberId: m.memberId }), '42501');
  });
});

describe('package_sales: a sale is bound to its price list entry', () => {
  it('a price of another branch is refused', async () => {
    const b = await seedBranch();
    const b2 = await seedBranchIn(b.orgId);
    await owner`select app.seed_default_prices(${b2.branchId})`;
    const m = await seedMember(b);
    await expectSqlState(
      insertSaleRow(owner, b, { memberId: m.memberId, priceId: await priceIdOf(b2) }),
      '23503',
      'package_sales_price_fk',
    );
  });

  it('a same-branch price of another kind, size or level is refused', async () => {
    const b = await seedBranch();
    const m = await seedMember(b);
    // the sale is a personal 12-pack at level 2; each price below differs in exactly one of kind, size, level
    // (the default list has couples at level 1 only, so a couples 12-pack at level 2 is added for the kind case)
    const [couples2] = await owner`
      insert into app.package_prices (organization_id, branch_id, kind, size, level, price_minor)
      values (${b.orgId}, ${b.branchId}, 'couples', 12, 2, 210000) returning id`;
    const other = [
      couples2!['id'] as string,
      await priceIdOf(b, 'personal', 24, 2),
      await priceIdOf(b, 'personal', 12, 3),
    ];
    for (const priceId of other) {
      await expectSqlState(insertSaleRow(owner, b, { memberId: m.memberId, priceId }), '23503', 'package_sales_price_fk');
    }
  });

  it('a retired price is refused with PRICE_RETIRED', async () => {
    const b = await seedBranch();
    const m = await seedMember(b);
    const priceId = await priceIdOf(b);
    await owner`update app.package_prices set retired_at = now() where id = ${priceId}`;
    await expectRule(insertSaleRow(owner, b, { memberId: m.memberId, priceId }), 'PRICE_RETIRED');
  });

  it('a price that differs from the list is refused with PRICE_MISMATCH, also after an in-place list edit', async () => {
    const b = await seedBranch();
    const m = await seedMember(b);
    const priceId = await priceIdOf(b);
    await expectRule(insertSaleRow(owner, b, { memberId: m.memberId, priceId, priceMinor: 209999 }), 'PRICE_MISMATCH');
    await owner`update app.package_prices set price_minor = 215000 where id = ${priceId}`;
    await expectRule(insertSaleRow(owner, b, { memberId: m.memberId, priceId }), 'PRICE_MISMATCH');
    await sell(b, { memberId: m.memberId, priceId, priceMinor: 215000 }, [{ memberId: m.memberId, count: 12 }]);
  });

  it('the staff insert path reaches the same refusal (the trigger reads the price past the seller policy)', async () => {
    const b = await seedBranch();
    const m = await seedMember(b);
    const consultant = await forStaff(b, 'consultant');
    await expectRule(tryInsert(ctxOf(b, consultant), b, { memberId: m.memberId, priceMinor: 1 }), 'PRICE_MISMATCH');
  });

  it('a caller who may not sell learns nothing about the price: RLS refuses before any price rule', async () => {
    const b = await seedBranch();
    const m = await seedMember(b);
    const trainer = await forStaff(b, 'trainer');
    await expectSqlState(tryInsert(ctxOf(b, trainer), b, { memberId: m.memberId, priceMinor: 1 }), '42501');
    const priceId = await priceIdOf(b);
    await owner`update app.package_prices set retired_at = now() where id = ${priceId}`;
    await expectSqlState(tryInsert(ctxOf(b, trainer), b, { memberId: m.memberId, priceId }), '42501');
  });

  it('import and free_workout rows are not checked against the list', async () => {
    const b = await seedBranch();
    const m = await seedMember(b);
    const row = await seedImportRow(b, await seedImportBatch(b));
    await sell(b, { source: 'import', memberId: m.memberId, importRowId: row, level: 2, priceMinor: 1 }, [
      { memberId: m.memberId, count: 12 },
    ]);
    await sell(b, { source: 'free_workout', memberId: m.memberId }, [{ memberId: m.memberId, count: 1 }]);
  });

  it('a couple of another branch is refused', async () => {
    const b = await seedBranch();
    const b2 = await seedBranchIn(b.orgId);
    const { c } = await seedCouple(b2);
    const m = await seedMember(b);
    await expectSqlState(
      insertSaleRow(owner, b, {
        memberId: m.memberId,
        kind: 'couples',
        level: 1,
        priceId: await priceIdOf(b, 'couples', 12, 1),
        priceMinor: 288000,
        coupleId: c.coupleId,
      }),
      '23503',
      'package_sales_couple_fk',
    );
  });
});

describe('workout_packages: a sold package keeps its identity', () => {
  async function soldCouple() {
    const b = await seedBranch();
    const { A, B, c } = await seedCouple(b);
    const purchaseId = randomUUID();
    const saleId = await sell(
      b,
      {
        kind: 'couples',
        level: 1,
        priceMinor: 288000,
        priceId: await priceIdOf(b, 'couples', 12, 1),
        memberId: A.memberId,
        coupleId: c.coupleId,
      },
      [A, B].map((m) => ({
        memberId: m.memberId,
        count: 12,
        kind: 'couples' as const,
        purchaseId,
        expiresOn: '2027-06-30',
      })),
    );
    const [pkg] = await owner`select id from app.workout_packages where sale_id = ${saleId} and member_id = ${A.memberId}`;
    return { b, saleId, packageId: pkg!['id'] as string };
  }

  it.each(['manager', 'vice_manager', 'consultant'] as StaffRole[])(
    'a %s cannot change sale_id, kind or couple_purchase_id',
    async (role) => {
      const { b, packageId } = await soldCouple();
      const actor = await forStaff(b, role);
      const run = (f: (tx: postgres.TransactionSql) => PromiseLike<unknown>) =>
        asApi(ctxOf(b, actor), async (tx) => {
          await f(tx);
        });
      await expectRule(run((tx) => tx`update app.workout_packages set sale_id = null where id = ${packageId}`), 'FORBIDDEN');
      await expectRule(
        run((tx) => tx`update app.workout_packages set sale_id = ${randomUUID()} where id = ${packageId}`),
        'FORBIDDEN',
      );
      await expectRule(run((tx) => tx`update app.workout_packages set kind = 'personal' where id = ${packageId}`), 'FORBIDDEN');
      await expectRule(
        run((tx) => tx`update app.workout_packages set couple_purchase_id = ${randomUUID()} where id = ${packageId}`),
        'FORBIDDEN',
      );
    },
  );

  it('a manager moves expires_on on both couples packages together', async () => {
    const { b, saleId } = await soldCouple();
    const manager = await forStaff(b, 'manager');
    await asApi(ctxOf(b, manager), (tx) =>
      tx`update app.workout_packages set expires_on = '2027-09-30' where sale_id = ${saleId}`,
    );
    const rows = await owner`select distinct expires_on::text as e from app.workout_packages where sale_id = ${saleId}`;
    expect(rows.map((r) => r['e'])).toEqual(['2027-09-30']);
  });
});
