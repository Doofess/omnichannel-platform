-- D167: staff step-up works only when the account's verified phone equals the staff phone a manager recorded.
-- staff_members.phone_e164 is nullable until staff administration (a later plan) makes it required on create.
-- Until then the operator records it with `update app.staff_members set phone_e164 = ... where id = ...` run as
-- the owner; app_api cannot write the column (guard below).

ALTER TABLE app.staff_members ADD COLUMN phone_e164 text;
ALTER TABLE app.staff_members
  ADD CONSTRAINT staff_members_phone_e164 CHECK (phone_e164 ~ '^\+[1-9][0-9]{1,14}$');

-- Existing staff (the seeded first manager, D094) record the phone their account already verified.
-- backfill:begin
UPDATE app.staff_members sm
   SET phone_e164 = a.verified_phone_e164
  FROM app.app_accounts a
 WHERE a.id = sm.account_id
   AND sm.phone_e164 IS NULL
   AND a.verified_phone_e164 IS NOT NULL;
-- backfill:end

-- The API role never sets or changes a staff phone, not even a manager (D167): a refused write raises FORBIDDEN.
-- Same pattern as guard_appointment_identity: SECURITY INVOKER, judged on current_user, so the owner (operator
-- SQL, migrations, seeding) and DEFINER functions are not checked. Fires only when the statement names the column.
CREATE FUNCTION app.guard_staff_phone() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF current_user = 'app_api'
     AND (CASE WHEN TG_OP = 'INSERT' THEN NEW.phone_e164 IS NOT NULL
               ELSE NEW.phone_e164 IS DISTINCT FROM OLD.phone_e164 END) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'FORBIDDEN';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER staff_members_phone_guard BEFORE INSERT OR UPDATE OF phone_e164 ON app.staff_members
  FOR EACH ROW EXECUTE FUNCTION app.guard_staff_phone();

-- The caller's recorded staff phone for the organization of a branch: their own active staff member's, NULL when
-- they have none or none is recorded. Read by the step-up issue (before any SMS) and by the completion below.
CREATE FUNCTION app.account_staff_phone(p_branch uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT sm.phone_e164
    FROM app.branches b
    JOIN app.staff_members sm ON sm.organization_id = b.organization_id
   WHERE b.id = p_branch
     AND sm.account_id = app.ctx_account()
     AND sm.state = 'active'
     AND app.actor_session_ok()
$$;

-- As in 20261019002300, plus: the recorded staff phone must still equal the account's verified phone.
CREATE OR REPLACE FUNCTION app.complete_staff_step_up(p_challenge uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_branch uuid;
  v_staff_phone text;
  v_verified text;
BEGIN
  IF NOT app.actor_session_ok() THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'UNAUTHENTICATED';
  END IF;
  SELECT c.branch_id INTO v_branch
    FROM app.sms_challenges c
   WHERE c.id = p_challenge
     AND c.account_id = app.ctx_account()
     AND c.session_id = app.ctx_session()
     AND c.purpose = 'staff_step_up'
     AND c.state = 'verified'
     AND c.updated_at > pg_catalog.now() - interval '5 minutes';
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'CHALLENGE_INVALID';
  END IF;
  IF v_branch IS NULL OR NOT EXISTS (SELECT 1 FROM app.account_staff_grants(v_branch)) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'STAFF_GRANT_REQUIRED';
  END IF;
  v_staff_phone := app.account_staff_phone(v_branch);
  SELECT a.verified_phone_e164 INTO v_verified FROM app.app_accounts a WHERE a.id = app.ctx_account();
  IF v_staff_phone IS NULL OR v_verified IS NULL OR v_staff_phone <> v_verified THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'STAFF_PHONE_MISMATCH';
  END IF;
  UPDATE app.session_access
     SET staff_assurance = 'sms', assured_at = pg_catalog.now()
   WHERE id = app.ctx_session() AND account_id = app.ctx_account();
END
$$;

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA app FROM PUBLIC;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA app TO app_api;
