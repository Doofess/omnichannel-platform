-- Availability templates, periods, overrides and published windows.
-- Spec: docs/pilot/DATA_MODEL_AND_API.md section 2.3 (availability tables), 3 (period lock).
-- Forward reference left for a later migration: availability_periods.publication_event_id has no FK yet.

-- availability_templates -------------------------------------------------------------------------

CREATE TABLE app.availability_templates (
  id                              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id                 uuid NOT NULL,
  branch_id                       uuid NOT NULL,
  provider_profile_id             uuid NOT NULL,
  period_kind                     text NOT NULL,
  revision                        bigint NOT NULL DEFAULT 1,
  initialized_from_hours_revision bigint,
  explicitly_cleared              boolean NOT NULL DEFAULT false,
  created_at                      timestamptz NOT NULL DEFAULT now(),
  updated_at                      timestamptz NOT NULL DEFAULT now(),
  version                         bigint NOT NULL DEFAULT 1,
  CONSTRAINT availability_templates_provider_fk FOREIGN KEY (organization_id, branch_id, provider_profile_id)
    REFERENCES app.provider_profiles (organization_id, branch_id, id),
  CONSTRAINT availability_templates_profile_key UNIQUE (provider_profile_id),
  CONSTRAINT availability_templates_org_branch_id_key UNIQUE (organization_id, branch_id, id),
  CONSTRAINT availability_templates_kind_check CHECK (period_kind IN ('weekly', 'two_weekly')),
  CONSTRAINT availability_templates_revision_check CHECK (revision >= 0),
  CONSTRAINT availability_templates_version_check CHECK (version >= 1)
);
CREATE TRIGGER availability_templates_touch_version BEFORE UPDATE ON app.availability_templates
  FOR EACH ROW EXECUTE FUNCTION app.touch_version();

CREATE TABLE app.availability_template_windows (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id  uuid NOT NULL,
  branch_id        uuid NOT NULL,
  template_id      uuid NOT NULL,
  day_offset       smallint NOT NULL,
  local_start      time NOT NULL,
  local_end        time NOT NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT availability_template_windows_template_fk FOREIGN KEY (organization_id, branch_id, template_id)
    REFERENCES app.availability_templates (organization_id, branch_id, id),
  CONSTRAINT availability_template_windows_day_offset_check CHECK (day_offset BETWEEN 0 AND 13),
  CONSTRAINT availability_template_windows_window_valid
    CHECK (local_start < local_end AND local_end <= time '23:59:59'),
  CONSTRAINT availability_template_windows_no_overlap EXCLUDE USING gist (
    template_id WITH =, day_offset WITH =, app.timerange(local_start, local_end) WITH &&)
);
CREATE INDEX availability_template_windows_idx
  ON app.availability_template_windows (template_id, day_offset, local_start);
CREATE INDEX availability_template_windows_branch_idx
  ON app.availability_template_windows (organization_id, branch_id, template_id);

-- availability_periods ---------------------------------------------------------------------------
-- The lock and reminder instants are Friday 12:00 and Wednesday 18:00 Asia/Jerusalem wall time (D125/D126).
-- CHECK constraints may use STABLE expressions, so the zone conversion lives in the constraint itself.

CREATE TABLE app.availability_periods (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id      uuid NOT NULL,
  branch_id            uuid NOT NULL,
  provider_profile_id  uuid NOT NULL,
  period_kind          text NOT NULL,
  starts_on            date NOT NULL,
  ends_on              date NOT NULL,
  locks_at             timestamptz NOT NULL,
  lock_reminder_at     timestamptz NOT NULL,
  state                text NOT NULL DEFAULT 'draft',
  override_mode        text NOT NULL DEFAULT 'inherit',
  template_revision    bigint,
  published_at         timestamptz,
  publication_event_id uuid,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  version              bigint NOT NULL DEFAULT 1,
  CONSTRAINT availability_periods_provider_fk FOREIGN KEY (organization_id, branch_id, provider_profile_id)
    REFERENCES app.provider_profiles (organization_id, branch_id, id),
  CONSTRAINT availability_periods_profile_start_key UNIQUE (provider_profile_id, starts_on),
  CONSTRAINT availability_periods_org_branch_id_key UNIQUE (organization_id, branch_id, id),
  CONSTRAINT availability_periods_kind_check CHECK (period_kind IN ('weekly', 'two_weekly')),
  CONSTRAINT availability_periods_state_check CHECK (state IN ('draft', 'published_locked')),
  CONSTRAINT availability_periods_override_mode_check CHECK (override_mode IN ('inherit', 'replace')),
  CONSTRAINT availability_periods_starts_sunday CHECK (extract(dow FROM starts_on) = 0),
  CONSTRAINT availability_periods_ends_on_check
    CHECK (ends_on = starts_on + CASE period_kind WHEN 'weekly' THEN 7 ELSE 14 END),
  CONSTRAINT availability_periods_locks_at_check
    CHECK (locks_at = ((starts_on - 2) + time '12:00') AT TIME ZONE 'Asia/Jerusalem'),
  CONSTRAINT availability_periods_lock_reminder_at_check
    CHECK (lock_reminder_at = ((starts_on - 4) + time '18:00') AT TIME ZONE 'Asia/Jerusalem'),
  CONSTRAINT availability_periods_publication_check CHECK (
    (state = 'draft' AND published_at IS NULL AND publication_event_id IS NULL)
    OR (state = 'published_locked' AND published_at IS NOT NULL AND publication_event_id IS NOT NULL)),
  CONSTRAINT availability_periods_version_check CHECK (version >= 1),
  CONSTRAINT availability_periods_no_overlap EXCLUDE USING gist (
    provider_profile_id WITH =, daterange(starts_on, ends_on) WITH &&)
);
CREATE INDEX availability_periods_due_idx ON app.availability_periods (state, locks_at, id);
CREATE INDEX availability_periods_branch_idx ON app.availability_periods (organization_id, branch_id, starts_on);
CREATE TRIGGER availability_periods_touch_version BEFORE UPDATE ON app.availability_periods
  FOR EACH ROW EXECUTE FUNCTION app.touch_version();

-- Two-weekly periods must be congruent (mod 14 days) with the branch consultant anchor Sunday.
CREATE FUNCTION app.check_period_anchor() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_anchor date;
BEGIN
  IF NEW.period_kind <> 'two_weekly' THEN
    RETURN NEW;
  END IF;
  SELECT s.consultant_anchor_sunday INTO v_anchor
    FROM app.branch_pilot_settings s
    WHERE s.organization_id = NEW.organization_id AND s.branch_id = NEW.branch_id;
  IF v_anchor IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'CONFIGURATION_INCOMPLETE';
  END IF;
  IF (NEW.starts_on - v_anchor) % 14 <> 0 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'INVALID_REQUEST';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER availability_periods_anchor BEFORE INSERT ON app.availability_periods
  FOR EACH ROW EXECUTE FUNCTION app.check_period_anchor();

-- availability_override_windows ------------------------------------------------------------------

CREATE TABLE app.availability_override_windows (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id  uuid NOT NULL,
  branch_id        uuid NOT NULL,
  period_id        uuid NOT NULL,
  day_offset       smallint NOT NULL,
  local_start      time NOT NULL,
  local_end        time NOT NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT availability_override_windows_period_fk FOREIGN KEY (organization_id, branch_id, period_id)
    REFERENCES app.availability_periods (organization_id, branch_id, id),
  CONSTRAINT availability_override_windows_day_offset_check CHECK (day_offset BETWEEN 0 AND 13),
  CONSTRAINT availability_override_windows_window_valid
    CHECK (local_start < local_end AND local_end <= time '23:59:59'),
  CONSTRAINT availability_override_windows_no_overlap EXCLUDE USING gist (
    period_id WITH =, day_offset WITH =, app.timerange(local_start, local_end) WITH &&)
);
CREATE INDEX availability_override_windows_idx
  ON app.availability_override_windows (period_id, day_offset, local_start);
CREATE INDEX availability_override_windows_branch_idx
  ON app.availability_override_windows (organization_id, branch_id, period_id);

-- day_offset must fit the parent kind: 0..6 weekly, 0..13 two_weekly.
CREATE FUNCTION app.check_window_offset() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_kind text;
BEGIN
  IF TG_TABLE_NAME = 'availability_template_windows' THEN
    SELECT t.period_kind INTO v_kind FROM app.availability_templates t WHERE t.id = NEW.template_id;
  ELSE
    SELECT p.period_kind INTO v_kind FROM app.availability_periods p WHERE p.id = NEW.period_id;
  END IF;
  IF v_kind = 'weekly' AND NEW.day_offset > 6 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'INVALID_REQUEST';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER availability_template_windows_offset BEFORE INSERT OR UPDATE ON app.availability_template_windows
  FOR EACH ROW EXECUTE FUNCTION app.check_window_offset();
CREATE TRIGGER availability_override_windows_offset BEFORE INSERT OR UPDATE ON app.availability_override_windows
  FOR EACH ROW EXECUTE FUNCTION app.check_window_offset();

-- Period edit guard: overrides and override_mode are frozen once published or past the lock instant.
CREATE FUNCTION app.guard_period_edit() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_period_id uuid;
  v_state text;
  v_locks_at timestamptz;
BEGIN
  IF TG_TABLE_NAME = 'availability_periods' THEN
    v_state := OLD.state;
    v_locks_at := OLD.locks_at;
  ELSE
    v_period_id := CASE WHEN TG_OP = 'DELETE' THEN OLD.period_id ELSE NEW.period_id END;
    SELECT p.state, p.locks_at INTO v_state, v_locks_at
      FROM app.availability_periods p WHERE p.id = v_period_id FOR SHARE;
    IF NOT FOUND THEN
      RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;  -- the FK reports the missing parent
    END IF;
  END IF;
  IF v_state = 'published_locked' OR pg_catalog.clock_timestamp() >= v_locks_at THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'PERIOD_LOCKED';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END
$$;
CREATE TRIGGER availability_override_windows_guard BEFORE INSERT OR UPDATE OR DELETE ON app.availability_override_windows
  FOR EACH ROW EXECUTE FUNCTION app.guard_period_edit();
CREATE TRIGGER availability_periods_override_mode_guard BEFORE UPDATE OF override_mode ON app.availability_periods
  FOR EACH ROW WHEN (OLD.override_mode IS DISTINCT FROM NEW.override_mode)
  EXECUTE FUNCTION app.guard_period_edit();

-- published_availability_windows -----------------------------------------------------------------

CREATE TABLE app.published_availability_windows (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id   uuid NOT NULL,
  branch_id         uuid NOT NULL,
  period_id         uuid NOT NULL,
  provider_staff_id uuid NOT NULL,
  starts_at         timestamptz NOT NULL,
  ends_at           timestamptz NOT NULL,
  open_range        tstzrange GENERATED ALWAYS AS (tstzrange(starts_at, ends_at, '[)')) STORED,
  created_at        timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT published_availability_windows_period_fk FOREIGN KEY (organization_id, branch_id, period_id)
    REFERENCES app.availability_periods (organization_id, branch_id, id),
  CONSTRAINT published_availability_windows_staff_fk FOREIGN KEY (organization_id, provider_staff_id)
    REFERENCES app.staff_members (organization_id, id),
  CONSTRAINT published_availability_windows_org_branch_id_key UNIQUE (organization_id, branch_id, id),
  CONSTRAINT published_availability_windows_range_valid CHECK (starts_at < ends_at),
  CONSTRAINT published_availability_windows_no_overlap EXCLUDE USING gist (
    period_id WITH =, open_range WITH &&)
);
CREATE INDEX published_availability_windows_staff_idx
  ON app.published_availability_windows (provider_staff_id, starts_at);
CREATE INDEX published_availability_windows_branch_idx
  ON app.published_availability_windows (organization_id, branch_id, period_id);
CREATE TRIGGER published_availability_windows_immutable BEFORE UPDATE OR DELETE ON app.published_availability_windows
  FOR EACH ROW EXECUTE FUNCTION app.deny_change();

-- The window must lie inside its period (branch-local midnights) and belong to the period's provider.
CREATE FUNCTION app.check_published_window() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_starts_on date;
  v_ends_on date;
  v_staff_id uuid;
  v_tz text;
BEGIN
  SELECT p.starts_on, p.ends_on, pp.staff_id, b.timezone
    INTO v_starts_on, v_ends_on, v_staff_id, v_tz
    FROM app.availability_periods p
    JOIN app.provider_profiles pp
      ON pp.organization_id = p.organization_id AND pp.branch_id = p.branch_id AND pp.id = p.provider_profile_id
    JOIN app.branches b ON b.organization_id = p.organization_id AND b.id = p.branch_id
    WHERE p.id = NEW.period_id;
  IF NOT FOUND THEN
    RETURN NEW;  -- the FK reports the missing parent
  END IF;
  IF NEW.provider_staff_id <> v_staff_id
     OR NEW.starts_at < (v_starts_on::timestamp AT TIME ZONE v_tz)
     OR NEW.ends_at > (v_ends_on::timestamp AT TIME ZONE v_tz) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'INVALID_REQUEST';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER published_availability_windows_check BEFORE INSERT ON app.published_availability_windows
  FOR EACH ROW EXECUTE FUNCTION app.check_published_window();
