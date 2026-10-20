-- Plan 3, Task 8 (D104): the trainer's WhatsApp number for a member's own trainer session.
-- Members cannot read provider_profiles under RLS, and the number is only for members whose trainer opted in
-- (provider_profiles.whatsapp_opt_in with a number). The function answers for the calling member's own confirmed
-- trainer session only; every other case returns NULL, which the API turns into the branch number.
CREATE FUNCTION app.member_appointment_trainer_whatsapp(p_appointment_id uuid)
RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT pp.whatsapp_phone_e164
  FROM app.appointments a
  JOIN app.provider_profiles pp ON pp.id = a.provider_profile_id
  JOIN app.staff_members sm ON sm.id = a.provider_staff_id
  WHERE app.ctx_role() = 'member' AND app.actor_session_ok()
    AND a.id = p_appointment_id
    AND a.organization_id = app.ctx_org() AND a.branch_id = app.ctx_branch()
    AND a.member_id = app.actor_member_id()
    AND a.kind = 'trainer_session' AND a.status = 'confirmed'
    AND pp.provider_kind = 'trainer' AND pp.enabled AND pp.whatsapp_opt_in
    AND pp.whatsapp_phone_e164 IS NOT NULL
    AND sm.state = 'active'
$$;

REVOKE ALL ON FUNCTION app.member_appointment_trainer_whatsapp(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.member_appointment_trainer_whatsapp(uuid) TO app_api;
