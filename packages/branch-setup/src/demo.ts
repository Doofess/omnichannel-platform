import type postgres from 'postgres';
import { LANDMARK, STAGING } from './spec.js';

/** The fixed ids of the store reviewers' demo organization, so every environment has the same one and a re-run finds it. */
export const DEMO_ORG_ID = '1e1fe872-d2de-4884-9ba0-1b8394577bd7';
export const DEMO_BRANCH_ID = 'e8c833f1-b178-4bed-8f75-c64340d5d789';

/** The ids `seedDemo` creates. Only a test passes its own; a real run uses the fixed ones. */
export type DemoIds = { orgId: string; branchId: string; trainerId: string; memberId: string; customerId: string };

export const DEMO_IDS: DemoIds = {
  orgId: DEMO_ORG_ID,
  branchId: DEMO_BRANCH_ID,
  trainerId: 'b9a1a3de-6a47-4a1c-8d0e-3f6f8f1a9c01',
  memberId: '5c7d2b64-9d0e-4f3b-a1b2-7e4c9d8a6f02',
  customerId: '0f3e8c52-2b1d-4c6a-9e7f-1a5b4d3c8e03',
};

/** What `seedDemo` throws when the public branch list would show the demo branch; `demoMain` prints its refusal. */
export const DEMO_LISTED = 'DEMO_LISTED';

/** Synthetic: the demo branch has no real WhatsApp number. */
const DEMO_WHATSAPP = '+972500000001';

type Tx = postgres.TransactionSql;

/**
 * Creates the demo organization the store reviewers sign in to (`is_demo = true`): one branch with Landmark's regular
 * hours and a page with a made-up address, a trainer (staff row in state `invited` with a trainer grant, so it links to
 * the reviewer's account at the first code sign-in, as branch-setup's first manager does) and a registered member
 * assigned to that trainer. Idempotent: every row is looked up by its fixed id first, and a second run creates 0. One
 * transaction; must run as the database owner, since only the owner may set `is_demo`. Returns the number of rows
 * created. Throws `DEMO_LISTED`, writing nothing, if the public branch list would then show the demo branch (a database
 * without migration `20261121000500`, D492).
 */
export async function seedDemo(
  sql: postgres.Sql,
  input: { memberPhone: string; trainerPhone: string; ids?: DemoIds },
): Promise<{ created: number }> {
  const ids = input.ids ?? DEMO_IDS;
  let created = 0;
  await sql.begin(async (tx) => {
    const [who] = await tx<{ u: string }[]>`select session_user::text as u`;
    if (who?.u !== 'postgres') throw new Error('NOT_OWNER');
    // The per-phone advisory lock first, in ascending text order, as on every phone path.
    for (const phone of [input.memberPhone, input.trainerPhone].sort()) {
      await tx`select pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('phone:' || ${phone}::text, 0))`;
    }
    created += await organizationAndBranch(tx, ids);
    created += await profile(tx, ids);
    // The page must not put the demo branch in the signed-out list (D492); throwing rolls the whole seed back.
    const listed = await tx`select 1 from app.public_branches() where branch_id = ${ids.branchId}`;
    if (listed.length > 0) throw new Error(DEMO_LISTED);
    created += await hours(tx, ids);
    created += await trainer(tx, ids, input.trainerPhone);
    created += await member(tx, ids, input.memberPhone);
    // The operator's list of review numbers: without it a demo organization's numbers are checked like any others.
    for (const phone of [input.memberPhone, input.trainerPhone]) {
      created += (await tx`insert into app.review_phones (phone_e164) values (${phone}) on conflict do nothing`).count;
    }
  });
  return { created };
}

async function organizationAndBranch(tx: Tx, ids: DemoIds): Promise<number> {
  let n = 0;
  n += (
    await tx`
      insert into app.organizations (id, name, is_demo) values (${ids.orgId}, 'Demo Gym (store review)', true)
      on conflict do nothing`
  ).count;
  n += (
    await tx`
      insert into app.branches (id, organization_id, name_he, name_en, timezone, whatsapp_phone_e164)
      values (${ids.branchId}, ${ids.orgId}, 'סניף הדגמה', 'Demo Branch', 'Asia/Jerusalem', ${DEMO_WHATSAPP})
      on conflict do nothing`
  ).count;
  n += (
    await tx`
      insert into app.branch_pilot_settings (organization_id, branch_id)
      select ${ids.orgId}::uuid, ${ids.branchId}::uuid
       where not exists (select 1 from app.branch_pilot_settings where branch_id = ${ids.branchId})`
  ).count;
  return n;
}

/**
 * The demo branch is made up in every environment, so its page reuses the made-up address staging uses (D448, D492) and
 * the reviewer's Branch tab has something to show. No photos, pin or phone numbers. A page already there is left as it is.
 */
async function profile(tx: Tx, ids: DemoIds): Promise<number> {
  return (
    await tx`
      insert into app.branch_profiles (organization_id, branch_id, address_he, address_en)
      select ${ids.orgId}::uuid, ${ids.branchId}::uuid, ${STAGING.addressHe}::text, ${STAGING.addressEn}::text
       where not exists (select 1 from app.branch_profiles where branch_id = ${ids.branchId})`
  ).count;
}

async function hours(tx: Tx, ids: DemoIds): Promise<number> {
  const [found] = await tx<{ n: number }[]>`select count(*)::int as n from app.branch_opening_hours where branch_id = ${ids.branchId}`;
  if ((found?.n ?? 0) > 0) return 0;
  for (const h of LANDMARK.hours) {
    await tx`
      insert into app.branch_opening_hours (organization_id, branch_id, weekday, local_start, local_end)
      values (${ids.orgId}, ${ids.branchId}, ${h.weekday}, ${h.start}::time, ${h.end}::time)`;
  }
  return LANDMARK.hours.length;
}

async function trainer(tx: Tx, ids: DemoIds, phone: string): Promise<number> {
  let n = 0;
  // No ON CONFLICT: the staff-number trigger takes the organization's counter before a conflict is found, so a re-run
  // would bump the counter without a row. The row is looked up by its fixed id instead.
  n += (
    await tx`
      insert into app.staff_members (id, organization_id, display_name, state, phone_e164)
      select ${ids.trainerId}::uuid, ${ids.orgId}::uuid, 'Demo Trainer', 'invited', ${phone}::text
       where not exists (select 1 from app.staff_members where id = ${ids.trainerId})`
  ).count;
  n += (
    await tx`
      insert into app.staff_role_grants (organization_id, branch_id, staff_id, role, can_read, can_write)
      select ${ids.orgId}::uuid, ${ids.branchId}::uuid, ${ids.trainerId}::uuid, 'trainer', true, true
       where not exists (select 1 from app.staff_role_grants
                          where staff_id = ${ids.trainerId} and branch_id = ${ids.branchId} and role = 'trainer')`
  ).count;
  n += (
    await tx`
      insert into app.provider_profiles (organization_id, branch_id, staff_id, provider_kind, enabled, whatsapp_opt_in)
      values (${ids.orgId}, ${ids.branchId}, ${ids.trainerId}, 'trainer', true, false)
      on conflict do nothing`
  ).count;
  return n;
}

async function member(tx: Tx, ids: DemoIds, phone: string): Promise<number> {
  let n = 0;
  n += (
    await tx`
      insert into app.customers (id, organization_id, display_name)
      values (${ids.customerId}, ${ids.orgId}, 'Demo Member')
      on conflict do nothing`
  ).count;
  n += (
    await tx`
      insert into app.customer_numbers (organization_id, customer_id, client_number)
      values (${ids.orgId}, ${ids.customerId}, '10001')
      on conflict do nothing`
  ).count;
  n += (
    await tx`
      insert into app.member_records (id, organization_id, branch_id, customer_id, phone_e164, active, workout_history_state)
      values (${ids.memberId}, ${ids.orgId}, ${ids.branchId}, ${ids.customerId}, ${phone}, true, 'none')
      on conflict do nothing`
  ).count;
  // The registry row makes the number admissible; the trainer is the staff member that registered it.
  n += (
    await tx`
      insert into app.phone_registry (organization_id, branch_id, member_id, phone_e164, registered_by_staff_id)
      select ${ids.orgId}::uuid, ${ids.branchId}::uuid, ${ids.memberId}::uuid, ${phone}::text, ${ids.trainerId}::uuid
       where not exists (select 1 from app.phone_registry where branch_id = ${ids.branchId} and member_id = ${ids.memberId})
      on conflict do nothing`
  ).count;
  n += (
    await tx`
      insert into app.trainer_assignments
        (organization_id, branch_id, member_id, trainer_staff_id, valid_from, valid_until, reason, actor_role)
      select ${ids.orgId}::uuid, ${ids.branchId}::uuid, ${ids.memberId}::uuid, ${ids.trainerId}::uuid, pg_catalog.now(), null,
             'store-review demo organization', 'system'
       where not exists (select 1 from app.trainer_assignments where member_id = ${ids.memberId})`
  ).count;
  return n;
}
