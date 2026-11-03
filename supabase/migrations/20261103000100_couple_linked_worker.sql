-- Plan 33, Task 3 (D320): couple_linked notices for direct links.
-- The notification worker checks a couple.linked event against app.couples before it tells the two members: the couple must
-- exist in the event's organization and branch, be live, and name the payload's two members. It reads only the columns it
-- needs and writes nothing. (Row policy as couple_link_requests_worker_select in 20261027000300.)

GRANT SELECT (id, organization_id, branch_id, member_a, member_b, unlinked_at) ON app.couples TO app_worker;
CREATE POLICY couples_worker_select ON app.couples FOR SELECT TO app_worker USING (true);
