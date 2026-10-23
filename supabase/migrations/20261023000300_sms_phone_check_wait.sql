-- Failed-check cap, second step (plan 11 review fix, D198): the same count also gates sends, and the wait is
-- coarsened. The first step (20261023000200) put the count inside app.sms_check_wait, which only the verify
-- path could reach; a paused number would still have been sent new, useless paid codes. The count now lives in
-- app.sms_phone_check_wait(phone, max), which both the send path (startChallenge, phone-attach only) and
-- app.sms_check_wait call.
--
-- What is counted: every code check on a phone-attach challenge for that phone in the last 24 hours that did not
-- end verified. Each such row weighs its `attempts`, and the attempt is counted before the provider is asked, so
-- in-flight, timed-out and provider-rate-limited checks and an approved check whose bind was refused all count.
-- A challenge that ended `verified` is left out, so a user who mistypes and then enters the right code is not
-- charged. Only phone-attach is counted: a staff step-up goes to a recorded staff phone and needs the staff
-- account's own session, so counting it would let anyone lock a staff member out of sign-in by guessing against
-- that number. Every challenge row counts whether or not a send went out, so the count and the answer are the
-- same for a registered and an unregistered number (D181).
--
-- Information released: the function is not an oracle by itself (sms_check_wait reads only the caller's own live
-- challenge), but any account can start a challenge for any number, so it can learn roughly how many checks
-- others made on that number in the last 24 hours (it never reveals whether the number is registered). That is an
-- accepted cost (D198). To limit the timing leak the wait is rounded UP to a whole hour, so Retry-After does not
-- show another account's exact challenge time.
--
-- The per-phone advisory lock is the one sms_issue_wait takes, held until the caller's transaction ends, so
-- concurrent checks for one number queue up and each sees the attempts of the one before it. The function is
-- VOLATILE because it takes that lock. With S counted checks and a cap of m, the wait ends when the oldest checks
-- have aged out far enough to bring the total back to m - 1: the first row, by (created_at, id), whose running sum
-- reaches S - m + 1.
CREATE FUNCTION app.sms_phone_check_wait(p_phone text, p_max integer) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_total bigint;
  v_secs  integer;
BEGIN
  IF NOT app.actor_session_ok() THEN
    RAISE EXCEPTION 'UNAUTHENTICATED';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('sms:phone:' || p_phone, 0));

  SELECT COALESCE(pg_catalog.sum(c.attempts), 0) INTO v_total
    FROM app.sms_challenges c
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
        FROM app.sms_challenges c
       WHERE c.phone_e164 = p_phone AND c.purpose = 'phone_attach' AND c.state <> 'verified'
         AND c.created_at > pg_catalog.now() - interval '24 hours'
    ) w
   WHERE w.running >= v_total - p_max + 1
   ORDER BY w.created_at, w.id
   LIMIT 1;
  -- Round up to a whole hour, at least one.
  RETURN GREATEST(3600, (pg_catalog.ceil(COALESCE(v_secs, 1) / 3600.0) * 3600)::integer);
END
$$;

-- The verify path: the caller's own live phone-attach challenge names the phone; for any other id it returns 0.
CREATE OR REPLACE FUNCTION app.sms_check_wait(p_challenge uuid, p_max integer) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_phone text;
BEGIN
  IF NOT app.actor_session_ok() THEN
    RAISE EXCEPTION 'UNAUTHENTICATED';
  END IF;

  SELECT c.phone_e164 INTO v_phone
    FROM app.sms_challenges c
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
  RETURN app.sms_phone_check_wait(v_phone, p_max);
END
$$;

REVOKE ALL ON FUNCTION app.sms_phone_check_wait(text, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.sms_phone_check_wait(text, integer) TO app_api;
