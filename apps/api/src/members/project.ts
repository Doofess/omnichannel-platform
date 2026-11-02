import type { CouplePartner, Member } from '@omni/api-contract';
import { DomainError, ROLE, creditSummary, memberActiveOn, type FundingPackage } from '@omni/booking-domain';
import { sql, type SQL } from 'drizzle-orm';
import { Temporal } from 'temporal-polyfill';
import { seesCounsellingCredit, seesWorkoutCredit } from '../auth/permissions.js';
import type { ActingRole, ActorContext, Tx } from '../db/client.js';
import { loadViewer, memberDirectory, packageKindOf, type Viewer } from '../booking/load.js';

// The Member card (plan 14, section 5.5). Every query runs inside withActor, so RLS decides which members and which
// packages the actor sees; this file only decides what part of a visible member is shown (credit, D133).

export type MemberCardRow = {
  id: string;
  branch_id: string;
  display_name: string;
  form_of_address: string | null;
  phone_e164: string;
  /**
   * The client ID number (D286). Read through app.customer_numbers, whose policies show it to staff only, so it is null
   * for a member viewer; `projectMember` also leaves it out unless the viewer is staff.
   */
  client_number?: string | null;
  active: boolean;
  membership_expires_on: string | null;
  admission_state: string;
  version: number;
  trainer_id: string | null;
  trainer_name: string | null;
  /** The current consultant (plan 21); null when none, or when the actor cannot read the assignment. */
  consultant_id: string | null;
  consultant_name: string | null;
  couple_id: string | null;
};

export const MEMBER_COLUMNS = sql`m.id::text as id, m.branch_id::text as branch_id, c.display_name, c.form_of_address,
  m.phone_e164, cn.client_number, m.active, m.membership_expires_on::text as membership_expires_on, m.admission_state,
  m.version::int as version, ta.trainer_staff_id::text as trainer_id,
  (select s.display_name from app.staff_members s where s.id = ta.trainer_staff_id) as trainer_name,
  ca.consultant_staff_id::text as consultant_id,
  (select s.display_name from app.staff_members s where s.id = ca.consultant_staff_id) as consultant_name,
  m.couple_id::text as couple_id`;

/** The member's customer and current trainer assignment (database clock), the base of every member query. */
export const MEMBER_FROM = sql`app.member_records m
  join app.customers c on c.id = m.customer_id
  left join app.customer_numbers cn on cn.customer_id = c.id
  left join lateral (
    select a.trainer_staff_id from app.trainer_assignments a
    where a.member_id = m.id and a.valid_from <= now() and (a.valid_until is null or a.valid_until > now())
    order by a.valid_from desc limit 1) ta on true
  left join lateral (
    select c2.consultant_staff_id from app.consultant_assignments c2
    where c2.member_id = m.id and c2.valid_from <= now() and (c2.valid_until is null or c2.valid_until > now())
    order by c2.valid_from desc limit 1) ca on true`;

/**
 * Credit over the member's personal, couples (plan 15) and counselling (plan 21) packages; each is null where the actor
 * may not see it.
 */
export type CreditPair = { credit: Member['credit']; couplesCredit: Member['credit']; counsellingCredit: Member['credit'] };

/** Who is looking: an account acting as member, or any staff role. Decided by the acting role, never by the account. */
export type MemberViewer = 'staff' | 'member';

/** The viewer kind of an acting role: `member` is a member viewer, every other role is staff. */
export const viewerOf = (role: ActingRole): MemberViewer => (role === 'member' ? 'member' : 'staff');

/**
 * The wire body of a member; the credits are null where the actor may not see them. `partner` is the live partner's name,
 * which a member viewer gets only from app.member_partner() (D225). `client_number` is in the body only for a staff
 * viewer (D286): for a member the key is absent, not null.
 */
export function projectMember(
  row: MemberCardRow,
  today: Temporal.PlainDate,
  credits: CreditPair,
  partner: CouplePartner | null,
  openCoupleRequest: Member['open_couple_request'],
  viewer: MemberViewer,
): Member {
  const expiry = row.membership_expires_on === null ? null : Temporal.PlainDate.from(row.membership_expires_on);
  return {
    id: row.id,
    branch_id: row.branch_id,
    display_name: row.display_name,
    form_of_address: row.form_of_address,
    phone_e164: row.phone_e164,
    ...(viewer === 'staff' && typeof row.client_number === 'string' ? { client_number: row.client_number } : {}),
    active: row.active,
    membership_expires_on: row.membership_expires_on,
    membership_current: expiry === null || Temporal.PlainDate.compare(today, expiry) <= 0,
    bookable: memberActiveOn({ active: row.active, membershipExpiresOn: expiry }, today),
    admission_state: row.admission_state,
    assigned_trainer:
      row.trainer_id === null ? null : { staff_id: row.trainer_id, display_name: row.trainer_name ?? '' },
    credit: credits.credit,
    couples_credit: credits.couplesCredit,
    counselling_credit: credits.counsellingCredit,
    assigned_consultant:
      row.consultant_id === null ? null : { staff_id: row.consultant_id, display_name: row.consultant_name ?? '' },
    couple_id: row.couple_id,
    partner,
    open_couple_request: openCoupleRequest,
    version: row.version,
  };
}

/** Whether the viewer may see this member's personal and couples credit: not a receptionist; a trainer only for their own trainee. */
function seesCredit(viewer: Viewer, row: MemberCardRow): boolean {
  switch (viewer.role) {
    case 'member':
      return viewer.memberId === row.id;
    case ROLE.trainer:
      return viewer.staffId !== null && viewer.staffId === row.trainer_id;
    default:
      return seesWorkoutCredit(viewer.role);
  }
}

/** Whether the viewer may see this member's counselling credit (ruling 4): receptionists, consultants, managers and the member; not trainers. */
function seesCounselling(viewer: Viewer, row: MemberCardRow): boolean {
  switch (viewer.role) {
    case 'member':
      return viewer.memberId === row.id;
    default:
      return seesCounsellingCredit(viewer.role);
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
  const withCredit = visible.filter((r) => seesCredit(viewer, r) || seesCounselling(viewer, r));
  const credit = await creditOf(tx, withCredit.map((r) => r.id), today);
  const partners = await partnersOf(tx, viewer, visible);
  const requests = await openRequestsOf(tx, viewer, visible);
  return visible.map((r) => {
    const all = credit.get(r.id);
    const pair: CreditPair =
      all === undefined
        ? { credit: null, couplesCredit: null, counsellingCredit: null }
        : {
            credit: seesCredit(viewer, r) ? all.credit : null,
            couplesCredit: seesCredit(viewer, r) ? all.couplesCredit : null,
            counsellingCredit: seesCounselling(viewer, r) ? all.counsellingCredit : null,
          };
    return projectMember(r, today, pair, partners.get(r.id) ?? null, requests.get(r.id) ?? null, viewerOf(viewer.role));
  });
}

/**
 * The live partner of each linked member. A member viewer never reads the partner's card, customer or packages (D225):
 * the name comes only from app.member_partner() (definer), and only for themselves. Staff read both members normally.
 */
async function partnersOf(tx: Tx, viewer: Viewer, rows: readonly MemberCardRow[]): Promise<Map<string, CouplePartner>> {
  const out = new Map<string, CouplePartner>();
  const linked = rows.filter((r) => r.couple_id !== null);
  if (linked.length === 0) return out;
  if (viewer.role === 'member') {
    const [p] = await tx.execute<{ member_id: string; display_name: string }>(sql`
      select member_id::text as member_id, display_name from app.member_partner()`);
    if (p !== undefined && viewer.memberId !== null) {
      out.set(viewer.memberId, { member_id: p.member_id, display_name: p.display_name });
    }
    return out;
  }
  const list = sql.join(linked.map((r) => sql`${r.id}::uuid`), sql`, `);
  const found = await tx.execute<{ member_id: string; partner_id: string; display_name: string }>(sql`
    select m.id::text as member_id, p.id::text as partner_id, c.display_name
    from app.member_records m
    join app.member_records p
      on p.organization_id = m.organization_id and p.branch_id = m.branch_id and p.couple_id = m.couple_id and p.id <> m.id
    join app.customers c on c.id = p.customer_id
    where m.id in (${list})`);
  for (const f of found) out.set(f.member_id, { member_id: f.partner_id, display_name: f.display_name });
  return out;
}

/**
 * The open, unexpired link request naming each member (plan 21), for staff only: a member reads theirs from
 * `GET /me/couple-requests`, and a trainer has no policy on the table. An open row past `expires_at` counts as expired
 * (ruling 8). The other member's name is read as the staff actor, like the partner's.
 */
async function openRequestsOf(
  tx: Tx,
  viewer: Viewer,
  rows: readonly MemberCardRow[],
): Promise<Map<string, NonNullable<Member['open_couple_request']>>> {
  const out = new Map<string, NonNullable<Member['open_couple_request']>>();
  if (viewer.role === 'member' || rows.length === 0) return out;
  const list = sql.join(rows.map((r) => sql`${r.id}::uuid`), sql`, `);
  const found = await tx.execute<{
    id: string;
    version: number;
    expires_at: string;
    member_id: string;
    other_id: string;
    other_name: string;
    other_form: string | null;
    this_answer: string | null;
    other_answer: string | null;
  }>(sql`
    select r.id::text as id, r.version::int as version,
           to_char(r.expires_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as expires_at,
           m.id::text as member_id, o.id::text as other_id, oc.display_name as other_name, oc.form_of_address as other_form,
           case when r.member_a = m.id then r.a_answer else r.b_answer end as this_answer,
           case when r.member_a = m.id then r.b_answer else r.a_answer end as other_answer
    from app.couple_link_requests r
    join app.member_records m on m.id in (r.member_a, r.member_b)
    join app.member_records o on o.id = case when r.member_a = m.id then r.member_b else r.member_a end
    join app.customers oc on oc.id = o.customer_id
    where m.id in (${list}) and r.state = 'open' and r.expires_at > now()`);
  for (const f of found) {
    out.set(f.member_id, {
      id: f.id,
      other_member_id: f.other_id,
      other_display_name: f.other_name,
      other_form_of_address: f.other_form,
      this_answer: f.this_answer,
      other_answer: f.other_answer,
      expires_at: f.expires_at,
      version: f.version,
    });
  }
  return out;
}

async function creditOf(tx: Tx, ids: readonly string[], today: Temporal.PlainDate): Promise<Map<string, CreditPair>> {
  const out = new Map<string, CreditPair>();
  if (ids.length === 0) return out;
  const list = sql.join(ids.map((i) => sql`${i}::uuid`), sql`, `);
  const packages = await tx.execute<{
    member_id: string;
    id: string;
    kind: string;
    count: number;
    used: number;
    expires_on: string | null;
  }>(sql`
    select p.member_id::text as member_id, p.id::text as id, p.kind, p.count::int as count, p.used::int as used,
           p.expires_on::text as expires_on
    from app.workout_packages p where p.member_id in (${list})`);
  // An override belongs to the kind of its appointment (a couples session, or a consultant meeting for counselling); a
  // hidden or missing appointment counts as personal.
  const overrides = await tx.execute<{ member_id: string; kind: string; n: number }>(sql`
    select l.member_id::text as member_id,
           case a.kind when 'couples_session' then 'couples' when 'consultant_meeting' then 'counselling' else 'personal' end as kind,
           (count(*) filter (where l.entry_kind = 'override_consume')
            - count(*) filter (where l.entry_kind = 'override_return'))::int as n
    from app.credit_ledger l
    left join app.appointments a on a.id = l.appointment_id
    where l.member_id in (${list}) and l.entry_kind in ('override_consume', 'override_return')
    group by l.member_id, case a.kind when 'couples_session' then 'couples' when 'consultant_meeting' then 'counselling' else 'personal' end`);
  const byMember = new Map<string, FundingPackage[]>();
  for (const p of packages) {
    const entry: FundingPackage = {
      id: p.id,
      kind: packageKindOf(p.kind),
      count: p.count,
      used: p.used,
      expiresOn: p.expires_on === null ? null : Temporal.PlainDate.from(p.expires_on),
      purchasedAt: null,
    };
    byMember.set(p.member_id, [...(byMember.get(p.member_id) ?? []), entry]);
  }
  const overrideCount = new Map(overrides.map((o) => [`${o.member_id}:${o.kind}`, o.n]));
  for (const id of ids) {
    const owned = byMember.get(id) ?? [];
    const figures = (kind: 'personal' | 'couples' | 'counselling'): NonNullable<Member['credit']> => {
      const s = creditSummary(owned, today, kind);
      return {
        available: s.available,
        expired_unused: s.expiredUnused,
        override_consumptions: overrideCount.get(`${id}:${kind}`) ?? 0,
      };
    };
    out.set(id, {
      credit: figures('personal'),
      couplesCredit: figures('couples'),
      counsellingCredit: figures('counselling'),
    });
  }
  return out;
}

/** One member as the actor may see them; an id the actor may not see is NOT_FOUND. */
export async function loadMemberView(tx: Tx, actor: ActorContext, memberId: string, today: Temporal.PlainDate): Promise<Member> {
  const [view] = await loadMemberViews(tx, actor, [sql`m.id = ${memberId}::uuid`], sql`limit 1`, today);
  if (view === undefined) throw new DomainError('NOT_FOUND');
  return view;
}
