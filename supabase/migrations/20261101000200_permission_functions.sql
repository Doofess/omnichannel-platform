-- Plan 30, Task 3 (D288-D290, D297, D304): the SQL functions that compare a role directly now handle the
-- manager-family roles (vice_manager, fitness_manager, area_manager, chain_admin).
--
-- * app.role_in_manager_family(role) and app.role_rank(role) are IMMUTABLE mirrors of MANAGER_FAMILY and ROLE_RANK in
--   packages/booking-domain/src/roles.ts. A db test compares them with the TypeScript values.
-- * Each function below is its latest definition with only the role logic changed. The text comes from
--   pg_get_functiondef, so the header formatting is the database's; the comments in the bodies are the original ones.
-- * Left as they are, with the reason recorded in tests/integration/db/roles-permissions.test.ts (ALLOWED): provider
--   kinds (a trainer or consultant provider), relational trainer/consultant arms, and coarse
--   actor_has_role('manager') checks (spec section 3 ruling).

CREATE FUNCTION app.role_in_manager_family(p_role text) RETURNS boolean
LANGUAGE sql IMMUTABLE
SET search_path = ''
AS $$
  SELECT COALESCE(p_role IN ('manager', 'vice_manager', 'fitness_manager', 'area_manager', 'chain_admin'), false)
$$;

-- Rank in the grant ceiling (D297): a role may grant roles of a rank not above its own.
CREATE FUNCTION app.role_rank(p_role text) RETURNS int
LANGUAGE sql IMMUTABLE
SET search_path = ''
AS $$
  SELECT CASE p_role
    WHEN 'chain_admin' THEN 5
    WHEN 'area_manager' THEN 4
    WHEN 'manager' THEN 3
    WHEN 'vice_manager' THEN 2
    ELSE 1
  END
$$;

REVOKE ALL ON FUNCTION app.role_in_manager_family(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.role_rank(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.role_in_manager_family(text) TO app_api;
GRANT EXECUTE ON FUNCTION app.role_rank(text) TO app_api;

-- actor_may_write_appointment
CREATE OR REPLACE FUNCTION app.actor_may_write_appointment(p_appointment uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT COALESCE(
    EXISTS (
      SELECT 1 FROM app.appointments a
      WHERE a.id = p_appointment
        AND a.organization_id = app.ctx_org()
        AND a.branch_id = app.ctx_branch()
        AND CASE app.ctx_role()
          WHEN 'member' THEN
            (a.member_id = app.actor_member_id() OR a.partner_member_id = app.actor_member_id())
            AND a.kind IN ('trainer_session', 'couples_session')
            AND a.created_by_role = 'member'
            AND a.created_by_staff_id IS NULL
            AND a.created_by_account_id = app.ctx_account()
          WHEN 'trainer' THEN
            app.actor_has_role('trainer', true) AND a.provider_staff_id = app.actor_staff_id()
            AND (app.actor_trains_member(a.member_id)
                 OR (a.partner_member_id IS NOT NULL AND app.actor_trains_member(a.partner_member_id)))
          WHEN 'consultant' THEN
            app.actor_has_role('consultant', true)
            AND ((a.kind = 'consultant_meeting'
                  AND (a.provider_staff_id = app.actor_staff_id() OR a.created_by_staff_id = app.actor_staff_id()))
                 OR (a.kind IN ('trainer_session', 'couples_session')
                     AND a.created_by_staff_id = app.actor_staff_id()))
          WHEN 'receptionist' THEN
            app.actor_has_role('receptionist', true) AND a.kind = 'consultant_meeting'
          -- every manager-family role (manager, vice_manager, fitness_manager, area_manager, chain_admin): its own
          -- live write grant, and the permission for the kind of appointment
          ELSE
            app.role_in_manager_family(app.ctx_role())
            AND app.actor_has_role(app.ctx_role(), true)
            AND CASE WHEN a.kind IN ('trainer_session', 'couples_session')
                     THEN app.actor_can('appointments.manage_workouts')
                     ELSE app.actor_can('appointments.manage_consultant_meetings') END
        END
    ),
    false)
$function$;

-- check_import_approver
CREATE OR REPLACE FUNCTION app.check_import_approver()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_manager_columns text[] := ARRAY['approved_digest', 'approved_by_staff_id', 'approved_at', 'version', 'updated_at'];
BEGIN
  IF app.role_in_manager_family(app.ctx_role()) THEN
    -- A manager-family role acting through the API approves, as themselves, and changes nothing else.
    IF TG_OP <> 'UPDATE' THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'FORBIDDEN';
    END IF;
    IF (pg_catalog.to_jsonb(NEW) - v_manager_columns) IS DISTINCT FROM (pg_catalog.to_jsonb(OLD) - v_manager_columns) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'FORBIDDEN';
    END IF;
    IF NEW.approved_by_staff_id IS NOT NULL AND NEW.approved_by_staff_id IS DISTINCT FROM app.actor_staff_id() THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'FORBIDDEN';
    END IF;
  END IF;

  IF NEW.approved_by_staff_id IS NOT NULL THEN
    IF TG_OP = 'UPDATE' THEN
      IF NEW.approved_by_staff_id IS NOT DISTINCT FROM OLD.approved_by_staff_id THEN
        RETURN NEW;
      END IF;
    END IF;
    -- Setting the approver through the API: a verified role holding import.approve, naming themselves.
    IF app.ctx_role() IS NOT NULL THEN
      IF NOT (app.actor_can('import.approve')
              AND NEW.approved_by_staff_id IS NOT DISTINCT FROM app.actor_staff_id()) THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'FORBIDDEN';
      END IF;
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM app.staff_role_grants g
      WHERE g.organization_id = NEW.organization_id AND g.branch_id = NEW.branch_id
        AND g.staff_id = NEW.approved_by_staff_id
        AND EXISTS (SELECT 1 FROM app.role_permissions rp WHERE rp.role = g.role AND rp.permission = 'import.approve')
        AND g.can_write AND g.revoked_at IS NULL) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'STAFF_GRANT_REQUIRED';
    END IF;
  END IF;
  RETURN NEW;
END
$function$;

-- check_override_manager
CREATE OR REPLACE FUNCTION app.check_override_manager()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM app.staff_role_grants g
    WHERE g.organization_id = NEW.organization_id AND g.branch_id = NEW.branch_id
      AND g.staff_id = NEW.manager_staff_id AND app.role_in_manager_family(g.role)
      AND g.can_write AND g.revoked_at IS NULL) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'STAFF_GRANT_REQUIRED';
  END IF;
  RETURN NEW;
END
$function$;

-- couple_has_future_sessions
CREATE OR REPLACE FUNCTION app.couple_has_future_sessions(p_couple_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT app.actor_can('members.couples')
     AND EXISTS (
       SELECT 1 FROM app.appointments a
        WHERE a.organization_id = app.ctx_org() AND a.branch_id = app.ctx_branch()
          AND a.couple_id = p_couple_id AND a.kind = 'couples_session' AND a.status = 'confirmed'
          AND a.starts_at > pg_catalog.now())
$function$;

-- couple_request_answer
CREATE OR REPLACE FUNCTION app.couple_request_answer(p_request uuid, p_member uuid, p_answer text, p_via text, p_operation uuid)
 RETURNS TABLE(state text, couple_id uuid)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
#variable_conflict use_column
DECLARE
  v_role text := app.ctx_role();
  v_org uuid := app.ctx_org();
  v_branch uuid := app.ctx_branch();
  v_desk_staff uuid;
  v_req app.couple_link_requests%ROWTYPE;
  v_is_a boolean;
  v_other text;
  v_other_member uuid;
  v_ta uuid;
  v_tb uuid;
  v_couple uuid;
  v_version int;
  v_closed boolean;
  v_new_state text;
BEGIN
  IF v_role IS NULL OR v_org IS NULL OR v_branch IS NULL OR app.ctx_account() IS NULL OR app.ctx_session() IS NULL
     OR NOT app.actor_session_ok() THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;
  IF p_request IS NULL OR p_member IS NULL OR p_answer IS NULL OR p_answer NOT IN ('confirmed', 'declined')
     OR p_via IS NULL OR p_via NOT IN ('app', 'desk') THEN
    RAISE EXCEPTION 'INVALID_REQUEST';
  END IF;
  IF v_role = 'member' THEN
    IF p_via <> 'app' OR app.actor_member_id() IS DISTINCT FROM p_member THEN
      RAISE EXCEPTION 'FORBIDDEN';
    END IF;
  ELSIF v_role = 'receptionist' OR app.role_in_manager_family(v_role) THEN
    IF p_via <> 'desk' OR NOT app.actor_has_role(v_role, true) THEN
      RAISE EXCEPTION 'FORBIDDEN';
    END IF;
    v_desk_staff := app.actor_staff_id();
  ELSE
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  -- The request's two members first (they are fixed for the row), then lock them ascending, then the request.
  SELECT r.* INTO v_req FROM app.couple_link_requests r
   WHERE r.id = p_request AND r.organization_id = v_org AND r.branch_id = v_branch;
  IF NOT FOUND OR p_member NOT IN (v_req.member_a, v_req.member_b) THEN
    RAISE EXCEPTION 'NOT_FOUND';
  END IF;
  PERFORM 1 FROM app.member_records m
   WHERE m.organization_id = v_org AND m.branch_id = v_branch AND m.id = v_req.member_a FOR UPDATE;
  PERFORM 1 FROM app.member_records m
   WHERE m.organization_id = v_org AND m.branch_id = v_branch AND m.id = v_req.member_b FOR UPDATE;
  SELECT r.* INTO v_req FROM app.couple_link_requests r WHERE r.id = p_request FOR UPDATE;

  -- Re-check everything after the locks: an earlier answer may have closed or answered the request meanwhile.
  IF v_req.state <> 'open' OR v_req.expires_at <= pg_catalog.now() THEN
    RAISE EXCEPTION 'COUPLE_REQUEST_CLOSED';
  END IF;
  v_is_a := p_member = v_req.member_a;
  IF (v_is_a AND v_req.a_answer IS NOT NULL) OR (NOT v_is_a AND v_req.b_answer IS NOT NULL) THEN
    RAISE EXCEPTION 'COUPLE_REQUEST_ANSWERED';
  END IF;
  v_other := CASE WHEN v_is_a THEN v_req.b_answer ELSE v_req.a_answer END;
  v_other_member := CASE WHEN v_is_a THEN v_req.member_b ELSE v_req.member_a END;

  IF p_answer = 'confirmed' AND v_other = 'confirmed' THEN
    -- Ruling 7 again, with nothing written yet.
    IF EXISTS (SELECT 1 FROM app.member_records m
                WHERE m.organization_id = v_org AND m.branch_id = v_branch
                  AND m.id IN (v_req.member_a, v_req.member_b) AND m.admission_state <> 'registered') THEN
      RAISE EXCEPTION 'INVALID_REQUEST';
    END IF;
    IF EXISTS (SELECT 1 FROM app.member_records m
                WHERE m.organization_id = v_org AND m.branch_id = v_branch
                  AND m.id IN (v_req.member_a, v_req.member_b) AND m.couple_id IS NOT NULL) THEN
      RAISE EXCEPTION 'MEMBER_ALREADY_LINKED';
    END IF;
    SELECT ta.trainer_staff_id INTO v_ta FROM app.trainer_assignments ta
     WHERE ta.organization_id = v_org AND ta.branch_id = v_branch AND ta.member_id = v_req.member_a
       AND ta.valid_from <= pg_catalog.now() AND (ta.valid_until IS NULL OR ta.valid_until > pg_catalog.now());
    SELECT ta.trainer_staff_id INTO v_tb FROM app.trainer_assignments ta
     WHERE ta.organization_id = v_org AND ta.branch_id = v_branch AND ta.member_id = v_req.member_b
       AND ta.valid_from <= pg_catalog.now() AND (ta.valid_until IS NULL OR ta.valid_until > pg_catalog.now());
    IF v_ta IS NULL OR v_tb IS NULL OR v_ta <> v_tb THEN
      RAISE EXCEPTION 'COUPLE_TRAINER_MISMATCH';
    END IF;

    v_couple := pg_catalog.gen_random_uuid();
    INSERT INTO app.couples (id, organization_id, branch_id, member_a, member_b, linked_by_staff_id)
    VALUES (v_couple, v_org, v_branch, v_req.member_a, v_req.member_b, v_req.requested_by_staff_id);
    UPDATE app.member_records m SET couple_id = v_couple
     WHERE m.organization_id = v_org AND m.branch_id = v_branch AND m.id IN (v_req.member_a, v_req.member_b);

    INSERT INTO app.outbox_events
      (id, organization_id, branch_id, aggregate_kind, aggregate_id, aggregate_version, event_kind, payload_version,
       payload, dedup_key, occurred_at, available_at)
    VALUES (pg_catalog.gen_random_uuid(), v_org, v_branch, 'couple', v_couple, 1, 'couple.linked', 1,
            pg_catalog.jsonb_build_object(
              'couple_id', v_couple, 'member_a', v_req.member_a, 'member_b', v_req.member_b,
              'trainer_staff_id', v_ta, 'request_id', v_req.id,
              'requested_by_staff_id', v_req.requested_by_staff_id),
            'couple.linked:' || v_couple::text, pg_catalog.now(), pg_catalog.now());
    INSERT INTO app.audit_log
      (organization_id, branch_id, subject_kind, subject_id, action, actor_user_id, actor_staff_id, actor_role,
       actor_session_id, operation_id, before_redacted, after_redacted, reason)
    SELECT v_org, v_branch, 'member', pair.me, 'couple.link', app.ctx_account(), v_desk_staff, v_role,
           app.ctx_session(), p_operation,
           pg_catalog.jsonb_build_object('couple_id', NULL),
           pg_catalog.jsonb_build_object(
             'couple_id', v_couple, 'partner_member_id', pair.partner, 'request_id', v_req.id,
             'requested_by_staff_id', v_req.requested_by_staff_id),
           NULL
      FROM (VALUES (v_req.member_a, v_req.member_b), (v_req.member_b, v_req.member_a)) AS pair (me, partner);
    v_new_state := 'linked';
  ELSIF p_answer = 'declined' THEN
    v_new_state := 'declined';
  ELSE
    v_new_state := 'open';
  END IF;
  v_closed := v_new_state <> 'open';

  UPDATE app.couple_link_requests r SET
    a_answer = CASE WHEN v_is_a THEN p_answer ELSE r.a_answer END,
    a_answered_at = CASE WHEN v_is_a THEN pg_catalog.now() ELSE r.a_answered_at END,
    a_via = CASE WHEN v_is_a THEN p_via ELSE r.a_via END,
    a_desk_staff_id = CASE WHEN v_is_a THEN v_desk_staff ELSE r.a_desk_staff_id END,
    b_answer = CASE WHEN v_is_a THEN r.b_answer ELSE p_answer END,
    b_answered_at = CASE WHEN v_is_a THEN r.b_answered_at ELSE pg_catalog.now() END,
    b_via = CASE WHEN v_is_a THEN r.b_via ELSE p_via END,
    b_desk_staff_id = CASE WHEN v_is_a THEN r.b_desk_staff_id ELSE v_desk_staff END,
    state = v_new_state,
    closed_at = CASE WHEN v_closed THEN pg_catalog.now() ELSE NULL END,
    couple_id = v_couple
   WHERE r.id = p_request
  RETURNING r.version INTO v_version;

  IF v_new_state = 'declined' THEN
    INSERT INTO app.outbox_events
      (id, organization_id, branch_id, aggregate_kind, aggregate_id, aggregate_version, event_kind, payload_version,
       payload, dedup_key, occurred_at, available_at)
    VALUES (pg_catalog.gen_random_uuid(), v_org, v_branch, 'couple_request', p_request, v_version,
            'couple_request.declined', 1,
            pg_catalog.jsonb_build_object(
              'request_id', p_request, 'declined_by_member_id', p_member, 'other_member_id', v_other_member,
              'requested_by_staff_id', v_req.requested_by_staff_id),
            'couple_request.declined:' || p_request::text, pg_catalog.now(), pg_catalog.now());
  END IF;

  RETURN QUERY SELECT v_new_state, v_couple;
END
$function$;

-- desk_request_approve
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

-- desk_request_decline
CREATE OR REPLACE FUNCTION app.desk_request_decline(p_request uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_role   text := app.ctx_role();
  v_org    uuid := app.ctx_org();
  v_branch uuid := app.ctx_branch();
  v_staff  uuid;
  v_req    record;
BEGIN
  IF NOT app.actor_can('members.desk_verify') THEN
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
$function$;

-- desk_requests_open
CREATE OR REPLACE FUNCTION app.desk_requests_open()
 RETURNS TABLE(id uuid, phone_e164 text, requested_at timestamp with time zone, reference text, member_id uuid, member_name text, staff_id uuid, staff_name text, version bigint)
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
$function$;

-- guard_appointment_identity
CREATE OR REPLACE FUNCTION app.guard_appointment_identity()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
BEGIN
  IF current_user = 'app_api'
     AND (NEW.organization_id IS DISTINCT FROM OLD.organization_id
          OR NEW.branch_id IS DISTINCT FROM OLD.branch_id
          OR NEW.member_id IS DISTINCT FROM OLD.member_id
          OR NEW.partner_member_id IS DISTINCT FROM OLD.partner_member_id
          OR NEW.couple_id IS DISTINCT FROM OLD.couple_id
          OR (NEW.kind IS DISTINCT FROM OLD.kind AND NOT app.role_in_manager_family(app.ctx_role()))
          OR NEW.created_by_account_id IS DISTINCT FROM OLD.created_by_account_id
          OR NEW.created_by_staff_id IS DISTINCT FROM OLD.created_by_staff_id
          OR NEW.created_by_role IS DISTINCT FROM OLD.created_by_role) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'FORBIDDEN';
  END IF;
  RETURN NULL;
END
$function$;

-- guard_member_admin_update
CREATE OR REPLACE FUNCTION app.guard_member_admin_update()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
BEGIN
  -- The active flag and the membership expiry need members.activity; the admission state needs members.admission.
  IF current_user = 'app_api' AND session_user <> 'app_operator'
     AND (NEW.active IS DISTINCT FROM OLD.active
          OR NEW.membership_expires_on IS DISTINCT FROM OLD.membership_expires_on)
     AND NOT app.actor_can('members.activity') THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'FORBIDDEN';
  END IF;
  IF current_user = 'app_api' AND session_user <> 'app_operator'
     AND NEW.admission_state IS DISTINCT FROM OLD.admission_state
     AND NOT app.actor_can('members.admission') THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'FORBIDDEN';
  END IF;
  IF current_user = 'app_api' AND session_user <> 'app_operator'
     AND NEW.couple_id IS DISTINCT FROM OLD.couple_id
     AND NOT app.actor_can('members.couples') THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'FORBIDDEN';
  END IF;
  RETURN NEW;
END
$function$;

-- guard_package_admin_update
CREATE OR REPLACE FUNCTION app.guard_package_admin_update()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
BEGIN
  IF current_user = 'app_api' AND session_user <> 'app_operator' THEN
    IF NEW.count IS DISTINCT FROM OLD.count
       OR NEW.price_per_workout_minor IS DISTINCT FROM OLD.price_per_workout_minor
       OR NEW.source IS DISTINCT FROM OLD.source
       OR NEW.purchased_at IS DISTINCT FROM OLD.purchased_at
       OR NEW.member_id IS DISTINCT FROM OLD.member_id THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'FORBIDDEN';
    END IF;
    IF NEW.expires_on IS DISTINCT FROM OLD.expires_on
       AND NOT app.actor_can('packages.extend_expiry') THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'FORBIDDEN';
    END IF;
  END IF;
  RETURN NEW;
END
$function$;

-- guard_staff_card
CREATE OR REPLACE FUNCTION app.guard_staff_card()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE
  v_manager boolean := app.role_in_manager_family(app.ctx_role());
BEGIN
  IF current_user = 'app_api' AND session_user <> 'app_operator' THEN
    IF TG_OP = 'UPDATE' AND (NEW.id IS DISTINCT FROM OLD.id
                             OR NEW.organization_id IS DISTINCT FROM OLD.organization_id
                             OR NEW.branch_id IS DISTINCT FROM OLD.branch_id
                             OR NEW.staff_id IS DISTINCT FROM OLD.staff_id
                             OR NEW.created_at IS DISTINCT FROM OLD.created_at) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'FORBIDDEN';
    END IF;
    IF NOT v_manager THEN
      IF TG_OP = 'INSERT' THEN
        IF NEW.hidden_at IS NOT NULL OR NEW.photo_hidden_at IS NOT NULL OR NEW.background_hidden_at IS NOT NULL THEN
          RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'FORBIDDEN';
        END IF;
      ELSE
        IF NEW.hidden_at IS DISTINCT FROM OLD.hidden_at
           OR NEW.hidden_by_staff_id IS DISTINCT FROM OLD.hidden_by_staff_id THEN
          RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'FORBIDDEN';
        END IF;
        IF (NEW.photo_hidden_at IS DISTINCT FROM OLD.photo_hidden_at
            OR NEW.photo_hidden_by_staff_id IS DISTINCT FROM OLD.photo_hidden_by_staff_id)
           AND NOT (NEW.photo_hidden_at IS NULL AND NEW.photo_hidden_by_staff_id IS NULL
                    AND NEW.photo_media_id IS DISTINCT FROM OLD.photo_media_id) THEN
          RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'FORBIDDEN';
        END IF;
        IF (NEW.background_hidden_at IS DISTINCT FROM OLD.background_hidden_at
            OR NEW.background_hidden_by_staff_id IS DISTINCT FROM OLD.background_hidden_by_staff_id)
           AND NOT (NEW.background_hidden_at IS NULL AND NEW.background_hidden_by_staff_id IS NULL
                    AND NEW.background_media_id IS DISTINCT FROM OLD.background_media_id) THEN
          RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'FORBIDDEN';
        END IF;
      END IF;
    END IF;
    IF NEW.phone_visible AND (TG_OP = 'INSERT' OR NOT OLD.phone_visible)
       AND NEW.staff_id IS DISTINCT FROM app.actor_staff_id() THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'FORBIDDEN';
    END IF;
  END IF;
  RETURN NEW;
END
$function$;

-- guard_staff_certificate
CREATE OR REPLACE FUNCTION app.guard_staff_certificate()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
BEGIN
  IF current_user = 'app_api' AND session_user <> 'app_operator' THEN
    IF TG_OP = 'UPDATE' AND (OLD.removed_at IS NOT NULL
                             OR NEW.id IS DISTINCT FROM OLD.id
                             OR NEW.organization_id IS DISTINCT FROM OLD.organization_id
                             OR NEW.branch_id IS DISTINCT FROM OLD.branch_id
                             OR NEW.card_id IS DISTINCT FROM OLD.card_id
                             OR NEW.created_at IS DISTINCT FROM OLD.created_at) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'FORBIDDEN';
    END IF;
    IF NOT app.role_in_manager_family(app.ctx_role())
       AND ((TG_OP = 'INSERT' AND NEW.hidden_at IS NOT NULL)
            OR (TG_OP = 'UPDATE' AND (NEW.hidden_at IS DISTINCT FROM OLD.hidden_at
                                      OR NEW.hidden_by_staff_id IS DISTINCT FROM OLD.hidden_by_staff_id))) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'FORBIDDEN';
    END IF;
  END IF;
  RETURN NEW;
END
$function$;

-- record_import_approval
CREATE OR REPLACE FUNCTION app.record_import_approval()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_role text := app.ctx_role();
  v_actor_role text;
  v_action text;
  v_staff uuid;
  v_before jsonb;
  v_after jsonb;
BEGIN
  v_actor_role := CASE
    WHEN v_role IN ('member', 'trainer', 'consultant', 'receptionist', 'operator') OR app.role_in_manager_family(v_role) THEN v_role
    ELSE 'system' END;
  IF OLD.approved_at IS NULL AND NEW.approved_at IS NOT NULL THEN
    v_action := 'import_approved';
    v_staff := NEW.approved_by_staff_id;
    v_after := pg_catalog.jsonb_build_object(
      'approved_digest', pg_catalog.encode(NEW.approved_digest, 'hex'), 'approved_at', NEW.approved_at);
  ELSIF OLD.approved_at IS NOT NULL AND NEW.approved_at IS NULL THEN
    v_action := 'import_approval_withdrawn';
    v_staff := CASE WHEN v_role IN ('trainer', 'consultant', 'receptionist') OR app.role_in_manager_family(v_role) THEN app.actor_staff_id() END;
    v_before := pg_catalog.jsonb_build_object(
      'approved_digest', pg_catalog.encode(OLD.approved_digest, 'hex'), 'approved_at', OLD.approved_at,
      'approved_by_staff_id', OLD.approved_by_staff_id);
  ELSE
    RETURN NULL;
  END IF;
  INSERT INTO app.audit_log
    (organization_id, branch_id, subject_kind, subject_id, action, actor_user_id, actor_staff_id, actor_role,
     actor_session_id, actor_operator_id, before_redacted, after_redacted)
  VALUES
    (NEW.organization_id, NEW.branch_id, 'import_batch', NEW.id, v_action, app.ctx_account(), v_staff, v_actor_role,
     app.ctx_session(), app.ctx_operator(), v_before, v_after);
  RETURN NULL;
END
$function$;
