-- Plan 31, Task 2 (D294, D310): the branch's package price list. A sale copies the price into its own immutable row
-- (Task 3), so later list changes never alter history. Prices are integer agorot. The chain admin edits through the API
-- (price_list.edit); the platform operator edits through two owner functions that write their own audit rows.

CREATE TABLE app.package_prices (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  branch_id       uuid NOT NULL,
  kind            text NOT NULL,
  size            smallint NOT NULL,
  level           smallint NOT NULL,
  price_minor     bigint NOT NULL,
  retired_at      timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  version         integer NOT NULL DEFAULT 1,
  CONSTRAINT package_prices_branch_fk FOREIGN KEY (organization_id, branch_id)
    REFERENCES app.branches (organization_id, id),
  CONSTRAINT package_prices_org_id_key UNIQUE (organization_id, id),
  CONSTRAINT package_prices_kind_check CHECK (kind IN ('personal', 'couples')),
  CONSTRAINT package_prices_size_check CHECK (size IN (1, 6, 12, 24, 48)),
  CONSTRAINT package_prices_level_check CHECK (level BETWEEN 1 AND 9),
  CONSTRAINT package_prices_price_check CHECK (price_minor > 0 AND price_minor <= 100000000),
  CONSTRAINT package_prices_version_check CHECK (version >= 1)
);
-- one live entry per combination; a retired one frees the slot
CREATE UNIQUE INDEX package_prices_live_key
  ON app.package_prices (branch_id, kind, size, level) WHERE retired_at IS NULL;
CREATE INDEX package_prices_branch_idx ON app.package_prices (organization_id, branch_id, kind, size, level);

CREATE TRIGGER package_prices_touch_version BEFORE UPDATE ON app.package_prices
  FOR EACH ROW EXECUTE FUNCTION app.touch_version();

-- An entry's identity (branch, kind, size, level) never changes, and a retired entry never returns: a new entry takes
-- its place. Only the price and the retirement move.
CREATE FUNCTION app.guard_package_price() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF NEW.organization_id IS DISTINCT FROM OLD.organization_id
     OR NEW.branch_id IS DISTINCT FROM OLD.branch_id
     OR NEW.kind IS DISTINCT FROM OLD.kind
     OR NEW.size IS DISTINCT FROM OLD.size
     OR NEW.level IS DISTINCT FROM OLD.level
     OR (OLD.retired_at IS NOT NULL AND NEW.retired_at IS DISTINCT FROM OLD.retired_at) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'INVALID_REQUEST';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER package_prices_guard BEFORE UPDATE ON app.package_prices
  FOR EACH ROW EXECUTE FUNCTION app.guard_package_price();
REVOKE ALL ON FUNCTION app.guard_package_price() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.guard_package_price() TO app_api;

-- Row level security ---------------------------------------------------------------------------------------------------

ALTER TABLE app.package_prices ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.package_prices FORCE ROW LEVEL SECURITY;
REVOKE ALL ON app.package_prices FROM PUBLIC;
-- No DELETE. An update moves the price or the retirement only (the guard enforces the rest).
GRANT SELECT, INSERT ON app.package_prices TO app_api;
GRANT UPDATE (price_minor, retired_at) ON app.package_prices TO app_api;

-- Whoever reads the list or sells from it; the branch manager reads only (D310).
CREATE POLICY package_prices_select ON app.package_prices FOR SELECT TO app_api
  USING (
    organization_id = (SELECT app.ctx_org()) AND branch_id = (SELECT app.ctx_branch())
    AND ((SELECT app.actor_can('price_list.read')) OR (SELECT app.actor_can('packages.sell'))));
CREATE POLICY package_prices_insert ON app.package_prices FOR INSERT TO app_api
  WITH CHECK (
    organization_id = (SELECT app.ctx_org()) AND branch_id = (SELECT app.ctx_branch())
    AND (SELECT app.actor_can('price_list.edit')));
CREATE POLICY package_prices_update ON app.package_prices FOR UPDATE TO app_api
  USING (
    organization_id = (SELECT app.ctx_org()) AND branch_id = (SELECT app.ctx_branch())
    AND (SELECT app.actor_can('price_list.edit')))
  WITH CHECK (
    organization_id = (SELECT app.ctx_org()) AND branch_id = (SELECT app.ctx_branch())
    AND (SELECT app.actor_can('price_list.edit')));

-- Defaults (D294) ------------------------------------------------------------------------------------------------------

-- Inserts Landmark TLV's 15 rows when the branch has no price rows at all (retired ones count); returns the number
-- inserted. Owner only: the operator's provisioning, the migration below and the db test fixture call it.
CREATE FUNCTION app.seed_default_prices(p_branch uuid) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_org uuid;
  v_inserted integer;
BEGIN
  SELECT b.organization_id INTO v_org FROM app.branches b WHERE b.id = p_branch;
  IF v_org IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'NOT_FOUND';
  END IF;
  -- serialises two seeds of one branch
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('package_prices:' || p_branch::text, 0));
  IF EXISTS (SELECT 1 FROM app.package_prices p WHERE p.branch_id = p_branch) THEN
    RETURN 0;
  END IF;
  INSERT INTO app.package_prices (organization_id, branch_id, kind, size, level, price_minor)
  SELECT v_org, p_branch, d.kind, d.size, d.level, d.price_minor
    FROM (VALUES
      ('personal',  1::smallint, 1::smallint,   20000::bigint),
      ('personal',  1::smallint, 2::smallint,   25000::bigint),
      ('personal',  6::smallint, 1::smallint,  108000::bigint),
      ('personal', 12::smallint, 2::smallint,  210000::bigint),
      ('personal', 12::smallint, 3::smallint,  222000::bigint),
      ('personal', 24::smallint, 2::smallint,  408000::bigint),
      ('personal', 24::smallint, 3::smallint,  432000::bigint),
      ('personal', 48::smallint, 1::smallint,  744000::bigint),
      ('personal', 48::smallint, 2::smallint,  768000::bigint),
      ('personal', 48::smallint, 3::smallint,  840000::bigint),
      ('couples',   1::smallint, 1::smallint,   30000::bigint),
      ('couples',   6::smallint, 1::smallint,  162000::bigint),
      ('couples',  12::smallint, 1::smallint,  288000::bigint),
      ('couples',  24::smallint, 1::smallint,  552000::bigint),
      ('couples',  48::smallint, 1::smallint, 1032000::bigint)
    ) AS d (kind, size, level, price_minor);
  GET DIAGNOSTICS v_inserted = ROW_COUNT;
  RETURN v_inserted;
END
$$;
REVOKE ALL ON FUNCTION app.seed_default_prices(uuid) FROM PUBLIC;

SELECT app.seed_default_prices(b.id) FROM app.branches b;

-- Operator edits (D310) ------------------------------------------------------------------------------------------------
-- The operator logs in as app_operator and calls these directly (no SET ROLE app_api), so EXECUTE goes to app_operator
-- only; app_api, including a chain admin, never reaches them. The body checks the operator session again:
-- session_user stays app_operator inside a SECURITY DEFINER function, so actor_is_operator() sees the real login.

GRANT USAGE ON SCHEMA app TO app_operator;

CREATE FUNCTION app.operator_set_price(
  p_branch uuid, p_kind text, p_size smallint, p_level smallint, p_price_minor bigint, p_reason text
) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_org uuid;
  v_row app.package_prices%ROWTYPE;
  v_id uuid;
  v_action text;
  v_before jsonb;
  v_after jsonb;
BEGIN
  IF NOT app.actor_is_operator() THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'FORBIDDEN';
  END IF;
  IF p_reason IS NULL OR pg_catalog.btrim(p_reason) = '' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'INVALID_REQUEST';
  END IF;
  SELECT b.organization_id INTO v_org FROM app.branches b WHERE b.id = p_branch;
  IF v_org IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'NOT_FOUND';
  END IF;

  SELECT * INTO v_row FROM app.package_prices p
   WHERE p.branch_id = p_branch AND p.kind = p_kind AND p.size = p_size AND p.level = p_level AND p.retired_at IS NULL
   FOR UPDATE;
  IF FOUND THEN
    v_action := 'price.update';
    v_id := v_row.id;
    v_before := pg_catalog.jsonb_build_object('kind', v_row.kind, 'size', v_row.size, 'level', v_row.level,
                                              'price_minor', v_row.price_minor);
    UPDATE app.package_prices SET price_minor = p_price_minor WHERE id = v_id;
  ELSE
    v_action := 'price.create';
    INSERT INTO app.package_prices (organization_id, branch_id, kind, size, level, price_minor)
    VALUES (v_org, p_branch, p_kind, p_size, p_level, p_price_minor)
    RETURNING id INTO v_id;
  END IF;
  v_after := pg_catalog.jsonb_build_object('kind', p_kind, 'size', p_size, 'level', p_level,
                                           'price_minor', p_price_minor);
  INSERT INTO app.audit_log
    (organization_id, branch_id, subject_kind, subject_id, action, actor_role, actor_operator_id,
     before_redacted, after_redacted, reason)
  VALUES
    (v_org, p_branch, 'price', v_id, v_action, 'operator', app.ctx_operator(), v_before, v_after, p_reason);
  RETURN v_id;
END
$$;

CREATE FUNCTION app.operator_retire_price(p_price_id uuid, p_reason text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_row app.package_prices%ROWTYPE;
BEGIN
  IF NOT app.actor_is_operator() THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'FORBIDDEN';
  END IF;
  IF p_reason IS NULL OR pg_catalog.btrim(p_reason) = '' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'INVALID_REQUEST';
  END IF;
  SELECT * INTO v_row FROM app.package_prices p WHERE p.id = p_price_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'NOT_FOUND';
  END IF;
  IF v_row.retired_at IS NOT NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'INVALID_REQUEST';
  END IF;
  UPDATE app.package_prices SET retired_at = pg_catalog.now() WHERE id = p_price_id;
  INSERT INTO app.audit_log
    (organization_id, branch_id, subject_kind, subject_id, action, actor_role, actor_operator_id,
     before_redacted, after_redacted, reason)
  VALUES
    (v_row.organization_id, v_row.branch_id, 'price', p_price_id, 'price.retire', 'operator', app.ctx_operator(),
     pg_catalog.jsonb_build_object('kind', v_row.kind, 'size', v_row.size, 'level', v_row.level,
                                   'price_minor', v_row.price_minor, 'retired', false),
     pg_catalog.jsonb_build_object('kind', v_row.kind, 'size', v_row.size, 'level', v_row.level,
                                   'price_minor', v_row.price_minor, 'retired', true),
     p_reason);
END
$$;

REVOKE ALL ON FUNCTION app.operator_set_price(uuid, text, smallint, smallint, bigint, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.operator_retire_price(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.operator_set_price(uuid, text, smallint, smallint, bigint, text) TO app_operator;
GRANT EXECUTE ON FUNCTION app.operator_retire_price(uuid, text) TO app_operator;
