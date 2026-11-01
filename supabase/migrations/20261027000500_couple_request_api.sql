-- Plan 21, Task 7: the couple request API.
-- 1. outbox_events_insert as in 20261027000400, plus one branch: a consultant or manager records a new link request
--    (couple_request.created, aggregate couple_request). Answers write their events inside app.couple_request_answer.
-- 2. app.member_couple_requests(): the acting member's open, unexpired requests they have not answered yet, with the
--    partner's name. A member reads their own request rows but never the partner's customer record (D225), so the name
--    comes from this narrow definer function, like app.member_partner().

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
      OR (aggregate_kind = 'couple_request' AND event_kind = 'couple_request.created'
          AND state = 'pending' AND attempts = 0
          AND lease_owner IS NULL AND lease_until IS NULL AND processed_at IS NULL AND last_error_code IS NULL
          AND app.ctx_role() IN ('consultant', 'manager')
          AND (SELECT app.actor_is_staff(true)))
    ));

CREATE FUNCTION app.member_couple_requests()
RETURNS TABLE (request_id uuid, partner_member_id uuid, partner_name text, expires_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT r.id, p.id, cu.display_name, r.expires_at
    FROM app.couple_link_requests r
    JOIN app.member_records p
      ON p.organization_id = r.organization_id AND p.branch_id = r.branch_id
     AND p.id = CASE WHEN r.member_a = app.actor_member_id() THEN r.member_b ELSE r.member_a END
    JOIN app.customers cu ON cu.organization_id = p.organization_id AND cu.id = p.customer_id
   WHERE app.actor_member_id() IS NOT NULL
     AND app.actor_session_ok()
     AND r.organization_id = app.ctx_org() AND r.branch_id = app.ctx_branch()
     AND app.actor_member_id() IN (r.member_a, r.member_b)
     AND r.state = 'open' AND r.expires_at > pg_catalog.now()
     AND (CASE WHEN r.member_a = app.actor_member_id() THEN r.a_answer ELSE r.b_answer END) IS NULL
   ORDER BY r.requested_at, r.id
$$;
REVOKE ALL ON FUNCTION app.member_couple_requests() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.member_couple_requests() TO app_api;
