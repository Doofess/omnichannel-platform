import { describe, expect, it } from 'vitest';
import { ROLE_PERMISSIONS, STAFF_ROLES } from '../../../packages/booking-domain/src/roles.js';
import { asApi, owner } from './support/db.js';
import { randomPhone, seedBranch, seedMemberActor, seedStaffActor, type Actor } from './support/fixtures.js';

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
 * Objects in schema app whose policy text or function body still names a role literal, each with the reason it is
 * correct. Every object that had to differ by manager-family role was rewritten in Task 3 (to app.actor_can or
 * app.role_in_manager_family); what remains is a provider kind, a relational arm, the definition of the family, or a
 * coarse manager-family check that the API's fine-grained check backs (spec section 3).
 */
const ALLOWED: Record<string, string> = {
  'function:account_outranks': 'D297 ceiling across organizations (the conditions of staff_outranks_actor)',
  'function:actor_has_role': 'defines the manager family: argument manager matches the family members',
  'function:actor_may_write_appointment': 'relational arms for member, trainer, consultant and receptionist; the manager family goes through role_in_manager_family and actor_can',
  'function:actor_owns_profile': 'provider kind or own provider record (a trainer or consultant provider), not a manager question',
  'function:branch_team': 'provider kind or own provider record (a trainer or consultant provider), not a manager question',
  'function:check_appointment_provider_kind': 'provider kind or own provider record (a trainer or consultant provider), not a manager question',
  'function:check_assignment_consultant': 'provider kind or own provider record (a trainer or consultant provider), not a manager question',
  'function:check_tour_giver': 'a tour is given by a receptionist by definition (D396): the giver grant, not a manager question',
  'function:check_assignment_trainer': 'provider kind or own provider record (a trainer or consultant provider), not a manager question',
  'function:check_period_kind': 'provider kind or own provider record (a trainer or consultant provider), not a manager question',
  'function:credit_request_problem': 'provider kind or own provider record (a trainer or consultant provider), not a manager question',
  'function:import_mappings_ok': 'the import mapping keys name provider kinds (trainer and consultant serial maps), not a role check',
  'function:guard_package_booking_update': 'limits apply to trainer, member and receptionist; the manager family is unrestricted, as manager was',
  'function:is_enabled_trainer_provider': 'provider kind or own provider record (a trainer or consultant provider), not a manager question',
  'function:lock_availability_edit': 'coarse manager-family check (spec §3)',
  'function:member_appointment_trainer_whatsapp': 'provider kind or own provider record (a trainer or consultant provider), not a manager question',
  'function:member_busy': 'coarse manager-family check (spec §3)',
  'function:member_provider_directory': 'provider kind or own provider record (a trainer or consultant provider), not a manager question',
  'function:record_import_approval': 'audit actor role: plain staff roles named, the manager family through role_in_manager_family',
  'function:role_in_manager_family': 'defines the manager family and the grant rank (mirrors MANAGER_FAMILY and ROLE_RANK)',
  'function:role_rank': 'defines the manager family and the grant rank (mirrors MANAGER_FAMILY and ROLE_RANK)',
  'function:save_contact_preferences': 'relational: a trainer provider acts on their own trainees and settings',
  'function:save_standing_series': 'coarse manager-family check (spec §3)',
  'function:set_member_details': 'relational: a trainer provider edits the gender and birth date of their own trainees only (D467)',
  'function:set_member_names':'relational: a trainer provider edits the names of their own trainees only (D442)',
  'function:staff_sees_member': 'relational: a trainer provider acts on their own trainees and settings',
  'function:staff_sees_sale': 'relational: a trainer provider reads the sales of their own trainees (a sale credits packages of members the trainer sees)',
  'function:staff_outranks_actor': 'D297 ceiling on staff rows',
  'function:standing_authorize': 'coarse manager-family check (spec §3)',
  'function:stop_couple_standing_series': 'coarse manager-family check (spec §3)',
  'function:stop_standing_series': 'coarse manager-family check (spec §3)',
  'policy:admission_events.admission_events_select': 'coarse manager-family check (spec §3)',
  'policy:appointments.appointments_insert': 'relational arms for member, trainer, consultant and receptionist; the manager family goes through role_in_manager_family and actor_can',
  'policy:appointments.appointments_select': 'coarse manager-family check (spec §3)',
  'policy:appointments.appointments_update': 'coarse manager-family check (spec §3)',
  'policy:audit_log.audit_log_select': 'coarse manager-family check (spec §3)',
  'policy:availability_override_windows.availability_override_windows_delete': 'coarse manager-family check (spec §3)',
  'policy:availability_override_windows.availability_override_windows_insert': 'coarse manager-family check (spec §3)',
  'policy:availability_periods.availability_periods_update': 'coarse manager-family check (spec §3)',
  'policy:availability_template_windows.availability_template_windows_delete': 'coarse manager-family check (spec §3)',
  'policy:availability_template_windows.availability_template_windows_insert': 'coarse manager-family check (spec §3)',
  'policy:availability_templates.availability_templates_insert': 'coarse manager-family check (spec §3)',
  'policy:availability_templates.availability_templates_update': 'coarse manager-family check (spec §3)',
  'policy:branches.branches_insert': 'coarse manager-family check (spec §3)',
  'policy:branches.branches_update': 'coarse manager-family check (spec §3)',
  'policy:consultant_assignments.consultant_assignments_insert': 'relational arms for member, trainer, consultant and receptionist; the manager family goes through role_in_manager_family and actor_can',
  'policy:consultant_assignments.consultant_assignments_select': 'relational arms for member, trainer, consultant and receptionist; the manager family goes through role_in_manager_family and actor_can',
  'policy:consultant_assignments.consultant_assignments_update': 'relational arms for member, trainer, consultant and receptionist; the manager family goes through role_in_manager_family and actor_can',
  'policy:credit_ledger.credit_ledger_insert': 'relational arms for consultant, receptionist and trainer plus the credits.cancel_no_charge block on a trainer or couples session return, for every role',
  'policy:credit_ledger.credit_ledger_select': 'receptionist sees counselling entries and packages only; and the trainer arm of staff_sees_member, inlined so the visible members are read once per statement (app.actor_trainer_member_ids, D470); same rule',
  'policy:credit_overrides.credit_overrides_update': 'coarse manager-family check (spec §3)',
  'policy:customers.customers_select': 'the trainer arm of staff_sees_member, inlined so the visible members are read once per statement (app.actor_trainer_member_ids, D470); same rule',
  'policy:customers.customers_update': 'excludes trainers only; the activity, expiry, admission and couple fields are guarded by guard_member_admin_update',
  'policy:import_batches.import_batches_select': 'coarse manager-family check (spec §3)',
  'policy:import_package_rows.import_package_rows_select': 'coarse manager-family check (spec §3)',
  'policy:import_rows.import_rows_select': 'coarse manager-family check (spec §3)',
  'policy:import_source_links.import_source_links_select': 'coarse manager-family check (spec §3)',
  'policy:member_auth_bindings.member_auth_bindings_select': 'coarse manager-family check (spec §3)',
  'policy:member_records.member_records_select': 'the trainer arm of staff_sees_member, inlined so the visible members are read once per statement (app.actor_trainer_member_ids, D470); same rule',
  'policy:member_records.member_records_update': 'excludes trainers only; the activity, expiry, admission and couple fields are guarded by guard_member_admin_update',
  'policy:organizations.organizations_insert': 'coarse manager-family check (spec §3)',
  'policy:organizations.organizations_update': 'coarse manager-family check (spec §3)',
  'policy:outbox_events.outbox_events_insert': 'relational arms for member, trainer, consultant and receptionist; the manager family goes through role_in_manager_family and actor_can',
  'policy:phone_registry.phone_registry_update': 'excludes trainers only; the activity, expiry, admission and couple fields are guarded by guard_member_admin_update',
  'policy:provider_profiles.provider_profiles_insert': 'coarse manager-family check (spec §3)',
  'policy:provider_profiles.provider_profiles_update': 'coarse manager-family check (spec §3)',
  'policy:recovery_requests.recovery_requests_select': 'coarse manager-family check (spec §3)',
  'policy:staff_cards.staff_cards_insert': 'coarse manager-family check (spec §3)',
  'policy:staff_cards.staff_cards_update': 'coarse manager-family check (spec §3)',
  'policy:staff_certificates.staff_certificates_insert': 'coarse manager-family check (spec §3)',
  'policy:staff_certificates.staff_certificates_update': 'coarse manager-family check (spec §3)',
  'policy:staff_role_grants.staff_role_grants_insert': 'D297 ceiling: names the operator-only roles (area_manager, chain_admin) and the branch manager row',
  'policy:staff_role_grants.staff_role_grants_update': 'D297 ceiling: names the operator-only roles (area_manager, chain_admin) and the branch manager row',
  'policy:standing_series.standing_series_select': 'coarse manager-family check (spec §3)',
  'policy:trainer_assignments.trainer_assignments_select': 'the trainer arm of staff_sees_member, inlined so the visible members are read once per statement (app.actor_trainer_member_ids, D470); same rule',
  'policy:trainer_settings.trainer_settings_insert': 'provider kind or own provider record (a trainer or consultant provider), not a manager question',
  'policy:trainer_settings.trainer_settings_update': 'provider kind or own provider record (a trainer or consultant provider), not a manager question',
  'policy:user_couple_colours.user_couple_colours_delete': 'D469: the trainee and couple colours exist only for the acting role trainer (a role equality, not a manager question)',
  'policy:user_couple_colours.user_couple_colours_insert': 'D469: the trainee and couple colours exist only for the acting role trainer (a role equality, not a manager question)',
  'policy:user_couple_colours.user_couple_colours_select': 'D469: the trainee and couple colours exist only for the acting role trainer (a role equality, not a manager question)',
  'policy:user_couple_colours.user_couple_colours_update': 'D469: the trainee and couple colours exist only for the acting role trainer (a role equality, not a manager question)',
  'policy:user_member_colours.user_member_colours_delete': 'D469: the trainee and couple colours exist only for the acting role trainer (a role equality, not a manager question)',
  'policy:user_member_colours.user_member_colours_insert': 'D469: the trainee and couple colours exist only for the acting role trainer (a role equality, not a manager question)',
  'policy:user_member_colours.user_member_colours_select': 'D469: the trainee and couple colours exist only for the acting role trainer (a role equality, not a manager question)',
  'policy:user_member_colours.user_member_colours_update': 'D469: the trainee and couple colours exist only for the acting role trainer (a role equality, not a manager question)',
  'policy:workout_packages.workout_packages_select': 'receptionist sees counselling entries and packages only; and the trainer arm of staff_sees_member, inlined so the visible members are read once per statement (app.actor_trainer_member_ids, D470); same rule',
  'policy:workout_packages.workout_packages_update': 'relational arms for member, trainer, consultant and receptionist; the manager family goes through role_in_manager_family and actor_can',
};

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
  it('the inventory is exactly ALLOWED', async () => {
    const found = await objectsWithRoleLiterals();
    expect(found).toEqual(Object.keys(ALLOWED).sort());
  });

  it('no stray role literals', async () => {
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
    // D473: one phone is a client's or a staff member's, so the staff row carries its own number; the account is linked to both
    await owner`
      insert into app.staff_members (id, organization_id, account_id, display_name, state, phone_e164)
      values (${staffId}, ${b.orgId}, ${m.accountId}, ${'staff-' + staffId}, 'active', ${randomPhone()})`;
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

describe('tour permissions and policies (D396, D397)', () => {
  it('the three permissions sit on the roles the plan names', async () => {
    const rows = await owner<{ permission: string; roles: string[] }[]>`
      select permission, array_agg(role order by role) as roles
        from app.role_permissions where permission like 'tours.%' group by permission order by permission`;
    expect(rows.map((r) => ({ ...r }))).toEqual([
      { permission: 'tours.manage', roles: ['area_manager', 'chain_admin', 'manager', 'vice_manager'] },
      { permission: 'tours.manage_own', roles: ['receptionist'] },
      {
        permission: 'tours.read',
        roles: ['area_manager', 'chain_admin', 'fitness_manager', 'manager', 'receptionist', 'vice_manager'],
      },
    ]);
  });

  it('tours has a select, insert and update policy for app_api and no delete; the time blocks have none', async () => {
    const rows = await owner<{ tablename: string; cmd: string }[]>`
      select tablename::text, cmd::text from pg_policies
       where schemaname = 'app' and tablename in ('tours', 'staff_time_blocks') order by 1, 2`;
    expect(rows.map((r) => `${r.tablename}.${r.cmd}`)).toEqual(['tours.INSERT', 'tours.SELECT', 'tours.UPDATE']);
  });
});
