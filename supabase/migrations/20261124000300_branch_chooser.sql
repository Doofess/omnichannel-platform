-- S03 part 2: the branch chooser's server side.
--
--   1. app.device_push_tokens.session_id: the session that registered the token (nullable, no backfill, no foreign key; the
--      functions below join on it and check the account). A token with no session is a token registered before this
--      migration.
--   2. app.push_token_branch_signed_in(device, branch): for the push worker. True when the token exists and either no
--      marker exists for its account and the branch, or the token's own session is valid, unexpired, in the account's
--      current epoch and not signed out of the branch. This replaces the worker's per-account check
--      (app.account_branch_signed_in, which stays but is no longer called by the worker): a sign-out of a branch now stops
--      the pushes of the devices that were signed out of it, not of every device of the account (#186).
--   3. app.push_branch_label(account, branch, language): the branch name for a push title, for an account that has another
--      usable branch (app.account_has_other_branch), else NULL.
--   4. app.admit_staff_client_branches(): the sign-in lookup. For the caller's account, in the organizations where it holds
--      a usable staff role, it binds the account to a registered, visible, free client card of its verified phone in each
--      branch where it has neither a staff grant nor a binding. It writes only 'bind' events and never raises.
--   5. app.me_branches: each entry with a staff_id gains staff_phone_ok (the staff row's phone is the account's verified
--      phone). Every other key is kept.
--
-- Lock order (D502): the lookup takes the account row FOR UPDATE, then the registry rows in branch_id order, each followed by
-- its member row. It touches no marker, session or device row (the checks it calls read without locking). The two push
-- functions and the label take no row lock.

-- 1. The column ----------------------------------------------------------------------------------------------------------

ALTER TABLE app.device_push_tokens ADD COLUMN IF NOT EXISTS session_id uuid;

-- 2. The push check ------------------------------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION app.push_token_branch_signed_in(p_device uuid, p_branch uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
      FROM app.device_push_tokens d
     WHERE d.id = p_device
       AND (NOT EXISTS (SELECT 1 FROM app.account_branch_signouts m
                         WHERE m.account_id = d.account_id AND m.branch_id = p_branch)
            OR (d.session_id IS NOT NULL
                AND EXISTS (
                  SELECT 1
                    FROM app.session_access s
                    JOIN app.app_accounts a ON a.id = s.account_id
                   WHERE s.id = d.session_id
                     AND s.account_id = d.account_id
                     AND s.state = 'valid'
                     AND s.expires_at > pg_catalog.now()
                     AND s.security_epoch = a.security_epoch
                     AND NOT app.session_branch_signed_out(s.id, p_branch)))))
$$;
REVOKE ALL ON FUNCTION app.push_token_branch_signed_in(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.push_token_branch_signed_in(uuid, uuid) TO app_worker;

-- 3. The title label -----------------------------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION app.push_branch_label(p_account uuid, p_branch uuid, p_lang text) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT CASE WHEN app.account_has_other_branch(p_account, p_branch)
              THEN (SELECT app.name_in(br.name_he, br.name_en, p_lang) FROM app.branches br WHERE br.id = p_branch)
         END
$$;
REVOKE ALL ON FUNCTION app.push_branch_label(uuid, uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.push_branch_label(uuid, uuid, text) TO app_worker;

-- 4. The client-branch lookup --------------------------------------------------------------------------------------------

-- Returns the number of bindings made; 0 (no error) unless the caller has a live, phone-proven session of an enabled
-- account with a verified phone. The organizations searched are those where the account passes the staff test of
-- account_has_other_branch: an active staff row whose phone is the verified phone, a live can_read grant, access on. A card
-- is bound as admit_account binds it (a registered, visible card with no revoked binding of this account); a card bound to
-- another account is skipped by its unique index, in its own block. No 'pending_check' event is ever written.
CREATE OR REPLACE FUNCTION app.admit_staff_client_branches() RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_account uuid := app.ctx_account();
  v_session uuid := app.ctx_session();
  v_acc     record;
  v_cand    record;
  v_member  record;
  v_count   integer := 0;
BEGIN
  IF v_account IS NULL OR v_session IS NULL OR NOT app.actor_session_ok() THEN
    RETURN 0;
  END IF;

  SELECT a.access_state, a.verified_phone_e164, a.phone_proof_revision
    INTO v_acc
    FROM app.app_accounts a
   WHERE a.id = v_account
     FOR UPDATE;
  IF NOT FOUND OR v_acc.access_state = 'recovery_locked' OR v_acc.verified_phone_e164 IS NULL THEN
    RETURN 0;
  END IF;
  -- Judged again with the account row held.
  IF NOT app.actor_session_ok() OR NOT app.account_phone_proven() THEN
    RETURN 0;
  END IF;

  FOR v_cand IN
    SELECT r.id, r.organization_id, r.branch_id, r.member_id, r.revision
      FROM app.phone_registry r
     WHERE r.phone_e164 = v_acc.verified_phone_e164
       AND r.organization_id IN (
             SELECT sm.organization_id
               FROM app.staff_members sm
               JOIN app.staff_role_grants g ON g.organization_id = sm.organization_id AND g.staff_id = sm.id
              WHERE sm.account_id = v_account
                AND sm.state = 'active'
                AND sm.phone_e164 IS NOT NULL
                AND sm.phone_e164 = v_acc.verified_phone_e164
                AND g.revoked_at IS NULL
                AND g.can_read
                AND app.staff_access_on(sm.id, g.branch_id))
       AND NOT EXISTS (SELECT 1
                         FROM app.staff_members sm2
                         JOIN app.staff_role_grants g2 ON g2.organization_id = sm2.organization_id AND g2.staff_id = sm2.id
                        WHERE sm2.account_id = v_account AND g2.branch_id = r.branch_id AND g2.revoked_at IS NULL)
       AND NOT EXISTS (SELECT 1
                         FROM app.member_auth_bindings b
                        WHERE b.account_id = v_account AND b.branch_id = r.branch_id AND b.revoked_at IS NULL)
     ORDER BY r.branch_id
       FOR UPDATE OF r
  LOOP
    SELECT m.id, m.hidden_at, m.admission_state
      INTO v_member
      FROM app.member_records m
     WHERE m.organization_id = v_cand.organization_id AND m.branch_id = v_cand.branch_id AND m.id = v_cand.member_id
       FOR UPDATE;
    CONTINUE WHEN NOT FOUND OR v_member.hidden_at IS NOT NULL OR v_member.admission_state <> 'registered';
    CONTINUE WHEN EXISTS (SELECT 1
                            FROM app.member_auth_bindings b
                           WHERE b.organization_id = v_cand.organization_id AND b.branch_id = v_cand.branch_id
                             AND b.member_id = v_cand.member_id AND b.account_id = v_account AND b.revoked_at IS NOT NULL);

    BEGIN
      INSERT INTO app.member_auth_bindings
        (organization_id, branch_id, member_id, account_id, verified_phone_e164, phone_proof_revision,
         registry_revision, bound_at)
      VALUES (v_cand.organization_id, v_cand.branch_id, v_member.id, v_account, v_acc.verified_phone_e164,
              v_acc.phone_proof_revision, v_cand.revision, pg_catalog.now());
      INSERT INTO app.admission_events
        (organization_id, branch_id, member_id, account_id, registry_id, event_kind, actor_role, actor_user_id,
         actor_session_id)
      VALUES (v_cand.organization_id, v_cand.branch_id, v_member.id, v_account, v_cand.id, 'bind', 'member', v_account,
              v_session);
      v_count := v_count + 1;
    EXCEPTION WHEN unique_violation THEN
      NULL;
    END;
  END LOOP;
  RETURN v_count;
END
$$;
REVOKE ALL ON FUNCTION app.admit_staff_client_branches() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.admit_staff_client_branches() TO app_api;

-- 5. me_branches ---------------------------------------------------------------------------------------------------------

-- As in 20261123000200, plus on each entry that has a staff_id: staff_phone_ok (that staff row's phone is set and is the
-- account's verified phone; a null on either side is false). An entry with no staff row leaves the key out.
CREATE OR REPLACE FUNCTION app.me_branches() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_account   uuid := app.ctx_account();
  v_session   uuid := app.ctx_session();
  v_result    jsonb;
BEGIN
  IF v_account IS NULL OR v_session IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED';
  END IF;
  -- Same fence as actor_session_ok(), except that a recovery-locked account may still read /me.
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

  WITH member_side AS (
    SELECT b.branch_id,
           CASE WHEN pg_catalog.bool_or(b.revoked_at IS NULL) THEN 'admitted' ELSE 'revoked' END AS admission,
           (pg_catalog.array_agg(b.member_id) FILTER (WHERE b.revoked_at IS NULL))[1] AS member_id
      FROM app.member_auth_bindings b
      JOIN app.member_records mr
        ON mr.organization_id = b.organization_id AND mr.branch_id = b.branch_id AND mr.id = b.member_id
     WHERE b.account_id = v_account
       AND mr.hidden_at IS NULL
     GROUP BY b.branch_id
  ),
  pending AS (
    SELECT DISTINCT e.branch_id
      FROM app.admission_events e
     WHERE e.account_id = v_account
       AND e.event_kind = 'pending_check'
       AND NOT EXISTS (SELECT 1 FROM app.member_auth_bindings b2
                        WHERE b2.account_id = v_account AND b2.branch_id = e.branch_id)
       AND e.created_at = (SELECT pg_catalog.max(e2.created_at) FROM app.admission_events e2
                            WHERE e2.account_id = v_account AND e2.branch_id = e.branch_id)
  ),
  staff_side AS (
    SELECT g.branch_id, pg_catalog.array_agg(DISTINCT g.role ORDER BY g.role) AS roles,
           (pg_catalog.array_agg(sm.id ORDER BY sm.id))[1] AS staff_id,
           (pg_catalog.array_agg(app.shown_name(sm.name_he, sm.name_en) ORDER BY sm.id))[1] AS staff_display_name
      FROM app.staff_members sm
      JOIN app.staff_role_grants g ON g.organization_id = sm.organization_id AND g.staff_id = sm.id
     WHERE sm.account_id = v_account
       AND sm.state = 'active'
       AND g.revoked_at IS NULL
       AND g.can_read
       AND app.staff_access_on(sm.id, g.branch_id)
     GROUP BY g.branch_id
  ),
  off_side AS (
    SELECT DISTINCT g.branch_id
      FROM app.staff_members sm
      JOIN app.staff_role_grants g ON g.organization_id = sm.organization_id AND g.staff_id = sm.id
     WHERE sm.account_id = v_account
       AND sm.state = 'active'
       AND g.revoked_at IS NULL
       AND g.can_read
       AND NOT app.staff_access_on(sm.id, g.branch_id)
  ),
  role_perms AS (
    SELECT ss.branch_id,
           pg_catalog.jsonb_agg(
             pg_catalog.jsonb_build_object(
               'role', r.role,
               'permissions', COALESCE(
                 (SELECT pg_catalog.jsonb_agg(rp.permission ORDER BY rp.permission COLLATE "C")
                    FROM app.role_permissions rp WHERE rp.role = r.role),
                 '[]'::jsonb))
             ORDER BY r.role) AS role_permissions
      FROM staff_side ss
      CROSS JOIN LATERAL pg_catalog.unnest(ss.roles) AS r(role)
     GROUP BY ss.branch_id
  ),
  all_branches AS (
    SELECT branch_id FROM member_side
    UNION SELECT branch_id FROM pending
    UNION SELECT branch_id FROM staff_side
    UNION SELECT branch_id FROM off_side
  )
  SELECT COALESCE(pg_catalog.jsonb_agg(
           pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object(
             'branch_id', ab.branch_id,
             'branch_name_he', (SELECT br.name_he FROM app.branches br WHERE br.id = ab.branch_id),
             'branch_name_en', (SELECT br.name_en FROM app.branches br WHERE br.id = ab.branch_id),
             'signed_out', app.session_branch_signed_out(v_session, ab.branch_id),
             'admission', COALESCE(ms.admission, CASE WHEN p.branch_id IS NOT NULL THEN 'pending' END),
             'member_id', ms.member_id,
             'member_active', CASE WHEN ms.member_id IS NOT NULL THEN
                app.member_active_on(
                  ms.member_id,
                  (pg_catalog.now() AT TIME ZONE (SELECT br.timezone FROM app.branches br
                                                   WHERE br.id = ab.branch_id))::date)
              END,
             'member_display_name', (SELECT app.shown_name(c.name_he, c.name_en)
                                       FROM app.member_records mr
                                       JOIN app.customers c
                                         ON c.organization_id = mr.organization_id AND c.id = mr.customer_id
                                      WHERE mr.id = ms.member_id),
             'staff_roles', pg_catalog.to_jsonb(COALESCE(ss.roles, ARRAY[]::text[])),
             'staff_id', ss.staff_id,
             'staff_display_name', ss.staff_display_name,
             'staff_phone_ok', CASE WHEN ss.staff_id IS NOT NULL THEN
                COALESCE((SELECT sm.phone_e164 IS NOT NULL AND sm.phone_e164 = ac.verified_phone_e164
                            FROM app.staff_members sm
                            JOIN app.app_accounts ac ON ac.id = v_account
                           WHERE sm.id = ss.staff_id), false)
              END,
             'role_permissions', rps.role_permissions,
             'staff_access_off', os.branch_id IS NOT NULL
           )) ORDER BY ab.branch_id), '[]'::jsonb)
    INTO v_result
    FROM all_branches ab
    LEFT JOIN member_side ms ON ms.branch_id = ab.branch_id
    LEFT JOIN pending p ON p.branch_id = ab.branch_id
    LEFT JOIN staff_side ss ON ss.branch_id = ab.branch_id
    LEFT JOIN off_side os ON os.branch_id = ab.branch_id
    LEFT JOIN role_perms rps ON rps.branch_id = ab.branch_id;
  RETURN v_result;
END
$$;
