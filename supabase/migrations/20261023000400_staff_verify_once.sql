-- D202: staff verify their phone once, like members. The per-session SMS step-up is gone. Staff authority now
-- depends on the account's verified phone equalling the phone a manager recorded for the staff member (D167),
-- checked on every request, so changing the recorded phone stops every live session at once.
-- session_access.staff_assurance, its passkey value and the 'staff_step_up' challenge purpose stay in the schema,
-- unused by role checks (passkeys remain optional, D096/D160).

-- True when the actor's active staff row records the same phone as the account's verified phone.
CREATE FUNCTION app.actor_staff_phone_ok() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE(
    (SELECT sm.phone_e164 IS NOT NULL
        AND a.verified_phone_e164 IS NOT NULL
        AND sm.phone_e164 = a.verified_phone_e164
       FROM app.staff_members sm
       JOIN app.app_accounts a ON a.id = sm.account_id
      WHERE sm.id = app.actor_staff_id()),
    false)
$$;

-- As in 20261019001300, with the staff_assurance clause replaced by the phone check.
CREATE OR REPLACE FUNCTION app.actor_has_role(p_role text, p_write boolean DEFAULT false) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE(
    app.ctx_role() = p_role
    AND app.actor_session_ok()
    AND app.actor_staff_phone_ok()
    AND EXISTS (
      SELECT 1 FROM app.staff_role_grants g
      WHERE g.organization_id = app.ctx_org()
        AND g.branch_id = app.ctx_branch()
        AND g.staff_id = app.actor_staff_id()
        AND g.role = p_role
        AND g.revoked_at IS NULL
        AND g.can_read
        AND (NOT p_write OR g.can_write)
    ),
    false)
$$;

-- As in 20261019002100, without the staff_step_up_required key and its session_access lookup. Same session fence.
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
    SELECT g.branch_id, pg_catalog.array_agg(DISTINCT g.role ORDER BY g.role) AS roles
      FROM app.staff_members sm
      JOIN app.staff_role_grants g ON g.organization_id = sm.organization_id AND g.staff_id = sm.id
     WHERE sm.account_id = v_account
       AND sm.state = 'active'
       AND g.revoked_at IS NULL
       AND g.can_read
     GROUP BY g.branch_id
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
                (SELECT m.active FROM app.member_records m WHERE m.branch_id = ab.branch_id AND m.id = ms.member_id)
              END,
             'staff_roles', pg_catalog.to_jsonb(COALESCE(ss.roles, ARRAY[]::text[]))
           )) ORDER BY ab.branch_id), '[]'::jsonb)
    INTO v_result
    FROM all_branches ab
    LEFT JOIN member_side ms ON ms.branch_id = ab.branch_id
    LEFT JOIN pending p ON p.branch_id = ab.branch_id
    LEFT JOIN staff_side ss ON ss.branch_id = ab.branch_id;
  RETURN v_result;
END
$$;

DROP FUNCTION app.complete_staff_step_up(uuid);

REVOKE ALL ON FUNCTION app.actor_staff_phone_ok() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.actor_staff_phone_ok() TO app_api;
