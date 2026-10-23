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

-- 2. The member's view of an expired request ---------------------------------------------------------------------

-- As in 20261024000300, plus: the latest request still 'open' but older than 24 hours reads as
-- {state:'expired', requested_at}, so the app can say why the member is back on the phone screen. A new request
-- (desk_request_open withdraws the stale one) or a successful attach replaces it.
CREATE OR REPLACE FUNCTION app.desk_request_mine() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_r record;
BEGIN
  IF app.ctx_account() IS NULL OR NOT app.actor_session_ok() THEN
    RAISE EXCEPTION 'UNAUTHENTICATED';
  END IF;
  SELECT r.id, r.state, r.branch_id, r.phone_e164, r.created_at, r.decided_at INTO v_r
    FROM app.desk_verification_requests r
    JOIN app.app_accounts a ON a.id = r.account_id
   WHERE r.account_id = app.ctx_account() AND a.verified_phone_e164 IS NULL
   ORDER BY r.created_at DESC, r.id DESC
   LIMIT 1;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  IF v_r.state = 'open' AND v_r.created_at > pg_catalog.now() - interval '24 hours' THEN
    RETURN pg_catalog.jsonb_build_object(
      'state', 'open', 'branch_id', v_r.branch_id, 'phone_e164', v_r.phone_e164, 'requested_at', v_r.created_at,
      'reference', upper(substr(replace(v_r.id::text, '-', ''), 1, 6)));
  END IF;
  IF v_r.state = 'open' THEN
    RETURN pg_catalog.jsonb_build_object('state', 'expired', 'requested_at', v_r.created_at);
  END IF;
  IF v_r.state = 'declined' AND v_r.decided_at > pg_catalog.now() - interval '24 hours' THEN
    RETURN pg_catalog.jsonb_build_object('state', 'declined', 'decided_at', v_r.decided_at);
  END IF;
  RETURN NULL;
END
$$;

REVOKE ALL ON FUNCTION app.desk_request_mine() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.desk_request_mine() TO app_api;

-- 3. Admission after a staff-only desk approval --------------------------------------------------------------------

-- As in 20261023000600, except for the session's phone proof: it is judged by app.account_phone_proven() (the
-- session carries the account's current revision, or an approved desk request produced it), which is what /me uses.
-- A staff-only approval writes no member binding, so the old "session revision = account revision" test sent that
-- session to PHONE_NOT_VERIFIED while /me said the phone was proven.
CREATE OR REPLACE FUNCTION app.admit_account(p_branch_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_account  uuid := app.ctx_account();
  v_session  uuid := app.ctx_session();
  v_org      uuid;
  v_wa       text;
  v_acc      record;
  v_reg      record;
  v_member   record;
  v_bound    uuid;
  v_active   boolean;
BEGIN
  IF v_account IS NULL OR v_session IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED';
  END IF;

  -- 1. The caller. A live session of this account at its current epoch; the access state is judged under the lock.
  PERFORM 1
    FROM app.session_access s
    JOIN app.app_accounts a ON a.id = s.account_id
   WHERE s.id = v_session
     AND s.account_id = v_account
     AND s.state = 'valid'
     AND s.expires_at > pg_catalog.now()
     AND s.security_epoch = a.security_epoch;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'UNAUTHENTICATED';
  END IF;

  SELECT a.access_state, a.verified_phone_e164, a.phone_verified_at, a.phone_proof_revision
    INTO v_acc
    FROM app.app_accounts a
   WHERE a.id = v_account
     FOR UPDATE;

  IF v_acc.access_state = 'recovery_locked' THEN
    RAISE EXCEPTION 'RECOVERY_IN_PROGRESS';
  END IF;
  IF NOT app.actor_session_ok() THEN
    RAISE EXCEPTION 'UNAUTHENTICATED';
  END IF;
  IF v_acc.phone_verified_at IS NULL OR v_acc.verified_phone_e164 IS NULL THEN
    RAISE EXCEPTION 'PHONE_NOT_VERIFIED';
  END IF;

  -- 2. This account already holds a live binding in the branch: admitted again, nothing written. This is judged
  -- before the session's phone proof, because a desk approval (D201) binds the account without a fresh proof on
  -- the member's existing sessions.
  SELECT b.member_id INTO v_bound
    FROM app.member_auth_bindings b
   WHERE b.branch_id = p_branch_id
     AND b.account_id = v_account AND b.revoked_at IS NULL;
  IF FOUND THEN
    SELECT m.active INTO v_active
      FROM app.member_records m
     WHERE m.branch_id = p_branch_id AND m.id = v_bound;
    SELECT b.whatsapp_phone_e164 INTO v_wa FROM app.branches b WHERE b.id = p_branch_id;
    RETURN pg_catalog.jsonb_build_object(
      'state', 'admitted', 'member_id', v_bound, 'member_active', v_active,
      'branch_whatsapp_phone_e164', v_wa);
  END IF;

  -- The proof must be the account's current one: on this session, or from the desk approval that produced it.
  IF NOT app.account_phone_proven() THEN
    RAISE EXCEPTION 'PHONE_NOT_VERIFIED';
  END IF;

  -- 3. Lock and look up. The organization comes from the branch.
  v_org := app.branch_org(p_branch_id);
  IF v_org IS NULL THEN
    RAISE EXCEPTION 'NOT_FOUND';
  END IF;
  SELECT b.whatsapp_phone_e164 INTO v_wa FROM app.branches b WHERE b.id = p_branch_id;

  SELECT r.id, r.member_id, r.revision
    INTO v_reg
    FROM app.phone_registry r
   WHERE r.organization_id = v_org
     AND r.branch_id = p_branch_id
     AND r.phone_e164 = v_acc.verified_phone_e164
     FOR UPDATE;

  -- No registry row: pending.
  IF NOT FOUND THEN
    INSERT INTO app.admission_events
      (organization_id, branch_id, account_id, event_kind, actor_role, actor_user_id, actor_session_id)
    VALUES (v_org, p_branch_id, v_account, 'pending_check', 'member', v_account, v_session);
    RETURN pg_catalog.jsonb_build_object('state', 'pending', 'branch_whatsapp_phone_e164', v_wa);
  END IF;

  SELECT m.id, m.active, m.admission_state
    INTO v_member
    FROM app.member_records m
   WHERE m.organization_id = v_org AND m.branch_id = p_branch_id AND m.id = v_reg.member_id
     FOR UPDATE;

  -- 4. This account's binding to this member was revoked: only the recovery flow (D097) re-admits.
  PERFORM 1
    FROM app.member_auth_bindings b
   WHERE b.organization_id = v_org AND b.branch_id = p_branch_id
     AND b.member_id = v_reg.member_id AND b.account_id = v_account AND b.revoked_at IS NOT NULL;
  IF FOUND THEN
    RETURN pg_catalog.jsonb_build_object('state', 'revoked', 'branch_whatsapp_phone_e164', v_wa);
  END IF;

  -- A revoked member is not bound by a fresh proof. The answer is pending, like an unlisted phone.
  IF v_member.admission_state <> 'registered' THEN
    INSERT INTO app.admission_events
      (organization_id, branch_id, member_id, account_id, registry_id, event_kind, actor_role, actor_user_id,
       actor_session_id)
    VALUES (v_org, p_branch_id, v_member.id, v_account, v_reg.id, 'pending_check', 'member', v_account, v_session);
    RETURN pg_catalog.jsonb_build_object('state', 'pending', 'branch_whatsapp_phone_e164', v_wa);
  END IF;

  -- 5. Bind. A concurrent claim on this phone queued on the registry row above; the live-binding unique
  -- indexes decide any remaining race. The error carries no id of the winner.
  BEGIN
    INSERT INTO app.member_auth_bindings
      (organization_id, branch_id, member_id, account_id, verified_phone_e164, phone_proof_revision,
       registry_revision, bound_at)
    VALUES (v_org, p_branch_id, v_member.id, v_account, v_acc.verified_phone_e164, v_acc.phone_proof_revision,
            v_reg.revision, pg_catalog.now());
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'IDENTITY_BINDING_CONFLICT';
  END;
  INSERT INTO app.admission_events
    (organization_id, branch_id, member_id, account_id, registry_id, event_kind, actor_role, actor_user_id,
     actor_session_id)
  VALUES (v_org, p_branch_id, v_member.id, v_account, v_reg.id, 'bind', 'member', v_account, v_session);

  RETURN pg_catalog.jsonb_build_object(
    'state', 'admitted', 'member_id', v_member.id, 'member_active', v_member.active,
    'branch_whatsapp_phone_e164', v_wa);
END
$$;

REVOKE ALL ON FUNCTION app.admit_account(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.admit_account(uuid) TO app_api;
