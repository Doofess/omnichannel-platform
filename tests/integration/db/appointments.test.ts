import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { expectRule, expectSqlState, owner } from './support/db.js';
import {
  type Branch,
  bookConsultantMeeting,
  bookTrainerSession,
  type BookingArgs,
  insertAppointment,
  seedAccount,
  seedBranch,
  seedBranchIn,
  seedManager,
  seedMember,
  seedPackage,
  seedPeriod,
  seedProvider,
  seedProviderProfile,
  seedRegularHours,
  seedSpecialHours,
  seedOperation,
  seedType,
  setAnchor,
} from './support/fixtures.js';

// 2027-01-03 is a Sunday; January is standard time in Asia/Jerusalem (+02:00).
const SUN = '2027-01-03';
const SAT = '2027-01-09';
const at = (day: string, hhmm: string): string => `${day}T${hhmm}:00+02:00`;

type World = {
  b: Branch;
  staffId: string;
  profileId: string;
  periodId: string;
  typeId: string;
  accountId: string;
  memberId: string;
  packageId: string;
  /** Booking arguments for the default member, trainer and package. */
  book: (startsAt: string, minutes?: number) => BookingArgs;
};

async function world(opts: { active?: boolean; count?: number } = {}): Promise<World> {
  const b = await seedBranch();
  await seedRegularHours(b);
  const { staffId, profileId } = await seedProvider(b, 'trainer');
  const periodId = await seedPeriod(b, profileId, SUN);
  const typeId = await seedType(b, 'trainer_session');
  const accountId = await seedAccount();
  const { memberId } = await seedMember(b, { active: opts.active ?? true });
  const packageId = await seedPackage(b, memberId, { count: opts.count ?? 5 });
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

async function cancel(id: string): Promise<void> {
  await owner`
    update app.appointments
    set status = 'cancelled', cancelled_at = now(), cancel_reason = 'test', cancel_return_credit = true
    where id = ${id}`;
}

async function startsAt(id: string): Promise<string> {
  const [r] = await owner`select starts_at from app.appointments where id = ${id}`;
  return (r?.['starts_at'] as Date).toISOString();
}

const iso = (s: string): string => new Date(s).toISOString();

/** Return entry for a consume: reverses it and decrements `used`, in one transaction. */
async function returnCredit(w: World, consumeId: string, appointmentId: string): Promise<void> {
  await owner.begin(async (tx) => {
    const opId = await seedOperation(w.b);
    await tx`
      insert into app.credit_ledger
        (organization_id, branch_id, member_id, package_id, appointment_id, entry_kind, delta,
         reverses_entry_id, reason, actor_role, operation_id)
      values (${w.b.orgId}, ${w.b.branchId}, ${w.memberId}, ${w.packageId}, ${appointmentId},
              'return', 1, ${consumeId}, 'cancelled', 'trainer', ${opId})`;
    await tx`update app.workout_packages set used = used - 1 where id = ${w.packageId}`;
  });
}

async function consumeOf(appointmentId: string): Promise<string> {
  const [r] = await owner`
    select id from app.credit_ledger where appointment_id = ${appointmentId} and entry_kind = 'consume'`;
  return r?.['id'] as string;
}

describe('provider reservation', () => {
  it('provider_overlap_rejected', async () => {
    const w = await world();
    await bookTrainerSession(owner, w.b, w.book(at(SUN, '10:00')));
    await expectSqlState(
      bookTrainerSession(owner, w.b, w.book(at(SUN, '10:30'))),
      '23P01',
      'appointments_provider_no_overlap',
    );
    // the failed booking rolled back its credit too
    const [p] = await owner`select used from app.workout_packages where id = ${w.packageId}`;
    expect(p?.['used']).toBe(1);
  });

  it('adjacent_slots_allowed', async () => {
    const w = await world();
    await bookTrainerSession(owner, w.b, w.book(at(SUN, '10:00')));
    await expect(bookTrainerSession(owner, w.b, w.book(at(SUN, '11:00')))).resolves.toBeTypeOf('string');
  });

  it('cancelled_frees_slot', async () => {
    const w = await world();
    const first = await bookTrainerSession(owner, w.b, w.book(at(SUN, '10:00')));
    await cancel(first);
    await expect(bookTrainerSession(owner, w.b, w.book(at(SUN, '10:00')))).resolves.toBeTypeOf('string');
  });

  it('cross_branch_provider_conflict', async () => {
    const w = await world();
    // the same staff member also holds a trainer profile in a second branch of the organization
    const b2 = await seedBranchIn(w.b.orgId);
    await seedRegularHours(b2);
    const profile2 = await seedProviderProfile(b2, w.staffId, 'trainer');
    const period2 = await seedPeriod(b2, profile2, SUN);
    const type2 = await seedType(b2, 'trainer_session');
    const { memberId: member2 } = await seedMember(b2);
    const package2 = await seedPackage(b2, member2, { count: 3 });

    await bookTrainerSession(owner, w.b, w.book(at(SUN, '10:00')));
    await expectSqlState(
      bookTrainerSession(owner, b2, {
        memberId: member2,
        staffId: w.staffId,
        profileId: profile2,
        typeId: type2,
        periodId: period2,
        packageId: package2,
        startsAt: at(SUN, '10:30'),
        minutes: 60,
        accountId: w.accountId,
      }),
      '23P01',
      'appointments_provider_no_overlap',
    );
  });

  it('different_providers_same_member_allowed', async () => {
    const w = await world();
    const other = await seedProvider(w.b, 'trainer');
    const otherPeriod = await seedPeriod(w.b, other.profileId, SUN);
    await bookTrainerSession(owner, w.b, w.book(at(SUN, '10:00')));
    // D123: no member exclusion at the database layer
    await expect(
      bookTrainerSession(owner, w.b, {
        ...w.book(at(SUN, '10:30')),
        staffId: other.staffId,
        profileId: other.profileId,
        periodId: otherPeriod,
      }),
    ).resolves.toBeTypeOf('string');
  });
});

describe('booking guards', () => {
  it('inactive_member_blocked', async () => {
    const w = await world({ active: false });
    await expectRule(bookTrainerSession(owner, w.b, w.book(at(SUN, '10:00'))), 'MEMBER_INACTIVE');
  });

  it('outside_hours_blocked', async () => {
    const w = await world();
    // Saturday 13:00-17:00 is the gap between the two regular windows
    await expectRule(
      bookTrainerSession(owner, w.b, w.book(at(SAT, '14:00'))),
      'OUTSIDE_BRANCH_HOURS',
    );
    const id = await bookTrainerSession(owner, w.b, w.book(at(SAT, '09:00')));
    await expectRule(
      Promise.resolve(
        owner`update app.appointments set starts_at = ${at(SAT, '14:00')}::timestamptz,
                ends_at = ${at(SAT, '15:00')}::timestamptz where id = ${id}`,
      ),
      'OUTSIDE_BRANCH_HOURS',
    );
    expect(await startsAt(id)).toBe(iso(at(SAT, '09:00')));
  });

  it('cancel_after_hours_shrink_is_allowed', async () => {
    const w = await world();
    const id = await bookTrainerSession(owner, w.b, w.book(at(SUN, '21:00')));
    const flag = async (): Promise<boolean> => {
      const [r] = await owner`
        select app.appointment_outside_branch_hours(a) as flag from app.appointments a where a.id = ${id}`;
      return r?.['flag'] as boolean;
    };
    expect(await flag()).toBe(false);

    await seedSpecialHours(w.b, { date: SUN, closed: false, windows: [['06:00', '20:00']] });
    expect(await flag()).toBe(true);

    // Only a time/provider change is re-checked: any other update, and cancelling, still succeed.
    // (cancel_reason alone cannot change on a confirmed row; see appointments_cancel_fields_check.)
    await owner`update app.appointments set color_snapshot = '#112233' where id = ${id}`;
    const [bumped] = await owner`select version from app.appointments where id = ${id}`;
    expect(Number(bumped?.['version'])).toBe(2);
    await cancel(id);
    const [done] = await owner`select status, version from app.appointments where id = ${id}`;
    expect(done).toMatchObject({ status: 'cancelled' });
    expect(Number(done?.['version'])).toBe(3);
    expect(await flag()).toBe(false);
  });

  it('time_change_after_hours_shrink_is_rechecked', async () => {
    const w = await world();
    const id = await bookTrainerSession(owner, w.b, w.book(at(SUN, '21:00')));
    await seedSpecialHours(w.b, { date: SUN, closed: false, windows: [['06:00', '20:00']] });
    await expectRule(
      Promise.resolve(
        owner`update app.appointments set starts_at = ${at(SUN, '21:30')}::timestamptz,
                ends_at = ${at(SUN, '22:30')}::timestamptz where id = ${id}`,
      ),
      'OUTSIDE_BRANCH_HOURS',
    );
  });

  it('provider_kind_must_match_appointment_kind', async () => {
    const w = await world();
    const consultantType = await seedType(w.b, 'consultant_meeting');
    // consultant type (so kind = consultant_meeting) booked on a trainer profile
    await expectRule(
      owner.begin((tx) =>
        insertAppointment(tx, w.b, { ...w.book(at(SUN, '10:00')), typeId: consultantType, role: 'consultant' }),
      ),
      'PROVIDER_UNAVAILABLE',
    );
  });

  it('type_kind_must_match_appointment_kind', async () => {
    const w = await world();
    const consultantType = await seedType(w.b, 'consultant_meeting');
    await expectSqlState(
      owner`
        insert into app.appointments
          (organization_id, branch_id, member_id, provider_staff_id, provider_profile_id,
           appointment_type_id, kind, starts_at, ends_at, availability_period_id,
           type_name_he_snapshot, type_name_en_snapshot, color_snapshot, duration_minutes,
           created_by_account_id, created_by_role)
        values (${w.b.orgId}, ${w.b.branchId}, ${w.memberId}, ${w.staffId}, ${w.profileId},
                ${consultantType}, 'trainer_session', ${at(SUN, '10:00')}::timestamptz,
                ${at(SUN, '11:00')}::timestamptz, ${w.periodId}, 'x', 'x', '#112233', 60,
                ${w.accountId}, 'trainer')`,
      '23503',
      'appointments_type_fk',
    );
  });

  it('duration_must_match_range', async () => {
    const w = await world();
    const id = await bookTrainerSession(owner, w.b, w.book(at(SUN, '10:00')));
    await expectSqlState(
      Promise.resolve(owner`update app.appointments set duration_minutes = 30 where id = ${id}`),
      '23514',
      'appointments_duration_check',
    );
  });

  it('cancel_fields_present_iff_cancelled', async () => {
    const w = await world();
    const id = await bookTrainerSession(owner, w.b, w.book(at(SUN, '10:00')));
    await expectSqlState(
      Promise.resolve(owner`update app.appointments set cancel_reason = 'x' where id = ${id}`),
      '23514',
      'appointments_cancel_fields_check',
    );
    // a cancelled trainer session needs the explicit credit choice
    await expectSqlState(
      Promise.resolve(
        owner`update app.appointments set status = 'cancelled', cancelled_at = now(),
                cancel_reason = 'x' where id = ${id}`,
      ),
      '23514',
      'appointments_cancel_fields_check',
    );
  });
});

describe('funding and ledger', () => {
  it('unfunded_trainer_session_rejected_at_commit', async () => {
    const w = await world();
    await expectRule(
      owner.begin((tx) => insertAppointment(tx, w.b, { ...w.book(at(SUN, '10:00')), role: 'trainer' })),
      'FUNDING_MISMATCH',
    );
  });

  it('consultant_meeting_needs_no_funding', async () => {
    const w = await world();
    const consultant = await seedProvider(w.b, 'consultant');
    await setAnchor(w.b, SUN); // D106: consultant periods are two-weekly and need the anchor
    const period = await seedPeriod(w.b, consultant.profileId, SUN);
    const type = await seedType(w.b, 'consultant_meeting', 30);
    const args = {
      memberId: w.memberId,
      staffId: consultant.staffId,
      profileId: consultant.profileId,
      typeId: type,
      periodId: period,
      startsAt: at(SUN, '10:00'),
      minutes: 30,
      accountId: w.accountId,
    };
    await expect(bookConsultantMeeting(owner, w.b, args)).resolves.toBeTypeOf('string');

    // a consultant meeting with a debit is a funding mismatch
    await expectRule(
      owner.begin(async (tx) => {
        const id = await insertAppointment(tx, w.b, { ...args, startsAt: at(SUN, '12:00'), role: 'consultant' });
        await tx`update app.workout_packages set used = used + 1 where id = ${w.packageId}`;
        const opId = await seedOperation(w.b);
        await tx`
          insert into app.credit_ledger
            (organization_id, branch_id, member_id, package_id, appointment_id, entry_kind, delta,
             reason, actor_role, operation_id)
          values (${w.b.orgId}, ${w.b.branchId}, ${w.memberId}, ${w.packageId}, ${id}, 'consume', -1,
                  'booking', 'consultant', ${opId})`;
      }),
      'FUNDING_MISMATCH',
    );
  });

  it('ledger_must_match_package', async () => {
    const w = await world();
    await expectRule(
      owner.begin(async (tx) => {
        const id = await insertAppointment(tx, w.b, { ...w.book(at(SUN, '10:00')), role: 'trainer' });
        // consume without incrementing used
        const opId = await seedOperation(w.b);
        await tx`
          insert into app.credit_ledger
            (organization_id, branch_id, member_id, package_id, appointment_id, entry_kind, delta,
             reason, actor_role, operation_id)
          values (${w.b.orgId}, ${w.b.branchId}, ${w.memberId}, ${w.packageId}, ${id}, 'consume', -1,
                  'booking', 'trainer', ${opId})`;
      }),
      'LEDGER_MISMATCH',
    );
  });

  it('package_without_opening_entry_rejected_at_commit', async () => {
    const w = await world();
    const staffId = (await seedProvider(w.b, 'consultant')).staffId;
    await expectRule(
      owner.begin(async (tx) => {
        await tx`
          insert into app.workout_packages
            (organization_id, branch_id, member_id, count, source, entered_by_staff_id)
          values (${w.b.orgId}, ${w.b.branchId}, ${w.memberId}, 4, 'consultant_entry', ${staffId})`;
      }),
      'LEDGER_MISMATCH',
    );
  });

  it('single_return_per_consume', async () => {
    const w = await world();
    const id = await bookTrainerSession(owner, w.b, w.book(at(SUN, '10:00')));
    await cancel(id);
    const consumeId = await consumeOf(id);
    await returnCredit(w, consumeId, id);
    await expectSqlState(returnCredit(w, consumeId, id), '23505', 'credit_ledger_reverses_entry_key');
    const [p] = await owner`select used from app.workout_packages where id = ${w.packageId}`;
    expect(p?.['used']).toBe(0);
  });

  it('return_must_mirror_its_consume', async () => {
    const w = await world();
    const a = await bookTrainerSession(owner, w.b, w.book(at(SUN, '10:00')));
    const other = await bookTrainerSession(owner, w.b, w.book(at(SUN, '12:00')));
    await cancel(other);
    // a return that names appointment `other` but reverses the consume of appointment `a`
    await expectRule(returnCredit(w, await consumeOf(a), other), 'LEDGER_MISMATCH');
  });

  it('used_never_exceeds_count', async () => {
    const w = await world();
    await expectSqlState(
      Promise.resolve(owner`update app.workout_packages set used = count + 1 where id = ${w.packageId}`),
      '23514',
      'workout_packages_used_range',
    );
  });

  it('ledger_entry_shape_is_checked_per_kind', async () => {
    const w = await world();
    const id = await bookTrainerSession(owner, w.b, w.book(at(SUN, '10:00')));
    const opId = await seedOperation(w.b);
    await expectSqlState(
      Promise.resolve(
        owner`
          insert into app.credit_ledger
            (organization_id, branch_id, member_id, package_id, appointment_id, entry_kind, delta,
             reason, actor_role, operation_id)
          values (${w.b.orgId}, ${w.b.branchId}, ${w.memberId}, ${w.packageId}, ${id}, 'consume', 1,
                  'wrong sign', 'trainer', ${opId})`,
      ),
      '23514',
      'credit_ledger_kind_shape_check',
    );
  });

  it('ledger_is_immutable', async () => {
    const w = await world();
    await expectRule(
      Promise.resolve(owner`update app.credit_ledger set reason = 'edited' where member_id = ${w.memberId}`),
      'APPEND_ONLY',
    );
  });

  it('package_source_requires_provenance', async () => {
    const w = await world();
    await expectSqlState(
      Promise.resolve(
        owner`
          insert into app.workout_packages (organization_id, branch_id, member_id, count, source)
          values (${w.b.orgId}, ${w.b.branchId}, ${w.memberId}, 3, 'consultant_entry')`,
      ),
      '23514',
      'workout_packages_source_check',
    );
  });
});

describe('credit overrides', () => {
  /** Zero-credit booking funded by a manager override; returns the appointment and override ids. */
  async function overrideBooking(w: World, managerId: string, startsAt: string, fund = true) {
    const overrideId = randomUUID();
    const appointmentId = await owner.begin(async (tx) => {
      const id = await insertAppointment(tx, w.b, { ...w.book(startsAt), role: 'trainer' });
      await tx`
        insert into app.credit_overrides
          (id, organization_id, branch_id, member_id, appointment_id, manager_staff_id, reason)
        values (${overrideId}, ${w.b.orgId}, ${w.b.branchId}, ${w.memberId}, ${id}, ${managerId},
                'goodwill exception')`;
      if (fund) {
        const opId = await seedOperation(w.b);
        await tx`
          insert into app.credit_ledger
            (organization_id, branch_id, member_id, override_id, appointment_id, entry_kind, delta,
             reason, actor_staff_id, actor_role, operation_id)
          values (${w.b.orgId}, ${w.b.branchId}, ${w.memberId}, ${overrideId}, ${id},
                  'override_consume', -1, 'manager exception', ${managerId}, 'manager', ${opId})`;
      }
      return id;
    });
    return { appointmentId: appointmentId as string, overrideId };
  }

  it('override_funds_a_booking_and_reverses_once', async () => {
    const w = await world({ count: 1 });
    const managerId = await seedManager(w.b);
    const { appointmentId, overrideId } = await overrideBooking(w, managerId, at(SUN, '10:00'));
    await cancel(appointmentId);
    const [debit] = await owner`
      select id from app.credit_ledger where override_id = ${overrideId} and entry_kind = 'override_consume'`;
    const opId = await seedOperation(w.b);
    const reverse = () =>
      owner`
        insert into app.credit_ledger
          (organization_id, branch_id, member_id, override_id, appointment_id, entry_kind, delta,
           reverses_entry_id, reason, actor_role, operation_id)
        values (${w.b.orgId}, ${w.b.branchId}, ${w.memberId}, ${overrideId}, ${appointmentId},
                'override_return', 1, ${debit?.['id'] as string}, 'cancelled', 'manager', ${opId})`;
    await reverse();
    await expectSqlState(Promise.resolve(reverse()), '23505', 'credit_ledger_reverses_entry_key');
    // the package was never touched
    const [p] = await owner`select used from app.workout_packages where id = ${w.packageId}`;
    expect(p?.['used']).toBe(0);
  });

  it('override_needs_a_live_manager_grant', async () => {
    const w = await world();
    await expectRule(overrideBooking(w, w.staffId, at(SUN, '10:00')), 'STAFF_GRANT_REQUIRED');
  });

  it('override_without_debit_rejected_at_commit', async () => {
    const w = await world();
    const managerId = await seedManager(w.b);
    await expectRule(overrideBooking(w, managerId, at(SUN, '10:00'), false), 'FUNDING_MISMATCH');
  });
});

describe('trainer assignments', () => {
  const assign = (
    w: World,
    memberId: string,
    trainerStaffId: string,
    from: string,
    until: string | null,
  ) =>
    owner`
      insert into app.trainer_assignments
        (organization_id, branch_id, member_id, trainer_staff_id, valid_from, valid_until, reason, actor_role)
      values (${w.b.orgId}, ${w.b.branchId}, ${memberId}, ${trainerStaffId}, ${from}::timestamptz,
              ${until}::timestamptz, 'assignment', 'manager')`;

  it('one_current_assignment', async () => {
    const w = await world();
    const second = await seedProvider(w.b, 'trainer');
    await assign(w, w.memberId, w.staffId, '2026-12-01T00:00:00Z', null);
    await expectSqlState(
      Promise.resolve(assign(w, w.memberId, second.staffId, '2026-12-15T00:00:00Z', null)),
      '23P01',
      'trainer_assignments_no_overlap',
    );
  });

  it('reassignment_after_close_allowed_and_closed_rows_are_immutable', async () => {
    const w = await world();
    const second = await seedProvider(w.b, 'trainer');
    await assign(w, w.memberId, w.staffId, '2026-12-01T00:00:00Z', '2026-12-15T00:00:00Z');
    await expect(
      Promise.resolve(assign(w, w.memberId, second.staffId, '2026-12-15T00:00:00Z', null)),
    ).resolves.toBeDefined();
    await expectRule(
      Promise.resolve(
        owner`update app.trainer_assignments set reason = 'edited'
              where member_id = ${w.memberId} and trainer_staff_id = ${w.staffId}`,
      ),
      'APPEND_ONLY',
    );
  });

  it('assignment_requires_a_branch_trainer', async () => {
    const w = await world();
    const consultant = await seedProvider(w.b, 'consultant');
    await expectRule(
      Promise.resolve(assign(w, w.memberId, consultant.staffId, '2026-12-01T00:00:00Z', null)),
      'PROVIDER_UNAVAILABLE',
    );
  });
});

describe('appointment events', () => {
  it('events_are_unique_per_version_and_immutable', async () => {
    const w = await world();
    const id = await bookTrainerSession(owner, w.b, w.book(at(SUN, '10:00')));
    const opId = await seedOperation(w.b);
    const insert = () =>
      owner`
        insert into app.appointment_events
          (organization_id, branch_id, appointment_id, appointment_version, event_kind,
           after_redacted, actor_role, operation_id)
        values (${w.b.orgId}, ${w.b.branchId}, ${id}, 1, 'created', '{}'::jsonb, 'trainer', ${opId})`;
    await insert();
    await expectSqlState(Promise.resolve(insert()), '23505', 'appointment_events_appointment_version_key');
    await expectRule(
      Promise.resolve(owner`update app.appointment_events set event_kind = 'moved' where appointment_id = ${id}`),
      'APPEND_ONLY',
    );
  });
});
