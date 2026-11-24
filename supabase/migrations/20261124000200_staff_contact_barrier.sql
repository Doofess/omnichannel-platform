-- D506 (the barrier) and D467 (the audience): app_api can no longer read a staff member's email, home address or birth date from
-- app.staff_members in any context. Only managers other than the fitness manager (staff.admin) see them, and the person
-- themself.
--
--   1. app_api loses the table-level SELECT on app.staff_members and gets SELECT on every column except the six unreadable
--      ones: email, home_country, home_city_code, home_street, home_house_number and birth_date. The granted list is id,
--      organization_id, account_id, display_name, form_of_address, state, created_at, updated_at, version, phone_e164,
--      staff_number, name_he, name_en, gender. Gender stays readable: D467 does not name it. INSERT and UPDATE stay at table
--      level, so an UPDATE of email still reaches app.guard_person_contact and answers FORBIDDEN, not 42501. The grants of
--      app_worker (eight columns) and of every other role are not touched.
--   2. app.staff_admin_contacts() RETURNS (staff_id, email, home_address, birth_date): SECURITY DEFINER, so it reads the six
--      columns as the owner. It returns rows only when the acting role holds staff.admin (app.actor_can, which checks the
--      acting role D380, a writable live grant here, the session, branch sign-out D502, the staff phone D167 and access on
--      D499), and then only for the staff of the actor's organization that app.staff_in_actor_branch accepts.
--
-- The reach is the D297 administration reach, not only the people the staff list shows. loadRow answers every staff
-- administration write (create, roles, names, details, access) with the row of a person who may hold no live grant here, and
-- assertReach lets those writes reach exactly the people app.staff_in_actor_branch accepts: the actor, a person with a live
-- grant in this branch, and a person with no live grant anywhere in the organization. The list (a live grant here) is a subset
-- of that reach, so the list cannot drift from it. The organization filter is required: staff_in_actor_branch filters grants
-- by ctx_org(), so a staff row of another organization has no grants there and would pass its NOT EXISTS clause.
--
-- "No rows", not a raise, as app.branch_team() and app.member_provider_directory(): the read functions of this kind filter
-- in WHERE. The API reaches this function only after requirePermission and whoIs.
--
-- Not affected, checked when this was planned:
--   - Trigger functions read NEW and OLD, and record fields are not subject to column privileges (app.guard_person_contact).
--     CHECK constraints and the home_city_code foreign key are not privilege-checked either.
--   - The own values stay with app.me_details, app.set_my_details and app.set_my_contact (all SECURITY DEFINER).
--   - The only app_api statement that named the six columns was loadRows in apps/api/src/staff/admin.ts, together with the
--     before-image read of birth_date in updateStaffDetails; both now read this function. Every other reader of the table
--     names other columns (auth/session, booking/load, cards/load, credit-requests/list, members/*, routes/inbox,
--     sales/history, tours/load, the rest of staff/admin). No policy and no view names the six. app_operator (member import)
--     inherits the app_api column set through SET LOCAL ROLE and reads staff only through definer import functions.
--
-- A column added to app.staff_members later is unreadable to app_api until it gets its own GRANT SELECT (column) ON
-- app.staff_members TO app_api, so the statements that name it (and any whole-row read) fail with 42501. The privilege test
-- reads every column of the table and expects exactly the six to be unreadable, so a column added without a decision fails
-- loudly.
--
--   3. app.audit_log keeps the birth date too: updateStaffDetails writes gender and birth_date, before and after, into the
--      before_redacted and after_redacted JSON of a `staff.details` row, and the SELECT policy audit_log_select admits the
--      whole manager family (app.actor_has_role('manager')), the fitness manager included, who holds no staff.admin (D467).
--      The policy is replaced with the same condition plus one: a `staff.details` row is visible only when the acting role
--      holds staff.admin. Rows of every other action, the organization and branch conditions, the manager-family condition and
--      the INSERT policy are as before. The staff audit actions checked: staff.details (birth_date: covered); staff.create
--      (state, roles, staff_number), staff.roles (roles), staff.names (the two names), staff.access_on and staff.access_off
--      (access), staff.linked, account.sessions_revoked and the account recovery and desk actions (no personal detail): none
--      holds the email, home address or birth date, so none is covered. app.set_my_details and app.set_my_contact write no
--      audit row. A future action that stores one of the six needs to be added to the condition.
--
-- Safe to run again: REVOKE and GRANT are idempotent, the function is CREATE OR REPLACE and the policy is dropped and
-- created again.

-- 1. The column grant ------------------------------------------------------------------------------------------------------
REVOKE SELECT ON app.staff_members FROM app_api;
GRANT SELECT (id, organization_id, account_id, display_name, form_of_address, state, created_at, updated_at, version,
              phone_e164, staff_number, name_he, name_en, gender)
  ON app.staff_members TO app_api;

-- 2. The permission-checked read -------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app.staff_admin_contacts()
RETURNS TABLE (staff_id uuid, email text, home_address jsonb, birth_date date)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT sm.id,
         sm.email,
         app.home_address_json(sm.home_country, sm.home_city_code, sm.home_street, sm.home_house_number),
         sm.birth_date
    FROM app.staff_members sm
   WHERE sm.organization_id = app.ctx_org()
     AND (SELECT app.actor_can('staff.admin'))
     AND app.staff_in_actor_branch(sm.id)
$$;
REVOKE ALL ON FUNCTION app.staff_admin_contacts() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.staff_admin_contacts() TO app_api;

-- 3. The audit rows of a staff member's details ----------------------------------------------------------------------------
DROP POLICY IF EXISTS audit_log_select ON app.audit_log;
CREATE POLICY audit_log_select ON app.audit_log FOR SELECT TO app_api
  USING (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND (SELECT app.actor_has_role('manager'))
         AND (action <> 'staff.details' OR (SELECT app.actor_can('staff.admin'))));
