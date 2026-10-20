-- Booking write permissions (plan 3, Task 1): the rows a member self-booking, a trainer, a consultant and a
-- receptionist may write, and the guard triggers that pin what each role may change.
-- Decisions: D098-D142, D147-D154, D157, D166-D171; D103 (a receptionist has no package or trainer-session
-- handling); D133 and D171 (a retained read confers no edit power); D136 (trainer hand-off is a move).
-- Policies are dropped and recreated; every predicate this migration does not name is carried over unchanged.
-- No CHECK constraint changes: appointments.created_by_role, credit_ledger.actor_role and
-- appointment_events.actor_role already accept 'member', and every *_staff_id column is nullable.

-- Helpers -------------------------------------------------------------------------------------

-- The member actor's live assigned trainer (assignment row live now), or NULL for anyone else.
CREATE FUNCTION app.actor_assigned_trainer() RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT ta.trainer_staff_id
  FROM app.trainer_assignments ta
  WHERE app.ctx_role() = 'member'
    AND app.actor_session_ok()
    AND ta.organization_id = app.ctx_org()
    AND ta.branch_id = app.ctx_branch()
    AND ta.member_id = app.actor_member_id()
    AND ta.valid_from <= pg_catalog.now()
    AND (ta.valid_until IS NULL OR ta.valid_until > pg_catalog.now())
  ORDER BY ta.valid_from DESC
  LIMIT 1
$$;

-- Whether this staff member holds an enabled trainer profile in the context branch (a valid D136 hand-off target).
CREATE FUNCTION app.is_enabled_trainer_provider(p_staff uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM app.provider_profiles pp
    WHERE pp.organization_id = app.ctx_org()
      AND pp.branch_id = app.ctx_branch()
      AND pp.staff_id = p_staff
      AND pp.provider_kind = 'trainer'
      AND pp.enabled
  )
$$;

-- Whether the actor may write rows that belong to this appointment (its events, outbox rows and ledger rows):
-- exactly the appointments it may insert or update under the appointment policies, read from the stored row.
--   member        a trainer session it booked itself (created by its own account, no staff creator)
--   trainer       any appointment of a CURRENT trainee (a hand-off leaves the row with another provider)
--   consultant    its own consultant meetings, and the trainer sessions it booked
--   receptionist  consultant meetings
--   manager       every appointment of the branch
CREATE FUNCTION app.actor_may_write_appointment(p_appointment uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE(
    EXISTS (
      SELECT 1 FROM app.appointments a
      WHERE a.id = p_appointment
        AND a.organization_id = app.ctx_org()
        AND a.branch_id = app.ctx_branch()
        AND CASE app.ctx_role()
          WHEN 'member' THEN
            a.member_id = app.actor_member_id()
            AND a.kind = 'trainer_session'
            AND a.created_by_role = 'member'
            AND a.created_by_staff_id IS NULL
            AND a.created_by_account_id = app.ctx_account()
          WHEN 'trainer' THEN
            app.actor_has_role('trainer', true) AND app.actor_trains_member(a.member_id)
          WHEN 'consultant' THEN
            app.actor_has_role('consultant', true)
            AND ((a.kind = 'consultant_meeting' AND a.provider_staff_id = app.actor_staff_id())
                 OR (a.kind = 'trainer_session' AND a.created_by_staff_id = app.actor_staff_id()))
          WHEN 'receptionist' THEN
            app.actor_has_role('receptionist', true) AND a.kind = 'consultant_meeting'
          WHEN 'manager' THEN
            app.actor_has_role('manager', true)
          ELSE false
        END
    ),
    false)
$$;

-- appointments --------------------------------------------------------------------------------

DROP POLICY IF EXISTS appointments_select ON app.appointments;
DROP POLICY IF EXISTS appointments_insert ON app.appointments;
DROP POLICY IF EXISTS appointments_update ON app.appointments;

-- Select: unchanged except that a consultant also reads back the trainer sessions it booked.
CREATE POLICY appointments_select ON app.appointments FOR SELECT TO app_api
  USING (
    organization_id = app.ctx_org() AND branch_id = app.ctx_branch()
    AND (
      (SELECT app.actor_has_role('manager'))
      OR ((SELECT app.actor_has_role('trainer'))
          AND (provider_staff_id = (SELECT app.actor_staff_id())
               OR (SELECT app.actor_trains_member(member_id))))
      OR ((SELECT app.actor_has_role('consultant'))
          AND ((kind = 'consultant_meeting' AND provider_staff_id = (SELECT app.actor_staff_id()))
               OR created_by_staff_id = (SELECT app.actor_staff_id())))
      OR ((SELECT app.actor_has_role('receptionist'))
          AND kind = 'consultant_meeting')
      OR member_id = (SELECT app.actor_member_id())
    ));

CREATE POLICY appointments_insert ON app.appointments FOR INSERT TO app_api
  WITH CHECK (
    organization_id = app.ctx_org() AND branch_id = app.ctx_branch()
    AND (
      -- a member books its own trainer session with its live assigned trainer
      (app.ctx_role() = 'member'
       AND member_id = (SELECT app.actor_member_id())
       AND kind = 'trainer_session'
       AND provider_staff_id = (SELECT app.actor_assigned_trainer())
       AND created_by_role = 'member'
       AND created_by_staff_id IS NULL)
      OR ((SELECT app.actor_is_staff(true))
          AND created_by_role <> 'member'
          AND (
            app.ctx_role() = 'manager'
            -- a hand-off is a move (D136), never an insert: the trainer is the provider
            OR (app.ctx_role() = 'trainer' AND kind = 'trainer_session'
                AND provider_staff_id = (SELECT app.actor_staff_id())
                AND (SELECT app.actor_trains_member(member_id)))
            OR (app.ctx_role() = 'consultant' AND kind = 'trainer_session')
            OR (app.ctx_role() = 'receptionist' AND kind = 'consultant_meeting')
          ))
    ));

-- Update: members never. WITH CHECK differs from USING only for a trainer, who may hand a session to another
-- enabled trainer of the branch; a retained read (D133, D171) never confers edit power, so a trainer needs the
-- CURRENT assignment on both sides. member_id, kind, branch and creator columns are pinned by the trigger below.
CREATE POLICY appointments_update ON app.appointments FOR UPDATE TO app_api
  USING (
    organization_id = app.ctx_org() AND branch_id = app.ctx_branch()
    AND (
      (SELECT app.actor_has_role('manager', true))
      OR ((SELECT app.actor_has_role('trainer', true))
          AND provider_staff_id = (SELECT app.actor_staff_id())
          AND (SELECT app.actor_trains_member(member_id)))
      OR ((SELECT app.actor_has_role('consultant', true))
          AND kind = 'consultant_meeting'
          AND provider_staff_id = (SELECT app.actor_staff_id()))
      OR ((SELECT app.actor_has_role('receptionist', true))
          AND kind = 'consultant_meeting')
    ))
  WITH CHECK (
    organization_id = app.ctx_org() AND branch_id = app.ctx_branch()
    AND (
      (SELECT app.actor_has_role('manager', true))
      OR ((SELECT app.actor_has_role('trainer', true))
          AND kind = 'trainer_session'
          AND (SELECT app.actor_trains_member(member_id))
          AND (provider_staff_id = (SELECT app.actor_staff_id())
               OR (SELECT app.is_enabled_trainer_provider(provider_staff_id))))
      OR ((SELECT app.actor_has_role('consultant', true))
          AND kind = 'consultant_meeting'
          AND provider_staff_id = (SELECT app.actor_staff_id()))
      OR ((SELECT app.actor_has_role('receptionist', true))
          AND kind = 'consultant_meeting')
    ));

-- Identity guard: for any API role the row's identity never changes: organization, branch, member, creator
-- columns, and the kind (a manager alone may still change the kind of an unfunded row together with its type,
-- review-fixes.test.ts kind_change_before_any_ledger_entry_is_allowed; funded rows stay pinned by
-- appointments_funded_kind_guard). It is an AFTER trigger on purpose: the WITH CHECK of appointments_update runs
-- before it, so a trainer repointing member_id to a non-trainee is still refused by the policy (42501,
-- actor-rls-fix.test.ts) and the guard catches whatever the policy lets through.
CREATE FUNCTION app.guard_appointment_identity() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF current_user = 'app_api'
     AND (NEW.organization_id IS DISTINCT FROM OLD.organization_id
          OR NEW.branch_id IS DISTINCT FROM OLD.branch_id
          OR NEW.member_id IS DISTINCT FROM OLD.member_id
          OR (NEW.kind IS DISTINCT FROM OLD.kind AND app.ctx_role() IS DISTINCT FROM 'manager')
          OR NEW.created_by_account_id IS DISTINCT FROM OLD.created_by_account_id
          OR NEW.created_by_staff_id IS DISTINCT FROM OLD.created_by_staff_id
          OR NEW.created_by_role IS DISTINCT FROM OLD.created_by_role) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'FORBIDDEN';
  END IF;
  RETURN NULL;
END
$$;
CREATE TRIGGER appointments_identity_guard AFTER UPDATE ON app.appointments
  FOR EACH ROW EXECUTE FUNCTION app.guard_appointment_identity();

-- workout_packages ----------------------------------------------------------------------------

DROP POLICY IF EXISTS workout_packages_update ON app.workout_packages;
-- A member bumps its own package, a trainer moves a current trainee's, manager and consultant keep the full
-- update; a receptionist loses it (D103). The trigger below bounds what a member and a trainer may change.
CREATE POLICY workout_packages_update ON app.workout_packages FOR UPDATE TO app_api
  USING (
    organization_id = app.ctx_org() AND branch_id = app.ctx_branch()
    AND (
      ((SELECT app.actor_is_staff(true)) AND app.ctx_role() IN ('manager', 'consultant'))
      OR (app.ctx_role() = 'member' AND member_id = (SELECT app.actor_member_id()))
      OR ((SELECT app.actor_has_role('trainer', true)) AND (SELECT app.actor_trains_member(member_id)))
    ))
  WITH CHECK (
    organization_id = app.ctx_org() AND branch_id = app.ctx_branch()
    AND (
      ((SELECT app.actor_is_staff(true)) AND app.ctx_role() IN ('manager', 'consultant'))
      OR (app.ctx_role() = 'member' AND member_id = (SELECT app.actor_member_id()))
      OR ((SELECT app.actor_has_role('trainer', true)) AND (SELECT app.actor_trains_member(member_id)))
    ));

-- A trainer changes only `used`, by exactly 1 either way; a member only `used`, by exactly +1 (members never
-- return credit). Everything else on the package stays as it was.
CREATE FUNCTION app.guard_package_booking_update() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_free_columns text[] := ARRAY['used', 'version', 'updated_at'];
BEGIN
  IF app.ctx_role() IN ('trainer', 'member') THEN
    IF (pg_catalog.to_jsonb(NEW) - v_free_columns) IS DISTINCT FROM (pg_catalog.to_jsonb(OLD) - v_free_columns) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'FORBIDDEN';
    END IF;
    IF app.ctx_role() = 'trainer' AND pg_catalog.abs(NEW.used - OLD.used) <> 1 THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'FORBIDDEN';
    END IF;
    IF app.ctx_role() = 'member' AND NEW.used - OLD.used <> 1 THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'FORBIDDEN';
    END IF;
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER workout_packages_booking_guard BEFORE UPDATE ON app.workout_packages
  FOR EACH ROW EXECUTE FUNCTION app.guard_package_booking_update();

-- credit_ledger -------------------------------------------------------------------------------

DROP POLICY IF EXISTS credit_ledger_insert ON app.credit_ledger;
-- Opening balances keep the old staff set (any non-trainer staff with a write grant). Booking entries need an
-- appointment the actor may write: a member only `consume`, a trainer `consume`, `return` or (for an override-funded session) `override_return`, a consultant and a
-- receptionist their own appointments. The manager keeps every entry, override_* entries are manager only.
CREATE POLICY credit_ledger_insert ON app.credit_ledger FOR INSERT TO app_api
  WITH CHECK (
    organization_id = app.ctx_org() AND branch_id = app.ctx_branch()
    AND (
      ((SELECT app.actor_has_role('manager', true)))
      OR (entry_kind = 'opening' AND (SELECT app.actor_is_staff(true)) AND app.ctx_role() <> 'trainer')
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

-- A `return` or `override_return` entry needs a cancellation that gives the credit back: the appointment is cancelled
-- with cancel_return_credit = true (an override-funded cancel records true, D142), checked at commit so the cancel, the package decrement and the entry may come in
-- any order. The reversal check already ties a return to its own appointment's consume and the unique indexes
-- allow one consume per appointment and one reversal per consume; the partial unique index states the
-- one-return-per-appointment rule directly. SECURITY DEFINER so the check does not depend on what the actor can read.
CREATE FUNCTION app.appointment_credit_returned(p_appointment uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM app.appointments a
    WHERE a.id = p_appointment AND a.status = 'cancelled' AND a.cancel_return_credit IS TRUE
  )
$$;

CREATE UNIQUE INDEX credit_ledger_one_return_per_appointment_key
  ON app.credit_ledger (appointment_id) WHERE entry_kind = 'return';
CREATE UNIQUE INDEX credit_ledger_one_override_return_per_appointment_key
  ON app.credit_ledger (appointment_id) WHERE entry_kind = 'override_return';

-- The deferred trigger fires at commit, so it also covers an API transaction that left the app_api role
-- (RESET ROLE) before COMMIT: such a session still logs in as app_api_authenticator. Operator sessions and
-- the owner (migrations, seeding) are not checked.
CREATE FUNCTION app.check_ledger_return_cancelled() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF (current_user = 'app_api' OR session_user = 'app_api_authenticator')
     AND session_user <> 'app_operator'
     AND NOT app.appointment_credit_returned(NEW.appointment_id) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'LEDGER_MISMATCH';
  END IF;
  RETURN NULL;
END
$$;
CREATE CONSTRAINT TRIGGER credit_ledger_return_cancelled AFTER INSERT ON app.credit_ledger
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW.entry_kind IN ('return', 'override_return'))
  EXECUTE FUNCTION app.check_ledger_return_cancelled();

-- Actor attribution ---------------------------------------------------------------------------
-- The actor columns of the audit rows come from the verified context, never from the client. AFTER INSERT on
-- purpose (like the identity guard above): the insert policies run first, so a row a policy refuses still
-- reports 42501 and the pin only catches what the policy admits. API sessions only (current_user = 'app_api'
-- and not an operator session); the owner and the operator are not pinned.

CREATE FUNCTION app.guard_event_actor() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF current_user = 'app_api' AND session_user <> 'app_operator'
     AND (NEW.actor_role IS DISTINCT FROM app.ctx_role()
          OR NEW.actor_user_id IS DISTINCT FROM app.ctx_account()
          OR NEW.actor_staff_id IS DISTINCT FROM app.actor_staff_id()
          OR NEW.actor_operator_id IS NOT NULL) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'FORBIDDEN';
  END IF;
  RETURN NULL;
END
$$;
CREATE TRIGGER appointment_events_actor_guard AFTER INSERT ON app.appointment_events
  FOR EACH ROW EXECUTE FUNCTION app.guard_event_actor();
CREATE TRIGGER credit_ledger_actor_guard AFTER INSERT ON app.credit_ledger
  FOR EACH ROW EXECUTE FUNCTION app.guard_event_actor();

CREATE FUNCTION app.guard_appointment_creator() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF current_user = 'app_api' AND session_user <> 'app_operator'
     AND (NEW.created_by_account_id IS DISTINCT FROM app.ctx_account()
          OR NEW.created_by_role IS DISTINCT FROM app.ctx_role()
          OR NEW.created_by_staff_id IS DISTINCT FROM app.actor_staff_id()) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'FORBIDDEN';
  END IF;
  RETURN NULL;
END
$$;
CREATE TRIGGER appointments_creator_guard AFTER INSERT ON app.appointments
  FOR EACH ROW EXECUTE FUNCTION app.guard_appointment_creator();

-- appointment_events and outbox_events --------------------------------------------------------

DROP POLICY IF EXISTS appointment_events_insert ON app.appointment_events;
CREATE POLICY appointment_events_insert ON app.appointment_events FOR INSERT TO app_api
  WITH CHECK (
    organization_id = app.ctx_org() AND branch_id = app.ctx_branch()
    AND (SELECT app.actor_may_write_appointment(appointment_id))
    AND (app.ctx_role() <> 'member' OR event_kind = 'created'));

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
    ));

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA app FROM PUBLIC;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA app TO app_api;
