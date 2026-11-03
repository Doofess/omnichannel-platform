-- Plan 33, Task 6 (D318, D321): the couple link request flow is closed and its rows stay as history.
-- 1. app.close_open_couple_requests(): owner only. Every request still open is closed: unexpired ones as withdrawn (by their
--    own requester, since the CHECK needs a staff id and a migration has no actor), past-due ones as expired (ruling 8 of
--    plan 21). The migration runs it once. Declined, linked, withdrawn and expired rows are untouched.
-- 2. app.couple_link_requests is history for the owner and the operator: app_api loses SELECT, INSERT and UPDATE, app_worker
--    loses SELECT, and the five policies go. The immutable, no-delete and touch triggers stay. (The worker's couple.linked
--    notice for events from before the cutover reads requested_by_staff_id from the event payload, not from this table.)
-- 3. app.couple_request_answer and app.member_couple_requests are dropped.
-- 4. outbox_events_insert as in 20261102000600 without the couple_request branch: nobody writes couple_request.* events.
-- 5. couples_insert as in 20261101000210 plus: the row names the acting staff member and is born live.

-- 1. The cutover -------------------------------------------------------------------------------------------------------

CREATE FUNCTION app.close_open_couple_requests() RETURNS integer
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_closed integer;
BEGIN
  UPDATE app.couple_link_requests r
     SET state = CASE WHEN r.expires_at <= pg_catalog.now() THEN 'expired' ELSE 'withdrawn' END,
         closed_at = pg_catalog.now(),
         withdrawn_by_staff_id = CASE WHEN r.expires_at <= pg_catalog.now() THEN NULL ELSE r.requested_by_staff_id END
   WHERE r.state = 'open';
  GET DIAGNOSTICS v_closed = ROW_COUNT;
  RETURN v_closed;
END
$$;
REVOKE ALL ON FUNCTION app.close_open_couple_requests() FROM PUBLIC;

SELECT app.close_open_couple_requests();

-- 2. History only ------------------------------------------------------------------------------------------------------

DROP POLICY couple_link_requests_select ON app.couple_link_requests;
DROP POLICY couple_link_requests_insert ON app.couple_link_requests;
DROP POLICY couple_link_requests_update ON app.couple_link_requests;
DROP POLICY couple_link_requests_worker_select ON app.couple_link_requests;
REVOKE SELECT, INSERT, UPDATE ON app.couple_link_requests FROM app_api;
REVOKE SELECT ON app.couple_link_requests FROM app_worker;

-- 3. The answer functions ----------------------------------------------------------------------------------------------

DROP FUNCTION app.couple_request_answer(uuid, uuid, text, text, uuid);
DROP FUNCTION app.member_couple_requests();

-- 4. Outbox ------------------------------------------------------------------------------------------------------------

DROP POLICY IF EXISTS outbox_events_insert ON app.outbox_events;
CREATE POLICY outbox_events_insert ON app.outbox_events AS PERMISSIVE FOR INSERT TO app_api
  WITH CHECK (((organization_id = app.ctx_org()) AND (branch_id = app.ctx_branch()) AND ((SESSION_USER = 'app_operator'::name) OR ((aggregate_kind = 'appointment'::text) AND (state = 'pending'::text) AND (attempts = 0) AND (lease_owner IS NULL) AND (lease_until IS NULL) AND (processed_at IS NULL) AND (last_error_code IS NULL) AND (event_kind = ANY (ARRAY['appointment.created'::text, 'appointment.moved'::text, 'appointment.cancelled'::text, 'appointment.duration_changed'::text])) AND ((app.ctx_role() <> 'member'::text) OR (event_kind = 'appointment.created'::text)) AND ( SELECT app.actor_may_write_appointment(outbox_events.aggregate_id) AS actor_may_write_appointment)) OR ((aggregate_kind = 'member'::text) AND (event_kind = 'member.trainer_reassigned'::text) AND (state = 'pending'::text) AND (attempts = 0) AND (lease_owner IS NULL) AND (lease_until IS NULL) AND (processed_at IS NULL) AND (last_error_code IS NULL) AND ((app.ctx_role() = 'consultant'::text) OR app.role_in_manager_family(app.ctx_role())) AND ( SELECT app.actor_is_staff(true) AS actor_is_staff)) OR ((aggregate_kind = 'member'::text) AND (event_kind = 'member.consultant_reassigned'::text) AND (state = 'pending'::text) AND (attempts = 0) AND (lease_owner IS NULL) AND (lease_until IS NULL) AND (processed_at IS NULL) AND (last_error_code IS NULL) AND ((app.ctx_role() = ANY (ARRAY['receptionist'::text, 'consultant'::text])) OR app.role_in_manager_family(app.ctx_role())) AND ( SELECT app.actor_is_staff(true) AS actor_is_staff)) OR ((aggregate_kind = 'couple'::text) AND (event_kind = ANY (ARRAY['couple.linked'::text, 'couple.unlinked'::text])) AND (state = 'pending'::text) AND (attempts = 0) AND (lease_owner IS NULL) AND (lease_until IS NULL) AND (processed_at IS NULL) AND (last_error_code IS NULL) AND ((app.ctx_role() = 'consultant'::text) OR app.role_in_manager_family(app.ctx_role())) AND ( SELECT app.actor_is_staff(true) AS actor_is_staff)) OR ((aggregate_kind = 'credit_request'::text) AND (state = 'pending'::text) AND (attempts = 0) AND (lease_owner IS NULL) AND (lease_until IS NULL) AND (processed_at IS NULL) AND (last_error_code IS NULL) AND (((event_kind = 'credit_request.created'::text) AND (( SELECT app.actor_can('credits.request_free_workout') AS actor_can) OR ( SELECT app.actor_can('credits.request_no_charge') AS actor_can))) OR ((event_kind = 'credit_request.decided'::text) AND (( SELECT app.actor_can('requests.decide_free_workout') AS actor_can) OR ( SELECT app.actor_can('requests.decide_no_charge') AS actor_can)))) AND ( SELECT app.actor_is_staff(true) AS actor_is_staff)))));

-- 5. couples_insert ----------------------------------------------------------------------------------------------------

DROP POLICY IF EXISTS couples_insert ON app.couples;
CREATE POLICY couples_insert ON app.couples AS PERMISSIVE FOR INSERT TO app_api
  WITH CHECK (((organization_id = app.ctx_org()) AND (branch_id = app.ctx_branch()) AND ( SELECT app.actor_can('members.couples') AS actor_can) AND (linked_by_staff_id = ( SELECT app.actor_staff_id() AS actor_staff_id)) AND (unlinked_at IS NULL) AND (unlinked_by_staff_id IS NULL)));
