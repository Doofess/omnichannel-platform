-- Inbox API (plan 4, Task 7).
--
-- 1. app_api marks a notice read and nothing else: UPDATE is limited to read_at. visibility_state, template_args and
--    the recipient columns are written by the worker only.
-- 2. app.notice_subject_form(appointment): the form of address staff text uses for third-person words about the
--    appointment's member (D149). The worker push renderer reads the member's account form first and the customer's
--    form second; RLS hides another member's account from app_api, so the same choice is made here by a narrow
--    SECURITY DEFINER function. It answers only for a staff actor who sees that member (staff_sees_member), and NULL
--    otherwise, so a trainer who lost the trainee gets the slash form and learns nothing.
REVOKE UPDATE ON app.notification_inbox FROM app_api;
GRANT UPDATE (read_at) ON app.notification_inbox TO app_api;

CREATE FUNCTION app.notice_subject_form(p_appointment_id uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT COALESCE(acc.form_of_address, c.form_of_address)
  FROM app.appointments ap
  JOIN app.member_records m ON m.id = ap.member_id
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
    AND app.staff_sees_member(m.id)
$$;

REVOKE ALL ON FUNCTION app.notice_subject_form(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.notice_subject_form(uuid) TO app_api;
