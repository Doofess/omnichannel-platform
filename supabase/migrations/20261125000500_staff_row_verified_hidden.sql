-- S07 (D513, D516): the staff list says whether the phone is verified and hides a higher-ranked person's private details.
--
--   1. app.staff_details_hidden(p_staff) RETURNS boolean: true when p_staff is not the actor and holds a live grant in the
--      actor's organization and branch whose app.role_rank is above the rank of the acting role (app.ctx_role()). Only the
--      roles of the acting branch count, so a role held in another branch hides nothing (D408); a role whose access is
--      switched off still counts (the grant is live). It is a plain rank comparison, not the edit rule
--      app.staff_outranks_actor. DEFINER because staff_role_grants RLS hides the other staff's rows.
--   2. app.staff_admin_contacts() gains phone_verified (the person's account holds this same number as its verified phone;
--      DEFINER because the API role cannot read another account's row) and details_hidden; email, home_address and
--      birth_date are null while details_hidden. The start date stays. Last defined in 20261125000100.
--   3. audit_log_select (20261124000200) also leaves out a staff.details row whose subject is hidden from the actor.

-- 1. The rule --------------------------------------------------------------------------------------------------------------
CREATE FUNCTION app.staff_details_hidden(p_staff uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT p_staff IS DISTINCT FROM app.actor_staff_id()
     AND EXISTS (
       SELECT 1 FROM app.staff_role_grants g
        WHERE g.organization_id = app.ctx_org()
          AND g.branch_id = app.ctx_branch()
          AND g.staff_id = p_staff
          AND g.revoked_at IS NULL
          AND app.role_rank(g.role) > app.role_rank(app.ctx_role()))
$$;
REVOKE ALL ON FUNCTION app.staff_details_hidden(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.staff_details_hidden(uuid) TO app_api;

-- 2. The read path ---------------------------------------------------------------------------------------------------------
DROP FUNCTION app.staff_admin_contacts();
CREATE FUNCTION app.staff_admin_contacts()
RETURNS TABLE (staff_id uuid, email text, home_address jsonb, birth_date date, started_on date,
               phone_verified boolean, details_hidden boolean)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT s.id,
         CASE WHEN s.hidden THEN NULL ELSE s.email END,
         CASE WHEN s.hidden THEN NULL ELSE s.home_address END,
         CASE WHEN s.hidden THEN NULL ELSE s.birth_date END,
         s.started_on,
         s.phone_verified,
         s.hidden
    FROM (
      SELECT sm.id,
             sm.email,
             app.home_address_json(sm.home_country, sm.home_city_code, sm.home_street, sm.home_house_number) AS home_address,
             sm.birth_date,
             sm.started_on,
             COALESCE(EXISTS (
               SELECT 1 FROM app.app_accounts a
                WHERE a.id = sm.account_id
                  AND sm.phone_e164 IS NOT NULL
                  AND a.verified_phone_e164 = sm.phone_e164), false) AS phone_verified,
             app.staff_details_hidden(sm.id) AS hidden
        FROM app.staff_members sm
       WHERE sm.organization_id = app.ctx_org()
         AND (SELECT app.actor_can('staff.admin'))
         AND app.staff_in_actor_branch(sm.id)
    ) s
$$;
REVOKE ALL ON FUNCTION app.staff_admin_contacts() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.staff_admin_contacts() TO app_api;

-- 3. The audit rows of a staff member's details ----------------------------------------------------------------------------
DROP POLICY IF EXISTS audit_log_select ON app.audit_log;
CREATE POLICY audit_log_select ON app.audit_log FOR SELECT TO app_api
  USING (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND (SELECT app.actor_has_role('manager'))
         AND (action <> 'staff.details'
              OR ((SELECT app.actor_can('staff.admin')) AND NOT (SELECT app.staff_details_hidden(subject_id)))));
