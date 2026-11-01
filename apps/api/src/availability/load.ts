import type { ProviderKind } from '@omni/booking-domain';
import { sql } from 'drizzle-orm';
import { Temporal } from 'temporal-polyfill';
import type { Tx } from '../db/client.js';

// Row loaders for the provider availability routes (reads here, writes in the edit routes). Every loader runs inside
// withActor, so RLS decides what a row is visible; the route checks authority on top. The windows themselves come from
// booking/load.ts (templateWindows, overrideWindows), so the edit screens and booking read the same rows.

const TS = `YYYY-MM-DD"T"HH24:MI:SS.US"Z"`;

export type AvailabilityProfile = {
  id: string;
  staff_id: string;
  provider_kind: ProviderKind;
};

/** A provider profile of the branch by its own id; RLS lets staff read every profile, so authority is the caller's. */
export async function loadProfileById(tx: Tx, branchId: string, profileId: string): Promise<AvailabilityProfile | undefined> {
  const rows = await tx.execute<AvailabilityProfile>(sql`
    select pp.id::text as id, pp.staff_id::text as staff_id, pp.provider_kind
    from app.provider_profiles pp
    where pp.id = ${profileId}::uuid and pp.branch_id = ${branchId}::uuid`);
  return rows[0];
}

export type TemplateRow = {
  id: string;
  provider_profile_id: string;
  period_kind: string;
  explicitly_cleared: boolean;
  version: number;
};

export async function loadTemplate(tx: Tx, profileId: string): Promise<TemplateRow | undefined> {
  const rows = await tx.execute<TemplateRow>(sql`
    select t.id::text as id, t.provider_profile_id::text as provider_profile_id, t.period_kind,
           t.explicitly_cleared, t.version::int as version
    from app.availability_templates t where t.provider_profile_id = ${profileId}::uuid`);
  return rows[0];
}

export type PeriodDetail = {
  id: string;
  provider_profile_id: string;
  period_kind: string;
  locks_at: string;
  lock_reminder_at: string;
  published_at: string | null;
};

/** The period columns `periodsOverlapping` does not carry. */
export async function periodDetails(tx: Tx, ids: readonly string[]): Promise<Map<string, PeriodDetail>> {
  if (ids.length === 0) return new Map();
  const rows = await tx.execute<PeriodDetail>(sql`
    select p.id::text as id, p.provider_profile_id::text as provider_profile_id, p.period_kind,
           to_char(p.locks_at at time zone 'UTC', ${TS}) as locks_at,
           to_char(p.lock_reminder_at at time zone 'UTC', ${TS}) as lock_reminder_at,
           to_char(p.published_at at time zone 'UTC', ${TS}) as published_at
    from app.availability_periods p
    where p.id in (${sql.join(ids.map((i) => sql`${i}::uuid`), sql`, `)})`);
  return new Map(rows.map((r) => [r.id, r]));
}

export type PublishedWindowRow = { id: string; period_id: string; starts_at: string; ends_at: string };

/** The published windows of the given periods, in time order. */
export async function publishedWindowsOf(tx: Tx, periodIds: readonly string[]): Promise<PublishedWindowRow[]> {
  if (periodIds.length === 0) return [];
  const rows = await tx.execute<PublishedWindowRow>(sql`
    select w.id::text as id, w.period_id::text as period_id,
           to_char(w.starts_at at time zone 'UTC', ${TS}) as starts_at,
           to_char(w.ends_at at time zone 'UTC', ${TS}) as ends_at
    from app.published_availability_windows w
    where w.period_id in (${sql.join(periodIds.map((i) => sql`${i}::uuid`), sql`, `)})
    order by w.starts_at, w.id`);
  return [...rows];
}

export type TrainerSettingsRow = { min_notice_hours: number; version: number };

export async function loadTrainerSettings(tx: Tx, staffId: string): Promise<TrainerSettingsRow | undefined> {
  const rows = await tx.execute<TrainerSettingsRow>(sql`
    select s.min_notice_hours::int as min_notice_hours, s.version::int as version
    from app.trainer_settings s where s.staff_id = ${staffId}::uuid`);
  return rows[0];
}

export type ContactPreferencesRow = { whatsapp_opt_in: boolean; whatsapp_phone_e164: string | null; version: number };

export async function loadContactPreferences(tx: Tx, profileId: string): Promise<ContactPreferencesRow | undefined> {
  const rows = await tx.execute<ContactPreferencesRow>(sql`
    select pp.whatsapp_opt_in, pp.whatsapp_phone_e164, pp.version::int as version
    from app.provider_profiles pp where pp.id = ${profileId}::uuid`);
  return rows[0];
}

/** `Instant` from a loader's UTC text, normalised the way the other routes print instants. */
export const instantText = (s: string): string => Temporal.Instant.from(s).toString();
