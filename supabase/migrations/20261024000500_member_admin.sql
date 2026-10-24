-- Member administration (D094, D101, D115, D124, D213, D220-D222).
-- * membership expiry on member_records (a local date, inclusive; null means the active switch alone decides),
--   used by the booking guard and by /me;
-- * a nullable price per workout on packages (agorot, never summed or charged);
-- * who may register members, enter packages and assign trainers, and who may change activity, membership
--   expiry, admission state and a package's expiry (managers only).
-- Guards fire for API actor sessions only (current_user = 'app_api', not the import operator), exactly like
-- guard_event_actor: SECURITY DEFINER paths (admission, desk) run as their owner and are not affected.

-- Columns ---------------------------------------------------------------------------------------------

ALTER TABLE app.member_records ADD COLUMN membership_expires_on date;
ALTER TABLE app.workout_packages ADD COLUMN price_per_workout_minor integer;
ALTER TABLE app.workout_packages ADD CONSTRAINT workout_packages_price_check
  CHECK (price_per_workout_minor IS NULL OR (price_per_workout_minor >= 0 AND price_per_workout_minor <= 10000000));

GRANT SELECT (membership_expires_on) ON app.member_records TO app_worker;

-- Whether the member is active on a branch-local date: the switch is on and the membership has not expired
-- (the expiry date itself still counts). A missing member is not active. SECURITY INVOKER: callers see the
-- member only as far as row level security lets them.
CREATE FUNCTION app.member_active_on(p_member uuid, p_local_date date) RETURNS boolean
LANGUAGE sql STABLE
SET search_path = ''
AS $$
  SELECT COALESCE(
    (SELECT m.active AND (m.membership_expires_on IS NULL OR m.membership_expires_on >= p_local_date)
       FROM app.member_records m
      WHERE m.id = p_member),
    false)
$$;
REVOKE ALL ON FUNCTION app.member_active_on(uuid, date) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.member_active_on(uuid, date) TO app_api;

-- Booking guard -----------------------------------------------------------------------------------------

-- As in 20261019000500, but the member must be active on the appointment's branch-local start date. The
-- timezone defaults to Asia/Jerusalem (the pilot's only branch timezone, enforced by branches_timezone_pilot)
-- if row level security hides the branch row from the caller. Inactive members keep existing appointments:
-- the trigger is BEFORE INSERT only.
CREATE OR REPLACE FUNCTION app.check_member_active() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM app.member_records m
    WHERE m.organization_id = NEW.organization_id AND m.branch_id = NEW.branch_id
      AND m.id = NEW.member_id
      AND app.member_active_on(
            m.id,
            (NEW.starts_at AT TIME ZONE COALESCE(
               (SELECT b.timezone FROM app.branches b
                 WHERE b.organization_id = NEW.organization_id AND b.id = NEW.branch_id),
               'Asia/Jerusalem'))::date)) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'MEMBER_INACTIVE';
  END IF;
  RETURN NEW;
END
$$;

-- /me ---------------------------------------------------------------------------------------------------

-- As in 20261023000400, with member_active evaluated for today's local date in the branch's timezone.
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
    SELECT g.branch_id, pg_catalog.array_agg(DISTINCT g.role ORDER BY g.role) AS roles
      FROM app.staff_members sm
      JOIN app.staff_role_grants g ON g.organization_id = sm.organization_id AND g.staff_id = sm.id
     WHERE sm.account_id = v_account
       AND sm.state = 'active'
       AND g.revoked_at IS NULL
       AND g.can_read
     GROUP BY g.branch_id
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
             'staff_roles', pg_catalog.to_jsonb(COALESCE(ss.roles, ARRAY[]::text[]))
           )) ORDER BY ab.branch_id), '[]'::jsonb)
    INTO v_result
    FROM all_branches ab
    LEFT JOIN member_side ms ON ms.branch_id = ab.branch_id
    LEFT JOIN pending p ON p.branch_id = ab.branch_id
    LEFT JOIN staff_side ss ON ss.branch_id = ab.branch_id;
  RETURN v_result;
END
$$;

-- Row level security -------------------------------------------------------------------------------------

-- Any staff role with a write grant registers a member's phone (D094); a new staff-registered member record
-- starts inactive (D220) and a manager switches it on.
DROP POLICY IF EXISTS member_records_insert ON app.member_records;
CREATE POLICY member_records_insert ON app.member_records FOR INSERT TO app_api
  WITH CHECK (organization_id = app.ctx_org() AND branch_id = app.ctx_branch()
              AND (SELECT app.actor_is_staff(true))
              AND (NOT active OR app.ctx_role() = 'operator'));

DROP POLICY IF EXISTS customers_insert ON app.customers;
CREATE POLICY customers_insert ON app.customers FOR INSERT TO app_api
  WITH CHECK (organization_id = app.ctx_org() AND (SELECT app.actor_is_staff(true)));

DROP POLICY IF EXISTS phone_registry_insert ON app.phone_registry;
CREATE POLICY phone_registry_insert ON app.phone_registry FOR INSERT TO app_api
  WITH CHECK (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND (SELECT app.actor_is_staff(true)));

-- Only consultants and managers enter packages (D101) and assign or reassign trainers (D124).
DROP POLICY IF EXISTS workout_packages_insert ON app.workout_packages;
CREATE POLICY workout_packages_insert ON app.workout_packages FOR INSERT TO app_api
  WITH CHECK (organization_id = app.ctx_org() AND branch_id = app.ctx_branch()
              AND (SELECT app.actor_is_staff(true)) AND app.ctx_role() IN ('consultant', 'manager'));

DROP POLICY IF EXISTS trainer_assignments_insert ON app.trainer_assignments;
CREATE POLICY trainer_assignments_insert ON app.trainer_assignments FOR INSERT TO app_api
  WITH CHECK (organization_id = app.ctx_org() AND branch_id = app.ctx_branch()
              AND (SELECT app.actor_is_staff(true)) AND app.ctx_role() IN ('consultant', 'manager'));

DROP POLICY IF EXISTS trainer_assignments_update ON app.trainer_assignments;
CREATE POLICY trainer_assignments_update ON app.trainer_assignments FOR UPDATE TO app_api
  USING (organization_id = app.ctx_org() AND branch_id = app.ctx_branch()
         AND (SELECT app.actor_is_staff(true)) AND app.ctx_role() IN ('consultant', 'manager'))
  WITH CHECK (organization_id = app.ctx_org() AND branch_id = app.ctx_branch()
              AND (SELECT app.actor_is_staff(true)) AND app.ctx_role() IN ('consultant', 'manager'));

-- As in 20261019002400, with the `opening` branch narrowed to consultant and manager.
DROP POLICY IF EXISTS credit_ledger_insert ON app.credit_ledger;
CREATE POLICY credit_ledger_insert ON app.credit_ledger FOR INSERT TO app_api
  WITH CHECK (
    organization_id = app.ctx_org() AND branch_id = app.ctx_branch()
    AND (
      ((SELECT app.actor_has_role('manager', true)))
      OR (entry_kind = 'opening' AND (SELECT app.actor_is_staff(true)) AND app.ctx_role() = 'consultant')
      OR (entry_kind IN ('consume', 'return')
          AND appointment_id IS NOT NULL
          AND (SELECT app.actor_may_write_appointment(appointment_id))
          AND (app.ctx_role() <> 'member' OR (entry_kind = 'consume' AND member_id = (SELECT app.actor_member_id())))
          -- a trainer consumes for a current trainee, but takes a credit back only as the session's provider
          -- (the same rule as the trainer USING of appointments_update)
          AND (app.ctx_role() <> 'trainer'
               OR ((SELECT app.actor_trains_member(member_id))
                   AND (entry_kind = 'consume'
                        OR EXISTS (SELECT 1 FROM app.appointments a
                                   WHERE a.id = credit_ledger.appointment_id
                                     AND a.provider_staff_id = (SELECT app.actor_staff_id()))))))
      -- cancelling an override-funded session reverses the override (D142); the session's provider trainer may do it
      -- for a current trainee exactly as they may take a package credit back. Every other override_* entry stays
      -- manager only.
      OR (entry_kind = 'override_return'
          AND appointment_id IS NOT NULL
          AND app.ctx_role() = 'trainer'
          AND (SELECT app.actor_may_write_appointment(appointment_id))
          AND (SELECT app.actor_trains_member(member_id))
          AND EXISTS (SELECT 1 FROM app.appointments a
                      WHERE a.id = credit_ledger.appointment_id
                        AND a.provider_staff_id = (SELECT app.actor_staff_id())))
    ));

-- As in 20261019002400, plus one branch: a consultant or manager records a trainer reassignment event.
DROP POLICY IF EXISTS outbox_events_insert ON app.outbox_events;
CREATE POLICY outbox_events_insert ON app.outbox_events FOR INSERT TO app_api
  WITH CHECK (
    organization_id = app.ctx_org() AND branch_id = app.ctx_branch()
    AND (
      session_user = 'app_operator'
      OR (aggregate_kind = 'appointment'
          AND state = 'pending' AND attempts = 0
          AND lease_owner IS NULL AND lease_until IS NULL AND processed_at IS NULL AND last_error_code IS NULL
          AND event_kind IN ('appointment.created', 'appointment.moved', 'appointment.cancelled',
                             'appointment.duration_changed')
          AND (app.ctx_role() <> 'member' OR event_kind = 'appointment.created')
          AND (SELECT app.actor_may_write_appointment(aggregate_id)))
      OR (aggregate_kind = 'member' AND event_kind = 'member.trainer_reassigned'
          AND state = 'pending' AND attempts = 0
          AND lease_owner IS NULL AND lease_until IS NULL AND processed_at IS NULL AND last_error_code IS NULL
          AND app.ctx_role() IN ('consultant', 'manager')
          AND (SELECT app.actor_is_staff(true)))
    ));

-- A consultant assigns trainers too (D124). The assigned-trainer check of 20261019001000 locks the provider profile
-- FOR SHARE, which row level security answers with the manager-only update policy, so as the caller's role it
-- would report PROVIDER_UNAVAILABLE for a consultant. Same check, run as the function owner. The trigger fires
-- BEFORE the insert policy, so it still runs for every role; the policy then refuses the roles that may not assign.
CREATE OR REPLACE FUNCTION app.check_assignment_trainer() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  PERFORM 1 FROM app.provider_profiles pp
    WHERE pp.organization_id = NEW.organization_id AND pp.branch_id = NEW.branch_id
      AND pp.staff_id = NEW.trainer_staff_id AND pp.provider_kind = 'trainer'
    FOR SHARE OF pp;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'PROVIDER_UNAVAILABLE';
  END IF;
  RETURN NEW;
END
$$;

-- Guards -----------------------------------------------------------------------------------------------

-- Only a manager changes whether a member is active, when the membership expires and the admission state.
CREATE FUNCTION app.guard_member_admin_update() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF current_user = 'app_api' AND session_user <> 'app_operator'
     AND app.ctx_role() IS DISTINCT FROM 'manager'
     AND (NEW.active IS DISTINCT FROM OLD.active
          OR NEW.membership_expires_on IS DISTINCT FROM OLD.membership_expires_on
          OR NEW.admission_state IS DISTINCT FROM OLD.admission_state) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'FORBIDDEN';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER member_records_admin_guard BEFORE UPDATE ON app.member_records
  FOR EACH ROW EXECUTE FUNCTION app.guard_member_admin_update();

-- A package's expiry changes only by a manager (D115, D222); count, price, source, purchase time and member never
-- change through the API. A manager's move to an earlier date stays with workout_packages_expiry_guard
-- (EXPIRY_NOT_EXTENDED); the trigger name sorts ahead of it, so any other role sees FORBIDDEN first.
CREATE FUNCTION app.guard_package_admin_update() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF current_user = 'app_api' AND session_user <> 'app_operator' THEN
    IF NEW.count IS DISTINCT FROM OLD.count
       OR NEW.price_per_workout_minor IS DISTINCT FROM OLD.price_per_workout_minor
       OR NEW.source IS DISTINCT FROM OLD.source
       OR NEW.purchased_at IS DISTINCT FROM OLD.purchased_at
       OR NEW.member_id IS DISTINCT FROM OLD.member_id THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'FORBIDDEN';
    END IF;
    IF NEW.expires_on IS DISTINCT FROM OLD.expires_on
       AND app.ctx_role() IS DISTINCT FROM 'manager' THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'FORBIDDEN';
    END IF;
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER workout_packages_admin_guard BEFORE UPDATE ON app.workout_packages
  FOR EACH ROW EXECUTE FUNCTION app.guard_package_admin_update();

REVOKE ALL ON FUNCTION app.guard_member_admin_update() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.guard_member_admin_update() TO app_api;
REVOKE ALL ON FUNCTION app.guard_package_admin_update() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.guard_package_admin_update() TO app_api;
