-- Member importer follow-up (#83): the import UPDATE arm of app.member_records may change couple_id and nothing else
-- (spec 2026-11-05-member-importer-design.md section 4: "an UPDATE arm for couple_id").
--
-- member_records_import_update (20261105000200) is a row policy, and a policy cannot limit columns. App_api also serves
-- staff writes to the same table, so a column grant cannot either. A BEFORE UPDATE trigger on the operator's session can.
--
-- It judges current_user = 'app_api' AND session_user = 'app_operator', the pair the operator's connection has (the same
-- test guard_member_admin_update uses for "not the operator"). The operator reaches a member row only through the import
-- arms, which need an approved batch, so this is the import_applying() case without a definer lookup per row. Staff
-- sessions (any other login) and the owner (operator SQL, migrations, seeding) are not checked.
--
-- The comparison is on the whole row as jsonb, minus couple_id and the columns touch_version maintains, so a column
-- added later is protected without editing this function. Every other change raises FORBIDDEN, as the other guards do.

CREATE OR REPLACE FUNCTION app.guard_import_member_update() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF current_user = 'app_api' AND session_user = 'app_operator' THEN
    IF (pg_catalog.to_jsonb(NEW) - ARRAY['couple_id', 'version', 'updated_at'])
       IS DISTINCT FROM (pg_catalog.to_jsonb(OLD) - ARRAY['couple_id', 'version', 'updated_at']) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'FORBIDDEN';
    END IF;
  END IF;
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION app.guard_import_member_update() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.guard_import_member_update() TO app_api;

-- Fires in name order: after member_records_admin_guard, before member_records_touch_version.
DROP TRIGGER IF EXISTS member_records_import_column_guard ON app.member_records;
CREATE TRIGGER member_records_import_column_guard BEFORE UPDATE ON app.member_records
  FOR EACH ROW EXECUTE FUNCTION app.guard_import_member_update();
