import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { type ApiContext, asApi, expectRule, expectSqlState, owner } from './support/db.js';
import { randomPhone, seedBranch, seedBranchIn, seedOrg, seedStaff, seedStaffActor, type Actor, type Branch } from './support/fixtures.js';

// Plan 30, Task 7 (D137, D167, D297, D307): the database side of staff administration.

const ctxOf = (b: Branch, actor: Actor): ApiContext => ({ orgId: b.orgId, branchId: b.branchId, actor });

describe('app.guard_staff_phone is permission-aware (D167)', () => {
  it('app_api with staff.admin may set the phone on insert and on another staff row', async () => {
    const b = await seedBranch();
    const manager = await seedStaffActor(b, 'manager', { write: true });
    const other = await seedStaffActor(b, 'trainer');
    const ctx = ctxOf(b, manager);
    await asApi(
      ctx,
      (tx) => tx`insert into app.staff_members (organization_id, display_name, state, phone_e164)
        values (${b.orgId}, 'invited', 'invited', ${randomPhone()})`,
    );
    // T6: the number of a staff member whose account holds it changes only through recovery.
    await expectRule(
      asApi(ctx, (tx) => tx`update app.staff_members set phone_e164 = ${randomPhone()} where id = ${other.staffId!}`),
      'PHONE_CHANGE_NEEDS_RECOVERY',
    );
    // A staff member no account holds yet can still be given another number.
    const unheld = await seedStaff(b.orgId);
    const next = randomPhone();
    await asApi(ctx, (tx) => tx`update app.staff_members set phone_e164 = ${next} where id = ${unheld}`);
    const [row] = await owner`select phone_e164 from app.staff_members where id = ${unheld}`;
    expect(row?.['phone_e164']).toBe(next);
    const vice = await seedStaffActor(b, 'vice_manager', { write: true });
    await asApi(
      ctxOf(b, vice),
      (tx) => tx`insert into app.staff_members (organization_id, display_name, state, phone_e164)
        values (${b.orgId}, 'by vice', 'invited', ${randomPhone()})`,
    );
  });

  it('without staff.admin a phone insert or change is refused', async () => {
    const b = await seedBranch();
    const target = await seedStaffActor(b, 'trainer');
    for (const role of ['fitness_manager', 'trainer', 'consultant', 'receptionist'] as const) {
      const actor = await seedStaffActor(b, role, { write: true });
      await expectRule(
        asApi(
          ctxOf(b, actor),
          (tx) => tx`insert into app.staff_members (organization_id, display_name, state, phone_e164)
            values (${b.orgId}, 'x', 'invited', ${randomPhone()})`,
        ),
        'FORBIDDEN',
      );
      // the update policy already hides the row from a role without staff.admin: nothing is changed
      const changed = await asApi(
        ctxOf(b, actor),
        (tx) => tx`update app.staff_members set phone_e164 = ${randomPhone()} where id = ${target.staffId!}`,
      );
      expect(changed.count, role).toBe(0);
    }
    const [row] = await owner`select phone_e164 from app.staff_members where id = ${target.staffId!}`;
    expect(row?.['phone_e164']).toBe(target.phone);
  });

  it('an account never sets its own staff phone, even with staff.admin (D167)', async () => {
    const b = await seedBranch();
    const manager = await seedStaffActor(b, 'manager', { write: true });
    const ctx = ctxOf(b, manager);
    await expectRule(
      asApi(ctx, (tx) => tx`update app.staff_members set phone_e164 = ${randomPhone()} where id = ${manager.staffId!}`),
      'FORBIDDEN',
    );
    await expectRule(
      asApi(ctx, (tx) => tx`update app.staff_members set phone_e164 = null where id = ${manager.staffId!}`),
      'FORBIDDEN',
    );
    await expectRule(
      asApi(
        ctx,
        (tx) => tx`insert into app.staff_members (id, organization_id, display_name, state, phone_e164)
          values (${manager.staffId!}, ${b.orgId}, 'again', 'invited', ${randomPhone()})`,
      ),
      'FORBIDDEN',
    );
    const [row] = await owner`select phone_e164 from app.staff_members where id = ${manager.staffId!}`;
    expect(row?.['phone_e164']).toBe(manager.phone);
    // an update that leaves the phone alone is not a phone change
    await asApi(ctx, (tx) => tx`update app.staff_members set display_name = 'me' where id = ${manager.staffId!}`);
  });

  it('the owner (operator SQL) still records any phone', async () => {
    const b = await seedBranch();
    const s = await seedStaffActor(b, 'manager', { write: true });
    const next = randomPhone();
    await owner`update app.staff_members set phone_e164 = ${next} where id = ${s.staffId!}`;
    const [row] = await owner`select phone_e164 from app.staff_members where id = ${s.staffId!}`;
    expect(row?.['phone_e164']).toBe(next);
  });
});

describe('staff_members_org_phone_key', () => {
  it('refuses a second staff row with the same phone in an organization, by name', async () => {
    const orgId = await seedOrg();
    const phone = randomPhone();
    await seedStaff(orgId, phone);
    await expectSqlState(seedStaff(orgId, phone), '23505', 'staff_members_org_phone_key');
  });

  it('allows the same phone in another organization, and any number of rows without a phone', async () => {
    const phone = randomPhone();
    await seedStaff(await seedOrg(), phone);
    await seedStaff(await seedOrg(), phone);
    const orgId = await seedOrg();
    await seedStaff(orgId, null);
    await seedStaff(orgId, null);
  });

  it('an app_api insert of a taken phone fails on the same key', async () => {
    const b = await seedBranch();
    const manager = await seedStaffActor(b, 'manager', { write: true });
    await expectSqlState(
      asApi(
        ctxOf(b, manager),
        (tx) => tx`insert into app.staff_members (organization_id, display_name, state, phone_e164)
          values (${b.orgId}, 'dup', 'invited', ${manager.phone!})`,
      ),
      '23505',
      'staff_members_org_phone_key',
    );
  });
});

describe('app.staff_has_live_grant', () => {
  const has = (ctx: ApiContext, staffId: string) =>
    asApi(ctx, async (tx) => (await tx`select app.staff_has_live_grant(${staffId}::uuid) as ok`)[0]!['ok'] as boolean);

  it('sees live grants in every branch of the actor organization, and nothing else', async () => {
    const b = await seedBranch();
    const b2 = await seedBranchIn(b.orgId);
    const manager = await seedStaffActor(b, 'manager', { write: true });
    const elsewhere = await seedStaffActor(b2, 'trainer');
    const bare = await seedStaff(b.orgId);
    const stranger = await seedStaffActor(await seedBranch(), 'trainer');
    const ctx = ctxOf(b, manager);
    expect(await has(ctx, elsewhere.staffId!)).toBe(true);
    expect(await has(ctx, bare)).toBe(false);
    expect(await has(ctx, stranger.staffId!)).toBe(false);
    expect(await has(ctx, randomUUID())).toBe(false);
    await owner`update app.staff_role_grants set revoked_at = now() where staff_id = ${elsewhere.staffId!}`;
    expect(await has(ctx, elsewhere.staffId!)).toBe(false);
  });
});
