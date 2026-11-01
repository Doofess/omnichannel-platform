-- Plan 30, Task 5 (D287): a per-organization staff serial number. Staff and managers see it; members never do.
-- Numbers start at 1 in each organization, are gapless among committed rows (the counter update rolls back with the
-- insert), are kept when a person is disabled and are never reused or changed.

-- Per-organization counters. Only SECURITY DEFINER functions touch it; app_api has no grants.
CREATE TABLE app.org_counters (
  organization_id uuid    NOT NULL REFERENCES app.organizations (id),
  counter         text    NOT NULL,
  last_value      integer NOT NULL DEFAULT 0,
  PRIMARY KEY (organization_id, counter),
  CONSTRAINT org_counters_last_value_check CHECK (last_value >= 0)
);
ALTER TABLE app.org_counters ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.org_counters FORCE ROW LEVEL SECURITY;
REVOKE ALL ON app.org_counters FROM PUBLIC;

ALTER TABLE app.staff_members ADD COLUMN staff_number integer;

-- Backfill: number existing rows by created_at, id within each organization, then start each counter at the max.
UPDATE app.staff_members s
   SET staff_number = n.rn
  FROM (SELECT id, row_number() OVER (PARTITION BY organization_id ORDER BY created_at, id) AS rn
          FROM app.staff_members) n
 WHERE n.id = s.id;

INSERT INTO app.org_counters (organization_id, counter, last_value)
SELECT organization_id, 'staff_number', max(staff_number)
  FROM app.staff_members
 GROUP BY organization_id;

ALTER TABLE app.staff_members
  ALTER COLUMN staff_number SET NOT NULL,
  ADD CONSTRAINT staff_members_org_number_key UNIQUE (organization_id, staff_number),
  ADD CONSTRAINT staff_members_staff_number_check CHECK (staff_number >= 1);

-- Gives every new staff row the next number of its organization, overwriting any supplied value. The upsert locks the
-- counter row, so concurrent inserts in one organization queue behind each other and get consecutive numbers.
CREATE FUNCTION app.assign_staff_number() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  INSERT INTO app.org_counters AS c (organization_id, counter, last_value)
  VALUES (NEW.organization_id, 'staff_number', 1)
  ON CONFLICT (organization_id, counter) DO UPDATE SET last_value = c.last_value + 1
  RETURNING c.last_value INTO NEW.staff_number;
  RETURN NEW;
END
$$;

-- The number never changes, for anyone (owner included).
CREATE FUNCTION app.guard_staff_number() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF NEW.staff_number IS DISTINCT FROM OLD.staff_number THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'STAFF_NUMBER_FIXED';
  END IF;
  RETURN NEW;
END
$$;

REVOKE ALL ON FUNCTION app.assign_staff_number() FROM PUBLIC;
REVOKE ALL ON FUNCTION app.guard_staff_number() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.assign_staff_number() TO app_api;
GRANT EXECUTE ON FUNCTION app.guard_staff_number() TO app_api;

-- BEFORE triggers fire by name: staff_members_ceiling_guard refuses first, so a refused insert takes no number.
CREATE TRIGGER staff_members_number_assign BEFORE INSERT ON app.staff_members
  FOR EACH ROW EXECUTE FUNCTION app.assign_staff_number();
CREATE TRIGGER staff_members_number_guard BEFORE UPDATE ON app.staff_members
  FOR EACH ROW EXECUTE FUNCTION app.guard_staff_number();
