-- D499: a staff member's access to one branch is switched off and on (revises the deactivate of D137, D298, D307).
--
--   1. app.staff_branch_access_off: one row per (staff member, branch) while that access is off. No row means on.
--   2. app.staff_access_on(staff, branch): the one reading of that table.
--   3. app.actor_has_role: false while the actor's own access to the context branch is off. Every permission check
--      (actor_is_staff, actor_can, the RLS policies) goes through it, so an off actor is refused on the next request.
--   4. app.sign_in_code_eligible: the staff side needs a live grant in at least one branch whose access is on.
--   5. app.me_branches: staff_access_off on each entry; while it is true the entry carries no staff part.
--   6. the provider guard: no new appointment or tour for, and no hand-off or move of one to or with, a provider whose
--      access to the branch is off. A cancel (status-only update) and a hand-off to an on provider pass.
--
-- Re-runnable by hand: the table, the functions and the triggers are created with IF NOT EXISTS, OR REPLACE or
-- DROP ... IF EXISTS first.

-- 1. The table ----------------------------------------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS app.staff_branch_access_off (
  organization_id          uuid NOT NULL,
  branch_id                uuid NOT NULL,
  staff_id                 uuid NOT NULL,
  turned_off_at            timestamptz NOT NULL DEFAULT now(),
  turned_off_by_account_id uuid REFERENCES app.app_accounts (id),
  CONSTRAINT staff_branch_access_off_pkey PRIMARY KEY (staff_id, branch_id),
  CONSTRAINT staff_branch_access_off_branch_fk FOREIGN KEY (organization_id, branch_id)
    REFERENCES app.branches (organization_id, id),
  CONSTRAINT staff_branch_access_off_staff_fk FOREIGN KEY (organization_id, staff_id)
    REFERENCES app.staff_members (organization_id, id)
);
CREATE INDEX IF NOT EXISTS staff_branch_access_off_branch_idx ON app.staff_branch_access_off (organization_id, branch_id);
CREATE INDEX IF NOT EXISTS staff_branch_access_off_by_account_idx ON app.staff_branch_access_off (turned_off_by_account_id);

ALTER TABLE app.staff_branch_access_off ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.staff_branch_access_off FORCE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON app.staff_branch_access_off TO app_api;
DROP POLICY IF EXISTS staff_branch_access_off_select ON app.staff_branch_access_off;
DROP POLICY IF EXISTS staff_branch_access_off_insert ON app.staff_branch_access_off;
DROP POLICY IF EXISTS staff_branch_access_off_update ON app.staff_branch_access_off;
DROP POLICY IF EXISTS staff_branch_access_off_delete ON app.staff_branch_access_off;
CREATE POLICY staff_branch_access_off_select ON app.staff_branch_access_off FOR SELECT TO app_api
  USING (organization_id = app.ctx_org());
CREATE POLICY staff_branch_access_off_insert ON app.staff_branch_access_off FOR INSERT TO app_api
  WITH CHECK (organization_id = app.ctx_org());
CREATE POLICY staff_branch_access_off_update ON app.staff_branch_access_off FOR UPDATE TO app_api
  USING (organization_id = app.ctx_org()) WITH CHECK (organization_id = app.ctx_org());
CREATE POLICY staff_branch_access_off_delete ON app.staff_branch_access_off FOR DELETE TO app_api
  USING (organization_id = app.ctx_org());

-- 2. app.staff_access_on ------------------------------------------------------------------------------------------------
-- DEFINER: a staff session reads other people's state here (provider lists, the provider guard), and the policy above is
-- the API's own read path. Staff ids are globally unique, so (staff, branch) alone is the key.
CREATE OR REPLACE FUNCTION app.staff_access_on(p_staff uuid, p_branch uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT NOT EXISTS (
    SELECT 1 FROM app.staff_branch_access_off o WHERE o.staff_id = p_staff AND o.branch_id = p_branch)
$$;
REVOKE ALL ON FUNCTION app.staff_access_on(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.staff_access_on(uuid, uuid) TO app_api;

-- 3. app.actor_has_role -------------------------------------------------------------------------------------------------
-- As in 20261101000100, plus: the actor's access to the context branch is on.
CREATE OR REPLACE FUNCTION app.actor_has_role(p_role text, p_write boolean DEFAULT false) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE(
    (app.ctx_role() = p_role
       OR (p_role = 'manager'
           AND app.ctx_role() IN ('vice_manager', 'fitness_manager', 'area_manager', 'chain_admin')))
    AND app.actor_session_ok()
    AND app.actor_staff_phone_ok()
    AND EXISTS (
      SELECT 1 FROM app.staff_role_grants g
      WHERE g.organization_id = app.ctx_org()
        AND g.branch_id = app.ctx_branch()
        AND g.staff_id = app.actor_staff_id()
        AND g.role = app.ctx_role()
        AND g.revoked_at IS NULL
        AND g.can_read
        AND (NOT p_write OR g.can_write)
        AND app.staff_access_on(g.staff_id, g.branch_id)
    ),
    false)
$$;

-- 4. app.sign_in_code_eligible ------------------------------------------------------------------------------------------
-- As in 20261107000800, plus: a staff member with live grants needs one in a branch whose access is on, so a number whose
-- every branch is off gets no code, like an unlisted number (D181). A staff row with no live grant at all (just invited,
-- or every grant revoked) is judged as before: no branch is off for it.
CREATE OR REPLACE FUNCTION app.sign_in_code_eligible(p_phone text, p_client text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT (p_client = 'android' AND EXISTS (
            SELECT 1
              FROM app.phone_registry r
              JOIN app.member_records m
                ON m.organization_id = r.organization_id AND m.branch_id = r.branch_id AND m.id = r.member_id
              JOIN app.organizations o ON o.id = r.organization_id
             WHERE r.phone_e164 = p_phone AND m.admission_state = 'registered'
               AND (NOT o.is_demo OR EXISTS (SELECT 1 FROM app.review_phones rp WHERE rp.phone_e164 = p_phone))))
      OR (p_client IN ('android', 'windows') AND EXISTS (
            SELECT 1
              FROM app.staff_members sm
              JOIN app.organizations o ON o.id = sm.organization_id
             WHERE sm.phone_e164 = p_phone AND sm.state IN ('active', 'invited')
               AND (NOT o.is_demo OR EXISTS (SELECT 1 FROM app.review_phones rp WHERE rp.phone_e164 = p_phone))
               AND (EXISTS (
                      SELECT 1 FROM app.staff_role_grants g
                       WHERE g.organization_id = sm.organization_id AND g.staff_id = sm.id
                         AND g.revoked_at IS NULL
                         AND app.staff_access_on(sm.id, g.branch_id))
                    OR NOT EXISTS (
                      SELECT 1 FROM app.staff_role_grants g
                       WHERE g.organization_id = sm.organization_id AND g.staff_id = sm.id
                         AND g.revoked_at IS NULL))))
$$;

-- 5. app.me_branches ----------------------------------------------------------------------------------------------------
-- As in 20261117000100, plus: staff_side keeps only the branches whose access is on; off_side lists the branches where the
-- person holds a live grant but access is off, and joins all_branches so the entry stays; staff_access_off is on every
-- entry. An off entry has no staff_roles beyond the empty list, no staff_id, no display name and no role_permissions.
CREATE OR REPLACE FUNCTION app.me_branches() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_account   uuid := app.ctx_account();
  v_session   uuid := app.ctx_session();
  v_result    jsonb;
BEGIN
  IF v_account IS NULL OR v_session IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED';
  END IF;
  -- Same fence as actor_session_ok(), except that a recovery-locked account may still read /me.
  PERFORM 1
    FROM app.session_access s
    JOIN app.app_accounts a ON a.id = s.account_id
   WHERE s.id = v_session
     AND s.account_id = v_account
     AND s.state = 'valid'
     AND s.expires_at > pg_catalog.now()
     AND s.security_epoch = a.security_epoch;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'UNAUTHENTICATED';
  END IF;

  WITH member_side AS (
    SELECT b.branch_id,
           CASE WHEN pg_catalog.bool_or(b.revoked_at IS NULL) THEN 'admitted' ELSE 'revoked' END AS admission,
           (pg_catalog.array_agg(b.member_id) FILTER (WHERE b.revoked_at IS NULL))[1] AS member_id
      FROM app.member_auth_bindings b
     WHERE b.account_id = v_account
     GROUP BY b.branch_id
  ),
  pending AS (
    SELECT DISTINCT e.branch_id
      FROM app.admission_events e
     WHERE e.account_id = v_account
       AND e.event_kind = 'pending_check'
       AND NOT EXISTS (SELECT 1 FROM app.member_auth_bindings b2
                        WHERE b2.account_id = v_account AND b2.branch_id = e.branch_id)
       AND e.created_at = (SELECT pg_catalog.max(e2.created_at) FROM app.admission_events e2
                            WHERE e2.account_id = v_account AND e2.branch_id = e.branch_id)
  ),
  staff_side AS (
    SELECT g.branch_id, pg_catalog.array_agg(DISTINCT g.role ORDER BY g.role) AS roles,
           (pg_catalog.array_agg(sm.id ORDER BY sm.id))[1] AS staff_id,
           (pg_catalog.array_agg(app.shown_name(sm.name_he, sm.name_en) ORDER BY sm.id))[1] AS staff_display_name
      FROM app.staff_members sm
      JOIN app.staff_role_grants g ON g.organization_id = sm.organization_id AND g.staff_id = sm.id
     WHERE sm.account_id = v_account
       AND sm.state = 'active'
       AND g.revoked_at IS NULL
       AND g.can_read
       AND app.staff_access_on(sm.id, g.branch_id)
     GROUP BY g.branch_id
  ),
  off_side AS (
    SELECT DISTINCT g.branch_id
      FROM app.staff_members sm
      JOIN app.staff_role_grants g ON g.organization_id = sm.organization_id AND g.staff_id = sm.id
     WHERE sm.account_id = v_account
       AND sm.state = 'active'
       AND g.revoked_at IS NULL
       AND g.can_read
       AND NOT app.staff_access_on(sm.id, g.branch_id)
  ),
  role_perms AS (
    SELECT ss.branch_id,
           pg_catalog.jsonb_agg(
             pg_catalog.jsonb_build_object(
               'role', r.role,
               'permissions', COALESCE(
                 (SELECT pg_catalog.jsonb_agg(rp.permission ORDER BY rp.permission COLLATE "C")
                    FROM app.role_permissions rp WHERE rp.role = r.role),
                 '[]'::jsonb))
             ORDER BY r.role) AS role_permissions
      FROM staff_side ss
      CROSS JOIN LATERAL pg_catalog.unnest(ss.roles) AS r(role)
     GROUP BY ss.branch_id
  ),
  all_branches AS (
    SELECT branch_id FROM member_side
    UNION SELECT branch_id FROM pending
    UNION SELECT branch_id FROM staff_side
    UNION SELECT branch_id FROM off_side
  )
  SELECT COALESCE(pg_catalog.jsonb_agg(
           pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object(
             'branch_id', ab.branch_id,
             'admission', COALESCE(ms.admission, CASE WHEN p.branch_id IS NOT NULL THEN 'pending' END),
             'member_id', ms.member_id,
             'member_active', CASE WHEN ms.member_id IS NOT NULL THEN
                app.member_active_on(
                  ms.member_id,
                  (pg_catalog.now() AT TIME ZONE (SELECT br.timezone FROM app.branches br
                                                   WHERE br.id = ab.branch_id))::date)
              END,
             'member_display_name', (SELECT app.shown_name(c.name_he, c.name_en)
                                       FROM app.member_records mr
                                       JOIN app.customers c
                                         ON c.organization_id = mr.organization_id AND c.id = mr.customer_id
                                      WHERE mr.id = ms.member_id),
             'staff_roles', pg_catalog.to_jsonb(COALESCE(ss.roles, ARRAY[]::text[])),
             'staff_id', ss.staff_id,
             'staff_display_name', ss.staff_display_name,
             'role_permissions', rps.role_permissions,
             'staff_access_off', os.branch_id IS NOT NULL
           )) ORDER BY ab.branch_id), '[]'::jsonb)
    INTO v_result
    FROM all_branches ab
    LEFT JOIN member_side ms ON ms.branch_id = ab.branch_id
    LEFT JOIN pending p ON p.branch_id = ab.branch_id
    LEFT JOIN staff_side ss ON ss.branch_id = ab.branch_id
    LEFT JOIN off_side os ON os.branch_id = ab.branch_id
    LEFT JOIN role_perms rps ON rps.branch_id = ab.branch_id;
  RETURN v_result;
END
$$;
REVOKE ALL ON FUNCTION app.me_branches() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.me_branches() TO app_api;

-- 6. The provider guard -------------------------------------------------------------------------------------------------
-- Raises PROVIDER_ACCESS_OFF when the staff member's access to the branch is off. The staff row is share-locked first, so a
-- booking that commits after a switch-off sees the off row (the lock waits for that switch, and READ COMMITTED reads the
-- table afresh); the switch itself must update the staff row before it inserts the off row, which takes the conflicting
-- lock. DEFINER: a staff session cannot read other staff rows.
CREATE OR REPLACE FUNCTION app.require_provider_access_on(p_staff uuid, p_branch uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  PERFORM 1 FROM app.staff_members sm WHERE sm.id = p_staff FOR SHARE;
  IF NOT app.staff_access_on(p_staff, p_branch) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'PROVIDER_ACCESS_OFF';
  END IF;
END
$$;
REVOKE ALL ON FUNCTION app.require_provider_access_on(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.require_provider_access_on(uuid, uuid) TO app_api;

CREATE OR REPLACE FUNCTION app.guard_appointment_provider_access() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  PERFORM app.require_provider_access_on(NEW.provider_staff_id, NEW.branch_id);
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION app.guard_appointment_provider_access() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.guard_appointment_provider_access() TO app_api;

CREATE OR REPLACE FUNCTION app.guard_tour_giver_access() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  PERFORM app.require_provider_access_on(NEW.giver_staff_id, NEW.branch_id);
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION app.guard_tour_giver_access() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.guard_tour_giver_access() TO app_api;

-- A new confirmed row, or a confirmed row whose provider or time changes. A cancel changes neither, and a hand-off to an
-- on provider passes the check on the new provider.
DROP TRIGGER IF EXISTS appointments_provider_access_insert ON app.appointments;
CREATE TRIGGER appointments_provider_access_insert BEFORE INSERT ON app.appointments
  FOR EACH ROW WHEN (NEW.status = 'confirmed') EXECUTE FUNCTION app.guard_appointment_provider_access();
DROP TRIGGER IF EXISTS appointments_provider_access_update ON app.appointments;
CREATE TRIGGER appointments_provider_access_update BEFORE UPDATE OF starts_at, ends_at, provider_staff_id ON app.appointments
  FOR EACH ROW WHEN (
    NEW.status = 'confirmed'
    AND (OLD.starts_at, OLD.ends_at, OLD.provider_staff_id)
        IS DISTINCT FROM (NEW.starts_at, NEW.ends_at, NEW.provider_staff_id))
  EXECUTE FUNCTION app.guard_appointment_provider_access();

DROP TRIGGER IF EXISTS tours_access_insert ON app.tours;
CREATE TRIGGER tours_access_insert BEFORE INSERT ON app.tours
  FOR EACH ROW WHEN (NEW.status = 'confirmed') EXECUTE FUNCTION app.guard_tour_giver_access();
DROP TRIGGER IF EXISTS tours_access_update ON app.tours;
CREATE TRIGGER tours_access_update BEFORE UPDATE OF starts_at, ends_at, giver_staff_id ON app.tours
  FOR EACH ROW WHEN (
    NEW.status = 'confirmed'
    AND (OLD.starts_at, OLD.ends_at, OLD.giver_staff_id)
        IS DISTINCT FROM (NEW.starts_at, NEW.ends_at, NEW.giver_staff_id))
  EXECUTE FUNCTION app.guard_tour_giver_access();
