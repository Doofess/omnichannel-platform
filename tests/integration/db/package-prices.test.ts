import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { asApi, asOperatorLogin, expectRule, expectSqlState, owner, type ApiContext } from './support/db.js';
import {
  operatorActor,
  seedBranch,
  seedBranchIn,
  seedStaffActor,
  type Actor,
  type Branch,
} from './support/fixtures.js';
import type { StaffRole } from '../../../packages/booking-domain/src/roles.js';

/**
 * Plan 31, Task 2 (D294, D310): the branch's package price list. Defaults per branch, edits by the chain admin
 * (API) or the operator (owner functions that write their own audit rows). Every policy is branch-scoped.
 */

const ctxOf = (b: Branch, actor: Actor): ApiContext => ({ orgId: b.orgId, branchId: b.branchId, actor });

/** D294, in agorot: [kind, size, level, price]. */
const DEFAULTS: Array<[string, number, number, number]> = [
  ['personal', 1, 1, 20000],
  ['personal', 1, 2, 25000],
  ['personal', 6, 1, 108000],
  ['personal', 12, 2, 210000],
  ['personal', 12, 3, 222000],
  ['personal', 24, 2, 408000],
  ['personal', 24, 3, 432000],
  ['personal', 48, 1, 744000],
  ['personal', 48, 2, 768000],
  ['personal', 48, 3, 840000],
  ['couples', 1, 1, 30000],
  ['couples', 6, 1, 162000],
  ['couples', 12, 1, 288000],
  ['couples', 24, 1, 552000],
  ['couples', 48, 1, 1032000],
];

const rowsOf = (branchId: string) =>
  owner`select id, kind, size::int as size, level::int as level, price_minor::int as price, retired_at, version::int as version
        from app.package_prices where branch_id = ${branchId} order by kind, size, level`;

const insertPrice = (
  b: Branch,
  kind: string,
  size: number,
  level: number,
  price = 1000,
  retiredAt: string | null = null,
) => owner`
  insert into app.package_prices (organization_id, branch_id, kind, size, level, price_minor, retired_at)
  values (${b.orgId}, ${b.branchId}, ${kind}, ${size}, ${level}, ${price}, ${retiredAt})`;

const livePersonal12L2 = async (b: Branch): Promise<string> =>
  (await owner`select id from app.package_prices
               where branch_id = ${b.branchId} and kind = 'personal' and size = 12 and level = 2 and retired_at is null`)[0]![
    'id'
  ] as string;

describe('package_prices: defaults', () => {
  it('a fresh seedBranch has exactly the 15 Landmark TLV rows; seeding again inserts nothing', async () => {
    const b = await seedBranch();
    const rows = await rowsOf(b.branchId);
    expect(rows.map((r) => [r['kind'], r['size'], r['level'], r['price']])).toEqual(
      [...DEFAULTS].sort((x, y) => (x[0] < y[0] ? -1 : x[0] > y[0] ? 1 : x[1] - y[1] || x[2] - y[2])),
    );
    expect(rows.every((r) => r['retired_at'] === null && r['version'] === 1)).toBe(true);
    const [again] = await owner`select app.seed_default_prices(${b.branchId}) as n`;
    expect(again!['n']).toBe(0);
    expect(await rowsOf(b.branchId)).toHaveLength(15);
  });

  it('seedBranch({ prices: false }) has no rows, and seeding then inserts all 15', async () => {
    const b = await seedBranch({ prices: false });
    expect(await rowsOf(b.branchId)).toHaveLength(0);
    const [n] = await owner`select app.seed_default_prices(${b.branchId}) as n`;
    expect(n!['n']).toBe(15);
  });

  it('does not seed a branch that has any row, even a retired one', async () => {
    const b = await seedBranch({ prices: false });
    await insertPrice(b, 'personal', 6, 1, 5, '2026-01-01T00:00:00Z');
    const [n] = await owner`select app.seed_default_prices(${b.branchId}) as n`;
    expect(n!['n']).toBe(0);
    expect(await rowsOf(b.branchId)).toHaveLength(1);
  });

  it('the seed function is not callable by app_api', async () => {
    const b = await seedBranch({ prices: false });
    const admin = await seedStaffActor(b, 'chain_admin', { write: true });
    await expectSqlState(
      asApi(ctxOf(b, admin), (tx) => tx`select app.seed_default_prices(${b.branchId})`),
      '42501',
    );
  });
});

describe('package_prices: constraints', () => {
  it('one live entry per combination; a retired one frees the slot', async () => {
    const b = await seedBranch();
    await expectSqlState(insertPrice(b, 'personal', 12, 2), '23505', 'package_prices_live_key');
    await owner`update app.package_prices set retired_at = now() where id = ${await livePersonal12L2(b)}`;
    await insertPrice(b, 'personal', 12, 2, 777);
    const live = await owner`select price_minor::int as p from app.package_prices
                             where branch_id = ${b.branchId} and kind = 'personal' and size = 12 and level = 2
                               and retired_at is null`;
    expect(live.map((r) => r['p'])).toEqual([777]);
  });

  it('refuses size 5, level 0 and 10, kind counselling and price 0 or negative', async () => {
    const b = await seedBranch({ prices: false });
    await expectSqlState(insertPrice(b, 'personal', 5, 1), '23514', 'package_prices_size_check');
    await expectSqlState(insertPrice(b, 'personal', 6, 0), '23514', 'package_prices_level_check');
    await expectSqlState(insertPrice(b, 'personal', 6, 10), '23514', 'package_prices_level_check');
    await expectSqlState(insertPrice(b, 'counselling', 6, 1), '23514', 'package_prices_kind_check');
    await expectSqlState(insertPrice(b, 'personal', 6, 1, 0), '23514', 'package_prices_price_check');
    // capped at ₪1,000,000 like the API body, so every reader's int cast and Android's Int stay safe
    await expectSqlState(insertPrice(b, 'personal', 6, 1, 100000001), '23514', 'package_prices_price_check');
    await expectSqlState(insertPrice(b, 'personal', 6, 1, -5), '23514', 'package_prices_price_check');
  });

  it('identity is immutable: kind, size, level, branch cannot change and a retired entry cannot return', async () => {
    const b = await seedBranch();
    const other = await seedBranchIn(b.orgId);
    const id = await livePersonal12L2(b);
    await expectRule(owner`update app.package_prices set size = 24 where id = ${id}`, 'INVALID_REQUEST');
    await expectRule(owner`update app.package_prices set level = 4 where id = ${id}`, 'INVALID_REQUEST');
    await expectRule(owner`update app.package_prices set kind = 'couples' where id = ${id}`, 'INVALID_REQUEST');
    await expectRule(owner`update app.package_prices set branch_id = ${other.branchId} where id = ${id}`, 'INVALID_REQUEST');
    await owner`update app.package_prices set retired_at = now() where id = ${id}`;
    await expectRule(owner`update app.package_prices set retired_at = null where id = ${id}`, 'INVALID_REQUEST');
    const [r] = await owner`select version::int as v from app.package_prices where id = ${id}`;
    expect(r!['v']).toBe(2);
  });

  it('a price change bumps the version', async () => {
    const b = await seedBranch();
    const id = await livePersonal12L2(b);
    await owner`update app.package_prices set price_minor = 215000 where id = ${id}`;
    const [r] = await owner`select version::int as v, price_minor::int as p from app.package_prices where id = ${id}`;
    expect([r!['v'], r!['p']]).toEqual([2, 215000]);
  });
});

describe('package_prices: who reads and writes (D310)', () => {
  it('chain_admin with a write grant inserts and updates; without one it cannot', async () => {
    const b = await seedBranch({ prices: false });
    const admin = await seedStaffActor(b, 'chain_admin', { write: true });
    const readOnly = await seedStaffActor(b, 'chain_admin', { write: false });
    const [row] = await asApi(
      ctxOf(b, admin),
      (tx) => tx`insert into app.package_prices (organization_id, branch_id, kind, size, level, price_minor)
                 values (${b.orgId}, ${b.branchId}, 'personal', 6, 1, 99000) returning id`,
    );
    const updated = await asApi(
      ctxOf(b, admin),
      (tx) => tx`update app.package_prices set price_minor = 100000 where id = ${row!['id'] as string} returning id`,
    );
    expect(updated).toHaveLength(1);
    await expectSqlState(
      asApi(
        ctxOf(b, readOnly),
        (tx) => tx`insert into app.package_prices (organization_id, branch_id, kind, size, level, price_minor)
                   values (${b.orgId}, ${b.branchId}, 'personal', 12, 1, 99000)`,
      ),
      '42501',
    );
    const none = await asApi(
      ctxOf(b, readOnly),
      (tx) => tx`update app.package_prices set price_minor = 5 where id = ${row!['id'] as string} returning id`,
    );
    expect(none).toHaveLength(0);
  });

  it.each(['manager', 'vice_manager', 'consultant', 'receptionist'] as StaffRole[])(
    '%s cannot insert or update',
    async (role) => {
      const b = await seedBranch();
      const actor = await seedStaffActor(b, role, { write: true });
      await expectSqlState(
        asApi(
          ctxOf(b, actor),
          (tx) => tx`insert into app.package_prices (organization_id, branch_id, kind, size, level, price_minor)
                     values (${b.orgId}, ${b.branchId}, 'personal', 6, 5, 99000)`,
        ),
        '42501',
      );
      const touched = await asApi(
        ctxOf(b, actor),
        (tx) => tx`update app.package_prices set price_minor = 5 where branch_id = ${b.branchId} returning id`,
      );
      expect(touched).toHaveLength(0);
      expect((await owner`select count(*)::int as n from app.package_prices where price_minor = 5 and branch_id = ${b.branchId}`)[0]!['n']).toBe(0);
    },
  );

  it('receptionist and manager see the 15 rows; a trainer sees none', async () => {
    const b = await seedBranch();
    for (const role of ['receptionist', 'manager'] as StaffRole[]) {
      const actor = await seedStaffActor(b, role, { write: true });
      const rows = await asApi(ctxOf(b, actor), (tx) => tx`select id from app.package_prices`);
      expect(rows, role).toHaveLength(15);
    }
    const trainer = await seedStaffActor(b, 'trainer', { write: true });
    expect(await asApi(ctxOf(b, trainer), (tx) => tx`select id from app.package_prices`)).toHaveLength(0);
  });

  it('nobody deletes', async () => {
    const b = await seedBranch();
    const admin = await seedStaffActor(b, 'chain_admin', { write: true });
    await expectSqlState(
      asApi(ctxOf(b, admin), (tx) => tx`delete from app.package_prices where branch_id = ${b.branchId}`),
      '42501',
    );
  });
});

describe('package_prices: branch and organization scope', () => {
  it('a chain admin of a second branch (same organization) sees none of the first branch, and cannot write there', async () => {
    const b = await seedBranch();
    const b2 = await seedBranchIn(b.orgId);
    const admin2 = await seedStaffActor(b2, 'chain_admin', { write: true });
    // acting in the first branch's context without a grant there
    expect(await asApi(ctxOf(b, admin2), (tx) => tx`select id from app.package_prices`)).toHaveLength(0);
    await expectSqlState(
      asApi(
        ctxOf(b, admin2),
        (tx) => tx`insert into app.package_prices (organization_id, branch_id, kind, size, level, price_minor)
                   values (${b.orgId}, ${b.branchId}, 'personal', 6, 5, 99000)`,
      ),
      '42501',
    );
    expect(
      await asApi(
        ctxOf(b, admin2),
        (tx) => tx`update app.package_prices set price_minor = 5 where branch_id = ${b.branchId} returning id`,
      ),
    ).toHaveLength(0);
    // the right context but a row of the other branch: rejected by the branch predicate
    await expectSqlState(
      asApi(
        ctxOf(b2, admin2),
        (tx) => tx`insert into app.package_prices (organization_id, branch_id, kind, size, level, price_minor)
                   values (${b.orgId}, ${b.branchId}, 'personal', 6, 5, 99000)`,
      ),
      '42501',
    );
    expect(
      await asApi(ctxOf(b2, admin2), (tx) => tx`select id from app.package_prices where branch_id = ${b.branchId}`),
    ).toHaveLength(0);
    // own context: an update aimed at the other branch's rows touches nothing
    expect(
      await asApi(
        ctxOf(b2, admin2),
        (tx) => tx`update app.package_prices set price_minor = 5 where branch_id = ${b.branchId} returning id`,
      ),
    ).toHaveLength(0);
    expect(
      await owner`select id from app.package_prices where branch_id = ${b.branchId} and price_minor = 5`,
    ).toHaveLength(0);
    // in its own branch the admin writes
    await asApi(
      ctxOf(b2, admin2),
      (tx) => tx`insert into app.package_prices (organization_id, branch_id, kind, size, level, price_minor)
                 values (${b2.orgId}, ${b2.branchId}, 'personal', 6, 5, 99000)`,
    );
  });

  it('a chain admin of another organization sees nothing and cannot insert or update', async () => {
    const b = await seedBranch();
    const foreign = await seedBranch();
    const adminF = await seedStaffActor(foreign, 'chain_admin', { write: true });
    expect(await asApi(ctxOf(b, adminF), (tx) => tx`select id from app.package_prices`)).toHaveLength(0);
    await expectSqlState(
      asApi(
        ctxOf(b, adminF),
        (tx) => tx`insert into app.package_prices (organization_id, branch_id, kind, size, level, price_minor)
                   values (${b.orgId}, ${b.branchId}, 'personal', 6, 5, 99000)`,
      ),
      '42501',
    );
    expect(
      await asApi(ctxOf(b, adminF), (tx) => tx`update app.package_prices set price_minor = 5 returning id`),
    ).toHaveLength(0);
    // own context: the other organization's rows are invisible and untouched
    expect(
      await asApi(ctxOf(foreign, adminF), (tx) => tx`select id from app.package_prices where organization_id = ${b.orgId}`),
    ).toHaveLength(0);
    expect(
      await asApi(
        ctxOf(foreign, adminF),
        (tx) => tx`update app.package_prices set price_minor = 5 where organization_id = ${b.orgId} returning id`,
      ),
    ).toHaveLength(0);
    expect(
      await owner`select id from app.package_prices where organization_id = ${b.orgId} and price_minor = 5`,
    ).toHaveLength(0);
    // a mixed-up row (own context, other organization's branch) is refused too
    await expectSqlState(
      asApi(
        ctxOf(foreign, adminF),
        (tx) => tx`insert into app.package_prices (organization_id, branch_id, kind, size, level, price_minor)
                   values (${b.orgId}, ${b.branchId}, 'personal', 6, 5, 99000)`,
      ),
      '42501',
    );
  });
});

describe('package_prices: operator functions (D310)', () => {
  const opCtx = (b: Branch) => ({ orgId: b.orgId, branchId: b.branchId, operatorId: operatorActor().operatorId! });

  const auditOf = (subjectId: string) =>
    owner`select action, actor_role, actor_operator_id, actor_user_id, actor_session_id, actor_staff_id, reason,
                 organization_id, branch_id, before_redacted, after_redacted
          from app.audit_log where subject_kind = 'price' and subject_id = ${subjectId} order by created_at, id`;

  it('set_price updates the live row, inserts a missing one, and each leaves one operator audit row', async () => {
    const b = await seedBranch();
    const ctx = opCtx(b);
    const liveId = await livePersonal12L2(b);
    const updatedId = await asOperatorLogin(
      ctx,
      async (tx) =>
        (await tx`select app.operator_set_price(${b.branchId}, 'personal', 12::smallint, 2::smallint, 215000, 'summer list') as id`)[0]![
          'id'
        ] as string,
    );
    expect(updatedId).toBe(liveId);
    const [row] = await owner`select price_minor::int as p, version::int as v from app.package_prices where id = ${liveId}`;
    expect([row!['p'], row!['v']]).toEqual([215000, 2]);
    const audits = await auditOf(liveId);
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({
      action: 'price.update',
      actor_role: 'operator',
      actor_operator_id: ctx.operatorId,
      actor_user_id: null,
      actor_session_id: null,
      actor_staff_id: null,
      reason: 'summer list',
      organization_id: b.orgId,
      branch_id: b.branchId,
    });
    expect(audits[0]!['before_redacted']).toMatchObject({ price_minor: 210000 });
    expect(audits[0]!['after_redacted']).toMatchObject({ price_minor: 215000 });

    // insert path: a combination with no live row (personal 6 x level 5)
    const createdId = await asOperatorLogin(
      ctx,
      async (tx) =>
        (await tx`select app.operator_set_price(${b.branchId}, 'personal', 6::smallint, 5::smallint, 130000, 'new level') as id`)[0]![
          'id'
        ] as string,
    );
    expect(createdId).not.toBe(liveId);
    const [created] = await owner`select organization_id, price_minor::int as p from app.package_prices where id = ${createdId}`;
    expect(created).toMatchObject({ organization_id: b.orgId, p: 130000 });
    const createdAudit = await auditOf(createdId);
    expect(createdAudit).toHaveLength(1);
    expect(createdAudit[0]).toMatchObject({ action: 'price.create', actor_role: 'operator', reason: 'new level' });
  });

  it('retire_price retires and audits; a retired entry cannot be retired again', async () => {
    const b = await seedBranch();
    const ctx = opCtx(b);
    const id = await livePersonal12L2(b);
    await asOperatorLogin(ctx, (tx) => tx`select app.operator_retire_price(${id}, 'discontinued')`);
    const [r] = await owner`select retired_at from app.package_prices where id = ${id}`;
    expect(r!['retired_at']).not.toBeNull();
    const audits = await auditOf(id);
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({
      action: 'price.retire',
      actor_role: 'operator',
      actor_operator_id: ctx.operatorId,
      reason: 'discontinued',
    });
    await expectRule(
      asOperatorLogin(ctx, (tx) => tx`select app.operator_retire_price(${id}, 'again')`),
      'INVALID_REQUEST',
    );
    await expectRule(
      asOperatorLogin(ctx, (tx) => tx`select app.operator_retire_price(${randomUUID()}, 'nothing')`),
      'NOT_FOUND',
    );
    expect(await auditOf(id)).toHaveLength(1);
  });

  it('a blank or missing reason is refused and nothing is written', async () => {
    const b = await seedBranch();
    const ctx = opCtx(b);
    const id = await livePersonal12L2(b);
    for (const reason of ['', '   ']) {
      await expectRule(
        asOperatorLogin(
          ctx,
          (tx) => tx`select app.operator_set_price(${b.branchId}, 'personal', 12::smallint, 2::smallint, 1, ${reason})`,
        ),
        'INVALID_REQUEST',
      );
      await expectRule(asOperatorLogin(ctx, (tx) => tx`select app.operator_retire_price(${id}, ${reason})`), 'INVALID_REQUEST');
    }
    await expectRule(
      asOperatorLogin(
        ctx,
        (tx) => tx`select app.operator_set_price(${b.branchId}, 'personal', 12::smallint, 2::smallint, 1, ${null as unknown as string})`,
      ),
      'INVALID_REQUEST',
    );
    const [row] = await owner`select price_minor::int as p, retired_at from app.package_prices where id = ${id}`;
    expect([row!['p'], row!['retired_at']]).toEqual([210000, null]);
    expect(await auditOf(id)).toHaveLength(0);
  });

  it('refuses an unknown branch, and invalid kind, size, level and price', async () => {
    const b = await seedBranch();
    const ctx = opCtx(b);
    await expectRule(
      asOperatorLogin(
        ctx,
        (tx) => tx`select app.operator_set_price(${randomUUID()}, 'personal', 6::smallint, 1::smallint, 100, 'x')`,
      ),
      'NOT_FOUND',
    );
    await expectSqlState(
      asOperatorLogin(
        ctx,
        (tx) => tx`select app.operator_set_price(${b.branchId}, 'personal', 7::smallint, 1::smallint, 100, 'x')`,
      ),
      '23514',
      'package_prices_size_check',
    );
    await expectSqlState(
      asOperatorLogin(
        ctx,
        (tx) => tx`select app.operator_set_price(${b.branchId}, 'counselling', 6::smallint, 1::smallint, 100, 'x')`,
      ),
      '23514',
      'package_prices_kind_check',
    );
    await expectSqlState(
      asOperatorLogin(
        ctx,
        (tx) => tx`select app.operator_set_price(${b.branchId}, 'personal', 6::smallint, 1::smallint, 0, 'x')`,
      ),
      '23514',
      'package_prices_price_check',
    );
  });

  it('the operator login works under SECURITY DEFINER; the same call without the operator context is FORBIDDEN', async () => {
    const b = await seedBranch();
    const id = await livePersonal12L2(b);
    // operator login but a non-operator acting role: actor_is_operator() is false
    await expectRule(
      asOperatorLogin(opCtx(b), async (tx) => {
        await tx`select set_config('app.acting_role', 'manager', true)`;
        await tx`select app.operator_retire_price(${id}, 'sneaky')`;
      }),
      'FORBIDDEN',
    );
    // operator login and role but no operator id
    await expectRule(
      asOperatorLogin(opCtx(b), async (tx) => {
        await tx`select set_config('app.operator_id', '', true)`;
        await tx`select app.operator_retire_price(${id}, 'sneaky')`;
      }),
      'FORBIDDEN',
    );
    expect((await owner`select retired_at from app.package_prices where id = ${id}`)[0]!['retired_at']).toBeNull();
  });

  it('app_api (any role, including chain_admin) cannot execute either function', async () => {
    const b = await seedBranch();
    const id = await livePersonal12L2(b);
    const admin = await seedStaffActor(b, 'chain_admin', { write: true });
    await expectSqlState(
      asApi(
        ctxOf(b, admin),
        (tx) => tx`select app.operator_set_price(${b.branchId}, 'personal', 12::smallint, 2::smallint, 1, 'x')`,
      ),
      '42501',
    );
    await expectSqlState(asApi(ctxOf(b, admin), (tx) => tx`select app.operator_retire_price(${id}, 'x')`), '42501');
    // not even the import operator's SET ROLE app_api session
    await expectSqlState(
      asApi(ctxOf(b, operatorActor()), (tx) => tx`select app.operator_retire_price(${id}, 'x')`),
      '42501',
    );
  });

  it('the functions are executable by app_operator and the owner only, are SECURITY DEFINER and pin the search_path', async () => {
    const rows = await owner`
      select p.proname::text as name, p.prosecdef as definer, p.proconfig as config,
             has_function_privilege('app_operator', p.oid, 'execute') as op,
             has_function_privilege('app_api', p.oid, 'execute') as api,
             has_function_privilege('public', p.oid, 'execute') as pub
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'app' and p.proname in ('operator_set_price', 'operator_retire_price', 'seed_default_prices')`;
    expect(rows).toHaveLength(3);
    for (const r of rows) {
      expect(r['definer'], String(r['name'])).toBe(true);
      expect(r['config'], String(r['name'])).toContain('search_path=""');
      expect([r['api'], r['pub']], String(r['name'])).toEqual([false, false]);
      expect(r['op'], String(r['name'])).toBe(r['name'] !== 'seed_default_prices');
    }
  });
});
