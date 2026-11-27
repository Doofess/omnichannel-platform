import { ActivityQuery, type ActivityItem, type CreditRequest } from '@omni/api-contract';
import { DomainError } from '@omni/booking-domain';
import { sql, type SQL } from 'drizzle-orm';
import { Hono } from 'hono';
import { Temporal } from 'temporal-polyfill';
import type { AppDeps, AppEnv } from '../app.js';
import { CURSOR_TS_ID, decodeCursor, loadViewer, paginate, parseLimit } from '../booking/load.js';
import { selectCreditRequests, toRequest, type CreditRequestRow } from '../credit-requests/list.js';
import { withActor, type Tx } from '../db/client.js';
import { parseQuery } from '../http/body.js';
import { ok, okList } from '../http/respond.js';
import { COLUMNS, SHOWN, loadReader, project, subjectForms, type Row } from './inbox.js';
import { nowOf, ts } from './booking-read.js';

// The Activity feed (S17, S34, D529). The reader's notices (the rows /me/notifications lists) and the credit requests the
// acting role may see (staff only: the row policy of credit_requests decides, D380) are one list, newest first by `at`,
// keyset on (at, id). `at` is a notice's shown time, a request's created_at while open and its decided_at once decided.
// A notice about a request in the request set is folded into that request's row: its unread ids are `notice_ids`, and the
// row needs attention while any is unread. A notice whose request is not in the set (hidden from the acting role,
// withdrawn, another branch) stays a notice row. A request needs attention while the acting role may decide it.
//
// The page is ranked in one statement run under the actor (every table is read through its row policy, and the
// organization and branch are named in each subquery anyway). The rows it picks are then read in full by id: the notices
// through the inbox's own projection (the text is rendered now, in the reader's language and form of address, D173) and
// the requests through the credit-request reader, so a card here is the card the requests API returns.

const US = sql.raw(`'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'`);
const COUNT_CAP = 100;

type Scope = { orgId: string; branchId: string; now: string; staffId: string | null; requests: boolean };
type Key = { type: 'notice' | 'request'; id: string; at: string; attention: boolean; notice_ids: string[] };

/**
 * The shared common table expressions: `req`, `nt`, `folded` and `items` (one row per feed item). With [unreadOnly]
 * (the count), `nt` holds only unread notices: a read notice never needs attention and is never folded, so the count is
 * the same while the poll that runs every minute on each client reads no notice history.
 */
function itemsSql(s: Scope, unreadOnly = false): SQL {
  return sql`
    req as (
      select r.id, r.kind, r.state,
             case when r.state = 'open' then r.created_at else coalesce(r.decided_at, r.created_at) end as at,
             r.state = 'open' and r.requested_by_staff_id is distinct from ${s.staffId}::uuid
               and ((r.kind = 'free_workout' and coalesce((select app.actor_can('requests.decide_free_workout')), false))
                 or (r.kind = 'no_charge_cancel' and coalesce((select app.actor_can('requests.decide_no_charge')), false))) as decidable
      from app.credit_requests r
      where ${s.requests}::boolean
        and r.organization_id = ${s.orgId}::uuid and r.branch_id = ${s.branchId}::uuid
        and r.state in ('open', 'approved', 'rejected')
    ),
    nt as (
      select n.id, ${SHOWN} as at, n.read_at is null as unread,
             case when n.target_kind = 'credit_request' then n.target_id end as req_id
      from app.notification_inbox n
      where n.organization_id = ${s.orgId}::uuid and n.branch_id = ${s.branchId}::uuid
        and n.visibility_state = 'visible' and n.not_before <= ${s.now}::timestamptz
        ${unreadOnly ? sql`and n.read_at is null` : sql``}
    ),
    folded as (
      select nt.req_id, array_agg(nt.id order by nt.at desc, nt.id desc) as ids
      from nt join req on req.id = nt.req_id
      where nt.unread
      group by nt.req_id
    ),
    items as (
      select 'request'::text as type, req.id, req.at, (req.decidable or f.ids is not null) as attention,
             coalesce(f.ids, '{}'::uuid[]) as notice_ids
      from req left join folded f on f.req_id = req.id
      union all
      select 'notice'::text, nt.id, nt.at, nt.unread, '{}'::uuid[]
      from nt
      where nt.req_id is null or not exists (select 1 from req where req.id = nt.req_id)
    )`;
}

const idList = (ids: readonly string[]): SQL => sql.join(ids.map((i) => sql`${i}::uuid`), sql`, `);

export function activityRoutes(deps: AppDeps): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();

  /** The acting role's scope for the feed: the branch, the clock, and whether requests are part of it. */
  async function scopeOf(tx: Tx, actor: AppEnv['Variables']['actor'], now: Temporal.Instant): Promise<Scope> {
    if (actor.orgId === undefined || actor.branchId === undefined) throw new DomainError('FORBIDDEN');
    const viewer = await loadViewer(tx, actor);
    return {
      orgId: actor.orgId,
      branchId: actor.branchId,
      now: ts(now),
      staffId: viewer.staffId,
      requests: actor.role !== 'member' && actor.role !== 'account' && viewer.staffId !== null,
    };
  }

  routes.get('/branches/:branch_id/me/activity', async (c) => {
    const actor = c.get('actor');
    const query = parseQuery(c.req.query(), ActivityQuery);
    const limit = parseLimit(query.limit);
    const after = decodeCursor(query.cursor, CURSOR_TS_ID);
    const filter = query.filter ?? 'all';
    const now = nowOf(deps);

    const result = await withActor(deps.db, actor, async (tx) => {
      const scope = await scopeOf(tx, actor, now);
      const where: SQL[] = [sql`true`];
      if (filter === 'unread') where.push(sql`i.attention`);
      if (filter === 'requests') where.push(sql`i.type = 'request'`);
      if (after !== null) where.push(sql`(i.at, i.id) < (${after[0]!}::timestamptz, ${after[1]!}::uuid)`);
      const fetched = await tx.execute<Key>(sql`
        with ${itemsSql(scope)}
        select i.type, i.id::text as id, to_char(i.at at time zone 'UTC', ${US}) as at, i.attention,
               i.notice_ids::text[] as notice_ids
        from items i
        where ${sql.join(where, sql` and `)}
        order by i.at desc, i.id desc
        limit ${limit + 1}`);
      const p = paginate(fetched, limit, (r) => [r.at, r.id]);

      const noticeIds = p.rows.filter((r) => r.type === 'notice').map((r) => r.id);
      const requestIds = p.rows.filter((r) => r.type === 'request').map((r) => r.id);
      const notices = new Map<string, Record<string, unknown>>();
      if (noticeIds.length > 0) {
        const rows = await tx.execute<Row>(sql`
          select ${COLUMNS} from app.notification_inbox n
          where n.organization_id = ${scope.orgId}::uuid and n.branch_id = ${scope.branchId}::uuid
            and n.visibility_state = 'visible' and n.not_before <= ${scope.now}::timestamptz
            and n.id in (${idList(noticeIds)})`);
        const reader = await loadReader(tx);
        const subject = await subjectForms(tx, rows);
        for (const r of rows) notices.set(r.id, project(r, reader, subject));
      }
      const requests = new Map<string, CreditRequest>();
      if (requestIds.length > 0) {
        const rows = await tx.execute<CreditRequestRow>(
          selectCreditRequests(
            sql`r.organization_id = ${scope.orgId}::uuid and r.branch_id = ${scope.branchId}::uuid and r.id in (${idList(requestIds)})`,
            sql``,
          ),
        );
        for (const r of rows) requests.set(r.id, toRequest(r));
      }
      // a row that changed between the two reads (a notice withdrawn, a request closed out of view) is left out of the page
      const out: ActivityItem[] = [];
      for (const k of p.rows) {
        const notice = k.type === 'notice' ? (notices.get(k.id) ?? null) : null;
        const request = k.type === 'request' ? (requests.get(k.id) ?? null) : null;
        if (notice === null && request === null) continue;
        out.push({
          type: k.type,
          id: k.id,
          at: Temporal.Instant.from(k.at).toString(),
          attention: k.attention,
          notice: notice as ActivityItem['notice'],
          request,
          notice_ids: k.notice_ids,
        });
      }
      return { ...p, items: out };
    });
    return okList(c, result.items, { next_cursor: result.next_cursor, has_more: result.has_more, as_of: ts(now) });
  });

  routes.get('/branches/:branch_id/me/activity/count', async (c) => {
    const actor = c.get('actor');
    const now = nowOf(deps);
    const count = await withActor(deps.db, actor, async (tx) => {
      const scope = await scopeOf(tx, actor, now);
      const rows = await tx.execute<{ n: number }>(sql`
        with ${itemsSql(scope, true)}
        select count(*)::int as n from (select 1 from items i where i.attention limit ${COUNT_CAP}) c`);
      return rows[0]?.n ?? 0;
    });
    return ok(c, { count });
  });

  return routes;
}
