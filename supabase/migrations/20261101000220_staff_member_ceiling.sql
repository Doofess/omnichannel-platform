-- Plan 30, Task 3b (D297, D306): the role ceiling and the branch scope on staff_members writes.
-- staff_members is organization-wide, and its policies (20261101000210) check only staff.admin. Without more, a vice
-- manager could disable or rebind a branch manager's row, and a staff.admin holder at one branch could edit staff who
-- work only at another. staff_role_grants already carries the ceiling; this gives staff_members the same, as a guard
-- trigger beside the policies.

-- True when any live grant of p_staff in the actor's organization (all branches) is above what the actor may edit.
-- DEFINER because staff_role_grants RLS hides the other branches' rows.
CREATE FUNCTION app.staff_outranks_actor(p_staff uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE(
    EXISTS (
      SELECT 1 FROM app.staff_role_grants g
       WHERE g.organization_id = app.ctx_org()
         AND g.staff_id = p_staff
         AND g.revoked_at IS NULL
         AND (g.role IN ('area_manager', 'chain_admin')
              OR app.role_rank(g.role) > app.role_rank(app.ctx_role())
              OR (g.role = 'manager'
                  AND p_staff IS DISTINCT FROM app.actor_staff_id()
                  AND NOT app.actor_can('staff.grant_branch_manager')))),
    false)
$$;

-- True when p_staff has a live grant in the actor's branch, or no live grant anywhere (a new invite, or a fully
-- deactivated person, D307), or is the actor.
CREATE FUNCTION app.staff_in_actor_branch(p_staff uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE(
    p_staff IS NOT DISTINCT FROM app.actor_staff_id()
    OR EXISTS (
      SELECT 1 FROM app.staff_role_grants g
       WHERE g.organization_id = app.ctx_org() AND g.staff_id = p_staff
         AND g.branch_id = app.ctx_branch() AND g.revoked_at IS NULL)
    OR NOT EXISTS (
      SELECT 1 FROM app.staff_role_grants g
       WHERE g.organization_id = app.ctx_org() AND g.staff_id = p_staff AND g.revoked_at IS NULL),
    false)
$$;

REVOKE ALL ON FUNCTION app.staff_outranks_actor(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.staff_in_actor_branch(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.staff_outranks_actor(uuid) TO app_api;
GRANT EXECUTE ON FUNCTION app.staff_in_actor_branch(uuid) TO app_api;

-- A refused write raises FORBIDDEN. Same pattern as guard_staff_phone: SECURITY INVOKER, judged on current_user, so
-- the owner (operator SQL, migrations, seeding) and DEFINER functions (the phone-verified account link, D306) are
-- not checked. An account is linked to a staff member only by verified phone, never by an API write (D306).
CREATE FUNCTION app.guard_staff_member_ceiling() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF current_user = 'app_api' THEN
    IF TG_OP = 'INSERT' THEN
      IF NEW.account_id IS NOT NULL THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'FORBIDDEN';
      END IF;
    ELSIF NEW.account_id IS DISTINCT FROM OLD.account_id
          OR NEW.organization_id IS DISTINCT FROM OLD.organization_id
          OR app.staff_outranks_actor(OLD.id)
          OR NOT app.staff_in_actor_branch(OLD.id) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'FORBIDDEN';
    END IF;
  END IF;
  RETURN NEW;
END
$$;

REVOKE ALL ON FUNCTION app.guard_staff_member_ceiling() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.guard_staff_member_ceiling() TO app_api;

-- Sorts before staff_members_phone_guard and staff_members_touch_version (BEFORE triggers fire by name), so a refused
-- write stops before the version bump.
CREATE TRIGGER staff_members_ceiling_guard BEFORE INSERT OR UPDATE ON app.staff_members
  FOR EACH ROW EXECUTE FUNCTION app.guard_staff_member_ceiling();
