-- Phone sign-in server, Task 2 (design 2026-11-07, section 8): finding or creating the account of a verified phone,
-- registering the minted session, consuming the sign-in challenge, and removing Auth users that never got an account.
-- An account is created by the sign-in itself: the API first makes the Auth user (synthetic email, API-chosen id), then
-- sign_in_bind creates the app account under the per-phone lock. A phone is held by at most one account that is not
-- disabled. Lock order: sign_in_bind takes 'phone:' || phone first; sign_in_complete takes the challenge row, then the
-- account row (shared), and never 'phone:'.

-- 1. One live holder per verified phone ----------------------------------------------------------------------------

DO $$
DECLARE
  n integer;
BEGIN
  SELECT pg_catalog.count(*)::integer INTO n
    FROM (SELECT a.verified_phone_e164
            FROM app.app_accounts a
           WHERE a.access_state <> 'disabled' AND a.verified_phone_e164 IS NOT NULL
           GROUP BY a.verified_phone_e164
          HAVING pg_catalog.count(*) > 1) d;
  IF n > 0 THEN
    RAISE EXCEPTION 'migration aborted: duplicate verified phones (%)', n;
  END IF;
END
$$;

CREATE UNIQUE INDEX app_accounts_verified_phone_live_key
  ON app.app_accounts (verified_phone_e164)
  WHERE access_state <> 'disabled' AND verified_phone_e164 IS NOT NULL;
-- The lookup also finds disabled holders, which the unique index above leaves out.
CREATE INDEX app_accounts_verified_phone_idx
  ON app.app_accounts (verified_phone_e164)
  WHERE verified_phone_e164 IS NOT NULL;

-- 2. How a session was proven -----------------------------------------------------------------------------------------

ALTER TABLE app.session_access
  ADD COLUMN proof text,
  ADD CONSTRAINT session_access_proof_check
    CHECK (proof IS NULL OR proof IN ('code', 'desk', 'pin', 'desktop_code'));

-- 3. Last use and lookup ------------------------------------------------------------------------------------------------

-- The later of the newest sign-in and the account's creation.
CREATE FUNCTION app.account_last_used(p_account uuid) RETURNS timestamptz
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT GREATEST(
           (SELECT pg_catalog.max(s.signed_in_at) FROM app.session_access s WHERE s.account_id = p_account),
           (SELECT a.created_at FROM app.app_accounts a WHERE a.id = p_account))
$$;
REVOKE ALL ON FUNCTION app.account_last_used(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.account_last_used(uuid) TO app_api;

-- The account that holds a phone: zero or one row. An enabled account first, then a recovery-locked one, then a
-- disabled one. dormant: not used for 12 months, so a new device needs the desk.
CREATE FUNCTION app.sign_in_lookup(p_phone text) RETURNS TABLE (account_id uuid, access_state text, dormant boolean)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT a.id AS account_id, a.access_state AS access_state,
         app.account_last_used(a.id) < pg_catalog.now() - interval '12 months' AS dormant
    FROM app.app_accounts a
   WHERE a.verified_phone_e164 = p_phone
   ORDER BY CASE a.access_state WHEN 'enabled' THEN 0 WHEN 'recovery_locked' THEN 1 ELSE 2 END, a.created_at, a.id
   LIMIT 1
$$;
REVOKE ALL ON FUNCTION app.sign_in_lookup(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.sign_in_lookup(text) TO app_api;

-- 4. Bind ----------------------------------------------------------------------------------------------------------------

-- Returns the account that signs in with this phone: the existing one, or a new one with the given (already created)
-- Auth user id. Judged under the phone lock, so two sign-ins of one new number end in one account. A disabled,
-- recovery-locked or dormant holder refuses. Members are bound later by the admission check; staff rows of the phone
-- are linked here, in every organization.
CREATE FUNCTION app.sign_in_bind(p_phone text, p_new_account uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_found   record;
  v_account uuid;
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('phone:' || p_phone, 0));

  -- The lookup rules are read here, under the lock, so a later change to app.sign_in_lookup changes this too.
  SELECT l.account_id, l.access_state, l.dormant INTO v_found FROM app.sign_in_lookup(p_phone) l;
  IF FOUND THEN
    IF v_found.access_state = 'disabled' THEN
      RAISE EXCEPTION 'ACCOUNT_DISABLED';
    ELSIF v_found.access_state = 'recovery_locked' THEN
      RAISE EXCEPTION 'RECOVERY_IN_PROGRESS';
    ELSIF v_found.dormant THEN
      RAISE EXCEPTION 'DESK_SIGN_IN_REQUIRED';
    END IF;
    v_account := v_found.account_id;
  ELSIF p_new_account IS NULL THEN
    RAISE EXCEPTION 'NOT_FOUND';
  ELSE
    INSERT INTO app.app_accounts (id, verified_phone_e164, phone_verified_at, phone_proof_revision)
    VALUES (p_new_account, p_phone, pg_catalog.now(), 1);
    v_account := p_new_account;
  END IF;

  PERFORM app.link_staff_by_phone(v_account, p_phone);
  RETURN v_account;
END
$$;
REVOKE ALL ON FUNCTION app.sign_in_bind(text, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.sign_in_bind(text, uuid) TO app_api;

-- 5. Sessions and the challenge -----------------------------------------------------------------------------------

-- Registers a session the API has just minted for the account, for 90 days. It must be a live Auth session of this
-- account, on an enabled account, created at or after the account's last epoch bump; otherwise SESSION_REVOKED.
-- Registering the same session twice is a no-op.
CREATE FUNCTION app.session_register_for(p_account uuid, p_session uuid, p_proof text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_created timestamptz;
  v_epoch   bigint;
  v_rev     bigint;
BEGIN
  v_created := app.auth_session_created_at(p_session, p_account);
  IF v_created IS NULL OR NOT app.auth_session_is_live(p_session, p_account) THEN
    RAISE EXCEPTION 'SESSION_REVOKED';
  END IF;

  -- Shared lock: a concurrent epoch bump or disable waits for this registration, or is seen by it.
  SELECT a.security_epoch, a.phone_proof_revision INTO v_epoch, v_rev
    FROM app.app_accounts a
   WHERE a.id = p_account AND a.access_state = 'enabled' AND v_created >= a.security_epoch_changed_at
     FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'SESSION_REVOKED';
  END IF;

  INSERT INTO app.session_access
    (id, account_id, security_epoch, signed_in_at, phone_proof_revision, expires_at, proof, assured_at)
  VALUES (p_session, p_account, v_epoch, v_created, v_rev, pg_catalog.now() + interval '90 days', p_proof,
          CASE WHEN p_proof IN ('code', 'desk', 'desktop_code') THEN pg_catalog.now() END)
  ON CONFLICT (id) DO NOTHING;
END
$$;
REVOKE ALL ON FUNCTION app.session_register_for(uuid, uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.session_register_for(uuid, uuid, text) TO app_api;

-- Spends the sign-in challenge: it must be an open, unexpired, unconsumed sign_in challenge with a counted attempt.
CREATE FUNCTION app.sign_in_consume(p_challenge uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_id uuid;
BEGIN
  SELECT c.id INTO v_id
    FROM app.phone_challenges c
   WHERE c.id = p_challenge AND c.purpose = 'sign_in' AND c.state = 'open' AND c.expires_at > pg_catalog.now()
     AND c.attempts >= 1 AND c.consumed_at IS NULL
     FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'CHALLENGE_INVALID';
  END IF;
  UPDATE app.phone_challenges c
     SET state = 'verified', consumed_at = pg_catalog.now(), updated_at = pg_catalog.now()
   WHERE c.id = v_id;
END
$$;
REVOKE ALL ON FUNCTION app.sign_in_consume(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.sign_in_consume(uuid) TO app_api;

-- Spends the challenge and registers the minted session in one step: either both happen or neither.
CREATE FUNCTION app.sign_in_complete(p_challenge uuid, p_account uuid, p_session uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  PERFORM app.sign_in_consume(p_challenge);
  PERFORM app.session_register_for(p_account, p_session, 'code');
END
$$;
REVOKE ALL ON FUNCTION app.sign_in_complete(uuid, uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.sign_in_complete(uuid, uuid, uuid) TO app_api;

-- 6. Orphans -------------------------------------------------------------------------------------------------------------

-- Worker only: removes Auth users the API made for a sign-in that never got an account (a crash between the two
-- steps, or a failed delete after a lost race), once they are an hour old. A row a concurrent bind is using is skipped.
CREATE FUNCTION app.orphan_auth_users_sweep(p_limit integer) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_removed integer;
BEGIN
  IF session_user <> 'app_worker_authenticator' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'FORBIDDEN';
  END IF;
  DELETE FROM auth.users u
   WHERE u.id IN (SELECT o.id
                    FROM auth.users o
                   WHERE o.email LIKE '%@accounts.invalid'
                     AND o.created_at < pg_catalog.now() - interval '1 hour'
                     AND NOT EXISTS (SELECT 1 FROM app.app_accounts a WHERE a.id = o.id)
                   ORDER BY o.created_at, o.id
                   LIMIT p_limit
                     FOR UPDATE OF o SKIP LOCKED);
  GET DIAGNOSTICS v_removed = ROW_COUNT;
  RETURN v_removed;
END
$$;
REVOKE ALL ON FUNCTION app.orphan_auth_users_sweep(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.orphan_auth_users_sweep(integer) TO app_worker, app_api;
