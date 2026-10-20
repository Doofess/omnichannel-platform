-- A worker transaction stamps inbox rows with its start time and commits later. Bounding it to 60 s lets the inbox
-- API hand out a `next_since` two minutes before the read, so a since-poll never skips a row committed after the
-- previous poll (Codex T7). The setting applies to every new session of the worker login.
ALTER ROLE app_worker_authenticator SET transaction_timeout = '60s';
