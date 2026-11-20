-- Trainee and couple colours (D469, on D210): a trainer's private colour for each of their trainees and for each linked
-- couple of their trainees, and a palette widened from six to eleven keys.
--
-- The feature is trainer-only (D469). Every policy below needs the acting role to be 'trainer', so the same account
-- acting as manager, consultant or receptionist reads and writes nothing in these tables.
--
-- A couple colour is keyed on the canonical member pair (member_a < member_b, as in app.couples), never on an
-- app.couples id. Unlinking a couple keeps the colour, so the couple's past sessions still show it; relinking the same
-- two members brings it back; a new partner is a new pair and starts without one. After an unlink nobody can change the
-- row, because a write needs a live couple of that pair (see live_pair below).
--
-- Unlike the plan 22 tables (user_type_colours, user_appointment_colours, D210), the rows carry organization_id and
-- branch_id: a colour describes a member, and members are isolated per branch (D408), so the policies confine every row
-- to the acting branch, and the composite foreign keys onto app.member_records are the tenant constraint (D157). A
-- colour write changes no member, couple or appointment, so there is no version bump, no event and no outbox row; the
-- tables have no triggers. app_worker gets no privilege.

-- 1. The wider palette on the two existing tables ----------------------------------------------------------------------

ALTER TABLE app.user_type_colours
  DROP CONSTRAINT user_type_colours_colour_key_check,
  ADD CONSTRAINT user_type_colours_colour_key_check
    CHECK (colour_key IN ('blue', 'navy', 'petrol', 'teal', 'green', 'brown', 'orange', 'pink', 'berry', 'violet',
                          'graphite'));

ALTER TABLE app.user_appointment_colours
  DROP CONSTRAINT user_appointment_colours_colour_key_check,
  ADD CONSTRAINT user_appointment_colours_colour_key_check
    CHECK (colour_key IN ('blue', 'navy', 'petrol', 'teal', 'green', 'brown', 'orange', 'pink', 'berry', 'violet',
                          'graphite'));

-- 2. Tables ------------------------------------------------------------------------------------------------------------

CREATE TABLE app.user_member_colours (
  account_id      uuid        NOT NULL REFERENCES app.app_accounts (id),
  organization_id uuid        NOT NULL,
  branch_id       uuid        NOT NULL,
  member_id       uuid        NOT NULL,
  colour_key      text        NOT NULL,
  updated_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (account_id, member_id),
  CONSTRAINT user_member_colours_member_fk FOREIGN KEY (organization_id, branch_id, member_id)
    REFERENCES app.member_records (organization_id, branch_id, id) ON DELETE CASCADE,
  CONSTRAINT user_member_colours_colour_key_check
    CHECK (colour_key IN ('blue', 'navy', 'petrol', 'teal', 'green', 'brown', 'orange', 'pink', 'berry', 'violet',
                          'graphite'))
);

CREATE TABLE app.user_couple_colours (
  account_id      uuid        NOT NULL REFERENCES app.app_accounts (id),
  organization_id uuid        NOT NULL,
  branch_id       uuid        NOT NULL,
  member_a        uuid        NOT NULL,
  member_b        uuid        NOT NULL,
  colour_key      text        NOT NULL,
  updated_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (account_id, member_a, member_b),
  CONSTRAINT user_couple_colours_member_a_fk FOREIGN KEY (organization_id, branch_id, member_a)
    REFERENCES app.member_records (organization_id, branch_id, id) ON DELETE CASCADE,
  CONSTRAINT user_couple_colours_member_b_fk FOREIGN KEY (organization_id, branch_id, member_b)
    REFERENCES app.member_records (organization_id, branch_id, id) ON DELETE CASCADE,
  -- the same canonical order as app.couples (couples_member_order_check)
  CONSTRAINT user_couple_colours_member_order_check CHECK (member_a < member_b),
  CONSTRAINT user_couple_colours_colour_key_check
    CHECK (colour_key IN ('blue', 'navy', 'petrol', 'teal', 'green', 'brown', 'orange', 'pink', 'berry', 'violet',
                          'graphite'))
);

-- The primary keys lead with account_id, which serves every API read. These serve the foreign key checks and the
-- cascade when a member record is deleted.
CREATE INDEX user_member_colours_member_idx ON app.user_member_colours (organization_id, branch_id, member_id);
CREATE INDEX user_couple_colours_member_a_idx ON app.user_couple_colours (organization_id, branch_id, member_a);
CREATE INDEX user_couple_colours_member_b_idx ON app.user_couple_colours (organization_id, branch_id, member_b);

-- 3. Row level security and grants -------------------------------------------------------------------------------------

ALTER TABLE app.user_member_colours ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.user_member_colours FORCE ROW LEVEL SECURITY;
ALTER TABLE app.user_couple_colours ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.user_couple_colours FORCE ROW LEVEL SECURITY;

-- app_api only; app_worker gets nothing.
GRANT SELECT, INSERT, UPDATE, DELETE ON app.user_member_colours TO app_api;
GRANT SELECT, INSERT, UPDATE, DELETE ON app.user_couple_colours TO app_api;

-- Every policy starts from "own": the row belongs to the acting account, in the acting branch, acting as trainer. Writes
-- also need the actor to be the member's current trainer (app.actor_trains_member checks the staff record and the live
-- assignment, not the acting role, so the role term above is what makes the feature trainer-only). Reading needs no
-- assignment: after a reassignment the old trainer keeps seeing the colour on their history (D124, D133) but can no
-- longer change or delete it.
--
-- A couple row also needs a live couple of that very pair. The EXISTS subquery is evaluated as the caller, so the
-- caller's own row level security on app.couples applies (staff of the branch read every couple of it).

CREATE POLICY user_member_colours_select ON app.user_member_colours FOR SELECT TO app_api
  USING (account_id = (SELECT app.ctx_account())
         AND organization_id = (SELECT app.ctx_org())
         AND branch_id = (SELECT app.ctx_branch())
         AND (SELECT app.ctx_role()) = 'trainer');
CREATE POLICY user_member_colours_insert ON app.user_member_colours FOR INSERT TO app_api
  WITH CHECK (account_id = (SELECT app.ctx_account())
              AND organization_id = (SELECT app.ctx_org())
              AND branch_id = (SELECT app.ctx_branch())
              AND (SELECT app.ctx_role()) = 'trainer'
              AND app.actor_trains_member(member_id));
CREATE POLICY user_member_colours_update ON app.user_member_colours FOR UPDATE TO app_api
  USING (account_id = (SELECT app.ctx_account())
         AND organization_id = (SELECT app.ctx_org())
         AND branch_id = (SELECT app.ctx_branch())
         AND (SELECT app.ctx_role()) = 'trainer'
         AND app.actor_trains_member(member_id))
  WITH CHECK (account_id = (SELECT app.ctx_account())
              AND organization_id = (SELECT app.ctx_org())
              AND branch_id = (SELECT app.ctx_branch())
              AND (SELECT app.ctx_role()) = 'trainer'
              AND app.actor_trains_member(member_id));
CREATE POLICY user_member_colours_delete ON app.user_member_colours FOR DELETE TO app_api
  USING (account_id = (SELECT app.ctx_account())
         AND organization_id = (SELECT app.ctx_org())
         AND branch_id = (SELECT app.ctx_branch())
         AND (SELECT app.ctx_role()) = 'trainer'
         AND app.actor_trains_member(member_id));

CREATE POLICY user_couple_colours_select ON app.user_couple_colours FOR SELECT TO app_api
  USING (account_id = (SELECT app.ctx_account())
         AND organization_id = (SELECT app.ctx_org())
         AND branch_id = (SELECT app.ctx_branch())
         AND (SELECT app.ctx_role()) = 'trainer');
CREATE POLICY user_couple_colours_insert ON app.user_couple_colours FOR INSERT TO app_api
  WITH CHECK (account_id = (SELECT app.ctx_account())
              AND organization_id = (SELECT app.ctx_org())
              AND branch_id = (SELECT app.ctx_branch())
              AND (SELECT app.ctx_role()) = 'trainer'
              AND app.actor_trains_member(member_a)
              AND app.actor_trains_member(member_b)
              AND EXISTS (SELECT 1 FROM app.couples c
                           WHERE c.organization_id = user_couple_colours.organization_id
                             AND c.branch_id = user_couple_colours.branch_id
                             AND c.member_a = user_couple_colours.member_a
                             AND c.member_b = user_couple_colours.member_b
                             AND c.unlinked_at IS NULL));
CREATE POLICY user_couple_colours_update ON app.user_couple_colours FOR UPDATE TO app_api
  USING (account_id = (SELECT app.ctx_account())
         AND organization_id = (SELECT app.ctx_org())
         AND branch_id = (SELECT app.ctx_branch())
         AND (SELECT app.ctx_role()) = 'trainer'
         AND app.actor_trains_member(member_a)
         AND app.actor_trains_member(member_b)
         AND EXISTS (SELECT 1 FROM app.couples c
                      WHERE c.organization_id = user_couple_colours.organization_id
                        AND c.branch_id = user_couple_colours.branch_id
                        AND c.member_a = user_couple_colours.member_a
                        AND c.member_b = user_couple_colours.member_b
                        AND c.unlinked_at IS NULL))
  WITH CHECK (account_id = (SELECT app.ctx_account())
              AND organization_id = (SELECT app.ctx_org())
              AND branch_id = (SELECT app.ctx_branch())
              AND (SELECT app.ctx_role()) = 'trainer'
              AND app.actor_trains_member(member_a)
              AND app.actor_trains_member(member_b)
              AND EXISTS (SELECT 1 FROM app.couples c
                           WHERE c.organization_id = user_couple_colours.organization_id
                             AND c.branch_id = user_couple_colours.branch_id
                             AND c.member_a = user_couple_colours.member_a
                             AND c.member_b = user_couple_colours.member_b
                             AND c.unlinked_at IS NULL));
CREATE POLICY user_couple_colours_delete ON app.user_couple_colours FOR DELETE TO app_api
  USING (account_id = (SELECT app.ctx_account())
         AND organization_id = (SELECT app.ctx_org())
         AND branch_id = (SELECT app.ctx_branch())
         AND (SELECT app.ctx_role()) = 'trainer'
         AND app.actor_trains_member(member_a)
         AND app.actor_trains_member(member_b)
         AND EXISTS (SELECT 1 FROM app.couples c
                      WHERE c.organization_id = user_couple_colours.organization_id
                        AND c.branch_id = user_couple_colours.branch_id
                        AND c.member_a = user_couple_colours.member_a
                        AND c.member_b = user_couple_colours.member_b
                        AND c.unlinked_at IS NULL));
