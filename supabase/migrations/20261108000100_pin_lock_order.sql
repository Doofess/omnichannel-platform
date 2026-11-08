-- PIN lock order and the lockout audit (plan sign-in minors, Task 5).
--
-- 1. desktop_pin_complete took the device row FOR UPDATE and only later, inside session_register_for, the account row
--    FOR SHARE, while account_revoke_sessions (and account_recover through it) held the account row and then waited for
--    the device. A PIN sign-in racing a revoke or a number change could deadlock. Now desktop_pin_complete takes the
--    account row first, and account_revoke_sessions bumps the epoch (the account row) before it deletes Auth sessions.
-- 2. desktop_pin_attempt wrote the desktop.pin_locked audit rows before the API compared the PIN, so a correct fifth
--    try still recorded a lockout. The attempt no longer writes them; the API calls desktop_pin_locked_audit, in a
--    transaction of its own, only when the PIN is really locked at the end of the request.
--
-- Lock order of every function that locks or writes app_accounts together with desktop_devices, desktop_pins,
-- session_access or auth.sessions (each in its latest definition; "-" means it takes no row lock of that kind):
--   advisory 'phone:' lock -> request rows (desk_verification_requests, recovery_requests, phone_challenges)
--     -> account row -> registry, member, staff rows -> auth.sessions -> session_access -> desktop_devices
--     -> desktop_pins -> device_push_tokens
--   Functions that take a device row and the account row take the account row first.
--
--   sign_in_bind, desk_sign_in_bind, desk approve   phone lock, request rows, account FOR UPDATE, registry/member/staff
--                                                   (no device, PIN or session row)
--   account_recover                                 phone lock, request rows, account FOR UPDATE, registry/member/staff,
--                                                   account UPDATE, desktop_pins DELETE, then account_revoke_sessions
--   account_revoke_sessions (this migration)        account UPDATE (epoch), auth.sessions DELETE, session_access,
--                                                   desktop_devices, device_push_tokens
--   desktop_pin_complete (this migration)           account FOR SHARE, device FOR UPDATE, PIN, then session_register_for
--   session_register_for                            account FOR SHARE, then the session_access insert (a new row)
--   desktop_pin_set                                 account FOR UPDATE, then the PIN
--   desktop_device_issue, desktop_device_issue_for  account FOR UPDATE, then desktop_devices (retire and insert)
--   desktop_pin_attempt                             the PIN row only (the device is a plain read); it waits on nothing
--                                                   once it holds the PIN row
--   desktop_pin_locked_audit (this migration)       plain reads, then an audit insert
--   desktop_pin_unlock                              a plain read of the challenge, then the PIN row
--   desktop_quick_complete                          device FOR UPDATE, then the challenge row; no account lock, and no
--                                                   function takes a challenge row and then a device row
--   desktop_device_revoke                           the device row only
--   session_touch                                   the session_access row only; the account is a plain read
-- A function that never takes the account row cannot invert the order, and every function that takes the account row
-- takes it before any device, PIN, session or Auth row. No function other than these two needed a change.

-- 1. The attempt reserves the try and writes nothing else -------------------------------------------------------------

-- Same as the version in 20261107000500, without the desktop.pin_locked audit rows.
CREATE OR REPLACE FUNCTION app.desktop_pin_attempt(p_device_digest bytea)
RETURNS TABLE (account_id uuid, pin_digest bytea, salt bytea, attempts_left integer)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
#variable_conflict use_column
DECLARE
  v_device  uuid;
  v_account uuid;
  v_pin     record;
  v_count   integer;
BEGIN
  SELECT f.device_id, f.account_id INTO v_device, v_account FROM app.desktop_device_find(p_device_digest) f;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'DESKTOP_DEVICE_UNKNOWN';
  END IF;

  SELECT p.pin_digest, p.salt, p.failed_count, p.locked_at INTO v_pin
    FROM app.desktop_pins p
   WHERE p.account_id = v_account
     FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'PIN_NOT_SET';
  END IF;
  -- Judge the device again now that the lock is held (a revoke or an epoch bump may have run meanwhile).
  PERFORM 1 FROM app.desktop_device_find(p_device_digest) f WHERE f.device_id = v_device;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'DESKTOP_DEVICE_UNKNOWN';
  END IF;
  IF v_pin.locked_at IS NOT NULL OR v_pin.failed_count >= 5 THEN
    RAISE EXCEPTION 'DESKTOP_CODE_REQUIRED';
  END IF;

  UPDATE app.desktop_pins p
     SET failed_count = p.failed_count + 1,
         locked_at = CASE WHEN p.failed_count + 1 >= 5 THEN pg_catalog.now() END
   WHERE p.account_id = v_account
  RETURNING p.failed_count INTO v_count;

  RETURN QUERY SELECT v_account, v_pin.pin_digest, v_pin.salt, 5 - v_count;
END
$$;
REVOKE ALL ON FUNCTION app.desktop_pin_attempt(bytea) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.desktop_pin_attempt(bytea) TO app_api;

-- 2. The lockout audit -----------------------------------------------------------------------------------------------------

-- Called by the API, in a transaction of its own, when the PIN of the device's account is locked at the end of a PIN
-- sign-in: after a wrong fifth try, or after a correct one whose session could not be completed (the lock then stands).
-- When that account's PIN is locked it writes one desktop.pin_locked row per branch of a live grant, as the attempt did;
-- otherwise, and for a device that is not live, it writes nothing. No digest and no salt in the rows.
CREATE FUNCTION app.desktop_pin_locked_audit(p_device_digest bytea) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_account uuid;
BEGIN
  SELECT f.account_id INTO v_account FROM app.desktop_device_find(p_device_digest) f;
  IF NOT FOUND THEN
    RETURN;
  END IF;
  PERFORM 1 FROM app.desktop_pins p WHERE p.account_id = v_account AND p.locked_at IS NOT NULL;
  IF NOT FOUND THEN
    RETURN;
  END IF;

  INSERT INTO app.audit_log
    (organization_id, branch_id, subject_kind, subject_id, action, actor_user_id, actor_role, after_redacted)
  SELECT b.organization_id, b.branch_id, 'account', v_account, 'desktop.pin_locked', NULL, 'system',
         pg_catalog.jsonb_build_object('locked', true)
    FROM (SELECT DISTINCT g.organization_id, g.branch_id
            FROM app.staff_members sm
            JOIN app.staff_role_grants g ON g.organization_id = sm.organization_id AND g.staff_id = sm.id
           WHERE sm.account_id = v_account AND g.revoked_at IS NULL) b;
END
$$;
REVOKE ALL ON FUNCTION app.desktop_pin_locked_audit(bytea) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.desktop_pin_locked_audit(bytea) TO app_api;

-- 3. The account row first in the PIN sign-in --------------------------------------------------------------------------------

-- Same as the version in 20261107000500, with the account row taken FOR SHARE before the device row. The order is
-- account, device, PIN, as the header of that migration says. Everything is judged again once the locks are held.
CREATE OR REPLACE FUNCTION app.desktop_pin_complete(p_device_digest bytea, p_new_device_digest bytea, p_session uuid, p_ttl interval)
RETURNS TABLE (account_id uuid, expires_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
#variable_conflict use_column
DECLARE
  v_device  uuid;
  v_account uuid;
  v_expires timestamptz;
BEGIN
  SELECT f.device_id, f.account_id INTO v_device, v_account FROM app.desktop_device_find(p_device_digest) f;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'DESKTOP_DEVICE_UNKNOWN';
  END IF;
  -- Account row first (a revoke or a number change queues behind us), then the device row; judge the device again with
  -- both locks held.
  PERFORM 1 FROM app.app_accounts a WHERE a.id = v_account FOR SHARE;
  PERFORM 1 FROM app.desktop_devices d WHERE d.id = v_device FOR UPDATE;
  PERFORM 1 FROM app.desktop_device_find(p_device_digest) f WHERE f.device_id = v_device;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'DESKTOP_DEVICE_UNKNOWN';
  END IF;

  UPDATE app.desktop_pins p
     SET failed_count = 0, locked_at = NULL
   WHERE p.account_id = v_account;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'PIN_NOT_SET';
  END IF;

  UPDATE app.desktop_devices d
     SET token_digest = p_new_device_digest, last_used_at = pg_catalog.now(), expires_at = pg_catalog.now() + p_ttl
   WHERE d.id = v_device
  RETURNING d.expires_at INTO v_expires;

  PERFORM app.session_register_for(v_account, p_session, 'pin');
  RETURN QUERY SELECT v_account, v_expires;
END
$$;
REVOKE ALL ON FUNCTION app.desktop_pin_complete(bytea, bytea, uuid, interval) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.desktop_pin_complete(bytea, bytea, uuid, interval) TO app_api;

-- 4. The epoch bump before the Auth sessions ----------------------------------------------------------------------------------

-- Same as the version in 20261107000300 (still SECURITY INVOKER, so app_api cannot run it directly), with the account
-- row updated first and the Auth sessions deleted after it, as the header of that migration says.
CREATE OR REPLACE FUNCTION app.account_revoke_sessions(p_account uuid, p_reason text)
RETURNS TABLE (revoked_sessions integer, revoked_devices integer)
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_sessions integer;
  v_devices  integer;
BEGIN
  UPDATE app.app_accounts SET security_epoch = security_epoch + 1 WHERE id = p_account;

  DELETE FROM auth.sessions WHERE user_id = p_account;

  UPDATE app.session_access SET state = 'revoked' WHERE account_id = p_account AND state = 'valid';
  GET DIAGNOSTICS v_sessions = ROW_COUNT;

  UPDATE app.desktop_devices
     SET revoked_at = pg_catalog.now(), revoked_reason = 'revoked'
   WHERE account_id = p_account AND revoked_at IS NULL;
  GET DIAGNOSTICS v_devices = ROW_COUNT;

  UPDATE app.device_push_tokens
     SET state = 'revoked', revoked_at = pg_catalog.now()
   WHERE account_id = p_account AND state = 'active';

  RETURN QUERY SELECT v_sessions, v_devices;
END
$$;
REVOKE ALL ON FUNCTION app.account_revoke_sessions(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.account_revoke_sessions(uuid, text) TO app_api;
