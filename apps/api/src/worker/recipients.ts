import { formFromAccount, type Form, type Language, type SpokenName } from '@omni/booking-domain';
import { sql } from 'drizzle-orm';
import type { Temporal } from 'temporal-polyfill';
import type { Tx } from '../db/client.js';

// Who a notification can go to (§2.5, X8, X9). A member is a recipient whenever the member record exists in the branch and is not hidden (D500):
// the inbox is the member's, not the account's, so an unbound member still gets rows. `accountId` is what push needs
// (Task 6): null when the binding is revoked or missing, or the account is not enabled. A staff member is a recipient
// only while active and holding a live grant in the branch.

export type Recipient = {
  kind: 'member' | 'staff';
  id: string;
  accountId: string | null;
  /** True when the member's live binding points at an account whose access is not enabled (disabled or locked). */
  accountBlocked: boolean;
  language: Language;
  form: Form;
  /** The person's name in each language: the other language's name when there is only one (`app.name_in`). */
  name: SpokenName;
};

type Row = {
  id: string;
  name_he_first: string;
  name_en_first: string;
  account_id: string | null;
  access_state: string | null;
  language: string | null;
  account_form: string | null;
  own_form: string | null;
};

const toLanguage = (v: string | null): Language => (v === 'en' ? 'en' : 'he');

export async function resolveRecipient(
  tx: Tx,
  who: { memberId: string } | { staffId: string },
  branchId: string,
  /**
   * `grantOptional`: a staff member counts while their record is active, with or without a live grant (D314). The record
   * must still belong to `organizationId` and hold, or have held, a grant at this branch: a forged event cannot reach staff
   * elsewhere. `includeHidden`: a member whose client card is hidden (D500) is resolved too. Only for the name and form
   * that staff text speaks of: a hidden card is never a recipient, so a notice for the member must not pass this.
   */
  opts: { grantOptional?: { organizationId: string }; includeHidden?: boolean } = {},
): Promise<Recipient | null> {
  if ('memberId' in who) {
    const rows = await tx.execute<Row>(sql`
      select m.id::text as id,
             app.name_in(c.name_he, c.name_en, 'he') as name_he_first, app.name_in(c.name_he, c.name_en, 'en') as name_en_first,
             b.account_id::text as account_id, a.access_state,
             a.preferred_language as language, a.form_of_address as account_form, c.form_of_address as own_form
      from app.member_records m
      join app.customers c on c.id = m.customer_id
      left join lateral (
        select x.account_id from app.member_auth_bindings x
        where x.member_id = m.id and x.revoked_at is null order by x.bound_at desc limit 1) b on true
      left join app.app_accounts a on a.id = b.account_id
      where m.id = ${who.memberId}::uuid and m.branch_id = ${branchId}::uuid
        and (${opts.includeHidden === true}::boolean or m.hidden_at is null)`);
    const r = rows[0];
    if (r === undefined) return null;
    return {
      kind: 'member',
      id: r.id,
      accountId: r.account_id !== null && r.access_state === 'enabled' ? r.account_id : null,
      accountBlocked: r.account_id !== null && r.access_state !== 'enabled',
      language: toLanguage(r.language),
      form: formFromAccount(r.account_form ?? r.own_form),
      name: { he: r.name_he_first, en: r.name_en_first },
    };
  }
  const rows = await tx.execute<Row>(sql`
    select s.id::text as id,
           app.name_in(s.name_he, s.name_en, 'he') as name_he_first, app.name_in(s.name_he, s.name_en, 'en') as name_en_first,
           s.account_id::text as account_id, a.access_state,
           a.preferred_language as language, a.form_of_address as account_form, s.form_of_address as own_form
    from app.staff_members s
    left join app.app_accounts a on a.id = s.account_id
    where s.id = ${who.staffId}::uuid and s.state = 'active'
      and not exists (select 1 from app.staff_branch_access_off o where o.staff_id = s.id and o.branch_id = ${branchId}::uuid)
      and (case when ${opts.grantOptional !== undefined}::boolean
                then s.organization_id = ${opts.grantOptional?.organizationId ?? null}::uuid
                     and exists (select 1 from app.staff_role_grants g
                                 where g.staff_id = s.id and g.branch_id = ${branchId}::uuid)
                else exists (select 1 from app.staff_role_grants g
                             where g.staff_id = s.id and g.branch_id = ${branchId}::uuid and g.revoked_at is null)
           end)`);
  const r = rows[0];
  if (r === undefined) return null;
  return {
    kind: 'staff',
    id: r.id,
    accountId: r.account_id !== null && r.access_state === 'enabled' ? r.account_id : null,
    accountBlocked: r.account_id !== null && r.access_state !== 'enabled',
    language: toLanguage(r.language),
    form: formFromAccount(r.account_form ?? r.own_form),
    name: { he: r.name_he_first, en: r.name_en_first },
  };
}

/**
 * May a new notice be written for this recipient? Not when they are no recipient (null), and not while their account's
 * access is revoked. An unbound member (no account at all) still may (X9). Applies to members and staff at every insert.
 */
export function mayReceive(r: Recipient | null): r is Recipient {
  return r !== null && !r.accountBlocked;
}

/**
 * X8: a staff member hears about a member's appointment only as its current provider or the trainer of the member at `at`;
 * on a couples session either partner's trainer counts (D224 gives a couple one trainer, but a hand-over of one partner
 * must not silence the other's).
 */
export async function staffMayHear(
  tx: Tx,
  staffId: string,
  branchId: string,
  appointment: { memberId: string; partnerMemberId?: string | null; providerStaffId: string },
  at: Temporal.Instant,
): Promise<Recipient | null> {
  const recipient = await resolveRecipient(tx, { staffId }, branchId);
  if (recipient === null) return null;
  if (appointment.providerStaffId === staffId) return recipient;
  const rows = await tx.execute<{ n: number }>(sql`
    select count(*)::int as n from app.trainer_assignments a
    where a.member_id in (${appointment.memberId}::uuid, ${appointment.partnerMemberId ?? appointment.memberId}::uuid)
      and a.branch_id = ${branchId}::uuid
      and a.trainer_staff_id = ${staffId}::uuid
      and a.valid_from <= ${at.toString()}::timestamptz
      and (a.valid_until is null or a.valid_until > ${at.toString()}::timestamptz)`);
  return rows[0]!.n > 0 ? recipient : null;
}

/**
 * The member a staff notice about an appointment speaks of (its gendered words follow that member's form, D149): the
 * appointment's member, except that a couples session booked by one partner names the partner who booked it (the member
 * whose account created it). Null when the appointment is gone.
 */
export async function noticeSubjectMemberId(tx: Tx, appointmentId: string): Promise<string | null> {
  const rows = await tx.execute<{ id: string }>(sql`
    select coalesce(
             case when a.kind = 'couples_session' and a.created_by_role = 'member' then
               (select b.member_id from app.member_auth_bindings b
                 where b.account_id = a.created_by_account_id and b.member_id in (a.member_id, a.partner_member_id)
                 order by b.bound_at desc limit 1)
             end,
             a.member_id)::text as id
    from app.appointments a where a.id = ${appointmentId}::uuid`);
  return rows[0]?.id ?? null;
}

/** The other participant of a couples session, for the member who is one of them (null for any other pairing). */
export async function otherParticipantId(tx: Tx, appointmentId: string, memberId: string): Promise<string | null> {
  const rows = await tx.execute<{ id: string | null }>(sql`
    select case when a.member_id = ${memberId}::uuid then a.partner_member_id
                when a.partner_member_id = ${memberId}::uuid then a.member_id end::text as id
    from app.appointments a where a.id = ${appointmentId}::uuid`);
  return rows[0]?.id ?? null;
}
