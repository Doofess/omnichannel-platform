-- Per-actor RLS (plan 2, Task 3). Replaces each table's tenant-only <t>_scope policy with per-command
-- policies that also check the verified actor (D162, section 3.1). Every policy keeps the table's tenant
-- predicate (organization, or organization and branch); the actor helpers re-check the live session, epoch,
-- grant and binding rows rather than trusting the GUCs.
-- Helpers are called as (SELECT app.actor_...()) so each is evaluated once per statement; staff_sees_member
-- and the EXISTS subqueries depend on the row and run per row.
-- Existing grants are unchanged. DELETE keeps a policy only where review_fixes granted the privilege
-- (configuration replacement).

-- The import operator login, acting as the operator role with an operator id.
CREATE FUNCTION app.actor_is_operator() RETURNS boolean
LANGUAGE sql STABLE
SET search_path = ''
AS $$
  SELECT COALESCE(
    session_user = 'app_operator' AND app.ctx_role() = 'operator' AND app.ctx_operator() IS NOT NULL,
    false)
$$;

-- Whether the actor, as staff, may see this member's data: every non-trainer staff role sees the branch's
-- members (consultant and receptionist field narrowing is endpoint projection work); a trainer sees current
-- trainees and members with an appointment booked with them (D133).
CREATE FUNCTION app.staff_sees_member(p_member uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE(
    app.actor_is_staff()
    AND (
      app.ctx_role() <> 'trainer'
      OR EXISTS (
        SELECT 1 FROM app.trainer_assignments ta
        WHERE ta.organization_id = app.ctx_org()
          AND ta.branch_id = app.ctx_branch()
          AND ta.member_id = p_member
          AND ta.trainer_staff_id = app.actor_staff_id()
          AND ta.valid_from <= pg_catalog.now()
          AND (ta.valid_until IS NULL OR ta.valid_until > pg_catalog.now())
      )
      OR EXISTS (
        SELECT 1 FROM app.appointments ap
        WHERE ap.organization_id = app.ctx_org()
          AND ap.branch_id = app.ctx_branch()
          AND ap.member_id = p_member
          AND ap.provider_staff_id = app.actor_staff_id()
      )
    ),
    false)
$$;

-- Tenant roots: readable on a verified session; manager writes
DROP POLICY IF EXISTS organizations_scope ON app.organizations;
DROP POLICY IF EXISTS organizations_select ON app.organizations;
DROP POLICY IF EXISTS organizations_insert ON app.organizations;
DROP POLICY IF EXISTS organizations_update ON app.organizations;
DROP POLICY IF EXISTS organizations_delete ON app.organizations;
CREATE POLICY organizations_select ON app.organizations FOR SELECT TO app_api USING (id = app.ctx_org() AND (SELECT app.actor_session_ok()));
CREATE POLICY organizations_insert ON app.organizations FOR INSERT TO app_api WITH CHECK (id = app.ctx_org() AND (SELECT app.actor_has_role('manager', true)));
CREATE POLICY organizations_update ON app.organizations FOR UPDATE TO app_api USING (id = app.ctx_org() AND (SELECT app.actor_has_role('manager', true))) WITH CHECK (id = app.ctx_org() AND (SELECT app.actor_has_role('manager', true)));
DROP POLICY IF EXISTS branches_scope ON app.branches;
DROP POLICY IF EXISTS branches_select ON app.branches;
DROP POLICY IF EXISTS branches_insert ON app.branches;
DROP POLICY IF EXISTS branches_update ON app.branches;
DROP POLICY IF EXISTS branches_delete ON app.branches;
CREATE POLICY branches_select ON app.branches FOR SELECT TO app_api USING (organization_id = app.ctx_org() AND id = app.ctx_branch() AND (SELECT app.actor_session_ok()));
CREATE POLICY branches_insert ON app.branches FOR INSERT TO app_api WITH CHECK (organization_id = app.ctx_org() AND id = app.ctx_branch() AND (SELECT app.actor_has_role('manager', true)));
CREATE POLICY branches_update ON app.branches FOR UPDATE TO app_api USING (organization_id = app.ctx_org() AND id = app.ctx_branch() AND (SELECT app.actor_has_role('manager', true))) WITH CHECK (organization_id = app.ctx_org() AND id = app.ctx_branch() AND (SELECT app.actor_has_role('manager', true)));

-- app_accounts: SELECT needs no session (bootstrap and revocation reporting read it); UPDATE does
DROP POLICY IF EXISTS app_accounts_scope ON app.app_accounts;
DROP POLICY IF EXISTS app_accounts_select ON app.app_accounts;
DROP POLICY IF EXISTS app_accounts_insert ON app.app_accounts;
DROP POLICY IF EXISTS app_accounts_update ON app.app_accounts;
DROP POLICY IF EXISTS app_accounts_delete ON app.app_accounts;
CREATE POLICY app_accounts_select ON app.app_accounts FOR SELECT TO app_api USING (id = app.ctx_account());
CREATE POLICY app_accounts_insert ON app.app_accounts FOR INSERT TO app_api WITH CHECK (id = app.ctx_account());
CREATE POLICY app_accounts_update ON app.app_accounts FOR UPDATE TO app_api USING (id = app.ctx_account() AND (SELECT app.actor_session_ok())) WITH CHECK (id = app.ctx_account() AND (SELECT app.actor_session_ok()));

-- session_access: no session check, because the API must read a revoked row to report it
DROP POLICY IF EXISTS session_access_scope ON app.session_access;
DROP POLICY IF EXISTS session_access_select ON app.session_access;
DROP POLICY IF EXISTS session_access_insert ON app.session_access;
DROP POLICY IF EXISTS session_access_update ON app.session_access;
DROP POLICY IF EXISTS session_access_delete ON app.session_access;
CREATE POLICY session_access_select ON app.session_access FOR SELECT TO app_api USING (account_id = app.ctx_account());
CREATE POLICY session_access_insert ON app.session_access FOR INSERT TO app_api WITH CHECK (account_id = app.ctx_account());
CREATE POLICY session_access_update ON app.session_access FOR UPDATE TO app_api USING (account_id = app.ctx_account()) WITH CHECK (account_id = app.ctx_account());

-- Account-owned rows: the account, on a live session
DROP POLICY IF EXISTS account_auth_methods_scope ON app.account_auth_methods;
DROP POLICY IF EXISTS account_auth_methods_select ON app.account_auth_methods;
DROP POLICY IF EXISTS account_auth_methods_insert ON app.account_auth_methods;
DROP POLICY IF EXISTS account_auth_methods_update ON app.account_auth_methods;
DROP POLICY IF EXISTS account_auth_methods_delete ON app.account_auth_methods;
CREATE POLICY account_auth_methods_select ON app.account_auth_methods FOR SELECT TO app_api USING (account_id = app.ctx_account() AND (SELECT app.actor_session_ok()));
CREATE POLICY account_auth_methods_insert ON app.account_auth_methods FOR INSERT TO app_api WITH CHECK (account_id = app.ctx_account() AND (SELECT app.actor_session_ok()));
CREATE POLICY account_auth_methods_update ON app.account_auth_methods FOR UPDATE TO app_api USING (account_id = app.ctx_account() AND (SELECT app.actor_session_ok())) WITH CHECK (account_id = app.ctx_account() AND (SELECT app.actor_session_ok()));
DROP POLICY IF EXISTS auth_flow_contexts_scope ON app.auth_flow_contexts;
DROP POLICY IF EXISTS auth_flow_contexts_select ON app.auth_flow_contexts;
DROP POLICY IF EXISTS auth_flow_contexts_insert ON app.auth_flow_contexts;
DROP POLICY IF EXISTS auth_flow_contexts_update ON app.auth_flow_contexts;
DROP POLICY IF EXISTS auth_flow_contexts_delete ON app.auth_flow_contexts;
CREATE POLICY auth_flow_contexts_select ON app.auth_flow_contexts FOR SELECT TO app_api USING (account_id = app.ctx_account() AND (SELECT app.actor_session_ok()));
CREATE POLICY auth_flow_contexts_insert ON app.auth_flow_contexts FOR INSERT TO app_api WITH CHECK (account_id = app.ctx_account() AND (SELECT app.actor_session_ok()));
CREATE POLICY auth_flow_contexts_update ON app.auth_flow_contexts FOR UPDATE TO app_api USING (account_id = app.ctx_account() AND (SELECT app.actor_session_ok())) WITH CHECK (account_id = app.ctx_account() AND (SELECT app.actor_session_ok()));
DROP POLICY IF EXISTS device_push_tokens_scope ON app.device_push_tokens;
DROP POLICY IF EXISTS device_push_tokens_select ON app.device_push_tokens;
DROP POLICY IF EXISTS device_push_tokens_insert ON app.device_push_tokens;
DROP POLICY IF EXISTS device_push_tokens_update ON app.device_push_tokens;
DROP POLICY IF EXISTS device_push_tokens_delete ON app.device_push_tokens;
CREATE POLICY device_push_tokens_select ON app.device_push_tokens FOR SELECT TO app_api USING (account_id = app.ctx_account() AND (SELECT app.actor_session_ok()));
CREATE POLICY device_push_tokens_insert ON app.device_push_tokens FOR INSERT TO app_api WITH CHECK (account_id = app.ctx_account() AND (SELECT app.actor_session_ok()));
CREATE POLICY device_push_tokens_update ON app.device_push_tokens FOR UPDATE TO app_api USING (account_id = app.ctx_account() AND (SELECT app.actor_session_ok())) WITH CHECK (account_id = app.ctx_account() AND (SELECT app.actor_session_ok()));
DROP POLICY IF EXISTS api_operations_scope ON app.api_operations;
DROP POLICY IF EXISTS api_operations_select ON app.api_operations;
DROP POLICY IF EXISTS api_operations_insert ON app.api_operations;
DROP POLICY IF EXISTS api_operations_update ON app.api_operations;
DROP POLICY IF EXISTS api_operations_delete ON app.api_operations;
CREATE POLICY api_operations_select ON app.api_operations FOR SELECT TO app_api USING (account_id = app.ctx_account() AND (SELECT app.actor_session_ok()));
CREATE POLICY api_operations_insert ON app.api_operations FOR INSERT TO app_api WITH CHECK (account_id = app.ctx_account() AND (SELECT app.actor_session_ok()));
CREATE POLICY api_operations_update ON app.api_operations FOR UPDATE TO app_api USING (account_id = app.ctx_account() AND (SELECT app.actor_session_ok())) WITH CHECK (account_id = app.ctx_account() AND (SELECT app.actor_session_ok()));

-- Member data: staff who may see the member, or the member; non-trainer staff with a write grant write
DROP POLICY IF EXISTS member_records_scope ON app.member_records;
DROP POLICY IF EXISTS member_records_select ON app.member_records;
DROP POLICY IF EXISTS member_records_insert ON app.member_records;
DROP POLICY IF EXISTS member_records_update ON app.member_records;
DROP POLICY IF EXISTS member_records_delete ON app.member_records;
CREATE POLICY member_records_select ON app.member_records FOR SELECT TO app_api USING (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND ((SELECT app.staff_sees_member(id)) OR id = (SELECT app.actor_member_id())));
CREATE POLICY member_records_insert ON app.member_records FOR INSERT TO app_api WITH CHECK (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND (SELECT app.actor_is_staff(true)) AND app.ctx_role() <> 'trainer');
CREATE POLICY member_records_update ON app.member_records FOR UPDATE TO app_api USING (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND (SELECT app.actor_is_staff(true)) AND app.ctx_role() <> 'trainer') WITH CHECK (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND (SELECT app.actor_is_staff(true)) AND app.ctx_role() <> 'trainer');
DROP POLICY IF EXISTS phone_registry_scope ON app.phone_registry;
DROP POLICY IF EXISTS phone_registry_select ON app.phone_registry;
DROP POLICY IF EXISTS phone_registry_insert ON app.phone_registry;
DROP POLICY IF EXISTS phone_registry_update ON app.phone_registry;
DROP POLICY IF EXISTS phone_registry_delete ON app.phone_registry;
CREATE POLICY phone_registry_select ON app.phone_registry FOR SELECT TO app_api USING (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND ((SELECT app.staff_sees_member(member_id)) OR member_id = (SELECT app.actor_member_id())));
CREATE POLICY phone_registry_insert ON app.phone_registry FOR INSERT TO app_api WITH CHECK (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND (SELECT app.actor_is_staff(true)) AND app.ctx_role() <> 'trainer');
CREATE POLICY phone_registry_update ON app.phone_registry FOR UPDATE TO app_api USING (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND (SELECT app.actor_is_staff(true)) AND app.ctx_role() <> 'trainer') WITH CHECK (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND (SELECT app.actor_is_staff(true)) AND app.ctx_role() <> 'trainer');
DROP POLICY IF EXISTS workout_packages_scope ON app.workout_packages;
DROP POLICY IF EXISTS workout_packages_select ON app.workout_packages;
DROP POLICY IF EXISTS workout_packages_insert ON app.workout_packages;
DROP POLICY IF EXISTS workout_packages_update ON app.workout_packages;
DROP POLICY IF EXISTS workout_packages_delete ON app.workout_packages;
CREATE POLICY workout_packages_select ON app.workout_packages FOR SELECT TO app_api USING (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND ((SELECT app.staff_sees_member(member_id)) OR member_id = (SELECT app.actor_member_id())));
CREATE POLICY workout_packages_insert ON app.workout_packages FOR INSERT TO app_api WITH CHECK (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND (SELECT app.actor_is_staff(true)) AND app.ctx_role() <> 'trainer');
CREATE POLICY workout_packages_update ON app.workout_packages FOR UPDATE TO app_api USING (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND (SELECT app.actor_is_staff(true)) AND app.ctx_role() <> 'trainer') WITH CHECK (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND (SELECT app.actor_is_staff(true)) AND app.ctx_role() <> 'trainer');
DROP POLICY IF EXISTS credit_ledger_scope ON app.credit_ledger;
DROP POLICY IF EXISTS credit_ledger_select ON app.credit_ledger;
DROP POLICY IF EXISTS credit_ledger_insert ON app.credit_ledger;
DROP POLICY IF EXISTS credit_ledger_update ON app.credit_ledger;
DROP POLICY IF EXISTS credit_ledger_delete ON app.credit_ledger;
CREATE POLICY credit_ledger_select ON app.credit_ledger FOR SELECT TO app_api USING (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND ((SELECT app.staff_sees_member(member_id)) OR member_id = (SELECT app.actor_member_id())));
CREATE POLICY credit_ledger_insert ON app.credit_ledger FOR INSERT TO app_api WITH CHECK (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND (SELECT app.actor_is_staff(true)) AND app.ctx_role() <> 'trainer');
DROP POLICY IF EXISTS trainer_assignments_scope ON app.trainer_assignments;
DROP POLICY IF EXISTS trainer_assignments_select ON app.trainer_assignments;
DROP POLICY IF EXISTS trainer_assignments_insert ON app.trainer_assignments;
DROP POLICY IF EXISTS trainer_assignments_update ON app.trainer_assignments;
DROP POLICY IF EXISTS trainer_assignments_delete ON app.trainer_assignments;
CREATE POLICY trainer_assignments_select ON app.trainer_assignments FOR SELECT TO app_api USING (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND ((SELECT app.staff_sees_member(member_id)) OR member_id = (SELECT app.actor_member_id())));
CREATE POLICY trainer_assignments_insert ON app.trainer_assignments FOR INSERT TO app_api WITH CHECK (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND (SELECT app.actor_is_staff(true)) AND app.ctx_role() <> 'trainer');
CREATE POLICY trainer_assignments_update ON app.trainer_assignments FOR UPDATE TO app_api USING (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND (SELECT app.actor_is_staff(true)) AND app.ctx_role() <> 'trainer') WITH CHECK (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND (SELECT app.actor_is_staff(true)) AND app.ctx_role() <> 'trainer');
DROP POLICY IF EXISTS customers_scope ON app.customers;
DROP POLICY IF EXISTS customers_select ON app.customers;
DROP POLICY IF EXISTS customers_insert ON app.customers;
DROP POLICY IF EXISTS customers_update ON app.customers;
DROP POLICY IF EXISTS customers_delete ON app.customers;
CREATE POLICY customers_select ON app.customers FOR SELECT TO app_api USING (organization_id = app.ctx_org() AND EXISTS (SELECT 1 FROM app.member_records m WHERE m.customer_id = customers.id AND ((SELECT app.staff_sees_member(m.id)) OR m.id = (SELECT app.actor_member_id()))));
CREATE POLICY customers_insert ON app.customers FOR INSERT TO app_api WITH CHECK (organization_id = app.ctx_org() AND (SELECT app.actor_is_staff(true)) AND app.ctx_role() <> 'trainer');
CREATE POLICY customers_update ON app.customers FOR UPDATE TO app_api USING (organization_id = app.ctx_org() AND (SELECT app.actor_is_staff(true)) AND app.ctx_role() <> 'trainer') WITH CHECK (organization_id = app.ctx_org() AND (SELECT app.actor_is_staff(true)) AND app.ctx_role() <> 'trainer');
DROP POLICY IF EXISTS credit_overrides_scope ON app.credit_overrides;
DROP POLICY IF EXISTS credit_overrides_select ON app.credit_overrides;
DROP POLICY IF EXISTS credit_overrides_insert ON app.credit_overrides;
DROP POLICY IF EXISTS credit_overrides_update ON app.credit_overrides;
DROP POLICY IF EXISTS credit_overrides_delete ON app.credit_overrides;
CREATE POLICY credit_overrides_select ON app.credit_overrides FOR SELECT TO app_api USING (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND (SELECT app.staff_sees_member(member_id)));
CREATE POLICY credit_overrides_insert ON app.credit_overrides FOR INSERT TO app_api WITH CHECK (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND (SELECT app.actor_has_role('manager', true)));
CREATE POLICY credit_overrides_update ON app.credit_overrides FOR UPDATE TO app_api USING (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND (SELECT app.actor_has_role('manager', true))) WITH CHECK (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND (SELECT app.actor_has_role('manager', true)));

-- Bindings, admission events, recovery requests: managers, or the owning account on a live session; manager writes
DROP POLICY IF EXISTS member_auth_bindings_scope ON app.member_auth_bindings;
DROP POLICY IF EXISTS member_auth_bindings_select ON app.member_auth_bindings;
DROP POLICY IF EXISTS member_auth_bindings_insert ON app.member_auth_bindings;
DROP POLICY IF EXISTS member_auth_bindings_update ON app.member_auth_bindings;
DROP POLICY IF EXISTS member_auth_bindings_delete ON app.member_auth_bindings;
CREATE POLICY member_auth_bindings_select ON app.member_auth_bindings FOR SELECT TO app_api USING (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND ((SELECT app.actor_has_role('manager')) OR account_id = app.ctx_account() AND (SELECT app.actor_session_ok())));
CREATE POLICY member_auth_bindings_insert ON app.member_auth_bindings FOR INSERT TO app_api WITH CHECK (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND (SELECT app.actor_has_role('manager', true)));
CREATE POLICY member_auth_bindings_update ON app.member_auth_bindings FOR UPDATE TO app_api USING (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND (SELECT app.actor_has_role('manager', true))) WITH CHECK (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND (SELECT app.actor_has_role('manager', true)));
DROP POLICY IF EXISTS admission_events_scope ON app.admission_events;
DROP POLICY IF EXISTS admission_events_select ON app.admission_events;
DROP POLICY IF EXISTS admission_events_insert ON app.admission_events;
DROP POLICY IF EXISTS admission_events_update ON app.admission_events;
DROP POLICY IF EXISTS admission_events_delete ON app.admission_events;
CREATE POLICY admission_events_select ON app.admission_events FOR SELECT TO app_api USING (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND ((SELECT app.actor_has_role('manager')) OR account_id = app.ctx_account() AND (SELECT app.actor_session_ok())));
CREATE POLICY admission_events_insert ON app.admission_events FOR INSERT TO app_api WITH CHECK (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND (SELECT app.actor_has_role('manager', true)));
DROP POLICY IF EXISTS recovery_requests_scope ON app.recovery_requests;
DROP POLICY IF EXISTS recovery_requests_select ON app.recovery_requests;
DROP POLICY IF EXISTS recovery_requests_insert ON app.recovery_requests;
DROP POLICY IF EXISTS recovery_requests_update ON app.recovery_requests;
DROP POLICY IF EXISTS recovery_requests_delete ON app.recovery_requests;
CREATE POLICY recovery_requests_select ON app.recovery_requests FOR SELECT TO app_api USING (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND ((SELECT app.actor_has_role('manager')) OR new_account_id = app.ctx_account() AND (SELECT app.actor_session_ok())));
CREATE POLICY recovery_requests_insert ON app.recovery_requests FOR INSERT TO app_api WITH CHECK (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND (SELECT app.actor_has_role('manager', true)));
CREATE POLICY recovery_requests_update ON app.recovery_requests FOR UPDATE TO app_api USING (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND (SELECT app.actor_has_role('manager', true))) WITH CHECK (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND (SELECT app.actor_has_role('manager', true)));

-- Staff directory: staff of the branch, or the actor own staff data on a live session; manager writes
DROP POLICY IF EXISTS staff_members_scope ON app.staff_members;
DROP POLICY IF EXISTS staff_members_select ON app.staff_members;
DROP POLICY IF EXISTS staff_members_insert ON app.staff_members;
DROP POLICY IF EXISTS staff_members_update ON app.staff_members;
DROP POLICY IF EXISTS staff_members_delete ON app.staff_members;
CREATE POLICY staff_members_select ON app.staff_members FOR SELECT TO app_api USING (organization_id = app.ctx_org() AND ((SELECT app.actor_is_staff()) OR id = (SELECT app.actor_staff_id()) AND (SELECT app.actor_session_ok())));
CREATE POLICY staff_members_insert ON app.staff_members FOR INSERT TO app_api WITH CHECK (organization_id = app.ctx_org() AND (SELECT app.actor_has_role('manager', true)));
CREATE POLICY staff_members_update ON app.staff_members FOR UPDATE TO app_api USING (organization_id = app.ctx_org() AND (SELECT app.actor_has_role('manager', true))) WITH CHECK (organization_id = app.ctx_org() AND (SELECT app.actor_has_role('manager', true)));
DROP POLICY IF EXISTS trainer_settings_scope ON app.trainer_settings;
DROP POLICY IF EXISTS trainer_settings_select ON app.trainer_settings;
DROP POLICY IF EXISTS trainer_settings_insert ON app.trainer_settings;
DROP POLICY IF EXISTS trainer_settings_update ON app.trainer_settings;
DROP POLICY IF EXISTS trainer_settings_delete ON app.trainer_settings;
CREATE POLICY trainer_settings_select ON app.trainer_settings FOR SELECT TO app_api USING (organization_id = app.ctx_org() AND ((SELECT app.actor_is_staff()) OR staff_id = (SELECT app.actor_staff_id()) AND (SELECT app.actor_session_ok())));
CREATE POLICY trainer_settings_insert ON app.trainer_settings FOR INSERT TO app_api WITH CHECK (organization_id = app.ctx_org() AND (SELECT app.actor_has_role('manager', true)));
CREATE POLICY trainer_settings_update ON app.trainer_settings FOR UPDATE TO app_api USING (organization_id = app.ctx_org() AND (SELECT app.actor_has_role('manager', true))) WITH CHECK (organization_id = app.ctx_org() AND (SELECT app.actor_has_role('manager', true)));
DROP POLICY IF EXISTS staff_role_grants_scope ON app.staff_role_grants;
DROP POLICY IF EXISTS staff_role_grants_select ON app.staff_role_grants;
DROP POLICY IF EXISTS staff_role_grants_insert ON app.staff_role_grants;
DROP POLICY IF EXISTS staff_role_grants_update ON app.staff_role_grants;
DROP POLICY IF EXISTS staff_role_grants_delete ON app.staff_role_grants;
CREATE POLICY staff_role_grants_select ON app.staff_role_grants FOR SELECT TO app_api USING (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND ((SELECT app.actor_is_staff()) OR staff_id = (SELECT app.actor_staff_id()) AND (SELECT app.actor_session_ok())));
CREATE POLICY staff_role_grants_insert ON app.staff_role_grants FOR INSERT TO app_api WITH CHECK (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND (SELECT app.actor_has_role('manager', true)));
CREATE POLICY staff_role_grants_update ON app.staff_role_grants FOR UPDATE TO app_api USING (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND (SELECT app.actor_has_role('manager', true))) WITH CHECK (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND (SELECT app.actor_has_role('manager', true)));
DROP POLICY IF EXISTS provider_profiles_scope ON app.provider_profiles;
DROP POLICY IF EXISTS provider_profiles_select ON app.provider_profiles;
DROP POLICY IF EXISTS provider_profiles_insert ON app.provider_profiles;
DROP POLICY IF EXISTS provider_profiles_update ON app.provider_profiles;
DROP POLICY IF EXISTS provider_profiles_delete ON app.provider_profiles;
CREATE POLICY provider_profiles_select ON app.provider_profiles FOR SELECT TO app_api USING (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND ((SELECT app.actor_is_staff()) OR staff_id = (SELECT app.actor_staff_id()) AND (SELECT app.actor_session_ok())));
CREATE POLICY provider_profiles_insert ON app.provider_profiles FOR INSERT TO app_api WITH CHECK (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND (SELECT app.actor_has_role('manager', true)));
CREATE POLICY provider_profiles_update ON app.provider_profiles FOR UPDATE TO app_api USING (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND (SELECT app.actor_has_role('manager', true))) WITH CHECK (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND (SELECT app.actor_has_role('manager', true)));

-- Appointments: staff, or the booked member; staff with a write grant write (per-role booking predicates are Plan 3)
DROP POLICY IF EXISTS appointments_scope ON app.appointments;
DROP POLICY IF EXISTS appointments_select ON app.appointments;
DROP POLICY IF EXISTS appointments_insert ON app.appointments;
DROP POLICY IF EXISTS appointments_update ON app.appointments;
DROP POLICY IF EXISTS appointments_delete ON app.appointments;
CREATE POLICY appointments_select ON app.appointments FOR SELECT TO app_api USING (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND ((SELECT app.actor_is_staff()) OR member_id = (SELECT app.actor_member_id())));
CREATE POLICY appointments_insert ON app.appointments FOR INSERT TO app_api WITH CHECK (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND (SELECT app.actor_is_staff(true)));
CREATE POLICY appointments_update ON app.appointments FOR UPDATE TO app_api USING (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND (SELECT app.actor_is_staff(true))) WITH CHECK (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND (SELECT app.actor_is_staff(true)));
DROP POLICY IF EXISTS appointment_events_scope ON app.appointment_events;
DROP POLICY IF EXISTS appointment_events_select ON app.appointment_events;
DROP POLICY IF EXISTS appointment_events_insert ON app.appointment_events;
DROP POLICY IF EXISTS appointment_events_update ON app.appointment_events;
DROP POLICY IF EXISTS appointment_events_delete ON app.appointment_events;
CREATE POLICY appointment_events_select ON app.appointment_events FOR SELECT TO app_api USING (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND ((SELECT app.actor_is_staff()) OR EXISTS (SELECT 1 FROM app.appointments a WHERE a.id = appointment_id AND a.member_id = (SELECT app.actor_member_id()))));
CREATE POLICY appointment_events_insert ON app.appointment_events FOR INSERT TO app_api WITH CHECK (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND (SELECT app.actor_is_staff(true)));

-- Config and availability: staff or an admitted member read; staff with a write grant write
DROP POLICY IF EXISTS branch_opening_hours_scope ON app.branch_opening_hours;
DROP POLICY IF EXISTS branch_opening_hours_select ON app.branch_opening_hours;
DROP POLICY IF EXISTS branch_opening_hours_insert ON app.branch_opening_hours;
DROP POLICY IF EXISTS branch_opening_hours_update ON app.branch_opening_hours;
DROP POLICY IF EXISTS branch_opening_hours_delete ON app.branch_opening_hours;
CREATE POLICY branch_opening_hours_select ON app.branch_opening_hours FOR SELECT TO app_api USING (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND ((SELECT app.actor_is_staff()) OR (SELECT app.actor_member_id()) IS NOT NULL));
CREATE POLICY branch_opening_hours_insert ON app.branch_opening_hours FOR INSERT TO app_api WITH CHECK (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND (SELECT app.actor_is_staff(true)));
CREATE POLICY branch_opening_hours_update ON app.branch_opening_hours FOR UPDATE TO app_api USING (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND (SELECT app.actor_is_staff(true))) WITH CHECK (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND (SELECT app.actor_is_staff(true)));
CREATE POLICY branch_opening_hours_delete ON app.branch_opening_hours FOR DELETE TO app_api USING (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND (SELECT app.actor_is_staff(true)));
DROP POLICY IF EXISTS branch_special_hours_scope ON app.branch_special_hours;
DROP POLICY IF EXISTS branch_special_hours_select ON app.branch_special_hours;
DROP POLICY IF EXISTS branch_special_hours_insert ON app.branch_special_hours;
DROP POLICY IF EXISTS branch_special_hours_update ON app.branch_special_hours;
DROP POLICY IF EXISTS branch_special_hours_delete ON app.branch_special_hours;
CREATE POLICY branch_special_hours_select ON app.branch_special_hours FOR SELECT TO app_api USING (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND ((SELECT app.actor_is_staff()) OR (SELECT app.actor_member_id()) IS NOT NULL));
CREATE POLICY branch_special_hours_insert ON app.branch_special_hours FOR INSERT TO app_api WITH CHECK (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND (SELECT app.actor_is_staff(true)));
CREATE POLICY branch_special_hours_update ON app.branch_special_hours FOR UPDATE TO app_api USING (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND (SELECT app.actor_is_staff(true))) WITH CHECK (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND (SELECT app.actor_is_staff(true)));
CREATE POLICY branch_special_hours_delete ON app.branch_special_hours FOR DELETE TO app_api USING (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND (SELECT app.actor_is_staff(true)));
DROP POLICY IF EXISTS branch_special_hour_windows_scope ON app.branch_special_hour_windows;
DROP POLICY IF EXISTS branch_special_hour_windows_select ON app.branch_special_hour_windows;
DROP POLICY IF EXISTS branch_special_hour_windows_insert ON app.branch_special_hour_windows;
DROP POLICY IF EXISTS branch_special_hour_windows_update ON app.branch_special_hour_windows;
DROP POLICY IF EXISTS branch_special_hour_windows_delete ON app.branch_special_hour_windows;
CREATE POLICY branch_special_hour_windows_select ON app.branch_special_hour_windows FOR SELECT TO app_api USING (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND ((SELECT app.actor_is_staff()) OR (SELECT app.actor_member_id()) IS NOT NULL));
CREATE POLICY branch_special_hour_windows_insert ON app.branch_special_hour_windows FOR INSERT TO app_api WITH CHECK (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND (SELECT app.actor_is_staff(true)));
CREATE POLICY branch_special_hour_windows_update ON app.branch_special_hour_windows FOR UPDATE TO app_api USING (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND (SELECT app.actor_is_staff(true))) WITH CHECK (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND (SELECT app.actor_is_staff(true)));
CREATE POLICY branch_special_hour_windows_delete ON app.branch_special_hour_windows FOR DELETE TO app_api USING (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND (SELECT app.actor_is_staff(true)));
DROP POLICY IF EXISTS appointment_types_scope ON app.appointment_types;
DROP POLICY IF EXISTS appointment_types_select ON app.appointment_types;
DROP POLICY IF EXISTS appointment_types_insert ON app.appointment_types;
DROP POLICY IF EXISTS appointment_types_update ON app.appointment_types;
DROP POLICY IF EXISTS appointment_types_delete ON app.appointment_types;
CREATE POLICY appointment_types_select ON app.appointment_types FOR SELECT TO app_api USING (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND ((SELECT app.actor_is_staff()) OR (SELECT app.actor_member_id()) IS NOT NULL));
CREATE POLICY appointment_types_insert ON app.appointment_types FOR INSERT TO app_api WITH CHECK (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND (SELECT app.actor_is_staff(true)));
CREATE POLICY appointment_types_update ON app.appointment_types FOR UPDATE TO app_api USING (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND (SELECT app.actor_is_staff(true))) WITH CHECK (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND (SELECT app.actor_is_staff(true)));
DROP POLICY IF EXISTS availability_periods_scope ON app.availability_periods;
DROP POLICY IF EXISTS availability_periods_select ON app.availability_periods;
DROP POLICY IF EXISTS availability_periods_insert ON app.availability_periods;
DROP POLICY IF EXISTS availability_periods_update ON app.availability_periods;
DROP POLICY IF EXISTS availability_periods_delete ON app.availability_periods;
CREATE POLICY availability_periods_select ON app.availability_periods FOR SELECT TO app_api USING (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND ((SELECT app.actor_is_staff()) OR (SELECT app.actor_member_id()) IS NOT NULL));
CREATE POLICY availability_periods_insert ON app.availability_periods FOR INSERT TO app_api WITH CHECK (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND (SELECT app.actor_is_staff(true)));
CREATE POLICY availability_periods_update ON app.availability_periods FOR UPDATE TO app_api USING (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND (SELECT app.actor_is_staff(true))) WITH CHECK (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND (SELECT app.actor_is_staff(true)));
DROP POLICY IF EXISTS availability_templates_scope ON app.availability_templates;
DROP POLICY IF EXISTS availability_templates_select ON app.availability_templates;
DROP POLICY IF EXISTS availability_templates_insert ON app.availability_templates;
DROP POLICY IF EXISTS availability_templates_update ON app.availability_templates;
DROP POLICY IF EXISTS availability_templates_delete ON app.availability_templates;
CREATE POLICY availability_templates_select ON app.availability_templates FOR SELECT TO app_api USING (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND ((SELECT app.actor_is_staff()) OR (SELECT app.actor_member_id()) IS NOT NULL));
CREATE POLICY availability_templates_insert ON app.availability_templates FOR INSERT TO app_api WITH CHECK (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND (SELECT app.actor_is_staff(true)));
CREATE POLICY availability_templates_update ON app.availability_templates FOR UPDATE TO app_api USING (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND (SELECT app.actor_is_staff(true))) WITH CHECK (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND (SELECT app.actor_is_staff(true)));
DROP POLICY IF EXISTS availability_template_windows_scope ON app.availability_template_windows;
DROP POLICY IF EXISTS availability_template_windows_select ON app.availability_template_windows;
DROP POLICY IF EXISTS availability_template_windows_insert ON app.availability_template_windows;
DROP POLICY IF EXISTS availability_template_windows_update ON app.availability_template_windows;
DROP POLICY IF EXISTS availability_template_windows_delete ON app.availability_template_windows;
CREATE POLICY availability_template_windows_select ON app.availability_template_windows FOR SELECT TO app_api USING (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND ((SELECT app.actor_is_staff()) OR (SELECT app.actor_member_id()) IS NOT NULL));
CREATE POLICY availability_template_windows_insert ON app.availability_template_windows FOR INSERT TO app_api WITH CHECK (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND (SELECT app.actor_is_staff(true)));
CREATE POLICY availability_template_windows_update ON app.availability_template_windows FOR UPDATE TO app_api USING (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND (SELECT app.actor_is_staff(true))) WITH CHECK (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND (SELECT app.actor_is_staff(true)));
CREATE POLICY availability_template_windows_delete ON app.availability_template_windows FOR DELETE TO app_api USING (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND (SELECT app.actor_is_staff(true)));
DROP POLICY IF EXISTS availability_override_windows_scope ON app.availability_override_windows;
DROP POLICY IF EXISTS availability_override_windows_select ON app.availability_override_windows;
DROP POLICY IF EXISTS availability_override_windows_insert ON app.availability_override_windows;
DROP POLICY IF EXISTS availability_override_windows_update ON app.availability_override_windows;
DROP POLICY IF EXISTS availability_override_windows_delete ON app.availability_override_windows;
CREATE POLICY availability_override_windows_select ON app.availability_override_windows FOR SELECT TO app_api USING (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND ((SELECT app.actor_is_staff()) OR (SELECT app.actor_member_id()) IS NOT NULL));
CREATE POLICY availability_override_windows_insert ON app.availability_override_windows FOR INSERT TO app_api WITH CHECK (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND (SELECT app.actor_is_staff(true)));
CREATE POLICY availability_override_windows_update ON app.availability_override_windows FOR UPDATE TO app_api USING (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND (SELECT app.actor_is_staff(true))) WITH CHECK (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND (SELECT app.actor_is_staff(true)));
CREATE POLICY availability_override_windows_delete ON app.availability_override_windows FOR DELETE TO app_api USING (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND (SELECT app.actor_is_staff(true)));
DROP POLICY IF EXISTS published_availability_windows_scope ON app.published_availability_windows;
DROP POLICY IF EXISTS published_availability_windows_select ON app.published_availability_windows;
DROP POLICY IF EXISTS published_availability_windows_insert ON app.published_availability_windows;
DROP POLICY IF EXISTS published_availability_windows_update ON app.published_availability_windows;
DROP POLICY IF EXISTS published_availability_windows_delete ON app.published_availability_windows;
CREATE POLICY published_availability_windows_select ON app.published_availability_windows FOR SELECT TO app_api USING (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND ((SELECT app.actor_is_staff()) OR (SELECT app.actor_member_id()) IS NOT NULL));
CREATE POLICY published_availability_windows_insert ON app.published_availability_windows FOR INSERT TO app_api WITH CHECK (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND (SELECT app.actor_is_staff(true)));
DROP POLICY IF EXISTS branch_pilot_settings_scope ON app.branch_pilot_settings;
DROP POLICY IF EXISTS branch_pilot_settings_select ON app.branch_pilot_settings;
DROP POLICY IF EXISTS branch_pilot_settings_insert ON app.branch_pilot_settings;
DROP POLICY IF EXISTS branch_pilot_settings_update ON app.branch_pilot_settings;
DROP POLICY IF EXISTS branch_pilot_settings_delete ON app.branch_pilot_settings;
CREATE POLICY branch_pilot_settings_select ON app.branch_pilot_settings FOR SELECT TO app_api USING (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND ((SELECT app.actor_is_staff()) OR (SELECT app.actor_member_id()) IS NOT NULL));
CREATE POLICY branch_pilot_settings_insert ON app.branch_pilot_settings FOR INSERT TO app_api WITH CHECK (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND (SELECT app.actor_is_staff(true)));
CREATE POLICY branch_pilot_settings_update ON app.branch_pilot_settings FOR UPDATE TO app_api USING (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND (SELECT app.actor_is_staff(true))) WITH CHECK (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND (SELECT app.actor_is_staff(true)));

-- Notification inbox: the recipient only; the recipient may update (read marks); no INSERT policy
DROP POLICY IF EXISTS notification_inbox_scope ON app.notification_inbox;
DROP POLICY IF EXISTS notification_inbox_select ON app.notification_inbox;
DROP POLICY IF EXISTS notification_inbox_insert ON app.notification_inbox;
DROP POLICY IF EXISTS notification_inbox_update ON app.notification_inbox;
DROP POLICY IF EXISTS notification_inbox_delete ON app.notification_inbox;
CREATE POLICY notification_inbox_select ON app.notification_inbox FOR SELECT TO app_api USING (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND (recipient_member_id = (SELECT app.actor_member_id()) OR recipient_staff_id = (SELECT app.actor_staff_id()) AND (SELECT app.actor_is_staff())));
CREATE POLICY notification_inbox_update ON app.notification_inbox FOR UPDATE TO app_api USING (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND (recipient_member_id = (SELECT app.actor_member_id()) OR recipient_staff_id = (SELECT app.actor_staff_id()) AND (SELECT app.actor_is_staff()))) WITH CHECK (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND (recipient_member_id = (SELECT app.actor_member_id()) OR recipient_staff_id = (SELECT app.actor_staff_id()) AND (SELECT app.actor_is_staff())));

-- Audit log: managers read; staff with a write grant and admitted members append
DROP POLICY IF EXISTS audit_log_scope ON app.audit_log;
DROP POLICY IF EXISTS audit_log_select ON app.audit_log;
DROP POLICY IF EXISTS audit_log_insert ON app.audit_log;
DROP POLICY IF EXISTS audit_log_update ON app.audit_log;
DROP POLICY IF EXISTS audit_log_delete ON app.audit_log;
CREATE POLICY audit_log_select ON app.audit_log FOR SELECT TO app_api USING (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND (SELECT app.actor_has_role('manager')));
CREATE POLICY audit_log_insert ON app.audit_log FOR INSERT TO app_api WITH CHECK (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND ((SELECT app.actor_is_staff(true)) OR (SELECT app.actor_member_id()) IS NOT NULL));

-- Worker tables: the tenant or account predicate, and only the operator login, until a worker credential exists
DROP POLICY IF EXISTS outbox_events_scope ON app.outbox_events;
DROP POLICY IF EXISTS outbox_events_select ON app.outbox_events;
DROP POLICY IF EXISTS outbox_events_insert ON app.outbox_events;
DROP POLICY IF EXISTS outbox_events_update ON app.outbox_events;
DROP POLICY IF EXISTS outbox_events_delete ON app.outbox_events;
CREATE POLICY outbox_events_select ON app.outbox_events FOR SELECT TO app_api USING (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND session_user = 'app_operator');
CREATE POLICY outbox_events_insert ON app.outbox_events FOR INSERT TO app_api WITH CHECK (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND session_user = 'app_operator');
CREATE POLICY outbox_events_update ON app.outbox_events FOR UPDATE TO app_api USING (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND session_user = 'app_operator') WITH CHECK (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND session_user = 'app_operator');
DROP POLICY IF EXISTS reminder_jobs_scope ON app.reminder_jobs;
DROP POLICY IF EXISTS reminder_jobs_select ON app.reminder_jobs;
DROP POLICY IF EXISTS reminder_jobs_insert ON app.reminder_jobs;
DROP POLICY IF EXISTS reminder_jobs_update ON app.reminder_jobs;
DROP POLICY IF EXISTS reminder_jobs_delete ON app.reminder_jobs;
CREATE POLICY reminder_jobs_select ON app.reminder_jobs FOR SELECT TO app_api USING (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND session_user = 'app_operator');
CREATE POLICY reminder_jobs_insert ON app.reminder_jobs FOR INSERT TO app_api WITH CHECK (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND session_user = 'app_operator');
CREATE POLICY reminder_jobs_update ON app.reminder_jobs FOR UPDATE TO app_api USING (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND session_user = 'app_operator') WITH CHECK (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND session_user = 'app_operator');
DROP POLICY IF EXISTS push_attempts_scope ON app.push_attempts;
DROP POLICY IF EXISTS push_attempts_select ON app.push_attempts;
DROP POLICY IF EXISTS push_attempts_insert ON app.push_attempts;
DROP POLICY IF EXISTS push_attempts_update ON app.push_attempts;
DROP POLICY IF EXISTS push_attempts_delete ON app.push_attempts;
CREATE POLICY push_attempts_select ON app.push_attempts FOR SELECT TO app_api USING (recipient_account_id = app.ctx_account() AND session_user = 'app_operator');
CREATE POLICY push_attempts_insert ON app.push_attempts FOR INSERT TO app_api WITH CHECK (recipient_account_id = app.ctx_account() AND session_user = 'app_operator');
CREATE POLICY push_attempts_update ON app.push_attempts FOR UPDATE TO app_api USING (recipient_account_id = app.ctx_account() AND session_user = 'app_operator') WITH CHECK (recipient_account_id = app.ctx_account() AND session_user = 'app_operator');

-- Import staging: managers read; the operator login writes; managers may also update batches (Task 10 limits the columns)
DROP POLICY IF EXISTS import_rows_scope ON app.import_rows;
DROP POLICY IF EXISTS import_rows_select ON app.import_rows;
DROP POLICY IF EXISTS import_rows_insert ON app.import_rows;
DROP POLICY IF EXISTS import_rows_update ON app.import_rows;
DROP POLICY IF EXISTS import_rows_delete ON app.import_rows;
CREATE POLICY import_rows_select ON app.import_rows FOR SELECT TO app_api USING (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND ((SELECT app.actor_has_role('manager')) OR (SELECT app.actor_is_operator())));
CREATE POLICY import_rows_insert ON app.import_rows FOR INSERT TO app_api WITH CHECK (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND (SELECT app.actor_is_operator()));
CREATE POLICY import_rows_update ON app.import_rows FOR UPDATE TO app_api USING (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND (SELECT app.actor_is_operator())) WITH CHECK (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND (SELECT app.actor_is_operator()));
DROP POLICY IF EXISTS import_source_links_scope ON app.import_source_links;
DROP POLICY IF EXISTS import_source_links_select ON app.import_source_links;
DROP POLICY IF EXISTS import_source_links_insert ON app.import_source_links;
DROP POLICY IF EXISTS import_source_links_update ON app.import_source_links;
DROP POLICY IF EXISTS import_source_links_delete ON app.import_source_links;
CREATE POLICY import_source_links_select ON app.import_source_links FOR SELECT TO app_api USING (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND ((SELECT app.actor_has_role('manager')) OR (SELECT app.actor_is_operator())));
CREATE POLICY import_source_links_insert ON app.import_source_links FOR INSERT TO app_api WITH CHECK (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND (SELECT app.actor_is_operator()));
CREATE POLICY import_source_links_update ON app.import_source_links FOR UPDATE TO app_api USING (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND (SELECT app.actor_is_operator())) WITH CHECK (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND (SELECT app.actor_is_operator()));
DROP POLICY IF EXISTS import_batches_scope ON app.import_batches;
DROP POLICY IF EXISTS import_batches_select ON app.import_batches;
DROP POLICY IF EXISTS import_batches_insert ON app.import_batches;
DROP POLICY IF EXISTS import_batches_update ON app.import_batches;
DROP POLICY IF EXISTS import_batches_delete ON app.import_batches;
CREATE POLICY import_batches_select ON app.import_batches FOR SELECT TO app_api USING (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND ((SELECT app.actor_has_role('manager')) OR (SELECT app.actor_is_operator())));
CREATE POLICY import_batches_insert ON app.import_batches FOR INSERT TO app_api WITH CHECK (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND (SELECT app.actor_is_operator()));
CREATE POLICY import_batches_update ON app.import_batches FOR UPDATE TO app_api USING (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND ((SELECT app.actor_is_operator()) OR (SELECT app.actor_has_role('manager', true)))) WITH CHECK (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND ((SELECT app.actor_is_operator()) OR (SELECT app.actor_has_role('manager', true))));

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA app FROM PUBLIC;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA app TO app_api;

-- Fail the migration if any app table ended up without forced RLS or a SELECT policy, or if an old
-- tenant-only <t>_scope policy remains.
DO $$
DECLARE bad text;
BEGIN
  SELECT string_agg(c.relname, ', ') INTO bad
  FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'app' AND c.relkind IN ('r', 'p') AND NOT (c.relrowsecurity AND c.relforcerowsecurity);
  IF bad IS NOT NULL THEN
    RAISE EXCEPTION 'tables without forced row level security: %', bad;
  END IF;
  SELECT string_agg(c.relname, ', ') INTO bad
  FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'app' AND c.relkind IN ('r', 'p')
    AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_policies p
                    WHERE p.schemaname = 'app' AND p.tablename = c.relname AND p.cmd = 'SELECT');
  IF bad IS NOT NULL THEN
    RAISE EXCEPTION 'tables without a SELECT policy: %', bad;
  END IF;
  SELECT string_agg(p.tablename || '.' || p.policyname, ', ') INTO bad
  FROM pg_catalog.pg_policies p WHERE p.schemaname = 'app' AND p.policyname LIKE '%\_scope';
  IF bad IS NOT NULL THEN
    RAISE EXCEPTION 'tenant-only scope policies remain: %', bad;
  END IF;
END $$;
