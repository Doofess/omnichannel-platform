-- Issue #165: three rules on media rows that the guards of #164 left loose.
--
-- 1. byte_size and attached_at are set only in the move to 'attached', and retired_at only in the move to 'retired'. With no
-- state move, app_api leaves all three as they were; in pending -> attached it leaves retired_at as it was; in
-- attached -> retired it leaves byte_size and attached_at as they were. The API sets them in exactly those two statements
-- (attachMedia and retireMedia), so nothing it does today changes. The worker arm and the operator exception are as before.
--
-- 2. The staff arm of the media update policy stops at member photo rows. A member's photo rows are changed by the member
-- (attach) and by app.set_member_photo (SECURITY DEFINER: replace, clear); no staff update reaches them.
--
-- 3. The member arm leaves the row attached (WITH CHECK state = 'attached'): the member attaches their own upload and
-- never retires it, so a retire of the photo in their slot comes only from app.set_member_photo, which also clears or
-- replaces the slot.

CREATE OR REPLACE FUNCTION app.guard_media_update() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_free constant text[] := ARRAY['state', 'byte_size', 'attached_at', 'retired_at', 'updated_at', 'version', 'small_purpose'];
BEGIN
  IF current_user = 'app_worker' THEN
    IF NEW.state <> 'removed' OR OLD.state NOT IN ('pending', 'retired') THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'FORBIDDEN';
    END IF;
  ELSIF current_user = 'app_api' AND session_user <> 'app_operator' THEN
    IF (pg_catalog.to_jsonb(NEW) OPERATOR(pg_catalog.-) v_free) IS DISTINCT FROM (pg_catalog.to_jsonb(OLD) OPERATOR(pg_catalog.-) v_free) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'FORBIDDEN';
    END IF;
    IF NEW.state IS DISTINCT FROM OLD.state
       AND NOT ((OLD.state = 'pending' AND NEW.state = 'attached')
                OR (OLD.state = 'attached' AND NEW.state = 'retired')) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'FORBIDDEN';
    END IF;
    IF NEW.state IS NOT DISTINCT FROM OLD.state THEN
      IF NEW.byte_size IS DISTINCT FROM OLD.byte_size
         OR NEW.attached_at IS DISTINCT FROM OLD.attached_at
         OR NEW.retired_at IS DISTINCT FROM OLD.retired_at THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'FORBIDDEN';
      END IF;
    ELSIF NEW.state = 'attached' THEN
      IF NEW.retired_at IS DISTINCT FROM OLD.retired_at THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'FORBIDDEN';
      END IF;
    ELSIF NEW.state = 'retired' THEN
      IF NEW.byte_size IS DISTINCT FROM OLD.byte_size OR NEW.attached_at IS DISTINCT FROM OLD.attached_at THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'FORBIDDEN';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END
$$;

DROP POLICY media_objects_update ON app.media_objects;
CREATE POLICY media_objects_update ON app.media_objects FOR UPDATE TO app_api
  USING (organization_id = app.ctx_org() AND branch_id = app.ctx_branch()
         AND (((SELECT app.actor_is_staff(true)) AND purpose NOT IN ('member_photo', 'member_photo_small'))
              OR (purpose IN ('member_photo', 'member_photo_small')
                  AND uploaded_by_account_id = (SELECT app.ctx_account())
                  AND (SELECT app.actor_member_id()) IS NOT NULL)))
  WITH CHECK (organization_id = app.ctx_org() AND branch_id = app.ctx_branch()
              AND (((SELECT app.actor_is_staff(true)) AND purpose NOT IN ('member_photo', 'member_photo_small'))
                   OR (purpose IN ('member_photo', 'member_photo_small')
                       AND uploaded_by_account_id = (SELECT app.ctx_account())
                       AND (SELECT app.actor_member_id()) IS NOT NULL
                       AND state = 'attached')));
