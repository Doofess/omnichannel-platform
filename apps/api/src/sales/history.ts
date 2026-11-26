import type { MonthlyQuery, MonthlyReport, PurchaseHistory, PurchaseRow, PurchaseTotals } from '@omni/api-contract';
import { DomainError, ROLE } from '@omni/booking-domain';
import { sql } from 'drizzle-orm';
import { hasPermission, requirePermission } from '../auth/permissions.js';
import { currentTrainer, loadMember, loadViewer } from '../booking/load.js';
import type { ActorContext, Tx } from '../db/client.js';
import { InvalidRequestError } from '../http/problem.js';
import { assertNotHidden } from '../members/packages.js';

// Purchase history and monthly branch totals (plan 31, Task 6; D295). Both read `package_sales` only, so a later list
// change never alters them. Every query names the organization and branch of the route context, not only the row policy.
// The NIS fields leave a trainer's reply entirely (no key at all) because a trainer lacks history.read_amounts.

const MAX_MONTHS = 24;

type HistoryRow = {
  sale_id: string;
  source: string;
  kind: string;
  size: number;
  level: number | null;
  price_minor: string;
  sold_on: string;
  seller_id: string | null;
  seller_name: string | null;
  reason: string | null;
  partner_id: string | null;
  partner_name: string | null;
};

function scopeOf(actor: ActorContext): { org: string; branch: string } {
  if (actor.orgId === undefined || actor.branchId === undefined) throw new DomainError('FORBIDDEN');
  return { org: actor.orgId, branch: actor.branchId };
}

/**
 * Who reads a member's purchases: history.read_counts, never a member (their own history included), and a trainer only
 * for a current trainee, the rule of the package reads. A trainer is FORBIDDEN for any other member id, existing or not.
 */
async function assertMayReadPurchases(tx: Tx, actor: ActorContext, memberId: string): Promise<void> {
  if (actor.role === ROLE.member || !hasPermission(actor.role, 'history.read_counts')) throw new DomainError('FORBIDDEN');
  if (actor.role === ROLE.trainer) {
    const viewer = await loadViewer(tx, actor);
    if (viewer.staffId === null || (await currentTrainer(tx, memberId)) !== viewer.staffId) throw new DomainError('FORBIDDEN');
  }
  if ((await loadMember(tx, memberId)) === undefined) throw new DomainError('NOT_FOUND');
  await assertNotHidden(tx, memberId);
}

/** The member's sales, imports and free workouts, newest first, with the totals. A couples sale lists under both partners. */
export async function memberPurchases(tx: Tx, actor: ActorContext, memberId: string): Promise<PurchaseHistory> {
  await assertMayReadPurchases(tx, actor, memberId);
  const { org, branch } = scopeOf(actor);
  const withAmounts = hasPermission(actor.role, 'history.read_amounts');

  // A sale belongs to the member who bought it or, for a couples sale, to either partner of its couple: those are the
  // members its packages credit. (The packages themselves are not read: a receptionist's policy hides them.)
  const rows = await tx.execute<HistoryRow>(sql`
    select s.id::text as sale_id, s.source, s.kind, s.size::int as size, s.level::int as level,
           s.price_minor::text as price_minor, s.sold_on::text as sold_on,
           s.sold_by_staff_id::text as seller_id, case when st.id is not null then app.shown_name(st.name_he, st.name_en) end as seller_name, s.reason,
           pm.id::text as partner_id, case when pc.id is not null then app.shown_name(pc.name_he, pc.name_en) end as partner_name
    from app.package_sales s
    left join app.staff_members st on st.organization_id = s.organization_id and st.id = s.sold_by_staff_id
    left join app.couples cp
           on cp.organization_id = s.organization_id and cp.branch_id = s.branch_id and cp.id = s.couple_id
    left join app.member_records pm
           on pm.organization_id = s.organization_id and pm.branch_id = s.branch_id
          and pm.id = case when cp.member_a = ${memberId}::uuid then cp.member_b else cp.member_a end
    left join app.customers pc on pc.id = pm.customer_id
    where s.organization_id = ${org}::uuid and s.branch_id = ${branch}::uuid
      and (s.member_id = ${memberId}::uuid or cp.member_a = ${memberId}::uuid or cp.member_b = ${memberId}::uuid)
    order by s.sold_on desc, s.created_at desc, s.id desc`);

  const personal = { packages: 0, workouts: 0, total: 0 };
  const couples = { packages: 0, workouts: 0, total: 0 };
  const free = { personal: 0, couples: 0 };
  const sales: PurchaseRow[] = [];
  for (const r of rows) {
    const price = Number(r.price_minor);
    const kind = r.kind === 'couples' ? couples : personal;
    if (r.source === 'free_workout') free[r.kind === 'couples' ? 'couples' : 'personal'] += 1;
    else {
      kind.packages += 1;
      kind.workouts += r.size;
      kind.total += price;
    }
    sales.push({
      sale_id: r.sale_id,
      source: r.source,
      kind: r.kind,
      size: r.size,
      level: r.level,
      ...(withAmounts ? { price_minor: price } : {}),
      sold_on: r.sold_on,
      sold_by: r.seller_id === null ? null : { staff_id: r.seller_id, display_name: r.seller_name ?? '' },
      reason: r.reason,
      partner: r.partner_id === null || r.partner_name === null ? null : { member_id: r.partner_id, display_name: r.partner_name },
    });
  }
  const totalsOf = (t: typeof personal) => ({
    packages: t.packages,
    workouts: t.workouts,
    ...(withAmounts ? { total_minor: t.total } : {}),
  });
  const totals: PurchaseTotals = { personal: totalsOf(personal), couples: totalsOf(couples), free_workouts: free };
  return { sales, totals };
}

type MonthRow = {
  month: string;
  personal_packages: number;
  personal_total: string;
  couples_packages: number;
  couples_total: string;
  free_personal: number;
  free_couples: number;
};

/** Number of calendar months from the month of `from` to the month of `to` inclusive; both start `YYYY-MM`. */
function monthSpan(from: string, to: string): number {
  const index = (m: string) => Number(m.slice(0, 4)) * 12 + Number(m.slice(5, 7)) - 1;
  return index(to) - index(from) + 1;
}

/** The first day of a `YYYY-MM-DD` day or a `YYYY-MM` month. */
function firstDayOf(value: string): string {
  return value.length === 7 ? `${value}-01` : value;
}

/** The day itself for `YYYY-MM-DD`, the last day of the month for `YYYY-MM`. The contract has checked the shape. */
function lastDayOf(value: string): string {
  if (value.length > 7) return value;
  const last = new Date(Date.UTC(Number(value.slice(0, 4)), Number(value.slice(5, 7)), 0)).getUTCDate();
  return `${value}-${String(last).padStart(2, '0')}`;
}

/**
 * The branch's sales per month, every month the range from `from` to `to` touches, zeros included. Each of `from` and `to`
 * is a day or a month (S10, D518); the first and last month count only the days inside the range. A couples sale counts once.
 */
export async function monthlyTotals(tx: Tx, actor: ActorContext, query: MonthlyQuery): Promise<MonthlyReport> {
  requirePermission(actor.role, 'reports.branch_totals');
  const fromDay = firstDayOf(query.from);
  const toDay = lastDayOf(query.to);
  if (toDay < fromDay) throw new InvalidRequestError([{ field: 'to', message: 'Must not be before from.' }]);
  if (monthSpan(fromDay, toDay) > MAX_MONTHS) {
    throw new InvalidRequestError([{ field: 'to', message: `At most ${MAX_MONTHS} months.` }]);
  }
  const { org, branch } = scopeOf(actor);

  const rows = await tx.execute<MonthRow>(sql`
    with months as (
      select d::date as first_day, to_char(d, 'YYYY-MM') as month
      from generate_series(date_trunc('month', ${fromDay}::date)::date, ${toDay}::date, interval '1 month') d)
    select m.month,
           count(s.id) filter (where s.source in ('sale', 'import') and s.kind = 'personal')::int as personal_packages,
           coalesce(sum(s.price_minor) filter (where s.source in ('sale', 'import') and s.kind = 'personal'), 0)::text as personal_total,
           count(s.id) filter (where s.source in ('sale', 'import') and s.kind = 'couples')::int as couples_packages,
           coalesce(sum(s.price_minor) filter (where s.source in ('sale', 'import') and s.kind = 'couples'), 0)::text as couples_total,
           count(s.id) filter (where s.source = 'free_workout' and s.kind = 'personal')::int as free_personal,
           count(s.id) filter (where s.source = 'free_workout' and s.kind = 'couples')::int as free_couples
    from months m
    left join app.package_sales s
           on s.organization_id = ${org}::uuid and s.branch_id = ${branch}::uuid
          and s.sold_on >= greatest(m.first_day, ${fromDay}::date)
          and s.sold_on <= least((m.first_day + interval '1 month')::date - 1, ${toDay}::date)
    group by m.month
    order by m.month`);
  return {
    months: rows.map((r) => ({
      month: r.month,
      personal: { packages: r.personal_packages, total_minor: Number(r.personal_total) },
      couples: { packages: r.couples_packages, total_minor: Number(r.couples_total) },
      free_workouts: { personal: r.free_personal, couples: r.free_couples },
    })),
  };
}
