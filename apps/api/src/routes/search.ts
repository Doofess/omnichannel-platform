import { AppointmentSearchQuery } from '@omni/api-contract';
import { DomainError } from '@omni/booking-domain';
import { Hono } from 'hono';
import { Temporal } from 'temporal-polyfill';
import type { AppDeps, AppEnv } from '../app.js';
import { CURSOR_TS_ID_AS_OF, decodeCursor, encodeCursor, loadViewer, parseLimit } from '../booking/load.js';
import { toAppointment } from '../booking/project.js';
import { withActor } from '../db/client.js';
import { UUID, parseQuery } from '../http/body.js';
import { okList } from '../http/respond.js';
import { searchTerm } from '../members/search.js';
import { searchAppointments } from '../search/appointments.js';
import { hoursForRows } from '../tours/load.js';
import { toTour } from '../tours/project.js';
import { invalid, nowOf, ts } from './booking-read.js';

// Appointment search (S31, D538, D539): GET /branches/{branch_id}/appointment-search. A read only; the rows come through
// withActor, so the acting role and the branch decide what can be found (D380, D408). Registered beside the tours routes.
// It is not `/appointments/search`: `/appointments/:id` would take that path first.

const TERM_MIN = 2;
const TERM_MAX = 100;
/** [part, starts_at, id, as_of]; the past part's first page has no position, so its starts_at and id are empty. */
const TS_OR_EMPTY = new RegExp(`^(${CURSOR_TS_ID_AS_OF[0]!.source.slice(1, -1)})?$`);
const UUID_OR_EMPTY = new RegExp(`^(${UUID.source.slice(1, -1)})?$`, 'i');
const CURSOR_SHAPE: readonly RegExp[] = [/^[up]$/, TS_OR_EMPTY, UUID_OR_EMPTY, CURSOR_TS_ID_AS_OF[2]!];

export function searchRoutes(deps: AppDeps): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();

  routes.get('/branches/:branch_id/appointment-search', async (c) => {
    const actor = c.get('actor');
    const query = parseQuery(c.req.query(), AppointmentSearchQuery);
    const term = searchTerm(query.search);
    const length = [...term].length;
    if (length < TERM_MIN || length > TERM_MAX) invalid('search', `Must be ${TERM_MIN} to ${TERM_MAX} characters.`);
    const limit = parseLimit(query.limit);
    const after = decodeCursor(query.cursor, CURSOR_SHAPE);
    // only the past part's first page has no position; the position is both parts or none
    if (after !== null && ((after[1] === '') !== (after[2] === '') || (after[0] === 'u' && after[1] === ''))) {
      throw new DomainError('INVALID_CURSOR');
    }
    const now = nowOf(deps);
    // Every page of one search judges upcoming and past at the first page's as_of (C10), or a row that ends between two
    // requests would move from one part to the other. The cursor is not signed: row security still scopes every page.
    let asOf = now;
    if (after !== null) {
      try {
        asOf = Temporal.Instant.from(after[3]!);
      } catch {
        throw new DomainError('INVALID_CURSOR');
      }
    }

    const result = await withActor(deps.db, actor, async (tx) => {
      const viewer = await loadViewer(tx, actor);
      const page = await searchAppointments(tx, {
        term,
        role: actor.role,
        asOf,
        now,
        after: after === null ? null : after.slice(0, 3),
        limit,
      });
      const tourRows = page.hits.flatMap((h) => (h.kind === 'tour' ? [h.row] : []));
      const hours = tourRows.length === 0 ? undefined : await hoursForRows(tx, tourRows[0]!.branch_id, tourRows);
      const items = page.hits.map((h) =>
        h.kind === 'tour'
          ? { kind: 'tour', upcoming: h.upcoming, tour: toTour(h.row, viewer, now, hours) }
          : { kind: 'appointment', upcoming: h.upcoming, appointment: toAppointment(h.row, viewer, now) },
      );
      return {
        items,
        has_more: page.has_more,
        next_cursor: page.next_cursor === null ? null : encodeCursor([...page.next_cursor, ts(asOf)]),
      };
    });
    return okList(c, result.items, { next_cursor: result.next_cursor, has_more: result.has_more, as_of: ts(asOf) });
  });

  return routes;
}
