import {
  DomainError,
  PILOT_TIME_ZONE,
  effectiveDraftWindows,
  localInstant,
  normalizeWindows,
  periodKindFor,
  removedBookings,
  windowsToWire,
  type BookedRange,
  type OffsetWindow,
  type Window,
  type WindowInput,
} from '@omni/booking-domain';
import { sql } from 'drizzle-orm';
import { Temporal } from 'temporal-polyfill';
import { z } from 'zod';
import { hasPermission } from '../auth/permissions.js';
import { branchHours, overrideWindows, templateWindows } from '../booking/load.js';
import type { ActorContext, Tx } from '../db/client.js';
import { AvailabilityHasBookingsError, InvalidRequestError, VersionConflictError } from '../http/problem.js';
import { loadTemplate, type AvailabilityProfile } from './load.js';

// Template and draft-week writes (plan 7, Task 4; D129, D154, D185, D187). One flow for both:
//   1. normalize the body (WINDOW_INVALID);
//   2. app.lock_availability_edit: authority, the shared per-profile lock, the period rows FOR UPDATE, the template
//      row FOR UPDATE, and the edit-window check against the database clock;
//   3. the manager's reason, then expected_version;
//   4. before and after windows of every draft week the edit reaches;
//   5. the confirmed bookings of those weeks, read only now: a booking holds its period FOR SHARE until it commits,
//      so once step 2 returned, every booking that exists is visible and no new one can be added until we commit;
//   6. AVAILABILITY_HAS_BOOKINGS if any booking would fall out of the windows (a booking that was outside them
//      already never counts, D154);
//   7. the rows, then the audit row for a manager editing someone else's profile.

const WindowBody = z.strictObject({ day_offset: z.number(), local_start: z.string(), local_end: z.string() });
const MAX_WINDOWS = 56;

export const TemplateBody = z.strictObject({
  windows: z.array(WindowBody).max(MAX_WINDOWS),
  expected_version: z.number().int().min(1).optional(),
  reason: z.string().optional(),
});

export const PeriodBody = z.strictObject({
  override_mode: z.enum(['inherit', 'replace']),
  windows: z.array(WindowBody).max(MAX_WINDOWS),
  expected_version: z.number().int().min(1),
  reason: z.string().optional(),
});

const TS = `YYYY-MM-DD"T"HH24:MI:SS.US"Z"`;

type LockedPeriod = {
  period_id: string;
  version: number;
  starts_on: string;
  ends_on: string;
  override_mode: 'inherit' | 'replace';
};

async function lockEdit(tx: Tx, profileId: string, periodId: string | null): Promise<LockedPeriod[]> {
  const rows = await tx.execute<LockedPeriod>(sql`
    select l.period_id::text as period_id, l.version::int as version, l.starts_on::text as starts_on,
           l.ends_on::text as ends_on, l.override_mode
    from app.lock_availability_edit(${profileId}::uuid, ${periodId}::uuid) l
    order by l.starts_on`);
  return [...rows];
}

/** The manager's reason for editing someone else's availability: 1 to 500 characters once trimmed. */
export function reasonOf(actor: ActorContext, body: { reason?: string | undefined }): string | null {
  if (!hasPermission(actor.role, 'availability.manage_any')) return null; // the own provider's edit is not audited and its reason is not read
  const reason = body.reason?.trim() ?? '';
  if (reason.length < 1 || reason.length > 500) {
    throw new InvalidRequestError([{ field: 'reason', message: 'A manager editing a provider gives a reason, 1 to 500 characters.' }]);
  }
  return reason;
}

type Weeks = {
  id: string;
  startsOn: Temporal.PlainDate;
  endsOn: Temporal.PlainDate;
  version: number;
  mode: 'inherit' | 'replace';
};

const asWeek = (p: LockedPeriod): Weeks => ({
  id: p.period_id,
  startsOn: Temporal.PlainDate.from(p.starts_on),
  endsOn: Temporal.PlainDate.from(p.ends_on),
  version: p.version,
  mode: p.override_mode,
});

/** Confirmed bookings bound to the given weeks, by week. Reads after the edit's locks (step 5). */
async function confirmedBookings(tx: Tx, profileId: string, periodIds: readonly string[]): Promise<Map<string, BookedRange[]>> {
  const out = new Map<string, BookedRange[]>();
  if (periodIds.length === 0) return out;
  const rows = await tx.execute<{ id: string; period_id: string; s: string; e: string }>(sql`
    select a.id::text as id, a.availability_period_id::text as period_id,
           to_char(a.starts_at at time zone 'UTC', ${TS}) as s, to_char(a.ends_at at time zone 'UTC', ${TS}) as e
    from app.appointments a
    where a.provider_profile_id = ${profileId}::uuid and a.status = 'confirmed'
      and a.availability_period_id in (${sql.join(periodIds.map((i) => sql`${i}::uuid`), sql`, `)})
    order by a.starts_at, a.id`);
  for (const r of rows) {
    const list = out.get(r.period_id) ?? [];
    list.push({ id: r.id, startsAt: Temporal.Instant.from(r.s), endsAt: Temporal.Instant.from(r.e) });
    out.set(r.period_id, list);
  }
  return out;
}

type Hours = Awaited<ReturnType<typeof branchHours>>;

function windowsOf(
  week: Weeks,
  mode: 'inherit' | 'replace',
  template: readonly OffsetWindow[] | null,
  override: readonly OffsetWindow[],
  hours: Hours,
): Window[] {
  return effectiveDraftWindows({
    period: { id: week.id, version: week.version, startsOn: week.startsOn, endsOn: week.endsOn, overrideMode: mode },
    templateWindows: template,
    overrideWindows: override,
    regular: hours.regular,
    specials: hours.specials,
    timeZone: PILOT_TIME_ZONE,
  });
}

/** D129: throws when the change leaves a confirmed booking of some week outside that week's windows. */
async function refuseIfBookingsRemoved(
  tx: Tx,
  profileId: string,
  changes: readonly { week: Weeks; before: Window[]; after: Window[] }[],
): Promise<void> {
  const booked = await confirmedBookings(tx, profileId, changes.map((c) => c.week.id));
  const removed: BookedRange[] = [];
  for (const c of changes) removed.push(...removedBookings(c.before, c.after, booked.get(c.week.id) ?? []));
  if (removed.length === 0) return;
  removed.sort((a, b) => Temporal.Instant.compare(a.startsAt, b.startsAt));
  throw new AvailabilityHasBookingsError(
    removed.map((r) => ({ starts_at: r.startsAt.toString(), ends_at: r.endsAt.toString() })),
  );
}

const hhmm = (t: Temporal.PlainTime): string => t.toString({ smallestUnit: 'minute' });

async function insertWindows(
  tx: Tx,
  table: 'availability_template_windows' | 'availability_override_windows',
  actor: ActorContext,
  parent: string,
  windows: readonly OffsetWindow[],
): Promise<void> {
  if (windows.length === 0) return;
  const parentColumn = table === 'availability_template_windows' ? sql.raw('template_id') : sql.raw('period_id');
  const values = windows.map(
    (w) => sql`(${actor.orgId}::uuid, ${actor.branchId}::uuid, ${parent}::uuid, ${w.dayOffset}::int,
                ${hhmm(w.start)}::time, ${hhmm(w.end)}::time)`,
  );
  await tx.execute(sql`
    insert into app.${sql.raw(table)}
      (organization_id, branch_id, ${parentColumn}, day_offset, local_start, local_end)
    values ${sql.join(values, sql`, `)}`);
}

export async function audit(
  tx: Tx,
  actor: ActorContext,
  a: {
    subjectKind: 'availability_template' | 'availability_period' | 'standing_series';
    subjectId: string;
    action:
      | 'availability_template_updated'
      | 'availability_period_updated'
      | 'standing_series_created'
      | 'standing_series_updated'
      | 'standing_series_stopped';
    before: unknown;
    after: unknown;
    reason: string;
    operationId: string;
  },
): Promise<void> {
  const before = a.before === null ? null : JSON.stringify(a.before);
  await tx.execute(sql`
    insert into app.audit_log
      (organization_id, branch_id, subject_kind, subject_id, action, actor_user_id, actor_staff_id, actor_role,
       actor_session_id, operation_id, before_redacted, after_redacted, reason)
    values (${actor.orgId}::uuid, ${actor.branchId}::uuid, ${a.subjectKind}, ${a.subjectId}::uuid, ${a.action},
            app.ctx_account(), app.actor_staff_id(), app.ctx_role(), app.ctx_session(), ${a.operationId}::uuid,
            ${before}::text::jsonb, ${JSON.stringify(a.after)}::text::jsonb, ${a.reason})`);
}

export type TemplateResult = {
  template: {
    id: string;
    provider_profile_id: string;
    period_kind: string;
    windows: WindowInput[];
    explicitly_cleared: boolean;
    version: number;
  };
};

/** PUT availability-template: creates the template (no expected_version) or replaces its windows. */
export async function saveTemplate(
  tx: Tx,
  actor: ActorContext,
  profile: AvailabilityProfile,
  body: z.output<typeof TemplateBody>,
  operationId: string,
): Promise<TemplateResult> {
  const windows = normalizeWindows(body.windows);
  const drafts = await lockEdit(tx, profile.id, null);
  const reason = reasonOf(actor, body);

  const existing = await loadTemplate(tx, profile.id);
  if (existing === undefined) {
    if (body.expected_version !== undefined) throw new VersionConflictError(0);
  } else if (body.expected_version !== existing.version) {
    throw new VersionConflictError(existing.version);
  }
  const beforeWindows = await templateWindows(tx, profile.id); // null when there is no template yet

  // Only weeks that inherit the template change. The lock call refused an overdue one, so these are all open.
  const weeks = drafts.map(asWeek).filter((w) => w.mode === 'inherit');
  if (weeks.length > 0) {
    const hours = await branchHours(tx, actor.branchId!, weeks[0]!.startsOn, weeks[weeks.length - 1]!.endsOn.subtract({ days: 1 }));
    await refuseIfBookingsRemoved(
      tx,
      profile.id,
      weeks.map((week) => ({
        week,
        before: windowsOf(week, 'inherit', beforeWindows, [], hours),
        after: windowsOf(week, 'inherit', windows, [], hours),
      })),
    );
  }

  const cleared = windows.length === 0;
  let templateId: string;
  let version: number;
  if (existing === undefined) {
    const created = await tx.execute<{ id: string; version: number }>(sql`
      insert into app.availability_templates
        (organization_id, branch_id, provider_profile_id, period_kind, explicitly_cleared)
      values (${actor.orgId}::uuid, ${actor.branchId}::uuid, ${profile.id}::uuid,
              ${periodKindFor(profile.provider_kind)}, ${cleared})
      on conflict (provider_profile_id) do nothing
      returning id::text as id, version::int as version`);
    if (created[0] === undefined) {
      // someone created it between our read and our insert
      throw new VersionConflictError((await loadTemplate(tx, profile.id))?.version ?? 1);
    }
    templateId = created[0].id;
    version = created[0].version;
  } else {
    templateId = existing.id;
    await tx.execute(sql`delete from app.availability_template_windows where template_id = ${templateId}::uuid`);
  }
  await insertWindows(tx, 'availability_template_windows', actor, templateId, windows);
  if (existing !== undefined) {
    const updated = await tx.execute<{ version: number }>(sql`
      update app.availability_templates
      set explicitly_cleared = ${cleared}, revision = revision + 1
      where id = ${templateId}::uuid
      returning version::int as version`);
    version = updated[0]!.version;
  }

  if (reason !== null) {
    await audit(tx, actor, {
      subjectKind: 'availability_template',
      subjectId: templateId,
      action: 'availability_template_updated',
      before: existing === undefined ? null : { windows: windowsToWire(beforeWindows ?? []) },
      after: { windows: windowsToWire(windows) },
      reason,
      operationId,
    });
  }
  return {
    template: {
      id: templateId,
      provider_profile_id: profile.id,
      period_kind: periodKindFor(profile.provider_kind),
      windows: windowsToWire(windows),
      explicitly_cleared: cleared,
      version: version!,
    },
  };
}

/** PUT availability-periods/:period_id: sets a draft week to inherit the template or to replace it. */
export async function savePeriod(
  tx: Tx,
  actor: ActorContext,
  profile: AvailabilityProfile,
  periodId: string,
  body: z.output<typeof PeriodBody>,
  operationId: string,
): Promise<Temporal.PlainDate> {
  const windows = normalizeWindows(body.windows);
  if (body.override_mode === 'inherit' && windows.length > 0) {
    throw new DomainError('WINDOW_INVALID', 'A week that inherits the template carries no windows of its own.');
  }
  const [locked] = await lockEdit(tx, profile.id, periodId);
  if (locked === undefined) throw new DomainError('NOT_FOUND');
  const reason = reasonOf(actor, body);
  if (locked.version !== body.expected_version) throw new VersionConflictError(locked.version);

  const week = asWeek(locked);
  // every window edge must exist exactly once on its date (D187); the template path drops such a window instead
  for (const w of windows) {
    const date = week.startsOn.add({ days: w.dayOffset });
    localInstant(date, w.start, PILOT_TIME_ZONE);
    localInstant(date, w.end, PILOT_TIME_ZONE);
  }

  const beforeOverride = await overrideWindows(tx, periodId);
  const template = await templateWindows(tx, profile.id);
  const hours = await branchHours(tx, actor.branchId!, week.startsOn, week.endsOn.subtract({ days: 1 }));
  const afterOverride = body.override_mode === 'replace' ? windows : [];
  await refuseIfBookingsRemoved(tx, profile.id, [
    {
      week,
      before: windowsOf(week, week.mode, template, beforeOverride, hours),
      after: windowsOf(week, body.override_mode, template, afterOverride, hours),
    },
  ]);

  await tx.execute(sql`delete from app.availability_override_windows where period_id = ${periodId}::uuid`);
  await insertWindows(tx, 'availability_override_windows', actor, periodId, afterOverride);
  await tx.execute(sql`update app.availability_periods set override_mode = ${body.override_mode} where id = ${periodId}::uuid`);

  if (reason !== null) {
    await audit(tx, actor, {
      subjectKind: 'availability_period',
      subjectId: periodId,
      action: 'availability_period_updated',
      before: { override_mode: week.mode, windows: windowsToWire(beforeOverride) },
      after: { override_mode: body.override_mode, windows: windowsToWire(afterOverride) },
      reason,
      operationId,
    });
  }
  return week.startsOn;
}
