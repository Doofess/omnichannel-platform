-- Failed-check cap per phone number (plan 11, D198).
-- Seconds the caller must wait before another code check on this challenge (0 = allowed). The count is every
-- code check made in the last 24 hours against the challenge's phone number on phone-attach challenges that did
-- not end verified (in-flight, timed-out and provider-rate-limited checks and approved-but-refused binds included),
-- across all accounts and sessions: each such row weighs its `attempts`. A challenge that ended in
-- `verified` is left out, so a user who mistypes and then enters the right code is not charged. Only phone-attach
-- is counted: a staff step-up goes to a recorded staff phone and needs the staff account's own session, so
-- counting it would let anyone lock a staff member out of sign-in by guessing against that number. The same
-- result for a number that got a send and one that did not (D181), because every challenge row counts.
-- It takes a challenge id and reads only a challenge of the caller's own account and session that can still take
-- a check; for any other id it returns 0. It is not an oracle by itself, but any account can start a challenge for
-- any number and so learn roughly how many checks others made on it in the last 24 hours (an accepted cost, D198;
-- never whether the number is registered). Migration 20261023000300 moves the count into sms_phone_check_wait,
-- which the send path uses too, and rounds the wait up to a whole hour.
-- The per-phone advisory lock is the one sms_issue_wait takes, held until the caller's transaction ends, so
-- concurrent checks for one number queue up and each sees the attempts of the one before it. It is VOLATILE
-- because it takes that lock.
-- With S counted checks and a cap of m, the wait ends when the oldest checks have aged out far enough to bring
-- the total back to m - 1: the first row (by age) whose running sum reaches S - m + 1.
CREATE FUNCTION app.sms_check_wait(p_challenge uuid, p_max integer) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_phone text;
  v_total bigint;
  v_wait  integer;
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

  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('sms:phone:' || v_phone, 0));

  SELECT COALESCE(pg_catalog.sum(c.attempts), 0) INTO v_total
    FROM app.sms_challenges c
   WHERE c.phone_e164 = v_phone AND c.purpose = 'phone_attach' AND c.state <> 'verified'
     AND c.created_at > pg_catalog.now() - interval '24 hours';
  IF v_total < p_max THEN
    RETURN 0;
  END IF;

  SELECT GREATEST(1, pg_catalog.ceil(pg_catalog.date_part('epoch', w.created_at + interval '24 hours' - pg_catalog.now()))::integer)
    INTO v_wait
    FROM (
      SELECT c.created_at,
             pg_catalog.sum(c.attempts) OVER (ORDER BY c.created_at, c.id) AS running
        FROM app.sms_challenges c
       WHERE c.phone_e164 = v_phone AND c.purpose = 'phone_attach' AND c.state <> 'verified'
         AND c.created_at > pg_catalog.now() - interval '24 hours'
    ) w
   WHERE w.running >= v_total - p_max + 1
   ORDER BY w.running
   LIMIT 1;
  RETURN COALESCE(v_wait, 1);
END
$$;

REVOKE ALL ON FUNCTION app.sms_check_wait(uuid, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.sms_check_wait(uuid, integer) TO app_api;
