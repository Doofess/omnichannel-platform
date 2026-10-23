-- D201: a member whose WhatsApp code never arrives opens a desk verification request; a receptionist or manager
-- confirms the person in person and approves it, binding the account's verified phone and the registered member
-- in one audited transaction. Everything goes through SECURITY DEFINER functions: app_api holds no table privilege.
--
-- D181: app.desk_request_open does not read the phone registry at all, so a registered and an unregistered number
-- get byte-identical answers (the staff list and approval, which only staff reach, do read it).
-- Lock order everywhere: the account's open requests, then the account, then the registry row, then the member.
-- (Approve locks the request first because it starts from the request id; open and withdraw lock the account's
-- open requests before the account row so that they cannot deadlock with it.)

-- 1. Audit kinds ----------------------------------------------------------------------------------------------

ALTER TABLE app.admission_events DROP CONSTRAINT admission_events_kind_check;
ALTER TABLE app.admission_events ADD CONSTRAINT admission_events_kind_check CHECK (event_kind IN (
  'register', 'pending_check', 'bind', 'revoke', 'reactivate', 'set_inactive',
  'recovery_started', 'recovery_completed', 'recovery_failed',
  'desk_request', 'desk_bind', 'desk_decline'));

-- 2. Requests -------------------------------------------------------------------------------------------------

CREATE TABLE app.desk_verification_requests (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id     uuid NOT NULL,
  branch_id           uuid NOT NULL,
  account_id          uuid NOT NULL REFERENCES app.app_accounts (id),
  phone_e164          text NOT NULL,
  state               text NOT NULL DEFAULT 'open',
  member_id           uuid,
  decided_by_staff_id uuid,
  decided_role        text,
  decided_session_id  uuid REFERENCES app.session_access (id),
  decided_at          timestamptz,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  version             bigint NOT NULL DEFAULT 1,
  CONSTRAINT desk_verification_requests_branch_fk FOREIGN KEY (organization_id, branch_id)
    REFERENCES app.branches (organization_id, id),
  CONSTRAINT desk_verification_requests_member_fk FOREIGN KEY (organization_id, branch_id, member_id)
    REFERENCES app.member_records (organization_id, branch_id, id),
  CONSTRAINT desk_verification_requests_staff_fk FOREIGN KEY (organization_id, decided_by_staff_id)
    REFERENCES app.staff_members (organization_id, id),
  CONSTRAINT desk_verification_requests_phone_e164 CHECK (phone_e164 ~ '^\+[1-9][0-9]{1,14}$'),
  CONSTRAINT desk_verification_requests_state_check CHECK (state IN ('open', 'approved', 'declined', 'withdrawn')),
  CONSTRAINT desk_verification_requests_role_check CHECK (decided_role IS NULL OR decided_role IN ('receptionist', 'manager')),
  CONSTRAINT desk_verification_requests_decided_check CHECK (
    (state IN ('approved', 'declined')) = (decided_at IS NOT NULL AND decided_by_staff_id IS NOT NULL
                                           AND decided_role IS NOT NULL AND decided_session_id IS NOT NULL)),
  CONSTRAINT desk_verification_requests_member_check CHECK ((state = 'approved') = (member_id IS NOT NULL)),
  CONSTRAINT desk_verification_requests_version_check CHECK (version >= 1)
);
CREATE UNIQUE INDEX desk_verification_requests_open_account_key
  ON app.desk_verification_requests (account_id) WHERE state = 'open';
CREATE INDEX desk_verification_requests_open_branch_idx
  ON app.desk_verification_requests (organization_id, branch_id, created_at, id) WHERE state = 'open';
CREATE INDEX desk_verification_requests_member_idx
  ON app.desk_verification_requests (organization_id, branch_id, member_id);
CREATE INDEX desk_verification_requests_staff_idx
  ON app.desk_verification_requests (organization_id, decided_by_staff_id);
CREATE INDEX desk_verification_requests_session_idx ON app.desk_verification_requests (decided_session_id);
CREATE TRIGGER desk_verification_requests_touch_version BEFORE UPDATE ON app.desk_verification_requests
  FOR EACH ROW EXECUTE FUNCTION app.touch_version();

-- Functions only: no policy and no grant, so app_api (and the Data API roles) can neither read nor write it.
ALTER TABLE app.desk_verification_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.desk_verification_requests FORCE ROW LEVEL SECURITY;
REVOKE ALL ON app.desk_verification_requests FROM PUBLIC;

-- 3. The member's side ----------------------------------------------------------------------------------------

-- Opens a request for the caller's own account at a branch. Any earlier open request of the account is withdrawn.
-- The registry is deliberately not read (D181): the answer depends on nothing but the caller's own account.
CREATE FUNCTION app.desk_request_open(p_branch uuid, p_phone text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_account uuid := app.ctx_account();
  v_session uuid := app.ctx_session();
  v_org     uuid;
  v_held    text;
  v_at      timestamptz;
  v_ref     text;
BEGIN
  IF v_account IS NULL OR v_session IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED';
  END IF;

  PERFORM 1 FROM app.desk_verification_requests r
   WHERE r.account_id = v_account AND r.state = 'open' FOR UPDATE;
  SELECT a.verified_phone_e164 INTO v_held FROM app.app_accounts a WHERE a.id = v_account FOR UPDATE;
  IF NOT FOUND OR NOT app.actor_session_ok() THEN
    RAISE EXCEPTION 'UNAUTHENTICATED';
  END IF;

  IF v_held IS NOT NULL THEN
    IF v_held <> p_phone THEN
      RAISE EXCEPTION 'PHONE_CHANGE_NOT_ALLOWED';
    END IF;
    RAISE EXCEPTION 'DESK_REQUEST_CLOSED';
  END IF;
  IF p_phone IS NULL OR p_phone !~ '^\+[1-9][0-9]{1,14}$' THEN
    RAISE EXCEPTION 'PHONE_INVALID';
  END IF;
  v_org := app.branch_org(p_branch);
  IF v_org IS NULL THEN
    RAISE EXCEPTION 'NOT_FOUND';
  END IF;

  UPDATE app.desk_verification_requests
     SET state = 'withdrawn'
   WHERE account_id = v_account AND state = 'open';
  -- The reference is derived from the random request id, so an account cannot choose it; staff match it to the
  -- member's screen to tell this account's request from another account's request for the same phone.
  INSERT INTO app.desk_verification_requests AS r (organization_id, branch_id, account_id, phone_e164)
  VALUES (v_org, p_branch, v_account, p_phone)
  RETURNING r.created_at, upper(substr(replace(r.id::text, '-', ''), 1, 6)) INTO v_at, v_ref;
  INSERT INTO app.admission_events
    (organization_id, branch_id, account_id, event_kind, actor_role, actor_user_id, actor_session_id)
  VALUES (v_org, p_branch, v_account, 'desk_request', 'member', v_account, v_session);

  RETURN pg_catalog.jsonb_build_object('state', 'open', 'requested_at', v_at, 'reference', v_ref);
END
$$;

-- The caller's open requests become withdrawn.
CREATE FUNCTION app.desk_request_withdraw() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_account uuid := app.ctx_account();
BEGIN
  IF v_account IS NULL OR NOT app.actor_session_ok() THEN
    RAISE EXCEPTION 'UNAUTHENTICATED';
  END IF;
  PERFORM 1 FROM app.desk_verification_requests r
   WHERE r.account_id = v_account AND r.state = 'open' FOR UPDATE;
  UPDATE app.desk_verification_requests
     SET state = 'withdrawn'
   WHERE account_id = v_account AND state = 'open';
END
$$;

-- The caller's open request, while the account has no verified phone; NULL otherwise.
CREATE FUNCTION app.desk_request_mine() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_result jsonb;
BEGIN
  IF app.ctx_account() IS NULL OR NOT app.actor_session_ok() THEN
    RAISE EXCEPTION 'UNAUTHENTICATED';
  END IF;
  SELECT pg_catalog.jsonb_build_object(
           'branch_id', r.branch_id, 'phone_e164', r.phone_e164, 'requested_at', r.created_at,
           'reference', upper(substr(replace(r.id::text, '-', ''), 1, 6)))
    INTO v_result
    FROM app.desk_verification_requests r
    JOIN app.app_accounts a ON a.id = r.account_id
   WHERE r.account_id = app.ctx_account() AND r.state = 'open' AND a.verified_phone_e164 IS NULL;
  RETURN v_result;
END
$$;

-- 4. The staff side -------------------------------------------------------------------------------------------

-- Open requests of the acting branch whose account still has no verified phone, oldest first. The member is the
-- branch's registered member for that phone, if any: staff see who they would bind.
CREATE FUNCTION app.desk_requests_open()
RETURNS TABLE (id uuid, phone_e164 text, requested_at timestamptz, reference text, member_id uuid, member_name text,
               version bigint)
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
         r.version
    FROM app.desk_verification_requests r
    JOIN app.app_accounts a ON a.id = r.account_id
    LEFT JOIN app.phone_registry rg
           ON rg.organization_id = r.organization_id AND rg.branch_id = r.branch_id AND rg.phone_e164 = r.phone_e164
    LEFT JOIN app.member_records m
           ON m.organization_id = rg.organization_id AND m.branch_id = rg.branch_id AND m.id = rg.member_id
          AND m.admission_state = 'registered'
    LEFT JOIN app.customers c ON c.organization_id = m.organization_id AND c.id = m.customer_id
   WHERE r.organization_id = app.ctx_org()
     AND r.branch_id = app.ctx_branch()
     AND r.state = 'open'
     AND a.verified_phone_e164 IS NULL
     AND a.access_state = 'enabled'
   ORDER BY r.created_at, r.id;
END
$$;

-- Approves the request: the account's verified phone becomes the request's phone and the registered member is
-- bound to the account. p_member is the member the staff member was shown; if the registry changed since, the
-- answer is VERSION_CONFLICT and nothing is bound.
CREATE FUNCTION app.desk_request_approve(p_request uuid, p_member uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_role   text := app.ctx_role();
  v_org    uuid := app.ctx_org();
  v_branch uuid := app.ctx_branch();
  v_staff  uuid;
  v_req    record;
  v_acc    record;
  v_reg    record;
  v_member record;
  v_rev    bigint;
BEGIN
  -- 1. Receptionist or manager with write access in this branch.
  IF v_role IS NULL OR v_role NOT IN ('receptionist', 'manager') OR NOT app.actor_has_role(v_role, true) THEN
    RAISE EXCEPTION 'STAFF_GRANT_REQUIRED';
  END IF;
  v_staff := app.actor_staff_id();

  -- 2. Locks: the request (a concurrent approval queues here and finds it decided), the account, the registry
  -- row, the member.
  SELECT r.id, r.account_id, r.phone_e164 INTO v_req
    FROM app.desk_verification_requests r
   WHERE r.id = p_request AND r.organization_id = v_org AND r.branch_id = v_branch AND r.state = 'open'
     FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'DESK_REQUEST_CLOSED';
  END IF;
  SELECT a.verified_phone_e164, a.access_state INTO v_acc
    FROM app.app_accounts a WHERE a.id = v_req.account_id FOR UPDATE;
  -- 3. The code arrived meanwhile (or the account was disabled or locked): nothing left to approve.
  IF v_acc.verified_phone_e164 IS NOT NULL OR v_acc.access_state <> 'enabled' THEN
    RAISE EXCEPTION 'DESK_REQUEST_CLOSED';
  END IF;

  SELECT rg.id, rg.member_id, rg.revision INTO v_reg
    FROM app.phone_registry rg
   WHERE rg.organization_id = v_org AND rg.branch_id = v_branch AND rg.phone_e164 = v_req.phone_e164
     FOR UPDATE;
  -- 4. No registered member for the phone.
  IF NOT FOUND THEN
    RAISE EXCEPTION 'PHONE_NOT_REGISTERED';
  END IF;
  SELECT m.id, m.admission_state INTO v_member
    FROM app.member_records m
   WHERE m.organization_id = v_org AND m.branch_id = v_branch AND m.id = v_reg.member_id
     FOR UPDATE;
  IF v_member.admission_state <> 'registered' THEN
    RAISE EXCEPTION 'PHONE_NOT_REGISTERED';
  END IF;
  -- 5. The staff member approves the person they were shown, not whoever the registry names now.
  IF v_reg.member_id IS DISTINCT FROM p_member THEN
    RAISE EXCEPTION 'VERSION_CONFLICT';
  END IF;

  -- 6. Another enabled account holds the number, as a verified phone or in a live binding.
  IF EXISTS (SELECT 1 FROM app.app_accounts a
              WHERE a.verified_phone_e164 = v_req.phone_e164 AND a.id <> v_req.account_id
                AND a.access_state <> 'disabled')
     OR EXISTS (SELECT 1 FROM app.member_auth_bindings b
                  JOIN app.app_accounts a ON a.id = b.account_id
                 WHERE b.verified_phone_e164 = v_req.phone_e164 AND b.account_id <> v_req.account_id
                   AND b.revoked_at IS NULL AND a.access_state <> 'disabled') THEN
    RAISE EXCEPTION 'PHONE_ALREADY_BOUND';
  END IF;

  -- 7. The account's verified phone.
  UPDATE app.app_accounts
     SET verified_phone_e164 = v_req.phone_e164, phone_verified_at = pg_catalog.now(),
         phone_proof_revision = phone_proof_revision + 1
   WHERE id = v_req.account_id
  RETURNING phone_proof_revision INTO v_rev;

  -- 8. The binding. A live binding of the member or of the account in this branch is a conflict.
  BEGIN
    INSERT INTO app.member_auth_bindings
      (organization_id, branch_id, member_id, account_id, verified_phone_e164, phone_proof_revision,
       registry_revision, bound_at)
    VALUES (v_org, v_branch, v_member.id, v_req.account_id, v_req.phone_e164, v_rev, v_reg.revision,
            pg_catalog.now());
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'IDENTITY_BINDING_CONFLICT';
  END;

  -- 9. The request.
  UPDATE app.desk_verification_requests
     SET state = 'approved', member_id = v_member.id, decided_by_staff_id = v_staff, decided_role = v_role,
         decided_session_id = app.ctx_session(), decided_at = pg_catalog.now()
   WHERE id = v_req.id;

  -- 10. The audit row names the approving staff member.
  INSERT INTO app.admission_events
    (organization_id, branch_id, member_id, account_id, registry_id, event_kind, actor_role, actor_user_id,
     actor_staff_id, actor_session_id)
  VALUES (v_org, v_branch, v_member.id, v_req.account_id, v_reg.id, 'desk_bind', v_role, app.ctx_account(),
          v_staff, app.ctx_session());

  RETURN pg_catalog.jsonb_build_object('state', 'approved', 'member_id', v_member.id);
END
$$;

-- Declines the request. The member can open a new one.
CREATE FUNCTION app.desk_request_decline(p_request uuid) RETURNS jsonb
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

-- 5. app.admit_account: as in 20261019002000, with the "this account already holds a live binding in the branch"
-- step moved before the session phone-proof check. A member approved at the desk has a session whose proof
-- revision predates the approval; the live binding admits it. Nothing else changes.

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

  -- The proof must be the account's current one, on this very session.
  PERFORM 1
    FROM app.session_access s
   WHERE s.id = v_session AND s.phone_proof_revision = v_acc.phone_proof_revision;
  IF NOT FOUND THEN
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

-- Same grants as every other app function: PUBLIC loses its default EXECUTE, app_api gets it.
REVOKE ALL ON FUNCTION
  app.desk_request_open(uuid, text),
  app.desk_request_withdraw(),
  app.desk_request_mine(),
  app.desk_requests_open(),
  app.desk_request_approve(uuid, uuid),
  app.desk_request_decline(uuid)
FROM PUBLIC;
GRANT EXECUTE ON FUNCTION
  app.desk_request_open(uuid, text),
  app.desk_request_withdraw(),
  app.desk_request_mine(),
  app.desk_requests_open(),
  app.desk_request_approve(uuid, uuid),
  app.desk_request_decline(uuid)
TO app_api;
