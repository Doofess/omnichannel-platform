-- The worker reads appointments for notification copy, never the free-text cancel reason (Codex T1 review),
-- and it serializes reminder checks with booking mutations through a narrow share-lock function (X4):
-- FOR SHARE needs UPDATE privilege, which app_worker must not hold.

REVOKE SELECT ON app.appointments FROM app_worker;
GRANT SELECT (
  id, organization_id, branch_id, member_id, provider_staff_id, provider_profile_id, appointment_type_id, kind,
  starts_at, ends_at, slot, availability_period_id, availability_window_id, status,
  type_name_he_snapshot, type_name_en_snapshot, color_snapshot, duration_minutes,
  created_by_account_id, created_by_staff_id, created_by_role, cancelled_at, cancel_return_credit,
  created_at, updated_at, version
) ON app.appointments TO app_worker;

-- Worker sessions only: SECURITY DEFINER hides the caller's role, so the guard checks the login role.
CREATE FUNCTION app.worker_lock_appointment(p_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF session_user <> 'app_worker_authenticator' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'FORBIDDEN';
  END IF;
  PERFORM 1 FROM app.appointments WHERE id = p_id FOR SHARE;
END;
$$;

REVOKE ALL ON FUNCTION app.worker_lock_appointment(uuid) FROM PUBLIC;
-- app_api holds EXECUTE on every app function (catalog test); the guard refuses it.
GRANT EXECUTE ON FUNCTION app.worker_lock_appointment(uuid) TO app_worker, app_api;
