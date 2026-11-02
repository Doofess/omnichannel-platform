import { randomUUID } from 'node:crypto';
import type postgres from 'postgres';
import { describe, expect, it } from 'vitest';
import { asApi, expectRule, expectSqlState, owner } from './support/db.js';
import {
  actorColumns,
  assignTrainer,
  insertAppointment,
  linkCouple,
  seedBranch,
  seedCouplesPackage,
  seedManager,
  seedMember,
  seedMemberActor,
  seedOperation,
  seedPackage,
  seedPeriod,
  seedProvider,
  seedRegularHours,
  seedStaff,
  seedStaffActor,
  seedType,
  type Actor,
  type Branch,
} from './support/fixtures.js';

// Couples (plan 15, D205, D224, D225): the couple link and its same-trainer rule, couples packages, couples
// sessions with a debit per partner, and the partner-side visibility rules. Fixtures are seeded as the owner;
// the actor sessions run as app_api through asApi, like member-admin.test.ts.

// 2027-01-10 is a Sunday inside the regular hours; January is standard time in Asia/Jerusalem (+02:00).
const at = (hhmm: string): string => `2027-01-10T${hhmm}:00+02:00`;
const ctxOf = (b: Branch, actor: Actor) => ({ orgId: b.orgId, branchId: b.branchId, actor });

class Rollback extends Error {}
/** Runs `fn` as the actor and rolls the transaction back afterwards (it must not throw). */
async function dry(b: Branch, actor: Actor, fn: (tx: postgres.TransactionSql) => Promise<unknown>): Promise<void> {
  try {
    await asApi(ctxOf(b, actor), async (tx) => {
      await fn(tx);
      throw new Rollback();
    });
  } catch (e) {
    if (!(e instanceof Rollback)) throw e;
  }
}

type MemberActor = Actor & { memberId: string };
type TrainerActor = Awaited<ReturnType<typeof seedStaffActor>> & { staffId: string };

/**
 * A branch with a trainer who is an actor (account, session, provider profile, a Sunday period), two linked
 * members who are actors (A has the smaller id, the canonical member_a), a couples type and a personal type.
 */
async function world(opts: { linked?: boolean; bActive?: boolean } = {}) {
  const b = await seedBranch();
  await seedRegularHours(b);
  const trainer = (await seedStaffActor(b, 'trainer', { write: true })) as TrainerActor;
  const profileId = randomUUID();
  await owner`
    insert into app.provider_profiles (id, organization_id, branch_id, staff_id, provider_kind, enabled, whatsapp_opt_in)
    values (${profileId}, ${b.orgId}, ${b.branchId}, ${trainer.staffId}, 'trainer', true, false)`;
  const periodId = await seedPeriod(b, profileId, '2027-01-10');
  const coupleTypeId = await seedType(b, 'couples_session', 60);
  const personalTypeId = await seedType(b, 'trainer_session', 60);
  const first = await seedMemberActor(b);
  const second = await seedMemberActor(b);
  const [A, B] = (first.memberId < second.memberId ? [first, second] : [second, first]) as [MemberActor, MemberActor];
  if (opts.bActive === false) await owner`update app.member_records set active = false where id = ${B.memberId}`;
  await assignTrainer(b, A.memberId, trainer.staffId);
  await assignTrainer(b, B.memberId, trainer.staffId);
  const couple = opts.linked === false ? null : await linkCouple(b, A.memberId, B.memberId);
  const manager = await seedManager(b);
  return { b, trainer, profileId, periodId, coupleTypeId, personalTypeId, A, B, couple, manager };
}
type World = Awaited<ReturnType<typeof world>>;

type Provider = { staffId: string; profileId: string; periodId: string; accountId: string };
const ownProvider = (w: World): Provider => ({
  staffId: w.trainer.staffId,
  profileId: w.profileId,
  periodId: w.periodId,
  accountId: w.trainer.accountId,
});

/** Inserts a couples appointment for A+B (member_id = A) and returns its id. The creator comes from the context. */
async function insertCouples(
  tx: postgres.Sql | postgres.TransactionSql,
  w: World,
  startsAt: string,
  provider: Provider = ownProvider(w),
  overrides: { id?: string; partner?: string; coupleId?: string | null } = {},
): Promise<string> {
  const id = overrides.id ?? randomUUID();
  const coupleId = 'coupleId' in overrides ? overrides.coupleId : (w.couple?.coupleId ?? null);
  const creator = await actorColumns(tx, { account: provider.accountId, staff: provider.staffId, role: 'trainer' });
  await tx`
    insert into app.appointments
      (id, organization_id, branch_id, member_id, partner_member_id, couple_id, provider_staff_id,
       provider_profile_id, appointment_type_id, kind, starts_at, ends_at, availability_period_id,
       type_name_he_snapshot, type_name_en_snapshot, color_snapshot, duration_minutes,
       created_by_account_id, created_by_staff_id, created_by_role)
    select ${id}, ${w.b.orgId}, ${w.b.branchId}, ${w.A.memberId}, ${overrides.partner ?? w.B.memberId},
           ${coupleId ?? null}, ${provider.staffId}, ${provider.profileId},
           t.id, t.kind, ${startsAt}::timestamptz, ${startsAt}::timestamptz + interval '60 minutes',
           ${provider.periodId}, t.name_he, t.name_en, t.color, 60,
           ${creator.account}, ${creator.staff}, ${creator.role}
    from app.appointment_types t
    where t.organization_id = ${w.b.orgId} and t.branch_id = ${w.b.branchId} and t.id = ${w.coupleTypeId}`;
  return id;
}

/** A package debit for the member: the guarded `used` bump and the consume ledger row. */
async function consume(
  tx: postgres.Sql | postgres.TransactionSql,
  w: World,
  memberId: string,
  packageId: string,
  appointmentId: string,
  operationId: string,
): Promise<void> {
  const actor = await actorColumns(tx, { account: w.trainer.accountId, staff: w.trainer.staffId, role: 'trainer' });
  const bumped = await tx`
    update app.workout_packages set used = used + 1 where id = ${packageId} and used < count returning id`;
  if (bumped.length === 0) throw new Error('NO_CREDIT');
  await tx`
    insert into app.credit_ledger
      (organization_id, branch_id, member_id, package_id, appointment_id, entry_kind, delta, reason,
       actor_user_id, actor_staff_id, actor_role, operation_id)
    values (${w.b.orgId}, ${w.b.branchId}, ${memberId}, ${packageId}, ${appointmentId}, 'consume', -1, 'booking',
            ${actor.account}, ${actor.staff}, ${actor.role}, ${operationId})`;
}

/** A manager override that funds the member's workout on the appointment, with its override_consume entry. */
async function overrideDebit(
  tx: postgres.Sql | postgres.TransactionSql,
  w: World,
  memberId: string,
  appointmentId: string,
  operationId: string,
): Promise<void> {
  const overrideId = randomUUID();
  await tx`
    insert into app.credit_overrides (id, organization_id, branch_id, member_id, appointment_id, manager_staff_id, reason)
    values (${overrideId}, ${w.b.orgId}, ${w.b.branchId}, ${memberId}, ${appointmentId}, ${w.manager}, 'test override')`;
  await tx`
    insert into app.credit_ledger
      (organization_id, branch_id, member_id, override_id, appointment_id, entry_kind, delta, reason,
       actor_staff_id, actor_role, operation_id)
    values (${w.b.orgId}, ${w.b.branchId}, ${memberId}, ${overrideId}, ${appointmentId}, 'override_consume', -1,
            'override', ${w.manager}, 'manager', ${operationId})`;
}

type Side = 'couples' | 'personal' | 'override' | 'none';
type Packages = { couples: Record<string, string>; personalA: string; personalB: string };

async function packagesOf(w: World): Promise<Packages> {
  return {
    couples: await seedCouplesPackage(w.b, w.A.memberId, w.B.memberId, { count: 5 }),
    personalA: await seedPackage(w.b, w.A.memberId, { count: 5 }),
    personalB: await seedPackage(w.b, w.B.memberId, { count: 5 }),
  };
}

/** Books a couples session as the owner with the given funding per partner, in one transaction. */
async function bookCouples(
  w: World,
  pk: Packages,
  funding: { a: Side; b: Side },
  startsAt = at('10:00'),
  provider: Provider = ownProvider(w),
): Promise<string> {
  const operationId = await seedOperation(w.b);
  return (await owner.begin(async (tx) => {
    const id = await insertCouples(tx, w, startsAt, provider);
    const pay = async (member: string, side: Side, couples: string, personal: string) => {
      if (side === 'couples') await consume(tx, w, member, couples, id, operationId);
      if (side === 'personal') await consume(tx, w, member, personal, id, operationId);
      if (side === 'override') await overrideDebit(tx, w, member, id, operationId);
    };
    await pay(w.A.memberId, funding.a, pk.couples[w.A.memberId] as string, pk.personalA);
    await pay(w.B.memberId, funding.b, pk.couples[w.B.memberId] as string, pk.personalB);
    return id;
  })) as string;
}

/** A personal trainer session for the member, funded from the given personal package. */
async function bookPersonal(w: World, memberId: string, packageId: string, startsAt: string): Promise<string> {
  const operationId = await seedOperation(w.b);
  return (await owner.begin(async (tx) => {
    const id = await insertAppointment(tx, w.b, {
      memberId,
      staffId: w.trainer.staffId,
      profileId: w.profileId,
      typeId: w.personalTypeId,
      periodId: w.periodId,
      startsAt,
      minutes: 60,
      accountId: w.trainer.accountId,
      role: 'trainer',
    });
    await consume(tx, w, memberId, packageId, id, operationId);
    return id;
  })) as string;
}

const used = async (packageId: string): Promise<number> =>
  Number((await owner`select used from app.workout_packages where id = ${packageId}`)[0]?.['used']);

/** Closes the member's open assignment and opens one with another trainer, inside the transaction. */
async function reassign(tx: postgres.TransactionSql, b: Branch, memberId: string, toStaff: string): Promise<void> {
  await tx`
    update app.trainer_assignments set valid_until = now()
    where organization_id = ${b.orgId} and member_id = ${memberId} and valid_until is null`;
  await tx`
    insert into app.trainer_assignments
      (organization_id, branch_id, member_id, trainer_staff_id, valid_from, valid_until, reason, actor_role)
    values (${b.orgId}, ${b.branchId}, ${memberId}, ${toStaff}, now(), null, 'test reassignment', 'manager')`;
}

describe('couple link and the same-trainer rule (D224)', () => {
  it('links two members with the same current trainer', async () => {
    const w = await world();
    const rows = await owner`
      select id::text, couple_id::text from app.member_records where id in (${w.A.memberId}, ${w.B.memberId})`;
    expect(rows.map((r) => r['couple_id'])).toEqual([w.couple?.coupleId, w.couple?.coupleId]);
  });

  it('refuses partners with different trainers at commit', async () => {
    const b = await seedBranch();
    const t1 = await seedProvider(b, 'trainer');
    const t2 = await seedProvider(b, 'trainer');
    const x = await seedMember(b);
    const y = await seedMember(b);
    await assignTrainer(b, x.memberId, t1.staffId);
    await assignTrainer(b, y.memberId, t2.staffId);
    await expectRule(linkCouple(b, x.memberId, y.memberId), 'COUPLE_TRAINER_MISMATCH');
    const left = await owner`select couple_id from app.member_records where id in (${x.memberId}, ${y.memberId})`;
    expect(left.map((r) => r['couple_id'])).toEqual([null, null]);
  });

  it('refuses partners when one has no current trainer', async () => {
    const b = await seedBranch();
    const t1 = await seedProvider(b, 'trainer');
    const x = await seedMember(b);
    const y = await seedMember(b);
    await assignTrainer(b, x.memberId, t1.staffId);
    await expectRule(linkCouple(b, x.memberId, y.memberId), 'COUPLE_TRAINER_MISMATCH');
  });

  it('refuses linking a member who already has a partner', async () => {
    const w = await world();
    const third = await seedMember(w.b);
    await assignTrainer(w.b, third.memberId, w.trainer.staffId);
    await expectRule(linkCouple(w.b, w.A.memberId, third.memberId), 'MEMBER_ALREADY_LINKED');
    await expectRule(linkCouple(w.b, third.memberId, w.B.memberId), 'MEMBER_ALREADY_LINKED');
  });

  it('refuses a live couple whose members do not point at it, and a member pointing at an unlinked couple', async () => {
    const b = await seedBranch();
    const t1 = await seedProvider(b, 'trainer');
    const x = await seedMember(b);
    const y = await seedMember(b);
    await assignTrainer(b, x.memberId, t1.staffId);
    await assignTrainer(b, y.memberId, t1.staffId);
    const staffId = await seedStaff(b.orgId);
    const [ma, mb] = x.memberId < y.memberId ? [x.memberId, y.memberId] : [y.memberId, x.memberId];
    await expectRule(
      owner`insert into app.couples (organization_id, branch_id, member_a, member_b, linked_by_staff_id)
            values (${b.orgId}, ${b.branchId}, ${ma}, ${mb}, ${staffId})`,
      'INVALID_REQUEST',
    );
    const { coupleId } = await linkCouple(b, x.memberId, y.memberId);
    await expectRule(
      owner`update app.couples set unlinked_at = now(), unlinked_by_staff_id = ${staffId}, unlink_reason = 'ended'
            where id = ${coupleId}`,
      'INVALID_REQUEST',
    );
  });

  it('refuses reassigning only one partner at commit, and accepts both in one transaction', async () => {
    const w = await world();
    const other = await seedProvider(w.b, 'trainer');
    await expectRule(
      owner.begin((tx) => reassign(tx, w.b, w.A.memberId, other.staffId)),
      'COUPLE_TRAINER_MISMATCH',
    );
    await owner.begin(async (tx) => {
      await reassign(tx, w.b, w.A.memberId, other.staffId);
      await reassign(tx, w.b, w.B.memberId, other.staffId);
    });
    const now = await owner`
      select trainer_staff_id::text as t from app.trainer_assignments
      where member_id in (${w.A.memberId}, ${w.B.memberId}) and valid_until is null`;
    expect(now.map((r) => r['t'])).toEqual([other.staffId, other.staffId]);
  });

  it('unlinks in one transaction and keeps an unlinked couple immutable', async () => {
    const w = await world();
    const staffId = await seedStaff(w.b.orgId);
    const coupleId = w.couple?.coupleId as string;
    await owner.begin(async (tx) => {
      await tx`
        update app.couples set unlinked_at = now(), unlinked_by_staff_id = ${staffId}, unlink_reason = 'ended'
        where id = ${coupleId}`;
      await tx`update app.member_records set couple_id = null where id in (${w.A.memberId}, ${w.B.memberId})`;
    });
    await expectRule(owner`update app.couples set unlink_reason = 'edited' where id = ${coupleId}`, 'APPEND_ONLY');
    // both partners are free to link again, with each other or somebody else
    await linkCouple(w.b, w.A.memberId, w.B.memberId);
  });

  it('checks the shape of a couple row', async () => {
    const w = await world();
    const staffId = await seedStaff(w.b.orgId);
    const coupleId = w.couple?.coupleId as string;
    await expectSqlState(
      owner`update app.couples set unlinked_at = now() where id = ${coupleId}`,
      '23514',
      'couples_unlink_fields_check',
    );
    await expectSqlState(
      owner`update app.couples set unlinked_at = now(), unlinked_by_staff_id = ${staffId}, unlink_reason = '  '
            where id = ${coupleId}`,
      '23514',
      'couples_unlink_fields_check',
    );
    await expectSqlState(
      owner`insert into app.couples (organization_id, branch_id, member_a, member_b, linked_by_staff_id)
            values (${w.b.orgId}, ${w.b.branchId}, ${w.B.memberId}, ${w.A.memberId}, ${staffId})`,
      '23514',
      'couples_member_order_check',
    );
  });
});

describe('couples packages', () => {
  const insertPurchase = (
    w: World,
    rows: Array<{ member: string; count?: number; expiresOn?: string | null; price?: number | null }>,
    purchaseId: string | null = randomUUID(),
    kind = 'couples',
  ) =>
    owner.begin(async (tx) => {
      const staffId = await seedStaff(w.b.orgId);
      const operationId = await seedOperation(w.b);
      for (const r of rows) {
        const id = randomUUID();
        const count = r.count ?? 5;
        await tx`
          insert into app.workout_packages
            (id, organization_id, branch_id, member_id, count, used, expires_on, price_per_workout_minor,
             source, entered_by_staff_id, kind, couple_purchase_id)
          values (${id}, ${w.b.orgId}, ${w.b.branchId}, ${r.member}, ${count}, 0, ${r.expiresOn ?? null},
                  ${r.price ?? null}, 'consultant_entry', ${staffId}, ${kind}, ${purchaseId})`;
        await tx`
          insert into app.credit_ledger
            (organization_id, branch_id, member_id, package_id, entry_kind, delta, reason,
             actor_staff_id, actor_role, operation_id)
          values (${w.b.orgId}, ${w.b.branchId}, ${r.member}, ${id}, 'opening', ${count},
                  'opening balance', ${staffId}, 'consultant', ${operationId})`;
      }
    });

  it('accepts a purchase with equal rows for both partners', async () => {
    const w = await world();
    await insertPurchase(w, [
      { member: w.A.memberId, expiresOn: '2027-06-01', price: 9000 },
      { member: w.B.memberId, expiresOn: '2027-06-01', price: 9000 },
    ]);
  });

  it('refuses unequal expiry, count or price across the two rows at commit', async () => {
    const w = await world();
    await expectRule(
      insertPurchase(w, [
        { member: w.A.memberId, expiresOn: '2027-06-01' },
        { member: w.B.memberId, expiresOn: '2027-07-01' },
      ]),
      'INVALID_REQUEST',
    );
    await expectRule(
      insertPurchase(w, [
        { member: w.A.memberId, expiresOn: '2027-06-01' },
        { member: w.B.memberId, expiresOn: null },
      ]),
      'INVALID_REQUEST',
    );
    await expectRule(
      insertPurchase(w, [{ member: w.A.memberId }, { member: w.B.memberId, count: 6 }]),
      'INVALID_REQUEST',
    );
    await expectRule(
      insertPurchase(w, [{ member: w.A.memberId, price: 100 }, { member: w.B.memberId, price: 200 }]),
      'INVALID_REQUEST',
    );
  });

  it('refuses a purchase with one row, or with rows for two members who are not a couple', async () => {
    const w = await world();
    await expectRule(insertPurchase(w, [{ member: w.A.memberId }]), 'INVALID_REQUEST');
    const stranger = await seedMember(w.b);
    await expectRule(insertPurchase(w, [{ member: w.A.memberId }, { member: stranger.memberId }]), 'INVALID_REQUEST');
  });

  it('refuses a second row for the same member and a mismatched kind and purchase id', async () => {
    const w = await world();
    const purchaseId = randomUUID();
    await expectSqlState(
      insertPurchase(w, [{ member: w.A.memberId }, { member: w.A.memberId }], purchaseId),
      '23505',
      'workout_packages_couple_purchase_member_key',
    );
    await expectSqlState(
      insertPurchase(w, [{ member: w.A.memberId }], null),
      '23514',
      'workout_packages_couple_purchase_check',
    );
    await expectSqlState(
      insertPurchase(w, [{ member: w.A.memberId }], randomUUID(), 'personal'),
      '23514',
      'workout_packages_couple_purchase_check',
    );
  });

  it('refuses extending only one row of a purchase, and accepts both in one transaction', async () => {
    const w = await world();
    const pk = await seedCouplesPackage(w.b, w.A.memberId, w.B.memberId, { count: 5, expiresOn: '2027-06-01' });
    await expectRule(
      owner`update app.workout_packages set expires_on = '2027-09-01' where id = ${pk[w.A.memberId] as string}`,
      'INVALID_REQUEST',
    );
    await owner.begin(async (tx) => {
      await tx`update app.workout_packages set expires_on = '2027-09-01' where id in (${pk[w.A.memberId] as string}, ${pk[w.B.memberId] as string})`;
    });
  });
});

describe('couples sessions and their funding', () => {
  it('commits with a couples-package debit for each partner', async () => {
    const w = await world();
    const pk = await packagesOf(w);
    const id = await bookCouples(w, pk, { a: 'couples', b: 'couples' });
    expect(await used(pk.couples[w.A.memberId] as string)).toBe(1);
    expect(await used(pk.couples[w.B.memberId] as string)).toBe(1);
    expect(await used(pk.personalA)).toBe(0);
    const [row] = await owner`
      select kind, member_id::text as member_id, partner_member_id::text as partner, couple_id::text as couple
      from app.appointments where id = ${id}`;
    expect({ ...row }).toEqual({
      kind: 'couples_session',
      member_id: w.A.memberId,
      partner: w.B.memberId,
      couple: w.couple?.coupleId,
    });
  });

  it('refuses a debit for only one partner', async () => {
    const w = await world();
    const pk = await packagesOf(w);
    await expectRule(bookCouples(w, pk, { a: 'couples', b: 'none' }), 'FUNDING_MISMATCH');
    await expectRule(bookCouples(w, pk, { a: 'none', b: 'couples' }), 'FUNDING_MISMATCH');
    expect(await used(pk.couples[w.A.memberId] as string)).toBe(0);
  });

  it('refuses a couples session funded from a personal package', async () => {
    const w = await world();
    const pk = await packagesOf(w);
    await expectRule(bookCouples(w, pk, { a: 'personal', b: 'personal' }), 'FUNDING_MISMATCH');
    await expectRule(bookCouples(w, pk, { a: 'couples', b: 'personal' }), 'FUNDING_MISMATCH');
  });

  it('refuses a trainer session funded from a couples package, and accepts one from a personal package', async () => {
    const w = await world();
    const pk = await packagesOf(w);
    const operationId = await seedOperation(w.b);
    const args = {
      memberId: w.A.memberId,
      staffId: w.trainer.staffId,
      profileId: w.profileId,
      typeId: w.personalTypeId,
      periodId: w.periodId,
      startsAt: at('12:00'),
      minutes: 60,
      accountId: w.trainer.accountId,
    };
    const trainerSession = (packageId: string) =>
      owner.begin(async (tx) => {
        const id = await insertAppointment(tx, w.b, { ...args, role: 'trainer' });
        await consume(tx, w, w.A.memberId, packageId, id, operationId);
      });
    await expectRule(trainerSession(pk.couples[w.A.memberId] as string), 'FUNDING_MISMATCH');
    await trainerSession(pk.personalA);
  });

  it('accepts a partner override plus a member debit', async () => {
    const w = await world();
    const pk = await packagesOf(w);
    await bookCouples(w, pk, { a: 'couples', b: 'override' });
    expect(await used(pk.couples[w.A.memberId] as string)).toBe(1);
    expect(await used(pk.couples[w.B.memberId] as string)).toBe(0);
    const overrides = await owner`
      select member_id::text as m from app.credit_overrides where member_id in (${w.A.memberId}, ${w.B.memberId})`;
    expect(overrides.map((r) => r['m'])).toEqual([w.B.memberId]);
  });

  it('refuses a second debit for the same member on one appointment', async () => {
    const w = await world();
    const pk = await packagesOf(w);
    const second = await seedCouplesPackage(w.b, w.A.memberId, w.B.memberId, { count: 5 });
    const operationId = await seedOperation(w.b);
    await expectSqlState(
      owner.begin(async (tx) => {
        const id = await insertCouples(tx, w, at('10:00'));
        await consume(tx, w, w.A.memberId, pk.couples[w.A.memberId] as string, id, operationId);
        await consume(tx, w, w.B.memberId, pk.couples[w.B.memberId] as string, id, operationId);
        await consume(tx, w, w.A.memberId, second[w.A.memberId] as string, id, operationId);
      }),
      '23505',
      'credit_ledger_one_debit_per_appointment_key',
    );
    // a second override for the same member on one appointment hits its own key
    await expectSqlState(
      owner.begin(async (tx) => {
        const id = await insertCouples(tx, w, at('10:00'));
        await overrideDebit(tx, w, w.A.memberId, id, operationId);
        await overrideDebit(tx, w, w.A.memberId, id, operationId);
      }),
      '23505',
      'credit_overrides_appointment_key',
    );
  });

  it('refuses a debit entry for a member who is not on the appointment', async () => {
    const w = await world();
    const stranger = await seedMember(w.b);
    const operationId = await seedOperation(w.b);
    const appointmentId = randomUUID();
    // the override comes first, so its deferred participant check is queued ahead of the funding check
    await expectRule(
      owner.begin(async (tx) => {
        const overrideId = randomUUID();
        await tx`
          insert into app.credit_overrides (id, organization_id, branch_id, member_id, appointment_id, manager_staff_id, reason)
          values (${overrideId}, ${w.b.orgId}, ${w.b.branchId}, ${stranger.memberId}, ${appointmentId}, ${w.manager}, 'test override')`;
        await insertCouples(tx, w, at('10:00'), ownProvider(w), { id: appointmentId });
        await tx`
          insert into app.credit_ledger
            (organization_id, branch_id, member_id, override_id, appointment_id, entry_kind, delta, reason,
             actor_staff_id, actor_role, operation_id)
          values (${w.b.orgId}, ${w.b.branchId}, ${stranger.memberId}, ${overrideId}, ${appointmentId},
                  'override_consume', -1, 'override', ${w.manager}, 'manager', ${operationId})`;
      }),
      'LEDGER_MISMATCH',
    );
  });

  it('refuses an inactive partner at booking', async () => {
    const w = await world({ bActive: false });
    const pk = await packagesOf(w);
    await expectRule(bookCouples(w, pk, { a: 'couples', b: 'couples' }), 'MEMBER_INACTIVE');
  });

  it('refuses an inactive first member at booking', async () => {
    const w = await world();
    const pk = await packagesOf(w);
    await owner`update app.member_records set active = false where id = ${w.A.memberId}`;
    await expectRule(bookCouples(w, pk, { a: 'couples', b: 'couples' }), 'MEMBER_INACTIVE');
  });

  it('checks the couple columns of an appointment', async () => {
    const w = await world();
    const stranger = await seedMember(w.b);
    // a couples session names the couple's other member
    await expectSqlState(
      owner.begin((tx) => insertCouples(tx, w, at('10:00'), ownProvider(w), { partner: stranger.memberId })),
      '23503',
      'appointments_couple_fk',
    );
    // a couples session without a couple, and a trainer session with a partner, break the shape check
    await expectSqlState(
      owner.begin((tx) => insertCouples(tx, w, at('10:00'), ownProvider(w), { coupleId: null })),
      '23514',
      'appointments_couple_shape_check',
    );
    await expectSqlState(
      owner`
        insert into app.appointments
          (organization_id, branch_id, member_id, partner_member_id, couple_id, provider_staff_id, provider_profile_id,
           appointment_type_id, kind, starts_at, ends_at, availability_period_id, type_name_he_snapshot,
           type_name_en_snapshot, color_snapshot, duration_minutes, created_by_account_id, created_by_staff_id,
           created_by_role)
        select ${w.b.orgId}, ${w.b.branchId}, ${w.A.memberId}, ${w.B.memberId}, ${w.couple?.coupleId as string},
               ${w.trainer.staffId}, ${w.profileId}, t.id, t.kind, ${at('14:00')}::timestamptz,
               ${at('14:00')}::timestamptz + interval '60 minutes', ${w.periodId}, t.name_he, t.name_en, t.color, 60,
               ${w.trainer.accountId}, ${w.trainer.staffId}, 'trainer'
        from app.appointment_types t where t.id = ${w.personalTypeId}`,
      '23514',
      'appointments_couple_shape_check',
    );
  });

  it('requires a cancel_return_credit choice when a couples session is cancelled', async () => {
    const w = await world();
    const pk = await packagesOf(w);
    const id = await bookCouples(w, pk, { a: 'couples', b: 'couples' });
    await expectSqlState(
      owner`update app.appointments set status = 'cancelled', cancelled_at = now(), cancel_reason = 'x' where id = ${id}`,
      '23514',
      'appointments_cancel_fields_check',
    );
    await owner`
      update app.appointments
      set status = 'cancelled', cancelled_at = now(), cancel_reason = 'x', cancel_return_credit = false
      where id = ${id}`;
  });

  it('returns each partner workout to its own package with one return per member', async () => {
    const w = await world();
    const pk = await packagesOf(w);
    const id = await bookCouples(w, pk, { a: 'couples', b: 'couples' });
    const operationId = await seedOperation(w.b);
    await owner.begin(async (tx) => {
      await tx`
        update app.appointments
        set status = 'cancelled', cancelled_at = now(), cancel_reason = 'x', cancel_return_credit = true
        where id = ${id}`;
      for (const member of [w.A.memberId, w.B.memberId]) {
        const pkg = pk.couples[member] as string;
        await tx`update app.workout_packages set used = used - 1 where id = ${pkg}`;
        await tx`
          insert into app.credit_ledger
            (organization_id, branch_id, member_id, package_id, appointment_id, entry_kind, delta, reason,
             reverses_entry_id, actor_staff_id, actor_role, operation_id)
          select ${w.b.orgId}, ${w.b.branchId}, ${member}, ${pkg}, ${id}, 'return', 1, 'cancel', l.id,
                 ${w.trainer.staffId}, 'trainer', ${operationId}
          from app.credit_ledger l
          where l.appointment_id = ${id} and l.member_id = ${member} and l.entry_kind = 'consume'`;
      }
    });
    expect(await used(pk.couples[w.A.memberId] as string)).toBe(0);
    expect(await used(pk.couples[w.B.memberId] as string)).toBe(0);
  });
});

describe('what each actor sees (D225)', () => {
  it('lets both partners read the couples session and keeps everything else of the partner hidden', async () => {
    const w = await world();
    const pk = await packagesOf(w);
    const couplesId = await bookCouples(w, pk, { a: 'couples', b: 'couples' }, at('10:00'));
    const personalId = await bookPersonal(w, w.A.memberId, pk.personalA, at('12:00'));
    const aCustomer = (await owner`select customer_id::text as c from app.member_records where id = ${w.A.memberId}`)[0]?.['c'];

    await asApi(ctxOf(w.b, w.A), async (tx) => {
      const rows = await tx`select id::text from app.appointments order by starts_at`;
      expect(rows.map((r) => r['id'])).toEqual([couplesId, personalId]);
    });
    await asApi(ctxOf(w.b, w.B), async (tx) => {
      const rows = await tx`select id::text from app.appointments order by starts_at`;
      expect(rows.map((r) => r['id'])).toEqual([couplesId]);
      expect(await tx`select id from app.appointments where id = ${personalId}`).toHaveLength(0);
      expect(await tx`select id from app.member_records where id = ${w.A.memberId}`).toHaveLength(0);
      expect(await tx`select id from app.customers where id = ${aCustomer as string}`).toHaveLength(0);
      expect(await tx`select id from app.workout_packages where member_id = ${w.A.memberId}`).toHaveLength(0);
      expect(await tx`select id from app.credit_ledger where member_id = ${w.A.memberId}`).toHaveLength(0);
      // its own rows stay readable
      expect(await tx`select id from app.workout_packages where member_id = ${w.B.memberId}`).toHaveLength(2);
    });
  });

  it('member_partner returns the live partner for each partner and nothing for an unlinked member', async () => {
    const w = await world();
    const nameOf = async (memberId: string) =>
      (await owner`
        select c.display_name from app.member_records m join app.customers c on c.id = m.customer_id
        where m.id = ${memberId}`)[0]?.['display_name'];
    await asApi(ctxOf(w.b, w.B), async (tx) => {
      const rows = await tx`select couple_id::text, member_id::text, display_name from app.member_partner()`;
      expect(rows.map((r) => ({ ...r }))).toEqual([
        { couple_id: w.couple?.coupleId, member_id: w.A.memberId, display_name: await nameOf(w.A.memberId) },
      ]);
    });
    await asApi(ctxOf(w.b, w.A), async (tx) => {
      const rows = await tx`select member_id::text from app.member_partner()`;
      expect(rows.map((r) => r['member_id'])).toEqual([w.B.memberId]);
    });
    const solo = await seedMemberActor(w.b);
    await asApi(ctxOf(w.b, solo), async (tx) => {
      expect(await tx`select * from app.member_partner()`).toHaveLength(0);
    });
    // an unlinked couple is no partner either
    const staffId = await seedStaff(w.b.orgId);
    await owner.begin(async (tx) => {
      await tx`
        update app.couples set unlinked_at = now(), unlinked_by_staff_id = ${staffId}, unlink_reason = 'ended'
        where id = ${w.couple?.coupleId as string}`;
      await tx`update app.member_records set couple_id = null where id in (${w.A.memberId}, ${w.B.memberId})`;
    });
    await asApi(ctxOf(w.b, w.B), async (tx) => {
      expect(await tx`select * from app.member_partner()`).toHaveLength(0);
    });
  });

  it('member_partner is empty for staff', async () => {
    const w = await world();
    await asApi(ctxOf(w.b, w.trainer), async (tx) => {
      expect(await tx`select * from app.member_partner()`).toHaveLength(0);
    });
  });

  it('member_partner_names names only partners on a couples appointment the member can see', async () => {
    const w = await world();
    const pk = await packagesOf(w);
    const stranger = await seedMember(w.b);
    const ids = [w.A.memberId, w.B.memberId, stranger.memberId];
    await asApi(ctxOf(w.b, w.B), async (tx) => {
      expect(await tx`select * from app.member_partner_names(${ids}::uuid[])`).toHaveLength(0);
    });
    await bookCouples(w, pk, { a: 'couples', b: 'couples' });
    const nameOf = async (memberId: string) =>
      (await owner`
        select c.display_name from app.member_records m join app.customers c on c.id = m.customer_id
        where m.id = ${memberId}`)[0]?.['display_name'];
    await asApi(ctxOf(w.b, w.B), async (tx) => {
      const rows = await tx`select member_id::text, display_name from app.member_partner_names(${ids}::uuid[])`;
      expect(rows.map((r) => ({ ...r }))).toEqual([{ member_id: w.A.memberId, display_name: await nameOf(w.A.memberId) }]);
    });
    await asApi(ctxOf(w.b, w.A), async (tx) => {
      const rows = await tx`select member_id::text from app.member_partner_names(${ids}::uuid[])`;
      expect(rows.map((r) => r['member_id'])).toEqual([w.B.memberId]);
    });
    // a member outside the couple learns nothing
    await asApi(ctxOf(w.b, await seedMemberActor(w.b)), async (tx) => {
      expect(await tx`select * from app.member_partner_names(${ids}::uuid[])`).toHaveLength(0);
    });
  });

  it('shows the couples session to a trainer who trains the partners, not to a receptionist or another trainer', async () => {
    const w = await world();
    const pk = await packagesOf(w);
    // the session's provider is another trainer, so the trainer actor sees it only through the trainees
    const otherProvider = await seedProvider(w.b, 'trainer');
    const otherPeriod = await seedPeriod(w.b, otherProvider.profileId, '2027-01-10');
    const id = await bookCouples(w, pk, { a: 'couples', b: 'couples' }, at('10:00'), {
      staffId: otherProvider.staffId,
      profileId: otherProvider.profileId,
      periodId: otherPeriod,
      accountId: w.trainer.accountId,
    });
    const seen = (actor: Actor) =>
      asApi(ctxOf(w.b, actor), async (tx) =>
        (await tx`select id::text from app.appointments where id = ${id}`).map((r) => r['id']),
      );
    expect(await seen(w.trainer)).toEqual([id]);
    expect(await seen(await seedStaffActor(w.b, 'receptionist', { write: true }))).toEqual([]);
    expect(await seen(await seedStaffActor(w.b, 'trainer', { write: true }))).toEqual([]);
    expect(await seen(await seedStaffActor(w.b, 'manager', { write: true }))).toEqual([id]);
  });

  it('member_busy reports the couples session for either partner', async () => {
    const w = await world();
    const pk = await packagesOf(w);
    const id = await bookCouples(w, pk, { a: 'couples', b: 'couples' }, at('10:00'));
    const manager = await seedStaffActor(w.b, 'manager', { write: true });
    for (const member of [w.A.memberId, w.B.memberId]) {
      await asApi(ctxOf(w.b, manager), async (tx) => {
        const rows = await tx`
          select id::text, visible from app.member_busy(${member}, ${at('09:00')}::timestamptz, ${at('12:00')}::timestamptz, null)`;
        expect(rows.map((r) => ({ ...r }))).toEqual([{ id, visible: true }]);
      });
    }
    const receptionist = await seedStaffActor(w.b, 'receptionist', { write: true });
    await asApi(ctxOf(w.b, receptionist), async (tx) => {
      const rows = await tx`
        select id::text, visible from app.member_busy(${w.B.memberId}, ${at('09:00')}::timestamptz, ${at('12:00')}::timestamptz, null)`;
      expect(rows.map((r) => ({ ...r }))).toEqual([{ id, visible: false }]);
    });
  });

  it('couples rows: staff and the two partners read them, others do not', async () => {
    const w = await world();
    const coupleId = w.couple?.coupleId as string;
    const read = (actor: Actor) =>
      asApi(ctxOf(w.b, actor), async (tx) => (await tx`select id::text from app.couples`).map((r) => r['id']));
    expect(await read(w.A)).toEqual([coupleId]);
    expect(await read(w.B)).toEqual([coupleId]);
    expect(await read(w.trainer)).toEqual([coupleId]);
    expect(await read(await seedStaffActor(w.b, 'receptionist'))).toEqual([coupleId]);
    expect(await read(await seedMemberActor(w.b))).toEqual([]);
  });

  it('couple_has_future_sessions sees a session another staff member booked, for consultants and managers only', async () => {
    const w = await world();
    const coupleId = w.couple?.coupleId as string;
    const has = (actor: Actor) =>
      asApi(ctxOf(w.b, actor), async (tx) => {
        const [row] = await tx`select app.couple_has_future_sessions(${coupleId}) as has`;
        return row?.['has'];
      });
    const consultant = await seedStaffActor(w.b, 'consultant', { write: true });
    expect(await has(consultant)).toBe(false);
    await bookCouples(w, await packagesOf(w), { a: 'couples', b: 'couples' }, at('10:00'));
    // the trainer booked it: the consultant's row policy hides it, the function does not
    await asApi(ctxOf(w.b, consultant), async (tx) => {
      expect(await tx`select id from app.appointments where couple_id = ${coupleId}`).toHaveLength(0);
    });
    expect(await has(consultant)).toBe(true);
    expect(await has(await seedStaffActor(w.b, 'manager', { write: true }))).toBe(true);
    expect(await has(w.A)).toBe(false);
    expect(await has(await seedStaffActor(w.b, 'receptionist', { write: true }))).toBe(false);
  });
});

describe('who may write', () => {
  it('lets the couple trainer book a couples session and debit both partners as app_api', async () => {
    const w = await world();
    const pk = await packagesOf(w);
    const operationId = await seedOperation(w.b);
    await asApi(ctxOf(w.b, w.trainer), async (tx) => {
      const id = await insertCouples(tx, w, at('10:00'));
      await consume(tx, w, w.A.memberId, pk.couples[w.A.memberId] as string, id, operationId);
      await consume(tx, w, w.B.memberId, pk.couples[w.B.memberId] as string, id, operationId);
    });
    expect(await used(pk.couples[w.A.memberId] as string)).toBe(1);
    expect(await used(pk.couples[w.B.memberId] as string)).toBe(1);
  });

  it('refuses a receptionist and an unrelated trainer a couples session', async () => {
    const w = await world();
    for (const role of ['receptionist', 'trainer'] as const) {
      const actor = await seedStaffActor(w.b, role, { write: true });
      await expectSqlState(
        asApi(ctxOf(w.b, actor), (tx) => insertCouples(tx, w, at('10:00'))),
        '42501',
      );
    }
  });

  it('lets a consultant and a manager book one', async () => {
    const w = await world();
    for (const role of ['consultant', 'manager'] as const) {
      const actor = await seedStaffActor(w.b, role, { write: true });
      await dry(w.b, actor, (tx) => insertCouples(tx, w, at('10:00')));
    }
  });

  it('lets either partner insert a couples session with the assigned trainer, and nobody else', async () => {
    const w = await world();
    for (const member of [w.A, w.B]) {
      await dry(w.b, member, async (tx) => {
        const id = randomUUID();
        await tx`
          insert into app.appointments
            (id, organization_id, branch_id, member_id, partner_member_id, couple_id, provider_staff_id,
             provider_profile_id, appointment_type_id, kind, starts_at, ends_at, availability_period_id,
             type_name_he_snapshot, type_name_en_snapshot, color_snapshot, duration_minutes,
             created_by_account_id, created_by_staff_id, created_by_role)
          select ${id}, ${w.b.orgId}, ${w.b.branchId}, ${w.A.memberId}, ${w.B.memberId}, ${w.couple?.coupleId as string},
                 ${w.trainer.staffId}, ${w.profileId}, t.id, t.kind, ${at('10:00')}::timestamptz,
                 ${at('10:00')}::timestamptz + interval '60 minutes', ${w.periodId}, t.name_he, t.name_en, t.color, 60,
                 ${member.accountId}, null, 'member'
          from app.appointment_types t where t.id = ${w.coupleTypeId}`;
      });
    }
    const outsider = await seedMemberActor(w.b);
    await expectSqlState(
      asApi(ctxOf(w.b, outsider), async (tx) => {
        await tx`
          insert into app.appointments
            (organization_id, branch_id, member_id, partner_member_id, couple_id, provider_staff_id,
             provider_profile_id, appointment_type_id, kind, starts_at, ends_at, availability_period_id,
             type_name_he_snapshot, type_name_en_snapshot, color_snapshot, duration_minutes,
             created_by_account_id, created_by_staff_id, created_by_role)
          select ${w.b.orgId}, ${w.b.branchId}, ${w.A.memberId}, ${w.B.memberId}, ${w.couple?.coupleId as string},
                 ${w.trainer.staffId}, ${w.profileId}, t.id, t.kind, ${at('10:00')}::timestamptz,
                 ${at('10:00')}::timestamptz + interval '60 minutes', ${w.periodId}, t.name_he, t.name_en, t.color, 60,
                 ${outsider.accountId}, null, 'member'
          from app.appointment_types t where t.id = ${w.coupleTypeId}`;
      }),
      '42501',
    );
  });

  it('lets a consultant and a manager write couple_id, and refuses a receptionist and a trainer', async () => {
    const b = await seedBranch();
    const t1 = await seedProvider(b, 'trainer');
    const x = await seedMember(b);
    const y = await seedMember(b);
    await assignTrainer(b, x.memberId, t1.staffId);
    await assignTrainer(b, y.memberId, t1.staffId);
    const [ma, mb] = x.memberId < y.memberId ? [x.memberId, y.memberId] : [y.memberId, x.memberId];
    const link = (actor: Actor) =>
      asApi(ctxOf(b, actor), async (tx) => {
        const coupleId = randomUUID();
        await tx`
          insert into app.couples (id, organization_id, branch_id, member_a, member_b, linked_by_staff_id)
          values (${coupleId}, ${b.orgId}, ${b.branchId}, ${ma}, ${mb}, ${actor.staffId as string})`;
        await tx`update app.member_records set couple_id = ${coupleId} where id in (${ma}, ${mb})`;
      });
    // receptionist: the couples insert policy refuses first
    await expectSqlState(link(await seedStaffActor(b, 'receptionist', { write: true })), '42501');
    // trainer: same
    await expectSqlState(link(await seedStaffActor(b, 'trainer', { write: true })), '42501');
    // the member column itself: a receptionist can update member_records but not couple_id
    const receptionist = await seedStaffActor(b, 'receptionist', { write: true });
    await expectRule(
      asApi(ctxOf(b, receptionist), (tx) => tx`update app.member_records set couple_id = ${randomUUID()} where id = ${ma}`),
      'FORBIDDEN',
    );
    // a trainer cannot update member_records at all: no row matches
    const trainer = await seedStaffActor(b, 'trainer', { write: true });
    await dry(b, trainer, async (tx) => {
      const rows = await tx`update app.member_records set couple_id = ${randomUUID()} where id = ${ma} returning id`;
      expect(rows).toHaveLength(0);
    });
    const consultant = await seedStaffActor(b, 'consultant', { write: true });
    await link(consultant);
    const linked = await owner`select couple_id from app.member_records where id in (${ma}, ${mb})`;
    expect(linked.every((r) => r['couple_id'] !== null)).toBe(true);
    // a manager can unlink it again
    const manager = await seedStaffActor(b, 'manager', { write: true });
    await asApi(ctxOf(b, manager), async (tx) => {
      await tx`
        update app.couples set unlinked_at = now(), unlinked_by_staff_id = ${manager.staffId as string}, unlink_reason = 'ended'
        where member_a = ${ma} and unlinked_at is null`;
      await tx`update app.member_records set couple_id = null where id in (${ma}, ${mb})`;
    });
    const freed = await owner`select couple_id from app.member_records where id in (${ma}, ${mb})`;
    expect(freed.map((r) => r['couple_id'])).toEqual([null, null]);
  });

  it('lets a consultant or manager record couple events and refuses anyone else', async () => {
    const w = await world();
    const event = (actor: Actor) =>
      asApi(ctxOf(w.b, actor), async (tx) => {
        await tx`
          insert into app.outbox_events
            (organization_id, branch_id, aggregate_kind, aggregate_id, aggregate_version, event_kind,
             payload_version, payload, dedup_key, occurred_at, available_at)
          values (${w.b.orgId}, ${w.b.branchId}, 'couple', ${w.couple?.coupleId as string}, 1, 'couple.linked', 1,
                  '{}'::jsonb, ${'couple:' + randomUUID()}, now(), now())`;
      });
    await event(await seedStaffActor(w.b, 'consultant', { write: true }));
    await event(await seedStaffActor(w.b, 'manager', { write: true }));
    await expectSqlState(event(await seedStaffActor(w.b, 'receptionist', { write: true })), '42501');
    await expectSqlState(event(await seedStaffActor(w.b, 'trainer', { write: true })), '42501');
    await expectSqlState(event(w.A), '42501');
  });
});

describe('standing series columns', () => {
  it('has couple columns and accepts couple_unlinked as a stop reason', async () => {
    const cols = await owner`
      select column_name from information_schema.columns
      where table_schema = 'app' and table_name = 'standing_series' and column_name in ('couple_id', 'partner_member_id')
      order by 1`;
    expect(cols.map((c) => c['column_name'])).toEqual(['couple_id', 'partner_member_id']);
    const [def] = await owner`
      select pg_get_constraintdef(oid) as d from pg_constraint where conname = 'standing_series_stop_reason_check'`;
    expect(String(def?.['d'])).toContain('couple_unlinked');
  });
});

// Plan 15, Task 6: a couples session can mix a package-funded side and an override-funded side, and the actor's one
// "give the workout back" choice can be false while the override is still reversed (D142).
describe('cancelling a couples session (ledger returns)', () => {
  /** Cancels (as a manager for a package return, as the trainer otherwise) with the given choice, then writes the given reversal for `member` inside the same transaction. */
  async function cancelAndReverse(
    w: World,
    appointmentId: string,
    member: string,
    cancelReturnCredit: boolean,
    kind: 'return' | 'override_return',
  ): Promise<void> {
    const [debit] = await owner`
      select id::text as id, package_id::text as package_id, override_id::text as override_id
      from app.credit_ledger where appointment_id = ${appointmentId} and member_id = ${member}
        and entry_kind in ('consume', 'override_consume')`;
    const operationId = await seedOperation(w.b);
    // a package return is written by a manager since plan 32 (credits.cancel_no_charge); an override_return stays the trainer's
    const writer = kind === 'return' ? await seedStaffActor(w.b, 'manager', { write: true }) : w.trainer;
    await asApi(ctxOf(w.b, writer), async (tx) => {
      await tx`
        update app.appointments set status = 'cancelled', cancelled_at = now(), cancel_reason = 'sick',
          cancel_return_credit = ${cancelReturnCredit} where id = ${appointmentId}`;
      if (kind === 'return') {
        await tx`update app.workout_packages set used = used - 1 where id = ${debit?.['package_id'] as string} and used > 0`;
      }
      const actor = await actorColumns(tx, { account: w.trainer.accountId, staff: w.trainer.staffId, role: 'trainer' });
      await tx`
        insert into app.credit_ledger
          (organization_id, branch_id, member_id, package_id, override_id, appointment_id, entry_kind, delta,
           reverses_entry_id, reason, actor_user_id, actor_staff_id, actor_role, operation_id)
        values (${w.b.orgId}, ${w.b.branchId}, ${member}, ${(debit?.['package_id'] as string | null) ?? null},
                ${(debit?.['override_id'] as string | null) ?? null}, ${appointmentId}, ${kind}, 1,
                ${debit?.['id'] as string}, 'cancel', ${actor.account}, ${actor.staff}, ${actor.role}, ${operationId})`;
    });
  }

  it('an override_return commits although the choice was to keep the package debit', async () => {
    const w = await world();
    const pk = await packagesOf(w);
    const id = await bookCouples(w, pk, { a: 'couples', b: 'override' });
    await cancelAndReverse(w, id, w.B.memberId, false, 'override_return');
    const [row] = await owner`
      select count(*)::int as n from app.credit_ledger where appointment_id = ${id} and entry_kind = 'override_return'`;
    expect(row?.['n']).toBe(1);
  });

  it('a package return still needs the choice to give the workout back', async () => {
    const w = await world();
    const pk = await packagesOf(w);
    const id = await bookCouples(w, pk, { a: 'couples', b: 'override' });
    await expectRule(cancelAndReverse(w, id, w.A.memberId, false, 'return'), 'LEDGER_MISMATCH');
    await cancelAndReverse(w, id, w.A.memberId, true, 'return');
    expect(await used(pk.couples[w.A.memberId] as string)).toBe(0);
  });

  it('a trainer session keeps the rule: an override_return needs the choice true', async () => {
    const w = await world();
    const operationId = await seedOperation(w.b);
    const id = (await owner.begin(async (tx) => {
      const appointmentId = await insertAppointment(tx, w.b, {
        memberId: w.A.memberId, staffId: w.trainer.staffId, profileId: w.profileId, typeId: w.personalTypeId,
        periodId: w.periodId, startsAt: at('12:00'), minutes: 60, accountId: w.trainer.accountId, role: 'trainer',
      });
      await overrideDebit(tx, w, w.A.memberId, appointmentId, operationId);
      return appointmentId;
    })) as string;
    await expectRule(cancelAndReverse(w, id, w.A.memberId, false, 'override_return'), 'LEDGER_MISMATCH');
  });
});
