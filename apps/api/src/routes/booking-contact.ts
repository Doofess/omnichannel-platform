import {
  DomainError,
  PILOT_TIME_ZONE,
  assertCan,
  effectiveWindows,
  localDateOf,
  type LocalWindow,
  ROLE,
  PROVIDER_KIND,
  isManagerFamily,
} from '@omni/booking-domain';
import { sql, type SQL } from 'drizzle-orm';
import { Hono } from 'hono';
import { Temporal } from 'temporal-polyfill';
import type { AppDeps, AppEnv } from '../app.js';
import {
  CURSOR_TS_ID,
  branchHours,
  decodeCursor,
  getAppointment,
  loadBranch,
  loadViewer,
  paginate,
  parseLimit,
  selectAppointments,
} from '../booking/load.js';
import { actorOf, factsOf, toAppointment } from '../booking/project.js';
import { waUrl } from '../booking/whatsapp.js';
import { withActor } from '../db/client.js';
import { idParam } from '../http/body.js';
import { ok, okList } from '../http/respond.js';
import { assertRange, instantParam, invalid, nowOf, ts, uuidParam } from './booking-read.js';

// Plan 3, Task 8: contact links (D104), the prepared WhatsApp reminder (D116) and the outside-branch-hours list (D154).
// Visibility is RLS's: an appointment the caller cannot read is NOT_FOUND, so neither contact endpoint reveals that
// another member's appointment exists. What the caller may do with a visible one is allowedActions' decision.

const LANGUAGES = ['he', 'en'] as const;

const two = (n: number): string => String(n).padStart(2, '0');

/** Date and time in Asia/Jerusalem: dd/MM/yyyy and HH:mm. */
function localParts(iso: string): { date: string; time: string } {
  const z = Temporal.Instant.from(iso).toZonedDateTimeISO(PILOT_TIME_ZONE);
  return { date: `${two(z.day)}/${two(z.month)}/${z.year}`, time: `${two(z.hour)}:${two(z.minute)}` };
}

function reminderText(language: 'he' | 'en', date: string, time: string): string {
  return language === 'he'
    ? `שלום, תזכורת לאימון שלך בתאריך ${date} בשעה ${time}. נתראה!`
    : `Hi, a reminder of your training session on ${date} at ${time}. See you there!`;
}

const hhmm = (t: Temporal.PlainTime): string => t.toString({ smallestUnit: 'minute' });
const windowOut = (w: LocalWindow): { start: string; end: string } => ({ start: hhmm(w.start), end: hhmm(w.end) });

export function bookingContactRoutes(deps: AppDeps): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();

  // Registered before the read routes: "outside-branch-hours" is not an appointment id.
  routes.get('/branches/:branch_id/appointments/outside-branch-hours', async (c) => {
    const actor = c.get('actor');
    // Managers see the branch; a trainer or consultant only the appointments they provide (D154). Nobody else.
    if (!isManagerFamily(actor.role) && actor.role !== ROLE.trainer && actor.role !== ROLE.consultant) {
      throw new DomainError('STAFF_GRANT_REQUIRED');
    }
    const q = c.req.query();
    const limit = parseLimit(q['limit']);
    const after = decodeCursor(q['cursor'], CURSOR_TS_ID);
    const from = instantParam(q, 'from', true)!;
    const to = instantParam(q, 'to', true)!;
    assertRange(from, to, true);
    const providerId = uuidParam(q, 'provider_staff_id');
    const branchId = actor.branchId ?? invalid('branch_id', 'Required.');
    const now = nowOf(deps);

    const result = await withActor(deps.db, actor, async (tx) => {
      const viewer = await loadViewer(tx, actor);
      const where: SQL[] = [
        sql`a.status = 'confirmed'`,
        sql`a.starts_at < ${ts(to)}::timestamptz and a.ends_at > ${ts(from)}::timestamptz`,
        sql`app.appointment_outside_branch_hours(a)`,
      ];
      // The filter only narrows: a provider's own scope is a separate predicate, not replaced by the filter.
      if (!isManagerFamily(viewer.role)) where.push(sql`a.provider_staff_id = ${viewer.staffId}::uuid`);
      if (providerId !== undefined) where.push(sql`a.provider_staff_id = ${providerId}::uuid`);
      const rows = await selectAppointments(tx, { asOf: now, where, order: 'asc', after, limit: limit + 1 });
      const p = paginate(rows, limit, (r) => [r.starts_at, r.id]);

      // The branch's current effective windows for each appointment's local start date (X9).
      const dates = p.rows.map((r) => localDateOf(Temporal.Instant.from(r.starts_at), PILOT_TIME_ZONE));
      const hours =
        dates.length === 0
          ? { regular: [], specials: [] }
          : await branchHours(
              tx,
              branchId,
              dates.reduce((a, b) => (Temporal.PlainDate.compare(a, b) <= 0 ? a : b)),
              dates.reduce((a, b) => (Temporal.PlainDate.compare(a, b) >= 0 ? a : b)),
            );
      const items = p.rows.map((r, i) => ({
        ...toAppointment(r, viewer, now),
        local_date: dates[i]!.toString(),
        effective_windows: effectiveWindows(dates[i]!, hours.regular, hours.specials).map(windowOut),
      }));
      return { ...p, items };
    });
    return okList(c, result.items, { next_cursor: result.next_cursor, has_more: result.has_more, as_of: ts(now) });
  });

  routes.get('/branches/:branch_id/appointments/:id/contact', async (c) => {
    const actor = c.get('actor');
    const id = idParam(c);
    const now = nowOf(deps);
    const data = await withActor(deps.db, actor, async (tx) => {
      const viewer = await loadViewer(tx, actor);
      const row = await getAppointment(tx, id, now);
      if (row === undefined) throw new DomainError('NOT_FOUND');
      assertCan('contact', actorOf(viewer, row), factsOf(row), now);
      // The trainer's number only for a trainer session whose trainer opted in; consultant meetings always the branch.
      let trainerPhone: string | null = null;
      if (row.kind === 'trainer_session') {
        const r = await tx.execute<{ phone: string | null }>(
          sql`select app.member_appointment_trainer_whatsapp(${id}::uuid) as phone`,
        );
        trainerPhone = r[0]?.phone ?? null;
      }
      if (trainerPhone !== null) return { destination: PROVIDER_KIND.trainer, whatsapp_url: waUrl(trainerPhone) };
      const branch = await loadBranch(tx, row.branch_id);
      if (branch === undefined || branch.whatsapp_phone_e164 === null) throw new DomainError('CONTACT_UNAVAILABLE');
      return { destination: 'branch', whatsapp_url: waUrl(branch.whatsapp_phone_e164) };
    });
    return ok(c, data);
  });

  routes.get('/branches/:branch_id/appointments/:id/prepared-whatsapp-reminder', async (c) => {
    const actor = c.get('actor');
    const id = idParam(c);
    const q = c.req.query();
    const lang = q['language'];
    if (lang !== undefined && !(LANGUAGES as readonly string[]).includes(lang)) {
      invalid('language', `Must be one of ${LANGUAGES.join(', ')}.`);
    }
    const language = (lang ?? 'he') as 'he' | 'en';
    // a couples session has two members: the trainer names whose phone the reminder is for (D116)
    const requested = uuidParam(q, 'member_id');
    const now = nowOf(deps);
    const data = await withActor(deps.db, actor, async (tx) => {
      const viewer = await loadViewer(tx, actor);
      const row = await getAppointment(tx, id, now);
      if (row === undefined) throw new DomainError('NOT_FOUND');
      assertCan('prepared_reminder', actorOf(viewer, row), factsOf(row), now);
      let memberId = row.member_id;
      if (row.kind === 'couples_session') {
        if (requested === undefined) invalid('member_id', 'Required for a couples session.');
        if (requested !== row.member_id && requested !== row.partner_member_id) {
          invalid('member_id', 'Must be one of the session members.');
        }
        memberId = requested;
      } else if (requested !== undefined && requested !== row.member_id) {
        invalid('member_id', 'Must be the session member.');
      }
      const m = await tx.execute<{ phone: string }>(
        sql`select m.phone_e164 as phone from app.member_records m where m.id = ${memberId}::uuid and m.hidden_at is null`,
      );
      const phone = m[0]?.phone;
      if (phone === undefined) throw new DomainError('CONTACT_UNAVAILABLE');
      const { date, time } = localParts(row.starts_at);
      const text = reminderText(language, date, time);
      return { whatsapp_url: waUrl(phone, text), prepared_text: text, delivery_status: 'not_tracked' };
    });
    return ok(c, data);
  });

  return routes;
}
