-- Staff, catalog, branch hours and SQL branch-hours containment.
-- Spec: docs/pilot/DATA_MODEL_AND_API.md sections 2.2 and 2.3 (hours tables), 3 (branch hours).

-- staff_members -------------------------------------------------------------------------------

CREATE TABLE app.staff_members (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id  uuid NOT NULL REFERENCES app.organizations (id),
  account_id       uuid REFERENCES app.app_accounts (id),
  display_name     text NOT NULL,
  form_of_address  text,
  state            text NOT NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  version          bigint NOT NULL DEFAULT 1,
  CONSTRAINT staff_members_org_id_key UNIQUE (organization_id, id),
  -- unique while linked (NULLs never collide)
  CONSTRAINT staff_members_org_account_key UNIQUE (organization_id, account_id),
  CONSTRAINT staff_members_display_name_nonblank CHECK (btrim(display_name) <> ''),
  CONSTRAINT staff_members_form_of_address_check
    CHECK (form_of_address IS NULL OR form_of_address IN ('masculine', 'feminine', 'prefer_not_to_say')),
  CONSTRAINT staff_members_state_check CHECK (state IN ('invited', 'active', 'disabled')),
  CONSTRAINT staff_members_version_check CHECK (version >= 1)
);
CREATE INDEX staff_members_account_idx ON app.staff_members (account_id);
CREATE TRIGGER staff_members_touch_version BEFORE UPDATE ON app.staff_members
  FOR EACH ROW EXECUTE FUNCTION app.touch_version();

-- Forward references from the identity migration (staff actors and registering staff).
ALTER TABLE app.phone_registry
  ADD CONSTRAINT phone_registry_staff_fk FOREIGN KEY (organization_id, registered_by_staff_id)
  REFERENCES app.staff_members (organization_id, id);
ALTER TABLE app.admission_events
  ADD CONSTRAINT admission_events_actor_staff_fk FOREIGN KEY (organization_id, actor_staff_id)
  REFERENCES app.staff_members (organization_id, id);
ALTER TABLE app.recovery_requests
  ADD CONSTRAINT recovery_requests_actor_staff_fk FOREIGN KEY (organization_id, actor_staff_id)
  REFERENCES app.staff_members (organization_id, id);
CREATE INDEX admission_events_actor_staff_idx ON app.admission_events (organization_id, actor_staff_id);
CREATE INDEX recovery_requests_actor_staff_idx ON app.recovery_requests (organization_id, actor_staff_id);

-- staff_role_grants ---------------------------------------------------------------------------

CREATE TABLE app.staff_role_grants (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id       uuid NOT NULL,
  branch_id             uuid NOT NULL,
  staff_id              uuid NOT NULL,
  role                  text NOT NULL,
  can_read              boolean NOT NULL,
  can_write             boolean NOT NULL,
  granted_by_account_id uuid REFERENCES app.app_accounts (id),
  granted_at            timestamptz NOT NULL DEFAULT now(),
  revoked_at            timestamptz,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  version               bigint NOT NULL DEFAULT 1,
  CONSTRAINT staff_role_grants_branch_fk FOREIGN KEY (organization_id, branch_id)
    REFERENCES app.branches (organization_id, id),
  CONSTRAINT staff_role_grants_staff_fk FOREIGN KEY (organization_id, staff_id)
    REFERENCES app.staff_members (organization_id, id),
  CONSTRAINT staff_role_grants_org_branch_id_key UNIQUE (organization_id, branch_id, id),
  CONSTRAINT staff_role_grants_role_check
    CHECK (role IN ('trainer', 'consultant', 'receptionist', 'manager')),
  CONSTRAINT staff_role_grants_write_implies_read CHECK (can_read OR NOT can_write),
  CONSTRAINT staff_role_grants_version_check CHECK (version >= 1)
);
CREATE UNIQUE INDEX staff_role_grants_live_key
  ON app.staff_role_grants (organization_id, branch_id, staff_id, role) WHERE revoked_at IS NULL;
CREATE INDEX staff_role_grants_role_idx
  ON app.staff_role_grants (organization_id, branch_id, role, revoked_at, staff_id);
CREATE INDEX staff_role_grants_staff_revoked_idx ON app.staff_role_grants (staff_id, revoked_at);
CREATE INDEX staff_role_grants_granted_by_idx ON app.staff_role_grants (granted_by_account_id);
CREATE TRIGGER staff_role_grants_touch_version BEFORE UPDATE ON app.staff_role_grants
  FOR EACH ROW EXECUTE FUNCTION app.touch_version();

-- provider_profiles ---------------------------------------------------------------------------

CREATE TABLE app.provider_profiles (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id      uuid NOT NULL,
  branch_id            uuid NOT NULL,
  staff_id             uuid NOT NULL,
  provider_kind        text NOT NULL,
  enabled              boolean NOT NULL,
  whatsapp_opt_in      boolean NOT NULL,
  whatsapp_phone_e164  text,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  version              bigint NOT NULL DEFAULT 1,
  CONSTRAINT provider_profiles_branch_fk FOREIGN KEY (organization_id, branch_id)
    REFERENCES app.branches (organization_id, id),
  CONSTRAINT provider_profiles_staff_fk FOREIGN KEY (organization_id, staff_id)
    REFERENCES app.staff_members (organization_id, id),
  CONSTRAINT provider_profiles_org_branch_staff_kind_key
    UNIQUE (organization_id, branch_id, staff_id, provider_kind),
  CONSTRAINT provider_profiles_org_branch_id_key UNIQUE (organization_id, branch_id, id),
  -- target for appointments' provider references (provider and its staff id must match)
  CONSTRAINT provider_profiles_org_branch_id_staff_key UNIQUE (organization_id, branch_id, id, staff_id),
  CONSTRAINT provider_profiles_kind_check CHECK (provider_kind IN ('trainer', 'consultant')),
  CONSTRAINT provider_profiles_phone_e164 CHECK (whatsapp_phone_e164 ~ '^\+[1-9][0-9]{1,14}$'),
  CONSTRAINT provider_profiles_opt_in_needs_number
    CHECK (NOT whatsapp_opt_in OR whatsapp_phone_e164 IS NOT NULL),
  CONSTRAINT provider_profiles_version_check CHECK (version >= 1)
);
CREATE INDEX provider_profiles_staff_idx ON app.provider_profiles (organization_id, staff_id);
CREATE TRIGGER provider_profiles_touch_version BEFORE UPDATE ON app.provider_profiles
  FOR EACH ROW EXECUTE FUNCTION app.touch_version();

-- trainer_settings ----------------------------------------------------------------------------

CREATE TABLE app.trainer_settings (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id  uuid NOT NULL,
  staff_id         uuid NOT NULL,
  min_notice_hours smallint NOT NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  version          bigint NOT NULL DEFAULT 1,
  CONSTRAINT trainer_settings_staff_fk FOREIGN KEY (organization_id, staff_id)
    REFERENCES app.staff_members (organization_id, id),
  CONSTRAINT trainer_settings_org_staff_key UNIQUE (organization_id, staff_id),
  CONSTRAINT trainer_settings_min_notice_range CHECK (min_notice_hours BETWEEN 6 AND 36),
  CONSTRAINT trainer_settings_version_check CHECK (version >= 1)
);
CREATE TRIGGER trainer_settings_touch_version BEFORE UPDATE ON app.trainer_settings
  FOR EACH ROW EXECUTE FUNCTION app.touch_version();

-- appointment_types ---------------------------------------------------------------------------

CREATE TABLE app.appointment_types (
  id                        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id           uuid NOT NULL,
  branch_id                 uuid NOT NULL,
  kind                      text NOT NULL,
  name_he                   text NOT NULL,
  name_en                   text NOT NULL,
  color                     text NOT NULL,
  default_duration_minutes  integer NOT NULL,
  enabled                   boolean NOT NULL,
  created_at                timestamptz NOT NULL DEFAULT now(),
  updated_at                timestamptz NOT NULL DEFAULT now(),
  version                   bigint NOT NULL DEFAULT 1,
  CONSTRAINT appointment_types_branch_fk FOREIGN KEY (organization_id, branch_id)
    REFERENCES app.branches (organization_id, id),
  CONSTRAINT appointment_types_org_branch_id_key UNIQUE (organization_id, branch_id, id),
  CONSTRAINT appointment_types_kind_check CHECK (kind IN ('trainer_session', 'consultant_meeting')),
  CONSTRAINT appointment_types_names_nonblank CHECK (btrim(name_he) <> '' AND btrim(name_en) <> ''),
  CONSTRAINT appointment_types_color_check CHECK (color ~ '^#[0-9A-Fa-f]{6}$'),
  CONSTRAINT appointment_types_duration_check CHECK (default_duration_minutes > 0),
  CONSTRAINT appointment_types_version_check CHECK (version >= 1)
);
CREATE INDEX appointment_types_org_branch_enabled_kind_idx
  ON app.appointment_types (organization_id, branch_id, enabled, kind, id);
CREATE TRIGGER appointment_types_touch_version BEFORE UPDATE ON app.appointment_types
  FOR EACH ROW EXECUTE FUNCTION app.touch_version();

-- branch hours --------------------------------------------------------------------------------

CREATE TYPE app.timerange AS RANGE (subtype = time);

CREATE TABLE app.branch_opening_hours (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id  uuid NOT NULL,
  branch_id        uuid NOT NULL,
  weekday          smallint NOT NULL,
  local_start      time NOT NULL,
  local_end        time NOT NULL,
  revision         bigint NOT NULL DEFAULT 1,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  version          bigint NOT NULL DEFAULT 1,
  CONSTRAINT branch_opening_hours_branch_fk FOREIGN KEY (organization_id, branch_id)
    REFERENCES app.branches (organization_id, id),
  CONSTRAINT branch_opening_hours_weekday_check CHECK (weekday BETWEEN 0 AND 6),
  CONSTRAINT branch_opening_hours_window_valid
    CHECK (local_start < local_end AND local_end <= time '23:59:59'),
  CONSTRAINT branch_opening_hours_revision_check CHECK (revision >= 0),
  CONSTRAINT branch_opening_hours_version_check CHECK (version >= 1),
  CONSTRAINT branch_opening_hours_no_overlap EXCLUDE USING gist (
    branch_id WITH =, weekday WITH =, app.timerange(local_start, local_end) WITH &&)
);
CREATE INDEX branch_opening_hours_org_branch_weekday_idx
  ON app.branch_opening_hours (organization_id, branch_id, weekday, local_start);
CREATE TRIGGER branch_opening_hours_touch_version BEFORE UPDATE ON app.branch_opening_hours
  FOR EACH ROW EXECUTE FUNCTION app.touch_version();

CREATE TABLE app.branch_special_hours (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id  uuid NOT NULL,
  branch_id        uuid NOT NULL,
  local_date       date NOT NULL,
  closed           boolean NOT NULL,
  reason           text,
  revision         bigint NOT NULL DEFAULT 1,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  version          bigint NOT NULL DEFAULT 1,
  CONSTRAINT branch_special_hours_branch_fk FOREIGN KEY (organization_id, branch_id)
    REFERENCES app.branches (organization_id, id),
  CONSTRAINT branch_special_hours_org_branch_date_key UNIQUE (organization_id, branch_id, local_date),
  CONSTRAINT branch_special_hours_org_branch_id_key UNIQUE (organization_id, branch_id, id),
  CONSTRAINT branch_special_hours_revision_check CHECK (revision >= 0),
  CONSTRAINT branch_special_hours_version_check CHECK (version >= 1)
);
CREATE TRIGGER branch_special_hours_touch_version BEFORE UPDATE ON app.branch_special_hours
  FOR EACH ROW EXECUTE FUNCTION app.touch_version();

CREATE TABLE app.branch_special_hour_windows (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id   uuid NOT NULL,
  branch_id         uuid NOT NULL,
  special_hours_id  uuid NOT NULL,
  local_start       time NOT NULL,
  local_end         time NOT NULL,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  version           bigint NOT NULL DEFAULT 1,
  CONSTRAINT branch_special_hour_windows_parent_fk FOREIGN KEY (organization_id, branch_id, special_hours_id)
    REFERENCES app.branch_special_hours (organization_id, branch_id, id),
  CONSTRAINT branch_special_hour_windows_window_valid
    CHECK (local_start < local_end AND local_end <= time '23:59:59'),
  CONSTRAINT branch_special_hour_windows_version_check CHECK (version >= 1),
  CONSTRAINT branch_special_hour_windows_no_overlap EXCLUDE USING gist (
    special_hours_id WITH =, app.timerange(local_start, local_end) WITH &&)
);
CREATE INDEX branch_special_hour_windows_parent_idx
  ON app.branch_special_hour_windows (special_hours_id, local_start);
CREATE INDEX branch_special_hour_windows_branch_idx
  ON app.branch_special_hour_windows (organization_id, branch_id, special_hours_id);
CREATE TRIGGER branch_special_hour_windows_touch_version BEFORE UPDATE ON app.branch_special_hour_windows
  FOR EACH ROW EXECUTE FUNCTION app.touch_version();

-- Deferred parent/window consistency: closed => zero windows; open => at least one. -------------

CREATE FUNCTION app.check_special_hours_parent(p_special_hours_id uuid) RETURNS void
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_closed boolean;
  v_windows integer;
BEGIN
  SELECT closed INTO v_closed FROM app.branch_special_hours WHERE id = p_special_hours_id;
  IF NOT FOUND THEN
    RETURN;  -- parent no longer exists, nothing to reconcile
  END IF;
  SELECT count(*) INTO v_windows
    FROM app.branch_special_hour_windows WHERE special_hours_id = p_special_hours_id;
  IF (v_closed AND v_windows > 0) OR (NOT v_closed AND v_windows = 0) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'WINDOW_INVALID';
  END IF;
END
$$;

CREATE FUNCTION app.special_hours_parent_trigger() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF TG_TABLE_NAME = 'branch_special_hours' THEN
    IF TG_OP <> 'DELETE' THEN
      PERFORM app.check_special_hours_parent(NEW.id);
    END IF;
  ELSE
    IF TG_OP <> 'DELETE' THEN
      PERFORM app.check_special_hours_parent(NEW.special_hours_id);
    END IF;
    IF TG_OP <> 'INSERT' AND (TG_OP = 'DELETE' OR OLD.special_hours_id IS DISTINCT FROM NEW.special_hours_id) THEN
      PERFORM app.check_special_hours_parent(OLD.special_hours_id);
    END IF;
  END IF;
  RETURN NULL;
END
$$;

CREATE CONSTRAINT TRIGGER branch_special_hours_consistency
  AFTER INSERT OR UPDATE ON app.branch_special_hours
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION app.special_hours_parent_trigger();
CREATE CONSTRAINT TRIGGER branch_special_hour_windows_consistency
  AFTER INSERT OR UPDATE OR DELETE ON app.branch_special_hour_windows
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION app.special_hours_parent_trigger();

-- app.fits_branch_hours: SQL twin of fitsBranchHours in @omni/booking-domain (D150-D153). ------

CREATE FUNCTION app.fits_branch_hours(
  p_org uuid, p_branch uuid, p_starts timestamptz, p_ends timestamptz
) RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_tz text;
  v_local_start timestamp;
  v_local_end timestamp;
  v_special_id uuid;
  v_closed boolean;
BEGIN
  SELECT b.timezone INTO v_tz
    FROM app.branches b WHERE b.organization_id = p_org AND b.id = p_branch;
  IF NOT FOUND THEN
    RETURN false;
  END IF;
  v_local_start := p_starts AT TIME ZONE v_tz;
  v_local_end := p_ends AT TIME ZONE v_tz;
  -- an interval that crosses local midnight never fits
  IF v_local_end::date <> v_local_start::date THEN
    RETURN false;
  END IF;
  SELECT s.id, s.closed INTO v_special_id, v_closed
    FROM app.branch_special_hours s
    WHERE s.organization_id = p_org AND s.branch_id = p_branch AND s.local_date = v_local_start::date;
  IF FOUND THEN
    IF v_closed THEN
      RETURN false;
    END IF;
    RETURN EXISTS (
      SELECT 1 FROM app.branch_special_hour_windows w
      WHERE w.special_hours_id = v_special_id
        AND w.local_start <= v_local_start::time
        AND v_local_end::time <= w.local_end);
  END IF;
  RETURN EXISTS (
    SELECT 1 FROM app.branch_opening_hours h
    WHERE h.organization_id = p_org AND h.branch_id = p_branch
      AND h.weekday = EXTRACT(dow FROM v_local_start::date)::smallint
      AND h.local_start <= v_local_start::time
      AND v_local_end::time <= h.local_end);
END
$$;
