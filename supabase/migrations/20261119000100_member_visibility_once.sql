-- L28 (D470): the member list's visibility is evaluated once per statement, not once per row. The SELECT policies on
-- member_records, customers, trainer_assignments, workout_packages and credit_ledger called app.staff_sees_member(row's member)
-- per row: for a trainer that is two index scans per row (the trainee check, then the appointment check), and customers
-- repeated it for every visible member_records row. With 2000 members in the branch the list took 6184 ms as app_api against
-- 8.7 ms as the owner. app.actor_trainer_member_ids() returns the actor's trainee/own-appointment member ids once (an
-- InitPlan); a policy tests membership in that array. Same rule as staff_sees_member (D380, D133), which stays as is for the
-- policies and definer functions not changed here: staff, and for the trainer role only current trainees (actor_trains_member)
-- or members with an appointment of this provider in the branch, cancelled ones included. Session, grant, role and branch
-- checks still run in every statement (D162, D377): actor_is_staff() and ctx_role() are evaluated per statement, nothing is
-- cached across statements. customer_numbers_select and consultant_assignments_select do not call staff_sees_member (the
-- first reads member_records, whose policy is changed here) and are left as they are. Only the staff_sees_member call changes
-- in each policy; every other condition is as pg_policies showed it at 20261117000100.

CREATE OR REPLACE FUNCTION app.actor_trainer_member_ids() RETURNS uuid[]
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT CASE
    WHEN app.actor_is_staff() THEN COALESCE((
      SELECT pg_catalog.array_agg(DISTINCT s.member_id)
      FROM (
        SELECT ta.member_id
        FROM app.trainer_assignments ta
        WHERE ta.organization_id = app.ctx_org()
          AND ta.branch_id = app.ctx_branch()
          AND ta.trainer_staff_id = app.actor_staff_id()
          AND ta.valid_from <= pg_catalog.now()
          AND (ta.valid_until IS NULL OR ta.valid_until > pg_catalog.now())
        UNION
        SELECT ap.member_id
        FROM app.appointments ap
        WHERE ap.organization_id = app.ctx_org()
          AND ap.branch_id = app.ctx_branch()
          AND ap.provider_staff_id = app.actor_staff_id()
          AND ap.member_id IS NOT NULL
      ) s), ARRAY[]::uuid[])
    ELSE ARRAY[]::uuid[]
  END
$$;
REVOKE ALL ON FUNCTION app.actor_trainer_member_ids() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.actor_trainer_member_ids() TO app_api;

DROP POLICY IF EXISTS member_records_select ON app.member_records;
CREATE POLICY member_records_select ON app.member_records AS PERMISSIVE FOR SELECT TO app_api USING (
  organization_id = app.ctx_org() AND branch_id = app.ctx_branch()
  AND (COALESCE((SELECT app.actor_is_staff()) AND ((SELECT app.ctx_role()) <> 'trainer' OR member_records.id = ANY ((SELECT app.actor_trainer_member_ids())::uuid[])), false)
       OR id = (SELECT app.actor_member_id()))
);

DROP POLICY IF EXISTS customers_select ON app.customers;
CREATE POLICY customers_select ON app.customers AS PERMISSIVE FOR SELECT TO app_api USING (
  organization_id = app.ctx_org()
  AND EXISTS (SELECT 1 FROM app.member_records m
              WHERE m.customer_id = customers.id
                AND (COALESCE((SELECT app.actor_is_staff()) AND ((SELECT app.ctx_role()) <> 'trainer' OR m.id = ANY ((SELECT app.actor_trainer_member_ids())::uuid[])), false)
                     OR m.id = (SELECT app.actor_member_id())))
);

DROP POLICY IF EXISTS trainer_assignments_select ON app.trainer_assignments;
CREATE POLICY trainer_assignments_select ON app.trainer_assignments AS PERMISSIVE FOR SELECT TO app_api USING (
  organization_id = app.ctx_org() AND branch_id = app.ctx_branch()
  AND (COALESCE((SELECT app.actor_is_staff()) AND ((SELECT app.ctx_role()) <> 'trainer' OR trainer_assignments.member_id = ANY ((SELECT app.actor_trainer_member_ids())::uuid[])), false)
       OR member_id = (SELECT app.actor_member_id()))
);

DROP POLICY IF EXISTS workout_packages_select ON app.workout_packages;
CREATE POLICY workout_packages_select ON app.workout_packages AS PERMISSIVE FOR SELECT TO app_api USING (
  organization_id = app.ctx_org() AND branch_id = app.ctx_branch()
  AND ((COALESCE((SELECT app.actor_is_staff()) AND ((SELECT app.ctx_role()) <> 'trainer' OR workout_packages.member_id = ANY ((SELECT app.actor_trainer_member_ids())::uuid[])), false)
        AND (app.ctx_role() <> 'receptionist' OR kind = 'counselling'))
       OR member_id = (SELECT app.actor_member_id()))
);

DROP POLICY IF EXISTS credit_ledger_select ON app.credit_ledger;
CREATE POLICY credit_ledger_select ON app.credit_ledger AS PERMISSIVE FOR SELECT TO app_api USING (
  organization_id = app.ctx_org() AND branch_id = app.ctx_branch()
  AND ((COALESCE((SELECT app.actor_is_staff()) AND ((SELECT app.ctx_role()) <> 'trainer' OR credit_ledger.member_id = ANY ((SELECT app.actor_trainer_member_ids())::uuid[])), false)
        AND (app.ctx_role() <> 'receptionist'
             OR (SELECT app.ledger_is_counselling(credit_ledger.package_id, credit_ledger.appointment_id))))
       OR member_id = (SELECT app.actor_member_id()))
);
