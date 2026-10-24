-- Couples workouts, notices (plan 15, Task 7; D149, D225).
--
-- app.notice_subject_form(appointment) answers "which form of address do the gendered words about the person in this
-- notice follow?" for the inbox renderer (20261019003200). A couples session has two people, so:
--   * staff: the partner who booked the session when a member booked it (the member whose account created it, the
--     trainee_self_booked notice names that partner); otherwise the appointment's member as before. Still only for a staff
--     actor who sees that member (staff_sees_member), NULL otherwise.
--   * a member who is one of the two: the other partner's form (the couples_booked_by_partner notice speaks of the partner
--     who booked). Nothing for a member who is not on the session, and nothing for any other kind of appointment, so no
--     member learns a form of address outside a session they share (D225, the same rule as the partner's name).
-- Same signature, so the existing grant stays.

CREATE OR REPLACE FUNCTION app.notice_subject_form(p_appointment_id uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT COALESCE(acc.form_of_address, c.form_of_address)
  FROM app.appointments ap
  JOIN app.member_records m ON m.id = (
    CASE
      WHEN app.ctx_role() = 'member' THEN
        CASE WHEN ap.kind = 'couples_session' AND app.actor_member_id() IN (ap.member_id, ap.partner_member_id)
             THEN CASE WHEN ap.member_id = app.actor_member_id() THEN ap.partner_member_id ELSE ap.member_id END
        END
      WHEN ap.kind = 'couples_session' AND ap.created_by_role = 'member' THEN
        COALESCE((SELECT b.member_id FROM app.member_auth_bindings b
                   WHERE b.account_id = ap.created_by_account_id AND b.member_id IN (ap.member_id, ap.partner_member_id)
                   ORDER BY b.bound_at DESC LIMIT 1), ap.member_id)
      ELSE ap.member_id
    END)
  JOIN app.customers c ON c.id = m.customer_id
  LEFT JOIN LATERAL (
    SELECT a.form_of_address
    FROM app.member_auth_bindings b
    JOIN app.app_accounts a ON a.id = b.account_id
    WHERE b.member_id = m.id AND b.revoked_at IS NULL
    ORDER BY b.bound_at DESC LIMIT 1
  ) acc ON true
  WHERE ap.id = p_appointment_id
    AND ap.organization_id = app.ctx_org() AND ap.branch_id = app.ctx_branch()
    AND app.actor_session_ok()
    AND (app.ctx_role() = 'member' OR app.staff_sees_member(m.id))
$$;

REVOKE ALL ON FUNCTION app.notice_subject_form(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.notice_subject_form(uuid) TO app_api;

-- The worker tells both partners of a couples session (reminders, moves, cancellations, low-workout notices) and finds the
-- trainer of either; it reads the second member's id like the first (the column grant list of 20261019003000 stops at the
-- columns that existed then).
GRANT SELECT (partner_member_id, couple_id) ON app.appointments TO app_worker;
