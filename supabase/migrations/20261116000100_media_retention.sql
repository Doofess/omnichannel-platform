-- D427: a retired file is kept 8 days before the worker removes it. The planned point-in-time restore reaches back
-- 7 days; a restored registry row that says "attached" must never point at an object the worker already deleted, so a
-- replaced file outlives that window by a day. Uploads never attached are still cleaned after 24 hours.

-- Files the worker may remove: rows retired more than 8 days ago, and uploads never attached within 24 hours. Rows are
-- locked so two worker passes do not take the same ones. SECURITY INVOKER: the worker's own grants and policies apply.
-- Worker sessions only: the guard checks the login role, like app.worker_lock_appointment (app_api holds EXECUTE on
-- every app function and is refused here). retired_at is always set for a retired row (media_objects_state_columns).
CREATE OR REPLACE FUNCTION app.media_cleanup_candidates(p_limit integer)
RETURNS TABLE (id uuid, organization_id uuid, branch_id uuid, object_path text, state text)
LANGUAGE plpgsql VOLATILE
SET search_path = ''
AS $$
BEGIN
  IF session_user <> 'app_worker_authenticator' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'FORBIDDEN';
  END IF;
  RETURN QUERY
  SELECT m.id, m.organization_id, m.branch_id, m.object_path, m.state
    FROM app.media_objects m
   WHERE (m.state = 'retired' AND m.retired_at < pg_catalog.now() - interval '8 days')
      OR (m.state = 'pending' AND m.created_at < pg_catalog.now() - interval '24 hours')
   ORDER BY m.created_at, m.id
   LIMIT p_limit
   FOR UPDATE OF m SKIP LOCKED;
END
$$;

CREATE INDEX media_objects_retired_at_idx ON app.media_objects (retired_at) WHERE state = 'retired';
