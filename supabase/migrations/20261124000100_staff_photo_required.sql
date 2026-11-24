-- D505 (the photo part; the address part is 20261123000300): a staff member who has not finished the first-sign-in form needs
-- a photo on one of their cards before the form saves, and a stored staff photo can be replaced but never removed by the API.
--
--   1. app.account_acts_as_staff(account): true when the account has an active staff row with an unrevoked grant in a branch
--      whose access is on (app.staff_access_on). Only such an account can reach saveCard, the only way to a photo, so only
--      such an account is asked for one; anyone else would be locked out of the form for good.
--   2. app.account_has_staff_photo(account): true when some staff_cards row of an active staff row of the account holds a photo
--      (any branch, any organization, a hidden photo too). Both helpers are SECURITY INVOKER and are used only by the two
--      SECURITY DEFINER functions below, which run them as the owner, so they see every branch's rows past FORCE RLS the way
--      app.staff_card_phone does. app_api holds EXECUTE like on every app function (rls.test.ts), but run by app_api the
--      helpers see only what its own policies show, so they tell it nothing more than it can read.
--   3. app.set_my_details: as in 20261123000300 plus one check after the NOT_FOUND check: an unconfirmed account that acts as
--      staff and has no photo is DETAILS_INCOMPLETE. Nothing is written yet, so the account version does not move.
--   4. app.me_details: as in 20261123000300 plus 'staff_photo' and 'staff_acts' (both false for a member), which the API turns
--      into the value 'photo' of MyDetails.missing.
--   5. app.guard_staff_photo: app_api cannot set staff_cards.photo_media_id from a value to null. Replacing it is allowed.
--      FORBIDDEN, as app.guard_member_photo. The owner role (migrations, operator tooling run as the owner) is not affected.
--
-- The cards are read without a lock: removal is refused everywhere (the API and the trigger below), so a photo once seen
-- stays. A photo save that has not committed yet is simply not seen; the person saves again.
--
-- Writers of staff_cards.photo_media_id checked when the trigger was planned: apps/api/src/cards/save.ts is the only app_api
-- writer (the INSERT and the UPDATE of saveCard); setVisibility writes only the hidden columns; staff_cards_no_delete blocks
-- deletes; the media worker (app_worker) updates media_objects only; staff deactivation, tour erasure and the local seed never
-- touch cards; no SQL function writes the column.
--
-- Safe to run again: CREATE OR REPLACE for the functions, DROP TRIGGER IF EXISTS before CREATE TRIGGER.

-- 1. and 2. The helpers ----------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app.account_acts_as_staff(p_account uuid) RETURNS boolean
LANGUAGE sql STABLE
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
      FROM app.staff_members sm
      JOIN app.staff_role_grants g ON g.organization_id = sm.organization_id AND g.staff_id = sm.id
     WHERE sm.account_id = p_account AND sm.state = 'active'
       AND g.revoked_at IS NULL
       AND app.staff_access_on(sm.id, g.branch_id))
$$;
REVOKE ALL ON FUNCTION app.account_acts_as_staff(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.account_acts_as_staff(uuid) TO app_api;

CREATE OR REPLACE FUNCTION app.account_has_staff_photo(p_account uuid) RETURNS boolean
LANGUAGE sql STABLE
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
      FROM app.staff_members sm
      JOIN app.staff_cards c ON c.organization_id = sm.organization_id AND c.staff_id = sm.id
     WHERE sm.account_id = p_account AND sm.state = 'active'
       AND c.photo_media_id IS NOT NULL)
$$;
REVOKE ALL ON FUNCTION app.account_has_staff_photo(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.account_has_staff_photo(uuid) TO app_api;

-- 3. app.set_my_details ----------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app.set_my_details(p_name_he text, p_name_en text, p_gender text, p_birth_date date, p_email text,
                                   p_home_city_code integer, p_home_street text, p_home_house_number text)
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
       SET name_he = COALESCE(c.name_he, p_name_he), name_en = COALESCE(c.name_en, p_name_en),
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
       SET name_he = COALESCE(sm.name_he, p_name_he), name_en = COALESCE(sm.name_en, p_name_en),
           birth_date = COALESCE(sm.birth_date, p_birth_date), email = p_email,
           home_country = v_country, home_city_code = p_home_city_code, home_street = p_home_street,
           home_house_number = p_home_house_number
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
             WHERE b.account_id = v_account AND b.revoked_at IS NULL AND m.hidden_at IS NULL) t
     WHERE c.organization_id = t.organization_id AND c.id = t.customer_id;

    UPDATE app.staff_members sm
       SET name_he = p_name_he, name_en = p_name_en, gender = p_gender, birth_date = p_birth_date, email = p_email,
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
REVOKE ALL ON FUNCTION app.set_my_details(text, text, text, date, text, integer, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.set_my_details(text, text, text, date, text, integer, text, text) TO app_api;

-- 4. app.me_details ---------------------------------------------------------------------------------------------------------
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
           'kind', 'staff', 'name_he', sm.name_he, 'name_en', sm.name_en, 'gender', sm.gender,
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
           'kind', 'member', 'name_he', c.name_he, 'name_en', c.name_en, 'gender', c.gender,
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

-- 5. The guard -------------------------------------------------------------------------------------------------------------
-- SECURITY INVOKER, judged on current_user like app.guard_member_photo, fired only when the statement names the column. A
-- null over a null, a replacement and an INSERT pass. The background, the certificates and the hidden columns are not touched.
CREATE OR REPLACE FUNCTION app.guard_staff_photo() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF current_user = 'app_api' AND OLD.photo_media_id IS NOT NULL AND NEW.photo_media_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'FORBIDDEN';
  END IF;
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION app.guard_staff_photo() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.guard_staff_photo() TO app_api;

DROP TRIGGER IF EXISTS staff_cards_photo_keep ON app.staff_cards;
CREATE TRIGGER staff_cards_photo_keep BEFORE UPDATE OF photo_media_id ON app.staff_cards
  FOR EACH ROW EXECUTE FUNCTION app.guard_staff_photo();
