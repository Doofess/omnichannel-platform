-- The fingerprint of the token an attempt was sent with. A DeviceNotRegistered answer (ticket or receipt) invalidates the
-- device only while it still holds that token, so a late answer for an old token cannot kill a re-registered one.
-- app_worker already holds table-level SELECT, INSERT, UPDATE on push_attempts, so the new column needs no grant.
ALTER TABLE app.push_attempts ADD COLUMN sent_token_fingerprint bytea;
