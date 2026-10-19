-- Hardening after the Task 10 Codex triage (ledger H1-H5) and the deferrals listed after Task 10.
-- Spec: docs/pilot/DATA_MODEL_AND_API.md section 3 (invariants, lock order) and 2.3-2.4.
-- All triggers are SECURITY INVOKER. Row locks (FOR SHARE / FOR NO KEY UPDATE) need UPDATE privilege and an
-- UPDATE RLS policy on branch_pilot_settings for app_api; the grants arrive with the RLS task (T13).

-- H1: period_kind follows the provider kind (D106: trainers weekly, consultants two-weekly) ------

CREATE FUNCTION app.check_period_kind() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_kind text;
BEGIN
  SELECT pp.provider_kind INTO v_kind FROM app.provider_profiles pp
    WHERE pp.organization_id = NEW.organization_id AND pp.branch_id = NEW.branch_id
      AND pp.id = NEW.provider_profile_id;
  IF NOT FOUND THEN
    RETURN NEW;  -- the FK reports the missing provider
  END IF;
  IF NEW.period_kind IS DISTINCT FROM (CASE v_kind WHEN 'trainer' THEN 'weekly' ELSE 'two_weekly' END) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'INVALID_REQUEST';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER availability_periods_kind BEFORE INSERT OR UPDATE OF period_kind, provider_profile_id
  ON app.availability_periods FOR EACH ROW EXECUTE FUNCTION app.check_period_kind();
CREATE TRIGGER availability_templates_kind BEFORE INSERT OR UPDATE OF period_kind, provider_profile_id
  ON app.availability_templates FOR EACH ROW EXECUTE FUNCTION app.check_period_kind();

-- H2: an override window that moves between periods touches both of them ------------------------

CREATE OR REPLACE FUNCTION app.guard_period_edit() RETURNS trigger
LANGUAGE plpgsql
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

-- H3: a published_locked period is immutable (named 00_ so it runs before the other UPDATE triggers) ---

CREATE FUNCTION app.guard_locked_period() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF NEW.state <> 'published_locked'
     OR (NEW.starts_on, NEW.ends_on, NEW.period_kind, NEW.provider_profile_id, NEW.locks_at, NEW.lock_reminder_at)
        IS DISTINCT FROM
        (OLD.starts_on, OLD.ends_on, OLD.period_kind, OLD.provider_profile_id, OLD.locks_at, OLD.lock_reminder_at)
  THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'PERIOD_LOCKED';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER availability_periods_00_locked_guard BEFORE UPDATE ON app.availability_periods
  FOR EACH ROW WHEN (OLD.state = 'published_locked') EXECUTE FUNCTION app.guard_locked_period();

-- H4: the anchor congruence is also checked when a two_weekly period moves ----------------------

CREATE TRIGGER availability_periods_anchor_update BEFORE UPDATE OF starts_on, period_kind
  ON app.availability_periods
  FOR EACH ROW WHEN ((OLD.starts_on, OLD.period_kind) IS DISTINCT FROM (NEW.starts_on, NEW.period_kind))
  EXECUTE FUNCTION app.check_period_anchor();

-- H5: a kind change revalidates the child day offsets -------------------------------------------

CREATE FUNCTION app.check_kind_change_offsets() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF NEW.period_kind <> 'weekly' THEN
    RETURN NEW;
  END IF;
  IF TG_TABLE_NAME = 'availability_templates' THEN
    IF EXISTS (SELECT 1 FROM app.availability_template_windows w
               WHERE w.template_id = NEW.id AND w.day_offset > 6) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'INVALID_REQUEST';
    END IF;
  ELSIF EXISTS (SELECT 1 FROM app.availability_override_windows w
                WHERE w.period_id = NEW.id AND w.day_offset > 6) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'INVALID_REQUEST';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER availability_periods_kind_offsets BEFORE UPDATE OF period_kind ON app.availability_periods
  FOR EACH ROW WHEN (OLD.period_kind IS DISTINCT FROM NEW.period_kind)
  EXECUTE FUNCTION app.check_kind_change_offsets();
CREATE TRIGGER availability_templates_kind_offsets BEFORE UPDATE OF period_kind ON app.availability_templates
  FOR EACH ROW WHEN (OLD.period_kind IS DISTINCT FROM NEW.period_kind)
  EXECUTE FUNCTION app.check_kind_change_offsets();

-- D129: a confirmed appointment lies inside its period and, once the period is published, inside
-- the published window it is bound to. Draft periods carry no windows yet, so a staff draft booking
-- is checked against the period range only (effective draft windows are not resolved here).

CREATE FUNCTION app.check_appointment_availability() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_state text;
  v_starts_on date;
  v_ends_on date;
  v_tz text;
  v_window_start timestamptz;
  v_window_end timestamptz;
BEGIN
  SELECT p.state, p.starts_on, p.ends_on, b.timezone INTO v_state, v_starts_on, v_ends_on, v_tz
    FROM app.availability_periods p
    JOIN app.branches b ON b.organization_id = p.organization_id AND b.id = p.branch_id
    WHERE p.id = NEW.availability_period_id;
  IF NOT FOUND THEN
    RETURN NEW;  -- the FK reports the missing period
  END IF;
  IF NEW.starts_at < (v_starts_on::timestamp AT TIME ZONE v_tz)
     OR NEW.ends_at > (v_ends_on::timestamp AT TIME ZONE v_tz) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'OUTSIDE_AVAILABILITY';
  END IF;
  IF NEW.availability_window_id IS NULL THEN
    IF v_state = 'published_locked' THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'OUTSIDE_AVAILABILITY';
    END IF;
    RETURN NEW;
  END IF;
  SELECT w.starts_at, w.ends_at INTO v_window_start, v_window_end
    FROM app.published_availability_windows w
    WHERE w.id = NEW.availability_window_id AND w.period_id = NEW.availability_period_id;
  IF NOT FOUND THEN
    RETURN NEW;  -- the window FK reports a missing or foreign window
  END IF;
  IF NEW.starts_at < v_window_start OR NEW.ends_at > v_window_end THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'OUTSIDE_AVAILABILITY';
  END IF;
  RETURN NEW;
END
$$;
-- named so that it runs after the branch-hours triggers (OUTSIDE_BRANCH_HOURS is reported first)
CREATE TRIGGER appointments_within_availability_insert BEFORE INSERT ON app.appointments
  FOR EACH ROW WHEN (NEW.status = 'confirmed') EXECUTE FUNCTION app.check_appointment_availability();
CREATE TRIGGER appointments_within_availability_update
  BEFORE UPDATE OF starts_at, ends_at, availability_period_id, availability_window_id ON app.appointments
  FOR EACH ROW WHEN (
    NEW.status = 'confirmed'
    AND (OLD.starts_at, OLD.ends_at, OLD.availability_period_id, OLD.availability_window_id)
        IS DISTINCT FROM (NEW.starts_at, NEW.ends_at, NEW.availability_period_id, NEW.availability_window_id))
  EXECUTE FUNCTION app.check_appointment_availability();

-- D153 lock: bookings and hours edits serialize on the branch_pilot_settings guard row (section 3) ------
-- A STABLE function cannot lock, so the VOLATILE trigger takes the share lock before fits_branch_hours
-- reads the hours. Hours writers take FOR NO KEY UPDATE on the same row, which also covers the
-- insertion of a special-date row that no booking could have locked yet.

CREATE OR REPLACE FUNCTION app.check_branch_hours() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  PERFORM 1 FROM app.branch_pilot_settings s
    WHERE s.organization_id = NEW.organization_id AND s.branch_id = NEW.branch_id
    FOR SHARE;
  IF NOT app.fits_branch_hours(NEW.organization_id, NEW.branch_id, NEW.starts_at, NEW.ends_at) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'OUTSIDE_BRANCH_HOURS';
  END IF;
  RETURN NEW;
END
$$;

CREATE FUNCTION app.lock_branch_hours_guard() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  PERFORM 1 FROM app.branch_pilot_settings s
    WHERE s.organization_id = (CASE WHEN TG_OP = 'DELETE' THEN OLD.organization_id ELSE NEW.organization_id END)
      AND s.branch_id = (CASE WHEN TG_OP = 'DELETE' THEN OLD.branch_id ELSE NEW.branch_id END)
    FOR NO KEY UPDATE;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END
$$;
CREATE TRIGGER branch_opening_hours_guard BEFORE INSERT OR UPDATE OR DELETE ON app.branch_opening_hours
  FOR EACH ROW EXECUTE FUNCTION app.lock_branch_hours_guard();
CREATE TRIGGER branch_special_hours_guard BEFORE INSERT OR UPDATE OR DELETE ON app.branch_special_hours
  FOR EACH ROW EXECUTE FUNCTION app.lock_branch_hours_guard();
CREATE TRIGGER branch_special_hour_windows_guard BEFORE INSERT OR UPDATE OR DELETE ON app.branch_special_hour_windows
  FOR EACH ROW EXECUTE FUNCTION app.lock_branch_hours_guard();

-- Package expiry only moves later (D115; the manager extension path only ever extends) -----------------

CREATE FUNCTION app.guard_package_expiry() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF NEW.expires_on IS NOT NULL AND (OLD.expires_on IS NULL OR NEW.expires_on < OLD.expires_on) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'EXPIRY_NOT_EXTENDED';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER workout_packages_expiry_guard BEFORE UPDATE OF expires_on ON app.workout_packages
  FOR EACH ROW WHEN (OLD.expires_on IS DISTINCT FROM NEW.expires_on) EXECUTE FUNCTION app.guard_package_expiry();

-- A cancelled appointment stays cancelled (D107); a new booking is a new row --------------------------

CREATE FUNCTION app.deny_reactivation() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'APPOINTMENT_CANCELLED';
END
$$;
CREATE TRIGGER appointments_no_reactivation BEFORE UPDATE OF status ON app.appointments
  FOR EACH ROW WHEN (OLD.status = 'cancelled' AND NEW.status <> 'cancelled')
  EXECUTE FUNCTION app.deny_reactivation();
