-- Plan R, Task 4 (D393): the desk reference is independent of the request id and is never stored. The API makes it (three
-- random bytes, six upper-case hex characters), shows it to the person, and gives the database only its keyed digest,
-- HMAC-SHA256(deskReferenceKey, reference). The staff member types the reference; the API digests it and the database
-- compares digests. Wrong references are counted on the request; the third closes it as declined (decided by the staff
-- member who typed it), so a six-character reference cannot be guessed at one request.
--
-- 1. desk_verification_requests: reference_digest, reference_misses and reference_miss_operations (an open sign_in
--    request must have a digest).
-- 2. desk_sign_in_open: takes the digest, answers only the expiry (the reference no longer exists in the database).
-- 3. desk_sign_in_reference_check (new): compares and counts, once per api_operations id; 'match', 'mismatch' or
--    'closed'.
-- 4. desk_sign_in_approve: the fourth argument pair changes from text to the digest; it compares at its step 4 and
--    does not count.
-- 5. desk_requests_open: lists only sign_in requests (attach requests are gone since Task 2) and has no reference column.
--
-- Lock order is unchanged in every function: the per-phone advisory lock first, then the request row, then (approve only)
-- the registry, member and staff rows. Every precondition is read again after the locks.

-- 1. The table ---------------------------------------------------------------------------------------------------------

-- An open sign_in request has no reference digest to check against; the person asks again.
UPDATE app.desk_verification_requests SET state = 'withdrawn' WHERE kind = 'sign_in' AND state = 'open';

ALTER TABLE app.desk_verification_requests
  ADD COLUMN reference_digest bytea,
  ADD COLUMN reference_misses integer NOT NULL DEFAULT 0,
  -- The api_operations ids that counted a miss: runIdempotent reruns its prepare step under the same id when it takes
  -- over a lease (the first worker died after the check committed), and a miss is counted once per operation.
  ADD COLUMN reference_miss_operations uuid[] NOT NULL DEFAULT '{}';

ALTER TABLE app.desk_verification_requests
  ADD CONSTRAINT desk_verification_requests_reference_digest_len
    CHECK (reference_digest IS NULL OR octet_length(reference_digest) = 32),
  ADD CONSTRAINT desk_verification_requests_reference_misses_check
    CHECK (reference_misses BETWEEN 0 AND 3),
  -- Named to sort after desk_verification_requests_shape_check, so a row that breaks both reports the shape first.
  ADD CONSTRAINT desk_verification_requests_sign_in_reference_check
    CHECK (kind <> 'sign_in' OR state <> 'open' OR reference_digest IS NOT NULL);

-- 2. The person's side ---------------------------------------------------------------------------------------------------

-- As in 20261107000400_desk_sign_in.sql, except that the caller brings the reference digest and no reference comes back.
DROP FUNCTION app.desk_sign_in_open(uuid, text, uuid, text, bytea);
CREATE FUNCTION app.desk_sign_in_open(
  p_branch uuid, p_phone text, p_install uuid, p_client text, p_pickup_digest bytea, p_reference_digest bytea)
RETURNS TABLE (expires_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_org uuid;
  v_at  timestamptz;
BEGIN
  IF p_phone IS NULL OR p_phone !~ '^\+[1-9][0-9]{1,14}$' THEN
    RAISE EXCEPTION 'PHONE_INVALID';
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('phone:' || p_phone, 0));
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('install:' || p_install::text, 0));
  v_org := app.branch_org(p_branch);
  IF v_org IS NULL THEN
    RAISE EXCEPTION 'NOT_FOUND';
  END IF;

  UPDATE app.desk_verification_requests r
     SET state = 'withdrawn'
   WHERE r.kind = 'sign_in' AND r.state = 'open' AND r.install_id = p_install;
  INSERT INTO app.desk_verification_requests AS r
    (organization_id, branch_id, phone_e164, kind, install_id, client, pickup_digest, reference_digest)
  VALUES (v_org, p_branch, p_phone, 'sign_in', p_install, p_client, p_pickup_digest, p_reference_digest)
  RETURNING r.created_at INTO v_at;

  RETURN QUERY SELECT v_at + interval '24 hours';
END
$$;
REVOKE ALL ON FUNCTION app.desk_sign_in_open(uuid, text, uuid, text, bytea, bytea) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.desk_sign_in_open(uuid, text, uuid, text, bytea, bytea) TO app_api;

-- 3. The staff side: the check ---------------------------------------------------------------------------------------------

-- Compares the digest of the reference a staff member typed with the request's and counts a miss. 'match' leaves the
-- count alone (the staff member goes on to approve). A miss answers 'mismatch'; the miss that makes three closes the
-- request exactly as desk_request_decline does, decided by this staff member, and answers 'closed'. A request that is
-- not open in this branch (or is older than 24 hours) raises DESK_REQUEST_CLOSED, which includes every check after the
-- third miss. The count is made under the phone lock and the request row lock, so concurrent checks add up exactly.
-- p_operation is the caller's api_operations id: a miss already counted for it answers 'mismatch' again and counts
-- nothing (runIdempotent reruns prepare under the same id after a lease take-over).
CREATE FUNCTION app.desk_sign_in_reference_check(p_request uuid, p_reference_digest bytea, p_operation uuid)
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
  SELECT r.id, r.reference_digest, r.reference_misses, r.reference_miss_operations INTO v_req
    FROM app.desk_verification_requests r
   WHERE r.id = p_request AND r.organization_id = v_org AND r.branch_id = v_branch AND r.kind = 'sign_in'
     AND r.state = 'open' AND r.created_at > pg_catalog.now() - interval '24 hours'
     FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'DESK_REQUEST_CLOSED';
  END IF;

  -- 4. The comparison.
  IF p_reference_digest IS NOT NULL AND v_req.reference_digest = p_reference_digest THEN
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

-- 4. The staff side: the approval --------------------------------------------------------------------------------------------

-- Copied whole from 20261108000200_desk_staff_branch.sql (the latest definition) with two changes: the fourth argument is
-- the digest of the typed reference instead of the reference itself, and step 4 compares it with the request's digest
-- (still DESK_REFERENCE_MISMATCH, never counted: the count belongs to desk_sign_in_reference_check).
DROP FUNCTION app.desk_sign_in_approve(uuid, text, uuid, uuid);
CREATE FUNCTION app.desk_sign_in_approve(p_request uuid, p_reference_digest bytea, p_member uuid, p_staff uuid) RETURNS jsonb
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
  SELECT r.id, r.client, r.phone_e164, r.reference_digest INTO v_req
    FROM app.desk_verification_requests r
   WHERE r.id = p_request AND r.organization_id = v_org AND r.branch_id = v_branch AND r.kind = 'sign_in'
     AND r.state = 'open' AND r.created_at > pg_catalog.now() - interval '24 hours'
     FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'DESK_REQUEST_CLOSED';
  END IF;

  -- 4. The reference typed by the staff member matches the one on the person's screen (compared as digests).
  IF p_reference_digest IS NULL OR v_req.reference_digest IS DISTINCT FROM p_reference_digest THEN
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
REVOKE ALL ON FUNCTION app.desk_sign_in_approve(uuid, bytea, uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.desk_sign_in_approve(uuid, bytea, uuid, uuid) TO app_api;

-- 5. The staff list ------------------------------------------------------------------------------------------------------

-- As in 20261108000500_sign_in_nits.sql, except: no reference column, and only sign_in requests are listed (an attach
-- request can no longer be finished, so it is not offered). The account join and the attach conditions go with it.
DROP FUNCTION app.desk_requests_open();
CREATE FUNCTION app.desk_requests_open()
 RETURNS TABLE(id uuid, phone_e164 text, requested_at timestamp with time zone, member_id uuid, member_name text, staff_id uuid, staff_name text, version bigint, kind text, client text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_role text := app.ctx_role();
BEGIN
  IF v_role IS NULL
     OR NOT EXISTS (SELECT 1 FROM app.role_permissions rp WHERE rp.role = v_role AND rp.permission = 'members.desk_verify')
     OR NOT app.actor_has_role(v_role) THEN
    RAISE EXCEPTION 'STAFF_GRANT_REQUIRED';
  END IF;
  RETURN QUERY
  SELECT r.id, r.phone_e164, r.created_at, m.id, c.display_name, s.id, s.display_name, r.version, r.kind, r.client
    FROM app.desk_verification_requests r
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
         AND sm.state IN ('active', 'invited')
         AND EXISTS (SELECT 1 FROM app.staff_role_grants g
                      WHERE g.organization_id = sm.organization_id AND g.branch_id = r.branch_id
                        AND g.staff_id = sm.id AND g.revoked_at IS NULL)
       ORDER BY sm.id
       LIMIT 1
    ) s ON true
   WHERE r.organization_id = app.ctx_org()
     AND r.branch_id = app.ctx_branch()
     AND r.kind = 'sign_in'
     AND r.state = 'open'
     AND r.created_at > pg_catalog.now() - interval '24 hours'
   ORDER BY r.created_at, r.id;
END
$function$;
REVOKE ALL ON FUNCTION app.desk_requests_open() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.desk_requests_open() TO app_api;
