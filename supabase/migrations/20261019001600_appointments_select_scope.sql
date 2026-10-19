-- appointments_select scoped by the acting role (security fix for 20261019001400, which let ANY staff role,
-- trainers included, read every appointment row of the branch).
-- DATA_MODEL_AND_API.md section 3.1 (actor table), read as:
--   trainer       rows where the actor is the provider (own sessions, including retained and cancelled history
--                 after reassignment, D133) and every row of a CURRENT trainee (any provider, any kind);
--                 not other trainers' rows for non-trainees, not consultant meetings of non-trainees
--   consultant    consultant_meeting rows of the own consultant calendar (provider = the actor)
--   receptionist  consultant_meeting rows of the branch (the consultant calendar); no trainer sessions
--   manager       every row of the branch
--   member        own rows (unchanged)
-- Each staff branch tests app.actor_has_role(<role>), which requires the acting role to equal that role and
-- re-checks the live session, step-up assurance and an unrevoked read grant, so a staff member holding several
-- grants sees exactly what the acting role allows and a claimed role without a grant sees nothing.
-- Only SELECT changes: appointments_insert/update (20261019001500) keep the capability checks they have, and
-- UPDATE/DELETE on a row still needs it to pass this SELECT policy.
-- Not covered here: appointment_events_select still lets every staff role read the branch's events.

DROP POLICY IF EXISTS appointments_select ON app.appointments;
CREATE POLICY appointments_select ON app.appointments FOR SELECT TO app_api
  USING (
    organization_id = app.ctx_org() AND branch_id = app.ctx_branch()
    AND (
      (SELECT app.actor_has_role('manager'))
      OR ((SELECT app.actor_has_role('trainer'))
          AND (provider_staff_id = (SELECT app.actor_staff_id())
               OR (SELECT app.actor_trains_member(member_id))))
      OR ((SELECT app.actor_has_role('consultant'))
          AND kind = 'consultant_meeting'
          AND provider_staff_id = (SELECT app.actor_staff_id()))
      OR ((SELECT app.actor_has_role('receptionist'))
          AND kind = 'consultant_meeting')
      OR member_id = (SELECT app.actor_member_id())
    ));
