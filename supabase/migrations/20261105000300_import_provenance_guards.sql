-- Member importer, provenance guards (20261105000210 is applied on the shared local database). Import provenance
-- is the operator's alone; a staff session must not be able to claim or re-point it.
-- 1. workout_packages_insert let a staff member with packages.sell insert a source = 'import' package that names any
--    import row of the branch. check_import_used_source and import_package_in_batch trust that source, so only the
--    operator's workout_packages_import_insert arm may create one. The staff arm now refuses the import source and
--    any import_row_id. Same fix for phone_registry in 20261105000210.
-- 2. member_records_insert let a staff member insert a member record that names an import row, which the operator's
--    member_records_import_select and _update arms would then treat as an imported member. The staff arm now
--    refuses an import_row_id.
-- 3. guard_couple_update froze the pair, the branch and the linker, but not import_batch_id: a members.couples
--    session could re-point an imported couple at another batch of the branch. The batch is now frozen for every
--    session except the operator's, like the other provenance columns.
-- Each ALTER POLICY restates the live expression (pg_policies) with only the new conditions appended; the operator's
-- import arms are separate policies and are untouched.

ALTER POLICY workout_packages_insert ON app.workout_packages
  WITH CHECK (
    organization_id = app.ctx_org()
    AND branch_id = app.ctx_branch()
    AND (SELECT app.actor_is_staff(true))
    AND ((SELECT app.actor_can('packages.sell'))
         OR ((SELECT app.actor_can('packages.sell_counselling')) AND kind = 'counselling'))
    AND source <> 'import'
    AND import_row_id IS NULL);

ALTER POLICY member_records_insert ON app.member_records
  WITH CHECK (
    organization_id = app.ctx_org()
    AND branch_id = app.ctx_branch()
    AND (SELECT app.actor_is_staff(true))
    AND (NOT active OR app.ctx_role() = 'operator')
    AND import_row_id IS NULL);

CREATE OR REPLACE FUNCTION app.guard_couple_update() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF current_user = 'app_api' AND session_user <> 'app_operator'
     AND (NEW.organization_id IS DISTINCT FROM OLD.organization_id
          OR NEW.branch_id IS DISTINCT FROM OLD.branch_id
          OR NEW.member_a IS DISTINCT FROM OLD.member_a
          OR NEW.member_b IS DISTINCT FROM OLD.member_b
          OR NEW.linked_at IS DISTINCT FROM OLD.linked_at
          OR NEW.linked_by_staff_id IS DISTINCT FROM OLD.linked_by_staff_id
          OR NEW.import_batch_id IS DISTINCT FROM OLD.import_batch_id) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'FORBIDDEN';
  END IF;
  RETURN NEW;
END
$$;
