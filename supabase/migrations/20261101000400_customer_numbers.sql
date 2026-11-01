-- Plan 30, Task 6 (D286, D305): the client ID number, the gym's own member number typed in by staff.
-- 4 or 5 digits (leading zeros kept, so text), unique within the organization, required for every customer, and never
-- visible to a member. It lives in its own table because members may SELECT their own app.customers row
-- (customers_select in 20261019001400), so a column there would reach them.

CREATE TABLE app.customer_numbers (
  organization_id uuid        NOT NULL,
  customer_id     uuid        PRIMARY KEY,
  client_number   text        NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  version         bigint      NOT NULL DEFAULT 1,
  -- composite, so the number and its customer are always in one organization
  CONSTRAINT customer_numbers_customer_fkey
    FOREIGN KEY (organization_id, customer_id) REFERENCES app.customers (organization_id, id),
  CONSTRAINT customer_numbers_client_number_check CHECK (client_number ~ '^[0-9]{4,5}$'),
  CONSTRAINT customer_numbers_org_number_key UNIQUE (organization_id, client_number),
  CONSTRAINT customer_numbers_version_check CHECK (version >= 1)
);

-- Prefix search (the member list matches an all-digit term by prefix): the unique index uses the database collation,
-- which cannot serve LIKE 'abc%'.
CREATE INDEX customer_numbers_prefix_idx ON app.customer_numbers (organization_id, client_number text_pattern_ops);

CREATE TRIGGER customer_numbers_touch_version BEFORE UPDATE ON app.customer_numbers
  FOR EACH ROW EXECUTE FUNCTION app.touch_version();

-- Backfill (D305): the existing customers are synthetic local and staging data. Placeholder numbers 90001, 90002, ...
-- per organization in created_at, id order. The real numbers come with the import (plan 33).
DO $$
DECLARE
  v_org record;
BEGIN
  FOR v_org IN
    SELECT organization_id, count(*) AS n FROM app.customers GROUP BY organization_id HAVING count(*) > 9999
  LOOP
    RAISE EXCEPTION 'organization % has % customers; the placeholder client numbers 90001-99999 cover 9999',
      v_org.organization_id, v_org.n;
  END LOOP;
END
$$;

INSERT INTO app.customer_numbers (organization_id, customer_id, client_number)
SELECT c.organization_id, c.id,
       '9' || pg_catalog.lpad((pg_catalog.row_number() OVER (PARTITION BY c.organization_id ORDER BY c.created_at, c.id))::text, 4, '0')
  FROM app.customers c;

-- Every customer has a number by the end of its transaction. Deferred, so the customer row goes in first and the number
-- follows in the same transaction (the registration does this, as does every test fixture).
CREATE FUNCTION app.check_customer_number() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM app.customer_numbers n WHERE n.customer_id = NEW.id) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'CLIENT_NUMBER_REQUIRED';
  END IF;
  RETURN NULL;
END
$$;

REVOKE ALL ON FUNCTION app.check_customer_number() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.check_customer_number() TO app_api;

CREATE CONSTRAINT TRIGGER customers_require_number AFTER INSERT ON app.customers
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION app.check_customer_number();

-- Row level security -------------------------------------------------------------------------------------------------
ALTER TABLE app.customer_numbers ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.customer_numbers FORCE ROW LEVEL SECURITY;
REVOKE ALL ON app.customer_numbers FROM PUBLIC;
-- No DELETE, and an update changes the number only (the customer and the organization never move).
GRANT SELECT, INSERT ON app.customer_numbers TO app_api;
GRANT UPDATE (client_number) ON app.customer_numbers TO app_api;

-- Read: a staff role with a live grant in the context branch (actor_is_staff is false for an account acting as member,
-- even one that also holds staff grants), and only for a customer whose member record the actor can read there.
-- The member_records policies decide that (a trainer reads their own trainees and the members they have an appointment
-- with, the other roles the branch), so a number is never wider than the member card it belongs to.
CREATE POLICY customer_numbers_select ON app.customer_numbers FOR SELECT TO app_api
  USING (
    organization_id = (SELECT app.ctx_org())
    AND (SELECT app.actor_is_staff())
    AND EXISTS (
      SELECT 1 FROM app.member_records m
      WHERE m.customer_id = customer_numbers.customer_id
        AND m.organization_id = customer_numbers.organization_id
        AND m.branch_id = (SELECT app.ctx_branch())));

-- Registering a member enters the number (members.register).
CREATE POLICY customer_numbers_insert ON app.customer_numbers FOR INSERT TO app_api
  WITH CHECK (organization_id = (SELECT app.ctx_org()) AND (SELECT app.actor_can('members.register')));

-- Changing it later needs members.edit_client_number (branch manager, vice manager, area manager, chain admin).
CREATE POLICY customer_numbers_update ON app.customer_numbers FOR UPDATE TO app_api
  USING (organization_id = (SELECT app.ctx_org()) AND (SELECT app.actor_can('members.edit_client_number')))
  WITH CHECK (organization_id = (SELECT app.ctx_org()) AND (SELECT app.actor_can('members.edit_client_number')));
