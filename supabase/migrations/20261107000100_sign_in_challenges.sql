-- Phone sign-in server, Task 1 (design 2026-11-07, section 8): sign-in code challenges and public limits.
-- A 'sign_in' challenge belongs to nobody yet: it has no account and no session, only the install that asked for it
-- and the client key that makes the request replayable. phone_challenges is extended in place (purpose 'sign_in',
-- nullable account_id); the failed-check cap and the hourly send cap now count the Windows PIN-unlock code
-- ('desktop_quick') apart from every other purpose, so a stranger flooding a staff number with wrong sign-in codes
-- cannot stop its PIN-unlock code from arriving. public_limit_events backs the per-IP, per-phone and global limits of
-- the routes that have no session; only SECURITY DEFINER functions reach it.
-- Lock order: sign_in_code_start and sign_in_code_attempt take only 'code:phone:' || phone (the key the existing code
-- functions use), then the challenge row, and never 'phone:'.

-- 1. phone_challenges ------------------------------------------------------------------------------------------

ALTER TABLE app.phone_challenges ALTER COLUMN account_id DROP NOT NULL;
ALTER TABLE app.phone_challenges
  ADD COLUMN install_id  uuid,
  ADD COLUMN client      text,
  ADD COLUMN client_key  text,
  ADD COLUMN ip_digest   bytea,
  ADD COLUMN consumed_at timestamptz;

ALTER TABLE app.phone_challenges DROP CONSTRAINT phone_challenges_purpose_check;
ALTER TABLE app.phone_challenges ADD CONSTRAINT phone_challenges_purpose_check
  CHECK (purpose IN ('phone_attach', 'desktop_sign_in', 'desktop_quick', 'sign_in'));

ALTER TABLE app.phone_challenges DROP CONSTRAINT phone_challenges_session_purpose;
ALTER TABLE app.phone_challenges ADD CONSTRAINT phone_challenges_session_purpose
  CHECK ((purpose IN ('desktop_quick', 'sign_in')) = (session_id IS NULL));
ALTER TABLE app.phone_challenges ADD CONSTRAINT phone_challenges_account_purpose
  CHECK ((purpose = 'sign_in') = (account_id IS NULL));
ALTER TABLE app.phone_challenges ADD CONSTRAINT phone_challenges_sign_in_fields
  CHECK ((purpose = 'sign_in') = (install_id IS NOT NULL AND client IS NOT NULL AND client_key IS NOT NULL));
ALTER TABLE app.phone_challenges ADD CONSTRAINT phone_challenges_client_check
  CHECK (client IS NULL OR client IN ('android', 'windows'));
ALTER TABLE app.phone_challenges ADD CONSTRAINT phone_challenges_consumed_check
  CHECK (consumed_at IS NULL OR state = 'verified');

-- One challenge per (install, client key): the replay key of the code-request route.
CREATE UNIQUE INDEX phone_challenges_sign_in_replay_key
  ON app.phone_challenges (install_id, client_key) WHERE purpose = 'sign_in';

-- The guard also freezes the sign-in columns; account_id compares with IS DISTINCT FROM now that it can be null.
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
     OR NEW.account_id IS DISTINCT FROM OLD.account_id
     OR NEW.session_id IS DISTINCT FROM OLD.session_id
     OR NEW.device_id IS DISTINCT FROM OLD.device_id
     OR NEW.install_id IS DISTINCT FROM OLD.install_id
     OR NEW.client IS DISTINCT FROM OLD.client
     OR NEW.client_key IS DISTINCT FROM OLD.client_key
     OR NEW.ip_digest IS DISTINCT FROM OLD.ip_digest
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

-- 2. The send and failed-check caps -----------------------------------------------------------------------------

-- Same signature. With no account (a sign-in request) the account lock and the account parts are skipped, and the
-- per-phone hourly cap counts only rows of the same class: desktop_quick against desktop_quick, everything else
-- together.
CREATE OR REPLACE FUNCTION app.code_send_wait(p_account uuid, p_purpose text, p_phone text, p_max integer) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_wait integer := 0;
  v_part integer;
BEGIN
  IF p_account IS NOT NULL THEN
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('code:account:' || p_account::text, 0));
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('code:phone:' || p_phone, 0));

  IF p_account IS NOT NULL THEN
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
  END IF;

  SELECT COALESCE(pg_catalog.ceil(pg_catalog.date_part('epoch', w.at + interval '1 hour' - pg_catalog.now())), 0)::integer
    INTO v_part
    FROM (
      SELECT c.created_at AS at,
             pg_catalog.row_number() OVER (ORDER BY c.created_at) AS rn,
             pg_catalog.count(*) OVER () AS n
        FROM app.phone_challenges c
       WHERE c.phone_e164 = p_phone AND c.created_at > pg_catalog.now() - interval '1 hour'
         AND (c.purpose = 'desktop_quick') = (p_purpose = 'desktop_quick')
    ) w
   WHERE w.n >= p_max AND w.rn = w.n - p_max + 1;
  v_wait := GREATEST(v_wait, COALESCE(v_part, 0));

  RETURN v_wait;
END
$$;

-- Seconds a phone number is paused by the failed-check cap (0 = not paused), counted per class: p_quick = true counts
-- only the desktop_quick (PIN-unlock) challenges, false counts every other purpose together. Failed checks of a
-- challenge that was verified do not count.
DROP FUNCTION app.phone_failed_check_wait(text, integer);
CREATE FUNCTION app.phone_failed_check_wait(p_phone text, p_max integer, p_quick boolean) RETURNS integer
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
     AND (c.purpose = 'desktop_quick') = p_quick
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
         AND (c.purpose = 'desktop_quick') = p_quick
         AND c.created_at > pg_catalog.now() - interval '24 hours'
    ) w
   WHERE w.running >= v_total - p_max + 1
   ORDER BY w.created_at, w.id
   LIMIT 1;
  -- Round up to a whole hour, at least one.
  RETURN GREATEST(3600, (pg_catalog.ceil(COALESCE(v_secs, 1) / 3600.0) * 3600)::integer);
END
$$;
REVOKE ALL ON FUNCTION app.phone_failed_check_wait(text, integer, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.phone_failed_check_wait(text, integer, boolean) TO app_api;

-- The four callers, each its live body with only the call changed (grants survive CREATE OR REPLACE).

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
  RETURN app.phone_failed_check_wait(p_phone, p_max, false);
END
$function$;

CREATE OR REPLACE FUNCTION app.code_check_wait(p_challenge uuid, p_max integer)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_phone   text;
  v_purpose text;
BEGIN
  IF NOT app.actor_session_ok() THEN
    RAISE EXCEPTION 'UNAUTHENTICATED';
  END IF;

  SELECT c.phone_e164, c.purpose INTO v_phone, v_purpose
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
  RETURN app.phone_failed_check_wait(v_phone, p_max, v_purpose = 'desktop_quick');
END
$function$;

CREATE OR REPLACE FUNCTION app.desktop_quick_start(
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
  v_wait := GREATEST(v_wait, app.phone_failed_check_wait(v_phone, p_max_failed, true));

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

CREATE OR REPLACE FUNCTION app.desktop_quick_attempt(p_challenge uuid, p_digest bytea, p_max_failed integer)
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
  v_wait := app.phone_failed_check_wait(v_phone, p_max_failed, true);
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

-- 3. Sign-in requests -------------------------------------------------------------------------------------------

-- May this phone be sent a sign-in code by this client? Android: a registered member or a staff member (active or
-- invited). Windows: a staff member only, so a member typing a number into the staff app learns nothing (D181).
CREATE FUNCTION app.sign_in_code_eligible(p_phone text, p_client text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT (p_client = 'android' AND EXISTS (
            SELECT 1
              FROM app.phone_registry r
              JOIN app.member_records m
                ON m.organization_id = r.organization_id AND m.branch_id = r.branch_id AND m.id = r.member_id
             WHERE r.phone_e164 = p_phone AND m.admission_state = 'registered'))
      OR (p_client IN ('android', 'windows') AND EXISTS (
            SELECT 1 FROM app.staff_members sm
             WHERE sm.phone_e164 = p_phone AND sm.state IN ('active', 'invited')))
$$;
REVOKE ALL ON FUNCTION app.sign_in_code_eligible(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.sign_in_code_eligible(text, text) TO app_api;

-- Opens a sign-in challenge unless a limit holds, or returns the one this (install, client key) opened before. Every
-- limit is judged before eligibility, and an ineligible phone gets the decoy digest, so the answer's shape and cost
-- do not tell a number that belongs to the gym from one that does not (D181). A non-zero wait is returned and nothing
-- is inserted. The caller chooses the challenge id, so the code digest can be bound to it.
CREATE FUNCTION app.sign_in_code_start(
  p_challenge_id uuid, p_phone text, p_client text, p_install uuid, p_client_key text, p_code_digest bytea,
  p_decoy_digest bytea, p_ip_digest bytea, p_ttl interval, p_resend interval, p_max_hour integer, p_max_failed integer)
RETURNS TABLE (challenge_id uuid, expires_at timestamptz, resend_after timestamptz, wait_seconds integer, send boolean)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_row      record;
  v_wait     integer;
  v_part     integer;
  v_eligible boolean;
  v_expires  timestamptz;
  v_resend   timestamptz;
BEGIN
  IF p_client NOT IN ('android', 'windows') THEN
    RAISE EXCEPTION 'INVALID_REQUEST';
  END IF;
  -- The phone lock first (code_send_wait takes the same one), so a replay and an insert for one phone are one step.
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('code:phone:' || p_phone, 0));

  -- 1. Replay: the same key for the same phone and client answers the same challenge and sends nothing.
  SELECT c.id, c.phone_e164, c.client, c.expires_at, c.resend_after INTO v_row
    FROM app.phone_challenges c
   WHERE c.install_id = p_install AND c.client_key = p_client_key AND c.purpose = 'sign_in';
  IF FOUND THEN
    IF v_row.phone_e164 <> p_phone OR v_row.client <> p_client THEN
      RAISE EXCEPTION 'IDEMPOTENCY_CONFLICT';
    END IF;
    RETURN QUERY SELECT v_row.id, v_row.expires_at, v_row.resend_after, 0, false;
    RETURN;
  END IF;

  -- 2-4. The hourly cap per phone, the failed-check cap per phone, and the wait between two requests of one install.
  v_wait := app.code_send_wait(NULL, 'sign_in', p_phone, p_max_hour);
  v_wait := GREATEST(v_wait, app.phone_failed_check_wait(p_phone, p_max_failed, false));
  SELECT COALESCE(pg_catalog.ceil(pg_catalog.date_part(
           'epoch', pg_catalog.max(c.created_at + p_resend) - pg_catalog.now())), 0)::integer
    INTO v_part
    FROM app.phone_challenges c
   WHERE c.purpose = 'sign_in' AND c.phone_e164 = p_phone AND c.install_id = p_install
     AND c.created_at + p_resend > pg_catalog.now();
  v_wait := GREATEST(v_wait, v_part);

  -- 5. A limit holds.
  IF v_wait > 0 THEN
    RETURN QUERY SELECT NULL::uuid, NULL::timestamptz, NULL::timestamptz, v_wait, false;
    RETURN;
  END IF;

  -- 6. Eligibility, decided after every limit. The decoy is the digest of a value no six-digit input can equal.
  v_eligible := app.sign_in_code_eligible(p_phone, p_client);
  BEGIN
    INSERT INTO app.phone_challenges AS c
      (id, account_id, session_id, purpose, phone_e164, install_id, client, client_key, ip_digest, code_digest,
       expires_at, resend_after)
    VALUES (p_challenge_id, NULL, NULL, 'sign_in', p_phone, p_install, p_client, p_client_key, p_ip_digest,
            CASE WHEN v_eligible THEN p_code_digest ELSE p_decoy_digest END,
            pg_catalog.now() + p_ttl, pg_catalog.now() + p_resend)
    RETURNING c.expires_at, c.resend_after INTO v_expires, v_resend;
  EXCEPTION WHEN unique_violation THEN
    -- The same key raced in with another phone (which holds another lock).
    RAISE EXCEPTION 'IDEMPOTENCY_CONFLICT';
  END;
  RETURN QUERY SELECT p_challenge_id, v_expires, v_resend, 0, v_eligible;
END
$$;
REVOKE ALL ON FUNCTION app.sign_in_code_start(uuid, text, text, uuid, text, bytea, bytea, bytea, interval, interval, integer, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.sign_in_code_start(uuid, text, text, uuid, text, bytea, bytea, bytea, interval, interval, integer, integer) TO app_api;

-- Counts one code check on an install's open sign-in challenge and returns its stored digest for the caller to
-- compare. A phone paused by the failed-check cap gets (null, phone, client, wait) and nothing is counted. The
-- conditional update is the per-challenge cap: concurrent checks queue on the row, so at most max_attempts get through.
CREATE FUNCTION app.sign_in_code_attempt(p_challenge uuid, p_install uuid, p_max_failed integer)
RETURNS TABLE (code_digest bytea, phone_e164 text, client text, wait_seconds integer)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_phone  text;
  v_row    record;
  v_wait   integer;
  v_digest bytea;
BEGIN
  -- phone_e164 never changes (the guard), so it can be read before the lock.
  SELECT c.phone_e164 INTO v_phone
    FROM app.phone_challenges c
   WHERE c.id = p_challenge AND c.purpose = 'sign_in' AND c.install_id = p_install;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'CHALLENGE_INVALID';
  END IF;

  -- Takes the per-phone lock, held to the end of the transaction: the cap check and the increment are one step.
  v_wait := app.phone_failed_check_wait(v_phone, p_max_failed, false);

  SELECT c.client, c.state, c.consumed_at, c.expires_at INTO v_row
    FROM app.phone_challenges c
   WHERE c.id = p_challenge AND c.purpose = 'sign_in' AND c.install_id = p_install
     FOR UPDATE;
  IF NOT FOUND OR v_row.state <> 'open' OR v_row.consumed_at IS NOT NULL THEN
    RAISE EXCEPTION 'CHALLENGE_INVALID';
  END IF;
  IF v_row.expires_at <= pg_catalog.now() THEN
    RAISE EXCEPTION 'CHALLENGE_EXPIRED';
  END IF;
  IF v_wait > 0 THEN
    RETURN QUERY SELECT NULL::bytea, v_phone, v_row.client, v_wait;
    RETURN;
  END IF;

  UPDATE app.phone_challenges c
     SET attempts = c.attempts + 1
   WHERE c.id = p_challenge AND c.purpose = 'sign_in' AND c.install_id = p_install
     AND c.state = 'open' AND c.consumed_at IS NULL AND c.expires_at > pg_catalog.now()
     AND c.attempts < c.max_attempts
  RETURNING c.code_digest INTO v_digest;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'CHALLENGE_INVALID';
  END IF;
  RETURN QUERY SELECT v_digest, v_phone, v_row.client, 0;
END
$$;
REVOKE ALL ON FUNCTION app.sign_in_code_attempt(uuid, uuid, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.sign_in_code_attempt(uuid, uuid, integer) TO app_api;

-- 4. Public limits ----------------------------------------------------------------------------------------------

CREATE TABLE app.public_limit_events (
  id     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  bucket text NOT NULL,
  key    bytea NOT NULL,
  at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX public_limit_events_bucket_key_at_idx ON app.public_limit_events (bucket, key, at);
CREATE INDEX public_limit_events_at_idx ON app.public_limit_events (at);

ALTER TABLE app.public_limit_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.public_limit_events FORCE ROW LEVEL SECURITY;
-- No policy and no table grant: the API reaches the table only through the SECURITY DEFINER functions below.
REVOKE ALL ON app.public_limit_events FROM PUBLIC;
REVOKE ALL ON app.public_limit_events FROM app_api;

-- Takes one event from the bucket for the key, or answers the seconds until the (n - m + 1)th oldest counted event
-- ages out (0 = taken). A maximum of 0 answers the whole window.
CREATE FUNCTION app.public_limit_take(p_bucket text, p_key bytea, p_max integer, p_window interval) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_n    integer;
  v_wait integer;
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('limit:' || p_bucket || ':' || pg_catalog.encode(p_key, 'hex'), 0));

  SELECT pg_catalog.count(*)::integer INTO v_n
    FROM app.public_limit_events e
   WHERE e.bucket = p_bucket AND e.key = p_key AND e.at > pg_catalog.now() - p_window;
  IF v_n >= p_max THEN
    SELECT pg_catalog.ceil(pg_catalog.date_part('epoch', w.at + p_window - pg_catalog.now()))::integer
      INTO v_wait
      FROM (
        SELECT e.at, pg_catalog.row_number() OVER (ORDER BY e.at, e.id) AS rn
          FROM app.public_limit_events e
         WHERE e.bucket = p_bucket AND e.key = p_key AND e.at > pg_catalog.now() - p_window
      ) w
     WHERE w.rn = v_n - p_max + 1;
    RETURN GREATEST(1, COALESCE(v_wait, pg_catalog.ceil(pg_catalog.date_part('epoch', p_window))::integer));
  END IF;

  INSERT INTO app.public_limit_events (bucket, key) VALUES (p_bucket, p_key);
  RETURN 0;
END
$$;
REVOKE ALL ON FUNCTION app.public_limit_take(text, bytea, integer, interval) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.public_limit_take(text, bytea, integer, interval) TO app_api;

-- A budget rather than a limit: spends one event and answers the count in the window including it, or NULL at the
-- maximum (nothing inserted).
CREATE FUNCTION app.public_limit_spend(p_bucket text, p_key bytea, p_max integer, p_window interval) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_n integer;
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('limit:' || p_bucket || ':' || pg_catalog.encode(p_key, 'hex'), 0));

  SELECT pg_catalog.count(*)::integer INTO v_n
    FROM app.public_limit_events e
   WHERE e.bucket = p_bucket AND e.key = p_key AND e.at > pg_catalog.now() - p_window;
  IF v_n >= p_max THEN
    RETURN NULL;
  END IF;

  INSERT INTO app.public_limit_events (bucket, key) VALUES (p_bucket, p_key);
  RETURN v_n + 1;
END
$$;
REVOKE ALL ON FUNCTION app.public_limit_spend(text, bytea, integer, interval) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.public_limit_spend(text, bytea, integer, interval) TO app_api;

-- Worker only: removes events older than the longest window (24 hours), at most p_limit at a time.
CREATE FUNCTION app.public_limit_sweep(p_limit integer) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_removed integer;
BEGIN
  IF session_user <> 'app_worker_authenticator' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'FORBIDDEN';
  END IF;
  DELETE FROM app.public_limit_events e
   WHERE e.id IN (SELECT o.id FROM app.public_limit_events o
                   WHERE o.at < pg_catalog.now() - interval '24 hours'
                   ORDER BY o.at LIMIT p_limit);
  GET DIAGNOSTICS v_removed = ROW_COUNT;
  RETURN v_removed;
END
$$;
REVOKE ALL ON FUNCTION app.public_limit_sweep(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.public_limit_sweep(integer) TO app_worker, app_api;
