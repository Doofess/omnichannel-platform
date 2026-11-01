import { describe, expect, it } from 'vitest';
import { ROLE_PERMISSIONS, STAFF_ROLES } from '../../../packages/booking-domain/src/roles.js';
import { asApi, owner } from './support/db.js';
import { seedBranch, seedMemberActor, seedStaffActor, type Actor } from './support/fixtures.js';

/** Plan 30, Task 2: the SQL mirror of the role map, the manager-family role checks and the role-literal inventory. */

describe('app.role_permissions', () => {
  it('equals ROLE_PERMISSIONS', async () => {
    const rows = await owner<{ role: string; permission: string }[]>`
      select role, permission from app.role_permissions`;
    const sql = rows.map((r) => `${r.role}|${r.permission}`).sort();
    const ts = STAFF_ROLES.flatMap((role) => ROLE_PERMISSIONS[role].map((p) => `${role}|${p}`)).sort();
    expect(sql).toEqual(ts);
  });

  it('is readable by app_api and writable by nobody but the owner', async () => {
    const [r] = await owner<{ sel: boolean; ins: boolean; upd: boolean; del: boolean }[]>`
      select has_table_privilege('app_api', 'app.role_permissions', 'SELECT') as sel,
             has_table_privilege('app_api', 'app.role_permissions', 'INSERT') as ins,
             has_table_privilege('app_api', 'app.role_permissions', 'UPDATE') as upd,
             has_table_privilege('app_api', 'app.role_permissions', 'DELETE') as del`;
    expect(r).toEqual({ sel: true, ins: false, upd: false, del: false });
  });
});

describe('role values', () => {
  it('every role can be granted', async () => {
    const b = await seedBranch();
    for (const role of STAFF_ROLES) {
      const s = await seedStaffActor(b, role, { write: true });
      const [g] = await owner`
        select role from app.staff_role_grants where staff_id = ${s.staffId!} and revoked_at is null`;
      expect(g?.['role']).toBe(role);
    }
  });

  it('every persisted actor-role column accepts every role', async () => {
    // CHECK constraints on columns named %role in schema app whose list names the staff roles. The query finds
    // them; nothing here hard-codes the tables. A constraint such as "<> ALL (list) OR staff id is not null" lists
    // the staff roles too, and must list the new ones, so that they need a staff id as well.
    const rows = await owner<{ tbl: string; conname: string; def: string }[]>`
      select c.conrelid::regclass::text as tbl, c.conname, pg_get_constraintdef(c.oid) as def
        from pg_constraint c
        join pg_namespace n on n.oid = c.connamespace
       where n.nspname = 'app' and c.contype = 'c'
         and exists (select 1 from pg_attribute a
                      where a.attrelid = c.conrelid and a.attnum = any (c.conkey) and a.attname like '%role')
       order by 1, 2`;
    const listing = rows
      .map((r) => ({ ...r, literals: [...r.def.matchAll(/'([a-z_]+)'::text/g)].map((m) => m[1]!) }))
      .filter((r) => ['trainer', 'consultant', 'receptionist', 'manager'].some((x) => r.literals.includes(x)));
    expect(listing.length).toBeGreaterThan(0);
    const missing = listing
      .map((r) => ({
        constraint: `${r.tbl}.${r.conname}`,
        missing: STAFF_ROLES.filter((role) => !r.literals.includes(role)),
      }))
      .filter((r) => r.missing.length > 0);
    expect(missing).toEqual([]);
  });
});

/**
 * Objects in schema app whose policy text or function body names a role literal. Task 2 starts with an empty
 * allowlist and records what it finds in TODO_TASK3; Task 3 empties that list, leaving only objects whose literal is
 * still correct (the relational trainer/consultant arms), each with a one-line reason in ALLOWED.
 */
const ALLOWED: Record<string, string> = {
  'function:actor_has_role': 'defines the manager family: argument manager matches the family members',
};

const TODO_TASK3: string[] = [
  'function:actor_may_write_appointment',
  'function:actor_owns_profile',
  'function:branch_team',
  'function:check_appointment_provider_kind',
  'function:check_assignment_consultant',
  'function:check_assignment_trainer',
  'function:check_import_approver',
  'function:check_override_manager',
  'function:check_period_kind',
  'function:couple_has_future_sessions',
  'function:couple_request_answer',
  'function:desk_request_approve',
  'function:desk_request_decline',
  'function:desk_requests_open',
  'function:guard_appointment_identity',
  'function:guard_member_admin_update',
  'function:guard_package_admin_update',
  'function:guard_package_booking_update',
  'function:guard_staff_card',
  'function:guard_staff_certificate',
  'function:is_enabled_trainer_provider',
  'function:lock_availability_edit',
  'function:member_appointment_trainer_whatsapp',
  'function:member_busy',
  'function:member_provider_directory',
  'function:record_import_approval',
  'function:save_contact_preferences',
  'function:save_standing_series',
  'function:staff_sees_member',
  'function:standing_authorize',
  'function:stop_couple_standing_series',
  'function:stop_standing_series',
  'policy:admission_events.admission_events_insert',
  'policy:admission_events.admission_events_select',
  'policy:appointments.appointments_insert',
  'policy:appointments.appointments_select',
  'policy:appointments.appointments_update',
  'policy:audit_log.audit_log_insert',
  'policy:audit_log.audit_log_select',
  'policy:availability_override_windows.availability_override_windows_delete',
  'policy:availability_override_windows.availability_override_windows_insert',
  'policy:availability_periods.availability_periods_update',
  'policy:availability_template_windows.availability_template_windows_delete',
  'policy:availability_template_windows.availability_template_windows_insert',
  'policy:availability_templates.availability_templates_insert',
  'policy:availability_templates.availability_templates_update',
  'policy:branch_opening_hours.branch_opening_hours_delete',
  'policy:branch_opening_hours.branch_opening_hours_insert',
  'policy:branch_opening_hours.branch_opening_hours_update',
  'policy:branch_profiles.branch_profiles_insert',
  'policy:branch_profiles.branch_profiles_update',
  'policy:branch_special_hour_windows.branch_special_hour_windows_delete',
  'policy:branch_special_hour_windows.branch_special_hour_windows_insert',
  'policy:branch_special_hour_windows.branch_special_hour_windows_update',
  'policy:branch_special_hours.branch_special_hours_delete',
  'policy:branch_special_hours.branch_special_hours_insert',
  'policy:branch_special_hours.branch_special_hours_update',
  'policy:branches.branches_insert',
  'policy:branches.branches_update',
  'policy:consultant_assignments.consultant_assignments_insert',
  'policy:consultant_assignments.consultant_assignments_select',
  'policy:consultant_assignments.consultant_assignments_update',
  'policy:couple_link_requests.couple_link_requests_insert',
  'policy:couple_link_requests.couple_link_requests_select',
  'policy:couple_link_requests.couple_link_requests_update',
  'policy:couples.couples_insert',
  'policy:couples.couples_update',
  'policy:credit_ledger.credit_ledger_insert',
  'policy:credit_ledger.credit_ledger_select',
  'policy:credit_overrides.credit_overrides_insert',
  'policy:credit_overrides.credit_overrides_update',
  'policy:customers.customers_update',
  'policy:import_batches.import_batches_select',
  'policy:import_batches.import_batches_update',
  'policy:import_rows.import_rows_select',
  'policy:import_source_links.import_source_links_select',
  'policy:member_auth_bindings.member_auth_bindings_insert',
  'policy:member_auth_bindings.member_auth_bindings_select',
  'policy:member_auth_bindings.member_auth_bindings_update',
  'policy:member_records.member_records_update',
  'policy:organizations.organizations_insert',
  'policy:organizations.organizations_update',
  'policy:outbox_events.outbox_events_insert',
  'policy:phone_registry.phone_registry_update',
  'policy:provider_profiles.provider_profiles_insert',
  'policy:provider_profiles.provider_profiles_update',
  'policy:recovery_requests.recovery_requests_insert',
  'policy:recovery_requests.recovery_requests_select',
  'policy:recovery_requests.recovery_requests_update',
  'policy:staff_cards.staff_cards_insert',
  'policy:staff_cards.staff_cards_update',
  'policy:staff_certificates.staff_certificates_insert',
  'policy:staff_certificates.staff_certificates_update',
  'policy:staff_members.staff_members_insert',
  'policy:staff_members.staff_members_update',
  'policy:staff_role_grants.staff_role_grants_insert',
  'policy:staff_role_grants.staff_role_grants_update',
  'policy:standing_series.standing_series_select',
  'policy:trainer_assignments.trainer_assignments_insert',
  'policy:trainer_assignments.trainer_assignments_update',
  'policy:trainer_settings.trainer_settings_insert',
  'policy:trainer_settings.trainer_settings_update',
  'policy:workout_packages.workout_packages_insert',
  'policy:workout_packages.workout_packages_select',
  'policy:workout_packages.workout_packages_update',
];

const LITERAL_RE = `'(trainer|consultant|receptionist|manager)'`;

async function objectsWithRoleLiterals(): Promise<string[]> {
  const rows = await owner<{ name: string }[]>`
    select 'policy:' || tablename || '.' || policyname as name
      from pg_policies
     where schemaname = 'app'
       and (coalesce(qual, '') ~ ${LITERAL_RE} or coalesce(with_check, '') ~ ${LITERAL_RE})
    union
    select 'function:' || p.proname as name
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'app' and p.prosrc ~ ${LITERAL_RE}
     order by 1`;
  return rows.map((r) => r.name);
}

describe('role literals in policies and functions', () => {
  it('the inventory is exactly ALLOWED plus TODO_TASK3', async () => {
    const found = await objectsWithRoleLiterals();
    expect(found).toEqual([...Object.keys(ALLOWED), ...TODO_TASK3].sort());
  });

  // Fails until Task 3 rewrites the objects in TODO_TASK3. Then drop the .fails.
  it.fails('no stray role literals', async () => {
    const found = await objectsWithRoleLiterals();
    const stray = found.filter((name) => !(name in ALLOWED));
    expect(stray).toEqual([]);
  });
});

function actAs(actor: Actor, b: { orgId: string; branchId: string }, permission: string) {
  return asApi({ orgId: b.orgId, branchId: b.branchId, actor }, async (tx) => {
    const [r] = await tx`select app.actor_can(${permission}) as ok`;
    return r?.['ok'] as boolean;
  });
}

describe('app.actor_can', () => {
  it('a vice manager has staff.admin but neither credits.cancel_no_charge nor price_list.edit', async () => {
    const b = await seedBranch();
    const v = await seedStaffActor(b, 'vice_manager', { write: true });
    expect(await actAs(v, b, 'staff.admin')).toBe(true);
    expect(await actAs(v, b, 'credits.cancel_no_charge')).toBe(false);
    expect(await actAs(v, b, 'price_list.edit')).toBe(false);
  });

  it('a trainer who also holds manager gets no manager permission while acting as trainer', async () => {
    const b = await seedBranch();
    const t = await seedStaffActor(b, 'trainer', { write: true });
    await owner`
      insert into app.staff_role_grants (organization_id, branch_id, staff_id, role, can_read, can_write)
      values (${b.orgId}, ${b.branchId}, ${t.staffId!}, 'manager', true, true)`;
    expect(await actAs(t, b, 'staff.admin')).toBe(false);
    expect(await actAs({ ...t, role: 'manager' }, b, 'staff.admin')).toBe(true);
  });

  it('is false without a write grant, for an unknown permission and for a member', async () => {
    const b = await seedBranch();
    const readOnly = await seedStaffActor(b, 'manager');
    expect(await actAs(readOnly, b, 'staff.admin')).toBe(false);
    const m = await seedStaffActor(b, 'manager', { write: true });
    expect(await actAs(m, b, 'no.such_permission')).toBe(false);
    const member = await seedMemberActor(b);
    expect(await actAs(member, b, 'members.register')).toBe(false);
  });
});

describe('app.actor_has_role and app.actor_is_staff', () => {
  function check(actor: Actor, b: { orgId: string; branchId: string }, role: string) {
    return asApi({ orgId: b.orgId, branchId: b.branchId, actor }, async (tx) => {
      const [r] = await tx`select app.actor_has_role(${role}, true) as has, app.actor_is_staff(true) as staff`;
      return r as { has: boolean; staff: boolean };
    });
  }

  it('the argument manager matches every manager-family acting role and no other', async () => {
    const b = await seedBranch();
    for (const role of STAFF_ROLES) {
      const s = await seedStaffActor(b, role, { write: true });
      const family = ['manager', 'vice_manager', 'fitness_manager', 'area_manager', 'chain_admin'].includes(role);
      expect((await check(s, b, 'manager')).has, `manager vs ${role}`).toBe(family);
      expect((await check(s, b, role)).has, `${role} vs ${role}`).toBe(true);
      expect((await check(s, b, role)).staff, `staff ${role}`).toBe(true);
    }
  });

  it('a vice manager does not match trainer, and a trainer does not match vice_manager', async () => {
    const b = await seedBranch();
    const v = await seedStaffActor(b, 'vice_manager', { write: true });
    const t = await seedStaffActor(b, 'trainer', { write: true });
    expect((await check(v, b, 'trainer')).has).toBe(false);
    expect((await check(t, b, 'vice_manager')).has).toBe(false);
  });
});

describe('app.me_branches role_permissions', () => {
  it('a member and fitness manager account gets one entry with the map list', async () => {
    const b = await seedBranch();
    const m = await seedMemberActor(b);
    const staffId = crypto.randomUUID();
    const [acct] = await owner`select verified_phone_e164 as phone from app.app_accounts where id = ${m.accountId}`;
    await owner`
      insert into app.staff_members (id, organization_id, account_id, display_name, state, phone_e164)
      values (${staffId}, ${b.orgId}, ${m.accountId}, ${'staff-' + staffId}, 'active', ${acct?.['phone'] as string})`;
    await owner`
      insert into app.staff_role_grants (organization_id, branch_id, staff_id, role, can_read, can_write)
      values (${b.orgId}, ${b.branchId}, ${staffId}, 'fitness_manager', true, true)`;
    const rows = await asApi(
      { orgId: '', branchId: '', actor: { ...m, role: 'account' } },
      async (tx) => {
        const [r] = await tx`select app.me_branches() as r`;
        return r?.['r'] as Record<string, unknown>[];
      },
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]?.['role_permissions']).toEqual([
      { role: 'fitness_manager', permissions: [...ROLE_PERMISSIONS.fitness_manager].sort() },
    ]);
  });

  it('a member-only account has no role_permissions key', async () => {
    const b = await seedBranch();
    const m = await seedMemberActor(b);
    const rows = await asApi(
      { orgId: '', branchId: '', actor: { ...m, role: 'account' } },
      async (tx) => {
        const [r] = await tx`select app.me_branches() as r`;
        return r?.['r'] as Record<string, unknown>[];
      },
    );
    expect(rows[0]).not.toHaveProperty('role_permissions');
  });
});
