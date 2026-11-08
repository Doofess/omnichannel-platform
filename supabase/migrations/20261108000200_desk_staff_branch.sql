-- Reception approval stays in the approver's branch; a Windows claim needs a live grant before the mint.
--
-- 1. desk_sign_in_approve (copied whole from 20261107000400_desk_sign_in.sql, the latest definition): the staff subject
--    must also be one the approver may act on, as in account_recover: a live grant in the approver's branch, or no live
--    grant anywhere (app.staff_in_actor_branch). A person with live grants only in another branch is refused with
--    PHONE_NOT_REGISTERED and the request stays open. Nothing else changes.
-- 2. desk_sign_in_bind (copied whole from 20261107000600_account_recovery.sql, the latest definition): it also reads the
--    request's client, and after the staff row is linked (step 5) a windows request whose account holds no live staff
--    grant raises STAFF_GRANT_REQUIRED. The API runs the bind before it mints, so the error rolls the bind back and
--    nothing is minted; the request stays approved until its 30 minutes end. Nothing else changes.
-- The lock order is unchanged: phone advisory lock, request row, account row, registry, member, staff rows.

-- Approves a sign_in request. The staff member types the reference shown on the person's screen, and names the people
-- they were shown: the registered member of the phone in this branch (p_member), and/or the staff member of this
-- organization recorded with the phone (p_staff) who is in the approver's branch (or has no live grant anywhere). A
-- Windows request needs the staff subject.
CREATE OR REPLACE FUNCTION app.desk_sign_in_approve(p_request uuid, p_reference text, p_member uuid, p_staff uuid) RETURNS jsonb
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
  v_cur_member uuid;
  v_cur_staff  uuid;
  v_holder     uuid;
BEGIN
  -- 1. A role holding members.desk_verify, with write access in this branch.
  IF NOT app.actor_can('members.desk_verify') THEN
    RAISE EXCEPTION 'STAFF_GRANT_REQUIRED';
  END IF;
  v_staff := app.actor_staff_id();

  -- 2. The request's phone (immutable), read without a lock so that the phone lock comes first in the lock order.
  SELECT r.phone_e164 INTO v_phone
    FROM app.desk_verification_requests r
   WHERE r.id = p_request AND r.organization_id = v_org AND r.branch_id = v_branch AND r.kind = 'sign_in'
     AND r.state = 'open' AND r.created_at > pg_catalog.now() - interval '24 hours';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'DESK_REQUEST_CLOSED';
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('phone:' || v_phone, 0));

  -- 3. The request, now locked (a concurrent approval queues here and finds it decided).
  SELECT r.id, r.client, r.phone_e164 INTO v_req
    FROM app.desk_verification_requests r
   WHERE r.id = p_request AND r.organization_id = v_org AND r.branch_id = v_branch AND r.kind = 'sign_in'
     AND r.state = 'open' AND r.created_at > pg_catalog.now() - interval '24 hours'
     FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'DESK_REQUEST_CLOSED';
  END IF;

  -- 4. The reference typed by the staff member matches the one on the person's screen (case does not matter).
  IF pg_catalog.upper(COALESCE(p_reference, ''))
     <> pg_catalog.upper(pg_catalog.substr(pg_catalog.replace(v_req.id::text, '-', ''), 1, 6)) THEN
    RAISE EXCEPTION 'DESK_REFERENCE_MISMATCH';
  END IF;

  -- 5. Nobody approves their own sign-in.
  IF EXISTS (SELECT 1 FROM app.staff_members sm WHERE sm.id = v_staff AND sm.phone_e164 = v_req.phone_e164)
     OR EXISTS (SELECT 1 FROM app.app_accounts a
                 WHERE a.id = app.ctx_account() AND a.verified_phone_e164 = v_req.phone_e164) THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  -- 6. The subjects, as they are now (locked for share, registry before member before staff). Every subject the staff
  -- member names must still be current, and at least one must be named.
  IF p_member IS NOT NULL THEN
    SELECT rg.member_id INTO v_cur_member
      FROM app.phone_registry rg
      JOIN app.member_records m
        ON m.organization_id = rg.organization_id AND m.branch_id = rg.branch_id AND m.id = rg.member_id
     WHERE rg.organization_id = v_org AND rg.branch_id = v_branch AND rg.phone_e164 = v_req.phone_e164
       AND rg.member_id = p_member AND m.admission_state = 'registered'
       FOR SHARE OF rg, m;
  END IF;
  IF p_staff IS NOT NULL THEN
    SELECT sm.id INTO v_cur_staff
      FROM app.staff_members sm
     WHERE sm.id = p_staff AND sm.organization_id = v_org AND sm.phone_e164 = v_req.phone_e164
       AND sm.state IN ('active', 'invited') AND app.staff_in_actor_branch(p_staff)
       FOR SHARE;
  END IF;
  IF (p_member IS NULL AND p_staff IS NULL)
     OR (p_member IS NOT NULL AND v_cur_member IS NULL)
     OR (p_staff IS NOT NULL AND v_cur_staff IS NULL) THEN
    RAISE EXCEPTION 'PHONE_NOT_REGISTERED';
  END IF;

  -- 7. A Windows session belongs to staff: a member alone is not enough.
  IF v_req.client = 'windows' AND v_cur_staff IS NULL THEN
    RAISE EXCEPTION 'STAFF_GRANT_REQUIRED';
  END IF;

  -- 8. The ceiling: the approver may not sign in a person whose grants reach further than their own.
  SELECT l.account_id INTO v_holder FROM app.sign_in_lookup(v_req.phone_e164) l;
  IF app.account_outranks(v_holder, v_req.phone_e164, v_org, v_role, v_staff) THEN
    RAISE EXCEPTION 'ROLE_GRANT_FORBIDDEN';
  END IF;

  -- 9. The decision.
  UPDATE app.desk_verification_requests r
     SET state = 'approved', member_id = v_cur_member, subject_staff_id = v_cur_staff, decided_by_staff_id = v_staff,
         decided_role = v_role, decided_session_id = app.ctx_session(), decided_at = pg_catalog.now()
   WHERE r.id = v_req.id;

  RETURN pg_catalog.jsonb_build_object('state', 'approved', 'member_id', v_cur_member, 'staff_id', v_cur_staff);
END
$$;

-- As in 20261107000600 (as in 20261107000400, revised: the desk_bind admission event), plus: the account that signs in at the desk with a
-- recovered number takes it as its verified phone and completes the recovery before the member is bound, so the binding
-- carries the new proof revision. The recovery request is locked ahead of the account row.
CREATE OR REPLACE FUNCTION app.desk_sign_in_bind(p_pickup_digest bytea, p_new_account uuid)
RETURNS TABLE (request_id uuid, account_id uuid)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
#variable_conflict use_column
DECLARE
  v_phone   text;
  v_req     record;
  v_holder  uuid;
  v_account uuid;
  v_state   text;
  v_reg     record;
  v_bound   uuid;
  v_rev     bigint;
BEGIN
  -- 1. The phone lock first, then the request.
  SELECT r.phone_e164 INTO v_phone
    FROM app.desk_verification_requests r
   WHERE r.kind = 'sign_in' AND r.pickup_digest = p_pickup_digest;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'DESK_REQUEST_CLOSED';
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('phone:' || v_phone, 0));

  -- 2. Approved, and not longer ago than 30 minutes.
  SELECT r.id, r.organization_id, r.branch_id, r.phone_e164, r.member_id, r.subject_staff_id, r.decided_role,
         r.decided_by_staff_id, r.decided_session_id, r.client
    INTO v_req
    FROM app.desk_verification_requests r
   WHERE r.kind = 'sign_in' AND r.pickup_digest = p_pickup_digest AND r.state = 'approved'
     AND r.decided_at > pg_catalog.now() - interval '30 minutes'
     FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'DESK_REQUEST_CLOSED';
  END IF;

  -- 3. The ceiling, against the grants the phone's staff rows and account hold now.
  SELECT l.account_id INTO v_holder FROM app.sign_in_lookup(v_req.phone_e164) l;
  IF app.account_outranks(v_holder, v_req.phone_e164, v_req.organization_id, v_req.decided_role,
                          v_req.decided_by_staff_id) THEN
    RAISE EXCEPTION 'ROLE_GRANT_FORBIDDEN';
  END IF;

  -- 4. The account, locked, and its state read again under the lock. A recovery that awaits this number is locked first.
  IF v_holder IS NOT NULL THEN
    PERFORM 1 FROM app.recovery_requests rr
      WHERE rr.state = 'awaiting_verification' AND rr.new_phone_e164 = v_req.phone_e164 FOR UPDATE;
    SELECT a.access_state INTO v_state FROM app.app_accounts a WHERE a.id = v_holder FOR UPDATE;
    IF v_state = 'disabled' THEN
      RAISE EXCEPTION 'ACCOUNT_DISABLED';
    ELSIF v_state = 'recovery_locked' THEN
      RAISE EXCEPTION 'RECOVERY_IN_PROGRESS';
    END IF;
    v_account := v_holder;
    PERFORM app.recovery_complete(v_req.phone_e164, v_account, false);
  ELSIF p_new_account IS NULL THEN
    RAISE EXCEPTION 'NOT_FOUND';
  ELSE
    INSERT INTO app.app_accounts (id, verified_phone_e164, phone_verified_at, phone_proof_revision)
    VALUES (p_new_account, v_req.phone_e164, pg_catalog.now(), 1);
    v_account := p_new_account;
  END IF;

  -- 5. The subjects, still current (registry and member, then staff).
  IF v_req.member_id IS NOT NULL THEN
    SELECT rg.id, rg.revision INTO v_reg
      FROM app.phone_registry rg
      JOIN app.member_records m
        ON m.organization_id = rg.organization_id AND m.branch_id = rg.branch_id AND m.id = rg.member_id
     WHERE rg.organization_id = v_req.organization_id AND rg.branch_id = v_req.branch_id
       AND rg.phone_e164 = v_req.phone_e164 AND rg.member_id = v_req.member_id AND m.admission_state = 'registered'
       FOR UPDATE OF rg, m;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'DESK_REQUEST_CLOSED';
    END IF;
  END IF;
  IF v_req.subject_staff_id IS NOT NULL THEN
    PERFORM 1
       FROM app.staff_members sm
      WHERE sm.id = v_req.subject_staff_id AND sm.organization_id = v_req.organization_id
        AND sm.phone_e164 = v_req.phone_e164 AND sm.state IN ('active', 'invited')
        FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'DESK_REQUEST_CLOSED';
    END IF;
    -- D306: the approving organization's invited rows link. The ceiling above has already refused a row whose grants
    -- reach further than the approver's.
    PERFORM app.link_staff_rows(v_account, v_req.phone_e164, v_req.organization_id);
  END IF;

  -- A Windows session belongs to staff: the linked account must hold a live staff grant now (it can have been revoked
  -- since the approval). The error rolls this bind back; the API mints only after the bind, so nothing is minted. The
  -- request stays approved until its 30 minutes end. The ceiling (step 3) has already refused any live grant in another
  -- organization, so a grant this finds is in the request's organization.
  IF v_req.client = 'windows' AND NOT app.account_has_staff_grant(v_account) THEN
    RAISE EXCEPTION 'STAFF_GRANT_REQUIRED';
  END IF;

  -- 6. The member binding. The account's own live binding of the member stays as it is.
  IF v_req.member_id IS NOT NULL THEN
    SELECT b.account_id INTO v_bound
      FROM app.member_auth_bindings b
     WHERE b.organization_id = v_req.organization_id AND b.branch_id = v_req.branch_id
       AND b.member_id = v_req.member_id AND b.revoked_at IS NULL;
    IF v_bound IS NULL THEN
      SELECT a.phone_proof_revision INTO v_rev FROM app.app_accounts a WHERE a.id = v_account;
      BEGIN
        INSERT INTO app.member_auth_bindings
          (organization_id, branch_id, member_id, account_id, verified_phone_e164, phone_proof_revision,
           registry_revision, bound_at)
        VALUES (v_req.organization_id, v_req.branch_id, v_req.member_id, v_account, v_req.phone_e164, v_rev,
                v_reg.revision, pg_catalog.now());
      EXCEPTION WHEN unique_violation THEN
        RAISE EXCEPTION 'IDENTITY_BINDING_CONFLICT';
      END;
      -- The member's admission history names the approver, as the attach approval does. No event when the binding
      -- already existed. The approver's account is read from their staff row (it can be NULL).
      INSERT INTO app.admission_events
        (organization_id, branch_id, member_id, account_id, registry_id, event_kind, actor_role, actor_user_id,
         actor_staff_id, actor_session_id)
      VALUES (v_req.organization_id, v_req.branch_id, v_req.member_id, v_account, v_reg.id, 'desk_bind',
              v_req.decided_role,
              (SELECT sm.account_id FROM app.staff_members sm
                WHERE sm.organization_id = v_req.organization_id AND sm.id = v_req.decided_by_staff_id),
              v_req.decided_by_staff_id, v_req.decided_session_id);
    ELSIF v_bound <> v_account THEN
      RAISE EXCEPTION 'IDENTITY_BINDING_CONFLICT';
    END IF;
  END IF;

  RETURN QUERY SELECT v_req.id, v_account;
END
$$;
