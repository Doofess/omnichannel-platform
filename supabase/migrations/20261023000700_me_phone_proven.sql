-- D201: a desk approval verifies the account's phone and binds the member without touching the member's existing
-- sessions, whose phone proof revision predates it. app.admit_account already admits such a session through the live
-- binding; /me must agree, or the member who was just approved would be asked for a code again.
-- A session proves the phone when its proof revision is the account's current one, or when the account holds a live
-- binding made at that revision for that same phone (the desk approval writes exactly that).

CREATE FUNCTION app.account_phone_proven() RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_account uuid := app.ctx_account();
  v_session uuid := app.ctx_session();
  v_proven  boolean;
BEGIN
  IF v_account IS NULL OR v_session IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED';
  END IF;
  SELECT a.phone_verified_at IS NOT NULL
         AND (s.phone_proof_revision = a.phone_proof_revision
              OR EXISTS (SELECT 1 FROM app.member_auth_bindings b
                          WHERE b.account_id = a.id AND b.revoked_at IS NULL
                            AND b.phone_proof_revision = a.phone_proof_revision
                            AND b.verified_phone_e164 = a.verified_phone_e164))
    INTO v_proven
    FROM app.app_accounts a
    JOIN app.session_access s ON s.account_id = a.id AND s.id = v_session
   WHERE a.id = v_account;
  RETURN COALESCE(v_proven, false);
END
$$;

REVOKE ALL ON FUNCTION app.account_phone_proven() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.account_phone_proven() TO app_api;
