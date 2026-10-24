import { randomUUID } from 'node:crypto';
import type postgres from 'postgres';
import { describe, expect, it } from 'vitest';
import { asApi, expectRule, owner, withWorker } from './support/db.js';
import {
  assignTrainer,
  bookTrainerSession,
  linkCouple,
  seedBranch,
  seedCouplesPackage,
  seedMemberActor,
  seedPackage,
  seedPeriod,
  seedRegularHours,
  seedStaffActor,
  seedType,
  type Actor,
  type Branch,
} from './support/fixtures.js';

// Plan 15, Task 8 (D219): the SQL under standing couples series, from 20261025000200_standing_couples.sql.
// app.save_standing_series takes a couples type and either partner; one active series per (couple, trainer);
// app.stop_couple_standing_series is the one door through which an unlink stops a couple's series (reason
// couple_unlinked); app.lock_standing_occurrence and app.book_standing_occurrence lock and fund both partners.
// 2027-01-04 is a Monday; January is +02:00 in Jerusalem.

const SUN = '2027-01-03';
const MON = '2027-01-04';
const at = (date: string, hhmm: string): string => `${date}T${hhmm}:00+02:00`;
const MONDAY = JSON.stringify([{ weekday: 1, local_time: '19:00', duration_minutes: 60 }]);

type MemberActor = Actor & { memberId: string };
type Staff = Actor & { staffId: string };
const ctxOf = (b: Branch, actor: Actor) => ({ orgId: b.orgId, branchId: b.branchId, actor });

async function world() {
  const b = await seedBranch();
  await seedRegularHours(b);
  const trainer = (await seedStaffActor(b, 'trainer', { write: true })) as Staff;
  const otherTrainer = (await seedStaffActor(b, 'trainer', { write: true })) as Staff;
  const consultant = (await seedStaffActor(b, 'consultant', { write: true })) as Staff;
  const manager = (await seedStaffActor(b, 'manager', { write: true })) as Staff;
  const receptionist = (await seedStaffActor(b, 'receptionist', { write: true })) as Staff;
  const profileId = randomUUID();
  await owner`
    insert into app.provider_profiles (id, organization_id, branch_id, staff_id, provider_kind, enabled, whatsapp_opt_in)
    values (${profileId}, ${b.orgId}, ${b.branchId}, ${trainer.staffId}, 'trainer', true, false)`;
  const periodId = await seedPeriod(b, profileId, SUN);
  const coupleType = await seedType(b, 'couples_session', 60);
  const personalType = await seedType(b, 'trainer_session', 60);
  const x = await seedMemberActor(b);
  const y = await seedMemberActor(b);
  const [A, B] = (x.memberId < y.memberId ? [x, y] : [y, x]) as [MemberActor, MemberActor];
  await assignTrainer(b, A.memberId, trainer.staffId);
  await assignTrainer(b, B.memberId, trainer.staffId);
  const couple = await linkCouple(b, A.memberId, B.memberId, consultant.staffId);
  const couples = await seedCouplesPackage(b, A.memberId, B.memberId, { count: 5 });
  const personalA = await seedPackage(b, A.memberId, { count: 5 });
  const E = await seedMemberActor(b); // not linked
  await assignTrainer(b, E.memberId, trainer.staffId);
  return { b, trainer, otherTrainer, consultant, manager, receptionist, profileId, periodId, coupleType, personalType, A, B, E, couple, couples, personalA };
}
type World = Awaited<ReturnType<typeof world>>;

const save = (w: World, who: Actor, member: string, type = w.coupleType, series: string | null = null, version: number | null = null) =>
  asApi(ctxOf(w.b, who), (tx) =>
    tx`select * from app.save_standing_series(
         ${series}::uuid, ${w.profileId}::uuid, ${member}::uuid, ${type}::uuid, ${SUN}::date,
         ${MONDAY}::text::jsonb, ${version}::bigint)`,
  );

async function saved(w: World, member = w.A.memberId): Promise<string> {
  const [row] = await save(w, w.trainer, member);
  return row!['series_id'] as string;
}

async function slotOf(seriesId: string): Promise<string> {
  const [slot] = await owner`select id::text as id from app.standing_series_slots where series_id = ${seriesId}`;
  return slot!['id'] as string;
}

describe('save_standing_series with a couples type', () => {
  it('stores the smaller id as member_id, the other as partner and the couple, whichever partner is named', async () => {
    const w = await world();
    const seriesId = await saved(w, w.B.memberId);
    const [row] = await owner`
      select member_id::text as member, partner_member_id::text as partner, couple_id::text as couple, state
      from app.standing_series where id = ${seriesId}`;
    expect(row).toEqual({ member: w.A.memberId, partner: w.B.memberId, couple: w.couple.coupleId, state: 'active' });
  });

  it('an unlinked member is COUPLE_REQUIRED; a partner with another trainer is TRAINER_NOT_ASSIGNED', async () => {
    const w = await world();
    await expectRule(save(w, w.trainer, w.E.memberId), 'COUPLE_REQUIRED');
    await owner.begin(async (tx) => {
      await tx`set local session_replication_role = replica`; // the deferred couple check would refuse this
      await tx`update app.trainer_assignments set valid_until = now() where member_id = ${w.B.memberId}`;
    });
    await expectRule(save(w, w.trainer, w.A.memberId), 'TRAINER_NOT_ASSIGNED');
    const [n] = await owner`select count(*)::int as n from app.standing_series where organization_id = ${w.b.orgId}`;
    expect(n!['n']).toBe(0);
  });

  it('one active couples series per (couple, trainer); a personal series for the same member coexists', async () => {
    const w = await world();
    await saved(w, w.A.memberId);
    await expectRule(save(w, w.trainer, w.B.memberId), 'STANDING_SERIES_EXISTS');
    await expectRule(save(w, w.trainer, w.A.memberId), 'STANDING_SERIES_EXISTS');
    const [personal] = await save(w, w.trainer, w.A.memberId, w.personalType);
    expect(personal!['series_id']).toBeTruthy();
    // and the raw unique index is the final guard
    await expect(
      owner`
        insert into app.standing_series
          (organization_id, branch_id, member_id, partner_member_id, couple_id, trainer_staff_id, provider_profile_id,
           appointment_type_id, books_from, created_by_account_id, created_by_staff_id, created_by_role)
        select organization_id, branch_id, member_id, partner_member_id, couple_id, trainer_staff_id, provider_profile_id,
               appointment_type_id, books_from, created_by_account_id, created_by_staff_id, created_by_role
        from app.standing_series where couple_id = ${w.couple.coupleId}`,
    ).rejects.toMatchObject({ code: '23505', constraint_name: 'standing_series_active_couple_key' });
  });

  it('a personal type with a couple partner stays a personal series; a couples series cannot change its member', async () => {
    const w = await world();
    const seriesId = await saved(w, w.A.memberId);
    const [row] = await owner`select version::int as v from app.standing_series where id = ${seriesId}`;
    await expectRule(save(w, w.trainer, w.B.memberId, w.coupleType, seriesId, row!['v'] as number), 'INVALID_REQUEST');
    const [ok] = await save(w, w.trainer, w.A.memberId, w.coupleType, seriesId, row!['v'] as number);
    expect(ok!['version']).toBe('2');
  });
});

describe('stop_couple_standing_series (the unlink door)', () => {
  /** What the API's unlink does, then the stop, in one transaction as `who`. */
  const unlinkAs = (w: World, who: Staff & Actor, role: 'consultant' | 'manager' | 'trainer' | 'receptionist', stop = true) =>
    asApi(ctxOf(w.b, { ...who, role } as Actor), async (tx) => {
      await tx`
        update app.couples set unlinked_at = now(), unlinked_by_staff_id = ${who.staffId}, unlink_reason = 'test'
        where id = ${w.couple.coupleId}`;
      await tx`update app.member_records set couple_id = null where couple_id = ${w.couple.coupleId}`;
      if (!stop) return null;
      const [r] = await tx`select app.stop_couple_standing_series(${w.couple.coupleId}::uuid) as n`;
      return r!['n'] as number;
    });

  it('a consultant stops the couple series with couple_unlinked in the unlink transaction', async () => {
    const w = await world();
    const seriesId = await saved(w);
    const personal = (await save(w, w.trainer, w.A.memberId, w.personalType))[0]!['series_id'] as string;
    expect(await unlinkAs(w, w.consultant, 'consultant')).toBe(1);
    const [s] = await owner`select state, stop_reason, stopped_at is not null as stopped from app.standing_series where id = ${seriesId}`;
    expect(s).toEqual({ state: 'stopped', stop_reason: 'couple_unlinked', stopped: true });
    const [p] = await owner`select state from app.standing_series where id = ${personal}`;
    expect(p!['state']).toBe('active');
  });

  it('a manager may too; a trainer and a receptionist may not', async () => {
    const w = await world();
    const seriesId = await saved(w);
    for (const [who, role] of [[w.trainer, 'trainer'], [w.receptionist, 'receptionist']] as const) {
      await expectRule(unlinkAs(w, who, role), 'FORBIDDEN');
    }
    const [s] = await owner`select state from app.standing_series where id = ${seriesId}`;
    expect(s!['state']).toBe('active');
    expect(await unlinkAs(w, w.manager, 'manager')).toBe(1);
  });

  it('refuses a live couple, and a couple unlinked in an earlier transaction', async () => {
    const w = await world();
    const seriesId = await saved(w);
    await expectRule(
      asApi(ctxOf(w.b, { ...w.consultant, role: 'consultant' } as Actor), (tx) =>
        tx`select app.stop_couple_standing_series(${w.couple.coupleId}::uuid)`),
      'INVALID_REQUEST',
    );
    await owner.begin(async (tx) => {
      await tx`
        update app.couples set unlinked_at = now() - interval '1 minute', unlinked_by_staff_id = ${w.consultant.staffId},
               unlink_reason = 'earlier' where id = ${w.couple.coupleId}`;
      await tx`update app.member_records set couple_id = null where couple_id = ${w.couple.coupleId}`;
    });
    await expectRule(
      asApi(ctxOf(w.b, { ...w.consultant, role: 'consultant' } as Actor), (tx) =>
        tx`select app.stop_couple_standing_series(${w.couple.coupleId}::uuid)`),
      'INVALID_REQUEST',
    );
    const [s] = await owner`select state from app.standing_series where id = ${seriesId}`;
    expect(s!['state']).toBe('active');
  });

  it('stop_standing_series still refuses couple_unlinked, even for a manager', async () => {
    const w = await world();
    const seriesId = await saved(w);
    await expectRule(
      asApi(ctxOf(w.b, { ...w.manager, role: 'manager' } as Actor), (tx) =>
        tx`select app.stop_standing_series(${seriesId}::uuid, 1::bigint, 'couple_unlinked')`),
      'INVALID_REQUEST',
    );
  });
});

describe('lock_standing_occurrence and book_standing_occurrence for a couples series', () => {
  const lockCall = (tx: postgres.TransactionSql, slotId: string) =>
    tx`select * from app.lock_standing_occurrence(${slotId}::uuid, ${MON}::date)`;
  const bookCall = (tx: postgres.TransactionSql, w: World, slotId: string, pkgA: string, pkgB: string | null) =>
    tx`select * from app.book_standing_occurrence(
         ${slotId}::uuid, ${MON}::date, ${at(MON, '19:00')}::timestamptz, ${at(MON, '20:00')}::timestamptz,
         ${w.periodId}::uuid, ${null}::uuid, ${pkgA}::uuid, true::boolean, ${pkgB}::uuid)`;

  it('lock reports both partners; book debits both couples packages and writes both ledger rows and the v2 payload', async () => {
    const w = await world();
    const seriesId = await saved(w);
    const slotId = await slotOf(seriesId);
    const { lock, book } = await withWorker(async (tx) => {
      const [l] = await lockCall(tx, slotId);
      const [b] = await bookCall(tx, w, slotId, w.couples[w.A.memberId]!, w.couples[w.B.memberId]!);
      return { lock: l!, book: b! };
    });
    expect(lock).toMatchObject({ status: 'ok', member_id: w.A.memberId, partner_member_id: w.B.memberId });
    expect(book['skip_reason']).toBeNull();
    const id = book['appointment_id'] as string;
    const [a] = await owner`
      select kind, member_id::text as member, partner_member_id::text as partner, couple_id::text as couple,
             standing_series_id::text as series from app.appointments where id = ${id}`;
    expect(a).toEqual({ kind: 'couples_session', member: w.A.memberId, partner: w.B.memberId, couple: w.couple.coupleId, series: seriesId });
    const ledger = await owner`
      select member_id::text as member, package_id::text as pkg, entry_kind, delta from app.credit_ledger
      where appointment_id = ${id} order by member_id`;
    expect(ledger).toEqual([
      { member: w.A.memberId, pkg: w.couples[w.A.memberId], entry_kind: 'consume', delta: -1 },
      { member: w.B.memberId, pkg: w.couples[w.B.memberId], entry_kind: 'consume', delta: -1 },
    ]);
    const used = await owner`select used::int as used from app.workout_packages where id in ${owner([w.couples[w.A.memberId]!, w.couples[w.B.memberId]!, w.personalA])} order by id`;
    expect(used.map((r) => r['used']).sort()).toEqual([0, 1, 1]);
    const [out] = await owner`select payload, payload_version from app.outbox_events where aggregate_id = ${id} and event_kind = 'appointment.created'`;
    expect(out!['payload_version']).toBe(2);
    expect(out!['payload']).toEqual({
      appointment_id: id,
      member_id: w.A.memberId,
      funded_by: 'package',
      usable_after: 4,
      partner_member_id: w.B.memberId,
      partner_usable_after: 4,
      member_funded_by: 'package',
      partner_funded_by: 'package',
      booked_by_member_id: null,
    });
  });

  it('a couples series needs both packages, of the couples kind; a personal package is FUNDING_CHANGED and nothing stays', async () => {
    const w = await world();
    const slotId = await slotOf(await saved(w));
    await expectRule(withWorker(async (tx) => { await lockCall(tx, slotId); return bookCall(tx, w, slotId, w.couples[w.A.memberId]!, null); }), 'INVALID_REQUEST');
    await expectRule(
      withWorker(async (tx) => {
        await lockCall(tx, slotId);
        return bookCall(tx, w, slotId, w.couples[w.A.memberId]!, w.personalA);
      }),
      'FUNDING_CHANGED',
    );
    const used = await owner`select sum(used)::int as n from app.workout_packages where organization_id = ${w.b.orgId}`;
    expect(used[0]!['n']).toBe(0);
    const [n] = await owner`select count(*)::int as n from app.appointments where organization_id = ${w.b.orgId}`;
    expect(n!['n']).toBe(0);
  });

  it('skips MEMBER_OVERLAP when the partner (not the first member) is booked by another trainer then', async () => {
    const w = await world();
    const slotId = await slotOf(await saved(w));
    const otherProfile = randomUUID();
    await owner`
      insert into app.provider_profiles (id, organization_id, branch_id, staff_id, provider_kind, enabled, whatsapp_opt_in)
      values (${otherProfile}, ${w.b.orgId}, ${w.b.branchId}, ${w.otherTrainer.staffId}, 'trainer', true, false)`;
    const otherPeriod = await seedPeriod(w.b, otherProfile, SUN);
    const pkgB = await seedPackage(w.b, w.B.memberId, { count: 2 });
    await bookTrainerSession(owner, w.b, {
      packageId: pkgB, memberId: w.B.memberId, staffId: w.otherTrainer.staffId, profileId: otherProfile,
      typeId: w.personalType, periodId: otherPeriod, startsAt: at(MON, '19:30'), minutes: 60, accountId: w.otherTrainer.accountId,
    });
    const [book] = await withWorker(async (tx) => {
      await lockCall(tx, slotId);
      return bookCall(tx, w, slotId, w.couples[w.A.memberId]!, w.couples[w.B.memberId]!);
    });
    expect(book).toMatchObject({ appointment_id: null, skip_reason: 'MEMBER_OVERLAP' });
    const used = await owner`select used::int as used from app.workout_packages where id = ${w.couples[w.A.memberId]!}`;
    expect(used[0]!['used']).toBe(0);
  });

  it('lock stops the series with trainee_reassigned when either partner has another trainer', async () => {
    const w = await world();
    const seriesId = await saved(w);
    const slotId = await slotOf(seriesId);
    // the partner alone moves (the link check is deferred and would refuse this at commit, so the owner disables it)
    await owner.begin(async (tx) => {
      await tx`set local session_replication_role = replica`;
      await tx`update app.trainer_assignments set valid_until = now() where member_id = ${w.B.memberId}`;
      await tx`
        insert into app.trainer_assignments (organization_id, branch_id, member_id, trainer_staff_id, valid_from, reason, actor_role)
        values (${w.b.orgId}, ${w.b.branchId}, ${w.B.memberId}, ${w.otherTrainer.staffId}, now(), 'test', 'manager')`;
    });
    const [lock] = await withWorker((tx) => lockCall(tx, slotId));
    expect(lock!['status']).toBe('reassigned');
    const [s] = await owner`select state, stop_reason from app.standing_series where id = ${seriesId}`;
    expect(s).toEqual({ state: 'stopped', stop_reason: 'trainee_reassigned' });
  });
});
