import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { asApi, asApiRaw, expectRule, expectSqlState, owner } from './support/db.js';
import {
  seedBranch,
  seedBranchIn,
  seedMemberActor,
  seedPeriod,
  seedStaffActor,
  type Actor,
  type Branch,
} from './support/fixtures.js';

// Plan 3, Task 5 (X2-X4): app.lock_booking_scope is the one place a booking takes the member, assignment, trainer
// settings, branch-hours guard and period locks, because the row-level UPDATE policies keep members and trainers away
// from those rows. Every assertion runs as app_api through asApi; lock state is observed from a second connection.

const ctxOf = (b: Branch, actor: Actor) => ({ orgId: b.orgId, branchId: b.branchId, actor });

type World = Awaited<ReturnType<typeof buildWorld>>;
let w: World;

async function buildWorld() {
  const b = await seedBranch();
  const trainerA = await seedStaffActor(b, 'trainer', { write: true });
  const trainerB = await seedStaffActor(b, 'trainer', { write: true });
  const consultant = await seedStaffActor(b, 'consultant', { write: true });
  const receptionist = await seedStaffActor(b, 'receptionist', { write: true });
  const manager = await seedStaffActor(b, 'manager', { write: true });
  const readOnlyManager = await seedStaffActor(b, 'manager', { write: false });
  const memberA = await seedMemberActor(b);
  const memberB = await seedMemberActor(b);

  const profA = randomUUID();
  await owner`
    insert into app.provider_profiles (id, organization_id, branch_id, staff_id, provider_kind, enabled, whatsapp_opt_in)
    values (${profA}, ${b.orgId}, ${b.branchId}, ${trainerA.staffId!}, 'trainer', true, false)`;
  const period = await seedPeriod(b, profA, '2027-01-03');
  await owner`
    insert into app.trainer_assignments
      (organization_id, branch_id, member_id, trainer_staff_id, valid_from, reason, actor_role)
    values (${b.orgId}, ${b.branchId}, ${memberA.memberId}, ${trainerA.staffId!},
            ${new Date(Date.now() - 86_400_000).toISOString()}, 'test assignment', 'manager')`;
  await owner`
    insert into app.trainer_settings (organization_id, staff_id, min_notice_hours)
    values (${b.orgId}, ${trainerA.staffId!}, 6)`;
  return { b, trainerA, trainerB, consultant, receptionist, manager, readOnlyManager, memberA, memberB, period };
}

beforeAll(async () => {
  w = await buildWorld();
}, 60_000);

const lock = (actor: Actor, member: string, provider: string, period: string | null, b: Branch = w.b) =>
  asApi(ctxOf(b, actor), (tx) => tx`select app.lock_booking_scope(${member}::uuid, ${provider}::uuid, ${period}::uuid)`);

/** True when another connection cannot take the row for update right now (someone holds a conflicting lock). */
async function heldAgainstUpdate(table: string, where: string, arg: string): Promise<boolean> {
  try {
    await owner.begin(async (tx) => {
      await tx.unsafe(`select 1 from app.${table} where ${where} for update nowait`, [arg]);
    });
    return false;
  } catch (err) {
    expect(err).toMatchObject({ code: '55P03' });
    return true;
  }
}

describe('app.lock_booking_scope: who may call it', () => {
  it('a member may lock its own scope', async () => {
    await expect(lock(w.memberA, w.memberA.memberId, w.trainerA.staffId!, w.period)).resolves.toBeDefined();
  });

  it('a member is refused another member: FORBIDDEN', async () => {
    await expectRule(lock(w.memberA, w.memberB.memberId, w.trainerA.staffId!, w.period), 'FORBIDDEN');
  });

  it('a trainer may lock a trainee but not a stranger', async () => {
    await expect(lock(w.trainerA, w.memberA.memberId, w.trainerA.staffId!, w.period)).resolves.toBeDefined();
    await expectRule(lock(w.trainerA, w.memberB.memberId, w.trainerA.staffId!, w.period), 'FORBIDDEN');
    await expectRule(lock(w.trainerB, w.memberA.memberId, w.trainerA.staffId!, w.period), 'FORBIDDEN');
  });

  it.each(['consultant', 'receptionist', 'manager'] as const)('a %s may lock any member of the branch', async (who) => {
    await expect(lock(w[who], w.memberB.memberId, w.trainerA.staffId!, w.period)).resolves.toBeDefined();
  });

  it('staff without a write grant are refused (a booking is a write)', async () => {
    await expectRule(lock(w.readOnlyManager, w.memberA.memberId, w.trainerA.staffId!, w.period), 'FORBIDDEN');
  });

  it('a member of another branch is NOT_FOUND for staff, and a period of another branch too', async () => {
    const other = await seedBranchIn(w.b.orgId);
    const foreign = await seedMemberActor(other);
    await expectRule(lock(w.manager, foreign.memberId, w.trainerA.staffId!, w.period), 'NOT_FOUND');
    await expectRule(lock(w.manager, w.memberA.memberId, w.trainerA.staffId!, randomUUID()), 'NOT_FOUND');
  });

  it('a dead session is refused: no account context, no lock', async () => {
    await expectRule(
      asApiRaw((tx) => tx`select app.lock_booking_scope(${w.memberA.memberId}::uuid, ${w.trainerA.staffId!}::uuid, null)`),
      'UNAUTHENTICATED',
    );
    const revoked = { ...w.memberA, sessionId: randomUUID() };
    await expectRule(lock(revoked, w.memberA.memberId, w.trainerA.staffId!, null), 'UNAUTHENTICATED');
  });

  it('is not callable by PUBLIC or anon, only app_api', async () => {
    const [grants] = await owner`
      select has_function_privilege('app_api', 'app.lock_booking_scope(uuid, uuid, uuid)', 'execute') as api,
             has_function_privilege('anon', 'app.lock_booking_scope(uuid, uuid, uuid)', 'execute') as anon,
             has_function_privilege('authenticated', 'app.lock_booking_scope(uuid, uuid, uuid)', 'execute') as auth`;
    expect(grants).toEqual({ api: true, anon: false, auth: false });
    await expectSqlState(
      owner.begin(async (tx) => {
        await tx`set local role anon`;
        await tx`select app.lock_booking_scope(${w.memberA.memberId}::uuid, ${w.trainerA.staffId!}::uuid, null)`;
      }),
      '42501',
    );
  });

  it('a null period locks everything else', async () => {
    await expect(lock(w.memberA, w.memberA.memberId, w.trainerA.staffId!, null)).resolves.toBeDefined();
  });
});

describe('app.lock_booking_scope: what it holds until the transaction ends', () => {
  it('holds the member row, the assignment, the trainer settings, the hours guard and the period', async () => {
    await asApi(ctxOf(w.b, w.memberA), async (tx) => {
      await tx`select app.lock_booking_scope(${w.memberA.memberId}::uuid, ${w.trainerA.staffId!}::uuid, ${w.period}::uuid)`;
      expect(await heldAgainstUpdate('member_records', 'id = $1', w.memberA.memberId)).toBe(true);
      expect(await heldAgainstUpdate('branch_pilot_settings', 'branch_id = $1', w.b.branchId)).toBe(true);
      expect(await heldAgainstUpdate('trainer_assignments', 'member_id = $1', w.memberA.memberId)).toBe(true);
      expect(await heldAgainstUpdate('trainer_settings', 'staff_id = $1', w.trainerA.staffId!)).toBe(true);
      expect(await heldAgainstUpdate('availability_periods', 'id = $1', w.period)).toBe(true);
      // other members are untouched
      expect(await heldAgainstUpdate('member_records', 'id = $1', w.memberB.memberId)).toBe(false);
    });
    // released with the transaction
    expect(await heldAgainstUpdate('member_records', 'id = $1', w.memberA.memberId)).toBe(false);
  });

  it('the member row is held exclusively: a second locker for the same member waits for the first', async () => {
    const order: string[] = [];
    const first = asApi(ctxOf(w.b, w.memberA), async (tx) => {
      await tx`select app.lock_booking_scope(${w.memberA.memberId}::uuid, ${w.trainerA.staffId!}::uuid, null)`;
      order.push('first-locked');
      await new Promise((r) => setTimeout(r, 400));
      order.push('first-done');
    });
    await new Promise((r) => setTimeout(r, 100));
    const second = asApi(ctxOf(w.b, w.trainerA), async (tx) => {
      await tx`select app.lock_booking_scope(${w.memberA.memberId}::uuid, ${w.trainerA.staffId!}::uuid, null)`;
      order.push('second-locked');
    });
    await Promise.all([first, second]);
    expect(order).toEqual(['first-locked', 'first-done', 'second-locked']);
  });
});
