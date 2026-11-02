-- Plan 32, Task 2b: hardening of 20261102000500 after the Task 2 review.
--  1. The definer helpers app.credit_request_problem, app.credit_request_sale_fits and app.ledger_request_return_allowed
--     answered for any ids, so a session of another org, another branch or a member could tell a matching row from a
--     missing one. They now answer only for rows of the context org and branch and only to a staff actor (a live, verified
--     grant in the acting role); anything else gets the answer a missing row gets: INVALID_REQUEST, false, false. They stay
--     granted to app_api: they are called from triggers (the insert guard, the update guard, the deferred ledger check),
--     which run as the caller, so revoking EXECUTE would break the callers.
--  2. D314: a requester withdraws only in the role they filed the request in (and with the live request permission).
--  3. A request keeps its id: the update guard refuses a change.
-- Note: the comment at 20261101000210:23 is stale after Task 2; the applied migration is not edited.

-- 1. Helpers --------------------------------------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION app.credit_request_problem(
  p_org uuid, p_branch uuid, p_kind text, p_member uuid, p_couple uuid, p_appointment uuid)
RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  a app.appointments%ROWTYPE;
BEGIN
  -- out of scope looks like a missing row
  IF p_org IS DISTINCT FROM app.ctx_org() OR p_branch IS DISTINCT FROM app.ctx_branch()
     OR NOT COALESCE(app.actor_is_staff(), false) THEN
    RETURN 'INVALID_REQUEST';
  END IF;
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

CREATE OR REPLACE FUNCTION app.credit_request_sale_fits(
  p_org uuid, p_branch uuid, p_sale uuid, p_workout_kind text, p_member uuid, p_couple uuid, p_seller uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT p_org IS NOT DISTINCT FROM app.ctx_org() AND p_branch IS NOT DISTINCT FROM app.ctx_branch()
     AND COALESCE(app.actor_is_staff(), false)
     AND EXISTS (
    SELECT 1 FROM app.package_sales s
     WHERE s.organization_id = p_org AND s.branch_id = p_branch AND s.id = p_sale
       AND s.source = 'free_workout' AND s.kind = p_workout_kind AND s.sold_by_staff_id = p_seller
       AND ((p_workout_kind = 'personal' AND s.member_id = p_member AND s.couple_id IS NULL)
            OR (p_workout_kind = 'couples' AND s.couple_id = p_couple)))
$$;

CREATE OR REPLACE FUNCTION app.ledger_request_return_allowed(p_request uuid, p_appointment uuid, p_member uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE(app.actor_is_staff(), false) AND EXISTS (
    SELECT 1
      FROM app.credit_requests r
      JOIN app.appointments a
        ON a.organization_id = r.organization_id AND a.branch_id = r.branch_id AND a.id = r.appointment_id
     WHERE r.id = p_request AND r.kind = 'no_charge_cancel' AND r.state = 'approved'
       AND r.organization_id = app.ctx_org() AND r.branch_id = app.ctx_branch()
       AND r.appointment_id = p_appointment AND a.status = 'cancelled'
       AND p_member IN (a.member_id, a.partner_member_id))
$$;

-- CREATE OR REPLACE keeps the grants of 20261102000500 (EXECUTE for app_api only); stated again so the intent is local.
REVOKE ALL ON FUNCTION app.credit_request_problem(uuid, uuid, text, uuid, uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.credit_request_problem(uuid, uuid, text, uuid, uuid, uuid) TO app_api;
REVOKE ALL ON FUNCTION app.credit_request_sale_fits(uuid, uuid, uuid, text, uuid, uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.credit_request_sale_fits(uuid, uuid, uuid, text, uuid, uuid, uuid) TO app_api;
REVOKE ALL ON FUNCTION app.ledger_request_return_allowed(uuid, uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.ledger_request_return_allowed(uuid, uuid, uuid) TO app_api;

-- 2. D314: withdraw in the requested role ------------------------------------------------------------------------------------

DROP POLICY credit_requests_update ON app.credit_requests;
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
          AND requested_role = (SELECT app.ctx_role())
          AND ((kind = 'no_charge_cancel' AND (SELECT app.actor_can('credits.request_no_charge')))
               OR (kind = 'free_workout' AND (SELECT app.actor_can('credits.request_free_workout')))))));

-- 3. The id is immutable -------------------------------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION app.guard_credit_request_update() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF current_user = 'app_api' AND session_user <> 'app_operator' THEN
    IF NEW.id IS DISTINCT FROM OLD.id
       OR NEW.organization_id IS DISTINCT FROM OLD.organization_id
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
