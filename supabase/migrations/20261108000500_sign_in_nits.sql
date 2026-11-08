-- Sign-in nits. desk_requests_open is the body of 20261107000400_desk_sign_in.sql with its built-in calls schema-qualified
-- (pg_catalog.upper, pg_catalog.substr, pg_catalog.replace); nothing else changes. Same signature, so the grants stay.

CREATE OR REPLACE FUNCTION app.desk_requests_open()
 RETURNS TABLE(id uuid, phone_e164 text, requested_at timestamp with time zone, reference text, member_id uuid, member_name text, staff_id uuid, staff_name text, version bigint, kind text, client text)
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
  SELECT r.id, r.phone_e164, r.created_at, pg_catalog.upper(pg_catalog.substr(pg_catalog.replace(r.id::text, '-', ''), 1, 6)), m.id, c.display_name,
         s.id, s.display_name, r.version, r.kind, r.client
    FROM app.desk_verification_requests r
    LEFT JOIN app.app_accounts a ON a.id = r.account_id
    LEFT JOIN app.phone_registry rg
           ON rg.organization_id = r.organization_id AND rg.branch_id = r.branch_id AND rg.phone_e164 = r.phone_e164
    LEFT JOIN app.member_records m
           ON m.organization_id = rg.organization_id AND m.branch_id = rg.branch_id AND m.id = rg.member_id
          AND m.admission_state = 'registered'
    LEFT JOIN app.customers c ON c.organization_id = m.organization_id AND c.id = m.customer_id
    LEFT JOIN LATERAL (
      SELECT sm.id, sm.display_name
        FROM app.staff_members sm
       WHERE sm.organization_id = r.organization_id
         AND sm.phone_e164 = r.phone_e164
         AND sm.state IN ('active', 'invited')
         AND (r.kind = 'sign_in' OR sm.account_id IS NULL OR sm.account_id = r.account_id)
         AND EXISTS (SELECT 1 FROM app.staff_role_grants g
                      WHERE g.organization_id = sm.organization_id AND g.branch_id = r.branch_id
                        AND g.staff_id = sm.id AND g.revoked_at IS NULL)
       ORDER BY sm.id
       LIMIT 1
    ) s ON true
   WHERE r.organization_id = app.ctx_org()
     AND r.branch_id = app.ctx_branch()
     AND r.state = 'open'
     AND r.created_at > pg_catalog.now() - interval '24 hours'
     AND (r.kind = 'sign_in' OR (a.verified_phone_e164 IS NULL AND a.access_state = 'enabled'))
   ORDER BY r.created_at, r.id;
END
$function$;

REVOKE ALL ON FUNCTION app.desk_requests_open() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.desk_requests_open() TO app_api;
