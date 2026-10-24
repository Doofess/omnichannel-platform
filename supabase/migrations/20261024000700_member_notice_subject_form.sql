-- Member notice subject form (plan 14, Task 6; D124, D149).
--
-- app.member_notice_subject_form(member): the form of address staff text uses for third-person words about a member
-- when the notice is about the member itself (trainee_assigned_to_you, trainee_reassigned_from_you), as
-- app.notice_subject_form (20261019003200) does for a notice about an appointment. The worker push renderer reads the
-- member's account form first and the customer's form second; RLS hides another member's account from app_api, so the
-- same choice is made here by a narrow SECURITY DEFINER function. It answers only for a staff actor who sees that member
-- (staff_sees_member), and NULL otherwise, so a trainer who lost the trainee gets the slash form and learns nothing.

CREATE FUNCTION app.member_notice_subject_form(p_member_id uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT COALESCE(acc.form_of_address, c.form_of_address)
  FROM app.member_records m
  JOIN app.customers c ON c.id = m.customer_id
  LEFT JOIN LATERAL (
    SELECT a.form_of_address
    FROM app.member_auth_bindings b
    JOIN app.app_accounts a ON a.id = b.account_id
    WHERE b.member_id = m.id AND b.revoked_at IS NULL
    ORDER BY b.bound_at DESC LIMIT 1
  ) acc ON true
  WHERE m.id = p_member_id
    AND m.organization_id = app.ctx_org() AND m.branch_id = app.ctx_branch()
    AND app.actor_session_ok()
    AND app.staff_sees_member(m.id)
$$;

REVOKE ALL ON FUNCTION app.member_notice_subject_form(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.member_notice_subject_form(uuid) TO app_api;
