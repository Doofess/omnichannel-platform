-- Hardening pass 2 (security review findings after Task 12 and the provider_kind guard).
-- Spec: docs/pilot/DATA_MODEL_AND_API.md sections 2.5 (import_batches, import_rows), 4.7 (D140 approval is bound
-- to the validation report) and 6 (error catalogue: only catalogue codes are raised).
-- Every trigger is SECURITY INVOKER with an empty search_path. The row locks (FOR SHARE) need UPDATE privilege and
-- an UPDATE policy for app_api; the RLS migration grants both on every non-append-only table.

-- 1. Import integrity -----------------------------------------------------------------------------
-- A manager approves a validation digest (D140). From then on the staged rows are what was approved:
-- rows of an approved batch cannot be inserted, changed, moved or deleted. The one exception is the apply
-- step's own write on a valid row: state valid -> applied, member_id (and package_id) set from NULL, nothing
-- else (the comparison is on the whole row as jsonb, so a column added later is protected by default).
-- An applied batch is terminal: neither it nor its rows change again.
--   approved batch  -> IMPORT_APPROVAL_REQUIRED (the approval would be stale; validate and approve again)
--   applied batch   -> IMPORT_ALREADY_EXISTS (the batch has been applied; it cannot be applied or edited twice)

CREATE FUNCTION app.guard_import_batch() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF OLD.state = 'applied' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'IMPORT_ALREADY_EXISTS';
  END IF;
  -- the digest the manager approved cannot be swapped afterwards
  IF TG_OP = 'UPDATE' AND OLD.approved_digest IS NOT NULL
     AND NEW.validated_digest IS DISTINCT FROM OLD.validated_digest THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'IMPORT_APPROVAL_REQUIRED';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER import_batches_guard BEFORE UPDATE OR DELETE ON app.import_batches
  FOR EACH ROW EXECUTE FUNCTION app.guard_import_batch();

CREATE FUNCTION app.guard_import_row() RETURNS trigger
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
    v_ids := ARRAY[OLD.batch_id, NEW.batch_id];  -- a move touches both batches
    v_apply := OLD.state = 'valid' AND NEW.state = 'applied'
      AND OLD.member_id IS NULL AND NEW.member_id IS NOT NULL AND OLD.package_id IS NULL
      AND (pg_catalog.to_jsonb(NEW) - ARRAY['state', 'member_id', 'package_id', 'version', 'updated_at'])
          = (pg_catalog.to_jsonb(OLD) - ARRAY['state', 'member_id', 'package_id', 'version', 'updated_at']);
  END IF;
  -- FOR SHARE conflicts with the approval UPDATE (FOR NO KEY UPDATE), so a row write and an approval
  -- cannot interleave: one of them sees the other. Fixed id order keeps two moves deadlock free.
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
CREATE TRIGGER import_rows_guard BEFORE INSERT OR UPDATE OR DELETE ON app.import_rows
  FOR EACH ROW EXECUTE FUNCTION app.guard_import_row();

-- 2. check_period_kind reads the provider profile under a row lock ----------------------------------
-- Without the lock the check reads the kind from its snapshot while a concurrent kind change (whose guard
-- looked before this period existed) commits: the period survives bound to the wrong kind. FOR SHARE
-- conflicts with the kind change's row lock, so one of the two waits and then sees the other.

CREATE OR REPLACE FUNCTION app.check_period_kind() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_kind text;
BEGIN
  SELECT pp.provider_kind INTO v_kind FROM app.provider_profiles pp
    WHERE pp.organization_id = NEW.organization_id AND pp.branch_id = NEW.branch_id
      AND pp.id = NEW.provider_profile_id
    FOR SHARE OF pp;
  IF NOT FOUND THEN
    RETURN NEW;  -- the FK reports the missing provider
  END IF;
  IF NEW.period_kind IS DISTINCT FROM (CASE v_kind WHEN 'trainer' THEN 'weekly' ELSE 'two_weekly' END) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'INVALID_REQUEST';
  END IF;
  RETURN NEW;
END
$$;

-- The trainer-assignment check reads provider_kind too and has no period behind it that would block the
-- kind change, so it takes the same lock.
CREATE OR REPLACE FUNCTION app.check_assignment_trainer() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  PERFORM 1 FROM app.provider_profiles pp
    WHERE pp.organization_id = NEW.organization_id AND pp.branch_id = NEW.branch_id
      AND pp.staff_id = NEW.trainer_staff_id AND pp.provider_kind = 'trainer'
    FOR SHARE OF pp;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'PROVIDER_UNAVAILABLE';
  END IF;
  RETURN NEW;
END
$$;

-- 3. guard_provider_kind covers every table whose checks depend on provider_kind --------------------
-- availability_periods and availability_templates (check_period_kind), trainer_assignments that are open or
-- still running (check_assignment_trainer needs a trainer), and appointments of the profile (check_appointment_
-- provider_kind compares appointment kind with provider kind). The row is left untouched; nothing migrates.

CREATE OR REPLACE FUNCTION app.guard_provider_kind() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF NEW.provider_kind IS NOT DISTINCT FROM OLD.provider_kind THEN
    RETURN NEW;
  END IF;
  IF EXISTS (SELECT 1 FROM app.availability_periods p
              WHERE p.organization_id = OLD.organization_id AND p.branch_id = OLD.branch_id
                AND p.provider_profile_id = OLD.id)
     OR EXISTS (SELECT 1 FROM app.availability_templates t
                 WHERE t.organization_id = OLD.organization_id AND t.branch_id = OLD.branch_id
                   AND t.provider_profile_id = OLD.id)
     OR EXISTS (SELECT 1 FROM app.trainer_assignments a
                 WHERE a.organization_id = OLD.organization_id AND a.branch_id = OLD.branch_id
                   AND a.trainer_staff_id = OLD.staff_id
                   AND (a.valid_until IS NULL OR a.valid_until > pg_catalog.clock_timestamp()))
     OR EXISTS (SELECT 1 FROM app.appointments x
                 WHERE x.organization_id = OLD.organization_id AND x.branch_id = OLD.branch_id
                   AND x.provider_profile_id = OLD.id) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'INVALID_REQUEST';
  END IF;
  RETURN NEW;
END
$$;

-- New functions get the same privileges as the rest of the schema (see the RLS migration): not executable by
-- PUBLIC, executable by app_api.
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA app FROM PUBLIC;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA app TO app_api;
