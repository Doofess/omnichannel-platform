-- Review minors on the desk verification path.
--   1. One phone, one holder: approval and phone attach both take pg_advisory_xact_lock('phone:' || phone) before
--      reading or writing the account phone, and attach re-checks "held elsewhere" under it (PHONE_ALREADY_BOUND).
--      Lock order everywhere: phone, then the account's request rows, then the account row, then the registry
--      row, member and staff member (approve reads its request's phone without a lock first, to take the phone lock).
--   2. Expiry: an open desk request is valid for 24 hours (the interval below, in every function that reads one).
--      A stale open row is simply treated as absent; opening a new request or a successful attach withdraws it.
--   3. Withdraw answers DESK_REQUEST_CLOSED when the account has no (live) open request.
--   4. app.account_phone_proven(): the session's revision is current, OR an approved desk request produced the
--      account's current revision for its verified phone. The member-binding clause is gone: a binding is admission,
--      not proof of the phone on a given session. Plan-12 approvals did not store the revision, so they are
--      backfilled below.
--   5. app.desk_request_mine() also reports a request declined within the last 24 hours.

-- Plan-12 desk approvals have no stored proof revision. Where the account still verifies the request's phone, the
-- approval is the proof of the account's current revision. Idempotent.
-- backfill:begin
UPDATE app.desk_verification_requests r
   SET phone_proof_revision = a.phone_proof_revision
  FROM app.app_accounts a
 WHERE a.id = r.account_id
   AND r.state = 'approved'
   AND r.phone_proof_revision IS NULL
   AND a.verified_phone_e164 = r.phone_e164;
-- backfill:end

-- Phone proof ---------------------------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION app.account_phone_proven() RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_account uuid := app.ctx_account();
  v_session uuid := app.ctx_session();
  v_proven  boolean;
BEGIN
  IF v_account IS NULL OR v_session IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED';
  END IF;
  SELECT a.phone_verified_at IS NOT NULL
         AND (s.phone_proof_revision = a.phone_proof_revision
              OR EXISTS (SELECT 1 FROM app.desk_verification_requests r
                          WHERE r.account_id = a.id AND r.state = 'approved'
                            AND r.phone_proof_revision = a.phone_proof_revision
                            AND r.phone_e164 = a.verified_phone_e164))
    INTO v_proven
    FROM app.app_accounts a
    JOIN app.session_access s ON s.account_id = a.id AND s.id = v_session
   WHERE a.id = v_account;
  RETURN COALESCE(v_proven, false);
END
$$;

-- The member's side ---------------------------------------------------------------------------------------------

-- The caller's open request becomes withdrawn. A request that is not open (decided, withdrawn, expired, or decided
-- while this call waited for its row) is DESK_REQUEST_CLOSED.
CREATE OR REPLACE FUNCTION app.desk_request_withdraw() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_account uuid := app.ctx_account();
  v_n       integer;
BEGIN
  IF v_account IS NULL OR NOT app.actor_session_ok() THEN
    RAISE EXCEPTION 'UNAUTHENTICATED';
  END IF;
  UPDATE app.desk_verification_requests
     SET state = 'withdrawn'
   WHERE account_id = v_account AND state = 'open'
     AND created_at > pg_catalog.now() - interval '24 hours';
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n = 0 THEN
    RAISE EXCEPTION 'DESK_REQUEST_CLOSED';
  END IF;
END
$$;

-- The caller's latest request while the account has no verified phone: {state:'open', ...} while it is open and
-- under 24 hours old, {state:'declined', decided_at} when it was declined within the last 24 hours; NULL otherwise.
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
  IF v_r.state = 'declined' AND v_r.decided_at > pg_catalog.now() - interval '24 hours' THEN
    RETURN pg_catalog.jsonb_build_object('state', 'declined', 'decided_at', v_r.decided_at);
  END IF;
  RETURN NULL;
END
$$;

-- The staff side -------------------------------------------------------------------------------------------------

-- As in 20261024000200, plus: requests older than 24 hours are not listed.
CREATE OR REPLACE FUNCTION app.desk_requests_open()
RETURNS TABLE (id uuid, phone_e164 text, requested_at timestamptz, reference text, member_id uuid, member_name text,
               staff_id uuid, staff_name text, version bigint)
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_role text := app.ctx_role();
BEGIN
  IF v_role IS NULL OR v_role NOT IN ('receptionist', 'manager') OR NOT app.actor_has_role(v_role) THEN
    RAISE EXCEPTION 'STAFF_GRANT_REQUIRED';
  END IF;
  RETURN QUERY
  SELECT r.id, r.phone_e164, r.created_at, upper(substr(replace(r.id::text, '-', ''), 1, 6)), m.id, c.display_name,
         s.id, s.display_name, r.version
    FROM app.desk_verification_requests r
    JOIN app.app_accounts a ON a.id = r.account_id
    LEFT JOIN app.phone_registry rg
           ON rg.organization_id = r.organization_id AND rg.branch_id = r.branch_id AND rg.phone_e164 = r.phone_e164
    LEFT JOIN app.member_records m
           ON m.organization_id = rg.organization_id AND m.branch_id = rg.branch_id AND m.id = rg.member_id
          AND m.admission_state = 'registered'
    LEFT JOIN app.customers c ON c.organization_id = m.organization_id AND c.id = m.customer_id
    LEFT JOIN LATERAL (
      SELECT sm.id, sm.display_name
        FROM app.staff_members sm
       WHERE sm.organization_id = r.organization_id
         AND sm.phone_e164 = r.phone_e164
         AND sm.state = 'active'
         AND (sm.account_id IS NULL OR sm.account_id = r.account_id)
         AND EXISTS (SELECT 1 FROM app.staff_role_grants g
                      WHERE g.organization_id = sm.organization_id AND g.branch_id = r.branch_id
                        AND g.staff_id = sm.id AND g.revoked_at IS NULL)
       ORDER BY sm.id
       LIMIT 1
    ) s ON true
   WHERE r.organization_id = app.ctx_org()
     AND r.branch_id = app.ctx_branch()
     AND r.state = 'open'
     AND r.created_at > pg_catalog.now() - interval '24 hours'
     AND a.verified_phone_e164 IS NULL
     AND a.access_state = 'enabled'
   ORDER BY r.created_at, r.id;
END
$$;

-- As in 20261024000200, plus: the phone lock before the account is read or written, and an expired request is
-- DESK_REQUEST_CLOSED.
CREATE OR REPLACE FUNCTION app.desk_request_approve(p_request uuid, p_member uuid, p_staff uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_role       text := app.ctx_role();
  v_org        uuid := app.ctx_org();
  v_branch     uuid := app.ctx_branch();
  v_staff      uuid;
  v_phone      text;
  v_req        record;
  v_acc        record;
  v_reg        record;
  v_member     record;
  v_cur_member uuid;
  v_cur_staff  uuid;
  v_rev        bigint;
BEGIN
  -- 1. Receptionist or manager with write access in this branch.
  IF v_role IS NULL OR v_role NOT IN ('receptionist', 'manager') OR NOT app.actor_has_role(v_role, true) THEN
    RAISE EXCEPTION 'STAFF_GRANT_REQUIRED';
  END IF;
  v_staff := app.actor_staff_id();

  -- 2. The request's phone (immutable), read without a lock so that the phone lock comes first in the lock order.
  SELECT r.phone_e164 INTO v_phone
    FROM app.desk_verification_requests r
   WHERE r.id = p_request AND r.organization_id = v_org AND r.branch_id = v_branch AND r.state = 'open'
     AND r.created_at > pg_catalog.now() - interval '24 hours';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'DESK_REQUEST_CLOSED';
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('phone:' || v_phone, 0));

  -- 3. The request, now locked (a concurrent approval queues here and finds it decided). Nobody approves their own.
  SELECT r.id, r.account_id, r.phone_e164 INTO v_req
    FROM app.desk_verification_requests r
   WHERE r.id = p_request AND r.organization_id = v_org AND r.branch_id = v_branch AND r.state = 'open'
     AND r.created_at > pg_catalog.now() - interval '24 hours'
     FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'DESK_REQUEST_CLOSED';
  END IF;
  IF v_req.account_id = app.ctx_account() THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  -- 4. The account. The code arrived meanwhile (or the account was disabled or locked): nothing left to approve.
  SELECT a.verified_phone_e164, a.access_state INTO v_acc
    FROM app.app_accounts a WHERE a.id = v_req.account_id FOR UPDATE;
  IF v_acc.verified_phone_e164 IS NOT NULL OR v_acc.access_state <> 'enabled' THEN
    RAISE EXCEPTION 'DESK_REQUEST_CLOSED';
  END IF;

  -- 5. A staff member recorded with this phone is linked to a different account: that account owns the phone.
  IF EXISTS (SELECT 1 FROM app.staff_members sm
              WHERE sm.organization_id = v_org AND sm.phone_e164 = v_req.phone_e164 AND sm.state = 'active'
                AND sm.account_id IS NOT NULL AND sm.account_id <> v_req.account_id
                AND EXISTS (SELECT 1 FROM app.staff_role_grants g
                             WHERE g.organization_id = sm.organization_id AND g.branch_id = v_branch
                               AND g.staff_id = sm.id AND g.revoked_at IS NULL)) THEN
    RAISE EXCEPTION 'PHONE_ALREADY_BOUND';
  END IF;

  -- 6. The current subjects: the registered member, then the staff member (locked in that order).
  SELECT rg.id, rg.member_id, rg.revision INTO v_reg
    FROM app.phone_registry rg
   WHERE rg.organization_id = v_org AND rg.branch_id = v_branch AND rg.phone_e164 = v_req.phone_e164
     FOR UPDATE;
  IF FOUND THEN
    SELECT m.id, m.admission_state INTO v_member
      FROM app.member_records m
     WHERE m.organization_id = v_org AND m.branch_id = v_branch AND m.id = v_reg.member_id
       FOR UPDATE;
    IF v_member.admission_state = 'registered' THEN
      v_cur_member := v_member.id;
    END IF;
  END IF;
  SELECT sm.id INTO v_cur_staff
    FROM app.staff_members sm
   WHERE sm.organization_id = v_org
     AND sm.phone_e164 = v_req.phone_e164
     AND sm.state = 'active'
     AND (sm.account_id IS NULL OR sm.account_id = v_req.account_id)
     AND EXISTS (SELECT 1 FROM app.staff_role_grants g
                  WHERE g.organization_id = sm.organization_id AND g.branch_id = v_branch
                    AND g.staff_id = sm.id AND g.revoked_at IS NULL)
   ORDER BY sm.id
   LIMIT 1
     FOR UPDATE OF sm;

  -- 7. Neither a registered member nor a staff member for the phone.
  IF v_cur_member IS NULL AND v_cur_staff IS NULL THEN
    RAISE EXCEPTION 'PHONE_NOT_REGISTERED';
  END IF;
  -- 8. The staff member approves the people they were shown, not whoever the records name now.
  IF p_member IS DISTINCT FROM v_cur_member OR p_staff IS DISTINCT FROM v_cur_staff THEN
    RAISE EXCEPTION 'VERSION_CONFLICT';
  END IF;

  -- 9. Another enabled account holds the number, as a verified phone or in a live binding (under the phone lock).
  IF EXISTS (SELECT 1 FROM app.app_accounts a
              WHERE a.verified_phone_e164 = v_req.phone_e164 AND a.id <> v_req.account_id
                AND a.access_state <> 'disabled')
     OR EXISTS (SELECT 1 FROM app.member_auth_bindings b
                  JOIN app.app_accounts a ON a.id = b.account_id
                 WHERE b.verified_phone_e164 = v_req.phone_e164 AND b.account_id <> v_req.account_id
                   AND b.revoked_at IS NULL AND a.access_state <> 'disabled') THEN
    RAISE EXCEPTION 'PHONE_ALREADY_BOUND';
  END IF;

  -- 10. The account's verified phone.
  UPDATE app.app_accounts
     SET verified_phone_e164 = v_req.phone_e164, phone_verified_at = pg_catalog.now(),
         phone_proof_revision = phone_proof_revision + 1
   WHERE id = v_req.account_id
  RETURNING phone_proof_revision INTO v_rev;

  -- 11. The binding, for a member subject. A live binding of the member or of the account in this branch is a
  -- conflict. A staff subject is never linked here.
  IF v_cur_member IS NOT NULL THEN
    BEGIN
      INSERT INTO app.member_auth_bindings
        (organization_id, branch_id, member_id, account_id, verified_phone_e164, phone_proof_revision,
         registry_revision, bound_at)
      VALUES (v_org, v_branch, v_cur_member, v_req.account_id, v_req.phone_e164, v_rev, v_reg.revision,
              pg_catalog.now());
    EXCEPTION WHEN unique_violation THEN
      RAISE EXCEPTION 'IDENTITY_BINDING_CONFLICT';
    END;
  END IF;

  -- 12. The request.
  UPDATE app.desk_verification_requests
     SET state = 'approved', member_id = v_cur_member, phone_proof_revision = v_rev, decided_by_staff_id = v_staff,
         decided_role = v_role, decided_session_id = app.ctx_session(), decided_at = pg_catalog.now()
   WHERE id = v_req.id;

  -- 13. The audit rows name the approving staff member.
  IF v_cur_member IS NOT NULL THEN
    INSERT INTO app.admission_events
      (organization_id, branch_id, member_id, account_id, registry_id, event_kind, actor_role, actor_user_id,
       actor_staff_id, actor_session_id)
    VALUES (v_org, v_branch, v_cur_member, v_req.account_id, v_reg.id, 'desk_bind', v_role, app.ctx_account(),
            v_staff, app.ctx_session());
  END IF;
  IF v_cur_staff IS NOT NULL THEN
    INSERT INTO app.audit_log
      (organization_id, branch_id, subject_kind, subject_id, action, actor_user_id, actor_staff_id, actor_role,
       actor_session_id, after_redacted)
    VALUES (v_org, v_branch, 'staff_member', v_cur_staff, 'desk_phone_verified', app.ctx_account(), v_staff, v_role,
            app.ctx_session(),
            pg_catalog.jsonb_build_object('account_id', v_req.account_id, 'request_id', v_req.id,
                                          'phone_proof_revision', v_rev));
  END IF;

  RETURN pg_catalog.jsonb_build_object('state', 'approved', 'member_id', v_cur_member, 'staff_id', v_cur_staff);
END
$$;

-- As in 20261023000600, plus: an expired request is DESK_REQUEST_CLOSED.
CREATE OR REPLACE FUNCTION app.desk_request_decline(p_request uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_role   text := app.ctx_role();
  v_org    uuid := app.ctx_org();
  v_branch uuid := app.ctx_branch();
  v_staff  uuid;
  v_req    record;
BEGIN
  IF v_role IS NULL OR v_role NOT IN ('receptionist', 'manager') OR NOT app.actor_has_role(v_role, true) THEN
    RAISE EXCEPTION 'STAFF_GRANT_REQUIRED';
  END IF;
  v_staff := app.actor_staff_id();

  SELECT r.id, r.account_id INTO v_req
    FROM app.desk_verification_requests r
   WHERE r.id = p_request AND r.organization_id = v_org AND r.branch_id = v_branch AND r.state = 'open'
     AND r.created_at > pg_catalog.now() - interval '24 hours'
     FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'DESK_REQUEST_CLOSED';
  END IF;

  UPDATE app.desk_verification_requests
     SET state = 'declined', decided_by_staff_id = v_staff, decided_role = v_role,
         decided_session_id = app.ctx_session(), decided_at = pg_catalog.now()
   WHERE id = v_req.id;
  INSERT INTO app.admission_events
    (organization_id, branch_id, account_id, event_kind, actor_role, actor_user_id, actor_staff_id,
     actor_session_id)
  VALUES (v_org, v_branch, v_req.account_id, 'desk_decline', v_role, app.ctx_account(), v_staff,
          app.ctx_session());

  RETURN pg_catalog.jsonb_build_object('state', 'declined');
END
$$;

-- Phone attach --------------------------------------------------------------------------------------------------

-- As in 20261024000100, plus: the phone lock first; the account's open desk requests are locked before the account
-- row (as open and withdraw do); another enabled account's verified phone or live binding for the number is
-- PHONE_ALREADY_BOUND, judged under the lock; and a successful attach withdraws the account's open desk request.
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
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('phone:' || v_phone, 0));
  PERFORM 1 FROM app.desk_verification_requests r
   WHERE r.account_id = app.ctx_account() AND r.state = 'open' FOR UPDATE;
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
   WHERE account_id = app.ctx_account() AND state = 'open';
  RETURN v_revision;
END
$function$;
