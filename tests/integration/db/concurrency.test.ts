import type postgres from 'postgres';
import { afterEach, describe, expect, it } from 'vitest';
import { connect, expectSqlState, owner } from './support/db.js';
import {
  type Branch,
  bookTrainerSession,
  type BookingArgs,
  insertAppointment,
  seedAccount,
  seedBranch,
  seedMember,
  seedPackage,
  seedPeriod,
  seedProvider,
  seedRegularHours,
  seedOperation,
  seedType,
} from './support/fixtures.js';

// 2027-01-03 is a Sunday; January is standard time in Asia/Jerusalem (+02:00).
const SUN = '2027-01-03';
const at = (hhmm: string): string => `${SUN}T${hhmm}:00+02:00`;

type World = {
  b: Branch;
  staffId: string;
  profileId: string;
  periodId: string;
  typeId: string;
  accountId: string;
  memberId: string;
  packageId: string;
  book: (startsAt: string, minutes?: number) => BookingArgs;
};

async function world(count = 5): Promise<World> {
  const b = await seedBranch();
  await seedRegularHours(b);
  const { staffId, profileId } = await seedProvider(b, 'trainer');
  const periodId = await seedPeriod(b, profileId, SUN);
  const typeId = await seedType(b, 'trainer_session');
  const accountId = await seedAccount();
  const { memberId } = await seedMember(b);
  const packageId = await seedPackage(b, memberId, { count });
  return {
    b,
    staffId,
    profileId,
    periodId,
    typeId,
    accountId,
    memberId,
    packageId,
    book: (startsAt, minutes = 60) => ({
      memberId,
      staffId,
      profileId,
      typeId,
      periodId,
      packageId,
      startsAt,
      minutes,
      accountId,
    }),
  };
}

/** Connections opened by a test, ended after it even when an assertion throws. */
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

async function consumeOn(c: postgres.Sql, w: World, appointmentId: string): Promise<void> {
  const opId = await seedOperation(w.b);
  await c`
    insert into app.credit_ledger
      (organization_id, branch_id, member_id, package_id, appointment_id, entry_kind, delta,
       reason, actor_user_id, actor_staff_id, actor_role, operation_id)
    values (${w.b.orgId}, ${w.b.branchId}, ${w.memberId}, ${w.packageId}, ${appointmentId}, 'consume', -1,
            'booking', ${w.accountId}, ${w.staffId}, 'trainer', ${opId})`;
}

async function usedOf(packageId: string): Promise<number> {
  const [r] = await owner`select used from app.workout_packages where id = ${packageId}`;
  return Number(r?.['used']);
}

async function countWhere(sql: Promise<postgres.RowList<postgres.Row[]>>): Promise<number> {
  const [r] = await sql;
  return Number(r?.['n']);
}

const iso = (s: string): string => new Date(s).toISOString();

describe('concurrent provider reservation', () => {
  it('concurrent_same_provider_one_wins', async () => {
    const w = await world();
    const { memberId: member2 } = await seedMember(w.b);
    const package2 = await seedPackage(w.b, member2, { count: 3 });

    const a = await session();
    const bs = await session();
    const apptA = await insertAppointment(a.c, w.b, { ...w.book(at('10:00')), role: 'trainer' });
    await a.c`update app.workout_packages set used = used + 1 where id = ${w.packageId}`;
    await consumeOn(a.c, w, apptA);

    // B's overlapping insert blocks on A's uncommitted exclusion entry
    const insertB = start(
      insertAppointment(bs.c, w.b, { ...w.book(at('10:30')), memberId: member2, role: 'trainer' }),
    );
    await waitUntilBlocked(bs.pid);
    await a.c`commit`;

    await expectSqlState(insertB, '23P01', 'appointments_provider_no_overlap');
    await bs.c`rollback`;

    expect(await usedOf(package2)).toBe(0);
    expect(
      await countWhere(owner`select count(*) as n from app.credit_ledger
                             where package_id = ${package2} and entry_kind = 'consume'`),
    ).toBe(0);
    expect(
      await countWhere(owner`select count(*) as n from app.appointments
                             where provider_staff_id = ${w.staffId}`),
    ).toBe(1);
    expect(await usedOf(w.packageId)).toBe(1);
  });
});

describe('last credit', () => {
  it('last_credit_race', async () => {
    const w = await world(1);

    const a = await session();
    const bs = await session();
    const apptA = await insertAppointment(a.c, w.b, { ...w.book(at('10:00')), role: 'trainer' });
    const apptB = await insertAppointment(bs.c, w.b, { ...w.book(at('12:00')), role: 'trainer' });

    const guarded = (c: postgres.Sql) =>
      c`update app.workout_packages set used = used + 1
        where id = ${w.packageId} and used < count returning id`;
    const gotA = await guarded(a.c);
    const updateB = start(guarded(bs.c)); // blocks on A's row lock
    await waitUntilBlocked(bs.pid);
    await consumeOn(a.c, w, apptA);
    await a.c`commit`;

    const gotB = await updateB; // re-evaluated after A committed: no row matches
    expect(gotA).toHaveLength(1);
    expect(gotB).toHaveLength(0);
    // the caller sees no row and abandons the booking; B's appointment must not survive
    expect(apptB).toBeTypeOf('string');
    await bs.c`rollback`;

    expect(await usedOf(w.packageId)).toBe(1);
    expect(
      await countWhere(owner`select count(*) as n from app.credit_ledger
                             where package_id = ${w.packageId} and entry_kind = 'consume'`),
    ).toBe(1);
    expect(
      await countWhere(owner`select count(*) as n from app.appointments
                             where member_id = ${w.memberId}`),
    ).toBe(1);
  });
});

describe('moves', () => {
  it('overlapping_self_move_succeeds', async () => {
    const w = await world();
    const id = await bookTrainerSession(owner, w.b, w.book(at('10:00')));
    const a = await session();
    await a.c`update app.appointments
              set starts_at = ${at('10:30')}::timestamptz, ends_at = ${at('11:30')}::timestamptz
              where id = ${id}`;
    await a.c`commit`;
    const [r] = await owner`select starts_at, ends_at, version from app.appointments where id = ${id}`;
    expect((r?.['starts_at'] as Date).toISOString()).toBe(iso(at('10:30')));
    expect((r?.['ends_at'] as Date).toISOString()).toBe(iso(at('11:30')));
    expect(Number(r?.['version'])).toBe(2);
  });

  it('conflicting_move_rolls_back', async () => {
    const w = await world();
    const idA = await bookTrainerSession(owner, w.b, w.book(at('10:00')));
    await bookTrainerSession(owner, w.b, w.book(at('11:00')));

    const a = await session();
    await expectSqlState(
      Promise.resolve(
        a.c`update app.appointments
            set starts_at = ${at('10:30')}::timestamptz, ends_at = ${at('11:30')}::timestamptz
            where id = ${idA}`,
      ),
      '23P01',
      'appointments_provider_no_overlap',
    );
    await a.c`rollback`;

    const [r] = await owner`select starts_at, ends_at, version from app.appointments where id = ${idA}`;
    expect((r?.['starts_at'] as Date).toISOString()).toBe(iso(at('10:00')));
    expect((r?.['ends_at'] as Date).toISOString()).toBe(iso(at('11:00')));
    expect(Number(r?.['version'])).toBe(1);
    expect(
      await countWhere(owner`select count(*) as n from app.credit_ledger
                             where appointment_id = ${idA} and entry_kind = 'consume'`),
    ).toBe(1);
    expect(await usedOf(w.packageId)).toBe(2);
  });

  const cancelB = (c: postgres.Sql, id: string) =>
    c`update app.appointments
      set status = 'cancelled', cancelled_at = now(), cancel_reason = 'race', cancel_return_credit = true
      where id = ${id}`;
  const moveIntoB = (c: postgres.Sql, id: string) =>
    c`update app.appointments
      set starts_at = ${at('11:00')}::timestamptz, ends_at = ${at('12:00')}::timestamptz
      where id = ${id}`;
  const confirmedInSlot = (w: World) =>
    countWhere(
      owner`select count(*) as n from app.appointments
            where provider_staff_id = ${w.staffId} and status = 'confirmed'
              and slot && tstzrange(${at('11:00')}::timestamptz, ${at('12:00')}::timestamptz)`,
    );

  it('move_vs_cancel_race', async () => {
    // Interleaving 1: the cancel is in flight (uncommitted) when the move starts; the move waits
    // for it and then succeeds because the slot has been freed.
    {
      const w = await world();
      const idA = await bookTrainerSession(owner, w.b, w.book(at('10:00')));
      const idB = await bookTrainerSession(owner, w.b, w.book(at('11:00')));
      const t1 = await session();
      const t2 = await session();
      await cancelB(t1.c, idB);
      const moving = start(moveIntoB(t2.c, idA));
      await waitUntilBlocked(t2.pid);
      await t1.c`commit`;
      await moving;
      await t2.c`commit`;
      expect(await confirmedInSlot(w)).toBe(1);
      const [a] = await owner`select starts_at from app.appointments where id = ${idA}`;
      expect((a?.['starts_at'] as Date).toISOString()).toBe(iso(at('11:00')));
    }
    // Interleaving 2: the move runs while B is still confirmed and is rejected; the cancel then
    // commits. Never two confirmed rows in the slot, and the only error is 23P01.
    {
      const w = await world();
      const idA = await bookTrainerSession(owner, w.b, w.book(at('10:00')));
      const idB = await bookTrainerSession(owner, w.b, w.book(at('11:00')));
      const t1 = await session();
      const t2 = await session();
      await expectSqlState(
        Promise.resolve(moveIntoB(t2.c, idA)),
        '23P01',
        'appointments_provider_no_overlap',
      );
      await cancelB(t1.c, idB);
      await t1.c`commit`;
      await t2.c`rollback`;
      expect(await confirmedInSlot(w)).toBe(0);
      const [a] = await owner`select starts_at from app.appointments where id = ${idA}`;
      expect((a?.['starts_at'] as Date).toISOString()).toBe(iso(at('10:00')));
    }
  });
});

describe('returns', () => {
  it('concurrent_returns_single', async () => {
    const w = await world();
    const id = await bookTrainerSession(owner, w.b, w.book(at('10:00')));
    await owner`update app.appointments
                set status = 'cancelled', cancelled_at = now(), cancel_reason = 'x', cancel_return_credit = true
                where id = ${id}`;
    const [consume] = await owner`
      select id from app.credit_ledger where appointment_id = ${id} and entry_kind = 'consume'`;
    const consumeId = consume?.['id'] as string;

    const opId = await seedOperation(w.b);
    const ret = (c: postgres.Sql) =>
      c`insert into app.credit_ledger
          (organization_id, branch_id, member_id, package_id, appointment_id, entry_kind, delta,
           reverses_entry_id, reason, actor_role, operation_id)
        values (${w.b.orgId}, ${w.b.branchId}, ${w.memberId}, ${w.packageId}, ${id}, 'return', 1,
                ${consumeId}, 'cancelled', 'trainer', ${opId})`;

    const a = await session();
    const bs = await session();
    await ret(a.c);
    await a.c`update app.workout_packages set used = used - 1 where id = ${w.packageId}`;
    const returnB = start(ret(bs.c)); // blocks on A's uncommitted unique-index entry
    await waitUntilBlocked(bs.pid);
    await a.c`commit`;

    await expectSqlState(returnB, '23505', 'credit_ledger_reverses_entry_key');
    await bs.c`rollback`;

    expect(await usedOf(w.packageId)).toBe(0);
    expect(
      await countWhere(owner`select count(*) as n from app.credit_ledger
                             where reverses_entry_id = ${consumeId}`),
    ).toBe(1);
  });
});
