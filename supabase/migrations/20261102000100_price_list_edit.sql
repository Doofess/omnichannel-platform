-- D310 (2026-11-02): the price list is edited by the chain admin and the operator only; the branch manager reads it.
DELETE FROM app.role_permissions WHERE role = 'manager' AND permission = 'price_list.edit';
