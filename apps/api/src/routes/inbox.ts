import { InboxQuery } from '@omni/api-contract';
import { DomainError, formFromAccount, render, type Form, type Language, type TemplateKey } from '@omni/booking-domain';
import { sql } from 'drizzle-orm';
import { Hono } from 'hono';
import { Temporal } from 'temporal-polyfill';
import type { AppDeps, AppEnv } from '../app.js';
import { CURSOR_TS_ID, decodeCursor, paginate, parseLimit } from '../booking/load.js';
import { withActor, type Tx } from '../db/client.js';
import { idParam, parseQuery } from '../http/body.js';
import { ok, okList } from '../http/respond.js';
import { runIdempotent } from '../ops/idempotency.js';
import { instantParam, nowOf, ts } from './booking-read.js';

// Notification inbox (plan 4, Task 7; §5.7). The reader sees only their own rows (RLS). A row is visible from
// `shown_at = greatest(created_at, not_before)`: a held reminder is created early but appears when released, so the
// order, the cursor, `since` and the returned `created_at` all use shown_at. Text is rendered now, in the reader's
// current language and form of address (D173); template_args never leave the server. The target is not embedded: the
// client opens it through its own endpoint, which authorizes again (Review Focus 5).

const US = sql.raw(`'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'`);
export const SHOWN = sql`greatest(n.created_at, n.not_before)`;

export type Row = {
  id: string;
  kind: string;
  template_key: string;
  template_args: Record<string, unknown> | null;
  target_kind: string;
  target_id: string;
  shown_at: string;
  read_at: string | null;
  for_staff: boolean;
};
export type Reader = { language: Language; memberForm: Form; staffForm: Form };

const INSTANT_KEYS = new Set(['starts_at', 'from', 'to', 'period_start']);
function reviveArgs(args: Record<string, unknown> | null): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(args ?? {})) out[k] = INSTANT_KEYS.has(k) && typeof v === 'string' ? Temporal.Instant.from(v) : v;
  return out;
}

export const COLUMNS = sql`n.id::text as id, n.kind, n.template_key, n.template_args, n.target_kind, n.target_id::text as target_id,
  to_char(${SHOWN} at time zone 'UTC', ${US}) as shown_at,
  to_char(n.read_at at time zone 'UTC', ${US}) as read_at, n.recipient_staff_id is not null as for_staff`;

export async function loadReader(tx: Tx): Promise<Reader> {
  const rows = await tx.execute<{ lang: string | null; af: string | null; mf: string | null; sf: string | null }>(sql`
    select a.preferred_language as lang, a.form_of_address as af,
           (select c.form_of_address from app.member_records m join app.customers c on c.id = m.customer_id
            where m.id = app.actor_member_id()) as mf,
           (select s.form_of_address from app.staff_members s where s.id = app.actor_staff_id()) as sf
    from app.app_accounts a where a.id = app.ctx_account()`);
  const r = rows[0];
  return {
    language: r?.lang === 'en' ? 'en' : 'he',
    memberForm: formFromAccount(r?.af ?? r?.mf ?? null),
    staffForm: formFromAccount(r?.af ?? r?.sf ?? null),
  };
}

/** Key of a subject form: the two target kinds could in principle share an id, so the kind is part of the key. */
const subjectKey = (kind: string, id: string): string => `${kind}:${id}`;

/** The one member-facing template with words about someone else: the partner who booked (D149). */
const aboutPartner = (r: Row): boolean => r.template_key === 'couples_booked_by_partner';

/**
 * The member's form for staff text about an appointment, or about the member (D149); absent when the staff actor may not
 * see the member. For a member reader, the other partner's form on a couples_booked_by_partner notice.
 */
export async function subjectForms(tx: Tx, rows: readonly Row[]): Promise<Map<string, Form>> {
  const out = new Map<string, Form>();
  for (const [kind, fn] of [
    ['appointment', sql`app.notice_subject_form`],
    ['member', sql`app.member_notice_subject_form`],
  ] as const) {
    const targets = [
      ...new Set(rows.filter((r) => (r.for_staff || (kind === 'appointment' && aboutPartner(r))) && r.target_kind === kind).map((r) => r.target_id)),
    ];
    if (targets.length === 0) continue;
    const found = await tx.execute<{ id: string; form: string | null }>(sql`
      select t.id::text as id, ${fn}(t.id) as form
      from unnest(array[${sql.join(targets.map((t) => sql`${t}::uuid`), sql`, `)}]) as t(id)`);
    for (const f of found) if (f.form !== null) out.set(subjectKey(kind, f.id), formFromAccount(f.form));
  }
  return out;
}

export function project(row: Row, reader: Reader, subject: Map<string, Form>): Record<string, unknown> {
  let copy = { title: '', body: '' };
  try {
    copy = render(
      row.template_key as TemplateKey,
      reviveArgs(row.template_args) as never,
      { language: reader.language, form: row.for_staff ? reader.staffForm : reader.memberForm },
      (row.for_staff || aboutPartner(row)) && (row.target_kind === 'appointment' || row.target_kind === 'member')
        ? subject.get(subjectKey(row.target_kind, row.target_id))
        : undefined,
    );
  } catch {
    // a row whose template cannot be rendered stays listed (and markable as read) with empty text
  }
  return {
    id: row.id,
    kind: row.kind,
    title: copy.title,
    body: copy.body,
    target: { kind: row.target_kind, id: row.target_id },
    created_at: Temporal.Instant.from(row.shown_at).toString(),
    read_at: row.read_at === null ? null : Temporal.Instant.from(row.read_at).toString(),
  };
}

export function inboxRoutes(deps: AppDeps): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();

  routes.get('/branches/:branch_id/me/notifications', async (c) => {
    const actor = c.get('actor');
    const q = c.req.query();
    const query = parseQuery(q, InboxQuery);
    const limit = parseLimit(query.limit);
    const after = decodeCursor(query.cursor, CURSOR_TS_ID);
    const unreadRaw = query.unread_only;
    const since = instantParam(q, 'since', false);
    const now = nowOf(deps);

    const result = await withActor(deps.db, actor, async (tx) => {
      const where = [sql`n.visibility_state = 'visible'`, sql`n.not_before <= ${ts(now)}::timestamptz`];
      if (unreadRaw === 'true') where.push(sql`n.read_at is null`);
      if (since !== undefined) where.push(sql`${SHOWN} > ${ts(since)}::timestamptz`);
      if (after !== null) where.push(sql`(${SHOWN}, n.id) < (${after[0]!}::timestamptz, ${after[1]!}::uuid)`);
      const fetched = await tx.execute<Row>(sql`
        select ${COLUMNS} from app.notification_inbox n
        where ${sql.join(where, sql` and `)}
        order by ${SHOWN} desc, n.id desc
        limit ${limit + 1}`);
      const p = paginate(fetched, limit, (r) => [r.shown_at, r.id]);
      const reader = await loadReader(tx);
      const subject = await subjectForms(tx, p.rows);
      return { ...p, items: p.rows.map((r) => project(r, reader, subject)) };
    });
    // A worker transaction (≤ 60 s, transaction_timeout) stamps rows with its start and commits later: the next poll
    // starts two minutes back, and the client drops ids it already holds (Codex T7).
    return okList(c, result.items, {
      next_cursor: result.next_cursor,
      has_more: result.has_more,
      as_of: ts(now),
      next_since: ts(now.subtract({ minutes: 2 })),
    });
  });

  routes.get('/branches/:branch_id/me/notifications/:id', async (c) => {
    const actor = c.get('actor');
    const id = idParam(c);
    const now = nowOf(deps);
    const item = await withActor(deps.db, actor, async (tx) => {
      const rows = await tx.execute<Row>(sql`
        select ${COLUMNS} from app.notification_inbox n
        where n.id = ${id}::uuid and n.visibility_state = 'visible' and n.not_before <= ${ts(now)}::timestamptz`);
      const row = rows[0];
      if (row === undefined) throw new DomainError('NOT_FOUND');
      return project(row, await loadReader(tx), await subjectForms(tx, [row]));
    });
    return ok(c, item);
  });

  routes.post('/branches/:branch_id/me/notifications/:id/read', async (c) => {
    const id = idParam(c);
    return runIdempotent(c, 'me.notification_read', { id }, async (tx) => {
      const now = nowOf(deps);
      // RLS limits the update to the reader's own rows: another reader's id matches nothing.
      const rows = await tx.execute<{ read_at: string }>(sql`
        update app.notification_inbox n
        set read_at = coalesce(n.read_at, ${ts(now)}::timestamptz)
        where n.id = ${id}::uuid and n.visibility_state = 'visible' and n.not_before <= ${ts(now)}::timestamptz
        returning to_char(n.read_at at time zone 'UTC', ${US}) as read_at`);
      const row = rows[0];
      if (row === undefined) throw new DomainError('NOT_FOUND');
      return { status: 200, data: { id, read_at: Temporal.Instant.from(row.read_at).toString() } };
    });
  });

  return routes;
}
