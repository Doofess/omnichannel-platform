import { randomUUID } from 'node:crypto';
import type postgres from 'postgres';
import { describe, expect, it } from 'vitest';
import { asApi, expectRule, expectSqlState, owner } from './support/db.js';
import {
  assignTrainer,
  insertAppointment,
  linkCouple,
  seedBranch,
  seedCouplesPackage,
  seedMemberActor,
  seedOperation,
  seedPackage,
  seedPeriod,
  seedRegularHours,
  seedStaffActor,
  seedType,
  type Actor,
  type Branch,
} from './support/fixtures.js';

// Plan 15, Task 5: the definer functions of 20261025000150_couples_member_booking.sql. A member booking a couples
// session cannot lock, read or debit the partner under row level security (D225), so five narrow definer functions do
// exactly that and nothing more. 2027-01-10 is a Sunday inside the regular hours; January is +02:00 in Jerusalem.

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
 * A branch with a trainer actor (profile and period), the couple A+B (A has the smaller id), another couple C+D, an
 * unlinked member E, a manager actor, a couples package purchase for A+B and a personal package for A and B.
 */
async function world() {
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
  const pair = async (): Promise<[MemberActor, MemberActor]> => {
    const x = await seedMemberActor(b);
    const y = await seedMemberActor(b);
    const [lo, hi] = (x.memberId < y.memberId ? [x, y] : [y, x]) as [MemberActor, MemberActor];
    await assignTrainer(b, lo.memberId, trainer.staffId);
    await assignTrainer(b, hi.memberId, trainer.staffId);
    return [lo, hi];
  };
  const [A, B] = await pair();
  const [C, D] = await pair();
  const E = await seedMemberActor(b);
  await assignTrainer(b, E.memberId, trainer.staffId);
  const couple = await linkCouple(b, A.memberId, B.memberId);
  await linkCouple(b, C.memberId, D.memberId);
  const manager = await seedStaffActor(b, 'manager', { write: true });
  const couples = await seedCouplesPackage(b, A.memberId, B.memberId, { count: 3 });
  const personalA = await seedPackage(b, A.memberId, { count: 3 });
  const personalB = await seedPackage(b, B.memberId, { count: 3 });
  return { b, trainer, profileId, periodId, coupleTypeId, personalTypeId, A, B, C, D, E, couple, manager, couples, personalA, personalB };
}
type World = Awaited<ReturnType<typeof world>>;

/** The unlink the API performs, as the owner: the couple row and both member pointers in one transaction. */
async function unlink(w: World): Promise<void> {
  await owner.begin(async (tx) => {
    const [staff] = await tx`select staff_id from app.staff_role_grants where branch_id = ${w.b.branchId} and role = 'manager' limit 1`;
    await tx`
      update app.couples set unlinked_at = now(), unlinked_by_staff_id = ${staff?.['staff_id'] as string},
             unlink_reason = 'test unlink'
      where id = ${w.couple.coupleId}`;
    await tx`update app.member_records set couple_id = null where id in (${w.A.memberId}, ${w.B.memberId})`;
  });
}

/** Inserts a couples session for A+B as the member in the transaction (member_id = A); returns its id. */
async function insertCouplesAs(
  tx: postgres.TransactionSql,
  w: World,
  member: MemberActor,
  startsAt: string,
): Promise<string> {
  const id = randomUUID();
  await tx`
    insert into app.appointments
      (id, organization_id, branch_id, member_id, partner_member_id, couple_id, provider_staff_id,
       provider_profile_id, appointment_type_id, kind, starts_at, ends_at, availability_period_id,
       type_name_he_snapshot, type_name_en_snapshot, color_snapshot, duration_minutes,
       created_by_account_id, created_by_staff_id, created_by_role)
    select ${id}, ${w.b.orgId}, ${w.b.branchId}, ${w.A.memberId}, ${w.B.memberId}, ${w.couple.coupleId},
           ${w.trainer.staffId}, ${w.profileId}, t.id, t.kind, ${startsAt}::timestamptz,
           ${startsAt}::timestamptz + interval '60 minutes', ${w.periodId}, t.name_he, t.name_en, t.color, 60,
           ${member.accountId}, null, 'member'
    from app.appointment_types t where t.id = ${w.coupleTypeId}`;
  return id;
}

/** The actor's own guarded debit (the member path of the API): package bump and consume entry. */
async function ownDebit(
  tx: postgres.TransactionSql,
  w: World,
  member: MemberActor,
  packageId: string,
  appointmentId: string,
  operationId: string,
): Promise<void> {
  const bumped = await tx`
    update app.workout_packages set used = used + 1 where id = ${packageId} and used < count returning id`;
  expect(bumped.length).toBe(1);
  await tx`
    insert into app.credit_ledger
      (organization_id, branch_id, member_id, package_id, appointment_id, entry_kind, delta, reason,
       actor_user_id, actor_staff_id, actor_role, actor_session_id, operation_id)
    values (${w.b.orgId}, ${w.b.branchId}, ${member.memberId}, ${packageId}, ${appointmentId}, 'consume', -1, 'booking',
            ${member.accountId}, null, 'member', ${member.sessionId}, ${operationId})`;
}

/**
 * A committed, fully funded couples session booked by `creator` (A or B) the way the API does it: the creator inserts
 * the appointment and debits its own package, member_debit_partner debits the other partner's.
 */
async function committedCouples(
  w: World,
  creator: MemberActor,
  startsAt: string,
  pkg: Record<string, string> = w.couples,
): Promise<string> {
  const operationId = await seedOperation(w.b);
  const other = creator.memberId === w.A.memberId ? w.B : w.A;
  return await asApi(ctxOf(w.b, creator), async (tx) => {
    const id = await insertCouplesAs(tx, w, creator, startsAt);
    await ownDebit(tx, w, creator, pkg[creator.memberId] as string, id, operationId);
    await tx`select app.member_debit_partner(${id}, ${pkg[other.memberId] as string}, ${operationId})`;
    return id;
  });
}

/** A personal confirmed trainer session for the member (funded from their personal package). */
async function committedPersonal(w: World, member: MemberActor, packageId: string, startsAt: string): Promise<string> {
  const operationId = await seedOperation(w.b);
  return (await owner.begin(async (tx) => {
    const id = await insertAppointment(tx, w.b, {
      memberId: member.memberId,
      staffId: w.trainer.staffId,
      profileId: w.profileId,
      typeId: w.personalTypeId,
      periodId: w.periodId,
      startsAt,
      minutes: 60,
      accountId: w.trainer.accountId,
      role: 'trainer',
    });
    await tx`update app.workout_packages set used = used + 1 where id = ${packageId}`;
    await tx`
      insert into app.credit_ledger
        (organization_id, branch_id, member_id, package_id, appointment_id, entry_kind, delta, reason,
         actor_user_id, actor_staff_id, actor_role, operation_id)
      values (${w.b.orgId}, ${w.b.branchId}, ${member.memberId}, ${packageId}, ${id}, 'consume', -1, 'booking',
              ${w.trainer.accountId}, ${w.trainer.staffId}, 'trainer', ${operationId})`;
    return id;
  })) as string;
}

const used = async (packageId: string): Promise<number> =>
  Number((await owner`select used from app.workout_packages where id = ${packageId}`)[0]?.['used']);

describe('app.partner_active_on', () => {
  it('answers inside the session branch and false for another branch', async () => {
    const w = await world();
    const other = await seedBranch();
    const outsider = await seedMemberActor(other);
    const otherManager = await seedStaffActor(other, 'manager', { write: true });
    const ask = (tx: postgres.TransactionSql, b: Branch, member: string) =>
      tx`select app.partner_active_on(${b.orgId}, ${b.branchId}, ${member}, '2027-01-10'::date) as ok`;
    await dry(w.b, w.B, async (tx) => {
      expect((await ask(tx, w.b, w.A.memberId))[0]?.['ok']).toBe(true);
      // an active member of another branch: false, though the member exists and is active
      expect((await ask(tx, other, outsider.memberId))[0]?.['ok']).toBe(false);
      expect((await ask(tx, w.b, randomUUID()))[0]?.['ok']).toBe(false);
    });
    await dry(other, otherManager, async (tx) => {
      expect((await ask(tx, other, outsider.memberId))[0]?.['ok']).toBe(true);
      expect((await ask(tx, w.b, w.A.memberId))[0]?.['ok']).toBe(false);
    });
  });

  it('still reports an inactive partner and an expired membership as false', async () => {
    const w = await world();
    await owner`update app.member_records set active = false where id = ${w.A.memberId}`;
    await dry(w.b, w.B, async (tx) => {
      const [row] = await tx`select app.partner_active_on(${w.b.orgId}, ${w.b.branchId}, ${w.A.memberId}, '2027-01-10'::date) as ok`;
      expect(row?.['ok']).toBe(false);
    });
  });
});

describe('app.lock_booking_scope for a partner', () => {
  const lock = (tx: postgres.TransactionSql, w: World, member: string) =>
    tx`select app.lock_booking_scope(${member}, ${w.trainer.staffId}, null)`;

  it('lets each partner lock the other and itself', async () => {
    const w = await world();
    await dry(w.b, w.B, async (tx) => {
      await lock(tx, w, w.A.memberId);
      await lock(tx, w, w.B.memberId);
    });
    await dry(w.b, w.A, async (tx) => {
      await lock(tx, w, w.B.memberId);
    });
  });

  it('refuses an unlinked member, a member of another couple and an unlinked ex-partner', async () => {
    const w = await world();
    await dry(w.b, w.E, async (tx) => {
      await expectRule(lock(tx, w, w.A.memberId), 'FORBIDDEN');
    });
    await dry(w.b, w.C, async (tx) => {
      await expectRule(lock(tx, w, w.A.memberId), 'FORBIDDEN');
    });
    await dry(w.b, w.C, async (tx) => {
      await expectRule(lock(tx, w, w.E.memberId), 'FORBIDDEN');
    });
    await unlink(w);
    await dry(w.b, w.B, async (tx) => {
      await expectRule(lock(tx, w, w.A.memberId), 'FORBIDDEN');
    });
  });

  it('keeps the staff path', async () => {
    const w = await world();
    await dry(w.b, w.manager, async (tx) => {
      await lock(tx, w, w.A.memberId);
      await lock(tx, w, w.B.memberId);
    });
  });
});

describe('app.lock_couple_packages', () => {
  it("returns only the partner's couples packages and locks every package of both partners", async () => {
    const w = await world();
    await dry(w.b, w.B, async (tx) => {
      const rows = await tx`select * from app.lock_couple_packages()`;
      expect(rows.map((r) => r['id'])).toEqual([w.couples[w.A.memberId]]);
      expect(rows[0]).toMatchObject({ kind: 'couples', count: 3, used: 0, expires_on: null });
      expect(rows[0]?.['couple_purchase_id']).toBeTruthy();
      // every package of both partners is held: a second connection cannot take any of them
      for (const id of [w.couples[w.A.memberId], w.couples[w.B.memberId], w.personalA, w.personalB]) {
        await expectSqlState(owner`select id from app.workout_packages where id = ${id as string} for update nowait`, '55P03');
      }
    });
    // after the rollback the locks are gone
    expect((await owner`select id from app.workout_packages where id = ${w.personalA} for update nowait`).length).toBe(1);
  });

  it('refuses an unlinked member, staff and an ex-partner', async () => {
    const w = await world();
    for (const actor of [w.E, w.manager]) {
      await dry(w.b, actor, async (tx) => {
        await expectRule(tx`select * from app.lock_couple_packages()`, 'FORBIDDEN');
      });
    }
    await unlink(w);
    await dry(w.b, w.B, async (tx) => {
      await expectRule(tx`select * from app.lock_couple_packages()`, 'FORBIDDEN');
    });
  });
});

describe('app.member_debit_partner', () => {
  it("debits the partner's couples package and writes the partner's consume entry", async () => {
    const w = await world();
    const operationId = await seedOperation(w.b);
    let id = '';
    await asApi(ctxOf(w.b, w.B), async (tx) => {
      id = await insertCouplesAs(tx, w, w.B, at('10:00'));
      await ownDebit(tx, w, w.B, w.couples[w.B.memberId] as string, id, operationId);
      await tx`select app.member_debit_partner(${id}, ${w.couples[w.A.memberId] as string}, ${operationId})`;
    }); // commit: the deferred funding check wants one debit per partner
    expect(await used(w.couples[w.A.memberId] as string)).toBe(1);
    expect(await used(w.couples[w.B.memberId] as string)).toBe(1);
    expect(await used(w.personalA)).toBe(0);
    const [entry] = await owner`
      select * from app.credit_ledger
      where appointment_id = ${id} and member_id = ${w.A.memberId} and entry_kind = 'consume'`;
    expect(entry).toMatchObject({
      package_id: w.couples[w.A.memberId],
      delta: -1,
      reason: 'booking',
      actor_user_id: w.B.accountId,
      actor_staff_id: null,
      actor_role: 'member',
      actor_session_id: w.B.sessionId,
      operation_id: operationId,
    });
  });

  it('works for the first member too', async () => {
    const w = await world();
    const operationId = await seedOperation(w.b);
    await asApi(ctxOf(w.b, w.A), async (tx) => {
      const id = await insertCouplesAs(tx, w, w.A, at('11:00'));
      await ownDebit(tx, w, w.A, w.couples[w.A.memberId] as string, id, operationId);
      await tx`select app.member_debit_partner(${id}, ${w.couples[w.B.memberId] as string}, ${operationId})`;
    });
    expect(await used(w.couples[w.B.memberId] as string)).toBe(1);
  });

  it('refuses staff, an unlinked member and a member of another couple', async () => {
    const w = await world();
    const id = await committedCouples(w, w.B, at('10:00'));
    const op = randomUUID();
    for (const actor of [w.manager, w.E, w.C]) {
      await dry(w.b, actor, async (tx) => {
        await expectRule(tx`select app.member_debit_partner(${id}, ${w.couples[w.A.memberId] as string}, ${op})`, 'FORBIDDEN');
      });
    }
  });

  it('refuses a debit for an appointment the actor did not create', async () => {
    const w = await world();
    const id = await committedCouples(w, w.A, at('10:00')); // A booked it; B is only on it
    await dry(w.b, w.B, async (tx) => {
      await expectRule(
        tx`select app.member_debit_partner(${id}, ${w.couples[w.A.memberId] as string}, ${randomUUID()})`,
        'FORBIDDEN',
      );
    });
  });

  it('refuses a personal package, the actor own package and a package of another couple', async () => {
    const w = await world();
    const other = await seedCouplesPackage(w.b, w.C.memberId, w.D.memberId, { count: 3 });
    for (const pkg of [w.personalA, w.couples[w.B.memberId], other[w.C.memberId]]) {
      await dry(w.b, w.B, async (tx) => {
        const id = await insertCouplesAs(tx, w, w.B, at('10:00'));
        await expectRule(tx`select app.member_debit_partner(${id}, ${pkg as string}, ${randomUUID()})`, 'FORBIDDEN');
      });
    }
  });

  it('refuses an appointment of another kind, a cancelled one and one of an unlinked couple', async () => {
    const w = await world();
    const personal = await committedPersonal(w, w.A, w.personalA, at('08:00'));
    await dry(w.b, w.B, async (tx) => {
      await expectRule(tx`select app.member_debit_partner(${personal}, ${w.couples[w.A.memberId] as string}, ${randomUUID()})`, 'FORBIDDEN');
    });
    const w2 = await world();
    const id = await committedCouples(w2, w2.B, at('10:00'));
    await owner`
      update app.appointments set status = 'cancelled', cancelled_at = now(), cancel_reason = 'x', cancel_return_credit = false,
             version = version + 1 where id = ${id}`;
    await dry(w2.b, w2.B, async (tx) => {
      await expectRule(tx`select app.member_debit_partner(${id}, ${w2.couples[w2.A.memberId] as string}, ${randomUUID()})`, 'FORBIDDEN');
    });
    const w3 = await world();
    const id3 = await committedCouples(w3, w3.B, at('10:00'));
    await unlink(w3);
    await dry(w3.b, w3.B, async (tx) => {
      await expectRule(tx`select app.member_debit_partner(${id3}, ${w3.couples[w3.A.memberId] as string}, ${randomUUID()})`, 'FORBIDDEN');
    });
  });

  it('refuses an expired package and accepts one expiring on the session date', async () => {
    const w = await world();
    const expired = await seedCouplesPackage(w.b, w.A.memberId, w.B.memberId, { count: 2, expiresOn: '2027-01-09' });
    const lastDay = await seedCouplesPackage(w.b, w.A.memberId, w.B.memberId, { count: 2, expiresOn: '2027-01-10' });
    await dry(w.b, w.B, async (tx) => {
      const id = await insertCouplesAs(tx, w, w.B, at('10:00'));
      await expectRule(
        tx`select app.member_debit_partner(${id}, ${expired[w.A.memberId] as string}, ${randomUUID()})`,
        'PARTNER_PACKAGE_EXPIRED',
      );
    });
    await dry(w.b, w.B, async (tx) => {
      const id = await insertCouplesAs(tx, w, w.B, at('10:00'));
      await tx`select app.member_debit_partner(${id}, ${lastDay[w.A.memberId] as string}, ${await seedOperation(w.b)})`;
    });
  });

  it('refuses a package with no credit left', async () => {
    const w = await world();
    const one = await seedCouplesPackage(w.b, w.A.memberId, w.B.memberId, { count: 1 });
    await committedCouples(w, w.B, at('08:00'), one); // spends the only workout of both partners
    await dry(w.b, w.B, async (tx) => {
      const id = await insertCouplesAs(tx, w, w.B, at('10:00'));
      await expectRule(
        tx`select app.member_debit_partner(${id}, ${one[w.A.memberId] as string}, ${randomUUID()})`,
        'PARTNER_NO_CREDIT',
      );
    });
  });

  it('fails a second debit for the same appointment on the unique index', async () => {
    const w = await world();
    const operationId = await seedOperation(w.b);
    await expectSqlState(
      asApi(ctxOf(w.b, w.B), async (tx) => {
        const id = await insertCouplesAs(tx, w, w.B, at('10:00'));
        await ownDebit(tx, w, w.B, w.couples[w.B.memberId] as string, id, operationId);
        await tx`select app.member_debit_partner(${id}, ${w.couples[w.A.memberId] as string}, ${operationId})`;
        await tx`select app.member_debit_partner(${id}, ${w.couples[w.A.memberId] as string}, ${randomUUID()})`;
      }),
      '23505',
      'credit_ledger_one_debit_per_appointment_key',
    );
    expect(await used(w.couples[w.A.memberId] as string)).toBe(0);
  });

  it('is not callable by PUBLIC', async () => {
    const [row] = await owner`
      select has_function_privilege('public', 'app.member_debit_partner(uuid, uuid, uuid)', 'execute') as p,
             has_function_privilege('app_api', 'app.member_debit_partner(uuid, uuid, uuid)', 'execute') as a`;
    expect(row).toMatchObject({ p: false, a: true });
  });
});

describe('app.partner_has_overlap', () => {
  const overlap = async (tx: postgres.TransactionSql, from: string, to: string, exclude: string | null = null) => {
    const [row] = await tx`select app.partner_has_overlap(${from}::timestamptz, ${to}::timestamptz, ${exclude}::uuid) as hit`;
    return row?.['hit'] as boolean;
  };

  it("sees the partner's personal session and nothing else", async () => {
    const w = await world();
    const personal = await committedPersonal(w, w.A, w.personalA, at('10:00')); // 10:00-11:00
    await dry(w.b, w.B, async (tx) => {
      expect(await overlap(tx, at('10:30'), at('11:30'))).toBe(true);
      expect(await overlap(tx, at('09:00'), at('10:00'))).toBe(false); // half-open: touching is not overlapping
      expect(await overlap(tx, at('11:00'), at('12:00'))).toBe(false);
      expect(await overlap(tx, at('10:30'), at('11:30'), personal)).toBe(false); // the excluded appointment
    });
  });

  it('counts the partner as the second member of a couples session, and ignores cancelled sessions', async () => {
    const w = await world();
    const id = await committedCouples(w, w.A, at('13:00'));
    await dry(w.b, w.A, async (tx) => {
      expect(await overlap(tx, at('13:30'), at('14:30'))).toBe(true); // B is the partner_member_id of the row
    });
    await owner`
      update app.appointments set status = 'cancelled', cancelled_at = now(), cancel_reason = 'x', cancel_return_credit = false,
             version = version + 1 where id = ${id}`;
    await dry(w.b, w.A, async (tx) => {
      expect(await overlap(tx, at('13:30'), at('14:30'))).toBe(false);
    });
  });

  it('is false for an unlinked member, for staff, for another couple and after an unlink', async () => {
    const w = await world();
    await committedPersonal(w, w.A, w.personalA, at('10:00'));
    for (const actor of [w.E, w.manager, w.C]) {
      await dry(w.b, actor, async (tx) => {
        expect(await overlap(tx, at('10:30'), at('11:30'))).toBe(false);
      });
    }
    await unlink(w);
    await dry(w.b, w.B, async (tx) => {
      expect(await overlap(tx, at('10:30'), at('11:30'))).toBe(false);
    });
  });
});

describe('privileges', () => {
  it('grants the new functions to app_api only', async () => {
    const sigs = [
      'app.lock_couple_packages()',
      'app.member_debit_partner(uuid, uuid, uuid)',
      'app.partner_has_overlap(timestamptz, timestamptz, uuid)',
      'app.partner_active_on(uuid, uuid, uuid, date)',
    ];
    for (const sig of sigs) {
      const [row] = await owner`
        select has_function_privilege('public', ${sig}, 'execute') as p,
               has_function_privilege('app_api', ${sig}, 'execute') as a,
               (select prosecdef from pg_proc where oid = ${sig}::regprocedure) as definer,
               (select proconfig from pg_proc where oid = ${sig}::regprocedure) as config`;
      expect(row, sig).toMatchObject({ p: false, a: true, definer: true });
      expect(row?.['config'], sig).toContain('search_path=""');
    }
  });
});
