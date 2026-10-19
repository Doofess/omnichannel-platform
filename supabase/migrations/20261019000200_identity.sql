-- Identity and admission tables. Spec: docs/pilot/DATA_MODEL_AND_API.md section 2.1.
-- Enums are text columns with CHECK constraints (section 1 allows this).
-- Forward references left to later migrations: actor_staff_id and registered_by_staff_id
-- (staff_members, 20261019000300), import_row_id (import_rows, 20261019000600).

-- app_accounts ------------------------------------------------------------------------------------

CREATE TABLE app.app_accounts (
  id                    uuid PRIMARY KEY REFERENCES auth.users (id) ON DELETE RESTRICT,
  preferred_language    text NOT NULL DEFAULT 'he',
  form_of_address       text,
  phone_verified_at     timestamptz,
  verified_phone_e164   text,
  phone_proof_revision  bigint NOT NULL DEFAULT 0,
  security_epoch        bigint NOT NULL DEFAULT 0,
  access_state          text NOT NULL DEFAULT 'enabled',
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  version               bigint NOT NULL DEFAULT 1,
  CONSTRAINT app_accounts_language_check CHECK (preferred_language IN ('he', 'en')),
  CONSTRAINT app_accounts_form_of_address_check
    CHECK (form_of_address IS NULL OR form_of_address IN ('masculine', 'feminine', 'prefer_not_to_say')),
  CONSTRAINT app_accounts_verified_phone_e164 CHECK (verified_phone_e164 ~ '^\+[1-9][0-9]{1,14}$'),
  CONSTRAINT app_accounts_verified_phone_both_or_neither
    CHECK ((verified_phone_e164 IS NULL) = (phone_verified_at IS NULL)),
  CONSTRAINT app_accounts_phone_proof_revision_check CHECK (phone_proof_revision >= 0),
  CONSTRAINT app_accounts_security_epoch_check CHECK (security_epoch >= 0),
  CONSTRAINT app_accounts_access_state_check
    CHECK (access_state IN ('enabled', 'recovery_locked', 'disabled')),
  CONSTRAINT app_accounts_version_check CHECK (version >= 1)
);
CREATE TRIGGER app_accounts_touch_version BEFORE UPDATE ON app.app_accounts
  FOR EACH ROW EXECUTE FUNCTION app.touch_version();

-- session_access ----------------------------------------------------------------------------------

CREATE TABLE app.session_access (
  id                    uuid PRIMARY KEY,  -- Supabase Auth session id
  account_id            uuid NOT NULL REFERENCES app.app_accounts (id),
  security_epoch        bigint NOT NULL,
  signed_in_at          timestamptz NOT NULL,
  phone_proof_revision  bigint NOT NULL,
  staff_assurance       text NOT NULL DEFAULT 'none',
  assured_at            timestamptz,
  state                 text NOT NULL DEFAULT 'valid',
  expires_at            timestamptz NOT NULL,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  version               bigint NOT NULL DEFAULT 1,
  CONSTRAINT session_access_security_epoch_check CHECK (security_epoch >= 0),
  CONSTRAINT session_access_phone_proof_revision_check CHECK (phone_proof_revision >= 0),
  CONSTRAINT session_access_staff_assurance_check CHECK (staff_assurance IN ('none', 'sms', 'passkey')),
  CONSTRAINT session_access_state_check CHECK (state IN ('valid', 'revoked')),
  CONSTRAINT session_access_expiry_after_sign_in CHECK (expires_at > signed_in_at),
  CONSTRAINT session_access_version_check CHECK (version >= 1)
);
CREATE INDEX session_access_account_state_id_idx ON app.session_access (account_id, state, id);
CREATE TRIGGER session_access_touch_version BEFORE UPDATE ON app.session_access
  FOR EACH ROW EXECUTE FUNCTION app.touch_version();

-- auth_flow_contexts ------------------------------------------------------------------------------

CREATE TABLE app.auth_flow_contexts (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_principal_id  uuid NOT NULL,
  account_id            uuid REFERENCES app.app_accounts (id),
  session_id            uuid REFERENCES app.session_access (id),
  purpose               text NOT NULL,
  client                text NOT NULL,
  provider_reference    text,
  binding_digest        bytea NOT NULL,
  state                 text NOT NULL DEFAULT 'open',
  expires_at            timestamptz NOT NULL,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  version               bigint NOT NULL DEFAULT 1,
  CONSTRAINT auth_flow_contexts_purpose_check CHECK (purpose IN (
    'signup', 'signin', 'oauth', 'email_verification', 'password_reset', 'phone_attach',
    'staff_step_up', 'method_link', 'passkey_enroll')),
  CONSTRAINT auth_flow_contexts_client_check CHECK (client IN ('android', 'ios', 'windows_electron')),
  CONSTRAINT auth_flow_contexts_state_check CHECK (state IN ('open', 'verified', 'consumed', 'failed')),
  CONSTRAINT auth_flow_contexts_provider_reference_key UNIQUE (provider_reference),
  CONSTRAINT auth_flow_contexts_version_check CHECK (version >= 1)
);
CREATE INDEX auth_flow_contexts_principal_expires_idx
  ON app.auth_flow_contexts (request_principal_id, expires_at);
CREATE INDEX auth_flow_contexts_account_idx ON app.auth_flow_contexts (account_id);
CREATE INDEX auth_flow_contexts_session_idx ON app.auth_flow_contexts (session_id);
CREATE TRIGGER auth_flow_contexts_touch_version BEFORE UPDATE ON app.auth_flow_contexts
  FOR EACH ROW EXECUTE FUNCTION app.touch_version();

-- account_auth_methods ----------------------------------------------------------------------------

CREATE TABLE app.account_auth_methods (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id          uuid NOT NULL REFERENCES app.app_accounts (id),
  provider_method_id  text NOT NULL,
  kind                text NOT NULL,
  label               text,
  verified_at         timestamptz,
  revoked_at          timestamptz,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  version             bigint NOT NULL DEFAULT 1,
  CONSTRAINT account_auth_methods_account_method_key UNIQUE (account_id, provider_method_id),
  CONSTRAINT account_auth_methods_kind_check
    CHECK (kind IN ('google', 'apple', 'email_password', 'passkey', 'phone_mfa')),
  CONSTRAINT account_auth_methods_provider_method_nonblank CHECK (btrim(provider_method_id) <> ''),
  CONSTRAINT account_auth_methods_version_check CHECK (version >= 1)
);
CREATE INDEX account_auth_methods_account_revoked_id_idx
  ON app.account_auth_methods (account_id, revoked_at, id);
CREATE TRIGGER account_auth_methods_touch_version BEFORE UPDATE ON app.account_auth_methods
  FOR EACH ROW EXECUTE FUNCTION app.touch_version();

-- customers ---------------------------------------------------------------------------------------

CREATE TABLE app.customers (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id  uuid NOT NULL REFERENCES app.organizations (id),
  display_name     text NOT NULL,
  form_of_address  text,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  version          bigint NOT NULL DEFAULT 1,
  CONSTRAINT customers_org_id_key UNIQUE (organization_id, id),
  CONSTRAINT customers_display_name_nonblank CHECK (btrim(display_name) <> ''),
  CONSTRAINT customers_form_of_address_check
    CHECK (form_of_address IS NULL OR form_of_address IN ('masculine', 'feminine', 'prefer_not_to_say')),
  CONSTRAINT customers_version_check CHECK (version >= 1)
);
CREATE TRIGGER customers_touch_version BEFORE UPDATE ON app.customers
  FOR EACH ROW EXECUTE FUNCTION app.touch_version();

-- member_records ----------------------------------------------------------------------------------

CREATE TABLE app.member_records (
  id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id        uuid NOT NULL,
  branch_id              uuid NOT NULL,
  customer_id            uuid NOT NULL,
  phone_e164             text NOT NULL,
  active                 boolean NOT NULL DEFAULT true,
  admission_state        text NOT NULL DEFAULT 'registered',
  workout_history_state  text NOT NULL,
  admission_changed_at   timestamptz NOT NULL DEFAULT now(),
  activity_changed_at    timestamptz NOT NULL DEFAULT now(),
  import_row_id          uuid,
  created_at             timestamptz NOT NULL DEFAULT now(),
  updated_at             timestamptz NOT NULL DEFAULT now(),
  version                bigint NOT NULL DEFAULT 1,
  CONSTRAINT member_records_branch_fk FOREIGN KEY (organization_id, branch_id)
    REFERENCES app.branches (organization_id, id),
  CONSTRAINT member_records_customer_fk FOREIGN KEY (organization_id, customer_id)
    REFERENCES app.customers (organization_id, id),
  CONSTRAINT member_records_org_branch_phone_key UNIQUE (organization_id, branch_id, phone_e164),
  CONSTRAINT member_records_org_branch_customer_key UNIQUE (organization_id, branch_id, customer_id),
  CONSTRAINT member_records_org_branch_id_key UNIQUE (organization_id, branch_id, id),
  CONSTRAINT member_records_org_id_key UNIQUE (organization_id, id),
  -- target of the deferred phone_registry FK
  CONSTRAINT member_records_org_branch_id_phone_key UNIQUE (organization_id, branch_id, id, phone_e164),
  CONSTRAINT member_records_phone_e164 CHECK (phone_e164 ~ '^\+[1-9][0-9]{1,14}$'),
  CONSTRAINT member_records_admission_state_check CHECK (admission_state IN ('registered', 'revoked')),
  CONSTRAINT member_records_workout_history_state_check
    CHECK (workout_history_state IN ('none', 'has_purchase', 'unknown')),
  CONSTRAINT member_records_version_check CHECK (version >= 1)
);
CREATE INDEX member_records_org_branch_active_id_idx
  ON app.member_records (organization_id, branch_id, active, id);
CREATE INDEX member_records_org_customer_idx ON app.member_records (organization_id, customer_id);
CREATE TRIGGER member_records_touch_version BEFORE UPDATE ON app.member_records
  FOR EACH ROW EXECUTE FUNCTION app.touch_version();

-- phone_registry ----------------------------------------------------------------------------------

CREATE TABLE app.phone_registry (
  id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id        uuid NOT NULL,
  branch_id              uuid NOT NULL,
  member_id              uuid NOT NULL,
  phone_e164             text NOT NULL,
  registered_by_staff_id uuid,
  import_row_id          uuid,
  registered_at          timestamptz NOT NULL DEFAULT now(),
  revision               bigint NOT NULL DEFAULT 1,
  created_at             timestamptz NOT NULL DEFAULT now(),
  updated_at             timestamptz NOT NULL DEFAULT now(),
  version                bigint NOT NULL DEFAULT 1,
  CONSTRAINT phone_registry_org_branch_phone_key UNIQUE (organization_id, branch_id, phone_e164),
  CONSTRAINT phone_registry_org_branch_member_key UNIQUE (organization_id, branch_id, member_id),
  CONSTRAINT phone_registry_org_branch_id_key UNIQUE (organization_id, branch_id, id),
  -- deferred so recovery can change member and registry phones in one transaction
  CONSTRAINT phone_registry_member_phone_fk FOREIGN KEY (organization_id, branch_id, member_id, phone_e164)
    REFERENCES app.member_records (organization_id, branch_id, id, phone_e164)
    ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED,
  CONSTRAINT phone_registry_phone_e164 CHECK (phone_e164 ~ '^\+[1-9][0-9]{1,14}$'),
  CONSTRAINT phone_registry_one_source CHECK (num_nonnulls(registered_by_staff_id, import_row_id) = 1),
  CONSTRAINT phone_registry_revision_check CHECK (revision >= 0),
  CONSTRAINT phone_registry_version_check CHECK (version >= 1)
);
CREATE INDEX phone_registry_staff_idx ON app.phone_registry (registered_by_staff_id);
CREATE TRIGGER phone_registry_touch_version BEFORE UPDATE ON app.phone_registry
  FOR EACH ROW EXECUTE FUNCTION app.touch_version();

-- member_auth_bindings ----------------------------------------------------------------------------

CREATE TABLE app.member_auth_bindings (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id       uuid NOT NULL,
  branch_id             uuid NOT NULL,
  member_id             uuid NOT NULL,
  account_id            uuid NOT NULL REFERENCES app.app_accounts (id),
  verified_phone_e164   text NOT NULL,
  phone_proof_revision  bigint NOT NULL,
  registry_revision     bigint NOT NULL,
  bound_at              timestamptz NOT NULL,
  revoked_at            timestamptz,
  revocation_reason     text,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  version               bigint NOT NULL DEFAULT 1,
  CONSTRAINT member_auth_bindings_member_fk FOREIGN KEY (organization_id, branch_id, member_id)
    REFERENCES app.member_records (organization_id, branch_id, id),
  CONSTRAINT member_auth_bindings_phone_e164 CHECK (verified_phone_e164 ~ '^\+[1-9][0-9]{1,14}$'),
  CONSTRAINT member_auth_bindings_phone_proof_revision_check CHECK (phone_proof_revision >= 0),
  CONSTRAINT member_auth_bindings_registry_revision_check CHECK (registry_revision >= 0),
  CONSTRAINT member_auth_bindings_version_check CHECK (version >= 1)
);
CREATE UNIQUE INDEX member_auth_bindings_live_member_key
  ON app.member_auth_bindings (organization_id, branch_id, member_id) WHERE revoked_at IS NULL;
CREATE UNIQUE INDEX member_auth_bindings_live_account_key
  ON app.member_auth_bindings (organization_id, branch_id, account_id) WHERE revoked_at IS NULL;
CREATE INDEX member_auth_bindings_account_revoked_idx
  ON app.member_auth_bindings (account_id, revoked_at, organization_id, branch_id);
CREATE TRIGGER member_auth_bindings_touch_version BEFORE UPDATE ON app.member_auth_bindings
  FOR EACH ROW EXECUTE FUNCTION app.touch_version();

-- admission_events (append-only) ------------------------------------------------------------------

CREATE TABLE app.admission_events (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id     uuid NOT NULL,
  branch_id           uuid NOT NULL,
  member_id           uuid,
  account_id          uuid REFERENCES app.app_accounts (id),
  registry_id         uuid,
  event_kind          text NOT NULL,
  reason              text,
  redacted_change     jsonb NOT NULL DEFAULT '{}'::jsonb,
  actor_user_id       uuid REFERENCES app.app_accounts (id),
  actor_staff_id      uuid,
  actor_operator_id   uuid,
  actor_role          text NOT NULL,
  actor_session_id    uuid REFERENCES app.session_access (id),
  created_at          timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT admission_events_branch_fk FOREIGN KEY (organization_id, branch_id)
    REFERENCES app.branches (organization_id, id),
  CONSTRAINT admission_events_member_fk FOREIGN KEY (organization_id, branch_id, member_id)
    REFERENCES app.member_records (organization_id, branch_id, id),
  CONSTRAINT admission_events_registry_fk FOREIGN KEY (organization_id, branch_id, registry_id)
    REFERENCES app.phone_registry (organization_id, branch_id, id),
  CONSTRAINT admission_events_kind_check CHECK (event_kind IN (
    'register', 'pending_check', 'bind', 'revoke', 'reactivate', 'set_inactive',
    'recovery_started', 'recovery_completed', 'recovery_failed')),
  CONSTRAINT admission_events_actor_role_check CHECK (actor_role IN (
    'member', 'trainer', 'consultant', 'receptionist', 'manager', 'system', 'operator'))
);
CREATE INDEX admission_events_member_created_idx
  ON app.admission_events (organization_id, branch_id, member_id, created_at, id);
CREATE INDEX admission_events_account_created_idx ON app.admission_events (account_id, created_at, id);
CREATE INDEX admission_events_registry_idx ON app.admission_events (organization_id, branch_id, registry_id);
CREATE INDEX admission_events_actor_user_idx ON app.admission_events (actor_user_id);
CREATE INDEX admission_events_actor_session_idx ON app.admission_events (actor_session_id);
CREATE TRIGGER admission_events_deny_change BEFORE UPDATE OR DELETE ON app.admission_events
  FOR EACH ROW EXECUTE FUNCTION app.deny_change();

-- recovery_requests -------------------------------------------------------------------------------

CREATE TABLE app.recovery_requests (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id    uuid NOT NULL,
  branch_id          uuid NOT NULL,
  member_id          uuid NOT NULL,
  old_account_id     uuid REFERENCES app.app_accounts (id),
  new_account_id     uuid REFERENCES app.app_accounts (id),
  new_phone_e164     text,
  state              text NOT NULL,
  id_check_attested  boolean NOT NULL,
  reason             text NOT NULL,
  actor_user_id      uuid REFERENCES app.app_accounts (id),
  actor_staff_id     uuid,
  actor_operator_id  uuid,
  actor_role         text NOT NULL,
  actor_session_id   uuid REFERENCES app.session_access (id),
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  version            bigint NOT NULL DEFAULT 1,
  CONSTRAINT recovery_requests_member_fk FOREIGN KEY (organization_id, branch_id, member_id)
    REFERENCES app.member_records (organization_id, branch_id, id),
  CONSTRAINT recovery_requests_new_phone_e164 CHECK (new_phone_e164 ~ '^\+[1-9][0-9]{1,14}$'),
  CONSTRAINT recovery_requests_state_check CHECK (state IN (
    'pending_revocation', 'awaiting_verification', 'completed', 'failed')),
  CONSTRAINT recovery_requests_reason_nonblank CHECK (btrim(reason) <> ''),
  CONSTRAINT recovery_requests_attested CHECK (id_check_attested),
  CONSTRAINT recovery_requests_actor_role_check CHECK (actor_role IN (
    'member', 'trainer', 'consultant', 'receptionist', 'manager', 'system', 'operator')),
  CONSTRAINT recovery_requests_version_check CHECK (version >= 1)
);
CREATE UNIQUE INDEX recovery_requests_one_unfinished_key
  ON app.recovery_requests (member_id) WHERE state IN ('pending_revocation', 'awaiting_verification');
CREATE INDEX recovery_requests_member_idx
  ON app.recovery_requests (organization_id, branch_id, member_id);
CREATE INDEX recovery_requests_old_account_idx ON app.recovery_requests (old_account_id);
CREATE INDEX recovery_requests_new_account_idx ON app.recovery_requests (new_account_id);
CREATE INDEX recovery_requests_actor_user_idx ON app.recovery_requests (actor_user_id);
CREATE INDEX recovery_requests_actor_session_idx ON app.recovery_requests (actor_session_id);
CREATE TRIGGER recovery_requests_touch_version BEFORE UPDATE ON app.recovery_requests
  FOR EACH ROW EXECUTE FUNCTION app.touch_version();
