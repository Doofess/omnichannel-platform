-- L12 (D435): /me also returns the member's own name (app.customers.display_name) in each branch entry, so the app can
-- greet the member by name. Same function as 20261101000100; only 'member_display_name' is new. jsonb_strip_nulls
-- drops it when there is no live member binding.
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
           (pg_catalog.array_agg(sm.display_name ORDER BY sm.id))[1] AS staff_display_name
      FROM app.staff_members sm
      JOIN app.staff_role_grants g ON g.organization_id = sm.organization_id AND g.staff_id = sm.id
     WHERE sm.account_id = v_account
       AND sm.state = 'active'
       AND g.revoked_at IS NULL
       AND g.can_read
     GROUP BY g.branch_id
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
             'member_display_name', (SELECT c.display_name
                                       FROM app.member_records mr
                                       JOIN app.customers c
                                         ON c.organization_id = mr.organization_id AND c.id = mr.customer_id
                                      WHERE mr.id = ms.member_id),
             'staff_roles', pg_catalog.to_jsonb(COALESCE(ss.roles, ARRAY[]::text[])),
             'staff_id', ss.staff_id,
             'staff_display_name', ss.staff_display_name,
             'role_permissions', rps.role_permissions
           )) ORDER BY ab.branch_id), '[]'::jsonb)
    INTO v_result
    FROM all_branches ab
    LEFT JOIN member_side ms ON ms.branch_id = ab.branch_id
    LEFT JOIN pending p ON p.branch_id = ab.branch_id
    LEFT JOIN staff_side ss ON ss.branch_id = ab.branch_id
    LEFT JOIN role_perms rps ON rps.branch_id = ab.branch_id;
  RETURN v_result;
END
$$;

REVOKE ALL ON FUNCTION app.me_branches() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.me_branches() TO app_api;
