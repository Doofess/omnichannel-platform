import type { Member } from '@omni/api-contract';
import { DomainError, creditSummary, memberActiveOn, type FundingPackage } from '@omni/booking-domain';
import { sql, type SQL } from 'drizzle-orm';
import { Temporal } from 'temporal-polyfill';
import type { ActorContext, Tx } from '../db/client.js';
import { loadViewer, memberDirectory, type Viewer } from '../booking/load.js';

// The Member card (plan 14, section 5.5). Every query runs inside withActor, so RLS decides which members and which
// packages the actor sees; this file only decides what part of a visible member is shown (credit, D133).

export type MemberCardRow = {
  id: string;
  branch_id: string;
  display_name: string;
  form_of_address: string | null;
  phone_e164: string;
  active: boolean;
  membership_expires_on: string | null;
  admission_state: string;
  version: number;
  trainer_id: string | null;
  trainer_name: string | null;
};

export const MEMBER_COLUMNS = sql`m.id::text as id, m.branch_id::text as branch_id, c.display_name, c.form_of_address,
  m.phone_e164, m.active, m.membership_expires_on::text as membership_expires_on, m.admission_state,
  m.version::int as version, ta.trainer_staff_id::text as trainer_id,
  (select s.display_name from app.staff_members s where s.id = ta.trainer_staff_id) as trainer_name`;

/** The member's customer and current trainer assignment (database clock), the base of every member query. */
export const MEMBER_FROM = sql`app.member_records m
  join app.customers c on c.id = m.customer_id
  left join lateral (
    select a.trainer_staff_id from app.trainer_assignments a
    where a.member_id = m.id and a.valid_from <= now() and (a.valid_until is null or a.valid_until > now())
    order by a.valid_from desc limit 1) ta on true`;

/** The wire body of a member; `credit` is null where the actor may not see it. */
export function projectMember(
  row: MemberCardRow,
  today: Temporal.PlainDate,
  credit: Member['credit'],
): Member {
  const expiry = row.membership_expires_on === null ? null : Temporal.PlainDate.from(row.membership_expires_on);
  return {
    id: row.id,
    branch_id: row.branch_id,
    display_name: row.display_name,
    form_of_address: row.form_of_address,
    phone_e164: row.phone_e164,
    active: row.active,
    membership_expires_on: row.membership_expires_on,
    membership_current: expiry === null || Temporal.PlainDate.compare(today, expiry) <= 0,
    bookable: memberActiveOn({ active: row.active, membershipExpiresOn: expiry }, today),
    admission_state: row.admission_state,
    assigned_trainer:
      row.trainer_id === null ? null : { staff_id: row.trainer_id, display_name: row.trainer_name ?? '' },
    credit,
    version: row.version,
  };
}

/** Whether the viewer may see this member's package credit: not a receptionist; a trainer only for their own trainee. */
function seesCredit(viewer: Viewer, row: MemberCardRow): boolean {
  switch (viewer.role) {
    case 'member':
      return viewer.memberId === row.id;
    case 'trainer':
      return viewer.staffId !== null && viewer.staffId === row.trainer_id;
    case 'consultant':
    case 'manager':
      return true;
    default:
      return false;
  }
}

/** Member rows (already ordered and limited by `tail`) projected for the actor, with credit in two batched reads. */
export async function loadMemberViews(
  tx: Tx,
  actor: ActorContext,
  where: readonly SQL[],
  tail: SQL,
  today: Temporal.PlainDate,
): Promise<Member[]> {
  const viewer = await loadViewer(tx, actor);
  const rows = await tx.execute<MemberCardRow>(sql`
    select ${MEMBER_COLUMNS} from ${MEMBER_FROM}
    where ${where.length === 0 ? sql`true` : sql.join([...where], sql` and `)}
    ${tail}`);
  // A member reads only themselves, whatever the row policies show.
  const visible = rows.filter((r) => viewer.role !== 'member' || viewer.memberId === r.id);
  // A member cannot read staff rows; their own trainer's name comes from the member provider directory (definer).
  if (viewer.role === 'member' && visible.some((r) => r.trainer_id !== null && r.trainer_name === null)) {
    const names = new Map((await memberDirectory(tx)).map((d) => [d.staff_id, d.display_name]));
    for (const r of visible) if (r.trainer_id !== null && r.trainer_name === null) r.trainer_name = names.get(r.trainer_id) ?? null;
  }
  const withCredit = visible.filter((r) => seesCredit(viewer, r));
  const credit = await creditOf(tx, withCredit.map((r) => r.id), today);
  return visible.map((r) => projectMember(r, today, credit.get(r.id) ?? null));
}

async function creditOf(tx: Tx, ids: readonly string[], today: Temporal.PlainDate): Promise<Map<string, NonNullable<Member['credit']>>> {
  const out = new Map<string, NonNullable<Member['credit']>>();
  if (ids.length === 0) return out;
  const list = sql.join(ids.map((i) => sql`${i}::uuid`), sql`, `);
  const packages = await tx.execute<{ member_id: string; id: string; count: number; used: number; expires_on: string | null }>(sql`
    select p.member_id::text as member_id, p.id::text as id, p.count::int as count, p.used::int as used,
           p.expires_on::text as expires_on
    from app.workout_packages p where p.member_id in (${list})`);
  const overrides = await tx.execute<{ member_id: string; n: number }>(sql`
    select l.member_id::text as member_id,
           (count(*) filter (where l.entry_kind = 'override_consume')
            - count(*) filter (where l.entry_kind = 'override_return'))::int as n
    from app.credit_ledger l
    where l.member_id in (${list}) and l.entry_kind in ('override_consume', 'override_return')
    group by l.member_id`);
  const byMember = new Map<string, FundingPackage[]>();
  for (const p of packages) {
    const entry: FundingPackage = {
      id: p.id,
      kind: 'personal',
      count: p.count,
      used: p.used,
      expiresOn: p.expires_on === null ? null : Temporal.PlainDate.from(p.expires_on),
      purchasedAt: null,
    };
    byMember.set(p.member_id, [...(byMember.get(p.member_id) ?? []), entry]);
  }
  const overrideCount = new Map(overrides.map((o) => [o.member_id, o.n]));
  for (const id of ids) {
    const s = creditSummary(byMember.get(id) ?? [], today);
    out.set(id, { available: s.available, expired_unused: s.expiredUnused, override_consumptions: overrideCount.get(id) ?? 0 });
  }
  return out;
}

/** One member as the actor may see them; an id the actor may not see is NOT_FOUND. */
export async function loadMemberView(tx: Tx, actor: ActorContext, memberId: string, today: Temporal.PlainDate): Promise<Member> {
  const [view] = await loadMemberViews(tx, actor, [sql`m.id = ${memberId}::uuid`], sql`limit 1`, today);
  if (view === undefined) throw new DomainError('NOT_FOUND');
  return view;
}
