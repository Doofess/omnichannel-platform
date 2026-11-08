-- Issue #83: the importer's recheck locks the staff rows and the live grants it reads, and the staging check is validated.
--
-- app.import_recheck is copied whole from 20261105000200_import_operator_access.sql (section 3, its latest
-- definition). Two changes:
--   1. The approver's and the mapped staff's staff_members rows are locked FOR SHARE, in id order, and then those
--      people's live grants in this branch FOR SHARE, in id order, before any grant is read. A removal the staff admin
--      has not committed (apps/api/src/staff/admin.ts: the staff row FOR UPDATE, then revoked_at on the grant, then
--      the staff row update) now parks the apply; after its commit the checks below see the revoke (the apply runs in
--      READ COMMITTED) and raise IMPORT_STALE. Before this, the apply read the committed live grant and went on.
--   2. The approver's grant check moves below those locks.
--
-- Lock order of the recheck: provider profiles (id order), then staff_members rows (id order), then
-- staff_role_grants rows (id order), then package prices (id order). Only the two new steps are added; the profile
-- lock stays first and the price lock last.
--
-- Deadlock check. The apply holds the batch row, every phone advisory lock of the file, and then the locks above; it
-- waits for no other lock between the recheck and its inserts, whose foreign-key locks on staff rows (FOR KEY SHARE)
-- do not conflict with the FOR SHARE it already holds.
--   * The staff admin (lockStaff, revokeGrants, bumpAndRevive, the create path) locks one staff row FOR UPDATE, then
--     updates that person's grants and staff row, and touches no profile, price or other staff row. It can wait on the
--     apply only for the staff row (holding nothing the apply wants) and cannot hold a grant of a person whose staff
--     row the apply already holds. The apply, waiting on that staff row, holds nothing the admin needs: the admin's
--     later audit insert takes only FOR KEY SHARE on the actor's staff row, which FOR SHARE does not block.
--   * Availability edits (app.lock_availability_edit and the notice update) lock provider profiles and period rows and
--     never a staff row or grant; the apply takes profiles first, as it did before, so that order is unchanged.
--   * The phone functions (staff link, desk sign-in and approval, recovery, desk_staff_branch) take every per-phone
--     advisory lock first, then request, account, registry and member rows, then at most one staff row, and never a
--     profile, price or grant lock. The apply took all its phone locks before it asks for a staff row, so a function
--     that holds a staff row holds no phone the apply wants, and the apply waits for it to finish.
--   * Bookings and other writes only take FOR KEY SHARE on staff rows and profiles (foreign keys), which FOR SHARE
--     does not block, and they never lock staff rows or grants in the other direction.
--   * No other function locks staff_members or staff_role_grants (grep of the migrations and of apps/api: the rows
--     above are all of them, and staff_role_grants is updated only by the staff admin).
-- So nobody holds a staff row or grant and waits for a lock the apply holds while the apply waits for it.
--
-- The last statement validates import_rows_state_data_check, which 20261105000100_import_staging.sql added NOT VALID
-- because the shared local database held old synthetic rows. A fresh reset holds none. If a database deploy fails
-- here, old rows violate the check.

CREATE OR REPLACE FUNCTION app.import_recheck(p_batch uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_org uuid;
  v_branch uuid;
  v_approver uuid;
  v_approved_at timestamptz;
  v_mappings jsonb;
  v_snapshot jsonb;
BEGIN
  IF NOT app.actor_is_operator() THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'FORBIDDEN';
  END IF;
  SELECT b.organization_id, b.branch_id, b.approved_by_staff_id, b.approved_at, b.trainer_mappings, b.price_snapshot
    INTO v_org, v_branch, v_approver, v_approved_at, v_mappings, v_snapshot
    FROM app.import_batches b
   WHERE b.id = p_batch AND b.organization_id = app.ctx_org() AND b.branch_id = app.ctx_branch();
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'NOT_FOUND';
  END IF;

  IF v_approver IS NULL OR v_approved_at IS NULL OR v_approved_at <= pg_catalog.now() - interval '7 days' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'IMPORT_STALE';
  END IF;

  -- mapped staff: lock the provider profiles in id order, then check serial, state, grant and profile
  PERFORM 1
     FROM app.provider_profiles pp
    WHERE pp.organization_id = v_org AND pp.branch_id = v_branch
      AND (pp.staff_id, pp.provider_kind) IN (
        SELECT (e.value #>> '{}')::uuid, m.key
          FROM pg_catalog.jsonb_each(v_mappings) AS m (key, value),
               pg_catalog.jsonb_each(m.value) AS e (key, value))
    ORDER BY pp.id
      FOR SHARE OF pp;

  -- the approver's and the mapped staff's rows, then their live grants in this branch (the staff admin's order: the
  -- staff row, then its grants); each set in id order. The checks below read after these locks.
  PERFORM 1
     FROM app.staff_members s
    WHERE s.organization_id = v_org
      AND s.id IN (
        SELECT v_approver
         UNION
        SELECT (e.value #>> '{}')::uuid
          FROM pg_catalog.jsonb_each(v_mappings) AS m (key, value),
               pg_catalog.jsonb_each(m.value) AS e (key, value))
    ORDER BY s.id
      FOR SHARE OF s;
  PERFORM 1
     FROM app.staff_role_grants g
    WHERE g.organization_id = v_org AND g.branch_id = v_branch AND g.revoked_at IS NULL
      AND g.staff_id IN (
        SELECT v_approver
         UNION
        SELECT (e.value #>> '{}')::uuid
          FROM pg_catalog.jsonb_each(v_mappings) AS m (key, value),
               pg_catalog.jsonb_each(m.value) AS e (key, value))
    ORDER BY g.id
      FOR SHARE OF g;

  -- the approver still holds a live import.approve write grant (check_import_approver's test)
  IF NOT EXISTS (
    SELECT 1
      FROM app.staff_role_grants g
     WHERE g.organization_id = v_org AND g.branch_id = v_branch AND g.staff_id = v_approver
       AND EXISTS (SELECT 1 FROM app.role_permissions rp
                    WHERE rp.role = g.role AND rp.permission = 'import.approve')
       AND g.can_write AND g.revoked_at IS NULL) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'IMPORT_STALE';
  END IF;

  IF EXISTS (
    SELECT 1
      FROM (
        SELECT m.key AS kind,
               CASE WHEN e.key ~ '^[0-9]{1,9}$' THEN e.key::integer END AS serial,
               (e.value #>> '{}')::uuid AS staff_id
          FROM pg_catalog.jsonb_each(v_mappings) AS m (key, value),
               pg_catalog.jsonb_each(m.value) AS e (key, value)) mp
     WHERE NOT EXISTS (
       SELECT 1
         FROM app.staff_members s
         JOIN app.staff_role_grants g
           ON g.staff_id = s.id AND g.organization_id = s.organization_id
         JOIN app.provider_profiles pp
           ON pp.staff_id = s.id AND pp.organization_id = s.organization_id
        WHERE s.id = mp.staff_id
          AND s.organization_id = v_org
          AND s.staff_number IS NOT DISTINCT FROM mp.serial
          AND s.state <> 'disabled'
          AND g.branch_id = v_branch AND g.role = mp.kind AND g.revoked_at IS NULL
          AND pp.branch_id = v_branch AND pp.provider_kind = mp.kind AND pp.enabled)) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'IMPORT_STALE';
  END IF;

  -- snapshot prices: lock by id, then each must be live with the snapshot price
  PERFORM 1
     FROM app.package_prices pr
    WHERE pr.organization_id = v_org AND pr.branch_id = v_branch
      AND pr.id IN (
        SELECT (s.value ->> 'id')::uuid FROM pg_catalog.jsonb_array_elements(v_snapshot) AS s (value)
         WHERE s.value ->> 'id' ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
    ORDER BY pr.id
      FOR SHARE OF pr;
  IF EXISTS (
    SELECT 1
      FROM pg_catalog.jsonb_array_elements(v_snapshot) AS s (value)
     WHERE NOT EXISTS (
       SELECT 1
         FROM app.package_prices pr
        WHERE pr.organization_id = v_org AND pr.branch_id = v_branch
          AND s.value ->> 'id' ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
          AND pr.id = (s.value ->> 'id')::uuid
          AND pr.retired_at IS NULL
          AND pg_catalog.jsonb_typeof(s.value -> 'price_minor') = 'number'
          AND pr.price_minor = (s.value ->> 'price_minor')::numeric)) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'IMPORT_STALE';
  END IF;
END
$$;
REVOKE ALL ON FUNCTION app.import_recheck(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.import_recheck(uuid) TO app_api;

ALTER TABLE app.import_rows VALIDATE CONSTRAINT import_rows_state_data_check;
