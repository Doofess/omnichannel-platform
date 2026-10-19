-- SMS challenges (plan 2, Task 7). Decision D165: Supabase Auth with the Twilio Verify provider generates,
-- sends and checks every code. This table holds only the API-side state: who asked, for which phone, how many
-- checks were made, when it expires. It never holds a code (there is no such column) and nothing here can read one.
-- Limits (attempts, hourly sends) are enforced from this state: see app.sms_issue_wait.

CREATE TABLE app.sms_challenges (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id            uuid NOT NULL REFERENCES app.app_accounts (id),
  session_id            uuid NOT NULL REFERENCES app.session_access (id),
  purpose               text NOT NULL,
  branch_id             uuid REFERENCES app.branches (id),  -- the branch checked for a grant (staff step-up)
  phone_e164            text NOT NULL,
  provider_factor_id    text,
  provider_challenge_id text,
  attempts              integer NOT NULL DEFAULT 0,
  max_attempts          integer NOT NULL DEFAULT 5,
  expires_at            timestamptz NOT NULL,
  resend_after          timestamptz NOT NULL,
  state                 text NOT NULL DEFAULT 'open',
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  version               bigint NOT NULL DEFAULT 1,
  CONSTRAINT sms_challenges_purpose_check CHECK (purpose IN ('phone_attach', 'staff_step_up')),
  CONSTRAINT sms_challenges_phone_e164 CHECK (phone_e164 ~ '^\+[1-9][0-9]{7,14}$'),
  CONSTRAINT sms_challenges_state_check CHECK (state IN ('open', 'verified', 'failed')),
  CONSTRAINT sms_challenges_attempts_check CHECK (attempts >= 0 AND attempts <= max_attempts),
  CONSTRAINT sms_challenges_max_attempts_check CHECK (max_attempts >= 1),
  CONSTRAINT sms_challenges_branch_for_step_up CHECK (purpose <> 'staff_step_up' OR branch_id IS NOT NULL),
  CONSTRAINT sms_challenges_version_check CHECK (version >= 1)
);
CREATE INDEX sms_challenges_account_created_idx ON app.sms_challenges (account_id, created_at);
CREATE INDEX sms_challenges_phone_created_idx ON app.sms_challenges (phone_e164, created_at);
CREATE INDEX sms_challenges_session_idx ON app.sms_challenges (session_id);
CREATE TRIGGER sms_challenges_touch_version BEFORE UPDATE ON app.sms_challenges
  FOR EACH ROW EXECUTE FUNCTION app.touch_version();

-- A challenge only moves forward: open to verified or failed, attempts never go down, the expiry never
-- extends, the provider ids are set once, and the identity columns never change. A terminal row is frozen.
-- This binds the API role; the table owner (operations, repairs, test fixtures) is not restricted.
CREATE FUNCTION app.sms_challenges_guard() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF current_user <> 'app_api' THEN
    RETURN NEW;
  END IF;
  IF OLD.state <> 'open'
     OR NEW.state NOT IN ('open', 'verified', 'failed')
     OR NEW.attempts < OLD.attempts
     OR NEW.expires_at > OLD.expires_at
     OR (OLD.provider_factor_id IS NOT NULL AND NEW.provider_factor_id IS DISTINCT FROM OLD.provider_factor_id)
     OR (OLD.provider_challenge_id IS NOT NULL AND NEW.provider_challenge_id IS DISTINCT FROM OLD.provider_challenge_id)
     OR NEW.id <> OLD.id
     OR NEW.account_id <> OLD.account_id
     OR NEW.session_id <> OLD.session_id
     OR NEW.purpose <> OLD.purpose
     OR NEW.branch_id IS DISTINCT FROM OLD.branch_id
     OR NEW.phone_e164 <> OLD.phone_e164
     OR NEW.max_attempts <> OLD.max_attempts
     OR NEW.resend_after <> OLD.resend_after
     OR NEW.created_at <> OLD.created_at THEN
    RAISE EXCEPTION 'SMS_CHALLENGE_IMMUTABLE';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER sms_challenges_guard BEFORE UPDATE ON app.sms_challenges
  FOR EACH ROW EXECUTE FUNCTION app.sms_challenges_guard();

ALTER TABLE app.sms_challenges ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.sms_challenges FORCE ROW LEVEL SECURITY;
CREATE POLICY sms_challenges_scope ON app.sms_challenges FOR ALL TO app_api
  USING (account_id = app.ctx_account() AND session_id = app.ctx_session() AND (SELECT app.actor_session_ok()))
  WITH CHECK (account_id = app.ctx_account() AND session_id = app.ctx_session() AND (SELECT app.actor_session_ok()));
-- no DELETE, no TRUNCATE
GRANT SELECT, INSERT, UPDATE ON app.sms_challenges TO app_api;

-- Helpers (SECURITY DEFINER: they read across accounts and sessions, so each is pinned to the verified actor) --

-- Seconds the caller must wait before another send (0 = allowed). Three limits, the longest wait wins:
-- the resend interval (same account and purpose), and the hourly cap per account and per phone number (across
-- all accounts and sessions; every state counts, because a send may have gone out). The advisory locks are held
-- until the caller's transaction ends, so a concurrent sender waits and then sees this row (check and insert are
-- one step). Account lock first, then phone: no lock cycle.
CREATE FUNCTION app.sms_issue_wait(p_purpose text, p_phone text, p_max integer) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_account uuid := app.ctx_account();
  v_wait    integer := 0;
  v_part    integer;
BEGIN
  IF NOT app.actor_session_ok() THEN
    RAISE EXCEPTION 'UNAUTHENTICATED';
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('sms:account:' || v_account::text, 0));
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('sms:phone:' || p_phone, 0));

  SELECT COALESCE(pg_catalog.ceil(pg_catalog.date_part('epoch', pg_catalog.max(c.resend_after) - pg_catalog.now())), 0)::integer
    INTO v_part
    FROM app.sms_challenges c
   WHERE c.account_id = v_account AND c.purpose = p_purpose AND c.resend_after > pg_catalog.now();
  v_wait := GREATEST(v_wait, v_part);

  -- Hourly caps: with n counted rows and a cap of m, the (n - m + 1)th oldest must age out first.
  SELECT COALESCE(pg_catalog.ceil(pg_catalog.date_part('epoch', w.at + interval '1 hour' - pg_catalog.now())), 0)::integer
    INTO v_part
    FROM (
      SELECT c.created_at AS at,
             pg_catalog.row_number() OVER (ORDER BY c.created_at) AS rn,
             pg_catalog.count(*) OVER () AS n
        FROM app.sms_challenges c
       WHERE c.account_id = v_account AND c.created_at > pg_catalog.now() - interval '1 hour'
    ) w
   WHERE w.n >= p_max AND w.rn = w.n - p_max + 1;
  v_wait := GREATEST(v_wait, COALESCE(v_part, 0));

  SELECT COALESCE(pg_catalog.ceil(pg_catalog.date_part('epoch', w.at + interval '1 hour' - pg_catalog.now())), 0)::integer
    INTO v_part
    FROM (
      SELECT c.created_at AS at,
             pg_catalog.row_number() OVER (ORDER BY c.created_at) AS rn,
             pg_catalog.count(*) OVER () AS n
        FROM app.sms_challenges c
       WHERE c.phone_e164 = p_phone AND c.created_at > pg_catalog.now() - interval '1 hour'
    ) w
   WHERE w.n >= p_max AND w.rn = w.n - p_max + 1;
  v_wait := GREATEST(v_wait, COALESCE(v_part, 0));

  RETURN v_wait;
END
$$;

-- Another account already holds this number: a verified phone on a live account, or a live member binding.
CREATE FUNCTION app.phone_bound_elsewhere(p_phone text) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT app.actor_session_ok() THEN
    RAISE EXCEPTION 'UNAUTHENTICATED';
  END IF;
  RETURN EXISTS (
           SELECT 1 FROM app.app_accounts a
            WHERE a.verified_phone_e164 = p_phone AND a.id <> app.ctx_account() AND a.access_state <> 'disabled')
      OR EXISTS (
           SELECT 1 FROM app.member_auth_bindings b
             JOIN app.app_accounts a ON a.id = b.account_id
            WHERE b.verified_phone_e164 = p_phone AND b.account_id <> app.ctx_account()
              AND b.revoked_at IS NULL AND a.access_state <> 'disabled');
END
$$;

-- What Supabase Auth itself recorded for this user (the trusted admission evidence): the number is stored
-- without the leading plus. Pinned to the calling account, so it cannot be used to look at anyone else.
CREATE FUNCTION app.auth_user_phone(p_user uuid) RETURNS TABLE (phone text, phone_confirmed_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT u.phone::text, u.phone_confirmed_at
    FROM auth.users u
   WHERE u.id = p_user AND p_user = app.ctx_account() AND app.actor_session_ok()
$$;

-- The caller's live grant roles in a branch: an active staff member of the branch's organization with an
-- unrevoked readable grant. Empty for anyone else.
CREATE FUNCTION app.account_staff_grants(p_branch uuid) RETURNS SETOF text
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT g.role::text
    FROM app.branches b
    JOIN app.staff_members sm ON sm.organization_id = b.organization_id
    JOIN app.staff_role_grants g
      ON g.organization_id = sm.organization_id AND g.branch_id = b.id AND g.staff_id = sm.id
   WHERE b.id = p_branch
     AND sm.account_id = app.ctx_account()
     AND sm.state = 'active'
     AND g.revoked_at IS NULL
     AND g.can_read
     AND app.actor_session_ok()
$$;

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA app FROM PUBLIC;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA app TO app_api;
