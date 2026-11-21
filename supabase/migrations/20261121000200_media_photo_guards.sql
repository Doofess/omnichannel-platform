-- Issue #164: guards for the member photo slot and for media row updates, and a photo function that retires what it
-- replaces.

-- 1. The slot. app.set_member_photo is the only writer of member_records.photo_media_id; it is SECURITY DEFINER, so it runs
-- as its owner and passes. A write by app_api that changes the slot (a manager with a write grant included) is FORBIDDEN.
-- Same pattern as app.guard_person_contact: SECURITY INVOKER, judged on current_user, fired only when the statement names
-- the column. An INSERT is not guarded (a new record starts without a photo).
CREATE FUNCTION app.guard_member_photo() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF current_user = 'app_api' AND NEW.photo_media_id IS DISTINCT FROM OLD.photo_media_id THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'FORBIDDEN';
  END IF;
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION app.guard_member_photo() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.guard_member_photo() TO app_api;

CREATE TRIGGER member_records_photo_guard BEFORE UPDATE OF photo_media_id ON app.member_records
  FOR EACH ROW EXECUTE FUNCTION app.guard_member_photo();

-- 2. Media row updates. app_api (the operator's own login excepted, as before) may change a row's state, its checked size and
-- the times that go with a state, and nothing else: every other column is compared as it was, so a column added later is
-- refused until it is listed here. The state moves pending -> attached (attach) or attached -> retired (replace, clear,
-- remove) and never back; 'removed' belongs to the worker. The worker's arm is as before. updated_at and version are set by
-- media_objects_touch_version, which fires first. small_purpose is generated from purpose, which is compared, and is null in
-- NEW inside a BEFORE trigger, so it is left out of the comparison.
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
  END IF;
  RETURN NEW;
END
$$;

-- 3. The photo function retires the photo it replaces, and its small version, whichever account uploaded it: the member's
-- update policy on media rows shows only the rows their own account uploaded, so the API could not (a photo uploaded from
-- an earlier account stayed 'attached'). Same signature, checks and errors as before. Lock order: the media rows in id
-- order (the new row, the current row and its small version), then the member record. The current photo is read first
-- without a lock to know what to lock; if it differs once the record is locked, SQLSTATE 40001 (the photo route runs its transaction again).
CREATE OR REPLACE FUNCTION app.set_member_photo(p_member_id uuid, p_media_id uuid) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_org      uuid := app.ctx_org();
  v_branch   uuid := app.ctx_branch();
  v_member   uuid := app.actor_member_id();
  v_state    text;
  v_seen     uuid;
  v_small    uuid;
  v_current  uuid;
  v_version  bigint;
  v_found    boolean;
BEGIN
  IF v_member IS NULL OR v_member IS DISTINCT FROM p_member_id THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  SELECT m.photo_media_id, true INTO v_seen, v_found
    FROM app.member_records m
   WHERE m.organization_id = v_org AND m.branch_id = v_branch AND m.id = p_member_id;
  IF v_found IS NOT TRUE THEN
    RAISE EXCEPTION 'NOT_FOUND';
  END IF;
  IF v_seen IS NOT NULL THEN
    SELECT o.small_media_id INTO v_small FROM app.media_objects o WHERE o.id = v_seen; -- the link never changes
  END IF;

  -- the new row only when it is the caller's own upload of this branch (anything else is FORBIDDEN below, locked or not)
  PERFORM 1
     FROM app.media_objects o
    WHERE o.organization_id = v_org AND o.branch_id = v_branch
      AND ((o.id = p_media_id AND o.uploaded_by_account_id = app.ctx_account())
           OR o.id = v_seen OR o.id = v_small)
    ORDER BY o.id
      FOR UPDATE OF o;

  IF p_media_id IS NOT NULL THEN
    SELECT o.state INTO v_state
      FROM app.media_objects o
     WHERE o.id = p_media_id AND o.organization_id = v_org AND o.branch_id = v_branch
       AND o.uploaded_by_account_id = app.ctx_account();
    IF NOT FOUND THEN
      RAISE EXCEPTION 'FORBIDDEN';
    END IF;
    IF v_state <> 'attached' THEN
      RAISE EXCEPTION 'MEDIA_INVALID';
    END IF;
  END IF;

  SELECT m.photo_media_id, m.version INTO v_current, v_version
    FROM app.member_records m
   WHERE m.organization_id = v_org AND m.branch_id = v_branch AND m.id = p_member_id
     FOR UPDATE OF m;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND';
  END IF;
  IF v_current IS DISTINCT FROM v_seen THEN
    RAISE EXCEPTION USING ERRCODE = '40001', MESSAGE = 'MEMBER_PHOTO_RETRY';
  END IF;
  IF v_current IS NOT DISTINCT FROM p_media_id THEN
    RETURN v_version;
  END IF;

  UPDATE app.member_records
     SET photo_media_id = p_media_id
   WHERE organization_id = v_org AND branch_id = v_branch AND id = p_member_id
  RETURNING version INTO v_version;

  IF v_current IS NOT NULL THEN
    UPDATE app.media_objects o
       SET state = 'retired', retired_at = pg_catalog.now()
     WHERE o.organization_id = v_org AND o.branch_id = v_branch
       AND o.state = 'attached' AND (o.id = v_current OR o.id = v_small);
  END IF;
  RETURN v_version;
END
$$;
REVOKE ALL ON FUNCTION app.set_member_photo(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.set_member_photo(uuid, uuid) TO app_api;
