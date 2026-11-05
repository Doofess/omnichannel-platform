-- Member importer, migration A fix: app.import_mappings_ok returned NULL (so the CHECK passed) when the trainer or
-- consultant map was missing, because jsonb_typeof of a missing key is NULL. A missing map now fails the check.

CREATE OR REPLACE FUNCTION app.import_mappings_ok(p jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE
SET search_path = ''
AS $$
  SELECT COALESCE(p ='{}'::jsonb OR (
    pg_catalog.jsonb_typeof(p -> 'trainer') = 'object'
    AND pg_catalog.jsonb_typeof(p -> 'consultant') = 'object'
    AND (p - 'trainer' - 'consultant') = '{}'::jsonb
    AND NOT EXISTS (
      SELECT 1
        FROM pg_catalog.jsonb_each(p) AS role_map (role, m),
             pg_catalog.jsonb_each(role_map.m) AS e (serial, staff)
       WHERE pg_catalog.jsonb_typeof(e.staff) <> 'string'
          OR (e.staff #>> '{}') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')), false)
$$;
