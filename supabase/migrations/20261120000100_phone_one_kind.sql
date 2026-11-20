-- D473: a phone number is a client's or a staff member's of an organization, never both.
--
-- A client phone is app.member_records.phone_e164 (unique per branch), a staff phone is app.staff_members.phone_e164
-- (unique per organization). Nothing tied the two together, so one person could hold both and the recovery of D389
-- moved both records. From here the database refuses it:
--   * the scope is the organization, every branch (ruling 12); two organizations never see each other's rows;
--   * only live records hold a number against the other kind (ruling 13): a member record whose admission_state is
--     'revoked' and a staff row whose state is 'disabled' do not block. Re-enabling one is checked like a new row, so the
--     triggers also fire on admission_state and state;
--   * a NULL staff phone never collides;
--   * the guard is not judged on current_user (unlike guard_staff_phone), so it binds the owner, the seeds and the
--     import as well as app_api.
-- D473 makes D389's "other record" case impossible within an organization: app.account_recover keeps its both-records
-- code, which can no longer be reached. Removing it is a later clean-up.

-- 1. The data check (ruling 14): dirty data is never fixed silently. The message carries a count and no phone.
-- It counts what the guard would refuse: pairs of live records. A revoked member record or a disabled staff row beside
-- the other kind is allowed from here on (ruling 13), so it does not stop the migration either.
DO $$
DECLARE
  v_pairs bigint;
BEGIN
  SELECT pg_catalog.count(*) INTO v_pairs
    FROM app.member_records m
    JOIN app.staff_members s ON s.organization_id = m.organization_id AND s.phone_e164 = m.phone_e164
   WHERE m.admission_state <> 'revoked' AND s.state <> 'disabled';
  IF v_pairs > 0 THEN
    RAISE EXCEPTION 'PHONE_KIND_CONFLICT_IN_DATA: % pairs', v_pairs;
  END IF;
END
$$;

-- 2. The guard. The per-phone advisory lock is taken as every phone path takes it (re-entrant, so a path that already
-- holds it is unaffected); the check is a separate statement after the lock, so under READ COMMITTED it sees a competing
-- transaction's commit.
CREATE FUNCTION app.guard_phone_one_kind() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_live boolean;
  v_was_live boolean := false;
BEGIN
  IF TG_TABLE_NAME = 'member_records' THEN
    v_live := NEW.admission_state <> 'revoked';
    IF TG_OP = 'UPDATE' THEN
      v_was_live := OLD.admission_state <> 'revoked';
    END IF;
  ELSE
    v_live := NEW.state <> 'disabled';
    IF TG_OP = 'UPDATE' THEN
      v_was_live := OLD.state <> 'disabled';
    END IF;
  END IF;
  -- A revoked or disabled record holds no number against the other kind.
  IF NOT v_live THEN
    RETURN NEW;
  END IF;
  -- An update that neither changes the phone nor brings the record back to life has nothing to check.
  IF TG_OP = 'UPDATE' AND v_was_live AND NEW.phone_e164 IS NOT DISTINCT FROM OLD.phone_e164 THEN
    RETURN NEW;
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('phone:' || NEW.phone_e164, 0));

  IF TG_TABLE_NAME = 'member_records' THEN
    IF EXISTS (SELECT 1 FROM app.staff_members s
                WHERE s.organization_id = NEW.organization_id
                  AND s.phone_e164 = NEW.phone_e164
                  AND s.state <> 'disabled') THEN
      RAISE EXCEPTION 'PHONE_IS_STAFF';
    END IF;
  ELSE
    IF EXISTS (SELECT 1 FROM app.member_records m
                WHERE m.organization_id = NEW.organization_id
                  AND m.phone_e164 = NEW.phone_e164
                  AND m.admission_state <> 'revoked') THEN
      RAISE EXCEPTION 'PHONE_IS_CLIENT';
    END IF;
  END IF;
  RETURN NEW;
END
$$;

COMMENT ON FUNCTION app.guard_phone_one_kind() IS
  'D473: one phone is a client''s or a staff member''s of an organization, never both. Makes D389''s other-record case impossible within an organization.';

-- 3. The triggers. They sort after the existing guards of each table (staff_members_ceiling_guard,
-- staff_members_phone_guard, staff_members_phone_held_guard; member_records_admin_guard,
-- member_records_import_column_guard), so a write those refuse is still refused with FORBIDDEN or
-- PHONE_CHANGE_NEEDS_RECOVERY first.
CREATE TRIGGER member_records_phone_one_kind
  BEFORE INSERT OR UPDATE OF phone_e164, admission_state ON app.member_records
  FOR EACH ROW WHEN (NEW.phone_e164 IS NOT NULL)
  EXECUTE FUNCTION app.guard_phone_one_kind();
CREATE TRIGGER staff_members_phone_one_kind
  BEFORE INSERT OR UPDATE OF phone_e164, state ON app.staff_members
  FOR EACH ROW WHEN (NEW.phone_e164 IS NOT NULL)
  EXECUTE FUNCTION app.guard_phone_one_kind();

-- 4. Grants, as every guard function of the schema has them (guard_held_phone, guard_staff_member_ceiling): none for
-- PUBLIC, EXECUTE for app_api. rls.test.ts requires it of every function in the app schema; a trigger fires without it.
REVOKE ALL ON FUNCTION app.guard_phone_one_kind() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.guard_phone_one_kind() TO app_api;

-- 5. The importer's collision read (the body of 20261105000210) gains a staff_phone arm: an import row whose phone a
-- live staff row of the organization holds is refused at validation, as the guard would refuse it at apply. Same
-- signature and grants. The tie-break on code only makes the order of one row's two phone hits fixed.
CREATE OR REPLACE FUNCTION app.import_collisions(
  p_batch uuid, p_row_numbers integer[], p_client_ids text[], p_phones text[])
RETURNS TABLE (row_number integer, field text, code text)
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
#variable_conflict use_column
DECLARE
  v_source text;
BEGIN
  IF NOT app.actor_is_operator() THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'FORBIDDEN';
  END IF;
  SELECT b.source_system INTO v_source
    FROM app.import_batches b
   WHERE b.id = p_batch AND b.organization_id = app.ctx_org() AND b.branch_id = app.ctx_branch();
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'NOT_FOUND';
  END IF;
  RETURN QUERY
    SELECT hits.row_number, hits.field, hits.code
      FROM (
        SELECT p_row_numbers[g.i] AS row_number, 'external_member_key'::text AS field, 'collision'::text AS code
          FROM pg_catalog.generate_subscripts(p_row_numbers, 1) AS g (i)
         WHERE p_client_ids[g.i] IS NOT NULL
           AND (EXISTS (SELECT 1 FROM app.customer_numbers cn
                         WHERE cn.organization_id = app.ctx_org() AND cn.client_number = p_client_ids[g.i])
                OR EXISTS (SELECT 1 FROM app.import_source_links l
                            WHERE l.organization_id = app.ctx_org() AND l.branch_id = app.ctx_branch()
                              AND l.source_system = v_source AND l.external_member_key = p_client_ids[g.i]))
        UNION
        SELECT p_row_numbers[g.i], 'phone_e164'::text, 'collision'::text
          FROM pg_catalog.generate_subscripts(p_row_numbers, 1) AS g (i)
         WHERE p_phones[g.i] IS NOT NULL
           AND (EXISTS (SELECT 1 FROM app.member_records m
                         WHERE m.organization_id = app.ctx_org() AND m.branch_id = app.ctx_branch()
                           AND m.phone_e164 = p_phones[g.i])
                OR EXISTS (SELECT 1 FROM app.phone_registry pr
                            WHERE pr.organization_id = app.ctx_org() AND pr.branch_id = app.ctx_branch()
                              AND pr.phone_e164 = p_phones[g.i]))
        UNION
        SELECT p_row_numbers[g.i], 'phone_e164'::text, 'staff_phone'::text
          FROM pg_catalog.generate_subscripts(p_row_numbers, 1) AS g (i)
         WHERE p_phones[g.i] IS NOT NULL
           AND EXISTS (SELECT 1 FROM app.staff_members s
                        WHERE s.organization_id = app.ctx_org()
                          AND s.phone_e164 = p_phones[g.i]
                          AND s.state <> 'disabled')
      ) AS hits
     ORDER BY hits.row_number, hits.field, hits.code;
END
$$;
