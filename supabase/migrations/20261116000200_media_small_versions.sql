-- D429: every picture row may point at one second row, its small version (JPEG, longest edge 480 px, at most 262,144
-- bytes; the API enforces size, type and edge, this migration makes a wrong link impossible). The small row has the
-- purpose '<purpose>_small' and is a registry row like any other: it is carried through the same states, retired with
-- its main row, and listed by app.media_cleanup_candidates() on its own, so that function needs no change.

-- The closed purpose list gains the four small purposes. Certificates have no small version.
ALTER TABLE app.media_objects DROP CONSTRAINT media_objects_purpose_check;
ALTER TABLE app.media_objects ADD CONSTRAINT media_objects_purpose_check CHECK (purpose IN
  ('staff_photo', 'staff_background', 'certificate_file', 'certificate_preview', 'branch_background',
   'branch_gallery', 'staff_photo_small', 'staff_background_small', 'branch_background_small',
   'branch_gallery_small'));

ALTER TABLE app.media_objects
  ADD COLUMN small_media_id uuid,
  -- the purpose the linked row must have: it is part of the foreign key, like the slot tables' constant purposes
  ADD COLUMN small_purpose text GENERATED ALWAYS AS (purpose || '_small') STORED;

-- Same organization, same branch, purpose '<purpose>_small'. A certificate, or a small row, would need a purpose
-- ('certificate_file_small', 'staff_photo_small_small') that the list above does not contain, so neither can have a
-- small of its own. A slot's foreign key and the gallery check name the main purpose, so a small row cannot sit in a
-- card slot, the branch background or the gallery.
ALTER TABLE app.media_objects ADD CONSTRAINT media_objects_small_fk
  FOREIGN KEY (organization_id, branch_id, small_media_id, small_purpose)
  REFERENCES app.media_objects (organization_id, branch_id, id, purpose);
ALTER TABLE app.media_objects ADD CONSTRAINT media_objects_small_not_self CHECK (small_media_id <> id);

-- One main row per small row.
CREATE UNIQUE INDEX media_objects_small_key ON app.media_objects (small_media_id) WHERE small_media_id IS NOT NULL;

-- Which columns change, by whom: as in 20261025000300, and the link to the small version never changes after the
-- insert (the API inserts the small row first, then the main row that points at it).
CREATE OR REPLACE FUNCTION app.guard_media_update() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF current_user = 'app_worker' THEN
    IF NEW.state <> 'removed' OR OLD.state NOT IN ('pending', 'retired') THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'FORBIDDEN';
    END IF;
  ELSIF current_user = 'app_api' AND session_user <> 'app_operator' THEN
    IF NEW.id IS DISTINCT FROM OLD.id
       OR NEW.organization_id IS DISTINCT FROM OLD.organization_id
       OR NEW.branch_id IS DISTINCT FROM OLD.branch_id
       OR NEW.purpose IS DISTINCT FROM OLD.purpose
       OR NEW.content_type IS DISTINCT FROM OLD.content_type
       OR NEW.declared_byte_size IS DISTINCT FROM OLD.declared_byte_size
       OR NEW.object_path IS DISTINCT FROM OLD.object_path
       OR NEW.uploaded_by_account_id IS DISTINCT FROM OLD.uploaded_by_account_id
       OR NEW.small_media_id IS DISTINCT FROM OLD.small_media_id
       OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'FORBIDDEN';
    END IF;
    IF NEW.state IS DISTINCT FROM OLD.state
       AND NOT ((OLD.state = 'pending' AND NEW.state IN ('attached', 'retired'))
                OR (OLD.state = 'attached' AND NEW.state = 'retired')) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'FORBIDDEN';
    END IF;
  END IF;
  RETURN NEW;
END
$$;

-- The public branch page also carries the small paths: background_small_object_path (last column) and, in each
-- gallery object, small_object_path. Both are null unless the small row is attached. The result type changes, so the
-- function is dropped and made again; its grant is re-issued.
DROP FUNCTION app.public_branch_info(uuid);

CREATE FUNCTION app.public_branch_info(p_branch_id uuid)
RETURNS TABLE (
  branch_id uuid, name_he text, name_en text, address_he text, address_en text,
  latitude numeric, longitude numeric, google_place_id text,
  reception_phone_e164 text, customer_service_phone_e164 text, whatsapp_phone_e164 text,
  background_media_id uuid, background_object_path text, background_content_type text,
  background_byte_size integer, gallery jsonb, version bigint, background_small_object_path text)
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
                                                   'content_type', gm.content_type, 'byte_size', gm.byte_size,
                                                   'small_object_path', gs.object_path)
                     ORDER BY u.ord)
              FROM pg_catalog.unnest(p.gallery_media_ids) WITH ORDINALITY AS u (media_id, ord)
              JOIN app.media_objects gm ON gm.id = u.media_id AND gm.state = 'attached'
              LEFT JOIN app.media_objects gs ON gs.id = gm.small_media_id AND gs.state = 'attached'),
           '[]'::pg_catalog.jsonb),
         p.version,
         bgs.object_path
    FROM app.branches b
    JOIN app.branch_profiles p ON p.organization_id = b.organization_id AND p.branch_id = b.id
    LEFT JOIN app.media_objects bg ON bg.id = p.background_media_id AND bg.state = 'attached'
    LEFT JOIN app.media_objects bgs ON bgs.id = bg.small_media_id AND bgs.state = 'attached'
   WHERE b.id = p_branch_id AND b.status = 'active'
$$;

REVOKE ALL ON FUNCTION app.public_branch_info(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.public_branch_info(uuid) TO app_api;
