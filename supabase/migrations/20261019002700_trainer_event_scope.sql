-- Trainer event scope (plan 3, Task 7). Task 1 let a trainer write the events, outbox rows and ledger rows of ANY
-- appointment of a current trainee, because a D136 hand-off writes its 'moved' event after the row has already moved to
-- the target trainer. The move command now writes those rows before the update, while the acting trainer is still the
-- provider, so the wider rule is no longer needed: a trainer writes them only for an appointment they provide AND for a
-- current trainee (the same rule as the trainer USING of appointments_update). A trainer can therefore no longer enqueue
-- a change notice or an event for another trainer's session of a shared trainee. Other roles are unchanged.
-- CREATE OR REPLACE keeps the function's grants.

CREATE OR REPLACE FUNCTION app.actor_may_write_appointment(p_appointment uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE(
    EXISTS (
      SELECT 1 FROM app.appointments a
      WHERE a.id = p_appointment
        AND a.organization_id = app.ctx_org()
        AND a.branch_id = app.ctx_branch()
        AND CASE app.ctx_role()
          WHEN 'member' THEN
            a.member_id = app.actor_member_id()
            AND a.kind = 'trainer_session'
            AND a.created_by_role = 'member'
            AND a.created_by_staff_id IS NULL
            AND a.created_by_account_id = app.ctx_account()
          WHEN 'trainer' THEN
            app.actor_has_role('trainer', true) AND a.provider_staff_id = app.actor_staff_id()
            AND app.actor_trains_member(a.member_id)
          WHEN 'consultant' THEN
            app.actor_has_role('consultant', true)
            AND ((a.kind = 'consultant_meeting' AND a.provider_staff_id = app.actor_staff_id())
                 OR (a.kind = 'trainer_session' AND a.created_by_staff_id = app.actor_staff_id()))
          WHEN 'receptionist' THEN
            app.actor_has_role('receptionist', true) AND a.kind = 'consultant_meeting'
          WHEN 'manager' THEN
            app.actor_has_role('manager', true)
          ELSE false
        END
    ),
    false)
$$;
