-- Plan 5, final review: a period whose publication keeps failing must not starve the others, and must be visible.
-- Spec: docs/pilot/DATA_MODEL_AND_API.md section 4.4 step 6 (an invalid configuration surfaces an operator problem).
-- The worker records a failed publication in its own transaction (the failed one rolled back) and the candidate
-- query skips a period until retry_after: min(2^attempts minutes, 1 hour). The row stays after a later success
-- (the period is no longer a draft, so it is never a candidate again). Worker-owned: app_api may only read it, and only as the operator.

CREATE TABLE app.period_publish_failures (
  organization_id uuid NOT NULL,
  branch_id       uuid NOT NULL,
  period_id       uuid PRIMARY KEY,
  attempts        integer NOT NULL DEFAULT 1,
  last_error_code text NOT NULL,
  last_failed_at  timestamptz NOT NULL,
  retry_after     timestamptz NOT NULL,
  CONSTRAINT period_publish_failures_period_fk FOREIGN KEY (organization_id, branch_id, period_id)
    REFERENCES app.availability_periods (organization_id, branch_id, id),
  CONSTRAINT period_publish_failures_attempts_check CHECK (attempts >= 1),
  CONSTRAINT period_publish_failures_code_check CHECK (last_error_code ~ '^[A-Za-z0-9_.-]{1,64}$')
);
CREATE INDEX period_publish_failures_branch_idx ON app.period_publish_failures (organization_id, branch_id);

ALTER TABLE app.period_publish_failures ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.period_publish_failures FORCE ROW LEVEL SECURITY;

-- No DELETE, no TRUNCATE.
GRANT SELECT, INSERT, UPDATE ON app.period_publish_failures TO app_worker;
CREATE POLICY period_publish_failures_worker_select ON app.period_publish_failures FOR SELECT TO app_worker
  USING (true);
CREATE POLICY period_publish_failures_worker_insert ON app.period_publish_failures FOR INSERT TO app_worker
  WITH CHECK (true);
CREATE POLICY period_publish_failures_worker_update ON app.period_publish_failures FOR UPDATE TO app_worker
  USING (true) WITH CHECK (true);

-- app_api: SELECT only, through a branch-scoped operator policy (a failing publication is an operator problem).
GRANT SELECT ON app.period_publish_failures TO app_api;
CREATE POLICY period_publish_failures_select ON app.period_publish_failures FOR SELECT TO app_api
  USING (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND session_user = 'app_operator');
