-- Plan 4, Task 1: the notification worker's own database role and narrow policies.
-- Spec: docs/pilot/DATA_MODEL_AND_API.md section 3.1 (Worker row): only due jobs and events, scoped recipients
-- and the current aggregate state they need; no arbitrary member or grant edits; separate narrow credentials.
-- The worker connects as app_worker_authenticator, then runs SET LOCAL ROLE app_worker inside each transaction
-- (the app_api_authenticator pattern). It serves every branch, so its policies carry no tenant GUC predicate;
-- what it may touch is limited by privileges (table and column grants) and the guard triggers below.
-- No password is set here: each environment sets its own out-of-band (ALTER ROLE ... PASSWORD).

-- Roles ---------------------------------------------------------------------------------------

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'app_worker') THEN
    CREATE ROLE app_worker NOLOGIN NOBYPASSRLS NOINHERIT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'app_worker_authenticator') THEN
    CREATE ROLE app_worker_authenticator LOGIN NOINHERIT NOBYPASSRLS;
  END IF;
END
$$;
ALTER ROLE app_worker NOLOGIN NOBYPASSRLS NOINHERIT;
ALTER ROLE app_worker_authenticator LOGIN NOINHERIT NOBYPASSRLS;
-- Lets the owner (and tests) SET ROLE app_worker; the login has only the membership, no privilege of its own.
GRANT app_worker TO postgres;
GRANT app_worker TO app_worker_authenticator;

GRANT USAGE ON SCHEMA app TO app_worker;

-- Push attempts are leased like outbox events and reminder jobs ----------------------------------

ALTER TABLE app.push_attempts ADD COLUMN lease_until timestamptz, ADD COLUMN lease_owner uuid;
CREATE INDEX push_attempts_due_idx ON app.push_attempts (retry_after, id) WHERE state = 'pending';
CREATE INDEX push_attempts_lease_expiry_idx ON app.push_attempts (lease_until, id) WHERE state = 'leased';

-- Worker-owned tables: read, create and update. No DELETE, no TRUNCATE ---------------------------

GRANT SELECT, INSERT, UPDATE ON app.outbox_events, app.reminder_jobs, app.push_attempts TO app_worker;
-- Inbox: create rows and read them; the only update is withdrawing one (guard trigger below).
GRANT SELECT, INSERT, UPDATE ON app.notification_inbox TO app_worker;
-- Tokens: read them to send; the only update is marking one invalid (guard trigger below).
GRANT SELECT, UPDATE ON app.device_push_tokens TO app_worker;

-- Read-only aggregate state -------------------------------------------------------------------

GRANT SELECT ON app.appointments, app.appointment_events, app.appointment_types, app.availability_periods
  TO app_worker;
-- Tables with phone numbers or internal references: column grants only. Phone numbers, proof and
-- registry revisions, import references and grant provenance stay unreadable.
GRANT SELECT (id, preferred_language, form_of_address, access_state) ON app.app_accounts TO app_worker;
GRANT SELECT (id, organization_id, display_name, form_of_address) ON app.customers TO app_worker;
GRANT SELECT (id, organization_id, branch_id, customer_id, active, admission_state, workout_history_state,
              admission_changed_at, activity_changed_at)
  ON app.member_records TO app_worker;
GRANT SELECT (id, organization_id, branch_id, member_id, account_id, bound_at, revoked_at, revocation_reason)
  ON app.member_auth_bindings TO app_worker;
GRANT SELECT (id, organization_id, account_id, display_name, form_of_address, state)
  ON app.staff_members TO app_worker;
GRANT SELECT (id, organization_id, branch_id, staff_id, role, can_read, can_write, revoked_at)
  ON app.staff_role_grants TO app_worker;
GRANT SELECT (id, organization_id, branch_id, member_id, trainer_staff_id, valid_from, valid_until)
  ON app.trainer_assignments TO app_worker;
-- Maps a period's provider profile to its staff member; the WhatsApp number stays unreadable.
GRANT SELECT (id, organization_id, branch_id, staff_id, provider_kind, enabled)
  ON app.provider_profiles TO app_worker;
GRANT SELECT (id, organization_id, branch_id, member_id, count, used, expires_on)
  ON app.workout_packages TO app_worker;

-- Policies (forced RLS is on everywhere, so every granted table needs one per command) ------------

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['outbox_events', 'reminder_jobs', 'push_attempts', 'notification_inbox',
      'device_push_tokens', 'appointments', 'appointment_events', 'appointment_types', 'availability_periods',
      'app_accounts', 'customers', 'member_records', 'member_auth_bindings', 'staff_members',
      'staff_role_grants', 'trainer_assignments', 'workout_packages', 'provider_profiles']
  LOOP
    EXECUTE format('CREATE POLICY %I ON app.%I FOR SELECT TO app_worker USING (true)',
                   t || '_worker_select', t);
  END LOOP;
  FOREACH t IN ARRAY ARRAY['outbox_events', 'reminder_jobs', 'push_attempts', 'notification_inbox']
  LOOP
    EXECUTE format('CREATE POLICY %I ON app.%I FOR INSERT TO app_worker WITH CHECK (true)',
                   t || '_worker_insert', t);
  END LOOP;
  FOREACH t IN ARRAY ARRAY['outbox_events', 'reminder_jobs', 'push_attempts', 'notification_inbox',
      'device_push_tokens']
  LOOP
    EXECUTE format('CREATE POLICY %I ON app.%I FOR UPDATE TO app_worker USING (true) WITH CHECK (true)',
                   t || '_worker_update', t);
  END LOOP;
END $$;

-- Guard triggers: the worker's narrow updates ---------------------------------------------------
-- They apply only when the invoking role is app_worker, so app_api keeps its own behaviour on both tables.

CREATE FUNCTION app.notification_inbox_worker_guard() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF current_user = 'app_worker'
     AND (pg_catalog.to_jsonb(NEW) - 'visibility_state') IS DISTINCT FROM (pg_catalog.to_jsonb(OLD) - 'visibility_state')
  THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'WORKER_UPDATE_FORBIDDEN';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER notification_inbox_worker_guard BEFORE UPDATE ON app.notification_inbox
  FOR EACH ROW EXECUTE FUNCTION app.notification_inbox_worker_guard();

-- Only state -> 'invalid' (from active, or again from invalid); updated_at and version come from touch_version.
CREATE FUNCTION app.device_push_tokens_worker_guard() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF current_user = 'app_worker'
     AND (NEW.state <> 'invalid'
          OR OLD.state NOT IN ('active', 'invalid')
          OR (pg_catalog.to_jsonb(NEW) - ARRAY['state', 'updated_at', 'version'])
             IS DISTINCT FROM (pg_catalog.to_jsonb(OLD) - ARRAY['state', 'updated_at', 'version']))
  THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'WORKER_UPDATE_FORBIDDEN';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER device_push_tokens_worker_guard BEFORE UPDATE ON app.device_push_tokens
  FOR EACH ROW EXECUTE FUNCTION app.device_push_tokens_worker_guard();

-- New functions: PUBLIC loses the default EXECUTE; app_api keeps the blanket EXECUTE of earlier migrations.
-- The worker needs none (triggers run without EXECUTE privilege and its policies call no function).
REVOKE ALL ON FUNCTION app.notification_inbox_worker_guard(), app.device_push_tokens_worker_guard() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.notification_inbox_worker_guard(), app.device_push_tokens_worker_guard()
  TO app_api;
