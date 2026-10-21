-- Plan 8, Task 2 (D188, D191): standing weekly series.
--
-- A standing series is a trainer's recurring weekly slots for one trainee. Three tables:
--   standing_series        one row per (trainee, trainer) while active; books_from is the first Sunday it books from
--   standing_series_slots  the weekly slots (weekday, local time, duration); rows are immutable except that a slot is
--                          retired once (retired_at), so an edit retires all live slots and inserts the new ones
--   standing_occurrences   one row per (slot, local date) the worker has decided: booked (with the appointment) or
--                          skipped (with the reason). The worker writes it (Task 3); app_api never does.
-- Writes by staff go through app.save_standing_series and app.stop_standing_series only; app_api has SELECT.

-- 1. tables ------------------------------------------------------------------------------------------------------

CREATE TABLE app.standing_series (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id       uuid NOT NULL,
  branch_id             uuid NOT NULL,
  member_id             uuid NOT NULL,
  trainer_staff_id      uuid NOT NULL,
  provider_profile_id   uuid NOT NULL,
  appointment_type_id   uuid NOT NULL,
  books_from            date NOT NULL,
  state                 text NOT NULL DEFAULT 'active',
  stopped_at            timestamptz,
  stop_reason           text,
  created_by_account_id uuid NOT NULL REFERENCES app.app_accounts (id),
  created_by_staff_id   uuid NOT NULL,
  created_by_role       text NOT NULL,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  version               bigint NOT NULL DEFAULT 1,
  CONSTRAINT standing_series_member_fk FOREIGN KEY (organization_id, branch_id, member_id)
    REFERENCES app.member_records (organization_id, branch_id, id),
  CONSTRAINT standing_series_provider_fk
    FOREIGN KEY (organization_id, branch_id, provider_profile_id, trainer_staff_id)
    REFERENCES app.provider_profiles (organization_id, branch_id, id, staff_id),
  CONSTRAINT standing_series_type_fk FOREIGN KEY (organization_id, branch_id, appointment_type_id)
    REFERENCES app.appointment_types (organization_id, branch_id, id),
  CONSTRAINT standing_series_created_by_staff_fk FOREIGN KEY (organization_id, created_by_staff_id)
    REFERENCES app.staff_members (organization_id, id),
  CONSTRAINT standing_series_org_branch_id_key UNIQUE (organization_id, branch_id, id),
  CONSTRAINT standing_series_org_branch_member_id_key UNIQUE (organization_id, branch_id, member_id, id),
  CONSTRAINT standing_series_state_check CHECK (state IN ('active', 'stopped')),
  CONSTRAINT standing_series_stop_reason_check
    CHECK (stop_reason IS NULL OR stop_reason IN ('stopped_by_staff', 'trainee_reassigned')),
  CONSTRAINT standing_series_stop_fields_check
    CHECK ((state = 'stopped') = (stopped_at IS NOT NULL) AND (state = 'stopped') = (stop_reason IS NOT NULL)),
  CONSTRAINT standing_series_created_by_role_check CHECK (created_by_role IN ('trainer', 'manager')),
  CONSTRAINT standing_series_version_check CHECK (version >= 1)
);

-- One active series per trainee and trainer.
CREATE UNIQUE INDEX standing_series_active_pair_key
  ON app.standing_series (member_id, trainer_staff_id) WHERE state = 'active';
CREATE INDEX standing_series_branch_idx ON app.standing_series (organization_id, branch_id, trainer_staff_id);

CREATE TRIGGER standing_series_touch_version BEFORE UPDATE ON app.standing_series
  FOR EACH ROW EXECUTE FUNCTION app.touch_version();

CREATE TABLE app.standing_series_slots (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id  uuid NOT NULL,
  branch_id        uuid NOT NULL,
  series_id        uuid NOT NULL,
  weekday          smallint NOT NULL,
  local_time       time NOT NULL,
  duration_minutes smallint NOT NULL,
  retired_at       timestamptz,
  CONSTRAINT standing_series_slots_series_fk FOREIGN KEY (organization_id, branch_id, series_id)
    REFERENCES app.standing_series (organization_id, branch_id, id),
  CONSTRAINT standing_series_slots_org_branch_series_id_key UNIQUE (organization_id, branch_id, series_id, id),
  CONSTRAINT standing_series_slots_weekday_check CHECK (weekday BETWEEN 0 AND 6),
  CONSTRAINT standing_series_slots_local_time_check
    CHECK (EXTRACT(second FROM local_time) = 0 AND EXTRACT(minute FROM local_time) IN (0, 30)),
  CONSTRAINT standing_series_slots_duration_check
    CHECK (duration_minutes BETWEEN 15 AND 240 AND duration_minutes % 15 = 0)
);

-- A weekday and time is held by one live slot per series.
CREATE UNIQUE INDEX standing_series_slots_live_key
  ON app.standing_series_slots (series_id, weekday, local_time) WHERE retired_at IS NULL;

-- Slots are immutable; the one allowed change is retiring a live slot, once.
CREATE FUNCTION app.standing_slot_guard() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.organization_id IS DISTINCT FROM OLD.organization_id
     OR NEW.branch_id IS DISTINCT FROM OLD.branch_id
     OR NEW.series_id IS DISTINCT FROM OLD.series_id
     OR NEW.weekday IS DISTINCT FROM OLD.weekday
     OR NEW.local_time IS DISTINCT FROM OLD.local_time
     OR NEW.duration_minutes IS DISTINCT FROM OLD.duration_minutes
     OR OLD.retired_at IS NOT NULL
     OR NEW.retired_at IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'APPEND_ONLY';
  END IF;
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION app.standing_slot_guard() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.standing_slot_guard() TO app_api;

CREATE TRIGGER standing_series_slots_guard BEFORE UPDATE ON app.standing_series_slots
  FOR EACH ROW EXECUTE FUNCTION app.standing_slot_guard();

CREATE TABLE app.standing_occurrences (
  organization_id uuid NOT NULL,
  branch_id       uuid NOT NULL,
  series_id       uuid NOT NULL,
  slot_id         uuid NOT NULL,
  local_date      date NOT NULL,
  outcome         text NOT NULL,
  skip_reason     text,
  appointment_id  uuid,
  created_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT standing_occurrences_pkey PRIMARY KEY (slot_id, local_date),
  CONSTRAINT standing_occurrences_slot_fk FOREIGN KEY (organization_id, branch_id, series_id, slot_id)
    REFERENCES app.standing_series_slots (organization_id, branch_id, series_id, id),
  CONSTRAINT standing_occurrences_appointment_fk FOREIGN KEY (organization_id, branch_id, appointment_id)
    REFERENCES app.appointments (organization_id, branch_id, id),
  CONSTRAINT standing_occurrences_outcome_check CHECK (outcome IN ('booked', 'skipped')),
  CONSTRAINT standing_occurrences_appointment_presence CHECK ((outcome = 'booked') = (appointment_id IS NOT NULL)),
  CONSTRAINT standing_occurrences_skip_reason_presence CHECK ((outcome = 'skipped') = (skip_reason IS NOT NULL)),
  CONSTRAINT standing_occurrences_skip_reason_check CHECK (
    skip_reason IS NULL OR skip_reason IN (
      'OUTSIDE_BRANCH_HOURS', 'OUTSIDE_AVAILABILITY', 'NO_CREDIT', 'PACKAGE_EXPIRED', 'POLICY_UNRESOLVED',
      'MEMBER_OVERLAP', 'SLOT_UNAVAILABLE', 'MEMBER_INACTIVE', 'TYPE_DISABLED', 'INVALID_LOCAL_TIME')
  )
);
CREATE INDEX standing_occurrences_series_idx ON app.standing_occurrences (series_id, local_date);
CREATE UNIQUE INDEX standing_occurrences_appointment_key
  ON app.standing_occurrences (appointment_id) WHERE appointment_id IS NOT NULL;

-- The appointment a series booked. The member is part of the key, so a series books only its own trainee.
ALTER TABLE app.appointments ADD COLUMN standing_series_id uuid;
ALTER TABLE app.appointments ADD CONSTRAINT appointments_standing_series_fk
  FOREIGN KEY (organization_id, branch_id, member_id, standing_series_id)
  REFERENCES app.standing_series (organization_id, branch_id, member_id, id);
CREATE INDEX appointments_standing_series_idx ON app.appointments (standing_series_id)
  WHERE standing_series_id IS NOT NULL;

-- 2. RLS and grants ----------------------------------------------------------------------------------------------

ALTER TABLE app.standing_series ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.standing_series FORCE ROW LEVEL SECURITY;
ALTER TABLE app.standing_series_slots ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.standing_series_slots FORCE ROW LEVEL SECURITY;
ALTER TABLE app.standing_occurrences ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.standing_occurrences FORCE ROW LEVEL SECURITY;

-- app_api reads only; every write is a function above. The series' own trainer or a manager of the branch.
GRANT SELECT ON app.standing_series, app.standing_series_slots, app.standing_occurrences TO app_api;

CREATE POLICY standing_series_select ON app.standing_series FOR SELECT TO app_api
  USING (
    organization_id = app.ctx_org() AND branch_id = app.ctx_branch()
    AND (
      (SELECT app.actor_has_role('manager'))
      OR ((SELECT app.actor_has_role('trainer')) AND trainer_staff_id = (SELECT app.actor_staff_id()))
    ));

-- Slots and occurrences are visible with their series (the series policy applies inside the EXISTS).
CREATE POLICY standing_series_slots_select ON app.standing_series_slots FOR SELECT TO app_api
  USING (
    organization_id = app.ctx_org() AND branch_id = app.ctx_branch()
    AND EXISTS (SELECT 1 FROM app.standing_series s WHERE s.id = series_id));

CREATE POLICY standing_occurrences_select ON app.standing_occurrences FOR SELECT TO app_api
  USING (
    organization_id = app.ctx_org() AND branch_id = app.ctx_branch()
    AND EXISTS (SELECT 1 FROM app.standing_series s WHERE s.id = series_id));

-- The worker reads all three (and the appointment link); Task 3 gives it the occurrence writes.
GRANT SELECT ON app.standing_series, app.standing_series_slots, app.standing_occurrences TO app_worker;
GRANT SELECT (standing_series_id) ON app.appointments TO app_worker;
CREATE POLICY standing_series_worker_select ON app.standing_series FOR SELECT TO app_worker USING (true);
CREATE POLICY standing_series_slots_worker_select ON app.standing_series_slots FOR SELECT TO app_worker USING (true);
CREATE POLICY standing_occurrences_worker_select ON app.standing_occurrences FOR SELECT TO app_worker USING (true);

-- 3. save_standing_series ----------------------------------------------------------------------------------------

-- p_series NULL creates a series; otherwise it changes that series (expected version required): all live slots are
-- retired, the new ones inserted, books_from set and the version bumped. p_slots is
-- [{weekday, local_time, duration_minutes}]; the SQL mirrors validateStandingSlots as the final guard: 1 to 14 slots,
-- weekday 0..6, local_time on the :00/:30 grid, duration 15..240 in steps of 15, no overlap within a weekday.
-- Authority: the trainer who owns the profile (acting as trainer, write grant) or a manager with write. Checks are
-- ordered so that a caller without authority learns nothing beyond the profile's existence.
CREATE FUNCTION app.save_standing_series(
  p_series uuid, p_profile uuid, p_member uuid, p_type uuid, p_books_from date, p_slots jsonb,
  p_expected_version bigint)
RETURNS TABLE (series_id uuid, version bigint)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
#variable_conflict use_column
DECLARE
  v_series app.standing_series%ROWTYPE;
  v_profile uuid := p_profile;
  v_member uuid := p_member;
  v_type uuid := p_type;
  v_kind text;
  v_staff uuid;
  v_type_kind text;
  v_slot jsonb;
  v_count integer;
  v_id uuid;
  v_version bigint;
BEGIN
  IF app.ctx_account() IS NULL OR app.ctx_session() IS NULL OR NOT app.actor_session_ok() THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'UNAUTHENTICATED';
  END IF;

  IF p_series IS NOT NULL THEN
    SELECT * INTO v_series FROM app.standing_series s
     WHERE s.id = p_series AND s.organization_id = app.ctx_org() AND s.branch_id = app.ctx_branch();
    IF NOT FOUND THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'NOT_FOUND';
    END IF;
    -- a change names the stored series: the identifiers may be omitted, and a different one is refused after the
    -- authority check below
    v_profile := v_series.provider_profile_id;
    v_member := v_series.member_id;
    v_type := v_series.appointment_type_id;
  END IF;

  SELECT pp.provider_kind, pp.staff_id INTO v_kind, v_staff
    FROM app.provider_profiles pp
   WHERE pp.id = v_profile AND pp.organization_id = app.ctx_org() AND pp.branch_id = app.ctx_branch();
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'NOT_FOUND';
  END IF;

  IF NOT (
    COALESCE(app.ctx_role() = v_kind AND v_staff = app.actor_staff_id() AND app.actor_has_role(v_kind, true), false)
    OR app.actor_has_role('manager', true)
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'FORBIDDEN';
  END IF;

  IF p_series IS NOT NULL AND (
       (p_profile IS NOT NULL AND p_profile <> v_series.provider_profile_id)
       OR (p_member IS NOT NULL AND p_member <> v_series.member_id)
       OR (p_type IS NOT NULL AND p_type <> v_series.appointment_type_id)) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'INVALID_REQUEST';
  END IF;

  IF v_kind <> 'trainer' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'INVALID_REQUEST';
  END IF;

  SELECT t.kind INTO v_type_kind FROM app.appointment_types t
   WHERE t.id = v_type AND t.organization_id = app.ctx_org() AND t.branch_id = app.ctx_branch();
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'NOT_FOUND';
  END IF;
  IF v_type_kind <> 'trainer_session' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'INVALID_REQUEST';
  END IF;

  PERFORM 1 FROM app.member_records m
   WHERE m.id = v_member AND m.organization_id = app.ctx_org() AND m.branch_id = app.ctx_branch();
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'NOT_FOUND';
  END IF;

  IF p_series IS NOT NULL THEN
    -- lock the series, then judge the version and the state on the locked row
    SELECT * INTO v_series FROM app.standing_series s WHERE s.id = p_series FOR UPDATE;
    IF p_expected_version IS DISTINCT FROM v_series.version THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'VERSION_CONFLICT';
    END IF;
    IF v_series.state <> 'active' THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'INVALID_REQUEST';
    END IF;
  END IF;

  -- the trainee is the profile's trainer's right now (locked shared, so a reassignment waits for this save)
  PERFORM 1 FROM app.trainer_assignments ta
   WHERE ta.organization_id = app.ctx_org() AND ta.branch_id = app.ctx_branch()
     AND ta.member_id = v_member AND ta.trainer_staff_id = v_staff
     AND ta.valid_from <= pg_catalog.now() AND (ta.valid_until IS NULL OR ta.valid_until > pg_catalog.now())
     FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'TRAINER_NOT_ASSIGNED';
  END IF;

  -- books_from and the slots
  IF p_books_from IS NULL OR p_slots IS NULL OR pg_catalog.jsonb_typeof(p_slots) <> 'array' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'INVALID_REQUEST';
  END IF;
  v_count := pg_catalog.jsonb_array_length(p_slots);
  IF v_count < 1 OR v_count > 14 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'INVALID_REQUEST';
  END IF;
  FOR v_slot IN SELECT e.value FROM pg_catalog.jsonb_array_elements(p_slots) e LOOP
    IF pg_catalog.jsonb_typeof(v_slot) <> 'object'
       OR pg_catalog.jsonb_typeof(v_slot -> 'weekday') IS DISTINCT FROM 'number'
       OR pg_catalog.jsonb_typeof(v_slot -> 'duration_minutes') IS DISTINCT FROM 'number'
       OR pg_catalog.jsonb_typeof(v_slot -> 'local_time') IS DISTINCT FROM 'string'
       OR (v_slot ->> 'weekday')::numeric NOT IN (0, 1, 2, 3, 4, 5, 6)
       OR (v_slot ->> 'duration_minutes')::numeric NOT IN (15, 30, 45, 60, 75, 90, 105, 120, 135, 150, 165, 180, 195, 210, 225, 240)
       OR (v_slot ->> 'local_time') !~ '^([01][0-9]|2[0-3]):(00|30)(:00)?$' THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'INVALID_REQUEST';
    END IF;
  END LOOP;
  IF EXISTS (
    WITH s AS (
      SELECT (e.value ->> 'weekday')::int AS wd,
             (pg_catalog.substr(e.value ->> 'local_time', 1, 2))::int * 60
               + (pg_catalog.substr(e.value ->> 'local_time', 4, 2))::int AS start_min,
             (e.value ->> 'duration_minutes')::int AS dur,
             e.ordinality AS ord
        FROM pg_catalog.jsonb_array_elements(p_slots) WITH ORDINALITY e)
    SELECT 1 FROM s a JOIN s b ON a.wd = b.wd AND a.ord < b.ord
     WHERE a.start_min < b.start_min + b.dur AND b.start_min < a.start_min + a.dur
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'INVALID_REQUEST';
  END IF;

  IF p_series IS NULL THEN
    IF EXISTS (
      SELECT 1 FROM app.standing_series s
       WHERE s.member_id = v_member AND s.trainer_staff_id = v_staff AND s.state = 'active'
    ) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'STANDING_SERIES_EXISTS';
    END IF;
    BEGIN
      INSERT INTO app.standing_series
        (organization_id, branch_id, member_id, trainer_staff_id, provider_profile_id, appointment_type_id,
         books_from, created_by_account_id, created_by_staff_id, created_by_role)
      VALUES
        (app.ctx_org(), app.ctx_branch(), v_member, v_staff, v_profile, v_type,
         p_books_from, app.ctx_account(), app.actor_staff_id(), app.ctx_role())
      RETURNING id INTO v_id;
    EXCEPTION WHEN unique_violation THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'STANDING_SERIES_EXISTS';
    END;
  ELSE
    v_id := p_series;
    UPDATE app.standing_series_slots sl SET retired_at = pg_catalog.now()
     WHERE sl.series_id = v_id AND sl.retired_at IS NULL;
  END IF;

  INSERT INTO app.standing_series_slots
    (organization_id, branch_id, series_id, weekday, local_time, duration_minutes)
  SELECT app.ctx_org(), app.ctx_branch(), v_id,
         (e.value ->> 'weekday')::smallint, (e.value ->> 'local_time')::time, (e.value ->> 'duration_minutes')::smallint
    FROM pg_catalog.jsonb_array_elements(p_slots) e;

  IF p_series IS NOT NULL THEN
    UPDATE app.standing_series s SET books_from = p_books_from WHERE s.id = v_id;
  END IF;

  SELECT s.version INTO v_version FROM app.standing_series s WHERE s.id = v_id;
  RETURN QUERY SELECT v_id, v_version;
END
$$;

REVOKE ALL ON FUNCTION app.save_standing_series(uuid, uuid, uuid, uuid, date, jsonb, bigint) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.save_standing_series(uuid, uuid, uuid, uuid, date, jsonb, bigint) TO app_api;

-- 4. stop_standing_series ----------------------------------------------------------------------------------------

-- Stops an active series (its slots stay; the worker decides by the series state). p_reason is the stop reason code:
-- 'stopped_by_staff' or 'trainee_reassigned'. Returns the new version.
CREATE FUNCTION app.stop_standing_series(p_series uuid, p_expected_version bigint, p_reason text)
RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
#variable_conflict use_column
DECLARE
  v_series app.standing_series%ROWTYPE;
  v_kind text;
  v_staff uuid;
  v_version bigint;
BEGIN
  IF app.ctx_account() IS NULL OR app.ctx_session() IS NULL OR NOT app.actor_session_ok() THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'UNAUTHENTICATED';
  END IF;

  SELECT * INTO v_series FROM app.standing_series s
   WHERE s.id = p_series AND s.organization_id = app.ctx_org() AND s.branch_id = app.ctx_branch();
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'NOT_FOUND';
  END IF;

  SELECT pp.provider_kind, pp.staff_id INTO v_kind, v_staff
    FROM app.provider_profiles pp WHERE pp.id = v_series.provider_profile_id;
  IF NOT (
    COALESCE(app.ctx_role() = v_kind AND v_staff = app.actor_staff_id() AND app.actor_has_role(v_kind, true), false)
    OR app.actor_has_role('manager', true)
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'FORBIDDEN';
  END IF;

  IF p_reason IS NULL OR p_reason NOT IN ('stopped_by_staff', 'trainee_reassigned') THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'INVALID_REQUEST';
  END IF;

  SELECT * INTO v_series FROM app.standing_series s WHERE s.id = p_series FOR UPDATE;
  IF p_expected_version IS DISTINCT FROM v_series.version THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'VERSION_CONFLICT';
  END IF;
  IF v_series.state <> 'active' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'INVALID_REQUEST';
  END IF;

  UPDATE app.standing_series s
     SET state = 'stopped', stopped_at = pg_catalog.now(), stop_reason = p_reason
   WHERE s.id = p_series
  RETURNING s.version INTO v_version;
  RETURN v_version;
END
$$;

REVOKE ALL ON FUNCTION app.stop_standing_series(uuid, bigint, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.stop_standing_series(uuid, bigint, text) TO app_api;
