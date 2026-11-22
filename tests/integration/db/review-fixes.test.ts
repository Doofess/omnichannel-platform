import { describe, expect, it } from 'vitest';
import { type ApiContext, asApi, asApiRaw, expectRule, expectSqlState, owner } from './support/db.js';
import {
  type Branch,
  bookConsultantMeeting,
  bookTrainerSession,
  managerActor,
  publishPeriod,
  seedAccount,
  seedBranch,
  seedMember,
  seedPackage,
  seedPeriod,
  seedProvider,
  seedRegularHours,
  seedSpecialHours,
  seedType,
} from './support/fixtures.js';

// Review fixes: config deletes by app_api, and the funded-appointment kind guard.
// 2027-01-03 is a Sunday; January is standard time in Asia/Jerusalem (+02:00).
const SUN = '2027-01-03';
const at = (day: string, hhmm: string): string => `${day}T${hhmm}:00+02:00`;

type World = {
  b: Branch;
  ctx: ApiContext;
  accountId: string;
  memberId: string;
  packageId: string;
  staffId: string;
  profileId: string;
  periodId: string;
  sessionType: string;
};

async function world(): Promise<World> {
  const b = await seedBranch();
  await seedRegularHours(b);
  const { staffId, profileId } = await seedProvider(b, 'trainer');
  const periodId = await seedPeriod(b, profileId, SUN);
  const accountId = await seedAccount();
  const { memberId } = await seedMember(b);
  return {
    b,
    ctx: { orgId: b.orgId, branchId: b.branchId, actor: await managerActor(b) },
    accountId,
    memberId,
    packageId: await seedPackage(b, memberId, { count: 5 }),
    staffId,
    profileId,
    periodId,
    sessionType: await seedType(b, 'trainer_session'),
  };
}

const args = (w: World, startsAt: string) => ({
  memberId: w.memberId,
  staffId: w.staffId,
  profileId: w.profileId,
  typeId: w.sessionType,
  periodId: w.periodId,
  packageId: w.packageId,
  startsAt,
  minutes: 60,
  accountId: w.accountId,
});

/** A consultant meeting (no funding) for the world's member, in a fresh weekly_ahead consultant period. */
async function meeting(w: World, typeId: string): Promise<string> {
  const { staffId, profileId } = await seedProvider(w.b, 'consultant');
  const periodId = await seedPeriod(w.b, profileId, SUN);
  return bookConsultantMeeting(owner, w.b, {
    memberId: w.memberId,
    staffId,
    profileId,
    typeId,
    periodId,
    startsAt: at(SUN, '10:00'),
    minutes: 30,
    accountId: w.accountId,
  });
}

describe('config deletes as app_api', () => {
  it('delete_privilege_on_exactly_the_config_and_colour_tables', async () => {
    const rows = await asApiRaw(
      (tx) => tx`
        select c.relname::text as t
        from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'app' and c.relkind in ('r', 'p') and has_table_privilege('app_api', c.oid, 'DELETE')
        order by 1`,
    );
    expect(rows.map((r) => r['t'])).toEqual([
      'availability_override_windows',
      'availability_template_windows',
      'branch_opening_hours',
      'branch_special_hour_windows',
      'branch_special_hours',
      'staff_branch_access_off', // D499: turning a staff member's access on deletes the off row
      'user_appointment_colours', // plan 22: a user deletes their own colour overrides
      'user_couple_colours', // D469: a trainer deletes their own trainee and couple colours
      'user_member_colours',
      'user_type_colours',
    ]);
  });

  it('regular_saturday_opening_window_can_be_removed', async () => {
    const w = await world();
    const gone = await asApi(
      w.ctx,
      (tx) => tx`delete from app.branch_opening_hours where weekday = 6 and local_start = '17:00' returning id`,
    );
    expect(gone).toHaveLength(1);
    const left = await owner`
      select local_start::text as s from app.branch_opening_hours
      where organization_id = ${w.b.orgId} and branch_id = ${w.b.branchId} and weekday = 6`;
    expect(left.map((r) => r['s'])).toEqual(['08:00:00']);
  });

  it('open_special_date_can_be_closed_by_deleting_its_windows', async () => {
    const w = await world();
    const id = await seedSpecialHours(w.b, { date: '2027-01-05', closed: false, windows: [['10:00', '14:00']] });
    await asApi(w.ctx, async (tx) => {
      await tx`delete from app.branch_special_hour_windows where special_hours_id = ${id}`;
      await tx`update app.branch_special_hours set closed = true where id = ${id}`;
    }); // the deferred parent/window check passes at commit
    const [s] = await owner`select closed from app.branch_special_hours where id = ${id}`;
    expect(s?.['closed']).toBe(true);
    const [n] = await owner`select count(*)::int as n from app.branch_special_hour_windows where special_hours_id = ${id}`;
    expect(n?.['n']).toBe(0);
  });

  it('special_date_row_can_be_removed_with_its_windows', async () => {
    const w = await world();
    const id = await seedSpecialHours(w.b, { date: '2027-01-06', closed: false, windows: [['10:00', '14:00']] });
    await asApi(w.ctx, async (tx) => {
      await tx`delete from app.branch_special_hour_windows where special_hours_id = ${id}`;
      await tx`delete from app.branch_special_hours where id = ${id}`;
    });
    const [n] = await owner`select count(*)::int as n from app.branch_special_hours where id = ${id}`;
    expect(n?.['n']).toBe(0);
  });

  it('open_special_date_left_without_windows_still_fails_at_commit', async () => {
    const w = await world();
    const id = await seedSpecialHours(w.b, { date: '2027-01-07', closed: false, windows: [['10:00', '14:00']] });
    await expect(
      asApi(w.ctx, (tx) => tx`delete from app.branch_special_hour_windows where special_hours_id = ${id}`),
    ).rejects.toMatchObject({ code: 'P0001' });
  });

  const addOverride = (w: World) =>
    owner`insert into app.availability_override_windows
            (organization_id, branch_id, period_id, day_offset, local_start, local_end)
          values (${w.b.orgId}, ${w.b.branchId}, ${w.periodId}, 1, '09:00', '12:00')`;

  it('override_window_can_be_deleted_in_an_unlocked_period', async () => {
    const w = await world();
    await addOverride(w);
    const gone = await asApi(
      w.ctx,
      (tx) => tx`delete from app.availability_override_windows where period_id = ${w.periodId} returning id`,
    );
    expect(gone).toHaveLength(1);
  });

  it('override_window_delete_in_a_locked_period_is_still_rejected', async () => {
    const w = await world();
    await addOverride(w);
    await publishPeriod(w.b, w.periodId);
    await expectRule(
      asApi(w.ctx, (tx) => tx`delete from app.availability_override_windows where period_id = ${w.periodId}`),
      'PERIOD_LOCKED',
    );
  });

  it('appointments_and_credit_ledger_stay_undeletable', async () => {
    const w = await world();
    const id = await bookTrainerSession(owner, w.b, args(w, at(SUN, '10:00')));
    await expectSqlState(asApi(w.ctx, (tx) => tx`delete from app.appointments where id = ${id}`), '42501');
    await expectSqlState(asApi(w.ctx, (tx) => tx`delete from app.credit_ledger`), '42501');
  });
});

describe('funded appointment kind guard', () => {
  it('kind_and_type_change_after_a_consume_entry_is_rejected', async () => {
    const w = await world();
    const id = await bookTrainerSession(owner, w.b, args(w, at(SUN, '10:00')));
    const meetingType = await seedType(w.b, 'consultant_meeting', 30);
    const otherSession = await seedType(w.b, 'trainer_session');
    await expectRule(
      asApi(
        w.ctx,
        (tx) =>
          tx`update app.appointments set kind = 'consultant_meeting', appointment_type_id = ${meetingType} where id = ${id}`,
      ),
      'FUNDING_MISMATCH',
    );
    // a type change within the same kind is a change of appointment_type_id all the same
    await expectRule(
      asApi(w.ctx, (tx) => tx`update app.appointments set appointment_type_id = ${otherSession} where id = ${id}`),
      'FUNDING_MISMATCH',
    );
    const [row] = await owner`select kind, appointment_type_id from app.appointments where id = ${id}`;
    expect(row).toMatchObject({ kind: 'trainer_session', appointment_type_id: w.sessionType });
  });

  it('rewriting_kind_and_type_to_their_current_values_is_not_a_change', async () => {
    const w = await world();
    const id = await bookTrainerSession(owner, w.b, args(w, at(SUN, '10:00')));
    const rows = await asApi(
      w.ctx,
      (tx) => tx`
        update app.appointments set kind = 'trainer_session', appointment_type_id = ${w.sessionType}
        where id = ${id} returning id`,
    );
    expect(rows).toHaveLength(1);
  });

  it('type_change_before_any_ledger_entry_is_allowed', async () => {
    const w = await world();
    const first = await seedType(w.b, 'consultant_meeting', 30);
    const second = await seedType(w.b, 'consultant_meeting', 30);
    const id = await meeting(w, first);
    const rows = await asApi(
      w.ctx,
      (tx) => tx`update app.appointments set appointment_type_id = ${second} where id = ${id} returning id`,
    );
    expect(rows).toHaveLength(1);
    const [row] = await owner`select appointment_type_id from app.appointments where id = ${id}`;
    expect(row?.['appointment_type_id']).toBe(second);
  });

  it('kind_change_before_any_ledger_entry_is_allowed', async () => {
    const w = await world();
    const id = await meeting(w, await seedType(w.b, 'consultant_meeting', 30));
    const rows = await asApi(
      w.ctx,
      (tx) => tx`
        update app.appointments set kind = 'trainer_session', appointment_type_id = ${w.sessionType}
        where id = ${id} returning id`,
    );
    expect(rows).toHaveLength(1);
  });
});
