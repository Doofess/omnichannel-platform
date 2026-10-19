-- Row-level security and API role grants (plan 1, Task 13). Spec: docs/pilot/DATA_MODEL_AND_API.md section 3.1.
-- Scope: tenant, branch and account isolation for app_api. Per-actor predicates (member own rows, staff roles)
-- need the verified actor context and belong to plan 2.
-- The owner role (postgres) has BYPASSRLS, so owner-run fixtures and migrations are unaffected by FORCE.
-- Context is set transaction-locally by the API (set_config(..., true)); an unset or empty value reads as NULL,
-- and `col = NULL` is never true, so every policy fails closed.

CREATE FUNCTION app.ctx_org() RETURNS uuid
LANGUAGE sql STABLE
SET search_path = ''
AS $$ SELECT nullif(pg_catalog.current_setting('app.org_id', true), '')::uuid $$;

CREATE FUNCTION app.ctx_branch() RETURNS uuid
LANGUAGE sql STABLE
SET search_path = ''
AS $$ SELECT nullif(pg_catalog.current_setting('app.branch_id', true), '')::uuid $$;

CREATE FUNCTION app.ctx_account() RETURNS uuid
LANGUAGE sql STABLE
SET search_path = ''
AS $$ SELECT nullif(pg_catalog.current_setting('app.account_id', true), '')::uuid $$;

DO $$
DECLARE
  t text;
  pred text;
  -- append-only: no UPDATE, no DELETE (privilege and policy)
  append_only text[] := ARRAY['admission_events', 'credit_ledger', 'appointment_events', 'audit_log',
                              'published_availability_windows'];
  -- predicate per table; every other app table is branch scoped
  org_scoped text[] := ARRAY['customers', 'staff_members', 'trainer_settings'];
  account_scoped text[] := ARRAY['session_access', 'account_auth_methods', 'auth_flow_contexts',
                                 'device_push_tokens', 'api_operations'];
BEGIN
  FOR t IN
    SELECT c.relname FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'app' AND c.relkind IN ('r', 'p') ORDER BY c.relname
  LOOP
    pred := CASE
      WHEN t = 'organizations' THEN 'id = app.ctx_org()'
      WHEN t = 'branches' THEN 'organization_id = app.ctx_org() AND id = app.ctx_branch()'
      WHEN t = 'app_accounts' THEN 'id = app.ctx_account()'
      WHEN t = 'push_attempts' THEN 'recipient_account_id = app.ctx_account()'
      WHEN t = ANY (org_scoped) THEN 'organization_id = app.ctx_org()'
      WHEN t = ANY (account_scoped) THEN 'account_id = app.ctx_account()'
      ELSE 'organization_id = app.ctx_org() AND branch_id = app.ctx_branch()'
    END;

    EXECUTE format('ALTER TABLE app.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE app.%I FORCE ROW LEVEL SECURITY', t);

    IF t = ANY (append_only) THEN
      EXECUTE format('CREATE POLICY %I ON app.%I FOR SELECT TO app_api USING (%s)', t || '_select', t, pred);
      EXECUTE format('CREATE POLICY %I ON app.%I FOR INSERT TO app_api WITH CHECK (%s)', t || '_insert', t, pred);
      EXECUTE format('GRANT SELECT, INSERT ON app.%I TO app_api', t);
    ELSE
      EXECUTE format('CREATE POLICY %I ON app.%I FOR ALL TO app_api USING (%s) WITH CHECK (%s)',
                     t || '_scope', t, pred, pred);
      -- no DELETE (the policy allows it, the privilege does not), no TRUNCATE, no REFERENCES, no TRIGGER
      EXECUTE format('GRANT SELECT, INSERT, UPDATE ON app.%I TO app_api', t);
    END IF;
  END LOOP;
END $$;

-- Schema and functions. PUBLIC loses its default EXECUTE; the Data API roles get nothing in app.
GRANT USAGE ON SCHEMA app TO app_api;
REVOKE ALL ON SCHEMA app FROM PUBLIC;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA app FROM PUBLIC;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA app TO app_api;

-- Fail the migration if any app table ended up without forced RLS.
DO $$
DECLARE bad text;
BEGIN
  SELECT string_agg(c.relname, ', ') INTO bad
  FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'app' AND c.relkind IN ('r', 'p') AND NOT (c.relrowsecurity AND c.relforcerowsecurity);
  IF bad IS NOT NULL THEN
    RAISE EXCEPTION 'tables without forced row level security: %', bad;
  END IF;
END $$;
