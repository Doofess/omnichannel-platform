-- Issue #164: one lock order for staff administration.
--
-- A staff-administration write touches the staff row and, through a trigger, either the account row
-- (app.account_form_follow, on a gender change) or the per-phone advisory lock (app.guard_phone_one_kind, on a revive).
-- app.set_my_details locks the account row and then the staff rows, and every phone attach takes the phone lock and then
-- the staff rows, so an API function that locked the staff row first met both the other way round (a deadlock, 40P01).
--
-- app.lock_staff_in_order takes the documented order for the API: the phone advisory lock, the account row, the staff
-- row. The API calls it before it locks and reads the staff row (changeStaffRoles, deactivateStaff, updateStaffDetails).

-- 1. The function. The phone and the account are read without a lock to know what to lock; after the staff row is locked
-- they are read again, and a person whose phone or account moved meanwhile makes the call raise 40001. The three
-- routes run their transaction again on it (retryTransientDb, apps/api/src/ops/idempotency.ts); past the retries it is the
-- retryable 503.
CREATE FUNCTION app.lock_staff_in_order(p_staff_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_phone   text;
  v_account uuid;
  v_phone2  text;
  v_account2 uuid;
  v_found   boolean;
BEGIN
  IF NOT app.actor_session_ok() OR NOT COALESCE(app.actor_can('staff.admin'), false) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'STAFF_GRANT_REQUIRED';
  END IF;

  SELECT s.phone_e164, s.account_id INTO v_phone, v_account
    FROM app.staff_members s
   WHERE s.organization_id = app.ctx_org() AND s.id = p_staff_id;
  IF NOT FOUND THEN
    RETURN; -- the API answers NOT_FOUND when it locks the row
  END IF;

  IF v_phone IS NOT NULL THEN
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('phone:' || v_phone, 0));
  END IF;
  IF v_account IS NOT NULL THEN
    PERFORM 1 FROM app.app_accounts a WHERE a.id = v_account FOR UPDATE;
  END IF;

  SELECT s.phone_e164, s.account_id, true INTO v_phone2, v_account2, v_found
    FROM app.staff_members s
   WHERE s.organization_id = app.ctx_org() AND s.id = p_staff_id
     FOR UPDATE;
  IF v_found IS NOT TRUE OR v_phone2 IS DISTINCT FROM v_phone OR v_account2 IS DISTINCT FROM v_account THEN
    RAISE EXCEPTION USING ERRCODE = '40001', MESSAGE = 'STAFF_LOCK_RETRY';
  END IF;
END
$$;

COMMENT ON FUNCTION app.lock_staff_in_order(uuid) IS
  'Issue #164: locks a staff member in the documented order (phone advisory lock, account row, staff row). 40001 when the phone or the account changed between the unlocked read and the locks.';
REVOKE ALL ON FUNCTION app.lock_staff_in_order(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.lock_staff_in_order(uuid) TO app_api;

-- 2. The data check of 20261120000100_phone_one_kind.sql counted pairs without a lock on the two tables, so a record
-- written while it ran could be missed. It runs again here under SHARE ROW EXCLUSIVE (it blocks writers, not readers), so
-- the count and the guards of that migration are consistent from this point on. Same message: a count and no phone.
DO $$
DECLARE
  v_pairs bigint;
BEGIN
  LOCK TABLE app.member_records, app.staff_members IN SHARE ROW EXCLUSIVE MODE;
  SELECT pg_catalog.count(*) INTO v_pairs
    FROM app.member_records m
    JOIN app.staff_members s ON s.organization_id = m.organization_id AND s.phone_e164 = m.phone_e164
   WHERE m.admission_state <> 'revoked' AND s.state <> 'disabled';
  IF v_pairs > 0 THEN
    RAISE EXCEPTION 'PHONE_KIND_CONFLICT_IN_DATA: % pairs', v_pairs;
  END IF;
END
$$;
