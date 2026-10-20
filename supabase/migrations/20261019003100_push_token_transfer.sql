-- A push token is held by one account at a time. When the same device (installation) signs in as another account
-- without the previous account having revoked its token, the new registration takes the token over (X6).
-- RLS hides the other account's row from app_api, so the takeover is a narrow SECURITY DEFINER function. It
-- revokes only an active row with this fingerprint AND this installation id that belongs to ANOTHER account; a
-- row of another installation is left alone and the caller's insert then fails the unique index
-- (DEVICE_BINDING_CONFLICT).
--
-- Inside a SECURITY DEFINER function current_user is the owner, so the guard is the caller's own context: only a
-- live actor session (an account context and a valid, current session) passes. EXECUTE goes to app_api alone; the
-- worker has none (42501).
CREATE FUNCTION app.transfer_push_token(p_fingerprint bytea, p_installation_id uuid) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  n integer;
BEGIN
  IF app.ctx_account() IS NULL OR NOT app.actor_session_ok() THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'FORBIDDEN';
  END IF;
  UPDATE app.device_push_tokens
  SET state = 'revoked', revoked_at = pg_catalog.now()
  WHERE token_fingerprint = p_fingerprint
    AND installation_id = p_installation_id
    AND state = 'active'
    AND account_id <> app.ctx_account();
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END;
$$;

REVOKE ALL ON FUNCTION app.transfer_push_token(bytea, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.transfer_push_token(bytea, uuid) TO app_api;
