-- Plan 30, Task 3 (D288-D290, D297, D304): where the manager-family roles differ (spec section 3), the write
-- policies check the permission, not the role family. Every policy is dropped and re-created with the same name,
-- command and role; only the role logic changes. The expressions come from pg_policies, so their formatting is the
-- database's.
--
-- Permission-specific (app.actor_can):
--   staff_role_grants, staff_members writes ....................... staff.admin
--     staff_role_grants also enforces the D297 ceiling on the old row (USING) and the new row (WITH CHECK): area
--     manager and chain admin rows are never writable by app_api (operator only, through the owner), a branch
--     manager row needs staff.grant_branch_manager, and any role needs a rank not above the acting role's.
--   branch_opening_hours, branch_special_hours, branch_special_hour_windows, branch_profiles writes
--                                                                     branch.hours_and_info
--   appointment_types writes (the catalog; they checked any staff write grant) ... catalog.manage
--   import_batches update (the operator arm stays) ................ import.approve
--   admission_events (non-registration), recovery_requests, member_auth_bindings writes ... members.admission
--   credit_ledger insert: a 'return' for a trainer or couples session by a manager-family role needs
--     credits.cancel_no_charge; the appointment-authorized arm for consultant meetings is unchanged (ruling 11).
-- Literal role lists that now include the manager family (app.role_in_manager_family): appointments insert,
-- consultant_assignments, couple_link_requests select, outbox_events insert; permission-based where the permission
-- covers the same roles: couples and couple_link_requests (members.couples), trainer_assignments
-- (members.reassign_trainer), workout_packages insert (packages.sell, packages.sell_counselling). audit_log insert
-- names the staff roles through app.role_permissions.
-- credit_overrides keeps its coarse manager-family check; plan 32 removes the table's inserts.

DROP POLICY IF EXISTS admission_events_insert ON app.admission_events;
CREATE POLICY admission_events_insert ON app.admission_events AS PERMISSIVE FOR INSERT TO app_api
  WITH CHECK (((organization_id = app.ctx_org()) AND (branch_id = app.ctx_branch()) AND (( SELECT app.actor_can('members.admission') AS actor_can) OR ((event_kind = 'register'::text) AND ( SELECT app.actor_is_staff(true) AS actor_is_staff) AND (actor_staff_id = ( SELECT app.actor_staff_id() AS actor_staff_id)) AND (actor_role = app.ctx_role())))));

DROP POLICY IF EXISTS appointment_types_insert ON app.appointment_types;
CREATE POLICY appointment_types_insert ON app.appointment_types AS PERMISSIVE FOR INSERT TO app_api
  WITH CHECK (((organization_id = app.ctx_org()) AND (branch_id = app.ctx_branch()) AND ( SELECT app.actor_can('catalog.manage') AS actor_can)));

DROP POLICY IF EXISTS appointment_types_update ON app.appointment_types;
CREATE POLICY appointment_types_update ON app.appointment_types AS PERMISSIVE FOR UPDATE TO app_api
  USING (((organization_id = app.ctx_org()) AND (branch_id = app.ctx_branch()) AND ( SELECT app.actor_can('catalog.manage') AS actor_can)))
  WITH CHECK (((organization_id = app.ctx_org()) AND (branch_id = app.ctx_branch()) AND ( SELECT app.actor_can('catalog.manage') AS actor_can)));

DROP POLICY IF EXISTS appointments_insert ON app.appointments;
CREATE POLICY appointments_insert ON app.appointments AS PERMISSIVE FOR INSERT TO app_api
  WITH CHECK (((organization_id = app.ctx_org()) AND (branch_id = app.ctx_branch()) AND (((app.ctx_role() = 'member'::text) AND ((member_id = ( SELECT app.actor_member_id() AS actor_member_id)) OR (partner_member_id = ( SELECT app.actor_member_id() AS actor_member_id))) AND (kind = ANY (ARRAY['trainer_session'::text, 'couples_session'::text])) AND (provider_staff_id = ( SELECT app.actor_assigned_trainer() AS actor_assigned_trainer)) AND (created_by_role = 'member'::text) AND (created_by_staff_id IS NULL)) OR (( SELECT app.actor_is_staff(true) AS actor_is_staff) AND (created_by_role <> 'member'::text) AND (app.role_in_manager_family(app.ctx_role()) OR ((app.ctx_role() = 'trainer'::text) AND (kind = ANY (ARRAY['trainer_session'::text, 'couples_session'::text])) AND (provider_staff_id = ( SELECT app.actor_staff_id() AS actor_staff_id)) AND ( SELECT app.actor_trains_member(appointments.member_id) AS actor_trains_member) AND ((partner_member_id IS NULL) OR ( SELECT app.actor_trains_member(appointments.partner_member_id) AS actor_trains_member))) OR ((app.ctx_role() = 'consultant'::text) AND (kind = ANY (ARRAY['trainer_session'::text, 'couples_session'::text, 'consultant_meeting'::text]))) OR ((app.ctx_role() = 'receptionist'::text) AND (kind = 'consultant_meeting'::text)))))));

DROP POLICY IF EXISTS audit_log_insert ON app.audit_log;
CREATE POLICY audit_log_insert ON app.audit_log AS PERMISSIVE FOR INSERT TO app_api
  WITH CHECK (((organization_id = app.ctx_org()) AND (branch_id = app.ctx_branch()) AND (( SELECT app.actor_is_staff(true) AS actor_is_staff) OR (( SELECT app.actor_member_id() AS actor_member_id) IS NOT NULL)) AND (actor_user_id = app.ctx_account()) AND (actor_role = app.ctx_role()) AND (actor_session_id = app.ctx_session()) AND (actor_operator_id IS NULL) AND (NOT (actor_staff_id IS DISTINCT FROM
CASE
    WHEN ((EXISTS ( SELECT 1 FROM app.role_permissions rp WHERE (rp.role = app.ctx_role())))) THEN ( SELECT app.actor_staff_id() AS actor_staff_id)
    ELSE NULL::uuid
END))));

DROP POLICY IF EXISTS branch_opening_hours_delete ON app.branch_opening_hours;
CREATE POLICY branch_opening_hours_delete ON app.branch_opening_hours AS PERMISSIVE FOR DELETE TO app_api
  USING (((organization_id = app.ctx_org()) AND (branch_id = app.ctx_branch()) AND ( SELECT app.actor_can('branch.hours_and_info') AS actor_can)));

DROP POLICY IF EXISTS branch_opening_hours_insert ON app.branch_opening_hours;
CREATE POLICY branch_opening_hours_insert ON app.branch_opening_hours AS PERMISSIVE FOR INSERT TO app_api
  WITH CHECK (((organization_id = app.ctx_org()) AND (branch_id = app.ctx_branch()) AND ( SELECT app.actor_can('branch.hours_and_info') AS actor_can)));

DROP POLICY IF EXISTS branch_opening_hours_update ON app.branch_opening_hours;
CREATE POLICY branch_opening_hours_update ON app.branch_opening_hours AS PERMISSIVE FOR UPDATE TO app_api
  USING (((organization_id = app.ctx_org()) AND (branch_id = app.ctx_branch()) AND ( SELECT app.actor_can('branch.hours_and_info') AS actor_can)))
  WITH CHECK (((organization_id = app.ctx_org()) AND (branch_id = app.ctx_branch()) AND ( SELECT app.actor_can('branch.hours_and_info') AS actor_can)));

DROP POLICY IF EXISTS branch_profiles_insert ON app.branch_profiles;
CREATE POLICY branch_profiles_insert ON app.branch_profiles AS PERMISSIVE FOR INSERT TO app_api
  WITH CHECK (((organization_id = app.ctx_org()) AND (branch_id = app.ctx_branch()) AND ( SELECT app.actor_can('branch.hours_and_info') AS actor_can)));

DROP POLICY IF EXISTS branch_profiles_update ON app.branch_profiles;
CREATE POLICY branch_profiles_update ON app.branch_profiles AS PERMISSIVE FOR UPDATE TO app_api
  USING (((organization_id = app.ctx_org()) AND (branch_id = app.ctx_branch()) AND ( SELECT app.actor_can('branch.hours_and_info') AS actor_can)))
  WITH CHECK (((organization_id = app.ctx_org()) AND (branch_id = app.ctx_branch()) AND ( SELECT app.actor_can('branch.hours_and_info') AS actor_can)));

DROP POLICY IF EXISTS branch_special_hour_windows_delete ON app.branch_special_hour_windows;
CREATE POLICY branch_special_hour_windows_delete ON app.branch_special_hour_windows AS PERMISSIVE FOR DELETE TO app_api
  USING (((organization_id = app.ctx_org()) AND (branch_id = app.ctx_branch()) AND ( SELECT app.actor_can('branch.hours_and_info') AS actor_can)));

DROP POLICY IF EXISTS branch_special_hour_windows_insert ON app.branch_special_hour_windows;
CREATE POLICY branch_special_hour_windows_insert ON app.branch_special_hour_windows AS PERMISSIVE FOR INSERT TO app_api
  WITH CHECK (((organization_id = app.ctx_org()) AND (branch_id = app.ctx_branch()) AND ( SELECT app.actor_can('branch.hours_and_info') AS actor_can)));

DROP POLICY IF EXISTS branch_special_hour_windows_update ON app.branch_special_hour_windows;
CREATE POLICY branch_special_hour_windows_update ON app.branch_special_hour_windows AS PERMISSIVE FOR UPDATE TO app_api
  USING (((organization_id = app.ctx_org()) AND (branch_id = app.ctx_branch()) AND ( SELECT app.actor_can('branch.hours_and_info') AS actor_can)))
  WITH CHECK (((organization_id = app.ctx_org()) AND (branch_id = app.ctx_branch()) AND ( SELECT app.actor_can('branch.hours_and_info') AS actor_can)));

DROP POLICY IF EXISTS branch_special_hours_delete ON app.branch_special_hours;
CREATE POLICY branch_special_hours_delete ON app.branch_special_hours AS PERMISSIVE FOR DELETE TO app_api
  USING (((organization_id = app.ctx_org()) AND (branch_id = app.ctx_branch()) AND ( SELECT app.actor_can('branch.hours_and_info') AS actor_can)));

DROP POLICY IF EXISTS branch_special_hours_insert ON app.branch_special_hours;
CREATE POLICY branch_special_hours_insert ON app.branch_special_hours AS PERMISSIVE FOR INSERT TO app_api
  WITH CHECK (((organization_id = app.ctx_org()) AND (branch_id = app.ctx_branch()) AND ( SELECT app.actor_can('branch.hours_and_info') AS actor_can)));

DROP POLICY IF EXISTS branch_special_hours_update ON app.branch_special_hours;
CREATE POLICY branch_special_hours_update ON app.branch_special_hours AS PERMISSIVE FOR UPDATE TO app_api
  USING (((organization_id = app.ctx_org()) AND (branch_id = app.ctx_branch()) AND ( SELECT app.actor_can('branch.hours_and_info') AS actor_can)))
  WITH CHECK (((organization_id = app.ctx_org()) AND (branch_id = app.ctx_branch()) AND ( SELECT app.actor_can('branch.hours_and_info') AS actor_can)));

DROP POLICY IF EXISTS consultant_assignments_insert ON app.consultant_assignments;
CREATE POLICY consultant_assignments_insert ON app.consultant_assignments AS PERMISSIVE FOR INSERT TO app_api
  WITH CHECK (((organization_id = app.ctx_org()) AND (branch_id = app.ctx_branch()) AND ( SELECT app.actor_is_staff(true) AS actor_is_staff) AND ((app.ctx_role() = ANY (ARRAY['receptionist'::text, 'consultant'::text])) OR app.role_in_manager_family(app.ctx_role()))));

DROP POLICY IF EXISTS consultant_assignments_select ON app.consultant_assignments;
CREATE POLICY consultant_assignments_select ON app.consultant_assignments AS PERMISSIVE FOR SELECT TO app_api
  USING (((organization_id = app.ctx_org()) AND (branch_id = app.ctx_branch()) AND ((( SELECT app.actor_is_staff() AS actor_is_staff) AND ((app.ctx_role() = ANY (ARRAY['receptionist'::text, 'consultant'::text])) OR app.role_in_manager_family(app.ctx_role()))) OR (consultant_staff_id = ( SELECT app.actor_staff_id() AS actor_staff_id)) OR (member_id = ( SELECT app.actor_member_id() AS actor_member_id)))));

DROP POLICY IF EXISTS consultant_assignments_update ON app.consultant_assignments;
CREATE POLICY consultant_assignments_update ON app.consultant_assignments AS PERMISSIVE FOR UPDATE TO app_api
  USING (((organization_id = app.ctx_org()) AND (branch_id = app.ctx_branch()) AND ( SELECT app.actor_is_staff(true) AS actor_is_staff) AND ((app.ctx_role() = ANY (ARRAY['receptionist'::text, 'consultant'::text])) OR app.role_in_manager_family(app.ctx_role()))))
  WITH CHECK (((organization_id = app.ctx_org()) AND (branch_id = app.ctx_branch()) AND ( SELECT app.actor_is_staff(true) AS actor_is_staff) AND ((app.ctx_role() = ANY (ARRAY['receptionist'::text, 'consultant'::text])) OR app.role_in_manager_family(app.ctx_role()))));

DROP POLICY IF EXISTS couple_link_requests_insert ON app.couple_link_requests;
CREATE POLICY couple_link_requests_insert ON app.couple_link_requests AS PERMISSIVE FOR INSERT TO app_api
  WITH CHECK (((organization_id = app.ctx_org()) AND (branch_id = app.ctx_branch()) AND ( SELECT app.actor_can('members.couples') AS actor_can) AND (requested_by_staff_id = ( SELECT app.actor_staff_id() AS actor_staff_id)) AND (state = 'open'::text) AND (closed_at IS NULL) AND (couple_id IS NULL) AND (withdrawn_by_staff_id IS NULL) AND (a_answer IS NULL) AND (b_answer IS NULL)));

DROP POLICY IF EXISTS couple_link_requests_select ON app.couple_link_requests;
CREATE POLICY couple_link_requests_select ON app.couple_link_requests AS PERMISSIVE FOR SELECT TO app_api
  USING (((organization_id = app.ctx_org()) AND (branch_id = app.ctx_branch()) AND ((( SELECT app.actor_is_staff() AS actor_is_staff) AND ((app.ctx_role() = ANY (ARRAY['receptionist'::text, 'consultant'::text])) OR app.role_in_manager_family(app.ctx_role()))) OR (member_a = ( SELECT app.actor_member_id() AS actor_member_id)) OR (member_b = ( SELECT app.actor_member_id() AS actor_member_id)))));

DROP POLICY IF EXISTS couple_link_requests_update ON app.couple_link_requests;
CREATE POLICY couple_link_requests_update ON app.couple_link_requests AS PERMISSIVE FOR UPDATE TO app_api
  USING (((organization_id = app.ctx_org()) AND (branch_id = app.ctx_branch()) AND (state = 'open'::text) AND ( SELECT app.actor_can('members.couples') AS actor_can)))
  WITH CHECK (((organization_id = app.ctx_org()) AND (branch_id = app.ctx_branch()) AND ( SELECT app.actor_can('members.couples') AS actor_can)));

DROP POLICY IF EXISTS couples_insert ON app.couples;
CREATE POLICY couples_insert ON app.couples AS PERMISSIVE FOR INSERT TO app_api
  WITH CHECK (((organization_id = app.ctx_org()) AND (branch_id = app.ctx_branch()) AND ( SELECT app.actor_can('members.couples') AS actor_can)));

DROP POLICY IF EXISTS couples_update ON app.couples;
CREATE POLICY couples_update ON app.couples AS PERMISSIVE FOR UPDATE TO app_api
  USING (((organization_id = app.ctx_org()) AND (branch_id = app.ctx_branch()) AND ( SELECT app.actor_can('members.couples') AS actor_can)))
  WITH CHECK (((organization_id = app.ctx_org()) AND (branch_id = app.ctx_branch()) AND ( SELECT app.actor_can('members.couples') AS actor_can)));

DROP POLICY IF EXISTS credit_ledger_insert ON app.credit_ledger;
CREATE POLICY credit_ledger_insert ON app.credit_ledger AS PERMISSIVE FOR INSERT TO app_api
  WITH CHECK ((((organization_id = app.ctx_org()) AND (branch_id = app.ctx_branch()) AND (( SELECT app.actor_has_role('manager'::text, true) AS actor_has_role) OR ((entry_kind = 'opening'::text) AND ( SELECT app.actor_is_staff(true) AS actor_is_staff) AND (app.ctx_role() = 'consultant'::text)) OR ((entry_kind = 'opening'::text) AND ( SELECT app.actor_is_staff(true) AS actor_is_staff) AND (app.ctx_role() = 'receptionist'::text) AND ( SELECT app.package_is_counselling(credit_ledger.package_id) AS package_is_counselling)) OR ((entry_kind = ANY (ARRAY['consume'::text, 'return'::text])) AND (appointment_id IS NOT NULL) AND ( SELECT app.actor_may_write_appointment(credit_ledger.appointment_id) AS actor_may_write_appointment) AND ((app.ctx_role() <> 'member'::text) OR ((entry_kind = 'consume'::text) AND (member_id = ( SELECT app.actor_member_id() AS actor_member_id)))) AND ((app.ctx_role() <> 'trainer'::text) OR (( SELECT app.actor_trains_member(credit_ledger.member_id) AS actor_trains_member) AND ((entry_kind = 'consume'::text) OR (EXISTS ( SELECT 1
   FROM app.appointments a
  WHERE ((a.id = credit_ledger.appointment_id) AND (a.provider_staff_id = ( SELECT app.actor_staff_id() AS actor_staff_id))))))))) OR ((entry_kind = 'override_return'::text) AND (appointment_id IS NOT NULL) AND (app.ctx_role() = 'trainer'::text) AND ( SELECT app.actor_may_write_appointment(credit_ledger.appointment_id) AS actor_may_write_appointment) AND ( SELECT app.actor_trains_member(credit_ledger.member_id) AS actor_trains_member) AND (EXISTS ( SELECT 1
   FROM app.appointments a
  WHERE ((a.id = credit_ledger.appointment_id) AND (a.provider_staff_id = ( SELECT app.actor_staff_id() AS actor_staff_id)))))) OR ((entry_kind = 'override_return'::text) AND (appointment_id IS NOT NULL) AND (app.ctx_role() = ANY (ARRAY['receptionist'::text, 'consultant'::text])) AND ( SELECT app.actor_may_write_appointment(credit_ledger.appointment_id) AS actor_may_write_appointment) AND (EXISTS ( SELECT 1
   FROM app.appointments a
  WHERE ((a.id = credit_ledger.appointment_id) AND (a.member_id = credit_ledger.member_id) AND (a.kind = 'consultant_meeting'::text)))))))) AND (NOT ((entry_kind = 'return'::text) AND app.role_in_manager_family(app.ctx_role()) AND (NOT ( SELECT app.actor_can('credits.cancel_no_charge') AS actor_can)) AND (EXISTS ( SELECT 1 FROM app.appointments wa WHERE ((wa.id = credit_ledger.appointment_id) AND (wa.kind = ANY (ARRAY['trainer_session'::text, 'couples_session'::text]))))))));

DROP POLICY IF EXISTS import_batches_update ON app.import_batches;
CREATE POLICY import_batches_update ON app.import_batches AS PERMISSIVE FOR UPDATE TO app_api
  USING (((organization_id = app.ctx_org()) AND (branch_id = app.ctx_branch()) AND (( SELECT app.actor_is_operator() AS actor_is_operator) OR ( SELECT app.actor_can('import.approve') AS actor_can))))
  WITH CHECK (((organization_id = app.ctx_org()) AND (branch_id = app.ctx_branch()) AND (( SELECT app.actor_is_operator() AS actor_is_operator) OR ( SELECT app.actor_can('import.approve') AS actor_can))));

DROP POLICY IF EXISTS member_auth_bindings_insert ON app.member_auth_bindings;
CREATE POLICY member_auth_bindings_insert ON app.member_auth_bindings AS PERMISSIVE FOR INSERT TO app_api
  WITH CHECK (((organization_id = app.ctx_org()) AND (branch_id = app.ctx_branch()) AND ( SELECT app.actor_can('members.admission') AS actor_can)));

DROP POLICY IF EXISTS member_auth_bindings_update ON app.member_auth_bindings;
CREATE POLICY member_auth_bindings_update ON app.member_auth_bindings AS PERMISSIVE FOR UPDATE TO app_api
  USING (((organization_id = app.ctx_org()) AND (branch_id = app.ctx_branch()) AND ( SELECT app.actor_can('members.admission') AS actor_can)))
  WITH CHECK (((organization_id = app.ctx_org()) AND (branch_id = app.ctx_branch()) AND ( SELECT app.actor_can('members.admission') AS actor_can)));

DROP POLICY IF EXISTS outbox_events_insert ON app.outbox_events;
CREATE POLICY outbox_events_insert ON app.outbox_events AS PERMISSIVE FOR INSERT TO app_api
  WITH CHECK (((organization_id = app.ctx_org()) AND (branch_id = app.ctx_branch()) AND ((SESSION_USER = 'app_operator'::name) OR ((aggregate_kind = 'appointment'::text) AND (state = 'pending'::text) AND (attempts = 0) AND (lease_owner IS NULL) AND (lease_until IS NULL) AND (processed_at IS NULL) AND (last_error_code IS NULL) AND (event_kind = ANY (ARRAY['appointment.created'::text, 'appointment.moved'::text, 'appointment.cancelled'::text, 'appointment.duration_changed'::text])) AND ((app.ctx_role() <> 'member'::text) OR (event_kind = 'appointment.created'::text)) AND ( SELECT app.actor_may_write_appointment(outbox_events.aggregate_id) AS actor_may_write_appointment)) OR ((aggregate_kind = 'member'::text) AND (event_kind = 'member.trainer_reassigned'::text) AND (state = 'pending'::text) AND (attempts = 0) AND (lease_owner IS NULL) AND (lease_until IS NULL) AND (processed_at IS NULL) AND (last_error_code IS NULL) AND ((app.ctx_role() = 'consultant'::text) OR app.role_in_manager_family(app.ctx_role())) AND ( SELECT app.actor_is_staff(true) AS actor_is_staff)) OR ((aggregate_kind = 'member'::text) AND (event_kind = 'member.consultant_reassigned'::text) AND (state = 'pending'::text) AND (attempts = 0) AND (lease_owner IS NULL) AND (lease_until IS NULL) AND (processed_at IS NULL) AND (last_error_code IS NULL) AND ((app.ctx_role() = ANY (ARRAY['receptionist'::text, 'consultant'::text])) OR app.role_in_manager_family(app.ctx_role())) AND ( SELECT app.actor_is_staff(true) AS actor_is_staff)) OR ((aggregate_kind = 'couple'::text) AND (event_kind = ANY (ARRAY['couple.linked'::text, 'couple.unlinked'::text])) AND (state = 'pending'::text) AND (attempts = 0) AND (lease_owner IS NULL) AND (lease_until IS NULL) AND (processed_at IS NULL) AND (last_error_code IS NULL) AND ((app.ctx_role() = 'consultant'::text) OR app.role_in_manager_family(app.ctx_role())) AND ( SELECT app.actor_is_staff(true) AS actor_is_staff)) OR ((aggregate_kind = 'couple_request'::text) AND (event_kind = 'couple_request.created'::text) AND (state = 'pending'::text) AND (attempts = 0) AND (lease_owner IS NULL) AND (lease_until IS NULL) AND (processed_at IS NULL) AND (last_error_code IS NULL) AND ((app.ctx_role() = 'consultant'::text) OR app.role_in_manager_family(app.ctx_role())) AND ( SELECT app.actor_is_staff(true) AS actor_is_staff)))));

DROP POLICY IF EXISTS recovery_requests_insert ON app.recovery_requests;
CREATE POLICY recovery_requests_insert ON app.recovery_requests AS PERMISSIVE FOR INSERT TO app_api
  WITH CHECK (((organization_id = app.ctx_org()) AND (branch_id = app.ctx_branch()) AND ( SELECT app.actor_can('members.admission') AS actor_can)));

DROP POLICY IF EXISTS recovery_requests_update ON app.recovery_requests;
CREATE POLICY recovery_requests_update ON app.recovery_requests AS PERMISSIVE FOR UPDATE TO app_api
  USING (((organization_id = app.ctx_org()) AND (branch_id = app.ctx_branch()) AND ( SELECT app.actor_can('members.admission') AS actor_can)))
  WITH CHECK (((organization_id = app.ctx_org()) AND (branch_id = app.ctx_branch()) AND ( SELECT app.actor_can('members.admission') AS actor_can)));

DROP POLICY IF EXISTS staff_members_insert ON app.staff_members;
CREATE POLICY staff_members_insert ON app.staff_members AS PERMISSIVE FOR INSERT TO app_api
  WITH CHECK (((organization_id = app.ctx_org()) AND ( SELECT app.actor_can('staff.admin') AS actor_can)));

DROP POLICY IF EXISTS staff_members_update ON app.staff_members;
CREATE POLICY staff_members_update ON app.staff_members AS PERMISSIVE FOR UPDATE TO app_api
  USING (((organization_id = app.ctx_org()) AND ( SELECT app.actor_can('staff.admin') AS actor_can)))
  WITH CHECK (((organization_id = app.ctx_org()) AND ( SELECT app.actor_can('staff.admin') AS actor_can)));

DROP POLICY IF EXISTS staff_role_grants_insert ON app.staff_role_grants;
CREATE POLICY staff_role_grants_insert ON app.staff_role_grants AS PERMISSIVE FOR INSERT TO app_api
  WITH CHECK (((organization_id = app.ctx_org()) AND (branch_id = app.ctx_branch()) AND ( SELECT app.actor_can('staff.admin') AS actor_can) AND (role <> ALL (ARRAY['area_manager'::text, 'chain_admin'::text])) AND ((role <> 'manager'::text) OR ( SELECT app.actor_can('staff.grant_branch_manager') AS actor_can)) AND (app.role_rank(role) <= app.role_rank(app.ctx_role()))));

DROP POLICY IF EXISTS staff_role_grants_update ON app.staff_role_grants;
CREATE POLICY staff_role_grants_update ON app.staff_role_grants AS PERMISSIVE FOR UPDATE TO app_api
  USING (((organization_id = app.ctx_org()) AND (branch_id = app.ctx_branch()) AND ( SELECT app.actor_can('staff.admin') AS actor_can) AND (role <> ALL (ARRAY['area_manager'::text, 'chain_admin'::text])) AND ((role <> 'manager'::text) OR ( SELECT app.actor_can('staff.grant_branch_manager') AS actor_can)) AND (app.role_rank(role) <= app.role_rank(app.ctx_role()))))
  WITH CHECK (((organization_id = app.ctx_org()) AND (branch_id = app.ctx_branch()) AND ( SELECT app.actor_can('staff.admin') AS actor_can) AND (role <> ALL (ARRAY['area_manager'::text, 'chain_admin'::text])) AND ((role <> 'manager'::text) OR ( SELECT app.actor_can('staff.grant_branch_manager') AS actor_can)) AND (app.role_rank(role) <= app.role_rank(app.ctx_role()))));

DROP POLICY IF EXISTS trainer_assignments_insert ON app.trainer_assignments;
CREATE POLICY trainer_assignments_insert ON app.trainer_assignments AS PERMISSIVE FOR INSERT TO app_api
  WITH CHECK (((organization_id = app.ctx_org()) AND (branch_id = app.ctx_branch()) AND ( SELECT app.actor_can('members.reassign_trainer') AS actor_can)));

DROP POLICY IF EXISTS trainer_assignments_update ON app.trainer_assignments;
CREATE POLICY trainer_assignments_update ON app.trainer_assignments AS PERMISSIVE FOR UPDATE TO app_api
  USING (((organization_id = app.ctx_org()) AND (branch_id = app.ctx_branch()) AND ( SELECT app.actor_can('members.reassign_trainer') AS actor_can)))
  WITH CHECK (((organization_id = app.ctx_org()) AND (branch_id = app.ctx_branch()) AND ( SELECT app.actor_can('members.reassign_trainer') AS actor_can)));

DROP POLICY IF EXISTS workout_packages_insert ON app.workout_packages;
CREATE POLICY workout_packages_insert ON app.workout_packages AS PERMISSIVE FOR INSERT TO app_api
  WITH CHECK (((organization_id = app.ctx_org()) AND (branch_id = app.ctx_branch()) AND ( SELECT app.actor_is_staff(true) AS actor_is_staff) AND (( SELECT app.actor_can('packages.sell') AS actor_can) OR (( SELECT app.actor_can('packages.sell_counselling') AS actor_can) AND (kind = 'counselling'::text)))));

DROP POLICY IF EXISTS workout_packages_update ON app.workout_packages;
CREATE POLICY workout_packages_update ON app.workout_packages AS PERMISSIVE FOR UPDATE TO app_api
  USING (((organization_id = app.ctx_org()) AND (branch_id = app.ctx_branch()) AND ((( SELECT app.actor_is_staff(true) AS actor_is_staff) AND ((app.ctx_role() = 'consultant'::text) OR app.role_in_manager_family(app.ctx_role()))) OR (( SELECT app.actor_is_staff(true) AS actor_is_staff) AND (app.ctx_role() = 'receptionist'::text) AND (kind = 'counselling'::text)) OR ((app.ctx_role() = 'member'::text) AND (member_id = ( SELECT app.actor_member_id() AS actor_member_id))) OR (( SELECT app.actor_has_role('trainer'::text, true) AS actor_has_role) AND ( SELECT app.actor_trains_member(workout_packages.member_id) AS actor_trains_member)))))
  WITH CHECK (((organization_id = app.ctx_org()) AND (branch_id = app.ctx_branch()) AND ((( SELECT app.actor_is_staff(true) AS actor_is_staff) AND ((app.ctx_role() = 'consultant'::text) OR app.role_in_manager_family(app.ctx_role()))) OR (( SELECT app.actor_is_staff(true) AS actor_is_staff) AND (app.ctx_role() = 'receptionist'::text) AND (kind = 'counselling'::text)) OR ((app.ctx_role() = 'member'::text) AND (member_id = ( SELECT app.actor_member_id() AS actor_member_id))) OR (( SELECT app.actor_has_role('trainer'::text, true) AS actor_has_role) AND ( SELECT app.actor_trains_member(workout_packages.member_id) AS actor_trains_member)))));

