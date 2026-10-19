-- Security review finding on the H1 hardening: the period_kind/provider_kind binding (D106) is only
-- checked when a period or template is written. A later change of provider_profiles.provider_kind
-- would leave existing periods and templates bound to the wrong kind, so it is rejected while any
-- of them references the profile. The row is left untouched; there is no automatic migration.
-- SECURITY INVOKER like every trigger: it reads two branch-scoped tables under RLS (checked in T13).

CREATE FUNCTION app.guard_provider_kind() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF NEW.provider_kind IS NOT DISTINCT FROM OLD.provider_kind THEN
    RETURN NEW;
  END IF;
  IF EXISTS (SELECT 1 FROM app.availability_periods p
              WHERE p.organization_id = OLD.organization_id AND p.branch_id = OLD.branch_id
                AND p.provider_profile_id = OLD.id)
     OR EXISTS (SELECT 1 FROM app.availability_templates t
                 WHERE t.organization_id = OLD.organization_id AND t.branch_id = OLD.branch_id
                   AND t.provider_profile_id = OLD.id) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'INVALID_REQUEST';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER provider_profiles_kind_guard BEFORE UPDATE OF provider_kind ON app.provider_profiles
  FOR EACH ROW EXECUTE FUNCTION app.guard_provider_kind();
