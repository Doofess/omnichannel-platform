import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { asApi, expectSqlState, owner, withWorker } from './support/db.js';
import {
  assignTrainer,
  bookTrainerSession,
  linkCouple,
  seedBranch,
  seedBranchIn,
  seedMemberActor,
  seedPackage,
  seedPeriod,
  seedRegularHours,
  seedStaffActor,
  seedType,
  type Actor,
  type Branch,
} from './support/fixtures.js';

// Trainee and couple colour tables (D469, on D210). A trainer keeps a private colour for each of their current trainees
// and for each linked couple of their trainees. The rows belong to the account, the branch and the trainer role: in any
// other acting role the same account reads and writes nothing. A couple colour belongs to the member pair, not to an
// app.couples id, so it survives an unlink and a relink of the same two members. A colour write touches nothing else.
// Fixture rows are seeded as the owner; every assertion about access runs as app_api through asApi.

const ELEVEN = ['blue', 'navy', 'petrol', 'teal', 'green', 'brown', 'orange', 'pink', 'berry', 'violet', 'graphite'];
const ctxOf = (b: Branch, actor: Actor) => ({ orgId: b.orgId, branchId: b.branchId, actor });
const pair = (x: string, y: string): [string, string] => (x < y ? [x, y] : [y, x]);

/**
 * A branch with trainer T (trainees A, B, C and F; A and B are a linked couple), a second trainer S (trainees D and E,
 * a linked couple), a consultant, and A as an account of its own.
 */
async function world() {
  const b = await seedBranch();
  const T = await seedStaffActor(b, 'trainer', { write: true });
  const S = await seedStaffActor(b, 'trainer', { write: true });
  const consultant = await seedStaffActor(b, 'consultant', { write: true });
  // a trainer needs an enabled provider profile before a member can be assigned to them
  const profileT = randomUUID();
  const profileS = randomUUID();
  await owner`
    insert into app.provider_profiles (id, organization_id, branch_id, staff_id, provider_kind, enabled, whatsapp_opt_in)
    values (${profileT}, ${b.orgId}, ${b.branchId}, ${T.staffId!}, 'trainer', true, false),
           (${profileS}, ${b.orgId}, ${b.branchId}, ${S.staffId!}, 'trainer', true, false)`;
  const a = await seedMemberActor(b);
  const [bm, cm, fm, dm, em] = await Promise.all([
    seedMemberActor(b),
    seedMemberActor(b),
    seedMemberActor(b),
    seedMemberActor(b),
    seedMemberActor(b),
  ]);
  for (const m of [a, bm, cm, fm]) await assignTrainer(b, m.memberId, T.staffId!);
  for (const m of [dm, em]) await assignTrainer(b, m.memberId, S.staffId!);
  const ab = await linkCouple(b, a.memberId, bm.memberId);
  const de = await linkCouple(b, dm.memberId, em.memberId);
  return { b, T, S, profileT, consultant, a, bm, cm, fm, dm, em, ab, de };
}
type World = Awaited<ReturnType<typeof world>>;

const seedRows = async (w: World, key = 'blue') => {
  await owner`
    insert into app.user_member_colours (account_id, organization_id, branch_id, member_id, colour_key)
    values (${w.T.accountId}, ${w.b.orgId}, ${w.b.branchId}, ${w.a.memberId}, ${key})`;
  await owner`
    insert into app.user_couple_colours (account_id, organization_id, branch_id, member_a, member_b, colour_key)
    values (${w.T.accountId}, ${w.b.orgId}, ${w.b.branchId}, ${w.ab.memberA}, ${w.ab.memberB}, ${key})`;
};

const readBoth = (w: World, actor: Actor, b: Branch = w.b) =>
  asApi(ctxOf(b, actor), async (tx) => ({
    members: await tx`select colour_key from app.user_member_colours`,
    couples: await tx`select colour_key from app.user_couple_colours`,
  }));

describe('trainee and couple colour tables', () => {
  it('trainer_sets_and_reads_own_trainee_colour', async () => {
    const w = await world();
    await asApi(ctxOf(w.b, w.T), async (tx) => {
      await tx`
        insert into app.user_member_colours (account_id, organization_id, branch_id, member_id, colour_key)
        values (${w.T.accountId}, ${w.b.orgId}, ${w.b.branchId}, ${w.a.memberId}, 'petrol')`;
      await tx`
        insert into app.user_couple_colours (account_id, organization_id, branch_id, member_a, member_b, colour_key)
        values (${w.T.accountId}, ${w.b.orgId}, ${w.b.branchId}, ${w.ab.memberA}, ${w.ab.memberB}, 'brown')`;
    });
    const got = await readBoth(w, w.T);
    expect(got.members).toEqual([{ colour_key: 'petrol' }]);
    expect(got.couples).toEqual([{ colour_key: 'brown' }]);
    await asApi(ctxOf(w.b, w.T), async (tx) => {
      const um = await tx`
        update app.user_member_colours set colour_key = 'pink', updated_at = now() where member_id = ${w.a.memberId}`;
      const uc = await tx`
        update app.user_couple_colours set colour_key = 'navy', updated_at = now()
        where member_a = ${w.ab.memberA} and member_b = ${w.ab.memberB}`;
      expect(um.count + uc.count).toBe(2);
      const dm = await tx`delete from app.user_member_colours where member_id = ${w.a.memberId}`;
      const dc = await tx`delete from app.user_couple_colours where member_a = ${w.ab.memberA}`;
      expect(dm.count + dc.count).toBe(2);
    });
  });

  it('another_account_reads_nothing', async () => {
    const w = await world();
    await seedRows(w);
    for (const actor of [w.consultant, w.S, w.a]) {
      const got = await readBoth(w, actor);
      expect(got.members.length + got.couples.length, String(actor.role)).toBe(0);
    }
    // the second trainer also cannot touch the rows by naming the account
    await asApi(ctxOf(w.b, w.S), async (tx) => {
      const u = await tx`update app.user_member_colours set colour_key = 'green' where account_id = ${w.T.accountId}`;
      const d = await tx`delete from app.user_couple_colours where account_id = ${w.T.accountId}`;
      expect(u.count + d.count).toBe(0);
    });
    const left = await owner`select colour_key from app.user_member_colours where account_id = ${w.T.accountId}`;
    expect(left).toEqual([{ colour_key: 'blue' }]);
  });

  it('trainer_cannot_colour_a_non_trainee', async () => {
    const w = await world();
    await expectSqlState(
      asApi(ctxOf(w.b, w.T), (tx) => tx`
        insert into app.user_member_colours (account_id, organization_id, branch_id, member_id, colour_key)
        values (${w.T.accountId}, ${w.b.orgId}, ${w.b.branchId}, ${w.dm.memberId}, 'blue')`),
      '42501',
    );
  });

  it('non_trainer_role_cannot_read_or_write', async () => {
    const w = await world();
    // the same person also holds a manager role (D137)
    await owner`
      insert into app.staff_role_grants (organization_id, branch_id, staff_id, role, can_read, can_write)
      values (${w.b.orgId}, ${w.b.branchId}, ${w.T.staffId!}, 'manager', true, true)`;
    const manager: Actor = { ...w.T, role: 'manager' };
    // acting as trainer the rows are written and read ...
    await asApi(ctxOf(w.b, w.T), async (tx) => {
      await tx`
        insert into app.user_member_colours (account_id, organization_id, branch_id, member_id, colour_key)
        values (${w.T.accountId}, ${w.b.orgId}, ${w.b.branchId}, ${w.a.memberId}, 'blue')`;
      await tx`
        insert into app.user_couple_colours (account_id, organization_id, branch_id, member_a, member_b, colour_key)
        values (${w.T.accountId}, ${w.b.orgId}, ${w.b.branchId}, ${w.ab.memberA}, ${w.ab.memberB}, 'blue')`;
    });
    const asTrainer = await readBoth(w, w.T);
    expect(asTrainer.members.length + asTrainer.couples.length).toBe(2);
    // ... and acting as manager nothing is visible or changeable
    const asManager = await readBoth(w, manager);
    expect(asManager.members.length + asManager.couples.length).toBe(0);
    await expectSqlState(
      asApi(ctxOf(w.b, manager), (tx) => tx`
        insert into app.user_member_colours (account_id, organization_id, branch_id, member_id, colour_key)
        values (${w.T.accountId}, ${w.b.orgId}, ${w.b.branchId}, ${w.fm.memberId}, 'blue')`),
      '42501',
    );
    await expectSqlState(
      asApi(ctxOf(w.b, manager), (tx) => tx`
        insert into app.user_couple_colours (account_id, organization_id, branch_id, member_a, member_b, colour_key)
        values (${w.T.accountId}, ${w.b.orgId}, ${w.b.branchId}, ${w.ab.memberA}, ${w.ab.memberB}, 'blue')`),
      '42501',
    );
    await asApi(ctxOf(w.b, manager), async (tx) => {
      const um = await tx`update app.user_member_colours set colour_key = 'navy'`;
      const uc = await tx`update app.user_couple_colours set colour_key = 'navy'`;
      const dm = await tx`delete from app.user_member_colours`;
      const dc = await tx`delete from app.user_couple_colours`;
      expect(um.count + uc.count + dm.count + dc.count).toBe(0);
    });
    const left = await owner`
      select (select count(*)::int from app.user_member_colours where account_id = ${w.T.accountId} and colour_key = 'blue') as m,
             (select count(*)::int from app.user_couple_colours where account_id = ${w.T.accountId} and colour_key = 'blue') as c`;
    expect(left[0]).toMatchObject({ m: 1, c: 1 });
    // a consultant acting for the same member writes nothing either
    await expectSqlState(
      asApi(ctxOf(w.b, w.consultant), (tx) => tx`
        insert into app.user_member_colours (account_id, organization_id, branch_id, member_id, colour_key)
        values (${w.consultant.accountId}, ${w.b.orgId}, ${w.b.branchId}, ${w.a.memberId}, 'blue')`),
      '42501',
    );
  });

  it('ex_trainer_keeps_row_but_cannot_change_it', async () => {
    const w = await world();
    await seedRows(w);
    // hand both partners to the second trainer in one transaction (the couple needs one trainer at commit, D224)
    await owner.begin(async (tx) => {
      await tx`
        update app.trainer_assignments set valid_until = now()
        where member_id in (${w.a.memberId}, ${w.bm.memberId}) and valid_until is null`;
      for (const id of [w.a.memberId, w.bm.memberId]) {
        await tx`
          insert into app.trainer_assignments
            (organization_id, branch_id, member_id, trainer_staff_id, valid_from, reason, actor_role)
          values (${w.b.orgId}, ${w.b.branchId}, ${id}, ${w.S.staffId!}, now(), 'test', 'manager')`;
      }
    });
    const got = await readBoth(w, w.T);
    expect(got.members).toEqual([{ colour_key: 'blue' }]);
    expect(got.couples).toEqual([{ colour_key: 'blue' }]);
    await asApi(ctxOf(w.b, w.T), async (tx) => {
      const um = await tx`update app.user_member_colours set colour_key = 'pink'`;
      const uc = await tx`update app.user_couple_colours set colour_key = 'pink'`;
      const dm = await tx`delete from app.user_member_colours`;
      const dc = await tx`delete from app.user_couple_colours`;
      expect(um.count + uc.count + dm.count + dc.count).toBe(0);
    });
    const left = await owner`
      select (select count(*)::int from app.user_member_colours where account_id = ${w.T.accountId} and colour_key = 'blue') as m,
             (select count(*)::int from app.user_couple_colours where account_id = ${w.T.accountId} and colour_key = 'blue') as c`;
    expect(left[0]).toMatchObject({ m: 1, c: 1 });
  });

  it('couple_colour_needs_a_live_couple_of_own_trainees', async () => {
    const w = await world();
    const insertPair = (a: string, b2: string, as: Actor = w.T) =>
      asApi(ctxOf(w.b, as), (tx) => tx`
        insert into app.user_couple_colours (account_id, organization_id, branch_id, member_a, member_b, colour_key)
        values (${as.accountId}, ${w.b.orgId}, ${w.b.branchId}, ${a}, ${b2}, 'blue')`);
    await insertPair(w.ab.memberA, w.ab.memberB);
    // two trainees of T who are not linked to each other
    const [cx, cy] = pair(w.cm.memberId, w.fm.memberId);
    await expectSqlState(insertPair(cx, cy), '42501');
    // a linked pair of another trainer's trainees
    await expectSqlState(insertPair(w.de.memberA, w.de.memberB), '42501');
    // the table keeps the canonical order, like app.couples (the policy refuses the swapped spelling first, so check
    // the constraint as the owner)
    await expectSqlState(
      owner`
        insert into app.user_couple_colours (account_id, organization_id, branch_id, member_a, member_b, colour_key)
        values (${w.T.accountId}, ${w.b.orgId}, ${w.b.branchId}, ${w.ab.memberB}, ${w.ab.memberA}, 'blue')`,
      '23514',
      'user_couple_colours_member_order_check',
    );
    await expectSqlState(insertPair(w.ab.memberB, w.ab.memberA), '42501');
  });

  it('couple_colour_survives_unlink_and_relink', async () => {
    const w = await world();
    await asApi(ctxOf(w.b, w.T), (tx) => tx`
      insert into app.user_couple_colours (account_id, organization_id, branch_id, member_a, member_b, colour_key)
      values (${w.T.accountId}, ${w.b.orgId}, ${w.b.branchId}, ${w.ab.memberA}, ${w.ab.memberB}, 'teal')`);
    await owner.begin(async (tx) => {
      await tx`
        update app.member_records set couple_id = null
        where organization_id = ${w.b.orgId} and branch_id = ${w.b.branchId} and id in (${w.ab.memberA}, ${w.ab.memberB})`;
      await tx`
        update app.couples set unlinked_at = now(), unlinked_by_staff_id = ${w.T.staffId!}, unlink_reason = 'test'
        where id = ${w.ab.coupleId}`;
    });
    // the row stays, as history, and nobody changes it
    expect((await readBoth(w, w.T)).couples).toEqual([{ colour_key: 'teal' }]);
    await asApi(ctxOf(w.b, w.T), async (tx) => {
      const u = await tx`update app.user_couple_colours set colour_key = 'green'`;
      const d = await tx`delete from app.user_couple_colours`;
      expect(u.count + d.count).toBe(0);
    });
    // the same two members linked again (a new couple id) bring the colour back
    const again = await linkCouple(w.b, w.a.memberId, w.bm.memberId);
    expect(again.coupleId).not.toBe(w.ab.coupleId);
    await asApi(ctxOf(w.b, w.T), async (tx) => {
      const u = await tx`update app.user_couple_colours set colour_key = 'green'`;
      expect(u.count).toBe(1);
    });
    expect((await readBoth(w, w.T)).couples).toEqual([{ colour_key: 'green' }]);
  });

  it('other_branch_and_org_contexts_see_nothing', async () => {
    const w = await world();
    await seedRows(w);
    // the same account, acting in a second branch of the same organisation
    const b2 = await seedBranchIn(w.b.orgId);
    await owner`
      insert into app.staff_role_grants (organization_id, branch_id, staff_id, role, can_read, can_write)
      values (${w.b.orgId}, ${b2.branchId}, ${w.T.staffId!}, 'trainer', true, true)`;
    const there = await readBoth(w, w.T, b2);
    expect(there.members.length + there.couples.length).toBe(0);
    // a trainer of another organisation
    const other = await seedBranch();
    const foreign = await seedStaffActor(other, 'trainer', { write: true });
    const away = await readBoth(w, foreign, other);
    expect(away.members.length + away.couples.length).toBe(0);
    // it cannot write about the first organisation's member or pair, under its own context or the first one's
    await expectSqlState(
      asApi(ctxOf(other, foreign), (tx) => tx`
        insert into app.user_member_colours (account_id, organization_id, branch_id, member_id, colour_key)
        values (${foreign.accountId}, ${other.orgId}, ${other.branchId}, ${w.a.memberId}, 'blue')`),
      '42501',
    );
    await expectSqlState(
      asApi(ctxOf(other, foreign), (tx) => tx`
        insert into app.user_couple_colours (account_id, organization_id, branch_id, member_a, member_b, colour_key)
        values (${foreign.accountId}, ${other.orgId}, ${other.branchId}, ${w.ab.memberA}, ${w.ab.memberB}, 'blue')`),
      '42501',
    );
    await expectSqlState(
      asApi(ctxOf(other, foreign), (tx) => tx`
        insert into app.user_member_colours (account_id, organization_id, branch_id, member_id, colour_key)
        values (${foreign.accountId}, ${w.b.orgId}, ${w.b.branchId}, ${w.a.memberId}, 'blue')`),
      '42501',
    );
    // and the second branch context cannot write a row about the first branch's trainee either
    await expectSqlState(
      asApi(ctxOf(b2, w.T), (tx) => tx`
        insert into app.user_member_colours (account_id, organization_id, branch_id, member_id, colour_key)
        values (${w.T.accountId}, ${w.b.orgId}, ${w.b.branchId}, ${w.cm.memberId}, 'blue')`),
      '42501',
    );
  });

  it('colour_outside_palette_violates_check', async () => {
    const w = await world();
    await expectSqlState(
      asApi(ctxOf(w.b, w.T), (tx) => tx`
        insert into app.user_member_colours (account_id, organization_id, branch_id, member_id, colour_key)
        values (${w.T.accountId}, ${w.b.orgId}, ${w.b.branchId}, ${w.a.memberId}, 'red')`),
      '23514',
      'user_member_colours_colour_key_check',
    );
    await expectSqlState(
      asApi(ctxOf(w.b, w.T), (tx) => tx`
        insert into app.user_couple_colours (account_id, organization_id, branch_id, member_a, member_b, colour_key)
        values (${w.T.accountId}, ${w.b.orgId}, ${w.b.branchId}, ${w.ab.memberA}, ${w.ab.memberB}, 'red')`),
      '23514',
      'user_couple_colours_colour_key_check',
    );
  });

  it('new_keys_accepted_in_all_four_tables', async () => {
    const w = await world();
    const day = '2027-01-03';
    await seedRegularHours(w.b);
    const type = await seedType(w.b, 'trainer_session');
    const profileId = w.profileT;
    const session = await bookTrainerSession(owner, w.b, {
      packageId: await seedPackage(w.b, w.fm.memberId, { count: 3 }),
      memberId: w.fm.memberId,
      staffId: w.T.staffId!,
      profileId,
      typeId: type,
      periodId: await seedPeriod(w.b, profileId, day),
      startsAt: `${day}T10:00:00+02:00`,
      minutes: 60,
      accountId: w.T.accountId,
    });
    await asApi(ctxOf(w.b, w.T), async (tx) => {
      for (const key of ELEVEN) {
        await tx`
          insert into app.user_type_colours (account_id, appointment_type_id, colour_key)
          values (${w.T.accountId}, ${type}, ${key})
          on conflict (account_id, appointment_type_id) do update set colour_key = excluded.colour_key`;
        await tx`
          insert into app.user_appointment_colours (account_id, appointment_id, colour_key)
          values (${w.T.accountId}, ${session}, ${key})
          on conflict (account_id, appointment_id) do update set colour_key = excluded.colour_key`;
        await tx`
          insert into app.user_member_colours (account_id, organization_id, branch_id, member_id, colour_key)
          values (${w.T.accountId}, ${w.b.orgId}, ${w.b.branchId}, ${w.a.memberId}, ${key})
          on conflict (account_id, member_id) do update set colour_key = excluded.colour_key`;
        await tx`
          insert into app.user_couple_colours (account_id, organization_id, branch_id, member_a, member_b, colour_key)
          values (${w.T.accountId}, ${w.b.orgId}, ${w.b.branchId}, ${w.ab.memberA}, ${w.ab.memberB}, ${key})
          on conflict (account_id, member_a, member_b) do update set colour_key = excluded.colour_key`;
      }
    });
    const [c] = await owner`
      select (select colour_key from app.user_type_colours where account_id = ${w.T.accountId}) as t,
             (select colour_key from app.user_appointment_colours where account_id = ${w.T.accountId}) as a,
             (select colour_key from app.user_member_colours where account_id = ${w.T.accountId}) as m,
             (select colour_key from app.user_couple_colours where account_id = ${w.T.accountId}) as c`;
    expect(c).toEqual({ t: 'graphite', a: 'graphite', m: 'graphite', c: 'graphite' });
    await asApi(ctxOf(w.b, w.T), (tx) => tx`
      update app.user_member_colours set colour_key = 'petrol' where member_id = ${w.a.memberId}`);
    expect(
      await owner`select colour_key from app.user_member_colours where member_id = ${w.a.memberId}`,
    ).toEqual([{ colour_key: 'petrol' }]);
  });

  it('write_changes_no_member_version_and_no_outbox', async () => {
    const w = await world();
    const snap = async () => {
      const members = await owner`
        select id::text as id, version::text as v from app.member_records
        where id in (${w.a.memberId}, ${w.bm.memberId}) order by id`;
      const [couple] = await owner`select version::text as v from app.couples where id = ${w.ab.coupleId}`;
      const [o] = await owner`
        select count(*)::int as n from app.outbox_events where organization_id = ${w.b.orgId}`;
      return { members: [...members], couple: couple!['v'], outbox: o!['n'] };
    };
    const before = await snap();
    await asApi(ctxOf(w.b, w.T), async (tx) => {
      await tx`
        insert into app.user_member_colours (account_id, organization_id, branch_id, member_id, colour_key)
        values (${w.T.accountId}, ${w.b.orgId}, ${w.b.branchId}, ${w.a.memberId}, 'violet')`;
      await tx`
        update app.user_member_colours set colour_key = 'graphite', updated_at = now() where member_id = ${w.a.memberId}`;
      await tx`
        insert into app.user_couple_colours (account_id, organization_id, branch_id, member_a, member_b, colour_key)
        values (${w.T.accountId}, ${w.b.orgId}, ${w.b.branchId}, ${w.ab.memberA}, ${w.ab.memberB}, 'violet')`;
      await tx`
        update app.user_couple_colours set colour_key = 'blue', updated_at = now() where member_a = ${w.ab.memberA}`;
    });
    expect(await snap()).toEqual(before);
  });

  it('worker_has_no_privilege', async () => {
    const [p] = await owner`
      select has_table_privilege('app_worker', 'app.user_member_colours', 'SELECT') as ms,
             has_table_privilege('app_worker', 'app.user_couple_colours', 'SELECT') as cs,
             has_table_privilege('app_worker', 'app.user_member_colours', 'INSERT') as mi,
             has_table_privilege('app_worker', 'app.user_couple_colours', 'INSERT') as ci`;
    expect(p).toEqual({ ms: false, cs: false, mi: false, ci: false });
    await expectSqlState(withWorker((tx) => tx`select 1 from app.user_member_colours`), '42501');
    await expectSqlState(withWorker((tx) => tx`select 1 from app.user_couple_colours`), '42501');
  });
});
