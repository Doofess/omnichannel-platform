-- Final review fixes for the phone sign-in server: a code sign-in registers a session only for an account that still
-- holds the challenge's phone, a correct code gives its attempt back, and numbers only demo organizations hold are sent
-- nothing unless the operator listed them.

-- 1. sign_in_complete re-checks the account ---------------------------------------------------------------------------

-- As in 20261107000200, plus: after the phone lock and the consume, the session is registered only for an enabled
-- account that still holds the challenge's phone (a manager's account_recover between sign_in_bind and the mint clears
-- it). The raise rolls the consume back, so the challenge stays open. desk_sign_in_complete checks the same.
CREATE OR REPLACE FUNCTION app.sign_in_complete(p_challenge uuid, p_account uuid, p_session uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_phone text;
BEGIN
  -- phone_e164 never changes (the guard), so it can be read before the lock.
  SELECT c.phone_e164 INTO v_phone
    FROM app.phone_challenges c
   WHERE c.id = p_challenge AND c.purpose = 'sign_in';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'CHALLENGE_INVALID';
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('phone:' || v_phone, 0));
  PERFORM app.sign_in_consume(p_challenge);
  IF NOT EXISTS (SELECT 1 FROM app.app_accounts a
                  WHERE a.id = p_account AND a.verified_phone_e164 = v_phone AND a.access_state = 'enabled'
                    FOR SHARE) THEN
    RAISE EXCEPTION 'CHALLENGE_INVALID';
  END IF;
  PERFORM app.session_register_for(p_account, p_session, 'code');
END
$$;

-- 2. A correct code gives its attempt back ------------------------------------------------------------------------------

-- sign_in_code_attempt counts a check before the API compares the code, and the challenge is verified only by
-- sign_in_consume. A correct code followed by an Auth or mint failure would therefore burn an attempt and add to the
-- phone's failed checks. The API now calls sign_in_code_matched when the code is right: the attempt is given back and the
-- challenge is marked, so sign_in_consume still accepts it with no attempt counted.
ALTER TABLE app.phone_challenges ADD COLUMN code_matched_at timestamptz;

-- Takes the lock sign_in_code_attempt takes (through phone_failed_check_wait), so the give-back and a concurrent check
-- of the same phone are one step. Never an error: no matching open challenge, or no attempt left to give back, is a no-op.
CREATE FUNCTION app.sign_in_code_matched(p_challenge uuid, p_install uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_phone text;
BEGIN
  -- phone_e164 never changes (the guard), so it can be read before the lock.
  SELECT c.phone_e164 INTO v_phone
    FROM app.phone_challenges c
   WHERE c.id = p_challenge AND c.purpose = 'sign_in' AND c.install_id = p_install;
  IF NOT FOUND THEN
    RETURN;
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('code:phone:' || v_phone, 0));
  UPDATE app.phone_challenges c
     SET attempts = c.attempts - 1,
         code_matched_at = COALESCE(c.code_matched_at, pg_catalog.now()),
         updated_at = pg_catalog.now()
   WHERE c.id = p_challenge AND c.purpose = 'sign_in' AND c.install_id = p_install
     AND c.state = 'open' AND c.consumed_at IS NULL AND c.attempts >= 1;
END
$$;
REVOKE ALL ON FUNCTION app.sign_in_code_matched(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.sign_in_code_matched(uuid, uuid) TO app_api;

-- As in 20261107000200, except the attempt condition: a counted attempt or a matched code.
CREATE OR REPLACE FUNCTION app.sign_in_consume(p_challenge uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_id uuid;
BEGIN
  SELECT c.id INTO v_id
    FROM app.phone_challenges c
   WHERE c.id = p_challenge AND c.purpose = 'sign_in' AND c.state = 'open' AND c.expires_at > pg_catalog.now()
     AND (c.attempts >= 1 OR c.code_matched_at IS NOT NULL) AND c.consumed_at IS NULL
     FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'CHALLENGE_INVALID';
  END IF;
  UPDATE app.phone_challenges c
     SET state = 'verified', consumed_at = pg_catalog.now(), updated_at = pg_catalog.now()
   WHERE c.id = v_id;
END
$$;

-- 3. Numbers only demo organizations hold are sent nothing unless the operator listed them -------------------------------

-- A demo organization's trainer (the store reviewers' shared login) holds members.register, so they can register any
-- number into the demo organization. Such a number must not be sent a real WhatsApp code to a stranger's phone.

-- True when at least one phone_registry or staff_members row holds the phone and every such row is in an is_demo
-- organization. DEFINER because app_api cannot read other organizations' rows.
CREATE FUNCTION app.phone_rows_all_demo(p_phone text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE((SELECT pg_catalog.bool_and(o.is_demo)
                     FROM (SELECT rg.organization_id FROM app.phone_registry rg WHERE rg.phone_e164 = p_phone
                           UNION ALL
                           SELECT sm.organization_id FROM app.staff_members sm WHERE sm.phone_e164 = p_phone) h
                     JOIN app.organizations o ON o.id = h.organization_id), false)
$$;
REVOKE ALL ON FUNCTION app.phone_rows_all_demo(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.phone_rows_all_demo(text) TO app_api;

-- As in 20261107000700, the inner part now being app.phone_rows_all_demo (the same result).
CREATE OR REPLACE FUNCTION app.sign_in_review_phone_ok(p_phone text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (SELECT 1 FROM app.review_phones rp WHERE rp.phone_e164 = p_phone)
     AND app.phone_rows_all_demo(p_phone)
$$;

-- As in 20261107000100, plus: a row in a demo organization grants eligibility only when the operator listed the number
-- in app.review_phones. The condition is on each eligibility-granting row (a registered member's registry row, an active
-- or invited staff row), not on the whole number, so a dead row in a real gym cannot hide a demo row. An ineligible
-- number already gets the decoy digest and the same answer, and nothing is sent.
CREATE OR REPLACE FUNCTION app.sign_in_code_eligible(p_phone text, p_client text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT (p_client = 'android' AND EXISTS (
            SELECT 1
              FROM app.phone_registry r
              JOIN app.member_records m
                ON m.organization_id = r.organization_id AND m.branch_id = r.branch_id AND m.id = r.member_id
              JOIN app.organizations o ON o.id = r.organization_id
             WHERE r.phone_e164 = p_phone AND m.admission_state = 'registered'
               AND (NOT o.is_demo OR EXISTS (SELECT 1 FROM app.review_phones rp WHERE rp.phone_e164 = p_phone))))
      OR (p_client IN ('android', 'windows') AND EXISTS (
            SELECT 1
              FROM app.staff_members sm
              JOIN app.organizations o ON o.id = sm.organization_id
             WHERE sm.phone_e164 = p_phone AND sm.state IN ('active', 'invited')
               AND (NOT o.is_demo OR EXISTS (SELECT 1 FROM app.review_phones rp WHERE rp.phone_e164 = p_phone))))
$$;

-- The old phone step's eligibility (20261101000610) with the same per-row rule and nothing else changed. No existing
-- organization is is_demo, so its behaviour does not change until the operator creates one.
CREATE OR REPLACE FUNCTION app.phone_code_eligible(p_phone text)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  IF NOT app.actor_session_ok() THEN
    RAISE EXCEPTION 'UNAUTHENTICATED';
  END IF;
  RETURN EXISTS (
           SELECT 1
             FROM app.phone_registry r
             JOIN app.member_records m
               ON m.organization_id = r.organization_id AND m.branch_id = r.branch_id AND m.id = r.member_id
             JOIN app.organizations o ON o.id = r.organization_id
            WHERE r.phone_e164 = p_phone AND m.admission_state = 'registered'
              AND (NOT o.is_demo OR EXISTS (SELECT 1 FROM app.review_phones rp WHERE rp.phone_e164 = p_phone)))
      OR EXISTS (
           SELECT 1
             FROM app.staff_members sm
             JOIN app.organizations o ON o.id = sm.organization_id
            WHERE sm.phone_e164 = p_phone AND sm.state IN ('active', 'invited')
              AND (NOT o.is_demo OR EXISTS (SELECT 1 FROM app.review_phones rp WHERE rp.phone_e164 = p_phone)));
END
$function$;
