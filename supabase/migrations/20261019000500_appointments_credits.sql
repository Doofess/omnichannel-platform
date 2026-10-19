-- Trainer assignments, workout packages, credit overrides, credit ledger, appointments and events.
-- Spec: docs/pilot/DATA_MODEL_AND_API.md section 2.4 (tables), 3 (invariants), 4.1-4.3 (sequences).
-- Forward references left for later migrations: workout_packages.import_row_id and
-- credit_ledger.operation_id / appointment_events.operation_id have no FK yet (import and
-- api_operations tables arrive with Task 12).

-- Composite-FK targets on earlier tables ------------------------------------------------------

ALTER TABLE app.appointment_types
  ADD CONSTRAINT appointment_types_org_branch_id_kind_key UNIQUE (organization_id, branch_id, id, kind);
ALTER TABLE app.availability_periods
  ADD CONSTRAINT availability_periods_org_branch_id_profile_key
  UNIQUE (organization_id, branch_id, id, provider_profile_id);
ALTER TABLE app.published_availability_windows
  ADD CONSTRAINT published_availability_windows_org_branch_period_id_key
  UNIQUE (organization_id, branch_id, period_id, id);

-- trainer_assignments ---------------------------------------------------------------------------

CREATE TABLE app.trainer_assignments (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id   uuid NOT NULL,
  branch_id         uuid NOT NULL,
  member_id         uuid NOT NULL,
  trainer_staff_id  uuid NOT NULL,
  valid_from        timestamptz NOT NULL,
  valid_until       timestamptz,
  reason            text NOT NULL,
  actor_user_id     uuid REFERENCES app.app_accounts (id),
  actor_staff_id    uuid,
  actor_operator_id uuid,
  actor_role        text NOT NULL,
  actor_session_id  uuid REFERENCES app.session_access (id),
  created_at        timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT trainer_assignments_member_fk FOREIGN KEY (organization_id, branch_id, member_id)
    REFERENCES app.member_records (organization_id, branch_id, id),
  CONSTRAINT trainer_assignments_trainer_fk FOREIGN KEY (organization_id, trainer_staff_id)
    REFERENCES app.staff_members (organization_id, id),
  CONSTRAINT trainer_assignments_actor_staff_fk FOREIGN KEY (organization_id, actor_staff_id)
    REFERENCES app.staff_members (organization_id, id),
  CONSTRAINT trainer_assignments_interval_check CHECK (valid_until IS NULL OR valid_from < valid_until),
  CONSTRAINT trainer_assignments_reason_nonblank CHECK (btrim(reason) <> ''),
  CONSTRAINT trainer_assignments_actor_role_check CHECK (actor_role IN (
    'member', 'trainer', 'consultant', 'receptionist', 'manager', 'system', 'operator')),
  -- one current (open-ended) assignment per member falls out of this: two open ranges overlap
  CONSTRAINT trainer_assignments_no_overlap EXCLUDE USING gist (
    member_id WITH =, tstzrange(valid_from, valid_until, '[)') WITH &&)
);
CREATE INDEX trainer_assignments_trainer_idx
  ON app.trainer_assignments (organization_id, branch_id, trainer_staff_id, valid_until, member_id);
CREATE INDEX trainer_assignments_member_idx
  ON app.trainer_assignments (organization_id, branch_id, member_id);
CREATE INDEX trainer_assignments_trainer_fk_idx ON app.trainer_assignments (organization_id, trainer_staff_id);
CREATE INDEX trainer_assignments_actor_user_idx ON app.trainer_assignments (actor_user_id);
CREATE INDEX trainer_assignments_actor_staff_idx ON app.trainer_assignments (organization_id, actor_staff_id);
CREATE INDEX trainer_assignments_actor_session_idx ON app.trainer_assignments (actor_session_id);

-- Closed rows are immutable; no row is ever deleted.
CREATE TRIGGER trainer_assignments_closed_immutable BEFORE UPDATE ON app.trainer_assignments
  FOR EACH ROW WHEN (OLD.valid_until IS NOT NULL) EXECUTE FUNCTION app.deny_change();
CREATE TRIGGER trainer_assignments_no_delete BEFORE DELETE ON app.trainer_assignments
  FOR EACH ROW EXECUTE FUNCTION app.deny_change();

-- The assigned staff member must be a trainer of the same branch.
CREATE FUNCTION app.check_assignment_trainer() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM app.provider_profiles pp
    WHERE pp.organization_id = NEW.organization_id AND pp.branch_id = NEW.branch_id
      AND pp.staff_id = NEW.trainer_staff_id AND pp.provider_kind = 'trainer') THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'PROVIDER_UNAVAILABLE';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER trainer_assignments_trainer BEFORE INSERT ON app.trainer_assignments
  FOR EACH ROW EXECUTE FUNCTION app.check_assignment_trainer();

-- workout_packages ------------------------------------------------------------------------------

CREATE TABLE app.workout_packages (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id     uuid NOT NULL,
  branch_id           uuid NOT NULL,
  member_id           uuid NOT NULL,
  count               integer NOT NULL,
  used                integer NOT NULL DEFAULT 0,
  expires_on          date,
  purchased_at        timestamptz,
  source              text NOT NULL,
  import_row_id       uuid,
  entered_by_staff_id uuid,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  version             bigint NOT NULL DEFAULT 1,
  CONSTRAINT workout_packages_member_fk FOREIGN KEY (organization_id, branch_id, member_id)
    REFERENCES app.member_records (organization_id, branch_id, id),
  CONSTRAINT workout_packages_entered_by_fk FOREIGN KEY (organization_id, entered_by_staff_id)
    REFERENCES app.staff_members (organization_id, id),
  CONSTRAINT workout_packages_org_branch_member_id_key UNIQUE (organization_id, branch_id, member_id, id),
  CONSTRAINT workout_packages_count_check CHECK (count > 0),
  CONSTRAINT workout_packages_used_range CHECK (used >= 0 AND used <= count),
  CONSTRAINT workout_packages_source_check CHECK (
    (source = 'consultant_entry' AND entered_by_staff_id IS NOT NULL AND import_row_id IS NULL)
    OR (source = 'import' AND import_row_id IS NOT NULL)),
  CONSTRAINT workout_packages_version_check CHECK (version >= 1)
);
CREATE INDEX workout_packages_member_expiry_idx
  ON app.workout_packages (organization_id, branch_id, member_id, expires_on, id);
CREATE INDEX workout_packages_entered_by_idx ON app.workout_packages (organization_id, entered_by_staff_id);
CREATE TRIGGER workout_packages_touch_version BEFORE UPDATE ON app.workout_packages
  FOR EACH ROW EXECUTE FUNCTION app.touch_version();

-- appointments ----------------------------------------------------------------------------------

CREATE TABLE app.appointments (
  id                       uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id          uuid NOT NULL,
  branch_id                uuid NOT NULL,
  member_id                uuid NOT NULL,
  provider_staff_id        uuid NOT NULL,
  provider_profile_id      uuid NOT NULL,
  appointment_type_id      uuid NOT NULL,
  kind                     text NOT NULL,
  starts_at                timestamptz NOT NULL,
  ends_at                  timestamptz NOT NULL,
  slot                     tstzrange GENERATED ALWAYS AS (tstzrange(starts_at, ends_at, '[)')) STORED,
  availability_period_id   uuid NOT NULL,
  availability_window_id   uuid,
  status                   text NOT NULL DEFAULT 'confirmed',
  type_name_he_snapshot    text NOT NULL,
  type_name_en_snapshot    text NOT NULL,
  color_snapshot           text NOT NULL,
  duration_minutes         integer NOT NULL,
  created_by_account_id    uuid NOT NULL REFERENCES app.app_accounts (id),
  created_by_staff_id      uuid,
  created_by_role          text NOT NULL,
  cancelled_at             timestamptz,
  cancel_reason            text,
  cancel_return_credit     boolean,
  created_at               timestamptz NOT NULL DEFAULT now(),
  updated_at               timestamptz NOT NULL DEFAULT now(),
  version                  bigint NOT NULL DEFAULT 1,
  CONSTRAINT appointments_member_fk FOREIGN KEY (organization_id, branch_id, member_id)
    REFERENCES app.member_records (organization_id, branch_id, id),
  CONSTRAINT appointments_provider_fk
    FOREIGN KEY (organization_id, branch_id, provider_profile_id, provider_staff_id)
    REFERENCES app.provider_profiles (organization_id, branch_id, id, staff_id),
  CONSTRAINT appointments_type_fk FOREIGN KEY (organization_id, branch_id, appointment_type_id, kind)
    REFERENCES app.appointment_types (organization_id, branch_id, id, kind),
  CONSTRAINT appointments_period_fk
    FOREIGN KEY (organization_id, branch_id, availability_period_id, provider_profile_id)
    REFERENCES app.availability_periods (organization_id, branch_id, id, provider_profile_id),
  -- nullable: staff draft bookings and cancelled draft-origin history carry no window
  CONSTRAINT appointments_window_fk
    FOREIGN KEY (organization_id, branch_id, availability_period_id, availability_window_id)
    REFERENCES app.published_availability_windows (organization_id, branch_id, period_id, id),
  CONSTRAINT appointments_created_by_staff_fk FOREIGN KEY (organization_id, created_by_staff_id)
    REFERENCES app.staff_members (organization_id, id),
  CONSTRAINT appointments_org_branch_id_key UNIQUE (organization_id, branch_id, id),
  CONSTRAINT appointments_org_branch_member_id_key UNIQUE (organization_id, branch_id, member_id, id),
  CONSTRAINT appointments_kind_check CHECK (kind IN ('trainer_session', 'consultant_meeting')),
  CONSTRAINT appointments_status_check CHECK (status IN ('confirmed', 'cancelled')),
  CONSTRAINT appointments_created_by_role_check
    CHECK (created_by_role IN ('member', 'trainer', 'consultant', 'receptionist', 'manager')),
  CONSTRAINT appointments_range_valid
    CHECK (isfinite(starts_at) AND isfinite(ends_at) AND starts_at < ends_at),
  CONSTRAINT appointments_duration_positive CHECK (duration_minutes > 0),
  CONSTRAINT appointments_duration_check CHECK (duration_minutes * interval '1 minute' = ends_at - starts_at),
  CONSTRAINT appointments_snapshots_nonblank
    CHECK (btrim(type_name_he_snapshot) <> '' AND btrim(type_name_en_snapshot) <> ''),
  CONSTRAINT appointments_color_check CHECK (color_snapshot ~ '^#[0-9A-Fa-f]{6}$'),
  -- Cancel fields are present iff cancelled; the credit choice exists only on trainer sessions.
  CONSTRAINT appointments_cancel_fields_check CHECK (
    (status = 'confirmed' AND cancelled_at IS NULL AND cancel_reason IS NULL AND cancel_return_credit IS NULL)
    OR (status = 'cancelled' AND cancelled_at IS NOT NULL
        AND cancel_reason IS NOT NULL AND btrim(cancel_reason) <> ''
        AND ((kind = 'trainer_session' AND cancel_return_credit IS NOT NULL)
             OR (kind = 'consultant_meeting' AND cancel_return_credit IS NULL)))),
  CONSTRAINT appointments_version_check CHECK (version >= 1),
  -- Branch is deliberately absent: a staff member cannot be in two places in any branch (D106).
  CONSTRAINT appointments_provider_no_overlap EXCLUDE USING gist (
    provider_staff_id WITH =, slot WITH &&) WHERE (status = 'confirmed')
);
CREATE INDEX appointments_branch_start_idx ON app.appointments (organization_id, branch_id, starts_at, id);
CREATE INDEX appointments_member_start_idx
  ON app.appointments (organization_id, branch_id, member_id, starts_at, id);
CREATE INDEX appointments_provider_start_idx ON app.appointments (provider_staff_id, starts_at, id);
CREATE INDEX appointments_provider_profile_idx ON app.appointments (organization_id, branch_id, provider_profile_id);
CREATE INDEX appointments_type_idx ON app.appointments (organization_id, branch_id, appointment_type_id);
CREATE INDEX appointments_period_idx ON app.appointments (organization_id, branch_id, availability_period_id);
CREATE INDEX appointments_window_idx ON app.appointments (organization_id, branch_id, availability_window_id);
CREATE INDEX appointments_created_by_account_idx ON app.appointments (created_by_account_id);
CREATE INDEX appointments_created_by_staff_idx ON app.appointments (organization_id, created_by_staff_id);
CREATE TRIGGER appointments_touch_version BEFORE UPDATE ON app.appointments
  FOR EACH ROW EXECUTE FUNCTION app.touch_version();

-- credit_overrides ------------------------------------------------------------------------------

CREATE TABLE app.credit_overrides (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id  uuid NOT NULL,
  branch_id        uuid NOT NULL,
  member_id        uuid NOT NULL,
  appointment_id   uuid NOT NULL,
  manager_staff_id uuid NOT NULL,
  reason           text NOT NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT credit_overrides_member_fk FOREIGN KEY (organization_id, branch_id, member_id)
    REFERENCES app.member_records (organization_id, branch_id, id),
  CONSTRAINT credit_overrides_appointment_fk FOREIGN KEY (organization_id, branch_id, member_id, appointment_id)
    REFERENCES app.appointments (organization_id, branch_id, member_id, id)
    DEFERRABLE INITIALLY DEFERRED,
  CONSTRAINT credit_overrides_manager_fk FOREIGN KEY (organization_id, manager_staff_id)
    REFERENCES app.staff_members (organization_id, id),
  CONSTRAINT credit_overrides_appointment_key UNIQUE (appointment_id),
  CONSTRAINT credit_overrides_org_branch_member_id_key UNIQUE (organization_id, branch_id, member_id, id),
  CONSTRAINT credit_overrides_reason_nonblank CHECK (btrim(reason) <> '')
);
CREATE INDEX credit_overrides_member_idx ON app.credit_overrides (organization_id, branch_id, member_id);
CREATE INDEX credit_overrides_manager_idx ON app.credit_overrides (organization_id, manager_staff_id);

-- The granting manager must hold a live, write-capable manager grant in the branch (D101).
CREATE FUNCTION app.check_override_manager() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM app.staff_role_grants g
    WHERE g.organization_id = NEW.organization_id AND g.branch_id = NEW.branch_id
      AND g.staff_id = NEW.manager_staff_id AND g.role = 'manager'
      AND g.can_write AND g.revoked_at IS NULL) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'STAFF_GRANT_REQUIRED';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER credit_overrides_manager BEFORE INSERT ON app.credit_overrides
  FOR EACH ROW EXECUTE FUNCTION app.check_override_manager();

-- credit_ledger ---------------------------------------------------------------------------------

CREATE TABLE app.credit_ledger (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id   uuid NOT NULL,
  branch_id         uuid NOT NULL,
  member_id         uuid NOT NULL,
  package_id        uuid,
  override_id       uuid,
  appointment_id    uuid,
  entry_kind        text NOT NULL,
  delta             integer NOT NULL,
  reverses_entry_id uuid,
  reason            text NOT NULL,
  actor_user_id     uuid REFERENCES app.app_accounts (id),
  actor_staff_id    uuid,
  actor_operator_id uuid,
  actor_role        text NOT NULL,
  actor_session_id  uuid REFERENCES app.session_access (id),
  operation_id      uuid NOT NULL,
  created_at        timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT credit_ledger_member_fk FOREIGN KEY (organization_id, branch_id, member_id)
    REFERENCES app.member_records (organization_id, branch_id, id),
  CONSTRAINT credit_ledger_package_fk FOREIGN KEY (organization_id, branch_id, member_id, package_id)
    REFERENCES app.workout_packages (organization_id, branch_id, member_id, id),
  CONSTRAINT credit_ledger_override_fk FOREIGN KEY (organization_id, branch_id, member_id, override_id)
    REFERENCES app.credit_overrides (organization_id, branch_id, member_id, id),
  CONSTRAINT credit_ledger_appointment_fk FOREIGN KEY (organization_id, branch_id, member_id, appointment_id)
    REFERENCES app.appointments (organization_id, branch_id, member_id, id),
  CONSTRAINT credit_ledger_org_branch_member_id_key UNIQUE (organization_id, branch_id, member_id, id),
  CONSTRAINT credit_ledger_reverses_fk FOREIGN KEY (organization_id, branch_id, member_id, reverses_entry_id)
    REFERENCES app.credit_ledger (organization_id, branch_id, member_id, id),
  CONSTRAINT credit_ledger_actor_staff_fk FOREIGN KEY (organization_id, actor_staff_id)
    REFERENCES app.staff_members (organization_id, id),
  CONSTRAINT credit_ledger_kind_check
    CHECK (entry_kind IN ('opening', 'consume', 'return', 'override_consume', 'override_return')),
  CONSTRAINT credit_ledger_kind_shape_check CHECK (
    (entry_kind = 'opening' AND package_id IS NOT NULL AND override_id IS NULL
       AND appointment_id IS NULL AND reverses_entry_id IS NULL AND delta > 0)
    OR (entry_kind = 'consume' AND package_id IS NOT NULL AND override_id IS NULL
       AND appointment_id IS NOT NULL AND reverses_entry_id IS NULL AND delta = -1)
    OR (entry_kind = 'return' AND package_id IS NOT NULL AND override_id IS NULL
       AND appointment_id IS NOT NULL AND reverses_entry_id IS NOT NULL AND delta = 1)
    OR (entry_kind = 'override_consume' AND package_id IS NULL AND override_id IS NOT NULL
       AND appointment_id IS NOT NULL AND reverses_entry_id IS NULL AND delta = -1)
    OR (entry_kind = 'override_return' AND package_id IS NULL AND override_id IS NOT NULL
       AND appointment_id IS NOT NULL AND reverses_entry_id IS NOT NULL AND delta = 1)),
  CONSTRAINT credit_ledger_reason_nonblank CHECK (btrim(reason) <> ''),
  CONSTRAINT credit_ledger_actor_role_check CHECK (actor_role IN (
    'member', 'trainer', 'consultant', 'receptionist', 'manager', 'system', 'operator'))
);
-- one initial debit per appointment across both consume kinds
CREATE UNIQUE INDEX credit_ledger_one_debit_per_appointment_key
  ON app.credit_ledger (appointment_id) WHERE entry_kind IN ('consume', 'override_consume');
-- one reversal per original debit
CREATE UNIQUE INDEX credit_ledger_reverses_entry_key ON app.credit_ledger (reverses_entry_id);
CREATE UNIQUE INDEX credit_ledger_one_opening_per_package_key
  ON app.credit_ledger (package_id) WHERE entry_kind = 'opening';
-- an override funds exactly one workout
CREATE UNIQUE INDEX credit_ledger_one_override_debit_key
  ON app.credit_ledger (override_id) WHERE entry_kind = 'override_consume';
CREATE INDEX credit_ledger_member_created_idx
  ON app.credit_ledger (organization_id, branch_id, member_id, created_at, id);
CREATE INDEX credit_ledger_package_idx ON app.credit_ledger (package_id, created_at, id);
CREATE INDEX credit_ledger_override_idx ON app.credit_ledger (override_id);
CREATE INDEX credit_ledger_appointment_idx ON app.credit_ledger (appointment_id);
CREATE INDEX credit_ledger_actor_user_idx ON app.credit_ledger (actor_user_id);
CREATE INDEX credit_ledger_actor_staff_idx ON app.credit_ledger (organization_id, actor_staff_id);
CREATE INDEX credit_ledger_actor_session_idx ON app.credit_ledger (actor_session_id);
CREATE TRIGGER credit_ledger_immutable BEFORE UPDATE OR DELETE ON app.credit_ledger
  FOR EACH ROW EXECUTE FUNCTION app.deny_change();

-- A reversal must mirror its original: return reverses consume, override_return reverses
-- override_consume, with the same package/override and appointment.
CREATE FUNCTION app.check_ledger_reversal() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  o app.credit_ledger%ROWTYPE;
BEGIN
  IF NEW.reverses_entry_id IS NULL THEN
    RETURN NEW;
  END IF;
  SELECT * INTO o FROM app.credit_ledger l WHERE l.id = NEW.reverses_entry_id;
  IF NOT FOUND THEN
    RETURN NEW;  -- the FK reports the missing original
  END IF;
  IF o.entry_kind IS DISTINCT FROM (CASE NEW.entry_kind WHEN 'return' THEN 'consume' ELSE 'override_consume' END)
     OR o.package_id IS DISTINCT FROM NEW.package_id
     OR o.override_id IS DISTINCT FROM NEW.override_id
     OR o.appointment_id IS DISTINCT FROM NEW.appointment_id THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'LEDGER_MISMATCH';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER credit_ledger_reversal BEFORE INSERT ON app.credit_ledger
  FOR EACH ROW EXECUTE FUNCTION app.check_ledger_reversal();

-- Deferred reconciliation: used = #consume - #return, count - used = sum(delta), one opening entry.
CREATE FUNCTION app.check_package_ledger() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_id uuid;
  v_count integer;
  v_used integer;
  v_consumes bigint;
  v_returns bigint;
  v_openings bigint;
  v_sum bigint;
BEGIN
  IF TG_TABLE_NAME = 'workout_packages' THEN
    v_id := NEW.id;
  ELSE
    v_id := NEW.package_id;
  END IF;
  IF v_id IS NULL THEN
    RETURN NULL;  -- override entries never touch a package
  END IF;
  SELECT p.count, p.used INTO v_count, v_used FROM app.workout_packages p WHERE p.id = v_id;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  SELECT count(*) FILTER (WHERE l.entry_kind = 'consume'),
         count(*) FILTER (WHERE l.entry_kind = 'return'),
         count(*) FILTER (WHERE l.entry_kind = 'opening'),
         coalesce(sum(l.delta), 0)
    INTO v_consumes, v_returns, v_openings, v_sum
    FROM app.credit_ledger l WHERE l.package_id = v_id;
  IF v_openings <> 1 OR v_used <> v_consumes - v_returns OR v_count - v_used <> v_sum THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'LEDGER_MISMATCH';
  END IF;
  RETURN NULL;
END
$$;
CREATE CONSTRAINT TRIGGER workout_packages_ledger_check AFTER INSERT OR UPDATE ON app.workout_packages
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION app.check_package_ledger();
CREATE CONSTRAINT TRIGGER credit_ledger_package_check AFTER INSERT ON app.credit_ledger
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION app.check_package_ledger();

-- Deferred funding: a trainer session has exactly one debit (consume or override_consume),
-- a consultant meeting none; an override has exactly one override_consume entry.
CREATE FUNCTION app.check_appointment_funding() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_debits bigint;
BEGIN
  SELECT count(*) INTO v_debits FROM app.credit_ledger l
    WHERE l.appointment_id = NEW.id AND l.entry_kind IN ('consume', 'override_consume');
  IF (NEW.kind = 'trainer_session' AND v_debits <> 1)
     OR (NEW.kind = 'consultant_meeting' AND v_debits <> 0) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'FUNDING_MISMATCH';
  END IF;
  RETURN NULL;
END
$$;
CREATE CONSTRAINT TRIGGER appointments_funding_check AFTER INSERT ON app.appointments
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION app.check_appointment_funding();

CREATE FUNCTION app.check_override_funded() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM app.credit_ledger l
    WHERE l.override_id = NEW.id AND l.entry_kind = 'override_consume') THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'FUNDING_MISMATCH';
  END IF;
  RETURN NULL;
END
$$;
CREATE CONSTRAINT TRIGGER credit_overrides_funded_check AFTER INSERT ON app.credit_overrides
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION app.check_override_funded();

-- Appointment guards ----------------------------------------------------------------------------

-- No new booking for an inactive (or missing) member, whoever books (D098).
CREATE FUNCTION app.check_member_active() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM app.member_records m
    WHERE m.organization_id = NEW.organization_id AND m.branch_id = NEW.branch_id
      AND m.id = NEW.member_id AND m.active) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'MEMBER_INACTIVE';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER appointments_check_member_active BEFORE INSERT ON app.appointments
  FOR EACH ROW EXECUTE FUNCTION app.check_member_active();

-- The provider profile's kind must match the appointment kind.
CREATE FUNCTION app.check_appointment_provider_kind() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_kind text;
BEGIN
  SELECT pp.provider_kind INTO v_kind FROM app.provider_profiles pp
    WHERE pp.organization_id = NEW.organization_id AND pp.branch_id = NEW.branch_id
      AND pp.id = NEW.provider_profile_id;
  IF FOUND AND v_kind <> (CASE NEW.kind WHEN 'trainer_session' THEN 'trainer' ELSE 'consultant' END) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'PROVIDER_UNAVAILABLE';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER appointments_check_provider_kind BEFORE INSERT ON app.appointments
  FOR EACH ROW EXECUTE FUNCTION app.check_appointment_provider_kind();

-- D153: the whole [start,end) must fit one effective branch-hours window. Checked on insert and on
-- a change of start, end or provider only, so cancelling or editing other columns after hours were
-- shrunk is never blocked (D154).
CREATE FUNCTION app.check_branch_hours() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF NOT app.fits_branch_hours(NEW.organization_id, NEW.branch_id, NEW.starts_at, NEW.ends_at) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'OUTSIDE_BRANCH_HOURS';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER appointments_hours_insert BEFORE INSERT ON app.appointments
  FOR EACH ROW WHEN (NEW.status = 'confirmed') EXECUTE FUNCTION app.check_branch_hours();
CREATE TRIGGER appointments_hours_update BEFORE UPDATE OF starts_at, ends_at, provider_staff_id ON app.appointments
  FOR EACH ROW WHEN (
    NEW.status = 'confirmed'
    AND (OLD.starts_at, OLD.ends_at, OLD.provider_staff_id)
        IS DISTINCT FROM (NEW.starts_at, NEW.ends_at, NEW.provider_staff_id))
  EXECUTE FUNCTION app.check_branch_hours();

-- D154 derived read model: a confirmed appointment outside the current effective hours.
CREATE FUNCTION app.appointment_outside_branch_hours(a app.appointments) RETURNS boolean
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  SELECT a.status = 'confirmed'
     AND NOT app.fits_branch_hours(a.organization_id, a.branch_id, a.starts_at, a.ends_at)
$$;

-- appointment_events ----------------------------------------------------------------------------

CREATE TABLE app.appointment_events (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id     uuid NOT NULL,
  branch_id           uuid NOT NULL,
  appointment_id      uuid NOT NULL,
  appointment_version bigint NOT NULL,
  event_kind          text NOT NULL,
  before_redacted     jsonb,
  after_redacted      jsonb NOT NULL,
  actor_user_id       uuid REFERENCES app.app_accounts (id),
  actor_staff_id      uuid,
  actor_operator_id   uuid,
  actor_role          text NOT NULL,
  actor_session_id    uuid REFERENCES app.session_access (id),
  operation_id        uuid NOT NULL,
  created_at          timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT appointment_events_appointment_fk FOREIGN KEY (organization_id, branch_id, appointment_id)
    REFERENCES app.appointments (organization_id, branch_id, id),
  CONSTRAINT appointment_events_actor_staff_fk FOREIGN KEY (organization_id, actor_staff_id)
    REFERENCES app.staff_members (organization_id, id),
  CONSTRAINT appointment_events_appointment_version_key UNIQUE (appointment_id, appointment_version),
  CONSTRAINT appointment_events_version_check CHECK (appointment_version >= 1),
  CONSTRAINT appointment_events_kind_check
    CHECK (event_kind IN ('created', 'moved', 'duration_changed', 'cancelled')),
  CONSTRAINT appointment_events_actor_role_check CHECK (actor_role IN (
    'member', 'trainer', 'consultant', 'receptionist', 'manager', 'system', 'operator'))
);
CREATE INDEX appointment_events_appointment_idx
  ON app.appointment_events (organization_id, branch_id, appointment_id);
CREATE INDEX appointment_events_actor_user_idx ON app.appointment_events (actor_user_id);
CREATE INDEX appointment_events_actor_staff_idx ON app.appointment_events (organization_id, actor_staff_id);
CREATE INDEX appointment_events_actor_session_idx ON app.appointment_events (actor_session_id);
CREATE TRIGGER appointment_events_immutable BEFORE UPDATE OR DELETE ON app.appointment_events
  FOR EACH ROW EXECUTE FUNCTION app.deny_change();
