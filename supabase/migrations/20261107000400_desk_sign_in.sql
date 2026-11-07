-- Phone sign-in server, Task 4 (design 2026-11-07, section 8): desk sign-in. A person with no session and no code asks a
-- branch desk for a session. The request is a second kind of desk_verification_requests row: kind 'sign_in', no
-- account yet, and a pickup digest (the SHA-256 of a token only the person's device holds). A receptionist or manager
-- types the reference shown on the person's screen and approves; the person's next poll binds the account (existing or
-- new), mints a session and claims the request once.
--
-- Nothing about a number is decided at open: every well-formed number gets the same answer (D181). Eligibility is
-- decided at approval, by the member's registry row or the staff member's recorded phone, and again at bind.
-- Lock order of the desk_sign_in_* functions: 'phone:' || phone first, then the request row, the account row, then the
-- registry, member and staff rows; open takes an install lock after the phone lock, and no other function takes it.

-- 1. The table ---------------------------------------------------------------------------------------------------------

ALTER TABLE app.desk_verification_requests
  ALTER COLUMN account_id DROP NOT NULL,
  ADD COLUMN kind               text NOT NULL DEFAULT 'attach',
  ADD COLUMN install_id         uuid,
  ADD COLUMN client             text,
  ADD COLUMN pickup_digest      bytea,
  ADD COLUMN subject_staff_id   uuid,
  ADD COLUMN claimed_at         timestamptz,
  ADD COLUMN claimed_account_id uuid REFERENCES app.app_accounts (id);

ALTER TABLE app.desk_verification_requests
  ADD CONSTRAINT desk_verification_requests_kind_check CHECK (kind IN ('attach', 'sign_in')),
  ADD CONSTRAINT desk_verification_requests_client_check CHECK (client IN ('android', 'windows')),
  ADD CONSTRAINT desk_verification_requests_pickup_digest_key UNIQUE (pickup_digest),
  ADD CONSTRAINT desk_verification_requests_pickup_digest_len CHECK (octet_length(pickup_digest) = 32),
  ADD CONSTRAINT desk_verification_requests_subject_staff_fk FOREIGN KEY (organization_id, subject_staff_id)
    REFERENCES app.staff_members (organization_id, id),
  -- An attach request belongs to an account; a sign_in request has none, and instead an install, a client and a digest.
  ADD CONSTRAINT desk_verification_requests_shape_check CHECK (
    (kind = 'sign_in') = (account_id IS NULL AND install_id IS NOT NULL AND client IS NOT NULL
                          AND pickup_digest IS NOT NULL)),
  -- Dropping NOT NULL must not let an attach request lose its account.
  ADD CONSTRAINT desk_verification_requests_attach_account_check CHECK (kind = 'sign_in' OR account_id IS NOT NULL),
  ADD CONSTRAINT desk_verification_requests_claimed_check CHECK (
    (state = 'claimed') = (claimed_at IS NOT NULL AND claimed_account_id IS NOT NULL));

-- 'claimed' keeps the approval fields of 'approved'. An approved request may now name a staff subject instead of a
-- member or a proof revision.
ALTER TABLE app.desk_verification_requests DROP CONSTRAINT desk_verification_requests_state_check;
ALTER TABLE app.desk_verification_requests ADD CONSTRAINT desk_verification_requests_state_check
  CHECK (state IN ('open', 'approved', 'declined', 'withdrawn', 'claimed'));
ALTER TABLE app.desk_verification_requests DROP CONSTRAINT desk_verification_requests_decided_check;
ALTER TABLE app.desk_verification_requests ADD CONSTRAINT desk_verification_requests_decided_check CHECK (
  (state IN ('approved', 'declined', 'claimed')) = (decided_at IS NOT NULL AND decided_by_staff_id IS NOT NULL
                                                    AND decided_role IS NOT NULL AND decided_session_id IS NOT NULL));
ALTER TABLE app.desk_verification_requests DROP CONSTRAINT desk_verification_requests_member_check;
ALTER TABLE app.desk_verification_requests ADD CONSTRAINT desk_verification_requests_member_check
  CHECK (member_id IS NULL OR state IN ('approved', 'claimed'));
ALTER TABLE app.desk_verification_requests DROP CONSTRAINT desk_verification_requests_proof_check;
ALTER TABLE app.desk_verification_requests ADD CONSTRAINT desk_verification_requests_proof_check
  CHECK (phone_proof_revision IS NULL OR state IN ('approved', 'claimed'));
ALTER TABLE app.desk_verification_requests DROP CONSTRAINT desk_verification_requests_approved_check;
ALTER TABLE app.desk_verification_requests ADD CONSTRAINT desk_verification_requests_approved_check
  CHECK (state NOT IN ('approved', 'claimed')
         OR member_id IS NOT NULL OR phone_proof_revision IS NOT NULL OR subject_staff_id IS NOT NULL);
ALTER TABLE app.desk_verification_requests ADD CONSTRAINT desk_verification_requests_subject_staff_check
  CHECK (subject_staff_id IS NULL OR state IN ('approved', 'claimed'));

-- One open sign_in request per install. There is deliberately none per phone: anyone who knows a number could
-- otherwise cancel that person's request. Staff tell requests for one phone apart by their typed reference.
CREATE UNIQUE INDEX desk_verification_requests_open_sign_in_install_key
  ON app.desk_verification_requests (install_id) WHERE kind = 'sign_in' AND state = 'open';
CREATE INDEX desk_verification_requests_subject_staff_idx
  ON app.desk_verification_requests (organization_id, subject_staff_id);
CREATE INDEX desk_verification_requests_claimed_account_idx
  ON app.desk_verification_requests (claimed_account_id);

-- 2. The person's side --------------------------------------------------------------------------------------------------

-- Opens a sign_in request at a branch for any well-formed number. Older open sign_in requests of the same install are
-- withdrawn, never another install's: a stranger who knows a number must not be able to cancel its owner's request.
-- The registry is deliberately not read (D181). The reference is derived from the random request id, so nobody
-- chooses it; staff match it to the person's screen.
CREATE FUNCTION app.desk_sign_in_open(p_branch uuid, p_phone text, p_install uuid, p_client text, p_pickup_digest bytea)
RETURNS TABLE (reference text, expires_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_org uuid;
  v_id  uuid;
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
    (organization_id, branch_id, phone_e164, kind, install_id, client, pickup_digest)
  VALUES (v_org, p_branch, p_phone, 'sign_in', p_install, p_client, p_pickup_digest)
  RETURNING r.id, r.created_at INTO v_id, v_at;

  RETURN QUERY SELECT pg_catalog.upper(pg_catalog.substr(pg_catalog.replace(v_id::text, '-', ''), 1, 6)),
                      v_at + interval '24 hours';
END
$$;
REVOKE ALL ON FUNCTION app.desk_sign_in_open(uuid, text, uuid, text, bytea) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.desk_sign_in_open(uuid, text, uuid, text, bytea) TO app_api;

-- The state of the request the digest names. An unknown digest, an open request older than 24 hours and an approved
-- one older than 30 minutes all read 'expired'.
CREATE FUNCTION app.desk_sign_in_status(p_pickup_digest bytea)
RETURNS TABLE (request_id uuid, state text, phone_e164 text, client text)
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
#variable_conflict use_column
BEGIN
  RETURN QUERY
  SELECT r.id,
         CASE WHEN r.state = 'open' AND r.created_at <= pg_catalog.now() - interval '24 hours' THEN 'expired'
              WHEN r.state = 'approved' AND r.decided_at <= pg_catalog.now() - interval '30 minutes' THEN 'expired'
              ELSE r.state END,
         r.phone_e164, r.client
    FROM app.desk_verification_requests r
   WHERE r.kind = 'sign_in' AND r.pickup_digest = p_pickup_digest;
  IF NOT FOUND THEN
    RETURN QUERY SELECT NULL::uuid, 'expired'::text, NULL::text, NULL::text;
  END IF;
END
$$;
REVOKE ALL ON FUNCTION app.desk_sign_in_status(bytea) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.desk_sign_in_status(bytea) TO app_api;

-- Withdraws the person's own open request. False when there was none to withdraw.
CREATE FUNCTION app.desk_sign_in_withdraw(p_pickup_digest bytea) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_phone text;
  v_id    uuid;
BEGIN
  SELECT r.phone_e164 INTO v_phone
    FROM app.desk_verification_requests r
   WHERE r.kind = 'sign_in' AND r.pickup_digest = p_pickup_digest;
  IF NOT FOUND THEN
    RETURN false;
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('phone:' || v_phone, 0));
  SELECT r.id INTO v_id
    FROM app.desk_verification_requests r
   WHERE r.kind = 'sign_in' AND r.pickup_digest = p_pickup_digest AND r.state = 'open'
     FOR UPDATE;
  IF NOT FOUND THEN
    RETURN false;
  END IF;
  UPDATE app.desk_verification_requests r SET state = 'withdrawn' WHERE r.id = v_id;
  RETURN true;
END
$$;
REVOKE ALL ON FUNCTION app.desk_sign_in_withdraw(bytea) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.desk_sign_in_withdraw(bytea) TO app_api;

-- 3. The staff side -----------------------------------------------------------------------------------------------------

-- Approves a sign_in request. The staff member types the reference shown on the person's screen, and names the people
-- they were shown: the registered member of the phone in this branch (p_member), and/or the staff member of this
-- organization recorded with the phone (p_staff). A Windows request needs the staff subject.
CREATE FUNCTION app.desk_sign_in_approve(p_request uuid, p_reference text, p_member uuid, p_staff uuid) RETURNS jsonb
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
       AND sm.state IN ('active', 'invited')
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
REVOKE ALL ON FUNCTION app.desk_sign_in_approve(uuid, text, uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.desk_sign_in_approve(uuid, text, uuid, uuid) TO app_api;

-- 4. Bind and claim -------------------------------------------------------------------------------------------------------

-- The account that signs in at the desk: the holder of the phone, or a new one with the given (already created) Auth
-- user id. Everything approval decided is judged again under the lock: the request is still approved and young, its
-- subject rows are still current, and the ceiling still holds against the phone's grants as they are now. Dormancy is
-- ignored (the desk is what a dormant account needs). A disabled or recovery-locked holder refuses.
CREATE FUNCTION app.desk_sign_in_bind(p_pickup_digest bytea, p_new_account uuid)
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
         r.decided_by_staff_id, r.decided_session_id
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

  -- 4. The account, locked, and its state read again under the lock.
  IF v_holder IS NOT NULL THEN
    SELECT a.access_state INTO v_state FROM app.app_accounts a WHERE a.id = v_holder FOR UPDATE;
    IF v_state = 'disabled' THEN
      RAISE EXCEPTION 'ACCOUNT_DISABLED';
    ELSIF v_state = 'recovery_locked' THEN
      RAISE EXCEPTION 'RECOVERY_IN_PROGRESS';
    END IF;
    v_account := v_holder;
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
REVOKE ALL ON FUNCTION app.desk_sign_in_bind(bytea, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.desk_sign_in_bind(bytea, uuid) TO app_api;

-- Claims the request once and registers the session the API minted for the account. A second claim is
-- DESK_REQUEST_CLOSED. A session that does not register (SESSION_REVOKED) rolls the claim back with it.
-- No notice goes to the account's other devices yet (plan task 8).
CREATE FUNCTION app.desk_sign_in_complete(p_pickup_digest bytea, p_account uuid, p_session uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_phone text;
  v_req   record;
BEGIN
  SELECT r.phone_e164 INTO v_phone
    FROM app.desk_verification_requests r
   WHERE r.kind = 'sign_in' AND r.pickup_digest = p_pickup_digest;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'DESK_REQUEST_CLOSED';
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('phone:' || v_phone, 0));

  SELECT r.id, r.organization_id, r.branch_id, r.phone_e164, r.decided_role, r.decided_by_staff_id,
         r.decided_session_id, r.client
    INTO v_req
    FROM app.desk_verification_requests r
   WHERE r.kind = 'sign_in' AND r.pickup_digest = p_pickup_digest AND r.state = 'approved'
     AND r.decided_at > pg_catalog.now() - interval '30 minutes'
     FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'DESK_REQUEST_CLOSED';
  END IF;
  -- The session is for the account that holds the phone this request was approved for.
  IF NOT EXISTS (SELECT 1 FROM app.app_accounts a
                  WHERE a.id = p_account AND a.verified_phone_e164 = v_req.phone_e164) THEN
    RAISE EXCEPTION 'DESK_REQUEST_CLOSED';
  END IF;

  UPDATE app.desk_verification_requests r
     SET state = 'claimed', claimed_at = pg_catalog.now(), claimed_account_id = p_account
   WHERE r.id = v_req.id;
  PERFORM app.session_register_for(p_account, p_session, 'desk');

  INSERT INTO app.audit_log
    (organization_id, branch_id, subject_kind, subject_id, action, actor_user_id, actor_staff_id, actor_role,
     actor_session_id, after_redacted)
  VALUES (v_req.organization_id, v_req.branch_id, 'account', p_account, 'desk_sign_in_claimed',
          (SELECT s.account_id FROM app.session_access s WHERE s.id = v_req.decided_session_id),
          v_req.decided_by_staff_id, v_req.decided_role, v_req.decided_session_id,
          pg_catalog.jsonb_build_object('request_id', v_req.id, 'client', v_req.client, 'session_id', p_session));
END
$$;
REVOKE ALL ON FUNCTION app.desk_sign_in_complete(bytea, uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.desk_sign_in_complete(bytea, uuid, uuid) TO app_api;

-- 5. The staff list and the attach approval ---------------------------------------------------------------------------------

-- desk_requests_open lists sign_in requests too (kind and client are new columns). Its body is the one of 20261101000610 with
-- two predicates changed, or sign_in rows would be dropped: the account join is a LEFT JOIN and the 'no verified phone yet'
-- test applies to attach requests only; and an already-linked staff member is listed for their own sign-in request (D383).
DROP FUNCTION app.desk_requests_open();

CREATE FUNCTION app.desk_requests_open()
 RETURNS TABLE(id uuid, phone_e164 text, requested_at timestamp with time zone, reference text, member_id uuid, member_name text, staff_id uuid, staff_name text, version bigint, kind text, client text)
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
  SELECT r.id, r.phone_e164, r.created_at, upper(substr(replace(r.id::text, '-', ''), 1, 6)), m.id, c.display_name,
         s.id, s.display_name, r.version, r.kind, r.client
    FROM app.desk_verification_requests r
    LEFT JOIN app.app_accounts a ON a.id = r.account_id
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
         AND (r.kind = 'sign_in' OR sm.account_id IS NULL OR sm.account_id = r.account_id)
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
     AND (r.kind = 'sign_in' OR (a.verified_phone_e164 IS NULL AND a.access_state = 'enabled'))
   ORDER BY r.created_at, r.id;
END
$function$;
REVOKE ALL ON FUNCTION app.desk_requests_open() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.desk_requests_open() TO app_api;


-- desk_request_approve is the body of 20261101000610 with one change: it finds attach requests only, so a sign_in request is
-- DESK_REQUEST_CLOSED here and goes through app.desk_sign_in_approve.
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
   WHERE r.id = p_request AND r.organization_id = v_org AND r.branch_id = v_branch AND r.kind = 'attach'
     AND r.state = 'open'
     AND r.created_at > pg_catalog.now() - interval '24 hours';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'DESK_REQUEST_CLOSED';
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('phone:' || v_phone, 0));

  -- 3. The request, now locked (a concurrent approval queues here and finds it decided). Nobody approves their own.
  SELECT r.id, r.account_id, r.phone_e164 INTO v_req
    FROM app.desk_verification_requests r
   WHERE r.id = p_request AND r.organization_id = v_org AND r.branch_id = v_branch AND r.kind = 'attach'
     AND r.state = 'open'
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
              WHERE sm.organization_id = v_org AND sm.phone_e164 = v_req.phone_e164 AND sm.state IN ('active', 'invited')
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
     AND sm.state IN ('active', 'invited')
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
  -- D306, D297: link the invited staff row this organization recorded for the phone. Two rules apply to the desk only:
  -- (1) org scope: an approval is this organization vouching in person, which is not proof that the person holds the
  --     phone, so only v_org's row links (the WhatsApp code, which does prove possession, links in every organization);
  -- (2) rank ceiling: linking grants the row's roles, so the approver must be allowed to grant them. A row with a live
  --     grant the approver may not grant (app.staff_outranks_actor) refuses the whole approval with ROLE_GRANT_FORBIDDEN:
  --     the phone is not verified and the request stays open for a higher-ranked approver. A row with no live grant
  --     grants nothing and links.
  IF EXISTS (SELECT 1 FROM app.staff_members sm
              WHERE sm.organization_id = v_org AND sm.phone_e164 = v_req.phone_e164 AND sm.state = 'invited'
                AND sm.account_id IS NULL AND app.staff_outranks_actor(sm.id)) THEN
    RAISE EXCEPTION 'ROLE_GRANT_FORBIDDEN';
  END IF;
  PERFORM app.link_staff_rows(v_req.account_id, v_req.phone_e164, v_org);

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
