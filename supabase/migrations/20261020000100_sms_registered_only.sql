-- D181: the sign-up phone step sends a code only to a number staff already registered for a member or recorded
-- for staff, so a signed-up account cannot make the platform pay for SMS to an arbitrary number (SMS pumping).
-- The phone step has no branch or organization yet (an account route: the member picks a branch only at
-- admission), so the check spans every organization. It answers one boolean and never an id; the API gives the
-- same response to the caller whatever it is.
-- Mirrors app.admit_account: a phone_registry row whose member record is still 'registered' (a revoked member is
-- not bound by a fresh proof, so a code to that number would buy nothing). Staff mirror app.account_staff_phone:
-- a recorded phone on an active staff member.

CREATE FUNCTION app.phone_sms_eligible(p_phone text) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT app.actor_session_ok() THEN
    RAISE EXCEPTION 'UNAUTHENTICATED';
  END IF;
  RETURN EXISTS (
           SELECT 1
             FROM app.phone_registry r
             JOIN app.member_records m
               ON m.organization_id = r.organization_id AND m.branch_id = r.branch_id AND m.id = r.member_id
            WHERE r.phone_e164 = p_phone AND m.admission_state = 'registered')
      OR EXISTS (
           SELECT 1 FROM app.staff_members sm
            WHERE sm.phone_e164 = p_phone AND sm.state = 'active');
END
$$;

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA app FROM PUBLIC;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA app TO app_api;
