import { randomUUID } from 'node:crypto';
import { owner } from './db.js';

export type Branch = { orgId: string; branchId: string };

/** A fresh organization with random id. */
export async function seedOrg(): Promise<string> {
  const id = randomUUID();
  await owner`insert into app.organizations (id, name) values (${id}, ${'org-' + id})`;
  return id;
}

/** A fresh organization, branch and branch_pilot_settings row (random UUIDs, synthetic data). */
export async function seedBranch(): Promise<Branch> {
  const orgId = await seedOrg();
  const branchId = randomUUID();
  await owner.begin(async (tx) => {
    await tx`
      insert into app.branches (id, organization_id, name_he, timezone, whatsapp_phone_e164)
      values (${branchId}, ${orgId}, 'סניף בדיקה', 'Asia/Jerusalem', '+972500000001')`;
    await tx`
      insert into app.branch_pilot_settings (organization_id, branch_id)
      values (${orgId}, ${branchId})`;
  });
  return { orgId, branchId };
}

/** A second (or further) branch inside an existing organization. */
export async function seedBranchIn(orgId: string): Promise<Branch> {
  const branchId = randomUUID();
  await owner.begin(async (tx) => {
    await tx`
      insert into app.branches (id, organization_id, name_he, timezone, whatsapp_phone_e164)
      values (${branchId}, ${orgId}, 'סניף בדיקה שני', 'Asia/Jerusalem', '+972500000002')`;
    await tx`
      insert into app.branch_pilot_settings (organization_id, branch_id)
      values (${orgId}, ${branchId})`;
  });
  return { orgId, branchId };
}

/** Synthetic test phone: +97250000 followed by four random digits. */
export function randomPhone(): string {
  return '+97250000' + String(Math.floor(Math.random() * 10000)).padStart(4, '0');
}

/** Inserts an auth.users row (synthetic email) and the matching app.app_accounts row. */
export async function seedAccount(): Promise<string> {
  const id = randomUUID();
  await owner.begin(async (tx) => {
    await tx`insert into auth.users (id, email) values (${id}, ${'test+' + id + '@example.invalid'})`;
    await tx`insert into app.app_accounts (id) values (${id})`;
  });
  return id;
}

/** A customer plus its member record in the branch (active unless `active: false`). */
export async function seedMember(
  b: Branch,
  opts: { active?: boolean; phone?: string } = {},
): Promise<{ customerId: string; memberId: string }> {
  const customerId = randomUUID();
  const memberId = randomUUID();
  const phone = opts.phone ?? randomPhone();
  await owner.begin(async (tx) => {
    await tx`
      insert into app.customers (id, organization_id, display_name)
      values (${customerId}, ${b.orgId}, ${'member-' + customerId})`;
    await tx`
      insert into app.member_records
        (id, organization_id, branch_id, customer_id, phone_e164, active, workout_history_state)
      values (${memberId}, ${b.orgId}, ${b.branchId}, ${customerId}, ${phone},
              ${opts.active ?? true}, 'none')`;
  });
  return { customerId, memberId };
}

/**
 * Registers a phone for a member in the phone registry (one transaction, so the deferred
 * composite FK is checked at COMMIT). The phone defaults to the member's phone.
 * Task 8 replaces the placeholder staff id with a seeded staff member.
 */
export async function registerPhone(b: Branch, memberId: string, phone?: string): Promise<string> {
  const id = randomUUID();
  await owner.begin(async (tx) => {
    const [m] = await tx`select phone_e164 from app.member_records where id = ${memberId}`;
    await tx`
      insert into app.phone_registry
        (id, organization_id, branch_id, member_id, phone_e164, registered_by_staff_id)
      values (${id}, ${b.orgId}, ${b.branchId}, ${memberId},
              ${phone ?? (m?.['phone_e164'] as string)}, ${randomUUID()})`;
  });
  return id;
}
