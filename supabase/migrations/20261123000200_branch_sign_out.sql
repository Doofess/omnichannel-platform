-- S03 part 1: a manager's sign-out ends a person's login to one branch when the person also has another usable branch.
--
--   1. app.account_branch_signouts: one marker row per (account, branch), written by the two revokes. The way back into
--      that branch is a session whose last WhatsApp code (or reception approval for that branch) is newer than the marker.
--   2. session_access and desktop_devices carry code_proved_at (the clock time of the last code or desk proof) and
--      desk_branch_id (the branch a reception approval proved, NULL for a WhatsApp code). No backfill: NULL means "no
--      proof newer than any marker", the safe side. A PIN session copies its device's two values.
--   3. app.session_branch_signed_out / app.actor_branch_signed_out: the check. actor_has_role and actor_member_id, which
--      every branch request passes, add AND NOT app.actor_branch_signed_out(). actor_session_ok is not changed (the
--      account routes use it, and a signed-out person still reads /me).
--   4. app.staff_sessions_revoke and app.member_sessions_revoke write the marker (and keep sessions, devices and push
--      tokens) when app.account_has_other_branch; otherwise they call app.account_revoke_sessions as before.
--   5. app.me_branches: each entry gains branch_name_he, branch_name_en and signed_out.
--
-- Times that are compared (signed_out_at, code_proved_at) are pg_catalog.clock_timestamp(), read after the account row is
-- held, on both sides: a code sign-in that took the account row before the revoke is signed out of the branch, one that
-- took it after gets in. (now() is the transaction start, which a waiting sign-in would carry from before the revoke.)
--
-- Lock order. The order written in 20261108000100_pin_lock_order.sql (and .claude/rules/migrations.md), with one line
-- added between the account row and the registry, member and staff rows:
--   1. advisory 'code:phone:' lock, then advisory 'phone:' lock
--   2. request rows (desk_verification_requests, recovery_requests, phone_challenges)
--   3. the account row
--   3a. `account_branch_signouts`, right after the account row
--   4. registry, member, staff rows
--   5. auth.sessions -> session_access -> desktop_devices -> desktop_pins -> device_push_tokens
-- staff_sessions_revoke and member_sessions_revoke take the account row FOR UPDATE and then, in the branch case, the
-- marker row (a single upsert; nothing else is locked), or, in the account case, account_revoke_sessions as before.
-- session_register_for, desktop_pin_complete and desktop_quick_complete take the account row FOR SHARE first, as they did.
-- desktop_device_issue_for holds the account row FOR UPDATE and reads one session_access row without locking it. The
-- checks (session_branch_signed_out and its callers) take no row lock at all.

-- 1. The marker table ----------------------------------------------------------------------------------------------------

CREATE TABLE app.account_branch_signouts (
  id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id             uuid NOT NULL REFERENCES app.app_accounts (id),
  organization_id        uuid NOT NULL,
  branch_id              uuid NOT NULL,
  signed_out_at          timestamptz NOT NULL,
  signed_out_by_staff_id uuid,
  CONSTRAINT account_branch_signouts_account_branch_key UNIQUE (account_id, branch_id),
  CONSTRAINT account_branch_signouts_branch_fk FOREIGN KEY (organization_id, branch_id)
    REFERENCES app.branches (organization_id, id)
);
CREATE INDEX account_branch_signouts_branch_idx ON app.account_branch_signouts (organization_id, branch_id);

ALTER TABLE app.account_branch_signouts ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.account_branch_signouts FORCE ROW LEVEL SECURITY;
-- No policy and no table grant: only the SECURITY DEFINER functions below reach the table.
REVOKE ALL ON app.account_branch_signouts FROM PUBLIC;
REVOKE ALL ON app.account_branch_signouts FROM app_api;
REVOKE ALL ON app.account_branch_signouts FROM app_worker;

-- 2. Proof times ---------------------------------------------------------------------------------------------------------

ALTER TABLE app.session_access
  ADD COLUMN code_proved_at timestamptz,
  ADD COLUMN desk_branch_id uuid;
ALTER TABLE app.desktop_devices
  ADD COLUMN code_proved_at timestamptz,
  ADD COLUMN desk_branch_id uuid;

-- 3. The check -----------------------------------------------------------------------------------------------------------

-- True when a marker exists for the session's account and p_branch and the session's proof is not newer than it: no
-- proof time, a proof time at or before the marker, or a reception approval for another branch. DEFINER because the
-- marker table has no policy; no grant, because only DEFINER functions call it.
CREATE FUNCTION app.session_branch_signed_out(p_session uuid, p_branch uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
      FROM app.session_access s
      JOIN app.account_branch_signouts m ON m.account_id = s.account_id AND m.branch_id = p_branch
     WHERE s.id = p_session
       AND (s.code_proved_at IS NULL
            OR s.code_proved_at <= m.signed_out_at
            OR (s.desk_branch_id IS NOT NULL AND s.desk_branch_id <> p_branch)))
$$;
REVOKE ALL ON FUNCTION app.session_branch_signed_out(uuid, uuid) FROM PUBLIC;

-- The same for the request's own session and branch.
CREATE FUNCTION app.actor_branch_signed_out() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT app.session_branch_signed_out(app.ctx_session(), app.ctx_branch())
$$;
REVOKE ALL ON FUNCTION app.actor_branch_signed_out() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.actor_branch_signed_out() TO app_api;

-- For the push worker: false only when a marker exists for the pair and no valid, unexpired session of the account (in
-- its current security epoch) is signed in to the branch. An expired session stays 'valid' until the sweep, so the expiry
-- is checked here as actor_session_ok() and me_branches() check it.
CREATE FUNCTION app.account_branch_signed_in(p_account uuid, p_branch uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT NOT EXISTS (SELECT 1 FROM app.account_branch_signouts m WHERE m.account_id = p_account AND m.branch_id = p_branch)
      OR EXISTS (
           SELECT 1
             FROM app.session_access s
             JOIN app.app_accounts a ON a.id = s.account_id
            WHERE s.account_id = p_account
              AND s.state = 'valid'
              AND s.expires_at > pg_catalog.now()
              AND s.security_epoch = a.security_epoch
              AND NOT app.session_branch_signed_out(s.id, p_branch))
$$;
REVOKE ALL ON FUNCTION app.account_branch_signed_in(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.account_branch_signed_in(uuid, uuid) TO app_worker;

-- True when the account has another branch it can still use: in a branch other than p_branch, a staff row with a live
-- can_read grant whose access is on, or a live member binding to a card that is not hidden, and that branch is not itself
-- signed out for the whole account (app.account_branch_signed_in). So a sign-out at the person's last usable branch, the
-- other one being still closed since its own sign-out, is the account-wide revoke. (A staff row counts only while it is
-- active, as actor_staff_id reads it, and only while its phone is the account's verified phone, as actor_staff_phone_ok
-- reads it: a branch that answers STAFF_PHONE_MISMATCH or PHONE_NOT_VERIFIED is not one the person can use.) No grant:
-- only the two revokes call it, with the account row held.
CREATE FUNCTION app.account_has_other_branch(p_account uuid, p_branch uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
           SELECT 1
             FROM app.staff_members sm
             JOIN app.app_accounts a ON a.id = sm.account_id
             JOIN app.staff_role_grants g ON g.organization_id = sm.organization_id AND g.staff_id = sm.id
            WHERE sm.account_id = p_account
              AND sm.state = 'active'
              AND sm.phone_e164 IS NOT NULL
              AND a.verified_phone_e164 IS NOT NULL
              AND sm.phone_e164 = a.verified_phone_e164
              AND g.branch_id <> p_branch
              AND g.revoked_at IS NULL
              AND g.can_read
              AND app.staff_access_on(sm.id, g.branch_id)
              AND app.account_branch_signed_in(p_account, g.branch_id))
      OR EXISTS (
           SELECT 1
             FROM app.member_auth_bindings b
             JOIN app.member_records m
               ON m.organization_id = b.organization_id AND m.branch_id = b.branch_id AND m.id = b.member_id
            WHERE b.account_id = p_account
              AND b.branch_id <> p_branch
              AND b.revoked_at IS NULL
              AND m.hidden_at IS NULL
              AND app.account_branch_signed_in(p_account, b.branch_id))
$$;
REVOKE ALL ON FUNCTION app.account_has_other_branch(uuid, uuid) FROM PUBLIC;

-- actor_has_role as in 20261122000100, plus: the session is not signed out of the context branch.
CREATE OR REPLACE FUNCTION app.actor_has_role(p_role text, p_write boolean DEFAULT false) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE(
    (app.ctx_role() = p_role
       OR (p_role = 'manager'
           AND app.ctx_role() IN ('vice_manager', 'fitness_manager', 'area_manager', 'chain_admin')))
    AND app.actor_session_ok()
    AND NOT app.actor_branch_signed_out()
    AND app.actor_staff_phone_ok()
    AND EXISTS (
      SELECT 1 FROM app.staff_role_grants g
      WHERE g.organization_id = app.ctx_org()
        AND g.branch_id = app.ctx_branch()
        AND g.staff_id = app.actor_staff_id()
        AND g.role = app.ctx_role()
        AND g.revoked_at IS NULL
        AND g.can_read
        AND (NOT p_write OR g.can_write)
        AND app.staff_access_on(g.staff_id, g.branch_id)
    ),
    false)
$$;

-- actor_member_id as in 20261122000400, plus: the session is not signed out of the context branch.
CREATE OR REPLACE FUNCTION app.actor_member_id() RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT b.member_id
  FROM app.member_auth_bindings b
  JOIN app.member_records m
    ON m.organization_id = b.organization_id AND m.branch_id = b.branch_id AND m.id = b.member_id
  WHERE app.ctx_role() = 'member'
    AND app.actor_session_ok()
    AND NOT app.actor_branch_signed_out()
    AND b.organization_id = app.ctx_org()
    AND b.branch_id = app.ctx_branch()
    AND b.account_id = app.ctx_account()
    AND b.revoked_at IS NULL
    AND m.hidden_at IS NULL
$$;

-- 4. Stamping the proof --------------------------------------------------------------------------------------------------

-- As in 20261107000200, plus: a code, desktop_code or desk proof stamps code_proved_at with the clock, read after the
-- account row is held FOR SHARE (a revoke that holds the row FOR UPDATE is either finished, and older, or queued behind
-- this registration, and newer). A pin session is stamped by desktop_pin_complete from its device. desk_branch_id stays
-- NULL here; desk_sign_in_complete sets it, and replaces a desk proof's time with the approval's.
CREATE OR REPLACE FUNCTION app.session_register_for(p_account uuid, p_session uuid, p_proof text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_created timestamptz;
  v_epoch   bigint;
  v_rev     bigint;
BEGIN
  v_created := app.auth_session_created_at(p_session, p_account);
  IF v_created IS NULL OR NOT app.auth_session_is_live(p_session, p_account) THEN
    RAISE EXCEPTION 'SESSION_REVOKED';
  END IF;

  -- Shared lock: a concurrent epoch bump or disable waits for this registration, or is seen by it.
  SELECT a.security_epoch, a.phone_proof_revision INTO v_epoch, v_rev
    FROM app.app_accounts a
   WHERE a.id = p_account AND a.access_state = 'enabled' AND v_created >= a.security_epoch_changed_at
     FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'SESSION_REVOKED';
  END IF;

  INSERT INTO app.session_access
    (id, account_id, security_epoch, signed_in_at, phone_proof_revision, expires_at, proof, assured_at, code_proved_at)
  VALUES (p_session, p_account, v_epoch, v_created, v_rev, pg_catalog.now() + interval '90 days', p_proof,
          CASE WHEN p_proof IN ('code', 'desk', 'desktop_code') THEN pg_catalog.now() END,
          CASE WHEN p_proof IN ('code', 'desk', 'desktop_code') THEN pg_catalog.clock_timestamp() END)
  ON CONFLICT (id) DO NOTHING;
END
$$;

-- As in 20261107000400, plus: the session just registered records the branch the reception approval was for, so the
-- approval reopens only that branch, and takes the approval's time (decided_at) as its proof time instead of the time of
-- this claim: an approval stays claimable for 30 minutes, and one given before a sign-out must not reopen the branch
-- when it is claimed after it. Only a row this call made (proof desk, this account) is written.
CREATE OR REPLACE FUNCTION app.desk_sign_in_complete(p_pickup_digest bytea, p_account uuid, p_session uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_phone text;
  v_req   record;
BEGIN
  SELECT r.phone_e164 INTO v_phone
    FROM app.desk_verification_requests r
   WHERE r.kind = 'sign_in' AND r.pickup_digest = p_pickup_digest;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'DESK_REQUEST_CLOSED';
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('phone:' || v_phone, 0));

  SELECT r.id, r.organization_id, r.branch_id, r.phone_e164, r.decided_role, r.decided_by_staff_id,
         r.decided_session_id, r.client, r.decided_at
    INTO v_req
    FROM app.desk_verification_requests r
   WHERE r.kind = 'sign_in' AND r.pickup_digest = p_pickup_digest AND r.state = 'approved'
     AND r.decided_at > pg_catalog.now() - interval '30 minutes'
     FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'DESK_REQUEST_CLOSED';
  END IF;
  -- The session is for the account that holds the phone this request was approved for.
  IF NOT EXISTS (SELECT 1 FROM app.app_accounts a
                  WHERE a.id = p_account AND a.verified_phone_e164 = v_req.phone_e164) THEN
    RAISE EXCEPTION 'DESK_REQUEST_CLOSED';
  END IF;

  UPDATE app.desk_verification_requests r
     SET state = 'claimed', claimed_at = pg_catalog.now(), claimed_account_id = p_account
   WHERE r.id = v_req.id;
  PERFORM app.session_register_for(p_account, p_session, 'desk');
  UPDATE app.session_access s
     SET desk_branch_id = v_req.branch_id, code_proved_at = v_req.decided_at
   WHERE s.id = p_session AND s.account_id = p_account AND s.proof = 'desk';

  INSERT INTO app.audit_log
    (organization_id, branch_id, subject_kind, subject_id, action, actor_user_id, actor_staff_id, actor_role,
     actor_session_id, after_redacted)
  VALUES (v_req.organization_id, v_req.branch_id, 'account', p_account, 'desk_sign_in_claimed',
          (SELECT s.account_id FROM app.session_access s WHERE s.id = v_req.decided_session_id),
          v_req.decided_by_staff_id, v_req.decided_role, v_req.decided_session_id,
          pg_catalog.jsonb_build_object('request_id', v_req.id, 'client', v_req.client, 'session_id', p_session));
END
$$;

-- As in 20261108000100, plus: the new session copies the device's code_proved_at and desk_branch_id (a PIN sign-in
-- proves nothing new). Everything is read from the device row this function holds.
CREATE OR REPLACE FUNCTION app.desktop_pin_complete(p_device_digest bytea, p_new_device_digest bytea, p_session uuid, p_ttl interval)
RETURNS TABLE (account_id uuid, expires_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
#variable_conflict use_column
DECLARE
  v_device  uuid;
  v_account uuid;
  v_expires timestamptz;
  v_proved  timestamptz;
  v_desk    uuid;
BEGIN
  SELECT f.device_id, f.account_id INTO v_device, v_account FROM app.desktop_device_find(p_device_digest) f;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'DESKTOP_DEVICE_UNKNOWN';
  END IF;
  -- Account row first (a revoke or a number change queues behind us), then the device row; judge the device again with
  -- both locks held.
  PERFORM 1 FROM app.app_accounts a WHERE a.id = v_account FOR SHARE;
  PERFORM 1 FROM app.desktop_devices d WHERE d.id = v_device FOR UPDATE;
  PERFORM 1 FROM app.desktop_device_find(p_device_digest) f WHERE f.device_id = v_device;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'DESKTOP_DEVICE_UNKNOWN';
  END IF;

  UPDATE app.desktop_pins p
     SET failed_count = 0, locked_at = NULL
   WHERE p.account_id = v_account;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'PIN_NOT_SET';
  END IF;

  UPDATE app.desktop_devices d
     SET token_digest = p_new_device_digest, last_used_at = pg_catalog.now(), expires_at = pg_catalog.now() + p_ttl
   WHERE d.id = v_device
  RETURNING d.expires_at, d.code_proved_at, d.desk_branch_id INTO v_expires, v_proved, v_desk;

  PERFORM app.session_register_for(v_account, p_session, 'pin');
  UPDATE app.session_access s
     SET code_proved_at = v_proved, desk_branch_id = v_desk
   WHERE s.id = p_session AND s.account_id = v_account AND s.proof = 'pin';
  RETURN QUERY SELECT v_account, v_expires;
END
$$;

-- As in 20261108000100, plus: the device's own device row now records the code just proved on this PC (clock time, read
-- after the account row is held FOR SHARE) and clears any reception-branch limit.
CREATE OR REPLACE FUNCTION app.desktop_quick_complete(p_challenge uuid, p_digest bytea, p_new_digest bytea, p_ttl interval)
RETURNS TABLE (account_id uuid, expires_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_device  uuid;
  v_account uuid;
  v_expires timestamptz;
BEGIN
  SELECT f.device_id, f.account_id INTO v_device, v_account FROM app.desktop_device_find(p_digest) f;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'DESKTOP_DEVICE_UNKNOWN';
  END IF;
  -- Account row first (a revoke or a number change queues behind us), then the device row, then the challenge row;
  -- judge the device again with the locks held.
  PERFORM 1 FROM app.app_accounts a WHERE a.id = v_account FOR SHARE;
  PERFORM 1 FROM app.desktop_devices d WHERE d.id = v_device FOR UPDATE;
  PERFORM 1 FROM app.desktop_device_find(p_digest) f WHERE f.device_id = v_device AND f.account_id = v_account;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'DESKTOP_DEVICE_UNKNOWN';
  END IF;

  UPDATE app.phone_challenges c
     SET state = 'verified'
   WHERE c.id = p_challenge AND c.device_id = v_device AND c.purpose = 'desktop_quick'
     AND c.state = 'open' AND c.expires_at > pg_catalog.now() AND c.attempts >= 1;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'CHALLENGE_INVALID';
  END IF;

  UPDATE app.desktop_devices d
     SET token_digest = p_new_digest, last_used_at = pg_catalog.now(), expires_at = pg_catalog.now() + p_ttl,
         code_proved_at = pg_catalog.clock_timestamp(), desk_branch_id = NULL
   WHERE d.id = v_device
  RETURNING d.expires_at INTO v_expires;
  RETURN QUERY SELECT v_account, v_expires;
END
$$;

-- As in 20261107000500 (desktop_device_issue, the session-less variant, was dropped in 20261108000700), plus: the new
-- device row copies the issuing session's code_proved_at and desk_branch_id, read with the account row held.
CREATE OR REPLACE FUNCTION app.desktop_device_issue_for(p_account uuid, p_session uuid, p_install uuid, p_digest bytea, p_ttl interval)
RETURNS timestamptz
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_epoch   bigint;
  v_expires timestamptz;
  v_proved  timestamptz;
  v_desk    uuid;
BEGIN
  IF NOT EXISTS (
       SELECT 1 FROM app.session_access s
        WHERE s.id = p_session AND s.account_id = p_account AND s.state = 'valid'
          AND s.assured_at > pg_catalog.now() - interval '10 minutes') THEN
    RAISE EXCEPTION 'DESKTOP_CODE_REQUIRED';
  END IF;
  IF NOT app.account_has_staff_grant(p_account) THEN
    RAISE EXCEPTION 'STAFF_GRANT_REQUIRED';
  END IF;

  -- Serialise on the account row, then judge the session and the grant again with the lock held.
  SELECT a.security_epoch INTO v_epoch
    FROM app.app_accounts a
   WHERE a.id = p_account AND a.access_state = 'enabled'
     FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'SESSION_REVOKED';
  END IF;
  SELECT s.code_proved_at, s.desk_branch_id INTO v_proved, v_desk
    FROM app.session_access s
   WHERE s.id = p_session AND s.account_id = p_account AND s.state = 'valid' AND s.security_epoch = v_epoch
     AND s.assured_at > pg_catalog.now() - interval '10 minutes';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'DESKTOP_CODE_REQUIRED';
  END IF;
  IF NOT app.account_has_staff_grant(p_account) THEN
    RAISE EXCEPTION 'STAFF_GRANT_REQUIRED';
  END IF;

  UPDATE app.desktop_devices d
     SET revoked_at = pg_catalog.now(), revoked_reason = 'replaced'
   WHERE d.account_id = p_account AND d.install_id = p_install AND d.revoked_at IS NULL;

  INSERT INTO app.desktop_devices AS nd
    (account_id, install_id, token_digest, security_epoch, last_used_at, expires_at, code_proved_at, desk_branch_id)
  VALUES (p_account, p_install, p_digest, v_epoch, pg_catalog.now(), pg_catalog.now() + p_ttl, v_proved, v_desk)
  RETURNING nd.expires_at INTO v_expires;
  RETURN v_expires;
END
$$;

-- 5. The two revokes -----------------------------------------------------------------------------------------------------

-- As in 20261107000300, plus: with an account, the account row is taken FOR UPDATE first and the person's other branches
-- are judged with it held. Another usable branch: a marker for the context branch (signed_out_at = the clock now), the
-- sessions, Windows devices and push tokens stay, and revoked_sessions counts the account's valid sessions (revoked_devices
-- is 0). No other branch: app.account_revoke_sessions, as before. The audit row records the scope; the answer keeps its
-- two keys.
CREATE OR REPLACE FUNCTION app.staff_sessions_revoke(p_staff uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_org      uuid := app.ctx_org();
  v_branch   uuid := app.ctx_branch();
  v_account  uuid;
  v_counts   record;
  v_sessions integer;
  v_scope    text := 'account';
  v_result   jsonb;
BEGIN
  IF NOT app.actor_session_ok() OR NOT app.actor_can('staff.sessions_revoke') THEN
    RAISE EXCEPTION 'STAFF_GRANT_REQUIRED';
  END IF;

  SELECT sm.account_id INTO v_account
    FROM app.staff_members sm
   WHERE sm.id = p_staff AND sm.organization_id = v_org;
  IF NOT FOUND OR NOT app.staff_in_actor_branch(p_staff) THEN
    RAISE EXCEPTION 'NOT_FOUND';
  END IF;
  IF app.staff_outranks_actor(p_staff)
     OR app.account_outranks(v_account, NULL, v_org, app.ctx_role(), app.actor_staff_id()) THEN
    RAISE EXCEPTION 'ROLE_GRANT_FORBIDDEN';
  END IF;

  IF v_account IS NULL THEN
    v_result := pg_catalog.jsonb_build_object('revoked_sessions', 0, 'revoked_devices', 0);
  ELSE
    PERFORM 1 FROM app.app_accounts a WHERE a.id = v_account FOR UPDATE;
    IF app.account_has_other_branch(v_account, v_branch) THEN
      v_scope := 'branch';
      INSERT INTO app.account_branch_signouts AS m
        (account_id, organization_id, branch_id, signed_out_at, signed_out_by_staff_id)
      VALUES (v_account, v_org, v_branch, pg_catalog.clock_timestamp(), app.actor_staff_id())
      ON CONFLICT (account_id, branch_id) DO UPDATE
         SET signed_out_at = EXCLUDED.signed_out_at, signed_out_by_staff_id = EXCLUDED.signed_out_by_staff_id;
      SELECT pg_catalog.count(*)::integer INTO v_sessions
        FROM app.session_access s WHERE s.account_id = v_account AND s.state = 'valid';
      v_result := pg_catalog.jsonb_build_object('revoked_sessions', v_sessions, 'revoked_devices', 0);
    ELSE
      SELECT r.revoked_sessions, r.revoked_devices INTO v_counts FROM app.account_revoke_sessions(v_account, p_reason) r;
      v_result := pg_catalog.jsonb_build_object(
        'revoked_sessions', v_counts.revoked_sessions, 'revoked_devices', v_counts.revoked_devices);
    END IF;
  END IF;

  INSERT INTO app.audit_log
    (organization_id, branch_id, subject_kind, subject_id, action, actor_user_id, actor_staff_id, actor_role,
     actor_session_id, after_redacted, reason)
  VALUES (v_org, v_branch, 'staff', p_staff, 'account.sessions_revoked', app.ctx_account(), app.actor_staff_id(),
          app.ctx_role(), app.ctx_session(), v_result || pg_catalog.jsonb_build_object('scope', v_scope), p_reason);
  RETURN v_result;
END
$$;

-- The same for a member of the context branch: the account is the member's live binding there.
CREATE OR REPLACE FUNCTION app.member_sessions_revoke(p_member uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_org      uuid := app.ctx_org();
  v_branch   uuid := app.ctx_branch();
  v_account  uuid;
  v_counts   record;
  v_sessions integer;
  v_scope    text := 'account';
  v_result   jsonb;
BEGIN
  IF NOT app.actor_session_ok() OR NOT app.actor_can('members.sessions_revoke') THEN
    RAISE EXCEPTION 'STAFF_GRANT_REQUIRED';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM app.member_records m
                  WHERE m.id = p_member AND m.organization_id = v_org AND m.branch_id = v_branch) THEN
    RAISE EXCEPTION 'NOT_FOUND';
  END IF;
  SELECT b.account_id INTO v_account
    FROM app.member_auth_bindings b
   WHERE b.organization_id = v_org AND b.branch_id = v_branch AND b.member_id = p_member AND b.revoked_at IS NULL
   ORDER BY b.bound_at DESC, b.id
   LIMIT 1;
  IF app.account_outranks(v_account, NULL, v_org, app.ctx_role(), app.actor_staff_id()) THEN
    RAISE EXCEPTION 'ROLE_GRANT_FORBIDDEN';
  END IF;

  IF v_account IS NULL THEN
    v_result := pg_catalog.jsonb_build_object('revoked_sessions', 0, 'revoked_devices', 0);
  ELSE
    PERFORM 1 FROM app.app_accounts a WHERE a.id = v_account FOR UPDATE;
    IF app.account_has_other_branch(v_account, v_branch) THEN
      v_scope := 'branch';
      INSERT INTO app.account_branch_signouts AS m
        (account_id, organization_id, branch_id, signed_out_at, signed_out_by_staff_id)
      VALUES (v_account, v_org, v_branch, pg_catalog.clock_timestamp(), app.actor_staff_id())
      ON CONFLICT (account_id, branch_id) DO UPDATE
         SET signed_out_at = EXCLUDED.signed_out_at, signed_out_by_staff_id = EXCLUDED.signed_out_by_staff_id;
      SELECT pg_catalog.count(*)::integer INTO v_sessions
        FROM app.session_access s WHERE s.account_id = v_account AND s.state = 'valid';
      v_result := pg_catalog.jsonb_build_object('revoked_sessions', v_sessions, 'revoked_devices', 0);
    ELSE
      SELECT r.revoked_sessions, r.revoked_devices INTO v_counts FROM app.account_revoke_sessions(v_account, p_reason) r;
      v_result := pg_catalog.jsonb_build_object(
        'revoked_sessions', v_counts.revoked_sessions, 'revoked_devices', v_counts.revoked_devices);
    END IF;
  END IF;

  INSERT INTO app.audit_log
    (organization_id, branch_id, subject_kind, subject_id, action, actor_user_id, actor_staff_id, actor_role,
     actor_session_id, after_redacted, reason)
  VALUES (v_org, v_branch, 'member', p_member, 'account.sessions_revoked', app.ctx_account(), app.actor_staff_id(),
          app.ctx_role(), app.ctx_session(), v_result || pg_catalog.jsonb_build_object('scope', v_scope), p_reason);
  RETURN v_result;
END
$$;

-- 6. me_branches ---------------------------------------------------------------------------------------------------------

-- As in 20261122000400, plus on each entry: branch_name_he and branch_name_en (from app.branches, as stored; a null name
-- is left out of the entry like every null here) and signed_out (the session is signed out of that branch, which stays
-- listed with its roles).
CREATE OR REPLACE FUNCTION app.me_branches() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_account   uuid := app.ctx_account();
  v_session   uuid := app.ctx_session();
  v_result    jsonb;
BEGIN
  IF v_account IS NULL OR v_session IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED';
  END IF;
  -- Same fence as actor_session_ok(), except that a recovery-locked account may still read /me.
  PERFORM 1
    FROM app.session_access s
    JOIN app.app_accounts a ON a.id = s.account_id
   WHERE s.id = v_session
     AND s.account_id = v_account
     AND s.state = 'valid'
     AND s.expires_at > pg_catalog.now()
     AND s.security_epoch = a.security_epoch;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'UNAUTHENTICATED';
  END IF;

  WITH member_side AS (
    SELECT b.branch_id,
           CASE WHEN pg_catalog.bool_or(b.revoked_at IS NULL) THEN 'admitted' ELSE 'revoked' END AS admission,
           (pg_catalog.array_agg(b.member_id) FILTER (WHERE b.revoked_at IS NULL))[1] AS member_id
      FROM app.member_auth_bindings b
      JOIN app.member_records mr
        ON mr.organization_id = b.organization_id AND mr.branch_id = b.branch_id AND mr.id = b.member_id
     WHERE b.account_id = v_account
       AND mr.hidden_at IS NULL
     GROUP BY b.branch_id
  ),
  pending AS (
    SELECT DISTINCT e.branch_id
      FROM app.admission_events e
     WHERE e.account_id = v_account
       AND e.event_kind = 'pending_check'
       AND NOT EXISTS (SELECT 1 FROM app.member_auth_bindings b2
                        WHERE b2.account_id = v_account AND b2.branch_id = e.branch_id)
       AND e.created_at = (SELECT pg_catalog.max(e2.created_at) FROM app.admission_events e2
                            WHERE e2.account_id = v_account AND e2.branch_id = e.branch_id)
  ),
  staff_side AS (
    SELECT g.branch_id, pg_catalog.array_agg(DISTINCT g.role ORDER BY g.role) AS roles,
           (pg_catalog.array_agg(sm.id ORDER BY sm.id))[1] AS staff_id,
           (pg_catalog.array_agg(app.shown_name(sm.name_he, sm.name_en) ORDER BY sm.id))[1] AS staff_display_name
      FROM app.staff_members sm
      JOIN app.staff_role_grants g ON g.organization_id = sm.organization_id AND g.staff_id = sm.id
     WHERE sm.account_id = v_account
       AND sm.state = 'active'
       AND g.revoked_at IS NULL
       AND g.can_read
       AND app.staff_access_on(sm.id, g.branch_id)
     GROUP BY g.branch_id
  ),
  off_side AS (
    SELECT DISTINCT g.branch_id
      FROM app.staff_members sm
      JOIN app.staff_role_grants g ON g.organization_id = sm.organization_id AND g.staff_id = sm.id
     WHERE sm.account_id = v_account
       AND sm.state = 'active'
       AND g.revoked_at IS NULL
       AND g.can_read
       AND NOT app.staff_access_on(sm.id, g.branch_id)
  ),
  role_perms AS (
    SELECT ss.branch_id,
           pg_catalog.jsonb_agg(
             pg_catalog.jsonb_build_object(
               'role', r.role,
               'permissions', COALESCE(
                 (SELECT pg_catalog.jsonb_agg(rp.permission ORDER BY rp.permission COLLATE "C")
                    FROM app.role_permissions rp WHERE rp.role = r.role),
                 '[]'::jsonb))
             ORDER BY r.role) AS role_permissions
      FROM staff_side ss
      CROSS JOIN LATERAL pg_catalog.unnest(ss.roles) AS r(role)
     GROUP BY ss.branch_id
  ),
  all_branches AS (
    SELECT branch_id FROM member_side
    UNION SELECT branch_id FROM pending
    UNION SELECT branch_id FROM staff_side
    UNION SELECT branch_id FROM off_side
  )
  SELECT COALESCE(pg_catalog.jsonb_agg(
           pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object(
             'branch_id', ab.branch_id,
             'branch_name_he', (SELECT br.name_he FROM app.branches br WHERE br.id = ab.branch_id),
             'branch_name_en', (SELECT br.name_en FROM app.branches br WHERE br.id = ab.branch_id),
             'signed_out', app.session_branch_signed_out(v_session, ab.branch_id),
             'admission', COALESCE(ms.admission, CASE WHEN p.branch_id IS NOT NULL THEN 'pending' END),
             'member_id', ms.member_id,
             'member_active', CASE WHEN ms.member_id IS NOT NULL THEN
                app.member_active_on(
                  ms.member_id,
                  (pg_catalog.now() AT TIME ZONE (SELECT br.timezone FROM app.branches br
                                                   WHERE br.id = ab.branch_id))::date)
              END,
             'member_display_name', (SELECT app.shown_name(c.name_he, c.name_en)
                                       FROM app.member_records mr
                                       JOIN app.customers c
                                         ON c.organization_id = mr.organization_id AND c.id = mr.customer_id
                                      WHERE mr.id = ms.member_id),
             'staff_roles', pg_catalog.to_jsonb(COALESCE(ss.roles, ARRAY[]::text[])),
             'staff_id', ss.staff_id,
             'staff_display_name', ss.staff_display_name,
             'role_permissions', rps.role_permissions,
             'staff_access_off', os.branch_id IS NOT NULL
           )) ORDER BY ab.branch_id), '[]'::jsonb)
    INTO v_result
    FROM all_branches ab
    LEFT JOIN member_side ms ON ms.branch_id = ab.branch_id
    LEFT JOIN pending p ON p.branch_id = ab.branch_id
    LEFT JOIN staff_side ss ON ss.branch_id = ab.branch_id
    LEFT JOIN off_side os ON os.branch_id = ab.branch_id
    LEFT JOIN role_perms rps ON rps.branch_id = ab.branch_id;
  RETURN v_result;
END
$$;
