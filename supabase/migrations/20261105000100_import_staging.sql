-- Member importer, migration A: staging rows, package rows, imported couples, import_used ledger entries and
-- the applied audit row (spec 2026-11-05-member-importer-design.md section 4).

-- 1. import_rows: skeleton rows, the consultant and couple columns, data only on included rows ---------------

ALTER TABLE app.import_rows
  ALTER COLUMN external_member_key DROP NOT NULL,
  ALTER COLUMN display_name DROP NOT NULL,
  ALTER COLUMN phone_e164 DROP NOT NULL,
  ALTER COLUMN remaining_workouts DROP NOT NULL,
  ADD COLUMN membership_expires_on date,
  ADD COLUMN consultant_external_key text,
  ADD COLUMN mapped_consultant_staff_id uuid,
  ADD COLUMN partner_external_key text,
  ADD CONSTRAINT import_rows_consultant_fk FOREIGN KEY (organization_id, mapped_consultant_staff_id)
    REFERENCES app.staff_members (organization_id, id),
  ADD CONSTRAINT import_rows_batch_id_key UNIQUE (batch_id, id);
CREATE INDEX import_rows_consultant_idx ON app.import_rows (organization_id, mapped_consultant_staff_id)
  WHERE mapped_consultant_staff_id IS NOT NULL;

-- Postgres checks CHECK constraints in name order: this one sorts after import_rows_applied_check.
ALTER TABLE app.import_rows
  ADD CONSTRAINT import_rows_state_data_check CHECK (
    CASE state
      WHEN 'valid' THEN external_member_key IS NOT NULL AND display_name IS NOT NULL
                        AND phone_e164 IS NOT NULL AND active IS NOT NULL
      WHEN 'applied' THEN external_member_key IS NOT NULL AND display_name IS NOT NULL
                          AND phone_e164 IS NOT NULL AND active IS NOT NULL
      WHEN 'error' THEN external_member_key IS NULL AND display_name IS NULL AND phone_e164 IS NULL
                        AND remaining_workouts IS NULL AND expires_on IS NULL
                        AND trainer_external_key IS NULL AND mapped_trainer_staff_id IS NULL
                        AND consultant_external_key IS NULL AND mapped_consultant_staff_id IS NULL
                        AND partner_external_key IS NULL AND membership_expires_on IS NULL
                        AND active IS NULL
      ELSE true
    END) NOT VALID;
-- NOT VALID: the shared local database holds hundreds of old synthetic test rows (valid or applied with
-- active NULL, error with names) that a reset would clear. The check still guards every insert and update.

-- 2. import_batches ------------------------------------------------------------------------------------------

ALTER TABLE app.import_batches DROP CONSTRAINT import_batches_applied_check;
ALTER TABLE app.import_batches ADD CONSTRAINT import_batches_applied_check CHECK (
  state <> 'applied' OR (
    applied_at IS NOT NULL AND validated_digest IS NOT NULL
    AND approved_by_staff_id IS NOT NULL AND approved_at IS NOT NULL
    AND approved_digest IS NOT NULL AND approved_digest = validated_digest));

CREATE FUNCTION app.import_mappings_ok(p jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE
SET search_path = ''
AS $$
  SELECT p = '{}'::jsonb OR (
    pg_catalog.jsonb_typeof(p -> 'trainer') = 'object'
    AND pg_catalog.jsonb_typeof(p -> 'consultant') = 'object'
    AND (p - 'trainer' - 'consultant') = '{}'::jsonb
    AND NOT EXISTS (
      SELECT 1
        FROM pg_catalog.jsonb_each(p) AS role_map (role, m),
             pg_catalog.jsonb_each(role_map.m) AS e (serial, staff)
       WHERE pg_catalog.jsonb_typeof(e.staff) <> 'string'
          OR (e.staff #>> '{}') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'))
$$;
REVOKE ALL ON FUNCTION app.import_mappings_ok(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.import_mappings_ok(jsonb) TO app_api;

ALTER TABLE app.import_batches
  ADD COLUMN price_snapshot jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD CONSTRAINT import_batches_price_snapshot_array CHECK (jsonb_typeof(price_snapshot) = 'array'),
  ADD CONSTRAINT import_batches_mappings_shape CHECK (app.import_mappings_ok(trainer_mappings));

-- 3. import_package_rows --------------------------------------------------------------------------------------

CREATE TABLE app.import_package_rows (
  id                       uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id          uuid NOT NULL,
  branch_id                uuid NOT NULL,
  batch_id                 uuid NOT NULL,
  import_row_id            uuid,
  partner_import_row_id    uuid,
  row_number               integer NOT NULL,
  kind                     text,
  size                     smallint,
  level                    smallint,
  sold_on                  date,
  expires_on               date,
  remaining                integer,
  partner_remaining        integer,
  list_price_minor         bigint,
  price_per_workout_minor  integer,
  state                    text NOT NULL DEFAULT 'pending',
  issues                   jsonb NOT NULL DEFAULT '[]'::jsonb,
  sale_id                  uuid,
  package_id               uuid,
  partner_package_id       uuid,
  created_at               timestamptz NOT NULL DEFAULT now(),
  updated_at               timestamptz NOT NULL DEFAULT now(),
  version                  bigint NOT NULL DEFAULT 1,
  CONSTRAINT import_package_rows_batch_row_number_key UNIQUE (batch_id, row_number),
  CONSTRAINT import_package_rows_batch_fk FOREIGN KEY (organization_id, branch_id, batch_id)
    REFERENCES app.import_batches (organization_id, branch_id, id),
  CONSTRAINT import_package_rows_member_row_fk FOREIGN KEY (batch_id, import_row_id)
    REFERENCES app.import_rows (batch_id, id),
  CONSTRAINT import_package_rows_partner_row_fk FOREIGN KEY (batch_id, partner_import_row_id)
    REFERENCES app.import_rows (batch_id, id),
  CONSTRAINT import_package_rows_sale_fk FOREIGN KEY (organization_id, branch_id, sale_id)
    REFERENCES app.package_sales (organization_id, branch_id, id),
  CONSTRAINT import_package_rows_package_fk FOREIGN KEY (package_id) REFERENCES app.workout_packages (id),
  CONSTRAINT import_package_rows_partner_package_fk FOREIGN KEY (partner_package_id)
    REFERENCES app.workout_packages (id),
  CONSTRAINT import_package_rows_row_number_check CHECK (row_number >= 1),
  CONSTRAINT import_package_rows_kind_check CHECK (kind IS NULL OR kind IN ('personal', 'couples', 'counselling')),
  CONSTRAINT import_package_rows_state_check CHECK (state IN ('pending', 'valid', 'error', 'applied')),
  CONSTRAINT import_package_rows_issues_array CHECK (jsonb_typeof(issues) = 'array'),
  CONSTRAINT import_package_rows_version_check CHECK (version >= 1),
  -- an excluded row keeps its row number and issues only
  CONSTRAINT import_package_rows_error_data_check CHECK (
    state <> 'error' OR (
      import_row_id IS NULL AND partner_import_row_id IS NULL AND kind IS NULL AND size IS NULL
      AND level IS NULL AND sold_on IS NULL AND expires_on IS NULL AND remaining IS NULL
      AND partner_remaining IS NULL AND list_price_minor IS NULL AND price_per_workout_minor IS NULL
      AND sale_id IS NULL AND package_id IS NULL AND partner_package_id IS NULL)),
  CONSTRAINT import_package_rows_ids_check CHECK (
    state = 'applied' OR (sale_id IS NULL AND package_id IS NULL AND partner_package_id IS NULL)),
  CONSTRAINT import_package_rows_applied_check CHECK (
    state <> 'applied' OR (
      package_id IS NOT NULL
      AND (sale_id IS NULL) = (kind = 'counselling')
      AND (partner_package_id IS NOT NULL) = (kind = 'couples'))),
  CONSTRAINT import_package_rows_shape_check CHECK (
    state NOT IN ('valid', 'applied') OR coalesce(
      import_row_id IS NOT NULL AND sold_on IS NOT NULL AND size IS NOT NULL
      AND remaining BETWEEN 0 AND size
      AND (expires_on IS NULL OR expires_on >= sold_on)
      AND CASE kind
        WHEN 'personal' THEN
          size IN (1, 6, 12, 24, 48) AND level BETWEEN 1 AND 9 AND list_price_minor > 0
          AND partner_import_row_id IS NULL AND partner_remaining IS NULL
          AND price_per_workout_minor IS NULL
        WHEN 'couples' THEN
          size IN (1, 6, 12, 24, 48) AND level BETWEEN 1 AND 9 AND list_price_minor > 0
          AND price_per_workout_minor IS NULL
          AND partner_import_row_id IS NOT NULL AND partner_import_row_id <> import_row_id
          AND partner_remaining BETWEEN 0 AND size
        WHEN 'counselling' THEN
          size BETWEEN 1 AND 100 AND level IS NULL AND list_price_minor IS NULL
          AND partner_import_row_id IS NULL AND partner_remaining IS NULL
          AND (price_per_workout_minor IS NULL OR price_per_workout_minor BETWEEN 0 AND 10000000)
        ELSE false
      END,
      false))
);
CREATE INDEX import_package_rows_batch_idx ON app.import_package_rows (organization_id, branch_id, batch_id);
CREATE INDEX import_package_rows_member_row_idx ON app.import_package_rows (batch_id, import_row_id)
  WHERE import_row_id IS NOT NULL;
CREATE INDEX import_package_rows_partner_row_idx ON app.import_package_rows (batch_id, partner_import_row_id)
  WHERE partner_import_row_id IS NOT NULL;
CREATE INDEX import_package_rows_sale_idx ON app.import_package_rows (organization_id, branch_id, sale_id)
  WHERE sale_id IS NOT NULL;
CREATE INDEX import_package_rows_package_idx ON app.import_package_rows (package_id)
  WHERE package_id IS NOT NULL;
CREATE INDEX import_package_rows_partner_package_idx ON app.import_package_rows (partner_package_id)
  WHERE partner_package_id IS NOT NULL;

CREATE TRIGGER import_package_rows_touch_version BEFORE UPDATE ON app.import_package_rows
  FOR EACH ROW EXECUTE FUNCTION app.touch_version();

-- A copy of guard_import_row (hardening2): the batch approval freezes the rows. The apply may only set
-- state valid -> applied and the three ids from NULL.
CREATE FUNCTION app.guard_import_package_row() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_ids uuid[];
  v_state text;
  v_approved boolean;
  v_apply boolean := false;
BEGIN
  IF TG_OP = 'INSERT' THEN
    v_ids := ARRAY[NEW.batch_id];
  ELSIF TG_OP = 'DELETE' THEN
    v_ids := ARRAY[OLD.batch_id];
  ELSE
    v_ids := ARRAY[OLD.batch_id, NEW.batch_id];
    v_apply := OLD.state = 'valid' AND NEW.state = 'applied'
      AND OLD.sale_id IS NULL AND OLD.package_id IS NULL AND OLD.partner_package_id IS NULL
      AND (pg_catalog.to_jsonb(NEW) - ARRAY['state', 'sale_id', 'package_id', 'partner_package_id', 'version',
                                            'updated_at'])
          = (pg_catalog.to_jsonb(OLD) - ARRAY['state', 'sale_id', 'package_id', 'partner_package_id', 'version',
                                              'updated_at']);
  END IF;
  FOR v_state, v_approved IN
    SELECT b.state, b.approved_digest IS NOT NULL
      FROM app.import_batches b
     WHERE b.id = ANY (v_ids)
     ORDER BY b.id
       FOR SHARE OF b
  LOOP
    IF v_state = 'applied' THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'IMPORT_ALREADY_EXISTS';
    END IF;
    IF v_approved AND NOT v_apply THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'IMPORT_APPROVAL_REQUIRED';
    END IF;
  END LOOP;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER import_package_rows_guard BEFORE INSERT OR UPDATE OR DELETE ON app.import_package_rows
  FOR EACH ROW EXECUTE FUNCTION app.guard_import_package_row();
REVOKE ALL ON FUNCTION app.guard_import_package_row() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.guard_import_package_row() TO app_api;

ALTER TABLE app.import_package_rows ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.import_package_rows FORCE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE ON app.import_package_rows TO app_api;
CREATE POLICY import_package_rows_select ON app.import_package_rows FOR SELECT TO app_api
  USING (organization_id = app.ctx_org() AND branch_id = app.ctx_branch()
         AND ((SELECT app.actor_has_role('manager')) OR (SELECT app.actor_is_operator())));
CREATE POLICY import_package_rows_insert ON app.import_package_rows FOR INSERT TO app_api
  WITH CHECK (organization_id = app.ctx_org() AND branch_id = app.ctx_branch()
              AND (SELECT app.actor_is_operator()));
CREATE POLICY import_package_rows_update ON app.import_package_rows FOR UPDATE TO app_api
  USING (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND (SELECT app.actor_is_operator()))
  WITH CHECK (organization_id = app.ctx_org() AND branch_id = app.ctx_branch()
              AND (SELECT app.actor_is_operator()));

-- 4. couples: an imported link names its batch, not a staff linker -------------------------------------------

ALTER TABLE app.couples
  ALTER COLUMN linked_by_staff_id DROP NOT NULL,
  ADD COLUMN import_batch_id uuid,
  ADD CONSTRAINT couples_import_batch_fk FOREIGN KEY (organization_id, branch_id, import_batch_id)
    REFERENCES app.import_batches (organization_id, branch_id, id),
  ADD CONSTRAINT couples_linker_check CHECK (num_nonnulls(linked_by_staff_id, import_batch_id) = 1);
CREATE INDEX couples_import_batch_idx ON app.couples (organization_id, branch_id, import_batch_id)
  WHERE import_batch_id IS NOT NULL;

-- 5. credit_ledger: import_used -------------------------------------------------------------------------------

ALTER TABLE app.credit_ledger DROP CONSTRAINT credit_ledger_kind_check;
ALTER TABLE app.credit_ledger ADD CONSTRAINT credit_ledger_kind_check CHECK (
  entry_kind IN ('opening', 'consume', 'return', 'override_consume', 'override_return', 'import_used'));

ALTER TABLE app.credit_ledger DROP CONSTRAINT credit_ledger_kind_shape_check;
ALTER TABLE app.credit_ledger ADD CONSTRAINT credit_ledger_kind_shape_check CHECK (
  (entry_kind = 'opening' AND package_id IS NOT NULL AND override_id IS NULL AND appointment_id IS NULL
     AND reverses_entry_id IS NULL AND delta > 0)
  OR (entry_kind = 'consume' AND package_id IS NOT NULL AND override_id IS NULL AND appointment_id IS NOT NULL
     AND reverses_entry_id IS NULL AND delta = -1)
  OR (entry_kind = 'return' AND package_id IS NOT NULL AND override_id IS NULL AND appointment_id IS NOT NULL
     AND reverses_entry_id IS NOT NULL AND delta = 1)
  OR (entry_kind = 'override_consume' AND package_id IS NULL AND override_id IS NOT NULL
     AND appointment_id IS NOT NULL AND reverses_entry_id IS NULL AND delta = -1)
  OR (entry_kind = 'override_return' AND package_id IS NULL AND override_id IS NOT NULL
     AND appointment_id IS NOT NULL AND reverses_entry_id IS NOT NULL AND delta = 1)
  OR (entry_kind = 'import_used' AND package_id IS NOT NULL AND override_id IS NULL AND appointment_id IS NULL
     AND reverses_entry_id IS NULL AND credit_request_id IS NULL AND delta < 0));

CREATE UNIQUE INDEX credit_ledger_import_used_once ON app.credit_ledger (package_id)
  WHERE entry_kind = 'import_used';

CREATE FUNCTION app.check_import_used_source() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM app.workout_packages p WHERE p.id = NEW.package_id AND p.source = 'import') THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'LEDGER_MISMATCH';
  END IF;
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION app.check_import_used_source() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.check_import_used_source() TO app_api;
CREATE TRIGGER credit_ledger_import_used_source BEFORE INSERT ON app.credit_ledger
  FOR EACH ROW WHEN (NEW.entry_kind = 'import_used')
  EXECUTE FUNCTION app.check_import_used_source();

CREATE OR REPLACE FUNCTION app.check_package_ledger() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_id uuid;
  v_count integer;
  v_used integer;
  v_consumes bigint;
  v_returns bigint;
  v_openings bigint;
  v_import_used bigint;
  v_sum bigint;
BEGIN
  IF TG_TABLE_NAME = 'workout_packages' THEN
    v_id := NEW.id;
  ELSE
    v_id := NEW.package_id;
  END IF;
  IF v_id IS NULL THEN
    RETURN NULL;  -- override entries never touch a package
  END IF;
  SELECT p.count, p.used INTO v_count, v_used FROM app.workout_packages p WHERE p.id = v_id;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  SELECT count(*) FILTER (WHERE l.entry_kind = 'consume'),
         count(*) FILTER (WHERE l.entry_kind = 'return'),
         count(*) FILTER (WHERE l.entry_kind = 'opening'),
         coalesce(-sum(l.delta) FILTER (WHERE l.entry_kind = 'import_used'), 0),
         coalesce(sum(l.delta), 0)
    INTO v_consumes, v_returns, v_openings, v_import_used, v_sum
    FROM app.credit_ledger l WHERE l.package_id = v_id;
  IF v_openings <> 1 OR v_used <> v_consumes - v_returns + v_import_used OR v_count - v_used <> v_sum THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'LEDGER_MISMATCH';
  END IF;
  RETURN NULL;
END
$$;

-- 6. one import_applied audit row when a batch becomes applied -----------------------------------------------

CREATE FUNCTION app.record_import_applied() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  INSERT INTO app.audit_log
    (organization_id, branch_id, subject_kind, subject_id, action, actor_operator_id, actor_role, after_redacted)
  VALUES
    (NEW.organization_id, NEW.branch_id, 'import_batch', NEW.id, 'import_applied', app.ctx_operator(), 'operator',
     pg_catalog.jsonb_build_object(
       'members', NEW.valid_count,
       'excluded', NEW.error_count,
       'packages', (SELECT count(*) FROM app.import_package_rows r WHERE r.batch_id = NEW.id AND r.state = 'applied')));
  RETURN NULL;
END
$$;
REVOKE ALL ON FUNCTION app.record_import_applied() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.record_import_applied() TO app_api;
CREATE TRIGGER import_batches_record_applied AFTER UPDATE ON app.import_batches
  FOR EACH ROW WHEN (OLD.state <> 'applied' AND NEW.state = 'applied')
  EXECUTE FUNCTION app.record_import_applied();
