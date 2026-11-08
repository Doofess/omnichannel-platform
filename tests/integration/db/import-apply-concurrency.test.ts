import type postgres from 'postgres';
import { afterEach, describe, expect, it } from 'vitest';
import { applyBatch } from '../../../packages/member-import/src/apply.js';
import { openOperator } from '../../../packages/member-import/src/db.js';
import { formatError } from '../../../packages/member-import/src/output.js';
import { syntheticMobile } from '../../../packages/member-import/test/support/workbook.js';
import { connect, owner } from './support/db.js';
import {
  type Branch,
  insertAppointment,
  seedAccount,
  seedMember,
  seedOperation,
  seedPackage,
  seedPeriod,
  seedProvider,
  seedRegularHours,
  seedType,
} from './support/fixtures.js';
import {
  IMPORT_URL,
  type ImportWorld,
  STANDARD_FILE,
  importEnv,
  seedImportWorld,
  stageValidateApprove,
  writeFile,
} from './support/imports.js';

// Member importer, Task 6: the apply against concurrent work. A held lock parks the apply, and the test watches it
// wait in pg_stat_activity before it changes anything else. No sleeps decide an outcome.

// 2027-01-03 is a Sunday; January is standard time in Asia/Jerusalem (+02:00).
const SUN = '2027-01-03';

const open: postgres.Sql[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((c) => c.end({ timeout: 5 })));
});

type Held = { c: postgres.Sql; pid: number };

/** A dedicated connection with an open transaction. */
async function session(): Promise<Held> {
  const c = connect();
  open.push(c);
  await c`begin`;
  const [r] = await c`select pg_backend_pid() as pid`;
  return { c, pid: Number(r?.['pid']) };
}

/** Polls until backend `pid` waits on a heavyweight lock, with a bound so a broken test fails instead of hanging. */
async function waitUntilBlocked(pid: number): Promise<void> {
  for (let i = 0; i < 200; i++) {
    const [r] = await owner`
      select 1 as blocked from pg_stat_activity where pid = ${pid} and wait_event_type = 'Lock'`;
    if (r) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`backend ${pid} never waited on a lock`);
}

function start<T>(p: Promise<T>): Promise<T> {
  p.catch(() => {});
  return p;
}

async function approved() {
  const w = await seedImportWorld();
  const std = STANDARD_FILE(w);
  const env = importEnv(w.dir);
  const { id, digest } = await stageValidateApprove(w, env, await writeFile(w, std.members, std.packages));
  const ctx = { orgId: w.b.orgId, branchId: w.b.branchId, operatorId: env['IMPORT_OPERATOR_ID']! };
  return { w, id, digest, ctx };
}

/** The apply on its own operator connection, whose backend pid the test can watch. */
async function startApply(
  ctx: { orgId: string; branchId: string; operatorId: string },
  id: string,
  digest: string,
  lockTimeoutMs: number,
) {
  const sql = openOperator(IMPORT_URL);
  open.push(sql);
  const [r] = await sql`select pg_backend_pid() as pid`;
  const pid = Number(r?.['pid']);
  const result = start(applyBatch(sql, ctx, id, digest, { lockTimeoutMs }));
  return { pid, result };
}

/** Holds every live price row of the branch `FOR UPDATE`: the apply's recheck waits on it, after its phone locks. */
async function holdPrices(b: Branch): Promise<Held> {
  const h = await session();
  await h.c`
    select id from app.package_prices where organization_id = ${b.orgId} and branch_id = ${b.branchId} for update`;
  return h;
}

/**
 * The staff admin's removal of one grant, replayed and left uncommitted (apps/api/src/staff/admin.ts): the staff row
 * FOR UPDATE (lockStaff), the grant's revoked_at (revokeGrants), then the staff row update (bumpAndRevive).
 */
async function holdGrantRemoval(b: Branch, staffId: string, role: string): Promise<Held> {
  const h = await session();
  await h.c`select id from app.staff_members where id = ${staffId} for update`;
  const revoked = await h.c`
    update app.staff_role_grants set revoked_at = now()
    where organization_id = ${b.orgId} and branch_id = ${b.branchId} and staff_id = ${staffId}
      and role = ${role} and revoked_at is null
    returning id`;
  expect(revoked.length).toBe(1);
  await h.c`update app.staff_members set updated_at = now() where id = ${staffId}`;
  return h;
}

const FILE_NAMES = ['מנוי בדיקה א', 'מנוי בדיקה ב', 'מנוי בדיקה ג', 'מנוי בדיקה ד', 'מנוי בדיקה ה'];
async function importedCustomers(w: ImportWorld): Promise<number> {
  const [r] = await owner`
    select count(*)::int as n from app.customers
    where organization_id = ${w.b.orgId} and display_name = any(${FILE_NAMES})`;
  return Number(r?.['n']);
}

describe('import apply: concurrency', () => {
  it('bookings_on_a_mapped_trainer_and_elsewhere_do_not_block_the_apply', async () => {
    const { w, id, digest, ctx } = await approved();
    await seedRegularHours(w.b);
    const [profile] = await owner`select id from app.provider_profiles where staff_id = ${w.trainer.staffId}`;
    const mapped = { staffId: w.trainer.staffId, profileId: String(profile?.['id']) };
    const other = await seedProvider(w.b, 'trainer');
    const typeId = await seedType(w.b, 'trainer_session');
    const accountId = await seedAccount();
    const bookings = [
      { who: mapped, at: '10:00' },
      { who: other, at: '12:00' },
    ];

    const held: Held[] = [];
    for (const { who, at } of bookings) {
      const periodId = await seedPeriod(w.b, who.profileId, SUN);
      const { memberId } = await seedMember(w.b);
      const h = await session();
      const packageId = await seedPackage(w.b, memberId, { count: 3 });
      const operationId = await seedOperation(w.b);
      const appointmentId = await insertAppointment(h.c, w.b, {
        memberId,
        staffId: who.staffId,
        profileId: who.profileId,
        typeId,
        periodId,
        startsAt: `${SUN}T${at}:00+02:00`,
        minutes: 60,
        accountId,
        role: 'trainer',
      });
      // fund the session in the same open transaction (the funding check runs at commit)
      await h.c`update app.workout_packages set used = used + 1 where id = ${packageId}`;
      await h.c`
        insert into app.credit_ledger
          (organization_id, branch_id, member_id, package_id, appointment_id, entry_kind, delta, reason,
           actor_user_id, actor_staff_id, actor_role, operation_id)
        values (${w.b.orgId}, ${w.b.branchId}, ${memberId}, ${packageId}, ${appointmentId}, 'consume', -1,
                'booking', ${accountId}, ${who.staffId}, 'trainer', ${operationId})`;
      held.push(h);
    }

    const sql = openOperator(IMPORT_URL);
    open.push(sql);
    const summary = await applyBatch(sql, ctx, id, digest);
    expect(summary).toMatchObject({ alreadyApplied: false, members: 4, packages: 4 });

    for (const h of held) await h.c`commit`;
    const [n] = await owner`select count(*)::int as n from app.appointments where branch_id = ${w.b.branchId}`;
    expect(n?.['n']).toBe(2);
  });

  it('a_client_number_registered_mid_apply_rolls_everything_back', async () => {
    const { w, id, digest, ctx } = await approved();
    const hold = await holdPrices(w.b);
    const apply = await startApply(ctx, id, digest, 30_000);
    await waitUntilBlocked(apply.pid);

    // another desk registers a file's client number under a different phone; the phone locks do not see it
    await seedMember(w.b, { clientNumber: '01234', phone: syntheticMobile(1900).e164 });
    await hold.c`commit`;

    await expect(apply.result).rejects.toMatchObject({ code: 'IMPORT_COLLISION' });
    expect(await importedCustomers(w)).toBe(0);
    const [batch] = await owner`
      select state, approved_digest is not null as approved from app.import_batches where id = ${id}`;
    expect(batch).toMatchObject({ state: 'validated', approved: true });
    const [rows] = await owner`
      select count(*) filter (where state = 'valid')::int as valid, count(*) filter (where state = 'applied')::int as applied
      from app.import_rows where batch_id = ${id}`;
    expect(rows).toEqual({ valid: 4, applied: 0 });
  });

  it('a_lock_held_by_staff_work_times_out_cleanly_and_a_rerun_succeeds', async () => {
    const { w, id, digest, ctx } = await approved();
    const hold = await session();
    await hold.c`
      select id from app.provider_profiles where staff_id = ${w.trainer.staffId} for update`;

    const sql = openOperator(IMPORT_URL);
    open.push(sql);
    const failure = await applyBatch(sql, ctx, id, digest, { lockTimeoutMs: 1000 }).then(
      () => undefined,
      (err: unknown) => err,
    );
    expect(failure).toBeDefined();
    expect(formatError(failure)).toBe('error SQLSTATE 55P03');
    expect(await importedCustomers(w)).toBe(0);
    const [m] = await owner`select count(*)::int as n from app.member_records where branch_id = ${w.b.branchId}`;
    expect(m?.['n']).toBe(0);

    await hold.c`rollback`;
    const summary = await applyBatch(sql, ctx, id, digest);
    expect(summary).toEqual({ batchId: id, alreadyApplied: false, members: 4, packages: 4, excluded: 1 });
  });

  it('apply_waits_for_an_uncommitted_grant_revoke_and_sees_it', async () => {
    const { w, id, digest, ctx } = await approved();
    const hold = await holdGrantRemoval(w.b, w.trainer.staffId, 'trainer');
    const apply = await startApply(ctx, id, digest, 30_000);
    await waitUntilBlocked(apply.pid);

    await hold.c`commit`;

    await expect(apply.result).rejects.toMatchObject({ message: 'IMPORT_STALE' });
    expect(await importedCustomers(w)).toBe(0);
  });

  it('apply_waits_for_an_uncommitted_approver_grant_revoke_and_sees_it', async () => {
    const { w, id, digest, ctx } = await approved();
    const hold = await holdGrantRemoval(w.b, w.manager.staffId!, 'manager');
    const apply = await startApply(ctx, id, digest, 30_000);
    await waitUntilBlocked(apply.pid);

    await hold.c`commit`;

    await expect(apply.result).rejects.toMatchObject({ message: 'IMPORT_STALE' });
    expect(await importedCustomers(w)).toBe(0);
  });
});
