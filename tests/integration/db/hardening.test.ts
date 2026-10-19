import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { connect, expectRule, owner } from './support/db.js';
import {
  type Branch,
  bookTrainerSession,
  insertAppointment,
  publishPeriod,
  seedAccount,
  seedBranch,
  seedMember,
  seedPackage,
  seedPeriod,
  seedProvider,
  seedRegularHours,
  seedType,
  setAnchor,
} from './support/fixtures.js';

// 2027-01-03 is a Sunday; January is standard time in Asia/Jerusalem (+02:00).
const SUN = '2027-01-03';
const NEXT_SUN = '2027-01-10';
const THIRD_SUN = '2027-01-17';
const at = (day: string, hhmm: string): string => `${day}T${hhmm}:00+02:00`;

const addOverride = (b: Branch, periodId: string, offset = 1) =>
  owner`insert into app.availability_override_windows
          (organization_id, branch_id, period_id, day_offset, local_start, local_end)
        values (${b.orgId}, ${b.branchId}, ${periodId}, ${offset}, '09:00', '12:00')`;

const addTemplateWindow = (b: Branch, templateId: string, offset: number) =>
  owner`insert into app.availability_template_windows
          (organization_id, branch_id, template_id, day_offset, local_start, local_end)
        values (${b.orgId}, ${b.branchId}, ${templateId}, ${offset}, '09:00', '12:00')`;

async function seedTemplate(b: Branch, profileId: string, kind: string): Promise<string> {
  const id = randomUUID();
  await owner`
    insert into app.availability_templates (id, organization_id, branch_id, provider_profile_id, period_kind)
    values (${id}, ${b.orgId}, ${b.branchId}, ${profileId}, ${kind})`;
  return id;
}

describe('H1: period_kind follows provider kind (D106)', () => {
  it('trainer_periods_weekly_consultant_periods_two_weekly', async () => {
    const b = await seedBranch();
    await setAnchor(b, '2026-11-01');
    const trainer = await seedProvider(b, 'trainer');
    const consultant = await seedProvider(b, 'consultant');
    await expectRule(seedPeriod(b, consultant.profileId, '2026-11-08', { kind: 'weekly' }), 'INVALID_REQUEST');
    await expectRule(seedPeriod(b, trainer.profileId, '2026-11-01', { kind: 'two_weekly' }), 'INVALID_REQUEST');
    await expect(seedPeriod(b, trainer.profileId, '2026-11-01', { kind: 'weekly' })).resolves.toBeDefined();
    await expect(seedPeriod(b, consultant.profileId, '2026-11-01', { kind: 'two_weekly' })).resolves.toBeDefined();
  });

  it('period_update_cannot_break_the_binding', async () => {
    const b = await seedBranch();
    await setAnchor(b, '2027-01-03');
    const trainer = await seedProvider(b, 'trainer');
    const other = await seedProvider(b, 'consultant');
    const period = await seedPeriod(b, trainer.profileId, SUN);
    await expectRule(
      owner`update app.availability_periods set period_kind = 'two_weekly', ends_on = starts_on + 14
            where id = ${period}`,
      'INVALID_REQUEST',
    );
    await expectRule(
      owner`update app.availability_periods set provider_profile_id = ${other.profileId} where id = ${period}`,
      'INVALID_REQUEST',
    );
  });

  it('templates_follow_provider_kind', async () => {
    const b = await seedBranch();
    const trainer = await seedProvider(b, 'trainer');
    const consultant = await seedProvider(b, 'consultant');
    await expectRule(seedTemplate(b, consultant.profileId, 'weekly'), 'INVALID_REQUEST');
    await expectRule(seedTemplate(b, trainer.profileId, 'two_weekly'), 'INVALID_REQUEST');
    const t = await seedTemplate(b, trainer.profileId, 'weekly');
    await expectRule(
      owner`update app.availability_templates set period_kind = 'two_weekly' where id = ${t}`,
      'INVALID_REQUEST',
    );
    await expect(seedTemplate(b, consultant.profileId, 'two_weekly')).resolves.toBeDefined();
  });
});

describe('H1: provider_kind cannot change under existing periods or templates', () => {
  const changeKind = (profileId: string, kind: string) =>
    owner`update app.provider_profiles set provider_kind = ${kind} where id = ${profileId}`;

  it('kind_change_is_rejected_while_a_period_references_the_profile', async () => {
    const b = await seedBranch();
    const trainer = await seedProvider(b, 'trainer');
    await seedPeriod(b, trainer.profileId, SUN);
    await expectRule(changeKind(trainer.profileId, 'consultant'), 'INVALID_REQUEST');
  });

  it('kind_change_is_rejected_while_a_template_references_the_profile', async () => {
    const b = await seedBranch();
    const trainer = await seedProvider(b, 'trainer');
    await seedTemplate(b, trainer.profileId, 'weekly');
    await expectRule(changeKind(trainer.profileId, 'consultant'), 'INVALID_REQUEST');
  });

  it('kind_change_and_unrelated_updates_pass_when_nothing_references_the_profile', async () => {
    const b = await seedBranch();
    const trainer = await seedProvider(b, 'trainer');
    const other = await seedProvider(b, 'trainer');
    await seedPeriod(b, other.profileId, SUN);
    // an update that leaves the kind alone passes even while periods reference the profile
    await expect(
      owner`update app.provider_profiles set enabled = false where id = ${other.profileId}`,
    ).resolves.toBeDefined();
    await expect(
      owner`update app.provider_profiles set provider_kind = 'trainer' where id = ${other.profileId}`,
    ).resolves.toBeDefined();
    await expect(changeKind(trainer.profileId, 'consultant')).resolves.toBeDefined();
    const [row] = await owner`select provider_kind from app.provider_profiles where id = ${trainer.profileId}`;
    expect(row?.['provider_kind']).toBe('consultant');
  });
});

describe('H2: moving an override window out of a locked period', () => {
  it('override_cannot_leave_a_locked_period', async () => {
    const b = await seedBranch();
    const { profileId } = await seedProvider(b, 'trainer');
    const a = await seedPeriod(b, profileId, SUN);
    const draftB = await seedPeriod(b, profileId, NEXT_SUN);
    const draftC = await seedPeriod(b, profileId, THIRD_SUN);
    await addOverride(b, a);
    await addOverride(b, draftB);
    await publishPeriod(b, a);
    // positive control: a window moves between two draft periods
    await expect(
      owner`update app.availability_override_windows set period_id = ${draftC} where period_id = ${draftB}`,
    ).resolves.toBeDefined();
    // moving out of the locked period is a change to that period
    await expectRule(
      owner`update app.availability_override_windows set period_id = ${draftB} where period_id = ${a}`,
      'PERIOD_LOCKED',
    );
    const [kept] = await owner`select count(*)::int as n from app.availability_override_windows where period_id = ${a}`;
    expect(kept?.['n']).toBe(1);
  });
});

describe('H3: a published_locked period is immutable', () => {
  it('locked_period_rejects_schedule_changes_and_unlocking', async () => {
    const b = await seedBranch();
    const { profileId } = await seedProvider(b, 'trainer');
    const other = await seedProvider(b, 'trainer');
    const period = await seedPeriod(b, profileId, SUN);
    // a draft stays editable, and publication itself is the one allowed transition
    await expect(
      owner`update app.availability_periods set template_revision = 3 where id = ${period}`,
    ).resolves.toBeDefined();
    await publishPeriod(b, period);

    const attempts: Array<() => Promise<unknown>> = [
      () => owner`update app.availability_periods set starts_on = starts_on + 7 where id = ${period}`,
      () => owner`update app.availability_periods set ends_on = ends_on + 7 where id = ${period}`,
      () => owner`update app.availability_periods set period_kind = 'two_weekly' where id = ${period}`,
      () => owner`update app.availability_periods set provider_profile_id = ${other.profileId} where id = ${period}`,
      () => owner`update app.availability_periods set locks_at = locks_at + interval '1 hour' where id = ${period}`,
      () =>
        owner`update app.availability_periods set lock_reminder_at = lock_reminder_at + interval '1 hour'
              where id = ${period}`,
      () =>
        owner`update app.availability_periods
              set state = 'draft', published_at = null, publication_event_id = null where id = ${period}`,
    ];
    for (const attempt of attempts) {
      await expectRule(attempt(), 'PERIOD_LOCKED');
    }
    const [row] = await owner`select state, starts_on::text as starts_on from app.availability_periods where id = ${period}`;
    expect(row).toMatchObject({ state: 'published_locked', starts_on: SUN });
  });
});

describe('H4: anchor check on UPDATE of a two_weekly period', () => {
  const move = (period: string, startsOn: string, endsOn: string) =>
    owner`update app.availability_periods
          set starts_on = ${startsOn}::date, ends_on = ${endsOn}::date,
              locks_at = ((${startsOn}::date - 2) + time '12:00') at time zone 'Asia/Jerusalem',
              lock_reminder_at = ((${startsOn}::date - 4) + time '18:00') at time zone 'Asia/Jerusalem'
          where id = ${period}`;

  it('moving_a_two_weekly_period_off_the_anchor_is_rejected', async () => {
    const b = await seedBranch();
    const { profileId } = await seedProvider(b, 'consultant');
    await setAnchor(b, SUN);
    const period = await seedPeriod(b, profileId, SUN, { kind: 'two_weekly' });
    // every other column is consistent, but the start is 7 days off the anchor
    await expectRule(move(period, NEXT_SUN, '2027-01-24'), 'INVALID_REQUEST');
    // positive control: a congruent start (+14 days) is accepted
    await expect(move(period, THIRD_SUN, '2027-01-31')).resolves.toBeDefined();
  });

  it('unrelated_updates_ignore_a_later_anchor_change', async () => {
    const b = await seedBranch();
    const { profileId } = await seedProvider(b, 'consultant');
    await setAnchor(b, SUN);
    const period = await seedPeriod(b, profileId, SUN, { kind: 'two_weekly' });
    await setAnchor(b, null);
    await expect(
      owner`update app.availability_periods set template_revision = 2 where id = ${period}`,
    ).resolves.toBeDefined();
  });
});

describe('H5: a kind change revalidates child offsets', () => {
  // H1 forbids a kind that differs from the provider's, and a provider kind flip is guarded, so a
  // kind change is only reachable by re-pointing the row at a provider of the other kind in the
  // same UPDATE. The final accepted updates prove H5 (not H1) rejected the earlier ones.
  it('weekly_is_rejected_while_a_child_sits_beyond_offset_6', async () => {
    const b = await seedBranch();
    await setAnchor(b, SUN);
    const { profileId } = await seedProvider(b, 'consultant');
    const trainer = await seedProvider(b, 'trainer');
    const template = await seedTemplate(b, profileId, 'two_weekly');
    const period = await seedPeriod(b, profileId, SUN, { kind: 'two_weekly' });
    await addTemplateWindow(b, template, 9);
    await addOverride(b, period, 9);

    await expectRule(
      owner`update app.availability_templates
            set period_kind = 'weekly', provider_profile_id = ${trainer.profileId} where id = ${template}`,
      'INVALID_REQUEST',
    );
    await expectRule(
      owner`update app.availability_periods
            set period_kind = 'weekly', provider_profile_id = ${trainer.profileId}, ends_on = starts_on + 7
            where id = ${period}`,
      'INVALID_REQUEST',
    );
    // once the out-of-range children are gone the change is accepted
    await owner`delete from app.availability_template_windows where template_id = ${template}`;
    await expect(
      owner`update app.availability_templates
            set period_kind = 'weekly', provider_profile_id = ${trainer.profileId} where id = ${template}`,
    ).resolves.toBeDefined();
    await owner`delete from app.availability_override_windows where period_id = ${period}`;
    await expect(
      owner`update app.availability_periods
            set period_kind = 'weekly', provider_profile_id = ${trainer.profileId}, ends_on = starts_on + 7
            where id = ${period}`,
    ).resolves.toBeDefined();
  });
});

async function bookingWorld() {
  const b = await seedBranch();
  await seedRegularHours(b);
  const { staffId, profileId } = await seedProvider(b, 'trainer');
  const periodId = await seedPeriod(b, profileId, SUN); // 2027-01-03 .. 2027-01-10
  const typeId = await seedType(b, 'trainer_session');
  const accountId = await seedAccount();
  const { memberId } = await seedMember(b);
  const packageId = await seedPackage(b, memberId, { count: 10 });
  return { b, staffId, profileId, periodId, typeId, accountId, memberId, packageId };
}

describe('D129: appointment containment', () => {
  async function world() {
    const w = await bookingWorld();
    const book = (startsAt: string, windowId?: string) =>
      bookTrainerSession(owner, w.b, {
        ...w,
        startsAt,
        minutes: 60,
        ...(windowId === undefined ? {} : { windowId }),
      });
    const publishedWindow = async () => {
      const id = randomUUID();
      await owner`
        insert into app.published_availability_windows
          (id, organization_id, branch_id, period_id, provider_staff_id, starts_at, ends_at)
        values (${id}, ${w.b.orgId}, ${w.b.branchId}, ${w.periodId}, ${w.staffId},
                ${at('2027-01-04', '08:00')}::timestamptz, ${at('2027-01-04', '12:00')}::timestamptz)`;
      return id;
    };
    return { w, book, publishedWindow };
  }

  it('booking_inside_its_published_window_is_accepted', async () => {
    const { w, book, publishedWindow } = await world();
    const window = await publishedWindow();
    await publishPeriod(w.b, w.periodId);
    await expect(book(at('2027-01-04', '08:00'), window)).resolves.toBeTypeOf('string');
    await expect(book(at('2027-01-04', '11:00'), window)).resolves.toBeTypeOf('string');
  });

  it('booking_must_lie_inside_its_window', async () => {
    const { w, book, publishedWindow } = await world();
    const window = await publishedWindow();
    await publishPeriod(w.b, w.periodId);
    await expectRule(book(at('2027-01-04', '11:30'), window), 'OUTSIDE_AVAILABILITY');
    await expectRule(book(at('2027-01-04', '07:30'), window), 'OUTSIDE_AVAILABILITY');
    // a move out of the window is rejected too, and the row keeps its time
    const id = await book(at('2027-01-04', '09:00'), window);
    await expectRule(
      owner`update app.appointments
            set starts_at = ${at('2027-01-04', '13:00')}::timestamptz,
                ends_at = ${at('2027-01-04', '14:00')}::timestamptz
            where id = ${id}`,
      'OUTSIDE_AVAILABILITY',
    );
    const [row] = await owner`select starts_at from app.appointments where id = ${id}`;
    expect((row?.['starts_at'] as Date).toISOString()).toBe(new Date(at('2027-01-04', '09:00')).toISOString());
  });

  it('confirmed_booking_in_a_published_period_needs_a_window', async () => {
    const { w, book, publishedWindow } = await world();
    await publishedWindow();
    await publishPeriod(w.b, w.periodId);
    await expectRule(book(at('2027-01-04', '09:00')), 'OUTSIDE_AVAILABILITY');
  });

  it('booking_must_lie_inside_its_period', async () => {
    const { book } = await world();
    // Saturday 2027-01-02 17:00 is inside branch hours but before the period; 2027-01-10 is after it
    await expectRule(book(at('2027-01-02', '17:00')), 'OUTSIDE_AVAILABILITY');
    await expectRule(book(at('2027-01-10', '10:00')), 'OUTSIDE_AVAILABILITY');
    // a staff draft booking inside the period still needs no window
    await expect(book(at('2027-01-05', '10:00'))).resolves.toBeTypeOf('string');
  });
});

describe('D153: booking and hours edits serialize on the branch-hours guard', () => {
  const insertSpecialDate = (sql: ReturnType<typeof connect>, b: Branch) =>
    sql`insert into app.branch_special_hours (organization_id, branch_id, local_date, closed)
        values (${b.orgId}, ${b.branchId}, '2027-01-05', true)`;

  it('booking_waits_for_an_uncommitted_hours_edit', async () => {
    const w = await bookingWorld();
    const hours = connect();
    const booker = connect();
    try {
      await booker`set lock_timeout = '500ms'`;
      let release!: () => void;
      const gate = new Promise<void>((resolve) => (release = resolve));
      const editing = hours.begin(async (tx) => {
        await tx`insert into app.branch_special_hours (organization_id, branch_id, local_date, closed)
                 values (${w.b.orgId}, ${w.b.branchId}, '2027-01-05', true)`;
        await gate;
      });
      await new Promise((r) => setTimeout(r, 300));
      await expect(
        bookTrainerSession(booker, w.b, { ...w, startsAt: at('2027-01-04', '10:00'), minutes: 60 }),
      ).rejects.toMatchObject({ code: '55P03' });
      release();
      await editing;
      // after the edit commits the same booking goes through
      await expect(
        bookTrainerSession(booker, w.b, { ...w, startsAt: at('2027-01-04', '10:00'), minutes: 60 }),
      ).resolves.toBeTypeOf('string');
    } finally {
      await hours.end({ timeout: 1 });
      await booker.end({ timeout: 1 });
    }
  });

  it('hours_edit_waits_for_an_uncommitted_booking', async () => {
    const w = await bookingWorld();
    const booker = connect();
    const hours = connect();
    try {
      await hours`set lock_timeout = '500ms'`;
      let release!: () => void;
      const gate = new Promise<void>((resolve) => (release = resolve));
      const booking = booker.begin(async (tx) => {
        await insertAppointment(tx, w.b, {
          ...w,
          startsAt: at('2027-01-04', '10:00'),
          minutes: 60,
          role: 'trainer',
        });
        await gate;
        throw new Error('rollback');
      });
      const settled = booking.catch((e: unknown) => e);
      await new Promise((r) => setTimeout(r, 300));
      await expect(insertSpecialDate(hours, w.b)).rejects.toMatchObject({ code: '55P03' });
      release();
      expect(await settled).toMatchObject({ message: 'rollback' });
      await expect(insertSpecialDate(hours, w.b)).resolves.toBeDefined();
    } finally {
      await booker.end({ timeout: 1 });
      await hours.end({ timeout: 1 });
    }
  });
});

describe('package expiry cannot be shortened (D101/D115)', () => {
  const seed = async (expiresOn?: string) => {
    const b = await seedBranch();
    const { memberId } = await seedMember(b);
    return seedPackage(b, memberId, {
      count: 3,
      ...(expiresOn === undefined ? {} : { expiresOn }),
    });
  };
  const setExpiry = (id: string, value: string | null) =>
    owner`update app.workout_packages set expires_on = ${value}::date where id = ${id}`;

  it('an_earlier_or_newly_set_expiry_is_rejected', async () => {
    const dated = await seed('2027-03-01');
    await expectRule(setExpiry(dated, '2027-02-01'), 'EXPIRY_NOT_EXTENDED');
    const open = await seed();
    await expectRule(setExpiry(open, '2027-02-01'), 'EXPIRY_NOT_EXTENDED');
    const [row] = await owner`select expires_on::text as e from app.workout_packages where id = ${dated}`;
    expect(row?.['e']).toBe('2027-03-01');
  });

  it('extension_and_unrelated_updates_pass', async () => {
    const dated = await seed('2027-03-01');
    await expect(setExpiry(dated, '2027-03-01')).resolves.toBeDefined();
    await expect(setExpiry(dated, '2027-06-01')).resolves.toBeDefined();
    await expect(setExpiry(dated, null)).resolves.toBeDefined();
  });
});

describe('cancelled appointments stay cancelled (D107)', () => {
  it('reactivation_is_rejected', async () => {
    const w = await bookingWorld();
    const id = await bookTrainerSession(owner, w.b, { ...w, startsAt: at('2027-01-04', '10:00'), minutes: 60 });
    await owner`
      update app.appointments
      set status = 'cancelled', cancelled_at = now(), cancel_reason = 'test', cancel_return_credit = false
      where id = ${id}`;
    await expectRule(
      owner`update app.appointments
            set status = 'confirmed', cancelled_at = null, cancel_reason = null, cancel_return_credit = null
            where id = ${id}`,
      'APPOINTMENT_CANCELLED',
    );
    const [row] = await owner`select status from app.appointments where id = ${id}`;
    expect(row?.['status']).toBe('cancelled');
  });
});
