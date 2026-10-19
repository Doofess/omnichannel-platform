-- Review fix pass: approver forgery, session/account security state, role-scoped config deletes, audit binding.

-- 1. Import approval: only a manager acting through the API, as themselves, on a live write grant, sets
--    the approver. Any other API role may only clear it (withdraw). Owner and system writes (no API role)
--    keep their grant lookup below.
CREATE OR REPLACE FUNCTION app.check_import_approver() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_manager_columns text[] := ARRAY['approved_digest', 'approved_by_staff_id', 'approved_at', 'version', 'updated_at'];
BEGIN
  IF app.ctx_role() = 'manager' THEN
    -- A manager acting through the API approves, as themselves, and changes nothing else.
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
    -- Setting the approver through the API: a verified manager with a write grant, naming themselves.
    IF app.ctx_role() IS NOT NULL THEN
      IF NOT (app.ctx_role() = 'manager'
              AND app.actor_has_role('manager', true)
              AND NEW.approved_by_staff_id IS NOT DISTINCT FROM app.actor_staff_id()) THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'FORBIDDEN';
      END IF;
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM app.staff_role_grants g
      WHERE g.organization_id = NEW.organization_id AND g.branch_id = NEW.branch_id
        AND g.staff_id = NEW.approved_by_staff_id AND g.role = 'manager'
        AND g.can_write AND g.revoked_at IS NULL) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'STAFF_GRANT_REQUIRED';
    END IF;
  END IF;
  RETURN NEW;
END
$$;

-- 2. Session and account security state is written only by SECURITY DEFINER functions. The API keeps
--    UPDATE on the two preference columns, on a live session.
REVOKE UPDATE ON app.session_access FROM app_api;
REVOKE UPDATE ON app.app_accounts FROM app_api;
GRANT UPDATE (preferred_language, form_of_address) ON app.app_accounts TO app_api;

DROP POLICY IF EXISTS session_access_update ON app.session_access;
CREATE POLICY session_access_update ON app.session_access FOR UPDATE TO app_api
  USING (account_id = app.ctx_account() AND (SELECT app.actor_session_ok()))
  WITH CHECK (account_id = app.ctx_account() AND (SELECT app.actor_session_ok()));

-- The session assurance rises only for a step-up challenge of this live session that the API marked
-- verified in the last five minutes, and a grant that is live now.
CREATE FUNCTION app.complete_staff_step_up(p_challenge uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_branch uuid;
BEGIN
  IF NOT app.actor_session_ok() THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'UNAUTHENTICATED';
  END IF;
  SELECT c.branch_id INTO v_branch
    FROM app.sms_challenges c
   WHERE c.id = p_challenge
     AND c.account_id = app.ctx_account()
     AND c.session_id = app.ctx_session()
     AND c.purpose = 'staff_step_up'
     AND c.state = 'verified'
     AND c.updated_at > pg_catalog.now() - interval '5 minutes';
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'CHALLENGE_INVALID';
  END IF;
  IF v_branch IS NULL OR NOT EXISTS (SELECT 1 FROM app.account_staff_grants(v_branch)) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'STAFF_GRANT_REQUIRED';
  END IF;
  UPDATE app.session_access
     SET staff_assurance = 'sms', assured_at = pg_catalog.now()
   WHERE id = app.ctx_session() AND account_id = app.ctx_account();
END
$$;

-- Binds the verified phone of a fresh phone_attach challenge to the account (never swapping a held one)
-- and moves the proof revision, on the account and on this session only.
CREATE FUNCTION app.complete_phone_attach(p_challenge uuid) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_phone text;
  v_held text;
  v_revision bigint;
BEGIN
  IF NOT app.actor_session_ok() THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'UNAUTHENTICATED';
  END IF;
  SELECT c.phone_e164 INTO v_phone
    FROM app.sms_challenges c
   WHERE c.id = p_challenge
     AND c.account_id = app.ctx_account()
     AND c.session_id = app.ctx_session()
     AND c.purpose = 'phone_attach'
     AND c.state = 'verified'
     AND c.updated_at > pg_catalog.now() - interval '5 minutes';
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'CHALLENGE_INVALID';
  END IF;
  SELECT a.verified_phone_e164 INTO v_held FROM app.app_accounts a WHERE a.id = app.ctx_account() FOR UPDATE;
  -- The lock may have waited behind a revoke or an epoch bump: judge the session again now that it is held.
  IF NOT app.actor_session_ok() THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'UNAUTHENTICATED';
  END IF;
  IF v_held IS NOT NULL AND v_held <> v_phone THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'PHONE_CHANGE_NOT_ALLOWED';
  END IF;
  UPDATE app.app_accounts
     SET verified_phone_e164 = v_phone, phone_verified_at = pg_catalog.now(),
         phone_proof_revision = phone_proof_revision + 1
   WHERE id = app.ctx_account()
  RETURNING phone_proof_revision INTO v_revision;
  UPDATE app.session_access
     SET phone_proof_revision = v_revision
   WHERE id = app.ctx_session() AND account_id = app.ctx_account();
  RETURN v_revision;
END
$$;

-- 4. Config deletes: hours belong to the manager; provider availability to its provider or a manager.
CREATE FUNCTION app.actor_owns_template(p_template uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE(app.actor_is_staff(true) AND EXISTS (
    SELECT 1
      FROM app.availability_templates t
      JOIN app.provider_profiles p ON p.id = t.provider_profile_id
     WHERE t.id = p_template AND p.staff_id = app.actor_staff_id()), false)
$$;

CREATE FUNCTION app.actor_owns_period(p_period uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE(app.actor_is_staff(true) AND EXISTS (
    SELECT 1
      FROM app.availability_periods t
      JOIN app.provider_profiles p ON p.id = t.provider_profile_id
     WHERE t.id = p_period AND p.staff_id = app.actor_staff_id()), false)
$$;

DROP POLICY IF EXISTS branch_opening_hours_delete ON app.branch_opening_hours;
CREATE POLICY branch_opening_hours_delete ON app.branch_opening_hours FOR DELETE TO app_api
  USING (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND (SELECT app.actor_has_role('manager', true)));
DROP POLICY IF EXISTS branch_special_hours_delete ON app.branch_special_hours;
CREATE POLICY branch_special_hours_delete ON app.branch_special_hours FOR DELETE TO app_api
  USING (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND (SELECT app.actor_has_role('manager', true)));
DROP POLICY IF EXISTS branch_special_hour_windows_delete ON app.branch_special_hour_windows;
CREATE POLICY branch_special_hour_windows_delete ON app.branch_special_hour_windows FOR DELETE TO app_api
  USING (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND (SELECT app.actor_has_role('manager', true)));
DROP POLICY IF EXISTS availability_template_windows_delete ON app.availability_template_windows;
CREATE POLICY availability_template_windows_delete ON app.availability_template_windows FOR DELETE TO app_api
  USING (organization_id = app.ctx_org() AND branch_id = app.ctx_branch()
         AND ((SELECT app.actor_has_role('manager', true)) OR (SELECT app.actor_owns_template(template_id))));
DROP POLICY IF EXISTS availability_override_windows_delete ON app.availability_override_windows;
CREATE POLICY availability_override_windows_delete ON app.availability_override_windows FOR DELETE TO app_api
  USING (organization_id = app.ctx_org() AND branch_id = app.ctx_branch()
         AND ((SELECT app.actor_has_role('manager', true)) OR (SELECT app.actor_owns_period(period_id))));

-- 5. Audit rows name the real actor: account, role, staff member and session of the request, no operator.
DROP POLICY IF EXISTS audit_log_insert ON app.audit_log;
CREATE POLICY audit_log_insert ON app.audit_log FOR INSERT TO app_api
  WITH CHECK (
    organization_id = app.ctx_org() AND branch_id = app.ctx_branch()
    AND ((SELECT app.actor_is_staff(true)) OR (SELECT app.actor_member_id()) IS NOT NULL)
    AND actor_user_id = app.ctx_account()
    AND actor_role = app.ctx_role()
    AND actor_session_id = app.ctx_session()
    AND actor_operator_id IS NULL
    AND actor_staff_id IS NOT DISTINCT FROM
        (CASE WHEN app.ctx_role() IN ('trainer', 'consultant', 'receptionist', 'manager')
              THEN (SELECT app.actor_staff_id()) END));

-- 6. Session and account rows are created only by app.register_session. The API role holds no INSERT
--    privilege on either table, so nothing it sends can pre-assure a session, fix its own expiry or epoch,
--    or fabricate a verified phone: every security column takes its canonical value inside the function.
REVOKE INSERT ON app.session_access FROM app_api;
REVOKE INSERT ON app.app_accounts FROM app_api;
DROP POLICY IF EXISTS session_access_insert ON app.session_access;
DROP POLICY IF EXISTS app_accounts_insert ON app.app_accounts;

-- Registers the calling account and this session on first sight. Only a live Supabase Auth session of the
-- caller registers anything. A session is registered only on an enabled account and only if Auth created it
-- after the account's last epoch bump (a session from before a bump or recovery lock that the API never saw
-- would otherwise take the post-bump epoch and become valid). Already registered rows are left alone and
-- judged by the epoch comparison in the API. signed_in_at is the Auth session's creation time.
CREATE FUNCTION app.register_session(p_session uuid) RETURNS void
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
         pg_catalog.now() + interval '30 days'
    FROM app.app_accounts a
   CROSS JOIN (SELECT app.auth_session_created_at(p_session, v_account) AS created_at) s
   WHERE a.id = v_account
     AND a.access_state = 'enabled'
     AND s.created_at >= a.security_epoch_changed_at
  ON CONFLICT (id) DO NOTHING;
END
$$;

-- 7. A challenge is born open: no attempts spent, not verified or failed. Only the API's later UPDATE (guarded
--    by app.sms_challenges_guard) moves it forward, so the completion functions never see a row the API
--    created already verified.
DROP POLICY IF EXISTS sms_challenges_scope ON app.sms_challenges;
CREATE POLICY sms_challenges_select ON app.sms_challenges FOR SELECT TO app_api
  USING (account_id = app.ctx_account() AND session_id = app.ctx_session() AND (SELECT app.actor_session_ok()));
CREATE POLICY sms_challenges_insert ON app.sms_challenges FOR INSERT TO app_api
  WITH CHECK (account_id = app.ctx_account() AND session_id = app.ctx_session() AND (SELECT app.actor_session_ok())
              AND state = 'open' AND attempts = 0);
CREATE POLICY sms_challenges_update ON app.sms_challenges FOR UPDATE TO app_api
  USING (account_id = app.ctx_account() AND session_id = app.ctx_session() AND (SELECT app.actor_session_ok()))
  WITH CHECK (account_id = app.ctx_account() AND session_id = app.ctx_session() AND (SELECT app.actor_session_ok()));

-- 8. Branch hours are written by a manager with a write grant, like their deletes. (Provider availability
--    inserts and updates are plan 3.)
DROP POLICY IF EXISTS branch_opening_hours_insert ON app.branch_opening_hours;
CREATE POLICY branch_opening_hours_insert ON app.branch_opening_hours FOR INSERT TO app_api
  WITH CHECK (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND (SELECT app.actor_has_role('manager', true)));
DROP POLICY IF EXISTS branch_opening_hours_update ON app.branch_opening_hours;
CREATE POLICY branch_opening_hours_update ON app.branch_opening_hours FOR UPDATE TO app_api
  USING (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND (SELECT app.actor_has_role('manager', true)))
  WITH CHECK (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND (SELECT app.actor_has_role('manager', true)));
DROP POLICY IF EXISTS branch_special_hours_insert ON app.branch_special_hours;
CREATE POLICY branch_special_hours_insert ON app.branch_special_hours FOR INSERT TO app_api
  WITH CHECK (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND (SELECT app.actor_has_role('manager', true)));
DROP POLICY IF EXISTS branch_special_hours_update ON app.branch_special_hours;
CREATE POLICY branch_special_hours_update ON app.branch_special_hours FOR UPDATE TO app_api
  USING (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND (SELECT app.actor_has_role('manager', true)))
  WITH CHECK (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND (SELECT app.actor_has_role('manager', true)));
DROP POLICY IF EXISTS branch_special_hour_windows_insert ON app.branch_special_hour_windows;
CREATE POLICY branch_special_hour_windows_insert ON app.branch_special_hour_windows FOR INSERT TO app_api
  WITH CHECK (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND (SELECT app.actor_has_role('manager', true)));
DROP POLICY IF EXISTS branch_special_hour_windows_update ON app.branch_special_hour_windows;
CREATE POLICY branch_special_hour_windows_update ON app.branch_special_hour_windows FOR UPDATE TO app_api
  USING (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND (SELECT app.actor_has_role('manager', true)))
  WITH CHECK (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND (SELECT app.actor_has_role('manager', true)));

-- 9. The approval audit row names the acting account too (NULL for an owner or system write, which has none).
CREATE OR REPLACE FUNCTION app.record_import_approval() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_role text := app.ctx_role();
  v_actor_role text;
  v_action text;
  v_staff uuid;
  v_before jsonb;
  v_after jsonb;
BEGIN
  v_actor_role := CASE
    WHEN v_role IN ('member', 'trainer', 'consultant', 'receptionist', 'manager', 'operator') THEN v_role
    ELSE 'system' END;
  IF OLD.approved_at IS NULL AND NEW.approved_at IS NOT NULL THEN
    v_action := 'import_approved';
    v_staff := NEW.approved_by_staff_id;
    v_after := pg_catalog.jsonb_build_object(
      'approved_digest', pg_catalog.encode(NEW.approved_digest, 'hex'), 'approved_at', NEW.approved_at);
  ELSIF OLD.approved_at IS NOT NULL AND NEW.approved_at IS NULL THEN
    v_action := 'import_approval_withdrawn';
    v_staff := CASE WHEN v_role IN ('trainer', 'consultant', 'receptionist', 'manager') THEN app.actor_staff_id() END;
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
$$;

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA app FROM PUBLIC;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA app TO app_api;
