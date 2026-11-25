-- D512b (with D408, D499): each row of the staff list names the branches where that person works, limited to the branches the
-- viewer manages. A branch manager must never learn that a person also works in another branch.
--
--   app.staff_branches_for_actor() RETURNS TABLE (staff_id, branch_id, name_he, name_en): SECURITY DEFINER with an empty
--   search_path, because the row policies of app.staff_role_grants show an app_api session only the context branch's grants.
--   A row (staff, branch) is returned only when ALL of these hold:
--     - the acting role holds staff.admin (app.actor_can: acting role, a writable live grant in the context branch, the
--       session, branch sign-out D502, the staff phone and branch access D499);
--     - the person is in the actor's organization (app.ctx_org()) and app.staff_in_actor_branch(person) (a live grant in the
--       context branch, or the actor's own record; a person with no live grant anywhere has no row to show anyway);
--     - the person holds a live (not revoked) grant in that branch;
--     - the actor's own staff record holds, in that branch, a live grant that can read and write, whose role carries
--       staff.admin in app.role_permissions ("the viewer manages the branch", D512b), and the actor's access to that branch is
--       on (app.staff_access_on).
--   Branches are reached through grants alone: an area manager or a chain admin holds one grant row per branch, as
--   app.me_branches (20261124000300) reads them, so no other source is consulted. One row per (person, branch) however many
--   roles the person holds there. The person's own access to the branch is not asked: the branch is still where they work.
--   Rows come ordered by name_he, then branch id; the API puts the branch of the page first.
--   Grants: EXECUTE for app_api only.

CREATE FUNCTION app.staff_branches_for_actor()
RETURNS TABLE (staff_id uuid, branch_id uuid, name_he text, name_en text)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT DISTINCT g.staff_id, br.id, br.name_he, br.name_en
    FROM app.staff_role_grants g
    JOIN app.branches br ON br.organization_id = g.organization_id AND br.id = g.branch_id
   WHERE app.actor_can('staff.admin')
     AND g.organization_id = app.ctx_org()
     AND g.revoked_at IS NULL
     AND app.staff_in_actor_branch(g.staff_id)
     AND EXISTS (
           SELECT 1
             FROM app.staff_role_grants ag
             JOIN app.role_permissions rp ON rp.role = ag.role AND rp.permission = 'staff.admin'
            WHERE ag.organization_id = g.organization_id
              AND ag.branch_id = g.branch_id
              AND ag.staff_id = app.actor_staff_id()
              AND ag.revoked_at IS NULL
              AND ag.can_read
              AND ag.can_write)
     AND app.staff_access_on(app.actor_staff_id(), g.branch_id)
   ORDER BY br.name_he, br.id, g.staff_id
$$;

REVOKE ALL ON FUNCTION app.staff_branches_for_actor() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.staff_branches_for_actor() TO app_api;
