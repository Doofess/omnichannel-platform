-- Plan 32, Task 2 (D291, D292, D299, D303, D311-D314): credit requests, and the approved-return path.
-- A request asks a decider for one of two things: a free workout (granted through a package sale on approval, D303) or
-- the return of a workout whose cancellation kept the credit (a no-charge cancel). The cancelled appointment is never
-- updated: an approved no-charge request is what lets a `return` ledger row through the commit-time guard.
-- The zero-credit override is retired for app_api (D303): no credit_overrides rows, no override_consume entries. Old
-- rows stay and override_return still reverses an override-funded session (D142).

-- 1. The table ---------------------------------------------------------------------------------------------------------

CREATE TABLE app.credit_requests (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id       uuid NOT NULL,
  branch_id             uuid NOT NULL,
  kind                  text NOT NULL,
  member_id             uuid NOT NULL,
  couple_id             uuid,
  workout_kind          text,
  appointment_id        uuid,
  requested_by_staff_id uuid NOT NULL,
  requested_role        text NOT NULL,
  reason                text NOT NULL,
  state                 text NOT NULL DEFAULT 'open',
  decided_by_staff_id   uuid,
  decided_role          text,
  decision_note         text,
  decided_at            timestamptz,
  expires_on            date,
  sale_id               uuid,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  version               int NOT NULL DEFAULT 1,
  CONSTRAINT credit_requests_branch_fk FOREIGN KEY (organization_id, branch_id)
    REFERENCES app.branches (organization_id, id),
  CONSTRAINT credit_requests_member_fk FOREIGN KEY (organization_id, branch_id, member_id)
    REFERENCES app.member_records (organization_id, branch_id, id),
  CONSTRAINT credit_requests_couple_fk FOREIGN KEY (organization_id, branch_id, couple_id)
    REFERENCES app.couples (organization_id, branch_id, id),
  CONSTRAINT credit_requests_appointment_fk FOREIGN KEY (organization_id, branch_id, appointment_id)
    REFERENCES app.appointments (organization_id, branch_id, id),
  CONSTRAINT credit_requests_requested_by_fk FOREIGN KEY (organization_id, requested_by_staff_id)
    REFERENCES app.staff_members (organization_id, id),
  CONSTRAINT credit_requests_decided_by_fk FOREIGN KEY (organization_id, decided_by_staff_id)
    REFERENCES app.staff_members (organization_id, id),
  CONSTRAINT credit_requests_sale_fk FOREIGN KEY (organization_id, branch_id, sale_id)
    REFERENCES app.package_sales (organization_id, branch_id, id),
  CONSTRAINT credit_requests_org_branch_id_key UNIQUE (organization_id, branch_id, id),
  CONSTRAINT credit_requests_kind_check CHECK (kind IN ('free_workout', 'no_charge_cancel')),
  CONSTRAINT credit_requests_workout_kind_check CHECK (workout_kind IS NULL OR workout_kind IN ('personal', 'couples')),
  -- a free workout names the kind of workout it grants; a no-charge cancel names the appointment it concerns
  CONSTRAINT credit_requests_kind_shape_check CHECK (
    (kind = 'free_workout' AND workout_kind IS NOT NULL AND appointment_id IS NULL)
    OR (kind = 'no_charge_cancel' AND appointment_id IS NOT NULL AND workout_kind IS NULL)),
  -- a couples free workout names the couple (and only it); a no-charge cancel of a couples session carries its couple
  CONSTRAINT credit_requests_couple_check CHECK (
    kind <> 'free_workout' OR ((workout_kind = 'couples') = (couple_id IS NOT NULL))),
  CONSTRAINT credit_requests_requested_role_check CHECK (requested_role IN (
    'trainer', 'consultant', 'receptionist', 'manager', 'vice_manager', 'fitness_manager', 'area_manager', 'chain_admin')),
  CONSTRAINT credit_requests_decided_role_check CHECK (decided_role IS NULL OR decided_role IN (
    'trainer', 'consultant', 'receptionist', 'manager', 'vice_manager', 'fitness_manager', 'area_manager', 'chain_admin')),
  CONSTRAINT credit_requests_reason_check CHECK (pg_catalog.btrim(reason) <> '' AND pg_catalog.char_length(reason) <= 500),
  CONSTRAINT credit_requests_note_check CHECK (decision_note IS NULL OR pg_catalog.char_length(decision_note) <= 500),
  CONSTRAINT credit_requests_state_check CHECK (state IN ('open', 'approved', 'rejected', 'withdrawn')),
  -- D313: nobody decides their own request
  CONSTRAINT credit_requests_decider_check CHECK (decided_by_staff_id IS DISTINCT FROM requested_by_staff_id),
  -- a decision is written whole, and only approved and rejected requests carry one
  CONSTRAINT credit_requests_decision_check CHECK (
    ((state IN ('approved', 'rejected'))
       = (decided_by_staff_id IS NOT NULL AND decided_role IS NOT NULL AND decided_at IS NOT NULL))
    AND (state IN ('approved', 'rejected')
         OR (decided_by_staff_id IS NULL AND decided_role IS NULL AND decided_at IS NULL AND decision_note IS NULL))),
  -- the sale an approved free workout was granted through (D303)
  CONSTRAINT credit_requests_sale_check CHECK ((sale_id IS NOT NULL) = (kind = 'free_workout' AND state = 'approved')),
  CONSTRAINT credit_requests_expires_check CHECK (expires_on IS NULL OR kind = 'free_workout'),
  CONSTRAINT credit_requests_version_check CHECK (version >= 1)
);
CREATE INDEX credit_requests_member_idx ON app.credit_requests (organization_id, branch_id, member_id);
CREATE INDEX credit_requests_couple_idx ON app.credit_requests (organization_id, branch_id, couple_id)
  WHERE couple_id IS NOT NULL;
CREATE INDEX credit_requests_appointment_idx ON app.credit_requests (organization_id, branch_id, appointment_id)
  WHERE appointment_id IS NOT NULL;
CREATE INDEX credit_requests_requested_by_idx ON app.credit_requests (organization_id, requested_by_staff_id);
CREATE INDEX credit_requests_decided_by_idx ON app.credit_requests (organization_id, decided_by_staff_id)
  WHERE decided_by_staff_id IS NOT NULL;
CREATE INDEX credit_requests_sale_idx ON app.credit_requests (organization_id, branch_id, sale_id)
  WHERE sale_id IS NOT NULL;
-- one sale approves one request
CREATE UNIQUE INDEX credit_requests_sale_key ON app.credit_requests (sale_id) WHERE sale_id IS NOT NULL;
CREATE INDEX credit_requests_open_idx ON app.credit_requests (organization_id, branch_id, created_at, id)
  WHERE state = 'open';
-- one open no-charge request per cancelled appointment
CREATE UNIQUE INDEX credit_requests_open_no_charge_key ON app.credit_requests (appointment_id)
  WHERE kind = 'no_charge_cancel' AND state = 'open';

CREATE TRIGGER credit_requests_touch_version BEFORE UPDATE ON app.credit_requests
  FOR EACH ROW EXECUTE FUNCTION app.touch_version();
-- A request that is not open is history: immutable. Rows are never deleted.
CREATE TRIGGER credit_requests_closed_immutable BEFORE UPDATE ON app.credit_requests
  FOR EACH ROW WHEN (OLD.state <> 'open') EXECUTE FUNCTION app.deny_change();
CREATE TRIGGER credit_requests_no_delete BEFORE DELETE ON app.credit_requests
  FOR EACH ROW EXECUTE FUNCTION app.deny_change();

-- What the policy cannot say about a new request, read with definer rights (a trainer's own policies hide the
-- ledger and other members' rows). NULL when the request is well formed, else the error code.
--   no-charge cancel: the appointment is in the branch, cancelled, a trainer or couples session whose cancel kept the
--     credit, of this member (and couple), and still holds a consume entry no return has reversed (D312: workouts
--     only); a trainer asking must be the session's provider;
--   free workout: a couples workout names a live couple that the member belongs to.
CREATE FUNCTION app.credit_request_problem(
  p_org uuid, p_branch uuid, p_kind text, p_member uuid, p_couple uuid, p_appointment uuid)
RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  a app.appointments%ROWTYPE;
BEGIN
  IF p_kind = 'free_workout' THEN
    IF p_couple IS NOT NULL AND NOT EXISTS (
         SELECT 1 FROM app.couples c
          WHERE c.organization_id = p_org AND c.branch_id = p_branch AND c.id = p_couple
            AND c.unlinked_at IS NULL AND p_member IN (c.member_a, c.member_b)) THEN
      RETURN 'INVALID_REQUEST';
    END IF;
    RETURN NULL;
  END IF;
  IF p_kind IS DISTINCT FROM 'no_charge_cancel' THEN
    RETURN NULL;  -- the kind check reports it
  END IF;
  SELECT * INTO a FROM app.appointments x
   WHERE x.organization_id = p_org AND x.branch_id = p_branch AND x.id = p_appointment;
  IF NOT FOUND OR a.status <> 'cancelled' OR a.kind NOT IN ('trainer_session', 'couples_session')
     OR a.cancel_return_credit IS DISTINCT FROM false
     OR a.member_id <> p_member OR a.couple_id IS DISTINCT FROM p_couple THEN
    RETURN 'INVALID_REQUEST';
  END IF;
  IF NOT EXISTS (
       SELECT 1 FROM app.credit_ledger c
        WHERE c.organization_id = p_org AND c.branch_id = p_branch AND c.appointment_id = a.id
          AND c.entry_kind = 'consume'
          AND NOT EXISTS (SELECT 1 FROM app.credit_ledger r WHERE r.reverses_entry_id = c.id)) THEN
    RETURN 'INVALID_REQUEST';
  END IF;
  IF app.ctx_role() = 'trainer' AND a.provider_staff_id IS DISTINCT FROM app.actor_staff_id() THEN
    RETURN 'FORBIDDEN';
  END IF;
  RETURN NULL;
END
$$;
REVOKE ALL ON FUNCTION app.credit_request_problem(uuid, uuid, text, uuid, uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.credit_request_problem(uuid, uuid, text, uuid, uuid, uuid) TO app_api;

-- API sessions only: the owner (migrations, repair) and the operator are not checked.
CREATE FUNCTION app.guard_credit_request_insert() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_problem text;
BEGIN
  IF current_user = 'app_api' AND session_user <> 'app_operator' THEN
    -- A caller whom the insert policy will refuse learns nothing from the row checks below (no oracle on the
    -- appointment's state): leave the refusal to the policy, which runs after this trigger.
    IF NEW.organization_id IS DISTINCT FROM app.ctx_org() OR NEW.branch_id IS DISTINCT FROM app.ctx_branch()
       OR NOT COALESCE(
            CASE NEW.kind
              WHEN 'no_charge_cancel' THEN app.actor_can('credits.request_no_charge')
              WHEN 'free_workout' THEN app.actor_can('credits.request_free_workout')
            END, false) THEN
      RETURN NEW;
    END IF;
    v_problem := app.credit_request_problem(
      NEW.organization_id, NEW.branch_id, NEW.kind, NEW.member_id, NEW.couple_id, NEW.appointment_id);
    IF v_problem IS NOT NULL THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = v_problem;
    END IF;
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER credit_requests_insert_guard BEFORE INSERT ON app.credit_requests
  FOR EACH ROW EXECUTE FUNCTION app.guard_credit_request_insert();

-- The sale an approval points at must be the free workout that approval grants: a free-workout sale of this branch,
-- of this kind, for this member (personal) or this couple (couples), sold by the staff member who decides. Definer: the
-- decider's own policy on package_sales may hide the row.
CREATE FUNCTION app.credit_request_sale_fits(
  p_org uuid, p_branch uuid, p_sale uuid, p_workout_kind text, p_member uuid, p_couple uuid, p_seller uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM app.package_sales s
     WHERE s.organization_id = p_org AND s.branch_id = p_branch AND s.id = p_sale
       AND s.source = 'free_workout' AND s.kind = p_workout_kind AND s.sold_by_staff_id = p_seller
       AND ((p_workout_kind = 'personal' AND s.member_id = p_member AND s.couple_id IS NULL)
            OR (p_workout_kind = 'couples' AND s.couple_id = p_couple)))
$$;
REVOKE ALL ON FUNCTION app.credit_request_sale_fits(uuid, uuid, uuid, text, uuid, uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.credit_request_sale_fits(uuid, uuid, uuid, text, uuid, uuid, uuid) TO app_api;

-- Through the API only a decision changes a request (state, decider, note, decided_at, and for an approved free
-- workout the sale and the expiry the package was granted with); everything the requester wrote stays as filed.
CREATE FUNCTION app.guard_credit_request_update() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF current_user = 'app_api' AND session_user <> 'app_operator' THEN
    IF NEW.organization_id IS DISTINCT FROM OLD.organization_id
       OR NEW.branch_id IS DISTINCT FROM OLD.branch_id
       OR NEW.kind IS DISTINCT FROM OLD.kind
       OR NEW.member_id IS DISTINCT FROM OLD.member_id
       OR NEW.couple_id IS DISTINCT FROM OLD.couple_id
       OR NEW.workout_kind IS DISTINCT FROM OLD.workout_kind
       OR NEW.appointment_id IS DISTINCT FROM OLD.appointment_id
       OR NEW.requested_by_staff_id IS DISTINCT FROM OLD.requested_by_staff_id
       OR NEW.requested_role IS DISTINCT FROM OLD.requested_role
       OR NEW.reason IS DISTINCT FROM OLD.reason
       OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'FORBIDDEN';
    END IF;
    IF NEW.state NOT IN ('approved', 'rejected')
       AND (NEW.sale_id IS DISTINCT FROM OLD.sale_id
            OR NEW.expires_on IS DISTINCT FROM OLD.expires_on
            OR NEW.decision_note IS DISTINCT FROM OLD.decision_note) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'FORBIDDEN';
    END IF;
    -- Only for a caller who can pass the update policy (a decider naming themselves and their acting role): anyone
    -- else gets the policy's refusal, with no word about the sale (as check_sale_price does).
    IF NEW.kind = 'free_workout' AND NEW.state = 'approved' AND NEW.sale_id IS NOT NULL
       AND COALESCE(app.actor_can('requests.decide_free_workout'), false)
       AND NEW.decided_by_staff_id IS NOT DISTINCT FROM app.actor_staff_id()
       AND NEW.decided_role IS NOT DISTINCT FROM app.ctx_role()
       AND NOT app.credit_request_sale_fits(
             NEW.organization_id, NEW.branch_id, NEW.sale_id, NEW.workout_kind, NEW.member_id, NEW.couple_id,
             NEW.decided_by_staff_id) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'INVALID_REQUEST';
    END IF;
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER credit_requests_update_guard BEFORE UPDATE ON app.credit_requests
  FOR EACH ROW EXECUTE FUNCTION app.guard_credit_request_update();

REVOKE ALL ON FUNCTION app.guard_credit_request_insert() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.guard_credit_request_insert() TO app_api;
REVOKE ALL ON FUNCTION app.guard_credit_request_update() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.guard_credit_request_update() TO app_api;

-- 2. Row level security and grants -------------------------------------------------------------------------------------

ALTER TABLE app.credit_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.credit_requests FORCE ROW LEVEL SECURITY;
REVOKE ALL ON app.credit_requests FROM PUBLIC;
-- no DELETE, no TRUNCATE
GRANT SELECT, INSERT, UPDATE ON app.credit_requests TO app_api;

-- The requester sees their own requests (a staff session); a staff member whose acting role may decide a kind sees
-- that kind in the branch. Members see none.
CREATE POLICY credit_requests_select ON app.credit_requests FOR SELECT TO app_api
  USING (
    organization_id = (SELECT app.ctx_org()) AND branch_id = (SELECT app.ctx_branch())
    AND (
      ((SELECT app.actor_is_staff()) AND requested_by_staff_id = (SELECT app.actor_staff_id()))
      OR (kind = 'free_workout' AND (SELECT app.actor_can('requests.decide_free_workout')))
      OR (kind = 'no_charge_cancel' AND (SELECT app.actor_can('requests.decide_no_charge')))));

-- A request is filed open and undecided, as the acting staff member in the acting role, which must hold the
-- request permission for the kind.
CREATE POLICY credit_requests_insert ON app.credit_requests FOR INSERT TO app_api
  WITH CHECK (
    organization_id = (SELECT app.ctx_org()) AND branch_id = (SELECT app.ctx_branch())
    AND state = 'open'
    AND decided_by_staff_id IS NULL AND decided_role IS NULL AND decided_at IS NULL AND decision_note IS NULL
    AND sale_id IS NULL AND expires_on IS NULL
    AND requested_by_staff_id = (SELECT app.actor_staff_id())
    AND requested_role = (SELECT app.ctx_role())
    AND (
      (kind = 'no_charge_cancel' AND (SELECT app.actor_can('credits.request_no_charge')))
      OR (kind = 'free_workout' AND (SELECT app.actor_can('credits.request_free_workout')))));

-- Only an open request changes. A decider decides a kind they hold the decide permission for, naming themselves and
-- their acting role; the requester withdraws their own, and only while their acting role still holds the request
-- permission for the kind (D314). The guard trigger limits which columns change.
CREATE POLICY credit_requests_update ON app.credit_requests FOR UPDATE TO app_api
  USING (
    organization_id = (SELECT app.ctx_org()) AND branch_id = (SELECT app.ctx_branch())
    AND state = 'open'
    AND (
      (kind = 'free_workout' AND (SELECT app.actor_can('requests.decide_free_workout')))
      OR (kind = 'no_charge_cancel' AND (SELECT app.actor_can('requests.decide_no_charge')))
      OR (requested_by_staff_id = (SELECT app.actor_staff_id())
          AND ((kind = 'no_charge_cancel' AND (SELECT app.actor_can('credits.request_no_charge')))
               OR (kind = 'free_workout' AND (SELECT app.actor_can('credits.request_free_workout')))))))
  WITH CHECK (
    organization_id = (SELECT app.ctx_org()) AND branch_id = (SELECT app.ctx_branch())
    AND (
      (state IN ('approved', 'rejected')
         AND decided_by_staff_id = (SELECT app.actor_staff_id())
         AND decided_role = (SELECT app.ctx_role())
         AND ((kind = 'free_workout' AND (SELECT app.actor_can('requests.decide_free_workout')))
              OR (kind = 'no_charge_cancel' AND (SELECT app.actor_can('requests.decide_no_charge')))))
      OR (state = 'withdrawn'
          AND requested_by_staff_id = (SELECT app.actor_staff_id())
          AND ((kind = 'no_charge_cancel' AND (SELECT app.actor_can('credits.request_no_charge')))
               OR (kind = 'free_workout' AND (SELECT app.actor_can('credits.request_free_workout')))))));

-- 3. The ledger link ---------------------------------------------------------------------------------------------------

ALTER TABLE app.credit_ledger ADD COLUMN credit_request_id uuid;
ALTER TABLE app.credit_ledger ADD CONSTRAINT credit_ledger_request_fk
  FOREIGN KEY (organization_id, branch_id, credit_request_id)
  REFERENCES app.credit_requests (organization_id, branch_id, id);
-- only a return is written on a request's behalf
ALTER TABLE app.credit_ledger ADD CONSTRAINT credit_ledger_request_return_check
  CHECK (credit_request_id IS NULL OR entry_kind = 'return');
-- each member's workout comes back once per request (a couples request returns one workout per partner)
CREATE UNIQUE INDEX credit_ledger_request_member_key ON app.credit_ledger (credit_request_id, member_id)
  WHERE credit_request_id IS NOT NULL;
CREATE INDEX credit_ledger_request_idx ON app.credit_ledger (organization_id, branch_id, credit_request_id)
  WHERE credit_request_id IS NOT NULL;

-- A return written for a request is allowed when the request is an approved no-charge cancel of that appointment and
-- the member is one of its partners. Definer, like ledger_return_allowed: a trainer's session reads neither.
CREATE FUNCTION app.ledger_request_return_allowed(p_request uuid, p_appointment uuid, p_member uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
      FROM app.credit_requests r
      JOIN app.appointments a
        ON a.organization_id = r.organization_id AND a.branch_id = r.branch_id AND a.id = r.appointment_id
     WHERE r.id = p_request AND r.kind = 'no_charge_cancel' AND r.state = 'approved'
       AND r.appointment_id = p_appointment AND a.status = 'cancelled'
       AND p_member IN (a.member_id, a.partner_member_id))
$$;
REVOKE ALL ON FUNCTION app.ledger_request_return_allowed(uuid, uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.ledger_request_return_allowed(uuid, uuid, uuid) TO app_api;

-- Latest body: 20261025000170 (the deferred constraint trigger from 20261019002400 keeps pointing at this function).
-- A linked return passes when its request allows it; every other return keeps the unlinked rule.
CREATE OR REPLACE FUNCTION app.check_ledger_return_cancelled() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF (current_user = 'app_api' OR session_user = 'app_api_authenticator')
     AND session_user <> 'app_operator' THEN
    IF NEW.credit_request_id IS NOT NULL THEN
      IF NOT app.ledger_request_return_allowed(NEW.credit_request_id, NEW.appointment_id, NEW.member_id) THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'LEDGER_MISMATCH';
      END IF;
    ELSIF NOT app.ledger_return_allowed(NEW.appointment_id, NEW.entry_kind) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'LEDGER_MISMATCH';
    END IF;
  END IF;
  RETURN NULL;
END
$$;

-- 4. Ledger insert policy and the override retirement -------------------------------------------------------------------

-- Latest text: 20261101000210. Two changes: a `return` on a trainer or couples session needs credits.cancel_no_charge
-- whoever writes it (so a trainer's own return is gone; a trainer keeps override_return), and override_consume is no
-- longer something app_api writes (D303).
DROP POLICY IF EXISTS credit_ledger_insert ON app.credit_ledger;
CREATE POLICY credit_ledger_insert ON app.credit_ledger AS PERMISSIVE FOR INSERT TO app_api
  WITH CHECK (
    organization_id = app.ctx_org() AND branch_id = app.ctx_branch()
    AND entry_kind <> 'override_consume'
    AND (
      (SELECT app.actor_has_role('manager', true))
      OR (entry_kind = 'opening' AND (SELECT app.actor_is_staff(true)) AND app.ctx_role() = 'consultant')
      OR (entry_kind = 'opening' AND (SELECT app.actor_is_staff(true)) AND app.ctx_role() = 'receptionist'
          AND (SELECT app.package_is_counselling(credit_ledger.package_id)))
      OR (entry_kind IN ('consume', 'return') AND appointment_id IS NOT NULL
          AND (SELECT app.actor_may_write_appointment(credit_ledger.appointment_id))
          AND (app.ctx_role() <> 'member'
               OR (entry_kind = 'consume' AND member_id = (SELECT app.actor_member_id())))
          AND (app.ctx_role() <> 'trainer'
               OR ((SELECT app.actor_trains_member(credit_ledger.member_id))
                   AND (entry_kind = 'consume'
                        OR EXISTS (SELECT 1 FROM app.appointments a
                                    WHERE a.id = credit_ledger.appointment_id
                                      AND a.provider_staff_id = (SELECT app.actor_staff_id()))))))
      OR (entry_kind = 'override_return' AND appointment_id IS NOT NULL AND app.ctx_role() = 'trainer'
          AND (SELECT app.actor_may_write_appointment(credit_ledger.appointment_id))
          AND (SELECT app.actor_trains_member(credit_ledger.member_id))
          AND EXISTS (SELECT 1 FROM app.appointments a
                       WHERE a.id = credit_ledger.appointment_id
                         AND a.provider_staff_id = (SELECT app.actor_staff_id())))
      OR (entry_kind = 'override_return' AND appointment_id IS NOT NULL
          AND app.ctx_role() IN ('receptionist', 'consultant')
          AND (SELECT app.actor_may_write_appointment(credit_ledger.appointment_id))
          AND EXISTS (SELECT 1 FROM app.appointments a
                       WHERE a.id = credit_ledger.appointment_id AND a.member_id = credit_ledger.member_id
                         AND a.kind = 'consultant_meeting')))
    AND NOT (
      entry_kind = 'return'
      AND NOT (SELECT app.actor_can('credits.cancel_no_charge'))
      AND EXISTS (SELECT 1 FROM app.appointments wa
                   WHERE wa.id = credit_ledger.appointment_id
                     AND wa.kind IN ('trainer_session', 'couples_session'))));

-- Nobody creates an override through the API any more (D303); the update policy stays for the rows that exist.
DROP POLICY IF EXISTS credit_overrides_insert ON app.credit_overrides;
