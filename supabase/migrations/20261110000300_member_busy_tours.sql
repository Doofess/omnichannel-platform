-- A trainer who is also a receptionist (D407): a member's offered times leave out any time their assigned trainer gives a
-- tour. app.provider_busy is as in 20261110000100_tours.sql section 3, except that the tour arm now admits a member for
-- their assigned trainer, under the same condition as the appointment arm. The function returns start and end only, so
-- the member learns that the time is taken and nothing about the tour (no id, kind, giver detail or guest). Same signature,
-- so CREATE OR REPLACE; the REVOKE and GRANT are re-issued from that migration.
CREATE OR REPLACE FUNCTION app.provider_busy(p_provider_staff_id uuid, p_from timestamptz, p_to timestamptz)
RETURNS TABLE (starts_at timestamptz, ends_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT busy.starts_at, busy.ends_at
  FROM (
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
    UNION ALL
    SELECT t.starts_at, t.ends_at
    FROM app.tours t
    WHERE app.actor_session_ok()
      AND t.organization_id = app.ctx_org()
      AND t.branch_id = app.ctx_branch()
      AND t.giver_staff_id = p_provider_staff_id
      AND t.status = 'confirmed'
      AND t.starts_at < p_to
      AND t.ends_at > p_from
      AND (
        (app.ctx_role() = 'member' AND p_provider_staff_id = app.actor_assigned_trainer())
        OR app.actor_is_staff()
      )
  ) busy
  ORDER BY busy.starts_at
$$;
REVOKE ALL ON FUNCTION app.provider_busy(uuid, timestamptz, timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.provider_busy(uuid, timestamptz, timestamptz) TO app_api;
