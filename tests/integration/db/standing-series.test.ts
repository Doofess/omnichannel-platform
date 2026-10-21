import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { asApi, expectRule, expectSqlState, owner, withWorker } from './support/db.js';
import {
  bookTrainerSession,
  seedPackage,
  seedBranch,
  seedBranchIn,
  seedMember,
  seedPeriod,
  seedRegularHours,
  seedStaffActor,
  seedType,
  seedMemberActor,
  type Actor,
  type Branch,
} from './support/fixtures.js';

// Plan 8, Task 2 (D188, D191): standing weekly series. Three tables (series, slots, occurrences), written only by
// app.save_standing_series and app.stop_standing_series; app_api reads them as the series' trainer or a manager of the
// branch, app_worker reads them all. Every assertion about authority runs as app_api through asApi; the owner only
// seeds fixtures and reads back.

type Staff = Actor & { staffId: string };

/** A provider profile for a staff member who already holds the kind role grant (seedStaffActor made it). */
async function profileFor(b: Branch, staffId: string, kind: 'trainer' | 'consultant'): Promise<string> {
  const id = randomUUID();
  await owner`
    insert into app.provider_profiles
      (id, organization_id, branch_id, staff_id, provider_kind, enabled, whatsapp_opt_in)
    values (${id}, ${b.orgId}, ${b.branchId}, ${staffId}, ${kind}, true, false)`;
  return id;
}
type Slot = { weekday: number; local_time: string; duration_minutes: number };

const MON_1900: Slot = { weekday: 1, local_time: '19:00', duration_minutes: 60 };
const THU_1730: Slot = { weekday: 4, local_time: '17:30', duration_minutes: 60 };
const WED_0800: Slot = { weekday: 3, local_time: '08:00', duration_minutes: 45 };

const ctxOf = (b: Branch, actor: Actor) => ({ orgId: b.orgId, branchId: b.branchId, actor });

async function expectDenied(p: Promise<unknown>, what: string): Promise<void> {
  await expect(p, what).rejects.toMatchObject({ code: '42501', message: expect.stringContaining('permission denied') });
}

async function assign(b: Branch, memberId: string, trainerStaffId: string): Promise<void> {
  await owner`
    insert into app.trainer_assignments
      (organization_id, branch_id, member_id, trainer_staff_id, valid_from, reason, actor_role)
    values (${b.orgId}, ${b.branchId}, ${memberId}, ${trainerStaffId},
            ${new Date(Date.now() - 86_400_000).toISOString()}, 'test assignment', 'manager')`;
}

async function trainerWithProfile(b: Branch): Promise<{ actor: Staff; profileId: string }> {
  const actor = (await seedStaffActor(b, 'trainer', { write: true })) as Staff;
  return { actor, profileId: await profileFor(b, actor.staffId, 'trainer') };
}

async function traineeOf(b: Branch, trainer: Staff): Promise<string> {
  const { memberId } = await seedMember(b);
  await assign(b, memberId, trainer.staffId);
  return memberId;
}

type World = Awaited<ReturnType<typeof buildWorld>>;
let w: World;

async function buildWorld() {
  const b = await seedBranch();
  const trainer = await trainerWithProfile(b);
  const other = await trainerWithProfile(b);
  const consultantActor = (await seedStaffActor(b, 'consultant', { write: true })) as Staff;
  const consultantProfile = await profileFor(b, consultantActor.staffId, 'consultant');
  const receptionist = (await seedStaffActor(b, 'receptionist', { write: true })) as Staff;
  const manager = (await seedStaffActor(b, 'manager', { write: true })) as Staff;
  const readOnlyManager = (await seedStaffActor(b, 'manager', { write: false })) as Staff;
  const typeId = await seedType(b, 'trainer_session', 60);
  const meetingTypeId = await seedType(b, 'consultant_meeting', 30);
  return { b, trainer, other, consultantActor, consultantProfile, receptionist, manager, readOnlyManager, typeId, meetingTypeId };
}

beforeAll(async () => {
  w = await buildWorld();
}, 60_000);

type SaveArgs = {
  series?: string | null;
  profile?: string | null;
  member?: string | null;
  type?: string | null;
  booksFrom?: string;
  slots?: unknown;
  version?: number | null;
};

const save = (actor: Actor, a: SaveArgs, b: Branch = w.b) =>
  asApi(
    ctxOf(b, actor),
    (tx) => tx`
      select * from app.save_standing_series(
        ${a.series ?? null}::uuid, ${a.profile ?? null}::uuid, ${a.member ?? null}::uuid, ${a.type ?? null}::uuid,
        ${a.booksFrom ?? '2027-02-07'}::date, ${JSON.stringify(a.slots ?? [MON_1900, THU_1730])}::text::jsonb,
        ${a.version ?? null}::bigint)`,
  );

const stop = (actor: Actor, series: string, version: number, reason = 'stopped_by_staff', b: Branch = w.b) =>
  asApi(ctxOf(b, actor), (tx) => tx`select app.stop_standing_series(${series}::uuid, ${version}::bigint, ${reason}) as v`);

/** A fresh trainee of the world's trainer with a series saved by that trainer; returns ids. */
async function seededSeries(slots: Slot[] = [MON_1900, THU_1730]) {
  const memberId = await traineeOf(w.b, w.trainer.actor);
  const [r] = await save(w.trainer.actor, {
    profile: w.trainer.profileId,
    member: memberId,
    type: w.typeId,
    slots,
  });
  return { memberId, seriesId: r!['series_id'] as string };
}

const slotRows = (seriesId: string) =>
  owner`select weekday, to_char(local_time, 'HH24:MI') as local_time, duration_minutes, retired_at
        from app.standing_series_slots where series_id = ${seriesId} order by retired_at nulls last, weekday, local_time`;

describe('app.save_standing_series: create', () => {
  it('trainer_saves_a_series_for_own_trainee_version_1_with_two_slots', async () => {
    const memberId = await traineeOf(w.b, w.trainer.actor);
    const rows = await save(w.trainer.actor, { profile: w.trainer.profileId, member: memberId, type: w.typeId });
    expect(rows.length).toBe(1);
    expect(Number(rows[0]!['version'])).toBe(1);
    const seriesId = rows[0]!['series_id'] as string;
    const [s] = await owner`select * from app.standing_series where id = ${seriesId}`;
    expect(s).toMatchObject({
      organization_id: w.b.orgId,
      branch_id: w.b.branchId,
      member_id: memberId,
      trainer_staff_id: w.trainer.actor.staffId,
      provider_profile_id: w.trainer.profileId,
      appointment_type_id: w.typeId,
      state: 'active',
      stopped_at: null,
      stop_reason: null,
      created_by_account_id: w.trainer.actor.accountId,
      created_by_staff_id: w.trainer.actor.staffId,
      created_by_role: 'trainer',
    });
    expect(String(s!['books_from'])).toContain('2027');
    expect(Number(s!['version'])).toBe(1);
    expect((await slotRows(seriesId)).map((r) => ({ ...r, retired_at: r['retired_at'] }))).toEqual([
      { weekday: 1, local_time: '19:00', duration_minutes: 60, retired_at: null },
      { weekday: 4, local_time: '17:30', duration_minutes: 60, retired_at: null },
    ]);
  });

  it('trainee_assigned_to_another_trainer_is_trainer_not_assigned', async () => {
    const memberId = await traineeOf(w.b, w.other.actor);
    await expectRule(
      save(w.trainer.actor, { profile: w.trainer.profileId, member: memberId, type: w.typeId }),
      'TRAINER_NOT_ASSIGNED',
    );
    // a member nobody trains
    const { memberId: nobody } = await seedMember(w.b);
    await expectRule(
      save(w.trainer.actor, { profile: w.trainer.profileId, member: nobody, type: w.typeId }),
      'TRAINER_NOT_ASSIGNED',
    );
    // a manager saving on the trainer's behalf is held to the same assignment
    await expectRule(
      save(w.manager, { profile: w.trainer.profileId, member: memberId, type: w.typeId }),
      'TRAINER_NOT_ASSIGNED',
    );
  });

  it('an_ended_assignment_is_not_current', async () => {
    const memberId = await traineeOf(w.b, w.trainer.actor);
    await owner`
      update app.trainer_assignments set valid_until = now() - interval '1 minute'
      where member_id = ${memberId} and trainer_staff_id = ${w.trainer.actor.staffId}`;
    await expectRule(
      save(w.trainer.actor, { profile: w.trainer.profileId, member: memberId, type: w.typeId }),
      'TRAINER_NOT_ASSIGNED',
    );
  });

  it('a_second_active_series_for_the_same_pair_is_standing_series_exists', async () => {
    const { memberId, seriesId } = await seededSeries();
    await expectRule(
      save(w.trainer.actor, { profile: w.trainer.profileId, member: memberId, type: w.typeId, slots: [WED_0800] }),
      'STANDING_SERIES_EXISTS',
    );
    await expectRule(
      save(w.manager, { profile: w.trainer.profileId, member: memberId, type: w.typeId, slots: [WED_0800] }),
      'STANDING_SERIES_EXISTS',
    );
    // after a stop the pair is free again
    await stop(w.trainer.actor, seriesId, 1);
    const again = await save(w.trainer.actor, {
      profile: w.trainer.profileId,
      member: memberId,
      type: w.typeId,
      slots: [WED_0800],
    });
    expect(again.length).toBe(1);
  });

  it('the_partial_unique_index_is_the_final_guard_for_active_pairs', async () => {
    const { memberId } = await seededSeries();
    await expectSqlState(
      owner`
        insert into app.standing_series
          (organization_id, branch_id, member_id, trainer_staff_id, provider_profile_id, appointment_type_id,
           books_from, created_by_account_id, created_by_staff_id, created_by_role)
        values (${w.b.orgId}, ${w.b.branchId}, ${memberId}, ${w.trainer.actor.staffId}, ${w.trainer.profileId},
                ${w.typeId}, '2027-02-07', ${w.trainer.actor.accountId}, ${w.trainer.actor.staffId}, 'trainer')`,
      '23505',
      'standing_series_active_pair_key',
    );
  });

  it('receptionist_is_forbidden_and_a_manager_of_the_branch_succeeds', async () => {
    const memberId = await traineeOf(w.b, w.trainer.actor);
    const args = { profile: w.trainer.profileId, member: memberId, type: w.typeId };
    await expectRule(save(w.receptionist, args), 'FORBIDDEN');
    await expectRule(save(w.readOnlyManager, args), 'FORBIDDEN');
    // another trainer, even with a trainer grant, does not own this profile
    await expectRule(save(w.other.actor, args), 'FORBIDDEN');
    const rows = await save(w.manager, args);
    expect(Number(rows[0]!['version'])).toBe(1);
    const [s] = await owner`select created_by_role, created_by_staff_id, trainer_staff_id from app.standing_series
                            where id = ${rows[0]!['series_id'] as string}`;
    expect({ ...s }).toEqual({
      created_by_role: 'manager',
      created_by_staff_id: w.manager.staffId,
      trainer_staff_id: w.trainer.actor.staffId,
    });
  });

  it('a_manager_of_another_branch_is_forbidden', async () => {
    const memberId = await traineeOf(w.b, w.trainer.actor);
    const other = await seedBranchIn(w.b.orgId);
    const foreignManager = (await seedStaffActor(other, 'manager', { write: true })) as Staff;
    // the other branch cannot even see the profile
    await expectRule(
      save(foreignManager, { profile: w.trainer.profileId, member: memberId, type: w.typeId }, other),
      'NOT_FOUND',
    );
  });

  it('unknown_profile_member_and_type_are_not_found', async () => {
    const memberId = await traineeOf(w.b, w.trainer.actor);
    const ok = { profile: w.trainer.profileId, member: memberId, type: w.typeId };
    await expectRule(save(w.trainer.actor, { ...ok, profile: randomUUID() }), 'NOT_FOUND');
    await expectRule(save(w.trainer.actor, { ...ok, member: randomUUID() }), 'NOT_FOUND');
    await expectRule(save(w.trainer.actor, { ...ok, type: randomUUID() }), 'NOT_FOUND');
  });

  it('a_consultant_profile_or_a_non_trainer_session_type_is_invalid_request', async () => {
    const memberId = await traineeOf(w.b, w.trainer.actor);
    await expectRule(
      save(w.trainer.actor, { profile: w.trainer.profileId, member: memberId, type: w.meetingTypeId }),
      'INVALID_REQUEST',
    );
    // the consultant owns the consultant profile; the kind is what is refused
    await expectRule(
      save(w.consultantActor, { profile: w.consultantProfile, member: memberId, type: w.typeId }),
      'INVALID_REQUEST',
    );
    await expectRule(
      save(w.manager, { profile: w.consultantProfile, member: memberId, type: w.typeId }),
      'INVALID_REQUEST',
    );
    // a trainer has no authority over someone else's consultant profile
    await expectRule(
      save(w.trainer.actor, { profile: w.consultantProfile, member: memberId, type: w.typeId }),
      'FORBIDDEN',
    );
  });

  it('a_member_actor_and_an_unauthenticated_context_are_refused', async () => {
    const memberActor = await seedMemberActor(w.b);
    await expectRule(
      save(memberActor, { profile: w.trainer.profileId, member: memberActor.memberId, type: w.typeId }),
      'FORBIDDEN',
    );
    const ghost: Actor = { accountId: randomUUID(), sessionId: randomUUID(), role: 'trainer' };
    await expectRule(
      save(ghost, { profile: w.trainer.profileId, member: randomUUID(), type: w.typeId }),
      'UNAUTHENTICATED',
    );
  });

  it.each([
    ['not_an_array', { weekday: 1, local_time: '19:00', duration_minutes: 60 }],
    ['empty', []],
    ['off_grid_19_15', [{ weekday: 1, local_time: '19:15', duration_minutes: 60 }]],
    ['seconds', [{ weekday: 1, local_time: '19:00:30', duration_minutes: 60 }]],
    ['weekday_7', [{ weekday: 7, local_time: '19:00', duration_minutes: 60 }]],
    ['weekday_text', [{ weekday: '1', local_time: '19:00', duration_minutes: 60 }]],
    ['duration_0', [{ weekday: 1, local_time: '19:00', duration_minutes: 0 }]],
    ['duration_20', [{ weekday: 1, local_time: '19:00', duration_minutes: 20 }]],
    ['duration_255', [{ weekday: 1, local_time: '19:00', duration_minutes: 255 }]],
    ['duration_missing', [{ weekday: 1, local_time: '19:00' }]],
    ['element_null', [null]],
    ['overlap_same_weekday', [MON_1900, { weekday: 1, local_time: '19:30', duration_minutes: 60 }]],
    ['duplicate_slot', [MON_1900, MON_1900]],
    [
      'fifteen_slots',
      Array.from({ length: 15 }, (_, i) => ({ weekday: i % 7, local_time: `${String(6 + Math.floor(i / 7) * 3).padStart(2, '0')}:00`, duration_minutes: 30 })),
    ],
  ])('slots_%s_are_invalid_request', async (_name, slots) => {
    const memberId = await traineeOf(w.b, w.trainer.actor);
    await expectRule(
      save(w.trainer.actor, { profile: w.trainer.profileId, member: memberId, type: w.typeId, slots }),
      'INVALID_REQUEST',
    );
    const [n] = await owner`select count(*)::int as n from app.standing_series where member_id = ${memberId}`;
    expect(n!['n']).toBe(0);
  });

  it('touching_slots_and_fourteen_slots_are_valid', async () => {
    const memberId = await traineeOf(w.b, w.trainer.actor);
    const fourteen = Array.from({ length: 14 }, (_, i) => ({
      weekday: i % 7,
      local_time: i < 7 ? '06:00' : '09:00',
      duration_minutes: 60,
    }));
    const rows = await save(w.trainer.actor, {
      profile: w.trainer.profileId,
      member: memberId,
      type: w.typeId,
      slots: fourteen,
    });
    expect((await slotRows(rows[0]!['series_id'] as string)).length).toBe(14);
    const touching = await traineeOf(w.b, w.trainer.actor);
    const ok = await save(w.trainer.actor, {
      profile: w.trainer.profileId,
      member: touching,
      type: w.typeId,
      slots: [MON_1900, { weekday: 1, local_time: '20:00', duration_minutes: 30 }],
    });
    expect(Number(ok[0]!['version'])).toBe(1);
  });
});

describe('app.save_standing_series: change', () => {
  it('a_stale_version_is_version_conflict_and_changes_nothing', async () => {
    const { seriesId } = await seededSeries();
    await expectRule(
      save(w.trainer.actor, { series: seriesId, slots: [WED_0800], version: 7 }),
      'VERSION_CONFLICT',
    );
    await expectRule(save(w.trainer.actor, { series: seriesId, slots: [WED_0800], version: null }), 'VERSION_CONFLICT');
    const rows = await slotRows(seriesId);
    expect(rows.length).toBe(2);
    expect(rows.every((r) => r['retired_at'] === null)).toBe(true);
    const [s] = await owner`select version from app.standing_series where id = ${seriesId}`;
    expect(Number(s!['version'])).toBe(1);
  });

  it('a_good_change_retires_the_old_slots_inserts_the_new_ones_and_bumps_to_version_2', async () => {
    const { seriesId } = await seededSeries();
    const rows = await save(w.trainer.actor, {
      series: seriesId,
      slots: [WED_0800],
      booksFrom: '2027-03-07',
      version: 1,
    });
    expect(rows[0]).toMatchObject({ series_id: seriesId });
    expect(Number(rows[0]!['version'])).toBe(2);
    const [s] = await owner`select version, books_from::text as books_from, state from app.standing_series where id = ${seriesId}`;
    expect({ ...s, version: Number(s!['version']) }).toEqual({ version: 2, books_from: '2027-03-07', state: 'active' });
    const slots = await slotRows(seriesId);
    expect(slots.map((r) => [r['weekday'], r['local_time'], r['retired_at'] === null])).toEqual([
      [1, '19:00', false],
      [4, '17:30', false],
      [3, '08:00', true],
    ]);
  });

  it('retiring_keeps_the_old_slot_rows_and_the_change_can_repeat', async () => {
    const { seriesId } = await seededSeries();
    await save(w.trainer.actor, { series: seriesId, slots: [WED_0800], version: 1 });
    // the same weekday/time as a retired slot is allowed again (the unique index is on live slots)
    const rows = await save(w.trainer.actor, { series: seriesId, slots: [MON_1900], version: 2 });
    expect(Number(rows[0]!['version'])).toBe(3);
    const all = await owner`select count(*)::int as n, count(retired_at)::int as retired from app.standing_series_slots where series_id = ${seriesId}`;
    expect({ ...all[0] }).toEqual({ n: 4, retired: 3 });
  });

  it('a_manager_may_change_the_series_and_a_stranger_may_not', async () => {
    const { seriesId } = await seededSeries();
    await expectRule(save(w.receptionist, { series: seriesId, slots: [WED_0800], version: 1 }), 'FORBIDDEN');
    await expectRule(save(w.other.actor, { series: seriesId, slots: [WED_0800], version: 1 }), 'FORBIDDEN');
    await expectRule(save(w.readOnlyManager, { series: seriesId, slots: [WED_0800], version: 1 }), 'FORBIDDEN');
    const rows = await save(w.manager, { series: seriesId, slots: [WED_0800], version: 1 });
    expect(Number(rows[0]!['version'])).toBe(2);
    // the creator columns record who made the series, not who last changed it
    const [s] = await owner`select created_by_role from app.standing_series where id = ${seriesId}`;
    expect(s!['created_by_role']).toBe('trainer');
  });

  it('an_unknown_series_is_not_found_and_other_branches_cannot_see_it', async () => {
    const { seriesId } = await seededSeries();
    await expectRule(save(w.trainer.actor, { series: randomUUID(), slots: [WED_0800], version: 1 }), 'NOT_FOUND');
    const other = await seedBranchIn(w.b.orgId);
    const foreignManager = (await seedStaffActor(other, 'manager', { write: true })) as Staff;
    await expectRule(save(foreignManager, { series: seriesId, slots: [WED_0800], version: 1 }, other), 'NOT_FOUND');
  });

  it('the_assignment_is_checked_on_a_change_and_the_member_cannot_be_swapped', async () => {
    const { memberId, seriesId } = await seededSeries();
    await expectRule(
      save(w.trainer.actor, { series: seriesId, member: randomUUID(), slots: [WED_0800], version: 1 }),
      'INVALID_REQUEST',
    );
    await expectRule(
      save(w.trainer.actor, { series: seriesId, type: w.meetingTypeId, slots: [WED_0800], version: 1 }),
      'INVALID_REQUEST',
    );
    // matching identifiers are accepted
    const same = await save(w.trainer.actor, {
      series: seriesId,
      profile: w.trainer.profileId,
      member: memberId,
      type: w.typeId,
      slots: [WED_0800],
      version: 1,
    });
    expect(Number(same[0]!['version'])).toBe(2);
    await owner`
      update app.trainer_assignments set valid_until = now() - interval '1 minute'
      where member_id = ${memberId} and trainer_staff_id = ${w.trainer.actor.staffId}`;
    await expectRule(save(w.trainer.actor, { series: seriesId, slots: [MON_1900], version: 2 }), 'TRAINER_NOT_ASSIGNED');
  });

  it('a_stopped_series_cannot_be_changed', async () => {
    const { seriesId } = await seededSeries();
    await stop(w.trainer.actor, seriesId, 1);
    await expectRule(save(w.trainer.actor, { series: seriesId, slots: [WED_0800], version: 2 }), 'INVALID_REQUEST');
  });

  it('invalid_slots_on_a_change_leave_the_series_untouched', async () => {
    const { seriesId } = await seededSeries();
    await expectRule(
      save(w.trainer.actor, { series: seriesId, slots: [{ weekday: 1, local_time: '19:15', duration_minutes: 60 }], version: 1 }),
      'INVALID_REQUEST',
    );
    const rows = await slotRows(seriesId);
    expect(rows.length).toBe(2);
    expect(rows.every((r) => r['retired_at'] === null)).toBe(true);
  });
});

describe('app.stop_standing_series', () => {
  it('stop_sets_state_stopped_and_stop_reason_stopped_by_staff', async () => {
    const { seriesId } = await seededSeries();
    const [r] = await stop(w.trainer.actor, seriesId, 1);
    expect(Number(r!['v'])).toBe(2);
    const [s] = await owner`select state, stop_reason, stopped_at, version from app.standing_series where id = ${seriesId}`;
    expect(s).toMatchObject({ state: 'stopped', stop_reason: 'stopped_by_staff' });
    expect(s!['stopped_at']).toBeInstanceOf(Date);
    expect(Number(s!['version'])).toBe(2);
    // stopping does not touch the slot rows: the worker decides by the series state
    expect((await slotRows(seriesId)).every((x) => x['retired_at'] === null)).toBe(true);
  });

  it('a_manager_may_stop_and_a_stranger_may_not', async () => {
    const a = await seededSeries();
    await expectRule(stop(w.receptionist, a.seriesId, 1), 'FORBIDDEN');
    await expectRule(stop(w.other.actor, a.seriesId, 1), 'FORBIDDEN');
    await expectRule(stop(w.readOnlyManager, a.seriesId, 1), 'FORBIDDEN');
    const [r] = await stop(w.manager, a.seriesId, 1);
    expect(Number(r!['v'])).toBe(2);
  });

  it('stale_version_is_version_conflict_and_unknown_series_is_not_found', async () => {
    const { seriesId } = await seededSeries();
    await expectRule(stop(w.trainer.actor, seriesId, 5), 'VERSION_CONFLICT');
    await expectRule(stop(w.trainer.actor, randomUUID(), 1), 'NOT_FOUND');
    const [s] = await owner`select state from app.standing_series where id = ${seriesId}`;
    expect(s!['state']).toBe('active');
  });

  it('stopping_twice_and_an_unknown_reason_are_invalid_request', async () => {
    const { seriesId } = await seededSeries();
    await expectRule(stop(w.trainer.actor, seriesId, 1, 'because'), 'INVALID_REQUEST');
    await stop(w.trainer.actor, seriesId, 1);
    await expectRule(stop(w.trainer.actor, seriesId, 2), 'INVALID_REQUEST');
    await expectRule(stop(w.trainer.actor, seriesId, 1), 'VERSION_CONFLICT');
  });
});

describe('standing series: visibility and grants', () => {
  it('the_series_trainer_and_a_manager_see_the_rows_everyone_else_sees_none', async () => {
    const { seriesId } = await seededSeries();
    // an occurrence row, so all three tables have something to see
    const [slot] = await owner`select id from app.standing_series_slots where series_id = ${seriesId} limit 1`;
    await owner`
      insert into app.standing_occurrences (organization_id, branch_id, series_id, slot_id, local_date, outcome, skip_reason)
      values (${w.b.orgId}, ${w.b.branchId}, ${seriesId}, ${slot!['id'] as string}, '2027-02-08', 'skipped', 'NO_CREDIT')`;
    const counts = (actor: Actor, b: Branch = w.b) =>
      asApi(ctxOf(b, actor), async (tx) => {
        const [s] = await tx`select count(*)::int as n from app.standing_series where id = ${seriesId}`;
        const [l] = await tx`select count(*)::int as n from app.standing_series_slots where series_id = ${seriesId}`;
        const [o] = await tx`select count(*)::int as n from app.standing_occurrences where series_id = ${seriesId}`;
        return [s!['n'], l!['n'], o!['n']];
      });
    expect(await counts(w.trainer.actor)).toEqual([1, 2, 1]);
    expect(await counts(w.manager)).toEqual([1, 2, 1]);
    expect(await counts(w.readOnlyManager)).toEqual([1, 2, 1]);
    expect(await counts(w.other.actor)).toEqual([0, 0, 0]);
    expect(await counts(w.receptionist)).toEqual([0, 0, 0]);
    expect(await counts(w.consultantActor)).toEqual([0, 0, 0]);
    expect(await counts(await seedMemberActor(w.b))).toEqual([0, 0, 0]);
    const other = await seedBranchIn(w.b.orgId);
    const foreignManager = (await seedStaffActor(other, 'manager', { write: true })) as Staff;
    expect(await counts(foreignManager, other)).toEqual([0, 0, 0]);
  });

  it('app_worker_reads_the_rows_of_every_branch_and_the_appointment_column', async () => {
    const { seriesId } = await seededSeries();
    const n = await withWorker(async (tx) => {
      const [s] = await tx`select count(*)::int as n from app.standing_series where id = ${seriesId}`;
      const [l] = await tx`select count(*)::int as n from app.standing_series_slots where series_id = ${seriesId}`;
      await tx`select count(*) from app.standing_occurrences`;
      await tx`select standing_series_id from app.appointments limit 1`;
      return [s!['n'], l!['n']];
    });
    expect(n).toEqual([1, 2]);
  });

  it('app_worker_cannot_write_the_tables', async () => {
    const { seriesId } = await seededSeries();
    await expectDenied(withWorker((tx) => tx`update app.standing_series set books_from = '2027-05-01' where id = ${seriesId}`), 'worker update series');
    await expectDenied(withWorker((tx) => tx`update app.standing_series_slots set retired_at = now() where series_id = ${seriesId}`), 'worker update slots');
    await expectDenied(withWorker((tx) => tx`delete from app.standing_occurrences`), 'worker delete occurrences');
    await expectDenied(
      withWorker(
        (tx) => tx`insert into app.standing_occurrences (organization_id, branch_id, series_id, slot_id, local_date, outcome, skip_reason)
                   values (${w.b.orgId}, ${w.b.branchId}, ${seriesId}, ${randomUUID()}, '2027-02-08', 'skipped', 'NO_CREDIT')`,
      ),
      'worker insert occurrences',
    );
  });

  it('app_api_has_no_insert_update_or_delete_on_the_tables', async () => {
    const { seriesId } = await seededSeries();
    const actor = w.manager;
    const run = (q: (tx: Parameters<Parameters<typeof asApi>[1]>[0]) => Promise<unknown>) => asApi(ctxOf(w.b, actor), q);
    await expectDenied(
      run(
        (tx) => tx`insert into app.standing_occurrences (organization_id, branch_id, series_id, slot_id, local_date, outcome, skip_reason)
                   values (${w.b.orgId}, ${w.b.branchId}, ${seriesId}, ${randomUUID()}, '2027-02-08', 'skipped', 'NO_CREDIT')`,
      ),
      'insert occurrences',
    );
    await expectDenied(
      run(
        (tx) => tx`insert into app.standing_series_slots (organization_id, branch_id, series_id, weekday, local_time, duration_minutes)
                   values (${w.b.orgId}, ${w.b.branchId}, ${seriesId}, 2, '10:00', 60)`,
      ),
      'insert slots',
    );
    await expectDenied(
      run(
        (tx) => tx`insert into app.standing_series
                     (organization_id, branch_id, member_id, trainer_staff_id, provider_profile_id, appointment_type_id,
                      books_from, created_by_account_id, created_by_role)
                   values (${w.b.orgId}, ${w.b.branchId}, ${randomUUID()}, ${w.trainer.actor.staffId}, ${w.trainer.profileId},
                           ${w.typeId}, '2027-02-07', ${actor.accountId}, 'manager')`,
      ),
      'insert series',
    );
    await expectDenied(run((tx) => tx`update app.standing_series set state = 'stopped' where id = ${seriesId}`), 'update series');
    await expectDenied(run((tx) => tx`update app.standing_series_slots set retired_at = now() where series_id = ${seriesId}`), 'update slots');
    await expectDenied(run((tx) => tx`update app.standing_occurrences set outcome = 'skipped'`), 'update occurrences');
    await expectDenied(run((tx) => tx`delete from app.standing_series where id = ${seriesId}`), 'delete series');
    await expectDenied(run((tx) => tx`delete from app.standing_series_slots where series_id = ${seriesId}`), 'delete slots');
    await expectDenied(run((tx) => tx`delete from app.standing_occurrences`), 'delete occurrences');
  });

  it('the_tables_have_forced_rls_and_the_functions_are_definer_with_an_empty_search_path', async () => {
    const t = await owner`
      select c.relname::text as relname, c.relrowsecurity, c.relforcerowsecurity
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'app' and c.relname in ('standing_series', 'standing_series_slots', 'standing_occurrences')
      order by 1`;
    expect(t.map((r) => ({ ...r }))).toEqual([
      { relname: 'standing_occurrences', relrowsecurity: true, relforcerowsecurity: true },
      { relname: 'standing_series', relrowsecurity: true, relforcerowsecurity: true },
      { relname: 'standing_series_slots', relrowsecurity: true, relforcerowsecurity: true },
    ]);
    for (const sig of [
      'app.save_standing_series(uuid, uuid, uuid, uuid, date, jsonb, bigint)',
      'app.stop_standing_series(uuid, bigint, text)',
    ]) {
      const [r] = await owner`
        select p.prosecdef, p.proconfig[1] as cfg,
               has_function_privilege('app_api', ${sig}, 'execute') as api,
               has_function_privilege('app_worker', ${sig}, 'execute') as worker,
               has_function_privilege('anon', ${sig}, 'execute') as anon,
               has_function_privilege('authenticated', ${sig}, 'execute') as auth,
               has_function_privilege('public', ${sig}, 'execute') as pub
        from pg_proc p where p.oid = ${sig}::regprocedure`;
      expect({ ...r }, sig).toEqual({
        prosecdef: true,
        cfg: 'search_path=""',
        api: true,
        worker: false,
        anon: false,
        auth: false,
        pub: false,
      });
    }
  });
});

describe('standing series: table constraints', () => {
  const insertSlot = (seriesId: string, weekday: number, time: string, minutes: number) => owner`
    insert into app.standing_series_slots (organization_id, branch_id, series_id, weekday, local_time, duration_minutes)
    values (${w.b.orgId}, ${w.b.branchId}, ${seriesId}, ${weekday}, ${time}::time, ${minutes})`;

  it('a_slot_at_19_15_is_rejected_by_the_check', async () => {
    const { seriesId } = await seededSeries([WED_0800]);
    await expectSqlState(insertSlot(seriesId, 2, '19:15', 60), '23514', 'standing_series_slots_local_time_check');
    await expectSqlState(insertSlot(seriesId, 2, '19:00:30', 60), '23514', 'standing_series_slots_local_time_check');
    await insertSlot(seriesId, 2, '19:30', 60);
  });

  it('weekday_and_duration_checks', async () => {
    const { seriesId } = await seededSeries([WED_0800]);
    await expectSqlState(insertSlot(seriesId, 7, '10:00', 60), '23514', 'standing_series_slots_weekday_check');
    await expectSqlState(insertSlot(seriesId, -1, '10:00', 60), '23514', 'standing_series_slots_weekday_check');
    await expectSqlState(insertSlot(seriesId, 2, '10:00', 0), '23514', 'standing_series_slots_duration_check');
    await expectSqlState(insertSlot(seriesId, 2, '10:00', 20), '23514', 'standing_series_slots_duration_check');
    await expectSqlState(insertSlot(seriesId, 2, '10:00', 255), '23514', 'standing_series_slots_duration_check');
    await insertSlot(seriesId, 2, '10:00', 15);
    await insertSlot(seriesId, 2, '12:00', 240);
  });

  it('two_live_slots_cannot_share_a_weekday_and_time_but_a_retired_one_can', async () => {
    const { seriesId } = await seededSeries([WED_0800]);
    await expectSqlState(insertSlot(seriesId, 3, '08:00', 30), '23505', 'standing_series_slots_live_key');
  });

  it('slots_are_immutable_except_for_retiring_once', async () => {
    const { seriesId } = await seededSeries([WED_0800]);
    const [slot] = await owner`select id from app.standing_series_slots where series_id = ${seriesId}`;
    const id = slot!['id'] as string;
    await expectRule(owner`update app.standing_series_slots set weekday = 2 where id = ${id}`, 'APPEND_ONLY');
    await expectRule(owner`update app.standing_series_slots set local_time = '09:00' where id = ${id}`, 'APPEND_ONLY');
    await expectRule(owner`update app.standing_series_slots set duration_minutes = 30 where id = ${id}`, 'APPEND_ONLY');
    await expectRule(owner`update app.standing_series_slots set series_id = ${randomUUID()} where id = ${id}`, 'APPEND_ONLY');
    await expectRule(owner`update app.standing_series_slots set retired_at = null where id = ${id}`, 'APPEND_ONLY');
    await owner`update app.standing_series_slots set retired_at = now() where id = ${id}`;
    await expectRule(owner`update app.standing_series_slots set retired_at = now() + interval '1 day' where id = ${id}`, 'APPEND_ONLY');
    await expectRule(owner`update app.standing_series_slots set retired_at = null where id = ${id}`, 'APPEND_ONLY');
  });

  it('series_state_stop_fields_and_creator_role_checks', async () => {
    const { seriesId } = await seededSeries();
    await expectSqlState(owner`update app.standing_series set state = 'stopped' where id = ${seriesId}`, '23514', 'standing_series_stop_fields_check');
    await expectSqlState(
      owner`update app.standing_series set stopped_at = now(), stop_reason = 'stopped_by_staff' where id = ${seriesId}`,
      '23514',
      'standing_series_stop_fields_check',
    );
    await expectSqlState(
      owner`update app.standing_series set state = 'stopped', stopped_at = now(), stop_reason = 'whim' where id = ${seriesId}`,
      '23514',
      'standing_series_stop_reason_check',
    );
    await expectSqlState(owner`update app.standing_series set created_by_role = 'receptionist' where id = ${seriesId}`, '23514', 'standing_series_created_by_role_check');
    await owner`update app.standing_series set state = 'stopped', stopped_at = now(), stop_reason = 'trainee_reassigned' where id = ${seriesId}`;
  });

  describe('occurrences', () => {
    const insertOccurrence = (
      seriesId: string,
      slotId: string,
      date: string,
      outcome: string,
      skip: string | null,
      appointment: string | null,
    ) => owner`
      insert into app.standing_occurrences
        (organization_id, branch_id, series_id, slot_id, local_date, outcome, skip_reason, appointment_id)
      values (${w.b.orgId}, ${w.b.branchId}, ${seriesId}, ${slotId}, ${date}::date, ${outcome}, ${skip}, ${appointment})`;

    it('outcome_skip_reason_and_appointment_must_agree', async () => {
      const { seriesId } = await seededSeries([WED_0800]);
      const [slot] = await owner`select id from app.standing_series_slots where series_id = ${seriesId}`;
      const slotId = slot!['id'] as string;
      await expectSqlState(insertOccurrence(seriesId, slotId, '2027-02-10', 'skipped', null, null), '23514', 'standing_occurrences_skip_reason_presence');
      await expectSqlState(insertOccurrence(seriesId, slotId, '2027-02-10', 'booked', null, null), '23514', 'standing_occurrences_appointment_presence');
      await expectSqlState(insertOccurrence(seriesId, slotId, '2027-02-10', 'booked', 'NO_CREDIT', randomUUID()), '23514', 'standing_occurrences_skip_reason_presence');
      await expectSqlState(insertOccurrence(seriesId, slotId, '2027-02-10', 'skipped', 'NO_CREDIT', randomUUID()), '23514', 'standing_occurrences_appointment_presence');
      await expectSqlState(insertOccurrence(seriesId, slotId, '2027-02-10', 'pending', null, null), '23514', 'standing_occurrences_outcome_check');
    });

    it('skip_reason_is_one_of_the_eleven_domain_values', async () => {
      const { seriesId } = await seededSeries([WED_0800]);
      const [slot] = await owner`select id from app.standing_series_slots where series_id = ${seriesId}`;
      const slotId = slot!['id'] as string;
      await expectSqlState(insertOccurrence(seriesId, slotId, '2027-02-10', 'skipped', 'BECAUSE', null), '23514', 'standing_occurrences_skip_reason_check');
      const reasons = [
        'OUTSIDE_BRANCH_HOURS', 'OUTSIDE_AVAILABILITY', 'NO_CREDIT', 'PACKAGE_EXPIRED', 'POLICY_UNRESOLVED',
        'MEMBER_OVERLAP', 'SLOT_UNAVAILABLE', 'MEMBER_INACTIVE', 'TYPE_DISABLED', 'PROVIDER_UNAVAILABLE', 'INVALID_LOCAL_TIME',
      ];
      for (const [i, reason] of reasons.entries()) {
        await insertOccurrence(seriesId, slotId, `2027-03-${String(i + 1).padStart(2, '0')}`, 'skipped', reason, null);
      }
    });

    it('one_occurrence_per_slot_and_date_and_it_must_belong_to_the_slots_series', async () => {
      const a = await seededSeries([WED_0800]);
      const b = await seededSeries([WED_0800]);
      const [slotA] = await owner`select id from app.standing_series_slots where series_id = ${a.seriesId}`;
      const slotId = slotA!['id'] as string;
      await insertOccurrence(a.seriesId, slotId, '2027-02-10', 'skipped', 'NO_CREDIT', null);
      await expectSqlState(insertOccurrence(a.seriesId, slotId, '2027-02-10', 'skipped', 'NO_CREDIT', null), '23505', 'standing_occurrences_pkey');
      // the slot belongs to series a, not b
      await expectSqlState(insertOccurrence(b.seriesId, slotId, '2027-02-17', 'skipped', 'NO_CREDIT', null), '23503', 'standing_occurrences_slot_fk');
    });
  });
});

describe('appointments.standing_series_id', () => {
  it('links_an_appointment_to_the_series_of_the_same_member_only', async () => {
    const b = await seedBranch();
    await seedRegularHours(b);
    const trainer = await trainerWithProfile(b);
    const typeId = await seedType(b, 'trainer_session', 60);
    const m1 = await traineeOf(b, trainer.actor);
    const m2 = await traineeOf(b, trainer.actor);
    const mk = async (memberId: string) => {
      const [r] = await save(trainer.actor, { profile: trainer.profileId, member: memberId, type: typeId }, b);
      return r!['series_id'] as string;
    };
    const s1 = await mk(m1);
    const s2 = await mk(m2);
    const periodId = await seedPeriod(b, trainer.profileId, '2027-02-07');
    const packageId = await seedPackage(b, m1, { count: 5 });
    const appt = await bookTrainerSession(owner, b, {
      packageId,
      memberId: m1,
      staffId: trainer.actor.staffId,
      profileId: trainer.profileId,
      typeId,
      periodId,
      startsAt: '2027-02-08T10:00:00+02:00',
      minutes: 60,
      accountId: trainer.actor.accountId,
    });
    const [plain] = await owner`select standing_series_id from app.appointments where id = ${appt}`;
    expect(plain!['standing_series_id']).toBeNull();
    // another member's series, and a series of another tenant, are refused by the composite FK
    await expectSqlState(
      owner`update app.appointments set standing_series_id = ${s2} where id = ${appt}`,
      '23503',
      'appointments_standing_series_fk',
    );
    await expectSqlState(
      owner`update app.appointments set standing_series_id = ${randomUUID()} where id = ${appt}`,
      '23503',
      'appointments_standing_series_fk',
    );
    await owner`update app.appointments set standing_series_id = ${s1} where id = ${appt}`;
    const [linked] = await owner`select standing_series_id from app.appointments where id = ${appt}`;
    expect(linked!['standing_series_id']).toBe(s1);
  });
});
