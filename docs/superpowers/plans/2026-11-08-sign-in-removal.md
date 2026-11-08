# Sign-in Removal (Plan R) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Remove every pre-phone sign-in path (email and providers, phone attach, the member and staff desk-verification request, the old Windows code step), close Supabase Auth so that only the API's admin minter yields a session (S1 configuration 1), and give each reception sign-in request an independent reference that staff never receive, closed after 3 wrong tries. After this plan, P1-P3 may serve real users once the hosted settings below are applied.

**Architecture:** Mostly deletion, in dependency order: config first (it changes only GoTrue), then server routes and SQL, then the contract surface with its generated OpenAPI and Kotlin models and every client test that names a removed field, then the desk reference (one migration, two API routes, both staff screens), then strings. A post-merge checklist brings staging up for the store-review demo numbers only (D394).

**Tech Stack:** Supabase CLI (GoTrue config), Postgres migrations, Hono API, zod contract and OpenAPI generator, `@omni/api-client`, `@omni/strings` with generated `Generated.kt`, Kotlin/Compose (Robolectric), Electron + React DOM (Vitest, Playwright).

**Spec:** `docs/superpowers/specs/2026-11-07-phone-sign-in-design.md` §3 (removal, config), §4 (removals), §5 row R, §8 C8; `docs/superpowers/plans/2026-11-07-phone-sign-in-server.md` "Follow-up plans: R" and the S1 table; `docs/superpowers/plans/2026-11-08-windows-phone-sign-in.md` "Left for plan R"; `docs/superpowers/plans/2026-11-07-phone-sign-in-android.md` "Left for plan R"; WORKLOG 2026-11-07 (S1 result) and 2026-11-08 (P3, desk reference finding). Owner answers 2026-11-08: removal only, the 12 deferred minors and the device notices go to a later plan; a request closes after 3 wrong references (D393); the new `DESKTOP_CODE_REQUIRED` text below; staging is deployed after merge with sign-in by the review demo numbers only (D394).

## Global Constraints

- pnpm only as `npx -y pnpm@12.4.1`. Never kill processes by image name; stop a PID.
- The local Supabase stack is shared by every worktree. Only one job resets or restarts it at a time. Restart: `npx supabase stop && npx supabase start -x realtime,imgproxy,mailpit,postgres-meta,studio,edge-runtime,logflare,vector,supavisor` (the CI list).
- Local keys as CI exports them: prefix a command with `bash "$TMPDIR/omni-r/with-local-keys.sh"` (it evals `supabase status -o env` for `SUPABASE_PUBLISHABLE_KEY` and `SUPABASE_SECRET_KEY` and prints no value). On this PC `$TMPDIR` is `/c/Users/HighL/AppData/Local/Temp`.
- Server gate: `npx supabase db reset >/dev/null 2>&1` as its own call, then `bash "$TMPDIR/omni-r/with-local-keys.sh" bash scripts/gate.sh`. One file: `npx vitest run --project db|api|domain <path>`. Known failure only in nested worktrees: `packages/member-import/test/paths.test.ts > a_sibling_folder_with_the_same_prefix_is_outside`.
- Android gate: `bash scripts/android-gate.sh`. Desktop: `npx -y pnpm@12.4.1 --filter ./apps/desktop test`; e2e `npx -y pnpm@12.4.1 --filter ./apps/desktop run build:test && npx -y pnpm@12.4.1 --filter ./apps/desktop run test:e2e`.
- Regeneration after any contract change, in this order: `npx -y pnpm@12.4.1 openapi:generate`, `npx -y pnpm@12.4.1 openapi:check`, `npx -y pnpm@12.4.1 openapi:kotlin`. After any catalog change: `npx -y pnpm@12.4.1 strings:kotlin`. Generated Kotlin files for removed schemas are deleted with `git rm`; restore any tracked model whose only change is a line ending.
- New migrations, numbered after `20261108000600_pin_change.sql`: `20261108000700_sign_in_removal.sql` (Task 2) and `20261108000800_desk_reference.sql` (Task 4). No migration already on main is edited. `SECURITY DEFINER`, `SET search_path = ''`, schema-qualified built-ins; a changed signature is `DROP FUNCTION` plus the `REVOKE ALL … FROM PUBLIC` / `GRANT EXECUTE … TO app_api` lines again; lock order per `.claude/rules/migrations.md` (phone advisory lock `hashtextextended('phone:' || phone, 0)` first).
- No compatibility window: there is no store install base (spec §3). Removed fields and routes go in one step.
- Every task leaves `npx -y pnpm@12.4.1 typecheck` green and its own suites green.
- Hebrew only through Write/Edit or a Python script, never a Bash heredoc; `g(masculine, feminine, slash)` where a signed-in person is addressed.
- No live WhatsApp send. Synthetic phones (`+97250970xxxx`) only. Secrets only through `op run`; never print a key, code, token or reference digest.
- Docs edits are byte-preserving Python scripts; `node scripts/update-manifest.mjs` after `git add`.
- Values: desk reference = 6 upper-case hex characters from 3 random bytes; misses allowed = 3 (the third closes); local `token_verifications = 300` per 5 minutes per IP.

## Plan-time rulings (Claude's, not user-confirmed)

1. S1 configuration 1 becomes permanent: `[auth] enable_signup = false` and `[auth.email] enable_signup = false` (configuration 2 failed R6 on 2026-11-07).
2. `admit_account`'s pending answer stays. The spec's drop assumed pending meant "an account before any registry row", which sign-in no longer creates; it is still reached by a phone listed in one branch checking admission at another, by a registry row removed after sign-in, and by the unknown-branch answer, and Android's `PendingScreen` reads it.
3. The migration withdraws open `attach` desk requests and open `sign_in` requests (the latter have no reference digest; the person asks again), deletes `phone_attach` and `desktop_sign_in` challenges, deletes `account_auth_methods` rows other than `passkey`, and drops `auth_flow_contexts`. Local and staging data are synthetic.
4. The desk reference is made in the API (`randomBytes(3)`, hex, upper case), so it never exists in the database; the row keeps `HMAC-SHA256(deskReferenceKey, reference)` where `deskReferenceKey = HMAC-SHA256(REQUEST_DIGEST_KEY, 'desk-reference')`. Hex keeps both staff input filters unchanged.
5. The third wrong reference sets the request to `declined`, decided by the staff member who typed it; that staff member gets `DESK_REQUEST_CLOSED` and the person's screen shows the existing `deskPending.declined` text. The count is taken in `runIdempotent`'s `prepare` step, which commits on its own; a retry with the same Idempotency-Key replays the recorded rejection and counts nothing.
6. Old desktop builds (0.1.4 and earlier) call removed routes and get 404 until `DESKTOP_MIN_VERSION` is set to the first post-P3 release (post-merge step 7).
7. Error codes leave the catalogs only when no raiser remains: `EMAIL_VERIFICATION_REQUIRED`, `RECENT_AUTH_REQUIRED`, and any code Task 5's check lists. `DESKTOP_DEVICE_UNKNOWN` already lost its password wording in P3 and does not change.
8. Accounts without a verified phone stay in place: no sign-in path reaches them, and deleting them waits for account deletion (still open, spec §5 "Still open"). Post-merge step 6 counts them on staging.

## Review Focus

1. A staff member types a wrong reference, the answer is lost, and the app retries with the same key: the miss must count once (Task 4, `a retried wrong reference counts once`).
2. Two receptionists type wrong references for one request at the same moment: the count must reach 3 exactly once, and a right reference after two misses must still approve (Task 4 DB tests `concurrent wrong references close the request once`, `a right reference after two misses approves`).
3. A person whose request was closed by wrong references keeps polling: the poll must read `declined`, never `open` or an error (Task 4, `the person's poll reads declined after three misses`).
4. A signed-in session calls GoTrue directly with the publishable key (`PUT /user {password}`, `{email}`, `{phone}`, the password grant, identities): none may yield a second session or change the account (Task 1, the R1-R11 tests in `auth-closed.test.ts`).
5. A test that used an old route only as setup (staff-admin, desktop quick sign-in, desk tests) must keep testing its own behaviour after the old route is gone: seed the same state through the owner connection or the P1 routes, never delete the test (Task 2, check by test counts in the report: removed tests named one by one).

---

### Task 1: Close Supabase Auth (S1 configuration 1) and make S1 a permanent test

**Files:**
- Modify: `supabase/config.toml:164` (redirects), `:177` (`[auth] enable_signup`), `:222` (`[auth.email] enable_signup`), `[auth.rate_limit] token_verifications`
- Modify: `apps/api/test/supabase-config.test.ts`
- Rename and rewrite: `apps/api/test/auth-phone-closed.test.ts` → `apps/api/test/auth-closed.test.ts` (`git mv`)

**Interfaces:**
- Consumes: the local stack at `http://127.0.0.1:54321`; `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY` (CI exports them since P1 S1).
- Produces: the closed config every later task runs on.

- [ ] **Step 1: Write the failing config tests** in `supabase-config.test.ts`, using its existing TOML reading:
  - `sign-up is closed in Auth and in the email provider`: `auth.enable_signup === false` and `auth.email.enable_signup === false`.
  - `no external provider is enabled`: every `auth.external.<name>.enabled` is not `true`.
  - `no app-scheme redirect is allowed`: no `auth.additional_redirect_urls` entry starts with `omnipilot://`.
  - `linking, anonymous sign-in and email changes stay locked`: `auth.enable_manual_linking === false`, `auth.enable_anonymous_sign_ins === false`, `auth.email.double_confirm_changes === true`.
  - `token verifications allow the API's sign-ins`: `auth.rate_limit.token_verifications >= 300`.
- [ ] **Step 2: Run** `npx vitest run --project api apps/api/test/supabase-config.test.ts`. Expected: the first, third and fifth fail.
- [ ] **Step 3: Edit `config.toml`**: both `enable_signup = false`; `additional_redirect_urls = ["https://127.0.0.1:3000"]`; `token_verifications = 300`. Keep SMS and phone MFA off.
- [ ] **Step 4: Run Step 2's command.** Expected: PASS.
- [ ] **Step 5: Rewrite `auth-closed.test.ts`.** `describe.skipIf` unless both keys are set. `beforeAll`: create the user exactly as the minter does: `POST /auth/v1/admin/users` (secret key) `{id: randomUUID(), email: `${id}@accounts.invalid`, email_confirm: true}`, then `POST /auth/v1/admin/generate_link` `{type:'magiclink', email}`, then `POST /auth/v1/verify` (publishable key) `{type:'email', token_hash}`; keep the bearer. `afterAll` deletes the user and any user created by a failing check. One `it` per S1 row, named by id, PASS conditions copied from the S1 table in `docs/superpowers/plans/2026-11-07-phone-sign-in-server.md` Task S1: `A1-A3 the admin path still yields a session`, `R1 email sign-up creates no user`, `R2 the password grant refuses`, `R3 otp creates no user`, `R4 magiclink creates no user`, `R5 recover answers and sends nothing` (status recorded, no assertion beyond "no session"), `R6 a password set through PUT /user cannot sign in`, `R7 PUT /user cannot change the email` (4xx or 500, and the admin GET shows `email` unchanged and no `new_email`), `R8 the id_token grant refuses`, `R9 anonymous sign-up refuses`, `R10 identity linking refuses` (`redirect: 'manual'`, 4xx; a 3xx fails), `R11 PUT /user cannot set a phone`. Keep the existing phone checks (`POST /factors` phone, `POST /otp {phone}`). Tokens never appear in a failure message.
- [ ] **Step 6: Restart the stack** (Global Constraints) so GoTrue reads the new config, then run `bash "$TMPDIR/omni-r/with-local-keys.sh" npx vitest run --project api apps/api/test/auth-closed.test.ts apps/api/test/sign-in-real.test.ts`. Expected: PASS, no "skipping" line.
- [ ] **Step 7: Prove the test bites:** temporarily set `[auth.email] enable_signup = true`, restart, run the file: `R6` must FAIL. Restore, restart, rerun: PASS. Record both in the report.
- [ ] **Step 8: Commit** `fix(auth): close Supabase Auth sign-up and email; S1 checks become a permanent test`.

---

### Task 2: Remove the old server routes and SQL

**Files:**
- Delete: `apps/api/src/routes/phone.ts`; the member routes in `apps/api/src/routes/desk-verification.ts` (`deskRequestRoutes`, `POST /` and `POST /withdraw`) and their mount `apps/api/src/app.ts:144`; the mount `app.ts:143`; in `apps/api/src/routes/desktop-auth.ts` `POST /sign-in-challenges` (:81), `POST /sign-in-challenges/:id/verify` (:128), `POST /devices` (:151)
- Modify: `desk-verification.ts` staff approve (:135-157): no `desk_request_approve` branch; a request that is not an open `sign_in` answers `DESK_REQUEST_CLOSED`
- Create: `supabase/migrations/20261108000700_sign_in_removal.sql`
- Delete exports left without an importer (verification helpers, contract-free types) found by `rg` after the deletions
- Test: create `apps/api/test/removed-routes.test.ts`, `tests/integration/db/sign-in-removal.test.ts`; delete `apps/api/test/phone-challenge.test.ts` and the member half of `apps/api/test/desk-verification.test.ts`; update `apps/api/test/desktop-auth.test.ts` (:80-224, :141, :179, :186), `contract-responses.test.ts` (:174-200), `staff-admin.test.ts` (:582), `tests/integration/db/desk-verification.test.ts` (:93, :793, :808, :821, :1016), `desktop-devices.test.ts` (:38, :82, :458, :482), `phone-challenges.test.ts`, `rls.test.ts` (:124, :587-589), `worker-rls.test.ts` (:80)

**Interfaces:**
- Consumes: Task 1's config.
- Produces: no route, SQL function, table or row type of the old flows. `/api/v1/me` and `/auth/configuration` still return the old fields until Task 3.

- [ ] **Step 1: Write the failing tests.**
  - `removed-routes.test.ts`, `the old sign-in routes are gone`: with a signed-in token (`newUser()`), each of `POST /api/v1/auth/phone-challenges`, `POST /api/v1/auth/phone-challenges/<uuid>/verify`, `POST /api/v1/auth/desk-verification`, `POST /api/v1/auth/desk-verification/withdraw`, `POST /api/v1/auth/desktop/sign-in-challenges`, `POST /api/v1/auth/desktop/sign-in-challenges/<uuid>/verify`, `POST /api/v1/auth/desktop/devices` answers 404.
  - same file, `an attach request cannot be approved`: an `attach` row seeded `open` through the owner connection; a receptionist's approve answers 409 `DESK_REQUEST_CLOSED` and the row stays `open`.
  - `sign-in-removal.test.ts`: `the old functions are gone` (`to_regprocedure` is null for each function dropped in Step 3); `phone challenges refuse the old purposes` (owner insert with `purpose = 'phone_attach'`, then `'desktop_sign_in'` → SQLSTATE 23514); `auth methods hold passkeys only` (insert `kind = 'google'` → 23514); `auth_flow_contexts is gone` (`to_regclass('app.auth_flow_contexts')` is null); `admission still answers pending for an unlisted branch` (ruling 2: `admit_account` for a branch with no registry row returns `state = 'pending'`).
- [ ] **Step 2: Run** both new files. Expected: FAIL (routes answer non-404; functions exist).
- [ ] **Step 3: Write the migration.**
  - `UPDATE app.desk_verification_requests SET state = 'withdrawn' WHERE kind = 'attach' AND state = 'open'`.
  - `DELETE FROM app.phone_challenges WHERE purpose IN ('phone_attach', 'desktop_sign_in')`; replace `phone_challenges_purpose_check` with `purpose IN ('desktop_quick', 'sign_in')` and drop or rewrite any other constraint, policy or index that names a removed purpose (`phone_challenges_session_purpose`, `phone_challenges_account_purpose`, the `sms_challenges_insert` policy if no API path inserts directly any more: `rg "insert into app.phone_challenges" apps/api/src`).
  - Drop these functions when `rg` shows no caller left in `apps/api/src` and no call from another function's latest definition: `app.complete_phone_attach(uuid)`, `app.desktop_device_issue(...)` (its signature in `20261028000100_desktop_devices.sql:369`), `app.desk_request_open(uuid, text)`, `app.desk_request_withdraw()`, `app.desk_request_approve(uuid, uuid, uuid)`, `app.desk_request_mine()` (Step 4 removes its only caller), `app.phone_code_eligible(text)`, `app.phone_bound_elsewhere(text)`, `app.mark_session_assured(...)`. List every dropped and every kept candidate, with the reason, in the report.
  - `DELETE FROM app.account_auth_methods WHERE kind <> 'passkey'`; replace `account_auth_methods_kind_check` with `kind = 'passkey'`.
  - `DROP TABLE app.auth_flow_contexts` (and its policies and grants).
  - `admit_account` is not touched (ruling 2).
- [ ] **Step 4: Delete the routes and mounts** listed under Files; the staff approve route calls only `desk_sign_in_approve` after its `kind` lookup and throws `DomainError('DESK_REQUEST_CLOSED')` otherwise. `me.ts:80-83` stops calling `desk_request_mine` and sends `desk_verification: null` until Task 3 drops the field.
- [ ] **Step 5: Update the listed tests.** Delete tests of removed behaviour. Where a test used an old route or function only as setup (a verified phone, a desktop device row, an assured session), seed that state through the owner connection the way `apps/api/test/support/harness.ts` and `tests/integration/db/support` already do, or through the P1 route the test's subject uses. Name every deleted test in the report.
- [ ] **Step 6: Run** `npx supabase db reset >/dev/null 2>&1`, then `bash "$TMPDIR/omni-r/with-local-keys.sh" bash scripts/gate.sh`. Expected: green except the known nested-worktree failure; the db and api counts in the report, lower than 1470/1676 only by the deleted tests.
- [ ] **Step 7: Commit** `refactor(api,db): remove phone attach, the member desk request and the old Windows code step`.

---

### Task 3: Remove the old contract surface from the server and every client

**Files:**
- Modify: `packages/api-contract/src/responses.ts` (drop `SIGNUP_METHODS`, `signup_methods`, `MeDeskOpen`, `MeDeskDeclined`, `MeDeskExpired`, `MeDeskVerification`, `PhoneVerified`, `DeskRequestOpened`, `DeskRequestWithdrawn`; `Me` drops `phone_verification_required`, `desk_verification`, `staff_step_up_required`; `Me.verified_phone_e164: z.string().nullable()` and `Me.pin_set: z.boolean()` become required), `requests.ts` (drop `PhoneChallengeBody`, `PhoneVerifyBody`, `DeskRequestBody` and the comment at :6), `desktop.ts` (drop `DesktopDeviceBody`, `DesktopDeviceIssued` and any sign-in-challenge schema), `openapi/manifest.ts` (:37-44, :266-273, :471-499), regenerated `packages/api-contract/openapi.json` and Kotlin models
- Modify: `apps/api/src/routes/me.ts` (:52-54 configuration returns `{ passkey_supported: false, phone_code_digits: 6 }`; `/me` stops producing the dropped fields and no longer calls `desk_request_mine`), `apps/api/src/env.ts:86-89` (drop `APPLE_ENABLED`)
- Modify: `packages/api-client/src/client.ts` (drop `startPhoneChallenge` :364, `verifyPhoneChallenge` :366, `desktopStartCode` :370, `desktopVerifyCode` :372, `desktopIssueDevice` :374, `openDeskRequest` :414, `withdrawDeskRequest` :415) and its tests `client.test.ts:211`, `desktop.test.ts:54-58`; `apps/desktop/test/main/api-bridge.test.ts:122-125`
- Modify: `apps/api/test/me.test.ts:61-76`, `contract-responses.test.ts:123`
- Modify (Android): `gate/Gate.kt:20` comment; tests `gate/GateTest.kt`, `api/ModelsTest.kt:35-48`, `MeFixtures.kt:7-8`, `testing/ComposeHelpers.kt:108-109`, `api/ApiClientTest.kt`

**Interfaces:**
- Consumes: Task 2 (no route left for the dropped schemas).
- Produces: `Me` = the P1-P3 fields only, `pin_set` and `verified_phone_e164` required; `AuthConfiguration` without `signup_methods`.

- [ ] **Step 1: Write the failing tests.**
  - `packages/api-contract/test/contract.test.ts`: `Me requires pin_set and verified_phone_e164` (a `Me` fixture without `pin_set` fails `Me.safeParse`; with `verified_phone_e164: null` and `pin_set: false` it passes); in `openapi.test.ts`, `the OpenAPI document names no old sign-in path or schema` (`openapi.json` `paths` has no key starting with `/auth/phone-challenges` or `/auth/desk-verification`, and `components.schemas` has none of `PhoneVerified`, `MeDeskOpen`, `MeDeskVerification`).
  - `apps/api/test/me.test.ts`: `GET /me carries no removed field` (the body has no `phone_verification_required`, `desk_verification`, `staff_step_up_required`); `GET /auth/configuration has no signup_methods`.
- [ ] **Step 2: Run** them. Expected: FAIL.
- [ ] **Step 3: Make the contract, server and client edits** listed under Files, then regenerate (Global Constraints). Delete the Kotlin files of removed schemas with `git rm`.
- [ ] **Step 4: Update the Android and desktop tests** listed under Files so they neither build nor assert the removed fields; fixtures gain `pin_set` where they lack it.
- [ ] **Step 5: Run** the server gate (Global Constraints), `bash scripts/android-gate.sh`, and the desktop suite. Expected: green (known failure only); the android gate's drift check ok.
- [ ] **Step 6: Commit** `refactor(contract): drop the old sign-in fields, schemas and client calls`.

---

### Task 4: An independent desk reference, kept only as a digest, closed after 3 misses (D393)

**Files:**
- Create: `supabase/migrations/20261108000800_desk_reference.sql`; `apps/api/src/verification/desk-reference.ts`
- Modify: `apps/api/src/routes/desk-sign-in.ts:51-64` (open), `apps/api/src/routes/desk-verification.ts` (list :107-132, approve :135-157)
- Modify: `packages/api-contract/src/responses.ts` (`DeskRequestItem` drops `reference`; `kind: open(['sign_in'])` and `client: open(['android', 'windows'])` become required, not nullable), `requests.ts` (`DeskApproveBody.reference` required, `/^[0-9A-Fa-f]{6}$/`); regenerate
- Modify: `apps/desktop/src/renderer/desk/DeskApprovals.tsx` (:77 and :183, the attach row and confirm text; the reference field is always shown), `apps/android/app/src/main/kotlin/dev/omni/pilot/desk/DeskApprovalsScreen.kt` (:103, :139) and `DeskDecisionModel.kt` (`needsReference` always true)
- Test: `tests/integration/db/desk-reference.test.ts`, `apps/api/test/desk-reference.test.ts`, the existing desk tests (`desk-sign-in.test.ts`, `desktop-pin.test.ts:100`, `sign-in-real.test.ts:222-228`) switch to the reference returned by the open call, `apps/desktop/test/renderer/desk/*`, Android `desk/*Test.kt`

**Interfaces:**
- Consumes: Task 2 (no attach request can be open).
- Produces:
  - `newDeskReference(): string` (6 upper-case hex characters, `randomBytes(3)`), `deskReferenceKeyFrom(env: Env): Buffer` (`createHmac('sha256', env.REQUEST_DIGEST_KEY).update('desk-reference').digest()`, the pattern of `pinPepperFrom`), `deskReferenceDigest(key: Buffer, reference: string): Buffer` (`HMAC-SHA256(key, reference.toUpperCase())`, 32 bytes).
  - SQL: columns `reference_digest bytea` (32 bytes when set) and `reference_misses int NOT NULL DEFAULT 0 CHECK (reference_misses BETWEEN 0 AND 3)` on `app.desk_verification_requests`; `app.desk_sign_in_open(p_branch uuid, p_phone text, p_install uuid, p_client text, p_pickup_digest bytea, p_reference_digest bytea) RETURNS TABLE (expires_at timestamptz)`; `app.desk_sign_in_reference_check(p_request uuid, p_reference_digest bytea) RETURNS text` (`'match' | 'mismatch' | 'closed'`); `app.desk_sign_in_approve(p_request uuid, p_reference_digest bytea, p_member uuid, p_staff uuid) RETURNS jsonb`; `app.desk_requests_open()` without its `reference` column.

- [ ] **Step 1: Write the failing DB tests** (`desk-reference.test.ts`, with the existing desk helpers and the parked-lock helpers for concurrency):
  - `an open request keeps only a 32-byte reference digest`: after `desk_sign_in_open(..., digest)`, the row's `reference_digest` equals the digest given, and `desk_requests_open()` has no `reference` column.
  - `two misses then a match approves`: check with a wrong digest twice → `'mismatch'`, `'mismatch'`; with the right one → `'match'`; `desk_sign_in_approve` then answers `approved`.
  - `the third miss closes the request as declined`: three wrong checks → `'mismatch'`, `'mismatch'`, `'closed'`; the row is `declined` with `decided_by_staff_id` = the checking staff member; `desk_sign_in_status(pickup)` reads `declined`; a fourth check raises `DESK_REQUEST_CLOSED`.
  - `concurrent wrong references close the request once`: with `reference_misses = 1`, two backends check a wrong digest at once (one parked on the phone lock): one answers `'mismatch'`, the other `'closed'`, and `reference_misses = 3` is never exceeded.
  - `the check refuses another branch and a role without members.desk_verify` (`DESK_REQUEST_CLOSED` and `STAFF_GRANT_REQUIRED`, as `desk_sign_in_approve` does).
  - `an open sign-in request needs a reference digest`: a constraint refuses an `open` `sign_in` row with a null digest (SQLSTATE 23514).
- [ ] **Step 2: Run** it. Expected: FAIL.
- [ ] **Step 3: Write the migration.** Withdraw open `sign_in` rows first (ruling 3), add the columns and `CHECK (kind <> 'sign_in' OR state <> 'open' OR reference_digest IS NOT NULL)`; replace the three functions (DROP plus grants) and add `desk_sign_in_reference_check` with `desk_sign_in_approve`'s steps 1-3 (role, phone lock, row lock, same `DESK_REQUEST_CLOSED` conditions), then compare digests; a miss increments `reference_misses` and, on reaching 3, sets `state = 'declined'` with the `decided_*` fields as a decline does. `desk_sign_in_approve` compares `reference_digest` to its argument at its step 4 (still `DESK_REFERENCE_MISMATCH`) and does not count.
- [ ] **Step 4: Run** Step 2. Expected: PASS.
- [ ] **Step 5: Write the failing API tests** (`apps/api/test/desk-reference.test.ts`):
  - `the reference is random and never listed`: open two requests; each `reference` matches `/^[0-9A-F]{6}$/` and differs from its id's first six hex characters; `GET /branches/:id/desk-verifications` items have no `reference` key.
  - `a retried wrong reference counts once`: two `approve` posts with the same Idempotency-Key and a wrong reference both answer 409 `DESK_REFERENCE_MISMATCH`; the row's `reference_misses` is 1.
  - `the third wrong reference answers DESK_REQUEST_CLOSED and the person's poll reads declined`: three posts with new keys; the third is 409 `DESK_REQUEST_CLOSED`; `POST /auth/desk-sign-in/status` with the pickup token answers `declined`.
  - `the right reference typed in lower case approves`.
  - `an approve without a reference is refused` (422 from `DeskApproveBody`).
- [ ] **Step 6: Run** it. Expected: FAIL.
- [ ] **Step 7: Implement** `desk-reference.ts`; the open route makes the reference, passes its digest and returns the reference; the approve route runs `desk_sign_in_reference_check` in `runIdempotent`'s `prepare` (committed on its own) and its `fn` throws `DESK_REFERENCE_MISMATCH` on `'mismatch'`, `DESK_REQUEST_CLOSED` on `'closed'`, otherwise calls `desk_sign_in_approve` with the digest; the list drops `reference`. Make the contract edits and regenerate.
- [ ] **Step 8: Update both staff screens.** Every request is a sign-in request: no row shows a reference, the decision window always asks for it, and the attach-only confirm text goes. Desktop test: `every approval asks for the typed reference` (an item with `kind: 'sign_in'` shows the field; the confirm button stays disabled until 6 hex characters). Android test: `DeskDecisionModel` `confirm stays off until six characters are typed`. Remove the `desk.confirmApprove` key in Task 5 if no caller is left.
- [ ] **Step 9: Run** the server gate, `bash scripts/android-gate.sh`, the desktop suite and e2e. Expected: green.
- [ ] **Step 10: Commit** `fix(desk): a random desk reference kept as a digest, closed after three misses (D393)`.

---

### Task 5: Remove the old strings and error codes; the approved `DESKTOP_CODE_REQUIRED` text

**Files:**
- Modify: `packages/strings/src/catalog.en.ts` and `catalog.he.ts` (drop `signIn.google`, `apple`, `emailPassword`, `signUp`, `email`, `password`, `submit`, `forgotPassword`, `resetSent`, `checkEmail`, `wrongCredentials`, `enterEmail`, `emailNotConfirmed`, `confirmed`; every `resetPassword.*`; `deskPending.checkAgain`, `deskPending.expired`; `desk.confirmApprove` if Task 4 left it unused), `packages/strings/src/errors.ts` (both halves), `packages/booking-domain/src/errors.ts:22,30`; regenerated `Generated.kt`
- Modify: Android tests `onboarding/ErrorTextTest.kt:53`, `strings/StringsTest.kt:22,64` (switch to an existing key with the same property the test checks)
- Test: `packages/strings/test/strings.test.ts`

**Interfaces:**
- Consumes: Tasks 2-4 (no caller of the removed keys or codes).
- Produces: catalogs with no email, password, provider or reset text.

- [ ] **Step 1: Find codes left without a raiser.** For each code in `packages/booking-domain/src/errors.ts`, it has a raiser when it appears in `apps/api/src` or in the latest definition of any SQL function. List the codes with none; a listed code is removed unless a client names it (`rg` in `apps/desktop/src`, `apps/android/app/src/main`, outside `Generated.kt`). Put the list, removed and kept with reasons, in the report. `EMAIL_VERIFICATION_REQUIRED` and `RECENT_AUTH_REQUIRED` are on it.
- [ ] **Step 2: Write the failing tests:** `the removed sign-in keys are gone` (none of the keys under Files exists in either catalog); `removed error codes have no text` (none of Step 1's removed codes is in either half of `errors.ts`); `DESKTOP_CODE_REQUIRED reads the approved text` (en and the three Hebrew forms exactly as below).
- [ ] **Step 3: Run** them. Expected: FAIL.
- [ ] **Step 4: Edit the catalogs and errors**, then `npx -y pnpm@12.4.1 strings:kotlin`. `DESKTOP_CODE_REQUIRED`, approved by the owner on 2026-11-08:
  - en: `A new WhatsApp code is needed first. Request a code and try again.`
  - he: `g('צריך קודם קוד אימות חדש בוואטסאפ. בקש קוד ונסה שוב.', 'צריך קודם קוד אימות חדש בוואטסאפ. בקשי קוד ונסי שוב.', 'צריך קודם קוד אימות חדש בוואטסאפ. בקש/י קוד ונסה/י שוב.')`
- [ ] **Step 5: Update the two Android tests**, then run the strings tests, `bash scripts/android-gate.sh` and the desktop suite. Expected: green.
- [ ] **Step 6: Commit** `refactor(strings): drop the email, password and reset texts and unraised error codes`.

---

### Task 6: Local tooling and the staging sign-in configuration, checked locally

**Files:**
- Modify: `scripts/android/device-setup.mts:5-6, :33-48, :70-77`, `scripts/android-device.sh:7`

**Interfaces:**
- Consumes: Tasks 1-5.
- Produces: the verified staging env recipe that post-merge step 3 applies.

- [ ] **Step 1: Fix `--new-account`.** Phone sign-in refuses a disabled account that holds the phone (`sign_in_lookup`), so `--new-account` also clears `verified_phone_e164` and `phone_verified_at` on the accounts it disables (through the owner connection, which `guard_held_phone` does not judge); the messages say "sign in with 050-970-0001 on the phone" instead of naming an email.
- [ ] **Step 2: Check it:** with the local stack up, `npx tsx scripts/android/device-setup.mts --new-account`, then `psql postgresql://postgres:postgres@127.0.0.1:54322/postgres -tAc "select count(*) from app.app_accounts where verified_phone_e164 = '+972509700001'"` prints `0`, and `select count(*) from app.sign_in_lookup('+972509700001')` prints `0`.
- [ ] **Step 3: Check the staging recipe locally.** Run the API on a free port (not 8787) with `VERIFY_MODE=disabled`, a local `VERIFY_CODE_KEY`, the local `SUPABASE_SECRET_KEY`, `REVIEW_LOGINS` naming the synthetic phone `+972509709999` with code `246810`, after `REVIEW_LOGINS='…' npx -y pnpm@12.4.1 review:seed-demo` against the local database. Then: `POST /api/v1/auth/sign-in/codes` for that phone answers 201 and the verify with `246810` returns a session; the same for `+972509700001` (listed, not a review number) answers 201 and no code is sent (the disabled sender logs no send) and any code is `CHALLENGE_INVALID`. Record the commands (no values) and the results in the report; stop the API by PID.
- [ ] **Step 4: Commit** `fix(scripts): --new-account frees the phone for phone sign-in`.

---

### Task 7: Docs, gates, whole-branch review and the PR

**Files:**
- Modify: `docs/DECISIONS.md` (rows D393, D394; implementation note "Sign-in removal rulings" with this plan's rulings 1-7 and any added during execution), `docs/API.md` (drop the old routes, the "until plan R" sentence at :261, the desk reference behaviour), `docs/pilot/AUTHENTICATION.md` (the email paragraphs become a one-line history note; drop "until plan R"), `docs/AUTH_AND_PILOT.md`, `docs/ARCHITECTURE.md`, `docs/pilot/DATA_MODEL_AND_API.md` (current-behaviour statements only), `docs/INFRASTRUCTURE.md` (the hosted Auth checklist and staging env recipe below), `docs/pilot/LAUNCH_READINESS.md` (the production Auth values: `inactivity_timeout = "2160h"`, a token-verification limit sized to launch-day volume), `docs/STATUS.md` (one line), `docs/WORKLOG.md` (handoff entry), `FILE_MANIFEST.json`
- Check: `AGENTS.md`, `CLAUDE.md`, `docs/pilot/README.md`: change only statements this plan makes false; record "no change needed" otherwise. Never edit `docs/history/`, research or source files.

- [ ] **Step 1: DECISIONS rows.** D393 (user, 2026-11-08): a reception sign-in request closes after 3 wrong references; the person starts a new one. D394 (user, 2026-11-08): after plan R merges, staging gets the migrations and API, and only the store-review demo numbers sign in there until WhatsApp codes are live. Both quote the owner's choice as "the user's answer".
- [ ] **Step 2: INFRASTRUCTURE hosted checklist** (staging now, production at creation): Authentication → Sign In / Providers: "Allow new users to sign up" off; Email provider off; every external provider off; anonymous sign-ins off; manual linking off; URL configuration: no `omnipilot://` redirect; Rate limits: token verifications 300 per 5 minutes (staging), production sized at launch; production only: inactivity timeout 2160 h. Staging env: `VERIFY_MODE=disabled`, `VERIFY_CODE_KEY`, `SUPABASE_SECRET_KEY`, `PIN_PEPPER`, `REVIEW_LOGINS` (values in 1Password, Projects vault), then `pnpm review:seed-demo`; `DESKTOP_MIN_VERSION` after the first post-P3 desktop release.
- [ ] **Step 3: Final gates**, one at a time: server gate after `db reset`; `bash scripts/android-gate.sh`; desktop suite; desktop e2e. Quote the counts.
- [ ] **Step 4: Whole-branch review:** a fresh Opus reviewer on `origin/main..HEAD` with the spec and this plan; fix Critical and Important findings test-first; list the rest in the PR.
- [ ] **Step 5: STATUS, WORKLOG and manifest**, then commit `docs: plan R removal, D393-D394, hosted Auth checklist and handoff`.
- [ ] **Step 6: Push and open the PR** with auto-merge (`gh pr merge --auto --merge`); the body lists the hosted settings and post-merge steps.

---

## After merge (D394; the owner's steps are marked)

1. **Owner:** restore the paused `gymbro-staging` project.
2. **Owner:** apply the INFRASTRUCTURE hosted Auth checklist on staging.
3. **Owner** (or Claude with the owner's go): set the staging env on Vercel from 1Password: `VERIFY_CODE_KEY`, `SUPABASE_SECRET_KEY`, `PIN_PEPPER`, `REVIEW_LOGINS`; `VERIFY_MODE` stays `disabled`.
4. **Owner types `/staging-deploy`:** migrations through `20261108000800`, then the API from `main`.
5. `pnpm review:seed-demo` against staging through `op run`.
6. Smoke check: a review number signs in; a listed non-review number gets 201 and no code; `POST /auth/v1/signup` on staging creates no user (R1 against the hosted project); count the staging accounts without a verified phone and record the number (ruling 8).
7. **Owner's go:** release the P3 desktop build (`docs/pilot/DESKTOP_RELEASE.md`), then set `DESKTOP_MIN_VERSION` to it and redeploy.

Real users stay off staging and production until Meta Step 2 and the launch gates in `docs/pilot/LAUNCH_READINESS.md`.
