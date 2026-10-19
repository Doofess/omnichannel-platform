import { randomUUID } from 'node:crypto';
import type postgres from 'postgres';
import { describe, expect, it } from 'vitest';
import { asApi, expectSqlState, owner } from './support/db.js';
import {
  bookTrainerSession,
  insertAppointment,
  seedBranch,
  seedMember,
  seedPackage,
  seedPeriod,
  seedProvider,
  seedRegularHours,
  seedStaffActor,
  seedType,
  type Actor,
  type Branch,
} from './support/fixtures.js';

// Visibility must not derive from rows the actor can write: a trainer may write an appointment only for
// a current trainee, so the appointment branch of app.staff_sees_member (D133 retained sessions) cannot
// be bootstrapped by a self-written row. Every assertion runs as app_api through asApi with an actor.

const START = '2027-01-03T10:00:00+02:00';
const ctxOf = (b: Branch, actor: Actor) => ({ orgId: b.orgId, branchId: b.branchId, actor });

const memberIds = async (tx: postgres.TransactionSql): Promise<string[]> =>
  (await tx`select id::text as id from app.member_records order by id`).map((r) => r['id'] as string);

async function plainMember(b: Branch): Promise<string> {
  return (await seedMember(b)).memberId;
}

/** The trainer's provider profile in the branch (an assignment requires one); created on first use. */
async function ensureProfile(b: Branch, staffId: string): Promise<string> {
  const [existing] = await owner`
    select id from app.provider_profiles
    where organization_id = ${b.orgId} and branch_id = ${b.branchId} and staff_id = ${staffId}`;
  if (existing) return existing['id'] as string;
  const id = randomUUID();
  await owner`
    insert into app.provider_profiles (id, organization_id, branch_id, staff_id, provider_kind, enabled, whatsapp_opt_in)
    values (${id}, ${b.orgId}, ${b.branchId}, ${staffId}, 'trainer', true, false)`;
  return id;
}

/** A trainer assignment, current unless `ended` (then it ended a day ago). */
async function assign(b: Branch, memberId: string, trainerStaffId: string, ended = false): Promise<void> {
  await ensureProfile(b, trainerStaffId);
  await owner`
    insert into app.trainer_assignments
      (organization_id, branch_id, member_id, trainer_staff_id, valid_from, valid_until, reason, actor_role)
    values (${b.orgId}, ${b.branchId}, ${memberId}, ${trainerStaffId}, now() - interval '2 day',
            ${ended ? new Date(Date.now() - 86_400_000).toISOString() : null}, 'test assignment', 'manager')`;
}

/** A write-granted trainer actor with a provider profile and a draft period. */
async function trainerSetup(b: Branch) {
  const actor = await seedStaffActor(b, 'trainer', { write: true });
  const profileId = await ensureProfile(b, actor.staffId!);
  const periodId = await seedPeriod(b, profileId, '2027-01-03');
  return { actor, profileId, periodId };
}

async function setup() {
  const b = await seedBranch();
  await seedRegularHours(b);
  const typeId = await seedType(b, 'trainer_session');
  return { b, typeId };
}

/**
 * Runs `fn` as the actor and rolls the transaction back afterwards, returning its result. A trainer session
 * needs a funding ledger row at COMMIT (deferred trigger) that only non-trainer staff may write, so a
 * trainer-side insert is observed inside its own transaction instead of committed.
 */
class DryRun<T> {
  constructor(readonly value: T) {}
}
async function dry<T>(ctx: ReturnType<typeof ctxOf>, fn: (tx: postgres.TransactionSql) => Promise<T>): Promise<T> {
  try {
    await asApi(ctx, async (tx) => {
      throw new DryRun(await fn(tx));
    });
  } catch (e) {
    if (e instanceof DryRun) return e.value as T;
    throw e;
  }
  throw new Error('unreachable');
}

type Trainer = Awaited<ReturnType<typeof trainerSetup>>;
const bookAs = (b: Branch, t: Trainer, typeId: string, memberId: string, startsAt = START) =>
  asApi(ctxOf(b, t.actor), (tx) =>
    insertAppointment(tx, b, {
      memberId,
      staffId: t.actor.staffId!,
      profileId: t.profileId,
      typeId,
      periodId: t.periodId,
      startsAt,
      minutes: 60,
      accountId: t.actor.accountId,
      role: 'trainer',
    }),
  );

describe('actor RLS fix: appointment writes need a current trainee', () => {
  it('trainer cannot insert an appointment for a non-trainee, and gains no visibility of that member', async () => {
    const { b, typeId } = await setup();
    const stranger = await plainMember(b);
    const t = await trainerSetup(b);
    // Rejected either by the policy (42501) or, because the member row is invisible to the trainer, by the
    // BEFORE INSERT member trigger (MEMBER_INACTIVE) that runs ahead of WITH CHECK; no row either way.
    await expect(bookAs(b, t, typeId, stranger)).rejects.toMatchObject({
      code: expect.stringMatching(/^(42501|P0001)$/),
    });
    const [row] = await owner`select count(*)::int as n from app.appointments where member_id = ${stranger}`;
    expect(row?.['n']).toBe(0);
    expect(await asApi(ctxOf(b, t.actor), memberIds)).toEqual([]);
  });

  it('trainer cannot book a new session for an ex-trainee kept visible by a retained session', async () => {
    const { b, typeId } = await setup();
    const exTrainee = await plainMember(b);
    const t = await trainerSetup(b);
    const next = await seedStaffActor(b, 'trainer', { write: true });
    await assign(b, exTrainee, next.staffId!);
    await bookTrainerSession(owner, b, {
      packageId: await seedPackage(b, exTrainee, { count: 3 }),
      memberId: exTrainee, staffId: t.actor.staffId!, profileId: t.profileId, typeId,
      periodId: t.periodId, startsAt: START, minutes: 60, accountId: t.actor.accountId,
    });
    // visible through the retained session (D133), but not a trainee: no new booking, so the retained
    // access cannot renew itself
    expect(await asApi(ctxOf(b, t.actor), memberIds)).toEqual([exTrainee]);
    await expectSqlState(bookAs(b, t, typeId, exTrainee, '2027-01-03T12:00:00+02:00'), '42501');
  });

  it('trainer cannot book for a member whose assignment ended, even when still visible', async () => {
    const { b, typeId } = await setup();
    const former = await plainMember(b);
    const t = await trainerSetup(b);
    await assign(b, former, t.actor.staffId!, true);
    await bookTrainerSession(owner, b, {
      packageId: await seedPackage(b, former, { count: 3 }),
      memberId: former, staffId: t.actor.staffId!, profileId: t.profileId, typeId,
      periodId: t.periodId, startsAt: START, minutes: 60, accountId: t.actor.accountId,
    });
    expect(await asApi(ctxOf(b, t.actor), memberIds)).toEqual([former]);
    await expectSqlState(bookAs(b, t, typeId, former, '2027-01-03T12:00:00+02:00'), '42501');
  });

  it('trainer can still insert for an own trainee', async () => {
    const { b, typeId } = await setup();
    const trainee = await plainMember(b);
    const t = await trainerSetup(b);
    await assign(b, trainee, t.actor.staffId!);
    const seen = await dry(ctxOf(b, t.actor), async (tx) => {
      const id = await insertAppointment(tx, b, {
        memberId: trainee, staffId: t.actor.staffId!, profileId: t.profileId, typeId,
        periodId: t.periodId, startsAt: START, minutes: 60, accountId: t.actor.accountId, role: 'trainer',
      });
      return (await tx`select member_id::text as m from app.appointments where id = ${id}`).map((r) => r['m']);
    });
    expect(seen).toEqual([trainee]);
  });

  it('trainer cannot repoint an own-trainee appointment to a non-trainee', async () => {
    const { b, typeId } = await setup();
    const trainee = await plainMember(b);
    const stranger = await plainMember(b);
    const t = await trainerSetup(b);
    await assign(b, trainee, t.actor.staffId!);
    const outcome = await dry(ctxOf(b, t.actor), async (tx) => {
      const id = await insertAppointment(tx, b, {
        memberId: trainee, staffId: t.actor.staffId!, profileId: t.profileId, typeId,
        periodId: t.periodId, startsAt: START, minutes: 60, accountId: t.actor.accountId, role: 'trainer',
      });
      try {
        await tx`update app.appointments set member_id = ${stranger} where id = ${id}`;
        return 'updated';
      } catch (e) {
        return (e as { code?: string }).code;
      }
    });
    expect(outcome).toBe('42501');
  });

  it('retained session after reassignment stays visible but is not editable (D133)', async () => {
    const { b, typeId } = await setup();
    const member = await plainMember(b);
    const old = await trainerSetup(b);
    const next = await seedStaffActor(b, 'trainer', { write: true });
    await assign(b, member, next.staffId!);
    await bookTrainerSession(owner, b, {
      packageId: await seedPackage(b, member, { count: 3 }),
      memberId: member,
      staffId: old.actor.staffId!,
      profileId: old.profileId,
      typeId,
      periodId: old.periodId,
      startsAt: START,
      minutes: 60,
      accountId: old.actor.accountId,
    });
    expect(await asApi(ctxOf(b, old.actor), memberIds)).toEqual([member]);
    const touched = await asApi(
      ctxOf(b, old.actor),
      (tx) => tx`update app.appointments set updated_at = now() where member_id = ${member} returning id`,
    );
    expect(touched).toHaveLength(0);
  });

  it('a cancelled retained session still grants visibility (own history, D133)', async () => {
    const { b, typeId } = await setup();
    const member = await plainMember(b);
    const old = await trainerSetup(b);
    const next = await seedStaffActor(b, 'trainer', { write: true });
    await assign(b, member, next.staffId!);
    const id = await bookTrainerSession(owner, b, {
      packageId: await seedPackage(b, member, { count: 3 }),
      memberId: member,
      staffId: old.actor.staffId!,
      profileId: old.profileId,
      typeId,
      periodId: old.periodId,
      startsAt: START,
      minutes: 60,
      accountId: old.actor.accountId,
    });
    await owner`
      update app.appointments
      set status = 'cancelled', cancelled_at = now(), cancel_reason = 'x', cancel_return_credit = false,
          version = version + 1
      where id = ${id}`;
    expect(await asApi(ctxOf(b, old.actor), memberIds)).toEqual([member]);
  });

  it('manager and consultant paths are unchanged', async () => {
    const { b, typeId } = await setup();
    const member = await plainMember(b);
    const trainer = await seedProvider(b, 'trainer');
    const periodId = await seedPeriod(b, trainer.profileId, '2027-01-03');
    const manager = await seedStaffActor(b, 'manager', { write: true });
    const consultant = await seedStaffActor(b, 'consultant', { write: true });
    // appointments_select scoping (20261019001600): a consultant still inserts a trainer session (matrix: books
    // trainer sessions) but, not being the provider of a consultant meeting, cannot see or update the row.
    const cases: [Actor, string, number][] = [
      [manager, '2027-01-03T10:00:00+02:00', 1],
      [consultant, '2027-01-03T12:00:00+02:00', 0],
    ];
    for (const [actor, start, updated] of cases) {
      const seen = await dry(ctxOf(b, actor), async (tx) => {
        const id = await insertAppointment(tx, b, {
          memberId: member, staffId: trainer.staffId, profileId: trainer.profileId, typeId, periodId,
          startsAt: start, minutes: 60, accountId: actor.accountId, role: 'trainer',
        });
        const upd = await tx`update app.appointments set updated_at = now() where id = ${id} returning id`;
        return { updated: upd.length, members: await memberIds(tx) };
      });
      expect(seen).toEqual({ updated, members: [member] });
    }
  });
});
