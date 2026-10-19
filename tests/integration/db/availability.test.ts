import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { expectRule, expectSqlState, owner } from './support/db.js';
import {
  type Branch,
  seedBranch,
  seedPeriod,
  seedProvider,
  seedStaff,
  setAnchor,
} from './support/fixtures.js';

/** Raw period insert with explicit instants, so each CHECK can be probed on its own. */
function rawPeriod(
  b: Branch,
  profileId: string,
  v: { startsOn: string; kind?: string; locksAt: string; reminderAt: string },
) {
  const kind = v.kind ?? 'weekly';
  const days = kind === 'weekly' ? 7 : 14;
  return owner`
    insert into app.availability_periods
      (organization_id, branch_id, provider_profile_id, period_kind, starts_on, ends_on,
       locks_at, lock_reminder_at)
    values (${b.orgId}, ${b.branchId}, ${profileId}, ${kind}, ${v.startsOn}::date,
            ${v.startsOn}::date + ${days}::int,
            ${v.locksAt}::timestamptz, ${v.reminderAt}::timestamptz)`;
}

describe('availability periods', () => {
  it('period_must_start_sunday', async () => {
    const b = await seedBranch();
    const { profileId } = await seedProvider(b, 'trainer');
    // Monday 2026-11-02: lock/reminder instants are consistent with the date, only the weekday is wrong.
    await expectSqlState(
      rawPeriod(b, profileId, {
        startsOn: '2026-11-02',
        locksAt: '2026-10-31T10:00:00Z',
        reminderAt: '2026-10-29T16:00:00Z',
      }),
      '23514',
      'availability_periods_starts_sunday',
    );
  });

  it('period_lock_check_accepts_dst_week_values', async () => {
    const b = await seedBranch();
    const { profileId } = await seedProvider(b, 'trainer');
    // Fall-back week: Fri 2026-10-23 12:00 is IDT (+03), Wed 2026-10-21 18:00 is IDT.
    await expect(
      rawPeriod(b, profileId, {
        startsOn: '2026-10-25',
        locksAt: '2026-10-23T09:00:00Z',
        reminderAt: '2026-10-21T15:00:00Z',
      }),
    ).resolves.toBeDefined();
    // Spring-forward week: the clocks change Fri 2027-03-26 at 02:00, so Friday noon is already IDT (+03)
    // while Wed 2027-03-24 18:00 is still IST (+02).
    await expect(
      rawPeriod(b, profileId, {
        startsOn: '2027-03-28',
        locksAt: '2027-03-26T09:00:00Z',
        reminderAt: '2027-03-24T16:00:00Z',
      }),
    ).resolves.toBeDefined();
    // One hour off is rejected.
    await expectSqlState(
      rawPeriod(b, profileId, {
        startsOn: '2026-11-01',
        locksAt: '2026-10-30T09:00:00Z', // correct is 10:00Z (IST, +02)
        reminderAt: '2026-10-28T16:00:00Z',
      }),
      '23514',
      'availability_periods_locks_at_check',
    );
    await expectSqlState(
      rawPeriod(b, profileId, {
        startsOn: '2026-11-01',
        locksAt: '2026-10-30T10:00:00Z',
        reminderAt: '2026-10-28T17:00:00Z', // correct is 16:00Z
      }),
      '23514',
      'availability_periods_lock_reminder_at_check',
    );
  });

  it('seed_period_uses_domain_schedule', async () => {
    const b = await seedBranch();
    const { profileId } = await seedProvider(b, 'trainer');
    await expect(seedPeriod(b, profileId, '2026-10-25')).resolves.toBeDefined();
    await expect(seedPeriod(b, profileId, '2027-03-28')).resolves.toBeDefined();
  });

  it('overlapping_periods_rejected', async () => {
    // D106 ties the kind to the provider, so after H1 an overlap between two periods of one provider
    // is only reachable as a same-start duplicate; the exclusion constraint stays as defense in depth.
    const b = await seedBranch();
    const { profileId } = await seedProvider(b, 'consultant');
    await setAnchor(b, '2026-11-01');
    await seedPeriod(b, profileId, '2026-11-01'); // two-weekly 11-01 .. 11-15
    await expectSqlState(
      seedPeriod(b, profileId, '2026-11-01'),
      '23505',
      'availability_periods_profile_start_key',
    );
    await expect(seedPeriod(b, profileId, '2026-11-15')).resolves.toBeDefined(); // adjacent is fine
  });

  it('two_weekly_needs_anchor', async () => {
    const b = await seedBranch();
    const { profileId } = await seedProvider(b, 'consultant');
    const insert = (startsOn: string) =>
      owner`insert into app.availability_periods
              (organization_id, branch_id, provider_profile_id, period_kind, starts_on, ends_on,
               locks_at, lock_reminder_at)
            values (${b.orgId}, ${b.branchId}, ${profileId}, 'two_weekly', ${startsOn}::date,
                    ${startsOn}::date + 14,
                    ((${startsOn}::date - 2) + time '12:00') at time zone 'Asia/Jerusalem',
                    ((${startsOn}::date - 4) + time '18:00') at time zone 'Asia/Jerusalem')`;
    await expectRule(insert('2026-11-15'), 'CONFIGURATION_INCOMPLETE');
    await setAnchor(b, '2026-11-01');
    await expectRule(insert('2026-11-08'), 'INVALID_REQUEST');
    await expect(insert('2026-11-15')).resolves.toBeDefined();
  });

  it('published_state_needs_publication_columns', async () => {
    const b = await seedBranch();
    const { profileId } = await seedProvider(b, 'trainer');
    await expect(seedPeriod(b, profileId, '2027-01-03', { state: 'published_locked' })).resolves.toBeDefined();
    const other = await seedPeriod(b, profileId, '2027-01-10');
    await expectSqlState(
      owner`update app.availability_periods set state = 'published_locked' where id = ${other}`,
      '23514',
      'availability_periods_publication_check',
    );
  });
});

describe('period lock guard', () => {
  const addOverride = (b: Branch, periodId: string, offset = 1) =>
    owner`insert into app.availability_override_windows
            (organization_id, branch_id, period_id, day_offset, local_start, local_end)
          values (${b.orgId}, ${b.branchId}, ${periodId}, ${offset}, '09:00', '12:00')`;

  it('override_edit_after_lock_rejected', async () => {
    const b = await seedBranch();
    const { profileId } = await seedProvider(b, 'trainer');
    const past = await seedPeriod(b, profileId, '2026-01-04'); // lock instant long gone
    await expectRule(addOverride(b, past), 'PERIOD_LOCKED');
    const future = await seedPeriod(b, profileId, '2027-01-03');
    await expect(addOverride(b, future)).resolves.toBeDefined();
    // deletes and override_mode changes are guarded the same way
    await expect(
      owner`update app.availability_periods set override_mode = 'replace' where id = ${future}`,
    ).resolves.toBeDefined();
    await expect(
      owner`delete from app.availability_override_windows where period_id = ${future}`,
    ).resolves.toBeDefined();
    await expectRule(
      owner`update app.availability_periods set override_mode = 'replace' where id = ${past}`,
      'PERIOD_LOCKED',
    );
  });

  it('published_locked_period_rejects_override_edits_even_before_lock_instant', async () => {
    const b = await seedBranch();
    const { profileId } = await seedProvider(b, 'trainer');
    const locked = await seedPeriod(b, profileId, '2027-01-03', { state: 'published_locked' });
    await expectRule(addOverride(b, locked), 'PERIOD_LOCKED');
  });

  it('override_offset_must_fit_period_kind', async () => {
    const b = await seedBranch();
    const { profileId } = await seedProvider(b, 'trainer');
    const weekly = await seedPeriod(b, profileId, '2027-01-03');
    await expectRule(addOverride(b, weekly, 7), 'INVALID_REQUEST');
    await expectRule(addOverride(b, weekly, 14), 'INVALID_REQUEST'); // the kind trigger fires before the CHECK
    await expect(addOverride(b, weekly, 6)).resolves.toBeDefined();
    // two-weekly periods accept up to 13, and the table CHECK caps everything at 13
    const consultant = await seedProvider(b, 'consultant');
    await setAnchor(b, '2027-01-03');
    const biweekly = await seedPeriod(b, consultant.profileId, '2027-01-03', { kind: 'two_weekly' });
    await expect(addOverride(b, biweekly, 13)).resolves.toBeDefined();
    await expectSqlState(addOverride(b, biweekly, 14), '23514', 'availability_override_windows_day_offset_check');
  });
});

describe('availability templates', () => {
  async function seedTemplate(b: Branch, profileId: string, kind: 'weekly' | 'two_weekly') {
    const id = randomUUID();
    await owner`
      insert into app.availability_templates (id, organization_id, branch_id, provider_profile_id, period_kind)
      values (${id}, ${b.orgId}, ${b.branchId}, ${profileId}, ${kind})`;
    return id;
  }
  const addWindow = (b: Branch, templateId: string, offset: number, start: string, end: string) =>
    owner`insert into app.availability_template_windows
            (organization_id, branch_id, template_id, day_offset, local_start, local_end)
          values (${b.orgId}, ${b.branchId}, ${templateId}, ${offset}, ${start}, ${end})`;

  it('template_window_offset_by_kind', async () => {
    const b = await seedBranch();
    const weekly = await seedTemplate(b, (await seedProvider(b, 'trainer')).profileId, 'weekly');
    const biweekly = await seedTemplate(b, (await seedProvider(b, 'consultant')).profileId, 'two_weekly');
    await expectRule(addWindow(b, weekly, 7, '09:00', '12:00'), 'INVALID_REQUEST');
    await expect(addWindow(b, weekly, 6, '09:00', '12:00')).resolves.toBeDefined();
    await expect(addWindow(b, biweekly, 13, '09:00', '12:00')).resolves.toBeDefined();
    await expectSqlState(
      addWindow(b, biweekly, 14, '09:00', '12:00'),
      '23514',
      'availability_template_windows_day_offset_check',
    );
  });

  it('template_windows_valid_and_non_overlapping', async () => {
    const b = await seedBranch();
    const t = await seedTemplate(b, (await seedProvider(b, 'trainer')).profileId, 'weekly');
    await addWindow(b, t, 1, '09:00', '12:00');
    await expectSqlState(
      addWindow(b, t, 1, '11:00', '13:00'),
      '23P01',
      'availability_template_windows_no_overlap',
    );
    await expect(addWindow(b, t, 1, '12:00', '13:00')).resolves.toBeDefined(); // adjacent
    await expect(addWindow(b, t, 2, '11:00', '13:00')).resolves.toBeDefined(); // other day
    await expectSqlState(
      addWindow(b, t, 3, '10:00', '24:00'),
      '23514',
      'availability_template_windows_window_valid',
    );
  });

  it('one_template_per_provider_profile', async () => {
    const b = await seedBranch();
    const { profileId } = await seedProvider(b, 'trainer');
    await seedTemplate(b, profileId, 'weekly');
    await expectSqlState(
      seedTemplate(b, profileId, 'weekly'),
      '23505',
      'availability_templates_profile_key',
    );
  });
});

describe('published availability windows', () => {
  const addWindow = (b: Branch, periodId: string, staffId: string, startsAt: string, endsAt: string) =>
    owner`insert into app.published_availability_windows
            (organization_id, branch_id, period_id, provider_staff_id, starts_at, ends_at)
          values (${b.orgId}, ${b.branchId}, ${periodId}, ${staffId},
                  ${startsAt}::timestamptz, ${endsAt}::timestamptz)`;

  it('published_windows_immutable_and_non_overlapping', async () => {
    const b = await seedBranch();
    const { profileId, staffId } = await seedProvider(b, 'trainer');
    const period = await seedPeriod(b, profileId, '2027-01-03', { state: 'published_locked' });
    await addWindow(b, period, staffId, '2027-01-04T08:00:00+02:00', '2027-01-04T12:00:00+02:00');
    await expectSqlState(
      addWindow(b, period, staffId, '2027-01-04T11:00:00+02:00', '2027-01-04T14:00:00+02:00'),
      '23P01',
      'published_availability_windows_no_overlap',
    );
    // adjacent windows are allowed (half-open ranges)
    await expect(
      addWindow(b, period, staffId, '2027-01-04T12:00:00+02:00', '2027-01-04T14:00:00+02:00'),
    ).resolves.toBeDefined();
    await expectRule(
      owner`update app.published_availability_windows set ends_at = ends_at + interval '1 hour'
            where period_id = ${period}`,
      'APPEND_ONLY',
    );
    await expectRule(
      owner`delete from app.published_availability_windows where period_id = ${period}`,
      'APPEND_ONLY',
    );
  });

  it('published_window_must_lie_in_period_and_match_provider', async () => {
    const b = await seedBranch();
    const { profileId, staffId } = await seedProvider(b, 'trainer');
    const period = await seedPeriod(b, profileId, '2027-01-03', { state: 'published_locked' });
    // period is 2027-01-03 .. 2027-01-10 (local midnights)
    await expectRule(
      addWindow(b, period, staffId, '2027-01-02T23:00:00+02:00', '2027-01-03T02:00:00+02:00'),
      'INVALID_REQUEST',
    );
    await expectRule(
      addWindow(b, period, staffId, '2027-01-09T22:00:00+02:00', '2027-01-10T01:00:00+02:00'),
      'INVALID_REQUEST',
    );
    const stranger = await seedStaff(b.orgId);
    await expectRule(
      addWindow(b, period, stranger, '2027-01-04T08:00:00+02:00', '2027-01-04T12:00:00+02:00'),
      'INVALID_REQUEST',
    );
    await expectSqlState(
      addWindow(b, period, staffId, '2027-01-04T12:00:00+02:00', '2027-01-04T12:00:00+02:00'),
      '23514',
      'published_availability_windows_range_valid',
    );
    // exactly the period bounds is fine
    await expect(
      addWindow(b, period, staffId, '2027-01-03T00:00:00+02:00', '2027-01-10T00:00:00+02:00'),
    ).resolves.toBeDefined();
  });
});
