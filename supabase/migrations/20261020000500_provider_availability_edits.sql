-- Plan 7, Task 2 (D114, D185, D186): who may write provider availability, and the one lock every edit takes first.
--
-- 1. app.actor_owns_profile: the acting provider owns the profile. The acting role must equal the profile's
--    provider_kind (a trainer who is also a consultant, acting as trainer, owns the trainer profile only).
--    actor_owns_template / actor_owns_period are redefined on top of it, so the delete policies of
--    20261019002300 follow the same rule.
-- 2. The write policies of the availability tables admit the own provider or a manager, not every writing staff
--    role. The worker, not app_api, creates periods (D186).
-- 3. trainer_settings is the own trainer's to write (D114); managers lose the write.
-- 4. app.lock_availability_edit: authority, then the locks in the fixed order, then the edit window against the
--    database clock (D185). The first lock is a per-profile advisory lock, shared; the period materializer takes it
--    exclusive before it inserts periods, so a period cannot appear under an edit that has already listed the
--    profile's drafts.
-- 5. app.save_contact_preferences: the own trainer's WhatsApp opt-in and number, version-checked.

-- 1. ownership ---------------------------------------------------------------------------------------------------

CREATE FUNCTION app.actor_owns_profile(p_profile uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE(
    app.ctx_role() IN ('trainer', 'consultant')
    AND app.actor_has_role(app.ctx_role(), true)
    AND EXISTS (
      SELECT 1
        FROM app.provider_profiles p
       WHERE p.id = p_profile
         AND p.organization_id = app.ctx_org() AND p.branch_id = app.ctx_branch()
         AND p.provider_kind = app.ctx_role()
         AND p.staff_id = app.actor_staff_id()),
    false)
$$;

CREATE OR REPLACE FUNCTION app.actor_owns_template(p_template uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE(EXISTS (
    SELECT 1 FROM app.availability_templates t
     WHERE t.id = p_template AND app.actor_owns_profile(t.provider_profile_id)), false)
$$;

CREATE OR REPLACE FUNCTION app.actor_owns_period(p_period uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE(EXISTS (
    SELECT 1 FROM app.availability_periods t
     WHERE t.id = p_period AND app.actor_owns_profile(t.provider_profile_id)), false)
$$;

REVOKE ALL ON FUNCTION app.actor_owns_profile(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.actor_owns_profile(uuid) TO app_api;

-- 2. availability policies ---------------------------------------------------------------------------------------

-- Periods: no INSERT policy for app_api at all (the worker materializes them, D186). UPDATE: drafts only, own
-- provider or manager. The WITH CHECK reads the NEW row's provider_profile_id (a lookup by the row's own id would
-- see the stored row and let an owner re-point the period at someone else), and the column grant below leaves
-- override_mode as the only column app_api may change.
DROP POLICY IF EXISTS availability_periods_insert ON app.availability_periods;
DROP POLICY IF EXISTS availability_periods_update ON app.availability_periods;
CREATE POLICY availability_periods_update ON app.availability_periods FOR UPDATE TO app_api
  USING (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND state = 'draft'
         AND ((SELECT app.actor_has_role('manager', true)) OR (SELECT app.actor_owns_period(id))))
  WITH CHECK (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND state = 'draft'
         AND ((SELECT app.actor_has_role('manager', true)) OR (SELECT app.actor_owns_profile(provider_profile_id))));
REVOKE UPDATE ON app.availability_periods FROM app_api;
GRANT UPDATE (override_mode) ON app.availability_periods TO app_api;

DROP POLICY IF EXISTS availability_templates_insert ON app.availability_templates;
DROP POLICY IF EXISTS availability_templates_update ON app.availability_templates;
CREATE POLICY availability_templates_insert ON app.availability_templates FOR INSERT TO app_api
  WITH CHECK (organization_id = app.ctx_org() AND branch_id = app.ctx_branch()
         AND ((SELECT app.actor_has_role('manager', true)) OR (SELECT app.actor_owns_profile(provider_profile_id))));
CREATE POLICY availability_templates_update ON app.availability_templates FOR UPDATE TO app_api
  USING (organization_id = app.ctx_org() AND branch_id = app.ctx_branch()
         AND ((SELECT app.actor_has_role('manager', true)) OR (SELECT app.actor_owns_profile(provider_profile_id))))
  WITH CHECK (organization_id = app.ctx_org() AND branch_id = app.ctx_branch()
         AND ((SELECT app.actor_has_role('manager', true)) OR (SELECT app.actor_owns_profile(provider_profile_id))));

-- The API sets only these columns of an existing template (the profile, kind and scope never change).
REVOKE UPDATE ON app.availability_templates FROM app_api;
GRANT UPDATE (explicitly_cleared, revision, initialized_from_hours_revision) ON app.availability_templates TO app_api;

-- Template windows: the DELETE policy already says this (20261019002300); INSERT now matches it. The API deletes and
-- re-inserts windows, so app_api gets no UPDATE on the window tables at all (no UPDATE policy, no privilege).
DROP POLICY IF EXISTS availability_template_windows_insert ON app.availability_template_windows;
DROP POLICY IF EXISTS availability_template_windows_update ON app.availability_template_windows;
DROP POLICY IF EXISTS availability_template_windows_delete ON app.availability_template_windows;
CREATE POLICY availability_template_windows_insert ON app.availability_template_windows FOR INSERT TO app_api
  WITH CHECK (organization_id = app.ctx_org() AND branch_id = app.ctx_branch()
         AND ((SELECT app.actor_has_role('manager', true)) OR (SELECT app.actor_owns_template(template_id))));
CREATE POLICY availability_template_windows_delete ON app.availability_template_windows FOR DELETE TO app_api
  USING (organization_id = app.ctx_org() AND branch_id = app.ctx_branch()
         AND ((SELECT app.actor_has_role('manager', true)) OR (SELECT app.actor_owns_template(template_id))));

DROP POLICY IF EXISTS availability_override_windows_insert ON app.availability_override_windows;
DROP POLICY IF EXISTS availability_override_windows_update ON app.availability_override_windows;
DROP POLICY IF EXISTS availability_override_windows_delete ON app.availability_override_windows;
CREATE POLICY availability_override_windows_insert ON app.availability_override_windows FOR INSERT TO app_api
  WITH CHECK (organization_id = app.ctx_org() AND branch_id = app.ctx_branch()
         AND ((SELECT app.actor_has_role('manager', true)) OR (SELECT app.actor_owns_period(period_id))));
REVOKE UPDATE ON app.availability_template_windows, app.availability_override_windows FROM app_api;
CREATE POLICY availability_override_windows_delete ON app.availability_override_windows FOR DELETE TO app_api
  USING (organization_id = app.ctx_org() AND branch_id = app.ctx_branch()
         AND ((SELECT app.actor_has_role('manager', true)) OR (SELECT app.actor_owns_period(period_id))));

-- 2b. The override-window guard reads the period it protects. It ran as the caller, so the period's UPDATE policy
-- (now drafts only) hid a published period from its FOR SHARE and the guard found nothing to refuse. It reads the
-- period with the owner's rights instead; the lock it takes is the same.
CREATE OR REPLACE FUNCTION app.guard_period_edit() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_period_id uuid;
  v_old uuid;
  v_new uuid;
  v_state text;
  v_locks_at timestamptz;
BEGIN
  IF TG_TABLE_NAME = 'availability_periods' THEN
    v_state := OLD.state;
    v_locks_at := OLD.locks_at;
    IF v_state = 'published_locked' OR pg_catalog.clock_timestamp() >= v_locks_at THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'PERIOD_LOCKED';
    END IF;
    RETURN NEW;
  END IF;
  -- override windows: the target period, and for a move also the period the window leaves
  IF TG_OP <> 'INSERT' THEN
    v_old := OLD.period_id;
  END IF;
  IF TG_OP <> 'DELETE' THEN
    v_new := NEW.period_id;
  END IF;
  FOR v_period_id IN
    SELECT DISTINCT x.period_id FROM (VALUES (v_old), (v_new)) AS x (period_id)
    WHERE x.period_id IS NOT NULL
    ORDER BY x.period_id
  LOOP
    SELECT p.state, p.locks_at INTO v_state, v_locks_at
      FROM app.availability_periods p WHERE p.id = v_period_id FOR SHARE;
    IF FOUND AND (v_state = 'published_locked' OR pg_catalog.clock_timestamp() >= v_locks_at) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'PERIOD_LOCKED';
    END IF;
  END LOOP;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END
$$;

-- 3. trainer_settings (D114) -------------------------------------------------------------------------------------

DROP POLICY IF EXISTS trainer_settings_insert ON app.trainer_settings;
DROP POLICY IF EXISTS trainer_settings_update ON app.trainer_settings;
CREATE POLICY trainer_settings_insert ON app.trainer_settings FOR INSERT TO app_api
  WITH CHECK (organization_id = app.ctx_org() AND staff_id = (SELECT app.actor_staff_id())
              AND (SELECT app.actor_has_role('trainer', true)));
CREATE POLICY trainer_settings_update ON app.trainer_settings FOR UPDATE TO app_api
  USING (organization_id = app.ctx_org() AND staff_id = (SELECT app.actor_staff_id())
         AND (SELECT app.actor_has_role('trainer', true)))
  WITH CHECK (organization_id = app.ctx_org() AND staff_id = (SELECT app.actor_staff_id())
              AND (SELECT app.actor_has_role('trainer', true)));

-- 4. lock_availability_edit --------------------------------------------------------------------------------------

-- The per-profile advisory lock key. Edits take it shared (lock_availability_edit); the worker's period
-- materializer takes it exclusive before inserting that profile's periods. Bookings never take it.
CREATE FUNCTION app.availability_edit_lock_key(p_profile uuid) RETURNS bigint
LANGUAGE sql IMMUTABLE
SET search_path = ''
AS $$ SELECT pg_catalog.hashtextextended('availability_edit:' OPERATOR(pg_catalog.||) p_profile::text, 0) $$;
REVOKE ALL ON FUNCTION app.availability_edit_lock_key(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.availability_edit_lock_key(uuid) TO app_api, app_worker;

-- Every template or period edit calls this first, in the edit's own transaction. SELECT ... FOR UPDATE applies the
-- table's UPDATE policy and the owner-only locks are not the caller's to take, so the function (SECURITY DEFINER)
-- re-verifies the caller and takes them itself.
--
-- Lock order. The invariant that keeps the edit, bookings, moves and the worker from waiting on each other in a cycle:
-- every path that locks more than one availability period takes them in ascending id, and none takes a period lock
-- after a lock that an edit could be waiting behind. This function takes: the profile's advisory lock (shared; bookings
-- never take it, the materializer takes it exclusive and holds no other lock of this list); the branch_pilot_settings
-- row FOR SHARE (as app.lock_booking_scope and app.worker_lock_period do); the period(s) FOR UPDATE, ordered by id; the
-- template FOR UPDATE. The booking side keeps its end: app.lock_booking_scope locks one period per call, and
-- containingWindow (booking, move) calls it per period in ascending id; a move takes the union of its source period
-- and its target periods in ascending id before it locks the appointment row. Publication and the reminder and push
-- handlers lock one period per transaction. A booking holds its period FOR SHARE, so an edit waits for the booking to
-- commit and then sees it, and a booking that starts later waits for the edit. Released at commit or rollback.
--
-- The edit window is judged by clock_timestamp(), read after the locks are held: a lock instant that passes while
-- the edit waited still refuses it (D185). With p_period, that one period is returned. Without it (a template
-- edit), every draft period of the profile is locked, an overdue draft that still inherits the default week refuses
-- the edit (the publisher has not run yet and must publish the default as it stood at the lock), and the periods
-- the edit will reach, those still open, are returned.
-- Checks are ordered so that nothing about a profile is revealed to a caller who has no authority over it.

CREATE FUNCTION app.lock_availability_edit(p_profile uuid, p_period uuid DEFAULT NULL)
RETURNS TABLE (period_id uuid, version bigint, starts_on date, ends_on date, override_mode text, locks_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
#variable_conflict use_column
DECLARE
  v_kind text;
  v_staff uuid;
  v_enabled boolean;
  v_state text;
  v_locks_at timestamptz;
  v_now timestamptz;
BEGIN
  IF app.ctx_account() IS NULL OR app.ctx_session() IS NULL OR NOT app.actor_session_ok() THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'UNAUTHENTICATED';
  END IF;

  SELECT pp.provider_kind, pp.staff_id, pp.enabled INTO v_kind, v_staff, v_enabled
    FROM app.provider_profiles pp
   WHERE pp.id = p_profile AND pp.organization_id = app.ctx_org() AND pp.branch_id = app.ctx_branch();
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'NOT_FOUND';
  END IF;

  -- own provider: the acting role is the profile's kind and the profile is the actor's; or a manager with write
  IF NOT (
    COALESCE(app.ctx_role() = v_kind AND v_staff = app.actor_staff_id() AND app.actor_has_role(v_kind, true), false)
    OR app.actor_has_role('manager', true)
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'FORBIDDEN';
  END IF;
  IF NOT v_enabled THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'PROVIDER_UNAVAILABLE';
  END IF;

  -- 0. the per-profile advisory lock, shared: it waits only for a materializer that is inserting this profile's
  --    periods, and is taken after the authority check so a stranger never waits on it
  PERFORM pg_catalog.pg_advisory_xact_lock_shared(app.availability_edit_lock_key(p_profile));

  -- 1. the branch guard row
  PERFORM 1 FROM app.branch_pilot_settings s
    WHERE s.organization_id = app.ctx_org() AND s.branch_id = app.ctx_branch()
    FOR SHARE;

  IF p_period IS NOT NULL THEN
    -- 2. the period
    SELECT p.state, p.locks_at INTO v_state, v_locks_at
      FROM app.availability_periods p
     WHERE p.id = p_period AND p.provider_profile_id = p_profile
       AND p.organization_id = app.ctx_org() AND p.branch_id = app.ctx_branch()
       FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'NOT_FOUND';
    END IF;
    v_now := pg_catalog.clock_timestamp();
    IF v_state <> 'draft' OR v_now >= v_locks_at THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'PERIOD_LOCKED';
    END IF;
    RETURN QUERY
      SELECT p.id, p.version, p.starts_on, p.ends_on, p.override_mode, p.locks_at
        FROM app.availability_periods p WHERE p.id = p_period;
    RETURN;
  END IF;

  -- 2. every draft period of the profile, ordered by id (a period published meanwhile drops out of the lock set)
  PERFORM 1 FROM app.availability_periods p
    WHERE p.provider_profile_id = p_profile AND p.organization_id = app.ctx_org() AND p.branch_id = app.ctx_branch()
      AND p.state = 'draft'
    ORDER BY p.id
    FOR UPDATE;
  -- 3. the template, if the profile has one
  PERFORM 1 FROM app.availability_templates t
    WHERE t.provider_profile_id = p_profile AND t.organization_id = app.ctx_org() AND t.branch_id = app.ctx_branch()
    FOR UPDATE;

  v_now := pg_catalog.clock_timestamp();
  IF EXISTS (
    SELECT 1 FROM app.availability_periods p
     WHERE p.provider_profile_id = p_profile AND p.state = 'draft' AND p.override_mode = 'inherit'
       AND p.locks_at <= v_now
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'PERIOD_LOCKED';
  END IF;
  RETURN QUERY
    SELECT p.id, p.version, p.starts_on, p.ends_on, p.override_mode, p.locks_at
      FROM app.availability_periods p
     WHERE p.provider_profile_id = p_profile AND p.state = 'draft' AND p.locks_at > v_now
     ORDER BY p.starts_on, p.id;
END
$$;

REVOKE ALL ON FUNCTION app.lock_availability_edit(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.lock_availability_edit(uuid, uuid) TO app_api;

-- 5. save_contact_preferences ------------------------------------------------------------------------------------
-- The own trainer's WhatsApp opt-in and number (D104). The profile row is locked FOR UPDATE, so two saves cannot
-- both pass the version check. A stale expected version changes nothing and returns the current values.

CREATE FUNCTION app.save_contact_preferences(p_profile uuid, p_expected_version bigint, p_opt_in boolean, p_phone text)
RETURNS TABLE (applied boolean, whatsapp_opt_in boolean, whatsapp_phone_e164 text, version bigint)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
#variable_conflict use_column
DECLARE
  v_kind text;
  v_staff uuid;
  v_opt_in boolean;
  v_phone text;
  v_version bigint;
BEGIN
  IF app.ctx_account() IS NULL OR app.ctx_session() IS NULL OR NOT app.actor_session_ok() THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'UNAUTHENTICATED';
  END IF;

  SELECT pp.provider_kind, pp.staff_id INTO v_kind, v_staff
    FROM app.provider_profiles pp
   WHERE pp.id = p_profile AND pp.organization_id = app.ctx_org() AND pp.branch_id = app.ctx_branch();
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'NOT_FOUND';
  END IF;
  IF NOT COALESCE(
       v_kind = 'trainer' AND app.ctx_role() = 'trainer' AND v_staff = app.actor_staff_id()
       AND app.actor_has_role('trainer', true), false) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'FORBIDDEN';
  END IF;

  SELECT pp.whatsapp_opt_in, pp.whatsapp_phone_e164, pp.version INTO v_opt_in, v_phone, v_version
    FROM app.provider_profiles pp
   WHERE pp.id = p_profile AND pp.organization_id = app.ctx_org() AND pp.branch_id = app.ctx_branch()
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'NOT_FOUND';
  END IF;
  IF v_version IS DISTINCT FROM p_expected_version THEN
    RETURN QUERY SELECT false, v_opt_in, v_phone, v_version;
    RETURN;
  END IF;

  UPDATE app.provider_profiles pp
     SET whatsapp_opt_in = p_opt_in, whatsapp_phone_e164 = p_phone
   WHERE pp.id = p_profile
  RETURNING pp.whatsapp_opt_in, pp.whatsapp_phone_e164, pp.version INTO v_opt_in, v_phone, v_version;
  RETURN QUERY SELECT true, v_opt_in, v_phone, v_version;
END
$$;

REVOKE ALL ON FUNCTION app.save_contact_preferences(uuid, bigint, boolean, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.save_contact_preferences(uuid, bigint, boolean, text) TO app_api;
