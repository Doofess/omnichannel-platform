-- Phone sign-in server, Task 6 (design 2026-11-07 section 2.10 as revised by review C4; D097): account recovery after
-- a number change.
-- A manager (the manager family without the fitness manager) moves a member or a staff member to a new number. The
-- phone rows change at once; the account loses its verified phone, every session, its push tokens and its Windows PIN.
-- Nothing is vouched for: the old account is bound to the new number only by the NEXT code or desk sign-in for that
-- number, and that sign-in completes the recovery (sign_in_lookup finds the old account for the new number while the
-- recovery awaits it; sign_in_bind and desk_sign_in_bind call recovery_complete). A person with no account gets the
-- phone and a completed row at once. The number of a live account changes only through this recovery
-- (guard_held_phone).
-- Lock order: 'phone:' first for account_recover, the old and new number in ascending text order; then the recovery
-- request rows, the account row, and registry, member and staff rows. Every precondition is read again after a lock.

-- 1. recovery_requests: a member or a staff member ----------------------------------------------------------------------

ALTER TABLE app.recovery_requests ALTER COLUMN member_id DROP NOT NULL;
ALTER TABLE app.recovery_requests ADD COLUMN staff_id uuid;
ALTER TABLE app.recovery_requests
  ADD CONSTRAINT recovery_requests_staff_fk FOREIGN KEY (organization_id, staff_id)
  REFERENCES app.staff_members (organization_id, id);
ALTER TABLE app.recovery_requests
  ADD CONSTRAINT recovery_requests_one_subject CHECK ((member_id IS NULL) <> (staff_id IS NULL));
CREATE UNIQUE INDEX recovery_requests_one_unfinished_staff_key
  ON app.recovery_requests (staff_id) WHERE state IN ('pending_revocation', 'awaiting_verification');
-- One unfinished recovery waits for a number: the lookup for that number has exactly one answer.
CREATE UNIQUE INDEX recovery_requests_one_unfinished_phone_key
  ON app.recovery_requests (new_phone_e164) WHERE state IN ('pending_revocation', 'awaiting_verification');
CREATE INDEX recovery_requests_staff_idx ON app.recovery_requests (organization_id, staff_id);

-- 2. The permission --------------------------------------------------------------------------------------------------------

-- Mirrors packages/booking-domain/src/roles.ts: the manager family without the fitness manager.
INSERT INTO app.role_permissions (role, permission) VALUES
  ('manager', 'accounts.recover'),
  ('vice_manager', 'accounts.recover'),
  ('area_manager', 'accounts.recover'),
  ('chain_admin', 'accounts.recover');

-- 3. A phone a live account holds -------------------------------------------------------------------------------------------

-- True when a phone is the verified phone of an account that is not disabled. DEFINER because app_api cannot read
-- app_accounts rows of other people.
CREATE FUNCTION app.phone_held_by_live_account(p_phone text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE(
    EXISTS (SELECT 1 FROM app.app_accounts a
             WHERE a.verified_phone_e164 = p_phone AND a.access_state <> 'disabled'),
    false)
$$;
REVOKE ALL ON FUNCTION app.phone_held_by_live_account(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.phone_held_by_live_account(text) TO app_api;

-- app_api never edits a phone that a live account holds: only account recovery does (its DEFINER function is not
-- app_api, so it is not checked). SECURITY INVOKER and judged on current_user, like guard_staff_phone, so the owner
-- (operator SQL, migrations, seeding) is not checked either. Fires only when the statement names the column.
CREATE FUNCTION app.guard_held_phone() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF current_user = 'app_api'
     AND NEW.phone_e164 IS DISTINCT FROM OLD.phone_e164
     AND OLD.phone_e164 IS NOT NULL
     AND app.phone_held_by_live_account(OLD.phone_e164) THEN
    RAISE EXCEPTION 'PHONE_CHANGE_NEEDS_RECOVERY';
  END IF;
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION app.guard_held_phone() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.guard_held_phone() TO app_api;

-- Name order (BEFORE triggers fire by name): staff_members_ceiling_guard and staff_members_phone_guard sort first, so a
-- write they refuse (a role without staff.admin, a person's own phone) is still refused with FORBIDDEN.
CREATE TRIGGER staff_members_phone_held_guard BEFORE UPDATE OF phone_e164 ON app.staff_members
  FOR EACH ROW EXECUTE FUNCTION app.guard_held_phone();
CREATE TRIGGER phone_registry_phone_held_guard BEFORE UPDATE OF phone_e164 ON app.phone_registry
  FOR EACH ROW EXECUTE FUNCTION app.guard_held_phone();

-- 4. Lookup, with the recovery branch ----------------------------------------------------------------------------------------

-- As in 20261107000200, plus: when no account holds the phone but a recovery awaits it, the answer is that recovery's old
-- account. The holder of a phone always wins over a recovery.
CREATE OR REPLACE FUNCTION app.sign_in_lookup(p_phone text) RETURNS TABLE (account_id uuid, access_state text, dormant boolean)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT c.id AS account_id, c.access_state AS access_state,
         app.account_last_used(c.id) < pg_catalog.now() - interval '12 months' AS dormant
    FROM (SELECT a.id, a.access_state, a.created_at, 0 AS src,
                 CASE a.access_state WHEN 'enabled' THEN 0 WHEN 'recovery_locked' THEN 1 ELSE 2 END AS rank
            FROM app.app_accounts a
           WHERE a.verified_phone_e164 = p_phone
          UNION ALL
          SELECT a.id, a.access_state, a.created_at, 1 AS src, 0 AS rank
            FROM app.recovery_requests r
            JOIN app.app_accounts a ON a.id = r.old_account_id
           WHERE r.state = 'awaiting_verification' AND r.new_phone_e164 = p_phone) c
   ORDER BY c.src, c.rank, c.created_at, c.id
   LIMIT 1
$$;

-- 5. Completing a recovery ---------------------------------------------------------------------------------------------------

-- Called by the two bind functions under the phone's lock, after they have judged the account (enabled, not dormant for
-- a code sign-in). When a recovery awaits p_phone for p_account, the account takes the phone as its verified phone
-- (proof revision +1) and the recovery is completed. For a recovered member the new registry row binds the account to
-- the member again when p_rebind is set (the code path; the desk path binds from its own request). It does nothing
-- unless that recovery exists, and then it only does what the sign-in it belongs to does anyway, so calling it directly
-- gains nothing.
CREATE FUNCTION app.recovery_complete(p_phone text, p_account uuid, p_rebind boolean) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_rec record;
  v_rev bigint;
  v_reg record;
BEGIN
  SELECT r.id, r.organization_id, r.branch_id, r.member_id, r.staff_id
    INTO v_rec
    FROM app.recovery_requests r
   WHERE r.state = 'awaiting_verification' AND r.new_phone_e164 = p_phone AND r.old_account_id = p_account
     FOR UPDATE;
  IF NOT FOUND THEN
    RETURN;
  END IF;

  -- Only an enabled account that holds no phone takes it; anything else would hand a session to an account that has
  -- not proved the number.
  UPDATE app.app_accounts a
     SET verified_phone_e164 = p_phone, phone_verified_at = pg_catalog.now(),
         phone_proof_revision = a.phone_proof_revision + 1
   WHERE a.id = p_account AND a.access_state = 'enabled' AND a.verified_phone_e164 IS NULL
  RETURNING a.phone_proof_revision INTO v_rev;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'PHONE_ALREADY_BOUND';
  END IF;

  UPDATE app.recovery_requests r SET state = 'completed', new_account_id = p_account WHERE r.id = v_rec.id;

  IF v_rec.member_id IS NOT NULL THEN
    SELECT rg.id, rg.revision INTO v_reg
      FROM app.phone_registry rg
      JOIN app.member_records m
        ON m.organization_id = rg.organization_id AND m.branch_id = rg.branch_id AND m.id = rg.member_id
     WHERE rg.organization_id = v_rec.organization_id AND rg.branch_id = v_rec.branch_id
       AND rg.member_id = v_rec.member_id AND rg.phone_e164 = p_phone AND m.admission_state = 'registered'
       FOR UPDATE OF rg, m;
    IF FOUND THEN
      INSERT INTO app.admission_events
        (organization_id, branch_id, member_id, account_id, registry_id, event_kind, actor_role, actor_user_id)
      VALUES (v_rec.organization_id, v_rec.branch_id, v_rec.member_id, p_account, v_reg.id, 'recovery_completed',
              'system', p_account);
      IF p_rebind AND NOT EXISTS (SELECT 1 FROM app.member_auth_bindings b
                                   WHERE b.organization_id = v_rec.organization_id AND b.branch_id = v_rec.branch_id
                                     AND b.member_id = v_rec.member_id AND b.revoked_at IS NULL) THEN
        BEGIN
          INSERT INTO app.member_auth_bindings
            (organization_id, branch_id, member_id, account_id, verified_phone_e164, phone_proof_revision,
             registry_revision, bound_at)
          VALUES (v_rec.organization_id, v_rec.branch_id, v_rec.member_id, p_account, p_phone, v_rev,
                  v_reg.revision, pg_catalog.now());
        EXCEPTION WHEN unique_violation THEN
          -- The account is bound to another member of the branch: the admission check decides what that means.
          NULL;
        END;
      END IF;
    END IF;
  END IF;

  INSERT INTO app.audit_log
    (organization_id, branch_id, subject_kind, subject_id, action, actor_user_id, actor_role, after_redacted)
  VALUES (v_rec.organization_id, v_rec.branch_id,
          CASE WHEN v_rec.member_id IS NOT NULL THEN 'member' ELSE 'staff' END,
          COALESCE(v_rec.member_id, v_rec.staff_id), 'account_recovery_completed', p_account, 'system',
          pg_catalog.jsonb_build_object('recovery_id', v_rec.id, 'state', 'completed'));
END
$$;
REVOKE ALL ON FUNCTION app.recovery_complete(text, uuid, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.recovery_complete(text, uuid, boolean) TO app_api;

-- 6. Bind, with the recovery branch -------------------------------------------------------------------------------------------

-- As in 20261107000200, plus: the account that signs in with a recovered number takes it as its verified phone and
-- completes the recovery, before the staff rows of the phone are linked.
CREATE OR REPLACE FUNCTION app.sign_in_bind(p_phone text, p_new_account uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_found   record;
  v_account uuid;
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('phone:' || p_phone, 0));

  -- The lookup rules are read here, under the lock, so a later change to app.sign_in_lookup changes this too.
  SELECT l.account_id, l.access_state, l.dormant INTO v_found FROM app.sign_in_lookup(p_phone) l;
  IF FOUND THEN
    IF v_found.access_state = 'disabled' THEN
      RAISE EXCEPTION 'ACCOUNT_DISABLED';
    ELSIF v_found.access_state = 'recovery_locked' THEN
      RAISE EXCEPTION 'RECOVERY_IN_PROGRESS';
    ELSIF v_found.dormant THEN
      RAISE EXCEPTION 'DESK_SIGN_IN_REQUIRED';
    END IF;
    v_account := v_found.account_id;
    PERFORM app.recovery_complete(p_phone, v_account, true);
  ELSIF p_new_account IS NULL THEN
    RAISE EXCEPTION 'NOT_FOUND';
  ELSE
    INSERT INTO app.app_accounts (id, verified_phone_e164, phone_verified_at, phone_proof_revision)
    VALUES (p_new_account, p_phone, pg_catalog.now(), 1);
    v_account := p_new_account;
  END IF;

  PERFORM app.link_staff_by_phone(v_account, p_phone);
  RETURN v_account;
END
$$;

-- As in 20261107000400 (revised: the desk_bind admission event), plus: the account that signs in at the desk with a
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

-- 7. The recovery itself ------------------------------------------------------------------------------------------------------

-- A manager moves a member of the context branch (p_member) or a staff member of the context organization (p_staff,
-- exactly one of the two) to a new number. Returns {recovery_id, state, revoked_sessions, revoked_devices}; the state is
-- awaiting_verification, or completed when the person has no account.
CREATE FUNCTION app.account_recover(p_member uuid, p_staff uuid, p_new_phone text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_org        uuid := app.ctx_org();
  v_branch     uuid := app.ctx_branch();
  v_role       text := app.ctx_role();
  v_actor      uuid := app.actor_staff_id();
  v_old        text;
  v_again      text;
  v_phone      text;
  v_unfinished boolean;
  v_account    uuid;
  v_reg        uuid;
  v_counts     record;
  v_state      text;
  v_recovery   uuid;
  v_sessions   integer := 0;
  v_devices    integer := 0;
  v_result     jsonb;
BEGIN
  -- 1. The permission.
  IF NOT app.actor_session_ok() OR NOT app.actor_can('accounts.recover') THEN
    RAISE EXCEPTION 'STAFF_GRANT_REQUIRED';
  END IF;
  IF (p_member IS NULL) = (p_staff IS NULL) OR pg_catalog.btrim(COALESCE(p_reason, '')) = '' THEN
    RAISE EXCEPTION 'INVALID_REQUEST';
  END IF;
  IF p_new_phone IS NULL OR p_new_phone !~ '^\+[1-9][0-9]{1,14}$' THEN
    RAISE EXCEPTION 'PHONE_INVALID';
  END IF;

  -- 2. The subject: a member of this branch, or a staff member of this organization who works in this branch.
  IF p_member IS NOT NULL THEN
    SELECT m.phone_e164 INTO v_old
      FROM app.member_records m
     WHERE m.id = p_member AND m.organization_id = v_org AND m.branch_id = v_branch;
  ELSE
    SELECT sm.phone_e164 INTO v_old
      FROM app.staff_members sm
     WHERE sm.id = p_staff AND sm.organization_id = v_org AND app.staff_in_actor_branch(p_staff);
  END IF;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND';
  END IF;

  -- 3. Both numbers, in ascending text order, so two recoveries that swap numbers cannot wait for each other.
  FOR v_phone IN
    SELECT d.p FROM (SELECT DISTINCT n.p FROM (VALUES (v_old), (p_new_phone)) AS n (p) WHERE n.p IS NOT NULL) d
     ORDER BY d.p COLLATE "C"
  LOOP
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('phone:' || v_phone, 0));
  END LOOP;
  IF p_member IS NOT NULL THEN
    SELECT m.phone_e164 INTO v_again FROM app.member_records m WHERE m.id = p_member;
  ELSE
    SELECT sm.phone_e164 INTO v_again FROM app.staff_members sm WHERE sm.id = p_staff;
  END IF;
  IF v_again IS DISTINCT FROM v_old THEN
    RAISE EXCEPTION 'VERSION_CONFLICT';
  END IF;

  -- 4. The request rows, then the account (the member's live binding, or the staff row's account). An unfinished
  -- recovery of this person, or one that waits for this number, is judged below, in the order of the refusals.
  PERFORM 1 FROM app.recovery_requests r
   WHERE r.state IN ('pending_revocation', 'awaiting_verification')
     AND (r.member_id = p_member OR r.staff_id = p_staff OR r.new_phone_e164 = p_new_phone)
     ORDER BY r.id FOR UPDATE;
  v_unfinished := FOUND;

  IF p_member IS NOT NULL THEN
    SELECT b.account_id INTO v_account
      FROM app.member_auth_bindings b
     WHERE b.organization_id = v_org AND b.branch_id = v_branch AND b.member_id = p_member AND b.revoked_at IS NULL;
  ELSE
    SELECT sm.account_id INTO v_account FROM app.staff_members sm WHERE sm.id = p_staff;
  END IF;

  -- 5. Refusals.
  -- Nobody recovers themselves (D203: the desk and a manager other than the person do that).
  IF (v_account IS NOT NULL AND v_account IS NOT DISTINCT FROM app.ctx_account())
     OR (p_staff IS NOT NULL AND p_staff IS NOT DISTINCT FROM v_actor) THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;
  -- A person who also works, or is bound as a member, in another organization is not reachable from here.
  IF EXISTS (SELECT 1
               FROM app.staff_role_grants g
               JOIN app.staff_members sm ON sm.id = g.staff_id
              WHERE g.revoked_at IS NULL AND g.organization_id <> v_org
                AND ((v_account IS NOT NULL AND sm.account_id = v_account)
                     OR (v_old IS NOT NULL AND sm.phone_e164 = v_old)))
     OR (v_account IS NOT NULL
         AND EXISTS (SELECT 1 FROM app.member_auth_bindings b
                      WHERE b.account_id = v_account AND b.revoked_at IS NULL AND b.organization_id <> v_org)) THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;
  -- The rank ceiling: not above the acting role.
  IF (p_staff IS NOT NULL AND app.staff_outranks_actor(p_staff))
     OR app.account_outranks(v_account, v_old, v_org, v_role, v_actor) THEN
    RAISE EXCEPTION 'ROLE_GRANT_FORBIDDEN';
  END IF;
  IF EXISTS (SELECT 1 FROM app.app_accounts a WHERE a.verified_phone_e164 = p_new_phone) THEN
    RAISE EXCEPTION 'PHONE_ALREADY_BOUND';
  END IF;
  IF p_member IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM app.phone_registry rg WHERE rg.organization_id = v_org AND rg.phone_e164 = p_new_phone)
       OR EXISTS (SELECT 1 FROM app.member_records m WHERE m.organization_id = v_org AND m.phone_e164 = p_new_phone) THEN
      RAISE EXCEPTION 'PHONE_ALREADY_REGISTERED';
    END IF;
  ELSIF EXISTS (SELECT 1 FROM app.staff_members sm WHERE sm.organization_id = v_org AND sm.phone_e164 = p_new_phone) THEN
    RAISE EXCEPTION 'PHONE_ALREADY_REGISTERED';
  END IF;
  IF v_unfinished THEN
    RAISE EXCEPTION 'RECOVERY_IN_PROGRESS';
  END IF;

  -- 6. The account row, then registry, member and staff rows; the account is the same after the lock.
  IF v_account IS NOT NULL THEN
    PERFORM 1 FROM app.app_accounts a WHERE a.id = v_account FOR UPDATE;
  END IF;
  IF p_member IS NOT NULL THEN
    SELECT rg.id INTO v_reg FROM app.phone_registry rg
     WHERE rg.organization_id = v_org AND rg.branch_id = v_branch AND rg.member_id = p_member FOR UPDATE;
    UPDATE app.member_records m SET phone_e164 = p_new_phone WHERE m.id = p_member;
    IF v_reg IS NOT NULL THEN
      UPDATE app.phone_registry rg SET phone_e164 = p_new_phone, revision = rg.revision + 1 WHERE rg.id = v_reg;
    END IF;
    -- 7. The member's live binding ends; the sign-in with the new number makes a new one.
    UPDATE app.member_auth_bindings b
       SET revoked_at = pg_catalog.now(), revocation_reason = 'recovery'
     WHERE b.organization_id = v_org AND b.branch_id = v_branch AND b.member_id = p_member AND b.revoked_at IS NULL;
  ELSE
    UPDATE app.staff_members sm SET phone_e164 = p_new_phone WHERE sm.id = p_staff;
  END IF;

  IF v_account IS NOT NULL THEN
    -- 8. The account no longer holds a verified phone; its old proofs stop counting.
    UPDATE app.app_accounts a
       SET verified_phone_e164 = NULL, phone_verified_at = NULL, phone_proof_revision = a.phone_proof_revision + 1
     WHERE a.id = v_account;
    -- 9. The PIN goes, then every session, device and push token.
    DELETE FROM app.desktop_pins p WHERE p.account_id = v_account;
    SELECT r.revoked_sessions, r.revoked_devices INTO v_counts FROM app.account_revoke_sessions(v_account, p_reason) r;
    v_sessions := v_counts.revoked_sessions;
    v_devices := v_counts.revoked_devices;
    v_state := 'awaiting_verification';
  ELSE
    v_state := 'completed';
  END IF;

  -- 10. The request.
  INSERT INTO app.recovery_requests
    (organization_id, branch_id, member_id, staff_id, old_account_id, new_phone_e164, state, id_check_attested, reason,
     actor_user_id, actor_staff_id, actor_role, actor_session_id)
  VALUES (v_org, v_branch, p_member, p_staff, v_account, p_new_phone, v_state, true, pg_catalog.btrim(p_reason),
          app.ctx_account(), v_actor, v_role, app.ctx_session())
  RETURNING id INTO v_recovery;

  -- 11. History and audit; neither carries a phone number.
  IF p_member IS NOT NULL THEN
    INSERT INTO app.admission_events
      (organization_id, branch_id, member_id, account_id, registry_id, event_kind, reason, actor_role, actor_user_id,
       actor_staff_id, actor_session_id)
    VALUES (v_org, v_branch, p_member, v_account, v_reg, 'recovery_started', pg_catalog.btrim(p_reason), v_role,
            app.ctx_account(), v_actor, app.ctx_session());
  END IF;
  v_result := pg_catalog.jsonb_build_object(
    'recovery_id', v_recovery, 'state', v_state, 'revoked_sessions', v_sessions, 'revoked_devices', v_devices);
  INSERT INTO app.audit_log
    (organization_id, branch_id, subject_kind, subject_id, action, actor_user_id, actor_staff_id, actor_role,
     actor_session_id, after_redacted, reason)
  VALUES (v_org, v_branch, CASE WHEN p_member IS NOT NULL THEN 'member' ELSE 'staff' END,
          COALESCE(p_member, p_staff), 'account_recovery_started', app.ctx_account(), v_actor, v_role,
          app.ctx_session(), v_result, pg_catalog.btrim(p_reason));
  RETURN v_result;
END
$$;
REVOKE ALL ON FUNCTION app.account_recover(uuid, uuid, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.account_recover(uuid, uuid, text, text) TO app_api;
