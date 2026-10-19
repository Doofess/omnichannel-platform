-- Foundation: app schema, API role, shared trigger helpers, tenant and branch tables.
-- Spec: docs/pilot/DATA_MODEL_AND_API.md section 1 (conventions), 2.1, 2.2 (branch_pilot_settings).

CREATE EXTENSION IF NOT EXISTS btree_gist WITH SCHEMA extensions;

CREATE SCHEMA IF NOT EXISTS app;
REVOKE ALL ON SCHEMA app FROM PUBLIC, anon, authenticated;

-- Role used by the Next.js API (plan 2). Created idempotently; attributes are re-asserted.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'app_api') THEN
    CREATE ROLE app_api NOLOGIN NOBYPASSRLS NOINHERIT;
  END IF;
END
$$;
ALTER ROLE app_api NOLOGIN NOBYPASSRLS NOINHERIT;
-- Lets the owner (and tests) SET ROLE app_api.
GRANT app_api TO postgres;

-- Shared trigger functions ------------------------------------------------------------------

CREATE FUNCTION app.touch_version() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  NEW.updated_at := pg_catalog.now();
  NEW.version := OLD.version + 1;
  RETURN NEW;
END
$$;

CREATE FUNCTION app.deny_change() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'APPEND_ONLY';
END
$$;

CREATE FUNCTION app.raise_rule(code text) RETURNS void
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = code;
END
$$;

-- organizations (section 2.1) -------------------------------------------------------------------

CREATE TABLE app.organizations (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name       text NOT NULL,
  status     text NOT NULL DEFAULT 'active',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  version    bigint NOT NULL DEFAULT 1,
  CONSTRAINT organizations_name_nonblank CHECK (btrim(name) <> ''),
  CONSTRAINT organizations_status_check CHECK (status IN ('active', 'suspended')),
  CONSTRAINT organizations_version_check CHECK (version >= 1)
);
CREATE TRIGGER organizations_touch_version BEFORE UPDATE ON app.organizations
  FOR EACH ROW EXECUTE FUNCTION app.touch_version();

-- branches (section 2.1) ----------------------------------------------------------------------

CREATE TABLE app.branches (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id     uuid NOT NULL REFERENCES app.organizations (id),
  name_he             text NOT NULL,
  name_en             text,
  timezone            text NOT NULL,
  whatsapp_phone_e164 text NOT NULL,
  status              text NOT NULL DEFAULT 'active',
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  version             bigint NOT NULL DEFAULT 1,
  CONSTRAINT branches_org_id_key UNIQUE (organization_id, id),
  CONSTRAINT branches_name_he_nonblank CHECK (btrim(name_he) <> ''),
  CONSTRAINT branches_timezone_pilot CHECK (timezone = 'Asia/Jerusalem'),
  CONSTRAINT branches_whatsapp_e164 CHECK (whatsapp_phone_e164 ~ '^\+[1-9][0-9]{1,14}$'),
  CONSTRAINT branches_status_check CHECK (status IN ('active', 'inactive')),
  CONSTRAINT branches_version_check CHECK (version >= 1)
);
CREATE INDEX branches_org_status_id_idx ON app.branches (organization_id, status, id);
CREATE TRIGGER branches_touch_version BEFORE UPDATE ON app.branches
  FOR EACH ROW EXECUTE FUNCTION app.touch_version();

-- branch_pilot_settings (section 2.2) -----------------------------------------------------------
-- The row is also the stable branch-hours guard locked by hours edits and bookings (section 3).

CREATE TABLE app.branch_pilot_settings (
  id                      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id         uuid NOT NULL,
  branch_id               uuid NOT NULL,
  consultant_anchor_sunday date,
  hours_revision          bigint NOT NULL DEFAULT 0,
  created_at              timestamptz NOT NULL DEFAULT now(),
  updated_at              timestamptz NOT NULL DEFAULT now(),
  version                 bigint NOT NULL DEFAULT 1,
  CONSTRAINT branch_pilot_settings_branch_fk FOREIGN KEY (organization_id, branch_id)
    REFERENCES app.branches (organization_id, id),
  CONSTRAINT branch_pilot_settings_org_branch_key UNIQUE (organization_id, branch_id),
  CONSTRAINT branch_pilot_settings_org_id_key UNIQUE (organization_id, id),
  CONSTRAINT branch_pilot_settings_anchor_sunday
    CHECK (consultant_anchor_sunday IS NULL OR extract(dow FROM consultant_anchor_sunday) = 0),
  CONSTRAINT branch_pilot_settings_hours_revision_check CHECK (hours_revision >= 0),
  CONSTRAINT branch_pilot_settings_version_check CHECK (version >= 1)
);
CREATE TRIGGER branch_pilot_settings_touch_version BEFORE UPDATE ON app.branch_pilot_settings
  FOR EACH ROW EXECUTE FUNCTION app.touch_version();
