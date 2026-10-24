-- Plan 16, Task 5: the public branch page carries the profile version, so a manager who opens the page can send it back as
-- expected_version. The result type changes, so the function is dropped and made again; its grant is re-issued.

DROP FUNCTION app.public_branch_info(uuid);

CREATE FUNCTION app.public_branch_info(p_branch_id uuid)
RETURNS TABLE (
  branch_id uuid, name_he text, name_en text, address_he text, address_en text,
  latitude numeric, longitude numeric, google_place_id text,
  reception_phone_e164 text, customer_service_phone_e164 text, whatsapp_phone_e164 text,
  background_media_id uuid, background_object_path text, background_content_type text,
  background_byte_size integer, gallery jsonb, version bigint)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT b.id, b.name_he, b.name_en, p.address_he, p.address_en,
         p.latitude, p.longitude, p.google_place_id,
         p.reception_phone_e164, p.customer_service_phone_e164, b.whatsapp_phone_e164,
         bg.id, bg.object_path, bg.content_type, bg.byte_size,
         COALESCE(
           (SELECT pg_catalog.jsonb_agg(
                     pg_catalog.jsonb_build_object('id', gm.id, 'object_path', gm.object_path,
                                                   'content_type', gm.content_type, 'byte_size', gm.byte_size)
                     ORDER BY u.ord)
              FROM pg_catalog.unnest(p.gallery_media_ids) WITH ORDINALITY AS u (media_id, ord)
              JOIN app.media_objects gm ON gm.id = u.media_id AND gm.state = 'attached'),
           '[]'::pg_catalog.jsonb),
         p.version
    FROM app.branches b
    JOIN app.branch_profiles p ON p.organization_id = b.organization_id AND p.branch_id = b.id
    LEFT JOIN app.media_objects bg ON bg.id = p.background_media_id AND bg.state = 'attached'
   WHERE b.id = p_branch_id AND b.status = 'active'
$$;

REVOKE ALL ON FUNCTION app.public_branch_info(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.public_branch_info(uuid) TO app_api;
