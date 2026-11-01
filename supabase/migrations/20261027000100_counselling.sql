-- Counselling packages fund consultant meetings (plan 21, Task 2; D240; rulings 2-5 of the plan).
-- * workout_packages.kind gains 'counselling' (never part of a couple purchase);
-- * a consultant meeting is funded by exactly one counselling debit (package consume or manager override); meetings
--   booked before this migration are flagged appointments.unfunded_legacy and keep needing none (ruling 2);
-- * receptionists enter and read counselling packages and their ledger rows, and nothing of the other kinds;
-- * consultants may insert consultant meetings.
-- Policies, functions and triggers redefined here start from their latest text (named in each comment).

-- Package kind -------------------------------------------------------------------------------------------------------

ALTER TABLE app.workout_packages DROP CONSTRAINT workout_packages_kind_check;
ALTER TABLE app.workout_packages ADD CONSTRAINT workout_packages_kind_check
  CHECK (kind IN ('personal', 'couples', 'counselling'));
-- Only couples packages belong to a couple purchase; counselling and personal ones never do.
ALTER TABLE app.workout_packages DROP CONSTRAINT workout_packages_couple_purchase_check;
ALTER TABLE app.workout_packages ADD CONSTRAINT workout_packages_couple_purchase_check
  CHECK ((kind = 'couples') = (couple_purchase_id IS NOT NULL));

-- Legacy meetings ------------------------------------------------------------------------------------------------------

ALTER TABLE app.appointments ADD COLUMN unfunded_legacy boolean NOT NULL DEFAULT false;

-- Every consultant meeting that exists now was booked without funding. The backfill is not an edit of the meeting, so
-- its version and timestamp stay as they are.
ALTER TABLE app.appointments DISABLE TRIGGER appointments_touch_version;
UPDATE app.appointments SET unfunded_legacy = true WHERE kind = 'consultant_meeting';
ALTER TABLE app.appointments ENABLE TRIGGER appointments_touch_version;

-- Only the migration, the owner or the operator's tooling mint a legacy row: an API role inserts false. The flag never
-- changes after the insert, for anyone.
CREATE FUNCTION app.guard_unfunded_legacy() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.unfunded_legacy AND current_user = 'app_api' THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'FORBIDDEN';
    END IF;
  ELSIF NEW.unfunded_legacy IS DISTINCT FROM OLD.unfunded_legacy THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'FORBIDDEN';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER appointments_unfunded_legacy_guard BEFORE INSERT OR UPDATE OF unfunded_legacy ON app.appointments
  FOR EACH ROW EXECUTE FUNCTION app.guard_unfunded_legacy();
REVOKE ALL ON FUNCTION app.guard_unfunded_legacy() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.guard_unfunded_legacy() TO app_api;

-- As in 20261025000100, with the return choice required on every funded kind: a consultant meeting that is not legacy
-- carries one too, and a legacy one never does.
ALTER TABLE app.appointments DROP CONSTRAINT appointments_cancel_fields_check;
ALTER TABLE app.appointments ADD CONSTRAINT appointments_cancel_fields_check CHECK (
  (status = 'confirmed' AND cancelled_at IS NULL AND cancel_reason IS NULL AND cancel_return_credit IS NULL)
  OR (status = 'cancelled' AND cancelled_at IS NOT NULL
      AND cancel_reason IS NOT NULL AND btrim(cancel_reason) <> ''
      AND ((kind IN ('trainer_session', 'couples_session') AND cancel_return_credit IS NOT NULL)
           OR (kind = 'consultant_meeting'
               AND ((unfunded_legacy AND cancel_return_credit IS NULL)
                    OR (NOT unfunded_legacy AND cancel_return_credit IS NOT NULL))))));

-- Guards ---------------------------------------------------------------------------------------------------------------------

-- As in 20261025000100: a trainer session has exactly one debit, for its member; a couples session one for each
-- partner; a consultant meeting one for its member, or none when it is legacy. Every package debit comes from a
-- package of the appointment's kind (personal, couples, counselling).
CREATE OR REPLACE FUNCTION app.check_appointment_funding() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_total bigint;
  v_member bigint;
  v_partner bigint;
  v_wrong bigint;
BEGIN
  SELECT pg_catalog.count(*),
         pg_catalog.count(*) FILTER (WHERE l.member_id = NEW.member_id),
         pg_catalog.count(*) FILTER (WHERE l.member_id = NEW.partner_member_id)
    INTO v_total, v_member, v_partner
    FROM app.credit_ledger l
   WHERE l.appointment_id = NEW.id AND l.entry_kind IN ('consume', 'override_consume');
  IF (NEW.kind = 'trainer_session' AND (v_total <> 1 OR v_member <> 1))
     OR (NEW.kind = 'couples_session' AND (v_total <> 2 OR v_member <> 1 OR v_partner <> 1))
     OR (NEW.kind = 'consultant_meeting'
         AND ((NEW.unfunded_legacy AND v_total <> 0)
              OR (NOT NEW.unfunded_legacy AND (v_total <> 1 OR v_member <> 1)))) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'FUNDING_MISMATCH';
  END IF;
  SELECT pg_catalog.count(*) INTO v_wrong
    FROM app.credit_ledger l
    JOIN app.workout_packages p ON p.id = l.package_id
   WHERE l.appointment_id = NEW.id AND l.entry_kind = 'consume'
     AND p.kind <> (CASE NEW.kind
                      WHEN 'couples_session' THEN 'couples'
                      WHEN 'consultant_meeting' THEN 'counselling'
                      ELSE 'personal' END);
  IF v_wrong > 0 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'FUNDING_MISMATCH';
  END IF;
  RETURN NULL;
END
$$;

-- As in 20261019001200: a ledger entry on a legacy consultant meeting is refused (a funded one takes entries now).
-- The shared row lock stays, for the same reason.
CREATE OR REPLACE FUNCTION app.check_ledger_appointment_kind() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_kind text;
  v_legacy boolean;
BEGIN
  SELECT a.kind, a.unfunded_legacy INTO v_kind, v_legacy FROM app.appointments a
   WHERE a.organization_id = NEW.organization_id AND a.branch_id = NEW.branch_id
     AND a.id = NEW.appointment_id
   FOR SHARE OF a;
  IF v_kind = 'consultant_meeting' AND v_legacy THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'FUNDING_MISMATCH';
  END IF;
  RETURN NEW;
END
$$;

-- Read helpers ---------------------------------------------------------------------------------------------------------------

-- Whether a package of the context branch is a counselling package, and whether a ledger entry belongs to counselling:
-- by its package, or (an override entry has none) by its appointment. Read with the definer's rights, so the policies
-- below do not depend on what the policy's own table lets the actor see.
CREATE FUNCTION app.package_is_counselling(p_package uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE(
    (SELECT p.kind = 'counselling' FROM app.workout_packages p
      WHERE p.id = p_package AND p.organization_id = app.ctx_org() AND p.branch_id = app.ctx_branch()),
    false)
$$;

CREATE FUNCTION app.ledger_is_counselling(p_package uuid, p_appointment uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT CASE
    WHEN p_package IS NOT NULL THEN app.package_is_counselling(p_package)
    ELSE COALESCE(
      (SELECT a.kind = 'consultant_meeting' FROM app.appointments a
        WHERE a.id = p_appointment AND a.organization_id = app.ctx_org() AND a.branch_id = app.ctx_branch()),
      false)
  END
$$;
REVOKE ALL ON FUNCTION app.package_is_counselling(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.package_is_counselling(uuid) TO app_api;
REVOKE ALL ON FUNCTION app.ledger_is_counselling(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.ledger_is_counselling(uuid, uuid) TO app_api;

-- Row level security: packages and ledger -------------------------------------------------------------------------------------

-- As in 20261019001400, with a receptionist reading counselling packages only (D103 keeps them out of the others).
DROP POLICY IF EXISTS workout_packages_select ON app.workout_packages;
CREATE POLICY workout_packages_select ON app.workout_packages FOR SELECT TO app_api
  USING (organization_id = app.ctx_org() AND branch_id = app.ctx_branch()
         AND (((SELECT app.staff_sees_member(member_id)) AND (app.ctx_role() <> 'receptionist' OR kind = 'counselling'))
              OR member_id = (SELECT app.actor_member_id())));

-- As in 20261024000500: consultants and managers enter packages; a receptionist enters counselling ones.
DROP POLICY IF EXISTS workout_packages_insert ON app.workout_packages;
CREATE POLICY workout_packages_insert ON app.workout_packages FOR INSERT TO app_api
  WITH CHECK (organization_id = app.ctx_org() AND branch_id = app.ctx_branch()
              AND (SELECT app.actor_is_staff(true))
              AND (app.ctx_role() IN ('consultant', 'manager')
                   OR (app.ctx_role() = 'receptionist' AND kind = 'counselling')));

-- As in 20261019002400, plus a receptionist on counselling packages (the guard below bounds what it may change).
DROP POLICY IF EXISTS workout_packages_update ON app.workout_packages;
CREATE POLICY workout_packages_update ON app.workout_packages FOR UPDATE TO app_api
  USING (
    organization_id = app.ctx_org() AND branch_id = app.ctx_branch()
    AND (
      ((SELECT app.actor_is_staff(true)) AND app.ctx_role() IN ('manager', 'consultant'))
      OR ((SELECT app.actor_is_staff(true)) AND app.ctx_role() = 'receptionist' AND kind = 'counselling')
      OR (app.ctx_role() = 'member' AND member_id = (SELECT app.actor_member_id()))
      OR ((SELECT app.actor_has_role('trainer', true)) AND (SELECT app.actor_trains_member(member_id)))
    ))
  WITH CHECK (
    organization_id = app.ctx_org() AND branch_id = app.ctx_branch()
    AND (
      ((SELECT app.actor_is_staff(true)) AND app.ctx_role() IN ('manager', 'consultant'))
      OR ((SELECT app.actor_is_staff(true)) AND app.ctx_role() = 'receptionist' AND kind = 'counselling')
      OR (app.ctx_role() = 'member' AND member_id = (SELECT app.actor_member_id()))
      OR ((SELECT app.actor_has_role('trainer', true)) AND (SELECT app.actor_trains_member(member_id)))
    ));

-- As in 20261019002400, with a receptionist bounded like a trainer: `used` by exactly 1 either way, nothing else.
CREATE OR REPLACE FUNCTION app.guard_package_booking_update() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_free_columns text[] := ARRAY['used', 'version', 'updated_at'];
BEGIN
  IF app.ctx_role() IN ('trainer', 'member', 'receptionist') THEN
    IF (pg_catalog.to_jsonb(NEW) - v_free_columns) IS DISTINCT FROM (pg_catalog.to_jsonb(OLD) - v_free_columns) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'FORBIDDEN';
    END IF;
    IF app.ctx_role() IN ('trainer', 'receptionist') AND pg_catalog.abs(NEW.used - OLD.used) <> 1 THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'FORBIDDEN';
    END IF;
    IF app.ctx_role() = 'member' AND NEW.used - OLD.used <> 1 THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'FORBIDDEN';
    END IF;
  END IF;
  RETURN NEW;
END
$$;

-- As in 20261019001400, with a receptionist reading counselling entries only.
DROP POLICY IF EXISTS credit_ledger_select ON app.credit_ledger;
CREATE POLICY credit_ledger_select ON app.credit_ledger FOR SELECT TO app_api
  USING (organization_id = app.ctx_org() AND branch_id = app.ctx_branch()
         AND (((SELECT app.staff_sees_member(member_id))
               AND (app.ctx_role() <> 'receptionist' OR (SELECT app.ledger_is_counselling(package_id, appointment_id))))
              OR member_id = (SELECT app.actor_member_id())));

-- As in 20261024000500, plus one branch: a receptionist writes the opening entry of a counselling package.
DROP POLICY IF EXISTS credit_ledger_insert ON app.credit_ledger;
CREATE POLICY credit_ledger_insert ON app.credit_ledger FOR INSERT TO app_api
  WITH CHECK (
    organization_id = app.ctx_org() AND branch_id = app.ctx_branch()
    AND (
      ((SELECT app.actor_has_role('manager', true)))
      OR (entry_kind = 'opening' AND (SELECT app.actor_is_staff(true)) AND app.ctx_role() = 'consultant')
      OR (entry_kind = 'opening' AND (SELECT app.actor_is_staff(true)) AND app.ctx_role() = 'receptionist'
          AND (SELECT app.package_is_counselling(package_id)))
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

-- Row level security: appointments ---------------------------------------------------------------------------------------

-- As in 20261025000100, plus the consultant who booked a consultant meeting for another consultant: it writes that
-- meeting's ledger and outbox rows too (ruling 3: any consultant of the branch may be the provider).
CREATE OR REPLACE FUNCTION app.actor_may_write_appointment(p_appointment uuid) RETURNS boolean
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
            (a.member_id = app.actor_member_id() OR a.partner_member_id = app.actor_member_id())
            AND a.kind IN ('trainer_session', 'couples_session')
            AND a.created_by_role = 'member'
            AND a.created_by_staff_id IS NULL
            AND a.created_by_account_id = app.ctx_account()
          WHEN 'trainer' THEN
            app.actor_has_role('trainer', true) AND a.provider_staff_id = app.actor_staff_id()
            AND (app.actor_trains_member(a.member_id)
                 OR (a.partner_member_id IS NOT NULL AND app.actor_trains_member(a.partner_member_id)))
          WHEN 'consultant' THEN
            app.actor_has_role('consultant', true)
            AND ((a.kind = 'consultant_meeting'
                  AND (a.provider_staff_id = app.actor_staff_id() OR a.created_by_staff_id = app.actor_staff_id()))
                 OR (a.kind IN ('trainer_session', 'couples_session')
                     AND a.created_by_staff_id = app.actor_staff_id()))
          WHEN 'receptionist' THEN
            app.actor_has_role('receptionist', true) AND a.kind = 'consultant_meeting'
          WHEN 'manager' THEN
            app.actor_has_role('manager', true)
          ELSE false
        END
    ),
    false)
$$;

-- As in 20261025000100, with a consultant inserting consultant meetings too.
DROP POLICY IF EXISTS appointments_insert ON app.appointments;
CREATE POLICY appointments_insert ON app.appointments FOR INSERT TO app_api
  WITH CHECK (
    organization_id = app.ctx_org() AND branch_id = app.ctx_branch()
    AND (
      -- a member books its own trainer session, or a couples session it is on, with its live assigned trainer
      (app.ctx_role() = 'member'
       AND (member_id = (SELECT app.actor_member_id()) OR partner_member_id = (SELECT app.actor_member_id()))
       AND kind IN ('trainer_session', 'couples_session')
       AND provider_staff_id = (SELECT app.actor_assigned_trainer())
       AND created_by_role = 'member'
       AND created_by_staff_id IS NULL)
      OR ((SELECT app.actor_is_staff(true))
          AND created_by_role <> 'member'
          AND (
            app.ctx_role() = 'manager'
            -- a hand-off is a move (D136), never an insert: the trainer is the provider
            OR (app.ctx_role() = 'trainer' AND kind IN ('trainer_session', 'couples_session')
                AND provider_staff_id = (SELECT app.actor_staff_id())
                AND (SELECT app.actor_trains_member(member_id))
                AND (partner_member_id IS NULL OR (SELECT app.actor_trains_member(partner_member_id))))
            OR (app.ctx_role() = 'consultant'
                AND kind IN ('trainer_session', 'couples_session', 'consultant_meeting'))
            OR (app.ctx_role() = 'receptionist' AND kind = 'consultant_meeting')
          ))
    ));
