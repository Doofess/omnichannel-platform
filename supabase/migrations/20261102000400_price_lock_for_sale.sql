-- Plan 31, Task 4: the API reads the price entry it sells FOR SHARE, so a concurrent price change or retirement waits for
-- the sale (and a sale that starts after it sees the committed price). A plain SELECT ... FOR SHARE as app_api cannot do
-- that: row locking applies the UPDATE policy of package_prices (price_list.edit, chain admin only), which would hide the
-- row from every seller. This definer function takes the lock under the owner and returns the row only to an actor who
-- may sell in this branch, the same gate as check_sale_price (the sale trigger), so it is no oracle for anyone else.

CREATE FUNCTION app.lock_price_for_sale(p_price uuid) RETURNS SETOF app.package_prices
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT COALESCE(app.ctx_org() IS NOT NULL AND app.ctx_branch() IS NOT NULL AND app.actor_can('packages.sell'), false) THEN
    RETURN;
  END IF;
  RETURN QUERY
    SELECT p.*
      FROM app.package_prices p
     WHERE p.id = p_price AND p.organization_id = app.ctx_org() AND p.branch_id = app.ctx_branch()
       FOR SHARE;
END
$$;
REVOKE ALL ON FUNCTION app.lock_price_for_sale(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.lock_price_for_sale(uuid) TO app_api;
