-- Plan 37b, Task 2 (D335, D207): staff-card management becomes a matrix permission. The role set is unchanged (the whole
-- manager family, the same roles `isManagerFamily` named); the API now checks `can(role, 'cards.manage')` and clients
-- gate on the permission from /me. app.role_permissions mirrors ROLE_PERMISSIONS; the db test compares them.
INSERT INTO app.role_permissions (role, permission) VALUES
  ('manager', 'cards.manage'),
  ('vice_manager', 'cards.manage'),
  ('fitness_manager', 'cards.manage'),
  ('area_manager', 'cards.manage'),
  ('chain_admin', 'cards.manage')
ON CONFLICT (role, permission) DO NOTHING;
