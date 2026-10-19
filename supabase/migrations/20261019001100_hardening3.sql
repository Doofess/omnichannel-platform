-- Hardening pass 3 (Codex rls/credit review at 081b0a5 and the hardening2 security review).
-- Spec: docs/pilot/DATA_MODEL_AND_API.md sections 2.4 (credit_ledger, credit_overrides), 2.5 (import_batches),
-- 3 (invariants), 4.7 (D140: approval is bound to the validation report) and 6 (error catalogue).
-- Every trigger is SECURITY INVOKER with an empty search_path.

-- 1. A consultant meeting never carries a credit entry -----------------------------------------------
-- The deferred funding check only runs when the appointment row is inserted, so a ledger entry written in
-- a later transaction slipped past it. The entry itself is checked now: consume, return, override_consume and
-- override_return are rejected when their appointment is a consultant_meeting (FUNDING_MISMATCH, the code the
-- appointment funding check raises). The trigger name sorts before credit_ledger_reversal, so a return that
-- names a meeting reports the funding error before the reversal mirror check.

CREATE FUNCTION app.check_ledger_appointment_kind() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM app.appointments a
     WHERE a.organization_id = NEW.organization_id AND a.branch_id = NEW.branch_id
       AND a.id = NEW.appointment_id AND a.kind = 'consultant_meeting') THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'FUNDING_MISMATCH';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER credit_ledger_funding_kind BEFORE INSERT ON app.credit_ledger
  FOR EACH ROW WHEN (NEW.entry_kind IN ('consume', 'return', 'override_consume', 'override_return'))
  EXECUTE FUNCTION app.check_ledger_appointment_kind();

-- 2. override_consume funds the appointment its override was granted for -----------------------------
-- credit_overrides.appointment_id is the workout the manager excused; the debit must be written against
-- that same appointment. (override_return already has to mirror its override_consume, see
-- check_ledger_reversal, so it follows from this.) A missing override is left to the foreign key.

CREATE FUNCTION app.check_override_consume_appointment() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_appointment uuid;
BEGIN
  SELECT o.appointment_id INTO v_appointment FROM app.credit_overrides o
   WHERE o.organization_id = NEW.organization_id AND o.branch_id = NEW.branch_id
     AND o.member_id = NEW.member_id AND o.id = NEW.override_id;
  IF FOUND AND v_appointment IS DISTINCT FROM NEW.appointment_id THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'LEDGER_MISMATCH';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER credit_ledger_override_appointment BEFORE INSERT ON app.credit_ledger
  FOR EACH ROW WHEN (NEW.entry_kind = 'override_consume')
  EXECUTE FUNCTION app.check_override_consume_appointment();

-- 3. An approved import batch is frozen -----------------------------------------------------------------
-- D140: the manager approves the validation digest, so from then on the batch is what was approved.
--   * approval columns are all three or none: approved_digest, approved_by_staff_id, approved_at.
--   * approving (approved_digest NULL -> set) needs all three in the same UPDATE and approved_digest =
--     validated_digest.
--   * while approved_digest is set and the batch is not applied, only two changes are allowed:
--       apply     state validated -> applied with applied_at NULL -> set (plus version, updated_at);
--       un-approve approved_digest, approved_by_staff_id, approved_at and validated_digest all cleared and state
--                 set back to 'uploaded' so that validation runs again.
--     Both are checked by comparing the whole row as jsonb minus the allowed columns, so trainer_mappings,
--     row_count, source_checksum, the counts and any column added later are frozen by default.
--   * source_object_path stays writable (storage pointer for retention; the content is bound by source_checksum).
-- Everything is rejected with IMPORT_APPROVAL_REQUIRED (the approval would no longer match what is applied);
-- an applied batch stays terminal (IMPORT_ALREADY_EXISTS), as in hardening pass 2.

CREATE OR REPLACE FUNCTION app.guard_import_batch() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_allowed text[] := ARRAY['version', 'updated_at', 'source_object_path'];
BEGIN
  IF OLD.state = 'applied' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'IMPORT_ALREADY_EXISTS';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;

  -- approval columns: all three or none
  IF (NEW.approved_digest IS NULL) <> (NEW.approved_by_staff_id IS NULL)
     OR (NEW.approved_digest IS NULL) <> (NEW.approved_at IS NULL) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'IMPORT_APPROVAL_REQUIRED';
  END IF;

  IF OLD.approved_digest IS NULL THEN
    -- approving: the manager approves exactly the digest validation produced
    IF NEW.approved_digest IS NOT NULL AND NEW.approved_digest IS DISTINCT FROM NEW.validated_digest THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'IMPORT_APPROVAL_REQUIRED';
    END IF;
    RETURN NEW;
  END IF;

  -- only columns that may always change (version, updated_at, source_object_path) differ: nothing to freeze
  IF (pg_catalog.to_jsonb(NEW) - v_allowed) IS NOT DISTINCT FROM (pg_catalog.to_jsonb(OLD) - v_allowed) THEN
    RETURN NEW;
  END IF;

  IF NEW.approved_digest IS NULL THEN
    -- un-approving: approval and validation are cleared together and validation has to run again
    IF NEW.validated_digest IS NOT NULL OR NEW.state <> 'uploaded' THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'IMPORT_APPROVAL_REQUIRED';
    END IF;
    v_allowed := v_allowed || ARRAY['state', 'validated_digest', 'approved_digest', 'approved_by_staff_id',
                                    'approved_at'];
  ELSE
    -- the apply transition
    IF NOT (OLD.state = 'validated' AND NEW.state = 'applied'
            AND OLD.applied_at IS NULL AND NEW.applied_at IS NOT NULL) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'IMPORT_APPROVAL_REQUIRED';
    END IF;
    v_allowed := v_allowed || ARRAY['state', 'applied_at'];
  END IF;

  IF (pg_catalog.to_jsonb(NEW) - v_allowed) IS DISTINCT FROM (pg_catalog.to_jsonb(OLD) - v_allowed) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'IMPORT_APPROVAL_REQUIRED';
  END IF;
  RETURN NEW;
END
$$;

-- New functions get the same privileges as the rest of the schema (see the RLS migration): not executable by
-- PUBLIC, executable by app_api.
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA app FROM PUBLIC;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA app TO app_api;
