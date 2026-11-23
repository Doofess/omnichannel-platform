import { randomUUID } from 'node:crypto';
import type postgres from 'postgres';
import { afterEach, describe, expect, it } from 'vitest';
import { asApi, connect, expectRule, expectSqlState, owner, withWorker } from './support/db.js';
import {
  type Branch,
  insertAppointment,
  randomPhone,
  seedAccount,
  seedBranch,
  seedBranchIn,
  seedMember,
  seedMemberActor,
  seedPeriod,
  seedProvider,
  seedReceptionist,
  seedRegularHours,
  seedStaff,
  seedStaffActor,
  seedType,
} from './support/fixtures.js';

/**
 * D499: a staff member's access to one branch is switched off and on. The table app.staff_branch_access_off holds one row
 * per (staff, branch) while access is off. The database side: app.staff_access_on, the three functions that read it
 * (actor_has_role, sign_in_code_eligible, me_branches) and the provider guard on appointments and tours. 2027-01-03 is a
 * Sunday; January is standard time in Asia/Jerusalem (+02:00).
 */

const SUN = '2027-01-03';
const at = (hhmm: string, day = SUN): string => `${day}T${hhmm}:00+02:00`;
const ACCOUNT = await seedAccount();

const switchOff = async (b: Branch, staffId: string): Promise<void> => {
  await owner`
    insert into app.staff_branch_access_off (organization_id, branch_id, staff_id)
    values (${b.orgId}, ${b.branchId}, ${staffId})`;
};
const switchOn = async (b: Branch, staffId: string): Promise<void> => {
  await owner`delete from app.staff_branch_access_off where branch_id = ${b.branchId} and staff_id = ${staffId}`;
};

/** Organization with branches A and B. */
async function twoBranches(): Promise<{ a: Branch; b: Branch }> {
  const a = await seedBranch();
  const b = await seedBranchIn(a.orgId);
  return { a, b };
}

describe('app.staff_branch_access_off', () => {
  it('stores who and when, defaults to now, and keys on (staff, branch)', async () => {
    const { a } = await twoBranches();
    const staff = await seedStaff(a.orgId);
    await owner`
      insert into app.staff_branch_access_off (organization_id, branch_id, staff_id, turned_off_by_account_id)
      values (${a.orgId}, ${a.branchId}, ${staff}, ${ACCOUNT})`;
    const [row] = await owner`select turned_off_at, turned_off_by_account_id from app.staff_branch_access_off where staff_id = ${staff}`;
    expect(row?.['turned_off_by_account_id']).toBe(ACCOUNT);
    expect(Math.abs(Date.now() - new Date(row?.['turned_off_at'] as string).getTime())).toBeLessThan(60_000);
    await expectSqlState(switchOff(a, staff), '23505');
  });

  it('is tenant-consistent: the branch and the staff member must belong to the organization', async () => {
    const { a } = await twoBranches();
    const other = await seedBranch();
    const staff = await seedStaff(a.orgId);
    await expectSqlState(
      owner`insert into app.staff_branch_access_off (organization_id, branch_id, staff_id)
            values (${a.orgId}, ${other.branchId}, ${staff})`,
      '23503',
    );
    const foreignStaff = await seedStaff(other.orgId);
    await expectSqlState(
      owner`insert into app.staff_branch_access_off (organization_id, branch_id, staff_id)
            values (${a.orgId}, ${a.branchId}, ${foreignStaff})`,
      '23503',
    );
  });

  it('app.staff_access_on is true until a row exists, per branch', async () => {
    const { a, b } = await twoBranches();
    const staff = await seedStaff(a.orgId);
    const on = async (br: Branch): Promise<boolean> =>
      (await owner`select app.staff_access_on(${staff}, ${br.branchId}) as v`)[0]?.['v'] as boolean;
    expect([await on(a), await on(b)]).toEqual([true, true]);
    await switchOff(a, staff);
    expect([await on(a), await on(b)]).toEqual([false, true]);
    await switchOn(a, staff);
    expect(await on(a)).toBe(true);
  });

  it('row security: the organization reads and writes its rows, another organization neither', async () => {
    const { a } = await twoBranches();
    const staff = await seedStaff(a.orgId);
    const mine = await seedStaffActor(a, 'manager', { write: true });
    const theirs = await seedBranch();
    const stranger = await seedStaffActor(theirs, 'manager', { write: true });
    const ctx = (br: Branch, actor: typeof mine) => ({ orgId: br.orgId, branchId: br.branchId, actor });

    await asApi(ctx(a, mine), (tx) =>
      tx`insert into app.staff_branch_access_off (organization_id, branch_id, staff_id)
         values (${a.orgId}, ${a.branchId}, ${staff})`,
    );
    const seen = await asApi(ctx(a, mine), (tx) => tx`select staff_id from app.staff_branch_access_off`);
    expect(seen.map((r) => r['staff_id'])).toEqual([staff]);

    expect(await asApi(ctx(theirs, stranger), (tx) => tx`select 1 from app.staff_branch_access_off`)).toHaveLength(0);
    await expectSqlState(
      asApi(ctx(theirs, stranger), (tx) =>
        tx`insert into app.staff_branch_access_off (organization_id, branch_id, staff_id)
           values (${a.orgId}, ${a.branchId}, ${staff})`,
      ),
      '42501',
    );
    const deleted = await asApi(ctx(theirs, stranger), (tx) =>
      tx`delete from app.staff_branch_access_off where staff_id = ${staff} returning staff_id`,
    );
    expect(deleted).toHaveLength(0);

    const removed = await asApi(ctx(a, mine), (tx) =>
      tx`delete from app.staff_branch_access_off where staff_id = ${staff} returning staff_id`,
    );
    expect(removed).toHaveLength(1);
  });
});

describe('who may write app.staff_branch_access_off', () => {
  type Ctx = { orgId: string; branchId: string; actor: Awaited<ReturnType<typeof seedStaffActor>> };
  const ctx = (br: Branch, actor: Ctx['actor']): Ctx => ({ orgId: br.orgId, branchId: br.branchId, actor });
  const insertFor = (br: Branch, staff: string) => (tx: Parameters<Parameters<typeof asApi>[1]>[0]) =>
    tx`insert into app.staff_branch_access_off (organization_id, branch_id, staff_id)
       values (${br.orgId}, ${br.branchId}, ${staff})`;

  it('a vice manager and a receptionist can neither insert nor delete the row', async () => {
    const { a } = await twoBranches();
    const target = await seedStaff(a.orgId);
    await switchOff(a, target);
    const other = await seedStaff(a.orgId);
    for (const role of ['vice_manager', 'receptionist'] as const) {
      const actor = await seedStaffActor(a, role, { write: true });
      await expectSqlState(asApi(ctx(a, actor), insertFor(a, other)), '42501');
      const deleted = await asApi(ctx(a, actor), (tx) =>
        tx`delete from app.staff_branch_access_off where staff_id = ${target} returning staff_id`,
      );
      expect(deleted).toHaveLength(0);
    }
    expect(await owner`select 1 from app.staff_branch_access_off where staff_id = ${target}`).toHaveLength(1);
  });

  it('a manager cannot insert a row for themselves', async () => {
    const { a } = await twoBranches();
    const manager = await seedStaffActor(a, 'manager', { write: true });
    await expectSqlState(asApi(ctx(a, manager), insertFor(a, manager.staffId!)), '42501');
  });

  it('a manager in branch A cannot write a row for branch B of the same organization', async () => {
    const { a, b } = await twoBranches();
    const manager = await seedStaffActor(a, 'manager', { write: true });
    const target = await seedStaff(a.orgId);
    await expectSqlState(asApi(ctx(a, manager), insertFor(b, target)), '42501');
    await switchOff(b, target);
    const deleted = await asApi(ctx(a, manager), (tx) =>
      tx`delete from app.staff_branch_access_off where staff_id = ${target} returning staff_id`,
    );
    expect(deleted).toHaveLength(0);
  });

  it('a member session reads no row', async () => {
    const { a } = await twoBranches();
    const target = await seedStaff(a.orgId);
    await switchOff(a, target);
    const member = await seedMemberActor(a);
    const rows = await asApi({ orgId: a.orgId, branchId: a.branchId, actor: member }, (tx) =>
      tx`select staff_id from app.staff_branch_access_off`,
    );
    expect(rows).toHaveLength(0);
  });

  it('a manager in branch A reads none of the rows of branch B, whichever branch the request names (D408)', async () => {
    const { a, b } = await twoBranches();
    const manager = await seedStaffActor(a, 'manager', { write: true });
    const inA = await seedStaff(a.orgId);
    const inB = await seedStaff(a.orgId);
    await switchOff(a, inA);
    await switchOff(b, inB);
    const read = (br: Branch) =>
      asApi(ctx(br, manager), (tx) => tx`select staff_id from app.staff_branch_access_off`);
    expect((await read(a)).map((r) => r['staff_id'])).toEqual([inA]);
    // a request that names branch B, where the manager holds no role, sees nothing
    expect(await read(b)).toHaveLength(0);
  });

  it('a staff member acting as a member reads no row', async () => {
    const { a } = await twoBranches();
    const target = await seedStaff(a.orgId);
    await switchOff(a, target);
    const staff = await seedStaffActor(a, 'manager', { write: true });
    const asMember = { ...staff, role: 'member' as const };
    expect(await asApi(ctx(a, asMember), (tx) => tx`select staff_id from app.staff_branch_access_off`)).toHaveLength(0);
    // acting as the manager the same rows are read
    expect(await asApi(ctx(a, staff), (tx) => tx`select staff_id from app.staff_branch_access_off`)).toHaveLength(1);
  });

  it('a staff member whose own access is off reads only their own row, which the API refusal needs', async () => {
    const { a } = await twoBranches();
    const trainer = await seedStaffActor(a, 'trainer', { write: true });
    const other = await seedStaff(a.orgId);
    await switchOff(a, trainer.staffId!);
    await switchOff(a, other);
    const seen = await asApi(ctx(a, trainer), (tx) => tx`select staff_id from app.staff_branch_access_off`);
    expect(seen.map((r) => r['staff_id'])).toEqual([trainer.staffId]);
  });

  it('the worker reads the row and cannot write it', async () => {
    const { a } = await twoBranches();
    const target = await seedStaff(a.orgId);
    await switchOff(a, target);
    await withWorker(async (tx) => {
      const rows = await tx`select staff_id from app.staff_branch_access_off where staff_id = ${target}`;
      expect(rows).toHaveLength(1);
    });
    await expectSqlState(
      withWorker(async (tx) => {
        await tx`delete from app.staff_branch_access_off where staff_id = ${target}`;
      }),
      '42501',
    );
  });
});

describe('actor_has_role, sign_in_code_eligible and me_branches', () => {
  /** A trainer actor with live grants in A and B. */
  async function trainerInBoth(): Promise<{
    a: Branch;
    b: Branch;
    actor: Awaited<ReturnType<typeof seedStaffActor>>;
  }> {
    const { a, b } = await twoBranches();
    const actor = await seedStaffActor(a, 'trainer', { write: true });
    await owner`
      insert into app.staff_role_grants (organization_id, branch_id, staff_id, role, can_read, can_write)
      values (${b.orgId}, ${b.branchId}, ${actor.staffId!}, 'trainer', true, true)`;
    return { a, b, actor };
  }

  const hasRole = (br: Branch, actor: Awaited<ReturnType<typeof seedStaffActor>>): Promise<boolean> =>
    asApi({ orgId: br.orgId, branchId: br.branchId, actor }, async (tx) => {
      const [r] = await tx`select app.actor_has_role('trainer', true) as v`;
      return r?.['v'] as boolean;
    });

  it('actor_has_role is false in the branch whose access is off and true in the other, and back on after', async () => {
    const { a, b, actor } = await trainerInBoth();
    expect([await hasRole(a, actor), await hasRole(b, actor)]).toEqual([true, true]);
    await switchOff(a, actor.staffId!);
    expect([await hasRole(a, actor), await hasRole(b, actor)]).toEqual([false, true]);
    await switchOn(a, actor.staffId!);
    expect(await hasRole(a, actor)).toBe(true);
  });

  it('account_staff_access_off is true only while every branch with a live grant is off (the Windows PIN sign-in asks it)', async () => {
    const { a, b, actor } = await trainerInBoth();
    const off = async (): Promise<boolean> =>
      ((await owner`select app.account_staff_access_off(${actor.accountId}) as v`)[0]?.['v']) as boolean;
    expect(await off()).toBe(false);
    await switchOff(a, actor.staffId!);
    expect(await off()).toBe(false);
    await switchOff(b, actor.staffId!);
    expect(await off()).toBe(true);
    await switchOn(b, actor.staffId!);
    expect(await off()).toBe(false);
    const member = await seedMemberActor(a);
    expect(((await owner`select app.account_staff_access_off(${member.accountId}) as v`)[0]?.['v'])).toBe(false);
  });

  it('off refuses every role the person holds in the branch, and on brings them all back', async () => {
    const { a, actor } = await trainerInBoth();
    await owner`
      insert into app.staff_role_grants (organization_id, branch_id, staff_id, role, can_read, can_write)
      values (${a.orgId}, ${a.branchId}, ${actor.staffId!}, 'receptionist', true, true)`;
    const as = (role: 'trainer' | 'receptionist') =>
      asApi({ orgId: a.orgId, branchId: a.branchId, actor: { ...actor, role } }, async (tx) => {
        const [r] = await tx`select app.actor_has_role(${role}::text, true) as v, app.actor_is_staff(true) as s`;
        return [r?.['v'], r?.['s']];
      });
    expect([await as('trainer'), await as('receptionist')]).toEqual([[true, true], [true, true]]);
    await switchOff(a, actor.staffId!);
    expect([await as('trainer'), await as('receptionist')]).toEqual([[false, false], [false, false]]);
    await switchOn(a, actor.staffId!);
    expect([await as('trainer'), await as('receptionist')]).toEqual([[true, true], [true, true]]);
  });

  async function staffByPhone(): Promise<{ a: Branch; b: Branch; phone: string; staffId: string }> {
    const { a, b } = await twoBranches();
    const phone = randomPhone();
    const staffId = await seedStaff(a.orgId, phone);
    for (const br of [a, b]) {
      await owner`
        insert into app.staff_role_grants (organization_id, branch_id, staff_id, role, can_read, can_write)
        values (${br.orgId}, ${br.branchId}, ${staffId}, 'trainer', true, true)`;
    }
    return { a, b, phone, staffId };
  }
  const eligible = async (phone: string, client: 'android' | 'windows'): Promise<boolean> =>
    (await owner`select app.sign_in_code_eligible(${phone}, ${client}) as v`)[0]?.['v'] as boolean;

  it('sign_in_code_eligible stays true while one branch is on and is false only when every branch is off', async () => {
    const { a, b, phone, staffId } = await staffByPhone();
    expect([await eligible(phone, 'android'), await eligible(phone, 'windows')]).toEqual([true, true]);
    await switchOff(a, staffId);
    expect([await eligible(phone, 'android'), await eligible(phone, 'windows')]).toEqual([true, true]);
    await switchOff(b, staffId);
    expect([await eligible(phone, 'android'), await eligible(phone, 'windows')]).toEqual([false, false]);
    await switchOn(b, staffId);
    expect(await eligible(phone, 'android')).toBe(true);
  });

  it('a revoked grant does not count as a branch that is on', async () => {
    const { a, b, phone, staffId } = await staffByPhone();
    await switchOff(a, staffId);
    await owner`update app.staff_role_grants set revoked_at = now() where staff_id = ${staffId} and branch_id = ${b.branchId}`;
    expect(await eligible(phone, 'android')).toBe(false);
  });

  const branchesOf = (actor: Awaited<ReturnType<typeof seedStaffActor>>) =>
    asApi({ orgId: '', branchId: '', actor: { ...actor, role: 'account' } }, async (tx) => {
      const [r] = await tx`select app.me_branches() as r`;
      return r?.['r'] as Record<string, unknown>[];
    });

  it('me_branches flags the branch whose access is off and strips its staff roles, leaving the other unchanged', async () => {
    const { a, b, actor } = await trainerInBoth();
    const before = await branchesOf(actor);
    expect(before.map((e) => e['staff_access_off'])).toEqual([false, false]);
    await switchOff(a, actor.staffId!);
    const after = await branchesOf(actor);
    const entryA = after.find((e) => e['branch_id'] === a.branchId)!;
    const entryB = after.find((e) => e['branch_id'] === b.branchId)!;
    expect(entryA).toEqual({
      branch_id: a.branchId,
      branch_name_he: 'סניף בדיקה',
      signed_out: false,
      staff_roles: [],
      staff_access_off: true,
    });
    expect(entryB).toEqual(before.find((e) => e['branch_id'] === b.branchId));
    expect(entryB['staff_roles']).toEqual(['trainer']);
    await switchOn(a, actor.staffId!);
    expect(await branchesOf(actor)).toEqual(before);
  });

  it('me_branches keeps the member part of a branch whose staff access is off', async () => {
    const { a, actor } = await trainerInBoth();
    const phone = actor.phone!;
    await owner`update app.staff_members set phone_e164 = null where id = ${actor.staffId!}`;
    const { memberId } = await seedMember(a, { phone });
    await owner`
      insert into app.member_auth_bindings
        (organization_id, branch_id, member_id, account_id, verified_phone_e164,
         phone_proof_revision, registry_revision, bound_at)
      values (${a.orgId}, ${a.branchId}, ${memberId}, ${actor.accountId}, ${phone}, 1, 1, now())`;
    await switchOff(a, actor.staffId!);
    const entry = (await branchesOf(actor)).find((e) => e['branch_id'] === a.branchId)!;
    expect(entry).toMatchObject({ staff_access_off: true, staff_roles: [], admission: 'admitted', member_id: memberId });
    expect(entry).not.toHaveProperty('role_permissions');
    expect(entry).not.toHaveProperty('staff_id');
  });
});

describe('the provider guard on appointments', () => {
  type P = { staffId: string; profileId: string; periodId: string };

  async function setup(): Promise<{ a: Branch; b: Branch; typeId: string; memberId: string; off: P; on: P }> {
    const { a, b } = await twoBranches();
    await seedRegularHours(a);
    await seedRegularHours(b);
    const typeId = await seedType(a, 'consultant_meeting');
    const { memberId } = await seedMember(a);
    const mk = async (): Promise<P> => {
      const p = await seedProvider(a, 'consultant');
      return { ...p, periodId: await seedPeriod(a, p.profileId, SUN) };
    };
    return { a, b, typeId, memberId, off: await mk(), on: await mk() };
  }

  const book = (
    s: Awaited<ReturnType<typeof setup>>,
    p: P,
    start: string,
  ): Promise<string> =>
    insertAppointment(owner, s.a, {
      memberId: s.memberId,
      staffId: p.staffId,
      profileId: p.profileId,
      typeId: s.typeId,
      periodId: p.periodId,
      startsAt: start,
      minutes: 60,
      accountId: ACCOUNT,
      role: 'consultant',
    });

  it('an insert for a provider whose access is off is refused, one for an on provider and in another branch is not', async () => {
    const s = await setup();
    await switchOff(s.a, s.off.staffId);
    await expectRule(book(s, s.off, at('10:00')), 'PROVIDER_ACCESS_OFF');
    expect(await owner`select 1 from app.appointments where provider_staff_id = ${s.off.staffId}`).toHaveLength(0);
    await book(s, s.on, at('10:00'));
    // the same person's access to branch B does not matter in A: switch A off, B stays on
    const bOff = await owner`select app.staff_access_on(${s.off.staffId}, ${s.b.branchId}) as v`;
    expect(bOff[0]?.['v']).toBe(true);
  });

  it('an insert works again once access is back on', async () => {
    const s = await setup();
    await switchOff(s.a, s.off.staffId);
    await switchOn(s.a, s.off.staffId);
    await book(s, s.off, at('10:00'));
  });

  it('a time change that keeps the off provider is refused, in either column and both', async () => {
    const s = await setup();
    const id = await book(s, s.off, at('10:00'));
    await switchOff(s.a, s.off.staffId);
    await expectRule(
      owner`update app.appointments set starts_at = ${at('11:00')}::timestamptz, ends_at = ${at('12:00')}::timestamptz where id = ${id}`,
      'PROVIDER_ACCESS_OFF',
    );
    await expectRule(owner`update app.appointments set ends_at = ${at('10:30')}::timestamptz, duration_minutes = 30 where id = ${id}`, 'PROVIDER_ACCESS_OFF');
    const [row] = await owner`select starts_at from app.appointments where id = ${id}`;
    expect(new Date(row?.['starts_at'] as string).toISOString()).toBe(new Date(at('10:00')).toISOString());
  });

  it('a cancel of an off provider appointment passes', async () => {
    const s = await setup();
    const id = await book(s, s.off, at('10:00'));
    await switchOff(s.a, s.off.staffId);
    await owner`
      update app.appointments set status = 'cancelled', cancelled_at = now(), cancel_reason = 'test' where id = ${id}`;
    const [row] = await owner`select status from app.appointments where id = ${id}`;
    expect(row?.['status']).toBe('cancelled');
  });

  it('a hand-off to an on provider passes, with or without a new time', async () => {
    const s = await setup();
    const keep = await book(s, s.off, at('10:00'));
    const move = await book(s, s.off, at('13:00'));
    await switchOff(s.a, s.off.staffId);
    // same time: the plain form without touching the time columns
    await owner`
      update app.appointments
         set provider_staff_id = ${s.on.staffId}, provider_profile_id = ${s.on.profileId},
             availability_period_id = ${s.on.periodId}
       where id = ${keep}`;
    // new time with the hand-off
    await owner`
      update app.appointments
         set provider_staff_id = ${s.on.staffId}, provider_profile_id = ${s.on.profileId},
             availability_period_id = ${s.on.periodId},
             starts_at = ${at('15:00')}::timestamptz, ends_at = ${at('16:00')}::timestamptz
       where id = ${move}`;
    const rows = await owner`select id, provider_staff_id from app.appointments where id in (${keep}, ${move})`;
    expect(rows.map((r) => r['provider_staff_id'])).toEqual([s.on.staffId, s.on.staffId]);
  });

  it('a hand-off or reassignment to an off provider is refused', async () => {
    const s = await setup();
    const id = await book(s, s.on, at('10:00'));
    await switchOff(s.a, s.off.staffId);
    await expectRule(
      owner`
        update app.appointments
           set provider_staff_id = ${s.off.staffId}, provider_profile_id = ${s.off.profileId},
               availability_period_id = ${s.off.periodId}
         where id = ${id}`,
      'PROVIDER_ACCESS_OFF',
    );
  });

  it('an update that touches neither the time nor the provider passes for an off provider', async () => {
    const s = await setup();
    const id = await book(s, s.off, at('10:00'));
    await switchOff(s.a, s.off.staffId);
    await owner`update app.appointments set color_snapshot = '#112233' where id = ${id}`;
  });
});

describe('the giver guard on tours', () => {
  const tour = async (b: Branch, giver: string, start: string, over: { cancelled?: boolean } = {}): Promise<string> => {
    const id = randomUUID();
    const end = new Date(Date.parse(start) + 10 * 60_000).toISOString();
    await owner`
      insert into app.tours
        (id, organization_id, branch_id, giver_staff_id, starts_at, ends_at, guest_name, guest_phone_e164,
         created_by_account_id, created_by_staff_id, created_by_role)
      values (${id}, ${b.orgId}, ${b.branchId}, ${giver}, ${start}::timestamptz, ${end}::timestamptz, 'Synthetic Guest',
              ${randomPhone()}, ${ACCOUNT}, ${giver}, 'receptionist')`;
    if (over.cancelled) {
      await owner`update app.tours set status = 'cancelled', cancelled_at = now(), cancel_reason = 'other' where id = ${id}`;
    }
    return id;
  };

  async function setup(): Promise<{ a: Branch; off: string; on: string }> {
    const a = await seedBranch();
    await seedRegularHours(a);
    return { a, off: await seedReceptionist(a), on: await seedReceptionist(a) };
  }

  it('a tour for a receptionist whose access is off is refused, for an on receptionist it is not', async () => {
    const s = await setup();
    await switchOff(s.a, s.off);
    await expectRule(tour(s.a, s.off, at('10:00')), 'PROVIDER_ACCESS_OFF');
    await tour(s.a, s.on, at('10:00'));
  });

  it('moving a tour while it stays the off receptionist\'s is refused', async () => {
    const s = await setup();
    const id = await tour(s.a, s.off, at('10:00'));
    await switchOff(s.a, s.off);
    await expectRule(
      owner`update app.tours set starts_at = ${at('11:00')}::timestamptz, ends_at = ${at('11:10')}::timestamptz where id = ${id}`,
      'PROVIDER_ACCESS_OFF',
    );
  });

  it('cancelling a tour of an off receptionist passes, and so does marking the guest', async () => {
    const s = await setup();
    const id = await tour(s.a, s.off, at('10:00'));
    const id2 = await tour(s.a, s.off, at('12:00'));
    await switchOff(s.a, s.off);
    await owner`update app.tours set status = 'cancelled', cancelled_at = now(), cancel_reason = 'other' where id = ${id}`;
    await owner`update app.tours set attended = true where id = ${id2}`;
    expect((await owner`select status from app.tours where id = ${id}`)[0]?.['status']).toBe('cancelled');
  });

  it('handing a tour to an on receptionist passes, with or without a new time; to an off one it is refused', async () => {
    const s = await setup();
    const keep = await tour(s.a, s.off, at('10:00'));
    const move = await tour(s.a, s.off, at('12:00'));
    const other = await tour(s.a, s.on, at('14:00'));
    await switchOff(s.a, s.off);
    await owner`update app.tours set giver_staff_id = ${s.on} where id = ${keep}`;
    await owner`
      update app.tours set giver_staff_id = ${s.on}, starts_at = ${at('16:00')}::timestamptz, ends_at = ${at('16:10')}::timestamptz
       where id = ${move}`;
    await expectRule(owner`update app.tours set giver_staff_id = ${s.off} where id = ${other}`, 'PROVIDER_ACCESS_OFF');
    const rows = await owner`select giver_staff_id from app.tours where id in (${keep}, ${move})`;
    expect(rows.map((r) => r['giver_staff_id'])).toEqual([s.on, s.on]);
  });
});

describe('the switch and a booking in flight serialise on the staff row (the FOR SHARE of the provider guard)', () => {
  const open: postgres.Sql[] = [];
  afterEach(async () => {
    await Promise.all(open.splice(0).map((c) => c.end({ timeout: 5 })));
  });

  async function session(): Promise<{ c: postgres.Sql; pid: number }> {
    const c = connect();
    open.push(c);
    await c`begin`;
    await c`set local lock_timeout = '10s'`;
    const [r] = await c`select pg_backend_pid() as pid`;
    return { c, pid: r?.['pid'] as number };
  }
  /** Waits until the backend waits on a lock held by `holder`: proves it is parked there and not slow. */
  async function waitUntilBlockedBy(pid: number, holder: number): Promise<void> {
    for (let i = 0; i < 100; i++) {
      const [r] = await owner`
        select 1 as blocked from pg_stat_activity
         where pid = ${pid} and wait_event_type = 'Lock' and ${holder} = any (pg_blocking_pids(${pid}))`;
      if (r) return;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error(`backend ${pid} never blocked on a lock held by ${holder}`);
  }
  const start = <T>(p: Promise<T>): Promise<T> => {
    p.catch(() => {});
    return p;
  };

  async function world() {
    const a = await seedBranch();
    await seedRegularHours(a);
    const typeId = await seedType(a, 'consultant_meeting');
    const { memberId } = await seedMember(a);
    const p = await seedProvider(a, 'consultant');
    const periodId = await seedPeriod(a, p.profileId, SUN);
    const book = (c: postgres.Sql): Promise<string> =>
      insertAppointment(c, a, {
        memberId, staffId: p.staffId, profileId: p.profileId, typeId, periodId, startsAt: at('10:00'), minutes: 60,
        accountId: ACCOUNT, role: 'consultant',
      });
    return { a, staffId: p.staffId, book };
  }

  /** What setStaffAccess does, in this order: the staff row first, then the off row. */
  const switchOffIn = async (c: postgres.Sql, a: Branch, staffId: string): Promise<void> => {
    await c`update app.staff_members set updated_at = now() where id = ${staffId}`;
    await c`insert into app.staff_branch_access_off (organization_id, branch_id, staff_id) values (${a.orgId}, ${a.branchId}, ${staffId})`;
  };

  it('a booking that meets an uncommitted switch-off waits for it, then is refused PROVIDER_ACCESS_OFF', async () => {
    const w = await world();
    const sw = await session();
    const bk = await session();
    await switchOffIn(sw.c, w.a, w.staffId);

    const booking = start(w.book(bk.c));
    await waitUntilBlockedBy(bk.pid, sw.pid);
    // parked: nothing was written meanwhile
    expect(await owner`select 1 from app.appointments where provider_staff_id = ${w.staffId}`).toHaveLength(0);

    await sw.c`commit`;
    await expectRule(booking, 'PROVIDER_ACCESS_OFF');
    await bk.c`rollback`;
    expect(await owner`select 1 from app.appointments where provider_staff_id = ${w.staffId}`).toHaveLength(0);
  });

  it('a switch-off that meets an uncommitted booking waits for it, then goes through, and the appointment stays booked', async () => {
    const w = await world();
    const bk = await session();
    const sw = await session();
    const id = await w.book(bk.c); // holds the FOR SHARE on the staff row, uncommitted

    const switching = start(switchOffIn(sw.c, w.a, w.staffId));
    await waitUntilBlockedBy(sw.pid, bk.pid);
    expect(await owner`select 1 from app.staff_branch_access_off where staff_id = ${w.staffId}`).toHaveLength(0);

    await bk.c`commit`;
    await switching;
    await sw.c`commit`;
    expect(await owner`select 1 from app.staff_branch_access_off where staff_id = ${w.staffId}`).toHaveLength(1);
    const [row] = await owner`select status from app.appointments where id = ${id}`;
    expect(row?.['status']).toBe('confirmed');
  });
});
