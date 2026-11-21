import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { type ApiContext, asApi, expectRule, expectSqlState, owner } from './support/db.js';
import { randomPhone, seedAccount, seedBranch, seedStaffActor, type Actor, type Branch } from './support/fixtures.js';

// D167/D202: staff authority holds only when the account's verified phone equals the staff phone a manager recorded.

const MIGRATION = new URL('../../../supabase/migrations/20261019002500_staff_phone.sql', import.meta.url);
const account = (a: Actor): ApiContext => ({ orgId: '', branchId: '', actor: { ...a, role: 'account' } });
const ctxOf = (b: Branch, actor: Actor): ApiContext => ({ orgId: b.orgId, branchId: b.branchId, actor });

class Rollback extends Error {}

describe('staff_members.phone_e164 (D167)', () => {
  it("migration backfill copies the account's verified phone to existing staff", async () => {
    const text = readFileSync(MIGRATION, 'utf8');
    const m = /-- backfill:begin\n([\s\S]*?)-- backfill:end/.exec(text);
    expect(m, 'the migration marks its backfill statement').not.toBeNull();
    // The statement runs on this test's two rows only: over the whole table it would also copy the number of any other
    // test's linked staff row with no phone, and D473 refuses a copy onto a number a client of the organization holds.
    const stripped = m![1]!.trimEnd();
    expect(stripped.endsWith(';'), 'the backfill is one statement').toBe(true);
    const b = await seedBranch();
    const phone = randomPhone();
    const accountId = await seedAccount();
    await owner`update app.app_accounts set verified_phone_e164 = ${phone}, phone_verified_at = now(),
      phone_proof_revision = 1 where id = ${accountId}`;
    const staffId = randomUUID();
    const unlinkedId = randomUUID();
    await owner`insert into app.staff_members (id, organization_id, account_id, display_name, state)
      values (${staffId}, ${b.orgId}, ${accountId}, 'pre-migration staff', 'active')`;
    await owner`insert into app.staff_members (id, organization_id, display_name, state)
      values (${unlinkedId}, ${b.orgId}, 'unlinked staff', 'active')`;
    const phones: Record<string, unknown> = {};
    try {
      await owner.begin(async (tx) => {
        await tx`update app.staff_members set phone_e164 = null where id in (${staffId}, ${unlinkedId})`;
        await tx.unsafe(`${stripped.slice(0, -1)} AND sm.id IN ('${staffId}', '${unlinkedId}');`);
        const rows = await tx`select id, phone_e164 from app.staff_members where id in (${staffId}, ${unlinkedId})`;
        for (const r of rows) phones[r['id'] as string] = r['phone_e164'];
        throw new Rollback();
      });
    } catch (e) {
      if (!(e instanceof Rollback)) throw e;
    }
    expect(phones[staffId]).toBe(phone);
    // a staff row without an account has nothing to copy
    expect(phones[unlinkedId]).toBeNull();
  });

  it('rejects a value that is not E.164', async () => {
    const b = await seedBranch();
    const s = await seedStaffActor(b, 'manager', { write: true });
    for (const bad of ['0501234567', '+0123', '972500000000', '+97250000000a']) {
      await expectSqlState(
        owner`update app.staff_members set phone_e164 = ${bad} where id = ${s.staffId!}`,
        '23514',
        'staff_members_phone_e164',
      );
    }
  });

  // Plan 30, Task 7: the guard is permission-aware (staff-admin.test.ts covers staff.admin recording a phone). What
  // stays closed: an account never sets its own staff phone, and a role without staff.admin sets none.
  it('app_api never changes its own staff phone, a role without staff.admin sets none; other columns stay editable', async () => {
    const b = await seedBranch();
    const manager = await seedStaffActor(b, 'manager', { write: true });
    const fitness = await seedStaffActor(b, 'fitness_manager', { write: true });
    const other = await seedStaffActor(b, 'trainer');
    const ctx = ctxOf(b, manager);
    await expectRule(
      asApi(ctx, (tx) => tx`update app.staff_members set phone_e164 = ${randomPhone()} where id = ${manager.staffId!}`),
      'FORBIDDEN',
    );
    await expectRule(
      asApi(ctx, (tx) => tx`update app.staff_members set phone_e164 = null where id = ${manager.staffId!}`),
      'FORBIDDEN',
    );
    await expectRule(
      asApi(
        ctxOf(b, fitness),
        (tx) => tx`insert into app.staff_members (organization_id, display_name, state, phone_e164)
          values (${b.orgId}, 'new staff', 'invited', ${randomPhone()})`,
      ),
      'FORBIDDEN',
    );
    const [row] = await owner`select phone_e164 from app.staff_members where id = ${manager.staffId!}`;
    expect(row?.['phone_e164']).toBe(manager.phone);
    // unrelated writes still work, and an unchanged phone in the same statement is not a change
    await asApi(ctx, (tx) => tx`update app.staff_members set display_name = 'renamed' where id = ${other.staffId!}`);
    await asApi(
      ctx,
      (tx) => tx`update app.staff_members set phone_e164 = phone_e164, display_name = 'renamed again' where id = ${other.staffId!}`,
    );
    await asApi(
      ctx,
      (tx) => tx`insert into app.staff_members (organization_id, display_name, state) values (${b.orgId}, 'new staff', 'invited')`,
    );
    // the owner (operator SQL, D167) can record it
    const next = randomPhone();
    await owner`update app.staff_members set phone_e164 = ${next} where id = ${other.staffId!}`;
    const [after] = await owner`select phone_e164 from app.staff_members where id = ${other.staffId!}`;
    expect(after?.['phone_e164']).toBe(next);
  });
});

describe('D202 staff verify once', () => {
  const hasRole = (ctx: ApiContext, role: string) =>
    asApi(ctx, async (tx) => {
      const [r] = await tx`select app.actor_has_role(${role}::text) as ok`;
      return r?.['ok'] as boolean;
    });

  it('authorizes a session that never stepped up when the verified phone equals the staff phone', async () => {
    const b = await seedBranch();
    const s = await seedStaffActor(b, 'receptionist');
    expect(await hasRole(ctxOf(b, s), 'receptionist')).toBe(true);
  });

  it('stops at once, on the same session, when the staff phone is changed', async () => {
    const b = await seedBranch();
    const s = await seedStaffActor(b, 'receptionist');
    expect(await hasRole(ctxOf(b, s), 'receptionist')).toBe(true);
    await owner`update app.staff_members set phone_e164 = ${randomPhone()} where id = ${s.staffId!}`;
    expect(await hasRole(ctxOf(b, s), 'receptionist')).toBe(false);
  });

  it('is false when the account has no verified phone', async () => {
    const b = await seedBranch();
    const s = await seedStaffActor(b, 'receptionist', { phone: null, staffPhone: randomPhone() });
    expect(await hasRole(ctxOf(b, s), 'receptionist')).toBe(false);
  });

  it('is false when no staff phone is recorded', async () => {
    const b = await seedBranch();
    const s = await seedStaffActor(b, 'receptionist', { staffPhone: null });
    expect(await hasRole(ctxOf(b, s), 'receptionist')).toBe(false);
  });

  it('no longer has the per-session step-up function', async () => {
    const [r] = await owner`select to_regprocedure('app.complete_staff_step_up(uuid)') as f`;
    expect(r?.['f']).toBeNull();
  });

  it('actor_staff_phone_ok is SECURITY DEFINER, has an empty search_path and is executable by app_api only', async () => {
    const fn = 'app.actor_staff_phone_ok()';
    const [r] = await owner`
      select has_function_privilege('public', ${fn}, 'execute') as pub,
             has_function_privilege('anon', ${fn}, 'execute') as anon,
             has_function_privilege('app_api', ${fn}, 'execute') as api,
             (select prosecdef from pg_proc where oid = ${fn}::regprocedure) as def,
             (select proconfig from pg_proc where oid = ${fn}::regprocedure) as cfg`;
    expect(r).toMatchObject({ pub: false, anon: false, api: true, def: true });
    expect(r?.['cfg']).toEqual(['search_path=""']);
  });
});
