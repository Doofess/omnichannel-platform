-- D501: a phone number cannot move to the staff pool while its client card is linked to a partner; the manager removes
-- the couple link first. app.member_hide_for_staff (D500) is replaced with the same body plus one refusal: after the
-- member row is locked, a card that is not already hidden and has couple_id set raises CLIENT_LINKED_TO_PARTNER. A card
-- already hidden stays a no-op. The signature is unchanged, so the existing REVOKE/GRANT (app_api only) stay in force.

CREATE OR REPLACE FUNCTION app.member_hide_for_staff(p_member uuid, p_staff uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_phone text;
  v_locked_phone text;
  v_active boolean;
  v_hidden timestamptz;
  v_couple uuid;
BEGIN
  IF NOT (app.actor_can('staff.admin') OR app.actor_can('staff.access')) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'FORBIDDEN';
  END IF;
  SELECT m.phone_e164 INTO v_phone
    FROM app.member_records m
   WHERE m.id = p_member AND m.organization_id = app.ctx_org() AND m.branch_id = app.ctx_branch();
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'NOT_FOUND';
  END IF;

  -- The lock order of the phone paths: the phone lock, then the member row. The phone was read before the lock, so it is
  -- read again after it.
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('phone:' || v_phone, 0));
  SELECT m.phone_e164, m.active, m.hidden_at, m.couple_id INTO v_locked_phone, v_active, v_hidden, v_couple
    FROM app.member_records m WHERE m.id = p_member FOR UPDATE;
  IF v_locked_phone IS DISTINCT FROM v_phone THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'VERSION_CONFLICT';
  END IF;

  -- The staff member is the person who takes the number: a staff row of this organization with the card's phone. (A
  -- person whose grants are all in other branches is the one a first grant here is about to bring in, so the branch of
  -- their grants is not asked.)
  IF NOT EXISTS (SELECT 1 FROM app.staff_members s
                  WHERE s.id = p_staff AND s.organization_id = app.ctx_org() AND s.phone_e164 = v_phone) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'NOT_FOUND';
  END IF;
  IF v_hidden IS NOT NULL THEN
    RETURN;
  END IF;

  -- D501: a card linked to a partner is not hidden. The manager removes the couple link first. Read under the row lock,
  -- which a link also takes, so a link that committed first is seen.
  IF v_couple IS NOT NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'CLIENT_LINKED_TO_PARTNER';
  END IF;

  UPDATE app.member_records
     SET hidden_at = pg_catalog.now(), hidden_staff_id = p_staff, active = false, activity_changed_at = pg_catalog.now()
   WHERE id = p_member;

  INSERT INTO app.audit_log
    (organization_id, branch_id, subject_kind, subject_id, action, actor_user_id, actor_staff_id, actor_role,
     actor_session_id, before_redacted, after_redacted)
  VALUES (app.ctx_org(), app.ctx_branch(), 'member', p_member, 'member.hidden_for_staff',
          app.ctx_account(), app.actor_staff_id(), app.ctx_role(), app.ctx_session(),
          pg_catalog.jsonb_build_object('active', v_active, 'hidden', false),
          pg_catalog.jsonb_build_object('active', false, 'hidden', true, 'hidden_staff_id', p_staff));
END
$$;
