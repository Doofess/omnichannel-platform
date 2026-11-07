-- Phone sign-in server, Task 7 (design 2026-11-07 section 2.12): store-review logins and the demo organization.
-- App Store and Google Play reviewers cannot receive a WhatsApp code to a number in a gym's member list. A review login is
-- a fixed six-digit code for a listed number (REVIEW_LOGINS, set by the operator in the API environment). It works only
-- when the operator also listed the number in app.review_phones and every row that holds it (phone registry, staff) is
-- in an organization the operator marked is_demo, so a number that also belongs to a real gym gets the normal WhatsApp
-- code. The reviewers' demo organization is seeded by
-- packages/branch-setup/src/demo.ts. Store reviewers cannot reach a desk, and their account may sit unused for more than
-- 12 months, so a review number is never dormant.

-- 1. The flag --------------------------------------------------------------------------------------------------------------

ALTER TABLE app.organizations ADD COLUMN is_demo boolean NOT NULL DEFAULT false;

-- Only the operator (the database owner) sets or clears it. SECURITY INVOKER and judged on current_user, like
-- guard_staff_phone, so the owner (operator SQL, migrations, seeding) is not checked and the API's own roles are.
CREATE FUNCTION app.guard_org_is_demo() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF current_user IN ('app_api', 'app_worker')
     AND (CASE WHEN TG_OP = 'INSERT' THEN NEW.is_demo ELSE NEW.is_demo IS DISTINCT FROM OLD.is_demo END) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'FORBIDDEN';
  END IF;
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION app.guard_org_is_demo() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.guard_org_is_demo() TO app_api;

CREATE TRIGGER organizations_is_demo_guard BEFORE INSERT OR UPDATE ON app.organizations
  FOR EACH ROW EXECUTE FUNCTION app.guard_org_is_demo();

-- The numbers the operator lists for store review: the phones of REVIEW_LOGINS, written by `pnpm review:seed-demo`. A demo
-- organization's trainer may register numbers (members.register), so membership of a demo organization alone does not
-- make a review number. Only the owner writes it; the API's roles have no privilege on it. Removing a number from
-- REVIEW_LOGINS stops its fixed code at once; the operator deletes its row here to make it dormant-checked again.
CREATE TABLE app.review_phones (
  phone_e164 text PRIMARY KEY CHECK (phone_e164 ~ '^\+[1-9][0-9]{7,14}$'),
  created_at timestamptz NOT NULL DEFAULT pg_catalog.now()
);
ALTER TABLE app.review_phones ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.review_phones FORCE ROW LEVEL SECURITY;
REVOKE ALL ON app.review_phones FROM PUBLIC;
REVOKE ALL ON app.review_phones FROM app_api;

-- 2. The review-number test --------------------------------------------------------------------------------------------------

-- True only when the operator listed the phone in app.review_phones, at least one phone_registry or staff_members row
-- holds it, and every such row is in an organization with is_demo. DEFINER because app_api cannot read other
-- organizations' rows or app.review_phones. The API calls it only for numbers listed in REVIEW_LOGINS, and
-- sign_in_lookup only for an account that would otherwise be dormant.
CREATE FUNCTION app.sign_in_review_phone_ok(p_phone text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (SELECT 1 FROM app.review_phones rp WHERE rp.phone_e164 = p_phone)
     AND COALESCE((SELECT pg_catalog.bool_and(o.is_demo)
                     FROM (SELECT rg.organization_id FROM app.phone_registry rg WHERE rg.phone_e164 = p_phone
                           UNION ALL
                           SELECT sm.organization_id FROM app.staff_members sm WHERE sm.phone_e164 = p_phone) h
                     JOIN app.organizations o ON o.id = h.organization_id), false)
$$;
REVOKE ALL ON FUNCTION app.sign_in_review_phone_ok(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.sign_in_review_phone_ok(text) TO app_api;

-- 3. Lookup: a review number is never dormant ------------------------------------------------------------------------------

-- As in 20261107000600 (with its recovery branch), plus: dormant is also false when app.sign_in_review_phone_ok(p_phone).
-- The CASE reads the review test only for an account that is past 12 months. sign_in_bind reads dormancy from here, so
-- it follows without being replaced.
CREATE OR REPLACE FUNCTION app.sign_in_lookup(p_phone text) RETURNS TABLE (account_id uuid, access_state text, dormant boolean)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT c.id AS account_id, c.access_state AS access_state,
         CASE WHEN app.account_last_used(c.id) < pg_catalog.now() - interval '12 months'
              THEN NOT app.sign_in_review_phone_ok(p_phone)
              ELSE false END AS dormant
    FROM (SELECT a.id, a.access_state, a.created_at, 0 AS src,
                 CASE a.access_state WHEN 'enabled' THEN 0 WHEN 'recovery_locked' THEN 1 ELSE 2 END AS rank
            FROM app.app_accounts a
           WHERE a.verified_phone_e164 = p_phone
          UNION ALL
          SELECT a.id, a.access_state, a.created_at, 1 AS src, 0 AS rank
            FROM app.recovery_requests r
            JOIN app.app_accounts a ON a.id = r.old_account_id
           WHERE r.state = 'awaiting_verification' AND r.new_phone_e164 = p_phone) c
   ORDER BY c.src, c.rank, c.created_at, c.id
   LIMIT 1
$$;
