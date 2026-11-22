-- D499, second part: who may switch a staff member's access, and the worker's read.
--
--   1. staff.access (manager, area_manager, chain_admin) joins app.role_permissions, in step with GRANTS in roles.ts.
--   2. The policies of app.staff_branch_access_off are gated the way app.staff_role_grants is: the context branch, the
--      acting role's permission, and nobody writes a row for themselves. A read needs only a staff actor (the API's own
--      refusal of an off actor reads the row for that actor); a member session reads nothing.
--   3. app_worker reads the table, so the notice recipients can leave out a person whose access is off (staffMayHear).
--
-- Re-runnable by hand: the permission rows use ON CONFLICT DO NOTHING and the policies are dropped first.

INSERT INTO app.role_permissions (role, permission) VALUES
  ('manager', 'staff.access'),
  ('area_manager', 'staff.access'),
  ('chain_admin', 'staff.access')
ON CONFLICT DO NOTHING;

DROP POLICY IF EXISTS staff_branch_access_off_select ON app.staff_branch_access_off;
DROP POLICY IF EXISTS staff_branch_access_off_insert ON app.staff_branch_access_off;
DROP POLICY IF EXISTS staff_branch_access_off_update ON app.staff_branch_access_off;
DROP POLICY IF EXISTS staff_branch_access_off_delete ON app.staff_branch_access_off;
CREATE POLICY staff_branch_access_off_select ON app.staff_branch_access_off AS PERMISSIVE FOR SELECT TO app_api
  USING (organization_id = app.ctx_org() AND (SELECT app.actor_staff_id()) IS NOT NULL);
CREATE POLICY staff_branch_access_off_insert ON app.staff_branch_access_off AS PERMISSIVE FOR INSERT TO app_api
  WITH CHECK (organization_id = app.ctx_org() AND branch_id = app.ctx_branch()
              AND (SELECT app.actor_can('staff.access'))
              AND staff_id <> (SELECT app.actor_staff_id()));
CREATE POLICY staff_branch_access_off_update ON app.staff_branch_access_off AS PERMISSIVE FOR UPDATE TO app_api
  USING (organization_id = app.ctx_org() AND branch_id = app.ctx_branch()
         AND (SELECT app.actor_can('staff.access'))
         AND staff_id <> (SELECT app.actor_staff_id()))
  WITH CHECK (organization_id = app.ctx_org() AND branch_id = app.ctx_branch()
              AND (SELECT app.actor_can('staff.access'))
              AND staff_id <> (SELECT app.actor_staff_id()));
CREATE POLICY staff_branch_access_off_delete ON app.staff_branch_access_off AS PERMISSIVE FOR DELETE TO app_api
  USING (organization_id = app.ctx_org() AND branch_id = app.ctx_branch()
         AND (SELECT app.actor_can('staff.access'))
         AND staff_id <> (SELECT app.actor_staff_id()));

GRANT SELECT ON app.staff_branch_access_off TO app_worker;
DROP POLICY IF EXISTS staff_branch_access_off_worker_select ON app.staff_branch_access_off;
CREATE POLICY staff_branch_access_off_worker_select ON app.staff_branch_access_off FOR SELECT TO app_worker
  USING (true);

-- 4. app.account_staff_access_off ---------------------------------------------------------------------------------------
-- True when the account is a staff member with live grants and every branch they hold one in has access off. The Windows
-- PIN sign-in asks it before it counts a try, so a person switched off everywhere is refused with the reason (STAFF_ACCESS_OFF)
-- and the PC's PIN registration is left as it is. A person with one branch still on is let in, and /me flags the other.
CREATE OR REPLACE FUNCTION app.account_staff_access_off(p_account uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
           SELECT 1
             FROM app.staff_members sm
             JOIN app.staff_role_grants g ON g.organization_id = sm.organization_id AND g.staff_id = sm.id
            WHERE sm.account_id = p_account AND sm.state = 'active' AND g.revoked_at IS NULL)
     AND NOT EXISTS (
           SELECT 1
             FROM app.staff_members sm
             JOIN app.staff_role_grants g ON g.organization_id = sm.organization_id AND g.staff_id = sm.id
            WHERE sm.account_id = p_account AND sm.state = 'active' AND g.revoked_at IS NULL
              AND app.staff_access_on(sm.id, g.branch_id))
$$;
REVOKE ALL ON FUNCTION app.account_staff_access_off(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.account_staff_access_off(uuid) TO app_api;
