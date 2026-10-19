-- Session registration fence. A Supabase Auth session that the API has never seen has no session_access row,
-- so it carries no epoch. Registering it at the account's CURRENT security_epoch made a session created before
-- an epoch bump or recovery lock valid after it. The API now compares the Auth session's creation time with
-- the time the epoch last increased, and refuses to register a session created earlier.
-- 1. app_accounts.security_epoch_changed_at, kept by trigger.
-- 2. app.auth_session_created_at: a narrow read of auth.sessions.created_at for app_api.

-- 1. security_epoch_changed_at --------------------------------------------------------------------

-- 'epoch' (1970-01-01) means "never bumped": no earlier session can be stale, so none is refused. An account
-- row is created when the API first sees its session, which is after the Auth session was created; using the
-- row's own creation time would refuse that very first session.
ALTER TABLE app.app_accounts
  ADD COLUMN security_epoch_changed_at timestamptz NOT NULL DEFAULT '1970-01-01 00:00:00+00';

-- Existing accounts that were already bumped: the bump time is unknown, so the migration time is the safe
-- bound (an unseen pre-migration session of such an account is refused). Never-bumped accounts keep 'epoch'.
UPDATE app.app_accounts SET security_epoch_changed_at = pg_catalog.clock_timestamp()
WHERE security_epoch > 0;

-- The column is derived: it moves only when security_epoch increases, never by a direct write (so the
-- app_api UPDATE policy on app_accounts cannot be used to move it backwards). clock_timestamp(), not now():
-- the stamp must not predate sessions created while the bumping transaction was open.
CREATE FUNCTION app.app_accounts_stamp_epoch_change() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.security_epoch > 0 THEN
      NEW.security_epoch_changed_at := pg_catalog.clock_timestamp();
    ELSE
      NEW.security_epoch_changed_at := '1970-01-01 00:00:00+00';
    END IF;
  ELSIF NEW.security_epoch > OLD.security_epoch THEN
    NEW.security_epoch_changed_at := pg_catalog.clock_timestamp();
  ELSE
    NEW.security_epoch_changed_at := OLD.security_epoch_changed_at;
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER app_accounts_stamp_epoch_change BEFORE INSERT OR UPDATE ON app.app_accounts
  FOR EACH ROW EXECUTE FUNCTION app.app_accounts_stamp_epoch_change();

-- 2. auth.sessions.created_at for app_api -----------------------------------------------------------

-- app_api has no privilege on the auth schema. This returns only the creation time, and only when the
-- session belongs to p_user (null for an unknown session or someone else's), the same pinning as
-- app.auth_session_is_live. SECURITY DEFINER with a fixed search_path; EXECUTE for app_api only (below).
CREATE FUNCTION app.auth_session_created_at(p_session uuid, p_user uuid) RETURNS timestamptz
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT s.created_at
  FROM auth.sessions s
  WHERE s.id = p_session
    AND s.user_id = p_user
$$;

-- New functions: PUBLIC loses the default EXECUTE, app_api gets it (as in the earlier migrations).
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA app FROM PUBLIC;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA app TO app_api;
