-- D512d (with D506, D467, D507): a manager with staff.admin changes another staff member's email and home address, and the person
-- gets one inbox notice that names neither.
--
--   1. app.set_staff_contact(p_staff, p_email, p_home_city_code, p_home_street, p_home_house_number, p_set_email,
--      p_set_address) RETURNS void: SECURITY DEFINER with an empty search_path, so it writes the five columns as the owner.
--      The column barrier of 20261124000200 and the guard trigger app.guard_person_contact (20261123000300) answer FORBIDDEN
--      to any app_api UPDATE of those columns; a definer function runs as the owner and passes, as app.set_my_contact does.
--      The trigger still checks the address tree (DETAILS_INCOMPLETE) for every role.
--      The checks, in this order, each a bare code:
--        FORBIDDEN             the acting role does not hold staff.admin (app.actor_can: acting role, a writable live grant,
--                              the session, branch sign-out D502, the staff phone and branch access D499);
--        NOT_FOUND             p_staff is not a staff member of the actor's organization, or app.staff_in_actor_branch refuses
--                              them (no live grant in this branch while holding one elsewhere);
--        FORBIDDEN             p_staff is the actor's own staff record (the person changes their own values in Settings;
--                              asked before the rank rule, so an area manager's own record is FORBIDDEN, not a rank refusal);
--        ROLE_GRANT_FORBIDDEN  app.staff_outranks_actor(p_staff);
--        DETAILS_INVALID       p_set_address with a city code that is not in app.localities (never the foreign key's 23503).
--      It writes only the row `organization_id = app.ctx_org() AND id = p_staff` of app.staff_members, and only the columns
--      whose flag is true: the email, or the four address columns, in one UPDATE (home_country is 'IL' exactly when a city is given, as
--      app.set_my_contact sets it; an address of nulls clears it). It never writes app.customers: a person who is also a
--      client keeps the client email they set themselves (D467). The version moves through the staff_members_touch_version
--      trigger. Both flags false is a no-op after the checks. An email that is not an address fails the table's CHECK; the
--      API validates it first.
--      Locks: the function takes no lock of its own before its checks. The API (updateStaffDetails) has already locked the
--      staff row in the staff-administration order and checked the version, so the UPDATE below only re-takes a lock it
--      holds. The reads before them (grants, branch access) are the ones app.staff_admin_contacts makes.
--      Grants: EXECUTE for app_api only.
--
--   2. outbox_events_insert is as in 20261110000150 plus one branch: aggregate kind 'staff', event kind
--      'staff.contact_changed', pending and unleased, written by a staff member whose acting role holds staff.admin. The
--      payload is `{ staff_id }` and nothing else (the API's rule: no email, address or phone in an event).
--
-- The worker needs no new grant: the notice goes to the staff member through resolveRecipient, which reads columns app_worker
-- already holds (id, organization_id, account_id, display_name, form_of_address, name_he, name_en, state) and the grant and
-- branch-access tables that credit_request.decided already reads. The inbox row's category 'account' and target kind 'staff'
-- are free text columns (20261019000700), so nothing changes there.

-- 1. The writer ------------------------------------------------------------------------------------------------------------
CREATE FUNCTION app.set_staff_contact(p_staff uuid, p_email text, p_home_city_code integer, p_home_street text,
                                      p_home_house_number text, p_set_email boolean, p_set_address boolean)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_org uuid := app.ctx_org();
  v_country text := CASE WHEN p_home_city_code IS NULL THEN NULL ELSE 'IL' END;
BEGIN
  IF NOT app.actor_can('staff.admin') THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;
  IF v_org IS NULL
     OR NOT EXISTS (SELECT 1 FROM app.staff_members sm WHERE sm.organization_id = v_org AND sm.id = p_staff)
     OR NOT app.staff_in_actor_branch(p_staff) THEN
    RAISE EXCEPTION 'NOT_FOUND';
  END IF;
  IF p_staff IS NOT DISTINCT FROM app.actor_staff_id() THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;
  IF app.staff_outranks_actor(p_staff) THEN
    RAISE EXCEPTION 'ROLE_GRANT_FORBIDDEN';
  END IF;
  IF COALESCE(p_set_address, false) AND p_home_city_code IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM app.localities l WHERE l.code = p_home_city_code) THEN
    RAISE EXCEPTION 'DETAILS_INVALID';
  END IF;

  IF NOT (COALESCE(p_set_email, false) OR COALESCE(p_set_address, false)) THEN
    RETURN;
  END IF;
  -- One UPDATE, so the version moves once whatever the flags. A column whose flag is false is set to itself.
  UPDATE app.staff_members sm
     SET email = CASE WHEN COALESCE(p_set_email, false) THEN p_email ELSE sm.email END,
         home_country = CASE WHEN COALESCE(p_set_address, false) THEN v_country ELSE sm.home_country END,
         home_city_code = CASE WHEN COALESCE(p_set_address, false) THEN p_home_city_code ELSE sm.home_city_code END,
         home_street = CASE WHEN COALESCE(p_set_address, false) THEN p_home_street ELSE sm.home_street END,
         home_house_number = CASE WHEN COALESCE(p_set_address, false) THEN p_home_house_number ELSE sm.home_house_number END
   WHERE sm.organization_id = v_org AND sm.id = p_staff;
END
$$;

REVOKE ALL ON FUNCTION app.set_staff_contact(uuid, text, integer, text, text, boolean, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.set_staff_contact(uuid, text, integer, text, text, boolean, boolean) TO app_api;

-- 2. The outbox insert policy ---------------------------------------------------------------------------------------------
-- As in 20261110000150_tour_outbox.sql, with one more branch at the end.
DROP POLICY IF EXISTS outbox_events_insert ON app.outbox_events;
CREATE POLICY outbox_events_insert ON app.outbox_events AS PERMISSIVE FOR INSERT TO app_api
  WITH CHECK (((organization_id = app.ctx_org()) AND (branch_id = app.ctx_branch()) AND ((SESSION_USER = 'app_operator'::name) OR ((aggregate_kind = 'appointment'::text) AND (state = 'pending'::text) AND (attempts = 0) AND (lease_owner IS NULL) AND (lease_until IS NULL) AND (processed_at IS NULL) AND (last_error_code IS NULL) AND (event_kind = ANY (ARRAY['appointment.created'::text, 'appointment.moved'::text, 'appointment.cancelled'::text, 'appointment.duration_changed'::text])) AND ((app.ctx_role() <> 'member'::text) OR (event_kind = 'appointment.created'::text)) AND ( SELECT app.actor_may_write_appointment(outbox_events.aggregate_id) AS actor_may_write_appointment)) OR ((aggregate_kind = 'member'::text) AND (event_kind = 'member.trainer_reassigned'::text) AND (state = 'pending'::text) AND (attempts = 0) AND (lease_owner IS NULL) AND (lease_until IS NULL) AND (processed_at IS NULL) AND (last_error_code IS NULL) AND ((app.ctx_role() = 'consultant'::text) OR app.role_in_manager_family(app.ctx_role())) AND ( SELECT app.actor_is_staff(true) AS actor_is_staff)) OR ((aggregate_kind = 'member'::text) AND (event_kind = 'member.consultant_reassigned'::text) AND (state = 'pending'::text) AND (attempts = 0) AND (lease_owner IS NULL) AND (lease_until IS NULL) AND (processed_at IS NULL) AND (last_error_code IS NULL) AND ((app.ctx_role() = ANY (ARRAY['receptionist'::text, 'consultant'::text])) OR app.role_in_manager_family(app.ctx_role())) AND ( SELECT app.actor_is_staff(true) AS actor_is_staff)) OR ((aggregate_kind = 'couple'::text) AND (event_kind = ANY (ARRAY['couple.linked'::text, 'couple.unlinked'::text])) AND (state = 'pending'::text) AND (attempts = 0) AND (lease_owner IS NULL) AND (lease_until IS NULL) AND (processed_at IS NULL) AND (last_error_code IS NULL) AND ((app.ctx_role() = 'consultant'::text) OR app.role_in_manager_family(app.ctx_role())) AND ( SELECT app.actor_is_staff(true) AS actor_is_staff)) OR ((aggregate_kind = 'credit_request'::text) AND (state = 'pending'::text) AND (attempts = 0) AND (lease_owner IS NULL) AND (lease_until IS NULL) AND (processed_at IS NULL) AND (last_error_code IS NULL) AND (((event_kind = 'credit_request.created'::text) AND (( SELECT app.actor_can('credits.request_free_workout') AS actor_can) OR ( SELECT app.actor_can('credits.request_no_charge') AS actor_can))) OR ((event_kind = 'credit_request.decided'::text) AND (( SELECT app.actor_can('requests.decide_free_workout') AS actor_can) OR ( SELECT app.actor_can('requests.decide_no_charge') AS actor_can)))) AND ( SELECT app.actor_is_staff(true) AS actor_is_staff)) OR ((aggregate_kind = 'tour'::text) AND (state = 'pending'::text) AND (attempts = 0) AND (lease_owner IS NULL) AND (lease_until IS NULL) AND (processed_at IS NULL) AND (last_error_code IS NULL) AND (event_kind = ANY (ARRAY['tour.created'::text, 'tour.moved'::text, 'tour.cancelled'::text])) AND (( SELECT app.actor_can('tours.manage') AS actor_can) OR ( SELECT app.actor_can('tours.manage_own') AS actor_can)) AND ( SELECT app.actor_is_staff(true) AS actor_is_staff)) OR ((aggregate_kind = 'staff'::text) AND (event_kind = 'staff.contact_changed'::text) AND (state = 'pending'::text) AND (attempts = 0) AND (lease_owner IS NULL) AND (lease_until IS NULL) AND (processed_at IS NULL) AND (last_error_code IS NULL) AND ( SELECT app.actor_can('staff.admin') AS actor_can) AND ( SELECT app.actor_is_staff(true) AS actor_is_staff)))));
