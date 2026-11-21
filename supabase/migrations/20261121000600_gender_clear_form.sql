-- D493 (issue #165): clearing a gender clears that record's form of address. Staff may clear a member's or a staff
-- member's gender (null clears one, D467); until now the record kept the form of its old gender, and
-- app.account_form_on_link (20261121000300) then handed that stale form to an account bound or linked to the record
-- later. Now the record's form goes with its gender: a cleared gender leaves it null, and an account bound later gets
-- none. Copy that reads the record's form (member cards and booking forms in both apps, a staff member's name in
-- notices to others) uses the slash fallback; notices that read a bound account's form first
-- (app.notice_subject_form) keep that account's form.
-- Accounts already bound keep their form: app.account_form_follow still fires only WHEN (NEW.gender IS NOT NULL), and the
-- person can change their form in Settings. An insert without a gender keeps the form it was given (the import arm's
-- check, 20261120000200 section 7, is unchanged). The triggers person_gender_sync on app.customers and
-- app.staff_members stay as they are (BEFORE INSERT OR UPDATE OF gender) and call this body.
CREATE OR REPLACE FUNCTION app.person_gender_sync() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF NEW.gender IS NOT NULL THEN
    NEW.form_of_address := app.form_for_gender(NEW.gender);
  ELSIF TG_OP = 'UPDATE' AND OLD.gender IS NOT NULL THEN
    NEW.form_of_address := NULL;
  END IF;
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION app.person_gender_sync() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.person_gender_sync() TO app_api;
