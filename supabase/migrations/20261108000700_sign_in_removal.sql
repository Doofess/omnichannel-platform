-- Plan R, Task 2: the three removed sign-in flows leave the database. Phone attach (a signed-in session proves a
-- WhatsApp code and binds the phone), the member's own desk request (open, withdraw, read) and the old Windows code
-- step (a session-bound code, then a device token) are replaced by phone sign-in (P1) and Windows phone sign-in (P3),
-- so nothing reaches these functions, purposes or tables any more. There is no store install base, so there is no
-- compatibility window (spec section 3). Local and staging data are synthetic (ruling 3).
--
-- Kept on purpose: app.admit_account (ruling 2: its pending answer is still reached by a phone listed in one branch
-- that checks admission at another, by a registry row removed after sign-in, and by an unknown branch),
-- app.desk_request_decline, app.desk_requests_open and app.desk_sign_in_* (the staff side of the P1 desk sign-in),
-- app.desktop_device_issue_for, app.desktop_device_find, app.session_register_for, app.code_send_wait and
-- app.phone_failed_check_wait (the P1 and P3 paths).
-- No function, view or policy of the latest definitions calls any function dropped below (checked in pg_proc).

-- 1. desk requests: nobody can finish an open request of the old kinds --------------------------------------
-- An open `attach` request belongs to a member screen that no longer exists. An open `sign_in` request has no
-- reference digest to check a typed reference against (Task 4 adds one), so the person asks again.
UPDATE app.desk_verification_requests SET state = 'withdrawn' WHERE kind IN ('attach', 'sign_in') AND state = 'open';

-- 2. phone challenges: sign_in and desktop_quick only -------------------------------------------------------
DELETE FROM app.phone_challenges WHERE purpose IN ('phone_attach', 'desktop_sign_in');

ALTER TABLE app.phone_challenges DROP CONSTRAINT phone_challenges_purpose_check;
ALTER TABLE app.phone_challenges ADD CONSTRAINT phone_challenges_purpose_check
  CHECK (purpose IN ('desktop_quick', 'sign_in'));

-- Both remaining purposes are session-less, so the row can no longer carry a session: the old pairing
-- ((purpose IN ('desktop_quick', 'sign_in')) = (session_id IS NULL)) reduces to this.
ALTER TABLE app.phone_challenges DROP CONSTRAINT phone_challenges_session_purpose;
ALTER TABLE app.phone_challenges ADD CONSTRAINT phone_challenges_session_purpose CHECK (session_id IS NULL);
DROP INDEX app.phone_challenges_session_idx;

-- No API statement touches the table directly any more (the session-bound insert, check and update went with the
-- phone route); the SECURITY DEFINER sign-in functions reach it as the owner. Closed like app.desktop_devices:
-- RLS stays on, with no policy and no grant for app_api.
DROP POLICY phone_challenges_select ON app.phone_challenges;
DROP POLICY phone_challenges_insert ON app.phone_challenges;
DROP POLICY phone_challenges_update ON app.phone_challenges;
REVOKE ALL ON app.phone_challenges FROM app_api;

-- 3. authentication methods: passkeys only ------------------------------------------------------------------
DELETE FROM app.account_auth_methods WHERE kind <> 'passkey';
ALTER TABLE app.account_auth_methods DROP CONSTRAINT account_auth_methods_kind_check;
ALTER TABLE app.account_auth_methods ADD CONSTRAINT account_auth_methods_kind_check CHECK (kind = 'passkey');

-- 4. auth flow contexts: the table of the removed email, password and provider flows --------------------------
DROP TABLE app.auth_flow_contexts;

-- 5. functions ------------------------------------------------------------------------------------------------
DROP FUNCTION app.complete_phone_attach(uuid);
DROP FUNCTION app.desktop_device_issue(uuid, bytea, interval);
DROP FUNCTION app.desk_request_open(uuid, text);
DROP FUNCTION app.desk_request_withdraw();
DROP FUNCTION app.desk_request_approve(uuid, uuid, uuid);
DROP FUNCTION app.desk_request_mine();
DROP FUNCTION app.phone_code_eligible(text);
DROP FUNCTION app.phone_bound_elsewhere(text);
DROP FUNCTION app.mark_session_assured();
-- The session-bound wrappers of the send and check caps: their only caller was the phone route's challenge helper. The
-- desktop_quick and sign_in functions call app.code_send_wait and app.phone_failed_check_wait directly.
DROP FUNCTION app.code_issue_wait(text, text, integer);
DROP FUNCTION app.code_check_wait(uuid, integer);
DROP FUNCTION app.code_phone_check_wait(text, integer);
