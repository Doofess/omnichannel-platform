-- Couples workouts, cancelling a couples session (plan 15, Task 6; D142, D148, D205).
-- A cancelled appointment records one cancel_return_credit: the actor's choice whether package-funded workouts come back.
-- Until now every `return` and `override_return` entry needed it to be true, because an override-funded cancel recorded
-- true (D142: an override is always reversed). A couples session can mix the two: A paid from a package and B from a
-- manager override. The actor then chooses "keep A's workout" (cancel_return_credit = false), and B's override must be
-- reversed all the same. So for a couples session an `override_return` entry needs only the cancellation; a `return`
-- entry (a workout going back to a package) still needs cancel_return_credit = true, and nothing changes for any other
-- kind of appointment.

-- Definer so the check does not depend on what the actor can read (as app.appointment_credit_returned).
CREATE FUNCTION app.ledger_return_allowed(p_appointment uuid, p_entry_kind text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM app.appointments a
    WHERE a.id = p_appointment AND a.status = 'cancelled'
      AND (a.cancel_return_credit IS TRUE
           OR (p_entry_kind = 'override_return' AND a.kind = 'couples_session'))
  )
$$;
REVOKE ALL ON FUNCTION app.ledger_return_allowed(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.ledger_return_allowed(uuid, text) TO app_api;

-- As in 20261019002400, asking the function above instead of app.appointment_credit_returned.
CREATE OR REPLACE FUNCTION app.check_ledger_return_cancelled() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF (current_user = 'app_api' OR session_user = 'app_api_authenticator')
     AND session_user <> 'app_operator'
     AND NOT app.ledger_return_allowed(NEW.appointment_id, NEW.entry_kind) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'LEDGER_MISMATCH';
  END IF;
  RETURN NULL;
END
$$;
