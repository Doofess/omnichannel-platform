-- Plan 13 fix pass.
--   1. app.complete_phone_attach withdraws only the open desk requests it locked. The final withdraw used to be
--      "every open request of the account", which could pick up a request opened (and then approved by staff) while
--      the attach waited for the account row: the attach held the account and waited for that request, the approval
--      held the request and waited for the account (40P01). A request opened after the attach's lock is left open;
--      that is harmless, because every reader and the approval already require the account to have no verified
--      phone (desk_requests_open, desk_request_mine, desk_request_approve step 4 -> DESK_REQUEST_CLOSED).
--   2. app.desk_request_mine reports an open request older than 24 hours as {state:'expired', requested_at}.
--   3. app.admit_account judges the session's phone proof with app.account_phone_proven(), so a staff-only desk
--      approval (no member binding) is accepted on the requesting session.

-- 1. Phone attach ------------------------------------------------------------------------------------------------

-- As in 20261024000300, except for the request withdrawal at the end.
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
  UPDATE app.desk_verification_requests
     SET state = 'withdrawn'
   WHERE id = ANY (COALESCE(v_requests, ARRAY[]::uuid[])) AND state = 'open';
  RETURN v_revision;
END
$function$;

REVOKE ALL ON FUNCTION app.complete_phone_attach(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.complete_phone_attach(uuid) TO app_api;
