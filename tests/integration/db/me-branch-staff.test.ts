import { describe, expect, it } from 'vitest';
import { ROLE_PERMISSIONS } from '../../../packages/booking-domain/src/roles.js';
import { asApi, owner } from './support/db.js';
import { seedBranch, seedMemberActor, seedStaffActor, type Actor } from './support/fixtures.js';

function branches(actor: Actor) {
  return asApi({ orgId: '', branchId: '', actor: { ...actor, role: 'account' } }, async (tx) => {
    const [r] = await tx`select app.me_branches() as r`;
    return r?.['r'] as Record<string, unknown>[];
  });
}

describe('app.me_branches() staff identity', () => {
  it('a staff grant adds staff_id and staff_display_name', async () => {
    const b = await seedBranch();
    const s = await seedStaffActor(b, 'manager');
    expect(await branches(s)).toEqual([
      {
        branch_id: b.branchId,
        branch_name_he: 'סניף בדיקה',
        signed_out: false,
        staff_roles: ['manager'],
        staff_id: s.staffId,
        staff_display_name: 'staff-' + s.staffId,
        staff_first_name: 'staff-' + s.staffId,
        staff_phone_ok: true,
        role_permissions: [{ role: 'manager', permissions: [...ROLE_PERMISSIONS.manager].sort() }],
        staff_access_off: false,
      },
    ]);
  });

  it('a member-only account has neither key', async () => {
    const b = await seedBranch();
    const m = await seedMemberActor(b);
    const [entry] = await branches(m);
    expect(entry).toBeDefined();
    expect(entry).not.toHaveProperty('staff_id');
    expect(entry).not.toHaveProperty('staff_display_name');
    expect(entry?.['staff_roles']).toEqual([]);
  });

  it('a revoked grant drops both', async () => {
    const b = await seedBranch();
    const s = await seedStaffActor(b, 'trainer');
    await owner`update app.staff_role_grants set revoked_at = now() where staff_id = ${s.staffId!}`;
    const rows = await branches(s);
    for (const r of rows) {
      expect(r).not.toHaveProperty('staff_id');
      expect(r).not.toHaveProperty('staff_display_name');
    }
  });
});
