import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type postgres from 'postgres';
import { Temporal } from 'temporal-polyfill';
import { periodKindFor, periodSchedule, type PeriodKind } from '../../../../packages/booking-domain/src/periods.js';
import { PILOT_REGULAR_HOURS } from '../../../../packages/booking-domain/test/cases/branch-hours-cases.js';
import { accountEmail } from '../../../../apps/api/src/auth/session-minter.js';
import type { ActingRole } from '../../../../apps/api/src/db/client.js';
import type { StaffRole } from '../../../../packages/booking-domain/src/roles.js';
import { owner } from './db.js';

export type Branch = { orgId: string; branchId: string };

/** A fresh organization with random id. */
export async function seedOrg(): Promise<string> {
  const id = randomUUID();
  await owner`insert into app.organizations (id, name) values (${id}, ${'org-' + id})`;
  return id;
}

/**
 * A fresh organization, branch and branch_pilot_settings row (random UUIDs, synthetic data), with Landmark TLV's
 * default package price list (D294) unless `prices: false`.
 */
export async function seedBranch(opts: { prices?: boolean } = {}): Promise<Branch> {
  const orgId = await seedOrg();
  const branchId = randomUUID();
  await owner.begin(async (tx) => {
    await tx`
      insert into app.branches (id, organization_id, name_he, timezone, whatsapp_phone_e164)
      values (${branchId}, ${orgId}, 'סניף בדיקה', 'Asia/Jerusalem', '+972500000001')`;
    await tx`
      insert into app.branch_pilot_settings (organization_id, branch_id)
      values (${orgId}, ${branchId})`;
    if (opts.prices !== false) {
      await tx`select app.seed_default_prices(${branchId})`;
    }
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

/**
 * Synthetic test phone: +972500, a 5-digit block, then a 4-digit counter (15 digits, the E.164 maximum). Vitest isolates each
 * test file's module state and the local database keeps phones across runs, so a random draw cannot avoid collisions. Each
 * module instead takes one block number from the database sequence public.test_phone_block (created in global-setup) when it
 * loads, and counts within it. Blocks wrap after 100,000 modules; the 10,000th draw in one module throws. The length keeps
 * them apart from the fixed 13-digit test phones such as +972500000001.
 */
const phoneBlock = String(Number((await owner`select nextval('public.test_phone_block') as n`)[0]!['n']) % 100_000).padStart(5, '0');
let phoneCounter = 0;
export function randomPhone(): string {
  if (phoneCounter >= 10_000) throw new Error('randomPhone: this module used all 10,000 numbers of its block');
  return '+972500' + phoneBlock + String(phoneCounter++).padStart(4, '0');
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

/** Inserts only the auth.users row of a phone sign-in (the synthetic email), with no app account: what the API's createUser leaves. */
export async function seedAuthUser(): Promise<string> {
  const id = randomUUID();
  await owner`insert into auth.users (id, email) values (${id}, ${accountEmail(id)})`;
  return id;
}

let clientNumberCounter = 0;

/**
 * The next synthetic client number (D305: 4 or 5 digits), 10000-99999 in turn, so numbers never collide inside one
 * organization (a test file seeds far fewer than 90000 customers per organization).
 */
export function nextClientNumber(): string {
  return String(10000 + (clientNumberCounter++ % 90000));
}

/** A customer, its client number and its member record in the branch (active unless `active: false`). */
export async function seedMember(
  b: Branch,
  /** `displayName: null` seeds a member with no name at all (D466). */
  opts: { active?: boolean; phone?: string; clientNumber?: string; displayName?: string | null } = {},
): Promise<{ customerId: string; memberId: string }> {
  const customerId = randomUUID();
  const memberId = randomUUID();
  const phone = opts.phone ?? randomPhone();
  const displayName = opts.displayName === undefined ? 'member-' + customerId : opts.displayName;
  await owner.begin(async (tx) => {
    await tx`
      insert into app.customers (id, organization_id, display_name)
      values (${customerId}, ${b.orgId}, ${displayName})`;
    await tx`
      insert into app.customer_numbers (organization_id, customer_id, client_number)
      values (${b.orgId}, ${customerId}, ${opts.clientNumber ?? nextClientNumber()})`;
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

/** An active staff member (no linked account) in the organization, with a recorded phone (D167). */
export async function seedStaff(orgId: string, phone: string | null = randomPhone()): Promise<string> {
  const id = randomUUID();
  await owner`
    insert into app.staff_members (id, organization_id, display_name, state, phone_e164)
    values (${id}, ${orgId}, ${'staff-' + id}, 'active', ${phone})`;
  return id;
}

/**
 * A staff row that holds a street and no city, as the rows saved before the four address fields do (D507). The replica
 * role skips the guard trigger, so the address tree rule does not see the write; the table CHECKs still do.
 */
export async function seedLegacyStreet(staffId: string, street: string): Promise<void> {
  await owner.begin(async (tx) => {
    await tx`set local session_replication_role = replica`;
    await tx`update app.staff_members set home_street = ${street} where id = ${staffId}`;
  });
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
  kind: 'trainer_session' | 'couples_session' | 'consultant_meeting',
  minutes = 60,
): Promise<string> {
  const id = randomUUID();
  // the couples type carries its production names and color (plan 15, ruling 11)
  const couples = kind === 'couples_session';
  await owner`
    insert into app.appointment_types
      (id, organization_id, branch_id, kind, name_he, name_en, color, default_duration_minutes, enabled)
    values (${id}, ${b.orgId}, ${b.branchId}, ${kind},
            ${couples ? 'אימון זוגי' : 'סוג בדיקה'}, ${couples ? 'Couples training' : 'Test type'},
            ${couples ? '#00856A' : '#3366CC'}, ${minutes}, true)`;
  return id;
}

/**
 * Inserts an availability period whose lock and reminder instants come from the domain's
 * periodSchedule, so the SQL CHECKs are compared against the TypeScript twin.
 */
export async function seedPeriod(
  b: Branch,
  profileId: string,
  startsOn: string,
  opts: { kind?: PeriodKind; state?: 'draft' | 'published_locked' } = {},
): Promise<string> {
  // D183: the kind follows the provider (trainers weekly, consultants weekly_ahead) unless a test overrides it
  const [pp] = await owner`select provider_kind from app.provider_profiles where id = ${profileId}`;
  const kind = opts.kind ?? periodKindFor(pp?.['provider_kind'] === 'consultant' ? 'consultant' : 'trainer');
  const sched = periodSchedule({
    startsOn: Temporal.PlainDate.from(startsOn),
    kind,
    timeZone: 'Asia/Jerusalem',
  });
  const id = randomUUID();
  const published = opts.state === 'published_locked';
  const eventId = published ? await seedOutboxEvent(b) : null;
  await owner`
    insert into app.availability_periods
      (id, organization_id, branch_id, provider_profile_id, period_kind, starts_on, ends_on,
       locks_at, lock_reminder_at, state, published_at, publication_event_id)
    values (${id}, ${b.orgId}, ${b.branchId}, ${profileId}, ${kind}, ${sched.startsOn.toString()},
            ${sched.endsOn.toString()}, ${sched.locksAt.toString()}, ${sched.lockReminderAt.toString()},
            ${opts.state ?? 'draft'}, ${published ? new Date().toISOString() : null}, ${eventId})`;
  return id;
}

/** Publishes a draft period: state, timestamp and publication event in one update. */
export async function publishPeriod(b: Branch, periodId: string): Promise<void> {
  const eventId = await seedOutboxEvent(b);
  await owner`
    update app.availability_periods
    set state = 'published_locked', published_at = now(), publication_event_id = ${eventId}
    where id = ${periodId}`;
}

/** Another provider profile for an existing staff member (for example in a second branch). */
export async function seedProviderProfile(
  b: Branch,
  staffId: string,
  kind: 'trainer' | 'consultant',
): Promise<string> {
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
  return profileId;
}

/** A staff member with a live receptionist grant in the branch (D396: the only people who give tours). */
export async function seedReceptionist(b: Branch): Promise<string> {
  const staffId = await seedStaff(b.orgId);
  await owner`
    insert into app.staff_role_grants (organization_id, branch_id, staff_id, role, can_read, can_write)
    values (${b.orgId}, ${b.branchId}, ${staffId}, 'receptionist', true, true)`;
  return staffId;
}

/** A receptionist who is also a consultant (grant and provider profile) in the branch: one person, two kinds of time. */
export async function seedReceptionistConsultant(
  b: Branch,
): Promise<{ staffId: string; profileId: string }> {
  const p = await seedProvider(b, 'consultant');
  await owner`
    insert into app.staff_role_grants (organization_id, branch_id, staff_id, role, can_read, can_write)
    values (${b.orgId}, ${b.branchId}, ${p.staffId}, 'receptionist', true, true)`;
  return p;
}

/** A staff member with a live manager grant in the branch. */
export async function seedManager(b: Branch): Promise<string> {
  const staffId = await seedStaff(b.orgId);
  await owner`
    insert into app.staff_role_grants (organization_id, branch_id, staff_id, role, can_read, can_write)
    values (${b.orgId}, ${b.branchId}, ${staffId}, 'manager', true, true)`;
  return staffId;
}

/**
 * A consultant-entered package plus its opening ledger entry, in one transaction (the deferred
 * reconciliation is checked at COMMIT). Returns the package id.
 */
export async function seedPackage(
  b: Branch,
  memberId: string,
  opts: { count: number; expiresOn?: string; purchasedAt?: string; kind?: 'personal' | 'counselling' },
): Promise<string> {
  const id = randomUUID();
  const staffId = await seedStaff(b.orgId);
  const operationId = await seedOperation(b);
  await owner.begin(async (tx) => {
    await tx`
      insert into app.workout_packages
        (id, organization_id, branch_id, member_id, count, used, expires_on, purchased_at,
         source, entered_by_staff_id, kind)
      values (${id}, ${b.orgId}, ${b.branchId}, ${memberId}, ${opts.count}, 0,
              ${opts.expiresOn ?? null}, ${opts.purchasedAt ?? null}, 'consultant_entry', ${staffId},
              ${opts.kind ?? 'personal'})`;
    await tx`
      insert into app.credit_ledger
        (organization_id, branch_id, member_id, package_id, entry_kind, delta, reason,
         actor_staff_id, actor_role, operation_id)
      values (${b.orgId}, ${b.branchId}, ${memberId}, ${id}, 'opening', ${opts.count},
              'opening balance', ${staffId}, 'consultant', ${operationId})`;
  });
  return id;
}

/** A current (open-ended) consultant assignment (plan 21) that started `startedSecondsAgo` seconds ago. */
export async function assignConsultant(
  b: Branch,
  memberId: string,
  consultantStaffId: string,
  startedSecondsAgo = 172_800,
): Promise<void> {
  await owner`
    insert into app.consultant_assignments
      (organization_id, branch_id, member_id, consultant_staff_id, valid_from, valid_until, reason, actor_role)
    values (${b.orgId}, ${b.branchId}, ${memberId}, ${consultantStaffId},
            now() - make_interval(secs => ${startedSecondsAgo}), null, 'test assignment', 'manager')`;
}

/** A current (open-ended) trainer assignment that started `startedSecondsAgo` seconds ago. */
export async function assignTrainer(
  b: Branch,
  memberId: string,
  trainerStaffId: string,
  startedSecondsAgo = 172_800,
): Promise<void> {
  await owner`
    insert into app.trainer_assignments
      (organization_id, branch_id, member_id, trainer_staff_id, valid_from, valid_until, reason, actor_role)
    values (${b.orgId}, ${b.branchId}, ${memberId}, ${trainerStaffId},
            now() - make_interval(secs => ${startedSecondsAgo}), null, 'test assignment', 'manager')`;
}

/**
 * Links two members as a couple in one transaction (the deferred link check runs at COMMIT, so both must already
 * share a current trainer). member_a is the smaller id, as the table requires.
 */
export async function linkCouple(
  b: Branch,
  first: string,
  second: string,
  linkedByStaffId?: string,
): Promise<{ coupleId: string; memberA: string; memberB: string }> {
  const [memberA, memberB] = first < second ? [first, second] : [second, first];
  const coupleId = randomUUID();
  const staffId = linkedByStaffId ?? (await seedStaff(b.orgId));
  await owner.begin(async (tx) => {
    await tx`
      insert into app.couples (id, organization_id, branch_id, member_a, member_b, linked_by_staff_id)
      values (${coupleId}, ${b.orgId}, ${b.branchId}, ${memberA}, ${memberB}, ${staffId})`;
    await tx`
      update app.member_records set couple_id = ${coupleId}
      where organization_id = ${b.orgId} and branch_id = ${b.branchId} and id in (${memberA}, ${memberB})`;
  });
  return { coupleId, memberA, memberB };
}

/**
 * A couples purchase: one package row per partner (same count, price and expiry) plus the opening ledger entries,
 * in one transaction. Returns the package ids by member.
 */
export async function seedCouplesPackage(
  b: Branch,
  memberA: string,
  memberB: string,
  opts: { count: number; expiresOn?: string },
): Promise<Record<string, string>> {
  const purchaseId = randomUUID();
  const staffId = await seedStaff(b.orgId);
  const operationId = await seedOperation(b);
  const ids: Record<string, string> = {};
  await owner.begin(async (tx) => {
    for (const memberId of [memberA, memberB]) {
      const id = randomUUID();
      ids[memberId] = id;
      await tx`
        insert into app.workout_packages
          (id, organization_id, branch_id, member_id, count, used, expires_on, source, entered_by_staff_id,
           kind, couple_purchase_id)
        values (${id}, ${b.orgId}, ${b.branchId}, ${memberId}, ${opts.count}, 0, ${opts.expiresOn ?? null},
                'consultant_entry', ${staffId}, 'couples', ${purchaseId})`;
      await tx`
        insert into app.credit_ledger
          (organization_id, branch_id, member_id, package_id, entry_kind, delta, reason,
           actor_staff_id, actor_role, operation_id)
        values (${b.orgId}, ${b.branchId}, ${memberId}, ${id}, 'opening', ${opts.count},
                'opening balance', ${staffId}, 'consultant', ${operationId})`;
    }
  });
  return ids;
}

export type MeetingArgs = {
  memberId: string;
  staffId: string;
  profileId: string;
  typeId: string;
  periodId: string;
  /** ISO instant with explicit offset, for example 2027-01-03T10:00:00+02:00. */
  startsAt: string;
  minutes: number;
  accountId: string;
  /** Published window the booking is bound to (null for a staff draft booking). */
  windowId?: string;
};
export type BookingArgs = MeetingArgs & { packageId: string };

/**
 * The actor columns a fixture row carries: the given values, except inside an API transaction (an actor context
 * is set), where app_api rows must carry the verified actor (booking_rls actor pins), so the context wins.
 */
export async function actorColumns(
  sql: postgres.Sql | postgres.TransactionSql,
  given: { account: string; staff: string | null; role: string },
): Promise<{ account: string; staff: string | null; role: string }> {
  const [ctx] = await sql`
    select app.ctx_role() as role, app.ctx_account()::text as account, app.actor_staff_id()::text as staff`;
  if (!ctx || ctx['role'] === null) return given;
  return { account: ctx['account'] as string, staff: ctx['staff'] as string | null, role: ctx['role'] as string };
}

/** Inserts one confirmed draft-booking appointment row (no funding). The type supplies kind and snapshots. */
export async function insertAppointment(
  sql: postgres.Sql | postgres.TransactionSql,
  b: Branch,
  a: MeetingArgs & { role: 'trainer' | 'consultant' },
): Promise<string> {
  const id = randomUUID();
  const creator = await actorColumns(sql, { account: a.accountId, staff: a.staffId, role: a.role });
  // plan 21: a consultant meeting seeded outside an API context is a legacy row (no funding, as the owner); inside an
  // API context the column is false and the test funds the meeting or expects the refusal.
  const [ctx] = await sql`select app.ctx_role() as role`;
  const legacy = !ctx || ctx['role'] === null;
  await sql`
    insert into app.appointments
      (id, organization_id, branch_id, member_id, provider_staff_id, provider_profile_id,
       appointment_type_id, kind, starts_at, ends_at, availability_period_id, availability_window_id,
       type_name_he_snapshot, type_name_en_snapshot, color_snapshot, duration_minutes,
       created_by_account_id, created_by_staff_id, created_by_role, unfunded_legacy)
    select ${id}, ${b.orgId}, ${b.branchId}, ${a.memberId}, ${a.staffId}, ${a.profileId},
           t.id, t.kind, ${a.startsAt}::timestamptz,
           ${a.startsAt}::timestamptz + ${a.minutes}::int * interval '1 minute',
           ${a.periodId}, ${a.windowId ?? null}, t.name_he, t.name_en, t.color, ${a.minutes}::int,
           ${creator.account}, ${creator.staff}, ${creator.role},
           (t.kind = 'consultant_meeting' and ${legacy})
    from app.appointment_types t
    where t.organization_id = ${b.orgId} and t.branch_id = ${b.branchId} and t.id = ${a.typeId}`;
  return id;
}

/**
 * In one transaction: inserts the appointment, increments the package with the guarded
 * `used < count` update (throws NO_CREDIT when it matches no row), and inserts the consume ledger row.
 */
export async function bookTrainerSession(
  sql: postgres.Sql,
  b: Branch,
  a: BookingArgs,
): Promise<string> {
  const operationId = await seedOperation(b);
  return (await sql.begin(async (tx) => {
    const id = await insertAppointment(tx, b, { ...a, role: 'trainer' });
    const actor = await actorColumns(tx, { account: a.accountId, staff: a.staffId, role: 'trainer' });
    const bumped = await tx`
      update app.workout_packages set used = used + 1
      where id = ${a.packageId} and used < count returning id`;
    if (bumped.length === 0) throw new Error('NO_CREDIT');
    await tx`
      insert into app.credit_ledger
        (organization_id, branch_id, member_id, package_id, appointment_id, entry_kind, delta,
         reason, actor_user_id, actor_staff_id, actor_role, operation_id)
      values (${b.orgId}, ${b.branchId}, ${a.memberId}, ${a.packageId}, ${id}, 'consume', -1,
              'booking', ${actor.account}, ${actor.staff}, ${actor.role}, ${operationId})`;
    return id;
  })) as string;
}

/**
 * Funds an appointment by a manager override (plan 21: a consultant meeting that is not legacy needs one debit): the
 * override and its override_consume entry, in the caller's transaction. `manager` is the acting manager's actor.
 */
export async function fundByOverride(
  sql: postgres.Sql | postgres.TransactionSql,
  b: Branch,
  memberId: string,
  appointmentId: string,
  manager: Actor,
): Promise<void> {
  const operationId = await seedOperation(b);
  const overrideId = randomUUID();
  await sql`
    insert into app.credit_overrides (id, organization_id, branch_id, member_id, appointment_id, manager_staff_id, reason)
    values (${overrideId}, ${b.orgId}, ${b.branchId}, ${memberId}, ${appointmentId}, ${manager.staffId!}, 'test override')`;
  await sql`
    insert into app.credit_ledger
      (organization_id, branch_id, member_id, override_id, appointment_id, entry_kind, delta, reason,
       actor_user_id, actor_staff_id, actor_role, operation_id)
    values (${b.orgId}, ${b.branchId}, ${memberId}, ${overrideId}, ${appointmentId}, 'override_consume', -1,
            'override', ${manager.accountId}, ${manager.staffId!}, 'manager', ${operationId})`;
}

/** A consultant meeting: one transaction, no funding. */
export async function bookConsultantMeeting(
  sql: postgres.Sql,
  b: Branch,
  a: MeetingArgs,
): Promise<string> {
  return (await sql.begin((tx) => insertAppointment(tx, b, { ...a, role: 'consultant' }))) as string;
}

/** A pending outbox event in the branch (a period publication event, a reminder source and so on). */
export async function seedOutboxEvent(b: Branch): Promise<string> {
  const id = randomUUID();
  await owner`
    insert into app.outbox_events
      (id, organization_id, branch_id, aggregate_kind, aggregate_id, aggregate_version, event_kind,
       payload_version, payload, dedup_key, occurred_at, available_at)
    values (${id}, ${b.orgId}, ${b.branchId}, 'test_aggregate', ${randomUUID()}, 1, 'test_event',
            1, '{}'::jsonb, ${'dedup-' + id}, now(), now())`;
  return id;
}

/** A succeeded idempotency record in the branch; ledger and event rows reference it as operation_id. */
export async function seedOperation(b: Branch): Promise<string> {
  const id = randomUUID();
  await owner`
    insert into app.api_operations
      (id, organization_id, branch_id, request_principal_id, operation_kind, idempotency_key,
       request_hash, state, http_status, replay_until, finished_at)
    values (${id}, ${b.orgId}, ${b.branchId}, ${randomUUID()}, 'test_command', ${'key-' + id},
            ${randomBytes(32)}, 'succeeded', 200, now() + interval '1 day', now())`;
  return id;
}

/** An uploaded import batch (random checksum, no rows yet). */
export async function seedImportBatch(b: Branch): Promise<string> {
  const id = randomUUID();
  await owner`
    insert into app.import_batches
      (id, organization_id, branch_id, source_system, source_checksum, source_cutover_at,
       template_version, trainer_mappings, state, row_count, valid_count, error_count, actor_role,
       actor_operator_id)
    values (${id}, ${b.orgId}, ${b.branchId}, 'test-sheet', ${randomBytes(32)}, now(),
            1, '{}'::jsonb, 'uploaded', 0, 0, 0, 'operator', ${randomUUID()})`;
  return id;
}

/** A pending import row of a batch (all values synthetic). */
export async function seedImportRow(
  b: Branch,
  batchId: string,
  rowNumber = 1,
): Promise<string> {
  const id = randomUUID();
  await owner`
    insert into app.import_rows
      (id, organization_id, branch_id, batch_id, row_number, external_member_key, display_name,
       phone_e164, remaining_workouts, active, state)
    values (${id}, ${b.orgId}, ${b.branchId}, ${batchId}, ${rowNumber}, ${'ext-' + id},
            ${'row-' + id}, ${randomPhone()}, 0, true, 'pending')`;
  return id;
}

// Actors (plan 2): a verified account, its Supabase Auth session and the staff or member record behind it.

/** The roles an actor can act as. `operator` is test-only: the API never uses it. */
export type TestRole = ActingRole | StaffRole | 'operator';

export type Actor = {
  accountId: string;
  sessionId: string;
  role: TestRole;
  staffId?: string;
  memberId?: string;
  operatorId?: string;
};

/** Inserts an auth.sessions row for an existing auth user and returns its id. */
export async function seedAuthSession(userId: string): Promise<string> {
  const id = randomUUID();
  // auth.sessions.created_at has no default and GoTrue always sets it; the API fences on it.
  await owner`insert into auth.sessions (id, user_id, created_at) values (${id}, ${userId}, now())`;
  return id;
}

/**
 * A Supabase Auth session plus a valid session_access row with the same id, at the account's
 * current security epoch and phone proof revision.
 */
export async function seedSession(accountId: string): Promise<string> {
  const id = await seedAuthSession(accountId);
  await owner`
    insert into app.session_access
      (id, account_id, security_epoch, signed_in_at, phone_proof_revision, state, expires_at)
    select ${id}, a.id, a.security_epoch, now(), a.phone_proof_revision, 'valid',
           now() + interval '1 day'
    from app.app_accounts a where a.id = ${accountId}`;
  return id;
}

/**
 * An account that is an active staff member of the organization with a live grant for `role`
 * in the branch, and a valid session.
 * D167: the account's verified phone and the staff member's recorded phone are the same random phone unless
 * `phone` (the account's, null for none) or `staffPhone` (the recorded one, null for none) say otherwise.
 */
export async function seedStaffActor(
  b: Branch,
  role: StaffRole,
  /** `displayName: null` seeds a staff member with no name at all. */
  opts: { write?: boolean; phone?: string | null; staffPhone?: string | null; displayName?: string | null } = {},
): Promise<Actor & { phone: string | null }> {
  const accountId = await seedAccount();
  const staffId = randomUUID();
  const displayName = opts.displayName === undefined ? 'staff-' + staffId : opts.displayName;
  const phone = opts.phone === undefined ? randomPhone() : opts.phone;
  const staffPhone = opts.staffPhone === undefined ? phone : opts.staffPhone;
  await owner.begin(async (tx) => {
    if (phone !== null) {
      await tx`
        update app.app_accounts
        set verified_phone_e164 = ${phone}, phone_verified_at = now(), phone_proof_revision = 1
        where id = ${accountId}`;
    }
    await tx`
      insert into app.staff_members (id, organization_id, account_id, display_name, state, phone_e164)
      values (${staffId}, ${b.orgId}, ${accountId}, ${displayName}, 'active', ${staffPhone})`;
    await tx`
      insert into app.staff_role_grants
        (organization_id, branch_id, staff_id, role, can_read, can_write)
      values (${b.orgId}, ${b.branchId}, ${staffId}, ${role}, true, ${opts.write ?? false})`;
  });
  const sessionId = await seedSession(accountId);
  return { accountId, sessionId, role, staffId, phone };
}

/**
 * An account bound to a member of the branch: member, registered phone, live binding (the account
 * carries the verified phone and proof revision) and a valid session.
 */
export async function seedMemberActor(
  b: Branch,
  opts: { displayName?: string | null } = {},
): Promise<Actor & { memberId: string }> {
  const accountId = await seedAccount();
  const phone = randomPhone();
  const { memberId } = await seedMember(b, { phone, ...(opts.displayName === undefined ? {} : { displayName: opts.displayName }) });
  await registerPhone(b, memberId);
  await owner.begin(async (tx) => {
    await tx`
      update app.app_accounts
      set verified_phone_e164 = ${phone}, phone_verified_at = now(), phone_proof_revision = 1
      where id = ${accountId}`;
    await tx`
      insert into app.member_auth_bindings
        (organization_id, branch_id, member_id, account_id, verified_phone_e164,
         phone_proof_revision, registry_revision, bound_at)
      values (${b.orgId}, ${b.branchId}, ${memberId}, ${accountId}, ${phone}, 1, 1, now())`;
  });
  const sessionId = await seedSession(accountId);
  return { accountId, sessionId, role: 'member', memberId };
}

/** A manager with a write grant and a valid session. */
export function managerActor(b: Branch): Promise<Actor> {
  return seedStaffActor(b, 'manager', { write: true });
}

/** The import operator: no account or session, only an operator id (connects as app_operator). */
export function operatorActor(): Actor {
  return { accountId: '', sessionId: '', role: 'operator', operatorId: randomUUID() };
}

/**
 * An account whose phone is verified (proof revision 1) and a valid session at that revision, with no
 * binding yet: the state in which the admission check runs.
 */
export async function seedVerifiedActor(phone: string = randomPhone()): Promise<Actor & { phone: string }> {
  const accountId = await seedAccount();
  await owner`
    update app.app_accounts
    set verified_phone_e164 = ${phone}, phone_verified_at = now(), phone_proof_revision = 1
    where id = ${accountId}`;
  const sessionId = await seedSession(accountId);
  return { accountId, sessionId, role: 'account', phone };
}

export type MediaPurposeName =
  | 'staff_photo'
  | 'staff_background'
  | 'certificate_file'
  | 'certificate_preview'
  | 'branch_background'
  | 'branch_gallery'
  | 'staff_photo_small'
  | 'staff_background_small'
  | 'branch_background_small'
  | 'branch_gallery_small'
  | 'member_photo'
  | 'member_photo_small';

/**
 * A media_objects row (plan 16). `state` defaults to `attached` (with a byte size); `pending` leaves it unset.
 * `uploadedBy` is the uploading account (a fresh one when omitted). Inserted as the owner.
 */
export async function seedMedia(
  b: Branch,
  purpose: MediaPurposeName,
  opts: {
    state?: 'pending' | 'attached' | 'retired';
    uploadedBy?: string;
    contentType?: 'image/jpeg' | 'image/png' | 'application/pdf';
    bytes?: number;
    /** A Postgres interval (for example '9 days'): how long ago a retired row was retired. Default: just now. */
    retiredAgo?: string;
    /**
     * D429: also insert this row's small version (purpose `<purpose>_small`, JPEG, same branch and uploader) first and
     * link the row to it. The small row's state defaults to the main row's state, and `retiredAgo` applies to it too.
     */
    small?: { state?: 'pending' | 'attached' | 'retired' };
  } = {},
): Promise<{ id: string; objectPath: string; accountId: string; smallId?: string; smallObjectPath?: string }> {
  const id = randomUUID();
  const state = opts.state ?? 'attached';
  const accountId = opts.uploadedBy ?? (await seedAccount());
  let small: { id: string; objectPath: string } | undefined;
  if (opts.small) {
    small = await seedMedia(b, `${purpose}_small` as MediaPurposeName, {
      state: opts.small.state ?? state,
      uploadedBy: accountId,
      contentType: 'image/jpeg',
      bytes: 100,
      ...(opts.retiredAgo !== undefined ? { retiredAgo: opts.retiredAgo } : {}),
    });
  }
  const objectPath = `${b.orgId}/${b.branchId}/${purpose}/${id}`;
  const bytes = opts.bytes ?? 1000;
  const contentType = opts.contentType ?? (purpose === 'certificate_file' ? 'application/pdf' : 'image/png');
  await owner`
    insert into app.media_objects
      (id, organization_id, branch_id, purpose, content_type, declared_byte_size, byte_size, object_path, state,
       uploaded_by_account_id, attached_at, retired_at)
    values (${id}, ${b.orgId}, ${b.branchId}, ${purpose}, ${contentType}, ${bytes},
            ${state === 'pending' ? null : bytes}, ${objectPath}, ${state}, ${accountId},
            ${state === 'pending' ? null : new Date()}, ${state === 'retired' ? new Date() : null})`;
  if (small) {
    await owner`update app.media_objects set small_media_id = ${small.id} where id = ${id}`;
  }
  if (state === 'retired' && opts.retiredAgo) {
    await owner`update app.media_objects set retired_at = now() - ${opts.retiredAgo}::interval where id = ${id}`;
  }
  return {
    id,
    objectPath,
    accountId,
    ...(small ? { smallId: small.id, smallObjectPath: small.objectPath } : {}),
  };
}

/**
 * A staff photo on the staff member's card in `b` (D505): an attached `staff_photo` media row and the `staff_cards` row
 * holding it, or the photo set on the card that exists. `hidden` also hides the photo (as the staff member, for the pair
 * check). Inserted as the owner, so no guard or policy applies.
 */
export async function seedStaffCardPhoto(
  b: Branch,
  staffId: string,
  opts: { hidden?: boolean } = {},
): Promise<{ cardId: string; mediaId: string }> {
  const media = await seedMedia(b, 'staff_photo');
  const hiddenAt = opts.hidden ? new Date() : null;
  const hiddenBy = opts.hidden ? staffId : null;
  const [existing] = await owner`
    select id from app.staff_cards where organization_id = ${b.orgId} and branch_id = ${b.branchId} and staff_id = ${staffId}`;
  if (existing) {
    await owner`
      update app.staff_cards
         set photo_media_id = ${media.id}, photo_hidden_at = ${hiddenAt}, photo_hidden_by_staff_id = ${hiddenBy}
       where id = ${existing['id'] as string}`;
    return { cardId: existing['id'] as string, mediaId: media.id };
  }
  const cardId = randomUUID();
  await owner`
    insert into app.staff_cards
      (id, organization_id, branch_id, staff_id, photo_media_id, photo_hidden_at, photo_hidden_by_staff_id)
    values (${cardId}, ${b.orgId}, ${b.branchId}, ${staffId}, ${media.id}, ${hiddenAt}, ${hiddenBy})`;
  return { cardId, mediaId: media.id };
}

/** A branch_profiles row with both addresses, no coordinates and no media (inserted as the owner). */
export async function seedBranchProfile(b: Branch): Promise<string> {
  const id = randomUUID();
  await owner`
    insert into app.branch_profiles (id, organization_id, branch_id, address_he, address_en)
    values (${id}, ${b.orgId}, ${b.branchId}, 'רחוב הבדיקה 1, תל אביב', '1 Test Street, Tel Aviv')`;
  return id;
}

/** A desk reference as the staff member types it, and the 32-byte digest the database keeps for it (the API keeps an HMAC; any stable function does here). */
export function deskReference(): { reference: string; digest: Buffer } {
  const reference = randomBytes(3).toString('hex').toUpperCase();
  return { reference, digest: deskDigest(reference) };
}

export function deskDigest(reference: string): Buffer {
  return createHash('sha256').update('desk-reference:').update(reference.toUpperCase()).digest();
}
