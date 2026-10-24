-- Any staff role registers a member's phone (D094), so any staff role with a write grant may append the 'register'
-- admission event for that registration. Every other event kind stays manager-only. The event must name the
-- inserting staff member and acting role, so the audit row cannot be written on someone else's behalf.
DROP POLICY IF EXISTS admission_events_insert ON app.admission_events;
CREATE POLICY admission_events_insert ON app.admission_events FOR INSERT TO app_api
  WITH CHECK (organization_id = app.ctx_org() AND branch_id = app.ctx_branch()
              AND ((SELECT app.actor_has_role('manager', true))
                   OR (event_kind = 'register'
                       AND (SELECT app.actor_is_staff(true))
                       AND actor_staff_id = (SELECT app.actor_staff_id())
                       AND actor_role = app.ctx_role())));
