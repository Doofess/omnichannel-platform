-- Plan 22, Task 2: private personal colour tables (rulings 4 and 6, D210).
--
-- Each account keeps its own colour for an appointment type and for a single appointment. The rows are private to the
-- account: they carry no organisation or branch column, and nobody else (not another viewer, not staff, not the
-- notification worker) ever reads them. Writing a colour changes no appointment, so there is no version bump, no
-- appointment event and no outbox event; the tables have no triggers.
--
-- A write also needs the type or appointment to be readable by the caller. The EXISTS subqueries below are policy
-- expressions, evaluated as the querying role, so the caller's own row level security on app.appointment_types and
-- app.appointments applies to them (a member cannot colour another member's appointment).

-- 1. Tables ------------------------------------------------------------------------------------------------------------

CREATE TABLE app.user_type_colours (
  account_id          uuid        NOT NULL REFERENCES app.app_accounts (id),
  appointment_type_id uuid        NOT NULL REFERENCES app.appointment_types (id),
  colour_key          text        NOT NULL,
  updated_at          timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (account_id, appointment_type_id),
  CONSTRAINT user_type_colours_colour_key_check
    CHECK (colour_key IN ('blue', 'teal', 'violet', 'orange', 'berry', 'graphite'))
);

CREATE TABLE app.user_appointment_colours (
  account_id     uuid        NOT NULL REFERENCES app.app_accounts (id),
  appointment_id uuid        NOT NULL REFERENCES app.appointments (id) ON DELETE CASCADE,
  colour_key     text        NOT NULL,
  updated_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (account_id, appointment_id),
  CONSTRAINT user_appointment_colours_colour_key_check
    CHECK (colour_key IN ('blue', 'teal', 'violet', 'orange', 'berry', 'graphite'))
);

-- The primary keys lead with account_id, which serves every API read. These two serve the foreign key checks: the
-- cascade when an appointment is deleted, and a type delete (which the foreign key refuses while colours exist).
CREATE INDEX user_appointment_colours_appointment_idx ON app.user_appointment_colours (appointment_id);
CREATE INDEX user_type_colours_type_idx ON app.user_type_colours (appointment_type_id);

-- 2. Row level security and grants -------------------------------------------------------------------------------------

ALTER TABLE app.user_type_colours ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.user_type_colours FORCE ROW LEVEL SECURITY;
ALTER TABLE app.user_appointment_colours ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.user_appointment_colours FORCE ROW LEVEL SECURITY;

-- app_api only; app_worker gets nothing (the colours never leave the owner's own requests).
GRANT SELECT, INSERT, UPDATE, DELETE ON app.user_type_colours TO app_api;
GRANT SELECT, INSERT, UPDATE, DELETE ON app.user_appointment_colours TO app_api;

CREATE POLICY user_type_colours_select ON app.user_type_colours FOR SELECT TO app_api
  USING (account_id = (SELECT app.ctx_account()));
CREATE POLICY user_type_colours_insert ON app.user_type_colours FOR INSERT TO app_api
  WITH CHECK (account_id = (SELECT app.ctx_account())
              AND EXISTS (SELECT 1 FROM app.appointment_types t WHERE t.id = appointment_type_id));
CREATE POLICY user_type_colours_update ON app.user_type_colours FOR UPDATE TO app_api
  USING (account_id = (SELECT app.ctx_account()))
  WITH CHECK (account_id = (SELECT app.ctx_account())
              AND EXISTS (SELECT 1 FROM app.appointment_types t WHERE t.id = appointment_type_id));
CREATE POLICY user_type_colours_delete ON app.user_type_colours FOR DELETE TO app_api
  USING (account_id = (SELECT app.ctx_account()));

CREATE POLICY user_appointment_colours_select ON app.user_appointment_colours FOR SELECT TO app_api
  USING (account_id = (SELECT app.ctx_account()));
CREATE POLICY user_appointment_colours_insert ON app.user_appointment_colours FOR INSERT TO app_api
  WITH CHECK (account_id = (SELECT app.ctx_account())
              AND EXISTS (SELECT 1 FROM app.appointments a WHERE a.id = appointment_id));
CREATE POLICY user_appointment_colours_update ON app.user_appointment_colours FOR UPDATE TO app_api
  USING (account_id = (SELECT app.ctx_account()))
  WITH CHECK (account_id = (SELECT app.ctx_account())
              AND EXISTS (SELECT 1 FROM app.appointments a WHERE a.id = appointment_id));
CREATE POLICY user_appointment_colours_delete ON app.user_appointment_colours FOR DELETE TO app_api
  USING (account_id = (SELECT app.ctx_account()));
