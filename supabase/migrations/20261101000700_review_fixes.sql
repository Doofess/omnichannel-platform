-- Plan 30 final-review fixes.
--
-- 1. app.link_staff_rows (D306): only an `active` row linked to a different account refuses the operation with
--    STAFF_PHONE_TAKEN. A `disabled` row linked to another account is skipped (no link, no conflict; it stays
--    disabled with its old account_id), so a recycled phone can be verified by its new holder. Body otherwise as in
--    20261101000600_staff_account_link.sql; the grants of that migration still apply (CREATE OR REPLACE keeps them).

CREATE OR REPLACE FUNCTION app.link_staff_rows(p_account uuid, p_phone text, p_org uuid) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  r        record;
  v_n      integer := 0;
  v_name   text;
BEGIN
  IF p_account IS NULL OR p_phone IS NULL THEN
    RETURN 0;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM app.app_accounts a
                  WHERE a.id = p_account AND a.verified_phone_e164 = p_phone AND a.access_state = 'enabled') THEN
    RETURN 0;
  END IF;
  FOR r IN
    SELECT sm.id, sm.organization_id, sm.account_id, sm.state
      FROM app.staff_members sm
     WHERE sm.phone_e164 = p_phone AND (p_org IS NULL OR sm.organization_id = p_org)
     ORDER BY sm.id
       FOR UPDATE
  LOOP
    IF r.account_id IS NOT NULL THEN
      -- Only an active row of another account is a conflict. A disabled ex-staff row keeps its old account_id and
      -- stays disabled; it must not stop the new holder of a recycled phone from verifying it.
      IF r.account_id <> p_account AND r.state = 'active' THEN
        RAISE EXCEPTION 'STAFF_PHONE_TAKEN';
      END IF;
      CONTINUE;
    END IF;
    IF r.state <> 'invited' THEN
      CONTINUE;
    END IF;
    BEGIN
      UPDATE app.staff_members SET account_id = p_account, state = 'active' WHERE id = r.id;
    EXCEPTION WHEN unique_violation THEN
      GET STACKED DIAGNOSTICS v_name = CONSTRAINT_NAME;
      IF v_name = 'staff_members_org_account_key' THEN
        RAISE EXCEPTION 'STAFF_PHONE_TAKEN';
      END IF;
      RAISE;
    END;
    -- One audit row per branch where the person holds a live grant (the branch managers read their branch's rows).
    -- No grant anywhere: no branch to file it under, so none is written. The payload carries no phone.
    INSERT INTO app.audit_log
      (organization_id, branch_id, subject_kind, subject_id, action, actor_user_id, actor_role, actor_session_id,
       before_redacted, after_redacted)
    SELECT r.organization_id, g.branch_id, 'staff', r.id, 'staff.linked', app.ctx_account(), 'system',
           app.ctx_session(), pg_catalog.jsonb_build_object('state', 'invited'),
           pg_catalog.jsonb_build_object('state', 'active', 'account_id', p_account)
      FROM (SELECT DISTINCT g2.branch_id FROM app.staff_role_grants g2
             WHERE g2.organization_id = r.organization_id AND g2.staff_id = r.id AND g2.revoked_at IS NULL) g;
    v_n := v_n + 1;
  END LOOP;
  RETURN v_n;
END
$$;
