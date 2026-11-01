import {
  DomainError,
  PILOT_TIME_ZONE,
  PROVIDER_KIND,
  ROLE,
  effectiveDraftWindows,
  isValidNoticeHours,
  windowsToWire,
  type OffsetWindow,
} from '@omni/booking-domain';
import { Hono } from 'hono';
import { sql } from 'drizzle-orm';
import { Temporal } from 'temporal-polyfill';
import { z } from 'zod';
import type { AppDeps, AppEnv } from '../app.js';
import {
  instantText,
  loadContactPreferences,
  loadProfileById,
  loadTemplate,
  loadTrainerSettings,
  periodDetails,
  publishedWindowsOf,
  type AvailabilityProfile,
} from '../availability/load.js';
import {
  branchHours,
  loadViewer,
  overrideWindows,
  periodsOverlapping,
  templateWindows,
  type PeriodRow,
} from '../booking/load.js';
import { PeriodBody, TemplateBody, savePeriod, saveTemplate } from '../availability/edit.js';
import { hasPermission } from '../auth/permissions.js';
import { withActor, type ActorContext, type Tx } from '../db/client.js';
import { UUID, jsonObject, parseBody } from '../http/body.js';
import { InvalidRequestError, VersionConflictError, mapPgError } from '../http/problem.js';
import { ok } from '../http/respond.js';
import { runIdempotent } from '../ops/idempotency.js';

// Provider availability reads (plan 7, Task 3). RLS lets any staff member read every profile, so authority is checked
// here: the own provider, a manager, and a receptionist for consultant profiles. Trainer notice and contact
// preferences are the own trainer's only. All four answer FORBIDDEN before they reveal anything about the profile.

const MAX_RANGE_DAYS = 63;
const E164 = /^\+[1-9][0-9]{1,14}$/;

const NoticeBody = z.strictObject({
  min_notice_hours: z.number().int(),
  expected_version: z.number().int().min(1).optional(),
});
const ContactBody = z.strictObject({
  whatsapp_opt_in: z.boolean(),
  whatsapp_phone_e164: z.string().optional(),
  expected_version: z.number().int().min(1),
});
const DATE = /^\d{4}-\d{2}-\d{2}$/;

function dateParam(q: Record<string, string>, name: string): Temporal.PlainDate {
  const v = q[name];
  if (v === undefined) throw new InvalidRequestError([{ field: name, message: 'Required.' }]);
  try {
    if (DATE.test(v)) return Temporal.PlainDate.from(v, { overflow: 'reject' });
  } catch {
    // falls through to the same error
  }
  throw new InvalidRequestError([{ field: name, message: 'Must be a date, YYYY-MM-DD.' }]);
}

/** The profile named in the path, or NOT_FOUND (also for an id from another branch). */
export async function profileOr404(tx: Tx, branchId: string, profileId: string | undefined): Promise<AvailabilityProfile> {
  if (profileId === undefined || !UUID.test(profileId)) throw new DomainError('NOT_FOUND');
  const profile = await loadProfileById(tx, branchId, profileId);
  if (profile === undefined) throw new DomainError('NOT_FOUND');
  return profile;
}

/** The acting role equals the profile's kind and the profile is the actor's own staff member's. */
export async function isOwnProfile(tx: Tx, actor: ActorContext, profile: AvailabilityProfile): Promise<boolean> {
  if (actor.role !== profile.provider_kind) return false;
  return (await loadViewer(tx, actor)).staffId === profile.staff_id;
}

async function assertMayRead(tx: Tx, actor: ActorContext, profile: AvailabilityProfile): Promise<void> {
  if (hasPermission(actor.role, 'availability.manage_any')) return;
  if (actor.role === ROLE.receptionist && profile.provider_kind === PROVIDER_KIND.consultant) return;
  if (await isOwnProfile(tx, actor, profile)) return;
  throw new DomainError('FORBIDDEN');
}

/** Acting as the trainer who owns this trainer profile; nobody else, managers included (D114, D104). */
async function assertOwnTrainer(tx: Tx, actor: ActorContext, profile: AvailabilityProfile): Promise<void> {
  if (actor.role === ROLE.trainer && (await isOwnProfile(tx, actor, profile))) return;
  throw new DomainError('FORBIDDEN');
}

/** The Period items of the given periods of one profile (the GET list and the PUT answer share them). */
async function periodItems(
  tx: Tx,
  branchId: string,
  profile: AvailabilityProfile,
  periods: PeriodRow[],
): Promise<Record<string, unknown>[]> {
  const details = await periodDetails(tx, periods.map((p) => p.id));
  const published = await publishedWindowsOf(tx, periods.filter((p) => p.state === 'published_locked').map((p) => p.id));
  const drafts = periods.filter((p) => p.state === 'draft');
  // periods are in starts_on order and never overlap, so the drafts' span is first start .. last end
  const template = drafts.length === 0 ? null : await templateWindows(tx, profile.id);
  const hours =
    drafts.length === 0
      ? { regular: [], specials: [] }
      : await branchHours(
          tx,
          branchId,
          Temporal.PlainDate.from(drafts[0]!.starts_on),
          Temporal.PlainDate.from(drafts[drafts.length - 1]!.ends_on).subtract({ days: 1 }),
        );
  const out: Record<string, unknown>[] = [];
  for (const p of periods) {
    const d = details.get(p.id)!;
    const override = await overrideWindows(tx, p.id);
    const item: Record<string, unknown> = {
      id: p.id,
      provider_profile_id: d.provider_profile_id,
      period_kind: d.period_kind,
      starts_on: p.starts_on,
      ends_on: p.ends_on,
      locks_at: instantText(d.locks_at),
      lock_reminder_at: instantText(d.lock_reminder_at),
      state: p.state,
      override_mode: p.override_mode,
      windows: windowsToWire(override),
    };
    if (p.state === 'draft') {
      item['effective_windows'] = effectiveDraftWindows({
        period: {
          id: p.id,
          version: p.version,
          startsOn: Temporal.PlainDate.from(p.starts_on),
          endsOn: Temporal.PlainDate.from(p.ends_on),
          overrideMode: p.override_mode,
        },
        templateWindows: template,
        overrideWindows: override,
        regular: hours.regular,
        specials: hours.specials,
        timeZone: PILOT_TIME_ZONE,
      }).map((w) => ({ starts_at: w.startsAt.toString(), ends_at: w.endsAt.toString() }));
    } else {
      const mine = published.filter((w) => w.period_id === p.id);
      item['effective_windows'] = mine.map((w) => ({ starts_at: instantText(w.starts_at), ends_at: instantText(w.ends_at) }));
      item['published_windows'] = mine.map((w) => ({
        id: w.id,
        starts_at: instantText(w.starts_at),
        ends_at: instantText(w.ends_at),
      }));
      if (d.published_at !== null) item['published_at'] = instantText(d.published_at);
    }
    item['version'] = p.version;
    out.push(item);
  }
  return out;
}

export function providerAvailabilityRoutes(deps: AppDeps): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();
  const base = '/branches/:branch_id/providers/:profile_id';

  routes.get(`${base}/availability-template`, async (c) => {
    const actor = c.get('actor');
    const branchId = actor.branchId!;
    const data = await withActor(deps.db, actor, async (tx) => {
      const profile = await profileOr404(tx, branchId, c.req.param('profile_id'));
      await assertMayRead(tx, actor, profile);
      const row = await loadTemplate(tx, profile.id);
      if (row === undefined) {
        // no template yet: the branch's regular hours by weekday are the starting point (D139)
        const today = Temporal.Now.plainDateISO(PILOT_TIME_ZONE);
        const hours = await branchHours(tx, branchId, today, today);
        const defaults: OffsetWindow[] = hours.regular.map((r) => ({ dayOffset: r.weekday, start: r.start, end: r.end }));
        return { template: null, default_windows: windowsToWire(defaults) };
      }
      const windows = (await templateWindows(tx, profile.id)) ?? [];
      return {
        template: {
          id: row.id,
          provider_profile_id: row.provider_profile_id,
          period_kind: row.period_kind,
          windows: windowsToWire(windows),
          explicitly_cleared: row.explicitly_cleared,
          version: row.version,
        },
      };
    });
    return ok(c, data);
  });

  routes.get(`${base}/availability-periods`, async (c) => {
    const actor = c.get('actor');
    const branchId = actor.branchId!;
    const q = c.req.query();
    const startsOn = dateParam(q, 'starts_on');
    const endsOn = dateParam(q, 'ends_on');
    const days = endsOn.since(startsOn, { largestUnit: 'days' }).days;
    if (days <= 0 || days > MAX_RANGE_DAYS) throw new DomainError('TIME_RANGE_INVALID');
    const items = await withActor(deps.db, actor, async (tx) => {
      const profile = await profileOr404(tx, branchId, c.req.param('profile_id'));
      await assertMayRead(tx, actor, profile);
      // `ends_on` is exclusive on both the request and the periods
      const periods = await periodsOverlapping(tx, branchId, profile.id, startsOn, endsOn.subtract({ days: 1 }));
      return periodItems(tx, branchId, profile, periods);
    });
    return ok(c, { items });
  });

  routes.put(`${base}/availability-template`, async (c) => {
    const body = parseBody(await jsonObject(c), TemplateBody);
    const actor = c.get('actor');
    const profileId = c.req.param('profile_id');
    return runIdempotent(c, 'availability.template.save', { profile_id: profileId, ...body }, async (tx, operationId) => {
      try {
        const profile = await profileOr404(tx, actor.branchId!, profileId);
        return { status: 200, data: await saveTemplate(tx, actor, profile, body, operationId) };
      } catch (err) {
        throw err instanceof DomainError ? err : mapPgError(err);
      }
    });
  });

  routes.put(`${base}/availability-periods/:period_id`, async (c) => {
    const body = parseBody(await jsonObject(c), PeriodBody);
    const actor = c.get('actor');
    const profileId = c.req.param('profile_id');
    const periodId = c.req.param('period_id');
    return runIdempotent(
      c,
      'availability.period.save',
      { profile_id: profileId, period_id: periodId, ...body },
      async (tx, operationId) => {
        try {
          const profile = await profileOr404(tx, actor.branchId!, profileId);
          if (!UUID.test(periodId)) throw new DomainError('NOT_FOUND');
          const startsOn = await savePeriod(tx, actor, profile, periodId, body, operationId);
          const periods = await periodsOverlapping(tx, actor.branchId!, profile.id, startsOn, startsOn);
          const [item] = await periodItems(tx, actor.branchId!, profile, periods.filter((p) => p.id === periodId));
          return { status: 200, data: item };
        } catch (err) {
          throw err instanceof DomainError ? err : mapPgError(err);
        }
      },
    );
  });

  routes.get(`${base}/trainer-settings`, async (c) => {
    const actor = c.get('actor');
    const data = await withActor(deps.db, actor, async (tx) => {
      const profile = await profileOr404(tx, actor.branchId!, c.req.param('profile_id'));
      await assertOwnTrainer(tx, actor, profile);
      const row = await loadTrainerSettings(tx, profile.staff_id);
      return row === undefined ? { configured: false } : { min_notice_hours: row.min_notice_hours, version: row.version };
    });
    return ok(c, data);
  });

  routes.get(`${base}/contact-preferences`, async (c) => {
    const actor = c.get('actor');
    const data = await withActor(deps.db, actor, async (tx) => {
      const profile = await profileOr404(tx, actor.branchId!, c.req.param('profile_id'));
      await assertOwnTrainer(tx, actor, profile);
      const row = await loadContactPreferences(tx, profile.id);
      if (row === undefined) throw new DomainError('NOT_FOUND');
      return { whatsapp_opt_in: row.whatsapp_opt_in, whatsapp_phone_e164: row.whatsapp_phone_e164, version: row.version };
    });
    return ok(c, data);
  });

  // The notice row is taken FOR UPDATE; a member booking holds it FOR SHARE (app.lock_booking_scope), so the two
  // serialize: the booking judges the notice it locked, and the change waits for the booking to commit.
  routes.put(`${base}/trainer-settings`, async (c) => {
    const body = parseBody(await jsonObject(c), NoticeBody);
    const actor = c.get('actor');
    const profileId = c.req.param('profile_id');
    return runIdempotent(c, 'availability.notice.save', { profile_id: profileId, ...body }, async (tx) => {
      try {
        const profile = await profileOr404(tx, actor.branchId!, profileId);
        await assertOwnTrainer(tx, actor, profile);
        if (!isValidNoticeHours(body.min_notice_hours)) throw new DomainError('NOTICE_OUT_OF_RANGE');
        const locked = await tx.execute<{ version: number }>(sql`
          select s.version::int as version from app.trainer_settings s
          where s.organization_id = ${actor.orgId}::uuid and s.staff_id = ${profile.staff_id}::uuid
          for update`);
        const row = locked[0];
        if (row === undefined) {
          if (body.expected_version !== undefined) throw new VersionConflictError(0);
          const created = await tx.execute<{ min_notice_hours: number; version: number }>(sql`
            insert into app.trainer_settings (organization_id, staff_id, min_notice_hours)
            values (${actor.orgId}::uuid, ${profile.staff_id}::uuid, ${body.min_notice_hours})
            on conflict (organization_id, staff_id) do nothing
            returning min_notice_hours::int as min_notice_hours, version::int as version`);
          if (created[0] === undefined) {
            // someone created it between our lock and our insert
            throw new VersionConflictError((await loadTrainerSettings(tx, profile.staff_id))?.version ?? 1);
          }
          return { status: 200, data: { min_notice_hours: created[0].min_notice_hours, version: created[0].version } };
        }
        if (body.expected_version !== row.version) throw new VersionConflictError(row.version);
        const updated = await tx.execute<{ min_notice_hours: number; version: number }>(sql`
          update app.trainer_settings s set min_notice_hours = ${body.min_notice_hours}
          where s.organization_id = ${actor.orgId}::uuid and s.staff_id = ${profile.staff_id}::uuid
          returning s.min_notice_hours::int as min_notice_hours, s.version::int as version`);
        return { status: 200, data: { min_notice_hours: updated[0]!.min_notice_hours, version: updated[0]!.version } };
      } catch (err) {
        throw err instanceof DomainError ? err : mapPgError(err);
      }
    });
  });

  routes.patch(`${base}/contact-preferences`, async (c) => {
    const body = parseBody(await jsonObject(c), ContactBody);
    const actor = c.get('actor');
    const profileId = c.req.param('profile_id');
    return runIdempotent(c, 'availability.contact.save', { profile_id: profileId, ...body }, async (tx) => {
      try {
        const profile = await profileOr404(tx, actor.branchId!, profileId);
        await assertOwnTrainer(tx, actor, profile);
        if (body.whatsapp_phone_e164 !== undefined && !E164.test(body.whatsapp_phone_e164)) {
          throw new DomainError('PHONE_INVALID');
        }
        // a supplied number replaces the stored one; without one, the stored number stays (also when opting out)
        const stored = (await loadContactPreferences(tx, profile.id))?.whatsapp_phone_e164 ?? null;
        const phone = body.whatsapp_phone_e164 ?? stored;
        if (body.whatsapp_opt_in && phone === null) throw new DomainError('PHONE_INVALID');
        const rows = await tx.execute<{
          applied: boolean;
          whatsapp_opt_in: boolean;
          whatsapp_phone_e164: string | null;
          version: number;
        }>(sql`
          select r.applied, r.whatsapp_opt_in, r.whatsapp_phone_e164, r.version::int as version
          from app.save_contact_preferences(${profile.id}::uuid, ${body.expected_version}::bigint,
                                            ${body.whatsapp_opt_in}, ${phone}) r`);
        const r = rows[0]!;
        if (!r.applied) throw new VersionConflictError(r.version);
        return {
          status: 200,
          data: { whatsapp_opt_in: r.whatsapp_opt_in, whatsapp_phone_e164: r.whatsapp_phone_e164, version: r.version },
        };
      } catch (err) {
        throw err instanceof DomainError ? err : mapPgError(err);
      }
    });
  });

  return routes;
}
