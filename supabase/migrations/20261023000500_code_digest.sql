-- Phone codes are generated and checked by the API (D200). The challenge row keeps only an HMAC-SHA256 digest of the
-- code (keyed with the API's VERIFY_CODE_KEY, bound to the challenge id), never the code. Nullable: rows from the
-- Twilio Verify era have none and can no longer be verified. Set at insert, immutable afterwards.

ALTER TABLE app.sms_challenges ADD COLUMN code_digest bytea;

CREATE OR REPLACE FUNCTION app.sms_challenges_guard() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF current_user <> 'app_api' THEN
    RETURN NEW;
  END IF;
  IF OLD.state <> 'open'
     OR NEW.state NOT IN ('open', 'verified', 'failed')
     OR NEW.attempts < OLD.attempts
     OR NEW.expires_at > OLD.expires_at
     OR (OLD.provider_factor_id IS NOT NULL AND NEW.provider_factor_id IS DISTINCT FROM OLD.provider_factor_id)
     OR (OLD.provider_challenge_id IS NOT NULL AND NEW.provider_challenge_id IS DISTINCT FROM OLD.provider_challenge_id)
     OR NEW.code_digest IS DISTINCT FROM OLD.code_digest
     OR NEW.id <> OLD.id
     OR NEW.account_id <> OLD.account_id
     OR NEW.session_id <> OLD.session_id
     OR NEW.purpose <> OLD.purpose
     OR NEW.branch_id IS DISTINCT FROM OLD.branch_id
     OR NEW.phone_e164 <> OLD.phone_e164
     OR NEW.max_attempts <> OLD.max_attempts
     OR NEW.resend_after <> OLD.resend_after
     OR NEW.created_at <> OLD.created_at THEN
    RAISE EXCEPTION 'SMS_CHALLENGE_IMMUTABLE';
  END IF;
  RETURN NEW;
END
$$;
