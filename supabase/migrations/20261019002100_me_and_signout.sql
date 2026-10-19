-- Account endpoints (plan 2, Task 9). Spec: docs/pilot/DATA_MODEL_AND_API.md section 5.2.
-- No table changes: app_accounts already holds preferred_language, form_of_address and version.
-- Two SECURITY DEFINER functions, because the caller (app_api) may not read branch-scoped tables from the account
-- role and may not touch the auth schema. Both take the account and session from the verified context, never from
-- an argument, so a caller can only ever see or end its own.

-- app.me_branches(): the caller's own branches for GET /me. One entry per branch, built from the caller's own
-- member bindings, staff grants and latest pending admission check. Never returns an organization id, another
-- account's data or anything from the phone registry.
CREATE FUNCTION app.me_branches() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_account   uuid := app.ctx_account();
  v_session   uuid := app.ctx_session();
  v_assurance text;
  v_result    jsonb;
BEGIN
  IF v_account IS NULL OR v_session IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED';
  END IF;
  -- Same fence as actor_session_ok(), except that a recovery-locked account may still read /me.
  SELECT s.staff_assurance INTO v_assurance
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
             'staff_roles', pg_catalog.to_jsonb(COALESCE(ss.roles, ARRAY[]::text[])),
             'staff_step_up_required', ss.branch_id IS NOT NULL AND v_assurance = 'none'
           )) ORDER BY ab.branch_id), '[]'::jsonb)
    INTO v_result
    FROM all_branches ab
    LEFT JOIN member_side ms ON ms.branch_id = ab.branch_id
    LEFT JOIN pending p ON p.branch_id = ab.branch_id
    LEFT JOIN staff_side ss ON ss.branch_id = ab.branch_id;
  RETURN v_result;
END
$$;

-- app.sign_out_current_session(): ends the caller's own session. It revokes the session_access row and deletes the
-- matching auth.sessions row in one transaction, so a token that outlives the revoke (clock skew, an access token
-- still within its lifetime) is refused by the live-session check as well, and the refresh token dies with the row.
CREATE FUNCTION app.sign_out_current_session() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_account uuid := app.ctx_account();
  v_session uuid := app.ctx_session();
BEGIN
  IF v_account IS NULL OR v_session IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED';
  END IF;
  UPDATE app.session_access
     SET state = 'revoked'
   WHERE id = v_session AND account_id = v_account AND state = 'valid';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'UNAUTHENTICATED';
  END IF;
  DELETE FROM auth.sessions WHERE id = v_session AND user_id = v_account;
END
$$;

REVOKE ALL ON FUNCTION app.me_branches() FROM PUBLIC;
REVOKE ALL ON FUNCTION app.sign_out_current_session() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.me_branches() TO app_api;
GRANT EXECUTE ON FUNCTION app.sign_out_current_session() TO app_api;
