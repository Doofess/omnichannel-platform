-- D203: staff verify their phone at the reception desk too, when no WhatsApp code reaches them. The request's phone
-- may now name a registered member, a staff member recorded with that phone, or both; one approval verifies the
-- account's phone once. Desk approval never links a staff member to an account (linking stays an operator action:
-- it would grant staff powers), so a staff subject only changes the account's verified phone; the staff powers
-- themselves still follow D167 (verified phone equals the recorded one) once the operator has linked the account.
--
-- The staff subject of a request: a staff member of the branch's organization whose recorded phone is the request's
-- phone, who is active, holds a live role grant in the branch, and is either unlinked or linked to the requesting
-- account. A staff member with that phone linked to a different account answers PHONE_ALREADY_BOUND.
-- Lock order stays: request, account, registry row, member, then the staff member.

-- 1. The request records the proof revision it produced ------------------------------------------------------

ALTER TABLE app.desk_verification_requests ADD COLUMN phone_proof_revision bigint;

-- An approval now has a member subject, a staff subject, or both: the proof revision is what every approval sets.
ALTER TABLE app.desk_verification_requests DROP CONSTRAINT desk_verification_requests_member_check;
ALTER TABLE app.desk_verification_requests ADD CONSTRAINT desk_verification_requests_member_check
  CHECK (member_id IS NULL OR state = 'approved');
ALTER TABLE app.desk_verification_requests ADD CONSTRAINT desk_verification_requests_proof_check
  CHECK (phone_proof_revision IS NULL OR state = 'approved');
ALTER TABLE app.desk_verification_requests ADD CONSTRAINT desk_verification_requests_approved_check
  CHECK (state <> 'approved' OR member_id IS NOT NULL OR phone_proof_revision IS NOT NULL);

-- 2. The staff list shows the staff subject -----------------------------------------------------------------

DROP FUNCTION app.desk_requests_open();

CREATE FUNCTION app.desk_requests_open()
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
     AND a.verified_phone_e164 IS NULL
     AND a.access_state = 'enabled'
   ORDER BY r.created_at, r.id;
END
$$;

-- 3. Approval -----------------------------------------------------------------------------------------------

DROP FUNCTION app.desk_request_approve(uuid, uuid);

-- Approves the request: the account's verified phone becomes the request's phone; the registered member (if any) is
-- bound to the account; a staff subject (if any) is only audited. p_member and p_staff are the subjects the staff
-- member was shown (NULL = none shown); if either differs from the current one the answer is VERSION_CONFLICT.
CREATE FUNCTION app.desk_request_approve(p_request uuid, p_member uuid, p_staff uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_role       text := app.ctx_role();
  v_org        uuid := app.ctx_org();
  v_branch     uuid := app.ctx_branch();
  v_staff      uuid;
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

  -- 2. The request (a concurrent approval queues here and finds it decided). Nobody approves their own.
  SELECT r.id, r.account_id, r.phone_e164 INTO v_req
    FROM app.desk_verification_requests r
   WHERE r.id = p_request AND r.organization_id = v_org AND r.branch_id = v_branch AND r.state = 'open'
     FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'DESK_REQUEST_CLOSED';
  END IF;
  IF v_req.account_id = app.ctx_account() THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  -- 3. The account. The code arrived meanwhile (or the account was disabled or locked): nothing left to approve.
  SELECT a.verified_phone_e164, a.access_state INTO v_acc
    FROM app.app_accounts a WHERE a.id = v_req.account_id FOR UPDATE;
  IF v_acc.verified_phone_e164 IS NOT NULL OR v_acc.access_state <> 'enabled' THEN
    RAISE EXCEPTION 'DESK_REQUEST_CLOSED';
  END IF;

  -- 4. A staff member recorded with this phone is linked to a different account: that account owns the phone.
  IF EXISTS (SELECT 1 FROM app.staff_members sm
              WHERE sm.organization_id = v_org AND sm.phone_e164 = v_req.phone_e164 AND sm.state = 'active'
                AND sm.account_id IS NOT NULL AND sm.account_id <> v_req.account_id
                AND EXISTS (SELECT 1 FROM app.staff_role_grants g
                             WHERE g.organization_id = sm.organization_id AND g.branch_id = v_branch
                               AND g.staff_id = sm.id AND g.revoked_at IS NULL)) THEN
    RAISE EXCEPTION 'PHONE_ALREADY_BOUND';
  END IF;

  -- 5. The current subjects: the registered member, then the staff member (locked in that order).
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

  -- 6. Neither a registered member nor a staff member for the phone.
  IF v_cur_member IS NULL AND v_cur_staff IS NULL THEN
    RAISE EXCEPTION 'PHONE_NOT_REGISTERED';
  END IF;
  -- 7. The staff member approves the people they were shown, not whoever the records name now.
  IF p_member IS DISTINCT FROM v_cur_member OR p_staff IS DISTINCT FROM v_cur_staff THEN
    RAISE EXCEPTION 'VERSION_CONFLICT';
  END IF;

  -- 8. Another enabled account holds the number, as a verified phone or in a live binding.
  IF EXISTS (SELECT 1 FROM app.app_accounts a
              WHERE a.verified_phone_e164 = v_req.phone_e164 AND a.id <> v_req.account_id
                AND a.access_state <> 'disabled')
     OR EXISTS (SELECT 1 FROM app.member_auth_bindings b
                  JOIN app.app_accounts a ON a.id = b.account_id
                 WHERE b.verified_phone_e164 = v_req.phone_e164 AND b.account_id <> v_req.account_id
                   AND b.revoked_at IS NULL AND a.access_state <> 'disabled') THEN
    RAISE EXCEPTION 'PHONE_ALREADY_BOUND';
  END IF;

  -- 9. The account's verified phone.
  UPDATE app.app_accounts
     SET verified_phone_e164 = v_req.phone_e164, phone_verified_at = pg_catalog.now(),
         phone_proof_revision = phone_proof_revision + 1
   WHERE id = v_req.account_id
  RETURNING phone_proof_revision INTO v_rev;

  -- 10. The binding, for a member subject. A live binding of the member or of the account in this branch is a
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

  -- 11. The request.
  UPDATE app.desk_verification_requests
     SET state = 'approved', member_id = v_cur_member, phone_proof_revision = v_rev, decided_by_staff_id = v_staff,
         decided_role = v_role, decided_session_id = app.ctx_session(), decided_at = pg_catalog.now()
   WHERE id = v_req.id;

  -- 12. The audit rows name the approving staff member.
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

-- 4. /me agrees with a staff-only approval -------------------------------------------------------------------

-- As in 20261023000700, plus: a desk approval with no member subject writes no binding, so the proof it produced is
-- recognised from the approved request itself (its stored proof revision, for the account's current phone).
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
              OR EXISTS (SELECT 1 FROM app.member_auth_bindings b
                          WHERE b.account_id = a.id AND b.revoked_at IS NULL
                            AND b.phone_proof_revision = a.phone_proof_revision
                            AND b.verified_phone_e164 = a.verified_phone_e164)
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

REVOKE ALL ON FUNCTION
  app.desk_requests_open(),
  app.desk_request_approve(uuid, uuid, uuid)
FROM PUBLIC;
GRANT EXECUTE ON FUNCTION
  app.desk_requests_open(),
  app.desk_request_approve(uuid, uuid, uuid)
TO app_api;
