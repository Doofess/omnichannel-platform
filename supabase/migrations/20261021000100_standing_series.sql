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
      'MEMBER_OVERLAP', 'SLOT_UNAVAILABLE', 'MEMBER_INACTIVE', 'TYPE_DISABLED', 'PROVIDER_UNAVAILABLE', 'INVALID_LOCAL_TIME')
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

-- 5. Occurrence booking (Task 3, D189, D190) ----------------------------------------------------------------------
--
-- The worker books one (slot, local date) at a time: app.lock_standing_occurrence takes the locks and reports whether
-- the occurrence is still bookable; app.book_standing_occurrence books it (appointment, debit, ledger row, event,
-- outbox event, occurrence) or records a skip; app.record_standing_skip is the skip door on its own (reasons the
-- worker decides before booking, for example no credit). All three must run in one transaction, lock first.
--
-- Lock order (the same as app.lock_booking_scope, so a booking and an occurrence never wait on each other in a
-- cycle): the branch guard row (FOR SHARE), the member (FOR UPDATE), the member's current trainer assignment and the
-- provider's trainer settings (FOR SHARE), every availability period of the provider that covers the date (FOR SHARE,
-- ascending id), the member's packages (FOR UPDATE, ascending id; the funding choice and the debit read them), and
-- last the series row (FOR SHARE, or FOR UPDATE on the one path that stops it).

-- 5.1 lock_booking_scope_core: steps 1 to 4 and the one optional period, with no caller check. Only definer functions
-- call it. (app_api holds EXECUTE only because every app function carries it; as an invoker app_api has no privilege
-- to lock these rows.)
CREATE FUNCTION app.lock_booking_scope_core(
  p_org uuid, p_branch uuid, p_member uuid, p_provider uuid, p_period uuid
) RETURNS void
LANGUAGE plpgsql SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
  PERFORM 1 FROM app.branch_pilot_settings s
    WHERE s.organization_id = p_org AND s.branch_id = p_branch
    FOR SHARE;
  PERFORM 1 FROM app.member_records m
    WHERE m.organization_id = p_org AND m.branch_id = p_branch AND m.id = p_member
    FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND';
  END IF;
  PERFORM 1 FROM app.trainer_assignments ta
    WHERE ta.organization_id = p_org AND ta.branch_id = p_branch
      AND ta.member_id = p_member AND ta.valid_from <= pg_catalog.now()
      AND (ta.valid_until IS NULL OR ta.valid_until > pg_catalog.now())
    FOR SHARE;
  PERFORM 1 FROM app.trainer_settings t
    WHERE t.organization_id = p_org AND t.staff_id = p_provider
    FOR SHARE;
  IF p_period IS NOT NULL THEN
    PERFORM 1 FROM app.availability_periods p
      WHERE p.organization_id = p_org AND p.branch_id = p_branch AND p.id = p_period
      FOR SHARE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'NOT_FOUND';
    END IF;
  END IF;
END
$$;
REVOKE ALL ON FUNCTION app.lock_booking_scope_core(uuid, uuid, uuid, uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.lock_booking_scope_core(uuid, uuid, uuid, uuid, uuid) TO app_api;

-- lock_booking_scope keeps its signature, caller checks and behaviour; only the lock steps moved into the core.
CREATE OR REPLACE FUNCTION app.lock_booking_scope(p_member_id uuid, p_provider_staff_id uuid, p_period_id uuid)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF app.ctx_account() IS NULL OR app.ctx_session() IS NULL OR NOT app.actor_session_ok() THEN
    RAISE EXCEPTION 'UNAUTHENTICATED';
  END IF;
  IF app.ctx_role() = 'member' THEN
    IF app.actor_member_id() IS DISTINCT FROM p_member_id THEN
      RAISE EXCEPTION 'FORBIDDEN';
    END IF;
  ELSIF NOT (app.actor_is_staff(true) AND app.staff_sees_member(p_member_id)) THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  PERFORM app.lock_booking_scope_core(app.ctx_org(), app.ctx_branch(), p_member_id, p_provider_staff_id, p_period_id);
END
$$;

-- 5.2 standing_authorize: the caller check of the three occurrence functions. Returns the slot's series id.
-- Only the two authenticator logins may call them (session_user is the login, so SECURITY DEFINER does not hide it).
-- The worker serves every branch and is trusted; an API caller needs a live session in the branch of the series and
-- must be the trainer of the series (with write) or a manager of the branch (with write).
CREATE FUNCTION app.standing_authorize(p_slot uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
#variable_conflict use_column
DECLARE
  v_series uuid;
  v_org uuid;
  v_branch uuid;
  v_profile uuid;
  v_kind text;
  v_staff uuid;
BEGIN
  IF session_user NOT IN ('app_api_authenticator', 'app_worker_authenticator') THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'FORBIDDEN';
  END IF;
  IF session_user = 'app_api_authenticator'
     AND (app.ctx_account() IS NULL OR app.ctx_session() IS NULL OR NOT app.actor_session_ok()) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'UNAUTHENTICATED';
  END IF;

  SELECT sl.series_id, s.organization_id, s.branch_id, s.provider_profile_id
    INTO v_series, v_org, v_branch, v_profile
    FROM app.standing_series_slots sl JOIN app.standing_series s ON s.id = sl.series_id
   WHERE sl.id = p_slot;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'NOT_FOUND';
  END IF;

  IF session_user = 'app_api_authenticator' THEN
    IF app.ctx_org() IS DISTINCT FROM v_org OR app.ctx_branch() IS DISTINCT FROM v_branch THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'NOT_FOUND';
    END IF;
    SELECT pp.provider_kind, pp.staff_id INTO v_kind, v_staff FROM app.provider_profiles pp WHERE pp.id = v_profile;
    IF NOT (
      COALESCE(app.ctx_role() = v_kind AND v_staff = app.actor_staff_id() AND app.actor_has_role(v_kind, true), false)
      OR app.actor_has_role('manager', true)
    ) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'FORBIDDEN';
    END IF;
  END IF;
  RETURN v_series;
END
$$;
REVOKE ALL ON FUNCTION app.standing_authorize(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.standing_authorize(uuid) TO app_api, app_worker;

-- 5.3 lock_standing_occurrence ----------------------------------------------------------------------------------------
-- status: 'inactive' (the series is stopped or the slot retired), 'reassigned' (the member has no current assignment to
-- the trainer of the series; the series is stopped here with stop_reason 'trainee_reassigned'), 'settled' (an occurrence
-- row exists), 'ok'. The assignment is judged while it is locked, before the series row is touched, and the series is
-- taken FOR UPDATE directly on the reassigned path, so no lock is ever upgraded.
CREATE FUNCTION app.lock_standing_occurrence(p_slot uuid, p_local_date date)
RETURNS TABLE (
  status text, series_id uuid, member_id uuid, trainer_staff_id uuid, provider_profile_id uuid,
  appointment_type_id uuid, weekday smallint, local_time time, duration_minutes smallint, books_from date,
  period_ids uuid[]
)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
#variable_conflict use_column
DECLARE
  v_series_id uuid;
  v_s app.standing_series%ROWTYPE;
  v_sl app.standing_series_slots%ROWTYPE;
  v_current uuid;
  v_status text;
  v_periods uuid[];
BEGIN
  v_series_id := app.standing_authorize(p_slot);
  IF p_local_date IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'INVALID_REQUEST';
  END IF;
  -- the identity columns of a series and a slot never change, so they are read before the locks
  SELECT * INTO v_s FROM app.standing_series s WHERE s.id = v_series_id;
  SELECT * INTO v_sl FROM app.standing_series_slots sl WHERE sl.id = p_slot;

  -- 1 to 4: settings, member, assignment, trainer settings
  PERFORM app.lock_booking_scope_core(v_s.organization_id, v_s.branch_id, v_s.member_id, v_s.trainer_staff_id, NULL);

  -- 5: every period of the provider that covers the date, ascending id
  SELECT COALESCE(pg_catalog.array_agg(q.id ORDER BY q.id), '{}'::uuid[]) INTO v_periods
    FROM (
      SELECT p.id FROM app.availability_periods p
       WHERE p.provider_profile_id = v_s.provider_profile_id
         AND p.organization_id = v_s.organization_id AND p.branch_id = v_s.branch_id
         AND p.starts_on <= p_local_date AND p.ends_on > p_local_date
       ORDER BY p.id
       FOR SHARE
    ) q;

  -- 6: the member's packages
  PERFORM 1 FROM app.workout_packages wp
    WHERE wp.member_id = v_s.member_id AND wp.organization_id = v_s.organization_id AND wp.branch_id = v_s.branch_id
    ORDER BY wp.id
    FOR UPDATE;

  -- 7: the series, after the assignment is read under its lock
  SELECT ta.trainer_staff_id INTO v_current FROM app.trainer_assignments ta
   WHERE ta.organization_id = v_s.organization_id AND ta.branch_id = v_s.branch_id AND ta.member_id = v_s.member_id
     AND ta.valid_from <= pg_catalog.now() AND (ta.valid_until IS NULL OR ta.valid_until > pg_catalog.now());
  IF v_current IS DISTINCT FROM v_s.trainer_staff_id THEN
    SELECT * INTO v_s FROM app.standing_series s WHERE s.id = v_series_id FOR UPDATE;
    IF v_s.state = 'active' THEN
      UPDATE app.standing_series s
         SET state = 'stopped', stopped_at = pg_catalog.now(), stop_reason = 'trainee_reassigned'
       WHERE s.id = v_series_id AND s.state = 'active';
      v_status := 'reassigned';
    ELSE
      v_status := 'inactive';
    END IF;
  ELSE
    SELECT * INTO v_s FROM app.standing_series s WHERE s.id = v_series_id FOR SHARE;
  END IF;
  SELECT * INTO v_sl FROM app.standing_series_slots sl WHERE sl.id = p_slot;

  IF v_status IS NULL THEN
    IF v_s.state <> 'active' THEN
      v_status := 'inactive';
    ELSIF EXISTS (SELECT 1 FROM app.standing_occurrences o WHERE o.slot_id = p_slot AND o.local_date = p_local_date) THEN
      v_status := 'settled';
    ELSE
      v_status := 'ok';
    END IF;
  END IF;
  -- a retired slot is inactive whatever else holds (a stopped series keeps its status above)
  IF v_sl.retired_at IS NOT NULL AND v_status IN ('ok', 'settled') THEN
    v_status := 'inactive';
  END IF;

  RETURN QUERY SELECT v_status, v_s.id, v_s.member_id, v_s.trainer_staff_id, v_s.provider_profile_id,
                      v_s.appointment_type_id, v_sl.weekday, v_sl.local_time, v_sl.duration_minutes, v_s.books_from,
                      v_periods;
END
$$;
REVOKE ALL ON FUNCTION app.lock_standing_occurrence(uuid, date) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.lock_standing_occurrence(uuid, date) TO app_api, app_worker;

-- 5.4 record_standing_skip ----------------------------------------------------------------------------------------
-- Records a skipped occurrence. Idempotent: an occurrence that exists stays as it is, and the notice goes out only with
-- the row that was inserted (its dedup key also keeps it single). p_starts_at is for display and for the notice; unlike a
-- booking it need not equal local_date + local_time (a time in a DST gap is shown as the next valid instant).
CREATE FUNCTION app.record_standing_skip(
  p_slot uuid, p_local_date date, p_starts_at timestamptz, p_reason text, p_notify boolean
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
#variable_conflict use_column
DECLARE
  v_series_id uuid;
  v_s app.standing_series%ROWTYPE;
  v_inserted integer;
BEGIN
  v_series_id := app.standing_authorize(p_slot);
  IF p_local_date IS NULL OR p_starts_at IS NULL OR p_reason IS NULL
     OR p_starts_at <= pg_catalog.clock_timestamp() THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'INVALID_REQUEST';
  END IF;
  SELECT * INTO v_s FROM app.standing_series s WHERE s.id = v_series_id;

  INSERT INTO app.standing_occurrences
    (organization_id, branch_id, series_id, slot_id, local_date, outcome, skip_reason)
  VALUES
    (v_s.organization_id, v_s.branch_id, v_s.id, p_slot, p_local_date, 'skipped', p_reason)
  ON CONFLICT (slot_id, local_date) DO NOTHING;
  GET DIAGNOSTICS v_inserted = ROW_COUNT;

  IF v_inserted = 1 AND COALESCE(p_notify, false) THEN
    INSERT INTO app.outbox_events
      (organization_id, branch_id, aggregate_kind, aggregate_id, aggregate_version, event_kind, payload_version,
       payload, dedup_key, occurred_at, available_at)
    VALUES
      (v_s.organization_id, v_s.branch_id, 'standing_series', v_s.id, v_s.version, 'standing.occurrence_skipped', 1,
       pg_catalog.jsonb_build_object('series_id', v_s.id, 'slot_id', p_slot, 'local_date', p_local_date,
                                     'starts_at', p_starts_at, 'reason', p_reason),
       'standing.skipped:' || p_slot::text || ':' || p_local_date::text, pg_catalog.now(), pg_catalog.now())
    ON CONFLICT DO NOTHING;
  END IF;
END
$$;
REVOKE ALL ON FUNCTION app.record_standing_skip(uuid, date, timestamptz, text, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.record_standing_skip(uuid, date, timestamptz, text, boolean) TO app_api, app_worker;

-- 5.5 book_standing_occurrence ------------------------------------------------------------------------------------
-- Books one occurrence after app.lock_standing_occurrence returned 'ok' in the same transaction. It re-verifies the
-- instants against the slot (any mismatch is INVALID_REQUEST), skips on a member overlap, then in a sub-transaction
-- debits the package (guarded: no row is FUNDING_CHANGED, which is not a skip) and inserts the appointment, its ledger
-- row, event and outbox event, and the occurrence. A provider overlap (the exclusion constraint) or a branch-hours
-- refusal rolls the sub-transaction back, debit included, and becomes a skip. The ledger and event rows need an
-- operation: one succeeded api_operations row per occurrence (principal = the series, key = slot:date) stands in.
-- Rows are written as actor system.
CREATE FUNCTION app.book_standing_occurrence(
  p_slot uuid, p_local_date date, p_starts_at timestamptz, p_ends_at timestamptz,
  p_period uuid, p_window uuid, p_package uuid, p_notify boolean
) RETURNS TABLE (appointment_id uuid, skip_reason text)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
#variable_conflict use_column
DECLARE
  v_series_id uuid;
  v_s app.standing_series%ROWTYPE;
  v_sl app.standing_series_slots%ROWTYPE;
  v_type app.appointment_types%ROWTYPE;
  v_appt uuid := pg_catalog.gen_random_uuid();
  v_op uuid := pg_catalog.gen_random_uuid();
  v_key text;
  v_reason text;
  v_usable integer;
  v_constraint text;
  v_message text;
BEGIN
  v_series_id := app.standing_authorize(p_slot);
  IF p_local_date IS NULL OR p_starts_at IS NULL OR p_ends_at IS NULL OR p_period IS NULL OR p_package IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'INVALID_REQUEST';
  END IF;
  SELECT * INTO v_s FROM app.standing_series s WHERE s.id = v_series_id;
  SELECT * INTO v_sl FROM app.standing_series_slots sl WHERE sl.id = p_slot;

  IF v_s.state <> 'active' OR v_sl.retired_at IS NOT NULL
     OR EXISTS (SELECT 1 FROM app.standing_occurrences o WHERE o.slot_id = p_slot AND o.local_date = p_local_date)
     OR p_starts_at <= pg_catalog.clock_timestamp()
     OR pg_catalog.date_part('dow', p_local_date) <> v_sl.weekday
     OR (p_starts_at AT TIME ZONE 'Asia/Jerusalem') <> (p_local_date + v_sl.local_time)
     OR p_ends_at - p_starts_at <> pg_catalog.make_interval(mins => v_sl.duration_minutes)
     OR NOT EXISTS (
          SELECT 1 FROM app.availability_periods p
           WHERE p.id = p_period AND p.provider_profile_id = v_s.provider_profile_id
             AND p.organization_id = v_s.organization_id AND p.branch_id = v_s.branch_id
             AND p.starts_on <= p_local_date AND p.ends_on > p_local_date) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'INVALID_REQUEST';
  END IF;

  SELECT * INTO v_type FROM app.appointment_types t
   WHERE t.id = v_s.appointment_type_id AND t.organization_id = v_s.organization_id AND t.branch_id = v_s.branch_id;
  IF NOT FOUND OR v_type.kind <> 'trainer_session' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'INVALID_REQUEST';
  END IF;

  -- the member own confirmed appointments (the app.member_busy predicate; that function judges for an API actor,
  -- so it cannot be called here). One with the series trainer is left to the provider exclusion constraint below, which
  -- records SLOT_UNAVAILABLE: the trainer's time is what is taken.
  IF EXISTS (
    SELECT 1 FROM app.appointments a
     WHERE a.organization_id = v_s.organization_id AND a.branch_id = v_s.branch_id AND a.member_id = v_s.member_id
       AND a.status = 'confirmed' AND a.starts_at < p_ends_at AND a.ends_at > p_starts_at
       AND a.provider_staff_id <> v_s.trainer_staff_id
  ) THEN
    v_reason := 'MEMBER_OVERLAP';
  END IF;

  IF v_reason IS NULL THEN
    v_key := p_slot::text || ':' || p_local_date::text;
    BEGIN
      UPDATE app.workout_packages wp SET used = used + 1
       WHERE wp.id = p_package AND wp.organization_id = v_s.organization_id AND wp.branch_id = v_s.branch_id
         AND wp.member_id = v_s.member_id AND wp.used < wp.count
         AND (wp.expires_on IS NULL OR wp.expires_on >= p_local_date);
      IF NOT FOUND THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'FUNDING_CHANGED';
      END IF;

      INSERT INTO app.api_operations
        (id, organization_id, branch_id, request_principal_id, account_id, operation_kind, idempotency_key,
         request_hash, state, http_status, replay_until, finished_at)
      VALUES
        (v_op, v_s.organization_id, v_s.branch_id, v_s.id,
         CASE WHEN session_user = 'app_api_authenticator' THEN app.ctx_account() END,
         'standing.book_occurrence', v_key, pg_catalog.sha256(pg_catalog.convert_to(v_key, 'UTF8')),
         'succeeded', 200, pg_catalog.now() + interval '1 day', pg_catalog.now());

      INSERT INTO app.appointments
        (id, organization_id, branch_id, member_id, provider_staff_id, provider_profile_id,
         appointment_type_id, kind, starts_at, ends_at, availability_period_id, availability_window_id,
         type_name_he_snapshot, type_name_en_snapshot, color_snapshot, duration_minutes,
         created_by_account_id, created_by_staff_id, created_by_role, standing_series_id)
      VALUES
        (v_appt, v_s.organization_id, v_s.branch_id, v_s.member_id, v_s.trainer_staff_id, v_s.provider_profile_id,
         v_type.id, v_type.kind, p_starts_at, p_ends_at, p_period, p_window,
         v_type.name_he, v_type.name_en, v_type.color, v_sl.duration_minutes,
         v_s.created_by_account_id, v_s.created_by_staff_id, v_s.created_by_role, v_s.id);

      INSERT INTO app.credit_ledger
        (organization_id, branch_id, member_id, package_id, appointment_id, entry_kind, delta, reason,
         actor_role, operation_id)
      VALUES
        (v_s.organization_id, v_s.branch_id, v_s.member_id, p_package, v_appt, 'consume', -1, 'booking',
         'system', v_op);

      INSERT INTO app.appointment_events
        (organization_id, branch_id, appointment_id, appointment_version, event_kind, before_redacted, after_redacted,
         actor_role, operation_id)
      VALUES
        (v_s.organization_id, v_s.branch_id, v_appt, 1, 'created', NULL,
         pg_catalog.jsonb_build_object(
           'status', 'confirmed', 'kind', v_type.kind, 'provider_staff_id', v_s.trainer_staff_id,
           'appointment_type_id', v_type.id, 'starts_at', p_starts_at, 'ends_at', p_ends_at,
           'duration_minutes', v_sl.duration_minutes, 'funding', 'package'),
         'system', v_op);

      -- what the member can still use on the start local date, after the debit above
      SELECT COALESCE(pg_catalog.sum(GREATEST(wp.count - wp.used, 0)), 0)::integer INTO v_usable
        FROM app.workout_packages wp
       WHERE wp.member_id = v_s.member_id AND wp.organization_id = v_s.organization_id
         AND wp.branch_id = v_s.branch_id AND (wp.expires_on IS NULL OR p_local_date <= wp.expires_on);

      INSERT INTO app.outbox_events
        (organization_id, branch_id, aggregate_kind, aggregate_id, aggregate_version, event_kind, payload_version,
         payload, dedup_key, occurred_at, available_at)
      VALUES
        (v_s.organization_id, v_s.branch_id, 'appointment', v_appt, 1, 'appointment.created', 2,
         pg_catalog.jsonb_build_object('appointment_id', v_appt, 'member_id', v_s.member_id,
                                       'funded_by', 'package', 'usable_after', v_usable),
         'appointment.created:' || v_appt::text || ':1', pg_catalog.now(), pg_catalog.now());

      INSERT INTO app.standing_occurrences
        (organization_id, branch_id, series_id, slot_id, local_date, outcome, appointment_id)
      VALUES
        (v_s.organization_id, v_s.branch_id, v_s.id, p_slot, p_local_date, 'booked', v_appt);
    EXCEPTION
      WHEN exclusion_violation THEN
        GET STACKED DIAGNOSTICS v_constraint = CONSTRAINT_NAME;
        IF v_constraint = 'appointments_provider_no_overlap' THEN
          v_reason := 'SLOT_UNAVAILABLE';
        ELSE
          RAISE;
        END IF;
      WHEN raise_exception THEN
        GET STACKED DIAGNOSTICS v_message = MESSAGE_TEXT;
        IF v_message = 'OUTSIDE_BRANCH_HOURS' THEN
          v_reason := 'OUTSIDE_BRANCH_HOURS';
        ELSE
          RAISE;
        END IF;
    END;
  END IF;

  IF v_reason IS NOT NULL THEN
    PERFORM app.record_standing_skip(p_slot, p_local_date, p_starts_at, v_reason, p_notify);
    RETURN QUERY SELECT NULL::uuid, v_reason;
  ELSE
    RETURN QUERY SELECT v_appt, NULL::text;
  END IF;
END
$$;
REVOKE ALL ON FUNCTION app.book_standing_occurrence(uuid, date, timestamptz, timestamptz, uuid, uuid, uuid, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.book_standing_occurrence(uuid, date, timestamptz, timestamptz, uuid, uuid, uuid, boolean)
  TO app_api, app_worker;

-- 5.6 worker_queue_standing_hours_notices -------------------------------------------------------------------------
-- A standing appointment that stays booked when the hours change (D154) gets one notice for the trainer. Returns the
-- number queued; the dedup key keeps a second run from queuing it again.
CREATE FUNCTION app.worker_queue_standing_hours_notices() RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_n integer;
BEGIN
  IF session_user <> 'app_worker_authenticator' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'FORBIDDEN';
  END IF;
  WITH queued AS (
    INSERT INTO app.outbox_events
      (organization_id, branch_id, aggregate_kind, aggregate_id, aggregate_version, event_kind, payload_version,
       payload, dedup_key, occurred_at, available_at)
    SELECT a.organization_id, a.branch_id, 'appointment', a.id, a.version, 'standing.occurrence_outside_hours', 1,
           pg_catalog.jsonb_build_object('appointment_id', a.id, 'series_id', a.standing_series_id),
           'standing.outside_hours:' || a.id::text, pg_catalog.now(), pg_catalog.now()
      FROM app.appointments a
     WHERE a.standing_series_id IS NOT NULL AND a.status = 'confirmed'
       AND a.starts_at > pg_catalog.clock_timestamp()
       AND NOT app.fits_branch_hours(a.organization_id, a.branch_id, a.starts_at, a.ends_at)
    ON CONFLICT DO NOTHING
    RETURNING 1
  )
  SELECT pg_catalog.count(*)::integer INTO v_n FROM queued;
  RETURN v_n;
END
$$;
REVOKE ALL ON FUNCTION app.worker_queue_standing_hours_notices() FROM PUBLIC;
-- app_api holds EXECUTE like every app function; the session_user check refuses it
GRANT EXECUTE ON FUNCTION app.worker_queue_standing_hours_notices() TO app_worker, app_api;

-- selectFundingPackage breaks ties by purchase date (D148), so the worker reads it
GRANT SELECT (purchased_at) ON app.workout_packages TO app_worker;

-- Two deferred constraint triggers read credit_ledger. They fire at commit as the session role, and the worker may not
-- read the ledger (worker-rls.test.ts keeps it that way), so a worker booking failed with a permission error. Both only
-- count rows and raise, and already run with an empty search_path; running them as their owner changes nothing for
-- app_api and lets the worker commit a standing booking.
ALTER FUNCTION app.check_appointment_funding() SECURITY DEFINER;
ALTER FUNCTION app.check_package_ledger() SECURITY DEFINER;
