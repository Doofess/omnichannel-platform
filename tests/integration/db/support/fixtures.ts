import { randomUUID } from 'node:crypto';
import { Temporal } from 'temporal-polyfill';
import { periodSchedule } from '../../../../packages/booking-domain/src/periods.js';
import { PILOT_REGULAR_HOURS } from '../../../../packages/booking-domain/test/cases/branch-hours-cases.js';
import { owner } from './db.js';

export type Branch = { orgId: string; branchId: string };

/** A fresh organization with random id. */
export async function seedOrg(): Promise<string> {
  const id = randomUUID();
  await owner`insert into app.organizations (id, name) values (${id}, ${'org-' + id})`;
  return id;
}

/** A fresh organization, branch and branch_pilot_settings row (random UUIDs, synthetic data). */
export async function seedBranch(): Promise<Branch> {
  const orgId = await seedOrg();
  const branchId = randomUUID();
  await owner.begin(async (tx) => {
    await tx`
      insert into app.branches (id, organization_id, name_he, timezone, whatsapp_phone_e164)
      values (${branchId}, ${orgId}, 'סניף בדיקה', 'Asia/Jerusalem', '+972500000001')`;
    await tx`
      insert into app.branch_pilot_settings (organization_id, branch_id)
      values (${orgId}, ${branchId})`;
  });
  return { orgId, branchId };
}

/** A second (or further) branch inside an existing organization. */
export async function seedBranchIn(orgId: string): Promise<Branch> {
  const branchId = randomUUID();
  await owner.begin(async (tx) => {
    await tx`
      insert into app.branches (id, organization_id, name_he, timezone, whatsapp_phone_e164)
      values (${branchId}, ${orgId}, 'סניף בדיקה שני', 'Asia/Jerusalem', '+972500000002')`;
    await tx`
      insert into app.branch_pilot_settings (organization_id, branch_id)
      values (${orgId}, ${branchId})`;
  });
  return { orgId, branchId };
}

/** Synthetic test phone: +97250000 followed by four random digits. */
export function randomPhone(): string {
  return '+97250000' + String(Math.floor(Math.random() * 10000)).padStart(4, '0');
}

/** Inserts an auth.users row (synthetic email) and the matching app.app_accounts row. */
export async function seedAccount(): Promise<string> {
  const id = randomUUID();
  await owner.begin(async (tx) => {
    await tx`insert into auth.users (id, email) values (${id}, ${'test+' + id + '@example.invalid'})`;
    await tx`insert into app.app_accounts (id) values (${id})`;
  });
  return id;
}

/** A customer plus its member record in the branch (active unless `active: false`). */
export async function seedMember(
  b: Branch,
  opts: { active?: boolean; phone?: string } = {},
): Promise<{ customerId: string; memberId: string }> {
  const customerId = randomUUID();
  const memberId = randomUUID();
  const phone = opts.phone ?? randomPhone();
  await owner.begin(async (tx) => {
    await tx`
      insert into app.customers (id, organization_id, display_name)
      values (${customerId}, ${b.orgId}, ${'member-' + customerId})`;
    await tx`
      insert into app.member_records
        (id, organization_id, branch_id, customer_id, phone_e164, active, workout_history_state)
      values (${memberId}, ${b.orgId}, ${b.branchId}, ${customerId}, ${phone},
              ${opts.active ?? true}, 'none')`;
  });
  return { customerId, memberId };
}


/**
 * Registers a phone for a member in the phone registry (one transaction, so the deferred
 * composite FK is checked at COMMIT). The phone defaults to the member's phone.
 */
export async function registerPhone(b: Branch, memberId: string, phone?: string): Promise<string> {
  const id = randomUUID();
  const staffId = await seedStaff(b.orgId);
  await owner.begin(async (tx) => {
    const [m] = await tx`select phone_e164 from app.member_records where id = ${memberId}`;
    await tx`
      insert into app.phone_registry
        (id, organization_id, branch_id, member_id, phone_e164, registered_by_staff_id)
      values (${id}, ${b.orgId}, ${b.branchId}, ${memberId},
              ${phone ?? (m?.['phone_e164'] as string)}, ${staffId})`;
  });
  return id;
}

/** An active staff member (no linked account) in the organization. */
export async function seedStaff(orgId: string): Promise<string> {
  const id = randomUUID();
  await owner`
    insert into app.staff_members (id, organization_id, display_name, state)
    values (${id}, ${orgId}, ${'staff-' + id}, 'active')`;
  return id;
}

/** Inserts the D150 regular hours (Sun-Thu 06-23, Fri 07-17, Sat 08-13 and 17-22). */
export async function seedRegularHours(b: Branch): Promise<void> {
  await owner.begin(async (tx) => {
    for (const row of PILOT_REGULAR_HOURS) {
      await tx`
        insert into app.branch_opening_hours (organization_id, branch_id, weekday, local_start, local_end)
        values (${b.orgId}, ${b.branchId}, ${row.weekday}, ${row.start.toString()}, ${row.end.toString()})`;
    }
  });
}

/** Inserts one special-hours date and its windows in a single transaction. */
export async function seedSpecialHours(
  b: Branch,
  special: { date: string; closed: boolean; windows: readonly (readonly [string, string])[] },
): Promise<string> {
  const id = randomUUID();
  await owner.begin(async (tx) => {
    await tx`
      insert into app.branch_special_hours (id, organization_id, branch_id, local_date, closed)
      values (${id}, ${b.orgId}, ${b.branchId}, ${special.date}, ${special.closed})`;
    for (const [start, end] of special.windows) {
      await tx`
        insert into app.branch_special_hour_windows
          (organization_id, branch_id, special_hours_id, local_start, local_end)
        values (${b.orgId}, ${b.branchId}, ${id}, ${start}, ${end})`;
    }
  });
  return id;
}

/** Staff member, active role grant and provider profile for one provider kind. */
export async function seedProvider(
  b: Branch,
  kind: 'trainer' | 'consultant',
): Promise<{ staffId: string; profileId: string }> {
  const staffId = await seedStaff(b.orgId);
  const profileId = randomUUID();
  await owner.begin(async (tx) => {
    await tx`
      insert into app.staff_role_grants
        (organization_id, branch_id, staff_id, role, can_read, can_write)
      values (${b.orgId}, ${b.branchId}, ${staffId}, ${kind}, true, true)`;
    await tx`
      insert into app.provider_profiles
        (id, organization_id, branch_id, staff_id, provider_kind, enabled, whatsapp_opt_in)
      values (${profileId}, ${b.orgId}, ${b.branchId}, ${staffId}, ${kind}, true, false)`;
  });
  return { staffId, profileId };
}

/** An enabled appointment type of the given kind. */
export async function seedType(
  b: Branch,
  kind: 'trainer_session' | 'consultant_meeting',
  minutes = 60,
): Promise<string> {
  const id = randomUUID();
  await owner`
    insert into app.appointment_types
      (id, organization_id, branch_id, kind, name_he, name_en, color, default_duration_minutes, enabled)
    values (${id}, ${b.orgId}, ${b.branchId}, ${kind}, 'סוג בדיקה', 'Test type', '#3366CC', ${minutes}, true)`;
  return id;
}

/** Sets the consultant anchor Sunday on the branch settings (two-weekly period alignment). */
export async function setAnchor(b: Branch, anchorSunday: string | null): Promise<void> {
  await owner`
    update app.branch_pilot_settings set consultant_anchor_sunday = ${anchorSunday}
    where organization_id = ${b.orgId} and branch_id = ${b.branchId}`;
}

/**
 * Inserts an availability period whose lock and reminder instants come from the domain's
 * periodSchedule, so the SQL CHECKs are compared against the TypeScript twin. A two-weekly
 * period reads the branch anchor Sunday (see setAnchor).
 */
export async function seedPeriod(
  b: Branch,
  profileId: string,
  startsOn: string,
  opts: { kind?: 'weekly' | 'two_weekly'; state?: 'draft' | 'published_locked' } = {},
): Promise<string> {
  const kind = opts.kind ?? 'weekly';
  const [s] = await owner`
    select consultant_anchor_sunday::text as anchor from app.branch_pilot_settings
    where organization_id = ${b.orgId} and branch_id = ${b.branchId}`;
  const anchor = s?.['anchor'] as string | null | undefined;
  const sched = periodSchedule({
    startsOn: Temporal.PlainDate.from(startsOn),
    kind,
    anchorSunday: anchor ? Temporal.PlainDate.from(anchor) : null,
    timeZone: 'Asia/Jerusalem',
  });
  const id = randomUUID();
  const published = opts.state === 'published_locked';
  await owner`
    insert into app.availability_periods
      (id, organization_id, branch_id, provider_profile_id, period_kind, starts_on, ends_on,
       locks_at, lock_reminder_at, state, published_at, publication_event_id)
    values (${id}, ${b.orgId}, ${b.branchId}, ${profileId}, ${kind}, ${sched.startsOn.toString()},
            ${sched.endsOn.toString()}, ${sched.locksAt.toString()}, ${sched.lockReminderAt.toString()},
            ${opts.state ?? 'draft'}, ${published ? new Date().toISOString() : null},
            ${published ? randomUUID() : null})`;
  return id;
}
