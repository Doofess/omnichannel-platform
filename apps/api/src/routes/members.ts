import { MemberListQuery, PHONE_E164, RegisterMemberBody } from '@omni/api-contract';
import { DomainError, PILOT_TIME_ZONE, localDateOf } from '@omni/booking-domain';
import { sql, type SQL } from 'drizzle-orm';
import { Hono } from 'hono';
import type { AppDeps, AppEnv } from '../app.js';
import { CURSOR_NAME_ID, decodeCursor, paginate, parseLimit } from '../booking/load.js';
import { withActor } from '../db/client.js';
import { idParam, jsonObject, parseBody, parseQuery, stringField } from '../http/body.js';
import { ok, okList } from '../http/respond.js';
import { runIdempotent } from '../ops/idempotency.js';
import { loadMemberView, loadMemberViews } from '../members/project.js';
import { registerMember } from '../members/register.js';
import { nowOf, ts } from './booking-read.js';

// Member list, member card and phone registration (plan 14, Task 4; DATA_MODEL_AND_API.md section 5.5).
// Who sees which member is the row policies' job (a trainer: trainees and members with an appointment with them);
// credit is projected in members/project.ts.

const STAFF = new Set(['trainer', 'consultant', 'receptionist', 'manager']);

export function memberRoutes(deps: AppDeps): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();

  routes.get('/branches/:branch_id/members', async (c) => {
    const actor = c.get('actor');
    if (!STAFF.has(actor.role)) throw new DomainError('STAFF_GRANT_REQUIRED');
    const query = parseQuery(c.req.query(), MemberListQuery);
    const limit = parseLimit(query.limit);
    const after = decodeCursor(query.cursor, CURSOR_NAME_ID);
    const now = nowOf(deps);
    const today = localDateOf(now, PILOT_TIME_ZONE);

    const result = await withActor(deps.db, actor, async (tx) => {
      const where: SQL[] = [];
      // `position` is a plain substring test, so % and _ in the search text are literal.
      if (query.search !== undefined && query.search !== '') {
        const term = query.search;
        where.push(
          sql`(position(lower(${term}::text) in lower(c.display_name)) > 0 or starts_with(m.phone_e164, ${term}::text))`,
        );
      }
      if (query.phone_e164 !== undefined) where.push(sql`m.phone_e164 = ${query.phone_e164}`);
      if (query.assigned_trainer_id !== undefined) where.push(sql`ta.trainer_staff_id = ${query.assigned_trainer_id}::uuid`);
      if (query.active !== undefined) where.push(sql`m.active = ${query.active === 'true'}`);
      if (after !== null) where.push(sql`(c.display_name, m.id) > (${after[0]!}::text, ${after[1]!}::uuid)`);
      const fetched = await loadMemberViews(
        tx,
        actor,
        where,
        sql`order by c.display_name, m.id limit ${limit + 1}`,
        today,
      );
      return paginate(fetched, limit, (m) => [m.display_name, m.id]);
    });
    return okList(c, result.rows, { next_cursor: result.next_cursor, has_more: result.has_more, as_of: ts(now) });
  });

  routes.get('/branches/:branch_id/members/:id', async (c) => {
    const actor = c.get('actor');
    const id = idParam(c);
    const today = localDateOf(nowOf(deps), PILOT_TIME_ZONE);
    const member = await withActor(deps.db, actor, (tx) => loadMemberView(tx, actor, id, today));
    return ok(c, member);
  });

  routes.post('/branches/:branch_id/members', async (c) => {
    const actor = c.get('actor');
    if (!STAFF.has(actor.role)) throw new DomainError('STAFF_GRANT_REQUIRED');
    const raw = await jsonObject(c);
    // By hand first: a malformed number is PHONE_INVALID, before the rest of the body is looked at.
    if (!PHONE_E164.test(stringField(raw, 'phone_e164'))) throw new DomainError('PHONE_INVALID');
    const body = parseBody(raw, RegisterMemberBody);
    return runIdempotent(c, 'member.register', body, async (tx) => {
      const today = localDateOf(nowOf(deps), PILOT_TIME_ZONE);
      return { status: 201, data: await registerMember(tx, actor, body, today) };
    });
  });

  return routes;
}
