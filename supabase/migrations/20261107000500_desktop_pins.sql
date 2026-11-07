-- Windows PIN (plan P1, Task 5).
-- One four-digit PIN per person, for the Windows app only. The API computes HMAC-SHA256(pepper, account || salt || pin)
-- and compares it; the database keeps the stored digest, the count of wrong tries and the lock. A try is counted before
-- the API compares (desktop_pin_attempt reserves it), so parallel guesses cannot outrun the limit of five. Setting a PIN
-- needs a session that proved a fresh WhatsApp or desk code in the last ten minutes; a PIN sign-in is not such a session.
-- Lock order: the account row, then the device row, then the PIN row (no function takes them in another order).

-- 1. desktop_pins ----------------------------------------------------------------------------------------------------

CREATE TABLE app.desktop_pins (
  account_id   uuid PRIMARY KEY REFERENCES app.app_accounts (id),
  pin_digest   bytea NOT NULL,
  salt         bytea NOT NULL,
  set_at       timestamptz NOT NULL DEFAULT now(),
  failed_count integer NOT NULL DEFAULT 0,
  locked_at    timestamptz,
  CONSTRAINT desktop_pins_digest_len CHECK (pg_catalog.octet_length(pin_digest) = 32),
  CONSTRAINT desktop_pins_salt_len CHECK (pg_catalog.octet_length(salt) = 16),
  CONSTRAINT desktop_pins_failed_count_check CHECK (failed_count BETWEEN 0 AND 5)
);

ALTER TABLE app.desktop_pins ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.desktop_pins FORCE ROW LEVEL SECURITY;
-- No policy and no table grant: the API reaches the table only through the SECURITY DEFINER functions below.
REVOKE ALL ON app.desktop_pins FROM PUBLIC;
REVOKE ALL ON app.desktop_pins FROM app_api;

-- 2. Setting the PIN -----------------------------------------------------------------------------------------------------

-- The caller's own PIN, replacing any earlier one and clearing a lock. The session must have proved a code in the last
-- ten minutes and the account must hold a staff grant. One desktop.pin_set audit row per branch of a live grant, with
-- no digest and no salt.
CREATE FUNCTION app.desktop_pin_set(p_digest bytea, p_salt bytea) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_account  uuid := app.ctx_account();
  v_session  uuid := app.ctx_session();
  v_assured  timestamptz;
BEGIN
  IF NOT app.actor_session_ok() THEN
    RAISE EXCEPTION 'UNAUTHENTICATED';
  END IF;
  SELECT s.assured_at INTO v_assured
    FROM app.session_access s
   WHERE s.id = v_session AND s.account_id = v_account;
  IF v_assured IS NULL OR v_assured <= pg_catalog.now() - interval '10 minutes' THEN
    RAISE EXCEPTION 'DESKTOP_CODE_REQUIRED';
  END IF;
  IF NOT app.account_has_staff_grant(v_account) THEN
    RAISE EXCEPTION 'STAFF_GRANT_REQUIRED';
  END IF;

  -- Serialise on the account row, then judge the session and the grant again with the lock held.
  PERFORM 1 FROM app.app_accounts a WHERE a.id = v_account FOR UPDATE;
  IF NOT app.actor_session_ok() THEN
    RAISE EXCEPTION 'UNAUTHENTICATED';
  END IF;
  SELECT s.assured_at INTO v_assured
    FROM app.session_access s
   WHERE s.id = v_session AND s.account_id = v_account;
  IF v_assured IS NULL OR v_assured <= pg_catalog.now() - interval '10 minutes' THEN
    RAISE EXCEPTION 'DESKTOP_CODE_REQUIRED';
  END IF;
  IF NOT app.account_has_staff_grant(v_account) THEN
    RAISE EXCEPTION 'STAFF_GRANT_REQUIRED';
  END IF;

  INSERT INTO app.desktop_pins AS p (account_id, pin_digest, salt)
  VALUES (v_account, p_digest, p_salt)
  ON CONFLICT (account_id) DO UPDATE
     SET pin_digest = EXCLUDED.pin_digest, salt = EXCLUDED.salt, set_at = pg_catalog.now(),
         failed_count = 0, locked_at = NULL;

  INSERT INTO app.audit_log
    (organization_id, branch_id, subject_kind, subject_id, action, actor_user_id, actor_role, actor_session_id, after_redacted)
  SELECT b.organization_id, b.branch_id, 'account', v_account, 'desktop.pin_set', v_account, 'system', v_session,
         pg_catalog.jsonb_build_object('set', true)
    FROM (SELECT DISTINCT g.organization_id, g.branch_id
            FROM app.staff_members sm
            JOIN app.staff_role_grants g ON g.organization_id = sm.organization_id AND g.staff_id = sm.id
           WHERE sm.account_id = v_account AND g.revoked_at IS NULL) b;
END
$$;
REVOKE ALL ON FUNCTION app.desktop_pin_set(bytea, bytea) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.desktop_pin_set(bytea, bytea) TO app_api;

-- Has the caller's account a PIN? (/me)
CREATE FUNCTION app.desktop_pin_is_set() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (SELECT 1 FROM app.desktop_pins p WHERE p.account_id = app.ctx_account())
$$;
REVOKE ALL ON FUNCTION app.desktop_pin_is_set() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.desktop_pin_is_set() TO app_api;

-- 3. Signing in with the PIN -----------------------------------------------------------------------------------------

-- Reserves one try for the device's account and returns the stored digest and salt for the caller to compare. The
-- fifth reserved try locks the PIN (and writes the desktop.pin_locked audit rows); after that the person needs a code.
-- A device that is not live is DESKTOP_DEVICE_UNKNOWN. The comparison happens outside, so the try counts either way.
CREATE FUNCTION app.desktop_pin_attempt(p_device_digest bytea)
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
  v_locked  timestamptz;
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
  RETURNING p.failed_count, p.locked_at INTO v_count, v_locked;

  IF v_locked IS NOT NULL THEN
    INSERT INTO app.audit_log
      (organization_id, branch_id, subject_kind, subject_id, action, actor_user_id, actor_role, after_redacted)
    SELECT b.organization_id, b.branch_id, 'account', v_account, 'desktop.pin_locked', NULL, 'system',
           pg_catalog.jsonb_build_object('locked', true)
      FROM (SELECT DISTINCT g.organization_id, g.branch_id
              FROM app.staff_members sm
              JOIN app.staff_role_grants g ON g.organization_id = sm.organization_id AND g.staff_id = sm.id
             WHERE sm.account_id = v_account AND g.revoked_at IS NULL) b;
  END IF;

  RETURN QUERY SELECT v_account, v_pin.pin_digest, v_pin.salt, 5 - v_count;
END
$$;
REVOKE ALL ON FUNCTION app.desktop_pin_attempt(bytea) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.desktop_pin_attempt(bytea) TO app_api;

-- The PIN matched: the count and the lock are cleared, the device moves to the new token digest and slides to the
-- new expiry, and the session the API minted is registered with proof 'pin' (no assured_at: a PIN session cannot
-- set a PIN or issue a device). A session that does not register (SESSION_REVOKED) rolls everything back.
CREATE FUNCTION app.desktop_pin_complete(p_device_digest bytea, p_new_device_digest bytea, p_session uuid, p_ttl interval)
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
  -- Device row first (a revoke queues behind us); judge the device again with the lock held.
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

-- The quick code (the "forgot my PIN" path) was just verified: clear the lock of that challenge's account. Only a
-- desktop_quick challenge that became verified in the last five minutes counts; the API calls this in the transaction
-- that verifies it.
CREATE FUNCTION app.desktop_pin_unlock(p_challenge uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_account uuid;
BEGIN
  SELECT c.account_id INTO v_account
    FROM app.phone_challenges c
   WHERE c.id = p_challenge AND c.purpose = 'desktop_quick' AND c.state = 'verified'
     AND c.updated_at > pg_catalog.now() - interval '5 minutes';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'CHALLENGE_INVALID';
  END IF;
  UPDATE app.desktop_pins p
     SET failed_count = 0, locked_at = NULL
   WHERE p.account_id = v_account;
END
$$;
REVOKE ALL ON FUNCTION app.desktop_pin_unlock(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.desktop_pin_unlock(uuid) TO app_api;

-- 4. A device for a Windows code or desk sign-in ----------------------------------------------------------------------------

-- Issues the device token's row for an account and PC install in the transaction that registers the session the API
-- just minted for it, replacing the live row of the same install. The session must be a valid one of this account that
-- proved a code in the last ten minutes (a code or desk sign-in), and the account must hold a staff grant. Returns
-- the device's expiry.
CREATE FUNCTION app.desktop_device_issue_for(p_account uuid, p_session uuid, p_install uuid, p_digest bytea, p_ttl interval)
RETURNS timestamptz
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_epoch   bigint;
  v_expires timestamptz;
BEGIN
  IF NOT EXISTS (
       SELECT 1 FROM app.session_access s
        WHERE s.id = p_session AND s.account_id = p_account AND s.state = 'valid'
          AND s.assured_at > pg_catalog.now() - interval '10 minutes') THEN
    RAISE EXCEPTION 'DESKTOP_CODE_REQUIRED';
  END IF;
  IF NOT app.account_has_staff_grant(p_account) THEN
    RAISE EXCEPTION 'STAFF_GRANT_REQUIRED';
  END IF;

  -- Serialise on the account row, then judge the session and the grant again with the lock held.
  SELECT a.security_epoch INTO v_epoch
    FROM app.app_accounts a
   WHERE a.id = p_account AND a.access_state = 'enabled'
     FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'SESSION_REVOKED';
  END IF;
  IF NOT EXISTS (
       SELECT 1 FROM app.session_access s
        WHERE s.id = p_session AND s.account_id = p_account AND s.state = 'valid' AND s.security_epoch = v_epoch
          AND s.assured_at > pg_catalog.now() - interval '10 minutes') THEN
    RAISE EXCEPTION 'DESKTOP_CODE_REQUIRED';
  END IF;
  IF NOT app.account_has_staff_grant(p_account) THEN
    RAISE EXCEPTION 'STAFF_GRANT_REQUIRED';
  END IF;

  UPDATE app.desktop_devices d
     SET revoked_at = pg_catalog.now(), revoked_reason = 'replaced'
   WHERE d.account_id = p_account AND d.install_id = p_install AND d.revoked_at IS NULL;

  INSERT INTO app.desktop_devices AS nd (account_id, install_id, token_digest, security_epoch, last_used_at, expires_at)
  VALUES (p_account, p_install, p_digest, v_epoch, pg_catalog.now(), pg_catalog.now() + p_ttl)
  RETURNING nd.expires_at INTO v_expires;
  RETURN v_expires;
END
$$;
REVOKE ALL ON FUNCTION app.desktop_device_issue_for(uuid, uuid, uuid, bytea, interval) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.desktop_device_issue_for(uuid, uuid, uuid, bytea, interval) TO app_api;

-- The install a desk sign-in request was opened by (the Windows claim issues its device for that install). Null for an
-- unknown digest.
CREATE FUNCTION app.desk_sign_in_install(p_pickup_digest bytea) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT r.install_id FROM app.desk_verification_requests r WHERE r.kind = 'sign_in' AND r.pickup_digest = p_pickup_digest
$$;
REVOKE ALL ON FUNCTION app.desk_sign_in_install(bytea) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.desk_sign_in_install(bytea) TO app_api;
