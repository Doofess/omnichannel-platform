-- API actor context (plan 2, Task 2): login roles for the API and the import operator, and the
-- verified actor helpers. Spec: docs/pilot/DATA_MODEL_AND_API.md section 3.1; decisions D162, D163.
-- The API connects as app_api_authenticator, then runs SET LOCAL ROLE app_api inside each transaction.
-- The import operator connects as app_operator, a separate login the API never uses.
-- Neither login has a password here: each environment sets it out-of-band (ALTER ROLE ... PASSWORD).
-- The SECURITY DEFINER helpers rely on their owner (postgres) having BYPASSRLS, asserted in tests.
-- Each helper re-checks the live rows itself; none trusts a GUC alone, and each returns false or
-- NULL when any input is unset.

-- Roles ---------------------------------------------------------------------------------------

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'app_api_authenticator') THEN
    CREATE ROLE app_api_authenticator LOGIN NOINHERIT NOBYPASSRLS;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'app_operator') THEN
    CREATE ROLE app_operator LOGIN NOINHERIT NOBYPASSRLS;
  END IF;
END
$$;
ALTER ROLE app_api_authenticator LOGIN NOINHERIT NOBYPASSRLS;
ALTER ROLE app_operator LOGIN NOINHERIT NOBYPASSRLS;
-- Only membership: no table or function privilege of their own (NOINHERIT, so none comes from app_api either).
GRANT app_api TO app_api_authenticator;
GRANT app_api TO app_operator;

-- GUC readers (same shape as ctx_org, ctx_branch and ctx_account) -------------------------------

CREATE FUNCTION app.ctx_session() RETURNS uuid
LANGUAGE sql STABLE
SET search_path = ''
AS $$ SELECT nullif(pg_catalog.current_setting('app.session_id', true), '')::uuid $$;

-- Values: account | member | trainer | consultant | receptionist | manager | operator.
CREATE FUNCTION app.ctx_role() RETURNS text
LANGUAGE sql STABLE
SET search_path = ''
AS $$ SELECT nullif(pg_catalog.current_setting('app.acting_role', true), '') $$;

CREATE FUNCTION app.ctx_operator() RETURNS uuid
LANGUAGE sql STABLE
SET search_path = ''
AS $$ SELECT nullif(pg_catalog.current_setting('app.operator_id', true), '')::uuid $$;

-- Verified helpers ----------------------------------------------------------------------------

CREATE FUNCTION app.branch_org(p_branch uuid) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$ SELECT b.organization_id FROM app.branches b WHERE b.id = p_branch $$;

-- The live session row for this account: valid, unexpired, at the account's current epoch, account enabled.
CREATE FUNCTION app.actor_session_ok() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM app.session_access s
    JOIN app.app_accounts a ON a.id = s.account_id
    WHERE s.id = app.ctx_session()
      AND s.account_id = app.ctx_account()
      AND s.state = 'valid'
      AND s.expires_at > pg_catalog.now()
      AND s.security_epoch = a.security_epoch
      AND a.access_state = 'enabled'
  )
$$;

CREATE FUNCTION app.actor_staff_id() RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT sm.id
  FROM app.staff_members sm
  WHERE sm.organization_id = app.ctx_org()
    AND sm.account_id = app.ctx_account()
    AND sm.state = 'active'
$$;

-- The claimed staff role is real: verified session, SMS or passkey step-up, and a live grant in this branch.
CREATE FUNCTION app.actor_has_role(p_role text, p_write boolean DEFAULT false) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE(
    app.ctx_role() = p_role
    AND app.actor_session_ok()
    AND EXISTS (
      SELECT 1 FROM app.session_access s
      WHERE s.id = app.ctx_session() AND s.staff_assurance <> 'none'
    )
    AND EXISTS (
      SELECT 1 FROM app.staff_role_grants g
      WHERE g.organization_id = app.ctx_org()
        AND g.branch_id = app.ctx_branch()
        AND g.staff_id = app.actor_staff_id()
        AND g.role = p_role
        AND g.revoked_at IS NULL
        AND g.can_read
        AND (NOT p_write OR g.can_write)
    ),
    false)
$$;

CREATE FUNCTION app.actor_is_staff(p_write boolean DEFAULT false) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE(
    app.ctx_role() IN ('trainer', 'consultant', 'receptionist', 'manager')
    AND app.actor_has_role(app.ctx_role(), p_write),
    false)
$$;

-- The member this account is bound to in the context branch (member role, verified session, live binding).
CREATE FUNCTION app.actor_member_id() RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT b.member_id
  FROM app.member_auth_bindings b
  WHERE app.ctx_role() = 'member'
    AND app.actor_session_ok()
    AND b.organization_id = app.ctx_org()
    AND b.branch_id = app.ctx_branch()
    AND b.account_id = app.ctx_account()
    AND b.revoked_at IS NULL
$$;

-- Supabase Auth still holds this session for this user (not signed out, not past not_after).
CREATE FUNCTION app.auth_session_is_live(p_session uuid, p_user uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM auth.sessions s
    WHERE s.id = p_session
      AND s.user_id = p_user
      AND (s.not_after IS NULL OR s.not_after > pg_catalog.now())
  )
$$;

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA app FROM PUBLIC;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA app TO app_api;
