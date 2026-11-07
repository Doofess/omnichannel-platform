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
