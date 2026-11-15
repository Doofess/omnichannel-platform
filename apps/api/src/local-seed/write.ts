import { randomBytes, randomUUID } from 'node:crypto';
import {
  effectiveDraftWindows,
  packageKindFor,
  periodKindFor,
  periodSchedule,
  PROVIDER_KIND,
  ROLE,
  selectFundingPackage,
  type FundingPackage,
  type OffsetWindow,
  type RegularHoursRow,
  type SpecialDate,
  type Window,
} from '@omni/booking-domain';
import type postgres from 'postgres';
import { Temporal } from 'temporal-polyfill';
import { accountEmail } from '../auth/session-minter.js';
import { dbWorkerClock, type WorkerDb } from '../worker/db.js';
import { publishDuePeriods } from '../worker/periods.js';
import { seedId } from './ids.js';
import type { Roster, SeedStaff } from './roster.js';
import { seedWeeks, type PlannedAppointment, type PlannedTour } from './schedule.js';

const TIME_ZONE = 'Asia/Jerusalem';

export type SeedTarget = { orgId: string; branchId: string };
export type SeedReport = { created: Record<string, number>; skipped: Record<string, number>; newMemberIds: string[] };

type Tx = postgres.TransactionSql;

export const SEED_ACCOUNT_KEY = 'account:seed';

/**
 * The id of a seeded row in one branch. The branch id is part of the hash so two branches (tests make a fresh one per
 * run) never share row ids; for a given branch it is as stable as `seedId`. The seed account is global and uses `seedId`.
 */
export function scopedId(target: SeedTarget, key: string): string {
  return seedId(`${target.branchId}|${key}`);
}

export function emptyReport(): SeedReport {
  return { created: {}, skipped: {}, newMemberIds: [] };
}

function bump(counts: Record<string, number>, key: string, n = 1): void {
  counts[key] = (counts[key] ?? 0) + n;
}

/** Lets one phase count a row under a name even when nothing was inserted, so a second run reports explicit zeros. */
function touch(report: SeedReport, key: string): void {
  report.created[key] ??= 0;
}

/** A trainer's seeded booking notice: 12 h for the sign-in trainer, else 6, 12 or 24 h by a hash of the key. */
function minNoticeHours(s: SeedStaff): 6 | 12 | 24 {
  if (s.signIn) return 12;
  let h = 0;
  for (let i = 0; i < s.key.length; i++) h = (Math.imul(h, 31) + s.key.charCodeAt(i)) >>> 0;
  return ([6, 12, 24] as const)[h % 3]!;
}

const TYPES = [
  { kind: 'trainer_session', he: 'אימון אישי', en: 'Personal training', color: '#2563EB' },
  { kind: 'consultant_meeting', he: 'ייעוץ כושר', en: 'Fitness counselling', color: '#B45309' },
  { kind: 'couples_session', he: 'אימון זוגי', en: 'Couples training', color: '#00856A' },
] as const;

/**
 * One api_operations row for the ledger and event rows of a run, created on first use so a run that writes nothing
 * leaves nothing behind.
 */
export function operationLoader(owner: postgres.Sql | Tx, target: SeedTarget, principal: string) {
  let id: string | null = null;
  return async (): Promise<string> => {
    if (id !== null) return id;
    id = randomUUID();
    await owner`
      insert into app.api_operations
        (id, organization_id, branch_id, request_principal_id, operation_kind, idempotency_key, request_hash, state,
         http_status, replay_until, finished_at)
      values (${id}, ${target.orgId}, ${target.branchId}, ${principal}, 'local_seed', ${'local-seed:' + randomUUID()},
              ${randomBytes(32)}, 'succeeded', 200, pg_catalog.now() + interval '1 day', pg_catalog.now())`;
    return id;
  };
}

export async function seedPeopleAndAvailability(
  owner: postgres.Sql,
  worker: WorkerDb,
  target: SeedTarget,
  roster: Roster,
  today: Temporal.PlainDate,
): Promise<SeedReport> {
  const report = emptyReport();
  const { orgId, branchId } = target;
  const accountId = seedId(SEED_ACCOUNT_KEY);
  const sid = (key: string) => scopedId(target, key);
  const weeks = seedWeeks(today);
  const staffId = (key: string) => sid(key);
  const consultants = roster.staff.filter((s) => s.role === ROLE.consultant);
  const firstConsultant = consultants[0];
  const firstReceptionist = roster.staff.find((s) => s.role === ROLE.receptionist);
  if (!firstConsultant || !firstReceptionist) throw new Error('SEED_ROSTER_INCOMPLETE');
  const operation = operationLoader(owner, target, accountId);

  // 1. the seed account: the creator of seeded appointments
  await owner.begin(async (tx) => {
    const email = accountEmail(accountId);
    const users = await tx`
      insert into auth.users (id, email)
      select ${accountId}::uuid, ${email}::text where not exists (select 1 from auth.users where id = ${accountId})`;
    await tx`
      insert into app.app_accounts (id)
      select ${accountId}::uuid where not exists (select 1 from app.app_accounts where id = ${accountId})`;
    bump(report.created, 'account', users.count);
  });

  // 2. staff, grants and provider profiles (no ON CONFLICT: the staff-number trigger runs before a conflict is seen)
  touch(report, 'staff');
  touch(report, 'trainer_settings');
  await owner.begin(async (tx) => {
    for (const s of roster.staff) {
      const id = staffId(s.key);
      const state = s.signIn ? 'invited' : 'active';
      const r = await tx`
        insert into app.staff_members (id, organization_id, display_name, form_of_address, state, phone_e164)
        select ${id}::uuid, ${orgId}::uuid, ${s.displayName}::text, ${s.formOfAddress}::text, ${state}::text, ${s.phone}::text
         where not exists (select 1 from app.staff_members where id = ${id})`;
      bump(report.created, 'staff', r.count);
      await tx`
        insert into app.staff_role_grants (organization_id, branch_id, staff_id, role, can_read, can_write)
        select ${orgId}::uuid, ${branchId}::uuid, ${id}::uuid, ${s.role}::text, true, true
         where not exists (select 1 from app.staff_role_grants
                            where staff_id = ${id} and branch_id = ${branchId} and role = ${s.role})`;
      if (s.role === ROLE.trainer || s.role === ROLE.consultant) {
        const p = await tx`
          insert into app.provider_profiles (id, organization_id, branch_id, staff_id, provider_kind, enabled, whatsapp_opt_in)
          select ${sid(s.key + ':profile')}::uuid, ${orgId}::uuid, ${branchId}::uuid, ${id}::uuid, ${s.role}::text, true, false
           where not exists (select 1 from app.provider_profiles where staff_id = ${id} and branch_id = ${branchId})`;
        bump(report.created, 'provider_profiles', p.count);
      }
      if (s.role === ROLE.trainer) {
        // Without a row the API answers NOTICE_NOT_CONFIGURED to a member's booking. A notice the trainer set is kept.
        const n = await tx`
          insert into app.trainer_settings (organization_id, staff_id, min_notice_hours)
          select ${orgId}::uuid, ${id}::uuid, ${minNoticeHours(s)}::smallint
           where not exists (select 1 from app.trainer_settings where organization_id = ${orgId} and staff_id = ${id})`;
        bump(report.created, 'trainer_settings', n.count);
      }
    }
  });

  // 3. members, all inserted active (the appointment trigger reads the current flag; Task 4 deactivates afterwards)
  touch(report, 'members');
  const assignedFrom = weeks[0]!.subtract({ days: 30 }).toZonedDateTime({ timeZone: TIME_ZONE, plainTime: '00:00' }).toInstant().toString();
  await owner.begin(async (tx) => {
    for (const m of roster.members) {
      await tx`select pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('phone:' || ${m.phone}::text, 0))`;
      const memberId = sid(m.key);
      const customerId = sid(m.key + ':customer');
      const exists = (await tx`select 1 from app.member_records where id = ${memberId}`).length > 0;
      if (exists) continue;
      await tx`
        insert into app.customers (id, organization_id, display_name, form_of_address)
        select ${customerId}::uuid, ${orgId}::uuid, ${m.displayName}::text, ${m.formOfAddress}::text
         where not exists (select 1 from app.customers where id = ${customerId})`;
      await tx`
        insert into app.customer_numbers (organization_id, customer_id, client_number)
        select ${orgId}::uuid, ${customerId}::uuid, ${m.clientNumber}::text
         where not exists (select 1 from app.customer_numbers where customer_id = ${customerId})`;
      await tx`
        insert into app.member_records
          (id, organization_id, branch_id, customer_id, phone_e164, active, workout_history_state)
        values (${memberId}, ${orgId}, ${branchId}, ${customerId}, ${m.phone}, true, 'has_purchase')`;
      await tx`
        insert into app.phone_registry (organization_id, branch_id, member_id, phone_e164, registered_by_staff_id)
        values (${orgId}, ${branchId}, ${memberId}, ${m.phone}, ${staffId(firstReceptionist.key)})`;
      await tx`
        insert into app.trainer_assignments
          (organization_id, branch_id, member_id, trainer_staff_id, valid_from, valid_until, reason, actor_role)
        values (${orgId}, ${branchId}, ${memberId}, ${staffId(m.trainerKey)}, ${assignedFrom}::timestamptz, null,
                'local seed', ${ROLE.manager})`;
      bump(report.created, 'trainer_assignments');
      if (m.consultantKey !== null) {
        await tx`
          insert into app.consultant_assignments
            (organization_id, branch_id, member_id, consultant_staff_id, valid_from, valid_until, reason, actor_role)
          values (${orgId}, ${branchId}, ${memberId}, ${staffId(m.consultantKey)}, ${assignedFrom}::timestamptz, null,
                  'local seed', ${ROLE.manager})`;
        bump(report.created, 'consultant_assignments');
      }
      bump(report.created, 'members');
      report.newMemberIds.push(memberId);
    }
  });

  // 4. appointment types: an existing enabled type of a kind wins
  touch(report, 'appointment_types');
  await owner.begin(async (tx) => {
    for (const t of TYPES) {
      const found = await tx`
        select 1 from app.appointment_types where branch_id = ${branchId} and kind = ${t.kind} and enabled limit 1`;
      if (found.length > 0) continue;
      await tx`
        insert into app.appointment_types
          (id, organization_id, branch_id, kind, name_he, name_en, color, default_duration_minutes, enabled)
        values (${sid('type:' + t.kind)}, ${orgId}, ${branchId}, ${t.kind}, ${t.he}, ${t.en}, ${t.color}, 60, true)`;
      bump(report.created, 'appointment_types');
    }
  });

  // 5. packages: a personal package comes with its sale, a counselling package without one
  touch(report, 'personal_packages');
  touch(report, 'counselling_packages');
  await owner.begin(async (tx) => {
    const consultantId = staffId(firstConsultant.key);
    for (const m of roster.members) {
      const memberId = sid(m.key);
      for (const p of m.packages) {
        const packageId = sid(p.key);
        if ((await tx`select 1 from app.workout_packages where id = ${packageId}`).length > 0) continue;
        const purchasedAt = p.purchasedOn.toZonedDateTime({ timeZone: TIME_ZONE, plainTime: '10:00' }).toInstant().toString();
        let saleId: string | null = null;
        if (p.kind === 'personal') {
          const [price] = await tx<{ id: string; price_minor: string }[]>`
            select id::text as id, price_minor::text as price_minor from app.package_prices
             where branch_id = ${branchId} and kind = 'personal' and size = ${p.size} and level = ${p.level} and retired_at is null
             order by id limit 1`;
          if (price === undefined) throw new Error(`SEED_PRICE_MISSING: personal ${p.size} level ${p.level}`);
          saleId = sid(p.key + ':sale');
          await tx`
            insert into app.package_sales
              (id, organization_id, branch_id, source, kind, size, level, price_minor, price_id, sold_on, member_id,
               sold_by_staff_id, reason)
            values (${saleId}, ${orgId}, ${branchId}, 'sale', 'personal', ${p.size}, ${p.level}, ${price.price_minor}::bigint,
                    ${price.id}::uuid, ${p.purchasedOn.toString()}::date, ${memberId}, ${consultantId}, 'local seed')`;
        }
        await tx`
          insert into app.workout_packages
            (id, organization_id, branch_id, member_id, count, used, expires_on, purchased_at, source,
             entered_by_staff_id, price_per_workout_minor, kind, sale_id)
          values (${packageId}, ${orgId}, ${branchId}, ${memberId}, ${p.size}, 0, ${p.expiresOn?.toString() ?? null}::date,
                  ${purchasedAt}::timestamptz, 'consultant_entry', ${consultantId}, null, ${p.kind}, ${saleId})`;
        const op = await operation();
        await tx`
          insert into app.credit_ledger
            (organization_id, branch_id, member_id, package_id, entry_kind, delta, reason, actor_user_id, actor_staff_id,
             actor_role, actor_session_id, operation_id)
          values (${orgId}, ${branchId}, ${memberId}, ${packageId}, 'opening', ${p.size}, 'local seed', ${accountId},
                  ${consultantId}, ${ROLE.consultant}, null, ${op})`;
        bump(report.created, p.kind === 'personal' ? 'personal_packages' : 'counselling_packages');
      }
    }
  });

  // 6. availability: templates, draft periods, then the worker's own publication
  touch(report, 'templates');
  touch(report, 'periods');
  await owner.begin(async (tx) => {
    const [settings] = await tx<{ r: string }[]>`
      select hours_revision::text as r from app.branch_pilot_settings where branch_id = ${branchId}`;
    const providers: SeedStaff[] = roster.staff.filter((s) => s.role === ROLE.trainer || s.role === ROLE.consultant);
    for (const s of providers) {
      const [profile] = await tx<{ id: string }[]>`
        select id::text as id from app.provider_profiles where staff_id = ${staffId(s.key)} and branch_id = ${branchId}`;
      if (profile === undefined) throw new Error('SEED_PROFILE_MISSING');
      const kind = periodKindFor(s.role === ROLE.consultant ? PROVIDER_KIND.consultant : PROVIDER_KIND.trainer);

      const templateId = sid(s.key + ':template');
      const t = await tx`
        insert into app.availability_templates
          (id, organization_id, branch_id, provider_profile_id, period_kind, revision, initialized_from_hours_revision)
        select ${templateId}::uuid, ${orgId}::uuid, ${branchId}::uuid, ${profile.id}::uuid, ${kind}::text, 1, ${settings?.r ?? '0'}::bigint
         where not exists (select 1 from app.availability_templates where provider_profile_id = ${profile.id})`;
      if (t.count > 0) {
        bump(report.created, 'templates');
        for (const w of s.template) {
          await tx`
            insert into app.availability_template_windows
              (organization_id, branch_id, template_id, day_offset, local_start, local_end)
            values (${orgId}, ${branchId}, ${templateId}, ${w.dayOffset}, ${w.start}::time, ${w.end}::time)`;
        }
      }

      for (const startsOn of weeks) {
        const schedule = periodSchedule({ startsOn, kind, timeZone: TIME_ZONE });
        const inserted = await tx`
          insert into app.availability_periods
            (id, organization_id, branch_id, provider_profile_id, period_kind, starts_on, ends_on, locks_at, lock_reminder_at)
          select ${sid(`${s.key}:period:${startsOn.toString()}`)}::uuid, ${orgId}::uuid, ${branchId}::uuid, ${profile.id}::uuid,
                 ${kind}::text, ${schedule.startsOn.toString()}::date, ${schedule.endsOn.toString()}::date,
                 ${schedule.locksAt.toString()}::timestamptz, ${schedule.lockReminderAt.toString()}::timestamptz
           where not exists (select 1 from app.availability_periods
                              where provider_profile_id = ${profile.id}
                                and starts_on < ${schedule.endsOn.toString()}::date and ends_on > ${schedule.startsOn.toString()}::date)`;
        bump(report.created, 'periods', inserted.count);
      }
    }
  });

  const published = await publishDuePeriods(worker, dbWorkerClock, 'local-seed', 500, { branchId });
  if (published.failed > 0) {
    const failed = await owner<{ id: string }[]>`
      select period_id::text as id from app.period_publish_failures where branch_id = ${branchId} order by period_id`;
    throw new Error(`SEED_PUBLISH_FAILED: ${failed.map((f) => f.id).join(', ')}`);
  }
  bump(report.created, 'periods_published', published.published);
  return report;
}

/** The code a database error is counted under: a clash of two appointments of one provider, or the error's message. */
function skipReason(err: unknown): string {
  const e = err as { code?: unknown; message?: unknown };
  if (e.code === '23P01') return 'slot_taken';
  return typeof e.message === 'string' ? e.message : 'unknown_error';
}

type SqlLike = postgres.Sql | Tx;

const offsetWindow = (r: { day_offset: number; s: string; e: string }): OffsetWindow => ({
  dayOffset: r.day_offset,
  start: Temporal.PlainTime.from(r.s),
  end: Temporal.PlainTime.from(r.e),
});

/**
 * The effective windows of a draft period as the database has them now (D139): the provider's template or, in `replace`
 * mode, the period's override windows, clipped to the branch's regular and special hours. The same inputs the worker's
 * publication reads, through owner SQL.
 */
async function draftWindows(
  sql: SqlLike,
  branchId: string,
  period: { id: string; version: number; starts_on: string; ends_on: string; override_mode: 'inherit' | 'replace' },
  profileId: string,
): Promise<Window[]> {
  const startsOn = Temporal.PlainDate.from(period.starts_on);
  const endsOn = Temporal.PlainDate.from(period.ends_on);
  const [template] = await sql<{ id: string }[]>`
    select id::text as id from app.availability_templates where provider_profile_id = ${profileId}`;
  const templateRows =
    template === undefined
      ? null
      : (
          await sql<{ day_offset: number; s: string; e: string }[]>`
            select day_offset::int as day_offset, local_start::text as s, local_end::text as e
              from app.availability_template_windows where template_id = ${template.id} order by day_offset, local_start`
        ).map(offsetWindow);
  const overrideRows =
    period.override_mode === 'replace'
      ? (
          await sql<{ day_offset: number; s: string; e: string }[]>`
            select day_offset::int as day_offset, local_start::text as s, local_end::text as e
              from app.availability_override_windows where period_id = ${period.id} order by day_offset, local_start`
        ).map(offsetWindow)
      : [];
  const regular: RegularHoursRow[] = (
    await sql<{ weekday: number; s: string; e: string }[]>`
      select weekday::int as weekday, local_start::text as s, local_end::text as e
        from app.branch_opening_hours where branch_id = ${branchId} order by weekday, local_start`
  ).map((r) => ({ weekday: r.weekday, start: Temporal.PlainTime.from(r.s), end: Temporal.PlainTime.from(r.e) }));
  const specialRows = await sql<{ id: string; d: string; closed: boolean }[]>`
    select id::text as id, local_date::text as d, closed from app.branch_special_hours
     where branch_id = ${branchId} and local_date >= ${period.starts_on}::date and local_date < ${period.ends_on}::date`;
  const specialWindows =
    specialRows.length === 0
      ? []
      : await sql<{ sid: string; s: string; e: string }[]>`
          select special_hours_id::text as sid, local_start::text as s, local_end::text as e
            from app.branch_special_hour_windows where special_hours_id in ${sql(specialRows.map((r) => r.id))}`;
  const specials: SpecialDate[] = specialRows.map((r) => ({
    date: Temporal.PlainDate.from(r.d),
    closed: r.closed,
    windows: specialWindows
      .filter((w) => w.sid === r.id)
      .map((w) => ({ start: Temporal.PlainTime.from(w.s), end: Temporal.PlainTime.from(w.e) })),
  }));
  return effectiveDraftWindows({
    period: { id: period.id, version: period.version, startsOn, endsOn, overrideMode: period.override_mode },
    templateWindows: templateRows,
    overrideWindows: overrideRows,
    regular,
    specials,
    timeZone: TIME_ZONE,
  });
}

type Package = { id: string; kind: 'personal' | 'counselling'; count: number; used: number; expires_on: string | null; purchased_at: Date | null };

/**
 * Writes the planned appointments in plan order, one savepoint each, so a clash skips one appointment and never aborts the
 * run. An appointment whose id already exists is left alone and not counted. Funding follows the domain's order.
 */
export async function seedAppointments(
  owner: postgres.Sql,
  target: SeedTarget,
  roster: Roster,
  plan: PlannedAppointment[],
  report: SeedReport,
): Promise<SeedReport> {
  const { orgId, branchId } = target;
  const accountId = seedId(SEED_ACCOUNT_KEY);
  const sid = (key: string) => scopedId(target, key);
  const roleOf = new Map(roster.staff.map((s) => [s.key, s.role]));
  touch(report, 'appointments');
  if (plan.length === 0) return report;

  const drafts = new Map<string, Window[]>(); // draft period id -> its effective windows, read once per run
  await owner.begin(async (tx) => {
    const ids = plan.map((p) => sid(p.key));
    const existing = new Set(
      (await tx<{ id: string }[]>`select id::text as id from app.appointments where id in ${tx(ids)}`).map((r) => r.id),
    );
    if (ids.every((id) => existing.has(id))) return;
    // Created before any savepoint, so a rolled-back appointment can never leave its operation row behind.
    const operationId = await operationLoader(tx, target, accountId)();
    const typeIds = new Map<string, string>();
    for (const kind of ['trainer_session', 'consultant_meeting'] as const) {
      const [t] = await tx<{ id: string }[]>`
        select id::text as id from app.appointment_types where branch_id = ${branchId} and kind = ${kind} and enabled
         order by id limit 1`;
      if (t === undefined) throw new Error(`SEED_TYPE_MISSING: ${kind}`);
      typeIds.set(kind, t.id);
    }

    for (const p of plan) {
      const appointmentId = sid(p.key);
      if (existing.has(appointmentId)) continue;
      try {
        const skipped = await tx.savepoint(async (sp) => {
          const memberId = sid(p.memberKey);
          const providerId = sid(p.providerKey);
          const endsAt = p.startsAt.add({ minutes: p.minutes });

          const [profile] = await sp<{ id: string; enabled: boolean; state: string }[]>`
            select pp.id::text as id, pp.enabled, sm.state
              from app.provider_profiles pp join app.staff_members sm on sm.id = pp.staff_id
             where pp.staff_id = ${providerId} and pp.branch_id = ${branchId}`;
          if (profile === undefined) return 'no_profile';
          // the API refuses these providers with PROVIDER_UNAVAILABLE; a sign-in staff member stays invited until first sign-in
          if (!profile.enabled || !['active', 'invited'].includes(profile.state)) return 'provider_unavailable';
          const [period] = await sp<
            { id: string; state: string; version: string; starts_on: string; ends_on: string; override_mode: 'inherit' | 'replace' }[]
          >`
            select id::text as id, state, version::text as version, starts_on::text as starts_on, ends_on::text as ends_on,
                   override_mode
              from app.availability_periods
             where provider_profile_id = ${profile.id} and starts_on <= ${p.localDate.toString()}::date
               and ends_on > ${p.localDate.toString()}::date`;
          if (period === undefined) return 'no_period';
          let windowId: string | null = null;
          if (period.state === 'published_locked') {
            const [w] = await sp<{ id: string }[]>`
              select id::text as id from app.published_availability_windows
               where period_id = ${period.id} and starts_at <= ${p.startsAt.toString()}::timestamptz
                 and ends_at >= ${endsAt.toString()}::timestamptz limit 1`;
            if (w === undefined) return 'no_window';
            windowId = w.id;
          } else {
            // A draft period: the trigger only checks its dates, so the template, the replace-mode override and the branch
            // hours are checked here (the API answers OUTSIDE_AVAILABILITY).
            let windows = drafts.get(period.id);
            if (windows === undefined) {
              windows = await draftWindows(sp, branchId, { ...period, version: Number(period.version) }, profile.id);
              drafts.set(period.id, windows);
            }
            const fits = windows.some(
              (w) =>
                Temporal.Instant.compare(w.startsAt, p.startsAt) <= 0 && Temporal.Instant.compare(w.endsAt, endsAt) >= 0,
            );
            if (!fits) return 'no_window';
          }

          const packageKind = packageKindFor(p.kind)!;
          const packages = await sp<Package[]>`
            select id::text as id, kind, count, used, expires_on::text as expires_on, purchased_at
              from app.workout_packages where member_id = ${memberId} and kind = ${packageKind}`;
          const funding = selectFundingPackage(
            packages.map(
              (x): FundingPackage => ({
                id: x.id,
                kind: x.kind,
                count: x.count,
                used: x.used,
                expiresOn: x.expires_on === null ? null : Temporal.PlainDate.from(x.expires_on),
                purchasedAt: x.purchased_at === null ? null : Temporal.Instant.fromEpochMilliseconds(x.purchased_at.getTime()),
              }),
            ),
            p.localDate,
            packageKind,
          );
          if (!funding.ok) return funding.code.toLowerCase();

          const [busy] = await sp`
            select 1 from app.appointments
             where member_id = ${memberId} and status = 'confirmed'
               and starts_at < ${endsAt.toString()}::timestamptz and ends_at > ${p.startsAt.toString()}::timestamptz`;
          if (busy !== undefined) return 'member_busy';
          const [taken] = await sp`
            select 1 from app.appointments
             where provider_staff_id = ${providerId} and status = 'confirmed'
               and starts_at < ${endsAt.toString()}::timestamptz and ends_at > ${p.startsAt.toString()}::timestamptz`;
          if (taken !== undefined) return 'slot_taken';

          const debited = await sp`
            update app.workout_packages set used = used + 1
             where id = ${funding.packageId}::uuid and used < count returning id`;
          if (debited.length === 0) return 'no_credit';

          const role = roleOf.get(p.providerKey)!;
          await sp`
            insert into app.appointments
              (id, organization_id, branch_id, member_id, provider_staff_id, provider_profile_id, appointment_type_id, kind,
               starts_at, ends_at, availability_period_id, availability_window_id, type_name_he_snapshot,
               type_name_en_snapshot, color_snapshot, duration_minutes, created_by_account_id, created_by_staff_id,
               created_by_role)
            select ${appointmentId}::uuid, ${orgId}::uuid, ${branchId}::uuid, ${memberId}::uuid, ${providerId}::uuid,
                   ${profile.id}::uuid, t.id, t.kind, ${p.startsAt.toString()}::timestamptz, ${endsAt.toString()}::timestamptz,
                   ${period.id}::uuid, ${windowId}::uuid, t.name_he, t.name_en, t.color, ${p.minutes}::int,
                   ${accountId}::uuid, ${providerId}::uuid, ${role}::text
              from app.appointment_types t where t.id = ${typeIds.get(p.kind)!}::uuid`;
          await sp`
            insert into app.credit_ledger
              (organization_id, branch_id, member_id, package_id, appointment_id, entry_kind, delta, reason, actor_user_id,
               actor_staff_id, actor_role, actor_session_id, operation_id)
            values (${orgId}, ${branchId}, ${memberId}, ${funding.packageId}, ${appointmentId}, 'consume', -1, 'booking',
                    ${accountId}, ${providerId}, ${role}, null, ${operationId})`;
          const after = JSON.stringify({
            status: 'confirmed',
            kind: p.kind,
            provider_staff_id: providerId,
            appointment_type_id: typeIds.get(p.kind),
            starts_at: p.startsAt.toString(),
            ends_at: endsAt.toString(),
            duration_minutes: p.minutes,
            funding: 'package',
          });
          await sp`
            insert into app.appointment_events
              (organization_id, branch_id, appointment_id, appointment_version, event_kind, before_redacted, after_redacted,
               actor_user_id, actor_staff_id, actor_role, actor_session_id, operation_id)
            values (${orgId}, ${branchId}, ${appointmentId}, 1, 'created', null, ${after}::text::jsonb,
                    ${accountId}, ${providerId}, ${role}, null, ${operationId})`;
          return null;
        });
        if (skipped === null) bump(report.created, 'appointments');
        else bump(report.skipped, skipped);
      } catch (err) {
        bump(report.skipped, skipReason(err));
      }
    }
  });
  return report;
}

/**
 * Writes the planned tours with plain inserts, one savepoint each, so a clash or a closed date skips one tour and never
 * aborts the run. A tour whose id exists is left alone and not counted. A giver who has not signed in yet is still
 * `invited`; the database accepts only active givers (D396), so those tours are counted as skipped and a later run
 * writes them. The seed connects as the owner, so the API-only guards do not apply.
 */
export async function seedTours(
  owner: postgres.Sql,
  target: SeedTarget,
  plan: PlannedTour[],
  report: SeedReport,
): Promise<SeedReport> {
  const { orgId, branchId } = target;
  const accountId = seedId(SEED_ACCOUNT_KEY);
  const sid = (key: string) => scopedId(target, key);
  touch(report, 'tours');
  if (plan.length === 0) return report;
  await owner.begin(async (tx) => {
    const ids = plan.map((p) => sid(p.key));
    const existing = new Set(
      (await tx<{ id: string }[]>`select id::text as id from app.tours where id in ${tx(ids)}`).map((r) => r.id),
    );
    for (const p of plan) {
      const id = sid(p.key);
      if (existing.has(id)) continue;
      const giverId = sid(p.giverKey);
      const joinedAt = p.joined ? p.endsAt.add({ minutes: 30 }).toString() : null;
      try {
        await tx.savepoint(async (sp) => {
          await sp`
            insert into app.tours
              (id, organization_id, branch_id, giver_staff_id, starts_at, ends_at, guest_name, guest_phone_e164,
               guest_erased_at, attended, joined, joined_source, joined_at,
               created_by_account_id, created_by_staff_id, created_by_role)
            values (${id}, ${orgId}, ${branchId}, ${giverId}, ${p.startsAt.toString()}::timestamptz,
                    ${p.endsAt.toString()}::timestamptz, ${p.guestName}, ${p.guestPhone},
                    ${p.erased ? p.endsAt.toString() : null}::timestamptz, ${p.attended}, ${p.joined},
                    ${p.joined ? 'staff' : null}, ${joinedAt}::timestamptz,
                    ${accountId}, ${giverId}, ${ROLE.receptionist})`;
        });
        bump(report.created, 'tours');
      } catch (err) {
        const message = (err as { message?: unknown }).message;
        bump(report.skipped, message === 'TOUR_GIVER_INVALID' ? 'tour_giver_not_active' : skipReason(err));
      }
    }
  });
  return report;
}

/** The synthetic pin of the local Landmark page: HaArba'a St 13, Tel Aviv (about; made up for the emulator, no place id). */
export const LOCAL_PIN = { lat: 32.0707, lng: 34.7867 };

/**
 * Gives the branch page a verified map pin, so the Google Maps and Waze buttons show on the emulator (D413). It only fills
 * an empty pin: one a manager set is left alone, and a branch with no page yet gets nothing. The verifier is the seeded
 * vice manager (a pin always names a staff member). The gallery pictures are not seeded: they need the object store and
 * the media tables, which only the API's upload path fills.
 */
export async function seedBranchLocation(owner: postgres.Sql, target: SeedTarget, roster: Roster, report: SeedReport): Promise<SeedReport> {
  touch(report, 'branch_location');
  const verifier = roster.staff.find((s) => s.role === ROLE.vice_manager);
  if (!verifier) throw new Error('SEED_ROSTER_INCOMPLETE');
  const result = await owner`
    update app.branch_profiles
       set latitude = ${LOCAL_PIN.lat}, longitude = ${LOCAL_PIN.lng}, google_place_id = null,
           location_verified_by_staff_id = ${scopedId(target, verifier.key)}::uuid, location_verified_at = pg_catalog.now()
     where organization_id = ${target.orgId} and branch_id = ${target.branchId} and latitude is null`;
  bump(report.created, 'branch_location', result.count);
  return report;
}

/**
 * Deactivates every roster-inactive seeded member that is still active and has no activity-change row in
 * app.admission_events (D098). The API writes one on every switch, so a member the user reactivated, or switched off
 * themself, is left alone. It runs on every run, so a first run that failed after the members were committed active is
 * repaired by the next one. The seed writes no history row itself: its own deactivation is the unmarked state.
 */
export async function deactivateSeededInactive(owner: postgres.Sql, target: SeedTarget, roster: Roster): Promise<number> {
  const ids = roster.members.filter((m) => !m.active).map((m) => scopedId(target, m.key));
  if (ids.length === 0) return 0;
  const result = await owner`
    update app.member_records m set active = false, activity_changed_at = now()
     where m.branch_id = ${target.branchId} and m.id in ${owner(ids)} and m.active
       and not exists (select 1 from app.admission_events e
                        where e.member_id = m.id and e.event_kind in ('reactivate', 'set_inactive'))`;
  return result.count;
}
