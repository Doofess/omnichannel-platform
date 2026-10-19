-- Outbox, reminders, inbox, devices, push attempts, idempotent operations, audit and import tables,
-- plus the forward-reference foreign keys earlier migrations left open.
-- Spec: docs/pilot/DATA_MODEL_AND_API.md section 2.5. RLS, grants and the worker/operator
-- surfaces arrive with the privilege migration (Task 13); nothing here widens access.

-- outbox_events ---------------------------------------------------------------------------------

CREATE TABLE app.outbox_events (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id   uuid NOT NULL,
  branch_id         uuid NOT NULL,
  aggregate_kind    text NOT NULL,
  aggregate_id      uuid NOT NULL,
  aggregate_version bigint NOT NULL,
  event_kind        text NOT NULL,
  payload_version   smallint NOT NULL,
  payload           jsonb NOT NULL,
  dedup_key         text NOT NULL,
  occurred_at       timestamptz NOT NULL,
  available_at      timestamptz NOT NULL,
  state             text NOT NULL DEFAULT 'pending',
  attempts          integer NOT NULL DEFAULT 0,
  lease_until       timestamptz,
  lease_owner       uuid,
  processed_at      timestamptz,
  last_error_code   text,
  created_at        timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT outbox_events_branch_fk FOREIGN KEY (organization_id, branch_id)
    REFERENCES app.branches (organization_id, id),
  CONSTRAINT outbox_events_org_branch_id_key UNIQUE (organization_id, branch_id, id),
  CONSTRAINT outbox_events_dedup_key UNIQUE (organization_id, branch_id, dedup_key),
  CONSTRAINT outbox_events_state_check CHECK (state IN ('pending', 'leased', 'processed', 'failed')),
  CONSTRAINT outbox_events_payload_object CHECK (jsonb_typeof(payload) = 'object'),
  CONSTRAINT outbox_events_payload_version_check CHECK (payload_version >= 1),
  CONSTRAINT outbox_events_attempts_check CHECK (attempts >= 0),
  CONSTRAINT outbox_events_dedup_nonblank CHECK (btrim(dedup_key) <> '')
);
CREATE INDEX outbox_events_due_idx ON app.outbox_events (available_at, id) WHERE state = 'pending';
CREATE INDEX outbox_events_lease_expiry_idx ON app.outbox_events (lease_until, id) WHERE state = 'leased';

-- reminder_jobs ---------------------------------------------------------------------------------

CREATE TABLE app.reminder_jobs (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id     uuid NOT NULL,
  branch_id           uuid NOT NULL,
  appointment_id      uuid,
  period_id           uuid,
  appointment_version bigint,
  kind                text NOT NULL,
  nominal_due_at      timestamptz NOT NULL,
  deliver_after       timestamptz NOT NULL,
  state               text NOT NULL DEFAULT 'scheduled',
  reason_code         text,
  lease_until         timestamptz,
  lease_owner         uuid,
  attempts            integer NOT NULL DEFAULT 0,
  emitted_event_id    uuid,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  version             bigint NOT NULL DEFAULT 1,
  CONSTRAINT reminder_jobs_appointment_fk FOREIGN KEY (organization_id, branch_id, appointment_id)
    REFERENCES app.appointments (organization_id, branch_id, id),
  CONSTRAINT reminder_jobs_period_fk FOREIGN KEY (organization_id, branch_id, period_id)
    REFERENCES app.availability_periods (organization_id, branch_id, id),
  CONSTRAINT reminder_jobs_emitted_event_fk FOREIGN KEY (organization_id, branch_id, emitted_event_id)
    REFERENCES app.outbox_events (organization_id, branch_id, id),
  CONSTRAINT reminder_jobs_appointment_version_kind_key UNIQUE (appointment_id, appointment_version, kind),
  CONSTRAINT reminder_jobs_period_kind_key UNIQUE (period_id, kind),
  CONSTRAINT reminder_jobs_kind_check CHECK (kind IN ('member_24h', 'member_2h', 'provider_lock')),
  CONSTRAINT reminder_jobs_target_check CHECK (
    (kind IN ('member_24h', 'member_2h')
       AND appointment_id IS NOT NULL AND appointment_version IS NOT NULL AND period_id IS NULL)
    OR (kind = 'provider_lock'
       AND period_id IS NOT NULL AND appointment_id IS NULL AND appointment_version IS NULL)),
  CONSTRAINT reminder_jobs_state_check CHECK (
    state IN ('scheduled', 'leased', 'emitted', 'skipped', 'dropped', 'obsolete', 'failed')),
  CONSTRAINT reminder_jobs_attempts_check CHECK (attempts >= 0),
  CONSTRAINT reminder_jobs_version_check CHECK (version >= 1)
);
CREATE INDEX reminder_jobs_due_idx ON app.reminder_jobs (deliver_after, id) WHERE state = 'scheduled';
CREATE INDEX reminder_jobs_appointment_version_idx
  ON app.reminder_jobs (organization_id, branch_id, appointment_id, appointment_version)
  WHERE appointment_id IS NOT NULL;
CREATE INDEX reminder_jobs_period_idx
  ON app.reminder_jobs (organization_id, branch_id, period_id) WHERE period_id IS NOT NULL;
CREATE INDEX reminder_jobs_emitted_event_idx
  ON app.reminder_jobs (organization_id, branch_id, emitted_event_id) WHERE emitted_event_id IS NOT NULL;
CREATE TRIGGER reminder_jobs_touch_version BEFORE UPDATE ON app.reminder_jobs
  FOR EACH ROW EXECUTE FUNCTION app.touch_version();

-- notification_inbox ----------------------------------------------------------------------------

CREATE TABLE app.notification_inbox (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id     uuid NOT NULL,
  branch_id           uuid NOT NULL,
  recipient_member_id uuid,
  recipient_staff_id  uuid,
  source_event_id     uuid NOT NULL,
  kind                text NOT NULL,
  template_key        text NOT NULL,
  template_args       jsonb NOT NULL DEFAULT '{}'::jsonb,
  target_kind         text NOT NULL,
  target_id           uuid NOT NULL,
  not_before          timestamptz NOT NULL,
  read_at             timestamptz,
  visibility_state    text NOT NULL DEFAULT 'visible',
  created_at          timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT notification_inbox_branch_fk FOREIGN KEY (organization_id, branch_id)
    REFERENCES app.branches (organization_id, id),
  CONSTRAINT notification_inbox_member_fk FOREIGN KEY (organization_id, branch_id, recipient_member_id)
    REFERENCES app.member_records (organization_id, branch_id, id),
  CONSTRAINT notification_inbox_staff_fk FOREIGN KEY (organization_id, recipient_staff_id)
    REFERENCES app.staff_members (organization_id, id),
  CONSTRAINT notification_inbox_event_fk FOREIGN KEY (organization_id, branch_id, source_event_id)
    REFERENCES app.outbox_events (organization_id, branch_id, id),
  CONSTRAINT notification_inbox_one_recipient CHECK (num_nonnulls(recipient_member_id, recipient_staff_id) = 1),
  CONSTRAINT notification_inbox_event_member_key UNIQUE (source_event_id, recipient_member_id),
  CONSTRAINT notification_inbox_event_staff_key UNIQUE (source_event_id, recipient_staff_id),
  CONSTRAINT notification_inbox_visibility_check CHECK (visibility_state IN ('visible', 'withdrawn')),
  CONSTRAINT notification_inbox_template_args_object CHECK (jsonb_typeof(template_args) = 'object')
);
CREATE INDEX notification_inbox_member_idx
  ON app.notification_inbox (organization_id, branch_id, recipient_member_id, created_at, id)
  WHERE recipient_member_id IS NOT NULL;
CREATE INDEX notification_inbox_member_unread_idx
  ON app.notification_inbox (organization_id, branch_id, recipient_member_id, created_at, id)
  WHERE recipient_member_id IS NOT NULL AND read_at IS NULL AND visibility_state = 'visible';
CREATE INDEX notification_inbox_staff_idx
  ON app.notification_inbox (organization_id, recipient_staff_id, branch_id, created_at, id)
  WHERE recipient_staff_id IS NOT NULL;
CREATE INDEX notification_inbox_staff_unread_idx
  ON app.notification_inbox (organization_id, recipient_staff_id, branch_id, created_at, id)
  WHERE recipient_staff_id IS NOT NULL AND read_at IS NULL AND visibility_state = 'visible';
CREATE INDEX notification_inbox_event_idx ON app.notification_inbox (organization_id, branch_id, source_event_id);

-- device_push_tokens ----------------------------------------------------------------------------

CREATE TABLE app.device_push_tokens (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id        uuid NOT NULL REFERENCES app.app_accounts (id),
  installation_id   uuid NOT NULL,
  platform          text NOT NULL,
  transport         text NOT NULL,
  token_ciphertext  bytea NOT NULL,
  token_fingerprint bytea NOT NULL,
  permission_state  text NOT NULL,
  state             text NOT NULL DEFAULT 'active',
  last_seen_at      timestamptz NOT NULL DEFAULT now(),
  revoked_at        timestamptz,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  version           bigint NOT NULL DEFAULT 1,
  CONSTRAINT device_push_tokens_id_account_key UNIQUE (id, account_id),
  CONSTRAINT device_push_tokens_platform_check CHECK (platform IN ('android', 'ios')),
  CONSTRAINT device_push_tokens_transport_check CHECK (transport IN ('expo', 'apns', 'fcm')),
  CONSTRAINT device_push_tokens_permission_check CHECK (permission_state IN ('granted', 'denied', 'unknown')),
  CONSTRAINT device_push_tokens_state_check CHECK (state IN ('active', 'revoked', 'invalid')),
  CONSTRAINT device_push_tokens_version_check CHECK (version >= 1)
);
CREATE UNIQUE INDEX device_push_tokens_active_installation_key
  ON app.device_push_tokens (account_id, installation_id, transport) WHERE state = 'active';
CREATE UNIQUE INDEX device_push_tokens_active_fingerprint_key
  ON app.device_push_tokens (token_fingerprint) WHERE state = 'active';
CREATE INDEX device_push_tokens_account_state_idx ON app.device_push_tokens (account_id, state);
CREATE TRIGGER device_push_tokens_touch_version BEFORE UPDATE ON app.device_push_tokens
  FOR EACH ROW EXECUTE FUNCTION app.touch_version();

-- push_attempts ---------------------------------------------------------------------------------

CREATE TABLE app.push_attempts (
  id                      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  notification_id         uuid NOT NULL REFERENCES app.notification_inbox (id),
  device_id               uuid NOT NULL,
  recipient_account_id    uuid NOT NULL,
  state                   text NOT NULL DEFAULT 'pending',
  attempt_no              integer NOT NULL,
  provider_ticket         text,
  provider_receipt_status text,
  retry_after             timestamptz,
  last_error_code         text,
  created_at              timestamptz NOT NULL DEFAULT now(),
  -- the attempt's recipient account must own the device
  CONSTRAINT push_attempts_device_account_fk FOREIGN KEY (device_id, recipient_account_id)
    REFERENCES app.device_push_tokens (id, account_id),
  CONSTRAINT push_attempts_notification_device_attempt_key UNIQUE (notification_id, device_id, attempt_no),
  CONSTRAINT push_attempts_state_check CHECK (
    state IN ('pending', 'leased', 'accepted', 'failed', 'invalid', 'suppressed', 'unknown')),
  CONSTRAINT push_attempts_attempt_no_check CHECK (attempt_no >= 1)
);
CREATE INDEX push_attempts_state_retry_idx ON app.push_attempts (state, retry_after, id);
CREATE INDEX push_attempts_device_idx ON app.push_attempts (device_id, recipient_account_id);

-- api_operations --------------------------------------------------------------------------------

CREATE TABLE app.api_operations (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id      uuid REFERENCES app.organizations (id),
  branch_id            uuid,
  request_principal_id uuid NOT NULL,
  account_id           uuid REFERENCES app.app_accounts (id),
  operation_kind       text NOT NULL,
  idempotency_key      text NOT NULL,
  request_hash         bytea NOT NULL,
  state                text NOT NULL DEFAULT 'processing',
  http_status          smallint,
  result_reference     jsonb,
  safe_problem         jsonb,
  lease_until          timestamptz,
  replay_until         timestamptz NOT NULL,
  created_at           timestamptz NOT NULL DEFAULT now(),
  finished_at          timestamptz,
  -- auth flows run without a tenant; a branch always names its organization
  CONSTRAINT api_operations_scope_check CHECK (branch_id IS NULL OR organization_id IS NOT NULL),
  CONSTRAINT api_operations_branch_fk FOREIGN KEY (organization_id, branch_id)
    REFERENCES app.branches (organization_id, id),
  CONSTRAINT api_operations_org_branch_id_key UNIQUE (organization_id, branch_id, id),
  CONSTRAINT api_operations_principal_kind_key UNIQUE (request_principal_id, operation_kind, idempotency_key),
  CONSTRAINT api_operations_state_check CHECK (state IN ('processing', 'succeeded', 'rejected', 'expired')),
  CONSTRAINT api_operations_http_status_check CHECK (http_status IS NULL OR http_status BETWEEN 100 AND 599),
  CONSTRAINT api_operations_kind_nonblank CHECK (btrim(operation_kind) <> '' AND btrim(idempotency_key) <> '')
);
CREATE INDEX api_operations_principal_created_idx
  ON app.api_operations (request_principal_id, created_at, id);

-- audit_log -------------------------------------------------------------------------------------

CREATE TABLE app.audit_log (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id   uuid NOT NULL,
  branch_id         uuid NOT NULL,
  subject_kind      text NOT NULL,
  subject_id        uuid NOT NULL,
  action            text NOT NULL,
  actor_user_id     uuid REFERENCES app.app_accounts (id),
  actor_staff_id    uuid,
  actor_operator_id uuid,
  actor_role        text NOT NULL,
  actor_session_id  uuid REFERENCES app.session_access (id),
  operation_id      uuid,
  before_redacted   jsonb,
  after_redacted    jsonb,
  reason            text,
  created_at        timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT audit_log_branch_fk FOREIGN KEY (organization_id, branch_id)
    REFERENCES app.branches (organization_id, id),
  CONSTRAINT audit_log_actor_staff_fk FOREIGN KEY (organization_id, actor_staff_id)
    REFERENCES app.staff_members (organization_id, id),
  CONSTRAINT audit_log_operation_fk FOREIGN KEY (organization_id, branch_id, operation_id)
    REFERENCES app.api_operations (organization_id, branch_id, id),
  CONSTRAINT audit_log_actor_role_check CHECK (actor_role IN (
    'member', 'trainer', 'consultant', 'receptionist', 'manager', 'system', 'operator')),
  CONSTRAINT audit_log_action_nonblank CHECK (btrim(subject_kind) <> '' AND btrim(action) <> '')
);
CREATE INDEX audit_log_subject_idx
  ON app.audit_log (organization_id, branch_id, subject_kind, subject_id, created_at, id);
CREATE INDEX audit_log_actor_user_idx ON app.audit_log (actor_user_id, created_at, id)
  WHERE actor_user_id IS NOT NULL;
CREATE INDEX audit_log_actor_staff_idx ON app.audit_log (organization_id, actor_staff_id, created_at, id)
  WHERE actor_staff_id IS NOT NULL;
CREATE INDEX audit_log_operation_idx ON app.audit_log (organization_id, branch_id, operation_id)
  WHERE operation_id IS NOT NULL;
CREATE TRIGGER audit_log_immutable BEFORE UPDATE OR DELETE ON app.audit_log
  FOR EACH ROW EXECUTE FUNCTION app.deny_change();

-- import_batches --------------------------------------------------------------------------------

CREATE TABLE app.import_batches (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id     uuid NOT NULL,
  branch_id           uuid NOT NULL,
  source_system       text NOT NULL,
  source_checksum     bytea NOT NULL,
  source_cutover_at   timestamptz NOT NULL,
  template_version    integer NOT NULL,
  trainer_mappings    jsonb NOT NULL,
  state               text NOT NULL DEFAULT 'uploaded',
  row_count           integer NOT NULL,
  valid_count         integer NOT NULL,
  error_count         integer NOT NULL,
  source_object_path  text,
  validated_digest    bytea,
  approved_by_staff_id uuid,
  approved_at         timestamptz,
  approved_digest     bytea,
  applied_at          timestamptz,
  actor_user_id       uuid REFERENCES app.app_accounts (id),
  actor_staff_id      uuid,
  actor_operator_id   uuid,
  actor_role          text NOT NULL,
  actor_session_id    uuid REFERENCES app.session_access (id),
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  version             bigint NOT NULL DEFAULT 1,
  CONSTRAINT import_batches_branch_fk FOREIGN KEY (organization_id, branch_id)
    REFERENCES app.branches (organization_id, id),
  CONSTRAINT import_batches_approved_by_fk FOREIGN KEY (organization_id, approved_by_staff_id)
    REFERENCES app.staff_members (organization_id, id),
  CONSTRAINT import_batches_actor_staff_fk FOREIGN KEY (organization_id, actor_staff_id)
    REFERENCES app.staff_members (organization_id, id),
  CONSTRAINT import_batches_org_branch_id_key UNIQUE (organization_id, branch_id, id),
  CONSTRAINT import_batches_source_checksum_key
    UNIQUE (organization_id, branch_id, source_system, source_checksum),
  CONSTRAINT import_batches_state_check CHECK (state IN ('uploaded', 'validated', 'rejected', 'applied')),
  CONSTRAINT import_batches_counts_check CHECK (
    row_count >= 0 AND valid_count >= 0 AND error_count >= 0 AND valid_count + error_count <= row_count),
  -- once validation has run, every row is accounted for as valid or in error
  CONSTRAINT import_batches_reconciled_check CHECK (
    state = 'uploaded' OR valid_count + error_count = row_count),
  -- D140: apply is all-or-nothing, after validation and a manager approval bound to its digest
  CONSTRAINT import_batches_applied_check CHECK (
    state <> 'applied' OR (
      error_count = 0 AND applied_at IS NOT NULL AND validated_digest IS NOT NULL
      AND approved_by_staff_id IS NOT NULL AND approved_at IS NOT NULL
      AND approved_digest IS NOT NULL AND approved_digest = validated_digest)),
  CONSTRAINT import_batches_template_version_check CHECK (template_version >= 1),
  CONSTRAINT import_batches_mappings_object CHECK (jsonb_typeof(trainer_mappings) = 'object'),
  CONSTRAINT import_batches_source_nonblank CHECK (btrim(source_system) <> ''),
  CONSTRAINT import_batches_actor_role_check CHECK (actor_role IN (
    'member', 'trainer', 'consultant', 'receptionist', 'manager', 'system', 'operator')),
  CONSTRAINT import_batches_version_check CHECK (version >= 1)
);
CREATE INDEX import_batches_state_idx ON app.import_batches (organization_id, branch_id, state, created_at, id);
CREATE INDEX import_batches_approved_by_idx ON app.import_batches (organization_id, approved_by_staff_id)
  WHERE approved_by_staff_id IS NOT NULL;
CREATE TRIGGER import_batches_touch_version BEFORE UPDATE ON app.import_batches
  FOR EACH ROW EXECUTE FUNCTION app.touch_version();

-- import_rows -----------------------------------------------------------------------------------

CREATE TABLE app.import_rows (
  id                      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id         uuid NOT NULL,
  branch_id               uuid NOT NULL,
  batch_id                uuid NOT NULL,
  row_number              integer NOT NULL,
  external_member_key     text NOT NULL,
  display_name            text NOT NULL,
  phone_e164              text NOT NULL,
  remaining_workouts      integer NOT NULL,
  expires_on              date,
  trainer_external_key    text,
  mapped_trainer_staff_id uuid,
  active                  boolean,
  state                   text NOT NULL DEFAULT 'pending',
  issues                  jsonb NOT NULL DEFAULT '[]'::jsonb,
  member_id               uuid,
  package_id              uuid,
  created_at              timestamptz NOT NULL DEFAULT now(),
  updated_at              timestamptz NOT NULL DEFAULT now(),
  version                 bigint NOT NULL DEFAULT 1,
  CONSTRAINT import_rows_batch_fk FOREIGN KEY (organization_id, branch_id, batch_id)
    REFERENCES app.import_batches (organization_id, branch_id, id),
  CONSTRAINT import_rows_trainer_fk FOREIGN KEY (organization_id, mapped_trainer_staff_id)
    REFERENCES app.staff_members (organization_id, id),
  CONSTRAINT import_rows_member_fk FOREIGN KEY (organization_id, branch_id, member_id)
    REFERENCES app.member_records (organization_id, branch_id, id),
  CONSTRAINT import_rows_package_fk FOREIGN KEY (organization_id, branch_id, member_id, package_id)
    REFERENCES app.workout_packages (organization_id, branch_id, member_id, id),
  CONSTRAINT import_rows_org_branch_id_key UNIQUE (organization_id, branch_id, id),
  CONSTRAINT import_rows_batch_row_number_key UNIQUE (batch_id, row_number),
  CONSTRAINT import_rows_batch_external_key_key UNIQUE (batch_id, external_member_key),
  CONSTRAINT import_rows_row_number_check CHECK (row_number >= 1),
  CONSTRAINT import_rows_workouts_check CHECK (remaining_workouts >= 0),
  CONSTRAINT import_rows_phone_e164 CHECK (phone_e164 ~ '^\+[1-9][0-9]{1,14}$'),
  CONSTRAINT import_rows_external_key_nonblank CHECK (btrim(external_member_key) <> ''),
  CONSTRAINT import_rows_state_check CHECK (state IN ('pending', 'valid', 'error', 'applied')),
  CONSTRAINT import_rows_issues_array CHECK (jsonb_typeof(issues) = 'array'),
  CONSTRAINT import_rows_package_needs_member CHECK (package_id IS NULL OR member_id IS NOT NULL),
  CONSTRAINT import_rows_applied_check CHECK (state <> 'applied' OR member_id IS NOT NULL),
  CONSTRAINT import_rows_version_check CHECK (version >= 1)
);
CREATE INDEX import_rows_trainer_idx ON app.import_rows (organization_id, mapped_trainer_staff_id)
  WHERE mapped_trainer_staff_id IS NOT NULL;
CREATE INDEX import_rows_member_idx ON app.import_rows (organization_id, branch_id, member_id)
  WHERE member_id IS NOT NULL;
CREATE TRIGGER import_rows_touch_version BEFORE UPDATE ON app.import_rows
  FOR EACH ROW EXECUTE FUNCTION app.touch_version();

-- import_source_links ---------------------------------------------------------------------------

CREATE TABLE app.import_source_links (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id     uuid NOT NULL,
  branch_id           uuid NOT NULL,
  source_system       text NOT NULL,
  external_member_key text NOT NULL,
  member_id           uuid NOT NULL,
  import_row_id       uuid NOT NULL,
  created_at          timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT import_source_links_member_fk FOREIGN KEY (organization_id, branch_id, member_id)
    REFERENCES app.member_records (organization_id, branch_id, id),
  CONSTRAINT import_source_links_row_fk FOREIGN KEY (organization_id, branch_id, import_row_id)
    REFERENCES app.import_rows (organization_id, branch_id, id),
  CONSTRAINT import_source_links_source_key
    UNIQUE (organization_id, branch_id, source_system, external_member_key)
);
CREATE INDEX import_source_links_member_idx ON app.import_source_links (organization_id, branch_id, member_id);
CREATE INDEX import_source_links_row_idx ON app.import_source_links (organization_id, branch_id, import_row_id);

-- Forward-reference foreign keys left open by earlier migrations ---------------------------------

ALTER TABLE app.member_records
  ADD CONSTRAINT member_records_import_row_fk FOREIGN KEY (organization_id, branch_id, import_row_id)
    REFERENCES app.import_rows (organization_id, branch_id, id);
ALTER TABLE app.phone_registry
  ADD CONSTRAINT phone_registry_import_row_fk FOREIGN KEY (organization_id, branch_id, import_row_id)
    REFERENCES app.import_rows (organization_id, branch_id, id);
ALTER TABLE app.workout_packages
  ADD CONSTRAINT workout_packages_import_row_fk FOREIGN KEY (organization_id, branch_id, import_row_id)
    REFERENCES app.import_rows (organization_id, branch_id, id);
ALTER TABLE app.availability_periods
  ADD CONSTRAINT availability_periods_publication_event_fk
    FOREIGN KEY (organization_id, branch_id, publication_event_id)
    REFERENCES app.outbox_events (organization_id, branch_id, id);
ALTER TABLE app.credit_ledger
  ADD CONSTRAINT credit_ledger_operation_fk FOREIGN KEY (organization_id, branch_id, operation_id)
    REFERENCES app.api_operations (organization_id, branch_id, id);
ALTER TABLE app.appointment_events
  ADD CONSTRAINT appointment_events_operation_fk FOREIGN KEY (organization_id, branch_id, operation_id)
    REFERENCES app.api_operations (organization_id, branch_id, id);

CREATE INDEX member_records_import_row_idx ON app.member_records (organization_id, branch_id, import_row_id)
  WHERE import_row_id IS NOT NULL;
CREATE INDEX phone_registry_import_row_idx ON app.phone_registry (organization_id, branch_id, import_row_id)
  WHERE import_row_id IS NOT NULL;
CREATE INDEX workout_packages_import_row_idx ON app.workout_packages (organization_id, branch_id, import_row_id)
  WHERE import_row_id IS NOT NULL;
CREATE INDEX availability_periods_publication_event_idx
  ON app.availability_periods (organization_id, branch_id, publication_event_id)
  WHERE publication_event_id IS NOT NULL;
CREATE INDEX credit_ledger_operation_idx ON app.credit_ledger (organization_id, branch_id, operation_id);
CREATE INDEX appointment_events_operation_idx ON app.appointment_events (organization_id, branch_id, operation_id);
