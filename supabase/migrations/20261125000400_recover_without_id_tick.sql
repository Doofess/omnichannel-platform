-- S07 (D513): the ID tick of a number change is optional for a staff member who has never signed in.
-- app.account_recover gets a fifth parameter, p_id_checked. false is accepted only for a staff subject when no account is
-- involved and no member record moves with the staff row; otherwise ID_CHECK_REQUIRED is raised before any write and
-- nothing changes. A member's number always needs true, as the subject and as the other record of a staff subject.
--
-- The function body is copied whole from 20261108000300_recovery_both_records.sql (the latest definition) with three
-- changes and nothing else:
--   1. the fifth parameter p_id_checked boolean (the old four-argument function is dropped);
--   2. after the refusals of step 5 and before the first write, IF NOT COALESCE(p_id_checked, false) AND (v_mem IS NOT
--      NULL OR v_account IS NOT NULL) THEN RAISE EXCEPTION 'ID_CHECK_REQUIRED' (v_mem is the member subject or the member
--      record that moves with a staff subject);
--   3. the request row stores id_check_attested = COALESCE(p_id_checked, false) instead of true.
-- Lock order and re-checks are unchanged. recovery_requests_attested becomes CHECK (id_check_attested OR (old_account_id
-- IS NULL AND member_id IS NULL)): only a request that moves a staff row alone, with no account to sign out, may go
-- without the tick.

ALTER TABLE app.recovery_requests DROP CONSTRAINT recovery_requests_attested;
ALTER TABLE app.recovery_requests
  ADD CONSTRAINT recovery_requests_attested CHECK (id_check_attested OR (old_account_id IS NULL AND member_id IS NULL));

DROP FUNCTION app.account_recover(uuid, uuid, text, text);

CREATE FUNCTION app.account_recover(p_member uuid, p_staff uuid, p_new_phone text, p_reason text, p_id_checked boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_org        uuid := app.ctx_org();
  v_branch     uuid := app.ctx_branch();
  v_role       text := app.ctx_role();
  v_actor      uuid := app.actor_staff_id();
  v_old        text;
  v_ids        uuid[];
  v_acct_p     uuid;
  v_mem        uuid;
  v_mem_branch uuid;
  v_mem_phone  text;
  v_stf        uuid;
  v_stf_phone  text;
  v_acct_m     uuid;
  v_acct_s     uuid;
  v_sig        jsonb;
  v_sig_first  jsonb;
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

  -- 2 and 3. The subject, the person's other record, and the phone locks. Two passes: the first reads without a lock
  -- and then takes the phone locks of every number involved, in ascending text order, so two recoveries that swap
  -- numbers cannot wait for each other; the second reads everything again under the locks and raises VERSION_CONFLICT
  -- when anything differs.
  FOR v_pass IN 1..2 LOOP
    -- The subject: a member of this branch, or a staff member of this organization who works in this branch.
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
      IF v_pass = 1 THEN
        RAISE EXCEPTION 'NOT_FOUND';
      END IF;
      RAISE EXCEPTION 'VERSION_CONFLICT';
    END IF;

    -- The subject's account: the member's live binding, or the staff row's account.
    IF p_member IS NOT NULL THEN
      v_acct_p := (SELECT b.account_id FROM app.member_auth_bindings b
                    WHERE b.organization_id = v_org AND b.branch_id = v_branch AND b.member_id = p_member
                      AND b.revoked_at IS NULL);
    ELSE
      v_acct_p := (SELECT sm.account_id FROM app.staff_members sm WHERE sm.id = p_staff);
    END IF;

    -- The other record in the organization: found by the subject's account or by the old number. Staff phones and staff
    -- accounts are unique per organization, so the member path finds at most one staff row; when the two lookups find
    -- different rows, the person is not clear and nothing moves. Member phones are unique only per branch, so the
    -- staff path can find several member records (one per branch): two members with one number sit in different
    -- branches, at least one of them outside the manager's branch, which D389 refuses; that is the FORBIDDEN below.
    -- The member path does not look for another branch's member record with the same number: it stays as it is, as
    -- before D389 (a multi-branch case only, outside the decision). A disabled staff row and a revoked member record
    -- belong to a former staff member or member, not to the person's current records: they neither move nor block, and
    -- keep their numbers.
    v_mem := p_member;
    v_stf := p_staff;
    v_mem_branch := CASE WHEN p_member IS NOT NULL THEN v_branch END;
    IF p_member IS NOT NULL THEN
      SELECT pg_catalog.array_agg(sm.id) INTO v_ids
        FROM app.staff_members sm
       WHERE sm.organization_id = v_org AND sm.state IN ('active', 'invited')
         AND ((v_acct_p IS NOT NULL AND sm.account_id = v_acct_p)
              OR (v_old IS NOT NULL AND sm.phone_e164 = v_old));
    ELSE
      SELECT pg_catalog.array_agg(m.id) INTO v_ids
        FROM app.member_records m
       WHERE m.organization_id = v_org AND m.admission_state = 'registered'
         AND ((v_acct_p IS NOT NULL
               AND EXISTS (SELECT 1 FROM app.member_auth_bindings b
                            WHERE b.organization_id = m.organization_id AND b.branch_id = m.branch_id
                              AND b.member_id = m.id AND b.account_id = v_acct_p AND b.revoked_at IS NULL))
              OR (v_old IS NOT NULL AND m.phone_e164 = v_old));
    END IF;
    IF COALESCE(pg_catalog.cardinality(v_ids), 0) > 1 THEN
      IF v_pass = 1 THEN
        RAISE EXCEPTION 'FORBIDDEN';
      END IF;
      RAISE EXCEPTION 'VERSION_CONFLICT';
    ELSIF pg_catalog.cardinality(v_ids) = 1 THEN
      IF p_member IS NOT NULL THEN
        v_stf := v_ids[1];
      ELSE
        v_mem := v_ids[1];
      END IF;
    END IF;

    v_mem_phone := NULL;
    v_stf_phone := NULL;
    IF v_mem IS NOT NULL THEN
      SELECT m.branch_id, m.phone_e164 INTO v_mem_branch, v_mem_phone FROM app.member_records m WHERE m.id = v_mem;
    END IF;
    IF v_stf IS NOT NULL THEN
      SELECT sm.phone_e164 INTO v_stf_phone FROM app.staff_members sm WHERE sm.id = v_stf;
    END IF;
    -- The account of each record.
    v_acct_m := (SELECT b.account_id FROM app.member_auth_bindings b
                  WHERE b.organization_id = v_org AND b.branch_id = v_mem_branch AND b.member_id = v_mem
                    AND b.revoked_at IS NULL);
    v_acct_s := (SELECT sm.account_id FROM app.staff_members sm WHERE sm.id = v_stf);

    v_sig := pg_catalog.jsonb_build_array(
      v_old, v_mem, v_mem_branch, v_mem_phone, v_stf, v_stf_phone, v_acct_m, v_acct_s);
    IF v_pass = 1 THEN
      v_sig_first := v_sig;
      FOR v_phone IN
        SELECT d.p FROM (SELECT DISTINCT n.p
                           FROM (VALUES (v_old), (p_new_phone), (v_mem_phone), (v_stf_phone)) AS n (p)
                          WHERE n.p IS NOT NULL) d
         ORDER BY d.p COLLATE "C"
      LOOP
        PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('phone:' || v_phone, 0));
      END LOOP;
    ELSIF v_sig IS DISTINCT FROM v_sig_first THEN
      RAISE EXCEPTION 'VERSION_CONFLICT';
    END IF;
  END LOOP;

  -- 4. The request rows, then the account (the member's live binding, or the staff row's account; one account for
  -- both records). An unfinished recovery of either record, or one that waits for this number, is judged below, in the
  -- order of the refusals.
  PERFORM 1 FROM app.recovery_requests r
   WHERE r.state IN ('pending_revocation', 'awaiting_verification')
     AND (r.member_id = v_mem OR r.staff_id = v_stf OR r.new_phone_e164 = p_new_phone)
     ORDER BY r.id FOR UPDATE;
  v_unfinished := FOUND;

  IF v_acct_m IS NOT NULL AND v_acct_s IS NOT NULL AND v_acct_m <> v_acct_s THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;
  v_account := COALESCE(v_acct_m, v_acct_s);
  IF v_account IS NOT NULL THEN
    PERFORM 1 FROM app.app_accounts a WHERE a.id = v_account FOR UPDATE;
    -- The account is read again after its lock.
    IF v_acct_m IS DISTINCT FROM (SELECT b.account_id FROM app.member_auth_bindings b
                                   WHERE b.organization_id = v_org AND b.branch_id = v_mem_branch
                                     AND b.member_id = v_mem AND b.revoked_at IS NULL)
       OR v_acct_s IS DISTINCT FROM (SELECT sm.account_id FROM app.staff_members sm WHERE sm.id = v_stf) THEN
      RAISE EXCEPTION 'VERSION_CONFLICT';
    END IF;
  END IF;

  -- 5. Refusals.
  -- Nobody recovers themselves (D203: the desk and a manager other than the person do that): not the actor's staff
  -- row, and not an account of either record that is the acting account (an unbound own member record included).
  IF (v_acct_m IS NOT NULL AND v_acct_m IS NOT DISTINCT FROM app.ctx_account())
     OR (v_acct_s IS NOT NULL AND v_acct_s IS NOT DISTINCT FROM app.ctx_account())
     OR (v_stf IS NOT NULL AND v_stf IS NOT DISTINCT FROM v_actor) THEN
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
  -- The other record belongs to a branch the manager does not manage (D389).
  IF (v_mem IS NOT NULL AND v_mem_branch IS DISTINCT FROM v_branch)
     OR (v_stf IS NOT NULL AND NOT app.staff_in_actor_branch(v_stf)) THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;
  -- The rank ceiling: not above the acting role, for either record.
  IF (v_stf IS NOT NULL AND app.staff_outranks_actor(v_stf))
     OR app.account_outranks(v_account, v_old, v_org, v_role, v_actor) THEN
    RAISE EXCEPTION 'ROLE_GRANT_FORBIDDEN';
  END IF;
  IF EXISTS (SELECT 1 FROM app.app_accounts a WHERE a.verified_phone_e164 = p_new_phone) THEN
    RAISE EXCEPTION 'PHONE_ALREADY_BOUND';
  END IF;
  -- The new number must be free for every kind of record that moves.
  IF v_mem IS NOT NULL
     AND (EXISTS (SELECT 1 FROM app.phone_registry rg WHERE rg.organization_id = v_org AND rg.phone_e164 = p_new_phone)
          OR EXISTS (SELECT 1 FROM app.member_records m WHERE m.organization_id = v_org AND m.phone_e164 = p_new_phone)) THEN
    RAISE EXCEPTION 'PHONE_ALREADY_REGISTERED';
  END IF;
  IF v_stf IS NOT NULL
     AND EXISTS (SELECT 1 FROM app.staff_members sm WHERE sm.organization_id = v_org AND sm.phone_e164 = p_new_phone) THEN
    RAISE EXCEPTION 'PHONE_ALREADY_REGISTERED';
  END IF;
  IF v_unfinished THEN
    RAISE EXCEPTION 'RECOVERY_IN_PROGRESS';
  END IF;
  -- The ID tick (S07, D513): optional only when a staff row moves alone and no account is involved.
  IF NOT COALESCE(p_id_checked, false) AND (v_mem IS NOT NULL OR v_account IS NOT NULL) THEN
    RAISE EXCEPTION 'ID_CHECK_REQUIRED';
  END IF;

  -- 6. Registry, member and staff rows (the account row is held since step 4); both records move.
  IF v_mem IS NOT NULL THEN
    SELECT rg.id INTO v_reg FROM app.phone_registry rg
     WHERE rg.organization_id = v_org AND rg.branch_id = v_branch AND rg.member_id = v_mem FOR UPDATE;
    UPDATE app.member_records m SET phone_e164 = p_new_phone WHERE m.id = v_mem;
    IF v_reg IS NOT NULL THEN
      UPDATE app.phone_registry rg SET phone_e164 = p_new_phone, revision = rg.revision + 1 WHERE rg.id = v_reg;
    END IF;
    -- 7. The member's live binding ends; the sign-in with the new number makes a new one.
    UPDATE app.member_auth_bindings b
       SET revoked_at = pg_catalog.now(), revocation_reason = 'recovery'
     WHERE b.organization_id = v_org AND b.branch_id = v_branch AND b.member_id = v_mem AND b.revoked_at IS NULL;
  END IF;
  IF v_stf IS NOT NULL THEN
    UPDATE app.staff_members sm SET phone_e164 = p_new_phone WHERE sm.id = v_stf;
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

  -- 10. The request: one row for the person, with both ids when two records moved.
  INSERT INTO app.recovery_requests
    (organization_id, branch_id, member_id, staff_id, old_account_id, new_phone_e164, state, id_check_attested, reason,
     actor_user_id, actor_staff_id, actor_role, actor_session_id)
  VALUES (v_org, v_branch, v_mem, v_stf, v_account, p_new_phone, v_state, COALESCE(p_id_checked, false), pg_catalog.btrim(p_reason),
          app.ctx_account(), v_actor, v_role, app.ctx_session())
  RETURNING id INTO v_recovery;

  -- 11. History and audit; neither carries a phone number. The member's history gets its start event whenever a member
  -- moves; the audit subject is the record the manager opened.
  IF v_mem IS NOT NULL THEN
    INSERT INTO app.admission_events
      (organization_id, branch_id, member_id, account_id, registry_id, event_kind, reason, actor_role, actor_user_id,
       actor_staff_id, actor_session_id)
    VALUES (v_org, v_branch, v_mem, v_account, v_reg, 'recovery_started', pg_catalog.btrim(p_reason), v_role,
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
REVOKE ALL ON FUNCTION app.account_recover(uuid, uuid, text, text, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.account_recover(uuid, uuid, text, text, boolean) TO app_api;
