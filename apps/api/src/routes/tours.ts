import {
  CreateTourBody,
  CancelTourBody,
  EditTourGuestBody,
  MarkTourBody,
  MoveTourBody,
} from '@omni/api-contract';
import { DomainError, PILOT_TIME_ZONE, TOUR_MINUTES, assertTourCan, can } from '@omni/booking-domain';
import { sql, type SQL } from 'drizzle-orm';
import { Hono } from 'hono';
import { Temporal } from 'temporal-polyfill';
import type { AppDeps, AppEnv } from '../app.js';
import { CURSOR_TS_ID, dbClock, decodeCursor, loadBranch, loadViewer, paginate, parseLimit, busyRanges } from '../booking/load.js';
import { waUrl } from '../booking/whatsapp.js';
import { withActor, type ActorContext, type Tx } from '../db/client.js';
import { idParam, jsonObject, parseBody } from '../http/body.js';
import { mapPgError } from '../http/problem.js';
import { ok, okList } from '../http/respond.js';
import { runIdempotent } from '../ops/idempotency.js';
import { bookTour } from '../tours/book.js';
import { cancelTour } from '../tours/cancel.js';
import { editTourGuest } from '../tours/guest.js';
import { domainActor, factsOf, getTour, hoursForRows, listGivers, selectTours } from '../tours/load.js';
import { markTour } from '../tours/marks.js';
import { moveTour } from '../tours/move.js';
import { toTour } from '../tours/project.js';
import { assertRange, instantParam, invalid, nowOf, ts, uuidParam } from './booking-read.js';

// Receptionist tours (D382, D396-D404): the reads and the five commands. Visibility follows the acting role (D380): the
// roles with tours.read see every tour of the branch, everyone else is FORBIDDEN here, and RLS enforces the same. Every
// command runs through runIdempotent. The stored result is `{ tour_id }` only: the response is read back from the tour
// after commit and on every replay, so the guest's details are never copied into api_operations and an erased tour
// replays as erased. The guest's name and phone are keyed-digested in the request hash for the same reason.

// Every effect of these commands is in their transaction, so a deadlock between two overlapping inserts is rerun.
const DB_ONLY = { retryTransientDb: true } as const;
const GUEST_FIELDS = ['guest_name', 'guest_phone_e164'];
// The cancel note is free text and can name the guest (tours/cancel.ts), so it is keyed like the guest fields.
const CANCEL_FIELDS = ['note'];
const LANGUAGES = ['he', 'en'] as const;

/** The acting role must hold tours.read before anything else is looked at. */
function assertMayRead(actor: ActorContext): void {
  if (actor.role === 'account' || !can(actor.role, 'tours.read')) throw new DomainError('FORBIDDEN');
}

const two = (n: number): string => String(n).padStart(2, '0');

/** Date and time in Asia/Jerusalem: dd/MM/yyyy and HH:mm. */
function localParts(iso: string): { date: string; time: string } {
  const z = Temporal.Instant.from(iso).toZonedDateTimeISO(PILOT_TIME_ZONE);
  return { date: `${two(z.day)}/${two(z.month)}/${z.year}`, time: `${two(z.hour)}:${two(z.minute)}` };
}

// Gender-neutral wording: a greeting with the guest's name, then the facts as labelled fields (no gendered verb or noun).
function tourText(language: 'he' | 'en', name: string, branch: string, date: string, time: string): string {
  return language === 'he'
    ? `שלום ${name}, תזכורת לסיור שלך. סניף: ${branch}, תאריך: ${date}, שעה: ${time}. נתראה!`
    : `Hi ${name}, a reminder of your tour. Branch: ${branch}, date: ${date}, time: ${time}. See you there!`;
}

export function tourRoutes(deps: AppDeps): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();

  const lockedClock = (tx: Tx) => async (): Promise<Temporal.Instant> =>
    deps.now !== undefined ? Temporal.Instant.fromEpochMilliseconds(deps.now().getTime()) : dbClock(tx);

  /** The response for a stored `{ tour_id }`: the tour as the actor reads it now. */
  const render = (actor: ActorContext) => async (stored: { tour_id: string }): Promise<unknown> => {
    const now = nowOf(deps);
    return withActor(deps.db, actor, async (tx) => {
      const viewer = await loadViewer(tx, actor);
      const row = await getTour(tx, stored.tour_id, now);
      if (row === undefined) throw new DomainError('NOT_FOUND');
      return toTour(row, viewer, now, await hoursForRows(tx, row.branch_id, [row]));
    });
  };

  // A command that changes one existing tour: the id is part of the idempotent request.
  const command = <B extends { expected_version: number }>(
    path: string,
    kind: string,
    schema: Parameters<typeof parseBody>[1],
    run: (
      tx: Tx,
      actor: ActorContext,
      id: string,
      body: B,
      now: Temporal.Instant,
      clock: () => Promise<Temporal.Instant>,
      operationId: string,
    ) => Promise<void>,
    secretFields: string[] = [],
  ): void => {
    routes.post(path, async (c) => {
      assertMayRead(c.get('actor'));
      const id = idParam(c);
      const body = parseBody(await jsonObject(c), schema) as B;
      const actor = c.get('actor');
      return runIdempotent(
        c,
        kind,
        { id, ...body },
        async (tx, operationId) => {
          const now = nowOf(deps);
          try {
            await run(tx, actor, id, body, now, lockedClock(tx), operationId);
          } catch (err) {
            throw err instanceof DomainError ? err : mapPgError(err);
          }
          return { status: 200, data: { tour_id: id } };
        },
        { ...DB_ONLY, secretFields, render: render(actor) },
      );
    });
  };

  routes.post('/branches/:branch_id/tours', async (c) => {
    assertMayRead(c.get('actor'));
    const body = parseBody(await jsonObject(c), CreateTourBody);
    const actor = c.get('actor');
    return runIdempotent(
      c,
      'tour.create',
      body,
      async (tx, operationId) => {
        try {
          const id = await bookTour(tx, actor, body, lockedClock(tx), operationId);
          return { status: 201, data: { tour_id: id } };
        } catch (err) {
          throw err instanceof DomainError ? err : mapPgError(err);
        }
      },
      { ...DB_ONLY, secretFields: GUEST_FIELDS, render: render(actor) },
    );
  });

  command<MoveTourBody>('/branches/:branch_id/tours/:id/move', 'tour.move', MoveTourBody, moveTour);
  command<CancelTourBody>('/branches/:branch_id/tours/:id/cancel', 'tour.cancel', CancelTourBody, cancelTour, CANCEL_FIELDS);
  command<EditTourGuestBody>('/branches/:branch_id/tours/:id/guest', 'tour.edit_guest', EditTourGuestBody, editTourGuest, GUEST_FIELDS);
  command<MarkTourBody>('/branches/:branch_id/tours/:id/marks', 'tour.mark', MarkTourBody, markTour);

  // ------------------------------------------------------------------------------------------------------ reads

  routes.get('/branches/:branch_id/tour-givers', async (c) => {
    const actor = c.get('actor');
    assertMayRead(actor);
    const q = c.req.query();
    const startsAt = instantParam(q, 'starts_at', false);
    const tourId = uuidParam(q, 'tour_id');
    const branchId = actor.branchId ?? invalid('branch_id', 'Required.');
    const now = nowOf(deps);
    const data = await withActor(deps.db, actor, async (tx) => {
      const givers = await listGivers(tx, branchId);
      // A move may reuse the tour's own time: its exact range stops counting as busy, for its own giver only.
      const own = tourId === undefined ? undefined : await getTour(tx, tourId, now);
      if (tourId !== undefined && own === undefined) throw new DomainError('NOT_FOUND');
      if (startsAt === undefined) return givers;
      const endsAt = startsAt.add({ minutes: TOUR_MINUTES });
      const out: { staff_id: string; display_name: string; free: boolean }[] = [];
      for (const g of givers) {
        let busy = await busyRanges(tx, g.staff_id, startsAt, endsAt);
        if (own !== undefined && own.status === 'confirmed' && own.giver_staff_id === g.staff_id) {
          const s = Temporal.Instant.from(own.starts_at);
          const e = Temporal.Instant.from(own.ends_at);
          busy = busy.filter((r) => !(Temporal.Instant.compare(r.startsAt, s) === 0 && Temporal.Instant.compare(r.endsAt, e) === 0));
        }
        out.push({ ...g, free: busy.length === 0 });
      }
      return out;
    });
    return ok(c, data);
  });

  routes.get('/branches/:branch_id/tours', async (c) => {
    const actor = c.get('actor');
    assertMayRead(actor);
    const q = c.req.query();
    const limit = parseLimit(q['limit']);
    const after = decodeCursor(q['cursor'], CURSOR_TS_ID);
    const from = instantParam(q, 'from', true)!;
    const to = instantParam(q, 'to', true)!;
    assertRange(from, to, true);
    const giverId = uuidParam(q, 'giver_staff_id');
    const branchId = actor.branchId ?? invalid('branch_id', 'Required.');
    const now = nowOf(deps);

    const result = await withActor(deps.db, actor, async (tx) => {
      const viewer = await loadViewer(tx, actor);
      const where: SQL[] = [
        sql`t.status = 'confirmed'`,
        sql`t.starts_at < ${ts(to)}::timestamptz and t.ends_at > ${ts(from)}::timestamptz`,
      ];
      if (giverId !== undefined) where.push(sql`t.giver_staff_id = ${giverId}::uuid`);
      const rows = await selectTours(tx, { asOf: now, where, after, limit: limit + 1 });
      const p = paginate(rows, limit, (r) => [r.starts_at, r.id]);
      const hours = await hoursForRows(tx, branchId, p.rows);
      return { ...p, items: p.rows.map((r) => toTour(r, viewer, now, hours)) };
    });
    return okList(c, result.items, { next_cursor: result.next_cursor, has_more: result.has_more, as_of: ts(now) });
  });

  routes.get('/branches/:branch_id/tours/:id', async (c) => {
    const actor = c.get('actor');
    assertMayRead(actor);
    const id = idParam(c);
    const now = nowOf(deps);
    const item = await withActor(deps.db, actor, async (tx) => {
      const viewer = await loadViewer(tx, actor);
      const row = await getTour(tx, id, now);
      if (row === undefined) throw new DomainError('NOT_FOUND');
      return toTour(row, viewer, now, await hoursForRows(tx, row.branch_id, [row]));
    });
    return ok(c, item);
  });

  // D399, D403: a button that opens WhatsApp with a prepared message to the guest. Nothing is sent and delivery is not tracked.
  routes.get('/branches/:branch_id/tours/:id/prepared-whatsapp', async (c) => {
    const actor = c.get('actor');
    assertMayRead(actor);
    const id = idParam(c);
    const lang = c.req.query()['language'];
    if (lang !== undefined && !(LANGUAGES as readonly string[]).includes(lang)) {
      invalid('language', `Must be one of ${LANGUAGES.join(', ')}.`);
    }
    const language = (lang ?? 'he') as 'he' | 'en';
    const now = nowOf(deps);
    const data = await withActor(deps.db, actor, async (tx) => {
      const viewer = await loadViewer(tx, actor);
      const row = await getTour(tx, id, now);
      if (row === undefined) throw new DomainError('NOT_FOUND');
      assertTourCan('prepared_whatsapp', domainActor(viewer), factsOf(row), now);
      if (row.guest_name === null || row.guest_phone_e164 === null) throw new DomainError('CONTACT_UNAVAILABLE');
      const branch = await loadBranch(tx, row.branch_id);
      if (branch === undefined) throw new DomainError('INTERNAL_ERROR');
      const { date, time } = localParts(row.starts_at);
      const branchName = language === 'en' ? (branch.name_en ?? branch.name_he) : branch.name_he;
      const text = tourText(language, row.guest_name, branchName, date, time);
      return { whatsapp_url: waUrl(row.guest_phone_e164, text), prepared_text: text, delivery_status: 'not_tracked' };
    });
    return ok(c, data);
  });

  return routes;
}
