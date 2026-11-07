# Branch setup command Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One operator command, `pnpm branch-setup`, that creates on an empty database the organization "Gold's Gym", the branch "Gold's Gym Landmark" (pilot settings, profile, Landmark default prices, regular hours) and the first manager. It is safe to run twice and is used on local, staging now, and production at launch.

**Architecture:** A new workspace package `packages/branch-setup` beside `packages/member-import`. It holds the setup values (`spec.ts`), pure helpers (phone, arguments), the database work (`setup.ts`, one transaction, run as the database owner) and the CLI. The first manager is an `invited` staff row with a live `manager` grant. It becomes `active` when that person verifies the same phone by WhatsApp code (`app.link_staff_rows`, migrations `20261101000600`/`000610`). This is D094's "first manager is seeded directly".

**Tech Stack:** TypeScript on Node 26, `postgres` ^3.4.9 (already in the workspace), `tsx` (root script, like `member-import`), Vitest projects `domain` (pure tests) and `db` (local Supabase stack).

**Spec:** the user's answers of 2026-11-07, recorded as D368 in Task 4: an operator command (not a SQL file); real Landmark details on staging; the user as the first staging manager, with the phone read at run time from 1Password; organization name "Gold's Gym". Schema facts: `supabase/migrations/20261019000100_foundation.sql` (organizations, branches, `branch_pilot_settings`), `20261019000300_staff_catalog_hours.sql` (staff, grants, hours), `20261025000300_media_cards_branch_info.sql` (`branch_profiles`, `app.public_branches()`), `20261102000200_package_prices.sql` (`app.seed_default_prices`), and `tests/integration/db/support/fixtures.ts` (`seedBranch`, `seedStaffActor`).

## Global Constraints

- No new npm dependencies. The package depends on `postgres` only.
- The command runs as the database owner: it refuses unless `session_user = 'postgres'` (local stack and Supabase both use `postgres`).
- Every write happens in one transaction; any error leaves the database untouched.
- It never overwrites existing rows. Anything already present is reported as `keep` (equal) or `differs` (present but not equal to the spec), never changed.
- It never prints the manager's phone in full (`+972•••••••95` style: the first 4 and last 2 characters) and never prints the connection string or password.
- Any host other than `127.0.0.1`, `localhost` or `::1` needs `--confirm <first 8 characters of the branch id>` (the importer's rule, `packages/member-import/src/cli.ts:55-65`). The dry run is the default; only `apply` writes.
- Secrets come only through `op run --env-file=packages/branch-setup/.env.op`, which holds no secret values.
- Fixed ids, committed in `spec.ts`: organization `4a2a17fc-a4fd-4c79-81e4-c98a60300146`, branch `58f26f81-aa11-4fc0-86d5-c71b0c313e2c`. The confirm code is therefore `58f26f81`, and `PILOT_BRANCH_ID` is the branch id in every environment.
- Hebrew values for the user to approve (exact):
  - branch `name_he` "גולד'ס ג'ים לנדמרק";
  - `address_he` "רחוב הארבעה 13, תל אביב-יפו";
  - the staging manager's display name "רותם גרינהוט" (passed with `--manager-name` at run time, not committed).
- English values:
  - organization `name` "Gold's Gym";
  - branch `name_en` "Gold's Gym Landmark";
  - `address_en` "HaArba'a St 13, Tel Aviv-Yafo";
  - `whatsapp_phone_e164` "+972547109495";
  - `timezone` "Asia/Jerusalem".
- Regular hours (weekday 0 = Sunday), equal to `PILOT_REGULAR_HOURS` in `packages/booking-domain/test/cases/branch-hours-cases.ts`: 0–4 06:00–23:00; 5 07:00–17:00; 6 08:00–13:00 and 17:00–22:00.

## Review Focus

1. The phone in 1Password may be `9725…` (Meta's format, no plus), `+972 54-…` or `054…`. All must give the same E.164, and anything else must be refused before connecting (Task 1 test `normalisePhone`).
2. A re-run after a manager changed hours or the profile in the app: nothing is overwritten, and the output says `differs` (Task 2 test "keeps edited hours").
3. Pointed at staging by mistake: refused without `--confirm`. A non-owner login is refused even with it (Task 1 `checkTarget`; Task 2 test "refuses a non-owner login").
4. The manager's phone already belongs to a staff row in the organization (for example a trainer). Only the manager grant is added; no second staff row (the unique `(organization_id, phone_e164)` index would otherwise abort) (Task 2 test "adds the grant to an existing staff row").
5. The person signed up and verified that phone before the run. The row is linked and `active` at once (Task 2 test "links an account that already holds the phone").

---

### Task 1: Package, setup values and pure helpers

**Files:**
- Create: `packages/branch-setup/package.json` (`@omni/branch-setup`, private, `"type": "module"`, `exports` `./src/index.ts`, dependency `postgres: ^3.4.9`), `packages/branch-setup/tsconfig.json` (same as member-import's), `packages/branch-setup/src/spec.ts`, `src/phone.ts`, `src/args.ts`, `src/index.ts`
- Modify: root `package.json`: add the script `"branch-setup": "tsx packages/branch-setup/src/cli.ts"`, and add `&& tsc -p packages/branch-setup/tsconfig.json` to `typecheck`
- Test: `packages/branch-setup/test/spec.test.ts`, `test/phone.test.ts`, `test/args.test.ts`

**Interfaces:**
- Produces:
  - `type HoursRow = { weekday: number; start: string; end: string }` ('HH:MM').
  - `type SetupSpec = { orgId; orgName; branchId; nameHe; nameEn; whatsapp; timezone: 'Asia/Jerusalem'; addressHe; addressEn; hours: readonly HoursRow[] }` (all strings except `hours`).
  - `const LANDMARK: SetupSpec` with the Global Constraints values.
  - `normalisePhone(raw: string): string | null`, `maskPhone(e164: string): string`.
  - `type Args = { command: 'plan' | 'apply'; confirm?: string; managerName: string }`.
  - `parseArgs(argv: string[]): Args | { error: string }`.
  - `checkTarget(url: string, branchId: string, confirm: string | undefined): 'ok' | 'CONFIRM_REQUIRED'`.

- [ ] **Step 1: Write the failing tests**
  - `spec.test.ts`:
    - `LANDMARK.hours` deep-equals `PILOT_REGULAR_HOURS` mapped to 'HH:MM' strings;
    - no two rows of one weekday overlap;
    - `LANDMARK.whatsapp` matches `/^\+[1-9][0-9]{1,14}$/`;
    - both ids are UUIDs.
  - `phone.test.ts`:
    - `'972547109495'`, `'+972 54-710-9495'` and `'054-710-9495'` all give `'+972547109495'`;
    - `'12'`, `'abc'` and `''` give `null`;
    - `maskPhone('+972547109495') === '+972•••••••95'`.
  - `args.test.ts`:
    - `parseArgs(['plan', '--manager-name', 'X'])` gives `{ command: 'plan', managerName: 'X' }`;
    - a missing `--manager-name` gives an error;
    - an unknown command gives an error;
    - `checkTarget` returns `'ok'` for `postgresql://postgres:postgres@127.0.0.1:54322/postgres` with no confirm;
    - `checkTarget` returns `'CONFIRM_REQUIRED'` for the pooler URL `postgresql://postgres.gjfthqplmcusedzpkcka@aws-1-eu-central-1.pooler.supabase.com:5432/postgres` with no confirm or `'deadbeef'`;
    - it returns `'ok'` with `'58f26f81'`.
- [ ] **Step 2:** `npx -y pnpm@12.4.1 exec vitest run --project domain packages/branch-setup`. Expected: FAIL (modules missing).
- [ ] **Step 3:** Implement the four modules and wire `package.json`. Then run `npx -y pnpm@12.4.1 install` so the workspace links the new package.
- [ ] **Step 4:** Run the same vitest command. Expected: PASS. Then run `npx -y pnpm@12.4.1 typecheck`: clean.
- [ ] **Step 5:** Commit: `feat(branch-setup): setup values and argument checks`.

### Task 2: The setup transaction

**Files:**
- Create: `packages/branch-setup/src/setup.ts`
- Test: `tests/integration/db/branch-setup.test.ts` (project `db`; connects as owner with `DATABASE_URL` from `tests/integration/db/support/db.ts`)

**Interfaces:**
- Consumes: `SetupSpec`, `LANDMARK` and `maskPhone` from Task 1.
- Produces:
  - `type Manager = { phone: string; name: string }` (phone already E.164).
  - `type Step = { kind: 'create' | 'keep' | 'differs' | 'link'; what: string }`.
  - `runSetup(sql: postgres.Sql, spec: SetupSpec, manager: Manager, opts: { apply: boolean }): Promise<Step[]>`. It throws `Error('NOT_OWNER')` when `session_user <> 'postgres'`.

Behaviour of `runSetup` (one `sql.begin`; with `apply: false` it rolls back at the end, so the plan and apply paths are the same code):
1. **Organization:** `app.organizations` by `spec.orgId`. Missing: insert `(id, name)` (`create`). Present: `keep`, or `differs` when the name differs.
2. **Branch:** `app.branches` by `spec.branchId`. Missing: insert with names, timezone and WhatsApp (`create`). Present: compare those four.
3. **Pilot settings:** `app.branch_pilot_settings` for the branch: insert when missing.
4. **Prices:** `select app.seed_default_prices(branchId)`. It inserts only when the branch has no price rows. Report `create` when the count of price rows went from 0 to more than 0, else `keep`.
5. **Profile:** `app.branch_profiles`: insert `(organization_id, branch_id, address_he, address_en)` when missing, else compare the addresses.
6. **Hours:** when the branch has no `app.branch_opening_hours` rows, insert `spec.hours` (`create`). Otherwise report `keep` if the set is equal, else `differs`.
7. **Manager:**
   - Find the staff row with `phone_e164 = manager.phone` in the organization. Missing: insert `(organization_id, display_name, state 'invited', phone_e164)`; `staff_number` comes from the trigger.
   - Add a live `staff_role_grants` row `(org, branch, staff, 'manager', can_read true, can_write true)` when none exists with `revoked_at is null`.
   - For each creation, write one `app.audit_log` row: `subject_kind 'staff'`, action `'staff.create'` or `'staff.roles'`, `actor_role 'operator'`, `after_redacted {state, roles}` and `reason 'branch-setup (D094)'`. The phone never goes in `after_redacted`.
   - Then, for an `app.app_accounts` row with `verified_phone_e164 = phone` and `access_state = 'enabled'`, call `app.link_staff_rows(account, phone, org)` and report `link` when it returns more than 0.
   - The manager step's `what` strings use `maskPhone`.

- [ ] **Step 1: Write the failing tests** (each uses a fresh copy of `LANDMARK` with random `orgId` and `branchId`, and a random `+9725…` phone, so tests don't collide):
  - **"plan writes nothing":** `apply: false` returns `create` steps for the organization, branch, settings, prices, profile, hours and manager, and the organization id is absent afterwards.
  - **"apply creates a usable branch":**
    - the branch row values match;
    - 15 price rows exist;
    - the hours equal `spec.hours`;
    - `app.public_branches()` contains the branch;
    - the staff row is `invited` with a non-null `staff_number`;
    - exactly one live manager grant exists, with `can_read` and `can_write` true;
    - one `audit_log` row with action `staff.create` and `actor_role 'operator'`.
  - **"second apply changes nothing":** every step is `keep`, and the counts of hours, prices, grants and audit rows are unchanged.
  - **"keeps edited hours":** after an apply, delete Saturday's 17:00–22:00 row; a second apply reports hours `differs` and leaves 7 rows (8 windows minus one).
  - **"adds the grant to an existing staff row":** seed a staff row with the phone and a `trainer` grant. Apply leaves one staff row, which now has a live `manager` grant too.
  - **"links an account that already holds the phone":** seed an account with that `verified_phone_e164` (as `seedStaffActor` does). Apply reports `link`, and the row is `active` with `account_id` set.
  - **"refuses a non-owner login":** connect as `app_operator` (`IMPORT_URL` from `tests/integration/db/support/imports.ts`). `runSetup` rejects with `NOT_OWNER`.
- [ ] **Step 2:** `npx -y pnpm@12.4.1 exec vitest run --project db tests/integration/db/branch-setup.test.ts` (local stack up: `pnpm db:start`). Expected: FAIL (module missing).
- [ ] **Step 3:** Implement `setup.ts` as described. Export `runSetup`, `Step` and `Manager` from `src/index.ts`.
- [ ] **Step 4:** Run the same command. Expected: 7 passed. Then run `typecheck`: clean.
- [ ] **Step 5:** Commit: `feat(branch-setup): idempotent setup transaction`.

### Task 3: The command

**Files:**
- Create: `packages/branch-setup/src/cli.ts`, `packages/branch-setup/.env.op`
- Test: `tests/integration/db/branch-setup-cli.test.ts` (project `db`)

**Interfaces:**
- Consumes: `parseArgs`, `checkTarget`, `normalisePhone` and `maskPhone` (Task 1); `runSetup` (Task 2).
- Produces:
  - `main(argv: string[], env: Record<string, string | undefined>, out: (line: string) => void, spec: SetupSpec = LANDMARK): Promise<number>`. The `spec` parameter lets tests use random ids; the confirm code is `spec.branchId.slice(0, 8)`. It returns 0 on success, 2 on usage, confirm, phone or owner refusals, and 1 on database errors. When run as the entry file, it calls `main(process.argv.slice(2), process.env, console.log)` and exits with the result.
  - Environment variables:
    - `SETUP_DATABASE_URL` (required);
    - `SETUP_DATABASE_PASSWORD` (optional: set into the URL's password, percent-encoded, so the URL in `.env.op` holds no secret);
    - `SETUP_MANAGER_PHONE` (required).
  - Output: one line per step, `<kind> <what>`. Then either `Dry run: nothing written. Run again with apply to write.` or `Done. PILOT_BRANCH_ID=<branch id>`.

`.env.op` (no secrets, only references):
```
SETUP_DATABASE_URL=postgresql://postgres.gjfthqplmcusedzpkcka@aws-1-eu-central-1.pooler.supabase.com:5432/postgres?sslmode=require
SETUP_DATABASE_PASSWORD=op://Projects/GymBro - Supabase/Supabase staging - db owner
SETUP_MANAGER_PHONE=op://Projects/GymBro - WhatsApp/WHATSAPP_TEST_TO
```

- [ ] **Step 1: Write the failing tests:**
  - `main(['plan', '--manager-name', 'בדיקה'], {local owner URL, phone '972501234567'}, collect)` returns 0. The output contains `create` lines and the dry-run sentence, and no line contains `501234567`.
  - With a non-local URL and no `--confirm`, it returns 2 with the line `Refused: add --confirm 58f26f81 for a non-local database.` and never connects (use the unresolvable host `db.invalid`).
  - With phone `'abc'`, it returns 2 with `Refused: SETUP_MANAGER_PHONE is not a phone number.`
  - With a non-owner URL, it returns 2 with `Refused: run as the database owner (postgres).`
  - The `plan` runs write nothing; pass a copy of `LANDMARK` with random ids so local data from an earlier `apply` cannot change the expected `create` lines. The confirm test uses the default `LANDMARK` and expects `58f26f81`.
- [ ] **Step 2:** Run with `vitest run --project db tests/integration/db/branch-setup-cli.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement `cli.ts`. Check the URL and phone before connecting. Use `postgres(url, { max: 1, connect_timeout: 10 })` and always `sql.end()`. Catch `NOT_OWNER` and give exit code 2.
- [ ] **Step 4:** Run the Task 2 and Task 3 test files and `typecheck`. Expected: all pass, clean.
- [ ] **Step 5:** Commit: `feat(branch-setup): operator command and 1Password env file`.

### Task 4: Docs, decision, staging run

**Files:**
- Modify:
  - `docs/DECISIONS.md` (D368, after D367: the four answers verbatim with their source, plus the approved Hebrew values);
  - `docs/INFRASTRUCTURE.md` (staging: organization and branch created, how to re-run);
  - `docs/pilot/LAUNCH_READINESS.md` (O4: run `pnpm branch-setup` before the first import);
  - `docs/STATUS.md`, `docs/WORKLOG.md`;
  - `FILE_MANIFEST.json` (`node scripts/update-manifest.mjs`).
- Edit docs with a byte-preserving Python script (`.claude/rules/docs.md`).

- [ ] **Step 1: Staging dry run.** Run `op run --env-file=packages/branch-setup/.env.op -- npx -y pnpm@12.4.1 branch-setup plan --manager-name "רותם גרינהוט" --confirm 58f26f81`. Expected: `create` lines for all seven parts, the masked phone, and the dry-run sentence.
- [ ] **Step 2: Staging apply.** Run the same command with `apply`. Expected: `Done. PILOT_BRANCH_ID=58f26f81-aa11-4fc0-86d5-c71b0c313e2c`. Verify that `curl https://gymbro-api-staging.vercel.app/api/v1/public/branches` lists the branch, and that a second `plan` shows only `keep`.
- [ ] **Step 3: 1Password.** Set the field `PILOT_BRANCH_ID` in "GymBro staging - API keys" to the branch id with `op item edit`. It replaces the placeholder that DESKTOP_RELEASE.md mentions; never print other fields.
- [ ] **Step 4: Docs.** Write the docs above. WORKLOG records:
  - the run output (masked);
  - that the manager row stays `invited` until WhatsApp codes work on staging;
  - that production runs the same command with its own `.env.op` values at launch.
- [ ] **Step 5: Gates and PR.** Run `npx -y pnpm@12.4.1 test`, `test:db` and `typecheck` (quote the summary lines). Commit `docs: branch setup on staging (D368)`, then open a PR with `gh pr merge --auto --merge`.
