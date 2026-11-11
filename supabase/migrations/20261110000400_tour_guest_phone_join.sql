-- Automatic "joined" (D401) within the tour's own branch (D408: branches are isolated from each other).
--
-- 1. A guest-phone correction on a started tour marks it joined when an active member record of the tour's branch, created
--    or made active since the tour started, already has that phone. Until now only a member-side change (insert, reactivation, phone change) marked tours. Staff who
--    correct a phone see the result, so a match at another branch would tell them whether a phone is a member there; in
--    their own branch they can already read the members, so it reveals nothing new.
-- 2. app.tour_mark_joined (as in 20261110000200_standing_and_joined_fixes.sql) matched tours anywhere in the organization;
--    it now matches only tours of the member record's branch (user answer, 2026-11-10: "Same branch only"). The rest is
--    copied unchanged.

CREATE OR REPLACE FUNCTION app.tour_join_on_guest_phone() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  UPDATE app.tours t
     SET joined = true, joined_source = 'auto', joined_at = pg_catalog.now()
   WHERE t.id = NEW.id
     AND t.status = 'confirmed'
     AND t.starts_at <= pg_catalog.now()
     AND t.guest_erased_at IS NULL
     AND t.ends_at > pg_catalog.now() - interval '90 days'
     AND NOT t.joined
     AND EXISTS (
       SELECT 1 FROM app.member_records m
        WHERE m.organization_id = t.organization_id
          AND m.branch_id = t.branch_id
          AND m.phone_e164 = t.guest_phone_e164
          AND m.active
          -- joined means joined after the tour started (D401): a guest who was already an active member is never
          -- marked. A record created or made active again since the start counts, as on the member side; a phone
          -- change keeps no time, so a member whose phone changed after the start is left to staff.
          AND GREATEST(m.created_at, m.activity_changed_at) >= t.starts_at
     );
  RETURN NULL;
END
$$;
REVOKE ALL ON FUNCTION app.tour_join_on_guest_phone() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.tour_join_on_guest_phone() TO app_api;

CREATE TRIGGER tours_join_on_guest_phone
  AFTER UPDATE OF guest_phone_e164 ON app.tours
  FOR EACH ROW
  WHEN (NEW.guest_phone_e164 IS DISTINCT FROM OLD.guest_phone_e164 AND NEW.guest_phone_e164 IS NOT NULL
        AND NOT NEW.joined AND NEW.status = 'confirmed')
  EXECUTE FUNCTION app.tour_join_on_guest_phone();

CREATE OR REPLACE FUNCTION app.tour_mark_joined() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  UPDATE app.tours t
     SET joined = true, joined_source = 'auto', joined_at = pg_catalog.now()
   WHERE t.organization_id = NEW.organization_id
     AND t.branch_id = NEW.branch_id
     AND t.guest_phone_e164 = NEW.phone_e164
     AND t.status = 'confirmed'
     AND t.starts_at <= pg_catalog.now()
     AND t.guest_erased_at IS NULL
     AND t.ends_at > pg_catalog.now() - interval '90 days'
     AND NOT t.joined;
  RETURN NULL;
END
$$;
REVOKE ALL ON FUNCTION app.tour_mark_joined() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.tour_mark_joined() TO app_api;
