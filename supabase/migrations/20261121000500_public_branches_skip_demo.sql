-- The public branch list leaves out the store-review demo organization (is_demo, NOT NULL). The demo branch now has a
-- profile so its own page answers (app.public_branch_info is unchanged), but it must not appear in the list.
-- IS FALSE: a NULL could never let a demo organization through.
CREATE OR REPLACE FUNCTION app.public_branches()
RETURNS TABLE (branch_id uuid, name_he text, name_en text)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT b.id, b.name_he, b.name_en
    FROM app.branches b
    JOIN app.organizations o ON o.id = b.organization_id
    JOIN app.branch_profiles p ON p.organization_id = b.organization_id AND p.branch_id = b.id
   WHERE b.status = 'active'
     AND o.is_demo IS FALSE
   ORDER BY b.name_he, b.id
$$;
