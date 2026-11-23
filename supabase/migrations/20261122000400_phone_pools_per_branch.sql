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
  v_locked_phone text;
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

  -- The phone was read before the lock: read it again, so a change that committed while this statement waited is not
  -- judged against the old number.
  SELECT s.phone_e164, s.state INTO v_locked_phone, v_state FROM app.staff_members s WHERE s.id = v_staff;
  IF v_locked_phone IS DISTINCT FROM v_phone THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'VERSION_CONFLICT';
  END IF;
  IF v_state = 'disabled' THEN
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  END IF;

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
  v_locked_phone text;
  v_active boolean;
  v_hidden timestamptz;
BEGIN
  IF NOT (app.actor_can('staff.admin') OR app.actor_can('staff.access')) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'FORBIDDEN';
  END IF;
  SELECT m.phone_e164 INTO v_phone
    FROM app.member_records m
   WHERE m.id = p_member AND m.organization_id = app.ctx_org() AND m.branch_id = app.ctx_branch();
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'NOT_FOUND';
  END IF;

  -- The lock order of the phone paths: the phone lock, then the member row. The phone was read before the lock, so it is
  -- read again after it.
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('phone:' || v_phone, 0));
  SELECT m.phone_e164, m.active, m.hidden_at INTO v_locked_phone, v_active, v_hidden
    FROM app.member_records m WHERE m.id = p_member FOR UPDATE;
  IF v_locked_phone IS DISTINCT FROM v_phone THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'VERSION_CONFLICT';
  END IF;

  -- The staff member is the person who takes the number: a staff row of this organization with the card's phone. (A
  -- person whose grants are all in other branches is the one a first grant here is about to bring in, so the branch of
  -- their grants is not asked.)
  IF NOT EXISTS (SELECT 1 FROM app.staff_members s
                  WHERE s.id = p_staff AND s.organization_id = app.ctx_org() AND s.phone_e164 = v_phone) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'NOT_FOUND';
  END IF;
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
-- pause began (expires_on on or after the hidden local date) moves later by the paused days (Asia/Jerusalem dates); a
-- couples purchase moves as a whole, both rows; when the partner's card is hidden too, only the days before the partner's
-- own pause began move it here (the partner's restore adds the rest), so overlapping pauses count once.
-- Returns the days added. The guard checks the number against the staff pool when hidden_at is cleared, so a card whose
-- number is staff again is refused with PHONE_IS_STAFF and nothing is written.
CREATE FUNCTION app.member_restore(p_member uuid) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_phone text;
  v_locked_phone text;
  v_hidden timestamptz;
  v_from date;
  v_days integer;
  v_acting text;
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
  SELECT m.phone_e164, m.hidden_at INTO v_locked_phone, v_hidden FROM app.member_records m WHERE m.id = p_member FOR UPDATE;
  IF v_locked_phone IS DISTINCT FROM v_phone THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'VERSION_CONFLICT';
  END IF;
  IF v_hidden IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'NOT_FOUND';
  END IF;

  v_from := (v_hidden AT TIME ZONE 'Asia/Jerusalem')::date;
  v_days := GREATEST((pg_catalog.now() AT TIME ZONE 'Asia/Jerusalem')::date - v_from, 0);

  UPDATE app.member_records SET hidden_at = NULL, hidden_staff_id = NULL WHERE id = p_member;

  IF v_days > 0 THEN
    -- guard_package_booking_update bounds a receptionist like a trainer (`used` by one, nothing else) by the acting role.
    -- The caller was checked above (members.register), and this is the one change of a package expiry that role may make
    -- here, so the guard sees no acting role for this statement only and the acting role is put back straight after.
    v_acting := pg_catalog.current_setting('app.acting_role', true);
    PERFORM pg_catalog.set_config('app.acting_role', '', true);
    -- A couples purchase (two rows with one couple_purchase_id) has one expiry (D218; a deferred check refuses two), and
    -- its couples sessions cannot be booked while one partner is hidden, so it pauses as a whole: the partner's row of
    -- every couples purchase shifted here moves by the same days, whether the partner's own card is hidden or not. One
    -- statement, so the subqueries see the dates before the shift.
    -- When the partner's card is hidden too, the two pauses overlap from the day the later one began. The partner's own
    -- restore adds the partner's whole pause, so this restore counts only the days before the partner's pause began
    -- (LEAST(v_days, GREATEST(0, partner hidden local date - v_from))), and the two restores together add the union of the
    -- two pauses, whichever restores first. Both rows of a purchase get the same number, so there is still one expiry.
    UPDATE app.workout_packages p
       SET expires_on = p.expires_on
             + CASE WHEN p.couple_purchase_id IS NULL THEN v_days
                    ELSE COALESCE(
                           (SELECT LEAST(v_days, GREATEST(0, (sm.hidden_at AT TIME ZONE 'Asia/Jerusalem')::date - v_from))
                              FROM app.workout_packages o
                              JOIN app.member_records sm
                                ON sm.organization_id = o.organization_id AND sm.branch_id = o.branch_id AND sm.id = o.member_id
                             WHERE o.organization_id = p.organization_id
                               AND o.couple_purchase_id = p.couple_purchase_id
                               AND o.member_id <> p_member
                               AND sm.hidden_at IS NOT NULL
                             LIMIT 1),
                           v_days)
               END
     WHERE p.organization_id = app.ctx_org()
       AND p.branch_id = app.ctx_branch()
       AND p.expires_on >= v_from
       AND (p.member_id = p_member
            OR (p.couple_purchase_id IS NOT NULL
                AND EXISTS (SELECT 1 FROM app.workout_packages o
                             WHERE o.organization_id = p.organization_id
                               AND o.couple_purchase_id = p.couple_purchase_id
                               AND o.member_id = p_member
                               AND o.expires_on >= v_from)));
    PERFORM pg_catalog.set_config('app.acting_role', COALESCE(v_acting, ''), true);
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

-- 10. Sign-in paths leave a hidden card out (D500: nobody sees or touches it). Each body is copied whole from its latest
-- definition; the changes are the hidden_at tests.
--   * app.admit_account (20261024000400): a hidden card is neither reported admitted nor bound; the answer is pending, as
--     for an unlisted phone, and an existing binding to it is not reported either.
--   * app.desk_requests_open (20261120000200): the member join skips a hidden card, so the receptionist sees no client.
--   * app.desk_sign_in_approve (20261109000100): a hidden card is not a current subject, so naming it raises
--     PHONE_NOT_REGISTERED.
CREATE OR REPLACE FUNCTION app.admit_account(p_branch_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_account  uuid := app.ctx_account();
  v_session  uuid := app.ctx_session();
  v_org      uuid;
  v_wa       text;
  v_acc      record;
  v_reg      record;
  v_member   record;
  v_bound    uuid;
  v_active   boolean;
  v_hidden   timestamptz;
BEGIN
  IF v_account IS NULL OR v_session IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED';
  END IF;

  -- 1. The caller. A live session of this account at its current epoch; the access state is judged under the lock.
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

  SELECT a.access_state, a.verified_phone_e164, a.phone_verified_at, a.phone_proof_revision
    INTO v_acc
    FROM app.app_accounts a
   WHERE a.id = v_account
     FOR UPDATE;

  IF v_acc.access_state = 'recovery_locked' THEN
    RAISE EXCEPTION 'RECOVERY_IN_PROGRESS';
  END IF;
  IF NOT app.actor_session_ok() THEN
    RAISE EXCEPTION 'UNAUTHENTICATED';
  END IF;
  IF v_acc.phone_verified_at IS NULL OR v_acc.verified_phone_e164 IS NULL THEN
    RAISE EXCEPTION 'PHONE_NOT_VERIFIED';
  END IF;

  -- 2. This account already holds a live binding in the branch: admitted again, nothing written. This is judged
  -- before the session's phone proof, because a desk approval (D201) binds the account without a fresh proof on
  -- the member's existing sessions.
  SELECT b.member_id INTO v_bound
    FROM app.member_auth_bindings b
   WHERE b.branch_id = p_branch_id
     AND b.account_id = v_account AND b.revoked_at IS NULL;
  IF FOUND THEN
    SELECT m.active, m.hidden_at INTO v_active, v_hidden
      FROM app.member_records m
     WHERE m.branch_id = p_branch_id AND m.id = v_bound;
    SELECT b.whatsapp_phone_e164 INTO v_wa FROM app.branches b WHERE b.id = p_branch_id;
    -- D500: a hidden card is not a sign-in. The answer is the one for an unlisted phone, and nothing is written.
    IF v_hidden IS NOT NULL THEN
      RETURN pg_catalog.jsonb_build_object('state', 'pending', 'branch_whatsapp_phone_e164', v_wa);
    END IF;
    RETURN pg_catalog.jsonb_build_object(
      'state', 'admitted', 'member_id', v_bound, 'member_active', v_active,
      'branch_whatsapp_phone_e164', v_wa);
  END IF;

  -- The proof must be the account's current one: on this session, or from the desk approval that produced it.
  IF NOT app.account_phone_proven() THEN
    RAISE EXCEPTION 'PHONE_NOT_VERIFIED';
  END IF;

  -- 3. Lock and look up. The organization comes from the branch.
  v_org := app.branch_org(p_branch_id);
  IF v_org IS NULL THEN
    RAISE EXCEPTION 'NOT_FOUND';
  END IF;
  SELECT b.whatsapp_phone_e164 INTO v_wa FROM app.branches b WHERE b.id = p_branch_id;

  SELECT r.id, r.member_id, r.revision
    INTO v_reg
    FROM app.phone_registry r
   WHERE r.organization_id = v_org
     AND r.branch_id = p_branch_id
     AND r.phone_e164 = v_acc.verified_phone_e164
     FOR UPDATE;

  -- No registry row: pending.
  IF NOT FOUND THEN
    INSERT INTO app.admission_events
      (organization_id, branch_id, account_id, event_kind, actor_role, actor_user_id, actor_session_id)
    VALUES (v_org, p_branch_id, v_account, 'pending_check', 'member', v_account, v_session);
    RETURN pg_catalog.jsonb_build_object('state', 'pending', 'branch_whatsapp_phone_e164', v_wa);
  END IF;

  SELECT m.id, m.active, m.admission_state, m.hidden_at
    INTO v_member
    FROM app.member_records m
   WHERE m.organization_id = v_org AND m.branch_id = p_branch_id AND m.id = v_reg.member_id
     FOR UPDATE;

  -- D500: a hidden card is not bound and not admitted. The answer is pending, like an unlisted phone.
  IF v_member.hidden_at IS NOT NULL THEN
    INSERT INTO app.admission_events
      (organization_id, branch_id, member_id, account_id, registry_id, event_kind, actor_role, actor_user_id,
       actor_session_id)
    VALUES (v_org, p_branch_id, v_member.id, v_account, v_reg.id, 'pending_check', 'member', v_account, v_session);
    RETURN pg_catalog.jsonb_build_object('state', 'pending', 'branch_whatsapp_phone_e164', v_wa);
  END IF;

  -- 4. This account's binding to this member was revoked: only the recovery flow (D097) re-admits.
  PERFORM 1
    FROM app.member_auth_bindings b
   WHERE b.organization_id = v_org AND b.branch_id = p_branch_id
     AND b.member_id = v_reg.member_id AND b.account_id = v_account AND b.revoked_at IS NOT NULL;
  IF FOUND THEN
    RETURN pg_catalog.jsonb_build_object('state', 'revoked', 'branch_whatsapp_phone_e164', v_wa);
  END IF;

  -- A revoked member is not bound by a fresh proof. The answer is pending, like an unlisted phone.
  IF v_member.admission_state <> 'registered' THEN
    INSERT INTO app.admission_events
      (organization_id, branch_id, member_id, account_id, registry_id, event_kind, actor_role, actor_user_id,
       actor_session_id)
    VALUES (v_org, p_branch_id, v_member.id, v_account, v_reg.id, 'pending_check', 'member', v_account, v_session);
    RETURN pg_catalog.jsonb_build_object('state', 'pending', 'branch_whatsapp_phone_e164', v_wa);
  END IF;

  -- 5. Bind. A concurrent claim on this phone queued on the registry row above; the live-binding unique
  -- indexes decide any remaining race. The error carries no id of the winner.
  BEGIN
    INSERT INTO app.member_auth_bindings
      (organization_id, branch_id, member_id, account_id, verified_phone_e164, phone_proof_revision,
       registry_revision, bound_at)
    VALUES (v_org, p_branch_id, v_member.id, v_account, v_acc.verified_phone_e164, v_acc.phone_proof_revision,
            v_reg.revision, pg_catalog.now());
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'IDENTITY_BINDING_CONFLICT';
  END;
  INSERT INTO app.admission_events
    (organization_id, branch_id, member_id, account_id, registry_id, event_kind, actor_role, actor_user_id,
     actor_session_id)
  VALUES (v_org, p_branch_id, v_member.id, v_account, v_reg.id, 'bind', 'member', v_account, v_session);

  RETURN pg_catalog.jsonb_build_object(
    'state', 'admitted', 'member_id', v_member.id, 'member_active', v_member.active,
    'branch_whatsapp_phone_e164', v_wa);
END
$$;

CREATE OR REPLACE FUNCTION app.desk_requests_open()
 RETURNS TABLE(id uuid, phone_e164 text, requested_at timestamp with time zone, member_id uuid, member_name text, staff_id uuid, staff_name text, version bigint, kind text, client text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_role text := app.ctx_role();
BEGIN
  IF v_role IS NULL
     OR NOT EXISTS (SELECT 1 FROM app.role_permissions rp WHERE rp.role = v_role AND rp.permission = 'members.desk_verify')
     OR NOT app.actor_has_role(v_role) THEN
    RAISE EXCEPTION 'STAFF_GRANT_REQUIRED';
  END IF;
  RETURN QUERY
  SELECT r.id, r.phone_e164, r.created_at, m.id,
         CASE WHEN m.id IS NOT NULL THEN app.shown_name(c.name_he, c.name_en) END,
         s.id,
         CASE WHEN s.id IS NOT NULL THEN app.shown_name(s.name_he, s.name_en) END,
         r.version, r.kind, r.client
    FROM app.desk_verification_requests r
    LEFT JOIN app.phone_registry rg
           ON rg.organization_id = r.organization_id AND rg.branch_id = r.branch_id AND rg.phone_e164 = r.phone_e164
    LEFT JOIN app.member_records m
           ON m.organization_id = rg.organization_id AND m.branch_id = rg.branch_id AND m.id = rg.member_id
          AND m.admission_state = 'registered' AND m.hidden_at IS NULL
    LEFT JOIN app.customers c ON c.organization_id = m.organization_id AND c.id = m.customer_id
    LEFT JOIN LATERAL (
      SELECT sm.id, sm.name_he, sm.name_en
        FROM app.staff_members sm
       WHERE sm.organization_id = r.organization_id
         AND sm.phone_e164 = r.phone_e164
         AND sm.state IN ('active', 'invited')
         AND EXISTS (SELECT 1 FROM app.staff_role_grants g
                      WHERE g.organization_id = sm.organization_id AND g.branch_id = r.branch_id
                        AND g.staff_id = sm.id AND g.revoked_at IS NULL)
       ORDER BY sm.id
       LIMIT 1
    ) s ON true
   WHERE r.organization_id = app.ctx_org()
     AND r.branch_id = app.ctx_branch()
     AND r.kind = 'sign_in'
     AND r.state = 'open'
     AND r.created_at > pg_catalog.now() - interval '24 hours'
   ORDER BY r.created_at, r.id;
END
$function$;

CREATE OR REPLACE FUNCTION app.desk_sign_in_approve(
  p_request uuid, p_reference_digest bytea, p_member uuid, p_staff uuid, p_operation uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_role       text := app.ctx_role();
  v_org        uuid := app.ctx_org();
  v_branch     uuid := app.ctx_branch();
  v_staff      uuid;
  v_phone      text;
  v_req        record;
  v_cur_member uuid;
  v_cur_staff  uuid;
  v_holder     uuid;
BEGIN
  -- 1. A role holding members.desk_verify, with write access in this branch.
  IF NOT app.actor_can('members.desk_verify') THEN
    RAISE EXCEPTION 'STAFF_GRANT_REQUIRED';
  END IF;
  v_staff := app.actor_staff_id();

  -- 2. The request's phone (immutable), read without a lock so that the phone lock comes first in the lock order.
  SELECT r.phone_e164 INTO v_phone
    FROM app.desk_verification_requests r
   WHERE r.id = p_request AND r.organization_id = v_org AND r.branch_id = v_branch AND r.kind = 'sign_in'
     AND r.state = 'open' AND r.created_at > pg_catalog.now() - interval '24 hours';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'DESK_REQUEST_CLOSED';
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('phone:' || v_phone, 0));

  -- 3. The request, now locked (a concurrent approval queues here and finds it decided).
  SELECT r.id, r.client, r.phone_e164, r.reference_digest, r.reference_match_operations INTO v_req
    FROM app.desk_verification_requests r
   WHERE r.id = p_request AND r.organization_id = v_org AND r.branch_id = v_branch AND r.kind = 'sign_in'
     AND r.state = 'open' AND r.created_at > pg_catalog.now() - interval '24 hours'
     FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'DESK_REQUEST_CLOSED';
  END IF;

  -- 4. The reference typed by the staff member matches the one on the person's screen (compared as digests, never
  -- counted here: a RAISE rolls a count back), and desk_sign_in_reference_check has matched it under this same operation,
  -- so the three-try limit (D393) holds in the database and not only in the API route that happens to run the check first.
  IF p_reference_digest IS NULL OR v_req.reference_digest IS DISTINCT FROM p_reference_digest
     OR p_operation IS NULL OR NOT (p_operation = ANY (v_req.reference_match_operations)) THEN
    RAISE EXCEPTION 'DESK_REFERENCE_MISMATCH';
  END IF;

  -- 5. Nobody approves their own sign-in.
  IF EXISTS (SELECT 1 FROM app.staff_members sm WHERE sm.id = v_staff AND sm.phone_e164 = v_req.phone_e164)
     OR EXISTS (SELECT 1 FROM app.app_accounts a
                 WHERE a.id = app.ctx_account() AND a.verified_phone_e164 = v_req.phone_e164) THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  -- 6. The subjects, as they are now (locked for share, registry before member before staff). Every subject the staff
  -- member names must still be current, and at least one must be named.
  IF p_member IS NOT NULL THEN
    SELECT rg.member_id INTO v_cur_member
      FROM app.phone_registry rg
      JOIN app.member_records m
        ON m.organization_id = rg.organization_id AND m.branch_id = rg.branch_id AND m.id = rg.member_id
     WHERE rg.organization_id = v_org AND rg.branch_id = v_branch AND rg.phone_e164 = v_req.phone_e164
       AND rg.member_id = p_member AND m.admission_state = 'registered' AND m.hidden_at IS NULL
       FOR SHARE OF rg, m;
  END IF;
  IF p_staff IS NOT NULL THEN
    SELECT sm.id INTO v_cur_staff
      FROM app.staff_members sm
     WHERE sm.id = p_staff AND sm.organization_id = v_org AND sm.phone_e164 = v_req.phone_e164
       AND sm.state IN ('active', 'invited') AND app.staff_in_actor_branch(p_staff)
       FOR SHARE;
  END IF;
  IF (p_member IS NULL AND p_staff IS NULL)
     OR (p_member IS NOT NULL AND v_cur_member IS NULL)
     OR (p_staff IS NOT NULL AND v_cur_staff IS NULL) THEN
    RAISE EXCEPTION 'PHONE_NOT_REGISTERED';
  END IF;

  -- 7. A Windows session belongs to staff: a member alone is not enough.
  IF v_req.client = 'windows' AND v_cur_staff IS NULL THEN
    RAISE EXCEPTION 'STAFF_GRANT_REQUIRED';
  END IF;

  -- 8. The ceiling: the approver may not sign in a person whose grants reach further than their own.
  SELECT l.account_id INTO v_holder FROM app.sign_in_lookup(v_req.phone_e164) l;
  IF app.account_outranks(v_holder, v_req.phone_e164, v_org, v_role, v_staff) THEN
    RAISE EXCEPTION 'ROLE_GRANT_FORBIDDEN';
  END IF;

  -- 9. The decision.
  UPDATE app.desk_verification_requests r
     SET state = 'approved', member_id = v_cur_member, subject_staff_id = v_cur_staff, decided_by_staff_id = v_staff,
         decided_role = v_role, decided_session_id = app.ctx_session(), decided_at = pg_catalog.now()
   WHERE r.id = v_req.id;

  RETURN pg_catalog.jsonb_build_object('state', 'approved', 'member_id', v_cur_member, 'staff_id', v_cur_staff);
END
$$;

-- 13. Whether the acting member account's live binding in the context branch points at a hidden card. The API asks it when
-- the member-role check fails, to answer MEMBER_NOW_STAFF instead of ADMISSION_REQUIRED. DEFINER: a hidden card is out of
-- the member's own row policies. It reads only the caller's own binding.
CREATE FUNCTION app.actor_member_hidden() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
      FROM app.member_auth_bindings b
      JOIN app.member_records m
        ON m.organization_id = b.organization_id AND m.branch_id = b.branch_id AND m.id = b.member_id
     WHERE app.ctx_role() = 'member'
       AND app.actor_session_ok()
       AND b.organization_id = app.ctx_org()
       AND b.branch_id = app.ctx_branch()
       AND b.account_id = app.ctx_account()
       AND b.revoked_at IS NULL
       AND m.hidden_at IS NOT NULL)
$$;
REVOKE ALL ON FUNCTION app.actor_member_hidden() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.actor_member_hidden() TO app_api;

-- 14. The notice worker reads the column (a hidden card is no recipient, app/worker/recipients.ts), as it reads
-- membership_expires_on since 20261024000500.
GRANT SELECT (hidden_at) ON app.member_records TO app_worker;

-- 15. app.desk_sign_in_bind (copied whole from 20261108000200, the latest definition): the subject check of step 5 also
-- needs the card not hidden, so a card hidden after the receptionist approved the request and before the person picked it
-- up is not bound. Nothing else changes. CREATE OR REPLACE keeps the grants.
CREATE OR REPLACE FUNCTION app.desk_sign_in_bind(p_pickup_digest bytea, p_new_account uuid)
RETURNS TABLE (request_id uuid, account_id uuid)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
#variable_conflict use_column
DECLARE
  v_phone   text;
  v_req     record;
  v_holder  uuid;
  v_account uuid;
  v_state   text;
  v_reg     record;
  v_bound   uuid;
  v_rev     bigint;
BEGIN
  -- 1. The phone lock first, then the request.
  SELECT r.phone_e164 INTO v_phone
    FROM app.desk_verification_requests r
   WHERE r.kind = 'sign_in' AND r.pickup_digest = p_pickup_digest;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'DESK_REQUEST_CLOSED';
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('phone:' || v_phone, 0));

  -- 2. Approved, and not longer ago than 30 minutes.
  SELECT r.id, r.organization_id, r.branch_id, r.phone_e164, r.member_id, r.subject_staff_id, r.decided_role,
         r.decided_by_staff_id, r.decided_session_id, r.client
    INTO v_req
    FROM app.desk_verification_requests r
   WHERE r.kind = 'sign_in' AND r.pickup_digest = p_pickup_digest AND r.state = 'approved'
     AND r.decided_at > pg_catalog.now() - interval '30 minutes'
     FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'DESK_REQUEST_CLOSED';
  END IF;

  -- 3. The ceiling, against the grants the phone's staff rows and account hold now.
  SELECT l.account_id INTO v_holder FROM app.sign_in_lookup(v_req.phone_e164) l;
  IF app.account_outranks(v_holder, v_req.phone_e164, v_req.organization_id, v_req.decided_role,
                          v_req.decided_by_staff_id) THEN
    RAISE EXCEPTION 'ROLE_GRANT_FORBIDDEN';
  END IF;

  -- 4. The account, locked, and its state read again under the lock. A recovery that awaits this number is locked first.
  IF v_holder IS NOT NULL THEN
    PERFORM 1 FROM app.recovery_requests rr
      WHERE rr.state = 'awaiting_verification' AND rr.new_phone_e164 = v_req.phone_e164 FOR UPDATE;
    SELECT a.access_state INTO v_state FROM app.app_accounts a WHERE a.id = v_holder FOR UPDATE;
    IF v_state = 'disabled' THEN
      RAISE EXCEPTION 'ACCOUNT_DISABLED';
    ELSIF v_state = 'recovery_locked' THEN
      RAISE EXCEPTION 'RECOVERY_IN_PROGRESS';
    END IF;
    v_account := v_holder;
    PERFORM app.recovery_complete(v_req.phone_e164, v_account, false);
  ELSIF p_new_account IS NULL THEN
    RAISE EXCEPTION 'NOT_FOUND';
  ELSE
    INSERT INTO app.app_accounts (id, verified_phone_e164, phone_verified_at, phone_proof_revision)
    VALUES (p_new_account, v_req.phone_e164, pg_catalog.now(), 1);
    v_account := p_new_account;
  END IF;

  -- 5. The subjects, still current (registry and member, then staff).
  IF v_req.member_id IS NOT NULL THEN
    SELECT rg.id, rg.revision INTO v_reg
      FROM app.phone_registry rg
      JOIN app.member_records m
        ON m.organization_id = rg.organization_id AND m.branch_id = rg.branch_id AND m.id = rg.member_id
     WHERE rg.organization_id = v_req.organization_id AND rg.branch_id = v_req.branch_id
       AND rg.phone_e164 = v_req.phone_e164 AND rg.member_id = v_req.member_id AND m.admission_state = 'registered' AND m.hidden_at IS NULL
       FOR UPDATE OF rg, m;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'DESK_REQUEST_CLOSED';
    END IF;
  END IF;
  IF v_req.subject_staff_id IS NOT NULL THEN
    PERFORM 1
       FROM app.staff_members sm
      WHERE sm.id = v_req.subject_staff_id AND sm.organization_id = v_req.organization_id
        AND sm.phone_e164 = v_req.phone_e164 AND sm.state IN ('active', 'invited')
        FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'DESK_REQUEST_CLOSED';
    END IF;
    -- D306: the approving organization's invited rows link. The ceiling above has already refused a row whose grants
    -- reach further than the approver's.
    PERFORM app.link_staff_rows(v_account, v_req.phone_e164, v_req.organization_id);
  END IF;

  -- A Windows session belongs to staff: the linked account must hold a live staff grant now (it can have been revoked
  -- since the approval). The error rolls this bind back; the API mints only after the bind, so nothing is minted. The
  -- request stays approved until its 30 minutes end. The ceiling (step 3) has already refused any live grant in another
  -- organization, so a grant this finds is in the request's organization.
  IF v_req.client = 'windows' AND NOT app.account_has_staff_grant(v_account) THEN
    RAISE EXCEPTION 'STAFF_GRANT_REQUIRED';
  END IF;

  -- 6. The member binding. The account's own live binding of the member stays as it is.
  IF v_req.member_id IS NOT NULL THEN
    SELECT b.account_id INTO v_bound
      FROM app.member_auth_bindings b
     WHERE b.organization_id = v_req.organization_id AND b.branch_id = v_req.branch_id
       AND b.member_id = v_req.member_id AND b.revoked_at IS NULL;
    IF v_bound IS NULL THEN
      SELECT a.phone_proof_revision INTO v_rev FROM app.app_accounts a WHERE a.id = v_account;
      BEGIN
        INSERT INTO app.member_auth_bindings
          (organization_id, branch_id, member_id, account_id, verified_phone_e164, phone_proof_revision,
           registry_revision, bound_at)
        VALUES (v_req.organization_id, v_req.branch_id, v_req.member_id, v_account, v_req.phone_e164, v_rev,
                v_reg.revision, pg_catalog.now());
      EXCEPTION WHEN unique_violation THEN
        RAISE EXCEPTION 'IDENTITY_BINDING_CONFLICT';
      END;
      -- The member's admission history names the approver, as the attach approval does. No event when the binding
      -- already existed. The approver's account is read from their staff row (it can be NULL).
      INSERT INTO app.admission_events
        (organization_id, branch_id, member_id, account_id, registry_id, event_kind, actor_role, actor_user_id,
         actor_staff_id, actor_session_id)
      VALUES (v_req.organization_id, v_req.branch_id, v_req.member_id, v_account, v_reg.id, 'desk_bind',
              v_req.decided_role,
              (SELECT sm.account_id FROM app.staff_members sm
                WHERE sm.organization_id = v_req.organization_id AND sm.id = v_req.decided_by_staff_id),
              v_req.decided_by_staff_id, v_req.decided_session_id);
    ELSIF v_bound <> v_account THEN
      RAISE EXCEPTION 'IDENTITY_BINDING_CONFLICT';
    END IF;
  END IF;

  RETURN QUERY SELECT v_req.id, v_account;
END
$$;

-- 16. Only app.member_hide_for_staff and app.member_restore write hidden_at and hidden_staff_id. app_api has UPDATE on the
-- table and the other guards judge only active, the membership date, the admission state and the couple link, so this one
-- refuses, for app_api, an INSERT that carries a hidden card and an UPDATE that changes either column. The two definer
-- functions run as the owner (current_user is not app_api there). Same pattern as guard_staff_card: SECURITY INVOKER,
-- judged on current_user.
CREATE FUNCTION app.guard_member_hidden() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF current_user = 'app_api' THEN
    IF TG_OP = 'INSERT' THEN
      IF NEW.hidden_at IS NOT NULL OR NEW.hidden_staff_id IS NOT NULL THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'FORBIDDEN';
      END IF;
    ELSIF NEW.hidden_at IS DISTINCT FROM OLD.hidden_at OR NEW.hidden_staff_id IS DISTINCT FROM OLD.hidden_staff_id THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'FORBIDDEN';
    END IF;
  END IF;
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION app.guard_member_hidden() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.guard_member_hidden() TO app_api;
CREATE TRIGGER member_records_hidden_guard
  BEFORE INSERT OR UPDATE OF hidden_at, hidden_staff_id ON app.member_records
  FOR EACH ROW EXECUTE FUNCTION app.guard_member_hidden();

-- 17. app.member_partner() as in 20261117000100, plus: a hidden partner is left out, so the visible member is not shown
-- the name of a card that is hidden.
CREATE OR REPLACE FUNCTION app.member_partner()
RETURNS TABLE (couple_id uuid, member_id uuid, display_name text)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT c.id, p.id, app.shown_name(cu.name_he, cu.name_en)
    FROM app.couples c
    JOIN app.member_records p
      ON p.organization_id = c.organization_id AND p.branch_id = c.branch_id
     AND p.id = CASE WHEN c.member_a = app.actor_member_id() THEN c.member_b ELSE c.member_a END
    JOIN app.customers cu ON cu.organization_id = p.organization_id AND cu.id = p.customer_id
   WHERE app.actor_member_id() IS NOT NULL
     AND c.organization_id = app.ctx_org() AND c.branch_id = app.ctx_branch()
     AND c.unlinked_at IS NULL
     AND p.hidden_at IS NULL
     AND app.actor_member_id() IN (c.member_a, c.member_b)
$$;

-- D500 review: app.set_my_details as in 20261120000200, plus: a card the account is bound to is skipped
-- while it is hidden, so a person who has become staff does not write details into the hidden client card or its customer
-- row (the customer of a visible card, here or in another branch, is still written). The comment below is the original's.
-- The details form (D464): writes every live customer of the account's member bindings and every active staff row of the
-- account (ruling 2), a home address to staff rows only, sets details_confirmed_at and returns the account's new version.
-- A first form (details_confirmed_at null, read under the account lock) overwrites every record. A reopened form (confirmed
-- once, a record lacks a detail) only fills what is empty: name_he, name_en, gender and birth_date keep the value a record
-- has (COALESCE of the stored value and the parameter), while email and the home address stay the person's own to change.
-- The reopened gender is written by a statement of its own that reaches only rows without a gender, so a record that keeps
-- its gender fires neither gender trigger; a record that gains one moves the account's form of address as usual.
-- Not audited (ruling 8). A birth date after today in Asia/Jerusalem is DETAILS_INVALID; the other values meet the CHECKs.
CREATE OR REPLACE FUNCTION app.set_my_details(p_name_he text, p_name_en text, p_gender text, p_birth_date date, p_email text,
                                   p_home_address text)
RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_account   uuid := app.ctx_account();
  v_today     date := (pg_catalog.now() AT TIME ZONE 'Asia/Jerusalem')::date;
  v_confirmed boolean;
  v_version   bigint;
BEGIN
  IF v_account IS NULL OR NOT app.actor_session_ok() THEN
    RAISE EXCEPTION 'UNAUTHENTICATED';
  END IF;
  IF p_birth_date IS NOT NULL AND p_birth_date > v_today THEN
    RAISE EXCEPTION 'DETAILS_INVALID';
  END IF;

  -- The account row first (lock order), then the person rows.
  SELECT a.details_confirmed_at IS NOT NULL INTO v_confirmed FROM app.app_accounts a WHERE a.id = v_account FOR UPDATE;
  IF NOT EXISTS (SELECT 1 FROM app.staff_members sm WHERE sm.account_id = v_account AND sm.state = 'active')
     AND NOT EXISTS (SELECT 1
                       FROM app.member_auth_bindings b
                       JOIN app.member_records m
                         ON m.organization_id = b.organization_id AND m.branch_id = b.branch_id AND m.id = b.member_id
                      WHERE b.account_id = v_account AND b.revoked_at IS NULL AND m.hidden_at IS NULL) THEN
    RAISE EXCEPTION 'NOT_FOUND';
  END IF;

  IF v_confirmed THEN
    UPDATE app.customers c
       SET name_he = COALESCE(c.name_he, p_name_he), name_en = COALESCE(c.name_en, p_name_en),
           birth_date = COALESCE(c.birth_date, p_birth_date), email = p_email
      FROM (SELECT DISTINCT m.organization_id, m.customer_id
              FROM app.member_auth_bindings b
              JOIN app.member_records m
                ON m.organization_id = b.organization_id AND m.branch_id = b.branch_id AND m.id = b.member_id
             WHERE b.account_id = v_account AND b.revoked_at IS NULL AND m.hidden_at IS NULL) t
     WHERE c.organization_id = t.organization_id AND c.id = t.customer_id;

    UPDATE app.customers c
       SET gender = p_gender
      FROM (SELECT DISTINCT m.organization_id, m.customer_id
              FROM app.member_auth_bindings b
              JOIN app.member_records m
                ON m.organization_id = b.organization_id AND m.branch_id = b.branch_id AND m.id = b.member_id
             WHERE b.account_id = v_account AND b.revoked_at IS NULL AND m.hidden_at IS NULL) t
     WHERE c.organization_id = t.organization_id AND c.id = t.customer_id
       AND c.gender IS NULL AND p_gender IS NOT NULL;

    UPDATE app.staff_members sm
       SET name_he = COALESCE(sm.name_he, p_name_he), name_en = COALESCE(sm.name_en, p_name_en),
           birth_date = COALESCE(sm.birth_date, p_birth_date), email = p_email, home_address = p_home_address
     WHERE sm.account_id = v_account AND sm.state = 'active';

    UPDATE app.staff_members sm
       SET gender = p_gender
     WHERE sm.account_id = v_account AND sm.state = 'active' AND sm.gender IS NULL AND p_gender IS NOT NULL;
  ELSE
    UPDATE app.customers c
       SET name_he = p_name_he, name_en = p_name_en, gender = p_gender, birth_date = p_birth_date, email = p_email
      FROM (SELECT DISTINCT m.organization_id, m.customer_id
              FROM app.member_auth_bindings b
              JOIN app.member_records m
                ON m.organization_id = b.organization_id AND m.branch_id = b.branch_id AND m.id = b.member_id
             WHERE b.account_id = v_account AND b.revoked_at IS NULL AND m.hidden_at IS NULL) t
     WHERE c.organization_id = t.organization_id AND c.id = t.customer_id;

    UPDATE app.staff_members sm
       SET name_he = p_name_he, name_en = p_name_en, gender = p_gender, birth_date = p_birth_date, email = p_email,
           home_address = p_home_address
     WHERE sm.account_id = v_account AND sm.state = 'active';
  END IF;

  UPDATE app.app_accounts a
     SET details_confirmed_at = pg_catalog.now()
   WHERE a.id = v_account
  RETURNING a.version INTO v_version;
  RETURN v_version;
END
$$;
REVOKE ALL ON FUNCTION app.set_my_details(text, text, text, date, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.set_my_details(text, text, text, date, text, text) TO app_api;

-- D500 review: app.me_details and app.set_my_contact as in 20261120000200, plus: a card the account is bound to is skipped
-- while it is hidden, as app.set_my_details does above, so a person who has become staff is not shown a hidden client
-- card's details and does not write an email into it. The customer of a visible card, here or in another branch, is still
-- read and written.
CREATE OR REPLACE FUNCTION app.me_details() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_account   uuid := app.ctx_account();
  v_session   uuid := app.ctx_session();
  v_confirmed boolean;
  v_result    jsonb;
BEGIN
  IF v_account IS NULL OR v_session IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED';
  END IF;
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

  SELECT a.details_confirmed_at IS NOT NULL INTO v_confirmed FROM app.app_accounts a WHERE a.id = v_account;

  SELECT pg_catalog.jsonb_build_object(
           'kind', 'staff', 'name_he', sm.name_he, 'name_en', sm.name_en, 'gender', sm.gender,
           'birth_date', sm.birth_date, 'email', sm.email, 'home_address', sm.home_address,
           'confirmed', v_confirmed)
    INTO v_result
    FROM app.staff_members sm
   WHERE sm.account_id = v_account AND sm.state = 'active'
   ORDER BY sm.id
   LIMIT 1;
  IF v_result IS NOT NULL THEN
    RETURN v_result;
  END IF;

  SELECT pg_catalog.jsonb_build_object(
           'kind', 'member', 'name_he', c.name_he, 'name_en', c.name_en, 'gender', c.gender,
           'birth_date', c.birth_date, 'email', c.email, 'home_address', NULL::text,
           'confirmed', v_confirmed)
    INTO v_result
    FROM app.member_auth_bindings b
    JOIN app.member_records m
      ON m.organization_id = b.organization_id AND m.branch_id = b.branch_id AND m.id = b.member_id
    JOIN app.customers c ON c.organization_id = m.organization_id AND c.id = m.customer_id
   WHERE b.account_id = v_account AND b.revoked_at IS NULL AND m.hidden_at IS NULL
   ORDER BY b.bound_at, b.id
   LIMIT 1;
  RETURN v_result;
END
$$;
REVOKE ALL ON FUNCTION app.me_details() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.me_details() TO app_api;

CREATE OR REPLACE FUNCTION app.set_my_contact(p_email text, p_home_address text, p_set_email boolean, p_set_address boolean)
RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_account uuid := app.ctx_account();
  v_version bigint;
BEGIN
  IF v_account IS NULL OR NOT app.actor_session_ok() THEN
    RAISE EXCEPTION 'UNAUTHENTICATED';
  END IF;

  PERFORM 1 FROM app.app_accounts a WHERE a.id = v_account FOR UPDATE;
  IF NOT EXISTS (SELECT 1 FROM app.staff_members sm WHERE sm.account_id = v_account AND sm.state = 'active')
     AND NOT EXISTS (SELECT 1
                       FROM app.member_auth_bindings b
                       JOIN app.member_records m
                         ON m.organization_id = b.organization_id AND m.branch_id = b.branch_id AND m.id = b.member_id
                      WHERE b.account_id = v_account AND b.revoked_at IS NULL AND m.hidden_at IS NULL) THEN
    RAISE EXCEPTION 'NOT_FOUND';
  END IF;

  IF COALESCE(p_set_email, false) THEN
    UPDATE app.customers c
       SET email = p_email
      FROM (SELECT DISTINCT m.organization_id, m.customer_id
              FROM app.member_auth_bindings b
              JOIN app.member_records m
                ON m.organization_id = b.organization_id AND m.branch_id = b.branch_id AND m.id = b.member_id
             WHERE b.account_id = v_account AND b.revoked_at IS NULL AND m.hidden_at IS NULL) t
     WHERE c.organization_id = t.organization_id AND c.id = t.customer_id;
    UPDATE app.staff_members sm SET email = p_email WHERE sm.account_id = v_account AND sm.state = 'active';
  END IF;
  IF COALESCE(p_set_address, false) THEN
    UPDATE app.staff_members sm SET home_address = p_home_address WHERE sm.account_id = v_account AND sm.state = 'active';
  END IF;

  UPDATE app.app_accounts a
     SET updated_at = pg_catalog.now()
   WHERE a.id = v_account
  RETURNING a.version INTO v_version;
  RETURN v_version;
END
$$;
REVOKE ALL ON FUNCTION app.set_my_contact(text, text, boolean, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.set_my_contact(text, text, boolean, boolean) TO app_api;
