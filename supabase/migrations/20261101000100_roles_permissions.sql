-- Plan 30, Task 2 (D288-D290, D297, D304): the branch and chain roles in SQL.
--
-- * The role CHECK constraints (grants and every persisted actor-role column) accept the four new roles.
-- * app.role_permissions mirrors ROLE_PERMISSIONS (packages/booking-domain/src/roles.ts). A db test compares them,
--   so a change to the TypeScript map needs a migration that edits this table.
-- * app.actor_has_role('manager', ...) matches any manager-family acting role (manager, vice_manager,
--   fitness_manager, area_manager, chain_admin) holding its own live grant. Every other argument matches exactly.
--   Policies that call it with 'manager' therefore keep a coarse manager-family check until Task 3 moves the ones
--   where the family differs to app.actor_can(...). The API's fine-grained check backs the coarse ones.
-- * app.actor_is_staff accepts every staff role; app.actor_can(permission) checks the acting role's permissions.
-- * app.me_branches() adds role_permissions per branch.

-- Role CHECK constraints ------------------------------------------------------------------------------------------

ALTER TABLE app.staff_role_grants DROP CONSTRAINT staff_role_grants_role_check;
ALTER TABLE app.staff_role_grants ADD CONSTRAINT staff_role_grants_role_check
  CHECK (role IN ('trainer', 'consultant', 'receptionist', 'manager', 'vice_manager', 'fitness_manager', 'area_manager', 'chain_admin'));

ALTER TABLE app.admission_events DROP CONSTRAINT admission_events_actor_role_check;
ALTER TABLE app.admission_events ADD CONSTRAINT admission_events_actor_role_check
  CHECK (actor_role IN ('member', 'trainer', 'consultant', 'receptionist', 'manager', 'vice_manager', 'fitness_manager', 'area_manager', 'chain_admin', 'system', 'operator'));

ALTER TABLE app.recovery_requests DROP CONSTRAINT recovery_requests_actor_role_check;
ALTER TABLE app.recovery_requests ADD CONSTRAINT recovery_requests_actor_role_check
  CHECK (actor_role IN ('member', 'trainer', 'consultant', 'receptionist', 'manager', 'vice_manager', 'fitness_manager', 'area_manager', 'chain_admin', 'system', 'operator'));

ALTER TABLE app.trainer_assignments DROP CONSTRAINT trainer_assignments_actor_role_check;
ALTER TABLE app.trainer_assignments ADD CONSTRAINT trainer_assignments_actor_role_check
  CHECK (actor_role IN ('member', 'trainer', 'consultant', 'receptionist', 'manager', 'vice_manager', 'fitness_manager', 'area_manager', 'chain_admin', 'system', 'operator'));

ALTER TABLE app.credit_ledger DROP CONSTRAINT credit_ledger_actor_role_check;
ALTER TABLE app.credit_ledger ADD CONSTRAINT credit_ledger_actor_role_check
  CHECK (actor_role IN ('member', 'trainer', 'consultant', 'receptionist', 'manager', 'vice_manager', 'fitness_manager', 'area_manager', 'chain_admin', 'system', 'operator'));

ALTER TABLE app.appointment_events DROP CONSTRAINT appointment_events_actor_role_check;
ALTER TABLE app.appointment_events ADD CONSTRAINT appointment_events_actor_role_check
  CHECK (actor_role IN ('member', 'trainer', 'consultant', 'receptionist', 'manager', 'vice_manager', 'fitness_manager', 'area_manager', 'chain_admin', 'system', 'operator'));

ALTER TABLE app.audit_log DROP CONSTRAINT audit_log_actor_role_check;
ALTER TABLE app.audit_log ADD CONSTRAINT audit_log_actor_role_check
  CHECK (actor_role IN ('member', 'trainer', 'consultant', 'receptionist', 'manager', 'vice_manager', 'fitness_manager', 'area_manager', 'chain_admin', 'system', 'operator'));

ALTER TABLE app.import_batches DROP CONSTRAINT import_batches_actor_role_check;
ALTER TABLE app.import_batches ADD CONSTRAINT import_batches_actor_role_check
  CHECK (actor_role IN ('member', 'trainer', 'consultant', 'receptionist', 'manager', 'vice_manager', 'fitness_manager', 'area_manager', 'chain_admin', 'system', 'operator'));

ALTER TABLE app.consultant_assignments DROP CONSTRAINT consultant_assignments_actor_role_check;
ALTER TABLE app.consultant_assignments ADD CONSTRAINT consultant_assignments_actor_role_check
  CHECK (actor_role IN ('member', 'trainer', 'consultant', 'receptionist', 'manager', 'vice_manager', 'fitness_manager', 'area_manager', 'chain_admin', 'system', 'operator'));

ALTER TABLE app.appointments DROP CONSTRAINT appointments_created_by_role_check;
ALTER TABLE app.appointments ADD CONSTRAINT appointments_created_by_role_check
  CHECK (created_by_role IN ('member', 'trainer', 'consultant', 'receptionist', 'manager', 'vice_manager', 'fitness_manager', 'area_manager', 'chain_admin'));

ALTER TABLE app.import_batches DROP CONSTRAINT import_batches_staff_actor_check;
ALTER TABLE app.import_batches ADD CONSTRAINT import_batches_staff_actor_check
  CHECK (actor_role NOT IN ('trainer', 'consultant', 'receptionist', 'manager', 'vice_manager', 'fitness_manager', 'area_manager', 'chain_admin') OR actor_staff_id IS NOT NULL);

ALTER TABLE app.standing_series DROP CONSTRAINT standing_series_created_by_role_check;
ALTER TABLE app.standing_series ADD CONSTRAINT standing_series_created_by_role_check
  CHECK (created_by_role IN ('trainer', 'consultant', 'receptionist', 'manager', 'vice_manager', 'fitness_manager', 'area_manager', 'chain_admin'));

ALTER TABLE app.desk_verification_requests DROP CONSTRAINT desk_verification_requests_role_check;
ALTER TABLE app.desk_verification_requests ADD CONSTRAINT desk_verification_requests_role_check
  CHECK (decided_role IS NULL OR decided_role IN ('trainer', 'consultant', 'receptionist', 'manager', 'vice_manager', 'fitness_manager', 'area_manager', 'chain_admin'));

-- The permission mirror ----------------------------------------------------------------------------------------------

CREATE TABLE app.role_permissions (
  role       text NOT NULL,
  permission text NOT NULL,
  PRIMARY KEY (role, permission),
  CONSTRAINT role_permissions_role_check CHECK (role IN ('trainer', 'consultant', 'receptionist', 'manager', 'vice_manager', 'fitness_manager', 'area_manager', 'chain_admin'))
);

-- A reference table shared by every organization: every app_api session may read it and nobody but the owner writes it.
ALTER TABLE app.role_permissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.role_permissions FORCE ROW LEVEL SECURITY;
GRANT SELECT ON app.role_permissions TO app_api;
CREATE POLICY role_permissions_select ON app.role_permissions FOR SELECT TO app_api USING (true);

INSERT INTO app.role_permissions (role, permission) VALUES
  ('trainer', 'credits.request_no_charge'),
  ('trainer', 'credits.request_free_workout'),
  ('trainer', 'history.read_counts'),
  ('trainer', 'members.register'),
  ('consultant', 'credits.request_no_charge'),
  ('consultant', 'credits.request_free_workout'),
  ('consultant', 'packages.sell'),
  ('consultant', 'packages.sell_counselling'),
  ('consultant', 'price_list.read'),
  ('consultant', 'history.read_amounts'),
  ('consultant', 'history.read_counts'),
  ('consultant', 'members.register'),
  ('consultant', 'members.reassign_trainer'),
  ('consultant', 'members.couples'),
  ('receptionist', 'appointments.manage_consultant_meetings'),
  ('receptionist', 'credits.request_free_workout'),
  ('receptionist', 'packages.sell_counselling'),
  ('receptionist', 'price_list.read'),
  ('receptionist', 'history.read_amounts'),
  ('receptionist', 'history.read_counts'),
  ('receptionist', 'members.register'),
  ('receptionist', 'members.desk_verify'),
  ('manager', 'appointments.manage_workouts'),
  ('manager', 'appointments.manage_consultant_meetings'),
  ('manager', 'appointments.correct_after_start'),
  ('manager', 'credits.cancel_no_charge'),
  ('manager', 'credits.grant_free_workout'),
  ('manager', 'requests.decide_free_workout'),
  ('manager', 'requests.decide_no_charge'),
  ('manager', 'packages.sell'),
  ('manager', 'packages.sell_counselling'),
  ('manager', 'packages.extend_expiry'),
  ('manager', 'price_list.read'),
  ('manager', 'price_list.edit'),
  ('manager', 'history.read_amounts'),
  ('manager', 'history.read_counts'),
  ('manager', 'reports.branch_totals'),
  ('manager', 'members.register'),
  ('manager', 'members.edit_client_number'),
  ('manager', 'members.reassign_trainer'),
  ('manager', 'members.couples'),
  ('manager', 'members.activity'),
  ('manager', 'members.admission'),
  ('manager', 'members.desk_verify'),
  ('manager', 'availability.manage_any'),
  ('manager', 'standing.manage_any'),
  ('manager', 'branch.hours_and_info'),
  ('manager', 'catalog.manage'),
  ('manager', 'import.approve'),
  ('manager', 'staff.admin'),
  ('vice_manager', 'appointments.manage_workouts'),
  ('vice_manager', 'appointments.manage_consultant_meetings'),
  ('vice_manager', 'appointments.correct_after_start'),
  ('vice_manager', 'credits.request_no_charge'),
  ('vice_manager', 'credits.grant_free_workout'),
  ('vice_manager', 'requests.decide_free_workout'),
  ('vice_manager', 'packages.sell'),
  ('vice_manager', 'packages.sell_counselling'),
  ('vice_manager', 'packages.extend_expiry'),
  ('vice_manager', 'price_list.read'),
  ('vice_manager', 'history.read_amounts'),
  ('vice_manager', 'history.read_counts'),
  ('vice_manager', 'reports.branch_totals'),
  ('vice_manager', 'members.register'),
  ('vice_manager', 'members.edit_client_number'),
  ('vice_manager', 'members.reassign_trainer'),
  ('vice_manager', 'members.couples'),
  ('vice_manager', 'members.activity'),
  ('vice_manager', 'members.admission'),
  ('vice_manager', 'members.desk_verify'),
  ('vice_manager', 'availability.manage_any'),
  ('vice_manager', 'standing.manage_any'),
  ('vice_manager', 'branch.hours_and_info'),
  ('vice_manager', 'catalog.manage'),
  ('vice_manager', 'import.approve'),
  ('vice_manager', 'staff.admin'),
  ('fitness_manager', 'appointments.manage_workouts'),
  ('fitness_manager', 'appointments.manage_consultant_meetings'),
  ('fitness_manager', 'appointments.correct_after_start'),
  ('fitness_manager', 'credits.request_no_charge'),
  ('fitness_manager', 'credits.grant_free_workout'),
  ('fitness_manager', 'requests.decide_free_workout'),
  ('fitness_manager', 'packages.sell'),
  ('fitness_manager', 'packages.sell_counselling'),
  ('fitness_manager', 'packages.extend_expiry'),
  ('fitness_manager', 'price_list.read'),
  ('fitness_manager', 'history.read_amounts'),
  ('fitness_manager', 'history.read_counts'),
  ('fitness_manager', 'reports.branch_totals'),
  ('fitness_manager', 'members.register'),
  ('fitness_manager', 'members.reassign_trainer'),
  ('fitness_manager', 'members.couples'),
  ('fitness_manager', 'availability.manage_any'),
  ('fitness_manager', 'standing.manage_any'),
  ('area_manager', 'appointments.manage_workouts'),
  ('area_manager', 'appointments.manage_consultant_meetings'),
  ('area_manager', 'appointments.correct_after_start'),
  ('area_manager', 'credits.cancel_no_charge'),
  ('area_manager', 'credits.grant_free_workout'),
  ('area_manager', 'requests.decide_free_workout'),
  ('area_manager', 'requests.decide_no_charge'),
  ('area_manager', 'packages.sell'),
  ('area_manager', 'packages.sell_counselling'),
  ('area_manager', 'packages.extend_expiry'),
  ('area_manager', 'price_list.read'),
  ('area_manager', 'history.read_amounts'),
  ('area_manager', 'history.read_counts'),
  ('area_manager', 'reports.branch_totals'),
  ('area_manager', 'members.register'),
  ('area_manager', 'members.edit_client_number'),
  ('area_manager', 'members.reassign_trainer'),
  ('area_manager', 'members.couples'),
  ('area_manager', 'members.activity'),
  ('area_manager', 'members.admission'),
  ('area_manager', 'members.desk_verify'),
  ('area_manager', 'availability.manage_any'),
  ('area_manager', 'standing.manage_any'),
  ('area_manager', 'branch.hours_and_info'),
  ('area_manager', 'catalog.manage'),
  ('area_manager', 'import.approve'),
  ('area_manager', 'staff.admin'),
  ('area_manager', 'staff.grant_branch_manager'),
  ('chain_admin', 'appointments.manage_workouts'),
  ('chain_admin', 'appointments.manage_consultant_meetings'),
  ('chain_admin', 'appointments.correct_after_start'),
  ('chain_admin', 'credits.cancel_no_charge'),
  ('chain_admin', 'credits.grant_free_workout'),
  ('chain_admin', 'requests.decide_free_workout'),
  ('chain_admin', 'requests.decide_no_charge'),
  ('chain_admin', 'packages.sell'),
  ('chain_admin', 'packages.sell_counselling'),
  ('chain_admin', 'packages.extend_expiry'),
  ('chain_admin', 'price_list.read'),
  ('chain_admin', 'price_list.edit'),
  ('chain_admin', 'history.read_amounts'),
  ('chain_admin', 'history.read_counts'),
  ('chain_admin', 'reports.branch_totals'),
  ('chain_admin', 'members.register'),
  ('chain_admin', 'members.edit_client_number'),
  ('chain_admin', 'members.reassign_trainer'),
  ('chain_admin', 'members.couples'),
  ('chain_admin', 'members.activity'),
  ('chain_admin', 'members.admission'),
  ('chain_admin', 'members.desk_verify'),
  ('chain_admin', 'availability.manage_any'),
  ('chain_admin', 'standing.manage_any'),
  ('chain_admin', 'branch.hours_and_info'),
  ('chain_admin', 'catalog.manage'),
  ('chain_admin', 'import.approve'),
  ('chain_admin', 'staff.admin'),
  ('chain_admin', 'staff.grant_branch_manager');

-- Role checks -----------------------------------------------------------------------------------------------------

-- As in 20261023000400 (D202 phone check kept). Changes: the argument 'manager' also matches a manager-family acting
-- role, and the grant looked up is the acting role's own (identical to p_role for every other argument).
CREATE OR REPLACE FUNCTION app.actor_has_role(p_role text, p_write boolean DEFAULT false) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE(
    (app.ctx_role() = p_role
       OR (p_role = 'manager'
           AND app.ctx_role() IN ('vice_manager', 'fitness_manager', 'area_manager', 'chain_admin')))
    AND app.actor_session_ok()
    AND app.actor_staff_phone_ok()
    AND EXISTS (
      SELECT 1 FROM app.staff_role_grants g
      WHERE g.organization_id = app.ctx_org()
        AND g.branch_id = app.ctx_branch()
        AND g.staff_id = app.actor_staff_id()
        AND g.role = app.ctx_role()
        AND g.revoked_at IS NULL
        AND g.can_read
        AND (NOT p_write OR g.can_write)
    ),
    false)
$$;

-- As in 20261019001300, for every staff role: the acting role must be one of the mirrored roles.
CREATE OR REPLACE FUNCTION app.actor_is_staff(p_write boolean DEFAULT false) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE(
    EXISTS (SELECT 1 FROM app.role_permissions rp WHERE rp.role = app.ctx_role())
    AND app.actor_has_role(app.ctx_role(), p_write),
    false)
$$;

-- True when the acting role holds a live writable grant in the context branch (as actor_has_role, D202 phone check
-- included) and the role mirror grants it the permission. The acting role's permissions only, never a union.
CREATE FUNCTION app.actor_can(p_permission text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE(
    app.actor_has_role(app.ctx_role(), true)
    AND EXISTS (
      SELECT 1 FROM app.role_permissions rp
      WHERE rp.role = app.ctx_role() AND rp.permission = p_permission),
    false)
$$;

REVOKE ALL ON FUNCTION app.actor_can(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.actor_can(text) TO app_api;


-- As in 20261028000200; role_permissions (each live grant role with its permissions, sorted) is new.
CREATE OR REPLACE FUNCTION app.me_branches() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_account   uuid := app.ctx_account();
  v_session   uuid := app.ctx_session();
  v_result    jsonb;
BEGIN
  IF v_account IS NULL OR v_session IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED';
  END IF;
  -- Same fence as actor_session_ok(), except that a recovery-locked account may still read /me.
  PERFORM 1
    FROM app.session_access s
    JOIN app.app_accounts a ON a.id = s.account_id
   WHERE s.id = v_session
     AND s.account_id = v_account
     AND s.state = 'valid'
     AND s.expires_at > pg_catalog.now()
     AND s.security_epoch = a.security_epoch;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'UNAUTHENTICATED';
  END IF;

  WITH member_side AS (
    SELECT b.branch_id,
           CASE WHEN pg_catalog.bool_or(b.revoked_at IS NULL) THEN 'admitted' ELSE 'revoked' END AS admission,
           (pg_catalog.array_agg(b.member_id) FILTER (WHERE b.revoked_at IS NULL))[1] AS member_id
      FROM app.member_auth_bindings b
     WHERE b.account_id = v_account
     GROUP BY b.branch_id
  ),
  pending AS (
    SELECT DISTINCT e.branch_id
      FROM app.admission_events e
     WHERE e.account_id = v_account
       AND e.event_kind = 'pending_check'
       AND NOT EXISTS (SELECT 1 FROM app.member_auth_bindings b2
                        WHERE b2.account_id = v_account AND b2.branch_id = e.branch_id)
       AND e.created_at = (SELECT pg_catalog.max(e2.created_at) FROM app.admission_events e2
                            WHERE e2.account_id = v_account AND e2.branch_id = e.branch_id)
  ),
  staff_side AS (
    SELECT g.branch_id, pg_catalog.array_agg(DISTINCT g.role ORDER BY g.role) AS roles,
           (pg_catalog.array_agg(sm.id ORDER BY sm.id))[1] AS staff_id,
           (pg_catalog.array_agg(sm.display_name ORDER BY sm.id))[1] AS staff_display_name
      FROM app.staff_members sm
      JOIN app.staff_role_grants g ON g.organization_id = sm.organization_id AND g.staff_id = sm.id
     WHERE sm.account_id = v_account
       AND sm.state = 'active'
       AND g.revoked_at IS NULL
       AND g.can_read
     GROUP BY g.branch_id
  ),
  role_perms AS (
    SELECT ss.branch_id,
           pg_catalog.jsonb_agg(
             pg_catalog.jsonb_build_object(
               'role', r.role,
               'permissions', COALESCE(
                 (SELECT pg_catalog.jsonb_agg(rp.permission ORDER BY rp.permission COLLATE "C")
                    FROM app.role_permissions rp WHERE rp.role = r.role),
                 '[]'::jsonb))
             ORDER BY r.role) AS role_permissions
      FROM staff_side ss
      CROSS JOIN LATERAL pg_catalog.unnest(ss.roles) AS r(role)
     GROUP BY ss.branch_id
  ),
  all_branches AS (
    SELECT branch_id FROM member_side
    UNION SELECT branch_id FROM pending
    UNION SELECT branch_id FROM staff_side
  )
  SELECT COALESCE(pg_catalog.jsonb_agg(
           pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object(
             'branch_id', ab.branch_id,
             'admission', COALESCE(ms.admission, CASE WHEN p.branch_id IS NOT NULL THEN 'pending' END),
             'member_id', ms.member_id,
             'member_active', CASE WHEN ms.member_id IS NOT NULL THEN
                app.member_active_on(
                  ms.member_id,
                  (pg_catalog.now() AT TIME ZONE (SELECT br.timezone FROM app.branches br
                                                   WHERE br.id = ab.branch_id))::date)
              END,
             'staff_roles', pg_catalog.to_jsonb(COALESCE(ss.roles, ARRAY[]::text[])),
             'staff_id', ss.staff_id,
             'staff_display_name', ss.staff_display_name,
             'role_permissions', rps.role_permissions
           )) ORDER BY ab.branch_id), '[]'::jsonb)
    INTO v_result
    FROM all_branches ab
    LEFT JOIN member_side ms ON ms.branch_id = ab.branch_id
    LEFT JOIN pending p ON p.branch_id = ab.branch_id
    LEFT JOIN staff_side ss ON ss.branch_id = ab.branch_id
    LEFT JOIN role_perms rps ON rps.branch_id = ab.branch_id;
  RETURN v_result;
END
$$;

REVOKE ALL ON FUNCTION app.me_branches() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.me_branches() TO app_api;
