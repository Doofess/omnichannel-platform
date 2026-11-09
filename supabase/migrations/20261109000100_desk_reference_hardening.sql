-- Follow-up to plan R (PR #102).
--
-- 1. desk_sign_in_reference_check refuses a NULL p_operation (INVALID_REQUEST, a malformed call) before it reads or counts
--    anything: `NULL = ANY (...)` is NULL, so a NULL operation was never "already counted" and every replay burned a try.
-- 2. The approval is bound to a counted check. A matched check records its operation id in
--    desk_verification_requests.reference_match_operations; desk_sign_in_approve takes that id as a fifth argument and,
--    besides the digest comparison, requires it to be in the array (else DESK_REFERENCE_MISMATCH). The 3-try limit then
--    holds in the database, not only because the API route runs the check first. Lock order is unchanged.
-- 3. Dead leftovers of the phone-challenge flows plan R removed: the phone_challenges_guard trigger and function (it acts
--    only when current_user = 'app_api', which plan R revoked from the table, ruling 9) and the provider_factor_id and
--    provider_challenge_id columns (only the guard read them; no function, view, policy, index, constraint, code or test
--    uses them). app.account_phone_proven() stays: app.admit_account still calls it. phone_challenges.session_id and
--    its CHECK stay: desktop_quick_start and sign_in_code_start still write it (as NULL) and tests insert it.

-- 1/2. The table --------------------------------------------------------------------------------------------------------

ALTER TABLE app.desk_verification_requests
  ADD COLUMN reference_match_operations uuid[] NOT NULL DEFAULT '{}';

-- 1/2. The check ---------------------------------------------------------------------------------------------------------

-- Copied whole from 20261108000800_desk_reference.sql; changed: the NULL guard (step 0) and the recording of a match.
CREATE OR REPLACE FUNCTION app.desk_sign_in_reference_check(p_request uuid, p_reference_digest bytea, p_operation uuid)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_role   text := app.ctx_role();
  v_org    uuid := app.ctx_org();
  v_branch uuid := app.ctx_branch();
  v_staff  uuid;
  v_phone  text;
  v_req    record;
  v_misses integer;
BEGIN
  -- 0. A call without an operation is a malformed call: a NULL would count as a fresh operation at step 5 (the test
  -- `NULL = ANY (...)` is NULL), so every replay by such a caller would burn a try. Refused before anything is read.
  IF p_operation IS NULL THEN
    RAISE EXCEPTION 'INVALID_REQUEST';
  END IF;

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

  -- 3. The request, now locked: every condition is read again (a concurrent check queues here and finds the count and
  -- the state as the first one left them).
  SELECT r.id, r.reference_digest, r.reference_misses, r.reference_miss_operations, r.reference_match_operations INTO v_req
    FROM app.desk_verification_requests r
   WHERE r.id = p_request AND r.organization_id = v_org AND r.branch_id = v_branch AND r.kind = 'sign_in'
     AND r.state = 'open' AND r.created_at > pg_catalog.now() - interval '24 hours'
     FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'DESK_REQUEST_CLOSED';
  END IF;

  -- 4. The comparison.
  IF p_reference_digest IS NOT NULL AND v_req.reference_digest = p_reference_digest THEN
    -- The approval answers only for an operation whose check matched (desk_sign_in_approve, step 4). An array, not one
    -- column: two staff members can each match before either approves, and the second approver then finds the request
    -- approved (DESK_REQUEST_CLOSED), not a mismatch.
    IF NOT (p_operation = ANY (v_req.reference_match_operations)) THEN
      UPDATE app.desk_verification_requests r
         SET reference_match_operations = pg_catalog.array_append(r.reference_match_operations, p_operation)
       WHERE r.id = v_req.id;
    END IF;
    RETURN 'match';
  END IF;

  -- 5. A miss this operation has already counted (its earlier run committed the count and then died).
  IF p_operation = ANY (v_req.reference_miss_operations) THEN
    RETURN 'mismatch';
  END IF;

  -- 6. A miss. The third closes the request as declined.
  v_misses := v_req.reference_misses + 1;
  IF v_misses < 3 THEN
    UPDATE app.desk_verification_requests r
       SET reference_misses = v_misses,
           reference_miss_operations = pg_catalog.array_append(r.reference_miss_operations, p_operation)
     WHERE r.id = v_req.id;
    RETURN 'mismatch';
  END IF;
  UPDATE app.desk_verification_requests r
     SET reference_misses = v_misses,
         reference_miss_operations = pg_catalog.array_append(r.reference_miss_operations, p_operation),
         state = 'declined', decided_by_staff_id = v_staff, decided_role = v_role,
         decided_session_id = app.ctx_session(), decided_at = pg_catalog.now()
   WHERE r.id = v_req.id;
  INSERT INTO app.admission_events
    (organization_id, branch_id, account_id, event_kind, actor_role, actor_user_id, actor_staff_id, actor_session_id)
  VALUES (v_org, v_branch, NULL, 'desk_decline', v_role, app.ctx_account(), v_staff, app.ctx_session());
  RETURN 'closed';
END
$$;
REVOKE ALL ON FUNCTION app.desk_sign_in_reference_check(uuid, bytea, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.desk_sign_in_reference_check(uuid, bytea, uuid) TO app_api;

-- 2. The approval -------------------------------------------------------------------------------------------------------

-- Copied whole from 20261108000800_desk_reference.sql; changed: the fifth argument and the second half of step 4.
DROP FUNCTION app.desk_sign_in_approve(uuid, bytea, uuid, uuid);
CREATE FUNCTION app.desk_sign_in_approve(
  p_request uuid, p_reference_digest bytea, p_member uuid, p_staff uuid, p_operation uuid) RETURNS jsonb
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
  SELECT r.id, r.client, r.phone_e164, r.reference_digest, r.reference_match_operations INTO v_req
    FROM app.desk_verification_requests r
   WHERE r.id = p_request AND r.organization_id = v_org AND r.branch_id = v_branch AND r.kind = 'sign_in'
     AND r.state = 'open' AND r.created_at > pg_catalog.now() - interval '24 hours'
     FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'DESK_REQUEST_CLOSED';
  END IF;

  -- 4. The reference typed by the staff member matches the one on the person's screen (compared as digests, never
  -- counted here: a RAISE rolls a count back), and desk_sign_in_reference_check has matched it under this same operation,
  -- so the three-try limit (D393) holds in the database and not only in the API route that happens to run the check first.
  IF p_reference_digest IS NULL OR v_req.reference_digest IS DISTINCT FROM p_reference_digest
     OR p_operation IS NULL OR NOT (p_operation = ANY (v_req.reference_match_operations)) THEN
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
REVOKE ALL ON FUNCTION app.desk_sign_in_approve(uuid, bytea, uuid, uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.desk_sign_in_approve(uuid, bytea, uuid, uuid, uuid) TO app_api;

-- 3. Dead leftovers ----------------------------------------------------------------------------------------------------

-- The guard first: it reads the columns dropped below.
DROP TRIGGER phone_challenges_guard ON app.phone_challenges;
DROP FUNCTION app.phone_challenges_guard();

ALTER TABLE app.phone_challenges
  DROP COLUMN provider_factor_id,
  DROP COLUMN provider_challenge_id;
