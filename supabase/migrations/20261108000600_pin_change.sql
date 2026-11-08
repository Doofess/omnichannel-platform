-- Changing the Windows PIN with the current PIN (plan P3, Task 2, D391).
--
-- POST /auth/desktop/pin/change is an authenticated route open to any staff session, a PIN session included (no code).
-- It works in two steps, as the PIN sign-in does. desktop_pin_change_attempt reserves a try on the one PIN counter the
-- tile sign-in uses (count + 1, the fifth locks) and hands the stored digest and salt to the API; the API compares the
-- current PIN outside the database. A match calls desktop_pin_change, which replaces the digest if nothing replaced it
-- since the attempt and clears the count and the lock. A lockout is audited by desktop_pin_change_locked_audit, in a
-- transaction of its own, only when the PIN is really locked at the end of the request. No new error code.
--
-- Lock order of every function that locks or writes app_accounts together with desktop_devices, desktop_pins,
-- session_access or auth.sessions (each in its latest definition):
--   advisory 'code:phone:' lock (failed-check counters) -> advisory 'phone:' lock -> request rows (desk_verification_requests, recovery_requests, phone_challenges)
--     -> account row -> registry, member, staff rows -> auth.sessions -> session_access -> desktop_devices
--     -> desktop_pins -> device_push_tokens
--   Functions that take a device row and the account row take the account row first.
--   'phone' below means the 'phone:' lock; no function that takes it calls phone_failed_check_wait, the only taker of
--   'code:phone:' besides the challenge starts (a grep of the callers), so the two keys cannot be taken in reverse.
--
--   sign_in_bind, desk_sign_in_bind, desk approve   phone lock, request rows, account FOR UPDATE, registry/member/staff
--                                                   (no device, PIN or session row)
--   account_recover                                 phone lock, request rows, account FOR UPDATE, registry/member/staff,
--                                                   account UPDATE, desktop_pins DELETE, then account_revoke_sessions
--   account_revoke_sessions                         account UPDATE (epoch), auth.sessions DELETE, session_access,
--                                                   desktop_devices, device_push_tokens
--   desktop_pin_complete                            account FOR SHARE, device FOR UPDATE, PIN, then session_register_for
--   session_register_for                            account FOR SHARE, then the session_access insert (a new row)
--   desktop_pin_set                                 account FOR UPDATE, then the PIN
--   desktop_pin_change (this migration)             account FOR UPDATE, then the PIN (the order of desktop_pin_set)
--   desktop_device_issue, desktop_device_issue_for  account FOR UPDATE, then desktop_devices (retire and insert)
--   desktop_pin_attempt                             the PIN row only (the device is a plain read); it waits on nothing
--                                                   once it holds the PIN row
--   desktop_pin_change_attempt (this migration)     the PIN row only (the session and the grant are plain reads); it waits
--                                                   on nothing once it holds the PIN row
--   desktop_pin_locked_audit                        plain reads, then an audit insert
--   desktop_pin_change_locked_audit (this migration) plain reads, then an audit insert
--   desktop_pin_unlock                              a plain read of the challenge, then the PIN row
--   desktop_quick_complete                          account FOR SHARE, device FOR UPDATE, challenge row
--   desktop_quick_start, desktop_quick_attempt      'code:phone:' lock, then the challenge row; the device is a plain read
--   desktop_device_revoke                           the device row only
--   session_touch                                   the session_access row only; the account is a plain read
-- A function that never takes the account row cannot invert the order, and every function that takes the account row
-- takes it before any device, PIN, session or Auth row. The three functions of this migration are new and follow it.
--
-- Route transactions (every withPublicWrite / withActor / mintAndRegister / runIdempotent callback that calls more
-- than one locking function; the combined order of each, in one transaction). Only the transactions of
-- apps/api/src/routes/{desktop-auth,sign-in,desk-sign-in,desk-verification,phone,recoveries,members,staff-admin}.ts,
-- auth/sign-in-flow.ts and auth/session.ts matter; a route that calls one locking function takes its order above.
--   POST /desktop/quick-sessions, step 1     'code:phone:' lock, challenge row (quick_attempt); device is a plain read
--   POST /desktop/quick-sessions, step 4     account SHARE, device, challenge, session_access insert, PIN
--                                            (quick_complete, session_register_for, pin_unlock)
--   POST /desktop/pin-sessions, attempt      the PIN row only
--   POST /desktop/pin-sessions, complete     account SHARE, device, PIN, session_access insert (pin_complete)
--   POST /desktop/pin-sessions, audit        plain reads, then the audit insert; a transaction of its own
--   POST /desktop/pin/change, attempt (this migration)
--                                            the PIN row only (change_attempt); the prepare step of runIdempotent,
--                                            committed on its own, and the limits before it are each a transaction
--                                            of their own that touch no account, device or PIN row
--   POST /desktop/pin/change, change (this migration)
--                                            account FOR UPDATE, PIN (desktop_pin_change), in the transaction of
--                                            runIdempotent's fn, after the api_operations row lock it takes first
--   POST /desktop/pin/change, audit (this migration)
--                                            plain reads, then the audit insert; the transaction that records the
--                                            rejection (onReject), after the api_operations row update
--   POST /desktop/sign-in-challenges/:id/verify
--                                            'code:phone:' lock, challenge row (beginAttempt, markVerified), then the
--                                            session_access row (mark_session_assured); no account lock
--   POST /desktop/devices                    account FOR UPDATE, devices (desktop_device_issue)
--   PUT /desktop/pin                         account FOR UPDATE, PIN (desktop_pin_set)
--   POST /auth/sign-in/codes/:id/verify, bind
--                                            phone lock, request rows, account row, registry/member/staff (sign_in_bind)
--   POST /auth/sign-in/codes/:id/verify, complete
--                                            phone lock, challenge (sign_in_consume), account SHARE
--                                            (sign_in_complete, session_register_for), session_access insert; a
--                                            Windows sign-in then account FOR UPDATE and devices
--                                            (desktop_device_issue_for). The SHARE becomes UPDATE in one
--                                            transaction: another holder of SHARE on that account is only a PIN
--                                            sign-in or a registration, which wait for nothing this transaction
--                                            holds, and a queued FOR UPDATE (a recovery) waits for this one, not
--                                            the reverse (checked by experiment); the phone lock keeps two
--                                            sign-ins of one number apart
--   POST /auth/desk-sign-in/status (claim), bind
--                                            phone lock, request row, account FOR UPDATE, registry/member/staff
--   POST /auth/desk-sign-in/status (claim), complete
--                                            phone lock, request row, account SHARE (session_register_for),
--                                            session_access insert; a Windows claim then account FOR UPDATE and
--                                            devices (desktop_device_issue_for), the same upgrade as above
--   desk approve (desk-verification.ts)      request row, account FOR UPDATE, registry/member/staff rows
--   POST /phone attach verify                'code:phone:' lock, challenge row (beginAttempt, markVerified), then
--                                            'phone:' lock, request rows, account FOR UPDATE, session_access
--                                            (complete_phone_attach)
--   POST /recoveries, staff and member session revokes
--                                            one wrapper each (account_recover, staff_sessions_revoke,
--                                            member_sessions_revoke): the orders listed above
--   every authenticated request (resolveSession)
--                                            register_session and session_touch lock no account row (the account
--                                            is a plain read; the session_access insert takes only the foreign
--                                            key's KEY SHARE, which a revoke does not conflict with)

-- 1. The attempt reserves the try and writes nothing else -------------------------------------------------------------

-- Reserves one try for the caller's own PIN, as desktop_pin_attempt does for a device, and returns the stored digest and
-- salt for the API to compare. Any live staff session may call it, a PIN session included. The count and the lock are
-- the ones the PIN sign-in uses, so wrong tries here and on the tile share the five. A locked PIN is
-- DESKTOP_CODE_REQUIRED. The session and the grant are judged again with the PIN row locked.
CREATE FUNCTION app.desktop_pin_change_attempt()
RETURNS TABLE (account_id uuid, pin_digest bytea, salt bytea, attempts_left integer)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
#variable_conflict use_column
DECLARE
  v_account uuid := app.ctx_account();
  v_pin     record;
  v_count   integer;
BEGIN
  IF NOT app.actor_session_ok() THEN
    RAISE EXCEPTION 'UNAUTHENTICATED';
  END IF;
  IF NOT app.account_has_staff_grant(v_account) THEN
    RAISE EXCEPTION 'STAFF_GRANT_REQUIRED';
  END IF;

  SELECT p.pin_digest, p.salt, p.failed_count, p.locked_at INTO v_pin
    FROM app.desktop_pins p
   WHERE p.account_id = v_account
     FOR UPDATE;
  -- Judge the session and the grant again now that the lock is held (a revoke may have run meanwhile).
  IF NOT app.actor_session_ok() THEN
    RAISE EXCEPTION 'UNAUTHENTICATED';
  END IF;
  IF NOT app.account_has_staff_grant(v_account) THEN
    RAISE EXCEPTION 'STAFF_GRANT_REQUIRED';
  END IF;
  IF v_pin.pin_digest IS NULL THEN
    RAISE EXCEPTION 'PIN_NOT_SET';
  END IF;
  IF v_pin.locked_at IS NOT NULL OR v_pin.failed_count >= 5 THEN
    RAISE EXCEPTION 'DESKTOP_CODE_REQUIRED';
  END IF;

  UPDATE app.desktop_pins p
     SET failed_count = p.failed_count + 1,
         locked_at = CASE WHEN p.failed_count + 1 >= 5 THEN pg_catalog.now() END
   WHERE p.account_id = v_account
  RETURNING p.failed_count INTO v_count;

  RETURN QUERY SELECT v_account, v_pin.pin_digest, v_pin.salt, 5 - v_count;
END
$$;
REVOKE ALL ON FUNCTION app.desktop_pin_change_attempt() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.desktop_pin_change_attempt() TO app_api;

-- 2. The change ---------------------------------------------------------------------------------------------------------

-- The current PIN matched: replace the caller's PIN, clear the count and the lock (a correct fifth try succeeds, so the
-- lock set by the attempt is ignored), and write one desktop.pin_changed audit row per branch of a live grant, with no
-- digest and no salt. p_seen_digest is the digest the attempt returned: if the PIN was replaced since (another session
-- set or changed it, or a recovery deleted it), nothing changes.
CREATE FUNCTION app.desktop_pin_change(p_seen_digest bytea, p_digest bytea, p_salt bytea) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_account uuid := app.ctx_account();
  v_session uuid := app.ctx_session();
  v_stored  bytea;
BEGIN
  IF NOT app.actor_session_ok() THEN
    RAISE EXCEPTION 'UNAUTHENTICATED';
  END IF;
  IF NOT app.account_has_staff_grant(v_account) THEN
    RAISE EXCEPTION 'STAFF_GRANT_REQUIRED';
  END IF;

  -- Serialise on the account row, then judge the session and the grant again with the lock held; then the PIN row.
  PERFORM 1 FROM app.app_accounts a WHERE a.id = v_account FOR UPDATE;
  IF NOT app.actor_session_ok() THEN
    RAISE EXCEPTION 'UNAUTHENTICATED';
  END IF;
  IF NOT app.account_has_staff_grant(v_account) THEN
    RAISE EXCEPTION 'STAFF_GRANT_REQUIRED';
  END IF;

  SELECT p.pin_digest INTO v_stored FROM app.desktop_pins p WHERE p.account_id = v_account FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'PIN_NOT_SET';
  END IF;
  IF v_stored <> p_seen_digest THEN
    RAISE EXCEPTION 'VERSION_CONFLICT';
  END IF;

  UPDATE app.desktop_pins p
     SET pin_digest = p_digest, salt = p_salt, set_at = pg_catalog.now(), failed_count = 0, locked_at = NULL
   WHERE p.account_id = v_account;

  INSERT INTO app.audit_log
    (organization_id, branch_id, subject_kind, subject_id, action, actor_user_id, actor_role, actor_session_id, after_redacted)
  SELECT b.organization_id, b.branch_id, 'account', v_account, 'desktop.pin_changed', v_account, 'system', v_session,
         pg_catalog.jsonb_build_object('changed', true)
    FROM (SELECT DISTINCT g.organization_id, g.branch_id
            FROM app.staff_members sm
            JOIN app.staff_role_grants g ON g.organization_id = sm.organization_id AND g.staff_id = sm.id
           WHERE sm.account_id = v_account AND g.revoked_at IS NULL) b;
END
$$;
REVOKE ALL ON FUNCTION app.desktop_pin_change(bytea, bytea, bytea) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.desktop_pin_change(bytea, bytea, bytea) TO app_api;

-- 3. The lockout audit ---------------------------------------------------------------------------------------------------

-- Called by the API, in a transaction of its own, when the caller's PIN is locked at the end of a change: after a wrong
-- fifth try. When the PIN is locked it writes one desktop.pin_locked row per branch of a live grant, exactly as
-- desktop_pin_locked_audit does; otherwise, and for a session that is not live, it writes nothing. No digest and no
-- salt in the rows.
CREATE FUNCTION app.desktop_pin_change_locked_audit() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_account uuid := app.ctx_account();
BEGIN
  IF NOT app.actor_session_ok() THEN
    RETURN;
  END IF;
  PERFORM 1 FROM app.desktop_pins p WHERE p.account_id = v_account AND p.locked_at IS NOT NULL;
  IF NOT FOUND THEN
    RETURN;
  END IF;

  INSERT INTO app.audit_log
    (organization_id, branch_id, subject_kind, subject_id, action, actor_user_id, actor_role, after_redacted)
  SELECT b.organization_id, b.branch_id, 'account', v_account, 'desktop.pin_locked', NULL, 'system',
         pg_catalog.jsonb_build_object('locked', true)
    FROM (SELECT DISTINCT g.organization_id, g.branch_id
            FROM app.staff_members sm
            JOIN app.staff_role_grants g ON g.organization_id = sm.organization_id AND g.staff_id = sm.id
           WHERE sm.account_id = v_account AND g.revoked_at IS NULL) b;
END
$$;
REVOKE ALL ON FUNCTION app.desktop_pin_change_locked_audit() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.desktop_pin_change_locked_audit() TO app_api;
