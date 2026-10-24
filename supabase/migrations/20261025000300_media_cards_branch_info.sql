-- Media, staff profile cards, certificates and branch information (plan 16; D207, D208, D228-D231).
-- * one private Storage bucket `media`; clients never read it directly, the API signs short-lived links (D230).
--   storage.objects has row level security on and gets no policy here, so the anon and authenticated roles read nothing;
-- * app.media_objects is the registry of uploaded files (purpose, declared and stored size, state);
-- * app.staff_cards and app.staff_certificates: one card per staff member and branch, up to 12 live certificates;
-- * app.branch_profiles: the branch information page (address, verified map pin, phones, background, gallery);
-- * SECURITY DEFINER functions for the signed-out branch page and the team list; the worker's cleanup listing.
-- New tables come after the RLS loop of 20261019000900, so ENABLE/FORCE ROW LEVEL SECURITY and the grants are explicit.

-- Bucket ---------------------------------------------------------------------------------------------------------------

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('media', 'media', false, 10485760, ARRAY['image/jpeg', 'image/png', 'application/pdf'])
ON CONFLICT (id) DO NOTHING;

-- Media objects --------------------------------------------------------------------------------------------------------

CREATE TABLE app.media_objects (
  id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id        uuid NOT NULL,
  branch_id              uuid NOT NULL,
  purpose                text NOT NULL,
  content_type           text NOT NULL,
  declared_byte_size     integer NOT NULL,
  byte_size              integer,
  object_path            text NOT NULL,
  state                  text NOT NULL DEFAULT 'pending',
  uploaded_by_account_id uuid NOT NULL REFERENCES app.app_accounts (id),
  attached_at            timestamptz,
  retired_at             timestamptz,
  removed_at             timestamptz,
  created_at             timestamptz NOT NULL DEFAULT now(),
  updated_at             timestamptz NOT NULL DEFAULT now(),
  version                bigint NOT NULL DEFAULT 1,
  CONSTRAINT media_objects_branch_fk FOREIGN KEY (organization_id, branch_id)
    REFERENCES app.branches (organization_id, id),
  -- target of the composite foreign keys below: the slot's constant purpose is part of the key
  CONSTRAINT media_objects_org_branch_id_purpose_key UNIQUE (organization_id, branch_id, id, purpose),
  CONSTRAINT media_objects_purpose_check CHECK (purpose IN
    ('staff_photo', 'staff_background', 'certificate_file', 'certificate_preview', 'branch_background',
     'branch_gallery')),
  CONSTRAINT media_objects_content_type_check CHECK (content_type IN ('image/jpeg', 'image/png', 'application/pdf')),
  CONSTRAINT media_objects_declared_size_check CHECK (declared_byte_size BETWEEN 1 AND 10485760),
  CONSTRAINT media_objects_byte_size_check CHECK (byte_size IS NULL OR byte_size BETWEEN 1 AND 10485760),
  CONSTRAINT media_objects_path_check CHECK (
    object_path = organization_id::text || '/' || branch_id::text || '/' || purpose || '/' || id::text),
  CONSTRAINT media_objects_state_check CHECK (state IN ('pending', 'attached', 'retired', 'removed')),
  -- the stored size is known exactly when the upload has been checked and attached
  CONSTRAINT media_objects_size_when_attached CHECK ((attached_at IS NULL) = (byte_size IS NULL)),
  CONSTRAINT media_objects_state_columns CHECK (
    (state = 'pending' AND attached_at IS NULL AND retired_at IS NULL AND removed_at IS NULL)
    OR (state = 'attached' AND attached_at IS NOT NULL AND retired_at IS NULL AND removed_at IS NULL)
    OR (state = 'retired' AND attached_at IS NOT NULL AND retired_at IS NOT NULL AND removed_at IS NULL)
    OR (state = 'removed' AND removed_at IS NOT NULL)),
  CONSTRAINT media_objects_version_check CHECK (version >= 1)
);
CREATE INDEX media_objects_uploader_idx ON app.media_objects (uploaded_by_account_id);
-- the worker's scan for retired and abandoned uploads
CREATE INDEX media_objects_state_created_idx ON app.media_objects (state, created_at);

CREATE TRIGGER media_objects_touch_version BEFORE UPDATE ON app.media_objects
  FOR EACH ROW EXECUTE FUNCTION app.touch_version();
CREATE TRIGGER media_objects_no_delete BEFORE DELETE ON app.media_objects
  FOR EACH ROW EXECUTE FUNCTION app.deny_change();

-- Staff cards ----------------------------------------------------------------------------------------------------------

CREATE TABLE app.staff_cards (
  id                           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id              uuid NOT NULL,
  branch_id                    uuid NOT NULL,
  staff_id                     uuid NOT NULL,
  bio                          text,
  photo_media_id               uuid,
  photo_purpose                text GENERATED ALWAYS AS ('staff_photo'::text) STORED,
  background_media_id          uuid,
  background_purpose           text GENERATED ALWAYS AS ('staff_background'::text) STORED,
  social_links                 jsonb NOT NULL DEFAULT '[]',
  phone_visible                boolean NOT NULL DEFAULT false,
  hidden_at                    timestamptz,
  hidden_by_staff_id           uuid,
  photo_hidden_at              timestamptz,
  photo_hidden_by_staff_id     uuid,
  background_hidden_at         timestamptz,
  background_hidden_by_staff_id uuid,
  created_at                   timestamptz NOT NULL DEFAULT now(),
  updated_at                   timestamptz NOT NULL DEFAULT now(),
  version                      bigint NOT NULL DEFAULT 1,
  CONSTRAINT staff_cards_branch_fk FOREIGN KEY (organization_id, branch_id)
    REFERENCES app.branches (organization_id, id),
  CONSTRAINT staff_cards_staff_fk FOREIGN KEY (organization_id, staff_id)
    REFERENCES app.staff_members (organization_id, id),
  CONSTRAINT staff_cards_photo_fk FOREIGN KEY (organization_id, branch_id, photo_media_id, photo_purpose)
    REFERENCES app.media_objects (organization_id, branch_id, id, purpose),
  CONSTRAINT staff_cards_background_fk
    FOREIGN KEY (organization_id, branch_id, background_media_id, background_purpose)
    REFERENCES app.media_objects (organization_id, branch_id, id, purpose),
  CONSTRAINT staff_cards_hidden_by_fk FOREIGN KEY (organization_id, hidden_by_staff_id)
    REFERENCES app.staff_members (organization_id, id),
  CONSTRAINT staff_cards_photo_hidden_by_fk FOREIGN KEY (organization_id, photo_hidden_by_staff_id)
    REFERENCES app.staff_members (organization_id, id),
  CONSTRAINT staff_cards_background_hidden_by_fk FOREIGN KEY (organization_id, background_hidden_by_staff_id)
    REFERENCES app.staff_members (organization_id, id),
  CONSTRAINT staff_cards_org_branch_staff_key UNIQUE (organization_id, branch_id, staff_id),
  CONSTRAINT staff_cards_org_branch_id_key UNIQUE (organization_id, branch_id, id),
  CONSTRAINT staff_cards_bio_check CHECK (bio IS NULL OR char_length(btrim(bio)) BETWEEN 1 AND 1000),
  CONSTRAINT staff_cards_links_check CHECK (
    jsonb_typeof(social_links) = 'array' AND jsonb_array_length(social_links) <= 8),
  CONSTRAINT staff_cards_hidden_pair CHECK ((hidden_at IS NULL) = (hidden_by_staff_id IS NULL)),
  CONSTRAINT staff_cards_photo_hidden_pair CHECK ((photo_hidden_at IS NULL) = (photo_hidden_by_staff_id IS NULL)),
  CONSTRAINT staff_cards_background_hidden_pair CHECK (
    (background_hidden_at IS NULL) = (background_hidden_by_staff_id IS NULL)),
  CONSTRAINT staff_cards_version_check CHECK (version >= 1)
);
-- a file belongs to one slot
CREATE UNIQUE INDEX staff_cards_photo_media_key ON app.staff_cards (photo_media_id) WHERE photo_media_id IS NOT NULL;
CREATE UNIQUE INDEX staff_cards_background_media_key ON app.staff_cards (background_media_id)
  WHERE background_media_id IS NOT NULL;
CREATE INDEX staff_cards_staff_idx ON app.staff_cards (organization_id, staff_id);
CREATE INDEX staff_cards_hidden_by_idx ON app.staff_cards (organization_id, hidden_by_staff_id)
  WHERE hidden_by_staff_id IS NOT NULL;
CREATE INDEX staff_cards_photo_hidden_by_idx ON app.staff_cards (organization_id, photo_hidden_by_staff_id)
  WHERE photo_hidden_by_staff_id IS NOT NULL;
CREATE INDEX staff_cards_background_hidden_by_idx ON app.staff_cards (organization_id, background_hidden_by_staff_id)
  WHERE background_hidden_by_staff_id IS NOT NULL;

CREATE TRIGGER staff_cards_touch_version BEFORE UPDATE ON app.staff_cards
  FOR EACH ROW EXECUTE FUNCTION app.touch_version();
CREATE TRIGGER staff_cards_no_delete BEFORE DELETE ON app.staff_cards
  FOR EACH ROW EXECUTE FUNCTION app.deny_change();

-- Certificates ---------------------------------------------------------------------------------------------------------

CREATE TABLE app.staff_certificates (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id    uuid NOT NULL,
  branch_id          uuid NOT NULL,
  card_id            uuid NOT NULL,
  title              text NOT NULL,
  file_media_id      uuid NOT NULL,
  file_purpose       text GENERATED ALWAYS AS ('certificate_file'::text) STORED,
  preview_media_id   uuid NOT NULL,
  preview_purpose    text GENERATED ALWAYS AS ('certificate_preview'::text) STORED,
  position           integer NOT NULL,
  hidden_at          timestamptz,
  hidden_by_staff_id uuid,
  removed_at         timestamptz,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  version            bigint NOT NULL DEFAULT 1,
  CONSTRAINT staff_certificates_card_fk FOREIGN KEY (organization_id, branch_id, card_id)
    REFERENCES app.staff_cards (organization_id, branch_id, id),
  CONSTRAINT staff_certificates_file_fk FOREIGN KEY (organization_id, branch_id, file_media_id, file_purpose)
    REFERENCES app.media_objects (organization_id, branch_id, id, purpose),
  CONSTRAINT staff_certificates_preview_fk
    FOREIGN KEY (organization_id, branch_id, preview_media_id, preview_purpose)
    REFERENCES app.media_objects (organization_id, branch_id, id, purpose),
  CONSTRAINT staff_certificates_hidden_by_fk FOREIGN KEY (organization_id, hidden_by_staff_id)
    REFERENCES app.staff_members (organization_id, id),
  CONSTRAINT staff_certificates_title_check CHECK (char_length(btrim(title)) BETWEEN 1 AND 120),
  CONSTRAINT staff_certificates_position_check CHECK (position BETWEEN 1 AND 12),
  CONSTRAINT staff_certificates_hidden_pair CHECK ((hidden_at IS NULL) = (hidden_by_staff_id IS NULL)),
  -- live positions are unique per card; deferred, so one transaction may swap or renumber them
  CONSTRAINT staff_certificates_live_position_excl EXCLUDE USING btree (card_id WITH =, position WITH =)
    WHERE (removed_at IS NULL) DEFERRABLE INITIALLY DEFERRED,
  CONSTRAINT staff_certificates_version_check CHECK (version >= 1)
);
CREATE UNIQUE INDEX staff_certificates_file_media_key ON app.staff_certificates (file_media_id)
  WHERE removed_at IS NULL;
CREATE UNIQUE INDEX staff_certificates_preview_media_key ON app.staff_certificates (preview_media_id)
  WHERE removed_at IS NULL;
CREATE INDEX staff_certificates_card_idx ON app.staff_certificates (organization_id, branch_id, card_id);
CREATE INDEX staff_certificates_hidden_by_idx ON app.staff_certificates (organization_id, hidden_by_staff_id)
  WHERE hidden_by_staff_id IS NOT NULL;

CREATE TRIGGER staff_certificates_touch_version BEFORE UPDATE ON app.staff_certificates
  FOR EACH ROW EXECUTE FUNCTION app.touch_version();
CREATE TRIGGER staff_certificates_no_delete BEFORE DELETE ON app.staff_certificates
  FOR EACH ROW EXECUTE FUNCTION app.deny_change();

-- Branch profiles ------------------------------------------------------------------------------------------------------

-- No element of an array is null or repeated.
CREATE FUNCTION app.uuid_array_is_set(p_ids uuid[]) RETURNS boolean
LANGUAGE sql IMMUTABLE
SET search_path = ''
AS $$
  SELECT pg_catalog.count(*) = pg_catalog.count(x) AND pg_catalog.count(DISTINCT x) = pg_catalog.count(*)
    FROM pg_catalog.unnest(p_ids) AS x
$$;

CREATE TABLE app.branch_profiles (
  id                            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id               uuid NOT NULL,
  branch_id                     uuid NOT NULL,
  address_he                    text NOT NULL,
  address_en                    text NOT NULL,
  latitude                      numeric(9, 6),
  longitude                     numeric(9, 6),
  google_place_id               text,
  location_verified_by_staff_id uuid,
  location_verified_at          timestamptz,
  reception_phone_e164          text,
  customer_service_phone_e164   text,
  background_media_id           uuid,
  background_purpose            text GENERATED ALWAYS AS ('branch_background'::text) STORED,
  gallery_media_ids             uuid[] NOT NULL DEFAULT '{}',
  created_at                    timestamptz NOT NULL DEFAULT now(),
  updated_at                    timestamptz NOT NULL DEFAULT now(),
  version                       bigint NOT NULL DEFAULT 1,
  CONSTRAINT branch_profiles_branch_fk FOREIGN KEY (organization_id, branch_id)
    REFERENCES app.branches (organization_id, id),
  CONSTRAINT branch_profiles_org_branch_key UNIQUE (organization_id, branch_id),
  CONSTRAINT branch_profiles_branch_key UNIQUE (branch_id),
  CONSTRAINT branch_profiles_verified_by_fk FOREIGN KEY (organization_id, location_verified_by_staff_id)
    REFERENCES app.staff_members (organization_id, id),
  CONSTRAINT branch_profiles_background_fk
    FOREIGN KEY (organization_id, branch_id, background_media_id, background_purpose)
    REFERENCES app.media_objects (organization_id, branch_id, id, purpose),
  CONSTRAINT branch_profiles_address_he_check CHECK (char_length(btrim(address_he)) BETWEEN 1 AND 300),
  CONSTRAINT branch_profiles_address_en_check CHECK (char_length(btrim(address_en)) BETWEEN 1 AND 300),
  CONSTRAINT branch_profiles_latitude_check CHECK (latitude IS NULL OR latitude BETWEEN -90 AND 90),
  CONSTRAINT branch_profiles_longitude_check CHECK (longitude IS NULL OR longitude BETWEEN -180 AND 180),
  CONSTRAINT branch_profiles_coordinates_pair CHECK ((latitude IS NULL) = (longitude IS NULL)),
  -- a saved pin is always a verified pin: who and when are set exactly when the coordinates are
  CONSTRAINT branch_profiles_verified_with_coordinates CHECK (
    (latitude IS NULL) = (location_verified_at IS NULL)
    AND (latitude IS NULL) = (location_verified_by_staff_id IS NULL)),
  CONSTRAINT branch_profiles_place_id_check CHECK (
    google_place_id IS NULL OR char_length(btrim(google_place_id)) BETWEEN 1 AND 300),
  CONSTRAINT branch_profiles_reception_phone_check CHECK (
    reception_phone_e164 IS NULL OR reception_phone_e164 ~ '^\+[1-9][0-9]{1,14}$'),
  CONSTRAINT branch_profiles_service_phone_check CHECK (
    customer_service_phone_e164 IS NULL OR customer_service_phone_e164 ~ '^\+[1-9][0-9]{1,14}$'),
  CONSTRAINT branch_profiles_gallery_check CHECK (
    cardinality(gallery_media_ids) <= 8 AND app.uuid_array_is_set(gallery_media_ids)),
  CONSTRAINT branch_profiles_version_check CHECK (version >= 1)
);
CREATE UNIQUE INDEX branch_profiles_background_media_key ON app.branch_profiles (background_media_id)
  WHERE background_media_id IS NOT NULL;
CREATE INDEX branch_profiles_verified_by_idx ON app.branch_profiles (organization_id, location_verified_by_staff_id)
  WHERE location_verified_by_staff_id IS NOT NULL;

CREATE TRIGGER branch_profiles_touch_version BEFORE UPDATE ON app.branch_profiles
  FOR EACH ROW EXECUTE FUNCTION app.touch_version();
CREATE TRIGGER branch_profiles_no_delete BEFORE DELETE ON app.branch_profiles
  FOR EACH ROW EXECUTE FUNCTION app.deny_change();

-- Attach guard -------------------------------------------------------------------------------------------------------

-- A file in a slot is attached, of the slot's purpose, in the slot's branch and in no other live slot. The media row is
-- locked first, so two transactions that try to place one file serialize and the second sees the first's slot.
-- SECURITY DEFINER: it reads every slot table whatever the caller's row level security shows.
CREATE FUNCTION app.media_slot_check(p_org uuid, p_branch uuid, p_media uuid, p_purpose text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  m app.media_objects%ROWTYPE;
BEGIN
  SELECT * INTO m FROM app.media_objects o WHERE o.id = p_media FOR UPDATE;
  IF NOT FOUND OR m.organization_id <> p_org OR m.branch_id <> p_branch OR m.purpose <> p_purpose
     OR m.state <> 'attached' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'MEDIA_INVALID';
  END IF;
  IF EXISTS (SELECT 1 FROM app.staff_cards c WHERE c.photo_media_id = p_media OR c.background_media_id = p_media)
     OR EXISTS (SELECT 1 FROM app.staff_certificates k
                 WHERE k.removed_at IS NULL AND (k.file_media_id = p_media OR k.preview_media_id = p_media))
     OR EXISTS (SELECT 1 FROM app.branch_profiles p
                 WHERE p.background_media_id = p_media OR p.gallery_media_ids @> ARRAY[p_media]) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'MEDIA_INVALID';
  END IF;
END
$$;

-- Runs only for a slot that is new or changed, so an old row whose file was retired later still saves its other fields.
CREATE FUNCTION app.check_media_slots() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v uuid;
BEGIN
  IF TG_TABLE_NAME = 'staff_cards' THEN
    IF NEW.photo_media_id IS NOT NULL AND (TG_OP = 'INSERT' OR NEW.photo_media_id IS DISTINCT FROM OLD.photo_media_id) THEN
      PERFORM app.media_slot_check(NEW.organization_id, NEW.branch_id, NEW.photo_media_id, 'staff_photo');
    END IF;
    IF NEW.background_media_id IS NOT NULL
       AND (TG_OP = 'INSERT' OR NEW.background_media_id IS DISTINCT FROM OLD.background_media_id) THEN
      PERFORM app.media_slot_check(NEW.organization_id, NEW.branch_id, NEW.background_media_id, 'staff_background');
    END IF;
  ELSIF TG_TABLE_NAME = 'staff_certificates' THEN
    IF NEW.removed_at IS NULL THEN
      IF TG_OP = 'INSERT' OR NEW.file_media_id IS DISTINCT FROM OLD.file_media_id THEN
        PERFORM app.media_slot_check(NEW.organization_id, NEW.branch_id, NEW.file_media_id, 'certificate_file');
      END IF;
      IF TG_OP = 'INSERT' OR NEW.preview_media_id IS DISTINCT FROM OLD.preview_media_id THEN
        PERFORM app.media_slot_check(NEW.organization_id, NEW.branch_id, NEW.preview_media_id, 'certificate_preview');
      END IF;
    END IF;
  ELSE
    IF NEW.background_media_id IS NOT NULL
       AND (TG_OP = 'INSERT' OR NEW.background_media_id IS DISTINCT FROM OLD.background_media_id) THEN
      PERFORM app.media_slot_check(NEW.organization_id, NEW.branch_id, NEW.background_media_id, 'branch_background');
    END IF;
    FOREACH v IN ARRAY NEW.gallery_media_ids LOOP
      IF TG_OP = 'INSERT' OR v IS NULL OR NOT (v = ANY (OLD.gallery_media_ids)) THEN
        PERFORM app.media_slot_check(NEW.organization_id, NEW.branch_id, v, 'branch_gallery');
      END IF;
    END LOOP;
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER staff_cards_media_check BEFORE INSERT OR UPDATE ON app.staff_cards
  FOR EACH ROW EXECUTE FUNCTION app.check_media_slots();
CREATE TRIGGER staff_certificates_media_check BEFORE INSERT OR UPDATE ON app.staff_certificates
  FOR EACH ROW EXECUTE FUNCTION app.check_media_slots();
CREATE TRIGGER branch_profiles_media_check BEFORE INSERT OR UPDATE ON app.branch_profiles
  FOR EACH ROW EXECUTE FUNCTION app.check_media_slots();

-- The 13th live certificate of a card. The card row is locked first, so two concurrent adds serialize.
CREATE FUNCTION app.check_certificate_limit() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NEW.removed_at IS NULL THEN
    PERFORM 1 FROM app.staff_cards c WHERE c.id = NEW.card_id FOR UPDATE;
    IF (SELECT pg_catalog.count(*) FROM app.staff_certificates k
         WHERE k.card_id = NEW.card_id AND k.removed_at IS NULL) >= 12 THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'CERTIFICATE_LIMIT';
    END IF;
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER staff_certificates_limit BEFORE INSERT ON app.staff_certificates
  FOR EACH ROW EXECUTE FUNCTION app.check_certificate_limit();

-- Column guards ------------------------------------------------------------------------------------------------------
-- Each applies to the API role (not the import operator) and to the worker where stated; the owner role is exempt.

-- Which columns change, by whom. A file's path, purpose, type and uploader never change; the state only moves forward
-- (pending -> attached, attached -> retired, pending -> retired). The worker only marks rows removed.
CREATE FUNCTION app.guard_media_update() RETURNS trigger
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
CREATE TRIGGER media_objects_update_guard BEFORE UPDATE ON app.media_objects
  FOR EACH ROW EXECUTE FUNCTION app.guard_media_update();

-- Hiding is the manager's. The owner clears a hidden photo or background only by replacing the file in the same write.
-- The phone is switched on only by the card's owner (a manager may switch it off).
CREATE FUNCTION app.guard_staff_card() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_manager boolean := app.ctx_role() IS NOT DISTINCT FROM 'manager';
BEGIN
  IF current_user = 'app_api' AND session_user <> 'app_operator' THEN
    IF TG_OP = 'UPDATE' AND (NEW.id IS DISTINCT FROM OLD.id
                             OR NEW.organization_id IS DISTINCT FROM OLD.organization_id
                             OR NEW.branch_id IS DISTINCT FROM OLD.branch_id
                             OR NEW.staff_id IS DISTINCT FROM OLD.staff_id
                             OR NEW.created_at IS DISTINCT FROM OLD.created_at) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'FORBIDDEN';
    END IF;
    IF NOT v_manager THEN
      IF TG_OP = 'INSERT' THEN
        IF NEW.hidden_at IS NOT NULL OR NEW.photo_hidden_at IS NOT NULL OR NEW.background_hidden_at IS NOT NULL THEN
          RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'FORBIDDEN';
        END IF;
      ELSE
        IF NEW.hidden_at IS DISTINCT FROM OLD.hidden_at
           OR NEW.hidden_by_staff_id IS DISTINCT FROM OLD.hidden_by_staff_id THEN
          RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'FORBIDDEN';
        END IF;
        IF (NEW.photo_hidden_at IS DISTINCT FROM OLD.photo_hidden_at
            OR NEW.photo_hidden_by_staff_id IS DISTINCT FROM OLD.photo_hidden_by_staff_id)
           AND NOT (NEW.photo_hidden_at IS NULL AND NEW.photo_hidden_by_staff_id IS NULL
                    AND NEW.photo_media_id IS DISTINCT FROM OLD.photo_media_id) THEN
          RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'FORBIDDEN';
        END IF;
        IF (NEW.background_hidden_at IS DISTINCT FROM OLD.background_hidden_at
            OR NEW.background_hidden_by_staff_id IS DISTINCT FROM OLD.background_hidden_by_staff_id)
           AND NOT (NEW.background_hidden_at IS NULL AND NEW.background_hidden_by_staff_id IS NULL
                    AND NEW.background_media_id IS DISTINCT FROM OLD.background_media_id) THEN
          RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'FORBIDDEN';
        END IF;
      END IF;
    END IF;
    IF NEW.phone_visible AND (TG_OP = 'INSERT' OR NOT OLD.phone_visible)
       AND NEW.staff_id IS DISTINCT FROM app.actor_staff_id() THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'FORBIDDEN';
    END IF;
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER staff_cards_guard BEFORE INSERT OR UPDATE ON app.staff_cards
  FOR EACH ROW EXECUTE FUNCTION app.guard_staff_card();

-- Hiding a certificate is the manager's. A removed certificate is history: nothing on it changes.
CREATE FUNCTION app.guard_staff_certificate() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF current_user = 'app_api' AND session_user <> 'app_operator' THEN
    IF TG_OP = 'UPDATE' AND (OLD.removed_at IS NOT NULL
                             OR NEW.id IS DISTINCT FROM OLD.id
                             OR NEW.organization_id IS DISTINCT FROM OLD.organization_id
                             OR NEW.branch_id IS DISTINCT FROM OLD.branch_id
                             OR NEW.card_id IS DISTINCT FROM OLD.card_id
                             OR NEW.created_at IS DISTINCT FROM OLD.created_at) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'FORBIDDEN';
    END IF;
    IF app.ctx_role() IS DISTINCT FROM 'manager'
       AND ((TG_OP = 'INSERT' AND NEW.hidden_at IS NOT NULL)
            OR (TG_OP = 'UPDATE' AND (NEW.hidden_at IS DISTINCT FROM OLD.hidden_at
                                      OR NEW.hidden_by_staff_id IS DISTINCT FROM OLD.hidden_by_staff_id))) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'FORBIDDEN';
    END IF;
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER staff_certificates_guard BEFORE INSERT OR UPDATE ON app.staff_certificates
  FOR EACH ROW EXECUTE FUNCTION app.guard_staff_certificate();

CREATE FUNCTION app.guard_branch_profile() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF current_user = 'app_api' AND session_user <> 'app_operator'
     AND (NEW.id IS DISTINCT FROM OLD.id
          OR NEW.organization_id IS DISTINCT FROM OLD.organization_id
          OR NEW.branch_id IS DISTINCT FROM OLD.branch_id
          OR NEW.created_at IS DISTINCT FROM OLD.created_at) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'FORBIDDEN';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER branch_profiles_guard BEFORE UPDATE ON app.branch_profiles
  FOR EACH ROW EXECUTE FUNCTION app.guard_branch_profile();

-- Through the API a branch changes only its WhatsApp number (its names, status and time zone are not edited here).
CREATE FUNCTION app.guard_branch_update() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF current_user = 'app_api' AND session_user <> 'app_operator'
     AND (NEW.id IS DISTINCT FROM OLD.id
          OR NEW.organization_id IS DISTINCT FROM OLD.organization_id
          OR NEW.name_he IS DISTINCT FROM OLD.name_he
          OR NEW.name_en IS DISTINCT FROM OLD.name_en
          OR NEW.timezone IS DISTINCT FROM OLD.timezone
          OR NEW.status IS DISTINCT FROM OLD.status
          OR NEW.created_at IS DISTINCT FROM OLD.created_at) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'FORBIDDEN';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER branches_update_guard BEFORE UPDATE ON app.branches
  FOR EACH ROW EXECUTE FUNCTION app.guard_branch_update();

-- Row level security and grants --------------------------------------------------------------------------------------

ALTER TABLE app.media_objects ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.media_objects FORCE ROW LEVEL SECURITY;
ALTER TABLE app.staff_cards ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.staff_cards FORCE ROW LEVEL SECURITY;
ALTER TABLE app.staff_certificates ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.staff_certificates FORCE ROW LEVEL SECURITY;
ALTER TABLE app.branch_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.branch_profiles FORCE ROW LEVEL SECURITY;

-- no DELETE, no TRUNCATE
GRANT SELECT, INSERT, UPDATE ON app.media_objects, app.staff_cards, app.staff_certificates, app.branch_profiles
  TO app_api;

-- The card the actor owns, whatever role they act in (a certificate carries no staff id of its own).
CREATE FUNCTION app.actor_owns_card(p_card uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE(EXISTS (
    SELECT 1 FROM app.staff_cards c
     WHERE c.id = p_card
       AND c.organization_id = app.ctx_org() AND c.branch_id = app.ctx_branch()
       AND c.staff_id = app.actor_staff_id()), false)
$$;

-- Media: staff of the branch read every row; a member reads attached rows (an inactive member too, D098).
CREATE POLICY media_objects_select ON app.media_objects FOR SELECT TO app_api
  USING (organization_id = app.ctx_org() AND branch_id = app.ctx_branch()
         AND ((SELECT app.actor_is_staff())
              OR (state = 'attached' AND (SELECT app.actor_member_id()) IS NOT NULL)));
CREATE POLICY media_objects_insert ON app.media_objects FOR INSERT TO app_api
  WITH CHECK (organization_id = app.ctx_org() AND branch_id = app.ctx_branch()
              AND uploaded_by_account_id = (SELECT app.ctx_account())
              AND state = 'pending'
              AND (SELECT app.actor_is_staff(true)));
CREATE POLICY media_objects_update ON app.media_objects FOR UPDATE TO app_api
  USING (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND (SELECT app.actor_is_staff(true)))
  WITH CHECK (organization_id = app.ctx_org() AND branch_id = app.ctx_branch()
              AND (SELECT app.actor_is_staff(true)));

-- Cards and certificates: staff and members of the branch read; the owner or a manager writes.
CREATE POLICY staff_cards_select ON app.staff_cards FOR SELECT TO app_api
  USING (organization_id = app.ctx_org() AND branch_id = app.ctx_branch()
         AND ((SELECT app.actor_is_staff()) OR (SELECT app.actor_member_id()) IS NOT NULL));
CREATE POLICY staff_cards_insert ON app.staff_cards FOR INSERT TO app_api
  WITH CHECK (organization_id = app.ctx_org() AND branch_id = app.ctx_branch()
              AND (SELECT app.actor_is_staff(true))
              AND (staff_id = (SELECT app.actor_staff_id()) OR (SELECT app.actor_has_role('manager', true))));
CREATE POLICY staff_cards_update ON app.staff_cards FOR UPDATE TO app_api
  USING (organization_id = app.ctx_org() AND branch_id = app.ctx_branch()
         AND (SELECT app.actor_is_staff(true))
         AND (staff_id = (SELECT app.actor_staff_id()) OR (SELECT app.actor_has_role('manager', true))))
  WITH CHECK (organization_id = app.ctx_org() AND branch_id = app.ctx_branch()
              AND (SELECT app.actor_is_staff(true))
              AND (staff_id = (SELECT app.actor_staff_id()) OR (SELECT app.actor_has_role('manager', true))));

CREATE POLICY staff_certificates_select ON app.staff_certificates FOR SELECT TO app_api
  USING (organization_id = app.ctx_org() AND branch_id = app.ctx_branch()
         AND ((SELECT app.actor_is_staff()) OR (SELECT app.actor_member_id()) IS NOT NULL));
CREATE POLICY staff_certificates_insert ON app.staff_certificates FOR INSERT TO app_api
  WITH CHECK (organization_id = app.ctx_org() AND branch_id = app.ctx_branch()
              AND (SELECT app.actor_is_staff(true))
              AND ((SELECT app.actor_owns_card(card_id)) OR (SELECT app.actor_has_role('manager', true))));
CREATE POLICY staff_certificates_update ON app.staff_certificates FOR UPDATE TO app_api
  USING (organization_id = app.ctx_org() AND branch_id = app.ctx_branch()
         AND (SELECT app.actor_is_staff(true))
         AND ((SELECT app.actor_owns_card(card_id)) OR (SELECT app.actor_has_role('manager', true))))
  WITH CHECK (organization_id = app.ctx_org() AND branch_id = app.ctx_branch()
              AND (SELECT app.actor_is_staff(true))
              AND ((SELECT app.actor_owns_card(card_id)) OR (SELECT app.actor_has_role('manager', true))));

-- The branch page: staff and members read, managers write. (The signed-out read goes through the definer functions.)
CREATE POLICY branch_profiles_select ON app.branch_profiles FOR SELECT TO app_api
  USING (organization_id = app.ctx_org() AND branch_id = app.ctx_branch()
         AND ((SELECT app.actor_is_staff()) OR (SELECT app.actor_member_id()) IS NOT NULL));
CREATE POLICY branch_profiles_insert ON app.branch_profiles FOR INSERT TO app_api
  WITH CHECK (organization_id = app.ctx_org() AND branch_id = app.ctx_branch()
              AND (SELECT app.actor_has_role('manager', true)));
CREATE POLICY branch_profiles_update ON app.branch_profiles FOR UPDATE TO app_api
  USING (organization_id = app.ctx_org() AND branch_id = app.ctx_branch()
         AND (SELECT app.actor_has_role('manager', true)))
  WITH CHECK (organization_id = app.ctx_org() AND branch_id = app.ctx_branch()
              AND (SELECT app.actor_has_role('manager', true)));

-- The worker lists and marks removable files. It reads every branch, so its policies are unconditional; the column
-- grant and guard_media_update() limit what it can change to state = 'removed' and removed_at.
GRANT SELECT ON app.media_objects TO app_worker;
GRANT UPDATE (state, removed_at) ON app.media_objects TO app_worker;
CREATE POLICY media_objects_worker_select ON app.media_objects FOR SELECT TO app_worker USING (true);
CREATE POLICY media_objects_worker_update ON app.media_objects FOR UPDATE TO app_worker
  USING (true) WITH CHECK (true);

-- Public reads and the team list -------------------------------------------------------------------------------------
-- SECURITY DEFINER, STABLE, search_path = '': they return only fields meant for the page, and the public ones work with
-- no app.* setting at all (a caller that is not signed in).

CREATE FUNCTION app.public_branches()
RETURNS TABLE (branch_id uuid, name_he text, name_en text)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT b.id, b.name_he, b.name_en
    FROM app.branches b
    JOIN app.branch_profiles p ON p.organization_id = b.organization_id AND p.branch_id = b.id
   WHERE b.status = 'active'
   ORDER BY b.name_he, b.id
$$;

-- One row, or none for an unknown, inactive or profile-less branch. The gallery is a JSON array in gallery order.
CREATE FUNCTION app.public_branch_info(p_branch_id uuid)
RETURNS TABLE (
  branch_id uuid, name_he text, name_en text, address_he text, address_en text,
  latitude numeric, longitude numeric, google_place_id text,
  reception_phone_e164 text, customer_service_phone_e164 text, whatsapp_phone_e164 text,
  background_media_id uuid, background_object_path text, background_content_type text,
  background_byte_size integer, gallery jsonb)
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
           '[]'::pg_catalog.jsonb)
    FROM app.branches b
    JOIN app.branch_profiles p ON p.organization_id = b.organization_id AND p.branch_id = b.id
    LEFT JOIN app.media_objects bg ON bg.id = p.background_media_id AND bg.state = 'attached'
   WHERE b.id = p_branch_id AND b.status = 'active'
$$;

-- The branch's regular windows (weekday 0 = Sunday) and the special dates in [p_from, p_to] with their windows. A closed
-- special date has one row with no times. The internal reason text is never returned.
CREATE FUNCTION app.public_branch_hours(p_branch_id uuid, p_from date, p_to date)
RETURNS TABLE (kind text, weekday integer, local_date date, closed boolean, local_start time, local_end time)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT * FROM (
    SELECT 'regular'::text AS kind, h.weekday::integer AS weekday, NULL::date AS local_date, false AS closed,
           h.local_start AS local_start, h.local_end AS local_end
      FROM app.branch_opening_hours h
      JOIN app.branches b ON b.organization_id = h.organization_id AND b.id = h.branch_id
      JOIN app.branch_profiles p ON p.organization_id = b.organization_id AND p.branch_id = b.id
     WHERE b.id = p_branch_id AND b.status = 'active'
    UNION ALL
    SELECT 'special'::text, pg_catalog.date_part('dow', s.local_date)::integer, s.local_date, s.closed,
           w.local_start, w.local_end
      FROM app.branch_special_hours s
      JOIN app.branches b ON b.organization_id = s.organization_id AND b.id = s.branch_id
      JOIN app.branch_profiles p ON p.organization_id = b.organization_id AND p.branch_id = b.id
      LEFT JOIN app.branch_special_hour_windows w
        ON w.organization_id = s.organization_id AND w.branch_id = s.branch_id AND w.special_hours_id = s.id
           AND NOT s.closed
     WHERE b.id = p_branch_id AND b.status = 'active' AND s.local_date BETWEEN p_from AND p_to
  ) x
  ORDER BY x.kind, x.local_date, x.weekday, x.local_start
$$;

-- Signed-in actors of the branch (staff of any role, members including inactive ones, D098) see who has a card to open:
-- staff with a live trainer or consultant grant in the context branch.
CREATE FUNCTION app.branch_team()
RETURNS TABLE (staff_id uuid, display_name text, roles text[])
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT sm.id, sm.display_name, pg_catalog.array_agg(DISTINCT g.role ORDER BY g.role)
    FROM app.staff_role_grants g
    JOIN app.staff_members sm ON sm.organization_id = g.organization_id AND sm.id = g.staff_id
   WHERE app.actor_session_ok()
     AND (app.actor_is_staff() OR app.actor_member_id() IS NOT NULL)
     AND g.organization_id = app.ctx_org() AND g.branch_id = app.ctx_branch()
     AND g.role IN ('trainer', 'consultant') AND g.revoked_at IS NULL AND g.can_read
     AND sm.state = 'active'
   GROUP BY sm.id, sm.display_name
   ORDER BY sm.display_name, sm.id
$$;

-- The owner's verified phone, while the card in the context branch shows it (D207); null otherwise.
CREATE FUNCTION app.staff_card_phone(p_staff_id uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT a.verified_phone_e164
    FROM app.staff_cards c
    JOIN app.staff_members sm ON sm.organization_id = c.organization_id AND sm.id = c.staff_id
    JOIN app.app_accounts a ON a.id = sm.account_id
   WHERE app.actor_session_ok()
     AND (app.actor_is_staff() OR app.actor_member_id() IS NOT NULL)
     AND c.organization_id = app.ctx_org() AND c.branch_id = app.ctx_branch()
     AND c.staff_id = p_staff_id AND c.phone_visible
$$;

-- Files the worker may remove: retired rows, and uploads never attached within 24 hours. Rows are locked so two worker
-- passes do not take the same ones. SECURITY INVOKER: the worker's own grants and policies apply. Worker sessions only:
-- the guard checks the login role, like app.worker_lock_appointment (app_api holds EXECUTE on every app function and is
-- refused here).
CREATE FUNCTION app.media_cleanup_candidates(p_limit integer)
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
   WHERE m.state = 'retired'
      OR (m.state = 'pending' AND m.created_at < pg_catalog.now() - interval '24 hours')
   ORDER BY m.created_at, m.id
   LIMIT p_limit
   FOR UPDATE OF m SKIP LOCKED;
END
$$;

-- Function privileges ------------------------------------------------------------------------------------------------

REVOKE ALL ON FUNCTION app.uuid_array_is_set(uuid[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.uuid_array_is_set(uuid[]) TO app_api;
REVOKE ALL ON FUNCTION app.media_slot_check(uuid, uuid, uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.media_slot_check(uuid, uuid, uuid, text) TO app_api;
REVOKE ALL ON FUNCTION app.check_media_slots() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.check_media_slots() TO app_api;
REVOKE ALL ON FUNCTION app.check_certificate_limit() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.check_certificate_limit() TO app_api;
REVOKE ALL ON FUNCTION app.guard_media_update() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.guard_media_update() TO app_api, app_worker;
REVOKE ALL ON FUNCTION app.guard_staff_card() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.guard_staff_card() TO app_api;
REVOKE ALL ON FUNCTION app.guard_staff_certificate() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.guard_staff_certificate() TO app_api;
REVOKE ALL ON FUNCTION app.guard_branch_profile() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.guard_branch_profile() TO app_api;
REVOKE ALL ON FUNCTION app.guard_branch_update() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.guard_branch_update() TO app_api;
REVOKE ALL ON FUNCTION app.actor_owns_card(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.actor_owns_card(uuid) TO app_api;
REVOKE ALL ON FUNCTION app.public_branches() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.public_branches() TO app_api;
REVOKE ALL ON FUNCTION app.public_branch_info(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.public_branch_info(uuid) TO app_api;
REVOKE ALL ON FUNCTION app.public_branch_hours(uuid, date, date) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.public_branch_hours(uuid, date, date) TO app_api;
REVOKE ALL ON FUNCTION app.branch_team() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.branch_team() TO app_api;
REVOKE ALL ON FUNCTION app.staff_card_phone(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.staff_card_phone(uuid) TO app_api;
REVOKE ALL ON FUNCTION app.media_cleanup_candidates(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.media_cleanup_candidates(integer) TO app_worker, app_api;
