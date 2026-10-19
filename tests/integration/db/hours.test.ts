import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { BRANCH_HOURS_CASES } from '../../../packages/booking-domain/test/cases/branch-hours-cases.js';
import { expectRule, expectSqlState, owner } from './support/db.js';
import {
  seedBranch,
  seedProvider,
  seedRegularHours,
  seedSpecialHours,
  seedStaff,
  seedType,
} from './support/fixtures.js';

describe('SQL containment parity with the domain', () => {
  it.each(BRANCH_HOURS_CASES)('sql_matches_domain_for_every_shared_case: $name', async (c) => {
    const b = await seedBranch();
    await seedRegularHours(b);
    if (c.special) await seedSpecialHours(b, c.special);
    const [row] = await owner`
      select app.fits_branch_hours(${b.orgId}, ${b.branchId},
                                   ${c.startsAt}::timestamptz, ${c.endsAt}::timestamptz) as fits`;
    expect(row?.['fits']).toBe(c.expected);
  });

  it('unknown_branch_never_fits', async () => {
    const b = await seedBranch();
    await seedRegularHours(b);
    const [row] = await owner`
      select app.fits_branch_hours(${b.orgId}, ${randomUUID()},
                                   '2026-11-01T10:00+02:00'::timestamptz,
                                   '2026-11-01T11:00+02:00'::timestamptz) as fits`;
    expect(row?.['fits']).toBe(false);
  });
});

describe('branch hours windows', () => {
  it('overlapping_regular_windows_rejected', async () => {
    const b = await seedBranch();
    await seedRegularHours(b);
    await expectSqlState(
      owner`insert into app.branch_opening_hours (organization_id, branch_id, weekday, local_start, local_end)
            values (${b.orgId}, ${b.branchId}, 0, '10:00', '12:00')`,
      '23P01',
      'branch_opening_hours_no_overlap',
    );
    // adjacent windows are allowed (half-open)
    await expect(
      owner`insert into app.branch_opening_hours (organization_id, branch_id, weekday, local_start, local_end)
            values (${b.orgId}, ${b.branchId}, 6, '13:00', '17:00')`,
    ).resolves.toBeDefined();
  });

  it('window_end_24_rejected', async () => {
    const b = await seedBranch();
    await expectSqlState(
      owner`insert into app.branch_opening_hours (organization_id, branch_id, weekday, local_start, local_end)
            values (${b.orgId}, ${b.branchId}, 1, '10:00', '24:00')`,
      '23514',
      'branch_opening_hours_window_valid',
    );
    await expectSqlState(
      owner`insert into app.branch_opening_hours (organization_id, branch_id, weekday, local_start, local_end)
            values (${b.orgId}, ${b.branchId}, 1, '12:00', '12:00')`,
      '23514',
      'branch_opening_hours_window_valid',
    );
    await expect(
      owner`insert into app.branch_opening_hours (organization_id, branch_id, weekday, local_start, local_end)
            values (${b.orgId}, ${b.branchId}, 1, '10:00', '23:59:59')`,
    ).resolves.toBeDefined();
  });

  it('special_window_end_24_rejected', async () => {
    const b = await seedBranch();
    await expectSqlState(
      seedSpecialHours(b, { date: '2026-11-03', closed: false, windows: [['10:00', '24:00']] }),
      '23514',
      'branch_special_hour_windows_window_valid',
    );
  });

  it('weekday_range_enforced', async () => {
    const b = await seedBranch();
    await expectSqlState(
      owner`insert into app.branch_opening_hours (organization_id, branch_id, weekday, local_start, local_end)
            values (${b.orgId}, ${b.branchId}, 7, '10:00', '12:00')`,
      '23514',
      'branch_opening_hours_weekday_check',
    );
  });

  it('overlapping_special_windows_rejected', async () => {
    const b = await seedBranch();
    await expectSqlState(
      seedSpecialHours(b, {
        date: '2026-11-03',
        closed: false,
        windows: [
          ['10:00', '14:00'],
          ['13:00', '15:00'],
        ],
      }),
      '23P01',
      'branch_special_hour_windows_no_overlap',
    );
  });

  it('special_date_unique_per_branch', async () => {
    const b = await seedBranch();
    await seedSpecialHours(b, { date: '2026-11-03', closed: true, windows: [] });
    await expectSqlState(
      seedSpecialHours(b, { date: '2026-11-03', closed: true, windows: [] }),
      '23505',
      'branch_special_hours_org_branch_date_key',
    );
  });
});

describe('special hours parent/window consistency (checked at commit)', () => {
  it('closed_special_with_window_rejected_at_commit', async () => {
    const b = await seedBranch();
    // positive control: a closed date without windows commits
    await expect(
      seedSpecialHours(b, { date: '2026-11-02', closed: true, windows: [] }),
    ).resolves.toBeDefined();

    let reachedCommit = false;
    const attempt = owner.begin(async (tx) => {
      const id = randomUUID();
      await tx`insert into app.branch_special_hours (id, organization_id, branch_id, local_date, closed)
               values (${id}, ${b.orgId}, ${b.branchId}, '2026-11-04', true)`;
      await tx`insert into app.branch_special_hour_windows
                 (organization_id, branch_id, special_hours_id, local_start, local_end)
               values (${b.orgId}, ${b.branchId}, ${id}, '10:00', '12:00')`;
      reachedCommit = true;
    });
    await expectRule(attempt, 'WINDOW_INVALID');
    expect(reachedCommit).toBe(true);
  });

  it('open_special_without_windows_rejected_at_commit', async () => {
    const b = await seedBranch();
    // positive control: an open date with a window commits
    await expect(
      seedSpecialHours(b, { date: '2026-11-02', closed: false, windows: [['10:00', '14:00']] }),
    ).resolves.toBeDefined();

    let reachedCommit = false;
    const attempt = owner.begin(async (tx) => {
      await tx`insert into app.branch_special_hours (organization_id, branch_id, local_date, closed)
               values (${b.orgId}, ${b.branchId}, '2026-11-04', false)`;
      reachedCommit = true;
    });
    await expectRule(attempt, 'WINDOW_INVALID');
    expect(reachedCommit).toBe(true);
  });

  it('window_replacement_commits_atomically', async () => {
    const b = await seedBranch();
    const id = await seedSpecialHours(b, { date: '2026-11-03', closed: false, windows: [['10:00', '14:00']] });
    // replace the only window in one transaction: intermediate zero-window state is allowed
    await owner.begin(async (tx) => {
      await tx`delete from app.branch_special_hour_windows where special_hours_id = ${id}`;
      await tx`insert into app.branch_special_hour_windows
                 (organization_id, branch_id, special_hours_id, local_start, local_end)
               values (${b.orgId}, ${b.branchId}, ${id}, '09:00', '11:00')`;
    });
    // turn the date into a closure in one transaction
    await owner.begin(async (tx) => {
      await tx`delete from app.branch_special_hour_windows where special_hours_id = ${id}`;
      await tx`update app.branch_special_hours set closed = true where id = ${id}`;
    });
    const [row] = await owner`select closed from app.branch_special_hours where id = ${id}`;
    expect(row?.['closed']).toBe(true);
    // removing the last window of an open date without closing it is rejected at commit
    const open = await seedSpecialHours(b, { date: '2026-11-05', closed: false, windows: [['10:00', '12:00']] });
    await expectRule(
      owner`delete from app.branch_special_hour_windows where special_hours_id = ${open}`,
      'WINDOW_INVALID',
    );
  });
});

describe('staff and catalog', () => {
  it('notice_range', async () => {
    const b = await seedBranch();
    const mk = async (hours: number) => {
      const staffId = await seedStaff(b.orgId);
      return owner`insert into app.trainer_settings (organization_id, staff_id, min_notice_hours)
                   values (${b.orgId}, ${staffId}, ${hours})`;
    };
    await expectSqlState(mk(5), '23514', 'trainer_settings_min_notice_range');
    await expectSqlState(mk(37), '23514', 'trainer_settings_min_notice_range');
    await expect(mk(6)).resolves.toBeDefined();
    await expect(mk(36)).resolves.toBeDefined();
  });

  it('one_live_role_grant_per_staff_and_role', async () => {
    const b = await seedBranch();
    const { staffId } = await seedProvider(b, 'trainer');
    const grant = () => owner`
      insert into app.staff_role_grants (organization_id, branch_id, staff_id, role, can_read, can_write)
      values (${b.orgId}, ${b.branchId}, ${staffId}, 'trainer', true, false)`;
    await expectSqlState(grant(), '23505', 'staff_role_grants_live_key');
    await owner`update app.staff_role_grants set revoked_at = now()
                where staff_id = ${staffId} and role = 'trainer'`;
    await expect(grant()).resolves.toBeDefined();
  });

  it('write_implies_read', async () => {
    const b = await seedBranch();
    const staffId = await seedStaff(b.orgId);
    await expectSqlState(
      owner`insert into app.staff_role_grants (organization_id, branch_id, staff_id, role, can_read, can_write)
            values (${b.orgId}, ${b.branchId}, ${staffId}, 'manager', false, true)`,
      '23514',
      'staff_role_grants_write_implies_read',
    );
  });

  it('whatsapp_opt_in_requires_number', async () => {
    const b = await seedBranch();
    const { profileId } = await seedProvider(b, 'consultant');
    await expectSqlState(
      owner`update app.provider_profiles set whatsapp_opt_in = true where id = ${profileId}`,
      '23514',
      'provider_profiles_opt_in_needs_number',
    );
    await expect(
      owner`update app.provider_profiles set whatsapp_opt_in = true, whatsapp_phone_e164 = '+972500000009'
            where id = ${profileId}`,
    ).resolves.toBeDefined();
  });

  it('provider_profile_unique_per_staff_and_kind', async () => {
    const b = await seedBranch();
    const { staffId } = await seedProvider(b, 'trainer');
    await expectSqlState(
      owner`insert into app.provider_profiles (organization_id, branch_id, staff_id, provider_kind, enabled, whatsapp_opt_in)
            values (${b.orgId}, ${b.branchId}, ${staffId}, 'trainer', true, false)`,
      '23505',
      'provider_profiles_org_branch_staff_kind_key',
    );
  });

  it('appointment_type_checks', async () => {
    const b = await seedBranch();
    const insert = (color: string, minutes: number) => owner`
      insert into app.appointment_types
        (organization_id, branch_id, kind, name_he, name_en, color, default_duration_minutes, enabled)
      values (${b.orgId}, ${b.branchId}, 'trainer_session', 'א', 'a', ${color}, ${minutes}, true)`;
    await expectSqlState(insert('red', 60), '23514', 'appointment_types_color_check');
    await expectSqlState(insert('#112233', 0), '23514', 'appointment_types_duration_check');
    await expect(insert('#112233', 45)).resolves.toBeDefined();
    await expect(seedType(b, 'consultant_meeting')).resolves.toBeDefined();
  });
});
