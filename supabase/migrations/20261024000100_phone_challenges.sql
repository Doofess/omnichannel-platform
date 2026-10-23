-- Channel-neutral verification names (D200-D202): the one-time code goes by WhatsApp, so nothing may be named
-- after SMS, and the staff step-up remnants (the per-sign-in staff code of D096) are gone.
-- The plan 12 migrations are live on staging and stay untouched; everything here is a rename, a redefinition of the
-- functions that named the old objects, or a removal. Grants survive ALTER ... RENAME; the redefinitions keep them.

-- 1. Step-up remnants -----------------------------------------------------------------------------------------
-- Staging still holds staff_step_up rows from before plan 12; they go before the narrower CHECKs.
DELETE FROM app.sms_challenges WHERE purpose = 'staff_step_up';
DELETE FROM app.auth_flow_contexts WHERE purpose = 'staff_step_up';

ALTER TABLE app.sms_challenges DROP CONSTRAINT sms_challenges_branch_for_step_up;
ALTER TABLE app.sms_challenges DROP CONSTRAINT sms_challenges_purpose_check;
ALTER TABLE app.sms_challenges ADD CONSTRAINT sms_challenges_purpose_check CHECK (purpose = 'phone_attach');

ALTER TABLE app.auth_flow_contexts DROP CONSTRAINT auth_flow_contexts_purpose_check;
ALTER TABLE app.auth_flow_contexts ADD CONSTRAINT auth_flow_contexts_purpose_check CHECK (purpose IN (
  'signup', 'signin', 'oauth', 'email_verification', 'password_reset', 'phone_attach',
  'method_link', 'passkey_enroll'));

-- Dropping the column drops its CHECK (session_access_staff_assurance_check) with it.
ALTER TABLE app.session_access DROP COLUMN staff_assurance;

DROP FUNCTION app.account_staff_phone(uuid);
DROP FUNCTION app.account_staff_grants(uuid);

-- 2. Renames --------------------------------------------------------------------------------------------------
ALTER TABLE app.sms_challenges RENAME TO phone_challenges;
-- Renaming a constraint also renames the index behind a primary key.
ALTER TABLE app.phone_challenges RENAME CONSTRAINT sms_challenges_pkey TO phone_challenges_pkey;
ALTER TABLE app.phone_challenges RENAME CONSTRAINT sms_challenges_account_id_fkey TO phone_challenges_account_id_fkey;
ALTER TABLE app.phone_challenges RENAME CONSTRAINT sms_challenges_branch_id_fkey TO phone_challenges_branch_id_fkey;
ALTER TABLE app.phone_challenges RENAME CONSTRAINT sms_challenges_session_id_fkey TO phone_challenges_session_id_fkey;
ALTER TABLE app.phone_challenges RENAME CONSTRAINT sms_challenges_attempts_check TO phone_challenges_attempts_check;
ALTER TABLE app.phone_challenges RENAME CONSTRAINT sms_challenges_max_attempts_check TO phone_challenges_max_attempts_check;
ALTER TABLE app.phone_challenges RENAME CONSTRAINT sms_challenges_phone_e164 TO phone_challenges_phone_e164;
ALTER TABLE app.phone_challenges RENAME CONSTRAINT sms_challenges_purpose_check TO phone_challenges_purpose_check;
ALTER TABLE app.phone_challenges RENAME CONSTRAINT sms_challenges_state_check TO phone_challenges_state_check;
ALTER TABLE app.phone_challenges RENAME CONSTRAINT sms_challenges_version_check TO phone_challenges_version_check;
ALTER INDEX app.sms_challenges_account_created_idx RENAME TO phone_challenges_account_created_idx;
ALTER INDEX app.sms_challenges_phone_created_idx RENAME TO phone_challenges_phone_created_idx;
ALTER INDEX app.sms_challenges_session_idx RENAME TO phone_challenges_session_idx;
ALTER TRIGGER sms_challenges_guard ON app.phone_challenges RENAME TO phone_challenges_guard;
ALTER TRIGGER sms_challenges_touch_version ON app.phone_challenges RENAME TO phone_challenges_touch_version;
ALTER POLICY sms_challenges_select ON app.phone_challenges RENAME TO phone_challenges_select;
ALTER POLICY sms_challenges_insert ON app.phone_challenges RENAME TO phone_challenges_insert;
ALTER POLICY sms_challenges_update ON app.phone_challenges RENAME TO phone_challenges_update;

ALTER FUNCTION app.sms_challenges_guard() RENAME TO phone_challenges_guard;
ALTER FUNCTION app.sms_check_wait(uuid, integer) RENAME TO code_check_wait;
ALTER FUNCTION app.sms_phone_check_wait(text, integer) RENAME TO code_phone_check_wait;
ALTER FUNCTION app.sms_issue_wait(text, text, integer) RENAME TO code_issue_wait;
-- Body names no old object, so the rename alone is enough.
ALTER FUNCTION app.phone_sms_eligible(text) RENAME TO phone_code_eligible;

-- 3. Bodies that named the old objects ------------------------------------------------------------------------
-- The advisory-lock keys change from 'sms:...' to 'code:...' in every function that takes them, so they still agree.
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
     OR NEW.session_id <> OLD.session_id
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
  SELECT a.verified_phone_e164 INTO v_held FROM app.app_accounts a WHERE a.id = app.ctx_account() FOR UPDATE;
  -- The lock may have waited behind a revoke or an epoch bump: judge the session again now that it is held.
  IF NOT app.actor_session_ok() THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'UNAUTHENTICATED';
  END IF;
  IF v_held IS NOT NULL AND v_held <> v_phone THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'PHONE_CHANGE_NOT_ALLOWED';
  END IF;
  UPDATE app.app_accounts
     SET verified_phone_e164 = v_phone, phone_verified_at = pg_catalog.now(),
         phone_proof_revision = phone_proof_revision + 1
   WHERE id = app.ctx_account()
  RETURNING phone_proof_revision INTO v_revision;
  UPDATE app.session_access
     SET phone_proof_revision = v_revision
   WHERE id = app.ctx_session() AND account_id = app.ctx_account();
  RETURN v_revision;
END
$function$;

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
     AND c.purpose = 'phone_attach'
     AND c.state = 'open'
     AND c.expires_at > pg_catalog.now()
     AND c.attempts < c.max_attempts;
  IF NOT FOUND THEN
    RETURN 0;
  END IF;
  RETURN app.code_phone_check_wait(v_phone, p_max);
END
$function$;

CREATE OR REPLACE FUNCTION app.code_issue_wait(p_purpose text, p_phone text, p_max integer)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_account uuid := app.ctx_account();
  v_wait    integer := 0;
  v_part    integer;
BEGIN
  IF NOT app.actor_session_ok() THEN
    RAISE EXCEPTION 'UNAUTHENTICATED';
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('code:account:' || v_account::text, 0));
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('code:phone:' || p_phone, 0));

  SELECT COALESCE(pg_catalog.ceil(pg_catalog.date_part('epoch', pg_catalog.max(c.resend_after) - pg_catalog.now())), 0)::integer
    INTO v_part
    FROM app.phone_challenges c
   WHERE c.account_id = v_account AND c.purpose = p_purpose AND c.resend_after > pg_catalog.now();
  v_wait := GREATEST(v_wait, v_part);

  -- Hourly caps: with n counted rows and a cap of m, the (n - m + 1)th oldest must age out first.
  SELECT COALESCE(pg_catalog.ceil(pg_catalog.date_part('epoch', w.at + interval '1 hour' - pg_catalog.now())), 0)::integer
    INTO v_part
    FROM (
      SELECT c.created_at AS at,
             pg_catalog.row_number() OVER (ORDER BY c.created_at) AS rn,
             pg_catalog.count(*) OVER () AS n
        FROM app.phone_challenges c
       WHERE c.account_id = v_account AND c.created_at > pg_catalog.now() - interval '1 hour'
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
$function$;

CREATE OR REPLACE FUNCTION app.code_phone_check_wait(p_phone text, p_max integer)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_total bigint;
  v_secs  integer;
BEGIN
  IF NOT app.actor_session_ok() THEN
    RAISE EXCEPTION 'UNAUTHENTICATED';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('code:phone:' || p_phone, 0));

  SELECT COALESCE(pg_catalog.sum(c.attempts), 0) INTO v_total
    FROM app.phone_challenges c
   WHERE c.phone_e164 = p_phone AND c.purpose = 'phone_attach' AND c.state <> 'verified'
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
       WHERE c.phone_e164 = p_phone AND c.purpose = 'phone_attach' AND c.state <> 'verified'
         AND c.created_at > pg_catalog.now() - interval '24 hours'
    ) w
   WHERE w.running >= v_total - p_max + 1
   ORDER BY w.created_at, w.id
   LIMIT 1;
  -- Round up to a whole hour, at least one.
  RETURN GREATEST(3600, (pg_catalog.ceil(COALESCE(v_secs, 1) / 3600.0) * 3600)::integer);
END
$function$;
