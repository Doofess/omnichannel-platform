import { randomBytes, randomUUID } from 'node:crypto';
import type postgres from 'postgres';
import { afterEach, describe, expect, it } from 'vitest';
import { asApi, connect, expectRule, owner, type ApiContext } from './support/db.js';
import {
  type Actor,
  type Branch,
  bookTrainerSession,
  managerActor,
  operatorActor,
  randomPhone,
  seedAccount,
  seedBranch,
  seedImportBatch,
  seedImportRow,
  seedMember,
  seedPackage,
  seedPeriod,
  seedProvider,
  seedRegularHours,
  seedManager,
  seedStaff,
  seedType,
} from './support/fixtures.js';

// Hardening pass 2 (security review findings): import integrity after manager approval (D140) and
// provider_kind guard coverage plus its race with the writers that read the kind.
// 2027-01-03 is a Sunday; January is standard time in Asia/Jerusalem (+02:00).
const SUN = '2027-01-03';

const ctxOf = (b: Branch, actor: Actor): ApiContext => ({ orgId: b.orgId, branchId: b.branchId, actor });

type Runner = postgres.Sql | postgres.TransactionSql;

// ---------------------------------------------------------------------------------------------
// Import integrity

type ApprovedBatch = { b: Branch; batchId: string; rowId: string; digest: Buffer; approver: string };

/** A validated batch with one valid row and a manager approval bound to its digest (owner fixture). */
async function approvedBatch(): Promise<ApprovedBatch> {
  const b = await seedBranch();
  const batchId = await seedImportBatch(b);
  const rowId = await seedImportRow(b, batchId, 1);
  const approver = await seedManager(b);
  const digest = randomBytes(32);
  await owner`update app.import_rows set state = 'valid' where id = ${rowId}`;
  await owner`
    update app.import_batches
    set state = 'validated', row_count = 1, valid_count = 1, error_count = 0, validated_digest = ${digest},
        approved_by_staff_id = ${approver}, approved_at = now(), approved_digest = ${digest}
    where id = ${batchId}`;
  return { b, batchId, rowId, digest, approver };
}

const insertRowVia = (run: Runner, b: Branch, batchId: string, rowNumber: number) => run`
  insert into app.import_rows
    (organization_id, branch_id, batch_id, row_number, external_member_key, display_name, phone_e164,
     remaining_workouts, state)
  values (${b.orgId}, ${b.branchId}, ${batchId}, ${rowNumber}, ${'ext-' + randomUUID()}, 'n',
          ${randomPhone()}, 0, 'pending')`;

/** The apply step's writes on a row: state -> applied with its member (and optional package). */
const applyRow = (run: Runner, rowId: string, memberId: string, packageId: string | null = null) => run`
  update app.import_rows set state = 'applied', member_id = ${memberId}, package_id = ${packageId}
  where id = ${rowId}`;

describe('import rows are frozen once the batch is approved', () => {
  it('insert_is_rejected_for_an_approved_batch', async () => {
    const w = await approvedBatch();
    await expectRule(insertRowVia(owner, w.b, w.batchId, 2), 'IMPORT_APPROVAL_REQUIRED');
    await expectRule(
      asApi(ctxOf(w.b, operatorActor()), (tx) => insertRowVia(tx, w.b, w.batchId, 2)),
      'IMPORT_APPROVAL_REQUIRED',
    );
  });

  it('update_and_delete_are_rejected_for_an_approved_batch', async () => {
    const w = await approvedBatch();
    const edits = [
      (r: Runner) => r`update app.import_rows set display_name = 'changed' where id = ${w.rowId}`,
      (r: Runner) => r`update app.import_rows set remaining_workouts = 99 where id = ${w.rowId}`,
      (r: Runner) => r`update app.import_rows set state = 'error' where id = ${w.rowId}`,
      (r: Runner) =>
        r`update app.import_rows set issues = '[{"field":"x","code":"y"}]'::jsonb where id = ${w.rowId}`,
    ];
    for (const edit of edits) {
      await expectRule(edit(owner), 'IMPORT_APPROVAL_REQUIRED');
      await expectRule(
        asApi(ctxOf(w.b, operatorActor()), (tx) => edit(tx)),
        'IMPORT_APPROVAL_REQUIRED',
      );
    }
    await expectRule(owner`delete from app.import_rows where id = ${w.rowId}`, 'IMPORT_APPROVAL_REQUIRED');
    const [row] = await owner`select remaining_workouts, state from app.import_rows where id = ${w.rowId}`;
    expect(row?.['remaining_workouts']).toBe(0);
    expect(row?.['state']).toBe('valid');
  });

  it('a_row_cannot_be_moved_into_or_out_of_an_approved_batch', async () => {
    const w = await approvedBatch();
    const open = await seedImportBatch(w.b);
    const openRow = await seedImportRow(w.b, open, 1);
    // out of the approved batch (it is OLD.batch_id there) and into it (NEW.batch_id)
    await expectRule(
      owner`update app.import_rows set batch_id = ${open}, row_number = 7 where id = ${w.rowId}`,
      'IMPORT_APPROVAL_REQUIRED',
    );
    await expectRule(
      owner`update app.import_rows set batch_id = ${w.batchId}, row_number = 7 where id = ${openRow}`,
      'IMPORT_APPROVAL_REQUIRED',
    );
  });

  it('rows_stay_editable_until_approval', async () => {
    const b = await seedBranch();
    const batchId = await seedImportBatch(b);
    const rowId = await seedImportRow(b, batchId, 1);
    await expect(insertRowVia(owner, b, batchId, 2)).resolves.toBeDefined();
    await expect(
      owner`update app.import_rows set display_name = 'edited' where id = ${rowId}`,
    ).resolves.toBeDefined();
    await expect(
      asApi(ctxOf(b, operatorActor()), (tx) => tx`update app.import_rows set remaining_workouts = 3 where id = ${rowId}`),
    ).resolves.toBeDefined();
    await expect(owner`delete from app.import_rows where id = ${rowId}`).resolves.toBeDefined();
  });

  it('the_apply_steps_own_writes_are_allowed_and_nothing_else', async () => {
    const w = await approvedBatch();
    const { memberId } = await seedMember(w.b);
    const packageId = await seedPackage(w.b, memberId, { count: 2 });
    // state -> applied together with another column change is not the apply step
    await expectRule(
      owner`update app.import_rows set state = 'applied', member_id = ${memberId}, display_name = 'x'
            where id = ${w.rowId}`,
      'IMPORT_APPROVAL_REQUIRED',
    );
    await expectRule(
      owner`update app.import_rows set member_id = ${memberId} where id = ${w.rowId}`,
      'IMPORT_APPROVAL_REQUIRED',
    );
    await expectRule(
      owner`update app.import_rows set state = 'pending' where id = ${w.rowId}`,
      'IMPORT_APPROVAL_REQUIRED',
    );
    await expect(
      asApi(ctxOf(w.b, operatorActor()), (tx) => applyRow(tx, w.rowId, memberId, packageId)),
    ).resolves.toBeDefined();
    const [row] = await owner`select state, member_id, package_id from app.import_rows where id = ${w.rowId}`;
    expect(row).toMatchObject({ state: 'applied', member_id: memberId, package_id: packageId });
    // an applied row cannot be applied again or re-pointed while the batch is still unapplied
    const { memberId: other } = await seedMember(w.b);
    await expectRule(applyRow(owner, w.rowId, other, null), 'IMPORT_APPROVAL_REQUIRED');
  });
});

describe('an applied import batch is terminal', () => {
  async function appliedBatch(): Promise<ApprovedBatch & { memberId: string }> {
    const w = await approvedBatch();
    const { memberId } = await seedMember(w.b);
    await applyRow(owner, w.rowId, memberId);
    await owner`update app.import_batches set state = 'applied', applied_at = now() where id = ${w.batchId}`;
    return { ...w, memberId };
  }

  it('rows_cannot_be_inserted_changed_or_deleted', async () => {
    const w = await appliedBatch();
    await expectRule(insertRowVia(owner, w.b, w.batchId, 2), 'IMPORT_ALREADY_EXISTS');
    await expectRule(
      asApi(ctxOf(w.b, operatorActor()), (tx) => insertRowVia(tx, w.b, w.batchId, 2)),
      'IMPORT_ALREADY_EXISTS',
    );
    await expectRule(
      owner`update app.import_rows set display_name = 'x' where id = ${w.rowId}`,
      'IMPORT_ALREADY_EXISTS',
    );
    await expectRule(
      asApi(ctxOf(w.b, operatorActor()), (tx) => applyRow(tx, w.rowId, w.memberId)),
      'IMPORT_ALREADY_EXISTS',
    );
    await expectRule(owner`delete from app.import_rows where id = ${w.rowId}`, 'IMPORT_ALREADY_EXISTS');
  });

  it('the_batch_cannot_be_updated_or_deleted', async () => {
    const w = await appliedBatch();
    await expectRule(
      owner`update app.import_batches set source_system = 'other' where id = ${w.batchId}`,
      'IMPORT_ALREADY_EXISTS',
    );
    await expectRule(
      asApi(ctxOf(w.b, operatorActor()), (tx) => tx`update app.import_batches set state = 'validated' where id = ${w.batchId}`),
      'IMPORT_ALREADY_EXISTS',
    );
    await expectRule(
      asApi(ctxOf(w.b, operatorActor()), (tx) => tx`update app.import_batches set applied_at = now() where id = ${w.batchId}`),
      'IMPORT_ALREADY_EXISTS',
    );
    await expectRule(owner`delete from app.import_batches where id = ${w.batchId}`, 'IMPORT_ALREADY_EXISTS');
    const [r] = await owner`select state, source_system from app.import_batches where id = ${w.batchId}`;
    expect(r).toMatchObject({ state: 'applied', source_system: 'test-sheet' });
  });

  it('a_validated_batch_can_still_be_applied', async () => {
    const w = await approvedBatch();
    const { memberId } = await seedMember(w.b);
    await applyRow(owner, w.rowId, memberId);
    await expect(
      asApi(
        ctxOf(w.b, operatorActor()),
        (tx) => tx`update app.import_batches set state = 'applied', applied_at = now() where id = ${w.batchId}`,
      ),
    ).resolves.toBeDefined();
  });
});

describe('validated_digest is immutable after approval', () => {
  it('changing_it_is_rejected_once_approved', async () => {
    const w = await approvedBatch();
    const other = randomBytes(32);
    await expectRule(
      owner`update app.import_batches set validated_digest = ${other} where id = ${w.batchId}`,
      'IMPORT_APPROVAL_REQUIRED',
    );
    await expectRule(
      asApi(ctxOf(w.b, operatorActor()), (tx) => tx`update app.import_batches set validated_digest = null where id = ${w.batchId}`),
      'IMPORT_APPROVAL_REQUIRED',
    );
    // an update that leaves the digest alone is fine
    await expect(
      asApi(
        ctxOf(w.b, operatorActor()),
        (tx) => tx`update app.import_batches set source_object_path = 'tmp/x' where id = ${w.batchId}`,
      ),
    ).resolves.toBeDefined();
    const [r] = await owner`select validated_digest from app.import_batches where id = ${w.batchId}`;
    expect(Buffer.from(r?.['validated_digest'] as Uint8Array).equals(w.digest)).toBe(true);
  });

  it('the_digest_is_still_writable_before_approval', async () => {
    const b = await seedBranch();
    const batchId = await seedImportBatch(b);
    await expect(
      asApi(
        ctxOf(b, operatorActor()),
        (tx) => tx`update app.import_batches set validated_digest = ${randomBytes(32)} where id = ${batchId}`,
      ),
    ).resolves.toBeDefined();
    await expect(
      owner`update app.import_batches set validated_digest = ${randomBytes(32)} where id = ${batchId}`,
    ).resolves.toBeDefined();
  });
});

// ---------------------------------------------------------------------------------------------
// Two-connection tests (same style as concurrency.test.ts)

const open: postgres.Sql[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((c) => c.end({ timeout: 5 })));
});

/** A dedicated single connection with an explicit open transaction and a bounded lock wait. */
async function session(): Promise<{ c: postgres.Sql; pid: number }> {
  const c = connect();
  open.push(c);
  await c`begin`;
  await c`set local lock_timeout = '5s'`;
  const [r] = await c`select pg_backend_pid() as pid`;
  return { c, pid: r?.['pid'] as number };
}

/** Resolves once backend `pid` is blocked on a heavyweight lock held by another session. */
async function waitUntilBlocked(pid: number): Promise<void> {
  for (let i = 0; i < 100; i++) {
    const [r] = await owner`
      select 1 as blocked from pg_stat_activity
      where pid = ${pid} and wait_event_type = 'Lock'`;
    if (r) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`backend ${pid} never blocked on a lock`);
}

/** Starts a statement without awaiting it; its rejection is observed by the caller later. */
function start<T>(p: Promise<T>): Promise<T> {
  p.catch(() => {});
  return p;
}

const setKind = (c: postgres.Sql, profileId: string, kind: string) =>
  c`update app.provider_profiles set provider_kind = ${kind} where id = ${profileId}`;

/** Copies a period of another profile onto `profileId` (same dates, so no schedule maths in the test). */
const copyPeriodTo = (c: postgres.Sql, profileId: string, donorPeriodId: string) => c`
  insert into app.availability_periods
    (organization_id, branch_id, provider_profile_id, period_kind, starts_on, ends_on, locks_at,
     lock_reminder_at, state)
  select organization_id, branch_id, ${profileId}, period_kind, starts_on, ends_on, locks_at,
         lock_reminder_at, state
  from app.availability_periods where id = ${donorPeriodId}`;

describe('approval versus a concurrent row insert', () => {
  it('row_insert_waits_for_an_in_flight_approval_and_is_rejected', async () => {
    const b = await seedBranch();
    const batchId = await seedImportBatch(b);
    const approver = await seedManager(b);
    const digest = randomBytes(32);

    const approve = await session();
    await approve.c`
      update app.import_batches
      set state = 'validated', validated_digest = ${digest}, approved_by_staff_id = ${approver},
          approved_at = now(), approved_digest = ${digest}
      where id = ${batchId}`;

    const writer = await session();
    const insert = start(Promise.resolve(insertRowVia(writer.c, b, batchId, 1)));
    await waitUntilBlocked(writer.pid); // the row trigger's FOR SHARE on the batch
    await approve.c`commit`;
    await expectRule(insert, 'IMPORT_APPROVAL_REQUIRED');
    await writer.c`rollback`;

    const [n] = await owner`select count(*)::int as n from app.import_rows where batch_id = ${batchId}`;
    expect(n?.['n']).toBe(0);
  });
});

// ---------------------------------------------------------------------------------------------
// provider_kind: guard coverage and the check/guard race

describe('provider_kind cannot change under rows whose checks depend on it', () => {
  const changeKind = (profileId: string, kind: string) =>
    owner`update app.provider_profiles set provider_kind = ${kind} where id = ${profileId}`;
  const assign = (b: Branch, memberId: string, staffId: string, until: string | null) =>
    owner`
      insert into app.trainer_assignments
        (organization_id, branch_id, member_id, trainer_staff_id, valid_from, valid_until, reason, actor_role)
      values (${b.orgId}, ${b.branchId}, ${memberId}, ${staffId}, '2026-01-01T00:00:00Z'::timestamptz,
              ${until}::timestamptz, 'assignment', 'manager')`;

  it('an_open_trainer_assignment_blocks_the_change', async () => {
    const b = await seedBranch();
    const trainer = await seedProvider(b, 'trainer');
    const { memberId } = await seedMember(b);
    await assign(b, memberId, trainer.staffId, null);
    await expectRule(changeKind(trainer.profileId, 'consultant'), 'INVALID_REQUEST');
    await expectRule(
      asApi(
        ctxOf(b, await managerActor(b)),
        (tx) => tx`update app.provider_profiles set provider_kind = 'consultant' where id = ${trainer.profileId}`,
      ),
      'INVALID_REQUEST',
    );
    const [r] = await owner`select provider_kind from app.provider_profiles where id = ${trainer.profileId}`;
    expect(r?.['provider_kind']).toBe('trainer');
  });

  it('an_assignment_ending_in_the_future_blocks_but_a_closed_one_does_not', async () => {
    const b = await seedBranch();
    const future = await seedProvider(b, 'trainer');
    const closed = await seedProvider(b, 'trainer');
    const { memberId } = await seedMember(b);
    await assign(b, memberId, closed.staffId, '2026-06-01T00:00:00Z');
    await expect(changeKind(closed.profileId, 'consultant')).resolves.toBeDefined();
    const { memberId: m2 } = await seedMember(b);
    await assign(b, m2, future.staffId, '2099-01-01T00:00:00Z');
    await expectRule(changeKind(future.profileId, 'consultant'), 'INVALID_REQUEST');
  });

  it('an_appointment_blocks_the_change', async () => {
    const b = await seedBranch();
    await seedRegularHours(b);
    const trainer = await seedProvider(b, 'trainer');
    const periodId = await seedPeriod(b, trainer.profileId, SUN);
    const typeId = await seedType(b, 'trainer_session');
    const accountId = await seedAccount();
    const { memberId } = await seedMember(b);
    const packageId = await seedPackage(b, memberId, { count: 2 });
    await bookTrainerSession(owner, b, {
      memberId,
      staffId: trainer.staffId,
      profileId: trainer.profileId,
      typeId,
      periodId,
      packageId,
      startsAt: `${SUN}T10:00:00+02:00`,
      minutes: 60,
      accountId,
    });
    await expectRule(changeKind(trainer.profileId, 'consultant'), 'INVALID_REQUEST');
  });

  it('unrelated_updates_pass_with_dependants_present', async () => {
    const b = await seedBranch();
    const trainer = await seedProvider(b, 'trainer');
    const { memberId } = await seedMember(b);
    await assign(b, memberId, trainer.staffId, null);
    await expect(
      asApi(ctxOf(b, await managerActor(b)), (tx) => tx`update app.provider_profiles set enabled = false where id = ${trainer.profileId}`),
    ).resolves.toBeDefined();
  });
});

describe('the writers that read provider_kind lock the provider profile', () => {
  it('period_insert_waits_for_an_in_flight_kind_change_and_sees_the_new_kind', async () => {
    const b = await seedBranch();
    const trainer = await seedProvider(b, 'trainer');
    const donor = await seedProvider(b, 'trainer');
    const donorPeriod = await seedPeriod(b, donor.profileId, SUN);

    // B changes the kind first (nothing references the profile yet, so the guard lets it through)
    const changer = await session();
    await setKind(changer.c, trainer.profileId, 'consultant');

    // A inserts a weekly period for the same profile: it must wait on the profile row, not pass on a stale read
    const writer = await session();
    const insert = start(Promise.resolve(copyPeriodTo(writer.c, trainer.profileId, donorPeriod)));
    await waitUntilBlocked(writer.pid);
    await changer.c`commit`;
    await expectRule(insert, 'INVALID_REQUEST');
    await writer.c`rollback`;

    const [n] = await owner`
      select count(*)::int as n from app.availability_periods where provider_profile_id = ${trainer.profileId}`;
    expect(n?.['n']).toBe(0);
  });

  it('assignment_insert_waits_for_an_in_flight_kind_change_and_sees_the_new_kind', async () => {
    const b = await seedBranch();
    const trainer = await seedProvider(b, 'trainer');
    const { memberId } = await seedMember(b);

    const changer = await session();
    await setKind(changer.c, trainer.profileId, 'consultant');

    const writer = await session();
    const insert = start(
      Promise.resolve(writer.c`
        insert into app.trainer_assignments
          (organization_id, branch_id, member_id, trainer_staff_id, valid_from, reason, actor_role)
        values (${b.orgId}, ${b.branchId}, ${memberId}, ${trainer.staffId}, '2026-12-01T00:00:00Z'::timestamptz,
                'assignment', 'manager')`),
    );
    await waitUntilBlocked(writer.pid);
    await changer.c`commit`;
    await expectRule(insert, 'PROVIDER_UNAVAILABLE');
    await writer.c`rollback`;

    const [n] = await owner`select count(*)::int as n from app.trainer_assignments where member_id = ${memberId}`;
    expect(n?.['n']).toBe(0);
  });

  it('kind_change_waits_for_an_in_flight_period_insert_and_is_then_rejected', async () => {
    const b = await seedBranch();
    const trainer = await seedProvider(b, 'trainer');
    const donor = await seedProvider(b, 'trainer');
    const donorPeriod = await seedPeriod(b, donor.profileId, SUN);

    const writer = await session();
    await copyPeriodTo(writer.c, trainer.profileId, donorPeriod);

    const changer = await session();
    const change = start(Promise.resolve(setKind(changer.c, trainer.profileId, 'consultant')));
    await waitUntilBlocked(changer.pid);
    await writer.c`commit`;
    await expectRule(change, 'INVALID_REQUEST');
    await changer.c`rollback`;

    const [r] = await owner`select provider_kind from app.provider_profiles where id = ${trainer.profileId}`;
    expect(r?.['provider_kind']).toBe('trainer');
  });
});
