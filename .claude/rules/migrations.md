---
paths:
  - "supabase/migrations/**"
  - "supabase/config.toml"
  - "tests/integration/db/**"
---

# Migrations and database tests

- Never edit a migration that is already on `main` (a hook blocks it). Change behaviour with a new file `supabase/migrations/YYYYMMDDNNNNNN_name.sql`, numbered after the last one, and `CREATE OR REPLACE` the function there.
- `SECURITY DEFINER` functions set `search_path = ''` and schema-qualify everything, including built-ins (`pg_catalog.now()`, `app.ctx_account()`).
- Changing a function's signature means `DROP FUNCTION` the old one and re-issuing its `REVOKE`/`GRANT EXECUTE` lines. Copy them from the migration that created it.
- Errors are raised as bare codes (`RAISE EXCEPTION 'DESK_REQUEST_CLOSED'`). Every new code needs an entry in `packages/booking-domain/src/errors.ts` and text in both halves of `packages/strings/src/errors.ts`. The strings package is `clients`' area: `server` names the text in its report, and the lead routes it to `clients`.
- Lock order on the phone paths:
  1. the per-phone advisory lock, taken exactly as the existing phone functions do (copy the key expression from the latest migration that defines them; currently `hashtextextended('phone:' || phone, 0)`);
  2. the account's request rows;
  3. the account row;
  3a. the `account_branch_signouts` marker row, right after the account row (D502);
  4. registry, member, then staff rows.

  Re-check every precondition after a lock is taken.
- New tables use UUID primary keys (`gen_random_uuid()`), integer minor units for money and `timestamptz` for instants. Where the vendored `supabase-postgres-best-practices` skill suggests bigint identity or other conventions, the project's conventions win.
- PostgreSQL constraints are the final guard (D157). Business rules live in the API transaction and the domain package.
- Tests come first: write the DB test, run it, and see the expected failure before writing SQL. Concurrency tests park a backend on a lock with the existing helpers in `tests/integration/db`.
- Verify inside one hold of the machine-wide `supabase` slot, so no other worktree resets the shared stack between your reset and your tests. Run it in Git Bash (the Bash tool), which passes its own bash by its Windows path as `scripts/android-gate.sh` does, since the helper's shell, cmd.exe, can find WSL's `bash` first: `node scripts/lock/slot.mjs supabase "$(cygpath -w "$BASH")" -c 'npx supabase db reset >/dev/null 2>&1 && bash scripts/gate.sh'`.
