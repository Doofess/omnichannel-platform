-- Issue #164: the form of address follows a new link, and a birth date edit no longer resets it.
--
-- 1. app.account_form_follow (20261120000200) is the only writer of app_accounts.form_of_address, and it fires on a gender
--    write of the record. An account that gets bound to a record that already has a gender (a member registered with one, a
--    staff row invited with one) kept a null form until the person saved the details form. app.account_form_on_link gives
--    it the record's form at the link, only when the account has none: a person who already chose a form keeps it
--    until the record's gender is edited.
-- 2. app.set_member_details wrote gender and birth_date in one UPDATE, so a birth-date-only edit fired the gender trigger
--    and reset the bound accounts' form to the record's. Each column is now written only when it differs.

-- 1. Link triggers -----------------------------------------------------------------------------------------------------
-- SECURITY DEFINER: the caller (a sign-in, a desk approval, a staff link) has no right to write app_accounts directly.
-- Lock order: admit_account, desk_sign_in_bind and recovery_complete have the account row locked or freshly inserted
-- before they write the binding or link the staff rows, so the UPDATE here takes nothing new. Two paths reach it holding
-- staff rows and not the account row: app.link_staff_for_phone (a manager adds a person whose account already proved the
-- phone) and app.sign_in_bind for an account that already exists; both link through app.link_staff_rows, which locks every
-- staff row of the phone it may link. The trigger writes only when an invited row is linked to an account whose form is
-- still empty. app.set_my_details goes the other way (account, then the account's staff rows):
--   - link_staff_for_phone: no cycle. It locks the rows of one organization, where a phone has one staff row, and that
--     row is not the account's until this transaction commits.
--   - sign_in_bind: a cycle is possible when the account already has a linked staff row of that phone in one organization,
--     an invited row of it in another, an empty form, and saves its details in the same instant. One of the two then ends
--     with a deadlock error, a retryable 503. Left as is; the follow-up issue of #164 lists it.
CREATE FUNCTION app.account_form_on_link() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_form text;
BEGIN
  IF TG_TABLE_NAME = 'staff_members' THEN
    v_form := NEW.form_of_address;
  ELSE
    SELECT c.form_of_address INTO v_form
      FROM app.member_records m
      JOIN app.customers c ON c.organization_id = m.organization_id AND c.id = m.customer_id
     WHERE m.organization_id = NEW.organization_id AND m.branch_id = NEW.branch_id AND m.id = NEW.member_id;
  END IF;
  IF v_form IS NOT NULL THEN
    UPDATE app.app_accounts a
       SET form_of_address = v_form
     WHERE a.id = NEW.account_id AND a.form_of_address IS NULL;
  END IF;
  RETURN NULL;
END
$$;
REVOKE ALL ON FUNCTION app.account_form_on_link() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.account_form_on_link() TO app_api;

CREATE TRIGGER account_form_on_link AFTER INSERT ON app.member_auth_bindings
  FOR EACH ROW EXECUTE FUNCTION app.account_form_on_link();
CREATE TRIGGER account_form_on_link AFTER INSERT OR UPDATE OF account_id ON app.staff_members
  FOR EACH ROW WHEN (NEW.account_id IS NOT NULL) EXECUTE FUNCTION app.account_form_on_link();

-- 2. set_member_details: gender and birth date are written only when they change --------------------------------------------
-- Signature, checks, lock order and grants as in 20261120000200. Static plpgsql cannot build a SET list from the changed
-- columns, so there are two conditional statements, gender first. The member record's version bump stays one statement.
CREATE OR REPLACE FUNCTION app.set_member_details(p_member_id uuid, p_expected_version bigint, p_gender text, p_birth_date date)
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

  -- Only a changed gender fires the gender triggers (the record's form and the bound accounts' form); a birth date edit
  -- leaves the accounts' form alone.
  IF p_gender IS DISTINCT FROM v_cur_gender THEN
    UPDATE app.customers
       SET gender = p_gender
     WHERE organization_id = v_org AND id = v_customer;
  END IF;
  IF p_birth_date IS DISTINCT FROM v_cur_birth THEN
    UPDATE app.customers
       SET birth_date = p_birth_date
     WHERE organization_id = v_org AND id = v_customer;
  END IF;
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
