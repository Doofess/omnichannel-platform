-- Phone admission (plan 2, Task 8). Spec: docs/pilot/DATA_MODEL_AND_API.md section 4.6, steps 3 to 5.
-- app.admit_account is SECURITY DEFINER because the caller (app_api) may not read the phone registry or write
-- bindings. So it checks the actor itself: the account and session come from the verified context, never from an
-- argument, and the phone looked up is the account's own verified phone, never a parameter.
-- Result (jsonb): {state: pending | admitted | revoked, member_id?, member_active?, branch_whatsapp_phone_e164}.
-- A pending result is the same whether the phone is unlisted, listed in another branch or organization, or
-- listed for a revoked member: it carries nothing about the registry. The organization is derived from the branch
-- inside and is never returned. Errors are bare section 6 codes (no ids in any message).
-- Locks, in order: the caller's account, the registry row, the member row. A concurrent claim on the same phone
-- queues on the registry row; the partial unique indexes on live bindings are the final arbiter.

CREATE FUNCTION app.admit_account(p_branch_id uuid) RETURNS jsonb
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
  -- The proof must be the account's current one, on this very session.
  PERFORM 1
    FROM app.session_access s
   WHERE s.id = v_session AND s.phone_proof_revision = v_acc.phone_proof_revision;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'PHONE_NOT_VERIFIED';
  END IF;

  -- 2. Lock and look up. The organization comes from the branch.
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

  -- 3. No registry row: pending.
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

  -- 4. This account already holds a live binding in the branch: admitted again, nothing written.
  SELECT b.member_id INTO v_bound
    FROM app.member_auth_bindings b
   WHERE b.organization_id = v_org AND b.branch_id = p_branch_id
     AND b.account_id = v_account AND b.revoked_at IS NULL;
  IF FOUND THEN
    SELECT m.active INTO v_active
      FROM app.member_records m
     WHERE m.organization_id = v_org AND m.branch_id = p_branch_id AND m.id = v_bound;
    RETURN pg_catalog.jsonb_build_object(
      'state', 'admitted', 'member_id', v_bound, 'member_active', v_active,
      'branch_whatsapp_phone_e164', v_wa);
  END IF;

  -- 5. This account's binding to this member was revoked: only the recovery flow (D097) re-admits.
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

  -- 6. Bind. A concurrent claim on this phone queued on the registry row above; the live-binding unique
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

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA app FROM PUBLIC;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA app TO app_api;
