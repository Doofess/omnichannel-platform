import { randomUUID } from 'node:crypto';
import type postgres from 'postgres';
import { describe, expect, it } from 'vitest';
import { asApi, expectRule, expectSqlState, owner, withWorker, type ApiContext } from './support/db.js';
import {
  assignTrainer,
  bookTrainerSession,
  linkCouple,
  seedBranch,
  seedBranchIn,
  seedMember,
  seedCouplesPackage,
  seedMemberActor,
  seedOperation,
  seedPackage,
  seedPeriod,
  seedRegularHours,
  seedStaff,
  seedStaffActor,
  seedType,
  type Actor,
  type Branch,
} from './support/fixtures.js';
import type { StaffRole } from '../../../packages/booking-domain/src/roles.js';

/**
 * Plan 32, Task 2 (D291, D292, D303, D311-D314): credit requests (a free workout, or the return of a no-charge
 * cancellation), the ledger link that lets an approved request return a workout although the cancel chose not to,
 * and the policy changes that go with it: a trainer or couples `return` needs credits.cancel_no_charge, and app_api
 * no longer inserts credit_overrides or override_consume rows.
 */

type Tx = postgres.TransactionSql;
const START = '2027-01-03T10:00:00+02:00'; // a Sunday, inside the branch hours
const ctxOf = (b: Branch, actor: Actor): ApiContext => ({ orgId: b.orgId, branchId: b.branchId, actor });

class DryRun<T> {
  constructor(readonly value: T) {}
}
/** Runs `fn` as the actor and rolls back: the policy and the immediate triggers run, the deferred ones never do. */
async function dry<T>(b: Branch, actor: Actor, fn: (tx: Tx) => Promise<T>): Promise<T> {
  try {
    await asApi(ctxOf(b, actor), async (tx) => {
      throw new DryRun(await fn(tx));
    });
  } catch (e) {
    if (e instanceof DryRun) return e.value as T;
    throw e;
  }
  throw new Error('unreachable');
}

/** A trainer actor that is also an enabled trainer provider (staff, grant, provider profile). */
async function trainerActor(b: Branch): Promise<Actor & { profileId: string }> {
  const actor = await seedStaffActor(b, 'trainer', { write: true });
  const profileId = randomUUID();
  await owner`
    insert into app.provider_profiles (id, organization_id, branch_id, staff_id, provider_kind, enabled, whatsapp_opt_in)
    values (${profileId}, ${b.orgId}, ${b.branchId}, ${actor.staffId!}, 'trainer', true, false)`;
  return { ...actor, profileId };
}

const staffOf = (b: Branch, role: StaffRole) => seedStaffActor(b, role, { write: true });

/**
 * A branch with a trainer who trains one member, a package of three and one trainer session that was booked (one
 * consume) and then cancelled without returning the workout: the state a no-charge request starts from.
 */
async function world() {
  const b = await seedBranch();
  await seedRegularHours(b);
  const typeId = await seedType(b, 'trainer_session');
  const trainer = await trainerActor(b);
  const { memberId } = await seedMember(b);
  await assignTrainer(b, memberId, trainer.staffId!);
  const packageId = await seedPackage(b, memberId, { count: 12 });
  const periodId = await seedPeriod(b, trainer.profileId, '2027-01-03');
  const appointmentId = await session(b, { trainer, memberId, typeId, periodId, packageId }, START, false);
  return { b, typeId, trainer, memberId, packageId, periodId, appointmentId };
}
type World = Awaited<ReturnType<typeof world>>;

/** Books a trainer session (consume entry included) and cancels it, with or without the return of the credit. */
async function session(
  b: Branch,
  w: { trainer: Actor; memberId: string; typeId: string; periodId: string; packageId: string },
  startsAt: string,
  returnCredit: boolean,
): Promise<string> {
  const profile = (await owner`
    select id from app.provider_profiles where staff_id = ${w.trainer.staffId!} and branch_id = ${b.branchId}`)[0]!;
  const id = await bookTrainerSession(owner, b, {
    memberId: w.memberId,
    staffId: w.trainer.staffId!,
    profileId: profile['id'] as string,
    typeId: w.typeId,
    periodId: w.periodId,
    packageId: w.packageId,
    startsAt,
    minutes: 60,
    accountId: w.trainer.accountId,
  });
  await owner`
    update app.appointments
       set status = 'cancelled', cancelled_at = now(), cancel_reason = 'test', cancel_return_credit = ${returnCredit}
     where id = ${id}`;
  return id;
}

type ReqSpec = {
  kind?: 'free_workout' | 'no_charge_cancel';
  memberId: string;
  appointmentId?: string | null;
  workoutKind?: 'personal' | 'couples' | null;
  coupleId?: string | null;
  requestedBy: string;
  requestedRole?: string;
  reason?: string;
  state?: 'open' | 'approved' | 'rejected' | 'withdrawn';
  decidedBy?: string | null;
  decidedRole?: string | null;
  saleId?: string | null;
};

/** One credit_requests row on `q`; defaults make an open no-charge request for the world's cancelled session. */
async function insertRequest(q: postgres.Sql | Tx, b: Branch, s: ReqSpec, id = randomUUID()): Promise<string> {
  const kind = s.kind ?? 'no_charge_cancel';
  const state = s.state ?? 'open';
  const decided = state === 'approved' || state === 'rejected';
  const appointmentId = s.appointmentId === undefined ? null : s.appointmentId;
  const workoutKind = s.workoutKind === undefined ? (kind === 'free_workout' ? 'personal' : null) : s.workoutKind;
  await q`
    insert into app.credit_requests
      (id, organization_id, branch_id, kind, member_id, couple_id, workout_kind, appointment_id,
       requested_by_staff_id, requested_role, reason, state, decided_by_staff_id, decided_role, decided_at, sale_id)
    values (${id}, ${b.orgId}, ${b.branchId}, ${kind}, ${s.memberId}, ${s.coupleId ?? null}, ${workoutKind},
            ${appointmentId}, ${s.requestedBy}, ${s.requestedRole ?? 'trainer'}, ${s.reason ?? 'the trainer cancelled'},
            ${state}, ${decided ? (s.decidedBy ?? null) : null}, ${decided ? (s.decidedRole ?? 'manager') : null},
            ${decided ? new Date() : null}, ${s.saleId ?? null})`;
  return id;
}

/** The request as `actor` files it: requested_by and requested_role follow the actor unless overridden. */
const fileAs = (w: World, actor: Actor, over: Partial<ReqSpec> = {}): ReqSpec => ({
  memberId: w.memberId,
  appointmentId: w.appointmentId,
  requestedBy: actor.staffId!,
  requestedRole: actor.role,
  ...over,
});

/** An open no-charge request written by the owner for the world's cancelled session. */
const openNoCharge = (w: World, over: Partial<ReqSpec> = {}) =>
  insertRequest(owner, w.b, {
    memberId: w.memberId,
    appointmentId: w.appointmentId,
    requestedBy: w.trainer.staffId!,
    ...over,
  });

/** An open free-workout request written by the owner. */
const openFree = async (b: Branch, memberId: string, requestedBy: string, requestedRole = 'receptionist') =>
  insertRequest(owner, b, { kind: 'free_workout', memberId, requestedBy, requestedRole, reason: 'goodwill' });

/**
 * A sale of one workout (one package, one opening entry), committed: what an approved free workout points at. By
 * default a free-workout sale of the member, sold by a staff member of its own; `soldBy` names the seller, `source`
 * 'sale' makes it an ordinary list-price sale instead.
 */
async function freeSale(
  b: Branch,
  memberId: string,
  opts: { soldBy?: string; source?: 'free_workout' | 'sale' } = {},
): Promise<string> {
  const saleId = randomUUID();
  const staffId = opts.soldBy ?? (await seedStaff(b.orgId));
  const operationId = await seedOperation(b);
  const source = opts.source ?? 'free_workout';
  const [price] = await owner`
    select id, price_minor, size, level from app.package_prices
     where branch_id = ${b.branchId} and kind = 'personal' and retired_at is null order by size limit 1`;
  const size = source === 'sale' ? (price!['size'] as number) : 1;
  await owner.begin(async (tx) => {
    if (source === 'sale') {
      await tx`
        insert into app.package_sales
          (id, organization_id, branch_id, source, kind, size, level, price_minor, price_id, sold_on, member_id,
           sold_by_staff_id)
        values (${saleId}, ${b.orgId}, ${b.branchId}, 'sale', 'personal', ${size}, ${price!['level'] as number},
                ${price!['price_minor'] as string}, ${price!['id'] as string}, '2026-11-02', ${memberId}, ${staffId})`;
    } else {
      await tx`
        insert into app.package_sales
          (id, organization_id, branch_id, source, kind, size, level, price_minor, price_id, sold_on, member_id,
           sold_by_staff_id, reason)
        values (${saleId}, ${b.orgId}, ${b.branchId}, 'free_workout', 'personal', 1, null, 0, null, '2026-11-02',
                ${memberId}, ${staffId}, 'goodwill')`;
    }
    const packageId = randomUUID();
    await tx`
      insert into app.workout_packages
        (id, organization_id, branch_id, member_id, count, used, source, entered_by_staff_id, kind, sale_id)
      values (${packageId}, ${b.orgId}, ${b.branchId}, ${memberId}, ${size}, 0, 'consultant_entry', ${staffId},
              'personal', ${saleId})`;
    await tx`
      insert into app.credit_ledger
        (organization_id, branch_id, member_id, package_id, entry_kind, delta, reason, actor_staff_id, actor_role,
         operation_id)
      values (${b.orgId}, ${b.branchId}, ${memberId}, ${packageId}, 'opening', ${size}, 'free workout', ${staffId},
              'consultant', ${operationId})`;
  });
  return saleId;
}

/** Two members who share a trainer, linked as a couple. */
async function couple(b: Branch, trainerStaffId: string) {
  const A = await seedMember(b);
  const B = await seedMember(b);
  await assignTrainer(b, A.memberId, trainerStaffId);
  await assignTrainer(b, B.memberId, trainerStaffId);
  const c = await linkCouple(b, A.memberId, B.memberId);
  return { A: A.memberId, B: B.memberId, coupleId: c.coupleId };
}

/** Approves (or rejects) the request as the actor, returning the rows the update touched. */
function decide(b: Branch, actor: Actor, id: string, state: 'approved' | 'rejected', extra: { saleId?: string } = {}) {
  return asApi(ctxOf(b, actor), async (tx) => {
    const rows = await tx`
      update app.credit_requests
         set state = ${state}, decided_by_staff_id = ${actor.staffId!}, decided_role = ${actor.role},
             decided_at = now(), decision_note = 'ok', sale_id = ${extra.saleId ?? null}
       where id = ${id}
       returning state, version`;
    return rows as unknown as { state: string; version: number }[];
  });
}

function withdraw(b: Branch, actor: Actor, id: string) {
  return asApi(ctxOf(b, actor), async (tx) => {
    const rows = await tx`update app.credit_requests set state = 'withdrawn' where id = ${id} returning state, version`;
    return rows as unknown as { state: string; version: number }[];
  });
}

describe('credit_requests: insert', () => {
  it('a trainer files a no-charge request for their own cancelled session; a receptionist and a manager cannot', async () => {
    const w = await world();
    await dry(w.b, w.trainer, (tx) => insertRequest(tx, w.b, fileAs(w, w.trainer)));
    const receptionist = await staffOf(w.b, 'receptionist');
    await expectSqlState(dry(w.b, receptionist, (tx) => insertRequest(tx, w.b, fileAs(w, receptionist))), '42501');
    const manager = await staffOf(w.b, 'manager');
    await expectSqlState(dry(w.b, manager, (tx) => insertRequest(tx, w.b, fileAs(w, manager))), '42501');
    const vice = await staffOf(w.b, 'vice_manager');
    await dry(w.b, vice, (tx) => insertRequest(tx, w.b, fileAs(w, vice)));
  });

  it('a receptionist files a free workout; a manager cannot, and neither can a vice manager', async () => {
    const w = await world();
    const free = (a: Actor): ReqSpec => ({
      kind: 'free_workout',
      memberId: w.memberId,
      requestedBy: a.staffId!,
      requestedRole: a.role,
      reason: 'goodwill',
    });
    const receptionist = await staffOf(w.b, 'receptionist');
    await dry(w.b, receptionist, (tx) => insertRequest(tx, w.b, free(receptionist)));
    const manager = await staffOf(w.b, 'manager');
    await expectSqlState(dry(w.b, manager, (tx) => insertRequest(tx, w.b, free(manager))), '42501');
    const vice = await staffOf(w.b, 'vice_manager');
    await expectSqlState(dry(w.b, vice, (tx) => insertRequest(tx, w.b, free(vice))), '42501');
  });

  it('requested_by_staff_id must be the context staff and requested_role the context role', async () => {
    const w = await world();
    const other = await seedStaff(w.b.orgId);
    await expectSqlState(
      dry(w.b, w.trainer, (tx) => insertRequest(tx, w.b, fileAs(w, w.trainer, { requestedBy: other }))),
      '42501',
    );
    await expectSqlState(
      dry(w.b, w.trainer, (tx) => insertRequest(tx, w.b, fileAs(w, w.trainer, { requestedRole: 'consultant' }))),
      '42501',
    );
  });

  it('a request is filed open and undecided', async () => {
    const w = await world();
    const manager = await staffOf(w.b, 'manager');
    await expectSqlState(
      dry(w.b, w.trainer, (tx) =>
        insertRequest(tx, w.b, fileAs(w, w.trainer, { state: 'rejected', decidedBy: manager.staffId! })),
      ),
      '42501',
    );
    await expectSqlState(
      dry(w.b, w.trainer, (tx) =>
        insertRequest(tx, w.b, fileAs(w, w.trainer, { state: 'withdrawn' })),
      ),
      '42501',
    );
  });

  it('row checks: kind decides which of workout_kind and appointment_id is set; the reason is bounded', async () => {
    const w = await world();
    const bad = (s: Partial<ReqSpec>, name: string) =>
      expectSqlState(insertRequest(owner, w.b, { ...fileAs(w, w.trainer), ...s }), '23514', name);
    await bad({ appointmentId: null }, 'credit_requests_kind_shape_check');
    await bad({ workoutKind: 'personal' }, 'credit_requests_kind_shape_check');
    await bad({ kind: 'free_workout', appointmentId: null, workoutKind: null }, 'credit_requests_kind_shape_check');
    await bad({ kind: 'free_workout', workoutKind: 'personal' }, 'credit_requests_kind_shape_check');
    await bad({ reason: '   ' }, 'credit_requests_reason_check');
    await bad({ reason: 'x'.repeat(501) }, 'credit_requests_reason_check');
    await bad({ kind: 'free_workout', appointmentId: null, workoutKind: 'couples' }, 'credit_requests_couple_check');
  });

  it('no-charge: the session must be a cancelled workout of this member that kept the credit and has an unreturned consume', async () => {
    const w = await world();
    const file = (over: Partial<ReqSpec> = {}) =>
      dry(w.b, w.trainer, (tx) => insertRequest(tx, w.b, fileAs(w, w.trainer, over)));

    // not cancelled
    const live = await bookTrainerSession(owner, w.b, {
      memberId: w.memberId,
      staffId: w.trainer.staffId!,
      profileId: w.trainer.profileId,
      typeId: w.typeId,
      periodId: w.periodId,
      packageId: w.packageId,
      startsAt: '2027-01-03T12:00:00+02:00',
      minutes: 60,
      accountId: w.trainer.accountId,
    });
    await expectRule(file({ appointmentId: live }), 'INVALID_REQUEST');

    // cancelled with the credit returned
    const returned = await session(w.b, w, '2027-01-03T14:00:00+02:00', true);
    await expectRule(file({ appointmentId: returned }), 'INVALID_REQUEST');

    // another member
    const stranger = await seedMember(w.b);
    await expectRule(file({ memberId: stranger.memberId }), 'INVALID_REQUEST');

    // the workout already came back by a ledger return
    const back = await session(w.b, w, '2027-01-03T16:00:00+02:00', false);
    const [consume] = await owner`select id, package_id from app.credit_ledger where appointment_id = ${back} and entry_kind = 'consume'`;
    await owner.begin(async (tx) => {
      await tx`
        insert into app.credit_ledger
          (organization_id, branch_id, member_id, package_id, appointment_id, entry_kind, delta, reverses_entry_id,
           reason, actor_role, operation_id)
        values (${w.b.orgId}, ${w.b.branchId}, ${w.memberId}, ${consume!['package_id'] as string}, ${back}, 'return', 1,
                ${consume!['id'] as string}, 'back', 'manager', ${await seedOperation(w.b)})`;
      await tx`update app.workout_packages set used = used - 1 where id = ${consume!['package_id'] as string}`;
    });
    await expectRule(file({ appointmentId: back }), 'INVALID_REQUEST');

    // a trainer who is not the session's provider
    const other = await trainerActor(w.b);
    await expectRule(
      dry(w.b, other, (tx) => insertRequest(tx, w.b, fileAs(w, other))),
      'FORBIDDEN',
    );
  });

  it('a caller who may not file the request learns nothing about the session (policy before the row checks)', async () => {
    const w = await world();
    const receptionist = await staffOf(w.b, 'receptionist');
    const live = await bookTrainerSession(owner, w.b, {
      memberId: w.memberId,
      staffId: w.trainer.staffId!,
      profileId: w.trainer.profileId,
      typeId: w.typeId,
      periodId: w.periodId,
      packageId: w.packageId,
      startsAt: '2027-01-03T12:00:00+02:00',
      minutes: 60,
      accountId: w.trainer.accountId,
    });
    // a live session and a cancelled one answer alike: 42501, never INVALID_REQUEST
    for (const appointmentId of [live, w.appointmentId]) {
      await expectSqlState(
        dry(w.b, receptionist, (tx) => insertRequest(tx, w.b, fileAs(w, receptionist, { appointmentId }))),
        '42501',
      );
    }
    // a row naming another branch than the context
    const otherBranch = await seedBranch();
    const trainer = await staffOf(otherBranch, 'trainer');
    await expectSqlState(dry(otherBranch, trainer, (tx) => insertRequest(tx, w.b, fileAs(w, trainer))), '42501');
  });

  it('couples: a free workout of couples kind needs the couple the member belongs to', async () => {
    const w = await world();
    const c = await couple(w.b, w.trainer.staffId!);
    const receptionist = await staffOf(w.b, 'receptionist');
    const free = (over: Partial<ReqSpec>): ReqSpec => ({
      kind: 'free_workout',
      memberId: c.A,
      workoutKind: 'couples',
      coupleId: c.coupleId,
      requestedBy: receptionist.staffId!,
      requestedRole: 'receptionist',
      reason: 'goodwill',
      ...over,
    });
    await dry(w.b, receptionist, (tx) => insertRequest(tx, w.b, free({})));
    await expectRule(dry(w.b, receptionist, (tx) => insertRequest(tx, w.b, free({ memberId: w.memberId }))), 'INVALID_REQUEST');
  });

  it('at most one open no-charge request per appointment', async () => {
    const w = await world();
    await openNoCharge(w);
    await expectSqlState(openNoCharge(w), '23505', 'credit_requests_open_no_charge_key');
  });
});

describe('credit_requests: decisions', () => {
  it('a manager approves a trainer no-charge request and the version bumps', async () => {
    const w = await world();
    const id = await openNoCharge(w);
    const manager = await staffOf(w.b, 'manager');
    const rows = await decide(w.b, manager, id, 'approved');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ state: 'approved', version: 2 });
  });

  it('a manager rejects a request', async () => {
    const w = await world();
    const id = await openNoCharge(w);
    const manager = await staffOf(w.b, 'manager');
    expect((await decide(w.b, manager, id, 'rejected'))[0]).toMatchObject({ state: 'rejected' });
  });

  it('a vice manager cannot decide a no-charge request but approves a free-workout request', async () => {
    const w = await world();
    const vice = await staffOf(w.b, 'vice_manager');
    const noCharge = await openNoCharge(w);
    expect(await decide(w.b, vice, noCharge, 'approved')).toHaveLength(0);
    const [still] = await owner`select state from app.credit_requests where id = ${noCharge}`;
    expect(still!['state']).toBe('open');

    const receptionist = await staffOf(w.b, 'receptionist');
    const free = await openFree(w.b, w.memberId, receptionist.staffId!);
    const saleId = await freeSale(w.b, w.memberId, { soldBy: vice.staffId! });
    const rows = await decide(w.b, vice, free, 'approved', { saleId });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ state: 'approved' });
  });

  it('a request that carries a sale is an approved free workout, and an approved free workout carries one', async () => {
    const w = await world();
    const vice = await staffOf(w.b, 'vice_manager');
    const receptionist = await staffOf(w.b, 'receptionist');
    const free = await openFree(w.b, w.memberId, receptionist.staffId!);
    await expectSqlState(decide(w.b, vice, free, 'approved'), '23514', 'credit_requests_sale_check');
    const manager = await staffOf(w.b, 'manager');
    const noCharge = await openNoCharge(w);
    const saleId = await freeSale(w.b, w.memberId);
    await expectSqlState(decide(w.b, manager, noCharge, 'approved', { saleId }), '23514', 'credit_requests_sale_check');
  });

  it('approving a free workout needs a sale that fits: a free-workout sale of this member, sold by the decider', async () => {
    const w = await world();
    const vice = await staffOf(w.b, 'vice_manager');
    const receptionist = await staffOf(w.b, 'receptionist');
    const free = await openFree(w.b, w.memberId, receptionist.staffId!);
    const stranger = await seedMember(w.b);
    // another member's free-workout sale
    const othersSale = await freeSale(w.b, stranger.memberId, { soldBy: vice.staffId! });
    await expectRule(decide(w.b, vice, free, 'approved', { saleId: othersSale }), 'INVALID_REQUEST');
    // an ordinary sale of this member
    const listSale = await freeSale(w.b, w.memberId, { soldBy: vice.staffId!, source: 'sale' });
    await expectRule(decide(w.b, vice, free, 'approved', { saleId: listSale }), 'INVALID_REQUEST');
    // a free-workout sale of this member that somebody else sold
    const foreign = await freeSale(w.b, w.memberId, { soldBy: await seedStaff(w.b.orgId) });
    await expectRule(decide(w.b, vice, free, 'approved', { saleId: foreign }), 'INVALID_REQUEST');
    // a sale of another branch
    const elsewhere = await seedBranchIn(w.b.orgId);
    const alien = await seedMember(elsewhere);
    const alienSale = await freeSale(elsewhere, alien.memberId, { soldBy: vice.staffId! });
    await expectRule(decide(w.b, vice, free, 'approved', { saleId: alienSale }), 'INVALID_REQUEST');
    const [still] = await owner`select state from app.credit_requests where id = ${free}`;
    expect(still!['state']).toBe('open');
    // the right one goes through
    const mine = await freeSale(w.b, w.memberId, { soldBy: vice.staffId! });
    expect(await decide(w.b, vice, free, 'approved', { saleId: mine })).toHaveLength(1);
  });

  it('a caller who may not decide gets the policy refusal, not a sale-fit answer', async () => {
    const w = await world();
    const receptionist = await staffOf(w.b, 'receptionist');
    const free = await openFree(w.b, w.memberId, receptionist.staffId!);
    const stranger = await seedMember(w.b);
    const mismatched = await freeSale(w.b, stranger.memberId, { soldBy: receptionist.staffId! });
    const approveAs = (actor: Actor, decidedBy: string, decidedRole: string) =>
      asApi(ctxOf(w.b, actor), (tx) =>
        tx`update app.credit_requests
              set state = 'approved', decided_by_staff_id = ${decidedBy}, decided_role = ${decidedRole},
                  decided_at = now(), sale_id = ${mismatched}
            where id = ${free}`,
      );
    // the requester (no decide permission) names someone else as decider, or themselves
    await expectSqlState(approveAs(receptionist, await seedStaff(w.b.orgId), 'manager'), '42501');
    await expectSqlState(approveAs(receptionist, receptionist.staffId!, 'receptionist'), '42501');
    // a decider who names the wrong staff member or role gets the same refusal
    const vice = await staffOf(w.b, 'vice_manager');
    await expectSqlState(approveAs(vice, receptionist.staffId!, 'vice_manager'), '42501');
    await expectSqlState(approveAs(vice, vice.staffId!, 'manager'), '42501');
    // while a real decider with the same bad sale still hears INVALID_REQUEST
    await expectRule(approveAs(vice, vice.staffId!, 'vice_manager'), 'INVALID_REQUEST');
  });

  it('a couples free workout needs a sale of that couple; a personal request needs a personal one', async () => {
    const w = await world();
    const vice = await staffOf(w.b, 'vice_manager');
    const receptionist = await staffOf(w.b, 'receptionist');
    const c = await couple(w.b, w.trainer.staffId!);
    const couplesReq = await insertRequest(owner, w.b, {
      kind: 'free_workout', memberId: c.A, workoutKind: 'couples', coupleId: c.coupleId,
      requestedBy: receptionist.staffId!, requestedRole: 'receptionist', reason: 'goodwill',
    });
    // a personal free-workout sale of the member does not fit a couples request
    const personal = await freeSale(w.b, c.A, { soldBy: vice.staffId! });
    await expectRule(decide(w.b, vice, couplesReq, 'approved', { saleId: personal }), 'INVALID_REQUEST');
  });

  it('one sale approves one request', async () => {
    const w = await world();
    const vice = await staffOf(w.b, 'vice_manager');
    const receptionist = await staffOf(w.b, 'receptionist');
    const first = await openFree(w.b, w.memberId, receptionist.staffId!);
    const second = await openFree(w.b, w.memberId, receptionist.staffId!);
    const saleId = await freeSale(w.b, w.memberId, { soldBy: vice.staffId! });
    expect(await decide(w.b, vice, first, 'approved', { saleId })).toHaveLength(1);
    await expectSqlState(decide(w.b, vice, second, 'approved', { saleId }), '23505', 'credit_requests_sale_key');
  });

  it('nobody decides their own request (decided_by_staff_id must differ from requested_by_staff_id)', async () => {
    const w = await world();
    const vice = await staffOf(w.b, 'vice_manager');
    // a requester who later gained the power to decide
    const id = await openFree(w.b, w.memberId, vice.staffId!, 'vice_manager');
    const saleId = await freeSale(w.b, w.memberId, { soldBy: vice.staffId! });
    await expectSqlState(decide(w.b, vice, id, 'approved', { saleId }), '23514', 'credit_requests_decider_check');
    await expectSqlState(decide(w.b, vice, id, 'rejected'), '23514', 'credit_requests_decider_check');
  });

  it('a decision names the acting staff member and role, nobody else', async () => {
    const w = await world();
    const id = await openNoCharge(w);
    const manager = await staffOf(w.b, 'manager');
    const other = await seedStaff(w.b.orgId);
    await expectSqlState(
      asApi(ctxOf(w.b, manager), (tx) =>
        tx`update app.credit_requests set state = 'rejected', decided_by_staff_id = ${other}, decided_role = 'manager',
                  decided_at = now() where id = ${id}`,
      ),
      '42501',
    );
    await expectSqlState(
      asApi(ctxOf(w.b, manager), (tx) =>
        tx`update app.credit_requests set state = 'rejected', decided_by_staff_id = ${manager.staffId!},
                  decided_role = 'trainer', decided_at = now() where id = ${id}`,
      ),
      '42501',
    );
  });

  it('a decision row is whole: decided_* are set for approved and rejected and null otherwise', async () => {
    const w = await world();
    await expectSqlState(
      insertRequest(owner, w.b, {
        memberId: w.memberId,
        appointmentId: w.appointmentId,
        requestedBy: w.trainer.staffId!,
        state: 'approved',
        decidedBy: null,
      }),
      '23514',
      'credit_requests_decision_check',
    );
    const manager = await staffOf(w.b, 'manager');
    await expectSqlState(
      owner`
        insert into app.credit_requests
          (organization_id, branch_id, kind, member_id, appointment_id, requested_by_staff_id, requested_role, reason,
           state, decided_by_staff_id, decided_role, decided_at)
        values (${w.b.orgId}, ${w.b.branchId}, 'no_charge_cancel', ${w.memberId}, ${w.appointmentId},
                ${w.trainer.staffId!}, 'trainer', 'x', 'withdrawn', ${manager.staffId!}, 'manager', now())`,
      '23514',
      'credit_requests_decision_check',
    );
  });
});

describe('credit_requests: state machine', () => {
  it('only the decision columns change on an open request', async () => {
    const w = await world();
    const id = await openNoCharge(w);
    const trainer = w.trainer;
    for (const set of [
      (tx: Tx) => tx`update app.credit_requests set reason = 'other' where id = ${id}`,
      (tx: Tx) => tx`update app.credit_requests set requested_role = 'consultant' where id = ${id}`,
      (tx: Tx) => tx`update app.credit_requests set member_id = ${randomUUID()} where id = ${id}`,
      (tx: Tx) => tx`update app.credit_requests set appointment_id = ${randomUUID()} where id = ${id}`,
      (tx: Tx) => tx`update app.credit_requests set expires_on = '2027-01-01' where id = ${id}`,
    ]) {
      await expectRule(asApi(ctxOf(w.b, trainer), set), 'FORBIDDEN');
    }
    const manager = await staffOf(w.b, 'manager');
    await expectRule(
      asApi(ctxOf(w.b, manager), (tx) =>
        tx`update app.credit_requests set state = 'approved', decided_by_staff_id = ${manager.staffId!},
                  decided_role = 'manager', decided_at = now(), reason = 'edited' where id = ${id}`,
      ),
      'FORBIDDEN',
    );
  });

  it('a closed request is immutable, for anyone, and nobody deletes a request', async () => {
    const w = await world();
    const manager = await staffOf(w.b, 'manager');
    const id = await openNoCharge(w);
    await decide(w.b, manager, id, 'approved');
    await expectRule(owner`update app.credit_requests set decision_note = 'late' where id = ${id}`, 'APPEND_ONLY');
    await expectRule(owner`update app.credit_requests set state = 'rejected' where id = ${id}`, 'APPEND_ONLY');
    await expectRule(owner`delete from app.credit_requests where id = ${id}`, 'APPEND_ONLY');
    const open = await openNoCharge(await world());
    await expectRule(owner`delete from app.credit_requests where id = ${open}`, 'APPEND_ONLY');
    await expectSqlState(
      asApi(ctxOf(w.b, manager), (tx) => tx`delete from app.credit_requests where id = ${id}`),
      '42501',
    );
  });

  it('state never goes back to open', async () => {
    const w = await world();
    const id = await openNoCharge(w);
    const manager = await staffOf(w.b, 'manager');
    await expectSqlState(
      asApi(ctxOf(w.b, manager), (tx) => tx`update app.credit_requests set state = 'open' where id = ${id}`),
      '42501',
    );
  });
});

describe('credit_requests: withdraw', () => {
  it('the requester withdraws their own open request', async () => {
    const w = await world();
    const id = await openNoCharge(w);
    const rows = await withdraw(w.b, w.trainer, id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ state: 'withdrawn', version: 2 });
  });

  it("nobody else withdraws it, not another trainer and not a manager who may decide it", async () => {
    const w = await world();
    const id = await openNoCharge(w);
    const other = await trainerActor(w.b);
    expect(await withdraw(w.b, other, id)).toHaveLength(0);
    const manager = await staffOf(w.b, 'manager');
    await expectSqlState(withdraw(w.b, manager, id), '42501');
    const [row] = await owner`select state from app.credit_requests where id = ${id}`;
    expect(row!['state']).toBe('open');
  });

  it('only while open', async () => {
    const w = await world();
    const id = await openNoCharge(w);
    await decide(w.b, await staffOf(w.b, 'manager'), id, 'rejected');
    expect(await withdraw(w.b, w.trainer, id)).toHaveLength(0);
    const [row] = await owner`select state from app.credit_requests where id = ${id}`;
    expect(row!['state']).toBe('rejected');
  });

  it('only with the request permission for that kind in the acting role (D314)', async () => {
    const w = await world();
    const id = await openNoCharge(w);
    // the requester also holds manager; acting as manager they have no credits.request_no_charge
    await owner`
      insert into app.staff_role_grants (organization_id, branch_id, staff_id, role, can_read, can_write)
      values (${w.b.orgId}, ${w.b.branchId}, ${w.trainer.staffId!}, 'manager', true, true)`;
    await expectSqlState(withdraw(w.b, { ...w.trainer, role: 'manager' }, id), '42501');
    // the role removed altogether: no live grant
    await owner`update app.staff_role_grants set can_write = false where staff_id = ${w.trainer.staffId!} and role = 'trainer'`;
    expect(await withdraw(w.b, w.trainer, id)).toHaveLength(0);
    const [row] = await owner`select state from app.credit_requests where id = ${id}`;
    expect(row!['state']).toBe('open');
  });
});

describe('credit_requests: select', () => {
  it('the requester sees their own; deciders see their kind in the branch; others and members see none', async () => {
    const w = await world();
    const noCharge = await openNoCharge(w);
    const receptionist = await staffOf(w.b, 'receptionist');
    const free = await openFree(w.b, w.memberId, receptionist.staffId!);
    const ids = (b: Branch, actor: Actor) =>
      asApi(ctxOf(b, actor), async (tx) => {
        const r = await tx`select id::text as id from app.credit_requests where branch_id = ${b.branchId}`;
        return r.map((x) => x['id'] as string).sort();
      });
    const both = [noCharge, free].sort();

    expect(await ids(w.b, w.trainer)).toEqual([noCharge]);
    expect(await ids(w.b, receptionist)).toEqual([free]);
    expect(await ids(w.b, await staffOf(w.b, 'manager'))).toEqual(both);
    expect(await ids(w.b, await staffOf(w.b, 'vice_manager'))).toEqual([free]);
    expect(await ids(w.b, await staffOf(w.b, 'fitness_manager'))).toEqual([free]);
    expect(await ids(w.b, await trainerActor(w.b))).toEqual([]);
    expect(await ids(w.b, await staffOf(w.b, 'consultant'))).toEqual([]);
    expect(await ids(w.b, await seedMemberActor(w.b))).toEqual([]);
  });

  it('nothing crosses branches or organizations', async () => {
    const w = await world();
    await openNoCharge(w);
    const receptionist = await staffOf(w.b, 'receptionist');
    await openFree(w.b, w.memberId, receptionist.staffId!);
    const otherBranch = await seedBranch();
    const manager = await staffOf(otherBranch, 'manager');
    const count = (b: Branch, actor: Actor) =>
      asApi(ctxOf(b, actor), async (tx) => (await tx`select count(*)::int as n from app.credit_requests`)[0]!['n'] as number);
    expect(await count(otherBranch, manager)).toBe(0);
    // a manager of this branch asking from the other branch's context sees nothing of this one
    const mine = await staffOf(w.b, 'manager');
    expect(await asApi({ orgId: w.b.orgId, branchId: w.b.branchId, actor: mine }, async (tx) =>
      (await tx`select count(*)::int as n from app.credit_requests`)[0]!['n'] as number)).toBe(2);
  });
});

/** The ledger row that returns a session's workout to its package, written as `actor`, linked to `requestId`. */
function linkedReturn(w: World, actor: Actor, appointmentId: string, requestId: string | null, operationId: string) {
  return async (tx: Tx) => {
    const [consume] = await tx`
      select id, package_id from app.credit_ledger where appointment_id = ${appointmentId} and entry_kind = 'consume'`;
    await tx`update app.workout_packages set used = used - 1 where id = ${consume!['package_id'] as string}`;
    await tx`
      insert into app.credit_ledger
        (organization_id, branch_id, member_id, package_id, appointment_id, entry_kind, delta, reverses_entry_id,
         reason, actor_user_id, actor_staff_id, actor_role, operation_id, credit_request_id)
      values (${w.b.orgId}, ${w.b.branchId}, ${w.memberId}, ${consume!['package_id'] as string}, ${appointmentId},
              'return', 1, ${consume!['id'] as string}, 'no charge', ${actor.accountId}, ${actor.staffId!}, ${actor.role},
              ${operationId}, ${requestId})`;
  };
}

describe('credit_ledger: the approved-return path', () => {
  it('a return linked to an approved no-charge request for that appointment is accepted though the cancel kept the credit', async () => {
    const w = await world();
    const manager = await staffOf(w.b, 'manager');
    const id = await openNoCharge(w);
    const operationId = await seedOperation(w.b);
    await asApi(ctxOf(w.b, manager), async (tx) => {
      await tx`
        update app.credit_requests set state = 'approved', decided_by_staff_id = ${manager.staffId!},
               decided_role = 'manager', decided_at = now() where id = ${id}`;
      await linkedReturn(w, manager, w.appointmentId, id, operationId)(tx);
    });
    const [pkg] = await owner`select used from app.workout_packages where id = ${w.packageId}`;
    expect(pkg!['used']).toBe(0);
    const [led] = await owner`select credit_request_id::text as r from app.credit_ledger where entry_kind = 'return' and appointment_id = ${w.appointmentId}`;
    expect(led!['r']).toBe(id);
  });

  it('the cancelled appointment is not touched by the approval', async () => {
    const w = await world();
    const manager = await staffOf(w.b, 'manager');
    const id = await openNoCharge(w);
    const [before] = await owner`select version, cancel_return_credit from app.appointments where id = ${w.appointmentId}`;
    await decide(w.b, manager, id, 'approved');
    const [after] = await owner`select version, cancel_return_credit from app.appointments where id = ${w.appointmentId}`;
    expect(after).toEqual(before);
    // and app_api still cannot flip it
    await expectRule(
      asApi(ctxOf(w.b, manager), (tx) => tx`update app.appointments set cancel_return_credit = true where id = ${w.appointmentId}`),
      'APPOINTMENT_CANCELLED',
    );
  });

  it('linked to an open, a rejected or another appointment request it raises LEDGER_MISMATCH', async () => {
    const w = await world();
    const manager = await staffOf(w.b, 'manager');
    const operationId = await seedOperation(w.b);
    const run = (requestId: string) =>
      asApi(ctxOf(w.b, manager), linkedReturn(w, manager, w.appointmentId, requestId, operationId));

    const open = await openNoCharge(w);
    await expectRule(run(open), 'LEDGER_MISMATCH');

    // a request about another appointment of this branch, approved
    const second = await session(w.b, w, '2027-01-03T12:00:00+02:00', false);
    const approvedOther = await insertRequest(owner, w.b, {
      memberId: w.memberId,
      appointmentId: second,
      requestedBy: w.trainer.staffId!,
      state: 'approved',
      decidedBy: manager.staffId!,
    });
    await expectRule(run(approvedOther), 'LEDGER_MISMATCH');

    // rejected
    await owner`update app.credit_requests set state = 'rejected', decided_by_staff_id = ${manager.staffId!},
                decided_role = 'manager', decided_at = now() where id = ${open}`;
    await expectRule(run(open), 'LEDGER_MISMATCH');
  });

  it('a free-workout request cannot back a return', async () => {
    const w = await world();
    const manager = await staffOf(w.b, 'manager');
    const receptionist = await staffOf(w.b, 'receptionist');
    const operationId = await seedOperation(w.b);
    const saleId = await freeSale(w.b, w.memberId);
    const id = await insertRequest(owner, w.b, {
      kind: 'free_workout',
      memberId: w.memberId,
      requestedBy: receptionist.staffId!,
      requestedRole: 'receptionist',
      state: 'approved',
      decidedBy: manager.staffId!,
      saleId,
    });
    await expectRule(
      asApi(ctxOf(w.b, manager), linkedReturn(w, manager, w.appointmentId, id, operationId)),
      'LEDGER_MISMATCH',
    );
  });

  it('an unlinked return keeps today\'s rule: the cancel must have chosen to return the credit', async () => {
    const w = await world();
    const manager = await staffOf(w.b, 'manager');
    const operationId = await seedOperation(w.b);
    await expectRule(
      asApi(ctxOf(w.b, manager), linkedReturn(w, manager, w.appointmentId, null, operationId)),
      'LEDGER_MISMATCH',
    );
    const returned = await session(w.b, w, '2027-01-03T14:00:00+02:00', true);
    await asApi(ctxOf(w.b, manager), linkedReturn(w, manager, returned, null, operationId));
  });

  it('only a return carries a request, and each member returns once per request', async () => {
    const w = await world();
    const id = await openNoCharge(w);
    const [consume] = await owner`select id, package_id from app.credit_ledger where appointment_id = ${w.appointmentId} and entry_kind = 'consume'`;
    const second = await session(w.b, w, '2027-01-03T12:00:00+02:00', false);
    const [consume2] = await owner`select id, package_id from app.credit_ledger where appointment_id = ${second} and entry_kind = 'consume'`;
    const row = (appointment: string, consumeRow: Record<string, unknown>, requestId: string | null, kind = 'return') =>
      owner.begin(async (tx) => {
        await tx`
          insert into app.credit_ledger
            (organization_id, branch_id, member_id, package_id, appointment_id, entry_kind, delta, reverses_entry_id,
             reason, actor_role, operation_id, credit_request_id)
          values (${w.b.orgId}, ${w.b.branchId}, ${w.memberId}, ${consumeRow['package_id'] as string}, ${appointment},
                  ${kind}, ${kind === 'return' ? 1 : -1}, ${kind === 'return' ? (consumeRow['id'] as string) : null},
                  'x', 'manager', ${await seedOperation(w.b)}, ${requestId})`;
        await tx`update app.workout_packages set used = used - 1 where id = ${consumeRow['package_id'] as string}`;
      });
    await expectSqlState(row(w.appointmentId, consume!, id, 'consume'), '23514', 'credit_ledger_request_return_check');
    await row(w.appointmentId, consume!, id);
    // the same member, the same request, another appointment: the owner is not guarded, the unique index is
    await expectSqlState(row(second, consume2!, id), '23505', 'credit_ledger_request_member_key');
  });
});

describe('credit_ledger: a couples session', () => {
  /** A cancelled couples session of a linked pair (member_id = member_a), one consume per partner, credit kept. */
  async function couplesSession(w: World) {
    const A = await seedMember(w.b);
    const B = await seedMember(w.b);
    await assignTrainer(w.b, A.memberId, w.trainer.staffId!);
    await assignTrainer(w.b, B.memberId, w.trainer.staffId!);
    const c = await linkCouple(w.b, A.memberId, B.memberId);
    const packages = await seedCouplesPackage(w.b, c.memberA, c.memberB, { count: 3 });
    const typeId = await seedType(w.b, 'couples_session', 60);
    const operationId = await seedOperation(w.b);
    const id = randomUUID();
    await owner.begin(async (tx) => {
      await tx`
        insert into app.appointments
          (id, organization_id, branch_id, member_id, partner_member_id, couple_id, provider_staff_id,
           provider_profile_id, appointment_type_id, kind, starts_at, ends_at, availability_period_id,
           type_name_he_snapshot, type_name_en_snapshot, color_snapshot, duration_minutes, created_by_account_id,
           created_by_staff_id, created_by_role)
        select ${id}, ${w.b.orgId}, ${w.b.branchId}, ${c.memberA}, ${c.memberB}, ${c.coupleId}, ${w.trainer.staffId!},
               ${w.trainer.profileId}, t.id, t.kind, '2027-01-03T18:00:00+02:00'::timestamptz,
               '2027-01-03T19:00:00+02:00'::timestamptz, ${w.periodId}, t.name_he, t.name_en, t.color, 60,
               ${w.trainer.accountId}, ${w.trainer.staffId!}, 'trainer'
          from app.appointment_types t where t.id = ${typeId}`;
      for (const m of [c.memberA, c.memberB]) {
        await tx`update app.workout_packages set used = used + 1 where id = ${packages[m]!}`;
        await tx`
          insert into app.credit_ledger
            (organization_id, branch_id, member_id, package_id, appointment_id, entry_kind, delta, reason,
             actor_staff_id, actor_role, operation_id)
          values (${w.b.orgId}, ${w.b.branchId}, ${m}, ${packages[m]!}, ${id}, 'consume', -1, 'booking',
                  ${w.trainer.staffId!}, 'trainer', ${operationId})`;
      }
    });
    await owner`
      update app.appointments
         set status = 'cancelled', cancelled_at = now(), cancel_reason = 'x', cancel_return_credit = false
       where id = ${id}`;
    return { ...c, appointmentId: id, packages };
  }

  it('one request covers both partners: it is accepted for the session, and a return commits for each partner', async () => {
    const w = await world();
    const s = await couplesSession(w);
    const manager = await staffOf(w.b, 'manager');
    const operationId = await seedOperation(w.b);
    const spec = (over: Partial<ReqSpec> = {}): ReqSpec => ({
      memberId: s.memberA,
      coupleId: s.coupleId,
      appointmentId: s.appointmentId,
      requestedBy: w.trainer.staffId!,
      requestedRole: 'trainer',
      ...over,
    });
    // the request names the session's member, its couple and the appointment, all three
    await expectRule(dry(w.b, w.trainer, (tx) => insertRequest(tx, w.b, spec({ coupleId: null }))), 'INVALID_REQUEST');
    await expectRule(dry(w.b, w.trainer, (tx) => insertRequest(tx, w.b, spec({ memberId: s.memberB }))), 'INVALID_REQUEST');
    const id = await asApi(ctxOf(w.b, w.trainer), (tx) => insertRequest(tx, w.b, spec()));

    await asApi(ctxOf(w.b, manager), async (tx) => {
      await tx`
        update app.credit_requests set state = 'approved', decided_by_staff_id = ${manager.staffId!},
               decided_role = 'manager', decided_at = now() where id = ${id}`;
      for (const m of [s.memberA, s.memberB]) {
        const [consume] = await tx`
          select id from app.credit_ledger where appointment_id = ${s.appointmentId} and member_id = ${m}
             and entry_kind = 'consume'`;
        await tx`update app.workout_packages set used = used - 1 where id = ${s.packages[m]!}`;
        await tx`
          insert into app.credit_ledger
            (organization_id, branch_id, member_id, package_id, appointment_id, entry_kind, delta, reverses_entry_id,
             reason, actor_user_id, actor_staff_id, actor_role, operation_id, credit_request_id)
          values (${w.b.orgId}, ${w.b.branchId}, ${m}, ${s.packages[m]!}, ${s.appointmentId}, 'return', 1,
                  ${consume!['id'] as string}, 'no charge', ${manager.accountId}, ${manager.staffId!}, 'manager',
                  ${operationId}, ${id})`;
      }
    });
    const rows = await owner`
      select member_id::text as m from app.credit_ledger where credit_request_id = ${id} order by 1`;
    expect(rows.map((r) => r['m'])).toEqual([s.memberA, s.memberB].sort());
    for (const m of [s.memberA, s.memberB]) {
      const [p] = await owner`select used from app.workout_packages where id = ${s.packages[m]!}`;
      expect(p!['used']).toBe(0);
    }
  });
});

describe('credit_ledger: policy changes', () => {
  /** An unlinked `return` for a session whose cancel chose to return the credit, as the actor, rolled back. */
  async function unlinkedReturn(w: World, actor: Actor) {
    const returned = await session(w.b, w, '2027-01-03T18:00:00+02:00', true);
    const operationId = await seedOperation(w.b);
    return dry(w.b, actor, linkedReturn(w, actor, returned, null, operationId));
  }

  it('a trainer can no longer write a return for a workout; a manager still can', async () => {
    const w = await world();
    await expectSqlState(unlinkedReturn(w, w.trainer), '42501');
    const manager = await staffOf(w.b, 'manager');
    await unlinkedReturn(w, manager);
    const vice = await staffOf(w.b, 'vice_manager');
    await expectSqlState(unlinkedReturn(w, vice), '42501');
  });

  /** A session funded by a manager override (written by the owner, like the old rows), optionally cancelled. */
  async function overrideSession(w: World, startsAt: string, cancelled: boolean) {
    const manager = await staffOf(w.b, 'manager');
    const operationId = await seedOperation(w.b);
    const profile = (await owner`select id from app.provider_profiles where staff_id = ${w.trainer.staffId!}`)[0]!;
    const appointmentId = randomUUID();
    const overrideId = randomUUID();
    const debitId = await owner.begin(async (tx) => {
      await tx`
        insert into app.appointments
          (id, organization_id, branch_id, member_id, provider_staff_id, provider_profile_id, appointment_type_id,
           kind, starts_at, ends_at, availability_period_id, availability_window_id, type_name_he_snapshot,
           type_name_en_snapshot, color_snapshot, duration_minutes, created_by_account_id, created_by_staff_id,
           created_by_role)
        select ${appointmentId}, ${w.b.orgId}, ${w.b.branchId}, ${w.memberId}, ${w.trainer.staffId!},
               ${profile['id'] as string}, t.id, t.kind, ${startsAt}::timestamptz,
               ${startsAt}::timestamptz + interval '60 minutes', ${w.periodId}, null, t.name_he, t.name_en, t.color, 60,
               ${w.trainer.accountId}, ${w.trainer.staffId!}, 'trainer'
          from app.appointment_types t where t.id = ${w.typeId}`;
      await tx`
        insert into app.credit_overrides
          (id, organization_id, branch_id, member_id, appointment_id, manager_staff_id, reason)
        values (${overrideId}, ${w.b.orgId}, ${w.b.branchId}, ${w.memberId}, ${appointmentId}, ${manager.staffId!}, 'x')`;
      const [r] = await tx`
        insert into app.credit_ledger
          (organization_id, branch_id, member_id, override_id, appointment_id, entry_kind, delta, reason,
           actor_staff_id, actor_role, operation_id)
        values (${w.b.orgId}, ${w.b.branchId}, ${w.memberId}, ${overrideId}, ${appointmentId}, 'override_consume', -1,
                'x', ${manager.staffId!}, 'manager', ${operationId})
        returning id`;
      return r!['id'] as string;
    });
    if (cancelled) {
      await owner`
        update app.appointments
           set status = 'cancelled', cancelled_at = now(), cancel_reason = 'x', cancel_return_credit = true
         where id = ${appointmentId}`;
    }
    return { manager, appointmentId, overrideId, debitId };
  }

  it('app_api no longer inserts credit_overrides or override_consume rows', async () => {
    const w = await world();
    const funded = await overrideSession(w, '2027-01-03T12:00:00+02:00', false);
    const { manager } = funded;
    // a new override for a session that has none
    const other = await session(w.b, w, '2027-01-03T14:00:00+02:00', true);
    await expectSqlState(
      dry(w.b, manager, (tx) =>
        tx`insert into app.credit_overrides
             (id, organization_id, branch_id, member_id, appointment_id, manager_staff_id, reason)
           values (${randomUUID()}, ${w.b.orgId}, ${w.b.branchId}, ${w.memberId}, ${other}, ${manager.staffId!}, 'x')`,
      ),
      '42501',
    );
    // an override that exists still cannot be debited through app_api (the owner-seeded debit exists, so only the
    // policy can be what refuses this row)
    const operationId = await seedOperation(w.b);
    await expectSqlState(
      dry(w.b, manager, (tx) =>
        tx`insert into app.credit_ledger
             (organization_id, branch_id, member_id, override_id, appointment_id, entry_kind, delta, reason,
              actor_user_id, actor_staff_id, actor_role, operation_id)
           values (${w.b.orgId}, ${w.b.branchId}, ${w.memberId}, ${funded.overrideId}, ${funded.appointmentId},
                   'override_consume', -1, 'x', ${manager.accountId}, ${manager.staffId!}, 'manager', ${operationId})`,
      ),
      '42501',
    );
  });

  it('override_return still works for the trainer of the session', async () => {
    const w = await world();
    const funded = await overrideSession(w, '2027-01-03T12:00:00+02:00', true);
    const operationId = await seedOperation(w.b);
    await dry(w.b, w.trainer, (tx) =>
      tx`insert into app.credit_ledger
           (organization_id, branch_id, member_id, override_id, appointment_id, entry_kind, delta, reverses_entry_id,
            reason, actor_user_id, actor_staff_id, actor_role, operation_id)
         values (${w.b.orgId}, ${w.b.branchId}, ${w.memberId}, ${funded.overrideId}, ${funded.appointmentId},
                 'override_return', 1, ${funded.debitId}, 'x', ${w.trainer.accountId}, ${w.trainer.staffId!}, 'trainer',
                 ${operationId})`,
    );
  });
});

/**
 * Plan 32, Task 2b (hardening from the Task 2 review): the definer helpers answer only for rows of the caller's own
 * org and branch and only to a staff actor; a withdrawal needs the requested role; a request keeps its id.
 */
describe('credit_requests: hardening', () => {
  type Q = (tx: Tx) => Promise<unknown>;

  it('the three definer helpers answer alike for an out-of-scope caller, whether the rows exist or not', async () => {
    const w = await world();
    const manager = await staffOf(w.b, 'manager');
    const requestId = await openNoCharge(w, { state: 'approved', decidedBy: manager.staffId!, decidedRole: 'manager' });
    const saleId = await freeSale(w.b, w.memberId, { soldBy: manager.staffId! });

    const problem = (b: Branch, appointmentId: string, memberId: string): Q => (tx) =>
      tx`select app.credit_request_problem(${b.orgId}, ${b.branchId}, 'no_charge_cancel', ${memberId}, null,
                                           ${appointmentId}) as v`.then((r) => r[0]!['v']);
    const fits = (b: Branch, sale: string, memberId: string): Q => (tx) =>
      tx`select app.credit_request_sale_fits(${b.orgId}, ${b.branchId}, ${sale}, 'personal', ${memberId}, null,
                                             ${manager.staffId!}) as v`.then((r) => r[0]!['v']);
    const returnAllowed = (b: Branch, request: string, appointmentId: string, memberId: string): Q => (tx) =>
      tx`select app.ledger_request_return_allowed(${request}, ${appointmentId}, ${memberId}) as v`.then(
        (r) => r[0]!['v'],
      );

    // in scope, a staff actor: the real answers
    expect(await dry(w.b, w.trainer, problem(w.b, w.appointmentId, w.memberId))).toBeNull();
    expect(await dry(w.b, manager, fits(w.b, saleId, w.memberId))).toBe(true);
    expect(await dry(w.b, manager, returnAllowed(w.b, requestId, w.appointmentId, w.memberId))).toBe(true);

    const otherOrg = await seedBranch();
    const otherBranch = await seedBranchIn(w.b.orgId);
    const callers: [string, Branch, Actor][] = [
      ['a member of the branch', w.b, await seedMemberActor(w.b)],
      ['staff of another org', otherOrg, await staffOf(otherOrg, 'manager')],
      ['staff of another branch', otherBranch, await staffOf(otherBranch, 'manager')],
    ];
    for (const [label, b, actor] of callers) {
      // the ids are the real ones of the world's branch; the context is the caller's
      const asIn = (fn: (b: Branch) => Q): Promise<unknown> => dry(b, actor, fn(w.b));
      const real = [
        await asIn((x) => problem(x, w.appointmentId, w.memberId)),
        await asIn((x) => fits(x, saleId, w.memberId)),
        await asIn((x) => returnAllowed(x, requestId, w.appointmentId, w.memberId)),
      ];
      const missing = [
        await asIn((x) => problem(x, randomUUID(), randomUUID())),
        await asIn((x) => fits(x, randomUUID(), randomUUID())),
        await asIn((x) => returnAllowed(x, randomUUID(), randomUUID(), randomUUID())),
      ];
      expect(real, label).toEqual(['INVALID_REQUEST', false, false]);
      expect(missing, label).toEqual(real);
      // the caller's own branch ids, but the context belongs to another branch (rows exist, scope differs)
      const mismatched = await dry(b, actor, problem(w.b, w.appointmentId, w.memberId));
      expect(mismatched, label).toBe('INVALID_REQUEST');
    }
  });

  it('a requester who lost the trainer grant but holds consultant cannot withdraw as consultant', async () => {
    const w = await world();
    const id = await openNoCharge(w);
    await owner`
      insert into app.staff_role_grants (organization_id, branch_id, staff_id, role, can_read, can_write)
      values (${w.b.orgId}, ${w.b.branchId}, ${w.trainer.staffId!}, 'consultant', true, true)`;
    // the consultant role also holds the request permission, so only the requested role can refuse this
    await owner`update app.staff_role_grants set revoked_at = now() where staff_id = ${w.trainer.staffId!} and role = 'trainer'`;
    await expectSqlState(withdraw(w.b, { ...w.trainer, role: 'consultant' }, id), '42501');
    const [row] = await owner`select state from app.credit_requests where id = ${id}`;
    expect(row!['state']).toBe('open');
  });

  it('a requester who holds both roles still withdraws as the role they filed in', async () => {
    const w = await world();
    const id = await openNoCharge(w);
    await owner`
      insert into app.staff_role_grants (organization_id, branch_id, staff_id, role, can_read, can_write)
      values (${w.b.orgId}, ${w.b.branchId}, ${w.trainer.staffId!}, 'consultant', true, true)`;
    const rows = await withdraw(w.b, w.trainer, id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ state: 'withdrawn' });
  });

  it('an open request keeps its id', async () => {
    const w = await world();
    const id = await openNoCharge(w);
    await expectRule(
      asApi(ctxOf(w.b, w.trainer), (tx) => tx`update app.credit_requests set id = ${randomUUID()} where id = ${id}`),
      'FORBIDDEN',
    );
    const manager = await staffOf(w.b, 'manager');
    await expectRule(
      asApi(ctxOf(w.b, manager), (tx) =>
        tx`update app.credit_requests set id = ${randomUUID()}, state = 'rejected', decided_by_staff_id = ${manager.staffId!},
                  decided_role = 'manager', decided_at = now() where id = ${id}`,
      ),
      'FORBIDDEN',
    );
  });
});

// Plan 32, Task 5: the outbox insert policy admits credit_request events for staff whose acting role holds the matching
// permission (a request permission for `created`, a decide permission for `decided`), as pending rows of the branch only.
describe('credit request outbox events', () => {
  const insertEvent = (
    b: Branch,
    eventKind: string,
    over: { state?: string; aggregateKind?: string; branch?: Branch } = {},
  ) => (tx: Tx) => tx`
    insert into app.outbox_events
      (organization_id, branch_id, aggregate_kind, aggregate_id, aggregate_version, event_kind, payload_version,
       payload, dedup_key, occurred_at, available_at, state)
    values (${(over.branch ?? b).orgId}, ${(over.branch ?? b).branchId}, ${over.aggregateKind ?? 'credit_request'},
            ${randomUUID()}, 1, ${eventKind}, 1, '{}'::jsonb, ${'dedup-' + randomUUID()}, now(), now(), ${over.state ?? 'pending'})`;

  it('created is admitted for a role holding a request permission', async () => {
    const b = await seedBranch();
    for (const role of ['trainer', 'consultant', 'receptionist'] as const) {
      const actor = await staffOf(b, role);
      await dry(b, actor, async (tx) => {
        await insertEvent(b, 'credit_request.created')(tx);
      });
    }
    // a decider that holds no request permission is no requester
    await expectSqlState(dry(b, await staffOf(b, 'manager'), insertEvent(b, 'credit_request.created')), '42501');
  });

  it('decided is admitted for a role holding a decide permission, refused for the others', async () => {
    const b = await seedBranch();
    for (const role of ['manager', 'vice_manager', 'fitness_manager'] as const) {
      const actor = await staffOf(b, role);
      await dry(b, actor, async (tx) => {
        await insertEvent(b, 'credit_request.decided')(tx);
      });
    }
    for (const role of ['trainer', 'consultant', 'receptionist'] as const) {
      const actor = await staffOf(b, role);
      await expectSqlState(dry(b, actor, insertEvent(b, 'credit_request.decided')), '42501');
    }
  });

  it('a member, another aggregate, another event kind, a non-pending row and another branch are refused', async () => {
    const b = await seedBranch();
    const other = await seedBranchIn(b.orgId);
    const trainer = await staffOf(b, 'trainer');
    const member = await seedMemberActor(b);
    await expectSqlState(dry(b, member, insertEvent(b, 'credit_request.created')), '42501');
    await expectSqlState(dry(b, trainer, insertEvent(b, 'credit_request.created', { aggregateKind: 'couple_request' })), '42501');
    await expectSqlState(dry(b, trainer, insertEvent(b, 'credit_request.withdrawn')), '42501');
    await expectSqlState(dry(b, trainer, insertEvent(b, 'credit_request.created', { state: 'processed' })), '42501');
    await expectSqlState(dry(b, trainer, insertEvent(b, 'credit_request.created', { branch: other })), '42501');
  });

  it('the worker reads role_permissions', async () => {
    const rows = await withWorker((tx) => tx`select count(*)::int as n from app.role_permissions where permission = 'requests.decide_no_charge'`);
    expect(rows[0]!['n']).toBeGreaterThan(0);
  });
});
