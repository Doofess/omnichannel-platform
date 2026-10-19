-- Plan 2 task 10 (Q19): a manager approves the import validation report through the API.
-- Spec: docs/pilot/DATA_MODEL_AND_API.md sections 2.5 (import_batches), 4.7 (D140 approval bound to a digest).
--   * the staff member recorded as approver holds a live manager write grant in the batch's branch;
--   * a manager acting through the API approves only as themselves and changes only the approval columns;
--   * approving or withdrawing an approval leaves an audit_log row (actor, session, digest);
--   * a batch names who made it: an operator batch an operator id, a staff batch a staff id.
-- The D140 freeze (app.guard_import_batch) is not touched. This trigger is named so that it fires after it.

-- 1. Who made the batch ---------------------------------------------------------------------------------
-- Checked at migration time: the table holds no batch that violates either rule (empty after a reset).
ALTER TABLE app.import_batches
  ADD CONSTRAINT import_batches_operator_actor_check
    CHECK (actor_role <> 'operator' OR actor_operator_id IS NOT NULL),
  ADD CONSTRAINT import_batches_staff_actor_check
    CHECK (actor_role NOT IN ('trainer', 'consultant', 'receptionist', 'manager') OR actor_staff_id IS NOT NULL);

-- 2. The approver ---------------------------------------------------------------------------------------
-- Mirrors app.check_override_manager (live, write-capable manager grant in the branch, D101). SECURITY DEFINER so
-- the grant lookup does not depend on the caller's RLS view; the actor is re-checked here, not trusted.
CREATE FUNCTION app.check_import_approver() RETURNS trigger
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
-- Sorts after import_batches_guard (the freeze answers first) and before import_batches_touch_version.
CREATE TRIGGER import_batches_guard_approver BEFORE INSERT OR UPDATE ON app.import_batches
  FOR EACH ROW EXECUTE FUNCTION app.check_import_approver();

-- 3. The audit trail ------------------------------------------------------------------------------------
CREATE FUNCTION app.record_import_approval() RETURNS trigger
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
    (organization_id, branch_id, subject_kind, subject_id, action, actor_staff_id, actor_role,
     actor_session_id, actor_operator_id, before_redacted, after_redacted)
  VALUES
    (NEW.organization_id, NEW.branch_id, 'import_batch', NEW.id, v_action, v_staff, v_actor_role,
     app.ctx_session(), app.ctx_operator(), v_before, v_after);
  RETURN NULL;
END
$$;
CREATE TRIGGER import_batches_record_approval AFTER UPDATE ON app.import_batches
  FOR EACH ROW WHEN (OLD.approved_at IS DISTINCT FROM NEW.approved_at)
  EXECUTE FUNCTION app.record_import_approval();

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA app FROM PUBLIC;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA app TO app_api;
