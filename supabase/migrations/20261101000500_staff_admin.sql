-- Plan 30, Task 7 (D137, D167, D297, D307): what staff administration over the API needs from the database.

-- One staff member per phone in an organization. Staff without a recorded phone (NULL) never collide. A create that
-- races another create of the same phone hits this key; the API maps the violation, by this name, to STAFF_PHONE_TAKEN.
CREATE UNIQUE INDEX staff_members_org_phone_key ON app.staff_members (organization_id, phone_e164)
  WHERE phone_e164 IS NOT NULL;

-- 20261019002500 refused every phone written by app_api. It was written before staff administration existed. Now an
-- insert or a phone change needs staff.admin, and the actor's own staff row never takes a phone from the API (D167: the
-- account never sets its own staff phone, not even a manager). As before: SECURITY INVOKER, judged on current_user, so
-- the owner (operator SQL, migrations, seeding) and DEFINER functions are not checked, and it fires only when the
-- statement names the column. A refused write raises FORBIDDEN.
CREATE OR REPLACE FUNCTION app.guard_staff_phone() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF current_user = 'app_api'
     AND (CASE WHEN TG_OP = 'INSERT' THEN NEW.phone_e164 IS NOT NULL
               ELSE NEW.phone_e164 IS DISTINCT FROM OLD.phone_e164 END)
     AND (NOT COALESCE(app.actor_can('staff.admin'), false)
          OR COALESCE(NEW.id = app.actor_staff_id(), false)) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'FORBIDDEN';
  END IF;
  RETURN NEW;
END
$$;

-- True when p_staff holds any live grant in any branch of the actor's organization. DEFINER because staff_role_grants
-- RLS hides the other branches' rows. Decides whether a deactivation leaves the person disabled (D307): `state` belongs
-- to the organization, so it turns disabled only when nothing is left anywhere.
CREATE FUNCTION app.staff_has_live_grant(p_staff uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM app.staff_role_grants g
     WHERE g.organization_id = app.ctx_org() AND g.staff_id = p_staff AND g.revoked_at IS NULL)
$$;

REVOKE ALL ON FUNCTION app.staff_has_live_grant(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.staff_has_live_grant(uuid) TO app_api;
