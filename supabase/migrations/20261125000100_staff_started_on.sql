-- D510: the date a staff member started working in the chain, kept once on the organization's staff record.
--
-- The seventh column app_api cannot read from app.staff_members, after the six of D506 (email, home_country, home_city_code,
-- home_street, home_house_number, birth_date). Only roles with staff.admin see it (D510), so it is read through
-- app.staff_admin_contacts() only, which now returns it as its fifth column. No GRANT SELECT (started_on) is issued: the
-- column grant of 20261124000200 names every readable column, and a column added later is unreadable until it gets its own
-- grant. The statements that name it from app_api must not RETURN it or read the whole row.
--
-- Writes: INSERT and UPDATE on app.staff_members stay table-level for app_api, so the API writes started_on directly. What
-- keeps a role without staff.admin out is the row policies staff_members_insert and staff_members_update
-- (20261101000210), which require app.actor_can('staff.admin') for every write to the table; there is no column trigger
-- for it, as there is none for birth_date.
--
-- The audit log needs no change: the date is written only into `staff.details` rows, whose SELECT policy
-- (20261124000200) already admits staff.admin only. The `staff.create` and `staff.roles` rows, readable by the whole manager
-- family, never hold it.
--
-- The CHECK keeps a date before 1980-01-01 out of the table (the upper bound, one year after today, is the API's rule: it
-- depends on today). app.staff_admin_contacts() is dropped and created again because its result changes; nothing else
-- in the database depends on it (no view, no other function body).

ALTER TABLE app.staff_members
  ADD COLUMN started_on date,
  ADD CONSTRAINT staff_members_started_on_check CHECK (started_on IS NULL OR started_on >= DATE '1980-01-01');

DROP FUNCTION app.staff_admin_contacts();
CREATE FUNCTION app.staff_admin_contacts()
RETURNS TABLE (staff_id uuid, email text, home_address jsonb, birth_date date, started_on date)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT sm.id,
         sm.email,
         app.home_address_json(sm.home_country, sm.home_city_code, sm.home_street, sm.home_house_number),
         sm.birth_date,
         sm.started_on
    FROM app.staff_members sm
   WHERE sm.organization_id = app.ctx_org()
     AND (SELECT app.actor_can('staff.admin'))
     AND app.staff_in_actor_branch(sm.id)
$$;
REVOKE ALL ON FUNCTION app.staff_admin_contacts() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.staff_admin_contacts() TO app_api;
