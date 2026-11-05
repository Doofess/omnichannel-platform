-- Member importer, migration B fix-forward (20261105000200 is applied on the shared local database):
-- 1. app.import_collisions called the multi-argument pg_catalog.unnest, which Postgres only accepts unqualified, so
--    every call failed with "function pg_catalog.unnest(integer[], text[]) does not exist". It indexes the arrays by
--    generate_subscripts instead. Same signature, result and grants.
-- 2. phone_registry_insert let any write-capable staff member insert a registry row that names an import row, with
--    no staff source. The phone_registry_one_source CHECK needs exactly one of registered_by_staff_id and
--    import_row_id, so a staff-made row never has an import_row_id; the policy now says so. Only the operator's
--    phone_registry_import_insert arm may insert an import-sourced row.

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
      ) AS hits
     ORDER BY hits.row_number, hits.field;
END
$$;

ALTER POLICY phone_registry_insert ON app.phone_registry
  WITH CHECK (
    organization_id = app.ctx_org()
    AND branch_id = app.ctx_branch()
    AND (SELECT app.actor_is_staff(true))
    AND import_row_id IS NULL);
