import { can } from '@omni/booking-domain';
import { sql, type SQL } from 'drizzle-orm';
import { Temporal } from 'temporal-polyfill';
import { selectAppointments, type AppointmentRow } from '../booking/load.js';
import type { ActingRole, Tx } from '../db/client.js';
import { INVISIBLE_MARKS, typedPhonePrefix } from '../members/search.js';
import { selectTours, type TourRow } from '../tours/load.js';

// Appointment search (S31, D538, D539): the matching, the merge of the two tables and the paging. Visibility is not decided
// here: selectAppointments and selectTours run inside withActor, so row security (D380, D408) limits what can match, and
// the acting role only decides which arms are tried (the staff-only arms, and the tours at all).

/** One hit: the part it is in and the row. `upcoming` is true in the upcoming part. */
export type SearchHitRow =
  | { kind: 'appointment'; upcoming: boolean; row: AppointmentRow }
  | { kind: 'tour'; upcoming: boolean; row: TourRow };

export type SearchPage = { hits: SearchHitRow[]; next_cursor: string[] | null; has_more: boolean };

export type SearchQuery = {
  /** The term as `searchTerm` returns it (2 to 100 characters). */
  term: string;
  role: ActingRole;
  /** The first page's clock: every page judges upcoming and past at this instant (C10). */
  asOf: Temporal.Instant;
  /** The API clock now, for the credit's expiry flag and the 90-day erase of a tour's guest. */
  now: Temporal.Instant;
  /** The cursor before its as_of: [part, starts_at, id]; starts_at and id are empty for the past part from its start. */
  after: string[] | null;
  limit: number;
};

type Part = 'u' | 'p';

/** A plain substring test over a name without its invisible marks, so `%` and `_` are literal (as the members list does). */
const nameHas = (term: string, column: SQL): SQL =>
  sql`position(lower(${term}::text) in lower(translate(coalesce(${column}, ''), ${INVISIBLE_MARKS}::text, ''))) > 0`;

/** A stored phone starts with the term, or with the phone the term stands for when typed as people write one (D480, D490). */
function phoneHas(term: string, column: SQL): SQL {
  const typed = typedPhonePrefix(term);
  const byTyped = typed === null || typed === term ? sql`` : sql` or starts_with(${column}, ${typed}::text)`;
  return sql`(starts_with(${column}, ${term}::text)${byTyped})`;
}

/** What an appointment matches: the provider's names and the type's names for every role; for staff, the member too. */
export function appointmentMatch(term: string, role: ActingRole): SQL {
  const arms: SQL[] = [
    // the provider's own names where the role may read the staff row, else the display name the member directory gives
    sql`exists (select 1 from app.staff_members sm where sm.id = a.provider_staff_id
        and (${nameHas(term, sql`sm.name_he`)} or ${nameHas(term, sql`sm.name_en`)}))`,
    sql`exists (select 1 from dir d where d.staff_id = a.provider_staff_id and ${nameHas(term, sql`d.display_name`)})`,
    nameHas(term, sql`a.type_name_he_snapshot`),
    nameHas(term, sql`a.type_name_en_snapshot`),
  ];
  if (role !== 'member' && role !== 'account') {
    // An all-digit term also matches the gym number by prefix (D286, D539). It is digits only, so it holds no LIKE wildcard.
    const byNumber = /^[0-9]+$/.test(term) ? sql` or cn.client_number like ${term + '%'}` : sql``;
    arms.push(sql`exists (select 1 from app.member_records m
        join app.customers c on c.id = m.customer_id
        left join app.customer_numbers cn on cn.customer_id = c.id
        where m.id in (a.member_id, a.partner_member_id)
          and (${nameHas(term, sql`c.name_he`)} or ${nameHas(term, sql`c.name_en`)} or ${phoneHas(term, sql`m.phone_e164`)}${byNumber}))`);
  }
  return sql`(${sql.join(arms, sql` or `)})`;
}

/** What a tour matches: the guest's name and phone while kept, and the giver's names. Never an erased tour (D398). */
export function tourMatch(term: string): SQL {
  return sql`(not e.erased and (${nameHas(term, sql`t.guest_name`)} or ${phoneHas(term, sql`t.guest_phone_e164`)}
      or exists (select 1 from app.staff_members sm where sm.id = t.giver_staff_id
        and (${nameHas(term, sql`sm.name_he`)} or ${nameHas(term, sql`sm.name_en`)}))))`;
}

const startsOf = (h: SearchHitRow): Temporal.Instant => Temporal.Instant.from(h.row.starts_at);

/** (starts_at, id) order, ascending for the upcoming part and descending for the past part. */
function compare(part: Part): (a: SearchHitRow, b: SearchHitRow) => number {
  const sign = part === 'u' ? 1 : -1;
  return (a, b) => {
    const t = Temporal.Instant.compare(startsOf(a), startsOf(b));
    if (t !== 0) return sign * t;
    return sign * (a.row.id < b.row.id ? -1 : a.row.id > b.row.id ? 1 : 0);
  };
}

/**
 * One page of the search: the upcoming part (ends after `asOf`, soonest first), then the past part (ended at or before it,
 * most recent first), each merged across appointments and tours by (starts_at, id). `limit + 1` rows are read so that the
 * extra one says whether anything is left in either part.
 */
export async function searchAppointments(tx: Tx, q: SearchQuery): Promise<SearchPage> {
  const mayTours = q.role !== 'account' && can(q.role, 'tours.read');
  const asOf = q.asOf.toString();
  const startPart: Part = q.after?.[0] === 'p' ? 'p' : 'u';
  const want = q.limit + 1;
  const rows: SearchHitRow[] = [];
  for (const part of ['u', 'p'] as const) {
    if (part === 'u' && startPart === 'p') continue;
    const need = want - rows.length;
    if (need <= 0) break;
    const position = part === startPart && q.after !== null && q.after[1] !== '' ? [q.after[1]!, q.after[2]!] : null;
    const upcoming = part === 'u';
    const order = upcoming ? 'asc' : 'desc';
    const appointments = await selectAppointments(tx, {
      asOf: q.now,
      where: [
        sql`a.status = 'confirmed'`,
        upcoming ? sql`a.ends_at > ${asOf}::timestamptz` : sql`a.ends_at <= ${asOf}::timestamptz`,
        appointmentMatch(q.term, q.role),
      ],
      order,
      after: position,
      limit: need,
    });
    const tours = mayTours
      ? await selectTours(tx, {
          asOf: q.now,
          where: [
            sql`t.status = 'confirmed'`,
            upcoming ? sql`t.ends_at > ${asOf}::timestamptz` : sql`t.ends_at <= ${asOf}::timestamptz`,
            tourMatch(q.term),
          ],
          order,
          after: position,
          limit: need,
        })
      : [];
    const merged: SearchHitRow[] = [
      ...appointments.map((row): SearchHitRow => ({ kind: 'appointment', upcoming, row })),
      ...tours.map((row): SearchHitRow => ({ kind: 'tour', upcoming, row })),
    ].sort(compare(part));
    rows.push(...merged.slice(0, need));
  }
  const hits = rows.slice(0, q.limit);
  const last = hits[hits.length - 1];
  const hasMore = rows.length > q.limit;
  return {
    hits,
    has_more: hasMore,
    next_cursor: hasMore && last !== undefined ? [last.upcoming ? 'u' : 'p', last.row.starts_at, last.row.id] : null,
  };
}
