-- Assigned consultant (plan 21, Task 3; ruling 6). One open (current) consultant per member, history kept, closed rows
-- immutable: app.consultant_assignments mirrors app.trainer_assignments (20261019000500) column for column, with
-- consultant_staff_id for trainer_staff_id. Differences:
--   * the assigned staff member must hold a live consultant grant in the branch;
--   * receptionists, consultants and managers insert and close rows (trainers and members do not);
--   * the same three roles read them, and so do the consultant named and the member for their own rows.

CREATE TABLE app.consultant_assignments (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id     uuid NOT NULL,
  branch_id           uuid NOT NULL,
  member_id           uuid NOT NULL,
  consultant_staff_id uuid NOT NULL,
  valid_from          timestamptz NOT NULL,
  valid_until         timestamptz,
  reason              text NOT NULL,
  actor_user_id       uuid REFERENCES app.app_accounts (id),
  actor_staff_id      uuid,
  actor_operator_id   uuid,
  actor_role          text NOT NULL,
  actor_session_id    uuid REFERENCES app.session_access (id),
  created_at          timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT consultant_assignments_member_fk FOREIGN KEY (organization_id, branch_id, member_id)
    REFERENCES app.member_records (organization_id, branch_id, id),
  CONSTRAINT consultant_assignments_consultant_fk FOREIGN KEY (organization_id, consultant_staff_id)
    REFERENCES app.staff_members (organization_id, id),
  CONSTRAINT consultant_assignments_actor_staff_fk FOREIGN KEY (organization_id, actor_staff_id)
    REFERENCES app.staff_members (organization_id, id),
  CONSTRAINT consultant_assignments_interval_check CHECK (valid_until IS NULL OR valid_from < valid_until),
  CONSTRAINT consultant_assignments_reason_nonblank CHECK (btrim(reason) <> ''),
  CONSTRAINT consultant_assignments_actor_role_check CHECK (actor_role IN (
    'member', 'trainer', 'consultant', 'receptionist', 'manager', 'system', 'operator')),
  -- one current (open-ended) assignment per member falls out of this: two open ranges overlap
  CONSTRAINT consultant_assignments_no_overlap EXCLUDE USING gist (
    member_id WITH =, tstzrange(valid_from, valid_until, '[)') WITH &&)
);
CREATE INDEX consultant_assignments_consultant_idx
  ON app.consultant_assignments (organization_id, branch_id, consultant_staff_id, valid_until, member_id);
CREATE INDEX consultant_assignments_member_idx
  ON app.consultant_assignments (organization_id, branch_id, member_id);
CREATE INDEX consultant_assignments_consultant_fk_idx
  ON app.consultant_assignments (organization_id, consultant_staff_id);
CREATE INDEX consultant_assignments_actor_user_idx ON app.consultant_assignments (actor_user_id);
CREATE INDEX consultant_assignments_actor_staff_idx ON app.consultant_assignments (organization_id, actor_staff_id);
CREATE INDEX consultant_assignments_actor_session_idx ON app.consultant_assignments (actor_session_id);

-- Closed rows are immutable; no row is ever deleted.
CREATE TRIGGER consultant_assignments_closed_immutable BEFORE UPDATE ON app.consultant_assignments
  FOR EACH ROW WHEN (OLD.valid_until IS NOT NULL) EXECUTE FUNCTION app.deny_change();
CREATE TRIGGER consultant_assignments_no_delete BEFORE DELETE ON app.consultant_assignments
  FOR EACH ROW EXECUTE FUNCTION app.deny_change();

-- The assigned staff member must hold a live consultant grant in the same branch. SECURITY DEFINER: the actor's own
-- row level security need not let it read another staff member's grants.
CREATE FUNCTION app.check_assignment_consultant() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM app.staff_role_grants g
     WHERE g.organization_id = NEW.organization_id AND g.branch_id = NEW.branch_id
       AND g.staff_id = NEW.consultant_staff_id AND g.role = 'consultant' AND g.revoked_at IS NULL) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'PROVIDER_UNAVAILABLE';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER consultant_assignments_consultant BEFORE INSERT ON app.consultant_assignments
  FOR EACH ROW EXECUTE FUNCTION app.check_assignment_consultant();
REVOKE ALL ON FUNCTION app.check_assignment_consultant() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.check_assignment_consultant() TO app_api;

-- Row level security and grants -----------------------------------------------------------------------------------------------

ALTER TABLE app.consultant_assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.consultant_assignments FORCE ROW LEVEL SECURITY;
-- no DELETE, no TRUNCATE
GRANT SELECT, INSERT, UPDATE ON app.consultant_assignments TO app_api;

CREATE POLICY consultant_assignments_select ON app.consultant_assignments FOR SELECT TO app_api
  USING (organization_id = app.ctx_org() AND branch_id = app.ctx_branch()
         AND (((SELECT app.actor_is_staff()) AND app.ctx_role() IN ('receptionist', 'consultant', 'manager'))
              OR consultant_staff_id = (SELECT app.actor_staff_id())
              OR member_id = (SELECT app.actor_member_id())));
CREATE POLICY consultant_assignments_insert ON app.consultant_assignments FOR INSERT TO app_api
  WITH CHECK (organization_id = app.ctx_org() AND branch_id = app.ctx_branch()
              AND (SELECT app.actor_is_staff(true)) AND app.ctx_role() IN ('receptionist', 'consultant', 'manager'));
CREATE POLICY consultant_assignments_update ON app.consultant_assignments FOR UPDATE TO app_api
  USING (organization_id = app.ctx_org() AND branch_id = app.ctx_branch()
         AND (SELECT app.actor_is_staff(true)) AND app.ctx_role() IN ('receptionist', 'consultant', 'manager'))
  WITH CHECK (organization_id = app.ctx_org() AND branch_id = app.ctx_branch()
              AND (SELECT app.actor_is_staff(true)) AND app.ctx_role() IN ('receptionist', 'consultant', 'manager'));
