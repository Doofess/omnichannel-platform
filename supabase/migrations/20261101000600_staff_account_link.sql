-- Plan 30, Task 8 (D306, D167): an `invited` staff row, which a manager creates with the phone they recorded, is
-- linked to the account that verifies that phone, by the WhatsApp code (app.complete_phone_attach) or at the desk
-- (app.desk_request_approve), in the same transaction. An account that has already verified the phone is linked when
-- the row is created (app.link_staff_for_phone, called by the API after the grants are written).
--
-- Rules (D306): only `invited` rows link; a `disabled` row is never reactivated this way, and an `active` unlinked
-- row (operator SQL) is left as it is. A row with that phone already linked to a different account refuses the
-- whole operation with STAFF_PHONE_TAKEN (P0001): the phone is not verified either. An account holds at most one staff
-- row per organization (staff_members_org_account_key); a link that would break that is STAFF_PHONE_TAKEN as well,
-- not a raw 23505.

-- The worker. p_org null links across organizations (a verified phone belongs to one person, whichever organizations
-- recorded it); p_org set limits the link to that organization (the create-time call). Returns the rows linked.
--
-- rls.test.ts requires every function of schema app to be executable by app_api, so the worker cannot be owner-only.
-- It is safe to expose instead: it does nothing unless p_account is an enabled account whose verified phone IS p_phone,
-- and then it only brings the invited rows of that phone to the state the rules above give them. Calling it directly
-- can neither link an account to a phone it has not verified nor change any other row. Callers hold the per-phone
-- advisory lock (lock order of .claude/rules/migrations.md); the staff rows are locked here in id order.
CREATE FUNCTION app.link_staff_rows(p_account uuid, p_phone text, p_org uuid) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  r        record;
  v_n      integer := 0;
  v_name   text;
BEGIN
  IF p_account IS NULL OR p_phone IS NULL THEN
    RETURN 0;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM app.app_accounts a
                  WHERE a.id = p_account AND a.verified_phone_e164 = p_phone AND a.access_state = 'enabled') THEN
    RETURN 0;
  END IF;
  FOR r IN
    SELECT sm.id, sm.organization_id, sm.account_id, sm.state
      FROM app.staff_members sm
     WHERE sm.phone_e164 = p_phone AND (p_org IS NULL OR sm.organization_id = p_org)
     ORDER BY sm.id
       FOR UPDATE
  LOOP
    IF r.account_id IS NOT NULL THEN
      IF r.account_id <> p_account THEN
        RAISE EXCEPTION 'STAFF_PHONE_TAKEN';
      END IF;
      CONTINUE;
    END IF;
    IF r.state <> 'invited' THEN
      CONTINUE;
    END IF;
    BEGIN
      UPDATE app.staff_members SET account_id = p_account, state = 'active' WHERE id = r.id;
    EXCEPTION WHEN unique_violation THEN
      GET STACKED DIAGNOSTICS v_name = CONSTRAINT_NAME;
      IF v_name = 'staff_members_org_account_key' THEN
        RAISE EXCEPTION 'STAFF_PHONE_TAKEN';
      END IF;
      RAISE;
    END;
    -- One audit row per branch where the person holds a live grant (the branch managers read their branch's rows).
    -- No grant anywhere: no branch to file it under, so none is written. The payload carries no phone.
    INSERT INTO app.audit_log
      (organization_id, branch_id, subject_kind, subject_id, action, actor_user_id, actor_role, actor_session_id,
       before_redacted, after_redacted)
    SELECT r.organization_id, g.branch_id, 'staff', r.id, 'staff.linked', app.ctx_account(), 'system',
           app.ctx_session(), pg_catalog.jsonb_build_object('state', 'invited'),
           pg_catalog.jsonb_build_object('state', 'active', 'account_id', p_account)
      FROM (SELECT DISTINCT g2.branch_id FROM app.staff_role_grants g2
             WHERE g2.organization_id = r.organization_id AND g2.staff_id = r.id AND g2.revoked_at IS NULL) g;
    v_n := v_n + 1;
  END LOOP;
  RETURN v_n;
END
$$;

-- Across organizations: what the two phone-verifying functions below call.
CREATE FUNCTION app.link_staff_by_phone(p_account uuid, p_phone text) RETURNS integer
LANGUAGE sql SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT app.link_staff_rows(p_account, p_phone, NULL)
$$;

-- Create time: the API calls it after it has written the grants of a staff row. The caller must hold staff.admin; only
-- the rows of the caller's organization are linked, and only to an enabled account that has itself verified p_phone.
-- The per-phone advisory lock is taken here too (the API takes it first, before it locks the staff row, so it never
-- waits for it in the reverse order of an attach), which serializes this with a concurrent attach of the same phone:
-- whichever commits second sees the other's row or phone, so a link is never missed.
CREATE FUNCTION app.link_staff_for_phone(p_phone text) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_account uuid;
BEGIN
  IF NOT app.actor_can('staff.admin') THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'FORBIDDEN';
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('phone:' || p_phone, 0));
  SELECT a.id INTO v_account
    FROM app.app_accounts a
   WHERE a.verified_phone_e164 = p_phone AND a.access_state = 'enabled'
   ORDER BY a.id
   LIMIT 1;
  IF v_account IS NULL THEN
    RETURN 0;
  END IF;
  RETURN app.link_staff_rows(v_account, p_phone, app.ctx_org());
END
$$;

REVOKE ALL ON FUNCTION app.link_staff_rows(uuid, text, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.link_staff_by_phone(uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.link_staff_for_phone(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.link_staff_rows(uuid, text, uuid) TO app_api;
GRANT EXECUTE ON FUNCTION app.link_staff_by_phone(uuid, text) TO app_api;
GRANT EXECUTE ON FUNCTION app.link_staff_for_phone(text) TO app_api;

-- app.complete_phone_attach: the latest body (20261028000100_desktop_devices.sql), plus the one PERFORM after the
-- statement that sets the account's verified phone.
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
  -- D306: the staff rows that recorded this phone are linked to the account that has now verified it. A row linked to
  -- another account raises STAFF_PHONE_TAKEN and rolls back the whole attach.
  PERFORM app.link_staff_by_phone(app.ctx_account(), v_phone);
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

-- app.desk_request_approve(uuid, uuid, uuid): the latest body (20261101000200_permission_functions.sql), plus the one
-- PERFORM after step 10, the statement that sets the account's verified phone.
CREATE OR REPLACE FUNCTION app.desk_request_approve(p_request uuid, p_member uuid, p_staff uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  -- 1. A role holding members.desk_verify, with write access in this branch.
  IF NOT app.actor_can('members.desk_verify') THEN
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
  -- D306: the invited staff rows that recorded this phone are linked to the account. Both subjects, member and staff,
  -- verify the same phone, so this one call serves every path. STAFF_PHONE_TAKEN rolls back the approval.
  PERFORM app.link_staff_by_phone(v_req.account_id, v_req.phone_e164);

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
$function$;
