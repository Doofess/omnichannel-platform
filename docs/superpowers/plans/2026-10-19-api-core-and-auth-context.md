# API Core and Auth Context Implementation Plan (Plan 2)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Stand up `apps/api` (Hono on Vercel). Every request runs as the non-owner role `app_api` under a verified, transaction-local actor context. Per-actor RLS, idempotent operations, Supabase JWT verification, the SMS step (code sent and checked by Supabase Auth with Twilio Verify, challenge state owned by the API), phone admission, staff step-up and manager import approval all sit behind that boundary. This plan adds no booking endpoints.

**Architecture:**
- A Hono app exports `app`, and tests drive it with plain `Request` objects through `app.request(...)`.
- Each authenticated request takes these steps:
  1. Verify the Supabase access token with `jose` against the project JWKS, accepting asymmetric algorithms only.
  2. Open one Drizzle/postgres.js transaction as `app_api_authenticator`.
  3. `SET LOCAL ROLE app_api` and set the `app.*` GUCs.
  4. Run the command inside that transaction.
- RLS policies never trust the GUCs alone. They call private `SECURITY DEFINER` helpers that re-check the live session, epoch, grant and binding rows. Operator-only policies also require `session_user = 'app_operator'`, a separate login that the API never uses.
- Policies call helpers as `(select app.actor_...())` so each is evaluated once per statement.
- Postgres constraints stay the final guard (D157).

**Tech Stack:** All versions verified on the npm registry on 2026-10-19.
- hono 4.13.13
- @hono/node-server 2.1.5 (local dev server only)
- jose 6.2.12
- drizzle-orm 0.45.4
- postgres 3.4.9
- zod 4.6.7
- vercel 64.5.0 (CLI, dev dependency)
- The existing toolchain: TypeScript 7, Vitest 5, pnpm 12, Supabase CLI 2.121.0 and Node 26.

Do not add `@supabase/supabase-js` to the API. Clients use it for Google, Apple and email sessions (D164). The API verifies the JWT and calls the Supabase Auth REST endpoints for the SMS step with plain `fetch` (D165).

**Spec:**
- `docs/DECISIONS.md` D155–D165. D162 scope, D163 Hono/Vercel, D164 auth split and D165 SMS challenge ownership govern. User answers of 2026-10-19: manager import approval is an API endpoint behind staff step-up (Q19), and one SMS step-up per sign-in covers all of a staff member's branches (D096).
- `docs/pilot/DATA_MODEL_AND_API.md` §3.1 (RLS actors), §4.6 (phone admission), §5.1 (wire rules), §5.2 `Me`, §5.3 (auth/account endpoints) and §6 (errors).
- `docs/pilot/AUTHENTICATION.md`
- Plan-1 deferred list in `docs/WORKLOG.md` (the plan-1 handoff entry).

## Global Constraints

- Synthetic data only. Test phones are `+97250000` followed by 4 digits (`randomPhone()`). No real names or numbers.
- No secrets in Git; `.env*` stays ignored.
  - The only committed credential is the local-only authenticator password `local-only-app-api`. It is set by test global-setup, never by a migration.
  - Each environment sets its password out-of-band with `ALTER ROLE app_api_authenticator PASSWORD ...`.
  - Through Supavisor, the user name is `app_api_authenticator.<project_ref>`.
- All paths are under `/api/v1`. JSON is `snake_case`.
- Responses use `{data, operation_id?, request_id}`. Errors use `application/problem+json` with `{type:"about:blank", title, status, code, detail, request_id, operation_id?, field_errors?, current_version?, retry_after_seconds?}` (§5.1).
- HTTP status comes only from `ERROR_HTTP_STATUS` in `@omni/booking-domain`. Postgres `P0001` messages equal §6 codes.
  - `23P01` maps to `SLOT_UNAVAILABLE`.
  - `LEDGER_MISMATCH`, `FUNDING_MISMATCH`, `APPEND_ONLY`, any unknown `P0001` message and any other SQLSTATE map to `TEMPORARILY_UNAVAILABLE` with an error log line, and never leak SQL text.
- Every response carries `Cache-Control: private, no-store`.
- Timezone `Asia/Jerusalem`. Instants are ISO strings with offset.
- Schema `app` stays unexposed: `anon` and `authenticated` get nothing, and there is no DELETE grant except the existing review_fixes exceptions.
- Every new table gets ENABLE + FORCE RLS, explicit per-command policies and grants.
- Every migration that adds functions ends with `REVOKE ALL ON ALL FUNCTIONS IN SCHEMA app FROM PUBLIC; GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA app TO app_api;`.
- `SECURITY DEFINER` functions set `search_path = ''`, schema-qualify everything, and re-check the actor themselves (§3.1: elevation is not a fix for a denied policy).
  - They rely on their owner `postgres` having `BYPASSRLS`. This was verified locally with `pg_roles`, and Task 2 asserts it.
- Migrations are named `<14-digit>_<name>.sql`, sort after `20261019001200`, and apply cleanly with `pnpm exec supabase db reset`.
- Secrets in requests and responses (SMS codes, Supabase session tokens) are never logged, never stored, and never part of an idempotency hash or a replayed result. The API never generates or stores SMS codes (D165).
- Commits end with the attribution trailer the executing session specifies.
- Package manager pnpm. Use the Supabase CLI and Docker CLI only, with no MCP database tools.

## Review Focus

1. **A token with `alg: HS256` or `alg: none`, or the wrong `iss`/`aud`, returns 401 `UNAUTHENTICATED`.** It must never fall back to a shared secret. Test: `auth.test.ts › rejects symmetric and unsigned tokens` (Task 5).
2. **After `security_epoch` is bumped, a still-unexpired JWT for the old session returns 401 `SESSION_REVOKED`**, and RLS returns zero rows for that session even if the API check is bypassed. Tests:
   - `auth.test.ts › epoch bump revokes old session` (Task 5)
   - `actor-rls.test.ts › stale epoch sees nothing` (Task 3)
3. **Pooled-connection leak: the next transaction on the same connection sees no actor or role.** `current_user` is the authenticator again and `app.ctx_account()` is null. Test: `db-client.test.ts › context does not survive the transaction` (Task 4).
4. **Two concurrent requests with the same Idempotency-Key and body run the command once.** The other gets `OPERATION_IN_PROGRESS` or the replayed result. A different body gets `IDEMPOTENCY_CONFLICT`. Test: `operations.test.ts › concurrent duplicate key runs once` (Task 6).
5. **`X-Acting-Role: manager` from an account with no live manager grant, or without step-up this session, is denied.** The response is `STAFF_GRANT_REQUIRED` or `STAFF_STEP_UP_REQUIRED`, and RLS independently returns zero rows. Tests:
   - `acting-role.test.ts › claimed role without grant is denied` (Task 5)
   - `actor-rls.test.ts › forged acting role sees nothing` (Task 3)

---

## File Structure

```
apps/api/
  package.json              @omni/api; deps pinned above; scripts dev/test/typecheck
  tsconfig.json             extends ../../tsconfig.base.json
  vercel.json               {"regions":["fra1"]}
  src/index.ts              export default createApp(depsFromEnv())  (Vercel entry)
  src/app.ts                createApp(deps): Hono (route mounting, request_id, error handler)
  src/dev.ts                @hono/node-server local runner (not deployed)
  src/env.ts                parseEnv(process.env): Env (zod)
  src/http/problem.ts       toProblem(err, requestId): Response; mapPgError(err): DomainError
  src/http/respond.ts       ok(c, data, {status?, operationId?})
  src/db/client.ts          createDb(url): Db; withActor(db, ctx, fn); withAccount(db, id, fn)
  src/auth/jwt.ts           createJwtVerifier(opts): JwtVerifier
  src/auth/session.ts       resolveSession(db, token): Promise<SessionInfo>
  src/auth/actor.ts         authMiddleware, actingRoleMiddleware, ActorContext
  src/ops/idempotency.ts    runIdempotent(...)
  src/ops/routes.ts         GET /operations/:id
  src/sms/verify-client.ts  SupabaseVerifyClient port; GoTrueVerifyClient; FakeVerifyClient; DisabledVerifyClient
  src/sms/challenges.ts     startChallenge / completeChallenge (API-side state and limits)
  src/routes/phone.ts       /auth/phone-challenges[...]
  src/routes/staff.ts       /auth/staff-challenges[...]
  src/routes/admission.ts   /me/admission-checks
  src/routes/me.ts          /me, /me/signup-profile, /me/preferences, /auth/signout, /auth/configuration
  src/routes/passkey.ts     passkey stub boundary
  src/routes/imports.ts     manager import review and approval
  test/support/harness.ts   testApp(), signToken(), local JWKS; reuses tests/integration fixtures
  test/*.test.ts
supabase/migrations/
  20261019001300_api_actor_context.sql
  20261019001400_actor_rls.sql
  20261019001500_sms_challenges_admission.sql
  20261019001600_import_approval_capture.sql
tests/integration/db/support/db.ts        asApi requires an actor
tests/integration/db/support/fixtures.ts  seedSession, seedStaffActor, seedMemberActor, managerActor
tests/integration/db/{actor-context,actor-rls,admission,import-approval}.test.ts
```

Vitest gets a third project, `api` (`apps/api/test/**/*.test.ts`, `fileParallelism: false`, same global setup). The duplicated `globalSetup` key in the `db` project is removed in Task 1.

---

### Task 1: API workspace, Hono app, error mapping, Vercel and CI

**Files:**
- Create: `apps/api/{package.json,tsconfig.json,vercel.json}`, `apps/api/src/{index.ts,app.ts,dev.ts,env.ts}`, `apps/api/src/http/{problem.ts,respond.ts}`, `apps/api/test/problem.test.ts`
- Modify:
  - `vitest.config.ts`: add the `api` project and drop the duplicate `globalSetup`.
  - Root `package.json`: script `test:api` (`vitest run --project api`), and `typecheck` includes `apps/api`.
  - `.github/workflows/ci.yml`: run `pnpm test:api` after `pnpm test:db`.

**Interfaces:**
- Produces:
  - `createApp(deps: AppDeps): Hono`, with `AppDeps = { env: Env; db: Db; verifyJwt: JwtVerifier; verify: SupabaseVerifyClient; now?: () => Date }`. Later tasks fill in the types.
  - `toProblem(err: unknown, requestId: string): Response`
  - `mapPgError(err: unknown): DomainError`
  - `ok(c, data, opts?: { status?: number; operationId?: string }): Response`
- Every response carries `x-request-id`. It echoes a valid inbound UUID, or else a fresh `crypto.randomUUID()`.
- `Env` comes from zod over `process.env`:
  - `API_DATABASE_URL`
  - `SUPABASE_URL`
  - `SUPABASE_JWT_ISSUER` (default `${SUPABASE_URL}/auth/v1`)
  - `SUPABASE_PUBLISHABLE_KEY` (the `apikey` header for Auth REST calls)
  - `REQUEST_DIGEST_KEY` (min length 32; keys the idempotency digest of secret fields)
  - `VERIFY_MODE` (`supabase|fake|disabled`)
  - `APPLE_ENABLED` (boolean, default false)

- [ ] **Step 1: Write failing tests in `apps/api/test/problem.test.ts`**
  - `unknown route → 404 problem+json`: `content-type` starts with `application/problem+json`, `body.code === 'NOT_FOUND'`, and `body.request_id` matches the `x-request-id` header.
  - `DomainError('VERSION_CONFLICT') thrown in a route → 409`
  - `mapPgError({code:'P0001', message:'NO_CREDIT'}).code === 'NO_CREDIT'`
  - `mapPgError({code:'23P01'}).code === 'SLOT_UNAVAILABLE'`
  - `mapPgError({code:'P0001', message:'LEDGER_MISMATCH'}).code === 'TEMPORARILY_UNAVAILABLE'`
  - `unknown P0001 message → TEMPORARILY_UNAVAILABLE`
  - `42501 permission denied → TEMPORARILY_UNAVAILABLE`, and the body does not contain `permission`.
- [ ] **Step 2: Run the tests and see them fail.** `pnpm exec vitest run --project api` should FAIL with "Cannot find module ../src/app".
- [ ] **Step 3: Implement.**
  - `app.ts` mounts the sub-apps under `/api/v1` and uses `app.onError` and `app.notFound` with `toProblem`.
  - `index.ts` builds the deps from `process.env`.
  - `vercel.json` is `{"regions":["fra1"]}`.
- [ ] **Step 4: Run the tests and see them pass.** Run `pnpm exec vitest run --project api` and `pnpm typecheck`. Both should PASS.
- [ ] **Step 5: Commit** with `feat(api): Hono app shell, problem+json mapping, Vercel config`.

### Task 2: Authenticator role and verified actor context (DB)

**Files:**
- Create: `supabase/migrations/20261019001300_api_actor_context.sql`, `tests/integration/db/actor-context.test.ts`
- Modify:
  - `tests/integration/db/support/global-setup.ts`: `ALTER ROLE app_api_authenticator PASSWORD 'local-only-app-api'` after reset.
  - `tests/integration/db/support/fixtures.ts`

**Interfaces:**
- Produces the role `app_api_authenticator`: `LOGIN NOINHERIT NOBYPASSRLS`, with no table or function privileges, and `GRANT app_api TO app_api_authenticator`.
- Produces the role `app_operator`, also `LOGIN NOINHERIT NOBYPASSRLS`, granted `app_api`, for the import operator only. Local password `local-only-operator`, set in global-setup.
- Produces `app.branch_org(p_branch uuid) → uuid`, `SECURITY DEFINER`, which returns the branch's org or null.
- New GUC readers. Like the existing `ctx_*`, these use `nullif(current_setting(...,true),'')`:
  - `app.ctx_session() → uuid` reads `app.session_id`.
  - `app.ctx_role() → text` reads `app.acting_role`, with values `account|member|trainer|consultant|receptionist|manager|operator`.
  - `app.ctx_operator() → uuid` reads `app.operator_id`.
- `SECURITY DEFINER`, `STABLE` helpers. Each returns false or null when any input is unset:
  - `app.actor_session_ok() → boolean`. A `session_access` row must satisfy all of:
    - `id = ctx_session()`
    - `account_id = ctx_account()`
    - `state = 'valid'`
    - `expires_at > now()`
    - `security_epoch = app_accounts.security_epoch`
    - `app_accounts.access_state = 'enabled'`
  - `app.actor_staff_id() → uuid`: the `staff_members.id` with `organization_id = ctx_org()`, `account_id = ctx_account()` and `state = 'active'`.
  - `app.actor_has_role(p_role text, p_write boolean DEFAULT false) → boolean`. All of these must hold:
    - `ctx_role() = p_role`
    - `actor_session_ok()`
    - the session's `staff_assurance <> 'none'`
    - a live grant (`revoked_at IS NULL`, `can_read`, and `can_write` when `p_write`) for `actor_staff_id()` in `ctx_org()`/`ctx_branch()`
  - `app.actor_is_staff(p_write boolean DEFAULT false) → boolean`: `actor_has_role(ctx_role(), p_write)` when `ctx_role()` is one of the four staff roles, else false.
  - `app.actor_member_id() → uuid`. Requires `ctx_role() = 'member'`, `actor_session_ok()` and a live (`revoked_at IS NULL`) `member_auth_bindings` row for `ctx_account()` in `ctx_org()`/`ctx_branch()`. Returns its `member_id`.
  - `app.auth_session_is_live(p_session uuid, p_user uuid) → boolean` reads `auth.sessions` (`id`, `user_id`, `not_after IS NULL OR not_after > now()`). `postgres` has SELECT/INSERT/DELETE on `auth.sessions`; only `id` and `user_id` are NOT NULL.
- New fixtures:
  - `type TestRole = ActingRole | 'operator'` (`ActingRole` is defined once, in Task 4, and the API never uses `operator`)
  - `type Actor = { accountId: string; sessionId: string; role: TestRole; staffId?: string; memberId?: string; operatorId?: string }`
  - `seedAuthSession(userId) → Promise<string>`: inserts `auth.sessions (id, user_id)` and returns the id.
  - `seedSession(accountId, opts?: {staffAssurance?: 'none'|'sms'|'passkey'}) → Promise<string>`: calls `seedAuthSession`, then inserts a valid `session_access` with the same id at the account's current epoch and proof revision.
  - `seedStaffActor(b, role, opts?: {write?: boolean; assurance?: 'none'|'sms'}) → Promise<Actor>`: seeds an account, a staff member with `account_id` set and `state 'active'`, a grant and a session (default `sms`).
  - `seedMemberActor(b) → Promise<Actor & {memberId: string}>`: seeds an account, a member, a registered phone, a live binding and a session.
  - `managerActor(b) = seedStaffActor(b, 'manager', {write: true})`
  - `operatorActor() → Actor` with role `operator` and a random `operatorId`. `asApi` connects as `app_operator` for this role.

- [ ] **Step 1: Write failing tests in `actor-context.test.ts`**
  - `postgres owner has BYPASSRLS` (guards the SECURITY DEFINER assumption).
  - `authenticator cannot read app tables without SET ROLE`: connect with the authenticator URL, `select from app.customers`, expect `42501`.
  - `branch_org returns org for known branch and null otherwise`.
  - `actor_has_role true for live assured manager` and `false when ctx_role differs`.
  - `actor_has_role false when grant revoked`, `... when staff_assurance='none'`, `... when session revoked`, `... when epoch bumped`, `... when access_state='recovery_locked'`.
  - `actor_member_id null after binding revoked`.
- [ ] **Step 2: Run the tests and see them fail.** `pnpm test:db -- actor-context` should FAIL because the role or function does not exist.
- [ ] **Step 3: Write the migration** from the Interfaces above. End with the REVOKE/GRANT functions boilerplate.
- [ ] **Step 4: Run the tests and see them pass.** Run `pnpm exec supabase db reset && pnpm test:db`. The new tests should pass and the existing ones stay green, because policies are unchanged so far.
- [ ] **Step 5: Commit** with `feat(db): app_api authenticator role and verified actor helpers`.

### Task 3: Per-actor RLS policies and test-helper migration

**Files:**
- Create: `supabase/migrations/20261019001400_actor_rls.sql`, `tests/integration/db/actor-rls.test.ts`
- Modify:
  - `tests/integration/db/support/db.ts`
  - Every `asApi`/`asApiRaw` call site in `tests/integration/db/*.test.ts` (about 141: `rls` 96, `hardening2`/`hardening3`/`review-fixes` 15 each, plus the rest)

**Interfaces:**
- Consumes the Task 2 helpers and fixtures.
- Produces the new test helpers:
  - `asApi(ctx: { orgId: string; branchId: string; actor: Actor }, fn)` sets `app.org_id`, `app.branch_id`, `app.account_id = actor.accountId`, `app.session_id`, `app.acting_role = actor.role` and `app.operator_id`. `asApiRaw` gets the same signature.
  - `ApiContext.accountId` is removed; it comes from the actor.
  - There is **no default actor**. A missing actor is a type error, so no test can silently run with full branch access.
  - Rule tests (appointments, hours, hardening*, review-fixes) pass `actor: await managerActor(b)`. `rls.test.ts` keeps its tenant-isolation assertions with a manager actor, and its member and account cases use the matching actor.

**Policy matrix.** Drop each table's `<t>_scope` policy and replace it with per-command policies (SELECT, INSERT, UPDATE). `T` is the table's existing tenant predicate (org, or org+branch). UPDATE uses the same predicate in USING and WITH CHECK. Append-only tables keep SELECT and INSERT only. Existing grants are unchanged.

| Table group | SELECT | INSERT / UPDATE |
|---|---|---|
| `app_accounts` | `id = ctx_account()` (no session check: bootstrap and revocation reporting need it) | INSERT `id = ctx_account()`; UPDATE `id = ctx_account() AND actor_session_ok()` |
| `session_access` | `account_id = ctx_account()` (Task 5 must read a revoked row to report it) | INSERT and UPDATE `account_id = ctx_account()` |
| `account_auth_methods`, `auth_flow_contexts`, `device_push_tokens`, `api_operations` | `account_id = ctx_account() AND actor_session_ok()` | same |
| `member_records` | `T AND (staff_sees_member(id) OR id = actor_member_id())` | `T AND actor_is_staff(true) AND ctx_role() <> 'trainer'` |
| `phone_registry`, `workout_packages`, `credit_ledger`, `trainer_assignments` | `T AND (staff_sees_member(member_id) OR member_id = actor_member_id())` | `T AND actor_is_staff(true) AND ctx_role() <> 'trainer'` |
| `customers` | `T AND EXISTS (member_records m WHERE m.customer_id = id AND (staff_sees_member(m.id) OR m.id = actor_member_id()))` | `T AND actor_is_staff(true) AND ctx_role() <> 'trainer'` |
| `member_auth_bindings`, `admission_events`, `recovery_requests` | `T AND (actor_has_role('manager') OR account_id = ctx_account() AND actor_session_ok())` | `T AND actor_has_role('manager', true)`; account-driven inserts go only through `app.admit_account` (Task 8) |
| `staff_members`, `staff_role_grants`, `trainer_settings`, provider profiles | `T AND (actor_is_staff() OR <own staff row via account_id = ctx_account()> AND actor_session_ok())` | `T AND actor_has_role('manager', true)` |
| `appointments`, `appointment_events` | `T AND (actor_is_staff() OR member_id = actor_member_id())` | `T AND actor_is_staff(true)` (per-role booking predicates are Plan 3) |
| Config and availability (hours, types, periods, windows, published windows, pilot settings) | `T AND (actor_is_staff() OR actor_member_id() IS NOT NULL)` | `T AND actor_is_staff(true)` |
| `notification_inbox` | `T AND (recipient_member_id = actor_member_id() OR recipient_staff_id = actor_staff_id() AND actor_is_staff())` | UPDATE same as SELECT; no INSERT policy (the worker credential is a later plan) |
| `audit_log` | `T AND actor_has_role('manager')` | INSERT `T AND (actor_is_staff(true) OR actor_member_id() IS NOT NULL)` |
| Outbox, notification jobs, push attempts | existing tenant/account predicate `AND session_user = 'app_operator'` until a worker credential exists | same |
| `import_batches`, `import_rows`, `import_source_links` | `T AND (actor_has_role('manager') OR actor_is_operator())` | `T AND actor_is_operator()`, plus UPDATE on `import_batches` for `actor_has_role('manager', true)` (Task 10 limits the columns) |

Two more helpers go in this migration:
- `app.staff_sees_member(p_member uuid) → boolean`. It is true when `actor_is_staff()` holds and either `ctx_role() <> 'trainer'`, or the member has a live `trainer_assignments` row naming `actor_staff_id()`, or the member has an appointment with `provider_staff_id = actor_staff_id()` (§3.1, D133).
- `app.actor_is_operator() → boolean`: `session_user = 'app_operator' AND ctx_role() = 'operator' AND ctx_operator() IS NOT NULL`.

Consultant and receptionist field-level narrowing (§3.1, Q05) is projection work for the Plan 3 endpoints. Here they see the branch's member rows, as today.

The executor matches each existing table in `20261019000900_rls_grants.sql` to exactly one row. A table that fits no row stops the task and is reported. The migration ends with the same "every app table has forced RLS" `DO` block as `0900`.

- [ ] **Step 1: Write failing tests in `actor-rls.test.ts`.** Each test seeds two branches and two members:
  - `member sees own member_record only` (count 1, the right id)
  - `member cannot read phone_registry of another member`
  - `pending account (role account, no binding) sees zero member_records`
  - `trainer without step-up (staff_assurance none) sees zero member_records`
  - `trainer sees assigned trainee but not an unassigned member`
  - `operator role over an app_api_authenticator connection sees zero import rows` (only `app_operator` qualifies)
  - `forged acting role sees nothing`: an account with only a member binding sets `acting_role='manager'` and gets 0 rows from `member_records`, and an INSERT into `workout_packages` fails `42501`.
  - `stale epoch sees nothing`: bump `app_accounts.security_epoch`, and the member then reads 0 of its own rows.
  - `manager in branch A sees zero rows in branch B`
  - `inbox recipient isolation`
  - `UPDATE cannot move a row to another branch` (WITH CHECK, `42501`)
- [ ] **Step 2: Run the tests and see them fail.** `pnpm test:db -- actor-rls` should FAIL, because the members currently see the whole branch.
- [ ] **Step 3: Write the migration** from the matrix above. Update `db.ts`, then migrate the call sites mechanically: `asApi({orgId, branchId}, …)` becomes `asApi({orgId, branchId, actor: mgr}, …)`, and tests that relied on `accountId` pass the matching actor.
- [ ] **Step 4: Run the tests and see them pass.** Run `pnpm exec supabase db reset && pnpm test:db && pnpm typecheck`. Everything should pass, with no existing assertion weakened.
- [ ] **Step 5: Commit** with `feat(db): per-actor RLS predicates (D162, §3.1)`.

### Task 4: DB client and `withActor` transaction

**Files:**
- Create: `apps/api/src/db/client.ts`, `apps/api/test/db-client.test.ts`, `apps/api/test/support/harness.ts`

**Interfaces:**
- Produces:
  - `createDb(url: string, opts?: { max?: number }): Db`, with `Db = PostgresJsDatabase` from `drizzle-orm/postgres-js`. It is built as `drizzle({ client: postgres(url, { prepare: false, max }) })`. `prepare:false` is required for the Supavisor transaction pooler.
  - `type ActingRole = 'account'|'member'|'trainer'|'consultant'|'receptionist'|'manager'` (the single definition; `operator` is not an API role)
  - `ActorContext = { accountId: string; sessionId: string; role: ActingRole; orgId?: string; branchId?: string }`
  - `withActor<T>(db: Db, ctx: ActorContext, fn: (tx: Tx) => Promise<T>): Promise<T>`. Inside `db.transaction`, it first runs `set local role app_api`. It then runs one parameterized `select set_config('app.account_id',$1,true), set_config('app.session_id',$2,true), set_config('app.acting_role',$3,true), set_config('app.org_id',$4,true), set_config('app.branch_id',$5,true)`, with `''` for absent values. Then it calls `fn`.
  - `withAccount<T>(db, accountId, fn)` is for first-sight bootstrap only. It sets the role and `app.account_id`, nothing else.
  - `harness.ts`:
    - `testApp(overrides?: Partial<AppDeps>) → { app, db, verify: FakeVerifyClient, signToken }`
    - `signToken(claims: Partial<SupabaseClaims>, opts?: {alg?: string; key?: KeyLike}) → Promise<string>`, signed ES256 with a key from `jose.generateKeyPair('ES256')`; `createLocalJWKSet` is built from the public JWK.
    - `newUser() → Promise<{ userId; sessionId; token }>`: runs `seedAccount` and `seedAuthSession`, then signs a token whose `sub` and `session_id` are those real ids.
    - `API_DATABASE_URL = postgresql://app_api_authenticator:local-only-app-api@127.0.0.1:54322/postgres`

- [ ] **Step 1: Write failing tests**
  - `runs as app_api with context`: inside `withActor`, `current_user = 'app_api'` and `app.ctx_session()` equals the input.
  - `context does not survive the transaction`: with `createDb(url, {max: 1})`, a following plain `select current_user, current_setting('app.account_id', true)` returns `app_api_authenticator` and an empty or null value. Avoid `app.ctx_account()` here, because the authenticator cannot call it.
  - `rollback on throw leaves no context and no rows`.
  - `values are bound, not interpolated`: `role = "member'; drop table x;--"` leaves the GUC at that literal string, and `app.actor_member_id()` is null.
  - `withActor rejects role operator`: the call throws before opening a transaction.
- [ ] **Step 2: Run the tests and see them fail.** `pnpm exec vitest run --project api db-client` should FAIL with a missing module.
- [ ] **Step 3: Implement `client.ts`** with the signatures above, using `sql` template parameters from `drizzle-orm` only.
- [ ] **Step 4: Run the tests and see them pass.** The same command should PASS.
- [ ] **Step 5: Commit** with `feat(api): Drizzle client with transaction-local actor context`.

### Task 5: JWT verification, session fence and acting-role resolution

**Files:**
- Create: `apps/api/src/auth/{jwt.ts,session.ts,actor.ts}`, `apps/api/test/{auth.test.ts,acting-role.test.ts}`

**Interfaces:**
- Produces:
  - `createJwtVerifier({ issuer, audience: 'authenticated', jwks: JWTVerifyGetKey }): JwtVerifier`, where `JwtVerifier = (token: string) => Promise<VerifiedToken>`.
    - Production uses `createRemoteJWKSet(new URL(issuer + '/.well-known/jwks.json'))`; tests use `createLocalJWKSet`.
    - It calls `jwtVerify(token, jwks, { issuer, audience, algorithms: ['ES256','RS256'] })`.
    - It returns `VerifiedToken = { sub: string; sessionId: string; aal: string; iat: number; exp: number }`, where `sessionId` is the `session_id` claim.
    - It throws `DomainError('UNAUTHENTICATED')` on any failure, if `session_id` is missing, if `role !== 'authenticated'`, or if `is_anonymous === true`.
  - `resolveSession(db, token): Promise<SessionInfo>`, with `SessionInfo = { accountId; sessionId; accessState; staffAssurance }`. It takes these steps:
    1. Under `withAccount`, insert `app_accounts` if missing.
    2. Insert `session_access(id = sessionId)` if missing, with:
       - the account's current epoch and `phone_proof_revision`
       - `signed_in_at = to_timestamp(iat)`
       - `expires_at = now() + 30 days`. Supabase controls the real session lifetime; the row is fenced by epoch and `auth_session_is_live`.
    3. Throw `SESSION_REVOKED` for any of these: `state = 'revoked'`, an epoch mismatch, `auth_session_is_live` false, or `access_state = 'disabled'`.
    - `access_state = 'recovery_locked'` allows only `GET /me` and `POST /auth/signout`; other routes get `RECOVERY_IN_PROGRESS`.
  - `authMiddleware` covers every route except `/auth/configuration`. It sets `c.var.session: SessionInfo` from `Authorization: Bearer`; a missing or malformed header gives `UNAUTHENTICATED`.
  - `actingRoleMiddleware` sets `c.var.actor: ActorContext`.
    - Account routes (`/me*`, `/auth/*`, `/operations/*`) use `role = 'account'`, no org or branch, and need no `X-Acting-Role`.
    - Branch routes (`/branches/:branch_id/*`) require `X-Acting-Role` with exactly one value from `member|trainer|consultant|receptionist|manager`; otherwise `ACTING_ROLE_REQUIRED`.
    - The org is derived through `app.branch_org` (Task 2), never from a header. An unknown branch gives `NOT_FOUND`.
    - The role is then validated with the Task 2 helpers in a `withActor` probe:
      - a staff role without a grant gives `STAFF_GRANT_REQUIRED`
      - a grant with `staff_assurance = 'none'` gives `STAFF_STEP_UP_REQUIRED`
      - `member` without a binding gives `ADMISSION_REQUIRED`

- [ ] **Step 1: Write failing tests.** Mount a test-only `GET /api/v1/branches/:branch_id/whoami` route in the harness. It returns `c.var.actor`.
  - `auth.test.ts`:
    - `missing bearer → 401 UNAUTHENTICATED`
    - `rejects symmetric and unsigned tokens`: an HS256 token signed with any secret, and a hand-built `alg:none` token, are both 401 `UNAUTHENTICATED`.
    - `wrong issuer / audience / expired → 401`
    - `first request registers account and session`: the rows exist.
    - `epoch bump revokes old session`: run `update app.app_accounts set security_epoch = security_epoch + 1` as owner, and the next request is 401 `SESSION_REVOKED`.
    - `deleted auth.sessions row → SESSION_REVOKED`
  - `acting-role.test.ts`:
    - `branch route without header → 400 ACTING_ROLE_REQUIRED`
    - `'manager,trainer' → ACTING_ROLE_REQUIRED`
    - `claimed role without grant is denied` (403 `STAFF_GRANT_REQUIRED`)
    - `granted but not stepped up → 403 STAFF_STEP_UP_REQUIRED`
    - `member without binding → 403 ADMISSION_REQUIRED`
    - `unknown branch id → 404 NOT_FOUND`
    - `valid member → 200 with role member`
- [ ] **Step 2: Run the tests and see them fail.** `pnpm exec vitest run --project api auth acting-role` should FAIL.
- [ ] **Step 3: Implement** the three modules with the signatures above.
- [ ] **Step 4: Run the tests and see them pass.** The same command should PASS.
- [ ] **Step 5: Commit** with `feat(api): Supabase JWT verification, session fence, acting-role resolution`.

### Task 6: Idempotency and operations

**Files:**
- Create: `apps/api/src/ops/{idempotency.ts,routes.ts}`, `apps/api/test/operations.test.ts`

**Interfaces:**
- Produces `runIdempotent<T>(c, kind: string, body: unknown, fn: (tx: Tx, operationId: string) => Promise<{ status: number; data: T; transient?: Record<string, unknown> }>, opts?: { secretFields?: string[]; onReject?: (tx: Tx, err: DomainError) => Promise<void> }): Promise<Response>`. It works as follows:
  - **Key and hash.** `Idempotency-Key` must match `/^[\x21-\x7e]{16,128}$/`, or the request gets `IDEMPOTENCY_KEY_REQUIRED`. `request_hash` is the SHA-256 of `kind` + canonical JSON (sorted keys) of the body, after each `secretFields` value is replaced by `HMAC-SHA256(REQUEST_DIGEST_KEY, value)` (a keyed digest per §5.3). Routes pass `code`, `sms_code` and `passkey_assertion`. `fn` may return a `transient` part (Supabase session tokens) that is sent once and never stored in `result_reference`, so a replay never mints a session (§5.1).
  - **Transaction 1 (claim).** `insert ... on conflict (request_principal_id, operation_kind, idempotency_key) do nothing returning id`, with `request_principal_id = account_id`, `state = 'processing'`, `lease_until = now() + 30s` and `replay_until = now() + 24h`.
    - When an existing row is found:
      - a hash mismatch gives `IDEMPOTENCY_CONFLICT`
      - `succeeded` replays the stored `http_status` and `result_reference` with the same `operation_id`
      - `rejected` replays `safe_problem`
      - `processing` within its lease gives `OPERATION_IN_PROGRESS` with `Retry-After: 2`
      - `processing` after its lease expired gets re-claimed by `update ... where lease_until < now()`
      - `replay_until` passed gives `OPERATION_EXPIRED`
  - **Transaction 2 (run).** Run `fn` and set `state = 'succeeded'`, `http_status`, `result_reference = data` and `finished_at` in the same transaction (§5.1 mutation boundary).
  - **Known rejection.** On a `DomainError` the transaction rolls back. In a fresh transaction, set `state = 'rejected'` and `safe_problem`, then call `opts.onReject?.(tx, err)` in that same transaction. Side effects that must survive a rejection, such as the challenge attempt counter, go there.
  - **Other errors** leave the row `processing`, so the lease expires and the request can be retried.
- Produces `GET /api/v1/operations/:id`. It returns `{id, state, http_status?, result?}`. A foreign or unknown id is a 404; RLS already hides it.
- `api_operations` RLS is not widened: under D164 every in-scope mutation is authenticated, so `request_principal_id = account_id`.

- [ ] **Step 1: Write failing tests.** Use a test-only `POST /api/v1/test/echo` that bumps a counter row and returns its value.
  - `missing key → 400 IDEMPOTENCY_KEY_REQUIRED`, and `15-char key → 400`.
  - `replay returns same operation_id and does not run twice`.
  - `changed body → 409 IDEMPOTENCY_CONFLICT`.
  - `concurrent duplicate key runs once`: `Promise.all` of two identical requests. The counter is incremented once, and the statuses are within `{200, 409 OPERATION_IN_PROGRESS}` with the same `operation_id`.
  - `rejected result replays the same problem`.
  - `other account GET /operations/:id → 404`.
  - `secret field is hashed, not stored`: the same key with a different `code` gives 409 `IDEMPOTENCY_CONFLICT`, and no `api_operations` column contains the raw code.
  - `onReject side effect commits`: the test route throws `DomainError('CHALLENGE_INVALID')` with an `onReject` that bumps the counter; the counter is 1 afterwards.
- [ ] **Step 2: Run the tests and see them fail.**
- [ ] **Step 3: Implement** as specified above.
- [ ] **Step 4: Run the tests and see them pass.** `pnpm exec vitest run --project api operations` should PASS.
- [ ] **Step 5: Commit** with `feat(api): idempotent operations and GET /operations/{id}`.

### Task 7: SMS step through Supabase Verify (phone attach and staff step-up)

D165: Supabase Auth with the Twilio Verify provider generates, sends and checks the six-digit code. The API requests the send, checks the result, and owns the challenge state, attempt and rate counters, the admission evidence and the step-up flag.

**Files:**
- Create: `supabase/migrations/20261019001500_sms_challenges_admission.sql` (challenge part), `apps/api/src/sms/{verify-client.ts,challenges.ts}`, `apps/api/src/routes/{phone.ts,staff.ts}`, `apps/api/test/{verify-client.test.ts,phone-challenge.test.ts,staff-step-up.test.ts}`
- Modify: `supabase/config.toml`:
  - `[auth.sms] enable_confirmations = true`
  - `[auth.mfa.phone] enroll_enabled = true, verify_enabled = true`
  - a commented `[auth.sms.twilio_verify]` block whose secrets come from `env(...)`
  - `[auth.sms.test_otp]` for one synthetic `+97250000xxxx` number, for manual local runs only

**Interfaces:**
- `SessionTokens = { access_token: string; refresh_token: string; expires_in: number }`
- `interface SupabaseVerifyClient`. Each method takes the caller's own Supabase access token as `userJwt`:
  - `requestPhoneChange(userJwt, phoneE164): Promise<void>`: `PUT /auth/v1/user {phone}`. Supabase sends the code.
  - `verifyPhoneChange(userJwt, phoneE164, code): Promise<SessionTokens>`: `POST /auth/v1/verify {type:'phone_change', phone, token}`.
  - `ensurePhoneFactor(userJwt, phoneE164): Promise<{ factorId: string }>`. It reuses the user's phone MFA factor for that number, found via `GET /auth/v1/user`, or else enrolls one with `POST /auth/v1/factors {factor_type:'phone', phone}`.
  - `challengePhoneFactor(userJwt, factorId): Promise<{ providerChallengeId: string; expiresAt: string }>`: `POST /auth/v1/factors/{id}/challenge`. Supabase sends the code.
  - `verifyPhoneFactor(userJwt, factorId, providerChallengeId, code): Promise<SessionTokens>`: `POST /auth/v1/factors/{id}/verify`. It returns an `aal2` token for the same session.
- Error mapping (Supabase Auth `error_code`, status as fallback):
  - `otp_expired`, `mfa_challenge_expired` → `CHALLENGE_EXPIRED`
  - `otp_invalid`, `mfa_verification_failed` → `CHALLENGE_INVALID`
  - `mfa_verification_rejected` → `CHALLENGE_EXPIRED` and the challenge is set to `failed`
  - `phone_exists` → `PHONE_ALREADY_BOUND`
  - `over_sms_send_rate_limit`, or a 429 → `RATE_LIMITED`
  - any other error, 5xx or network failure → `SMS_UNAVAILABLE`; the outcome is unknown, so nothing is resent automatically (§5.1)
- Implementations:
  - `GoTrueVerifyClient({ supabaseUrl, publishableKey, fetch })` sends `apikey` and `Authorization: Bearer <userJwt>`.
  - `FakeVerifyClient` accepts code `'123456'`, records calls in `.calls[]`, and takes `failNext(errorCode)`.
  - `DisabledVerifyClient` throws `SMS_UNAVAILABLE`.
- Table `app.sms_challenges`:
  - `id`, `account_id` (FK `app_accounts`), `session_id` (FK `session_access`)
  - `purpose` in `phone_attach|staff_step_up`
  - `branch_id` (the branch that was checked for a grant; required for `staff_step_up`)
  - `phone_e164`, `provider_factor_id`, `provider_challenge_id`
  - `attempts int DEFAULT 0`, `max_attempts int DEFAULT 5`
  - `expires_at`, `resend_after`
  - `state` in `open|verified|failed`
  - `created_at`, `updated_at`, `version`
  - There is no code column.
  - RLS: `account_id = ctx_account() AND session_id = ctx_session() AND actor_session_ok()`. Grants are SELECT, INSERT and UPDATE to `app_api`. Forced RLS.
- API-side pilot limits in `challenges.ts`, commented as Q02/Q17 placeholders and aligned with Supabase `SMS_MAX_FREQUENCY` and OTP expiry:
  - `CHALLENGE_TTL_MS = 5 min`
  - `RESEND_AFTER_MS = 60 s`
  - `MAX_ATTEMPTS = 5`
  - `MAX_PER_HOUR = 5` per account and 5 per phone number. These are counted across sessions by `app.sms_issue_allowed(p_phone text, p_max int) → boolean`, `SECURITY DEFINER`; over the limit the response is `RATE_LIMITED`.
- `startChallenge(tx, actor, { purpose, phoneE164, branchId? })` writes the `open` row after the limit checks and before calling Supabase. A Supabase failure marks the row `failed` in the `onReject` hook.
- `completeChallenge(...)` requires the row to be `open`, not expired, and `attempts < max_attempts`, otherwise `CHALLENGE_EXPIRED`. A challenge on another session is invisible, so the response is `NOT_FOUND`. A `CHALLENGE_INVALID` from Supabase goes through `onReject: (tx) => recordFailedAttempt(tx, id)` (Task 6), which increments `attempts` and sets `failed` at `max_attempts`.
- Routes, all K:
  - `POST /auth/phone-challenges {phone_e164}` returns 201 `{challenge_id, expires_at, resend_after}`.
    - It validates E.164 with `/^\+[1-9]\d{7,14}$/`, otherwise `PHONE_INVALID`.
    - It checks `app.phone_bound_elsewhere(p_phone text) → boolean` (`SECURITY DEFINER`), and a live binding elsewhere gives `PHONE_ALREADY_BOUND`.
    - It then calls `requestPhoneChange`.
  - `POST /auth/phone-challenges/:id/verify {code}` (`/^\d{6}$/`) returns `{verified: true, next: 'admission', session?: SessionTokens}`. It calls `verifyPhoneChange`, then:
    1. Reads the trusted evidence server-side through `app.auth_user_phone(p_user uuid) → table(phone text, phone_confirmed_at timestamptz)` (`SECURITY DEFINER` over `auth.users`; §4.6 step 2). It never trusts the client or the response body.
    2. Requires that phone to equal the challenge phone with `phone_confirmed_at` set. Supabase stores the number without the `+`, so compare normalized.
    3. Sets `app_accounts.phone_verified_at`, `verified_phone_e164` and `phone_proof_revision + 1`, and copies the revision onto the current `session_access`.
    - `session` is the `transient` part of the response.
    - Executor check on the local stack: if `/verify` mints a new Supabase session, the client switches to it, and that session registers with the new revision (Task 5).
  - `POST /auth/staff-challenges {branch_id, method}` returns 201 `{challenge_id, method, expires_at}`.
    - `method = 'passkey'` gives `AUTH_METHOD_UNAVAILABLE`.
    - It requires an active staff row with a live grant in `branch_id` (via `app.account_staff_grants(p_branch uuid)`, `SECURITY DEFINER`), else `STAFF_GRANT_REQUIRED`.
    - It requires `verified_phone_e164`, else `PHONE_NOT_VERIFIED`.
    - It then calls `ensurePhoneFactor` and `challengePhoneFactor`.
  - `POST /auth/staff-challenges/:id/verify {sms_code}` calls `verifyPhoneFactor`, re-checks the grant, and sets `session_access.staff_assurance = 'sms'` and `assured_at = now()`. It returns `{staff_assured: true, session?: SessionTokens}`.
    - Assurance is per session, so one step-up covers every branch where the account holds a live grant (D096, user answer of 2026-10-19). Each branch's grant is still checked per request (Task 5).

- [ ] **Step 1: Write failing tests**
  - `verify-client.test.ts`, with a stubbed `fetch`:
    - `requestPhoneChange sends PUT /auth/v1/user with apikey and bearer`
    - `verifyPhoneChange posts type phone_change`
    - `ensurePhoneFactor reuses existing phone factor`
    - `maps otp_expired, otp_invalid, phone_exists, over_sms_send_rate_limit, 500` to `CHALLENGE_EXPIRED`, `CHALLENGE_INVALID`, `PHONE_ALREADY_BOUND`, `RATE_LIMITED` and `SMS_UNAVAILABLE`
  - `phone-challenge.test.ts`, with `FakeVerifyClient`:
    - `issue calls Supabase once and returns no code`
    - `verify with right code sets phone_verified_at from auth.users evidence and bumps revision` (the test sets `auth.users.phone` and `phone_confirmed_at` as owner, as Supabase would)
    - `verify succeeds at Supabase but auth.users phone differs → PHONE_NOT_VERIFIED`
    - `wrong code 5 times → CHALLENGE_INVALID, then CHALLENGE_EXPIRED on the sixth`
    - `second issue before resend_after → 429 RATE_LIMITED with Retry-After`
    - `sixth challenge to one phone across two accounts within an hour → 429 RATE_LIMITED`
    - `other session cannot verify → 404`
    - `DisabledVerifyClient → 503 SMS_UNAVAILABLE and challenge failed`
    - `replayed verify returns no session tokens`
    - `sms_challenges has no code column` (via `information_schema`)
  - `staff-step-up.test.ts`:
    - `no grant → 403 STAFF_GRANT_REQUIRED`
    - `step-up then manager branch route allowed`: the Task 5 whoami route returns 200.
    - `one step-up covers a second granted branch`
    - `new session needs step-up again (D160)`
    - `passkey method → 422 AUTH_METHOD_UNAVAILABLE`
- [ ] **Step 2: Run the tests and see them fail.**
- [ ] **Step 3: Write the migration part, the verify client, the challenge service, the routes and the `config.toml` changes.**
- [ ] **Step 4: Run the tests and see them pass.** Run `pnpm exec supabase db reset && pnpm exec vitest run --project api verify-client phone-challenge staff-step-up`. It should PASS.
- [ ] **Step 5: Commit** with `feat(api): SMS step through Supabase Verify with API-owned challenge state (D165)`.

### Task 8: Phone admission (`POST /me/admission-checks`)

**Files:**
- Modify: `supabase/migrations/20261019001500_sms_challenges_admission.sql` (admission function)
- Create: `apps/api/src/routes/admission.ts`, `apps/api/test/admission.test.ts`, `tests/integration/db/admission.test.ts`

**Interfaces:**
- `app.admit_account(p_branch_id uuid) → jsonb`, `SECURITY DEFINER`. It runs the §4.6 steps 3–5 in order:
  1. **Check the caller.** Require `actor_session_ok()`; if `access_state = 'recovery_locked'`, raise `RECOVERY_IN_PROGRESS`. Require `phone_verified_at IS NOT NULL` and that the session's `phone_proof_revision` equals the account's, otherwise raise `PHONE_NOT_VERIFIED`.
  2. **Lock and look up.** Lock the account `FOR UPDATE`. Resolve the org from the branch; an unknown branch raises `NOT_FOUND`. Then `SELECT ... FROM phone_registry WHERE organization_id/branch_id AND phone_e164 = verified_phone_e164 FOR UPDATE`, and lock the member row.
  3. **No registry row.** Insert `admission_events (event_kind 'pending_check', actor_role 'member', actor_user_id, actor_session_id)` and return `{"state":"pending"}`.
  4. **Existing live binding for this account and branch.** Return `{"state":"admitted","member_id":...}`, which makes the call idempotent.
  5. **Revoked binding for this member and account.** Return `{"state":"revoked"}`; only the D097 recovery re-admits.
  6. **Bind.** Insert `member_auth_bindings` with the registry revision and proof revision, plus an admission event `bind`, and return `admitted` with `member_active`.
     - `unique_violation` on the live-binding indexes raises `IDENTITY_BINDING_CONFLICT`. It is caught inside the function, and the error never carries the winner's id.
- The route `POST /me/admission-checks {branch_id}` (K) calls the function under `withActor` (role `account`, org and branch from `app.branch_org`). It returns `{state, member?: {id, branch_id, active}, branch_whatsapp_url}`; the URL comes from `branch_pilot_settings` if that column exists, else `null`, which the executor reports.

- [ ] **Step 1: Write failing tests**
  - `unverified phone → 403 PHONE_NOT_VERIFIED`
  - `unregistered phone → pending, no member id`
  - `registered phone → admitted with member id`
  - `second call is idempotent`
  - `recovery_locked → 409 RECOVERY_IN_PROGRESS`
  - `admitted member then sees own member_record via RLS`
  - DB test `same-phone race`: two accounts verified for the same registered phone call `admit_account` concurrently on two owner connections, each under `asApi`. Exactly one gets `admitted`, and the other raises P0001 `IDENTITY_BINDING_CONFLICT` with no uuid in the message.
- [ ] **Step 2: Run the tests and see them fail.**
- [ ] **Step 3: Implement** the function and the route.
- [ ] **Step 4: Run the tests and see them pass.** Run `pnpm test:db -- admission && pnpm exec vitest run --project api admission`. Both should PASS.
- [ ] **Step 5: Commit** with `feat: phone admission command and race arbitration (§4.6)`.

### Task 9: Account endpoints and passkey stub boundary

**Files:**
- Create: `apps/api/src/routes/{me.ts,passkey.ts}`, `apps/api/test/{me.test.ts,passkey.test.ts}`

**Interfaces:**
- `GET /auth/configuration` is public, with no JWT. It returns `{signup_methods: ['google','email_password'] (+ 'apple' when APPLE_ENABLED), passkey_supported: false, phone_code_digits: 6}`.
  - It returns no `auth_context_id`: D164 drops the unauthenticated facade flows.
- `GET /me` returns the §5.2 `Me` shape:
  - `profile_completion_required` is true when no form of address is set.
  - `phone_verification_required = phone_verified_at IS NULL`
  - `branches[]` comes from bindings, grants and the latest pending admission event.
  - `staff_step_up_required = staff_assurance = 'none'` for staff branches
  - `passkey_enrollment_available: false`
  - First, check which columns hold `language`, `form_of_address` and `version` on `app_accounts`. If any is missing, add it in the Task 7 migration, and say so in the commit.
- `PUT /me/signup-profile {form_of_address, expected_version}` and `PATCH /me/preferences {language?, form_of_address?, expected_version}`, both K.
  - They lock the row and return `VERSION_CONFLICT` with `current_version`.
  - zod `.strict()` rejects unknown fields with `INVALID_REQUEST` and `field_errors`.
- `POST /auth/signout {installation_id?}` (K) sets the current `session_access.state = 'revoked'` and, when given, revokes the account's `device_push_tokens` row for that installation. It returns `{signed_out: true, device_binding_revoked}`. Supabase-side signout stays the client's call.
- Passkey stub boundary: all of these return 422 `AUTH_METHOD_UNAVAILABLE` after the auth and idempotency checks:
  - `POST /me/passkey-enrollments`
  - `POST /me/passkey-enrollments/:id/verify`
  - `POST /auth/passkey-signin-challenges`
  - `POST /auth/passkey-signin-challenges/:id/verify`
  - The handlers call a `PasskeyProvider { beginEnrollment(actor); finishEnrollment(actor, id, attestation) }` whose only implementation is `UnavailablePasskeyProvider`.
- The §5.3 email/OAuth facade routes and `/me/auth-method*` are not implemented (D164); clients use Supabase Auth directly.

- [ ] **Step 1: Write failing tests**
  - `configuration is public and omits apple by default`
  - `new account /me → profile_completion_required and phone_verification_required true`
  - `/me after admission lists the branch as admitted with member_id`
  - `/me for staff lists roles and step_up_required true until step-up`
  - `preferences stale version → 409 VERSION_CONFLICT with current_version`
  - `unknown field → 400 INVALID_REQUEST`
  - `signout then any request → 401 SESSION_REVOKED`
  - `passkey enrollment → 422 AUTH_METHOD_UNAVAILABLE`, and without a token → 401
- [ ] **Step 2: Run the tests and see them fail.**
- [ ] **Step 3: Implement** the routes.
- [ ] **Step 4: Run the tests and see them pass.** `pnpm exec vitest run --project api me passkey` should PASS.
- [ ] **Step 5: Commit** with `feat(api): /me, preferences, signout, configuration, passkey boundary`.

### Task 10: Manager import approval endpoint, grant check and actor capture

The user resolved Q19 on 2026-10-19: a manager approves the validation report through an API endpoint behind staff step-up, and the API records the approver and the validation digest. Applying the import stays an operator command (D140).

**Files:**
- Create: `supabase/migrations/20261019001600_import_approval_capture.sql`, `tests/integration/db/import-approval.test.ts`, `apps/api/src/routes/imports.ts`, `apps/api/test/import-approval.test.ts`

**Interfaces:**
- `app.check_import_approver()` is a BEFORE INSERT OR UPDATE trigger on `import_batches`. It fires when `approved_by_staff_id` is set or changes, and mirrors `app.check_override_manager`:
  - It requires a live manager grant with `can_write` in the batch's org and branch, otherwise `STAFF_GRANT_REQUIRED`.
  - When `ctx_role() = 'manager'`, it also requires `approved_by_staff_id = actor_staff_id()`, and only `approved_*` may change; otherwise `FORBIDDEN`.
  - It is `SECURITY DEFINER`, so the grant lookup does not depend on the caller's RLS view.
- `app.record_import_approval()` is an AFTER UPDATE trigger, `SECURITY DEFINER`, with `search_path ''`. When `approved_at` goes from null to set, it inserts `audit_log` with:
  - action `import_approved`
  - `actor_staff_id = NEW.approved_by_staff_id`
  - `actor_role = coalesce(ctx_role(), 'system')`
  - `actor_session_id = ctx_session()`
  - `actor_operator_id = ctx_operator()`
  - `operation_id` unset
  - the approved digest hex in the redacted change
  - When `approved_at` goes from set to null, it writes action `import_approval_withdrawn`.
  - The executor uses `audit_log`'s actual column names and its allowed `actor_role` values.
- Routes, with `X-Acting-Role: manager` (Task 5 enforces the live grant and step-up):
  - `GET /branches/:branch_id/import-batches/:id` returns `{id, state, validated_digest (hex), row_counts: {valid, error, pending}, issues_sample: up to 50 rows {row_number, issues}, approved_digest?, approved_at?, approved_by_staff_id?, version}`. No phone numbers or names are returned.
  - `POST /branches/:branch_id/import-batches/:id/approval {approved_digest, expected_version}` (K) requires a write grant. It locks the row, checks `expected_version` (`VERSION_CONFLICT`), and returns `IMPORT_NOT_VALIDATED` when `validated_digest` is null. It sets `approved_digest`, `approved_by_staff_id = app.actor_staff_id()` and `approved_at = now()`. A digest that differs from `validated_digest` hits the existing guard's `IMPORT_APPROVAL_REQUIRED`. It returns 200 with the batch.
- CHECK constraints on `import_batches`. First count the violating rows and stop if any exist:
  - `actor_role = 'operator'` implies `actor_operator_id IS NOT NULL`.
  - A staff `actor_role` implies `actor_staff_id IS NOT NULL`.

- [ ] **Step 1: Write failing tests**
  - `approval naming staff without manager grant → STAFF_GRANT_REQUIRED`
  - `approval by manager whose grant was revoked → STAFF_GRANT_REQUIRED`
  - `manager actor cannot approve as another staff id`
  - `approval writes one import_approved audit row with actor session`
  - `withdrawal writes import_approval_withdrawn`
  - `operator batch without operator id → 23514`
  - The existing hardening3 import tests still pass.
  - API `import-approval.test.ts`:
    - `manager with step-up approves validated digest → 200, audit row has session`
    - `manager without step-up → 403 STAFF_STEP_UP_REQUIRED`
    - `trainer → 403 STAFF_GRANT_REQUIRED`
    - `stale digest → 409 IMPORT_APPROVAL_REQUIRED`
    - `unvalidated batch → 409 IMPORT_NOT_VALIDATED`
    - `batch in another branch → 404`
    - `GET returns no phone or name fields`
- [ ] **Step 2: Run the tests and see them fail.**
- [ ] **Step 3: Write the migration and the routes.**
- [ ] **Step 4: Run the tests and see them pass.** Run `pnpm exec supabase db reset && pnpm test:db && pnpm exec vitest run --project api import-approval`. It should PASS.
- [ ] **Step 5: Commit** with `feat: manager import approval endpoint with grant check and audit capture (Q19)`.

### Task 11: Full verification and handoff

**Files:**
- Modify: `docs/WORKLOG.md` (append-only entry), `docs/STATUS.md`

- [ ] **Step 1: Run the full suite.** Run `pnpm typecheck && pnpm test && pnpm exec supabase db reset && pnpm test:db && pnpm test:api`. All of them should pass. Quote the summary lines.
- [ ] **Step 2: Manual smoke test.** Run `pnpm --filter @omni/api dev`, then `curl -si localhost:3000/api/v1/auth/configuration`. The result should be 200 with the configuration JSON and `x-request-id`.
- [ ] **Step 3: Append a WORKLOG handoff entry.** It records the changed files, verification output, the open questions below and the deferred items (per-role booking RLS for Plan 3, worker credential, Twilio Verify credentials in the hosted Supabase project, passkeys).
- [ ] **Step 4: Commit** with `docs: plan 2 handoff`.

## Open Questions (not decided by this plan)

- **Challenge numbers.** The TTL, resend interval, attempt and hourly limits (Q02/Q17), and the 24 h operation replay lifetime (Q17), are placeholders. Keep them in line with the Supabase SMS and OTP settings.
- **Local asymmetric JWTs.** `supabase/config.toml` has `signing_keys_path` commented out, so the local stack may issue HS256 tokens, which this API rejects by design. Tests inject a local JWKS. Manual end-to-end needs `supabase gen signing-key` plus `signing_keys_path`, and the hosted project must use asymmetric signing keys.
