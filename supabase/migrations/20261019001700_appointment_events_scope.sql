-- appointment_events_select follows appointments_select (security fix for 20261019001400, whose policy let
-- every staff role read all of the branch's appointment events, beyond the role-scoped appointments_select
-- added in 20261019001600).
-- An event is visible exactly when its appointment is visible to the acting role. The EXISTS subquery on
-- app.appointments is evaluated as app_api, so appointments_select applies to it (RLS is enforced on policy
-- subqueries); the role rules (manager, trainer, consultant, receptionist) and the member-own rule live in
-- that one policy and are not repeated here. The composite key matches the events FK, so it uses the
-- appointments primary/unique key. Only SELECT changes; events stay append-only (insert policy unchanged).

DROP POLICY IF EXISTS appointment_events_select ON app.appointment_events;
CREATE POLICY appointment_events_select ON app.appointment_events FOR SELECT TO app_api
  USING (
    organization_id = app.ctx_org() AND branch_id = app.ctx_branch()
    AND EXISTS (
      SELECT 1 FROM app.appointments a
      WHERE a.organization_id = appointment_events.organization_id
        AND a.branch_id = appointment_events.branch_id
        AND a.id = appointment_events.appointment_id
    ));
