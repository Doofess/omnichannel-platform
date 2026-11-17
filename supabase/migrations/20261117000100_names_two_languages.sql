-- L16 (D441, D442, D443, D444): every member (app.customers) and staff member (app.staff_members) gets an optional name in
-- Hebrew (name_he) and an optional name in English (name_en), at least one of the two. display_name stays a NOT NULL column,
-- kept equal to coalesce(name_he, name_en) by a BEFORE trigger, so older code and fixtures that write only display_name keep
-- working (a generated column would reject those writes). Viewer-facing reads use app.shown_name(name_he, name_en), which
-- reads the transaction setting app.viewer_lang (the API sets it from the account's saved language; unset or empty means
-- Hebrew first, which equals today's display_name). import_rows gets the two columns for the import template version 2.
-- The letter rule (a Hebrew name has a Hebrew letter, an English name a Latin one) is not a database check, so that a name
-- moved from display_name that breaks it (mixed script, digits only) stays valid; the API and both apps enforce it.

-- 1. Columns -----------------------------------------------------------------------------------------------------------
ALTER TABLE app.customers ADD COLUMN name_he text, ADD COLUMN name_en text;
ALTER TABLE app.staff_members ADD COLUMN name_he text, ADD COLUMN name_en text;
ALTER TABLE app.import_rows ADD COLUMN name_he text, ADD COLUMN name_en text;

-- 2. Backfill: a name with any Hebrew letter becomes the Hebrew name, any other the English name (digits and punctuation
-- only included). The touch-version triggers are off for these two statements, so no version or updated_at changes, and
-- re-enabled straight after. display_name takes the trimmed, at most 120 character form, which equals the new name, so the
-- sync trigger below finds every row in step. The other user triggers on these tables do not act on this UPDATE: the
-- ceiling, phone and number guards on staff_members only look at the app_api role, the phone or the number, and
-- customers_require_number is an insert trigger.
ALTER TABLE app.customers DISABLE TRIGGER customers_touch_version;
UPDATE app.customers
   SET name_he = CASE WHEN display_name ~ '[א-ת]' THEN pg_catalog.btrim(pg_catalog.left(pg_catalog.btrim(display_name), 120)) END,
       name_en = CASE WHEN display_name !~ '[א-ת]' THEN pg_catalog.btrim(pg_catalog.left(pg_catalog.btrim(display_name), 120)) END,
       display_name = pg_catalog.btrim(pg_catalog.left(pg_catalog.btrim(display_name), 120));
ALTER TABLE app.customers ENABLE TRIGGER customers_touch_version;

ALTER TABLE app.staff_members DISABLE TRIGGER staff_members_touch_version;
UPDATE app.staff_members
   SET name_he = CASE WHEN display_name ~ '[א-ת]' THEN pg_catalog.btrim(pg_catalog.left(pg_catalog.btrim(display_name), 120)) END,
       name_en = CASE WHEN display_name !~ '[א-ת]' THEN pg_catalog.btrim(pg_catalog.left(pg_catalog.btrim(display_name), 120)) END,
       display_name = pg_catalog.btrim(pg_catalog.left(pg_catalog.btrim(display_name), 120));
ALTER TABLE app.staff_members ENABLE TRIGGER staff_members_touch_version;

-- 3. Constraints. The existing *_display_name_nonblank checks stay. Import rows get the per-field checks only.
ALTER TABLE app.customers
  ADD CONSTRAINT customers_name_he_shape
    CHECK (name_he IS NULL OR (name_he = btrim(name_he) AND name_he <> '' AND char_length(name_he) <= 120)),
  ADD CONSTRAINT customers_name_en_shape
    CHECK (name_en IS NULL OR (name_en = btrim(name_en) AND name_en <> '' AND char_length(name_en) <= 120)),
  ADD CONSTRAINT customers_name_present CHECK (name_he IS NOT NULL OR name_en IS NOT NULL);
ALTER TABLE app.staff_members
  ADD CONSTRAINT staff_members_name_he_shape
    CHECK (name_he IS NULL OR (name_he = btrim(name_he) AND name_he <> '' AND char_length(name_he) <= 120)),
  ADD CONSTRAINT staff_members_name_en_shape
    CHECK (name_en IS NULL OR (name_en = btrim(name_en) AND name_en <> '' AND char_length(name_en) <= 120)),
  ADD CONSTRAINT staff_members_name_present CHECK (name_he IS NOT NULL OR name_en IS NOT NULL);
ALTER TABLE app.import_rows
  ADD CONSTRAINT import_rows_name_he_shape
    CHECK (name_he IS NULL OR (name_he = btrim(name_he) AND name_he <> '' AND char_length(name_he) <= 120)),
  ADD CONSTRAINT import_rows_name_en_shape
    CHECK (name_en IS NULL OR (name_en = btrim(name_en) AND name_en <> '' AND char_length(name_en) <= 120));

-- 4. The sync trigger. An insert that gives neither name has display_name placed by its letters (the legacy path). Then
-- display_name always follows the names. When both names are null on an update the old display_name stays, so that the
-- *_name_present check, not the NOT NULL check on display_name, reports the problem.
CREATE FUNCTION app.person_names_sync() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_name text;
BEGIN
  IF TG_OP = 'INSERT' AND NEW.name_he IS NULL AND NEW.name_en IS NULL AND NEW.display_name IS NOT NULL THEN
    v_name := pg_catalog.btrim(NEW.display_name);
    IF v_name ~ '[א-ת]' THEN
      NEW.name_he := v_name;
    ELSE
      NEW.name_en := v_name;
    END IF;
  END IF;
  NEW.display_name := COALESCE(NEW.name_he, NEW.name_en, NEW.display_name);
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION app.person_names_sync() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.person_names_sync() TO app_api;

CREATE TRIGGER customers_names_sync BEFORE INSERT OR UPDATE ON app.customers
  FOR EACH ROW EXECUTE FUNCTION app.person_names_sync();
CREATE TRIGGER staff_members_names_sync BEFORE INSERT OR UPDATE ON app.staff_members
  FOR EACH ROW EXECUTE FUNCTION app.person_names_sync();

-- 5. The readers. name_in picks the name for a language (English when asked for 'en' and there is one, otherwise Hebrew
-- first); shown_name reads the viewer's language from the transaction setting app.viewer_lang. Unset, empty or any other
-- value means Hebrew first.
CREATE FUNCTION app.name_in(p_he text, p_en text, p_lang text) RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE
SET search_path = ''
AS $$
  SELECT CASE WHEN p_lang = 'en' THEN COALESCE(p_en, p_he) ELSE COALESCE(p_he, p_en) END
$$;

CREATE FUNCTION app.shown_name(p_he text, p_en text) RETURNS text
LANGUAGE sql STABLE
SET search_path = ''
AS $$
  SELECT app.name_in(p_he, p_en, pg_catalog.current_setting('app.viewer_lang', true))
$$;

REVOKE ALL ON FUNCTION app.name_in(text, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.shown_name(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.name_in(text, text, text) TO app_api, app_worker;
GRANT EXECUTE ON FUNCTION app.shown_name(text, text) TO app_api;

-- The worker reads both names and chooses one itself, by the recipient's language (notice rendering).
GRANT SELECT (name_he, name_en) ON app.customers TO app_worker;
GRANT SELECT (name_he, name_en) ON app.staff_members TO app_worker;

-- 6. The permission: whoever may register a member may edit that member's names (D442).
INSERT INTO app.role_permissions (role, permission)
SELECT r, 'members.edit_names'
  FROM unnest(ARRAY['trainer', 'consultant', 'receptionist', 'manager', 'vice_manager', 'fitness_manager',
                    'area_manager', 'chain_admin']) AS r
ON CONFLICT (role, permission) DO NOTHING;

-- 7. app.set_member_names: the one write of a member's two names. customers_update and member_records_update exclude
-- trainers, and the version lock needs the UPDATE policy of member_records, so a definer function grants exactly this write
-- and nothing else (a trainer may edit only their own current trainees, as appointments_update requires). The member's
-- version (member_records.version) is the expected version; the function returns the new one. The API writes the audit row.
-- Lock order: member_records, then customers.
CREATE FUNCTION app.set_member_names(p_member_id uuid, p_expected_version bigint, p_name_he text, p_name_en text)
RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_org      uuid := app.ctx_org();
  v_branch   uuid := app.ctx_branch();
  v_customer uuid;
  v_version  bigint;
  v_cur_he   text;
  v_cur_en   text;
BEGIN
  IF NOT app.actor_session_ok() OR NOT app.actor_can('members.edit_names') THEN
    RAISE EXCEPTION 'STAFF_GRANT_REQUIRED';
  END IF;

  -- The member, visible to this actor exactly as customers_select shows it (staff_sees_member), and for a trainer only a
  -- current trainee. Locked in the same statement.
  SELECT m.customer_id, m.version INTO v_customer, v_version
    FROM app.member_records m
   WHERE m.organization_id = v_org AND m.branch_id = v_branch AND m.id = p_member_id
     AND app.staff_sees_member(m.id)
     AND (app.ctx_role() <> 'trainer' OR app.actor_trains_member(m.id))
     FOR UPDATE OF m;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND';
  END IF;

  SELECT c.name_he, c.name_en INTO v_cur_he, v_cur_en
    FROM app.customers c
   WHERE c.organization_id = v_org AND c.id = v_customer
     FOR UPDATE OF c;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND';
  END IF;

  IF p_expected_version IS DISTINCT FROM v_version THEN
    RAISE EXCEPTION 'VERSION_CONFLICT';
  END IF;
  IF p_name_he IS NOT DISTINCT FROM v_cur_he AND p_name_en IS NOT DISTINCT FROM v_cur_en THEN
    RETURN v_version;
  END IF;

  UPDATE app.customers
     SET name_he = p_name_he, name_en = p_name_en
   WHERE organization_id = v_org AND id = v_customer;
  -- The touch-version trigger bumps the member's version and updated_at.
  UPDATE app.member_records
     SET updated_at = pg_catalog.now()
   WHERE organization_id = v_org AND branch_id = v_branch AND id = p_member_id
  RETURNING version INTO v_version;
  RETURN v_version;
END
$$;
REVOKE ALL ON FUNCTION app.set_member_names(uuid, bigint, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.set_member_names(uuid, bigint, text, text) TO app_api;

-- 8. The viewer-facing reads, as they were, with each person name read through app.shown_name. Only the name expressions
-- (select list, GROUP BY and ORDER BY) change; signatures, security and privileges are unchanged.

-- app.me_branches(): as in 20261116000300_me_member_name.sql, lines 4-107.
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
             'member_display_name', (SELECT app.shown_name(c.name_he, c.name_en)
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

-- app.branch_team(): as in 20261025000300_media_cards_branch_info.sql, lines 669-684.
CREATE OR REPLACE FUNCTION app.branch_team()
RETURNS TABLE (staff_id uuid, display_name text, roles text[])
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT sm.id, app.shown_name(sm.name_he, sm.name_en), pg_catalog.array_agg(DISTINCT g.role ORDER BY g.role)
    FROM app.staff_role_grants g
    JOIN app.staff_members sm ON sm.organization_id = g.organization_id AND sm.id = g.staff_id
   WHERE app.actor_session_ok()
     AND (app.actor_is_staff() OR app.actor_member_id() IS NOT NULL)
     AND g.organization_id = app.ctx_org() AND g.branch_id = app.ctx_branch()
     AND g.role IN ('trainer', 'consultant') AND g.revoked_at IS NULL AND g.can_read
     AND sm.state = 'active'
   GROUP BY sm.id, sm.name_he, sm.name_en
   ORDER BY app.shown_name(sm.name_he, sm.name_en), sm.id
$$;
REVOKE ALL ON FUNCTION app.branch_team() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.branch_team() TO app_api;

-- app.member_provider_directory(): as in 20261019002600_booking_helpers.sql, lines 67-103.
CREATE OR REPLACE FUNCTION app.member_provider_directory()
RETURNS TABLE (staff_id uuid, display_name text, profile_id uuid, provider_kind text, enabled boolean,
               assigned boolean, min_notice_hours integer, eligible boolean)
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
  SELECT sm.id, app.shown_name(sm.name_he, sm.name_en), pp.id, pp.provider_kind, pp.enabled,
         COALESCE(sm.id = me.trainer_id, false),
         CASE WHEN sm.id = me.trainer_id THEN ts.min_notice_hours::integer END,
         -- bookable provider: an active staff member with a live role grant of the profile's kind in this branch
         (pp.id IS NOT NULL AND sm.state = 'active' AND EXISTS (
            SELECT 1 FROM app.staff_role_grants g
             WHERE g.organization_id = sm.organization_id AND g.branch_id = app.ctx_branch()
               AND g.staff_id = sm.id AND g.role = pp.provider_kind AND g.revoked_at IS NULL))
  FROM pairs p
  CROSS JOIN me
  JOIN app.staff_members sm ON sm.organization_id = app.ctx_org() AND sm.id = p.pair_staff_id
  LEFT JOIN app.provider_profiles pp ON pp.id = p.pair_profile_id
  LEFT JOIN app.trainer_settings ts ON ts.organization_id = sm.organization_id AND ts.staff_id = sm.id
  ORDER BY app.shown_name(sm.name_he, sm.name_en), sm.id, pp.provider_kind
$$;
REVOKE ALL ON FUNCTION app.member_provider_directory() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.member_provider_directory() TO app_api;

-- app.member_partner(): as in 20261025000100_couples.sql, lines 224-239.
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
     AND app.actor_member_id() IN (c.member_a, c.member_b)
$$;
REVOKE ALL ON FUNCTION app.member_partner() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.member_partner() TO app_api;

-- app.member_partner_names(uuid[]): as in 20261025000100_couples.sql, lines 731-747.
CREATE OR REPLACE FUNCTION app.member_partner_names(p_ids uuid[])
RETURNS TABLE (member_id uuid, display_name text)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT DISTINCT p.id, app.shown_name(cu.name_he, cu.name_en)
    FROM app.appointments a
    JOIN app.member_records p
      ON p.organization_id = a.organization_id AND p.branch_id = a.branch_id
     AND p.id = CASE WHEN a.member_id = app.actor_member_id() THEN a.partner_member_id ELSE a.member_id END
    JOIN app.customers cu ON cu.organization_id = p.organization_id AND cu.id = p.customer_id
   WHERE app.actor_member_id() IS NOT NULL
     AND a.organization_id = app.ctx_org() AND a.branch_id = app.ctx_branch()
     AND a.kind = 'couples_session'
     AND app.actor_member_id() IN (a.member_id, a.partner_member_id)
     AND p.id = ANY (p_ids)
$$;
REVOKE ALL ON FUNCTION app.member_partner_names(uuid[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.member_partner_names(uuid[]) TO app_api;

-- app.desk_requests_open(): as in 20261108000800_desk_reference.sql, lines 273-315.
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
  SELECT r.id, r.phone_e164, r.created_at, m.id, app.shown_name(c.name_he, c.name_en), s.id, app.shown_name(s.name_he, s.name_en), r.version, r.kind, r.client
    FROM app.desk_verification_requests r
    LEFT JOIN app.phone_registry rg
           ON rg.organization_id = r.organization_id AND rg.branch_id = r.branch_id AND rg.phone_e164 = r.phone_e164
    LEFT JOIN app.member_records m
           ON m.organization_id = rg.organization_id AND m.branch_id = rg.branch_id AND m.id = rg.member_id
          AND m.admission_state = 'registered'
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
REVOKE ALL ON FUNCTION app.desk_requests_open() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.desk_requests_open() TO app_api;

