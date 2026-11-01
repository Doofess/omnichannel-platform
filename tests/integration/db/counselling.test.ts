import { randomUUID } from 'node:crypto';
import type postgres from 'postgres';
import { describe, expect, it } from 'vitest';
import { asApi, expectRule, expectSqlState, owner } from './support/db.js';
import {
  assignTrainer,
  seedBranch,
  seedManager,
  seedMember,
  seedOperation,
  seedPackage,
  seedPeriod,
  seedProvider,
  seedRegularHours,
  seedStaffActor,
  seedType,
  type Actor,
  type Branch,
} from './support/fixtures.js';

// Counselling packages fund consultant meetings (plan 21, Task 2): the third package kind, the funding guard, the
// legacy flag on meetings booked before it, and the roles that may write and read the new rows. Fixtures are seeded
// as the owner; actor sessions run as app_api through asApi.

// 2027-01-10 is a Sunday inside the regular hours; January is standard time in Asia/Jerusalem (+02:00).
const at = (hhmm: string): string => `2027-01-10T${hhmm}:00+02:00`;
const ctxOf = (b: Branch, actor: Actor) => ({ orgId: b.orgId, branchId: b.branchId, actor });

type StaffActor = Actor & { staffId: string };

async function world() {
  const b = await seedBranch();
  await seedRegularHours(b);
  const consultant = (await seedStaffActor(b, 'consultant', { write: true })) as StaffActor;
  const receptionist = (await seedStaffActor(b, 'receptionist', { write: true })) as StaffActor;
  const trainer = (await seedStaffActor(b, 'trainer', { write: true })) as StaffActor;
  const profileId = randomUUID();
  await owner`
    insert into app.provider_profiles (id, organization_id, branch_id, staff_id, provider_kind, enabled, whatsapp_opt_in)
    values (${profileId}, ${b.orgId}, ${b.branchId}, ${consultant.staffId}, 'consultant', true, false)`;
  const periodId = await seedPeriod(b, profileId, '2027-01-10');
  const other = await seedProvider(b, 'consultant');
  const otherPeriodId = await seedPeriod(b, other.profileId, '2027-01-10');
  const typeId = await seedType(b, 'consultant_meeting', 60);
  const { memberId } = await seedMember(b);
  const manager = await seedManager(b);
  return { b, consultant, receptionist, trainer, profileId, periodId, other, otherPeriodId, typeId, memberId, manager };
}
type World = Awaited<ReturnType<typeof world>>;

type Provider = { staffId: string; profileId: string; periodId: string };
const ownProvider = (w: World): Provider => ({
  staffId: w.consultant.staffId,
  profileId: w.profileId,
  periodId: w.periodId,
});

/** Inserts a consultant meeting for the world's member. The creator is the given actor (an API context wins). */
async function insertMeeting(
  tx: postgres.Sql | postgres.TransactionSql,
  w: World,
  startsAt: string,
  opts: { legacy?: boolean; provider?: Provider; creator?: StaffActor; id?: string } = {},
): Promise<string> {
  const id = opts.id ?? randomUUID();
  const provider = opts.provider ?? ownProvider(w);
  const creator = opts.creator ?? w.consultant;
  const [ctx] = await tx`
    select app.ctx_role() as role, app.ctx_account()::text as account, app.actor_staff_id()::text as staff`;
  const c =
    ctx && ctx['role'] !== null
      ? { account: ctx['account'] as string, staff: ctx['staff'] as string | null, role: ctx['role'] as string }
      : { account: creator.accountId, staff: creator.staffId, role: creator.role };
  await tx`
    insert into app.appointments
      (id, organization_id, branch_id, member_id, provider_staff_id, provider_profile_id, appointment_type_id, kind,
       starts_at, ends_at, availability_period_id, type_name_he_snapshot, type_name_en_snapshot, color_snapshot,
       duration_minutes, created_by_account_id, created_by_staff_id, created_by_role, unfunded_legacy)
    select ${id}, ${w.b.orgId}, ${w.b.branchId}, ${w.memberId}, ${provider.staffId}, ${provider.profileId},
           t.id, t.kind, ${startsAt}::timestamptz, ${startsAt}::timestamptz + interval '60 minutes',
           ${provider.periodId}, t.name_he, t.name_en, t.color, 60,
           ${c.account}, ${c.staff}, ${c.role}, ${opts.legacy ?? false}
    from app.appointment_types t
    where t.organization_id = ${w.b.orgId} and t.branch_id = ${w.b.branchId} and t.id = ${w.typeId}`;
  return id;
}

/** A package of the given kind with its opening ledger entry (one transaction), seeded as the owner. */
async function seedKindPackage(w: World, kind: 'counselling' | 'couples', count: number): Promise<string> {
  const id = randomUUID();
  const operationId = await seedOperation(w.b);
  await owner.begin(async (tx) => {
    await tx`
      insert into app.workout_packages
        (id, organization_id, branch_id, member_id, count, used, source, entered_by_staff_id, kind)
      values (${id}, ${w.b.orgId}, ${w.b.branchId}, ${w.memberId}, ${count}, 0, 'consultant_entry',
              ${w.consultant.staffId}, ${kind})`;
    await tx`
      insert into app.credit_ledger
        (organization_id, branch_id, member_id, package_id, entry_kind, delta, reason,
         actor_user_id, actor_staff_id, actor_role, operation_id)
      values (${w.b.orgId}, ${w.b.branchId}, ${w.memberId}, ${id}, 'opening', ${count}, 'opening balance',
              ${w.consultant.accountId}, ${w.consultant.staffId}, 'consultant', ${operationId})`;
  });
  return id;
}

/** The guarded `used` bump and the consume ledger row for a meeting, written as the given staff actor. */
async function consume(
  tx: postgres.Sql | postgres.TransactionSql,
  w: World,
  packageId: string,
  appointmentId: string,
  by: StaffActor,
): Promise<void> {
  const operationId = await seedOperation(w.b);
  const bumped = await tx`
    update app.workout_packages set used = used + 1 where id = ${packageId} and used < count returning id`;
  if (bumped.length === 0) throw new Error('NO_CREDIT');
  await tx`
    insert into app.credit_ledger
      (organization_id, branch_id, member_id, package_id, appointment_id, entry_kind, delta, reason,
       actor_user_id, actor_staff_id, actor_role, operation_id)
    values (${w.b.orgId}, ${w.b.branchId}, ${w.memberId}, ${packageId}, ${appointmentId}, 'consume', -1, 'booking',
            ${by.accountId}, ${by.staffId}, ${by.role}, ${operationId})`;
}

async function overrideDebit(tx: postgres.Sql | postgres.TransactionSql, w: World, appointmentId: string) {
  const operationId = await seedOperation(w.b);
  const overrideId = randomUUID();
  await tx`
    insert into app.credit_overrides (id, organization_id, branch_id, member_id, appointment_id, manager_staff_id, reason)
    values (${overrideId}, ${w.b.orgId}, ${w.b.branchId}, ${w.memberId}, ${appointmentId}, ${w.manager}, 'test override')`;
  await tx`
    insert into app.credit_ledger
      (organization_id, branch_id, member_id, override_id, appointment_id, entry_kind, delta, reason,
       actor_staff_id, actor_role, operation_id)
    values (${w.b.orgId}, ${w.b.branchId}, ${w.memberId}, ${overrideId}, ${appointmentId}, 'override_consume', -1,
            'override', ${w.manager}, 'manager', ${operationId})`;
}

const usedOf = async (packageId: string): Promise<number> =>
  Number((await owner`select used from app.workout_packages where id = ${packageId}`)[0]?.['used']);

describe('counselling funding', () => {
  it('consultant meeting needs one counselling debit', async () => {
    const w = await world();
    const counselling = await seedKindPackage(w, 'counselling', 3);
    const personal = await seedPackage(w.b, w.memberId, { count: 3 });

    await expectRule(owner.begin((tx) => insertMeeting(tx, w, at('09:00'))), 'FUNDING_MISMATCH');
    await expectRule(
      owner.begin(async (tx) => {
        const id = await insertMeeting(tx, w, at('10:00'));
        await consume(tx, w, personal, id, w.consultant);
      }),
      'FUNDING_MISMATCH',
    );
    expect(await usedOf(personal)).toBe(0);

    await owner.begin(async (tx) => {
      const id = await insertMeeting(tx, w, at('11:00'));
      await consume(tx, w, counselling, id, w.consultant);
    });
    expect(await usedOf(counselling)).toBe(1);

    await owner.begin(async (tx) => {
      const id = await insertMeeting(tx, w, at('12:00'));
      await overrideDebit(tx, w, id);
    });
    expect(await usedOf(counselling)).toBe(1);

    // a second debit for the member is refused by the one-debit index
    await expectSqlState(
      owner.begin(async (tx) => {
        const id = await insertMeeting(tx, w, at('13:00'));
        await consume(tx, w, counselling, id, w.consultant);
        await overrideDebit(tx, w, id);
      }),
      '23505',
      'credit_ledger_one_debit_per_appointment_key',
    );
  });

  it('a trainer session still refuses a counselling debit', async () => {
    const w = await world();
    const counselling = await seedKindPackage(w, 'counselling', 3);
    const trainerProfile = randomUUID();
    await owner`
      insert into app.provider_profiles (id, organization_id, branch_id, staff_id, provider_kind, enabled, whatsapp_opt_in)
      values (${trainerProfile}, ${w.b.orgId}, ${w.b.branchId}, ${w.trainer.staffId}, 'trainer', true, false)`;
    const periodId = await seedPeriod(w.b, trainerProfile, '2027-01-10');
    const typeId = await seedType(w.b, 'trainer_session', 60);
    await expectRule(
      owner.begin(async (tx) => {
        const id = randomUUID();
        await tx`
          insert into app.appointments
            (id, organization_id, branch_id, member_id, provider_staff_id, provider_profile_id, appointment_type_id,
             kind, starts_at, ends_at, availability_period_id, type_name_he_snapshot, type_name_en_snapshot,
             color_snapshot, duration_minutes, created_by_account_id, created_by_staff_id, created_by_role)
          select ${id}, ${w.b.orgId}, ${w.b.branchId}, ${w.memberId}, ${w.trainer.staffId}, ${trainerProfile},
                 t.id, t.kind, ${at('10:00')}::timestamptz, ${at('10:00')}::timestamptz + interval '60 minutes',
                 ${periodId}, t.name_he, t.name_en, t.color, 60,
                 ${w.trainer.accountId}, ${w.trainer.staffId}, 'trainer'
          from app.appointment_types t where t.id = ${typeId}`;
        await consume(tx, w, counselling, id, w.trainer);
      }),
      'FUNDING_MISMATCH',
    );
  });

  it('legacy meeting moves and cancels without funding', async () => {
    const w = await world();
    const id = await owner.begin((tx) => insertMeeting(tx, w, at('09:00'), { legacy: true }));

    await owner`
      update app.appointments
         set starts_at = ${at('10:00')}::timestamptz, ends_at = ${at('11:00')}::timestamptz
       where id = ${id}`;
    // a legacy row has no return choice
    await expectSqlState(
      owner`
        update app.appointments
           set status = 'cancelled', cancelled_at = now(), cancel_reason = 'test', cancel_return_credit = true
         where id = ${id}`,
      '23514',
      'appointments_cancel_fields_check',
    );
    await owner`
      update app.appointments
         set status = 'cancelled', cancelled_at = now(), cancel_reason = 'test', cancel_return_credit = null
       where id = ${id}`;
    const [row] = await owner`select status, cancel_return_credit from app.appointments where id = ${id}`;
    expect({ ...row }).toEqual({ status: 'cancelled', cancel_return_credit: null });

    // a funded meeting cancels only with a return choice
    const counselling = await seedKindPackage(w, 'counselling', 2);
    const funded = await owner.begin(async (tx) => {
      const fid = await insertMeeting(tx, w, at('12:00'));
      await consume(tx, w, counselling, fid, w.consultant);
      return fid;
    });
    await expectSqlState(
      owner`
        update app.appointments
           set status = 'cancelled', cancelled_at = now(), cancel_reason = 'test', cancel_return_credit = null
         where id = ${funded}`,
      '23514',
      'appointments_cancel_fields_check',
    );
    await owner`
      update app.appointments
         set status = 'cancelled', cancelled_at = now(), cancel_reason = 'test', cancel_return_credit = false
       where id = ${funded}`;
  });

  it('a legacy meeting takes no ledger entry', async () => {
    const w = await world();
    const counselling = await seedKindPackage(w, 'counselling', 2);
    await expectRule(
      owner.begin(async (tx) => {
        const id = await insertMeeting(tx, w, at('09:00'), { legacy: true });
        await consume(tx, w, counselling, id, w.consultant);
      }),
      'FUNDING_MISMATCH',
    );
  });

  it('API roles cannot mint a legacy meeting, and the flag never changes', async () => {
    const w = await world();
    await expectRule(
      asApi(ctxOf(w.b, w.consultant), (tx) => insertMeeting(tx, w, at('09:00'), { legacy: true })),
      'FORBIDDEN',
    );
    await expectRule(
      asApi(ctxOf(w.b, w.receptionist), (tx) => insertMeeting(tx, w, at('09:00'), { legacy: true })),
      'FORBIDDEN',
    );
    const legacy = await owner.begin((tx) => insertMeeting(tx, w, at('10:00'), { legacy: true }));
    await expectRule(
      owner`update app.appointments set unfunded_legacy = false where id = ${legacy}`,
      'FORBIDDEN',
    );
    const counselling = await seedKindPackage(w, 'counselling', 2);
    const funded = await owner.begin(async (tx) => {
      const fid = await insertMeeting(tx, w, at('11:00'));
      await consume(tx, w, counselling, fid, w.consultant);
      return fid;
    });
    await expectRule(
      owner`update app.appointments set unfunded_legacy = true where id = ${funded}`,
      'FORBIDDEN',
    );
  });

  it('counselling is a package kind without a couple purchase', async () => {
    const w = await world();
    const bad = (extra: string | null) =>
      owner`
        insert into app.workout_packages
          (organization_id, branch_id, member_id, count, used, source, entered_by_staff_id, kind, couple_purchase_id)
        values (${w.b.orgId}, ${w.b.branchId}, ${w.memberId}, 2, 0, 'consultant_entry', ${w.consultant.staffId},
                'counselling', ${extra}::uuid)`;
    await expectSqlState(bad(randomUUID()), '23514', 'workout_packages_couple_purchase_check');
    expect(await seedKindPackage(w, 'counselling', 2)).toBeTruthy();
  });
});

describe('counselling roles', () => {
  it('receptionist inserts counselling package, not personal', async () => {
    const w = await world();
    const enter = (kind: string, count = 4) => async (tx: postgres.TransactionSql) => {
      const operationId = await seedOperation(w.b);
      const packageId = randomUUID();
      await tx`
        insert into app.workout_packages
          (id, organization_id, branch_id, member_id, count, used, source, entered_by_staff_id, kind)
        values (${packageId}, ${w.b.orgId}, ${w.b.branchId}, ${w.memberId}, ${count}, 0, 'consultant_entry',
                ${w.receptionist.staffId}, ${kind})`;
      await tx`
        insert into app.credit_ledger
          (organization_id, branch_id, member_id, package_id, entry_kind, delta, reason,
           actor_user_id, actor_staff_id, actor_role, operation_id)
        values (${w.b.orgId}, ${w.b.branchId}, ${w.memberId}, ${packageId}, 'opening', ${count}, 'opening balance',
                ${w.receptionist.accountId}, ${w.receptionist.staffId}, 'receptionist', ${operationId})`;
      return packageId;
    };
    const id = await asApi(ctxOf(w.b, w.receptionist), enter('counselling'));
    const [row] = await owner`select kind, count from app.workout_packages where id = ${id}`;
    expect({ ...row }).toEqual({ kind: 'counselling', count: 4 });
    await expectSqlState(asApi(ctxOf(w.b, w.receptionist), enter('personal')), '42501');
    // a trainer still enters no package of any kind
    await expectSqlState(asApi(ctxOf(w.b, w.trainer), enter('counselling')), '42501');
  });

  it('receptionist reads counselling ledger only', async () => {
    const w = await world();
    const counselling = await seedKindPackage(w, 'counselling', 3);
    const personal = await seedPackage(w.b, w.memberId, { count: 3 });
    const packages = await asApi(
      ctxOf(w.b, w.receptionist),
      (tx) => tx`select id::text as id from app.workout_packages where member_id = ${w.memberId}`,
    );
    expect(packages.map((r) => r['id'])).toEqual([counselling]);
    const ledger = await asApi(
      ctxOf(w.b, w.receptionist),
      (tx) => tx`select package_id::text as package_id from app.credit_ledger where member_id = ${w.memberId}`,
    );
    expect(ledger.map((r) => r['package_id'])).toEqual([counselling]);
    // a consultant still reads both kinds
    const both = await asApi(
      ctxOf(w.b, w.consultant),
      (tx) => tx`select id::text as id from app.workout_packages where member_id = ${w.memberId}`,
    );
    expect(both.map((r) => r['id']).sort()).toEqual([counselling, personal].sort());
  });

  it('consultant may insert a consultant meeting', async () => {
    const w = await world();
    const counselling = await seedKindPackage(w, 'counselling', 3);
    // as the provider
    const own = await asApi(ctxOf(w.b, w.consultant), async (tx) => {
      const id = await insertMeeting(tx, w, at('09:00'));
      await consume(tx, w, counselling, id, w.consultant);
      return id;
    });
    // for another consultant as the provider
    const forOther = await asApi(ctxOf(w.b, w.consultant), async (tx) => {
      const id = await insertMeeting(tx, w, at('09:00'), {
        provider: { staffId: w.other.staffId, profileId: w.other.profileId, periodId: w.otherPeriodId },
      });
      await consume(tx, w, counselling, id, w.consultant);
      return id;
    });
    expect(await usedOf(counselling)).toBe(2);
    const rows = await owner`select id::text as id from app.appointments where id in (${own}, ${forOther})`;
    expect(rows).toHaveLength(2);
    // a trainer of the member inserts none
    await owner`
      insert into app.provider_profiles (id, organization_id, branch_id, staff_id, provider_kind, enabled, whatsapp_opt_in)
      values (${randomUUID()}, ${w.b.orgId}, ${w.b.branchId}, ${w.trainer.staffId}, 'trainer', true, false)`;
    await assignTrainer(w.b, w.memberId, w.trainer.staffId);
    await expectSqlState(
      asApi(ctxOf(w.b, w.trainer), (tx) => insertMeeting(tx, w, at('15:00'), { creator: w.trainer })),
      '42501',
    );
  });

  it('receptionist funds a counselling meeting', async () => {
    const w = await world();
    const counselling = await seedKindPackage(w, 'counselling', 2);
    const personal = await seedPackage(w.b, w.memberId, { count: 2 });
    const id = await asApi(ctxOf(w.b, w.receptionist), async (tx) => {
      const mid = await insertMeeting(tx, w, at('09:00'), { creator: w.receptionist });
      await consume(tx, w, counselling, mid, w.receptionist);
      return mid;
    });
    expect(await usedOf(counselling)).toBe(1);
    expect(id).toBeTruthy();
    // a personal package is neither visible nor writable to a receptionist
    await asApi(ctxOf(w.b, w.receptionist), async (tx) => {
      const rows = await tx`update app.workout_packages set used = used + 1 where id = ${personal} returning id`;
      expect(rows).toHaveLength(0);
    });
    // and a receptionist changes nothing but `used`, by one
    await expectRule(
      asApi(
        ctxOf(w.b, w.receptionist),
        (tx) => tx`update app.workout_packages set count = count + 5 where id = ${counselling}`,
      ),
      'FORBIDDEN',
    );
    await expectRule(
      asApi(
        ctxOf(w.b, w.receptionist),
        (tx) => tx`update app.workout_packages set used = used + 2 where id = ${counselling}`,
      ),
      'FORBIDDEN',
    );
  });
});

describe('counselling override return', () => {
  /** An override-funded meeting for the world's member, written by the owner; returns its ids. */
  async function overrideFundedMeeting(w: World, startsAt: string) {
    return owner.begin(async (tx) => {
      const id = await insertMeeting(tx, w, startsAt);
      await overrideDebit(tx, w, id);
      const [debit] = await tx`
        select id::text as id, override_id::text as override_id from app.credit_ledger
        where appointment_id = ${id} and entry_kind = 'override_consume'`;
      return { id, debitId: debit?.['id'] as string, overrideId: debit?.['override_id'] as string };
    });
  }

  async function cancelWithOverrideReturn(
    w: World,
    by: StaffActor,
    m: { id: string; debitId: string; overrideId: string },
  ): Promise<void> {
    const operationId = await seedOperation(w.b);
    await asApi(ctxOf(w.b, by), async (tx) => {
      await tx`
        update app.appointments set status = 'cancelled', cancelled_at = now(), cancel_reason = 'sick',
          cancel_return_credit = true where id = ${m.id}`;
      await tx`
        insert into app.credit_ledger
          (organization_id, branch_id, member_id, override_id, appointment_id, entry_kind, delta, reverses_entry_id,
           reason, actor_user_id, actor_staff_id, actor_role, operation_id)
        values (${w.b.orgId}, ${w.b.branchId}, ${w.memberId}, ${m.overrideId}, ${m.id}, 'override_return', 1,
                ${m.debitId}, 'test', ${by.accountId}, ${by.staffId}, ${by.role}, ${operationId})`;
    });
  }

  const returns = async (id: string): Promise<number> =>
    Number(
      (await owner`select count(*)::int as n from app.credit_ledger where appointment_id = ${id} and entry_kind = 'override_return'`)[0]?.['n'],
    );

  it('a receptionist cancels a manager override-funded counselling meeting', async () => {
    const w = await world();
    const m = await overrideFundedMeeting(w, at('09:00'));
    await cancelWithOverrideReturn(w, w.receptionist, m);
    expect(await returns(m.id)).toBe(1);
  });

  it('the provider consultant cancels a manager override-funded counselling meeting', async () => {
    const w = await world();
    const m = await overrideFundedMeeting(w, at('10:00'));
    await cancelWithOverrideReturn(w, w.consultant, m);
    expect(await returns(m.id)).toBe(1);
  });

  it('a consultant who is neither provider nor creator cannot write the return', async () => {
    const w = await world();
    const m = await overrideFundedMeeting(w, at('11:00'));
    const stranger = (await seedStaffActor(w.b, 'consultant', { write: true })) as StaffActor;
    // the meeting's creator is the world consultant; the stranger is not the provider
    await expectSqlState(cancelWithOverrideReturn(w, stranger, m), '42501');
    expect(await returns(m.id)).toBe(0);
  });
});
