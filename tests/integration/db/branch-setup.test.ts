import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { afterAll, describe, expect, it } from 'vitest';
import { runSetup, type Step } from '../../../packages/branch-setup/src/setup.js';
import { LANDMARK, type SetupSpec } from '../../../packages/branch-setup/src/spec.js';
import { owner } from './support/db.js';
import { randomPhone, seedAccount } from './support/fixtures.js';
import { IMPORT_URL } from './support/imports.js';

/** LANDMARK with fresh ids, so tests never collide with each other or with a local `apply` of the real ids. */
function freshSpec(): SetupSpec {
  return { ...LANDMARK, orgId: randomUUID(), branchId: randomUUID() };
}

const kinds = (steps: Step[]) => steps.map((s) => s.kind);

async function counts(spec: SetupSpec) {
  const [r] = await owner<{ hours: number; prices: number; grants: number; audits: number; staff: number }[]>`
    select
      (select count(*)::int from app.branch_opening_hours where branch_id = ${spec.branchId}) as hours,
      (select count(*)::int from app.package_prices where branch_id = ${spec.branchId}) as prices,
      (select count(*)::int from app.staff_role_grants where branch_id = ${spec.branchId}) as grants,
      (select count(*)::int from app.audit_log where branch_id = ${spec.branchId}) as audits,
      (select count(*)::int from app.staff_members where organization_id = ${spec.orgId}) as staff`;
  return r!;
}

describe('runSetup', () => {
  it('plan writes nothing', async () => {
    const spec = freshSpec();
    const steps = await runSetup(owner, spec, { phone: randomPhone(), name: 'מנהל בדיקה' }, { apply: false });
    expect(steps.length).toBeGreaterThanOrEqual(7);
    expect(steps.every((s) => s.kind === 'create')).toBe(true);
    const rows = await owner`select 1 from app.organizations where id = ${spec.orgId}`;
    expect(rows).toHaveLength(0);
  });

  it('apply creates a usable branch', async () => {
    const spec = freshSpec();
    const phone = randomPhone();
    await runSetup(owner, spec, { phone, name: 'מנהל בדיקה' }, { apply: true });

    const [b] = await owner<{ name_he: string; name_en: string; timezone: string; whatsapp_phone_e164: string }[]>`
      select name_he, name_en, timezone, whatsapp_phone_e164 from app.branches where id = ${spec.branchId}`;
    expect(b).toEqual({ name_he: spec.nameHe, name_en: spec.nameEn, timezone: 'Asia/Jerusalem', whatsapp_phone_e164: spec.whatsapp });

    const c = await counts(spec);
    expect(c.prices).toBe(15);
    const hours = await owner<{ weekday: number; start: string; end: string }[]>`
      select weekday, to_char(local_start, 'HH24:MI') as start, to_char(local_end, 'HH24:MI') as end
        from app.branch_opening_hours where branch_id = ${spec.branchId} order by weekday, local_start`;
    expect(hours).toEqual(spec.hours);

    const listed = await owner`select 1 from app.public_branches() where branch_id = ${spec.branchId}`;
    expect(listed).toHaveLength(1);

    const [s] = await owner<{ id: string; state: string; staff_number: number | null; account_id: string | null }[]>`
      select id, state, staff_number, account_id from app.staff_members
       where organization_id = ${spec.orgId} and phone_e164 = ${phone}`;
    expect(s!.state).toBe('invited');
    expect(s!.staff_number).not.toBeNull();
    expect(s!.account_id).toBeNull();

    const grants = await owner<{ role: string; can_read: boolean; can_write: boolean }[]>`
      select role, can_read, can_write from app.staff_role_grants
       where staff_id = ${s!.id} and branch_id = ${spec.branchId} and revoked_at is null`;
    expect(grants).toEqual([{ role: 'manager', can_read: true, can_write: true }]);

    const audits = await owner<{ action: string; actor_role: string; after_redacted: unknown }[]>`
      select action, actor_role, after_redacted from app.audit_log
       where subject_id = ${s!.id} and subject_kind = 'staff'`;
    expect(audits).toHaveLength(1);
    expect(audits[0]!.action).toBe('staff.create');
    expect(audits[0]!.actor_role).toBe('operator');
    expect(JSON.stringify(audits[0]!.after_redacted)).not.toContain(phone.slice(4));
  });

  it('second apply changes nothing', async () => {
    const spec = freshSpec();
    const manager = { phone: randomPhone(), name: 'מנהל בדיקה' };
    await runSetup(owner, spec, manager, { apply: true });
    const before = await counts(spec);
    const steps = await runSetup(owner, spec, manager, { apply: true });
    expect(new Set(kinds(steps))).toEqual(new Set(['keep']));
    expect(await counts(spec)).toEqual(before);
  });

  it('keeps edited hours', async () => {
    const spec = freshSpec();
    const manager = { phone: randomPhone(), name: 'מנהל בדיקה' };
    await runSetup(owner, spec, manager, { apply: true });
    await owner`delete from app.branch_opening_hours
                 where branch_id = ${spec.branchId} and weekday = 6 and local_start = '17:00'`;
    const steps = await runSetup(owner, spec, manager, { apply: true });
    expect(steps.filter((s) => s.kind === 'differs').map((s) => s.what).join(' ')).toMatch(/hours/i);
    // Landmark has 8 windows (Sun–Thu, Fri, two on Sat); the run must leave the manager's 7 as they are.
    expect((await counts(spec)).hours).toBe(spec.hours.length - 1);
  });

  it('adds the grant to an existing staff row', async () => {
    const spec = freshSpec();
    const phone = randomPhone();
    // A first run creates the organization and branch; its manager grant is removed so the branch has no manager,
    // and then the person is made a trainer by hand.
    await runSetup(owner, spec, { phone: randomPhone(), name: 'מנהל אחר' }, { apply: true });
    await owner`delete from app.staff_role_grants where branch_id = ${spec.branchId} and role = 'manager'`;
    const staffId = randomUUID();
    await owner`insert into app.staff_members (id, organization_id, display_name, state, phone_e164)
                values (${staffId}, ${spec.orgId}, 'מאמן', 'invited', ${phone})`;
    await owner`insert into app.staff_role_grants (organization_id, branch_id, staff_id, role, can_read, can_write)
                values (${spec.orgId}, ${spec.branchId}, ${staffId}, 'trainer', true, true)`;

    await runSetup(owner, spec, { phone, name: 'מנהל בדיקה' }, { apply: true });

    const rows = await owner`select id from app.staff_members where organization_id = ${spec.orgId} and phone_e164 = ${phone}`;
    expect(rows).toHaveLength(1);
    const roles = await owner<{ role: string }[]>`
      select role from app.staff_role_grants where staff_id = ${staffId} and revoked_at is null order by role`;
    expect(roles.map((r) => r.role)).toEqual(['manager', 'trainer']);
  });

  async function managerGrants(spec: SetupSpec) {
    return owner<{ phone: string; live: boolean }[]>`
      select s.phone_e164 as phone, g.revoked_at is null as live
        from app.staff_role_grants g join app.staff_members s on s.id = g.staff_id
       where g.branch_id = ${spec.branchId} and g.role = 'manager' order by g.created_at`;
  }

  it('leaves a manager grant that was revoked in the app', async () => {
    const spec = freshSpec();
    const manager = { phone: randomPhone(), name: 'מנהל בדיקה' };
    await runSetup(owner, spec, manager, { apply: true });
    await owner`update app.staff_role_grants set revoked_at = now()
                 where branch_id = ${spec.branchId} and role = 'manager'`;
    const before = await counts(spec);

    const steps = await runSetup(owner, spec, manager, { apply: true });

    expect(steps.filter((s) => s.kind === 'differs').map((s) => s.what).join(' ')).toMatch(/revoked/);
    expect(kinds(steps)).not.toContain('create');
    expect(await managerGrants(spec)).toEqual([{ phone: manager.phone, live: false }]);
    expect(await counts(spec)).toEqual(before);
  });

  it('leaves a disabled staff row', async () => {
    const spec = freshSpec();
    const manager = { phone: randomPhone(), name: 'מנהל בדיקה' };
    await runSetup(owner, spec, manager, { apply: true });
    // As if deactivated in the app: the row is disabled and its grants revoked.
    await owner`update app.staff_members set state = 'disabled'
                 where organization_id = ${spec.orgId} and phone_e164 = ${manager.phone}`;
    await owner`update app.staff_role_grants set revoked_at = now() where branch_id = ${spec.branchId}`;
    const before = await counts(spec);

    const steps = await runSetup(owner, spec, manager, { apply: true });

    expect(steps.filter((s) => s.kind === 'differs').map((s) => s.what).join(' ')).toMatch(/disabled/);
    expect(kinds(steps)).not.toContain('create');
    const [s] = await owner<{ state: string }[]>`
      select state from app.staff_members where organization_id = ${spec.orgId} and phone_e164 = ${manager.phone}`;
    expect(s!.state).toBe('disabled');
    expect(await managerGrants(spec)).toEqual([{ phone: manager.phone, live: false }]);
    expect(await counts(spec)).toEqual(before);
  });

  it('does not add a second manager when the phone changed', async () => {
    const spec = freshSpec();
    const first = { phone: randomPhone(), name: 'מנהל בדיקה' };
    await runSetup(owner, spec, first, { apply: true });
    const before = await counts(spec);

    const steps = await runSetup(owner, spec, { phone: randomPhone(), name: 'מנהל אחר' }, { apply: true });

    expect(steps.filter((s) => s.kind === 'differs').map((s) => s.what).join(' ')).toMatch(/already has a manager/);
    expect(kinds(steps)).not.toContain('create');
    expect(await managerGrants(spec)).toEqual([{ phone: first.phone, live: true }]);
    expect(await counts(spec)).toEqual(before);
  });

  it('links an account that already holds the phone', async () => {
    const spec = freshSpec();
    const phone = randomPhone();
    const accountId = await seedAccount();
    await owner`update app.app_accounts
                   set verified_phone_e164 = ${phone}, phone_verified_at = now(), phone_proof_revision = 1
                 where id = ${accountId}`;

    const steps = await runSetup(owner, spec, { phone, name: 'מנהל בדיקה' }, { apply: true });

    expect(kinds(steps)).toContain('link');
    const [s] = await owner<{ state: string; account_id: string | null }[]>`
      select state, account_id from app.staff_members where organization_id = ${spec.orgId} and phone_e164 = ${phone}`;
    expect(s).toEqual({ state: 'active', account_id: accountId });
  });

  describe('as a non-owner login', () => {
    const operator = postgres(IMPORT_URL, { max: 1, onnotice: () => {} });
    afterAll(() => operator.end({ timeout: 1 }));

    it('refuses a non-owner login', async () => {
      await expect(
        runSetup(operator, freshSpec(), { phone: randomPhone(), name: 'מנהל בדיקה' }, { apply: true }),
      ).rejects.toThrow('NOT_OWNER');
    });
  });
});
