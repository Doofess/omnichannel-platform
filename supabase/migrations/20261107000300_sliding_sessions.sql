-- Phone sign-in server, Task 3 (design 2026-11-07, section 8): sessions that last 90 days and slide back to 90 days
-- while they are used, the sweep that ends expired sessions, and the manager's revoke of an account's sessions.
-- Lock order: nothing here takes the 'phone:' lock. The revoke wrappers lock only through the row writes of
-- account_revoke_sessions (the account row, then its sessions, devices and push tokens).

-- 1. Last use -----------------------------------------------------------------------------------------------------------

ALTER TABLE app.session_access
  ADD COLUMN last_seen_at timestamptz NOT NULL DEFAULT now();

-- A new session gets 90 days (it was 30). Only the lifetime differs from the version in 20261019002300.
CREATE OR REPLACE FUNCTION app.register_session(p_session uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_account uuid := app.ctx_account();
BEGIN
  IF v_account IS NULL OR p_session IS NULL OR NOT app.auth_session_is_live(p_session, v_account) THEN
    RETURN;
  END IF;
  INSERT INTO app.app_accounts (id) VALUES (v_account) ON CONFLICT (id) DO NOTHING;
  INSERT INTO app.session_access (id, account_id, security_epoch, signed_in_at, phone_proof_revision, expires_at)
  SELECT p_session, a.id, a.security_epoch, s.created_at, a.phone_proof_revision,
         pg_catalog.now() + interval '90 days'
    FROM app.app_accounts a
   CROSS JOIN (SELECT app.auth_session_created_at(p_session, v_account) AS created_at) s
   WHERE a.id = v_account
     AND a.access_state = 'enabled'
     AND s.created_at >= a.security_epoch_changed_at
  ON CONFLICT (id) DO NOTHING;
END
$$;

-- The later of the newest sign-in, the newest use of a session, and the account's creation.
CREATE OR REPLACE FUNCTION app.account_last_used(p_account uuid) RETURNS timestamptz
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT GREATEST(
           (SELECT pg_catalog.max(s.signed_in_at) FROM app.session_access s WHERE s.account_id = p_account),
           (SELECT pg_catalog.max(s.last_seen_at) FROM app.session_access s WHERE s.account_id = p_account),
           (SELECT a.created_at FROM app.app_accounts a WHERE a.id = p_account))
$$;

-- Slides the calling account's session back to 90 days once it was last seen more than a day ago. True when it slid.
-- Only a valid, unexpired session of the context account at the account's current epoch, that Auth still holds.
CREATE FUNCTION app.session_touch(p_session uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_slid integer;
BEGIN
  IF app.ctx_account() IS NULL OR p_session IS NULL THEN
    RETURN false;
  END IF;
  UPDATE app.session_access s
     SET expires_at = pg_catalog.now() + interval '90 days', last_seen_at = pg_catalog.now()
   WHERE s.id = p_session
     AND s.account_id = app.ctx_account()
     AND s.state = 'valid'
     AND s.expires_at > pg_catalog.now()
     AND s.last_seen_at < pg_catalog.now() - interval '1 day'
     AND s.security_epoch = (SELECT a.security_epoch FROM app.app_accounts a WHERE a.id = s.account_id)
     AND app.auth_session_is_live(p_session, app.ctx_account());
  GET DIAGNOSTICS v_slid = ROW_COUNT;
  RETURN v_slid > 0;
END
$$;
REVOKE ALL ON FUNCTION app.session_touch(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.session_touch(uuid) TO app_api;

-- 2. Devices revoked by a manager ---------------------------------------------------------------------------------------

ALTER TABLE app.desktop_devices DROP CONSTRAINT desktop_devices_reason_check;
ALTER TABLE app.desktop_devices ADD CONSTRAINT desktop_devices_reason_check
  CHECK (revoked_reason IN ('replaced', 'forgotten', 'rotated_out', 'revoked'));

-- 3. The two permissions ------------------------------------------------------------------------------------------------

-- Mirrors packages/booking-domain/src/roles.ts (D384): the manager family without the fitness manager.
INSERT INTO app.role_permissions (role, permission) VALUES
  ('manager', 'members.sessions_revoke'),
  ('manager', 'staff.sessions_revoke'),
  ('vice_manager', 'members.sessions_revoke'),
  ('vice_manager', 'staff.sessions_revoke'),
  ('area_manager', 'members.sessions_revoke'),
  ('area_manager', 'staff.sessions_revoke'),
  ('chain_admin', 'members.sessions_revoke'),
  ('chain_admin', 'staff.sessions_revoke');

-- 4. The ceiling across organizations -----------------------------------------------------------------------------------

-- True when revoking the sessions of an account would reach further than the acting role may. Either:
--   * a live grant of a staff member linked to p_account, or recorded with p_phone, sits in another organization than
--     p_org, or meets one of the three conditions of app.staff_outranks_actor (an operator-only role, a rank above the
--     acting role, or the branch manager row without staff.grant_branch_manager), with p_org, p_role and p_actor_staff
--     in place of the context values; or
--   * p_account has a live member binding in another organization.
-- DEFINER because the grants and bindings of other branches and organizations are hidden by row security.
CREATE FUNCTION app.account_outranks(p_account uuid, p_phone text, p_org uuid, p_role text, p_actor_staff uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE(
    EXISTS (
      SELECT 1
        FROM app.staff_role_grants g
        JOIN app.staff_members sm ON sm.id = g.staff_id
       WHERE g.revoked_at IS NULL
         AND ((p_account IS NOT NULL AND sm.account_id = p_account)
              OR (p_phone IS NOT NULL AND sm.phone_e164 = p_phone))
         AND (g.organization_id <> p_org
              OR g.role IN ('area_manager', 'chain_admin')
              OR app.role_rank(g.role) > app.role_rank(p_role)
              OR (g.role = 'manager'
                  AND sm.id IS DISTINCT FROM p_actor_staff
                  AND NOT EXISTS (SELECT 1 FROM app.role_permissions rp
                                   WHERE rp.role = p_role AND rp.permission = 'staff.grant_branch_manager'))))
    OR (p_account IS NOT NULL
        AND EXISTS (SELECT 1 FROM app.member_auth_bindings b
                     WHERE b.account_id = p_account AND b.revoked_at IS NULL AND b.organization_id <> p_org)),
    false)
$$;
REVOKE ALL ON FUNCTION app.account_outranks(uuid, text, uuid, text, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.account_outranks(uuid, text, uuid, text, uuid) TO app_api;

-- 5. Revoke --------------------------------------------------------------------------------------------------------------

-- Ends every session of an account. SECURITY INVOKER on purpose: it works only for a caller that may delete Auth
-- sessions (the two DEFINER wrappers below, run as the owner), so app_api cannot call it directly: the first statement
-- fails with 42501 before anything else happens. p_reason is the caller's note, recorded by the wrapper's audit row.
CREATE FUNCTION app.account_revoke_sessions(p_account uuid, p_reason text)
RETURNS TABLE (revoked_sessions integer, revoked_devices integer)
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_sessions integer;
  v_devices  integer;
BEGIN
  DELETE FROM auth.sessions WHERE user_id = p_account;

  UPDATE app.app_accounts SET security_epoch = security_epoch + 1 WHERE id = p_account;

  UPDATE app.session_access SET state = 'revoked' WHERE account_id = p_account AND state = 'valid';
  GET DIAGNOSTICS v_sessions = ROW_COUNT;

  UPDATE app.desktop_devices
     SET revoked_at = pg_catalog.now(), revoked_reason = 'revoked'
   WHERE account_id = p_account AND revoked_at IS NULL;
  GET DIAGNOSTICS v_devices = ROW_COUNT;

  UPDATE app.device_push_tokens
     SET state = 'revoked', revoked_at = pg_catalog.now()
   WHERE account_id = p_account AND state = 'active';

  RETURN QUERY SELECT v_sessions, v_devices;
END
$$;
REVOKE ALL ON FUNCTION app.account_revoke_sessions(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.account_revoke_sessions(uuid, text) TO app_api;

-- A manager revokes a staff member's sessions: the person signs in again with a WhatsApp code. The subject must work in
-- the context organization and branch, and must not outrank the acting role (D297, and across organizations).
CREATE FUNCTION app.staff_sessions_revoke(p_staff uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_org     uuid := app.ctx_org();
  v_branch  uuid := app.ctx_branch();
  v_account uuid;
  v_counts  record;
  v_result  jsonb;
BEGIN
  IF NOT app.actor_session_ok() OR NOT app.actor_can('staff.sessions_revoke') THEN
    RAISE EXCEPTION 'STAFF_GRANT_REQUIRED';
  END IF;

  SELECT sm.account_id INTO v_account
    FROM app.staff_members sm
   WHERE sm.id = p_staff AND sm.organization_id = v_org;
  IF NOT FOUND OR NOT app.staff_in_actor_branch(p_staff) THEN
    RAISE EXCEPTION 'NOT_FOUND';
  END IF;
  IF app.staff_outranks_actor(p_staff)
     OR app.account_outranks(v_account, NULL, v_org, app.ctx_role(), app.actor_staff_id()) THEN
    RAISE EXCEPTION 'ROLE_GRANT_FORBIDDEN';
  END IF;

  IF v_account IS NULL THEN
    v_result := pg_catalog.jsonb_build_object('revoked_sessions', 0, 'revoked_devices', 0);
  ELSE
    SELECT r.revoked_sessions, r.revoked_devices INTO v_counts FROM app.account_revoke_sessions(v_account, p_reason) r;
    v_result := pg_catalog.jsonb_build_object(
      'revoked_sessions', v_counts.revoked_sessions, 'revoked_devices', v_counts.revoked_devices);
  END IF;

  INSERT INTO app.audit_log
    (organization_id, branch_id, subject_kind, subject_id, action, actor_user_id, actor_staff_id, actor_role,
     actor_session_id, after_redacted, reason)
  VALUES (v_org, v_branch, 'staff', p_staff, 'account.sessions_revoked', app.ctx_account(), app.actor_staff_id(),
          app.ctx_role(), app.ctx_session(), v_result, p_reason);
  RETURN v_result;
END
$$;
REVOKE ALL ON FUNCTION app.staff_sessions_revoke(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.staff_sessions_revoke(uuid, text) TO app_api;

-- The same for a member of the context branch: the account is the member's live binding there.
CREATE FUNCTION app.member_sessions_revoke(p_member uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_org     uuid := app.ctx_org();
  v_branch  uuid := app.ctx_branch();
  v_account uuid;
  v_counts  record;
  v_result  jsonb;
BEGIN
  IF NOT app.actor_session_ok() OR NOT app.actor_can('members.sessions_revoke') THEN
    RAISE EXCEPTION 'STAFF_GRANT_REQUIRED';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM app.member_records m
                  WHERE m.id = p_member AND m.organization_id = v_org AND m.branch_id = v_branch) THEN
    RAISE EXCEPTION 'NOT_FOUND';
  END IF;
  SELECT b.account_id INTO v_account
    FROM app.member_auth_bindings b
   WHERE b.organization_id = v_org AND b.branch_id = v_branch AND b.member_id = p_member AND b.revoked_at IS NULL
   ORDER BY b.bound_at DESC, b.id
   LIMIT 1;
  IF app.account_outranks(v_account, NULL, v_org, app.ctx_role(), app.actor_staff_id()) THEN
    RAISE EXCEPTION 'ROLE_GRANT_FORBIDDEN';
  END IF;

  IF v_account IS NULL THEN
    v_result := pg_catalog.jsonb_build_object('revoked_sessions', 0, 'revoked_devices', 0);
  ELSE
    SELECT r.revoked_sessions, r.revoked_devices INTO v_counts FROM app.account_revoke_sessions(v_account, p_reason) r;
    v_result := pg_catalog.jsonb_build_object(
      'revoked_sessions', v_counts.revoked_sessions, 'revoked_devices', v_counts.revoked_devices);
  END IF;

  INSERT INTO app.audit_log
    (organization_id, branch_id, subject_kind, subject_id, action, actor_user_id, actor_staff_id, actor_role,
     actor_session_id, after_redacted, reason)
  VALUES (v_org, v_branch, 'member', p_member, 'account.sessions_revoked', app.ctx_account(), app.actor_staff_id(),
          app.ctx_role(), app.ctx_session(), v_result, p_reason);
  RETURN v_result;
END
$$;
REVOKE ALL ON FUNCTION app.member_sessions_revoke(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.member_sessions_revoke(uuid, text) TO app_api;

-- 6. Expiry sweep ----------------------------------------------------------------------------------------------------------

-- Worker only: removes the Auth sessions of session rows that expired or were revoked (at most p_limit), so Auth stops
-- refreshing them, then revokes the active push tokens of those accounts that have no valid, unexpired session left.
-- The session_access rows stay as history. Returns the number of Auth sessions removed.
CREATE FUNCTION app.sessions_expire_sweep(p_limit integer) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_removed  integer;
  v_accounts uuid[];
BEGIN
  IF session_user <> 'app_worker_authenticator' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'FORBIDDEN';
  END IF;

  WITH dead AS (
    SELECT s.id, s.account_id
      FROM app.session_access s
     WHERE (s.expires_at <= pg_catalog.now() OR s.state = 'revoked')
       AND EXISTS (SELECT 1 FROM auth.sessions a WHERE a.id = s.id AND a.user_id = s.account_id)
     ORDER BY s.expires_at, s.id
     LIMIT p_limit
  ), gone AS (
    DELETE FROM auth.sessions a
     USING dead d
     WHERE a.id = d.id AND a.user_id = d.account_id
    RETURNING a.user_id
  )
  SELECT pg_catalog.count(*)::integer, pg_catalog.array_agg(DISTINCT g.user_id)
    INTO v_removed, v_accounts
    FROM gone g;

  UPDATE app.device_push_tokens t
     SET state = 'revoked', revoked_at = pg_catalog.now()
   WHERE t.state = 'active'
     AND t.account_id = ANY (v_accounts)
     AND NOT EXISTS (SELECT 1 FROM app.session_access s
                      WHERE s.account_id = t.account_id AND s.state = 'valid' AND s.expires_at > pg_catalog.now());
  RETURN v_removed;
END
$$;
REVOKE ALL ON FUNCTION app.sessions_expire_sweep(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.sessions_expire_sweep(integer) TO app_worker, app_api;
