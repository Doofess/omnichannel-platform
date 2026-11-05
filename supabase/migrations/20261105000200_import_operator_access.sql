-- Member importer, migration B: the operator's access to the apply (import_applying and the <table>_import_insert
-- arms), the definer reads the operator cannot make through RLS, and the stale-approval recheck
-- (spec 2026-11-05-member-importer-design.md sections 4 and 5).
--
-- Every boolean helper answers false, never NULL, for a missing setting, batch or key: a NULL in a policy arm or a
-- CHECK is not a refusal in every position (Task 1's first import_mappings_ok returned NULL and its CHECK passed).

-- 1. The batch the importer names -----------------------------------------------------------------------------

CREATE FUNCTION app.ctx_import_batch() RETURNS uuid
LANGUAGE sql STABLE
SET search_path = ''
AS $$ SELECT nullif(pg_catalog.current_setting('app.import_batch_id', true), '')::uuid $$;
REVOKE ALL ON FUNCTION app.ctx_import_batch() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.ctx_import_batch() TO app_api;

-- True only for the import operator, with a validated batch in the context branch whose approval is bound to the
-- validated digest.
CREATE FUNCTION app.import_applying() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE(
    app.actor_is_operator()
    AND EXISTS (
      SELECT 1
        FROM app.import_batches b
       WHERE b.id = app.ctx_import_batch()
         AND b.organization_id = app.ctx_org()
         AND b.branch_id = app.ctx_branch()
         AND b.state = 'validated'
         AND b.approved_digest IS NOT NULL
         AND b.approved_digest = b.validated_digest),
    false)
$$;
REVOKE ALL ON FUNCTION app.import_applying() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.import_applying() TO app_api;

CREATE FUNCTION app.import_row_in_batch(p_row uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE(
    app.import_applying()
    AND EXISTS (
      SELECT 1
        FROM app.import_rows r
       WHERE r.id = p_row
         AND r.batch_id = app.ctx_import_batch()
         AND r.organization_id = app.ctx_org()
         AND r.branch_id = app.ctx_branch()),
    false)
$$;
REVOKE ALL ON FUNCTION app.import_row_in_batch(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.import_row_in_batch(uuid) TO app_api;

CREATE FUNCTION app.import_package_in_batch(p_package uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE(
    app.import_applying()
    AND EXISTS (
      SELECT 1
        FROM app.workout_packages p
        JOIN app.import_rows r ON r.id = p.import_row_id
       WHERE p.id = p_package
         AND p.source = 'import'
         AND r.batch_id = app.ctx_import_batch()
         AND r.organization_id = app.ctx_org()
         AND r.branch_id = app.ctx_branch()),
    false)
$$;
REVOKE ALL ON FUNCTION app.import_package_in_batch(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.import_package_in_batch(uuid) TO app_api;

-- 2. Operator-only reads (RLS hides branches, staff, provider profiles and prices from the operator) ------------

CREATE FUNCTION app.import_branch(p_branch uuid) RETURNS TABLE (organization_id uuid, timezone text)
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
#variable_conflict use_column
BEGIN
  IF NOT app.actor_is_operator() THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'FORBIDDEN';
  END IF;
  RETURN QUERY
    SELECT br.organization_id, br.timezone FROM app.branches br WHERE br.id = p_branch;
END
$$;
REVOKE ALL ON FUNCTION app.import_branch(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.import_branch(uuid) TO app_api;

CREATE FUNCTION app.import_staff_directory()
RETURNS TABLE (staff_number integer, staff_id uuid, display_name text, provider_kind text)
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
#variable_conflict use_column
BEGIN
  IF NOT app.actor_is_operator() THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'FORBIDDEN';
  END IF;
  RETURN QUERY
    SELECT s.staff_number, s.id, s.display_name, pp.provider_kind
      FROM app.provider_profiles pp
      JOIN app.staff_members s ON s.id = pp.staff_id AND s.organization_id = pp.organization_id
     WHERE pp.organization_id = app.ctx_org()
       AND pp.branch_id = app.ctx_branch()
       AND pp.enabled
       AND s.state <> 'disabled'
       AND EXISTS (
         SELECT 1
           FROM app.staff_role_grants g
          WHERE g.organization_id = pp.organization_id
            AND g.branch_id = pp.branch_id
            AND g.staff_id = pp.staff_id
            AND g.role = pp.provider_kind
            AND g.revoked_at IS NULL)
     ORDER BY s.staff_number, pp.provider_kind;
END
$$;
REVOKE ALL ON FUNCTION app.import_staff_directory() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.import_staff_directory() TO app_api;

CREATE FUNCTION app.import_price_list()
RETURNS TABLE (id uuid, kind text, size smallint, level smallint, price_minor bigint)
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
#variable_conflict use_column
BEGIN
  IF NOT app.actor_is_operator() THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'FORBIDDEN';
  END IF;
  RETURN QUERY
    SELECT pr.id, pr.kind, pr.size, pr.level, pr.price_minor
      FROM app.package_prices pr
     WHERE pr.organization_id = app.ctx_org()
       AND pr.branch_id = app.ctx_branch()
       AND pr.retired_at IS NULL
     ORDER BY pr.kind, pr.size, pr.level;
END
$$;
REVOKE ALL ON FUNCTION app.import_price_list() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.import_price_list() TO app_api;

-- Row numbers, field names and a code only: no names, phones or client numbers come back. The arrays align by index.
CREATE FUNCTION app.import_collisions(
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
        SELECT t.rn AS row_number, 'external_member_key'::text AS field, 'collision'::text AS code
          FROM pg_catalog.unnest(p_row_numbers, p_client_ids) AS t (rn, client_id)
         WHERE t.client_id IS NOT NULL
           AND (EXISTS (SELECT 1 FROM app.customer_numbers cn
                         WHERE cn.organization_id = app.ctx_org() AND cn.client_number = t.client_id)
                OR EXISTS (SELECT 1 FROM app.import_source_links l
                            WHERE l.organization_id = app.ctx_org() AND l.branch_id = app.ctx_branch()
                              AND l.source_system = v_source AND l.external_member_key = t.client_id))
        UNION
        SELECT t.rn, 'phone_e164'::text, 'collision'::text
          FROM pg_catalog.unnest(p_row_numbers, p_phones) AS t (rn, phone)
         WHERE t.phone IS NOT NULL
           AND (EXISTS (SELECT 1 FROM app.member_records m
                         WHERE m.organization_id = app.ctx_org() AND m.branch_id = app.ctx_branch()
                           AND m.phone_e164 = t.phone)
                OR EXISTS (SELECT 1 FROM app.phone_registry pr
                            WHERE pr.organization_id = app.ctx_org() AND pr.branch_id = app.ctx_branch()
                              AND pr.phone_e164 = t.phone))
      ) AS hits
     ORDER BY hits.row_number, hits.field;
END
$$;
REVOKE ALL ON FUNCTION app.import_collisions(uuid, integer[], text[], text[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.import_collisions(uuid, integer[], text[], text[]) TO app_api;

-- 3. The stale-approval recheck -------------------------------------------------------------------------------
-- A batch that is not approved is stale too: a NULL approved_at must not slip through the age test.

CREATE FUNCTION app.import_recheck(p_batch uuid) RETURNS void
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

-- 4. Policies: one PERMISSIVE <table>_import_insert arm each, gated on an approved batch plus provenance ------
-- The uncorrelated (SELECT app.import_applying()) comes first, so a staff read evaluates it once per statement and
-- the row-correlated definer calls only run for the operator inside an approved batch.

CREATE POLICY customers_import_insert ON app.customers FOR INSERT TO app_api
  WITH CHECK ((SELECT app.import_applying())
              AND organization_id = (SELECT app.ctx_org())
              AND form_of_address IS NULL);

CREATE POLICY customer_numbers_import_insert ON app.customer_numbers FOR INSERT TO app_api
  WITH CHECK ((SELECT app.import_applying())
              AND organization_id = (SELECT app.ctx_org()));

CREATE POLICY member_records_import_insert ON app.member_records FOR INSERT TO app_api
  WITH CHECK ((SELECT app.import_applying())
              AND organization_id = (SELECT app.ctx_org())
              AND branch_id = (SELECT app.ctx_branch())
              AND (SELECT app.import_row_in_batch(import_row_id)));

-- The import's couple_id UPDATE reads the row first, so it needs a SELECT arm as well.
CREATE POLICY member_records_import_select ON app.member_records FOR SELECT TO app_api
  USING ((SELECT app.import_applying())
         AND organization_id = (SELECT app.ctx_org())
         AND branch_id = (SELECT app.ctx_branch())
         AND (SELECT app.import_row_in_batch(import_row_id)));

CREATE POLICY member_records_import_update ON app.member_records FOR UPDATE TO app_api
  USING ((SELECT app.import_applying())
         AND organization_id = (SELECT app.ctx_org())
         AND branch_id = (SELECT app.ctx_branch())
         AND (SELECT app.import_row_in_batch(import_row_id)))
  WITH CHECK ((SELECT app.import_applying())
              AND organization_id = (SELECT app.ctx_org())
              AND branch_id = (SELECT app.ctx_branch())
              AND (SELECT app.import_row_in_batch(import_row_id)));

CREATE POLICY phone_registry_import_insert ON app.phone_registry FOR INSERT TO app_api
  WITH CHECK ((SELECT app.import_applying())
              AND organization_id = (SELECT app.ctx_org())
              AND branch_id = (SELECT app.ctx_branch())
              AND registered_by_staff_id IS NULL
              AND (SELECT app.import_row_in_batch(import_row_id)));

CREATE POLICY admission_events_import_insert ON app.admission_events FOR INSERT TO app_api
  WITH CHECK ((SELECT app.import_applying())
              AND organization_id = (SELECT app.ctx_org())
              AND branch_id = (SELECT app.ctx_branch())
              AND event_kind = 'register'
              AND actor_role = 'operator'
              AND actor_operator_id = (SELECT app.ctx_operator())
              AND actor_user_id IS NULL
              AND actor_staff_id IS NULL);

CREATE POLICY trainer_assignments_import_insert ON app.trainer_assignments FOR INSERT TO app_api
  WITH CHECK ((SELECT app.import_applying())
              AND organization_id = (SELECT app.ctx_org())
              AND branch_id = (SELECT app.ctx_branch())
              AND reason = 'import'
              AND actor_role = 'operator'
              AND actor_operator_id = (SELECT app.ctx_operator()));

CREATE POLICY consultant_assignments_import_insert ON app.consultant_assignments FOR INSERT TO app_api
  WITH CHECK ((SELECT app.import_applying())
              AND organization_id = (SELECT app.ctx_org())
              AND branch_id = (SELECT app.ctx_branch())
              AND reason = 'import'
              AND actor_role = 'operator'
              AND actor_operator_id = (SELECT app.ctx_operator()));

CREATE POLICY couples_import_insert ON app.couples FOR INSERT TO app_api
  WITH CHECK ((SELECT app.import_applying())
              AND organization_id = (SELECT app.ctx_org())
              AND branch_id = (SELECT app.ctx_branch())
              AND import_batch_id = (SELECT app.ctx_import_batch())
              AND linked_by_staff_id IS NULL);

CREATE POLICY workout_packages_import_insert ON app.workout_packages FOR INSERT TO app_api
  WITH CHECK ((SELECT app.import_applying())
              AND organization_id = (SELECT app.ctx_org())
              AND branch_id = (SELECT app.ctx_branch())
              AND source = 'import'
              AND (SELECT app.import_row_in_batch(import_row_id)));

CREATE POLICY credit_ledger_import_insert ON app.credit_ledger FOR INSERT TO app_api
  WITH CHECK ((SELECT app.import_applying())
              AND organization_id = (SELECT app.ctx_org())
              AND branch_id = (SELECT app.ctx_branch())
              AND entry_kind IN ('opening', 'import_used')
              AND actor_role = 'operator'
              AND actor_operator_id = (SELECT app.ctx_operator())
              AND (SELECT app.import_package_in_batch(package_id)));

CREATE POLICY api_operations_import_insert ON app.api_operations FOR INSERT TO app_api
  WITH CHECK ((SELECT app.import_applying())
              AND organization_id = (SELECT app.ctx_org())
              AND branch_id = (SELECT app.ctx_branch())
              AND operation_kind = 'import.apply'
              AND idempotency_key = (SELECT app.ctx_import_batch())::text
              AND account_id IS NULL
              AND request_principal_id = (SELECT app.ctx_operator()));

-- The import arm of package_sales_insert was open to any operator call, with no batch. The sale and free_workout arms
-- are copied verbatim from the policy as it stood (pg_policies, 2026-11-05).
ALTER POLICY package_sales_insert ON app.package_sales
  WITH CHECK (
    organization_id = (SELECT app.ctx_org())
    AND branch_id = (SELECT app.ctx_branch())
    AND (
      (source = 'sale'
       AND (SELECT app.actor_can('packages.sell'))
       AND sold_by_staff_id = (SELECT app.actor_staff_id()))
      OR (source = 'free_workout'
          AND (SELECT app.actor_can('credits.grant_free_workout'))
          AND sold_by_staff_id = (SELECT app.actor_staff_id()))
      OR (source = 'import'
          AND (SELECT app.import_applying())
          AND (SELECT app.import_row_in_batch(import_row_id)))));
