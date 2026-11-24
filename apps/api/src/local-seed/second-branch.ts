import { ROLE } from '@omni/booking-domain';
import type postgres from 'postgres';
import { MANAGER_PHONE } from './notices.js';
import type { RosterPhones } from './roster.js';
import { scopedId, type SeedTarget } from './write.js';

/** The second branch's card number for the receptionist: five digits, above the roster's 20001 + member count. */
const RECEPTIONIST_CLIENT_NUMBER = '99001';

/**
 * A second branch in the seeded organization, for hand-checking the branch chooser (synthetic data only). The device
 * script's manager is staff in both branches; the receptionist is staff in the first and only a client in the second
 * (a registered card and a phone-registry row, no grant), found at her next sign-in by app.admit_staff_client_branches().
 * Idempotent. A person who is not in the organization yet is left out, so a bare branch still seeds.
 */
export async function seedSecondBranch(
  owner: postgres.Sql,
  target: SeedTarget,
  phones: RosterPhones,
  opts: { managerPhone?: string } = {},
): Promise<{ branchId: string }> {
  const { orgId } = target;
  const branchId = scopedId(target, 'second-branch');
  const managerPhone = opts.managerPhone ?? MANAGER_PHONE;
  const receptionistPhone = phones.signIn.receptionist;

  await owner.begin(async (tx) => {
    await tx`
      insert into app.branches (id, organization_id, name_he, name_en, timezone, whatsapp_phone_e164)
      select ${branchId}::uuid, ${orgId}::uuid, 'לנדמרק צפון', 'Landmark North', 'Asia/Jerusalem', '+972509700090'
       where not exists (select 1 from app.branches where id = ${branchId})`;
    await tx`
      insert into app.branch_pilot_settings (organization_id, branch_id)
      select ${orgId}::uuid, ${branchId}::uuid
       where not exists (select 1 from app.branch_pilot_settings where branch_id = ${branchId})`;

    // the manager: a live manager grant here, on the same staff row as in the first branch
    const [manager] = await tx<{ id: string }[]>`
      select id::text as id from app.staff_members where organization_id = ${orgId} and phone_e164 = ${managerPhone} limit 1`;
    if (manager !== undefined) {
      await tx`
        insert into app.staff_role_grants (organization_id, branch_id, staff_id, role, can_read, can_write)
        select ${orgId}::uuid, ${branchId}::uuid, ${manager.id}::uuid, ${ROLE.manager}::text, true, true
         where not exists (select 1 from app.staff_role_grants
                            where staff_id = ${manager.id} and branch_id = ${branchId} and role = ${ROLE.manager})`;
    }

    // the receptionist: a client here, registered, with no staff grant
    const [receptionist] = await tx<{ id: string }[]>`
      select id::text as id from app.staff_members where organization_id = ${orgId} and phone_e164 = ${receptionistPhone} limit 1`;
    if (receptionist !== undefined) {
      await tx`select pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('phone:' || ${receptionistPhone}::text, 0))`;
      const memberId = scopedId(target, 'second-branch:receptionist-card');
      const customerId = scopedId(target, 'second-branch:receptionist-card:customer');
      if ((await tx`select 1 from app.member_records where id = ${memberId}`).length === 0) {
        await tx`
          insert into app.customers (id, organization_id, display_name)
          values (${customerId}, ${orgId}, 'Reception client (Landmark North)')`;
        await tx`
          insert into app.customer_numbers (organization_id, customer_id, client_number)
          values (${orgId}, ${customerId}, ${RECEPTIONIST_CLIENT_NUMBER})`;
        await tx`
          insert into app.member_records
            (id, organization_id, branch_id, customer_id, phone_e164, active, workout_history_state)
          values (${memberId}, ${orgId}, ${branchId}, ${customerId}, ${receptionistPhone}, true, 'none')`;
        await tx`
          insert into app.phone_registry (organization_id, branch_id, member_id, phone_e164, registered_by_staff_id)
          values (${orgId}, ${branchId}, ${memberId}, ${receptionistPhone}, ${receptionist.id})`;
      }
    }
  });
  return { branchId };
}
