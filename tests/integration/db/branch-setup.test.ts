import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { afterAll, describe, expect, it } from 'vitest';
import { runSetup, type Step } from '../../../packages/branch-setup/src/setup.js';
import { LANDMARK, STAGING, type SetupSpec } from '../../../packages/branch-setup/src/spec.js';
import { owner } from './support/db.js';
import { randomPhone, seedAccount } from './support/fixtures.js';
import { IMPORT_URL } from './support/imports.js';

/** LANDMARK with fresh ids, so tests never collide with each other or with a local `apply` of the real ids. */
function freshSpec(): SetupSpec {
  return { ...LANDMARK, orgId: randomUUID(), branchId: randomUUID() };
}

const kinds = (steps: Step[]) => steps.map((s) => s.kind);
const differs = (steps: Step[]) => steps.filter((s) => s.kind === 'differs').map((s) => s.what).join(' ');

/** The operator id the audit rows must carry (D369). */
const OPERATOR = randomUUID();

async function staffAudits(staffId: string) {
  return owner<{ action: string; actor_role: string; actor_operator_id: string | null; before_redacted: unknown; after_redacted: unknown }[]>`
    select action, actor_role, actor_operator_id::text, before_redacted, after_redacted from app.audit_log
     where subject_id = ${staffId} and subject_kind = 'staff' order by created_at`;
}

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
    const steps = await runSetup(owner, spec, { phone: randomPhone(), name: 'מנהל בדיקה' }, { apply: false, operatorId: OPERATOR });
    expect(steps.length).toBeGreaterThanOrEqual(7);
    expect(steps.every((s) => s.kind === 'create')).toBe(true);
    const rows = await owner`select 1 from app.organizations where id = ${spec.orgId}`;
    expect(rows).toHaveLength(0);
  });

  it('apply creates a usable branch', async () => {
    const spec = freshSpec();
    const phone = randomPhone();
    await runSetup(owner, spec, { phone, name: 'מנהל בדיקה' }, { apply: true, operatorId: OPERATOR });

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

    // The same shape as the API's staff create (admin.ts), with the operator who ran it.
    const audits = await staffAudits(s!.id);
    expect(audits).toEqual([
      {
        action: 'staff.create',
        actor_role: 'operator',
        actor_operator_id: OPERATOR,
        before_redacted: null,
        after_redacted: { state: 'invited', roles: ['manager'], staff_number: s!.staff_number },
      },
    ]);
    expect(JSON.stringify(audits[0]!.after_redacted)).not.toContain(phone.slice(4));
  });

  it('second apply changes nothing', async () => {
    const spec = freshSpec();
    const manager = { phone: randomPhone(), name: 'מנהל בדיקה' };
    await runSetup(owner, spec, manager, { apply: true, operatorId: OPERATOR });
    const before = await counts(spec);
    const steps = await runSetup(owner, spec, manager, { apply: true, operatorId: OPERATOR });
    expect(new Set(kinds(steps))).toEqual(new Set(['keep']));
    // Managers edit prices in the app, so the list is only checked for presence, and the line says so.
    expect(steps.map((s) => s.what)).toContain('price list (present, not compared with the defaults)');
    expect(await counts(spec)).toEqual(before);
  });

  it('keeps edited hours', async () => {
    const spec = freshSpec();
    const manager = { phone: randomPhone(), name: 'מנהל בדיקה' };
    await runSetup(owner, spec, manager, { apply: true, operatorId: OPERATOR });
    await owner`delete from app.branch_opening_hours
                 where branch_id = ${spec.branchId} and weekday = 6 and local_start = '17:00'`;
    const steps = await runSetup(owner, spec, manager, { apply: true, operatorId: OPERATOR });
    expect(steps.filter((s) => s.kind === 'differs').map((s) => s.what).join(' ')).toMatch(/hours/i);
    // Landmark has 8 windows (Sun–Thu, Fri, two on Sat); the run must leave the manager's 7 as they are.
    expect((await counts(spec)).hours).toBe(spec.hours.length - 1);
  });

  it('keeps an address edited in the app', async () => {
    const spec = freshSpec();
    const manager = { phone: randomPhone(), name: 'מנהל בדיקה' };
    await runSetup(owner, spec, manager, { apply: true, operatorId: OPERATOR });
    await owner`update app.branch_profiles set address_en = 'Edited 1, Tel Aviv' where branch_id = ${spec.branchId}`;

    const steps = await runSetup(owner, spec, manager, { apply: true, operatorId: OPERATOR });

    expect(differs(steps)).toContain('address_en is "Edited 1, Tel Aviv"');
    const [p] = await owner<{ address_he: string; address_en: string }[]>`
      select address_he, address_en from app.branch_profiles where branch_id = ${spec.branchId}`;
    expect(p).toEqual({ address_he: spec.addressHe, address_en: 'Edited 1, Tel Aviv' });
  });

  it('names the differing fields and no old value when the spec holds made-up details (D448)', async () => {
    const real = freshSpec();
    const manager = { phone: randomPhone(), name: 'מנהל בדיקה' };
    await runSetup(owner, real, manager, { apply: true, operatorId: OPERATOR });
    const madeUp: SetupSpec = { ...STAGING, orgId: real.orgId, branchId: real.branchId };

    const steps = await runSetup(owner, madeUp, { ...manager, name: 'שם אחר לגמרי' }, { apply: true, operatorId: OPERATOR });

    const lines = differs(steps);
    expect(lines).toContain('organization Example Gym (' + real.orgId + '): name differ (values not shown)');
    expect(lines).toContain('name_he, name_en, whatsapp_phone_e164 differ (values not shown)');
    expect(lines).toContain('address_he, address_en differ (values not shown)');
    expect(lines).toContain('display_name differ (values not shown)');
    const printed = steps.map((s) => s.what).join(' | ');
    for (const old of [real.orgName, real.nameHe, real.nameEn, real.whatsapp, real.addressHe, real.addressEn, manager.name]) {
      expect(printed).not.toContain(old);
    }
    // nothing was changed: the existing record is only reported
    const [b] = await owner<{ name_he: string }[]>`select name_he from app.branches where id = ${real.branchId}`;
    expect(b!.name_he).toBe(real.nameHe);
  });

  it('still shows the value without the made-up flag (the two tests above pin the exact lines)', async () => {
    const real = freshSpec();
    const manager = { phone: randomPhone(), name: 'מנהל בדיקה' };
    await runSetup(owner, real, manager, { apply: true, operatorId: OPERATOR });
    const steps = await runSetup(owner, { ...real, nameEn: 'Edited Branch Name' }, manager, { apply: true, operatorId: OPERATOR });
    expect(differs(steps)).not.toContain('differ (values not shown)');
  });

  it('keeps a manager name edited in the app', async () => {
    const spec = freshSpec();
    const manager = { phone: randomPhone(), name: 'מנהל בדיקה' };
    await runSetup(owner, spec, manager, { apply: true, operatorId: OPERATOR });
    // L16: display_name follows name_he and name_en, so an edit made in the app sets a name column.
    await owner`update app.staff_members set name_he = 'שם אחר'
                 where organization_id = ${spec.orgId} and phone_e164 = ${manager.phone}`;

    const steps = await runSetup(owner, spec, manager, { apply: true, operatorId: OPERATOR });

    expect(differs(steps)).toContain('display_name is "שם אחר"');
    const [s] = await owner<{ display_name: string }[]>`
      select display_name from app.staff_members where organization_id = ${spec.orgId} and phone_e164 = ${manager.phone}`;
    expect(s!.display_name).toBe('שם אחר');
  });

  it('adds the grant to an existing staff row', async () => {
    const spec = freshSpec();
    const phone = randomPhone();
    // A first run creates the organization and branch; its manager grant is removed so the branch has no manager,
    // and then the person is made a trainer by hand.
    await runSetup(owner, spec, { phone: randomPhone(), name: 'מנהל אחר' }, { apply: true, operatorId: OPERATOR });
    await owner`delete from app.staff_role_grants where branch_id = ${spec.branchId} and role = 'manager'`;
    const staffId = randomUUID();
    await owner`insert into app.staff_members (id, organization_id, display_name, state, phone_e164)
                values (${staffId}, ${spec.orgId}, 'מאמן', 'invited', ${phone})`;
    await owner`insert into app.staff_role_grants (organization_id, branch_id, staff_id, role, can_read, can_write)
                values (${spec.orgId}, ${spec.branchId}, ${staffId}, 'trainer', true, true)`;
    const [v0] = await owner<{ version: number }[]>`select version::int from app.staff_members where id = ${staffId}`;

    await runSetup(owner, spec, { phone, name: 'מנהל בדיקה' }, { apply: true, operatorId: OPERATOR });

    const rows = await owner`select id from app.staff_members where organization_id = ${spec.orgId} and phone_e164 = ${phone}`;
    expect(rows).toHaveLength(1);
    const roles = await owner<{ role: string }[]>`
      select role from app.staff_role_grants where staff_id = ${staffId} and revoked_at is null order by role`;
    expect(roles.map((r) => r.role)).toEqual(['manager', 'trainer']);
    // The row's version moves, as the API's role change does, so a client holding the old version must reload.
    const [v1] = await owner<{ version: number }[]>`select version::int from app.staff_members where id = ${staffId}`;
    expect(v1!.version).toBe(v0!.version + 1);
    // Roles in rank order, as the API audits them.
    expect(await staffAudits(staffId)).toEqual([
      {
        action: 'staff.roles',
        actor_role: 'operator',
        actor_operator_id: OPERATOR,
        before_redacted: { state: 'invited', roles: ['trainer'] },
        after_redacted: { state: 'invited', roles: ['trainer', 'manager'] },
      },
    ]);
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
    await runSetup(owner, spec, manager, { apply: true, operatorId: OPERATOR });
    await owner`update app.staff_role_grants set revoked_at = now()
                 where branch_id = ${spec.branchId} and role = 'manager'`;
    const before = await counts(spec);

    const steps = await runSetup(owner, spec, manager, { apply: true, operatorId: OPERATOR });

    expect(steps.filter((s) => s.kind === 'differs').map((s) => s.what).join(' ')).toMatch(/revoked/);
    expect(kinds(steps)).not.toContain('create');
    expect(await managerGrants(spec)).toEqual([{ phone: manager.phone, live: false }]);
    expect(await counts(spec)).toEqual(before);
  });

  it('leaves a disabled staff row', async () => {
    const spec = freshSpec();
    const manager = { phone: randomPhone(), name: 'מנהל בדיקה' };
    await runSetup(owner, spec, manager, { apply: true, operatorId: OPERATOR });
    // As if deactivated in the app: the row is disabled and its grants revoked.
    await owner`update app.staff_members set state = 'disabled'
                 where organization_id = ${spec.orgId} and phone_e164 = ${manager.phone}`;
    await owner`update app.staff_role_grants set revoked_at = now() where branch_id = ${spec.branchId}`;
    const before = await counts(spec);

    const steps = await runSetup(owner, spec, manager, { apply: true, operatorId: OPERATOR });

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
    await runSetup(owner, spec, first, { apply: true, operatorId: OPERATOR });
    const before = await counts(spec);

    const steps = await runSetup(owner, spec, { phone: randomPhone(), name: 'מנהל אחר' }, { apply: true, operatorId: OPERATOR });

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

    const steps = await runSetup(owner, spec, { phone, name: 'מנהל בדיקה' }, { apply: true, operatorId: OPERATOR });

    expect(kinds(steps)).toContain('link');
    const [s] = await owner<{ id: string; state: string; account_id: string | null }[]>`
      select id, state, account_id from app.staff_members where organization_id = ${spec.orgId} and phone_e164 = ${phone}`;
    expect({ state: s!.state, account_id: s!.account_id }).toEqual({ state: 'active', account_id: accountId });
    // The audit records the row as it ended up, linked, as the API's staff create does.
    const audits = await staffAudits(s!.id);
    expect(audits[0]!.after_redacted).toMatchObject({ state: 'active' });
  });

  describe('as a non-owner login', () => {
    const operator = postgres(IMPORT_URL, { max: 1, onnotice: () => {} });
    afterAll(() => operator.end({ timeout: 1 }));

    it('refuses a non-owner login', async () => {
      await expect(
        runSetup(operator, freshSpec(), { phone: randomPhone(), name: 'מנהל בדיקה' }, { apply: true, operatorId: OPERATOR }),
      ).rejects.toThrow('NOT_OWNER');
    });
  });
});
