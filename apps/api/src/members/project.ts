import { ageOn, type CouplePartner, type Member } from '@omni/api-contract';
import { DomainError, ROLE, creditSummary, memberActiveOn, type ColourKey, type FundingPackage } from '@omni/booking-domain';
import { sql, type SQL } from 'drizzle-orm';
import { Temporal } from 'temporal-polyfill';
import { hasPermission, seesCounsellingCredit, seesWorkoutCredit } from '../auth/permissions.js';
import type { ActingRole, ActorContext, Tx } from '../db/client.js';
import { memberDirectory, packageKindOf, type Viewer } from '../booking/load.js';
import { timed } from '../obs/timing.js';

// The Member card (plan 14, section 5.5). Every query runs inside withActor, so RLS decides which members and which
// packages the actor sees; this file only decides what part of a visible member is shown (credit, D133).

export type MemberCardRow = {
  id: string;
  branch_id: string;
  display_name: string;
  /** The stored names (L16); `display_name` is the one in the viewer's language. Staff viewers get both in the body. */
  name_he?: string | null;
  name_en?: string | null;
  /** The four parts behind the names (Q1, D542); staff viewers get each one that is not empty. */
  first_name_he?: string | null;
  last_name_he?: string | null;
  first_name_en?: string | null;
  last_name_en?: string | null;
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
  /**
   * The details of D464-D467, read raw: `projectMember` decides who gets which, and computes the age on the request's
   * local date (never in SQL).
   */
  gender?: string | null;
  birth_date?: string | null;
  email?: string | null;
};

export const MEMBER_COLUMNS = sql`m.id::text as id, m.branch_id::text as branch_id, app.shown_name(c.name_he, c.name_en) as display_name, c.name_he, c.name_en,
  c.first_name_he, c.last_name_he, c.first_name_en, c.last_name_en, c.form_of_address,
  c.gender, c.birth_date::text as birth_date, c.email,
  m.phone_e164, cn.client_number, m.active, m.membership_expires_on::text as membership_expires_on, m.admission_state,
  m.version::int as version, ta.trainer_staff_id::text as trainer_id,
  (select app.shown_name(s.name_he, s.name_en) from app.staff_members s where s.id = ta.trainer_staff_id) as trainer_name,
  ca.consultant_staff_id::text as consultant_id,
  (select app.shown_name(s.name_he, s.name_en) from app.staff_members s where s.id = ca.consultant_staff_id) as consultant_name,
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
 * Whether the viewer also sees the member's birth date and email (D467, "As proposed"): the member themself, and staff who
 * may edit the member's names (`members.edit_names`) within its reach, which for a trainer is their own current trainees.
 * Gender and age are not decided here: every viewer who can read the member gets them. This is the one place that decides
 * the two keys, for the list, the single read and every response that returns a Member.
 */
function seesPersonalDetails(viewer: Viewer, row: Pick<MemberCardRow, 'id' | 'trainer_id'>): boolean {
  if (viewer.role === 'member') return viewer.memberId === row.id;
  if (!hasPermission(viewer.role, 'members.edit_names')) return false;
  if (viewer.role === ROLE.trainer) return viewer.staffId !== null && viewer.staffId === row.trainer_id;
  return true;
}

/**
 * The wire body of a member; the credits are null where the actor may not see them. `partner` is the live partner's name,
 * which a member viewer gets only from app.member_partner() (D225). `client_number` is in the body only for a staff
 * viewer (D286): for a member the key is absent, not null. `gender` and `age` (whole years on `today`, Asia/Jerusalem) go
 * to every viewer; `birth_date` and `email` only where `seesPersonalDetails` holds, and otherwise the keys are left out.
 */
export function projectMember(
  row: MemberCardRow,
  today: Temporal.PlainDate,
  credits: CreditPair,
  partner: CouplePartner | null,
  actingViewer: Viewer,
): Member {
  const viewer = viewerOf(actingViewer.role);
  const birth = row.birth_date ?? null;
  const personal = seesPersonalDetails(actingViewer, row);
  const expiry = row.membership_expires_on === null ? null : Temporal.PlainDate.from(row.membership_expires_on);
  return {
    id: row.id,
    branch_id: row.branch_id,
    display_name: row.display_name,
    form_of_address: row.form_of_address,
    phone_e164: row.phone_e164,
    ...(viewer === 'staff' && typeof row.client_number === 'string' ? { client_number: row.client_number } : {}),
    ...(viewer === 'staff' && typeof row.name_he === 'string' ? { name_he: row.name_he } : {}),
    ...(viewer === 'staff' && typeof row.name_en === 'string' ? { name_en: row.name_en } : {}),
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
    version: row.version,
    gender: row.gender ?? null,
    age: birth === null ? null : ageOn(birth, today.toString()),
    ...(personal && birth !== null ? { birth_date: birth } : {}),
    ...(personal && typeof row.email === 'string' ? { email: row.email } : {}),
    ...(viewer === 'staff' ? partsFor(row) : {}),
  };
}

/** The parts of the member's names that are not empty (Q1), in the contract's order. */
function partsFor(row: MemberCardRow): Partial<Pick<Member, 'first_name_he' | 'last_name_he' | 'first_name_en' | 'last_name_en'>> {
  const out: Partial<Pick<Member, 'first_name_he' | 'last_name_he' | 'first_name_en' | 'last_name_en'>> = {};
  for (const key of ['first_name_he', 'last_name_he', 'first_name_en', 'last_name_en'] as const) {
    const v = row[key];
    if (typeof v === 'string') out[key] = v;
  }
  return out;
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
  // The viewer's own id rides on the main query (one initplan, no statement of its own); the pre-route has set the actor.
  const viewerColumn = actor.role === 'member' ? sql`(select app.actor_member_id()::text)` : sql`(select app.actor_staff_id()::text)`;
  const rows = await timed('main', () => tx.execute<MemberCardRow & { viewer_id: string | null }>(sql`
    select ${MEMBER_COLUMNS}, ${viewerColumn} as viewer_id from ${MEMBER_FROM}
    where m.hidden_at is null and ${where.length === 0 ? sql`true` : sql.join([...where], sql` and `)}
    ${tail}`));
  if (rows.length === 0) return [];
  const role = actor.role as Viewer['role'];
  const viewerId = rows[0]?.viewer_id ?? null;
  const viewer: Viewer =
    role === 'member'
      ? { role, accountId: actor.accountId, staffId: null, memberId: viewerId }
      : { role, accountId: actor.accountId, staffId: viewerId, memberId: null };
  // A member reads only themselves, whatever the row policies show.
  const visible = rows.filter((r) => viewer.role !== 'member' || viewer.memberId === r.id);
  // A member cannot read staff rows; their own trainer's name comes from the member provider directory (definer).
  if (viewer.role === 'member' && visible.some((r) => r.trainer_id !== null && r.trainer_name === null)) {
    const names = new Map((await memberDirectory(tx)).map((d) => [d.staff_id, d.display_name]));
    for (const r of visible) if (r.trainer_id !== null && r.trainer_name === null) r.trainer_name = names.get(r.trainer_id) ?? null;
  }
  const withCredit = visible.filter((r) => seesCredit(viewer, r) || seesCounselling(viewer, r));
  const partners = await timed('partners', () => partnersOf(tx, viewer, visible));
  // A staff viewer who sees a member's credit also gets the partner's couples count (D472): one creditOf call over both.
  const partnerIds = viewer.role === 'member' ? [] : visible.filter((r) => seesCredit(viewer, r)).flatMap((r) => partners.get(r.id)?.member_id ?? []);
  const credit = await timed('credit', () => creditOf(tx, [...new Set([...withCredit.map((r) => r.id), ...partnerIds])], today));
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
    const partner = partners.get(r.id) ?? null;
    const shown =
      partner === null || viewer.role === 'member'
        ? partner
        : {
            ...partner,
            couples_available: seesCredit(viewer, r) ? (credit.get(partner.member_id)?.couplesCredit?.available ?? null) : null,
          };
    return projectMember(r, today, pair, shown, viewer);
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
    select m.id::text as member_id, p.id::text as partner_id, app.shown_name(c.name_he, c.name_en) as display_name
    from app.member_records m
    join app.member_records p
      on p.organization_id = m.organization_id and p.branch_id = m.branch_id and p.couple_id = m.couple_id and p.id <> m.id
    join app.customers c on c.id = p.customer_id
    where m.id in (${list}) and p.hidden_at is null`);
  for (const f of found) out.set(f.member_id, { member_id: f.partner_id, display_name: f.display_name });
  return out;
}

async function creditOf(tx: Tx, ids: readonly string[], today: Temporal.PlainDate): Promise<Map<string, CreditPair>> {
  const out = new Map<string, CreditPair>();
  if (ids.length === 0) return out;
  const list = sql.join(ids.map((i) => sql`${i}::uuid`), sql`, `);
  // One statement, two CTEs, rows tagged by source: 'package' rows are workout packages, 'override' rows count a kind's
  // net override debits. An override belongs to the kind of its appointment (a couples session, or a consultant meeting
  // for counselling); a hidden or missing appointment counts as personal.
  const found = await tx.execute<{
    src: 'package' | 'override';
    member_id: string;
    id: string | null;
    kind: string;
    count: number | null;
    used: number | null;
    expires_on: string | null;
    n: number | null;
  }>(sql`
    with pk as (
      select 'package'::text as src, p.member_id::text as member_id, p.id::text as id, p.kind::text as kind,
             p.count::int as count, p.used::int as used, p.expires_on::text as expires_on, null::int as n
      from app.workout_packages p where p.member_id in (${list})),
    ov as (
      select 'override'::text as src, l.member_id::text as member_id, null::text as id,
             case a.kind when 'couples_session' then 'couples' when 'consultant_meeting' then 'counselling' else 'personal' end as kind,
             null::int as count, null::int as used, null::text as expires_on,
             (count(*) filter (where l.entry_kind = 'override_consume')
              - count(*) filter (where l.entry_kind = 'override_return'))::int as n
      from app.credit_ledger l
      left join app.appointments a on a.id = l.appointment_id
      where l.member_id in (${list}) and l.entry_kind in ('override_consume', 'override_return')
      group by l.member_id, case a.kind when 'couples_session' then 'couples' when 'consultant_meeting' then 'counselling' else 'personal' end)
    select * from pk union all select * from ov`);
  const packages = found.filter((r) => r.src === 'package');
  const overrides = found.filter((r) => r.src === 'override');
  const byMember = new Map<string, FundingPackage[]>();
  for (const p of packages) {
    const entry: FundingPackage = {
      id: p.id ?? '',
      kind: packageKindOf(p.kind),
      count: p.count ?? 0,
      used: p.used ?? 0,
      expiresOn: p.expires_on === null ? null : Temporal.PlainDate.from(p.expires_on),
      purchasedAt: null,
    };
    byMember.set(p.member_id, [...(byMember.get(p.member_id) ?? []), entry]);
  }
  const overrideCount = new Map(overrides.map((o) => [`${o.member_id}:${o.kind}`, o.n ?? 0]));
  for (const id of ids) {
    const owned = byMember.get(id) ?? [];
    const figures = (kind: 'personal' | 'couples' | 'counselling'): NonNullable<Member['credit']> => {
      const s = creditSummary(owned, today, kind);
      return {
        available: s.available,
        expired_unused: s.expiredUnused,
        override_consumptions: overrideCount.get(`${id}:${kind}`) ?? 0,
        bought: s.bought,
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
export async function loadMemberView(
  tx: Tx,
  actor: ActorContext,
  memberId: string,
  today: Temporal.PlainDate,
): Promise<Member> {
  const [view] = await loadMemberViews(tx, actor, [sql`m.id = ${memberId}::uuid`], sql`limit 1`, today);
  if (view === undefined) throw new DomainError('NOT_FOUND');
  if (actor.role !== ROLE.trainer) return view;
  // D469: the acting trainer's own colours for this member, one more query and only for a trainer. The two tables are
  // hidden from every other acting role by row security, and the body carries them only for a trainer of the member:
  // `couple_colour` additionally needs a live couple, and is the colour of that very pair.
  const [mine] = await timed('colours', () => tx.execute<{
    trains: boolean | null;
    member_key: ColourKey | null;
    live_couple: boolean;
    couple_key: ColourKey | null;
  }>(sql`
    select app.actor_trains_member(m.id) as trains, umc.colour_key as member_key,
           c.id is not null as live_couple, ucc.colour_key as couple_key
    from app.member_records m
    left join app.user_member_colours umc on umc.account_id = app.ctx_account() and umc.member_id = m.id
    left join app.couples c on c.id = m.couple_id and c.unlinked_at is null
    left join app.user_couple_colours ucc
      on ucc.account_id = app.ctx_account() and ucc.member_a = c.member_a and ucc.member_b = c.member_b
    where m.id = ${memberId}::uuid`));
  if (mine?.trains !== true) return view;
  return {
    ...view,
    trainee_colour: { key: mine.member_key },
    ...(mine.live_couple ? { couple_colour: { key: mine.couple_key } } : {}),
  };
}
