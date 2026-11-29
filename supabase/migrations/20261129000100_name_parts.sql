-- Q1 (D542, D543): a person's name in each language is a first name and a last name. app.customers and app.staff_members
-- get first_name_he, last_name_he, first_name_en and last_name_en; name_he and name_en stay as the composed full name
-- ("first last", or the first alone for a legacy one-word name), kept by app.person_names_sync() and pinned by the
-- *_name_X_composed CHECKs. Every reader of name_he, name_en and display_name (app.shown_name, search, sort, the worker,
-- the notices) is unchanged. app.import_rows gets the four columns for the member import template version 4 (shape checks
-- only; it is not backfilled, so a batch staged before is validated again under version 4).
--
-- Backward compatible with the API code before this change, which still writes full names: a write of only name_X is
-- split at its first space by the trigger (without cutting; an over-long part is reported by its CHECK), and the old
-- 4-argument app.set_member_names and 8-argument app.set_my_details stay beside the new part overloads.
--
-- No new error code: NAME_REQUIRED stays the trigger's, and the letter rule stays in the API and the apps (D443).

-- 1. Helpers -------------------------------------------------------------------------------------------------------------
-- The SQL twins of splitFullName and joinName in packages/api-contract/src/name-parts.ts. Only spaces are trimmed (btrim).
CREATE FUNCTION app.name_first_part(p_full text) RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE
SET search_path = ''
AS $$
  SELECT NULLIF(pg_catalog.split_part(pg_catalog.btrim(p_full), ' ', 1), '')
$$;

CREATE FUNCTION app.name_last_part(p_full text) RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE
SET search_path = ''
AS $$
  SELECT CASE WHEN pg_catalog.strpos(t.v, ' ') > 0
              THEN NULLIF(pg_catalog.btrim(pg_catalog.substr(t.v, pg_catalog.strpos(t.v, ' ') + 1)), '')
         END
    FROM (SELECT pg_catalog.btrim(p_full) AS v) t
$$;

-- No trimming here: the parts are stored as given, so an untrimmed part fails its shape CHECK instead of being hidden.
CREATE FUNCTION app.join_name(p_first text, p_last text) RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE
SET search_path = ''
AS $$
  SELECT CASE WHEN p_first IS NULL THEN NULL
              WHEN p_last IS NULL THEN p_first
              ELSE p_first || ' ' || p_last
         END
$$;

-- The first name in the viewer's language (app.viewer_lang, as app.shown_name), with no fallback text: null when the
-- person has no first name in either language.
CREATE FUNCTION app.shown_first_name(p_he text, p_en text) RETURNS text
LANGUAGE sql STABLE
SET search_path = ''
AS $$
  SELECT CASE WHEN pg_catalog.current_setting('app.viewer_lang', true) = 'en' THEN COALESCE(p_en, p_he)
              ELSE COALESCE(p_he, p_en)
         END
$$;

REVOKE ALL ON FUNCTION app.name_first_part(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.name_last_part(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.join_name(text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.shown_first_name(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.name_first_part(text) TO app_api;
GRANT EXECUTE ON FUNCTION app.name_last_part(text) TO app_api;
GRANT EXECUTE ON FUNCTION app.join_name(text, text) TO app_api;
GRANT EXECUTE ON FUNCTION app.shown_first_name(text, text) TO app_api;

-- 2. Columns -------------------------------------------------------------------------------------------------------------
ALTER TABLE app.customers
  ADD COLUMN first_name_he text, ADD COLUMN last_name_he text, ADD COLUMN first_name_en text, ADD COLUMN last_name_en text;
ALTER TABLE app.staff_members
  ADD COLUMN first_name_he text, ADD COLUMN last_name_he text, ADD COLUMN first_name_en text, ADD COLUMN last_name_en text;
ALTER TABLE app.import_rows
  ADD COLUMN first_name_he text, ADD COLUMN last_name_he text, ADD COLUMN first_name_en text, ADD COLUMN last_name_en text;

-- 3. Backfill ------------------------------------------------------------------------------------------------------------
-- Each stored name is split at its first space ("דנה בן דוד" becomes דנה / בן דוד); each part is cut to 50 characters
-- (only here: a stored name may be up to 120), and name_X becomes the joined parts, which equals the stored name unless
-- it had a double space or a part over 50. The touch-version triggers are off for these statements, as in
-- 20261117000100, so no version or updated_at changes. The sync trigger still has its 20261120000200 body here and only
-- sets display_name from the names. The other user triggers on these tables do not act on this UPDATE: the contact,
-- ceiling, phone and number guards look at the app_api role, the phone, the number or the contact columns, and the
-- gender and form triggers at the gender.
ALTER TABLE app.customers DISABLE TRIGGER customers_touch_version;
UPDATE app.customers c
   SET first_name_he = p.fh, last_name_he = p.lh, first_name_en = p.fe, last_name_en = p.le,
       name_he = app.join_name(p.fh, p.lh), name_en = app.join_name(p.fe, p.le)
  FROM (SELECT c2.organization_id, c2.id,
               pg_catalog.btrim(pg_catalog.left(app.name_first_part(c2.name_he), 50)) AS fh,
               NULLIF(pg_catalog.btrim(pg_catalog.left(app.name_last_part(c2.name_he), 50)), '') AS lh,
               pg_catalog.btrim(pg_catalog.left(app.name_first_part(c2.name_en), 50)) AS fe,
               NULLIF(pg_catalog.btrim(pg_catalog.left(app.name_last_part(c2.name_en), 50)), '') AS le
          FROM app.customers c2
         WHERE c2.name_he IS NOT NULL OR c2.name_en IS NOT NULL) p
 WHERE c.organization_id = p.organization_id AND c.id = p.id;
ALTER TABLE app.customers ENABLE TRIGGER customers_touch_version;

ALTER TABLE app.staff_members DISABLE TRIGGER staff_members_touch_version;
UPDATE app.staff_members s
   SET first_name_he = p.fh, last_name_he = p.lh, first_name_en = p.fe, last_name_en = p.le,
       name_he = app.join_name(p.fh, p.lh), name_en = app.join_name(p.fe, p.le)
  FROM (SELECT s2.id,
               pg_catalog.btrim(pg_catalog.left(app.name_first_part(s2.name_he), 50)) AS fh,
               NULLIF(pg_catalog.btrim(pg_catalog.left(app.name_last_part(s2.name_he), 50)), '') AS lh,
               pg_catalog.btrim(pg_catalog.left(app.name_first_part(s2.name_en), 50)) AS fe,
               NULLIF(pg_catalog.btrim(pg_catalog.left(app.name_last_part(s2.name_en), 50)), '') AS le
          FROM app.staff_members s2
         WHERE s2.name_he IS NOT NULL OR s2.name_en IS NOT NULL) p
 WHERE s.id = p.id;
ALTER TABLE app.staff_members ENABLE TRIGGER staff_members_touch_version;

-- 4. Checks --------------------------------------------------------------------------------------------------------------
-- Each part is trimmed, not empty and at most 50 characters; a last name needs a first name; name_X is exactly the joined
-- parts (so name_X is null exactly when first_name_X is). PostgreSQL tests CHECKs in name order, so a bad part reports
-- its *_first_name_X_shape or *_last_name_X_* constraint before the *_name_X_composed and *_name_X_shape ones. The
-- existing *_name_X_shape checks (at most 120) stay; 50 + 1 + 50 is within them.
ALTER TABLE app.customers
  ADD CONSTRAINT customers_first_name_he_shape
    CHECK (first_name_he IS NULL OR (first_name_he = btrim(first_name_he) AND first_name_he <> '' AND char_length(first_name_he) <= 50)),
  ADD CONSTRAINT customers_last_name_he_shape
    CHECK (last_name_he IS NULL OR (last_name_he = btrim(last_name_he) AND last_name_he <> '' AND char_length(last_name_he) <= 50)),
  ADD CONSTRAINT customers_first_name_en_shape
    CHECK (first_name_en IS NULL OR (first_name_en = btrim(first_name_en) AND first_name_en <> '' AND char_length(first_name_en) <= 50)),
  ADD CONSTRAINT customers_last_name_en_shape
    CHECK (last_name_en IS NULL OR (last_name_en = btrim(last_name_en) AND last_name_en <> '' AND char_length(last_name_en) <= 50)),
  ADD CONSTRAINT customers_last_name_he_needs_first CHECK (last_name_he IS NULL OR first_name_he IS NOT NULL),
  ADD CONSTRAINT customers_last_name_en_needs_first CHECK (last_name_en IS NULL OR first_name_en IS NOT NULL),
  ADD CONSTRAINT customers_name_he_composed
    CHECK (name_he IS NOT DISTINCT FROM first_name_he || COALESCE(' ' || last_name_he, '')),
  ADD CONSTRAINT customers_name_en_composed
    CHECK (name_en IS NOT DISTINCT FROM first_name_en || COALESCE(' ' || last_name_en, ''));
ALTER TABLE app.staff_members
  ADD CONSTRAINT staff_members_first_name_he_shape
    CHECK (first_name_he IS NULL OR (first_name_he = btrim(first_name_he) AND first_name_he <> '' AND char_length(first_name_he) <= 50)),
  ADD CONSTRAINT staff_members_last_name_he_shape
    CHECK (last_name_he IS NULL OR (last_name_he = btrim(last_name_he) AND last_name_he <> '' AND char_length(last_name_he) <= 50)),
  ADD CONSTRAINT staff_members_first_name_en_shape
    CHECK (first_name_en IS NULL OR (first_name_en = btrim(first_name_en) AND first_name_en <> '' AND char_length(first_name_en) <= 50)),
  ADD CONSTRAINT staff_members_last_name_en_shape
    CHECK (last_name_en IS NULL OR (last_name_en = btrim(last_name_en) AND last_name_en <> '' AND char_length(last_name_en) <= 50)),
  ADD CONSTRAINT staff_members_last_name_he_needs_first CHECK (last_name_he IS NULL OR first_name_he IS NOT NULL),
  ADD CONSTRAINT staff_members_last_name_en_needs_first CHECK (last_name_en IS NULL OR first_name_en IS NOT NULL),
  ADD CONSTRAINT staff_members_name_he_composed
    CHECK (name_he IS NOT DISTINCT FROM first_name_he || COALESCE(' ' || last_name_he, '')),
  ADD CONSTRAINT staff_members_name_en_composed
    CHECK (name_en IS NOT DISTINCT FROM first_name_en || COALESCE(' ' || last_name_en, ''));
ALTER TABLE app.import_rows
  ADD CONSTRAINT import_rows_first_name_he_shape
    CHECK (first_name_he IS NULL OR (first_name_he = btrim(first_name_he) AND first_name_he <> '' AND char_length(first_name_he) <= 50)),
  ADD CONSTRAINT import_rows_last_name_he_shape
    CHECK (last_name_he IS NULL OR (last_name_he = btrim(last_name_he) AND last_name_he <> '' AND char_length(last_name_he) <= 50)),
  ADD CONSTRAINT import_rows_first_name_en_shape
    CHECK (first_name_en IS NULL OR (first_name_en = btrim(first_name_en) AND first_name_en <> '' AND char_length(first_name_en) <= 50)),
  ADD CONSTRAINT import_rows_last_name_en_shape
    CHECK (last_name_en IS NULL OR (last_name_en = btrim(last_name_en) AND last_name_en <> '' AND char_length(last_name_en) <= 50)),
  ADD CONSTRAINT import_rows_last_name_he_needs_first CHECK (last_name_he IS NULL OR first_name_he IS NOT NULL),
  ADD CONSTRAINT import_rows_last_name_en_needs_first CHECK (last_name_en IS NULL OR first_name_en IS NOT NULL);

-- 5. Column grant --------------------------------------------------------------------------------------------------------
-- app_api reads app.staff_members through column grants (20261124000200); the four parts are readable like the two names.
-- INSERT and UPDATE stay at table level. app_worker reads the composed names only and gets no new column.
GRANT SELECT (first_name_he, last_name_he, first_name_en, last_name_en) ON app.staff_members TO app_api;

-- 6. The sync trigger ----------------------------------------------------------------------------------------------------
-- As in 20261120000200, plus the parts. For each language X:
--   - an INSERT that gives neither part but name_X has name_X split at its first space, without cutting;
--   - an UPDATE that changes a part keeps the parts as written (they win over a name_X in the same statement);
--   - otherwise an UPDATE that changes name_X (a legacy full-name write) splits it again, and a null clears both parts;
--   - then name_X is always the joined parts.
-- An INSERT that gives none of the six still has a legacy display_name placed by its letters first. The parts are never
-- trimmed here, so an untrimmed part fails its CHECK. NAME_REQUIRED and display_name follow the composed names, as before.
-- The trigger runs as the writing role: app_api (and the owner) may execute the helpers.
CREATE OR REPLACE FUNCTION app.person_names_sync() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_name text;
BEGIN
  IF TG_OP = 'INSERT' AND NEW.name_he IS NULL AND NEW.name_en IS NULL
     AND NEW.first_name_he IS NULL AND NEW.last_name_he IS NULL AND NEW.first_name_en IS NULL AND NEW.last_name_en IS NULL
     AND NEW.display_name IS NOT NULL THEN
    v_name := pg_catalog.btrim(NEW.display_name);
    IF v_name ~ '[א-ת]' THEN
      NEW.name_he := v_name;
    ELSE
      NEW.name_en := v_name;
    END IF;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW.first_name_he IS NULL AND NEW.last_name_he IS NULL AND NEW.name_he IS NOT NULL THEN
      NEW.first_name_he := app.name_first_part(NEW.name_he);
      NEW.last_name_he := app.name_last_part(NEW.name_he);
    END IF;
    IF NEW.first_name_en IS NULL AND NEW.last_name_en IS NULL AND NEW.name_en IS NOT NULL THEN
      NEW.first_name_en := app.name_first_part(NEW.name_en);
      NEW.last_name_en := app.name_last_part(NEW.name_en);
    END IF;
  ELSE
    IF NEW.first_name_he IS NOT DISTINCT FROM OLD.first_name_he AND NEW.last_name_he IS NOT DISTINCT FROM OLD.last_name_he
       AND NEW.name_he IS DISTINCT FROM OLD.name_he THEN
      NEW.first_name_he := app.name_first_part(NEW.name_he);
      NEW.last_name_he := app.name_last_part(NEW.name_he);
    END IF;
    IF NEW.first_name_en IS NOT DISTINCT FROM OLD.first_name_en AND NEW.last_name_en IS NOT DISTINCT FROM OLD.last_name_en
       AND NEW.name_en IS DISTINCT FROM OLD.name_en THEN
      NEW.first_name_en := app.name_first_part(NEW.name_en);
      NEW.last_name_en := app.name_last_part(NEW.name_en);
    END IF;
  END IF;
  NEW.name_he := app.join_name(NEW.first_name_he, NEW.last_name_he);
  NEW.name_en := app.join_name(NEW.first_name_en, NEW.last_name_en);

  IF TG_OP = 'UPDATE' AND NEW.name_he IS NULL AND NEW.name_en IS NULL
     AND (OLD.name_he IS NOT NULL OR OLD.name_en IS NOT NULL) THEN
    RAISE EXCEPTION 'NAME_REQUIRED';
  END IF;
  NEW.display_name := COALESCE(NEW.name_he, NEW.name_en);
  RETURN NEW;
END
$$;

-- 7. app.set_member_names with parts -------------------------------------------------------------------------------------
-- The 4-argument body of 20261117000100 with the four parts: a no-op when all four equal the stored ones, otherwise the
-- four parts are written and the trigger composes the names. The 4-argument function stays (the old API code calls it).
-- Lock order: member_records, then customers.
CREATE FUNCTION app.set_member_names(p_member_id uuid, p_expected_version bigint, p_first_name_he text,
                                     p_last_name_he text, p_first_name_en text, p_last_name_en text)
RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_org      uuid := app.ctx_org();
  v_branch   uuid := app.ctx_branch();
  v_customer uuid;
  v_version  bigint;
  v_cur      record;
BEGIN
  IF NOT app.actor_session_ok() OR NOT app.actor_can('members.edit_names') THEN
    RAISE EXCEPTION 'STAFF_GRANT_REQUIRED';
  END IF;

  -- The member, visible to this actor exactly as customers_select shows it (staff_sees_member), and for a trainer only a
  -- current trainee. Locked in the same statement.
  SELECT m.customer_id, m.version INTO v_customer, v_version
    FROM app.member_records m
   WHERE m.organization_id = v_org AND m.branch_id = v_branch AND m.id = p_member_id
     AND app.staff_sees_member(m.id)
     AND (app.ctx_role() <> 'trainer' OR app.actor_trains_member(m.id))
     FOR UPDATE OF m;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND';
  END IF;

  SELECT c.first_name_he, c.last_name_he, c.first_name_en, c.last_name_en INTO v_cur
    FROM app.customers c
   WHERE c.organization_id = v_org AND c.id = v_customer
     FOR UPDATE OF c;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND';
  END IF;

  IF p_expected_version IS DISTINCT FROM v_version THEN
    RAISE EXCEPTION 'VERSION_CONFLICT';
  END IF;
  IF p_first_name_he IS NOT DISTINCT FROM v_cur.first_name_he AND p_last_name_he IS NOT DISTINCT FROM v_cur.last_name_he
     AND p_first_name_en IS NOT DISTINCT FROM v_cur.first_name_en AND p_last_name_en IS NOT DISTINCT FROM v_cur.last_name_en THEN
    RETURN v_version;
  END IF;

  UPDATE app.customers
     SET first_name_he = p_first_name_he, last_name_he = p_last_name_he,
         first_name_en = p_first_name_en, last_name_en = p_last_name_en
   WHERE organization_id = v_org AND id = v_customer;
  -- The touch-version trigger bumps the member's version and updated_at.
  UPDATE app.member_records
     SET updated_at = pg_catalog.now()
   WHERE organization_id = v_org AND branch_id = v_branch AND id = p_member_id
  RETURNING version INTO v_version;
  RETURN v_version;
END
$$;
REVOKE ALL ON FUNCTION app.set_member_names(uuid, bigint, text, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.set_member_names(uuid, bigint, text, text, text, text) TO app_api;

-- 8. app.set_my_details with parts ---------------------------------------------------------------------------------------
-- The 8-argument body of 20261124000100 with the four parts in place of the two names. A first form sets the four parts.
-- A reopened form fills only a language the row lacks, both parts together, so a held language stays whole (a held
-- one-word name keeps its empty last name until staff add it). The 8-argument function stays (the old API code calls it).
-- Lock order: the account row, then the person rows.
CREATE FUNCTION app.set_my_details(p_first_name_he text, p_last_name_he text, p_first_name_en text, p_last_name_en text,
                                   p_gender text, p_birth_date date, p_email text, p_home_city_code integer,
                                   p_home_street text, p_home_house_number text)
RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_account   uuid := app.ctx_account();
  v_today     date := (pg_catalog.now() AT TIME ZONE 'Asia/Jerusalem')::date;
  v_country   text := CASE WHEN p_home_city_code IS NULL THEN NULL ELSE 'IL' END;
  v_confirmed boolean;
  v_version   bigint;
BEGIN
  IF v_account IS NULL OR NOT app.actor_session_ok() THEN
    RAISE EXCEPTION 'UNAUTHENTICATED';
  END IF;
  IF p_birth_date IS NOT NULL AND p_birth_date > v_today THEN
    RAISE EXCEPTION 'DETAILS_INVALID';
  END IF;
  IF p_home_city_code IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM app.localities l WHERE l.code = p_home_city_code) THEN
    RAISE EXCEPTION 'DETAILS_INVALID';
  END IF;

  -- The account row first (lock order), then the person rows.
  SELECT a.details_confirmed_at IS NOT NULL INTO v_confirmed FROM app.app_accounts a WHERE a.id = v_account FOR UPDATE;
  IF NOT EXISTS (SELECT 1 FROM app.staff_members sm WHERE sm.account_id = v_account AND sm.state = 'active')
     AND NOT EXISTS (SELECT 1
                       FROM app.member_auth_bindings b
                       JOIN app.member_records m
                         ON m.organization_id = b.organization_id AND m.branch_id = b.branch_id AND m.id = b.member_id
                      WHERE b.account_id = v_account AND b.revoked_at IS NULL AND m.hidden_at IS NULL) THEN
    RAISE EXCEPTION 'NOT_FOUND';
  END IF;

  -- D505: the first form of an account that can act as staff needs a staff photo on one of its cards.
  IF NOT v_confirmed AND app.account_acts_as_staff(v_account) AND NOT app.account_has_staff_photo(v_account) THEN
    RAISE EXCEPTION 'DETAILS_INCOMPLETE';
  END IF;

  IF NOT app.home_address_tree_ok(p_home_city_code, p_home_street, p_home_house_number)
     AND EXISTS (SELECT 1
                   FROM app.staff_members sm
                  WHERE sm.account_id = v_account AND sm.state = 'active'
                    AND (sm.home_city_code, sm.home_street, sm.home_house_number)
                        IS DISTINCT FROM (p_home_city_code, p_home_street, p_home_house_number)) THEN
    RAISE EXCEPTION 'DETAILS_INCOMPLETE';
  END IF;

  IF v_confirmed THEN
    UPDATE app.customers c
       SET first_name_he = CASE WHEN c.name_he IS NULL THEN p_first_name_he ELSE c.first_name_he END,
           last_name_he = CASE WHEN c.name_he IS NULL THEN p_last_name_he ELSE c.last_name_he END,
           first_name_en = CASE WHEN c.name_en IS NULL THEN p_first_name_en ELSE c.first_name_en END,
           last_name_en = CASE WHEN c.name_en IS NULL THEN p_last_name_en ELSE c.last_name_en END,
           birth_date = COALESCE(c.birth_date, p_birth_date), email = p_email
      FROM (SELECT DISTINCT m.organization_id, m.customer_id
              FROM app.member_auth_bindings b
              JOIN app.member_records m
                ON m.organization_id = b.organization_id AND m.branch_id = b.branch_id AND m.id = b.member_id
             WHERE b.account_id = v_account AND b.revoked_at IS NULL AND m.hidden_at IS NULL) t
     WHERE c.organization_id = t.organization_id AND c.id = t.customer_id;

    UPDATE app.customers c
       SET gender = p_gender
      FROM (SELECT DISTINCT m.organization_id, m.customer_id
              FROM app.member_auth_bindings b
              JOIN app.member_records m
                ON m.organization_id = b.organization_id AND m.branch_id = b.branch_id AND m.id = b.member_id
             WHERE b.account_id = v_account AND b.revoked_at IS NULL AND m.hidden_at IS NULL) t
     WHERE c.organization_id = t.organization_id AND c.id = t.customer_id
       AND c.gender IS NULL AND p_gender IS NOT NULL;

    UPDATE app.staff_members sm
       SET first_name_he = CASE WHEN sm.name_he IS NULL THEN p_first_name_he ELSE sm.first_name_he END,
           last_name_he = CASE WHEN sm.name_he IS NULL THEN p_last_name_he ELSE sm.last_name_he END,
           first_name_en = CASE WHEN sm.name_en IS NULL THEN p_first_name_en ELSE sm.first_name_en END,
           last_name_en = CASE WHEN sm.name_en IS NULL THEN p_last_name_en ELSE sm.last_name_en END,
           birth_date = COALESCE(sm.birth_date, p_birth_date), email = p_email,
           home_country = v_country, home_city_code = p_home_city_code, home_street = p_home_street,
           home_house_number = p_home_house_number
     WHERE sm.account_id = v_account AND sm.state = 'active';

    UPDATE app.staff_members sm
       SET gender = p_gender
     WHERE sm.account_id = v_account AND sm.state = 'active' AND sm.gender IS NULL AND p_gender IS NOT NULL;
  ELSE
    UPDATE app.customers c
       SET first_name_he = p_first_name_he, last_name_he = p_last_name_he,
           first_name_en = p_first_name_en, last_name_en = p_last_name_en,
           gender = p_gender, birth_date = p_birth_date, email = p_email
      FROM (SELECT DISTINCT m.organization_id, m.customer_id
              FROM app.member_auth_bindings b
              JOIN app.member_records m
                ON m.organization_id = b.organization_id AND m.branch_id = b.branch_id AND m.id = b.member_id
             WHERE b.account_id = v_account AND b.revoked_at IS NULL AND m.hidden_at IS NULL) t
     WHERE c.organization_id = t.organization_id AND c.id = t.customer_id;

    UPDATE app.staff_members sm
       SET first_name_he = p_first_name_he, last_name_he = p_last_name_he,
           first_name_en = p_first_name_en, last_name_en = p_last_name_en,
           gender = p_gender, birth_date = p_birth_date, email = p_email,
           home_country = v_country, home_city_code = p_home_city_code, home_street = p_home_street,
           home_house_number = p_home_house_number
     WHERE sm.account_id = v_account AND sm.state = 'active';
  END IF;

  UPDATE app.app_accounts a
     SET details_confirmed_at = pg_catalog.now()
   WHERE a.id = v_account
  RETURNING a.version INTO v_version;
  RETURN v_version;
END
$$;
REVOKE ALL ON FUNCTION app.set_my_details(text, text, text, text, text, date, text, integer, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.set_my_details(text, text, text, text, text, date, text, integer, text, text) TO app_api;

-- 9. app.me_details ------------------------------------------------------------------------------------------------------
-- As in 20261124000100, plus the four parts on both objects. Signature, security and privileges are unchanged.
CREATE OR REPLACE FUNCTION app.me_details() RETURNS jsonb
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
           'kind', 'staff', 'name_he', sm.name_he, 'name_en', sm.name_en,
           'first_name_he', sm.first_name_he, 'last_name_he', sm.last_name_he,
           'first_name_en', sm.first_name_en, 'last_name_en', sm.last_name_en, 'gender', sm.gender,
           'birth_date', sm.birth_date, 'email', sm.email,
           'home_address', app.home_address_json(sm.home_country, sm.home_city_code, sm.home_street, sm.home_house_number),
           'confirmed', v_confirmed, 'staff_photo', app.account_has_staff_photo(v_account),
           'staff_acts', app.account_acts_as_staff(v_account))
    INTO v_result
    FROM app.staff_members sm
   WHERE sm.account_id = v_account AND sm.state = 'active'
   ORDER BY sm.id
   LIMIT 1;
  IF v_result IS NOT NULL THEN
    RETURN v_result;
  END IF;

  SELECT pg_catalog.jsonb_build_object(
           'kind', 'member', 'name_he', c.name_he, 'name_en', c.name_en,
           'first_name_he', c.first_name_he, 'last_name_he', c.last_name_he,
           'first_name_en', c.first_name_en, 'last_name_en', c.last_name_en, 'gender', c.gender,
           'birth_date', c.birth_date, 'email', c.email, 'home_address', NULL::jsonb,
           'confirmed', v_confirmed, 'staff_photo', false, 'staff_acts', false)
    INTO v_result
    FROM app.member_auth_bindings b
    JOIN app.member_records m
      ON m.organization_id = b.organization_id AND m.branch_id = b.branch_id AND m.id = b.member_id
    JOIN app.customers c ON c.organization_id = m.organization_id AND c.id = m.customer_id
   WHERE b.account_id = v_account AND b.revoked_at IS NULL AND m.hidden_at IS NULL
   ORDER BY b.bound_at, b.id
   LIMIT 1;
  RETURN v_result;
END
$$;

-- 10. app.me_branches ----------------------------------------------------------------------------------------------------
-- As in 20261124000300, plus staff_first_name (the staff row's first name in the viewer's language) and
-- member_first_name (the member's); jsonb_strip_nulls leaves out a null one. Signature, security and privileges are
-- unchanged.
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
           (pg_catalog.array_agg(app.shown_name(sm.name_he, sm.name_en) ORDER BY sm.id))[1] AS staff_display_name,
           (pg_catalog.array_agg(app.shown_first_name(sm.first_name_he, sm.first_name_en) ORDER BY sm.id))[1]
             AS staff_first_name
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
             'member_first_name', (SELECT app.shown_first_name(c.first_name_he, c.first_name_en)
                                     FROM app.member_records mr
                                     JOIN app.customers c
                                       ON c.organization_id = mr.organization_id AND c.id = mr.customer_id
                                    WHERE mr.id = ms.member_id),
             'staff_roles', pg_catalog.to_jsonb(COALESCE(ss.roles, ARRAY[]::text[])),
             'staff_id', ss.staff_id,
             'staff_display_name', ss.staff_display_name,
             'staff_first_name', ss.staff_first_name,
             'staff_phone_ok', CASE WHEN ss.staff_id IS NOT NULL THEN
                COALESCE((SELECT sm.phone_e164 IS NOT NULL AND sm.phone_e164 = ac.verified_phone_e164
                            FROM app.staff_members sm
                            JOIN app.app_accounts ac ON ac.id = v_account
                           WHERE sm.id = ss.staff_id), false)
              END,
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
