-- Plan 31, Task 3 (D294, D295): an immutable record of every package sold, imported or given free. A sale copies the
-- price (integer agorot) and the level, so later price-list changes never alter history. Each sale links to the
-- workout package rows it credits through workout_packages.sale_id.

-- A sale names the price list entry it sold: the FK below carries the entry's identity (kind, size, level), which the
-- price guard keeps immutable. The price itself is edited in place, so it stays out of the key and a trigger compares it.
ALTER TABLE app.package_prices ADD CONSTRAINT package_prices_sale_key
  UNIQUE (organization_id, branch_id, id, kind, size, level);

CREATE TABLE app.package_sales (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id  uuid NOT NULL,
  branch_id        uuid NOT NULL,
  source           text NOT NULL,
  kind             text NOT NULL,
  size             smallint NOT NULL,
  level            smallint,
  price_minor      bigint NOT NULL,
  price_id         uuid,
  sold_on          date NOT NULL,
  member_id        uuid NOT NULL,
  couple_id        uuid,
  sold_by_staff_id uuid,
  reason           text,
  import_row_id    uuid,
  created_at       timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT package_sales_branch_fk FOREIGN KEY (organization_id, branch_id)
    REFERENCES app.branches (organization_id, id),
  CONSTRAINT package_sales_member_fk FOREIGN KEY (organization_id, branch_id, member_id)
    REFERENCES app.member_records (organization_id, branch_id, id),
  -- a couple unlink is a soft update (unlinked_at), so the row stays and this reference stays valid
  CONSTRAINT package_sales_couple_fk FOREIGN KEY (organization_id, branch_id, couple_id)
    REFERENCES app.couples (organization_id, branch_id, id),
  CONSTRAINT package_sales_sold_by_fk FOREIGN KEY (organization_id, sold_by_staff_id)
    REFERENCES app.staff_members (organization_id, id),
  CONSTRAINT package_sales_price_fk FOREIGN KEY (organization_id, branch_id, price_id, kind, size, level)
    REFERENCES app.package_prices (organization_id, branch_id, id, kind, size, level),
  CONSTRAINT package_sales_import_row_fk FOREIGN KEY (organization_id, branch_id, import_row_id)
    REFERENCES app.import_rows (organization_id, branch_id, id),
  CONSTRAINT package_sales_org_id_key UNIQUE (organization_id, id),
  CONSTRAINT package_sales_org_branch_id_key UNIQUE (organization_id, branch_id, id),
  CONSTRAINT package_sales_source_check CHECK (source IN ('sale', 'import', 'free_workout')),
  CONSTRAINT package_sales_kind_check CHECK (kind IN ('personal', 'couples')),
  CONSTRAINT package_sales_size_check CHECK (size IN (1, 6, 12, 24, 48)),
  CONSTRAINT package_sales_level_check CHECK (level IS NULL OR level BETWEEN 1 AND 9),
  CONSTRAINT package_sales_price_check CHECK (price_minor >= 0 AND price_minor <= 100000000),
  CONSTRAINT package_sales_sale_check CHECK (
    source <> 'sale'
    OR (price_id IS NOT NULL AND level IS NOT NULL AND sold_by_staff_id IS NOT NULL AND price_minor > 0)),
  CONSTRAINT package_sales_free_workout_check CHECK (
    source <> 'free_workout'
    OR (size = 1 AND level IS NULL AND price_minor = 0 AND price_id IS NULL
        AND reason IS NOT NULL AND pg_catalog.btrim(reason) <> '' AND sold_by_staff_id IS NOT NULL)),
  CONSTRAINT package_sales_import_check CHECK (
    source <> 'import'
    OR (import_row_id IS NOT NULL AND price_id IS NULL AND level IS NOT NULL)),
  CONSTRAINT package_sales_couple_check CHECK ((kind = 'couples') = (couple_id IS NOT NULL))
);
CREATE INDEX package_sales_member_idx ON app.package_sales (organization_id, branch_id, member_id, sold_on, id);
CREATE INDEX package_sales_branch_sold_idx ON app.package_sales (organization_id, branch_id, sold_on, id);
CREATE INDEX package_sales_sold_by_idx ON app.package_sales (organization_id, sold_by_staff_id);
CREATE INDEX package_sales_price_idx ON app.package_sales (organization_id, price_id);
CREATE INDEX package_sales_couple_idx ON app.package_sales (organization_id, branch_id, couple_id);
CREATE INDEX package_sales_import_row_idx ON app.package_sales (organization_id, branch_id, import_row_id);

CREATE TRIGGER package_sales_immutable BEFORE UPDATE OR DELETE ON app.package_sales
  FOR EACH ROW EXECUTE FUNCTION app.deny_change();

-- A sale is a list-price sale (D294): the entry must still be live and the copied price must equal the list price now.
-- Looked up by the full identity, so a price of another branch, kind, size or level falls through to the foreign key
-- (23503). SECURITY DEFINER because the seller's own policy on package_prices may hide the row.
CREATE FUNCTION app.check_sale_price() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_price app.package_prices%ROWTYPE;
BEGIN
  -- This definer trigger runs before RLS WITH CHECK. An API caller who may not sell in this branch learns nothing
  -- here (no PRICE_RETIRED/PRICE_MISMATCH oracle); the insert policy refuses the row afterwards.
  IF app.ctx_org() IS NOT NULL
     AND NOT COALESCE(NEW.organization_id = app.ctx_org() AND NEW.branch_id = app.ctx_branch()
                      AND app.actor_can('packages.sell'), false) THEN
    RETURN NEW;
  END IF;
  -- FOR SHARE: a concurrent retire or price edit waits for this sale (or this sale re-reads the committed edit).
  SELECT * INTO v_price
    FROM app.package_prices p
   WHERE p.organization_id = NEW.organization_id AND p.branch_id = NEW.branch_id AND p.id = NEW.price_id
     AND p.kind = NEW.kind AND p.size = NEW.size AND p.level = NEW.level
     FOR SHARE;
  IF NOT FOUND THEN
    RETURN NEW;
  END IF;
  IF v_price.retired_at IS NOT NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'PRICE_RETIRED';
  END IF;
  IF NEW.price_minor <> v_price.price_minor THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'PRICE_MISMATCH';
  END IF;
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION app.check_sale_price() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.check_sale_price() TO app_api;
CREATE TRIGGER package_sales_price_check BEFORE INSERT ON app.package_sales
  FOR EACH ROW WHEN (NEW.source = 'sale') EXECUTE FUNCTION app.check_sale_price();

-- The packages a sale credits ------------------------------------------------------------------------------------------

ALTER TABLE app.workout_packages ADD COLUMN sale_id uuid;
ALTER TABLE app.workout_packages ADD CONSTRAINT workout_packages_sale_fk
  FOREIGN KEY (organization_id, branch_id, sale_id) REFERENCES app.package_sales (organization_id, branch_id, id);
CREATE INDEX workout_packages_sale_idx ON app.workout_packages (organization_id, branch_id, sale_id)
  WHERE sale_id IS NOT NULL;

-- A package that a sale credits keeps its identity: the API never moves it to another sale, couple purchase or kind.
-- The current body of 20261101000200 (the expiry check runs on packages.extend_expiry) plus those three columns. The
-- deferred check_sale_packages trigger keeps its column list; this guard stops the changes before it matters.
CREATE OR REPLACE FUNCTION app.guard_package_admin_update() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF current_user = 'app_api' AND session_user <> 'app_operator' THEN
    IF NEW.count IS DISTINCT FROM OLD.count
       OR NEW.price_per_workout_minor IS DISTINCT FROM OLD.price_per_workout_minor
       OR NEW.source IS DISTINCT FROM OLD.source
       OR NEW.purchased_at IS DISTINCT FROM OLD.purchased_at
       OR NEW.member_id IS DISTINCT FROM OLD.member_id
       OR NEW.sale_id IS DISTINCT FROM OLD.sale_id
       OR NEW.kind IS DISTINCT FROM OLD.kind
       OR NEW.couple_purchase_id IS DISTINCT FROM OLD.couple_purchase_id THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'FORBIDDEN';
    END IF;
    IF NEW.expires_on IS DISTINCT FROM OLD.expires_on
       AND NOT app.actor_can('packages.extend_expiry') THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'FORBIDDEN';
    END IF;
  END IF;
  RETURN NEW;
END
$$;

-- A sale has exactly the packages it describes: personal, one package of the sale's member with count = size; couples,
-- one package per partner of the couple, count = size, one couple_purchase_id and one expiry. Deferred, so a
-- transaction may insert the sale and its packages in any order. SECURITY DEFINER because a member's own session never
-- reads the partner's package row. Booking consumption (used) never fires it.
CREATE FUNCTION app.check_sale_packages() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_ids uuid[];
  v_id uuid;
  v_sale app.package_sales%ROWTYPE;
  v_rows bigint;
  v_wrong bigint;
  v_purchases bigint;
  v_expiries bigint;
  v_members uuid[];
  v_pair uuid[];
BEGIN
  IF TG_TABLE_NAME = 'package_sales' THEN
    v_ids := ARRAY[NEW.id];
  ELSIF TG_OP = 'UPDATE' THEN
    v_ids := ARRAY[NEW.sale_id, OLD.sale_id];
  ELSE
    v_ids := ARRAY[NEW.sale_id];
  END IF;

  FOR v_id IN SELECT DISTINCT u FROM pg_catalog.unnest(v_ids) AS u WHERE u IS NOT NULL LOOP
    SELECT * INTO v_sale FROM app.package_sales s WHERE s.id = v_id;
    IF NOT FOUND THEN
      CONTINUE;
    END IF;
    SELECT pg_catalog.count(*),
           pg_catalog.count(*) FILTER (WHERE p.count <> v_sale.size OR p.kind <> v_sale.kind),
           pg_catalog.count(DISTINCT p.couple_purchase_id),
           pg_catalog.count(DISTINCT COALESCE(p.expires_on, 'infinity'::date)),
           pg_catalog.array_agg(p.member_id ORDER BY p.member_id)
      INTO v_rows, v_wrong, v_purchases, v_expiries, v_members
      FROM app.workout_packages p
     WHERE p.sale_id = v_id;
    IF v_wrong <> 0 THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'INVALID_REQUEST';
    END IF;
    IF v_sale.kind = 'personal' THEN
      IF v_rows <> 1 OR v_members[1] <> v_sale.member_id THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'INVALID_REQUEST';
      END IF;
    ELSE
      SELECT ARRAY[c.member_a, c.member_b] INTO v_pair
        FROM app.couples c
       WHERE c.organization_id = v_sale.organization_id AND c.branch_id = v_sale.branch_id
         AND c.id = v_sale.couple_id;
      IF v_rows <> 2 OR v_purchases <> 1 OR v_expiries <> 1
         OR v_pair IS NULL OR v_members <> v_pair
         OR NOT (v_sale.member_id = ANY (v_pair)) THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'INVALID_REQUEST';
      END IF;
    END IF;
  END LOOP;
  RETURN NULL;
END
$$;
REVOKE ALL ON FUNCTION app.check_sale_packages() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.check_sale_packages() TO app_api;

CREATE CONSTRAINT TRIGGER package_sales_packages_trigger
  AFTER INSERT ON app.package_sales
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
  EXECUTE FUNCTION app.check_sale_packages();
CREATE CONSTRAINT TRIGGER workout_packages_sale_insert_trigger
  AFTER INSERT ON app.workout_packages
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW.sale_id IS NOT NULL)
  EXECUTE FUNCTION app.check_sale_packages();
CREATE CONSTRAINT TRIGGER workout_packages_sale_update_trigger
  AFTER UPDATE OF sale_id, count, member_id, expires_on ON app.workout_packages
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW.sale_id IS NOT NULL OR OLD.sale_id IS NOT NULL)
  EXECUTE FUNCTION app.check_sale_packages();

-- Row level security ---------------------------------------------------------------------------------------------------

ALTER TABLE app.package_sales ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.package_sales FORCE ROW LEVEL SECURITY;
REVOKE ALL ON app.package_sales FROM PUBLIC;
-- Append only: no UPDATE and no DELETE privilege (the immutability trigger holds even for the owner).
GRANT SELECT, INSERT ON app.package_sales TO app_api;

-- A trainer sees a sale only when a package it credits belongs to a member the trainer sees; a couples sale stores one
-- member but credits both partners, so it shows to a trainer of either. Every other staff role sees the branch's sales.
-- SECURITY DEFINER (like staff_sees_member), because workout_packages' own policy hides a receptionist's non-counselling
-- rows and would hide sales the role may read. A sale whose packages are not inserted yet reads for non-trainers.
CREATE FUNCTION app.staff_sees_sale(p_sale uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE(
    app.actor_is_staff()
    AND (
      app.ctx_role() <> 'trainer'
      OR EXISTS (
        SELECT 1 FROM app.workout_packages wp
        WHERE wp.organization_id = app.ctx_org() AND wp.branch_id = app.ctx_branch()
          AND wp.sale_id = p_sale AND app.staff_sees_member(wp.member_id)
      )
    ),
    false)
$$;
REVOKE ALL ON FUNCTION app.staff_sees_sale(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.staff_sees_sale(uuid) TO app_api;

CREATE POLICY package_sales_select ON app.package_sales FOR SELECT TO app_api
  USING (
    organization_id = (SELECT app.ctx_org()) AND branch_id = (SELECT app.ctx_branch())
    AND (SELECT app.actor_can('history.read_counts'))
    AND (SELECT app.staff_sees_sale(id)));

-- A staff insert names its own staff member as the seller; the operator inserts imports only.
CREATE POLICY package_sales_insert ON app.package_sales FOR INSERT TO app_api
  WITH CHECK (
    organization_id = (SELECT app.ctx_org()) AND branch_id = (SELECT app.ctx_branch())
    AND (
      (source = 'sale' AND (SELECT app.actor_can('packages.sell'))
         AND sold_by_staff_id = (SELECT app.actor_staff_id()))
      OR (source = 'free_workout' AND (SELECT app.actor_can('credits.grant_free_workout'))
         AND sold_by_staff_id = (SELECT app.actor_staff_id()))
      OR (source = 'import' AND (SELECT app.actor_is_operator()))));
