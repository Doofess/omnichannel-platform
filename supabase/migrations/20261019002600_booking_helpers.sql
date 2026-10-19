-- Booking read helpers (plan 3, Task 4). Three SECURITY DEFINER functions for reads that RLS withholds on purpose.
-- Every one takes the actor from the verified context (never from an argument), re-checks the session, and returns
-- only the narrow columns the API needs: no appointment ids, no member fields, no organization id.

-- app.provider_busy(): the confirmed busy ranges of one provider in the context branch that overlap [p_from, p_to).
-- A member may ask only about its own live assigned trainer (members cannot read other members' appointments, X5);
-- staff need a live branch grant. Anyone else, and a dead session, get no rows.
CREATE FUNCTION app.provider_busy(p_provider_staff_id uuid, p_from timestamptz, p_to timestamptz)
RETURNS TABLE (starts_at timestamptz, ends_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT a.starts_at, a.ends_at
  FROM app.appointments a
  WHERE app.actor_session_ok()
    AND a.organization_id = app.ctx_org()
    AND a.branch_id = app.ctx_branch()
    AND a.provider_staff_id = p_provider_staff_id
    AND a.status = 'confirmed'
    AND a.starts_at < p_to
    AND a.ends_at > p_from
    AND (
      (app.ctx_role() = 'member' AND p_provider_staff_id = app.actor_assigned_trainer())
      OR app.actor_is_staff()
    )
  ORDER BY a.starts_at
$$;

-- app.member_provider_directory(): for the member role only, the providers the member may be shown: its live
-- assigned trainer (with that trainer's minimum notice) and the providers of the member's own appointments.
-- Members cannot read staff_members, provider_profiles or trainer_settings under RLS.
CREATE FUNCTION app.member_provider_directory()
RETURNS TABLE (staff_id uuid, display_name text, profile_id uuid, provider_kind text, enabled boolean,
               assigned boolean, min_notice_hours integer)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  WITH me AS (
    SELECT app.actor_member_id() AS member_id, app.actor_assigned_trainer() AS trainer_id
    WHERE app.ctx_role() = 'member' AND app.actor_session_ok()
  ),
  pairs AS (
    SELECT me.trainer_id AS pair_staff_id,
           (SELECT pp.id FROM app.provider_profiles pp
             WHERE pp.organization_id = app.ctx_org() AND pp.branch_id = app.ctx_branch()
               AND pp.staff_id = me.trainer_id AND pp.provider_kind = 'trainer') AS pair_profile_id
    FROM me WHERE me.trainer_id IS NOT NULL
    UNION
    SELECT a.provider_staff_id, a.provider_profile_id
    FROM app.appointments a
    JOIN me ON me.member_id = a.member_id
    WHERE a.organization_id = app.ctx_org() AND a.branch_id = app.ctx_branch()
  )
  SELECT sm.id, sm.display_name, pp.id, pp.provider_kind, pp.enabled,
         COALESCE(sm.id = me.trainer_id, false),
         CASE WHEN sm.id = me.trainer_id THEN ts.min_notice_hours::integer END
  FROM pairs p
  CROSS JOIN me
  JOIN app.staff_members sm ON sm.organization_id = app.ctx_org() AND sm.id = p.pair_staff_id
  LEFT JOIN app.provider_profiles pp ON pp.id = p.pair_profile_id
  LEFT JOIN app.trainer_settings ts ON ts.organization_id = sm.organization_id AND ts.staff_id = sm.id
  ORDER BY sm.display_name, sm.id, pp.provider_kind
$$;

-- app.actor_branches(): the branches of the caller's own account for GET /branches (an account-level route with no
-- context branch, so RLS shows no branch): branches with a live member binding, or with a live staff read grant of
-- an active staff member. Pending and revoked admissions are not listed. Only the Branch projection's columns.
CREATE FUNCTION app.actor_branches()
RETURNS TABLE (id uuid, name_he text, name_en text, timezone text, whatsapp_phone_e164 text)
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF app.ctx_account() IS NULL OR app.ctx_session() IS NULL OR NOT app.actor_session_ok() THEN
    RAISE EXCEPTION 'UNAUTHENTICATED';
  END IF;
  RETURN QUERY
  SELECT br.id, br.name_he, br.name_en, br.timezone, br.whatsapp_phone_e164
  FROM app.branches br
  WHERE EXISTS (
          SELECT 1 FROM app.member_auth_bindings b
          WHERE b.account_id = app.ctx_account() AND b.branch_id = br.id AND b.revoked_at IS NULL)
     OR EXISTS (
          SELECT 1
          FROM app.staff_members sm
          JOIN app.staff_role_grants g ON g.organization_id = sm.organization_id AND g.staff_id = sm.id
          WHERE sm.account_id = app.ctx_account() AND sm.state = 'active'
            AND g.branch_id = br.id AND g.revoked_at IS NULL AND g.can_read)
  ORDER BY br.name_he, br.id;
END
$$;

REVOKE ALL ON FUNCTION app.provider_busy(uuid, timestamptz, timestamptz) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.member_provider_directory() FROM PUBLIC;
REVOKE ALL ON FUNCTION app.actor_branches() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.provider_busy(uuid, timestamptz, timestamptz) TO app_api;
GRANT EXECUTE ON FUNCTION app.member_provider_directory() TO app_api;
GRANT EXECUTE ON FUNCTION app.actor_branches() TO app_api;
