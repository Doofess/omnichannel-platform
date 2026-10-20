-- Plan 5, Task 2: worker grants and the Friday period publication function.
-- Spec: docs/pilot/DATA_MODEL_AND_API.md section 4.4 steps 1-6 (D106/D112/D125/D139/D153/D154).
-- The worker materializes draft periods (INSERT only) and reads the inputs of the publication snapshot;
-- it never updates a period directly. The state flip, the immutable published windows, the remap of draft
-- bookings and the publication event happen in one SECURITY DEFINER function, in one transaction.

-- Read-only inputs of the snapshot (forced RLS: one SELECT policy per table) -----------------------

GRANT SELECT ON app.availability_templates, app.availability_template_windows, app.availability_override_windows,
  app.published_availability_windows, app.branch_opening_hours, app.branch_special_hours,
  app.branch_special_hour_windows, app.branch_pilot_settings TO app_worker;

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['availability_templates', 'availability_template_windows',
      'availability_override_windows', 'published_availability_windows', 'branch_opening_hours',
      'branch_special_hours', 'branch_special_hour_windows', 'branch_pilot_settings']
  LOOP
    EXECUTE format('CREATE POLICY %I ON app.%I FOR SELECT TO app_worker USING (true)',
                   t || '_worker_select', t);
  END LOOP;
END $$;

-- Materialization: the worker may create draft periods and nothing else on the table. The CHECKs derive
-- locks_at / lock_reminder_at from starts_on, and the anchor trigger reads branch_pilot_settings (SELECT above).
GRANT INSERT ON app.availability_periods TO app_worker;
CREATE POLICY availability_periods_worker_insert ON app.availability_periods FOR INSERT TO app_worker
  WITH CHECK (state = 'draft' AND override_mode = 'inherit');

-- The kind trigger locks the provider profile FOR SHARE, which needs UPDATE privilege that the worker (column-level
-- SELECT on provider_profiles) must not hold. The function reads only the provider kind and changes nothing, so it
-- runs as its owner; its search_path is already pinned.
ALTER FUNCTION app.check_period_kind() SECURITY DEFINER;

-- Appointment version: a window remap by publication is not a booking change --------------------------
-- Remapping a draft booking to its published window must keep the appointment's version (reminder jobs and
-- outbox events are keyed by it). Only an update that changes availability_window_id and nothing else
-- keeps it; every other update still bumps it. slot is a generated column, still unset in a BEFORE trigger's NEW,
-- so it is left out of the comparison (it follows starts_at / ends_at, which are compared).

CREATE FUNCTION app.touch_appointment_version() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  NEW.updated_at := pg_catalog.now();
  IF NEW.availability_window_id IS DISTINCT FROM OLD.availability_window_id
     AND (pg_catalog.to_jsonb(NEW) - '{availability_window_id,slot,updated_at,version}'::text[])
         = (pg_catalog.to_jsonb(OLD) - '{availability_window_id,slot,updated_at,version}'::text[])
  THEN
    NEW.version := OLD.version;
  ELSE
    NEW.version := OLD.version + 1;
  END IF;
  RETURN NEW;
END
$$;

DROP TRIGGER appointments_touch_version ON app.appointments;
CREATE TRIGGER appointments_touch_version BEFORE UPDATE ON app.appointments
  FOR EACH ROW EXECUTE FUNCTION app.touch_appointment_version();

REVOKE ALL ON FUNCTION app.touch_appointment_version() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.touch_appointment_version() TO app_api;

-- worker_lock_period ---------------------------------------------------------------------------------
-- Same lock order as app.lock_booking_scope: the branch_pilot_settings guard row FOR SHARE, then the period.
-- Here the period is taken FOR UPDATE, and a booking holds it FOR SHARE, so publication and bookings serialize.
-- Worker sessions only: SECURITY DEFINER hides the caller's role, so the guard checks the login role.

CREATE FUNCTION app.worker_lock_period(p_period uuid)
RETURNS TABLE (state text, version bigint, locks_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_org uuid;
  v_branch uuid;
BEGIN
  IF session_user <> 'app_worker_authenticator' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'FORBIDDEN';
  END IF;
  SELECT p.organization_id, p.branch_id INTO v_org, v_branch FROM app.availability_periods p WHERE p.id = p_period;
  IF NOT FOUND THEN
    RETURN;
  END IF;
  PERFORM 1 FROM app.branch_pilot_settings s
    WHERE s.organization_id = v_org AND s.branch_id = v_branch
    FOR SHARE;
  RETURN QUERY
    SELECT p.state, p.version, p.locks_at FROM app.availability_periods p WHERE p.id = p_period FOR UPDATE;
END
$$;

-- worker_publish_period ------------------------------------------------------------------------------
-- p_windows is [{"starts_at": ..., "ends_at": ...}] (instants); returns the publication event id.
-- Takes the locks itself (the same order as worker_lock_period; re-taking them in the caller's transaction is a
-- no-op), then reads the clock (X5), so a period edit that was admitted before the lock instant is either
-- seen here or blocked behind this FOR UPDATE.

CREATE FUNCTION app.worker_publish_period(p_period uuid, p_version bigint, p_windows jsonb)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_org uuid;
  v_branch uuid;
  v_state text;
  v_version bigint;
  v_locks_at timestamptz;
  v_staff uuid;
  v_now timestamptz;
  v_event uuid := gen_random_uuid();
BEGIN
  IF session_user <> 'app_worker_authenticator' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'FORBIDDEN';
  END IF;
  SELECT p.organization_id, p.branch_id INTO v_org, v_branch FROM app.availability_periods p WHERE p.id = p_period;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'NOT_FOUND';
  END IF;
  PERFORM 1 FROM app.branch_pilot_settings s
    WHERE s.organization_id = v_org AND s.branch_id = v_branch
    FOR SHARE;
  SELECT p.state, p.version, p.locks_at, pp.staff_id INTO v_state, v_version, v_locks_at, v_staff
    FROM app.availability_periods p
    JOIN app.provider_profiles pp
      ON pp.organization_id = p.organization_id AND pp.branch_id = p.branch_id AND pp.id = p.provider_profile_id
    WHERE p.id = p_period
    FOR UPDATE OF p;

  v_now := pg_catalog.clock_timestamp();
  IF v_state = 'published_locked' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'PERIOD_LOCKED';
  END IF;
  IF v_version <> p_version THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'STALE_VERSION';
  END IF;
  IF v_now < v_locks_at THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'PERIOD_NOT_DUE';
  END IF;
  IF p_windows IS NULL OR pg_catalog.jsonb_typeof(p_windows) <> 'array' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'INVALID_REQUEST';
  END IF;

  -- D154: every confirmed draft booking keeps its source containment inside one given window.
  IF EXISTS (
    SELECT 1 FROM app.appointments a
    WHERE a.availability_period_id = p_period AND a.status = 'confirmed' AND a.availability_window_id IS NULL
      AND NOT EXISTS (
        SELECT 1 FROM pg_catalog.jsonb_to_recordset(p_windows) AS w(starts_at timestamptz, ends_at timestamptz)
        WHERE w.starts_at <= a.starts_at AND w.ends_at >= a.ends_at))
  THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'PUBLICATION_CONTAINMENT';
  END IF;

  INSERT INTO app.published_availability_windows
    (organization_id, branch_id, period_id, provider_staff_id, starts_at, ends_at)
  SELECT v_org, v_branch, p_period, v_staff, w.starts_at, w.ends_at
    FROM pg_catalog.jsonb_to_recordset(p_windows) AS w(starts_at timestamptz, ends_at timestamptz);

  -- Windows of one period never overlap, so a booking lies inside at most one. The version is kept by
  -- app.touch_appointment_version; nothing is recreated.
  UPDATE app.appointments a SET availability_window_id = w.id
    FROM app.published_availability_windows w
    WHERE a.availability_period_id = p_period AND a.status = 'confirmed' AND a.availability_window_id IS NULL
      AND w.period_id = p_period AND w.starts_at <= a.starts_at AND w.ends_at >= a.ends_at;

  -- aggregate_version is the period version this publication creates (touch_version adds 1).
  INSERT INTO app.outbox_events
    (id, organization_id, branch_id, aggregate_kind, aggregate_id, aggregate_version, event_kind, payload_version,
     payload, dedup_key, occurred_at, available_at)
  VALUES (v_event, v_org, v_branch, 'availability_period', p_period, v_version + 1, 'availability.published', 1,
          pg_catalog.jsonb_build_object('period_id', p_period), 'availability.published:' || p_period::text,
          v_now, v_now);

  UPDATE app.availability_periods p
    SET state = 'published_locked', published_at = v_now, publication_event_id = v_event
    WHERE p.id = p_period;

  RETURN v_event;
END
$$;

REVOKE ALL ON FUNCTION app.worker_lock_period(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.worker_publish_period(uuid, bigint, jsonb) FROM PUBLIC;
-- app_api holds EXECUTE on every app function (catalog test); the session_user guard refuses it.
GRANT EXECUTE ON FUNCTION app.worker_lock_period(uuid) TO app_worker, app_api;
GRANT EXECUTE ON FUNCTION app.worker_publish_period(uuid, bigint, jsonb) TO app_worker, app_api;
