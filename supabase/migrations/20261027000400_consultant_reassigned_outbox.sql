-- Plan 21, Task 6: as in 20261025000100, plus one branch: a receptionist, consultant or manager records a consultant
-- (re)assignment (member.consultant_reassigned), so the worker can tell the old and the new consultant. The worker reads
-- only the event payload and staff/member rows, so app_worker needs no grant on app.consultant_assignments.
DROP POLICY IF EXISTS outbox_events_insert ON app.outbox_events;
CREATE POLICY outbox_events_insert ON app.outbox_events FOR INSERT TO app_api
  WITH CHECK (
    organization_id = app.ctx_org() AND branch_id = app.ctx_branch()
    AND (
      session_user = 'app_operator'
      OR (aggregate_kind = 'appointment'
          AND state = 'pending' AND attempts = 0
          AND lease_owner IS NULL AND lease_until IS NULL AND processed_at IS NULL AND last_error_code IS NULL
          AND event_kind IN ('appointment.created', 'appointment.moved', 'appointment.cancelled',
                             'appointment.duration_changed')
          AND (app.ctx_role() <> 'member' OR event_kind = 'appointment.created')
          AND (SELECT app.actor_may_write_appointment(aggregate_id)))
      OR (aggregate_kind = 'member' AND event_kind = 'member.trainer_reassigned'
          AND state = 'pending' AND attempts = 0
          AND lease_owner IS NULL AND lease_until IS NULL AND processed_at IS NULL AND last_error_code IS NULL
          AND app.ctx_role() IN ('consultant', 'manager')
          AND (SELECT app.actor_is_staff(true)))
      OR (aggregate_kind = 'member' AND event_kind = 'member.consultant_reassigned'
          AND state = 'pending' AND attempts = 0
          AND lease_owner IS NULL AND lease_until IS NULL AND processed_at IS NULL AND last_error_code IS NULL
          AND app.ctx_role() IN ('receptionist', 'consultant', 'manager')
          AND (SELECT app.actor_is_staff(true)))
      OR (aggregate_kind = 'couple' AND event_kind IN ('couple.linked', 'couple.unlinked')
          AND state = 'pending' AND attempts = 0
          AND lease_owner IS NULL AND lease_until IS NULL AND processed_at IS NULL AND last_error_code IS NULL
          AND app.ctx_role() IN ('consultant', 'manager')
          AND (SELECT app.actor_is_staff(true)))
    ));
