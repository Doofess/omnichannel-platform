-- D499 review: the API's read of app.staff_branch_access_off follows D408 branch isolation.
--
-- 20261122000200 let any staff row of the organization read every row of the table, in every branch, and for any acting
-- role (a staff member acting as a member included). Now a read needs:
--   1. the organization and the context branch, as staff_role_grants_select does, and
--   2. a staff actor acting as staff in that branch: app.actor_is_staff() (a live grant of the acting role, access on), or
--      the actor's own row while the acting role is a staff role. The own-row branch is what the API's refusal of an off
--      actor reads (auth/session.ts roleRefusal), where actor_is_staff() is already false.
-- A question about another branch (the provider lists, the provider guard) goes through app.staff_access_on, which is
-- SECURITY DEFINER. The app_worker policy stays: the worker reads across branches for the notice recipients.
--
-- Re-runnable by hand: the policy is dropped first.

DROP POLICY IF EXISTS staff_branch_access_off_select ON app.staff_branch_access_off;
CREATE POLICY staff_branch_access_off_select ON app.staff_branch_access_off AS PERMISSIVE FOR SELECT TO app_api
  USING (
    organization_id = app.ctx_org()
    AND branch_id = app.ctx_branch()
    AND (
      (SELECT app.actor_is_staff())
      OR (staff_id = (SELECT app.actor_staff_id())
          AND (SELECT app.actor_session_ok())
          AND EXISTS (SELECT 1 FROM app.role_permissions rp WHERE rp.role = app.ctx_role()))
    )
  );
