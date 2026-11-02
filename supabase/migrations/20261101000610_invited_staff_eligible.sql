-- Plan 30, Task 8 follow-up (D306, D203, D297): a phone a manager recorded for an `invited` staff member can receive the
-- WhatsApp code and be approved at the desk, so the link of 20261101000600 can happen at all. Each function below is
-- its live body with only the staff-state predicate widened from 'active' to ('active', 'invited'). `disabled` stays
-- excluded. Nothing here grants a staff power: the functions that do (actor_*, me_branches, account_has_staff_grant,
-- branch_team, ...) still require 'active', so an invited row grants nothing until it is linked.
-- Desk approval of an `active` unlinked staff row still does not link it (D203); only `invited` rows link.
--
-- Two further rules on the desk path of app.desk_request_approve (not on the WhatsApp attach):
--   1. Org scope. A desk approval is one organization vouching in person, not proof that the person holds the phone, so
--      it links only the approving organization's invited row (app.link_staff_rows with v_org). The WhatsApp code
--      proves possession and keeps the cross-organization app.link_staff_by_phone.
--   2. Rank ceiling (D297). Linking grants the row's roles, so the approver's ceiling applies: an invited row holding
--      a live grant the approver may not grant (app.staff_outranks_actor: area_manager, chain_admin, a higher rank, a
--      branch manager without staff.grant_branch_manager) is ROLE_GRANT_FORBIDDEN and the whole approval rolls back.

CREATE OR REPLACE FUNCTION app.phone_code_eligible(p_phone text)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  IF NOT app.actor_session_ok() THEN
    RAISE EXCEPTION 'UNAUTHENTICATED';
  END IF;
  RETURN EXISTS (
           SELECT 1
             FROM app.phone_registry r
             JOIN app.member_records m
               ON m.organization_id = r.organization_id AND m.branch_id = r.branch_id AND m.id = r.member_id
            WHERE r.phone_e164 = p_phone AND m.admission_state = 'registered')
      OR EXISTS (
           SELECT 1 FROM app.staff_members sm
            WHERE sm.phone_e164 = p_phone AND sm.state IN ('active', 'invited'));
END
$function$;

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
         AND sm.state IN ('active', 'invited')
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
