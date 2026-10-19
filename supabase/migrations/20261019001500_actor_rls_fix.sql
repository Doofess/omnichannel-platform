-- Actor RLS fix: visibility must not derive from rows the actor can write (follow-up to 20261019001400).
-- appointments_insert/update let any write-granted staff actor, including a trainer, write an appointment for any
-- member with themselves as provider, and the appointment branch of staff_sees_member (D133 retained sessions)
-- then granted that trainer the member. A visible ex-trainee could be re-booked indefinitely, renewing the access.
-- Fix: a trainer's appointment writes (insert, and both sides of update) need a CURRENT trainee of the actor;
-- every other staff role keeps the matrix rights of DATA_MODEL_AND_API.md section 3.1 unchanged. A retained
-- session therefore stays readable (D133) but is neither editable nor renewable.
-- Ruling on cancelled rows: they keep conferring retained read access, because D133 gives the old trainer "own
-- history after reassignment" and a cancellation is retained history (4.2), not deletion.

-- Whether the acting staff member is the member's current trainer (assignment row live now).
CREATE FUNCTION app.actor_trains_member(p_member uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE(
    app.actor_is_staff()
    AND EXISTS (
      SELECT 1 FROM app.trainer_assignments ta
      WHERE ta.organization_id = app.ctx_org()
        AND ta.branch_id = app.ctx_branch()
        AND ta.member_id = p_member
        AND ta.trainer_staff_id = app.actor_staff_id()
        AND ta.valid_from <= pg_catalog.now()
        AND (ta.valid_until IS NULL OR ta.valid_until > pg_catalog.now())
    ),
    false)
$$;
REVOKE ALL ON FUNCTION app.actor_trains_member(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.actor_trains_member(uuid) TO app_api;

-- staff_sees_member: same behaviour, the assignment branch now shares the helper above.
CREATE OR REPLACE FUNCTION app.staff_sees_member(p_member uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE(
    app.actor_is_staff()
    AND (
      app.ctx_role() <> 'trainer'
      OR app.actor_trains_member(p_member)
      OR EXISTS (
        SELECT 1 FROM app.appointments ap
        WHERE ap.organization_id = app.ctx_org()
          AND ap.branch_id = app.ctx_branch()
          AND ap.member_id = p_member
          AND ap.provider_staff_id = app.actor_staff_id()
      )
    ),
    false)
$$;

DROP POLICY IF EXISTS appointments_insert ON app.appointments;
DROP POLICY IF EXISTS appointments_update ON app.appointments;
CREATE POLICY appointments_insert ON app.appointments FOR INSERT TO app_api
  WITH CHECK (
    organization_id = app.ctx_org() AND branch_id = app.ctx_branch()
    AND (SELECT app.actor_is_staff(true))
    AND (app.ctx_role() <> 'trainer' OR (SELECT app.actor_trains_member(member_id))));
CREATE POLICY appointments_update ON app.appointments FOR UPDATE TO app_api
  USING (
    organization_id = app.ctx_org() AND branch_id = app.ctx_branch()
    AND (SELECT app.actor_is_staff(true))
    AND (app.ctx_role() <> 'trainer' OR (SELECT app.actor_trains_member(member_id))))
  WITH CHECK (
    organization_id = app.ctx_org() AND branch_id = app.ctx_branch()
    AND (SELECT app.actor_is_staff(true))
    AND (app.ctx_role() <> 'trainer' OR (SELECT app.actor_trains_member(member_id))));
