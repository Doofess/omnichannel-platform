-- D500: each branch keeps a member pool and a staff pool of phone numbers; a number is in one, never both (revises D473
-- from one organization to one branch).
--
--   * Live member of branch B: a member_records row of B with admission_state <> 'revoked' and hidden_at IS NULL.
--   * In B's staff pool: a staff_members row with state <> 'disabled' and that phone, holding a live grant in B
--     (revoked_at IS NULL), with no staff_branch_access_off row for (staff, B) (D499). Other branches never count.
--   * app.guard_phone_one_kind is the final word (D157). It fires on member rows, staff rows, staff grants and the D499
--     access-off rows, and takes the per-phone advisory lock first on every path.
--   * app.member_hide_for_staff hides a client card (hidden_at, hidden_staff_id, active = false); app.member_restore brings
--     it back and shifts the package expiry by the paused days.
--   * app.actor_member_id, app.sign_in_code_eligible and app.me_branches leave a hidden card out.
--   * app.import_collisions counts the staff pool of the context branch only.

-- 1. The data check. Per branch, pairs of a live member and a staff-pool entry for one phone. The message carries a count
-- and never a phone. (hidden_at does not exist yet: no card is hidden.)
DO $$
DECLARE
  v_pairs bigint;
BEGIN
  SELECT pg_catalog.count(*) INTO v_pairs
    FROM app.member_records m
    JOIN app.staff_members s ON s.organization_id = m.organization_id AND s.phone_e164 = m.phone_e164
    JOIN app.staff_role_grants g ON g.organization_id = s.organization_id AND g.staff_id = s.id AND g.branch_id = m.branch_id
   WHERE m.admission_state <> 'revoked'
     AND s.state <> 'disabled'
     AND g.revoked_at IS NULL
     AND NOT EXISTS (SELECT 1 FROM app.staff_branch_access_off o WHERE o.staff_id = s.id AND o.branch_id = m.branch_id);
  IF v_pairs > 0 THEN
    RAISE EXCEPTION 'PHONE_POOL_CONFLICT_IN_DATA: % pairs', v_pairs;
  END IF;
END
$$;

-- 2. The columns. A hidden card keeps every other column as it was.
ALTER TABLE app.member_records
  ADD COLUMN hidden_at       timestamptz,
  ADD COLUMN hidden_staff_id uuid,
  ADD CONSTRAINT member_records_hidden_pair_check CHECK ((hidden_at IS NULL) = (hidden_staff_id IS NULL)),
  ADD CONSTRAINT member_records_hidden_staff_fk FOREIGN KEY (organization_id, hidden_staff_id)
    REFERENCES app.staff_members (organization_id, id);
CREATE INDEX member_records_hidden_staff_idx ON app.member_records (organization_id, hidden_staff_id)
  WHERE hidden_staff_id IS NOT NULL;

-- 3. The guard. The lock is taken as every phone path takes it (re-entrant); the check is a separate statement after the
-- lock, so under READ COMMITTED it sees a competing transaction's commit.
CREATE OR REPLACE FUNCTION app.guard_phone_one_kind() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_phone text;
  v_state text;
  v_staff uuid;
  v_branch uuid;
  v_live boolean;
  v_was_live boolean := false;
BEGIN
  IF TG_TABLE_NAME = 'member_records' THEN
    v_live := NEW.admission_state <> 'revoked' AND NEW.hidden_at IS NULL;
    IF TG_OP = 'UPDATE' THEN
      v_was_live := OLD.admission_state <> 'revoked' AND OLD.hidden_at IS NULL;
    END IF;
    -- A revoked or hidden card holds no number against the staff pool.
    IF NOT v_live THEN
      RETURN NEW;
    END IF;
    -- An update that neither changes the phone nor brings the card back to life has nothing to check.
    IF TG_OP = 'UPDATE' AND v_was_live AND NEW.phone_e164 IS NOT DISTINCT FROM OLD.phone_e164 THEN
      RETURN NEW;
    END IF;
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('phone:' || NEW.phone_e164, 0));
    IF EXISTS (SELECT 1
                 FROM app.staff_members s
                 JOIN app.staff_role_grants g ON g.organization_id = s.organization_id AND g.staff_id = s.id
                WHERE s.organization_id = NEW.organization_id
                  AND s.phone_e164 = NEW.phone_e164
                  AND s.state <> 'disabled'
                  AND g.branch_id = NEW.branch_id
                  AND g.revoked_at IS NULL
                  AND app.staff_access_on(s.id, g.branch_id)) THEN
      RAISE EXCEPTION 'PHONE_IS_STAFF';
    END IF;
    RETURN NEW;
  END IF;

  IF TG_TABLE_NAME = 'staff_members' THEN
    v_live := NEW.state <> 'disabled';
    IF TG_OP = 'UPDATE' THEN
      v_was_live := OLD.state <> 'disabled';
    END IF;
    IF NOT v_live THEN
      RETURN NEW;
    END IF;
    IF TG_OP = 'UPDATE' AND v_was_live AND NEW.phone_e164 IS NOT DISTINCT FROM OLD.phone_e164 THEN
      RETURN NEW;
    END IF;
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('phone:' || NEW.phone_e164, 0));
    -- The staff row is in the pool of every branch where it holds a live grant with access on.
    IF EXISTS (SELECT 1
                 FROM app.staff_role_grants g
                 JOIN app.member_records m
                   ON m.organization_id = g.organization_id AND m.branch_id = g.branch_id
                      AND m.phone_e164 = NEW.phone_e164
                WHERE g.organization_id = NEW.organization_id
                  AND g.staff_id = NEW.id
                  AND g.revoked_at IS NULL
                  AND app.staff_access_on(g.staff_id, g.branch_id)
                  AND m.admission_state <> 'revoked'
                  AND m.hidden_at IS NULL) THEN
      RAISE EXCEPTION 'PHONE_IS_CLIENT';
    END IF;
    RETURN NEW;
  END IF;

  -- staff_role_grants (a live grant arriving or coming back) and staff_branch_access_off (access turned on by deleting
  -- the row): the staff member's phone enters the staff pool of one branch.
  IF TG_TABLE_NAME = 'staff_role_grants' THEN
    IF TG_OP = 'UPDATE' AND OLD.revoked_at IS NULL THEN
      RETURN NEW;
    END IF;
    v_staff := NEW.staff_id;
    v_branch := NEW.branch_id;
  ELSE
    v_staff := OLD.staff_id;
    v_branch := OLD.branch_id;
  END IF;

  SELECT s.phone_e164, s.state INTO v_phone, v_state FROM app.staff_members s WHERE s.id = v_staff;
  IF NOT FOUND OR v_phone IS NULL OR v_state = 'disabled' THEN
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('phone:' || v_phone, 0));

  IF TG_TABLE_NAME = 'staff_role_grants' THEN
    -- The grant is not in the pool while this staff member's access to the branch is off.
    IF NOT app.staff_access_on(v_staff, v_branch) THEN
      RETURN NEW;
    END IF;
  ELSE
    -- Turning access on: only a staff member with a live grant in the branch enters its pool.
    IF NOT EXISTS (SELECT 1 FROM app.staff_role_grants g
                    WHERE g.staff_id = v_staff AND g.branch_id = v_branch AND g.revoked_at IS NULL) THEN
      RETURN OLD;
    END IF;
  END IF;

  IF EXISTS (SELECT 1 FROM app.member_records m
              WHERE m.branch_id = v_branch
                AND m.phone_e164 = v_phone
                AND m.admission_state <> 'revoked'
                AND m.hidden_at IS NULL) THEN
    RAISE EXCEPTION 'PHONE_IS_CLIENT';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END
$$;

COMMENT ON FUNCTION app.guard_phone_one_kind() IS
  'D500: one phone is in a branch''s member pool or its staff pool, never both (revises D473 from organization to branch).';

-- 4. The triggers. member_records_phone_one_kind also fires on hidden_at (a card coming back is checked like a new one);
-- staff_members_phone_one_kind is unchanged and keeps its name. They sort after the existing guards of each table.
DROP TRIGGER IF EXISTS member_records_phone_one_kind ON app.member_records;
CREATE TRIGGER member_records_phone_one_kind
  BEFORE INSERT OR UPDATE OF phone_e164, admission_state, hidden_at ON app.member_records
  FOR EACH ROW WHEN (NEW.phone_e164 IS NOT NULL)
  EXECUTE FUNCTION app.guard_phone_one_kind();

DROP TRIGGER IF EXISTS staff_role_grants_phone_one_kind ON app.staff_role_grants;
CREATE TRIGGER staff_role_grants_phone_one_kind
  BEFORE INSERT OR UPDATE OF revoked_at ON app.staff_role_grants
  FOR EACH ROW WHEN (NEW.revoked_at IS NULL)
  EXECUTE FUNCTION app.guard_phone_one_kind();

DROP TRIGGER IF EXISTS staff_branch_access_off_phone_one_kind ON app.staff_branch_access_off;
CREATE TRIGGER staff_branch_access_off_phone_one_kind
  BEFORE DELETE ON app.staff_branch_access_off
  FOR EACH ROW EXECUTE FUNCTION app.guard_phone_one_kind();

-- 5. Hide a client card for a staff member (the move to the staff pool). The caller is a staff admin of the context
-- branch (staff.admin) or may switch access (staff.access); the card must be in that branch. A card that is already
-- hidden is left as it is. DEFINER: a manager may not write member_records columns directly, and the guards on them
-- judge current_user = 'app_api'.
CREATE FUNCTION app.member_hide_for_staff(p_member uuid, p_staff uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_phone text;
  v_active boolean;
  v_hidden timestamptz;
BEGIN
  IF NOT (app.actor_can('staff.admin') OR app.actor_can('staff.access')) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'FORBIDDEN';
  END IF;
  SELECT m.phone_e164 INTO v_phone
    FROM app.member_records m
   WHERE m.id = p_member AND m.organization_id = app.ctx_org() AND m.branch_id = app.ctx_branch();
  IF NOT FOUND OR NOT EXISTS (SELECT 1 FROM app.staff_members s
                               WHERE s.id = p_staff AND s.organization_id = app.ctx_org()) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'NOT_FOUND';
  END IF;

  -- The lock order of the phone paths: the phone lock, then the member row.
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('phone:' || v_phone, 0));
  SELECT m.active, m.hidden_at INTO v_active, v_hidden
    FROM app.member_records m WHERE m.id = p_member FOR UPDATE;
  IF v_hidden IS NOT NULL THEN
    RETURN;
  END IF;

  UPDATE app.member_records
     SET hidden_at = pg_catalog.now(), hidden_staff_id = p_staff, active = false, activity_changed_at = pg_catalog.now()
   WHERE id = p_member;

  INSERT INTO app.audit_log
    (organization_id, branch_id, subject_kind, subject_id, action, actor_user_id, actor_staff_id, actor_role,
     actor_session_id, before_redacted, after_redacted)
  VALUES (app.ctx_org(), app.ctx_branch(), 'member', p_member, 'member.hidden_for_staff',
          app.ctx_account(), app.actor_staff_id(), app.ctx_role(), app.ctx_session(),
          pg_catalog.jsonb_build_object('active', v_active, 'hidden', false),
          pg_catalog.jsonb_build_object('active', false, 'hidden', true, 'hidden_staff_id', p_staff));
END
$$;
REVOKE ALL ON FUNCTION app.member_hide_for_staff(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.member_hide_for_staff(uuid, uuid) TO app_api;

-- 6. Restore a hidden card. The card comes back as it was and stays inactive. Every package that had not expired when the
-- pause began (expires_on on or after the hidden local date) moves later by the paused days (Asia/Jerusalem dates).
-- Returns the days added. The guard checks the number against the staff pool when hidden_at is cleared, so a card whose
-- number is staff again is refused with PHONE_IS_STAFF and nothing is written.
CREATE FUNCTION app.member_restore(p_member uuid) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_phone text;
  v_hidden timestamptz;
  v_from date;
  v_days integer;
BEGIN
  IF NOT app.actor_can('members.register') THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'FORBIDDEN';
  END IF;
  SELECT m.phone_e164 INTO v_phone
    FROM app.member_records m
   WHERE m.id = p_member AND m.organization_id = app.ctx_org() AND m.branch_id = app.ctx_branch();
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'NOT_FOUND';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('phone:' || v_phone, 0));
  SELECT m.hidden_at INTO v_hidden FROM app.member_records m WHERE m.id = p_member FOR UPDATE;
  IF v_hidden IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'NOT_FOUND';
  END IF;

  v_from := (v_hidden AT TIME ZONE 'Asia/Jerusalem')::date;
  v_days := GREATEST((pg_catalog.now() AT TIME ZONE 'Asia/Jerusalem')::date - v_from, 0);

  UPDATE app.member_records SET hidden_at = NULL, hidden_staff_id = NULL WHERE id = p_member;

  IF v_days > 0 THEN
    UPDATE app.workout_packages p
       SET expires_on = p.expires_on + v_days
     WHERE p.organization_id = app.ctx_org()
       AND p.branch_id = app.ctx_branch()
       AND p.member_id = p_member
       AND p.expires_on >= v_from;
  END IF;

  INSERT INTO app.audit_log
    (organization_id, branch_id, subject_kind, subject_id, action, actor_user_id, actor_staff_id, actor_role,
     actor_session_id, before_redacted, after_redacted)
  VALUES (app.ctx_org(), app.ctx_branch(), 'member', p_member, 'member.restored',
          app.ctx_account(), app.actor_staff_id(), app.ctx_role(), app.ctx_session(),
          pg_catalog.jsonb_build_object('hidden', true),
          pg_catalog.jsonb_build_object('hidden', false, 'active', false, 'days_added', v_days));
  RETURN v_days;
END
$$;
REVOKE ALL ON FUNCTION app.member_restore(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.member_restore(uuid) TO app_api;

-- 7. app.actor_member_id as in 20261019001300, plus: the card is not hidden.
CREATE OR REPLACE FUNCTION app.actor_member_id() RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT b.member_id
  FROM app.member_auth_bindings b
  JOIN app.member_records m
    ON m.organization_id = b.organization_id AND m.branch_id = b.branch_id AND m.id = b.member_id
  WHERE app.ctx_role() = 'member'
    AND app.actor_session_ok()
    AND b.organization_id = app.ctx_org()
    AND b.branch_id = app.ctx_branch()
    AND b.account_id = app.ctx_account()
    AND b.revoked_at IS NULL
    AND m.hidden_at IS NULL
$$;

-- 8. app.sign_in_code_eligible as in 20261122000100, plus: the member side needs a card that is not hidden.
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
             WHERE r.phone_e164 = p_phone AND m.admission_state = 'registered' AND m.hidden_at IS NULL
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

-- 9. app.me_branches as in 20261122000100, plus: a binding to a hidden card is left out of member_side, so the branch
-- shows no member part (and no pending one: the binding still exists for the pending check).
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
      JOIN app.member_records mr
        ON mr.organization_id = b.organization_id AND mr.branch_id = b.branch_id AND mr.id = b.member_id
     WHERE b.account_id = v_account
       AND mr.hidden_at IS NULL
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

-- 10. app.import_collisions as in 20261120000100, plus: the staff_phone arm counts only the staff pool of the context
-- branch (a live grant here, access on). Same signature and grants.
CREATE OR REPLACE FUNCTION app.import_collisions(
  p_batch uuid, p_row_numbers integer[], p_client_ids text[], p_phones text[])
RETURNS TABLE (row_number integer, field text, code text)
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
#variable_conflict use_column
DECLARE
  v_source text;
BEGIN
  IF NOT app.actor_is_operator() THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'FORBIDDEN';
  END IF;
  SELECT b.source_system INTO v_source
    FROM app.import_batches b
   WHERE b.id = p_batch AND b.organization_id = app.ctx_org() AND b.branch_id = app.ctx_branch();
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'NOT_FOUND';
  END IF;
  RETURN QUERY
    SELECT hits.row_number, hits.field, hits.code
      FROM (
        SELECT p_row_numbers[g.i] AS row_number, 'external_member_key'::text AS field, 'collision'::text AS code
          FROM pg_catalog.generate_subscripts(p_row_numbers, 1) AS g (i)
         WHERE p_client_ids[g.i] IS NOT NULL
           AND (EXISTS (SELECT 1 FROM app.customer_numbers cn
                         WHERE cn.organization_id = app.ctx_org() AND cn.client_number = p_client_ids[g.i])
                OR EXISTS (SELECT 1 FROM app.import_source_links l
                            WHERE l.organization_id = app.ctx_org() AND l.branch_id = app.ctx_branch()
                              AND l.source_system = v_source AND l.external_member_key = p_client_ids[g.i]))
        UNION
        SELECT p_row_numbers[g.i], 'phone_e164'::text, 'collision'::text
          FROM pg_catalog.generate_subscripts(p_row_numbers, 1) AS g (i)
         WHERE p_phones[g.i] IS NOT NULL
           AND (EXISTS (SELECT 1 FROM app.member_records m
                         WHERE m.organization_id = app.ctx_org() AND m.branch_id = app.ctx_branch()
                           AND m.phone_e164 = p_phones[g.i])
                OR EXISTS (SELECT 1 FROM app.phone_registry pr
                            WHERE pr.organization_id = app.ctx_org() AND pr.branch_id = app.ctx_branch()
                              AND pr.phone_e164 = p_phones[g.i]))
        UNION
        SELECT p_row_numbers[g.i], 'phone_e164'::text, 'staff_phone'::text
          FROM pg_catalog.generate_subscripts(p_row_numbers, 1) AS g (i)
         WHERE p_phones[g.i] IS NOT NULL
           AND EXISTS (SELECT 1
                         FROM app.staff_members s
                         JOIN app.staff_role_grants g2
                           ON g2.organization_id = s.organization_id AND g2.staff_id = s.id
                        WHERE s.organization_id = app.ctx_org()
                          AND s.phone_e164 = p_phones[g.i]
                          AND s.state <> 'disabled'
                          AND g2.branch_id = app.ctx_branch()
                          AND g2.revoked_at IS NULL
                          AND app.staff_access_on(s.id, g2.branch_id))
      ) AS hits
     ORDER BY hits.row_number, hits.field, hits.code;
END
$$;
