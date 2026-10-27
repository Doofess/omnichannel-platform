-- Desktop devices (plan 23, Task 2).
-- A staff PC is remembered by a 30-day device token (only its sha256 is stored). A remembered user signs in again
-- with a WhatsApp code sent to the account's verified phone: that code belongs to a device, not to a session, so
-- phone_challenges gains the purposes 'desktop_sign_in' (session-bound, the full sign-in) and 'desktop_quick'
-- (device-bound, no session). The per-number failed-check cap now counts the checks of every purpose (D198).
-- Lock order follows .claude/rules/migrations.md: the per-phone advisory lock ('code:phone:' || phone, the key the
-- existing code functions use), then the account's advisory lock where one is taken first by code_send_wait, then
-- the device row, then the challenge row.

-- 1. desktop_devices ------------------------------------------------------------------------------------------

CREATE TABLE app.desktop_devices (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id     uuid NOT NULL REFERENCES app.app_accounts (id),
  install_id     uuid NOT NULL,
  token_digest   bytea NOT NULL,
  security_epoch bigint NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  last_used_at   timestamptz,
  expires_at     timestamptz NOT NULL,
  revoked_at     timestamptz,
  revoked_reason text,
  CONSTRAINT desktop_devices_token_digest_key UNIQUE (token_digest),
  CONSTRAINT desktop_devices_digest_len CHECK (pg_catalog.octet_length(token_digest) = 32),
  CONSTRAINT desktop_devices_epoch_check CHECK (security_epoch >= 0),
  CONSTRAINT desktop_devices_expiry_check CHECK (expires_at > created_at),
  CONSTRAINT desktop_devices_reason_check CHECK (revoked_reason IN ('replaced', 'forgotten', 'rotated_out')),
  CONSTRAINT desktop_devices_revoked_pair CHECK ((revoked_at IS NULL) = (revoked_reason IS NULL))
);
-- One live row per account and PC install.
CREATE UNIQUE INDEX desktop_devices_live_install_key
  ON app.desktop_devices (account_id, install_id) WHERE revoked_at IS NULL;

ALTER TABLE app.desktop_devices ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.desktop_devices FORCE ROW LEVEL SECURITY;
-- No policy and no table grant: the API reaches the table only through the SECURITY DEFINER functions below.
REVOKE ALL ON app.desktop_devices FROM PUBLIC;
REVOKE ALL ON app.desktop_devices FROM app_api;

-- 2. phone_challenges: two purposes, a nullable session, a device ----------------------------------------------

ALTER TABLE app.phone_challenges DROP CONSTRAINT phone_challenges_purpose_check;
ALTER TABLE app.phone_challenges ADD CONSTRAINT phone_challenges_purpose_check
  CHECK (purpose IN ('phone_attach', 'desktop_sign_in', 'desktop_quick'));

ALTER TABLE app.phone_challenges ALTER COLUMN session_id DROP NOT NULL;
ALTER TABLE app.phone_challenges ADD COLUMN device_id uuid REFERENCES app.desktop_devices (id);
ALTER TABLE app.phone_challenges ADD CONSTRAINT phone_challenges_session_purpose
  CHECK ((purpose = 'desktop_quick') = (session_id IS NULL));
ALTER TABLE app.phone_challenges ADD CONSTRAINT phone_challenges_device_purpose
  CHECK ((purpose = 'desktop_quick') = (device_id IS NOT NULL));
CREATE INDEX phone_challenges_device_idx ON app.phone_challenges (device_id) WHERE device_id IS NOT NULL;
CREATE INDEX desktop_devices_account_idx ON app.desktop_devices (account_id);

-- The guard also freezes device_id; session_id compares with IS DISTINCT FROM now that it can be null.
CREATE OR REPLACE FUNCTION app.phone_challenges_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
BEGIN
  IF current_user <> 'app_api' THEN
    RETURN NEW;
  END IF;
  IF OLD.state <> 'open'
     OR NEW.state NOT IN ('open', 'verified', 'failed')
     OR NEW.attempts < OLD.attempts
     OR NEW.expires_at > OLD.expires_at
     OR (OLD.provider_factor_id IS NOT NULL AND NEW.provider_factor_id IS DISTINCT FROM OLD.provider_factor_id)
     OR (OLD.provider_challenge_id IS NOT NULL AND NEW.provider_challenge_id IS DISTINCT FROM OLD.provider_challenge_id)
     OR NEW.code_digest IS DISTINCT FROM OLD.code_digest
     OR NEW.id <> OLD.id
     OR NEW.account_id <> OLD.account_id
     OR NEW.session_id IS DISTINCT FROM OLD.session_id
     OR NEW.device_id IS DISTINCT FROM OLD.device_id
     OR NEW.purpose <> OLD.purpose
     OR NEW.branch_id IS DISTINCT FROM OLD.branch_id
     OR NEW.phone_e164 <> OLD.phone_e164
     OR NEW.max_attempts <> OLD.max_attempts
     OR NEW.resend_after <> OLD.resend_after
     OR NEW.created_at <> OLD.created_at THEN
    RAISE EXCEPTION 'CHALLENGE_IMMUTABLE';
  END IF;
  RETURN NEW;
END
$function$;

-- 3. Helpers (every app function is executable by app_api, rls.test.ts; they are read-only gates or locks) ------

-- The account holds a live, readable staff grant (the same rule as the staff_roles of app.me_branches).
CREATE FUNCTION app.account_has_staff_grant(p_account uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
      FROM app.staff_members sm
      JOIN app.staff_role_grants g ON g.organization_id = sm.organization_id AND g.staff_id = sm.id
     WHERE sm.account_id = p_account
       AND sm.state = 'active'
       AND g.revoked_at IS NULL
       AND g.can_read
  )
$$;
REVOKE ALL ON FUNCTION app.account_has_staff_grant(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.account_has_staff_grant(uuid) TO app_api;

-- Seconds to wait before another send (0 = allowed): the body of code_issue_wait for an explicit account, so
-- sessionless callers can use it. The longest of the resend interval (same account and purpose) and the hourly
-- caps per account and per phone wins. Account lock first, then phone: no lock cycle.
CREATE FUNCTION app.code_send_wait(p_account uuid, p_purpose text, p_phone text, p_max integer) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_wait integer := 0;
  v_part integer;
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('code:account:' || p_account::text, 0));
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('code:phone:' || p_phone, 0));

  SELECT COALESCE(pg_catalog.ceil(pg_catalog.date_part('epoch', pg_catalog.max(c.resend_after) - pg_catalog.now())), 0)::integer
    INTO v_part
    FROM app.phone_challenges c
   WHERE c.account_id = p_account AND c.purpose = p_purpose AND c.resend_after > pg_catalog.now();
  v_wait := GREATEST(v_wait, v_part);

  -- Hourly caps: with n counted rows and a cap of m, the (n - m + 1)th oldest must age out first.
  SELECT COALESCE(pg_catalog.ceil(pg_catalog.date_part('epoch', w.at + interval '1 hour' - pg_catalog.now())), 0)::integer
    INTO v_part
    FROM (
      SELECT c.created_at AS at,
             pg_catalog.row_number() OVER (ORDER BY c.created_at) AS rn,
             pg_catalog.count(*) OVER () AS n
        FROM app.phone_challenges c
       WHERE c.account_id = p_account AND c.created_at > pg_catalog.now() - interval '1 hour'
    ) w
   WHERE w.n >= p_max AND w.rn = w.n - p_max + 1;
  v_wait := GREATEST(v_wait, COALESCE(v_part, 0));

  SELECT COALESCE(pg_catalog.ceil(pg_catalog.date_part('epoch', w.at + interval '1 hour' - pg_catalog.now())), 0)::integer
    INTO v_part
    FROM (
      SELECT c.created_at AS at,
             pg_catalog.row_number() OVER (ORDER BY c.created_at) AS rn,
             pg_catalog.count(*) OVER () AS n
        FROM app.phone_challenges c
       WHERE c.phone_e164 = p_phone AND c.created_at > pg_catalog.now() - interval '1 hour'
    ) w
   WHERE w.n >= p_max AND w.rn = w.n - p_max + 1;
  v_wait := GREATEST(v_wait, COALESCE(v_part, 0));

  RETURN v_wait;
END
$$;
REVOKE ALL ON FUNCTION app.code_send_wait(uuid, text, text, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.code_send_wait(uuid, text, text, integer) TO app_api;

-- Seconds a phone number is paused by the failed-check cap (0 = not paused). Failed checks of every purpose count
-- (D198), except those of a challenge that was verified.
CREATE FUNCTION app.phone_failed_check_wait(p_phone text, p_max integer) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_total bigint;
  v_secs  integer;
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('code:phone:' || p_phone, 0));

  SELECT COALESCE(pg_catalog.sum(c.attempts), 0) INTO v_total
    FROM app.phone_challenges c
   WHERE c.phone_e164 = p_phone AND c.state <> 'verified'
     AND c.created_at > pg_catalog.now() - interval '24 hours';
  IF v_total < p_max THEN
    RETURN 0;
  END IF;

  SELECT pg_catalog.ceil(pg_catalog.date_part('epoch', w.created_at + interval '24 hours' - pg_catalog.now()))::integer
    INTO v_secs
    FROM (
      SELECT c.id, c.created_at,
             pg_catalog.sum(c.attempts) OVER (ORDER BY c.created_at, c.id) AS running
        FROM app.phone_challenges c
       WHERE c.phone_e164 = p_phone AND c.state <> 'verified'
         AND c.created_at > pg_catalog.now() - interval '24 hours'
    ) w
   WHERE w.running >= v_total - p_max + 1
   ORDER BY w.created_at, w.id
   LIMIT 1;
  -- Round up to a whole hour, at least one.
  RETURN GREATEST(3600, (pg_catalog.ceil(COALESCE(v_secs, 1) / 3600.0) * 3600)::integer);
END
$$;
REVOKE ALL ON FUNCTION app.phone_failed_check_wait(text, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.phone_failed_check_wait(text, integer) TO app_api;

-- 4. The session-bound wait functions, now thin wrappers (grants survive CREATE OR REPLACE) -----------------------

CREATE OR REPLACE FUNCTION app.code_issue_wait(p_purpose text, p_phone text, p_max integer)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  IF NOT app.actor_session_ok() THEN
    RAISE EXCEPTION 'UNAUTHENTICATED';
  END IF;
  RETURN app.code_send_wait(app.ctx_account(), p_purpose, p_phone, p_max);
END
$function$;

CREATE OR REPLACE FUNCTION app.code_phone_check_wait(p_phone text, p_max integer)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  IF NOT app.actor_session_ok() THEN
    RAISE EXCEPTION 'UNAUTHENTICATED';
  END IF;
  RETURN app.phone_failed_check_wait(p_phone, p_max);
END
$function$;

-- Any purpose of a challenge bound to the caller's session (phone_attach and desktop_sign_in).
CREATE OR REPLACE FUNCTION app.code_check_wait(p_challenge uuid, p_max integer)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_phone text;
BEGIN
  IF NOT app.actor_session_ok() THEN
    RAISE EXCEPTION 'UNAUTHENTICATED';
  END IF;

  SELECT c.phone_e164 INTO v_phone
    FROM app.phone_challenges c
   WHERE c.id = p_challenge
     AND c.account_id = app.ctx_account()
     AND c.session_id = app.ctx_session()
     AND c.state = 'open'
     AND c.expires_at > pg_catalog.now()
     AND c.attempts < c.max_attempts;
  IF NOT FOUND THEN
    RETURN 0;
  END IF;
  RETURN app.phone_failed_check_wait(v_phone, p_max);
END
$function$;

-- 5. Session assurance -----------------------------------------------------------------------------------------

-- The session just proved a fresh WhatsApp code: a device token may be issued on it for the next ten minutes.
CREATE FUNCTION app.mark_session_assured() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT app.actor_session_ok() THEN
    RAISE EXCEPTION 'UNAUTHENTICATED';
  END IF;
  UPDATE app.session_access s
     SET assured_at = pg_catalog.now()
   WHERE s.id = app.ctx_session() AND s.account_id = app.ctx_account();
END
$$;
REVOKE ALL ON FUNCTION app.mark_session_assured() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.mark_session_assured() TO app_api;

-- As in 20261024000400, plus: the phone step counts as this session's code.
CREATE OR REPLACE FUNCTION app.complete_phone_attach(p_challenge uuid)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_phone text;
  v_held text;
  v_revision bigint;
  v_requests uuid[];
BEGIN
  IF NOT app.actor_session_ok() THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'UNAUTHENTICATED';
  END IF;
  SELECT c.phone_e164 INTO v_phone
    FROM app.phone_challenges c
   WHERE c.id = p_challenge
     AND c.account_id = app.ctx_account()
     AND c.session_id = app.ctx_session()
     AND c.purpose = 'phone_attach'
     AND c.state = 'verified'
     AND c.updated_at > pg_catalog.now() - interval '5 minutes';
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'CHALLENGE_INVALID';
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('phone:' || v_phone, 0));
  -- The requests locked here are the only ones withdrawn below: a request opened while this call waited for the
  -- account row is not locked, and waiting for it after the account is held could deadlock with its approval.
  SELECT pg_catalog.array_agg(l.id) INTO v_requests
    FROM (SELECT r.id FROM app.desk_verification_requests r
           WHERE r.account_id = app.ctx_account() AND r.state = 'open' FOR UPDATE) l;
  SELECT a.verified_phone_e164 INTO v_held FROM app.app_accounts a WHERE a.id = app.ctx_account() FOR UPDATE;
  -- The lock may have waited behind a revoke or an epoch bump: judge the session again now that it is held.
  IF NOT app.actor_session_ok() THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'UNAUTHENTICATED';
  END IF;
  IF v_held IS NOT NULL AND v_held <> v_phone THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'PHONE_CHANGE_NOT_ALLOWED';
  END IF;
  IF EXISTS (SELECT 1 FROM app.app_accounts a
              WHERE a.verified_phone_e164 = v_phone AND a.id <> app.ctx_account() AND a.access_state <> 'disabled')
     OR EXISTS (SELECT 1 FROM app.member_auth_bindings b
                  JOIN app.app_accounts a ON a.id = b.account_id
                 WHERE b.verified_phone_e164 = v_phone AND b.account_id <> app.ctx_account()
                   AND b.revoked_at IS NULL AND a.access_state <> 'disabled') THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'PHONE_ALREADY_BOUND';
  END IF;
  UPDATE app.app_accounts
     SET verified_phone_e164 = v_phone, phone_verified_at = pg_catalog.now(),
         phone_proof_revision = phone_proof_revision + 1
   WHERE id = app.ctx_account()
  RETURNING phone_proof_revision INTO v_revision;
  UPDATE app.session_access
     SET phone_proof_revision = v_revision
   WHERE id = app.ctx_session() AND account_id = app.ctx_account();
  PERFORM app.mark_session_assured();
  UPDATE app.desk_verification_requests
     SET state = 'withdrawn'
   WHERE id = ANY (COALESCE(v_requests, ARRAY[]::uuid[])) AND state = 'open';
  RETURN v_revision;
END
$function$;

REVOKE ALL ON FUNCTION app.complete_phone_attach(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.complete_phone_attach(uuid) TO app_api;

-- 6. Device functions ------------------------------------------------------------------------------------------

-- The device behind a token digest, only while it is live: not revoked, not expired, the account enabled and at
-- the epoch the device was issued at, a verified phone, and a staff grant still held. No session context.
CREATE FUNCTION app.desktop_device_find(p_digest bytea)
RETURNS TABLE (device_id uuid, account_id uuid, phone_e164 text)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT d.id, d.account_id, a.verified_phone_e164
    FROM app.desktop_devices d
    JOIN app.app_accounts a ON a.id = d.account_id
   WHERE d.token_digest = p_digest
     AND d.revoked_at IS NULL
     AND d.expires_at > pg_catalog.now()
     AND a.access_state = 'enabled'
     AND d.security_epoch = a.security_epoch
     AND a.verified_phone_e164 IS NOT NULL
     AND app.account_has_staff_grant(a.id)
$$;
REVOKE ALL ON FUNCTION app.desktop_device_find(bytea) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.desktop_device_find(bytea) TO app_api;

-- Issues the device token's row for the caller's account and PC install, replacing the live one. Needs a session
-- that proved a code in the last ten minutes and an account that holds a staff grant.
CREATE FUNCTION app.desktop_device_issue(p_install_id uuid, p_digest bytea, p_ttl interval)
RETURNS TABLE (device_id uuid, expires_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_account  uuid := app.ctx_account();
  v_session  uuid := app.ctx_session();
  v_assured  timestamptz;
  v_epoch    bigint;
  v_id       uuid;
  v_expires  timestamptz;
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
  SELECT a.security_epoch INTO v_epoch FROM app.app_accounts a WHERE a.id = v_account FOR UPDATE;
  IF NOT app.actor_session_ok() THEN
    RAISE EXCEPTION 'UNAUTHENTICATED';
  END IF;
  IF NOT app.account_has_staff_grant(v_account) THEN
    RAISE EXCEPTION 'STAFF_GRANT_REQUIRED';
  END IF;

  UPDATE app.desktop_devices d
     SET revoked_at = pg_catalog.now(), revoked_reason = 'replaced'
   WHERE d.account_id = v_account AND d.install_id = p_install_id AND d.revoked_at IS NULL;

  INSERT INTO app.desktop_devices AS nd (account_id, install_id, token_digest, security_epoch, last_used_at, expires_at)
  VALUES (v_account, p_install_id, p_digest, v_epoch, pg_catalog.now(), pg_catalog.now() + p_ttl)
  RETURNING nd.id, nd.expires_at INTO v_id, v_expires;
  RETURN QUERY SELECT v_id, v_expires;
END
$$;
REVOKE ALL ON FUNCTION app.desktop_device_issue(uuid, bytea, interval) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.desktop_device_issue(uuid, bytea, interval) TO app_api;

-- Opens a quick-sign-in challenge for the device behind the token: same per-account and per-phone hourly caps and
-- the same per-phone failed-check cap as the session routes. A non-zero wait is returned and nothing is inserted.
-- The caller may choose the challenge id (so the code digest can be bound to it); otherwise one is generated.
CREATE FUNCTION app.desktop_quick_start(
  p_digest bytea, p_code_digest bytea, p_ttl interval, p_resend interval, p_max_hour integer, p_max_failed integer,
  p_challenge_id uuid DEFAULT NULL)
RETURNS TABLE (challenge_id uuid, wait_seconds integer)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_device  uuid;
  v_account uuid;
  v_phone   text;
  v_wait    integer;
  v_id      uuid;
BEGIN
  SELECT f.device_id, f.account_id, f.phone_e164 INTO v_device, v_account, v_phone
    FROM app.desktop_device_find(p_digest) f;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'DESKTOP_DEVICE_UNKNOWN';
  END IF;

  -- The gates take the account and phone locks and hold them to the end of this transaction, so check and
  -- insert are one step.
  v_wait := app.code_send_wait(v_account, 'desktop_quick', v_phone, p_max_hour);
  v_wait := GREATEST(v_wait, app.phone_failed_check_wait(v_phone, p_max_failed));

  -- Judge the device again now that the locks are held.
  PERFORM 1 FROM app.desktop_device_find(p_digest) f WHERE f.device_id = v_device AND f.account_id = v_account;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'DESKTOP_DEVICE_UNKNOWN';
  END IF;

  IF v_wait > 0 THEN
    RETURN QUERY SELECT NULL::uuid, v_wait;
    RETURN;
  END IF;

  INSERT INTO app.phone_challenges AS c
    (id, account_id, session_id, purpose, phone_e164, device_id, code_digest, expires_at, resend_after)
  VALUES (COALESCE(p_challenge_id, pg_catalog.gen_random_uuid()), v_account, NULL, 'desktop_quick', v_phone, v_device,
          p_code_digest, pg_catalog.now() + p_ttl, pg_catalog.now() + p_resend)
  RETURNING c.id INTO v_id;
  RETURN QUERY SELECT v_id, 0;
END
$$;
REVOKE ALL ON FUNCTION app.desktop_quick_start(bytea, bytea, interval, interval, integer, integer, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.desktop_quick_start(bytea, bytea, interval, interval, integer, integer, uuid) TO app_api;

-- Counts one code check on a device's open challenge and returns its stored code digest for the caller to compare.
-- A phone paused by the failed-check cap gets (null, wait) and nothing is counted. The conditional update is the
-- per-challenge cap: concurrent checks queue on the row, so at most max_attempts get through.
CREATE FUNCTION app.desktop_quick_attempt(p_challenge uuid, p_digest bytea, p_max_failed integer)
RETURNS TABLE (code_digest bytea, wait_seconds integer)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_device uuid;
  v_phone  text;
  v_wait   integer;
  v_digest bytea;
BEGIN
  SELECT f.device_id INTO v_device FROM app.desktop_device_find(p_digest) f;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'DESKTOP_DEVICE_UNKNOWN';
  END IF;
  -- phone_e164 never changes (the guard), so it can be read before the lock.
  SELECT c.phone_e164 INTO v_phone
    FROM app.phone_challenges c
   WHERE c.id = p_challenge AND c.device_id = v_device AND c.purpose = 'desktop_quick';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND';
  END IF;

  -- Takes the per-phone lock, held to the end of the transaction: the cap check and the increment are one step.
  v_wait := app.phone_failed_check_wait(v_phone, p_max_failed);
  PERFORM 1 FROM app.desktop_device_find(p_digest) f WHERE f.device_id = v_device;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'DESKTOP_DEVICE_UNKNOWN';
  END IF;
  IF v_wait > 0 THEN
    RETURN QUERY SELECT NULL::bytea, v_wait;
    RETURN;
  END IF;

  UPDATE app.phone_challenges c
     SET attempts = c.attempts + 1
   WHERE c.id = p_challenge AND c.device_id = v_device AND c.purpose = 'desktop_quick'
     AND c.state = 'open' AND c.expires_at > pg_catalog.now() AND c.attempts < c.max_attempts
  RETURNING c.code_digest INTO v_digest;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'CHALLENGE_EXPIRED';
  END IF;
  RETURN QUERY SELECT v_digest, 0;
END
$$;
REVOKE ALL ON FUNCTION app.desktop_quick_attempt(uuid, bytea, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.desktop_quick_attempt(uuid, bytea, integer) TO app_api;

-- The code matched: the challenge becomes verified (once) and the device moves to the new token digest with a
-- fresh expiry. The caller has already counted the attempt, so a challenge with none cannot complete.
CREATE FUNCTION app.desktop_quick_complete(p_challenge uuid, p_digest bytea, p_new_digest bytea, p_ttl interval)
RETURNS TABLE (account_id uuid, expires_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_device  uuid;
  v_account uuid;
  v_expires timestamptz;
BEGIN
  SELECT f.device_id, f.account_id INTO v_device, v_account FROM app.desktop_device_find(p_digest) f;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'DESKTOP_DEVICE_UNKNOWN';
  END IF;
  -- Device row first (a revoke queues behind us), then the challenge row; judge the device again with the lock held.
  PERFORM 1 FROM app.desktop_devices d WHERE d.id = v_device FOR UPDATE;
  PERFORM 1 FROM app.desktop_device_find(p_digest) f WHERE f.device_id = v_device;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'DESKTOP_DEVICE_UNKNOWN';
  END IF;

  UPDATE app.phone_challenges c
     SET state = 'verified'
   WHERE c.id = p_challenge AND c.device_id = v_device AND c.purpose = 'desktop_quick'
     AND c.state = 'open' AND c.expires_at > pg_catalog.now() AND c.attempts >= 1;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'CHALLENGE_INVALID';
  END IF;

  UPDATE app.desktop_devices d
     SET token_digest = p_new_digest, last_used_at = pg_catalog.now(), expires_at = pg_catalog.now() + p_ttl
   WHERE d.id = v_device
  RETURNING d.expires_at INTO v_expires;
  RETURN QUERY SELECT v_account, v_expires;
END
$$;
REVOKE ALL ON FUNCTION app.desktop_quick_complete(uuid, bytea, bytea, interval) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.desktop_quick_complete(uuid, bytea, bytea, interval) TO app_api;

-- Forgets a device. True when a live row matched.
CREATE FUNCTION app.desktop_device_revoke(p_digest bytea) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  UPDATE app.desktop_devices d
     SET revoked_at = pg_catalog.now(), revoked_reason = 'forgotten'
   WHERE d.token_digest = p_digest AND d.revoked_at IS NULL AND d.expires_at > pg_catalog.now();
  RETURN FOUND;
END
$$;
REVOKE ALL ON FUNCTION app.desktop_device_revoke(bytea) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.desktop_device_revoke(bytea) TO app_api;
