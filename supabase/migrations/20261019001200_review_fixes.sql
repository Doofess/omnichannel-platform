-- Review fixes (plan 1 branch review).
-- 1. app_api can delete rows of the five configuration tables the API edits by replacement.
-- 2. The kind and type of an appointment are frozen once it has any credit ledger entry.
-- Every trigger is SECURITY INVOKER with an empty search_path.

-- 1. DELETE on the configuration tables ---------------------------------------------------------------
-- Removing a regular opening window, closing an open special date (delete its windows, then closed = true)
-- and clearing availability windows are all deletes. The FOR ALL policies already scope them to the branch,
-- the branch-hours lock triggers and the period lock guard fire on DELETE as well, and the deferred
-- special-hours consistency check still runs at commit. Appointments and the append-only tables stay
-- without DELETE.

GRANT DELETE ON app.branch_opening_hours, app.branch_special_hours, app.branch_special_hour_windows,
  app.availability_override_windows, app.availability_template_windows TO app_api;

-- 2. A funded appointment keeps its kind and type -----------------------------------------------------
-- The ledger entry check (credit_ledger_funding_kind) and the deferred funding check only look at the kind
-- the appointment has when they run. Changing kind or appointment_type_id after an entry exists would leave
-- the ledger describing a different kind of appointment (a consume against a meeting, or a session with no
-- debit), so the change is rejected once any credit_ledger row references the appointment.

CREATE FUNCTION app.guard_funded_appointment_kind() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM app.credit_ledger l
     WHERE l.organization_id = OLD.organization_id AND l.branch_id = OLD.branch_id
       AND l.appointment_id = OLD.id) THEN
    PERFORM app.raise_rule('FUNDING_MISMATCH');
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER appointments_funded_kind_guard BEFORE UPDATE OF kind, appointment_type_id ON app.appointments
  FOR EACH ROW WHEN ((OLD.kind, OLD.appointment_type_id) IS DISTINCT FROM (NEW.kind, NEW.appointment_type_id))
  EXECUTE FUNCTION app.guard_funded_appointment_kind();

-- The ledger side takes a shared row lock on the appointment, so an entry insert and a concurrent kind change
-- serialize: whichever runs second sees the other's committed state. The lock is taken whatever the kind is
-- (a filter on kind in the locked SELECT would leave a trainer_session row unlocked, and that is exactly the
-- row a concurrent change to consultant_meeting needs to be held back on).
CREATE OR REPLACE FUNCTION app.check_ledger_appointment_kind() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_kind text;
BEGIN
  SELECT a.kind INTO v_kind FROM app.appointments a
   WHERE a.organization_id = NEW.organization_id AND a.branch_id = NEW.branch_id
     AND a.id = NEW.appointment_id
   FOR SHARE OF a;
  IF v_kind = 'consultant_meeting' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'FUNDING_MISMATCH';
  END IF;
  RETURN NEW;
END
$$;

-- New functions: PUBLIC loses the default EXECUTE, app_api gets it (as in hardening2 and hardening3).
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA app FROM PUBLIC;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA app TO app_api;
