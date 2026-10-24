-- Couples (plan 15): the unlink check. A couple with a future confirmed couples session is not unlinked
-- (COUPLE_HAS_FUTURE_SESSIONS). A consultant's appointments_select shows only the sessions it booked, so the check reads
-- as the definer; only whether such a session exists leaves it, and only for the roles that unlink (consultant, manager).
CREATE FUNCTION app.couple_has_future_sessions(p_couple_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT app.actor_is_staff(true) AND app.ctx_role() IN ('consultant', 'manager')
     AND EXISTS (
       SELECT 1 FROM app.appointments a
        WHERE a.organization_id = app.ctx_org() AND a.branch_id = app.ctx_branch()
          AND a.couple_id = p_couple_id AND a.kind = 'couples_session' AND a.status = 'confirmed'
          AND a.starts_at > pg_catalog.now())
$$;
REVOKE ALL ON FUNCTION app.couple_has_future_sessions(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.couple_has_future_sessions(uuid) TO app_api;
