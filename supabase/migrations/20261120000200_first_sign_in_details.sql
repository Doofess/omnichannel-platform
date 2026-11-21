-- L25, L27 (D464-D468, D473): the first-sign-in details form.
-- * every person row gets a gender, a birth date and an email (staff also a home address), each with a CHECK; the form of
--   address now follows the gender (a trigger keeps the record's and the bound accounts' form equal to it);
-- * names become optional at registration (D466): both may be null on a new row, display_name is null then, and name_in
--   falls back to "ללא שם" / "No name yet". An update may not clear both names of a row that had one (NAME_REQUIRED);
-- * the member photo: a slot on member_records with the new purposes member_photo and member_photo_small, and policies
--   that let a member upload their own photo and keep other members' photo rows from other members;
-- * members.register narrows to receptionist, branch, vice and area manager and chain admin (D466);
-- * the self-service writers (set_my_details, set_my_contact), their reader (me_details), the staff writer of a member's
--   gender and birth date (set_member_details) and the member's own photo writer (set_member_photo);
-- * the guard that keeps a client's email and a staff member's email and home address with that person (D467);
-- * the branch reception phone is gone (D411 retired it; nothing reads it).
-- Lock order of the writers below: the account row, then member_records, then customers or staff_members.

-- 1. Columns and their checks ------------------------------------------------------------------------------------------
-- "Not in the future" depends on the clock, so it lives in the functions and the API, not in a CHECK.

ALTER TABLE app.customers
  ADD COLUMN gender     text,
  ADD COLUMN birth_date date,
  ADD COLUMN email      text,
  ADD CONSTRAINT customers_gender_check
    CHECK (gender IS NULL OR gender IN ('male', 'female', 'other', 'prefer_not_to_say')),
  ADD CONSTRAINT customers_birth_date_check
    CHECK (birth_date IS NULL OR birth_date >= DATE '1900-01-01'),
  ADD CONSTRAINT customers_email_check
    CHECK (email IS NULL OR (email = btrim(email) AND char_length(email) <= 254 AND email ~ '^[^\s@]+@[^\s@]+\.[^\s@]+$'));

ALTER TABLE app.staff_members
  ADD COLUMN gender       text,
  ADD COLUMN birth_date   date,
  ADD COLUMN email        text,
  ADD COLUMN home_address text,
  ADD CONSTRAINT staff_members_gender_check
    CHECK (gender IS NULL OR gender IN ('male', 'female', 'other', 'prefer_not_to_say')),
  ADD CONSTRAINT staff_members_birth_date_check
    CHECK (birth_date IS NULL OR birth_date >= DATE '1900-01-01'),
  ADD CONSTRAINT staff_members_email_check
    CHECK (email IS NULL OR (email = btrim(email) AND char_length(email) <= 254 AND email ~ '^[^\s@]+@[^\s@]+\.[^\s@]+$')),
  ADD CONSTRAINT staff_members_home_address_check
    CHECK (home_address IS NULL OR (home_address = btrim(home_address) AND char_length(home_address) BETWEEN 2 AND 200));

-- The account's own flag: set when the person has been through the details form.
ALTER TABLE app.app_accounts ADD COLUMN details_confirmed_at timestamptz;

-- The import template v3 (D468) carries the same three columns. They stay out of import_rows_state_data_check: applied v1
-- and v2 rows have none, and the importer's validation (not a CHECK) refuses a v3 row without gender or birth date.
ALTER TABLE app.import_rows
  ADD COLUMN gender     text,
  ADD COLUMN birth_date date,
  ADD COLUMN email      text,
  ADD CONSTRAINT import_rows_gender_check
    CHECK (gender IS NULL OR gender IN ('male', 'female', 'other', 'prefer_not_to_say')),
  ADD CONSTRAINT import_rows_birth_date_check
    CHECK (birth_date IS NULL OR birth_date >= DATE '1900-01-01'),
  ADD CONSTRAINT import_rows_email_check
    CHECK (email IS NULL OR (email = btrim(email) AND char_length(email) <= 254 AND email ~ '^[^\s@]+@[^\s@]+\.[^\s@]+$'));

-- 2. Backfill (ruling 4): masculine becomes male, feminine becomes female; prefer_not_to_say and null stay unset, and the
-- person picks at the form. The touch-version triggers are off for these two statements (as in 20261117000100), so no
-- version or updated_at changes; the gender triggers of step 3 do not exist yet.
ALTER TABLE app.customers DISABLE TRIGGER customers_touch_version;
UPDATE app.customers
   SET gender = CASE form_of_address WHEN 'masculine' THEN 'male' WHEN 'feminine' THEN 'female' END
 WHERE gender IS NULL AND form_of_address IN ('masculine', 'feminine');
ALTER TABLE app.customers ENABLE TRIGGER customers_touch_version;

ALTER TABLE app.staff_members DISABLE TRIGGER staff_members_touch_version;
UPDATE app.staff_members
   SET gender = CASE form_of_address WHEN 'masculine' THEN 'male' WHEN 'feminine' THEN 'female' END
 WHERE gender IS NULL AND form_of_address IN ('masculine', 'feminine');
ALTER TABLE app.staff_members ENABLE TRIGGER staff_members_touch_version;

-- 3. The form of address follows the gender ----------------------------------------------------------------------------
-- male reads masculine, female feminine, other and prefer_not_to_say the slash form (D464). A null gender gives null; the
-- sync trigger leaves an existing form alone in that case.
CREATE FUNCTION app.form_for_gender(p_gender text) RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE
SET search_path = ''
AS $$
  SELECT CASE p_gender
           WHEN 'male' THEN 'masculine'
           WHEN 'female' THEN 'feminine'
           WHEN 'other' THEN 'prefer_not_to_say'
           WHEN 'prefer_not_to_say' THEN 'prefer_not_to_say'
         END
$$;
REVOKE ALL ON FUNCTION app.form_for_gender(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.form_for_gender(text) TO app_api;

-- BEFORE: the record's own form_of_address.
CREATE FUNCTION app.person_gender_sync() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF NEW.gender IS NOT NULL THEN
    NEW.form_of_address := app.form_for_gender(NEW.gender);
  END IF;
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION app.person_gender_sync() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.person_gender_sync() TO app_api;

CREATE TRIGGER person_gender_sync BEFORE INSERT OR UPDATE OF gender ON app.customers
  FOR EACH ROW EXECUTE FUNCTION app.person_gender_sync();
CREATE TRIGGER person_gender_sync BEFORE INSERT OR UPDATE OF gender ON app.staff_members
  FOR EACH ROW EXECUTE FUNCTION app.person_gender_sync();

-- AFTER: the accounts bound to the record (a staff row's account_id, or the accounts with a live binding to a member record
-- of the customer) take the same form, so notice_subject_form, the inbox and the worker keep reading form_of_address.
-- SECURITY DEFINER: the caller (a staff member editing another person) has no right on app_accounts.
CREATE FUNCTION app.account_form_follow() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF TG_TABLE_NAME = 'staff_members' THEN
    IF NEW.account_id IS NOT NULL THEN
      UPDATE app.app_accounts a
         SET form_of_address = NEW.form_of_address
       WHERE a.id = NEW.account_id AND a.form_of_address IS DISTINCT FROM NEW.form_of_address;
    END IF;
  ELSE
    UPDATE app.app_accounts a
       SET form_of_address = NEW.form_of_address
     WHERE a.form_of_address IS DISTINCT FROM NEW.form_of_address
       AND a.id IN (SELECT b.account_id
                      FROM app.member_auth_bindings b
                      JOIN app.member_records m
                        ON m.organization_id = b.organization_id AND m.branch_id = b.branch_id AND m.id = b.member_id
                     WHERE b.revoked_at IS NULL
                       AND m.organization_id = NEW.organization_id AND m.customer_id = NEW.id);
  END IF;
  RETURN NULL;
END
$$;
REVOKE ALL ON FUNCTION app.account_form_follow() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.account_form_follow() TO app_api;

CREATE TRIGGER account_form_follow AFTER INSERT OR UPDATE OF gender ON app.customers
  FOR EACH ROW WHEN (NEW.gender IS NOT NULL) EXECUTE FUNCTION app.account_form_follow();
CREATE TRIGGER account_form_follow AFTER INSERT OR UPDATE OF gender ON app.staff_members
  FOR EACH ROW WHEN (NEW.gender IS NOT NULL) EXECUTE FUNCTION app.account_form_follow();

-- 4. Optional names (D466) ---------------------------------------------------------------------------------------------
-- The two *_name_present checks go, and display_name may be null. The *_display_name_nonblank checks stay: a CHECK passes
-- on null.
ALTER TABLE app.customers DROP CONSTRAINT customers_name_present;
ALTER TABLE app.staff_members DROP CONSTRAINT staff_members_name_present;
ALTER TABLE app.customers ALTER COLUMN display_name DROP NOT NULL;
ALTER TABLE app.staff_members ALTER COLUMN display_name DROP NOT NULL;

-- An insert that gives neither name still has a legacy display_name placed by its letters. display_name then follows the
-- names alone. An update that leaves both names null on a row that had one is refused with the bare code NAME_REQUIRED
-- (P0001, which the API maps); a row that never had a name can be updated freely.
CREATE OR REPLACE FUNCTION app.person_names_sync() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_name text;
BEGIN
  IF TG_OP = 'INSERT' AND NEW.name_he IS NULL AND NEW.name_en IS NULL AND NEW.display_name IS NOT NULL THEN
    v_name := pg_catalog.btrim(NEW.display_name);
    IF v_name ~ '[א-ת]' THEN
      NEW.name_he := v_name;
    ELSE
      NEW.name_en := v_name;
    END IF;
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.name_he IS NULL AND NEW.name_en IS NULL
     AND (OLD.name_he IS NOT NULL OR OLD.name_en IS NOT NULL) THEN
    RAISE EXCEPTION 'NAME_REQUIRED';
  END IF;
  NEW.display_name := COALESCE(NEW.name_he, NEW.name_en);
  RETURN NEW;
END
$$;

-- The reader falls back when a person has no name (shown_name calls it, so the viewer-facing reads follow).
CREATE OR REPLACE FUNCTION app.name_in(p_he text, p_en text, p_lang text) RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE
SET search_path = ''
AS $$
  SELECT COALESCE(CASE WHEN p_lang = 'en' THEN COALESCE(p_en, p_he) ELSE COALESCE(p_he, p_en) END,
                  CASE WHEN p_lang = 'en' THEN 'No name yet' ELSE 'ללא שם' END)
$$;

-- app.desk_requests_open() as in 20261117000100 (lines 393-438), except that a name is shown only when the request has a
-- member or staff row behind it: its LEFT JOINs give null names for "no such person", and name_in's fallback would now print
-- "No name yet" for them.
CREATE OR REPLACE FUNCTION app.desk_requests_open()
 RETURNS TABLE(id uuid, phone_e164 text, requested_at timestamp with time zone, member_id uuid, member_name text, staff_id uuid, staff_name text, version bigint, kind text, client text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_role text := app.ctx_role();
BEGIN
  IF v_role IS NULL
     OR NOT EXISTS (SELECT 1 FROM app.role_permissions rp WHERE rp.role = v_role AND rp.permission = 'members.desk_verify')
     OR NOT app.actor_has_role(v_role) THEN
    RAISE EXCEPTION 'STAFF_GRANT_REQUIRED';
  END IF;
  RETURN QUERY
  SELECT r.id, r.phone_e164, r.created_at, m.id,
         CASE WHEN m.id IS NOT NULL THEN app.shown_name(c.name_he, c.name_en) END,
         s.id,
         CASE WHEN s.id IS NOT NULL THEN app.shown_name(s.name_he, s.name_en) END,
         r.version, r.kind, r.client
    FROM app.desk_verification_requests r
    LEFT JOIN app.phone_registry rg
           ON rg.organization_id = r.organization_id AND rg.branch_id = r.branch_id AND rg.phone_e164 = r.phone_e164
    LEFT JOIN app.member_records m
           ON m.organization_id = rg.organization_id AND m.branch_id = rg.branch_id AND m.id = rg.member_id
          AND m.admission_state = 'registered'
    LEFT JOIN app.customers c ON c.organization_id = m.organization_id AND c.id = m.customer_id
    LEFT JOIN LATERAL (
      SELECT sm.id, sm.name_he, sm.name_en
        FROM app.staff_members sm
       WHERE sm.organization_id = r.organization_id
         AND sm.phone_e164 = r.phone_e164
         AND sm.state IN ('active', 'invited')
         AND EXISTS (SELECT 1 FROM app.staff_role_grants g
                      WHERE g.organization_id = sm.organization_id AND g.branch_id = r.branch_id
                        AND g.staff_id = sm.id AND g.revoked_at IS NULL)
       ORDER BY sm.id
       LIMIT 1
    ) s ON true
   WHERE r.organization_id = app.ctx_org()
     AND r.branch_id = app.ctx_branch()
     AND r.kind = 'sign_in'
     AND r.state = 'open'
     AND r.created_at > pg_catalog.now() - interval '24 hours'
   ORDER BY r.created_at, r.id;
END
$function$;

-- 5. The member photo slot ---------------------------------------------------------------------------------------------
-- The closed purpose list gains member_photo and its small version (D429), as 20261116000200 added the others.
ALTER TABLE app.media_objects DROP CONSTRAINT media_objects_purpose_check;
ALTER TABLE app.media_objects ADD CONSTRAINT media_objects_purpose_check CHECK (purpose IN
  ('staff_photo', 'staff_background', 'certificate_file', 'certificate_preview', 'branch_background',
   'branch_gallery', 'staff_photo_small', 'staff_background_small', 'branch_background_small',
   'branch_gallery_small', 'member_photo', 'member_photo_small'));

-- The slot belongs to the member record of one branch. A constant purpose is part of the composite foreign key, as for
-- staff_cards_photo_fk, so a row of another purpose or another branch cannot sit in it. Unlike staff_cards it is an
-- ordinary defaulted column with a CHECK, not a generated one: a generated column is null in NEW inside a BEFORE trigger,
-- and the whole-row guards on member_records (guard_import_member_update and the manager-column guards, which compare
-- to_jsonb(NEW) with to_jsonb(OLD)) would then see every update as a change to it.
ALTER TABLE app.member_records
  ADD COLUMN photo_media_id uuid,
  ADD COLUMN photo_purpose  text NOT NULL DEFAULT 'member_photo',
  ADD CONSTRAINT member_records_photo_purpose_check CHECK (photo_purpose = 'member_photo'),
  ADD CONSTRAINT member_records_photo_fk FOREIGN KEY (organization_id, branch_id, photo_media_id, photo_purpose)
    REFERENCES app.media_objects (organization_id, branch_id, id, purpose);
-- a file belongs to one slot
CREATE UNIQUE INDEX member_records_photo_media_key ON app.member_records (photo_media_id)
  WHERE photo_media_id IS NOT NULL;

-- media_slot_check (20261025000300) with the member slot added to its in-use test; the rest is unchanged.
CREATE OR REPLACE FUNCTION app.media_slot_check(p_org uuid, p_branch uuid, p_media uuid, p_purpose text) RETURNS void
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
                 WHERE p.background_media_id = p_media OR p.gallery_media_ids @> ARRAY[p_media])
     OR EXISTS (SELECT 1 FROM app.member_records r WHERE r.photo_media_id = p_media) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'MEDIA_INVALID';
  END IF;
END
$$;

-- The media policies. A member uploads and updates their own member photo rows (and their small versions) and reads them
-- while they are theirs; no other member's member_photo row is readable by a member, attached or not. Staff of the branch
-- read every row, as before. Staff insert and update as before. Everything else a member reads is as before: attached
-- rows of the other purposes. Uncorrelated (SELECT ...) wrappers, so each helper runs once per statement.
DROP POLICY media_objects_select ON app.media_objects;
CREATE POLICY media_objects_select ON app.media_objects FOR SELECT TO app_api
  USING (organization_id = app.ctx_org() AND branch_id = app.ctx_branch()
         AND ((SELECT app.actor_is_staff())
              OR ((SELECT app.actor_member_id()) IS NOT NULL
                  AND ((state = 'attached' AND purpose NOT IN ('member_photo', 'member_photo_small'))
                       OR (purpose IN ('member_photo', 'member_photo_small')
                           AND uploaded_by_account_id = (SELECT app.ctx_account()))))));

DROP POLICY media_objects_insert ON app.media_objects;
CREATE POLICY media_objects_insert ON app.media_objects FOR INSERT TO app_api
  WITH CHECK (organization_id = app.ctx_org() AND branch_id = app.ctx_branch()
              AND uploaded_by_account_id = (SELECT app.ctx_account())
              AND state = 'pending'
              AND ((SELECT app.actor_is_staff(true))
                   OR (purpose IN ('member_photo', 'member_photo_small')
                       AND (SELECT app.actor_member_id()) IS NOT NULL)));

DROP POLICY media_objects_update ON app.media_objects;
CREATE POLICY media_objects_update ON app.media_objects FOR UPDATE TO app_api
  USING (organization_id = app.ctx_org() AND branch_id = app.ctx_branch()
         AND ((SELECT app.actor_is_staff(true))
              OR (purpose IN ('member_photo', 'member_photo_small')
                  AND uploaded_by_account_id = (SELECT app.ctx_account())
                  AND (SELECT app.actor_member_id()) IS NOT NULL)))
  WITH CHECK (organization_id = app.ctx_org() AND branch_id = app.ctx_branch()
              AND ((SELECT app.actor_is_staff(true))
                   OR (purpose IN ('member_photo', 'member_photo_small')
                       AND uploaded_by_account_id = (SELECT app.ctx_account())
                       AND (SELECT app.actor_member_id()) IS NOT NULL)));

-- 6. members.register narrows (D466) -----------------------------------------------------------------------------------
-- Registering a client belongs to receptionists and the manager family except the fitness manager. The trainer, consultant
-- and fitness manager rows go; the three insert policies of the registration tables now ask for the permission, as
-- customer_numbers_insert already does (20261101000400). The existing conditions of each policy are kept as they were.
-- The local seed, the demo setup and the branch-setup CLI run as the owner and bypass RLS; the import has its own
-- *_import_insert arms. The demo organizations' trainer (20261107000700, 20261107000800) no longer holds members.register
-- either: it cannot register numbers any more, which is the stricter state those notes wanted.
DELETE FROM app.role_permissions
 WHERE permission = 'members.register' AND role IN ('trainer', 'consultant', 'fitness_manager');

ALTER POLICY customers_insert ON app.customers
  WITH CHECK (organization_id = app.ctx_org()
              AND (SELECT app.actor_is_staff(true))
              AND (SELECT app.actor_can('members.register')));

ALTER POLICY member_records_insert ON app.member_records
  WITH CHECK (organization_id = app.ctx_org()
              AND branch_id = app.ctx_branch()
              AND (SELECT app.actor_is_staff(true))
              AND (SELECT app.actor_can('members.register'))
              AND (NOT active OR app.ctx_role() = 'operator')
              AND import_row_id IS NULL);

ALTER POLICY phone_registry_insert ON app.phone_registry
  WITH CHECK (organization_id = app.ctx_org()
              AND branch_id = app.ctx_branch()
              AND (SELECT app.actor_is_staff(true))
              AND (SELECT app.actor_can('members.register'))
              AND import_row_id IS NULL);

-- 7. The import arm of customers admits a gender-driven form of address (D468). It used to demand a null one; now the form
-- is null or the one the gender gives (the BEFORE trigger sets it from the gender anyway).
ALTER POLICY customers_import_insert ON app.customers
  WITH CHECK ((SELECT app.import_applying())
              AND organization_id = (SELECT app.ctx_org())
              AND (form_of_address IS NULL OR form_of_address = app.form_for_gender(gender)));

-- 8. Table grants -------------------------------------------------------------------------------------------------------
-- None are new. app_api already holds table-level SELECT, INSERT and UPDATE on both person tables, so the new columns are
-- covered and the existing update policies scope them; self-service writes go through the definer functions below.
-- app_worker holds column grants only, and gets none of the new columns (it reads form_of_address, which the trigger keeps).

-- 9. Functions ----------------------------------------------------------------------------------------------------------

-- The person behind the account, for the details form and Settings: the staff row (first by id) when the account has an
-- active one, else the customer of the first live member binding, else null. Readable while the account is recovery-locked,
-- like me_branches(); the session fence is the same.
CREATE FUNCTION app.me_details() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_account   uuid := app.ctx_account();
  v_session   uuid := app.ctx_session();
  v_confirmed boolean;
  v_result    jsonb;
BEGIN
  IF v_account IS NULL OR v_session IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED';
  END IF;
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

  SELECT a.details_confirmed_at IS NOT NULL INTO v_confirmed FROM app.app_accounts a WHERE a.id = v_account;

  SELECT pg_catalog.jsonb_build_object(
           'kind', 'staff', 'name_he', sm.name_he, 'name_en', sm.name_en, 'gender', sm.gender,
           'birth_date', sm.birth_date, 'email', sm.email, 'home_address', sm.home_address,
           'confirmed', v_confirmed)
    INTO v_result
    FROM app.staff_members sm
   WHERE sm.account_id = v_account AND sm.state = 'active'
   ORDER BY sm.id
   LIMIT 1;
  IF v_result IS NOT NULL THEN
    RETURN v_result;
  END IF;

  SELECT pg_catalog.jsonb_build_object(
           'kind', 'member', 'name_he', c.name_he, 'name_en', c.name_en, 'gender', c.gender,
           'birth_date', c.birth_date, 'email', c.email, 'home_address', NULL::text,
           'confirmed', v_confirmed)
    INTO v_result
    FROM app.member_auth_bindings b
    JOIN app.member_records m
      ON m.organization_id = b.organization_id AND m.branch_id = b.branch_id AND m.id = b.member_id
    JOIN app.customers c ON c.organization_id = m.organization_id AND c.id = m.customer_id
   WHERE b.account_id = v_account AND b.revoked_at IS NULL
   ORDER BY b.bound_at, b.id
   LIMIT 1;
  RETURN v_result;
END
$$;
REVOKE ALL ON FUNCTION app.me_details() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.me_details() TO app_api;

-- The details form (D464): writes every live customer of the account's member bindings and every active staff row of the
-- account (ruling 2), a home address to staff rows only, sets details_confirmed_at and returns the account's new version.
-- A first form (details_confirmed_at null, read under the account lock) overwrites every record. A reopened form (confirmed
-- once, a record lacks a detail) only fills what is empty: name_he, name_en, gender and birth_date keep the value a record
-- has (COALESCE of the stored value and the parameter), while email and the home address stay the person's own to change.
-- The reopened gender is written by a statement of its own that reaches only rows without a gender, so a record that keeps
-- its gender fires neither gender trigger; a record that gains one moves the account's form of address as usual.
-- Not audited (ruling 8). A birth date after today in Asia/Jerusalem is DETAILS_INVALID; the other values meet the CHECKs.
CREATE FUNCTION app.set_my_details(p_name_he text, p_name_en text, p_gender text, p_birth_date date, p_email text,
                                   p_home_address text)
RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_account   uuid := app.ctx_account();
  v_today     date := (pg_catalog.now() AT TIME ZONE 'Asia/Jerusalem')::date;
  v_confirmed boolean;
  v_version   bigint;
BEGIN
  IF v_account IS NULL OR NOT app.actor_session_ok() THEN
    RAISE EXCEPTION 'UNAUTHENTICATED';
  END IF;
  IF p_birth_date IS NOT NULL AND p_birth_date > v_today THEN
    RAISE EXCEPTION 'DETAILS_INVALID';
  END IF;

  -- The account row first (lock order), then the person rows.
  SELECT a.details_confirmed_at IS NOT NULL INTO v_confirmed FROM app.app_accounts a WHERE a.id = v_account FOR UPDATE;
  IF NOT EXISTS (SELECT 1 FROM app.staff_members sm WHERE sm.account_id = v_account AND sm.state = 'active')
     AND NOT EXISTS (SELECT 1 FROM app.member_auth_bindings b WHERE b.account_id = v_account AND b.revoked_at IS NULL) THEN
    RAISE EXCEPTION 'NOT_FOUND';
  END IF;

  IF v_confirmed THEN
    UPDATE app.customers c
       SET name_he = COALESCE(c.name_he, p_name_he), name_en = COALESCE(c.name_en, p_name_en),
           birth_date = COALESCE(c.birth_date, p_birth_date), email = p_email
      FROM (SELECT DISTINCT m.organization_id, m.customer_id
              FROM app.member_auth_bindings b
              JOIN app.member_records m
                ON m.organization_id = b.organization_id AND m.branch_id = b.branch_id AND m.id = b.member_id
             WHERE b.account_id = v_account AND b.revoked_at IS NULL) t
     WHERE c.organization_id = t.organization_id AND c.id = t.customer_id;

    UPDATE app.customers c
       SET gender = p_gender
      FROM (SELECT DISTINCT m.organization_id, m.customer_id
              FROM app.member_auth_bindings b
              JOIN app.member_records m
                ON m.organization_id = b.organization_id AND m.branch_id = b.branch_id AND m.id = b.member_id
             WHERE b.account_id = v_account AND b.revoked_at IS NULL) t
     WHERE c.organization_id = t.organization_id AND c.id = t.customer_id
       AND c.gender IS NULL AND p_gender IS NOT NULL;

    UPDATE app.staff_members sm
       SET name_he = COALESCE(sm.name_he, p_name_he), name_en = COALESCE(sm.name_en, p_name_en),
           birth_date = COALESCE(sm.birth_date, p_birth_date), email = p_email, home_address = p_home_address
     WHERE sm.account_id = v_account AND sm.state = 'active';

    UPDATE app.staff_members sm
       SET gender = p_gender
     WHERE sm.account_id = v_account AND sm.state = 'active' AND sm.gender IS NULL AND p_gender IS NOT NULL;
  ELSE
    UPDATE app.customers c
       SET name_he = p_name_he, name_en = p_name_en, gender = p_gender, birth_date = p_birth_date, email = p_email
      FROM (SELECT DISTINCT m.organization_id, m.customer_id
              FROM app.member_auth_bindings b
              JOIN app.member_records m
                ON m.organization_id = b.organization_id AND m.branch_id = b.branch_id AND m.id = b.member_id
             WHERE b.account_id = v_account AND b.revoked_at IS NULL) t
     WHERE c.organization_id = t.organization_id AND c.id = t.customer_id;

    UPDATE app.staff_members sm
       SET name_he = p_name_he, name_en = p_name_en, gender = p_gender, birth_date = p_birth_date, email = p_email,
           home_address = p_home_address
     WHERE sm.account_id = v_account AND sm.state = 'active';
  END IF;

  UPDATE app.app_accounts a
     SET details_confirmed_at = pg_catalog.now()
   WHERE a.id = v_account
  RETURNING a.version INTO v_version;
  RETURN v_version;
END
$$;
REVOKE ALL ON FUNCTION app.set_my_details(text, text, text, date, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.set_my_details(text, text, text, date, text, text) TO app_api;

-- Settings (D467): the person's own email, to every live customer and active staff row of the account, and the home address,
-- to staff rows only. Each is written only when its flag is true (a null value with the flag set clears it). Returns the
-- account's new version.
CREATE FUNCTION app.set_my_contact(p_email text, p_home_address text, p_set_email boolean, p_set_address boolean)
RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_account uuid := app.ctx_account();
  v_version bigint;
BEGIN
  IF v_account IS NULL OR NOT app.actor_session_ok() THEN
    RAISE EXCEPTION 'UNAUTHENTICATED';
  END IF;

  PERFORM 1 FROM app.app_accounts a WHERE a.id = v_account FOR UPDATE;
  IF NOT EXISTS (SELECT 1 FROM app.staff_members sm WHERE sm.account_id = v_account AND sm.state = 'active')
     AND NOT EXISTS (SELECT 1 FROM app.member_auth_bindings b WHERE b.account_id = v_account AND b.revoked_at IS NULL) THEN
    RAISE EXCEPTION 'NOT_FOUND';
  END IF;

  IF COALESCE(p_set_email, false) THEN
    UPDATE app.customers c
       SET email = p_email
      FROM (SELECT DISTINCT m.organization_id, m.customer_id
              FROM app.member_auth_bindings b
              JOIN app.member_records m
                ON m.organization_id = b.organization_id AND m.branch_id = b.branch_id AND m.id = b.member_id
             WHERE b.account_id = v_account AND b.revoked_at IS NULL) t
     WHERE c.organization_id = t.organization_id AND c.id = t.customer_id;
    UPDATE app.staff_members sm SET email = p_email WHERE sm.account_id = v_account AND sm.state = 'active';
  END IF;
  IF COALESCE(p_set_address, false) THEN
    UPDATE app.staff_members sm SET home_address = p_home_address WHERE sm.account_id = v_account AND sm.state = 'active';
  END IF;

  UPDATE app.app_accounts a
     SET updated_at = pg_catalog.now()
   WHERE a.id = v_account
  RETURNING a.version INTO v_version;
  RETURN v_version;
END
$$;
REVOKE ALL ON FUNCTION app.set_my_contact(text, text, boolean, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.set_my_contact(text, text, boolean, boolean) TO app_api;

-- Staff edit a member's gender and birth date (D467), with the reach of set_member_names: members.edit_names, a trainer only
-- for their own current trainees. The member's version (member_records.version) is the expected version; the function
-- returns the new one. A trainer who names a member that is not their trainee gets FORBIDDEN; a member outside the acting
-- branch is NOT_FOUND. The API writes the audit row. Lock order: the accounts bound to the customer, member_records, then
-- customers (the gender trigger updates those accounts).
CREATE FUNCTION app.set_member_details(p_member_id uuid, p_expected_version bigint, p_gender text, p_birth_date date)
RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_org        uuid := app.ctx_org();
  v_branch     uuid := app.ctx_branch();
  v_today      date := (pg_catalog.now() AT TIME ZONE 'Asia/Jerusalem')::date;
  v_customer   uuid;
  v_version    bigint;
  v_cur_gender text;
  v_cur_birth  date;
BEGIN
  IF NOT app.actor_session_ok() OR NOT app.actor_can('members.edit_names') THEN
    RAISE EXCEPTION 'STAFF_GRANT_REQUIRED';
  END IF;
  IF p_birth_date IS NOT NULL AND p_birth_date > v_today THEN
    RAISE EXCEPTION 'DETAILS_INVALID';
  END IF;

  SELECT m.customer_id INTO v_customer
    FROM app.member_records m
   WHERE m.organization_id = v_org AND m.branch_id = v_branch AND m.id = p_member_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND';
  END IF;
  IF app.ctx_role() = 'trainer' THEN
    IF NOT app.actor_trains_member(p_member_id) THEN
      RAISE EXCEPTION 'FORBIDDEN';
    END IF;
  ELSIF NOT app.staff_sees_member(p_member_id) THEN
    RAISE EXCEPTION 'NOT_FOUND';
  END IF;

  PERFORM 1
    FROM app.app_accounts a
   WHERE a.id IN (SELECT b.account_id
                    FROM app.member_auth_bindings b
                    JOIN app.member_records mr
                      ON mr.organization_id = b.organization_id AND mr.branch_id = b.branch_id AND mr.id = b.member_id
                   WHERE b.revoked_at IS NULL AND mr.organization_id = v_org AND mr.customer_id = v_customer)
   ORDER BY a.id
     FOR UPDATE OF a;

  SELECT m.version INTO v_version
    FROM app.member_records m
   WHERE m.organization_id = v_org AND m.branch_id = v_branch AND m.id = p_member_id
     FOR UPDATE OF m;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND';
  END IF;

  SELECT c.gender, c.birth_date INTO v_cur_gender, v_cur_birth
    FROM app.customers c
   WHERE c.organization_id = v_org AND c.id = v_customer
     FOR UPDATE OF c;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND';
  END IF;

  IF p_expected_version IS DISTINCT FROM v_version THEN
    RAISE EXCEPTION 'VERSION_CONFLICT';
  END IF;
  IF p_gender IS NOT DISTINCT FROM v_cur_gender AND p_birth_date IS NOT DISTINCT FROM v_cur_birth THEN
    RETURN v_version;
  END IF;

  UPDATE app.customers
     SET gender = p_gender, birth_date = p_birth_date
   WHERE organization_id = v_org AND id = v_customer;
  -- The touch-version trigger bumps the member's version and updated_at.
  UPDATE app.member_records
     SET updated_at = pg_catalog.now()
   WHERE organization_id = v_org AND branch_id = v_branch AND id = p_member_id
  RETURNING version INTO v_version;
  RETURN v_version;
END
$$;
REVOKE ALL ON FUNCTION app.set_member_details(uuid, bigint, text, date) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.set_member_details(uuid, bigint, text, date) TO app_api;

-- The member's own photo (ruling 6): only the member themself sets or clears it. A non-null media row must be of the member's
-- branch, uploaded by the caller's account (FORBIDDEN otherwise, so nobody attaches someone else's upload) and attached
-- (MEDIA_INVALID otherwise); its purpose is held by the foreign key. The old row's retirement is the API's. Returns the
-- member's new version. Lock order: the media row, then the member record (as media_slot_check does).
CREATE FUNCTION app.set_member_photo(p_member_id uuid, p_media_id uuid) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_org     uuid := app.ctx_org();
  v_branch  uuid := app.ctx_branch();
  v_member  uuid := app.actor_member_id();
  v_state   text;
  v_current uuid;
  v_version bigint;
BEGIN
  IF v_member IS NULL OR v_member IS DISTINCT FROM p_member_id THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;
  IF p_media_id IS NOT NULL THEN
    SELECT o.state INTO v_state
      FROM app.media_objects o
     WHERE o.id = p_media_id AND o.organization_id = v_org AND o.branch_id = v_branch
       AND o.uploaded_by_account_id = app.ctx_account()
       FOR UPDATE OF o;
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
  IF v_current IS NOT DISTINCT FROM p_media_id THEN
    RETURN v_version;
  END IF;

  UPDATE app.member_records
     SET photo_media_id = p_media_id
   WHERE organization_id = v_org AND branch_id = v_branch AND id = p_member_id
  RETURNING version INTO v_version;
  RETURN v_version;
END
$$;
REVOKE ALL ON FUNCTION app.set_member_photo(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.set_member_photo(uuid, uuid) TO app_api;

-- 10. Email and address stay with the person (D467, ruling 15) ---------------------------------------------------------
-- An app_api write that changes customers.email, staff_members.email or staff_members.home_address is FORBIDDEN, however the
-- policy would have let it through (a manager with staff.admin included). The person's own definer functions
-- (set_my_details, set_my_contact) run as the owner and pass; so do the owner's seeds and migrations. An INSERT is not
-- guarded, so registration still writes a client's email (D466). Same pattern as guard_staff_phone: SECURITY INVOKER, judged
-- on current_user, and the trigger fires only when the statement names the column.
CREATE FUNCTION app.guard_person_contact() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF current_user = 'app_api' THEN
    IF NEW.email IS DISTINCT FROM OLD.email THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'FORBIDDEN';
    END IF;
    IF TG_TABLE_NAME = 'staff_members' THEN
      IF NEW.home_address IS DISTINCT FROM OLD.home_address THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'FORBIDDEN';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION app.guard_person_contact() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.guard_person_contact() TO app_api;

CREATE TRIGGER customers_contact_guard BEFORE UPDATE OF email ON app.customers
  FOR EACH ROW EXECUTE FUNCTION app.guard_person_contact();
CREATE TRIGGER staff_members_contact_guard BEFORE UPDATE OF email, home_address ON app.staff_members
  FOR EACH ROW EXECUTE FUNCTION app.guard_person_contact();

-- 11. The branch reception phone goes (D411 retired it; nothing reads it) -----------------------------------------------
-- The public page function returned it, so it is dropped first, then the column (its CHECK goes with it), then the function
-- is made again without it; the grants are re-issued as in 20261116000200.
DROP FUNCTION app.public_branch_info(uuid);
ALTER TABLE app.branch_profiles DROP COLUMN reception_phone_e164;

CREATE FUNCTION app.public_branch_info(p_branch_id uuid)
RETURNS TABLE (
  branch_id uuid, name_he text, name_en text, address_he text, address_en text,
  latitude numeric, longitude numeric, google_place_id text,
  customer_service_phone_e164 text, whatsapp_phone_e164 text,
  background_media_id uuid, background_object_path text, background_content_type text,
  background_byte_size integer, gallery jsonb, version bigint, background_small_object_path text)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT b.id, b.name_he, b.name_en, p.address_he, p.address_en,
         p.latitude, p.longitude, p.google_place_id,
         p.customer_service_phone_e164, b.whatsapp_phone_e164,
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
