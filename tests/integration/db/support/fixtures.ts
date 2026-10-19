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
