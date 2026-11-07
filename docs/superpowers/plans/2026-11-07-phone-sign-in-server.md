# Phone Sign-in, Server (P1) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give the API phone-plus-WhatsApp-code sign-in, desk sign-in, sliding 90-day sessions, manager revoke, the Windows PIN, account recovery and store-review logins (D376-D379, D383-D386). The new routes run beside today's routes, which stay unchanged.

**Architecture:**
- Option A. Every `auth.users` row gets the synthetic email `<account-uuid>@accounts.invalid`, created by `admin.createUser` with an API-chosen id. After the API has checked the code itself, the existing `supabaseSessionMinter` mints a real GoTrue session (generateLink, then verifyOtp).
- Every decision happens in SECURITY DEFINER functions under the per-phone advisory lock, before any Auth call. Postgres constraints are the final guard (D157).
- Public routes run through `withPublicWrite`, behind per-IP and global limits that count HMAC-keyed IPs.

**Tech Stack:** TypeScript, Hono 4.13, Drizzle 0.45, postgres.js, Zod 4, `@supabase/supabase-js` 2.118 (admin API), Supabase CLI 2.121 local stack, Vitest.

**Spec:**
- The sign-in design, `docs/superpowers/specs/2026-11-07-phone-sign-in-design.md`. Every correction in its section 8 (the critique, C1-C15) was accepted, and those corrections override sections 1-7.
- Ledger rows D376-D379 and the owner answers D383-D386 in `docs/DECISIONS.md`. D383-D386 and the design are committed with this plan (branch `docs/phone-sign-in-plan`, with `FILE_MANIFEST.json` updated) and must be on `main` before Task 1.
- This plan carries every value it needs from those inputs; where the plan and the design differ, the plan wins.

## Global Constraints

**Scope and order**
- P1 is server only and additive. Do not remove any existing route, error code, string, config flag, contract field or `auth-phone-closed.test.ts` flow. `supabase/config.toml` is edited only temporarily in S1, and the edit is never committed.
- P1 must not serve real users, staging included, until plan R ships the S1 configuration (email provider off) and R1-R11 pass. Until then a phone-signed-in user can set a password with `PUT /auth/v1/user` and mint sessions through the password grant, outside the API, and those sessions survive a `session_access` revoke.
- These existing behaviours change on purpose, and only these:
  - T3: `register_session` gives 90 days, and every authenticated call may slide its session (`session_touch`);
  - T4: `desk_request_approve` refuses `sign_in` requests, and `desk_requests_open` also lists them;
  - T5: `DESKTOP_DEVICE_TTL_DAYS` goes from 30 to 90, and quick-sessions registers its session and clears a PIN lock;
  - T6: `guard_held_phone` refuses app_api edits of a phone a live account holds (`PHONE_CHANGE_NEEDS_RECOVERY`), which changes the outcome of some existing staff-phone tests.
- Migrations, one per task, numbered after `20261106000100_import_update_guards.sql`: `20261107000100_sign_in_challenges.sql` (T1), `…0200_sign_in_accounts.sql` (T2), `…0300_sliding_sessions.sql` (T3), `…0400_desk_sign_in.sql` (T4), `…0500_desktop_pins.sql` (T5), `…0600_account_recovery.sql` (T6), `…0700_demo_orgs.sql` (T7).

**Functions and grants**
- Functions are `SECURITY DEFINER` with `SET search_path = ''`, and everything is schema-qualified (`pg_catalog.now()`).
- Every new `app.*` function gets `REVOKE ALL … FROM PUBLIC` plus `GRANT EXECUTE … TO app_api`, because `rls.test.ts` requires app_api EXECUTE on every function that is not operator-only.
- Worker-only functions start with `IF session_user <> 'app_worker_authenticator' THEN RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'FORBIDDEN'; END IF;` and are granted `TO app_worker, app_api`.
- A changed signature means `DROP FUNCTION`, then the `REVOKE`/`GRANT` lines again.

**Lock order and errors**
- Phone lock first: `pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('phone:' || p_phone, 0))`. Then request rows, the account row, and registry, member and staff rows. Re-check every precondition after a lock. When two phones are involved, lock them in ascending text order. The key differs per function:
  - `sign_in_code_start` and `sign_in_code_attempt` take only `'code:phone:'`, through `code_send_wait` or `phone_failed_check_wait`, and never `'phone:'`;
  - the bind, desk and recovery functions (`sign_in_bind`, `desk_sign_in_*`, `account_recover`) take `'phone:'` first, as above.
- Errors are bare codes (`RAISE EXCEPTION 'PIN_NOT_SET'`). The task that first raises a code also:
  - adds it to `packages/booking-domain/src/errors.ts` and bumps the count in `packages/booking-domain/test/errors.test.ts`: 106 → 108 (T2), 109 (T4), 112 (T5), 113 (T6);
  - adds its text to both halves of `packages/strings/src/errors.ts`;
  - runs `npx -y pnpm@12.4.1 strings:kotlin` and commits `apps/android/app/src/main/kotlin/dev/omni/pilot/strings/Generated.kt`.

**Public routes**
- Each new public route goes into `PUBLIC_ROUTES` (`apps/api/src/app.ts`), and into the exact list in `apps/api/test/route-guard.test.ts`, in the task that adds the route. Append them in this order:
  - T1: `POST /api/v1/auth/sign-in/codes`
  - T2: `POST /api/v1/auth/sign-in/codes/:id/verify`
  - T4: `POST /api/v1/auth/desk-sign-in`, `…/desk-sign-in/status`, `…/desk-sign-in/withdraw`
  - T5: `POST /api/v1/auth/desktop/pin-sessions`
- Public routes are not recorded for idempotency, because their answers carry secrets.
- The code-request and desk-open routes run every outcome after the `PHONE_INVALID` check through `atLeast(started, floor, …)`, with `ISSUE_RESPONSE_FLOOR_MS` = 2500.
- D181: every well-formed number gets the same status and body keys. Eligibility is decided in SQL after every limit. An ineligible number gets the digest of `unguessable()`.

**Values**
- Reused from `apps/api/src/verification/limits.ts`: `CHALLENGE_TTL_MS` 5 min, `RESEND_AFTER_MS` 60 s, `MAX_ATTEMPTS` 5, `MAX_PER_HOUR` 5, `MAX_FAILED_CHECKS_PER_DAY` 10.
- Sessions:
  - a session lasts 90 days and slides back to 90 days once `last_seen_at` is more than 1 day old;
  - dormancy is 12 months.
- Desk:
  - an open desk request lives 24 h;
  - an approved desk request must be claimed within 30 min.
- PIN:
  - exactly 4 digits;
  - the PIN locks at 5 wrong tries;
  - setting a PIN needs `session_access.assured_at` within 10 minutes;
  - a desktop device expires 90 days after its last use (`DESKTOP_DEVICE_TTL_DAYS` = 90).

**Public limits (plan-time defaults, recorded in T8)**

Each limit is a `{bucket, max, windowSeconds}` entry in `PUBLIC_LIMITS`. Keys are the HMAC-SHA256 of the client IP with `IP_KEY`, IPv6 is cut to its /64, and IPv4-mapped IPv6 counts as IPv4.

| Name | Bucket | Max | Window (s) | Key |
|---|---|---|---|---|
| `codeIpHour` | `code_ip_hour` | 30 | 3600 | IP |
| `codeIpDay` | `code_ip_day` | 100 | 86400 | IP |
| `codeGlobalHour` | `code_global_hour` | 1000 | 3600 | `Buffer.alloc(1)` |
| `sendGlobalDay` | `send_global_day` | 2000 | 86400 | `Buffer.alloc(1)`; a send budget, spent only when a code is really sent (T1 Step 7) |
| `checkIpHour` | `check_ip_hour` | 60 | 3600 | IP |
| `deskIpHour` | `desk_ip_hour` | 10 | 3600 | IP |
| `deskPhoneHour` | `desk_phone_hour` | 5 | 3600 | HMAC of the phone |
| `deskPollToken` | `desk_poll_token` | 1 | 3 | pickup digest |
| `pinIpTenMinutes` | `pin_ip_10m` | 30 | 600 | IP |
| `pinDevice` | `pin_device` | 1 | 2 | device digest |

**Contract**
- New fields on existing response schemas are `.optional()` in P1; R makes them required.
- T5 changes `Me`, which the OpenAPI manifest references, so it runs `npx -y pnpm@12.4.1 openapi:generate` and `npx -y pnpm@12.4.1 openapi:kotlin`, and commits `packages/api-contract/openapi.json` and `apps/android/app/src/main/kotlin/dev/omni/pilot/api/model`. `node scripts/openapi/check.mjs` must print `openapi.json is current.` T4's desk schemas (`DeskApproveBody`, `DeskRequestItem`) are not in the manifest today; they enter the document in T8 with the staff desk routes.

**Code rules**
- No role string literals in `apps/api/src`: use `ROLE.*`, `can()` and `isManagerFamily()` (`role-literals.test.ts`).
- No `sms` or `step up` in source names (`naming.test.ts`).
- Write Hebrew only with the Edit tool or a Python script saved with the Write tool, never a Bash heredoc. Every new string is listed in the table below for the owner's approval.

**Safety**
- Use synthetic data only. Tests run with `VERIFY_MODE=fake` (`testApp`). Never send to a live WhatsApp number.
- Secrets come only through `op run` from the 1Password Projects vault. Never read `.env` files.

**Verification**
- Every task ends with `npx supabase db reset >/dev/null 2>&1 && bash scripts/gate.sh`, with exit 0 and no `FAILED` lines. Only one job may reset the local database at a time.
- Real-GoTrue suites need the local keys:

  ```bash
  eval "$(npx supabase status -o env | grep -E '^(PUBLISHABLE_KEY|SECRET_KEY)=' | sed -E 's/^/export SUPABASE_/')"
  ```

## Review Focus

These are the five likeliest problems for a real person that the spec implies but does not state. Each has a test in the task that owns the code.

1. **A network blip after a correct code.** The person retries the same code and expects to get in. Test `a mint failure leaves the challenge open: the retry with the same code signs in` (Task 2).
2. **A stranger floods wrong codes at a staff member's number.** Their Windows PIN-unlock code must still arrive (owner answer 3). Tests `ten failed sign_in checks pause sign_in for the phone, but do not pause desktop_quick` (Task 1) and `a sign_in flood on a staff number does not block the PIN-unlock code` (Task 5).
3. **The number is paused for 24 h by wrong codes.** The person goes to the desk and expects that to work. Test `a number paused by ten failed sign_in checks can still use desk sign-in` (Task 4).
4. **Two phones of one new member finish sign-in at the same moment** (a double tap, or a phone and a tablet). The result must be one account, with no leftover Auth user. Test `two verifies racing for one new number end in one account and delete the loser's auth user` (Task 2).
5. **A member types their number into the Windows app, or a receptionist approves a Windows desk request for a member.** Nobody may learn that the number exists, and members get no Windows session. Tests `windows: a member-only number gets the same 201 and is sent nothing` (Task 1) and `a Windows request needs a staff subject` (Task 4).

## New user-facing strings (owner approval needed)

Only error texts are new in P1; the clients' screens come in P2 and P3. `g(m, f, slash)` rows list the masculine form first; the feminine and slash forms follow the same pattern.

| Code | HTTP | Hebrew (draft) | English |
|---|---|---|---|
| `ACCOUNT_DISABLED` | 403 | `החשבון הזה לא פעיל. ניתן לפנות לקבלה.` | `This account is turned off. Contact reception.` |
| `DESK_SIGN_IN_REQUIRED` | 403 | `החשבון לא היה בשימוש זמן רב. צריך אישור בקבלה כדי להיכנס במכשיר חדש.` | `This account has not been used for a long time. Sign in at reception to use a new device.` |
| `DESK_REFERENCE_MISMATCH` | 422 | g: `מזהה הבקשה לא תואם. בדוק את המזהה שעל המסך.` / `…בדקי…` / `…בדוק/י…` | `The request reference does not match. Check the reference on the screen.` |
| `PIN_INVALID` | 401 | `הקוד האישי שגוי.` | `Wrong PIN.` |
| `PIN_TOO_SIMPLE` | 422 | g: `הקוד האישי פשוט מדי. בחר ארבע ספרות אחרות.` / `…בחרי…` / `…בחר/י…` | `This PIN is too simple. Choose four other digits.` |
| `PIN_NOT_SET` | 409 | `עדיין לא נקבע קוד אישי. צריך להיכנס עם קוד אימות בוואטסאפ.` | `No PIN is set yet. Sign in with a WhatsApp code.` |
| `PHONE_CHANGE_NEEDS_RECOVERY` | 409 | `המספר הזה שייך לחשבון פעיל. ניתן להחליף אותו רק בשחזור חשבון.` | `This number belongs to an active account. Change it through account recovery.` |

`קוד אישי` is proposed as the fixed term for the Windows PIN; the owner confirms it with the table.

---

### Task S1: Auth-closed spike and the CI keys

S1 proves that Option A still mints sessions when sign-up is off, and that nothing else in GoTrue hands out a session. Only the CI change is committed.

**Files:**
- Modify: `.github/workflows/ci.yml` (one step after the `supabase start` step)
- Temporary, never committed: `supabase/config.toml` lines 177 and 222, and `$TMPDIR/s1-auth-closed.mjs`

**Interfaces:**
- Consumes: the local stack at `http://127.0.0.1:54321`, plus `SUPABASE_SECRET_KEY` and `SUPABASE_PUBLISHABLE_KEY` from the export line in Global Constraints.
- Produces: the S1 result table, which goes in the task report and is copied into the Task 8 WORKLOG entry. Real-GoTrue suites run in CI.

- [ ] **Step 1: Write the probe `$TMPDIR/s1-auth-closed.mjs`.**
  - It uses `fetch` only, with no imports, so it runs outside the repo.
  - It prints one line per check, `PASS <id> <status>` or `FAIL <id> <status>`, and never prints a token or key.
  - It ends with `exit 1` if any check fails.

  | Id | Call | PASS when |
  |---|---|---|
  | A1 | `POST /auth/v1/admin/users` (secret key) `{id, email: id+'@accounts.invalid', email_confirm: true}` | 200, and `user.id === id` |
  | A2 | `POST /auth/v1/admin/generate_link` `{type:'magiclink', email}` | 200 with `hashed_token` (top level or under `properties`) |
  | A3 | `POST /auth/v1/verify` (publishable key) `{type:'email', token_hash}` | 200 with `access_token` |
  | R1 | `POST /auth/v1/signup` `{email: fresh, password}` | no `access_token`, and no new `auth.users` row for that email (check through the admin list) |
  | R2 | `POST /auth/v1/token?grant_type=password` `{email of A1, password:'Pw-'+uuid}` | 4xx |
  | R3 | `POST /auth/v1/otp` `{email: fresh, create_user: true}` | no user created for that email |
  | R4 | `POST /auth/v1/magiclink` `{email: fresh}` | no user created |
  | R5 | `POST /auth/v1/recover` `{email of A1}` | any status; record it (the address cannot receive mail) |
  | R6 | `PUT /auth/v1/user` (bearer from A3) `{password}`, then R2 with that password | the password grant is still 4xx |
  | R7 | `PUT /auth/v1/user` (bearer from A3) `{email: fresh}` | the PUT answers 4xx, or `GET /auth/v1/admin/users/{id}` (secret key) shows `email` unchanged and no `new_email` (GoTrue's JSON name for a pending `email_change`; `double_confirm_changes = true` leaves `email` alone and parks the change there) |
  | R8 | `POST /auth/v1/token?grant_type=id_token` `{provider:'google', id_token:'x'}` | 4xx |
  | R9 | `POST /auth/v1/signup` `{}` (anonymous) | 4xx |
  | R10 | `GET /auth/v1/user/identities/authorize?provider=google` (bearer from A3), fetched with `redirect: 'manual'` | 4xx; a 3xx is FAIL |
  | R11 | `PUT /auth/v1/user` (bearer from A3) `{phone: fresh}` | 4xx, or the admin GET shows `phone` empty and no `new_phone` |

- [ ] **Step 2: Run the probe in configuration 1, email provider off.**
  - Set `supabase/config.toml:177` `enable_signup = false` and `:222` `enable_signup = false`.
  - Run `npx supabase stop && npx supabase start -x realtime,imgproxy,mailpit,postgres-meta,studio,edge-runtime,logflare,vector,supavisor`, export the keys, then `node "$TMPDIR/s1-auth-closed.mjs"`.
  - Expected: all PASS (record any FAIL).

- [ ] **Step 3: Run the probe in configuration 2, email provider on with sign-up off.**
  - Set `:177` `enable_signup = false` and `:222` `enable_signup = true`, restart the same way, and run the probe again.

- [ ] **Step 4: Restore the config.**
  - Run `git restore supabase/config.toml`, then `npx supabase stop && npx supabase start` (the same `-x` list).
  - `git status --short supabase` must print nothing.

- [ ] **Step 5: Decide.**
  - Option A stands if one configuration passes A1-A3 and R1-R11. Prefer configuration 1. R makes the chosen one permanent.
  - If neither passes A1-A3, R2 and R3, stop and report `S1 failed: <ids>`. The fallback is Option C, which needs a new plan.

- [ ] **Step 6: Add the CI step after `- run: supabase start …` in `.github/workflows/ci.yml`:**

```yaml
      # The real-Auth suites (session minter, auth-phone-closed, sign-in-real) need the local stack's default keys.
      - run: supabase status -o env | grep -E '^(PUBLISHABLE_KEY|SECRET_KEY)=' | sed -E 's/^/SUPABASE_/; s/"//g' >> "$GITHUB_ENV"
```

- [ ] **Step 7: Verify that the keys change no other suite.**
  - With the keys exported, run `npx -y pnpm@12.4.1 test:api`.
  - Expected: PASS, and the log has no `skipping the real session minter test` or `skipping the local Supabase Auth checks` line.

- [ ] **Step 8: Commit**

```bash
git add .github/workflows/ci.yml
git commit -m "ci: export the local Supabase keys so the real-Auth suites run on every PR"
```

---

### Task 1: Public limits, sign-in challenges and the code-request route (M1, M5)

The code-request route lives here rather than in T2, because its limits and D181 parity are this task's tests.

**Files:**
- Create: `supabase/migrations/20261107000100_sign_in_challenges.sql`
- Create: `apps/api/src/http/client-ip.ts`
- Create: `apps/api/src/verification/public-limits.ts`
- Create: `apps/api/src/routes/sign-in.ts`
- Create: `apps/api/src/worker/sweeps.ts`
- Modify: `apps/api/src/app.ts`: `AppDeps.publicLimits`, `PUBLIC_ROUTES`, and `app.route('/api/v1/auth/sign-in', signInRoutes(deps))` next to the desktop mount
- Modify: `apps/api/src/worker/main.ts`: `StepName` gets `'sweeps'`, `Steps.runSweeps`, `RunResult.sweeps`; the step runs last
- Modify: `apps/api/src/env.ts`: `IP_KEY`
- Modify: `apps/api/src/ops/idempotency.ts`: `export` the existing `const KEY` (line 10)
- Modify: `apps/api/test/support/harness.ts`: `testApp` isolates the limit buckets
- Modify: `tests/integration/db/desktop-devices.test.ts:480`: `'app.phone_failed_check_wait(text, integer)'` becomes `'app.phone_failed_check_wait(text, integer, boolean)'`
- Modify: `packages/api-contract/src/requests.ts` and `packages/api-contract/src/responses.ts`
- Test: `tests/integration/db/sign-in-challenges.test.ts`, `tests/integration/db/public-limits.test.ts`, `tests/integration/db/rls.test.ts`, `tests/integration/db/desktop-devices.test.ts`, `apps/api/test/sign-in-codes.test.ts`, `apps/api/test/client-ip.test.ts`, `apps/api/test/route-guard.test.ts`, `apps/api/test/worker-sweeps.test.ts`, `apps/api/test/worker-run.test.ts`, `apps/api/test/env.test.ts`, `packages/api-contract/test/contract.test.ts`

**Interfaces:**
- Consumes: `app.code_send_wait(uuid, text, text, integer)`, `codeDigest`, `unguessable`, `atLeast`, `sendQuietly`, `RetryableError`, `withPublicWrite`, `withWorker` (`apps/api/src/worker/db.ts`).
- Produces (SQL):
  - `app.phone_challenges` changes:
    - `account_id` drops NOT NULL;
    - new columns `install_id uuid`, `client text`, `client_key text`, `ip_digest bytea`, `consumed_at timestamptz`;
    - purpose `'sign_in'`.
  - `app.phone_failed_check_wait(p_phone text, p_max integer, p_quick boolean) RETURNS integer` replaces the 2-argument version.
  - `app.sign_in_code_eligible(p_phone text, p_client text) RETURNS boolean`
  - `app.sign_in_code_start(p_challenge_id uuid, p_phone text, p_client text, p_install uuid, p_client_key text, p_code_digest bytea, p_decoy_digest bytea, p_ip_digest bytea, p_ttl interval, p_resend interval, p_max_hour integer, p_max_failed integer) RETURNS TABLE (challenge_id uuid, expires_at timestamptz, resend_after timestamptz, wait_seconds integer, send boolean)`
  - `app.sign_in_code_attempt(p_challenge uuid, p_install uuid, p_max_failed integer) RETURNS TABLE (code_digest bytea, phone_e164 text, client text, wait_seconds integer)`
  - `app.public_limit_events (id uuid PK DEFAULT gen_random_uuid(), bucket text NOT NULL, key bytea NOT NULL, at timestamptz NOT NULL DEFAULT now())`
  - `app.public_limit_take(p_bucket text, p_key bytea, p_max integer, p_window interval) RETURNS integer`
  - `app.public_limit_spend(p_bucket text, p_key bytea, p_max integer, p_window interval) RETURNS integer`: the count in the window including the new event, or NULL at `p_max` (nothing inserted)
  - `app.public_limit_sweep(p_limit integer) RETURNS integer`, worker-only
- Produces (TS):
  - `client-ip.ts`:
    - `clientIpFrom(headers: Headers, socketAddress: string | undefined, onVercel: boolean): string`
    - `clientIp(c: Context<AppEnv>): string`
    - `normaliseIp(ip: string): string`
    - `keyDigest(key: Buffer, value: string): Buffer` (plain HMAC-SHA256, used for phone keys)
    - `ipDigest(key: Buffer, ip: string): Buffer`, which is `keyDigest(key, normaliseIp(ip))`
    - `ipKeyFrom(env: Env): Buffer`
  - `public-limits.ts`:
    - `type PublicLimitName` (the ten names in Global Constraints)
    - `type PublicLimit = { bucket: string; max: number; windowSeconds: number }`
    - `PUBLIC_LIMITS`
    - `limitsFor(deps: Pick<AppDeps, 'publicLimits'>): Record<PublicLimitName, PublicLimit>`
    - `takePublicLimit(tx: Tx, limit: PublicLimit, key: Buffer): Promise<void>`, which throws `RetryableError('RATE_LIMITED', wait)`
    - `spendPublicBudget(tx: Tx, limit: PublicLimit, key: Buffer): Promise<number | null>`, which never throws for the budget: the count after spending, or `null` when the budget is used up
  - `AppDeps.publicLimits?: Partial<Record<PublicLimitName, PublicLimit>>`
  - `signInRoutes(deps: AppDeps): Hono<AppEnv>`
  - `sweeps.ts`: `type SweepCounts = { limitEvents: number }` and `runSweeps(db: WorkerDb, limit = 500): Promise<SweepCounts>`
  - Contract:
    - `SignInCodeBody = z.strictObject({ phone_e164: z.string().regex(PHONE_E164), install_id: ID, locale: z.enum(['he','en']), client: z.enum(['android','windows']) })`
    - `SignInCodeIssued = z.object({ challenge_id: z.string(), expires_at: z.string(), resend_after: z.string() })`

- [ ] **Step 1: Write the failing DB tests.** In `sign-in-challenges.test.ts`, use `REAL = Buffer.alloc(32, 1)`, `DECOY = Buffer.alloc(32, 2)` and `IP = Buffer.alloc(32, 3)`, plus a helper `start(tx, {phone, client = 'android', install = randomUUID(), key = randomUUID()})` that calls `app.sign_in_code_start` with `'5 minutes'`, `'60 seconds'`, `5` and `10`.

```ts
it('a registered member phone stores the real digest and is sent; an unlisted phone stores the decoy and is not', async () => {
  const b = await seedBranch(); const phone = randomPhone();
  const { memberId } = await seedMember(b, { phone }); await registerPhone(b, memberId, phone);
  const [hit] = await asApiRaw((tx) => start(tx, { phone }));
  const [miss] = await asApiRaw((tx) => start(tx, { phone: randomPhone() }));
  expect(Object.keys(hit!).sort()).toEqual(['challenge_id', 'expires_at', 'resend_after', 'send', 'wait_seconds']);
  expect([hit!.send, miss!.send, hit!.wait_seconds, miss!.wait_seconds]).toEqual([true, false, 0, 0]);
  const [h] = await owner`select code_digest, account_id, session_id, purpose from app.phone_challenges where id = ${hit!.challenge_id}`;
  expect(Buffer.from(h!.code_digest).equals(REAL)).toBe(true);
  expect([h!.account_id, h!.session_id, h!.purpose]).toEqual([null, null, 'sign_in']);
});
it('windows: a member-only phone is not sent a code; an invited staff phone is', /* send false, then true (seedStaff(b.orgId, phone), then owner`update app.staff_members set state = 'invited' where id = ${id}`) */);
it('the same install and client key return the same challenge and send nothing', /* second start: same challenge_id, send false; one row */);
it('the same key with another phone is refused', /* same install and key, randomPhone() → expectRule(…, 'IDEMPOTENCY_CONFLICT'); one row */);
it('the sixth request in an hour for one phone waits and inserts nothing', /* 5 starts from 5 installs, 6th: challenge_id null, wait_seconds > 0; count = 5 */);
it('a second request from the same install within 60 s waits', /* wait_seconds between 1 and 60 */);
it('ten failed sign_in checks pause sign_in for the phone, but do not pause desktop_quick', async () => {
  // two starts, then owner sets attempts = 5 on both (owner bypasses the guard)
  expect((await owner`select app.phone_failed_check_wait(${phone}, 10, false) as w`)[0]!.w).toBeGreaterThanOrEqual(3600);
  expect((await owner`select app.phone_failed_check_wait(${phone}, 10, true) as w`)[0]!.w).toBe(0);
});
it('sign_in requests do not use up the desktop_quick hourly cap', /* seedStaffActor(b,'trainer',{phone}); 5 sign_in starts; code_send_wait(account,'desktop_quick',phone,5) = 0 */);
it('sign_in_code_attempt counts one try and returns the digest; another install is CHALLENGE_INVALID; expired is CHALLENGE_EXPIRED; a sixth try is CHALLENGE_INVALID');
it('a sign_in row with an account is refused by the shape CHECK', /* owner insert with account_id → expectSqlState(…, '23514') */);
it('app_api sees no sign_in challenge rows', /* asApiRaw count where purpose = 'sign_in' → 0 */);
```

`public-limits.test.ts`:

```ts
it('takes up to the maximum, then answers the wait; another key or bucket is separate', async () => {
  const bucket = `t:${randomUUID()}`; const k = randomBytes(32);
  const take = (b: string, key: Buffer) => asApiRaw((tx) => tx`select app.public_limit_take(${b}, ${key}, 2, '1 hour') as w`);
  expect([(await take(bucket, k))[0]!.w, (await take(bucket, k))[0]!.w]).toEqual([0, 0]);
  const w = (await take(bucket, k))[0]!.w; expect(w).toBeGreaterThan(0); expect(w).toBeLessThanOrEqual(3600);
  expect((await take(bucket, randomBytes(32)))[0]!.w).toBe(0);
  expect((await take(`${bucket}:b`, k))[0]!.w).toBe(0);
});
it('the wait is the time until the oldest counted event ages out', /* first event moved to now()-50 min → wait between 590 and 600 */);
it('public_limit_spend counts up to the maximum, then answers null and inserts nothing', /* max 2: 1, 2, null; count of the bucket's rows = 2 */);
it('public_limit_events is not readable by app_api', /* expectSqlState(asApiRaw(select), '42501') */);
it('public_limit_sweep deletes day-old events and is worker-only', /* withWorker → ≥ 1; asApiRaw → expectRule(…, 'FORBIDDEN') */);
```

`rls.test.ts`: add `'public_limit_events'` to `FUNCTION_ONLY`. `desktop-devices.test.ts:480`: the new signature, as in Files.

- [ ] **Step 2: Run** `npx -y pnpm@12.4.1 exec vitest run --project db tests/integration/db/sign-in-challenges.test.ts tests/integration/db/public-limits.test.ts`. Expected: FAIL, `function app.sign_in_code_start(...) does not exist`.

- [ ] **Step 3: Write `20261107000100_sign_in_challenges.sql`.**
  - Constraints on `phone_challenges`:
    - Replace `phone_challenges_session_purpose` with `CHECK ((purpose IN ('desktop_quick','sign_in')) = (session_id IS NULL))`.
    - Replace the purpose check with `IN ('phone_attach','desktop_sign_in','desktop_quick','sign_in')`.
    - Add `phone_challenges_account_purpose CHECK ((purpose = 'sign_in') = (account_id IS NULL))`.
    - Add `phone_challenges_sign_in_fields CHECK ((purpose = 'sign_in') = (install_id IS NOT NULL AND client IS NOT NULL AND client_key IS NOT NULL))`.
    - Add `client IS NULL OR client IN ('android','windows')`.
    - Add `consumed_at IS NULL OR state = 'verified'`.
  - Index: unique `phone_challenges_sign_in_replay_key (install_id, client_key) WHERE purpose = 'sign_in'`. The existing `phone_challenges_phone_created_idx (phone_e164, created_at)` (20261019001900, renamed in 20261024000100) serves the per-phone hour count.
  - `CREATE OR REPLACE app.phone_challenges_guard()`. Copy it from 20261028000100, then:
    - compare `account_id` with `IS DISTINCT FROM`;
    - also freeze `install_id`, `client`, `client_key` and `ip_digest`.
  - `code_send_wait`, `CREATE OR REPLACE` with the same signature:
    - when `p_account IS NULL`, skip the account lock and the account parts;
    - the per-phone hourly cap counts only rows where `(c.purpose = 'desktop_quick') = (p_purpose = 'desktop_quick')`.
  - `DROP FUNCTION app.phone_failed_check_wait(text, integer)`, then create the 3-argument version. It counts only rows where `(c.purpose = 'desktop_quick') = p_quick`; otherwise the body is unchanged. Re-grant it.
  - `CREATE OR REPLACE` its four callers, bodies copied from 20261028000100, changing only the call:
    - `code_phone_check_wait` passes `false`;
    - `code_check_wait` passes `v_purpose = 'desktop_quick'`, reading the challenge's purpose;
    - `desktop_quick_start` passes `true`;
    - `desktop_quick_attempt` passes `true`.
  - `sign_in_code_eligible`:
    - android: the two `EXISTS` of `app.phone_code_eligible` (20261101000610), without the session check;
    - windows: only the staff `EXISTS`.
  - `sign_in_code_start`, in this order:
    1. Replay: a row with the same `(install_id, client_key)` and the same `phone_e164` and `client` returns that row with `send = false` and `wait_seconds = 0`. The same key with another phone or client raises `IDEMPOTENCY_CONFLICT` (the code `runIdempotent` uses).
    2. `code_send_wait(NULL, 'sign_in', p_phone, p_max_hour)`.
    3. `phone_failed_check_wait(p_phone, p_max_failed, false)`.
    4. Resend: a `sign_in` row for the same phone and install younger than `p_resend` makes it wait.
    5. If `wait > 0`, return `(NULL, NULL, NULL, wait, false)`.
    6. Insert with `p_code_digest` when eligible, `p_decoy_digest` otherwise. Return `send = eligible`.
  - `sign_in_code_attempt` follows `app.desktop_quick_attempt`:
    - it looks the challenge up `FOR UPDATE` by id, `purpose = 'sign_in'` and `install_id = p_install`, else `CHALLENGE_INVALID`;
    - not open, or consumed, is `CHALLENGE_INVALID`; past `expires_at` is `CHALLENGE_EXPIRED`;
    - when `phone_failed_check_wait(phone, p_max_failed, false) > 0`, it returns `(NULL, phone, client, wait)` and counts nothing;
    - otherwise it runs the conditional `attempts = attempts + 1 WHERE attempts < max_attempts`, and no row updated means `CHALLENGE_INVALID`.
  - `public_limit_events`:
    - index `(bucket, key, at)`;
    - after `CREATE TABLE`, as `desktop_devices` does (20261028000100:34-38): `ALTER TABLE app.public_limit_events ENABLE ROW LEVEL SECURITY; ALTER TABLE app.public_limit_events FORCE ROW LEVEL SECURITY; REVOKE ALL ON app.public_limit_events FROM PUBLIC, app_api;`, with no policies.
  - `public_limit_take`:
    - lock `hashtextextended('limit:' || p_bucket || ':' || encode(p_key, 'hex'), 0)`;
    - count rows in `p_window`;
    - at `p_max`, return the wait by the `(n − m + 1)`th-oldest rule of `code_send_wait`;
    - otherwise insert and return 0.
  - `public_limit_spend` takes the same lock and count; at `p_max` it returns NULL, otherwise it inserts and returns the count plus 1.
  - `public_limit_sweep` deletes up to `p_limit` rows with `at < now() − interval '24 hours'`.

- [ ] **Step 4: Run** the Step 2 command, then `npx -y pnpm@12.4.1 exec vitest run --project db tests/integration/db/rls.test.ts tests/integration/db/phone-challenges.test.ts tests/integration/db/desktop-devices.test.ts`. Expected: PASS.

- [ ] **Step 5: Write the failing API and unit tests.**
  - `sign-in-codes.test.ts`:
    - It uses `const { app, fake } = testApp()` and `post(body, headers)`, which sends `content-type` and a fresh `idempotency-key` of `randomBytes(16).toString('hex')` (32 lowercase hex, the format both real clients send) unless overridden.
    - `body(phone, client = 'android')` returns `{ phone_e164: phone, install_id: randomUUID(), locale: 'he', client }`.

```ts
it('a registered and an unlisted number get the same 201 keys, and only the registered one is sent a code', async () => {
  const a = await post(body(registered)); const b = await post(body(randomPhone()));
  expect([a.status, b.status]).toEqual([201, 201]);
  expect(Object.keys((await a.json()).data).sort()).toEqual(['challenge_id', 'expires_at', 'resend_after']);
  expect(Object.keys((await b.json()).data).sort()).toEqual(['challenge_id', 'expires_at', 'resend_after']);
  expect(fake.sent.map((s) => s.phoneE164)).toEqual([registered]);
});
it('a malformed number is PHONE_INVALID before the floor', /* testApp({codeIssueFloorMs: 400}); status 400, code 'PHONE_INVALID', elapsed < 400 */);
it('every outcome after the number check takes at least the floor', /* floor 300: registered, unlisted and RATE_LIMITED (codeIpHour max 0) each ≥ 300 ms */);
it('a retry with the same install and Idempotency-Key returns the same challenge and sends once');
it('a request without an Idempotency-Key is IDEMPOTENCY_KEY_REQUIRED');
it('on Vercel the per-IP limit answers RATE_LIMITED with Retry-After; another IP is not limited', async () => {
  const t = testApp({ env: { ...testEnv, VERCEL_ENV: 'preview' }, publicLimits: { codeIpHour: { bucket: `ip:${randomUUID()}`, max: 2, windowSeconds: 3600 } } });
  // two 201s from x-real-ip 203.0.113.7, then:
  expect(third.status).toBe(429); expect((await third.json()).code).toBe('RATE_LIMITED');
  expect(Number(third.headers.get('retry-after'))).toBeGreaterThan(0);
  expect((await postFrom('203.0.113.8')).status).toBe(201);
});
it('the global cap counts unlisted numbers too, then refuses a registered one without sending', /* codeGlobalHour max 2 */);
it('past the daily send budget a registered number gets the same 201 and is sent nothing', /* sendGlobalDay max 1: two registered numbers → [201, 201]; fake.sent has only the first */);
it('windows: a member-only number gets the same 201 and is sent nothing');
```

  - `client-ip.test.ts`:

```ts
it('on Vercel x-real-ip wins, then the first x-forwarded-for entry', () => {
  expect(clientIpFrom(new Headers({ 'x-real-ip': '198.51.100.1', 'x-forwarded-for': '203.0.113.9, 10.0.0.1' }), '127.0.0.1', true)).toBe('198.51.100.1');
  expect(clientIpFrom(new Headers({ 'x-forwarded-for': '203.0.113.9, 10.0.0.1' }), '127.0.0.1', true)).toBe('203.0.113.9');
});
it('off Vercel the headers are ignored', () => {
  expect(clientIpFrom(new Headers({ 'x-real-ip': '198.51.100.1' }), '127.0.0.1', false)).toBe('127.0.0.1');
  expect(clientIpFrom(new Headers(), undefined, false)).toBe('local');
});
it('IPv6 addresses in one /64 share a key; IPv4-mapped equals IPv4', () => {
  const k = Buffer.alloc(32, 7);
  expect(ipDigest(k, '2001:db8:1:2:aaaa::1').equals(ipDigest(k, '2001:DB8:1:2:bbbb::2'))).toBe(true);
  expect(ipDigest(k, '2001:db8:1:2::1').equals(ipDigest(k, '2001:db8:1:3::1'))).toBe(false);
  expect(ipDigest(k, '::ffff:192.0.2.1').equals(ipDigest(k, '192.0.2.1'))).toBe(true);
});
it('ipKeyFrom uses IP_KEY when set and otherwise HMAC-SHA256(REQUEST_DIGEST_KEY, "ip-key")');
```

  - `route-guard.test.ts`:
    - Append `{ method: 'POST', path: '/api/v1/auth/sign-in/codes' }` to the list.
    - Rename the test to `the public allowlist is exactly the configuration, the branch page reads, the desktop device-token routes and the phone sign-in routes`.
  - `worker-sweeps.test.ts`: `runSweeps removes day-old limit events and reports them`. Insert a row with `at = now() - 25 hours` through `owner`, then expect `limitEvents ≥ 1`. Build the worker db as `worker-media.test.ts:14` does.
  - `worker-run.test.ts`: `the sweeps step runs last, and a throwing sweep is recorded as errors.sweeps`. `steps.runSweeps` throws `{code:'XX000'}`; expect `result.errors.sweeps` to be `'XX000'` and `result.receipts` not to be null.
  - `env.test.ts`: `IP_KEY is optional and, when set, at least 32 characters`. A 31-character value gives an issue on path `['IP_KEY']`. It is not required on Vercel, because the staging Vercel project may run `main` as `VERCEL_ENV=production` and must keep booting before the owner adds the key.
  - `contract.test.ts`: `SignInCodeBody accepts android and windows and refuses another client`.

- [ ] **Step 6: Run** `npx -y pnpm@12.4.1 exec vitest run --project api apps/api/test/sign-in-codes.test.ts apps/api/test/client-ip.test.ts apps/api/test/route-guard.test.ts apps/api/test/worker-sweeps.test.ts apps/api/test/worker-run.test.ts apps/api/test/env.test.ts`. Expected: FAIL (modules missing).

- [ ] **Step 7: Implement.**
  - `POST /codes` in `sign-in.ts`, in this order:
    1. Hand-check the phone; a bad one is `PHONE_INVALID`.
    2. A missing `Idempotency-Key` header, or one that fails the existing `KEY` rule (`/^[\x21-\x7e]{16,128}$/`, now exported from `apps/api/src/ops/idempotency.ts`), is `IDEMPOTENCY_KEY_REQUIRED`.
    3. `parseBody(SignInCodeBody)`.
    4. Start `atLeast(started, deps.codeIssueFloorMs ?? ISSUE_RESPONSE_FLOOR_MS, …)`.
    5. In one `withPublicWrite`, take `codeIpHour`, `codeIpDay` and `codeGlobalHour`. A global refusal logs `{"event":"sign_in_global_cap"}`.
    6. Call `sign_in_code_start` with a fresh `randomUUID()` id, with `codeDigest(deps.codeKey, id, deps.newCode())` as the code digest, `codeDigest(deps.codeKey, id, unguessable())` as the decoy, and `make_interval(secs => …)` for `CHALLENGE_TTL_MS` and `RESEND_AFTER_MS`.
    7. If `send`, in the same transaction, `used = spendPublicBudget(tx, sendGlobalDay, Buffer.alloc(1))`. A `null` turns `send` off, and the answer stays the same 201. When `used` is `Math.ceil(max / 2)` or `max`, log `console.warn(JSON.stringify({ level: 'warn', event: 'sign_in_send_budget', used, max }))`.
    8. If `send` is still true after the commit, run `sendQuietly(deps.codeSender.send(phone, code, body.locale), sendBudget())` with the budget rule of `routes/phone.ts:43-47`.
    9. Answer 201 with `SignInCodeIssued`.
  - `testApp` passes `publicLimits` with every bucket suffixed `:${randomUUID()}` (one suffix per `testApp` call), merged under the caller's overrides.
  - `env.ts` gets `IP_KEY: z.string().min(32).optional()`. Without it, `ipKeyFrom` derives the key from `REQUEST_DIGEST_KEY`.

- [ ] **Step 8: Run** the Step 6 command, then `npx supabase db reset >/dev/null 2>&1 && bash scripts/gate.sh`. Expected: PASS, exit 0.

- [ ] **Step 9: Commit**

```bash
git add supabase/migrations/20261107000100_sign_in_challenges.sql apps/api/src/http/client-ip.ts apps/api/src/verification/public-limits.ts apps/api/src/routes/sign-in.ts apps/api/src/worker/sweeps.ts apps/api/src/worker/main.ts apps/api/src/app.ts apps/api/src/env.ts apps/api/src/ops/idempotency.ts apps/api/test/support/harness.ts packages/api-contract/src/requests.ts packages/api-contract/src/responses.ts tests/integration/db/sign-in-challenges.test.ts tests/integration/db/public-limits.test.ts tests/integration/db/rls.test.ts tests/integration/db/desktop-devices.test.ts apps/api/test/sign-in-codes.test.ts apps/api/test/client-ip.test.ts apps/api/test/route-guard.test.ts apps/api/test/worker-sweeps.test.ts apps/api/test/worker-run.test.ts apps/api/test/env.test.ts packages/api-contract/test/contract.test.ts
git commit -m "feat(auth): phone sign-in code requests with per-IP, global and purpose-scoped phone limits"
```

---

### Task 2: Verify, find-or-create minter, account binding and orphan sweep

**Files:**
- Create: `supabase/migrations/20261107000200_sign_in_accounts.sql`
- Create: `apps/api/src/auth/sign-in-flow.ts`
- Create: `apps/api/test/support/fake-minter.ts`, holding the `FakeMinter` moved out of `apps/api/test/desktop-auth.test.ts:20-47`
- Modify: `apps/api/src/auth/session-minter.ts`, `apps/api/src/routes/sign-in.ts`, `apps/api/src/app.ts` (`PUBLIC_ROUTES`), `apps/api/src/worker/sweeps.ts`, `apps/api/test/desktop-auth.test.ts` (import `FakeMinter`), `tests/integration/db/support/fixtures.ts` (`seedAuthUser`)
- Modify: `packages/booking-domain/src/errors.ts` (`ACCOUNT_DISABLED: 403`, `DESK_SIGN_IN_REQUIRED: 403`), `packages/booking-domain/test/errors.test.ts` (108), `packages/strings/src/errors.ts`, `apps/android/app/src/main/kotlin/dev/omni/pilot/strings/Generated.kt`
- Modify: `packages/api-contract/src/requests.ts` and `responses.ts`
- Test: `tests/integration/db/sign-in-accounts.test.ts`, `apps/api/test/sign-in-verify.test.ts`, `apps/api/test/sign-in-real.test.ts`, `apps/api/test/worker-sweeps.test.ts`, `apps/api/test/route-guard.test.ts`

**Interfaces:**
- Consumes: T1's `sign_in_code_attempt`, `takePublicLimit`, `limitsFor` and `clientIp`; `app.link_staff_by_phone(uuid, text)`; `app.auth_session_is_live(uuid, uuid)`; `app.auth_session_created_at`.
- Produces (SQL):
  - `session_access.proof text CHECK (proof IS NULL OR proof IN ('code','desk','pin','desktop_code'))`
  - unique index `app_accounts_verified_phone_live_key ON app.app_accounts (verified_phone_e164) WHERE access_state <> 'disabled' AND verified_phone_e164 IS NOT NULL`, preceded by a `DO` block that runs `RAISE EXCEPTION 'migration aborted: duplicate verified phones (%)', n` if any duplicate exists. That is a migration-abort message, not an API error code, so it gets no `errors.ts` entry.
  - `app.account_last_used(p_account uuid) RETURNS timestamptz`: `GREATEST(max(session_access.signed_in_at), app_accounts.created_at)`
  - `app.sign_in_lookup(p_phone text) RETURNS TABLE (account_id uuid, access_state text, dormant boolean)`: zero or one row; preference enabled, then recovery_locked, then disabled; `dormant = account_last_used < now() - interval '12 months'`
  - `app.sign_in_bind(p_phone text, p_new_account uuid) RETURNS uuid`
  - `app.session_register_for(p_account uuid, p_session uuid, p_proof text) RETURNS void`; `signed_in_at = app.auth_session_created_at(p_session, p_account)`, and a NULL result (a dead session) raises `SESSION_REVOKED`
  - `app.sign_in_complete(p_challenge uuid, p_account uuid, p_session uuid) RETURNS void`
  - `app.sign_in_consume(p_challenge uuid) RETURNS void`
  - `app.orphan_auth_users_sweep(p_limit integer) RETURNS integer`, worker-only
- Produces (TS):
  - `MintedSession` gets `session_id: string`, decoded with jose `decodeJwt` inside `mint`.
  - `SessionMinter` gets `createUser(accountId: string): Promise<void>` and `deleteUser(accountId: string): Promise<void>`. A failure is `DomainError('TEMPORARILY_UNAVAILABLE')`, logged as `account_create_failed` or `account_delete_failed` without the key.
  - `accountEmail(id: string): string`, which returns `` `${id}@accounts.invalid` ``.
  - `sign-in-flow.ts`:
    - `findOrCreateAccount(deps: AppDeps, phone: string, bind: (tx: Tx, newAccount: string | null) => Promise<string>): Promise<string>`
    - `mintAndRegister(deps: AppDeps, accountId: string, register: (tx: Tx, sessionId: string) => Promise<void>): Promise<MintedSession>`
    - `toSessionTokens(m: MintedSession, nowMs: number): SessionTokens`, with `expires_in = max(0, m.expires_at − floor(nowMs/1000))`
  - `FakeMinter` (test support):
    - adds `created: string[]` and `deleted: string[]`;
    - `createUser(id)` pushes to `created` and inserts `auth.users (id, email)` with `accountEmail(id)` through `owner`;
    - `deleteUser(id)` pushes to `deleted` and runs ``owner`delete from auth.users where id = ${id}::uuid` ``;
    - `mint` also returns `session_id`, the id `seedAuthSession` gave;
    - `createUserBarrier(n: number): void` makes each later `createUser` wait until `n` calls have arrived, and reject after 5 s if they do not, so a missed second call fails the test instead of hanging it.
  - `seedAuthUser(): Promise<string>`, the `auth.users` insert of `seedAccount` with `accountEmail(id)` and no app account.
  - Contract:
    - `SignInVerifyBody = z.strictObject({ code: z.string().regex(/^\d{6}$/), install_id: ID })`
    - `SignInCompleted = z.object({ session: SessionTokens, account_id: z.string(), device: z.object({ device_token: z.string(), expires_at: z.string() }).optional() })`

- [ ] **Step 1: Write the failing DB tests** in `sign-in-accounts.test.ts`.

```ts
it('sign_in_bind creates the account at proof revision 1 and links the phone\'s staff rows in every organization', async () => {
  const phone = randomPhone(); const s1 = await seedStaff(await seedOrg(), phone); const s2 = await seedStaff(await seedOrg(), phone);
  await owner`update app.staff_members set state = 'invited' where id in (${s1}, ${s2})`; // link_staff_rows links only invited rows
  const id = await seedAuthUser();
  const [r] = await asApiRaw((tx) => tx`select app.sign_in_bind(${phone}, ${id}::uuid) as a`);
  expect(r!.a).toBe(id);
  const [acc] = await owner`select verified_phone_e164, phone_proof_revision::int as rev from app.app_accounts where id = ${id}`;
  expect([acc!.verified_phone_e164, acc!.rev]).toEqual([phone, 1]);
  expect((await owner`select count(*)::int as n from app.staff_members where id in (${s1}, ${s2}) and account_id = ${id} and state = 'active'`)[0]!.n).toBe(2);
});
it('sign_in_lookup returns enabled, recovery_locked and disabled accounts by phone, and nothing for an unknown phone');
it('an account last used 13 months ago is dormant; one used 11 months ago is not', /* created_at and session_access.signed_in_at moved back */);
it('sign_in_bind refuses a disabled account (ACCOUNT_DISABLED), a recovery-locked one (RECOVERY_IN_PROGRESS) and a dormant one (DESK_SIGN_IN_REQUIRED), and creates no account', /* p_new_account given; count accounts unchanged */);
it('sign_in_bind for an existing enabled account returns it and ignores the new id');
it('sign_in_bind with no account and no new id is NOT_FOUND');
it('two concurrent binds for one new phone end in one account', async () => {
  const phone = randomPhone(); const [u1, u2] = [await seedAuthUser(), await seedAuthUser()];
  // Park both binds on the phone lock. The helpers are file-local, so copy the pattern: a dedicated connection
  // (session() of concurrency.test.ts:74-82) takes pg_advisory_xact_lock(hashtextextended('phone:' || phone, 0)).
  const binds = [u1, u2].map((u) => asApiRaw((tx) => tx`select app.sign_in_bind(${phone}, ${u}::uuid) as a`));
  // Wait until two backends whose query is like '%sign_in_bind%' wait on an advisory lock (the pg_stat_activity
  // query of waitParked, desk-verification.test.ts:763-775, with count(*) = 2), then commit the holder.
  const [a, b] = await Promise.all(binds);
  expect(a![0]!.a).toBe(b![0]!.a);
  expect((await owner`select count(*)::int as n from app.app_accounts where verified_phone_e164 = ${phone}`)[0]!.n).toBe(1);
});
it('a second enabled account cannot take the same verified phone', /* owner update → expectSqlState(…, '23505', 'app_accounts_verified_phone_live_key') */);
it('session_register_for registers a live session for 90 days with its proof and assured_at; a dead session is SESSION_REVOKED');
it('sign_in_complete consumes the challenge once; the second call is CHALLENGE_INVALID');
it('orphan_auth_users_sweep deletes an hour-old @accounts.invalid user with no account, keeps a younger one and one with an account, and is worker-only');
```

- [ ] **Step 2: Run** `npx -y pnpm@12.4.1 exec vitest run --project db tests/integration/db/sign-in-accounts.test.ts`. Expected: FAIL, `function app.sign_in_bind(...) does not exist`.

- [ ] **Step 3: Write `20261107000200_sign_in_accounts.sql`.**
  - `sign_in_bind`, in this order:
    1. Take the phone lock.
    2. Re-run the lookup rules by reading `app.sign_in_lookup(p_phone)` under the lock (so T6 and T7, which replace `sign_in_lookup`, change both): disabled is `ACCOUNT_DISABLED`, recovery_locked is `RECOVERY_IN_PROGRESS`, dormant is `DESK_SIGN_IN_REQUIRED`.
    3. If an enabled account exists, use it.
    4. If none exists and `p_new_account IS NULL`, raise `NOT_FOUND`.
    5. If none exists, insert `app_accounts (id, verified_phone_e164, phone_verified_at, phone_proof_revision)` as `(p_new_account, p_phone, now(), 1)`.
    6. Run `app.link_staff_by_phone(v_account, p_phone)` and return `v_account`.
    - Members are bound later by the existing `POST /me/admission-checks` (`admit_account`), as today.
  - `session_register_for`:
    - Raise `SESSION_REVOKED` unless `auth_session_is_live(p_session, p_account)`, the account is enabled, and the session was created at or after `security_epoch_changed_at`.
    - Insert `session_access` with the account's epoch and proof revision, `expires_at = now() + interval '90 days'`, `proof = p_proof`, and `assured_at = now()` when `p_proof IN ('code','desk','desktop_code')`.
    - `ON CONFLICT (id) DO NOTHING`.
  - `sign_in_complete`:
    - Lock the challenge `FOR UPDATE`. It must be `sign_in`, open, not expired, `attempts >= 1` and `consumed_at IS NULL`, else `CHALLENGE_INVALID`.
    - Set `state = 'verified'` and `consumed_at = now()`, then `session_register_for(p_account, p_session, 'code')`.
  - `sign_in_consume` does the same update with no session.
  - `orphan_auth_users_sweep`: `DELETE FROM auth.users u WHERE u.email LIKE '%@accounts.invalid' AND u.created_at < now() - interval '1 hour' AND NOT EXISTS (app_accounts a WHERE a.id = u.id)`, limited to `p_limit` rows by id.

- [ ] **Step 4: Run** the Step 2 command, then `npx -y pnpm@12.4.1 test:db` and `npx -y pnpm@12.4.1 test:api`. Expected: PASS. A grep cannot find every fixture that gives two enabled accounts one verified phone, because helpers such as `seedVerifiedActor(phone)` do it (used with a phone in `tests/integration/db/admission.test.ts`, `staff-account-link.test.ts`, `desk-verification.test.ts`, `apps/api/test/staff-admin.test.ts`, `admission.test.ts` and `contract-responses.test.ts`). Fix each 23505 on `app_accounts_verified_phone_live_key` in that fixture:
  - where the test is about a disabled holder, disable the older account before the second one takes the phone;
  - where it asserts `PHONE_ALREADY_BOUND` between two enabled holders, give one holder the phone through a live `member_auth_bindings` row instead (that check covers both);
  - otherwise give the second account `randomPhone()`.
  Add every file you change to the Step 10 `git add`.

- [ ] **Step 5: Write the failing API tests.** `sign-in-verify.test.ts` uses `minter = new FakeMinter()` and `testApp({ sessionMinter: minter })`, with helpers `codeFor(phone, client?)` (returns `{ id, install }`) and `verify(id, code, install)`.

```ts
it('a registered member number signs in: 200 with session tokens and a new account holding the phone', async () => {
  const { id, install } = await codeFor(memberPhone);
  const res = await verify(id, '123456', install); expect(res.status).toBe(200);
  const { data } = await res.json();
  expect(Object.keys(data).sort()).toEqual(['account_id', 'session']);
  expect(Object.keys(data.session).sort()).toEqual(['access_token', 'expires_in', 'refresh_token']);
  expect(minter.created).toEqual([data.account_id]);
  const me = await app.request('/api/v1/me', { headers: { authorization: `Bearer ${data.session.access_token}` } });
  expect(me.status).toBe(200); expect((await me.json()).data.phone_verification_required).toBe(false);
});
it('signing in again finds the same account and creates no auth user');
it('a wrong code is CHALLENGE_INVALID and mints nothing; any code for an unlisted number is CHALLENGE_INVALID');
it('another install cannot verify the challenge (CHALLENGE_INVALID)');
it('a disabled account is ACCOUNT_DISABLED after a correct code, and no auth user is created');
it('a recovery-locked account is RECOVERY_IN_PROGRESS');
it('an account unused for 12 months is DESK_SIGN_IN_REQUIRED; nothing is minted and the same code then fails', /* second verify → CHALLENGE_INVALID */);
it('a mint failure leaves the challenge open: the retry with the same code signs in', async () => {
  minter.failWith = new DomainError('TEMPORARILY_UNAVAILABLE');
  expect((await verify(id, '123456', install)).status).toBe(503);
  minter.failWith = undefined;
  expect((await verify(id, '123456', install)).status).toBe(200);
});
it('a failure after the mint revokes the minted session', /* afterMint deletes the auth.sessions row → error answer; minter.revoked has the token */);
it("two verifies racing for one new number end in one account and delete the loser's auth user", async () => {
  const [a, b] = [await codeFor(phone), await codeFor(phone)];
  minter.createUserBarrier(2); // both verifies miss the lookup before either binds
  const [ra, rb] = await Promise.all([verify(a.id, '123456', a.install), verify(b.id, '123456', b.install)]);
  const [da, db] = [(await ra.json()).data, (await rb.json()).data];
  expect(da.account_id).toBe(db.account_id);
  expect(minter.created.length).toBe(2); expect(minter.deleted.length).toBe(1);
  expect((await owner`select count(*)::int as n from auth.users where id = any(${minter.created}::uuid[])`)[0]!.n).toBe(1);
});
it('without a session minter the verify is TEMPORARILY_UNAVAILABLE');
it('on Vercel the per-IP check limit answers RATE_LIMITED');
```

  - `sign-in-real.test.ts` is `describe.skipIf(SECRET_KEY === undefined)`, with one test, `a phone sign-in against local Auth creates <id>@accounts.invalid, mints a session the API resolves, and a second sign-in reuses the account`.
    - Use `supabaseSessionMinter({ url: SUPABASE_URL, secretKey })` with a `verifyJwt` that returns `decodeJwt` claims, as `desktop-auth.test.ts:558-566` builds them.
    - Cleanup deletes `session_access`, then `app_accounts`, then `admin.deleteUser`.
  - `worker-sweeps.test.ts`: `runSweeps deletes hour-old orphan auth users` (expect `orphanUsers ≥ 1`).
  - `route-guard.test.ts`: append `{ method: 'POST', path: '/api/v1/auth/sign-in/codes/:id/verify' }`.

- [ ] **Step 6: Run** `npx -y pnpm@12.4.1 exec vitest run --project api apps/api/test/sign-in-verify.test.ts apps/api/test/route-guard.test.ts apps/api/test/worker-sweeps.test.ts apps/api/test/desktop-auth.test.ts`. Expected: FAIL (route missing).

- [ ] **Step 7: Implement.**
  - `findOrCreateAccount` (algorithm):
    1. `sign_in_lookup(phone)` in `withPublic`.
    2. If there is no row, `newId = randomUUID()` and `await minter.createUser(newId)`.
    3. `account = withPublicWrite(tx => bind(tx, newId))`. On an error, `deleteUser(newId)` quietly and rethrow.
    4. If `newId` is set and `account !== newId`, `deleteUser(newId)` quietly. A failure is logged as `sign_in_orphan_delete_failed`, and the worker sweep removes the user.
    5. If `bind` raises `NOT_FOUND` with `newId` null (the account vanished), retry once from step 2.
  - `mintAndRegister`: mint, then `withPublicWrite(tx => register(tx, minted.session_id))`. On an error, `minter.revoke(minted.access_token)` quietly and rethrow.
  - `POST /codes/:id/verify`, in this order:
    1. A non-UUID `:id` is `CHALLENGE_INVALID`.
    2. Check `parseBody` and `deps.sessionMinter`.
    3. Take `checkIpHour`.
    4. tx1: `sign_in_code_attempt`, then `codeMatches(deps.codeKey, id, code, digest)`. A mismatch is `CHALLENGE_INVALID`.
    5. Run the lookup refusals: `ACCOUNT_DISABLED`, `RECOVERY_IN_PROGRESS`, and dormant gives `DESK_SIGN_IN_REQUIRED`. Each is preceded by `sign_in_consume(id)`.
    6. `findOrCreateAccount(… sign_in_bind …)`.
    7. `mintAndRegister(… sign_in_complete(id, account, session) …)`.
    8. Answer 200 with `SignInCompleted`.
  - Move `FakeMinter` and add the members listed in Interfaces. `supabaseSessionMinter` implements `createUser` and `deleteUser` with the admin client it already builds.

- [ ] **Step 8: Add the errors.**
  - Add the two codes to `errors.ts` and set the test count to `toHaveLength(108)`.
  - Add the strings-table rows for `ACCOUNT_DISABLED` and `DESK_SIGN_IN_REQUIRED` to both halves of `packages/strings/src/errors.ts`, using the Edit tool.
  - Run `npx -y pnpm@12.4.1 strings:kotlin`.

- [ ] **Step 9: Run** the Step 6 command, then `npx supabase db reset >/dev/null 2>&1 && bash scripts/gate.sh`. Expected: PASS, exit 0. With the keys exported, `sign-in-real.test.ts` PASSES and is not skipped.

- [ ] **Step 10: Commit**

```bash
git add supabase/migrations/20261107000200_sign_in_accounts.sql apps/api/src/auth/sign-in-flow.ts apps/api/src/auth/session-minter.ts apps/api/src/routes/sign-in.ts apps/api/src/app.ts apps/api/src/worker/sweeps.ts apps/api/test/support/fake-minter.ts apps/api/test/desktop-auth.test.ts apps/api/test/sign-in-verify.test.ts apps/api/test/sign-in-real.test.ts apps/api/test/worker-sweeps.test.ts apps/api/test/route-guard.test.ts tests/integration/db/sign-in-accounts.test.ts tests/integration/db/support/fixtures.ts packages/booking-domain/src/errors.ts packages/booking-domain/test/errors.test.ts packages/strings/src/errors.ts apps/android/app/src/main/kotlin/dev/omni/pilot/strings/Generated.kt packages/api-contract/src/requests.ts packages/api-contract/src/responses.ts
git commit -m "feat(auth): phone code sign-in mints a session for a found or new account"
```

---

### Task 3: Sliding 90-day sessions, expiry sweep and manager revoke (M2)

**Files:**
- Create: `supabase/migrations/20261107000300_sliding_sessions.sql`
- Modify: `apps/api/src/auth/session.ts`, which calls `app.session_touch` after the fence at `:50-58`
- Modify: `apps/api/src/routes/staff-admin.ts`, `apps/api/src/routes/members.ts`, `apps/api/src/worker/sweeps.ts`
- Modify: `packages/booking-domain/src/roles.ts` (`GRANTS`): `'members.sessions_revoke': FAMILY_NO_FITNESS` and `'staff.sessions_revoke': FAMILY_NO_FITNESS` (D384; the fitness manager is left out, as for `members.admission`)
- Modify: `packages/booking-domain/test/roles.test.ts`: MATRIX rows `['members.sessions_revoke', MGR_NO_FITNESS]` and `['staff.sessions_revoke', MGR_NO_FITNESS]`
- Modify: `tests/integration/db/review-pass.test.ts:415`: the window becomes `s.expires_at > now() + interval '89 days'` and `s.expires_at < now() + interval '91 days'`
- Modify: `packages/api-contract/src/requests.ts` and `responses.ts`
- Modify: `tests/integration/db/roles-permissions.test.ts`: `ALLOWED` gets `'function:account_outranks': 'D297 ceiling across organizations (the conditions of staff_outranks_actor)'`, because the copied branch-manager condition names `'manager'` (20261101000220:21) and "the inventory is exactly ALLOWED" lists every function with a role literal
- Test: `tests/integration/db/sliding-sessions.test.ts`, `tests/integration/db/review-pass.test.ts`, `tests/integration/db/roles-permissions.test.ts` (it also compares `app.role_permissions` with `ROLE_PERMISSIONS`, so the SQL rows leave out `fitness_manager`), `packages/booking-domain/test/roles.test.ts`, `apps/api/test/sessions.test.ts`, `apps/api/test/worker-sweeps.test.ts`

**Interfaces:**
- Consumes: T2's `session_register_for` and `account_last_used`; `app.actor_can(text)`, `app.staff_outranks_actor(uuid)`, `app.staff_in_actor_branch(uuid)`, `app.role_rank(text)`; `runIdempotent`.
- Produces (SQL):
  - `session_access.last_seen_at timestamptz NOT NULL DEFAULT now()`
  - `register_session` changes to 90 days.
  - `account_last_used` also counts `max(last_seen_at)`.
  - The `desktop_devices_reason_check` set adds `'revoked'`.
  - `app.session_touch(p_session uuid) RETURNS boolean`: true when the session slid.
  - `app.account_outranks(p_account uuid, p_phone text, p_org uuid, p_role text, p_actor_staff uuid) RETURNS boolean`
  - `app.account_revoke_sessions(p_account uuid, p_reason text) RETURNS TABLE (revoked_sessions integer, revoked_devices integer)`, **SECURITY INVOKER**
  - `app.staff_sessions_revoke(p_staff uuid, p_reason text) RETURNS jsonb`
  - `app.member_sessions_revoke(p_member uuid, p_reason text) RETURNS jsonb`
  - `app.sessions_expire_sweep(p_limit integer) RETURNS integer`, worker-only
  - `role_permissions` rows for the two new permissions.
- Produces (TS):
  - `RevokeSessionsBody = z.strictObject({ reason: z.string().trim().min(1).max(200) })` and `SessionsRevoked = z.object({ revoked_sessions: z.number().int(), revoked_devices: z.number().int() })`
  - routes `POST /branches/:branch_id/staff/:staff_id/sessions/revoke` (kind `staff.sessions_revoke`) and `POST /branches/:branch_id/members/:member_id/sessions/revoke` (kind `members.sessions_revoke`)
  - `SweepCounts.expiredSessions: number`

- [ ] **Step 1: Write the failing DB tests** in `sliding-sessions.test.ts`.

```ts
it('register_session gives a new session 90 days', /* expires_at between now()+89.9 d and now()+90.1 d */);
it('session_touch slides a session last seen two days ago to 90 days and leaves one seen today alone', async () => {
  // owner: last_seen_at = now() - 2 days, expires_at = now() + 10 days
  const [r] = await asApiRaw(async (tx) => { await tx`select set_config('app.account_id', ${a.accountId}, true)`; return tx`select app.session_touch(${a.sessionId}::uuid) as slid`; });
  expect(r!.slid).toBe(true);
  // second call the same day → false; expires_at > now() + 89 days
});
it("session_touch does nothing for another account's session or a revoked one");
it('a touched account is no longer dormant', /* sign_in_lookup(phone).dormant false after the touch */);
it('a manager revokes a trainer: epoch +1, sessions revoked, auth.sessions gone, devices revoked with reason revoked, push tokens revoked, one audit row', async () => {
  // seedStaffActor trainer + one desktop_devices row + one active device_push_tokens row (as push-token-transfer.test.ts seeds it)
  // ctxOf is the file-local helper of actor-rls.test.ts:33: (b, actor) => ({ orgId: b.orgId, branchId: b.branchId, actor })
  const [r] = await asApi(ctxOf(b, manager), (tx) => tx`select app.staff_sessions_revoke(${trainer.staffId}::uuid, 'lost phone') as r`);
  expect(r!.r).toEqual({ revoked_sessions: 1, revoked_devices: 1 });
  // asserts: security_epoch +1; session_access.state 'revoked'; auth.sessions count 0; desktop_devices.revoked_reason 'revoked';
  // device_push_tokens.state 'revoked'; audit_log action 'account.sessions_revoked', subject_kind 'staff', reason 'lost phone'
});
it('a receptionist is STAFF_GRANT_REQUIRED; a vice manager revoking the branch manager is ROLE_GRANT_FORBIDDEN');
it('a fitness manager is STAFF_GRANT_REQUIRED on member_sessions_revoke and on staff_sessions_revoke');
it('a member who also holds a grant above the actor, or a member binding in another organization, is ROLE_GRANT_FORBIDDEN');
it('account_revoke_sessions called directly by app_api fails with 42501');
it('sessions_expire_sweep deletes the auth sessions of expired session rows, revokes push tokens of accounts left with no live session, and is worker-only');
```

  In `roles.test.ts`, add the two MATRIX rows from Files; `it.each(MATRIX)` and `every permission has a matrix row` then cover them. In `review-pass.test.ts:415`, the 89-91 day window from Files.

- [ ] **Step 2: Run** `npx -y pnpm@12.4.1 exec vitest run --project db tests/integration/db/sliding-sessions.test.ts tests/integration/db/review-pass.test.ts`. Expected: FAIL, `column "last_seen_at" does not exist`, and the `review-pass` window fails at 30 days.

- [ ] **Step 3: Write `20261107000300_sliding_sessions.sql`.**
  - `session_touch`:
    - `UPDATE … SET expires_at = now() + interval '90 days', last_seen_at = now() WHERE id = p_session AND account_id = app.ctx_account() AND state = 'valid' AND expires_at > now() AND last_seen_at < now() - interval '1 day'`;
    - and only when `app.auth_session_is_live(p_session, app.ctx_account())`.
  - `account_outranks` is true when either of these holds:
    - any live `staff_role_grants` row of a staff member linked to `p_account`, or of a staff member with `phone_e164 = p_phone`, sits in another organization than `p_org`, or meets one of the three conditions of `app.staff_outranks_actor`, with `ctx_org`, `ctx_role` and `actor_staff_id()` replaced by `p_org`, `p_role` and `p_actor_staff`, and `actor_can('staff.grant_branch_manager')` replaced by a `role_permissions` lookup for `p_role`;
    - `p_account` has a live `member_auth_bindings` row in another organization.
  - `account_revoke_sessions`, statements in this order:
    1. `DELETE FROM auth.sessions WHERE user_id = p_account`. It runs first, so a direct app_api call fails with 42501 before anything else happens.
    2. Bump `security_epoch` by 1.
    3. Set `session_access.state = 'revoked'` where it is `'valid'`, and count the rows.
    4. Revoke live `desktop_devices` with reason `'revoked'`, and count the rows.
    5. Set `device_push_tokens.state = 'revoked'` and `revoked_at = now()` where they are `'active'`.
  - The two wrappers check `actor_session_ok`, then `actor_can`, else `STAFF_GRANT_REQUIRED`.
    - The staff wrapper needs the subject in `ctx_org` and `staff_in_actor_branch`. The member wrapper needs the subject in `ctx_branch`. Otherwise `NOT_FOUND`.
    - A subject that `staff_outranks_actor` (staff) or `account_outranks(account, NULL, ctx_org, ctx_role, actor_staff_id())` (both kinds) reports is `ROLE_GRANT_FORBIDDEN`.
    - The account is `staff_members.account_id`, or the member's live binding in the branch. With no account they return zeros.
    - They write the audit row (`action 'account.sessions_revoked'`, `after_redacted` = the counts) and return the counts as jsonb.
  - `sessions_expire_sweep`:
    - deletes `auth.sessions` rows whose `session_access` row has `expires_at <= now()` or `state = 'revoked'`, up to `p_limit`;
    - then revokes active push tokens of those accounts that have no `session_access` row left with `state = 'valid' AND expires_at > now()`.

- [ ] **Step 4: Run** the Step 2 command, plus `tests/integration/db/roles-permissions.test.ts` and `npx -y pnpm@12.4.1 exec vitest run --project domain packages/booking-domain/test/roles.test.ts`. Expected: PASS.

- [ ] **Step 5: Write the failing API tests** in `sessions.test.ts`.

```ts
it('an authenticated call slides a session last seen two days ago to 90 days', /* GET /api/v1/me, then expires_at > now() + 89 days */);
it("POST /branches/:b/staff/:id/sessions/revoke by a manager answers the counts, and the trainer's next call is SESSION_REVOKED", async () => {
  expect(res.status).toBe(200); expect((await res.json()).data).toEqual({ revoked_sessions: 1, revoked_devices: 0 });
  expect((await meAs(trainer)).status).toBe(401);
});
it('POST /branches/:b/members/:id/sessions/revoke by a receptionist is STAFF_GRANT_REQUIRED (403)');
it('replaying the same Idempotency-Key returns the first answer');
it('a body without a reason is INVALID_REQUEST');
```

  `worker-sweeps.test.ts`: `runSweeps ends expired sessions` (expect `expiredSessions ≥ 1`).

- [ ] **Step 6: Run** `npx -y pnpm@12.4.1 exec vitest run --project api apps/api/test/sessions.test.ts apps/api/test/auth.test.ts apps/api/test/worker-sweeps.test.ts`. Expected: FAIL (route missing).

- [ ] **Step 7: Implement** the touch call in `resolveSession`: `select app.session_touch(${sessionId}::uuid)` in the same `withAccount` transaction, after the fence check. Add the two routes with `requirePermission(actor.role, '<permission>', 'STAFF_GRANT_REQUIRED')`, then `runIdempotent(c, kind, body, (tx) => …wrapper…)`. Add the sweep call.

- [ ] **Step 8: Run** the Step 6 command, then `npx supabase db reset >/dev/null 2>&1 && bash scripts/gate.sh`. Expected: PASS, exit 0.

- [ ] **Step 9: Commit**

```bash
git add supabase/migrations/20261107000300_sliding_sessions.sql apps/api/src/auth/session.ts apps/api/src/routes/staff-admin.ts apps/api/src/routes/members.ts apps/api/src/worker/sweeps.ts packages/booking-domain/src/roles.ts packages/booking-domain/test/roles.test.ts packages/api-contract/src/requests.ts packages/api-contract/src/responses.ts tests/integration/db/sliding-sessions.test.ts tests/integration/db/review-pass.test.ts tests/integration/db/roles-permissions.test.ts apps/api/test/sessions.test.ts apps/api/test/worker-sweeps.test.ts
git commit -m "feat(auth): sliding 90-day sessions, expiry sweep and manager session revoke"
```

---

### Task 4: Desk sign-in (M3)

**Files:**
- Create: `supabase/migrations/20261107000400_desk_sign_in.sql`
- Create: `apps/api/src/routes/desk-sign-in.ts`
- Modify: `apps/api/src/routes/desk-verification.ts`. `POST :id/approve` sends `kind = 'sign_in'` requests to `app.desk_sign_in_approve`; the list adds `kind` and `client`.
- Modify: `apps/api/src/app.ts`: `PUBLIC_ROUTES`, and mount `app.route('/api/v1/auth/desk-sign-in', deskSignInRoutes(deps))`
- Modify: `packages/booking-domain/src/errors.ts` (`DESK_REFERENCE_MISMATCH: 422`), `packages/booking-domain/test/errors.test.ts` (109), `packages/strings/src/errors.ts`, `Generated.kt`
- Modify: `packages/api-contract/src/requests.ts`:
  - `DeskApproveBody` gets `reference: z.string().regex(/^[0-9A-Fa-f]{6}$/).optional()`;
  - `DeskSignInBody = z.strictObject({ branch_id: ID, phone_e164, install_id: ID, client: z.enum(['android','windows']) })`;
  - `PickupBody = z.strictObject({ pickup_token: z.string().regex(/^[A-Za-z0-9_-]{43}$/) })`.
- Modify: `packages/api-contract/src/responses.ts`:
  - `DeskSignInOpened = z.object({ reference, pickup_token, expires_at })`;
  - `DeskSignInStatus = z.object({ state: open(['open','approved','declined','withdrawn','expired','claimed']), session: SessionTokens.optional(), account_id: z.string().optional(), device: …optional() })`;
  - `DeskRequestItem` gets `kind: open(['attach','sign_in']).optional()` and `client: open(['android','windows']).nullable().optional()`.
  - These schemas are not in the OpenAPI manifest yet, so T4 regenerates nothing; T8 adds them.
- Test: `tests/integration/db/desk-sign-in.test.ts`, `tests/integration/db/desk-verification.test.ts` (must still pass), `apps/api/test/desk-sign-in.test.ts`, `apps/api/test/desk-verification.test.ts`, `apps/api/test/route-guard.test.ts`, `apps/api/test/sign-in-real.test.ts`

**Interfaces:**
- Consumes:
  - T1: `takePublicLimit`, `keyDigest`, `ipKeyFrom`
  - T2: `findOrCreateAccount`, `mintAndRegister`, `toSessionTokens`, `session_register_for`, `sign_in_lookup`
  - T3: `account_outranks`
  - `app.link_staff_rows(uuid, text, uuid)`, and the member-binding insert of `app.desk_request_approve` (20261101000610)
- Produces (SQL):
  - `desk_verification_requests` changes:
    - `account_id` drops NOT NULL;
    - new columns `kind text NOT NULL DEFAULT 'attach' CHECK (kind IN ('attach','sign_in'))`, `install_id uuid`, `client text CHECK (client IN ('android','windows'))`, `pickup_digest bytea UNIQUE CHECK (octet_length = 32)`, `subject_staff_id uuid` (FK `(organization_id, subject_staff_id)` → `staff_members`), `claimed_at timestamptz`, `claimed_account_id uuid REFERENCES app.app_accounts`;
    - a shape CHECK: `(kind = 'sign_in') = (account_id IS NULL AND install_id IS NOT NULL AND client IS NOT NULL AND pickup_digest IS NOT NULL)`;
    - state adds `'claimed'`, with `(state = 'claimed') = (claimed_at IS NOT NULL AND claimed_account_id IS NOT NULL)`;
    - the `decided`, `member`, `proof` and `approved` CHECKs are rewritten so that `'claimed'` keeps its approval fields, and `approved` also accepts `subject_staff_id IS NOT NULL`;
    - unique open sign-in indexes on `(phone_e164)` and `(install_id)` `WHERE kind = 'sign_in' AND state = 'open'`.
  - `app.desk_sign_in_open(p_branch uuid, p_phone text, p_install uuid, p_client text, p_pickup_digest bytea) RETURNS TABLE (reference text, expires_at timestamptz)`
  - `app.desk_sign_in_status(p_pickup_digest bytea) RETURNS TABLE (request_id uuid, state text, phone_e164 text, client text)`
  - `app.desk_sign_in_withdraw(p_pickup_digest bytea) RETURNS boolean`
  - `app.desk_sign_in_approve(p_request uuid, p_reference text, p_member uuid, p_staff uuid) RETURNS jsonb`
  - `app.desk_sign_in_bind(p_pickup_digest bytea, p_new_account uuid) RETURNS TABLE (request_id uuid, account_id uuid)`
  - `app.desk_sign_in_complete(p_pickup_digest bytea, p_account uuid, p_session uuid) RETURNS void`
  - `DROP` and re-create `app.desk_requests_open()` from its 20261101000610 body, with `kind text, client text` added and a `LEFT JOIN` on the account. Two copied predicates change, or they would drop sign-in rows:
    - the WHERE clause's `a.verified_phone_e164 IS NULL AND a.access_state = 'enabled'` becomes `(r.kind = 'sign_in' OR (a.verified_phone_e164 IS NULL AND a.access_state = 'enabled'))`;
    - the staff lateral's `(sm.account_id IS NULL OR sm.account_id = r.account_id)` becomes `(r.kind = 'sign_in' OR sm.account_id IS NULL OR sm.account_id = r.account_id)`, so an already-linked staff member is listed for their sign-in request (D383).
    - Grants copied from `20261024000200_desk_staff.sql:263-270`.
  - `CREATE OR REPLACE app.desk_request_approve(uuid, uuid, uuid)`, whose request lookup adds `kind = 'attach'`.
- Produces (TS): `deskSignInRoutes(deps: AppDeps): Hono<AppEnv>` with `POST /`, `POST /status` and `POST /withdraw`. The pickup token is `randomBytes(32).toString('base64url')`, and its digest is `sha256(token)`.

- [ ] **Step 1: Write the failing DB tests** in `desk-sign-in.test.ts`.

```ts
it('open answers a reference and expiry for any number and stores only the pickup digest', async () => {
  const [r] = await asApiRaw((tx) => tx`select * from app.desk_sign_in_open(${b.branchId}::uuid, ${randomPhone()}, ${randomUUID()}::uuid, 'android', ${digest})`);
  expect(r!.reference).toMatch(/^[0-9A-F]{6}$/);
  // the row has account_id null, kind 'sign_in', pickup_digest = digest; no column holds the token
});
it('a second open for the same phone, or from the same install, withdraws the first');
it('status goes open → approved → claimed; an unknown digest is expired; approved for more than 30 minutes is expired');
it('approve needs the typed reference: a wrong one is DESK_REFERENCE_MISMATCH, lower case is accepted');
it("approve refuses the approver's own phone (FORBIDDEN) and an unlisted phone (PHONE_NOT_REGISTERED)");
it('a Windows request needs a staff subject', /* p_member set, p_staff null → STAFF_GRANT_REQUIRED */);
it('approve refuses a person whose grant outranks the approver or sits in another organization (ROLE_GRANT_FORBIDDEN)');
it('the old desk_request_approve refuses a sign_in request (DESK_REQUEST_CLOSED); decline works for both kinds');
it('desk_requests_open lists sign_in requests with kind and client, and still lists attach requests');
it('a sign_in request for an already-linked staff member lists that staff member', /* staff row active with account_id set; the list item's staff_id is that row */);
it("bind for a new phone creates the account and links only the approving organization's staff rows", /* seedStaff in two orgs, then owner sets both to state 'invited' (no grants, so the ceiling passes); the approving org's row becomes active with account_id = the new account, the other stays invited with account_id null */);
it('desk sign-in for a member already bound to the account signs into the same account and adds no binding', /* live binding (org, branch, member) of the account; bind → that account; binding count unchanged */);
it('bind re-checks the ceiling: a manager grant added after approval makes it ROLE_GRANT_FORBIDDEN');
it('bind ignores dormancy; complete claims once (the second is DESK_REQUEST_CLOSED) and audits the approver', /* audit actor_staff_id = decided_by_staff_id */);
it('a number paused by ten failed sign_in checks can still use desk sign-in', /* sign_in attempts = 10 via owner; open → approve → bind → complete succeed */);
```

- [ ] **Step 2: Run** `npx -y pnpm@12.4.1 exec vitest run --project db tests/integration/db/desk-sign-in.test.ts`. Expected: FAIL, `function app.desk_sign_in_open(...) does not exist`.

- [ ] **Step 3: Write `20261107000400_desk_sign_in.sql`.**
  - `desk_sign_in_open`:
    - Under the phone lock, set older open `sign_in` requests for the same phone or install to `'withdrawn'`, then insert.
    - `reference` uses the expression `desk_requests_open` uses; `expires_at = created_at + interval '24 hours'`.
    - It does no eligibility check, so the answer is the same for every number.
  - `desk_sign_in_status`:
    - An unknown digest gives one row `(NULL, 'expired', NULL, NULL)`.
    - An open request older than 24 h, or an approved one with `decided_at <= now() - interval '30 minutes'`, reads `'expired'`.
  - `desk_sign_in_approve`, in this order:
    1. `actor_can('members.desk_verify')`, else `STAFF_GRANT_REQUIRED`.
    2. Read the phone, take the phone lock, then lock the request `FOR UPDATE`.
    3. The request must be in `ctx_branch`, `kind = 'sign_in'`, open and younger than 24 h, else `DESK_REQUEST_CLOSED`.
    4. `upper(p_reference)` must equal the reference, else `DESK_REFERENCE_MISMATCH`.
    5. The request phone equal to the actor's staff phone or verified phone is `FORBIDDEN`.
    6. `p_member` needs a registered `phone_registry` row with that phone in `ctx_branch`; `p_staff` needs an active or invited `staff_members` row with that phone in `ctx_org`. Otherwise `PHONE_NOT_REGISTERED`.
    7. A Windows request with `p_staff IS NULL` is `STAFF_GRANT_REQUIRED`.
    8. `account_outranks(acct_of_phone, phone, ctx_org, ctx_role, actor_staff_id())` is `ROLE_GRANT_FORBIDDEN`.
    9. Set `approved`, `member_id`, `subject_staff_id` and the `decided_*` columns. Return `{state, member_id, staff_id}`.
  - `desk_sign_in_bind`, in this order:
    1. Take the phone lock, then lock the request `FOR UPDATE`.
    2. It must be approved within 30 min, and its subject row must still be current, else `DESK_REQUEST_CLOSED`.
    3. `account_outranks(…, r.organization_id, r.decided_role, r.decided_by_staff_id)` is `ROLE_GRANT_FORBIDDEN`.
    4. Run the lookup without dormancy: disabled is `ACCOUNT_DISABLED`, recovery_locked is `RECOVERY_IN_PROGRESS`. With no account and no new id, raise `NOT_FOUND`; with a new id, insert it as `sign_in_bind` does.
    5. `link_staff_rows(v_account, phone, r.organization_id)` when `subject_staff_id` is set. When `member_id` is set: if the live binding `(organization, branch, member_id)` already belongs to `v_account`, do nothing; if it belongs to another enabled account, raise `IDENTITY_BINDING_CONFLICT`; otherwise insert it as `desk_request_approve` does (20261101000610:218-231).
  - `desk_sign_in_complete`:
    - Lock the request `FOR UPDATE`. It must still be approved within 30 min, else `DESK_REQUEST_CLOSED`.
    - Set `claimed`, `claimed_at` and `claimed_account_id`.
    - Call `session_register_for(p_account, p_session, 'desk')`.
    - Write the audit row `desk_sign_in_claimed`, with `actor_staff_id = decided_by_staff_id`, `actor_role = decided_role`, `subject_kind 'account'` and `subject_id = p_account`.
    - No notice to the account's other devices yet; the T8 note gives the reason (critique C1).

- [ ] **Step 4: Run** the Step 2 command and `tests/integration/db/desk-verification.test.ts`. Expected: PASS.

- [ ] **Step 5: Write the failing API tests** in `desk-sign-in.test.ts`, using `FakeMinter`. Every test except the poll-rate one runs `testApp({ sessionMinter: minter, publicLimits: { deskPollToken: { bucket: `poll:${randomUUID()}`, max: 10, windowSeconds: 3 } } })`, so the polls reach the claim.

```ts
it('the whole desk sign-in: open, the staff list shows it, approve with the reference, status gives the session once, then claimed', async () => {
  const opened = await post('/api/v1/auth/desk-sign-in', { branch_id: b.branchId, phone_e164: memberPhone, install_id: randomUUID(), client: 'android' });
  expect(opened.status).toBe(201);
  const o = (await opened.json()).data; expect(Object.keys(o).sort()).toEqual(['expires_at', 'pickup_token', 'reference']);
  // receptionist GET list → item.kind 'sign_in', item.client 'android'; POST approve {member_id, staff_id: null, reference: o.reference} → 200
  const s1 = (await (await post('/api/v1/auth/desk-sign-in/status', { pickup_token: o.pickup_token })).json()).data;
  expect(s1.state).toBe('approved'); expect(Object.keys(s1.session).sort()).toEqual(['access_token', 'expires_in', 'refresh_token']);
  const s2 = (await (await post('/api/v1/auth/desk-sign-in/status', { pickup_token: o.pickup_token })).json()).data;
  expect(s2).toEqual({ state: 'claimed' });
});
it('open answers the same 201 keys for a registered and an unlisted number, after the floor');
it('approve without the reference, or with a wrong one, is DESK_REFERENCE_MISMATCH for a sign_in request');
it('status polls faster than one per 3 seconds are RATE_LIMITED', /* default deskPollToken (1 per 3 s): second poll → 429 */);
it('withdraw closes the request; status then says withdrawn');
it('a dormant account signs in at the desk and is no longer dormant');
it('two concurrent status polls after approval give one session; the other poll answers claimed and its minted session is revoked');
```

  - `sign-in-real.test.ts`: add `a desk sign-in against local Auth mints a session the API resolves`.
  - `route-guard.test.ts`: append the three desk routes in the Global Constraints order.

- [ ] **Step 6: Run** `npx -y pnpm@12.4.1 exec vitest run --project api apps/api/test/desk-sign-in.test.ts apps/api/test/desk-verification.test.ts apps/api/test/route-guard.test.ts`. Expected: FAIL (route missing).

- [ ] **Step 7: Implement the three routes.**
  - `POST /`:
    1. Hand-check the phone.
    2. Start the floor.
    3. Take `deskIpHour`, then `deskPhoneHour`, keyed by `keyDigest(ipKeyFrom(env), phone)`.
    4. `desk_sign_in_open`, then answer 201.
  - `POST /status`:
    1. Take `deskPollToken`, keyed by the pickup digest.
    2. Run `desk_sign_in_status`. Anything but `approved` is answered as `{state}`.
    3. For `approved`, check `sessionMinter`, then:
       - `findOrCreateAccount(… desk_sign_in_bind …)`;
       - `mintAndRegister(… desk_sign_in_complete …)`;
       - answer `{state:'approved', session, account_id}`.
    4. A `DESK_REQUEST_CLOSED` from complete is answered as `{state:'claimed'}`, after the minted session is revoked.
  - `POST /withdraw` answers `{state:'withdrawn'}`.
  - Add the error and the string as in T2 Step 8 (count 109).

- [ ] **Step 8: Run** the Step 6 command, then `npx supabase db reset >/dev/null 2>&1 && bash scripts/gate.sh`. Expected: PASS, exit 0.

- [ ] **Step 9: Commit**

```bash
git add supabase/migrations/20261107000400_desk_sign_in.sql apps/api/src/routes/desk-sign-in.ts apps/api/src/routes/desk-verification.ts apps/api/src/app.ts packages/booking-domain/src/errors.ts packages/booking-domain/test/errors.test.ts packages/strings/src/errors.ts apps/android/app/src/main/kotlin/dev/omni/pilot/strings/Generated.kt packages/api-contract/src/requests.ts packages/api-contract/src/responses.ts tests/integration/db/desk-sign-in.test.ts apps/api/test/desk-sign-in.test.ts apps/api/test/route-guard.test.ts apps/api/test/sign-in-real.test.ts
git commit -m "feat(auth): desk sign-in with a typed reference, single claim and an org-scoped link"
```

---

### Task 5: Windows PIN server and the quick-session fix (M4)

**Files:**
- Create: `supabase/migrations/20261107000500_desktop_pins.sql`
- Create: `apps/api/src/desktop/pin.ts`
- Modify: `apps/api/src/routes/desktop-auth.ts`:
  - `PUT /pin`;
  - `POST /pin-sessions`;
  - quick-sessions registers its session and clears the PIN lock.
- Modify: `apps/api/src/desktop/devices.ts`: `DESKTOP_DEVICE_TTL_DAYS = 90`
- Modify: `apps/api/src/routes/sign-in.ts` and `apps/api/src/routes/desk-sign-in.ts`: Windows answers carry `device`
- Modify: `apps/api/src/routes/me.ts` (`pin_set`), `apps/api/src/http/problem.ts` (`PinInvalidError`), `apps/api/src/env.ts` (`PIN_PEPPER`), `apps/api/src/app.ts` (`PUBLIC_ROUTES`)
- Modify: `packages/booking-domain/src/errors.ts` (`PIN_INVALID: 401`, `PIN_TOO_SIMPLE: 422`, `PIN_NOT_SET: 409`), `errors.test.ts` (112), `packages/strings/src/errors.ts`, `Generated.kt`
- Modify: `packages/api-contract/src/desktop.ts`: `PinBody = z.strictObject({ pin: z.string().regex(/^\d{4}$/) })` and `PinSessionBody = z.strictObject({ device_token: z.string().min(1), pin: z.string().regex(/^\d{4}$/) })`
- Modify: `packages/api-contract/src/responses.ts`: `Me` gets `pin_set: z.boolean().optional()`. Also regenerate `openapi.json` and the Kotlin models.
- Test: `tests/integration/db/desktop-pins.test.ts`, `tests/integration/db/rls.test.ts` (`FUNCTION_ONLY` += `'desktop_pins'`), `apps/api/test/desktop-pin.test.ts`, `apps/api/test/desktop-auth.test.ts:153-155` (89.9 and 90.1), `apps/api/test/problem.test.ts`, `apps/api/test/env.test.ts`, `apps/api/test/route-guard.test.ts`, `apps/api/test/sign-in-real.test.ts`

**Interfaces:**
- Consumes:
  - T1: the purpose-scoped counters
  - T2: `mintAndRegister`, `session_register_for`
  - T4: the desk claim path
  - existing: `app.desktop_device_find(bytea)`, `desktop_quick_complete(uuid, bytea, bytea, interval)`, `newDeviceToken()`, `deviceDigest()`
- Produces (SQL):
  - `app.desktop_pins (account_id uuid PRIMARY KEY REFERENCES app.app_accounts, pin_digest bytea NOT NULL CHECK (octet_length = 32), salt bytea NOT NULL CHECK (octet_length = 16), set_at timestamptz NOT NULL DEFAULT now(), failed_count integer NOT NULL DEFAULT 0 CHECK (failed_count BETWEEN 0 AND 5), locked_at timestamptz)`, followed by `ENABLE` and `FORCE ROW LEVEL SECURITY` and `REVOKE ALL ON app.desktop_pins FROM PUBLIC, app_api;`, with no policies (as `desktop_devices`, 20261028000100:34-38)
  - `app.desktop_pin_set(p_digest bytea, p_salt bytea) RETURNS void`
  - `app.desktop_pin_is_set() RETURNS boolean`
  - `app.desktop_pin_attempt(p_device_digest bytea) RETURNS TABLE (account_id uuid, pin_digest bytea, salt bytea, attempts_left integer)`
  - `app.desktop_pin_complete(p_device_digest bytea, p_new_device_digest bytea, p_session uuid, p_ttl interval) RETURNS TABLE (account_id uuid, expires_at timestamptz)`
  - `app.desktop_pin_unlock(p_challenge uuid) RETURNS void`
  - `app.desktop_device_issue_for(p_account uuid, p_session uuid, p_install uuid, p_digest bytea, p_ttl interval) RETURNS timestamptz`
- Produces (TS):
  - `pinTooSimple(pin: string): boolean`
  - `pinDigest(pepper: Buffer, accountId: string, salt: Buffer, pin: string): Buffer`: HMAC-SHA256 over `accountId` (ASCII), then `salt`, then `pin` (ASCII)
  - `pinPepperFrom(env: Env): Buffer`: `PIN_PEPPER`, or else `HMAC-SHA256(REQUEST_DIGEST_KEY, 'pin-pepper')`
  - `PinInvalidError extends DomainError { readonly attemptsLeft: number }`, serialized as `attempts_left`
  - `env.PIN_PEPPER: z.string().min(32).optional()`, not required, for the same staging reason as `IP_KEY`. Setting it later makes every stored PIN fail; those people unlock with the quick code. So the owner sets it before P3 ships.

- [ ] **Step 1: Write the failing DB tests** in `desktop-pins.test.ts`.

```ts
it('desktop_pin_set needs a session assured in the last 10 minutes and a staff grant', /* assured_at null → DESKTOP_CODE_REQUIRED; member → STAFF_GRANT_REQUIRED; assured trainer → row with failed_count 0 */);
it("each attempt reserves a try: attempts_left 4, 3, 2, 1, 0; the fifth sets locked_at; the next is DESKTOP_CODE_REQUIRED on another of the person's devices");
it('an attempt without a PIN is PIN_NOT_SET; a device past expires_at is DESKTOP_DEVICE_UNKNOWN');
it('complete resets the count, rotates the token, slides the device 90 days and registers the session with proof pin and no assured_at');
it('desktop_pin_unlock clears the lock only for a desktop_quick challenge verified in the last 5 minutes');
it('desktop_device_issue_for issues a device for an assured staff session and replaces the live row for the same install with reason replaced');
it('setting the PIN again replaces it and clears a lock', /* locked row (failed_count 5, locked_at set); desktop_pin_set → failed_count 0, locked_at null, new digest */);
it('desktop_pin_set writes one desktop.pin_set audit row per branch the account holds a live grant in, with no digest', /* grants in two branches → 2 rows; after_redacted has no pin_digest or salt key */);
it('the fifth wrong attempt writes one desktop.pin_locked audit row', /* attempts 1-4 → 0 rows; 5th → 1 row per granted branch */);
```

- [ ] **Step 2: Run** `npx -y pnpm@12.4.1 exec vitest run --project db tests/integration/db/desktop-pins.test.ts`. Expected: FAIL, `relation "app.desktop_pins" does not exist`.

- [ ] **Step 3: Write `20261107000500_desktop_pins.sql`.**
  - `desktop_pin_set`:
    - the session must be `valid` with `assured_at > now() − interval '10 minutes'`, else `DESKTOP_CODE_REQUIRED`; `account_has_staff_grant(ctx_account)`, else `STAFF_GRANT_REQUIRED`;
    - under the account row lock (`SELECT … FROM app.app_accounts … FOR UPDATE`), `INSERT … ON CONFLICT (account_id) DO UPDATE SET pin_digest, salt, set_at = now(), failed_count = 0, locked_at = NULL`;
    - audit `desktop.pin_set`.
  - The PIN audit rows: `audit_log` needs a branch, so write one row per distinct `(organization_id, branch_id)` of the account's live grants (`staff_role_grants` with `revoked_at IS NULL` of a `staff_members` row whose `account_id` is the account), with `subject_kind 'account'`, `subject_id` the account, `actor_role 'system'` (the PIN routes have no acting role), `actor_user_id` the account for `desktop.pin_set` and NULL for `desktop.pin_locked`, and no digest or salt in `after_redacted`.
  - `desktop_pin_attempt`, in this order:
    1. `desktop_device_find(p_device_digest)`, else `DESKTOP_DEVICE_UNKNOWN`.
    2. Lock the pin row `FOR UPDATE`. No row is `PIN_NOT_SET`; `locked_at IS NOT NULL` is `DESKTOP_CODE_REQUIRED`.
    3. `failed_count + 1`, and `locked_at = now()` when the count reaches 5; setting `locked_at` writes the `desktop.pin_locked` audit rows.
    4. Return `attempts_left = 5 − failed_count`.
  - `desktop_pin_complete`:
    1. Lock the device row and judge it again, as `desktop_quick_complete` does.
    2. Set `failed_count = 0` and `locked_at = NULL`.
    3. Rotate the digest, and set `last_used_at = now()` and `expires_at = now() + p_ttl`.
    4. `session_register_for(account, p_session, 'pin')`.
  - `desktop_pin_unlock` requires a `desktop_quick` challenge with `state = 'verified'` and `updated_at > now() − interval '5 minutes'`, then clears that account's lock.
  - `desktop_device_issue_for`:
    - requires a `valid` `session_access` row `(p_session, p_account)` with `assured_at > now() − interval '10 minutes'`, and `account_has_staff_grant(p_account)`;
    - revokes the live `(account, install)` row with reason `'replaced'`;
    - inserts a new row with the account's epoch.

- [ ] **Step 4: Run** the Step 2 command and `tests/integration/db/rls.test.ts`. Expected: PASS.

- [ ] **Step 5: Write the failing API tests** in `desktop-pin.test.ts`. The helpers `signInWindows(phone)`, `deskSignInWindows(phone)` and `me(token)` return the body's `data`.

```ts
it('pinTooSimple refuses repeated digits and straight runs only', () => {
  for (const p of ['0000', '1111', '9999', '1234', '0123', '6789', '9876', '3210']) expect(pinTooSimple(p)).toBe(true);
  for (const p of ['1357', '2024', '1123', '7890']) expect(pinTooSimple(p)).toBe(false);
});
it('pinDigest is 32 bytes and changes with the salt and the account');
it('Windows code sign-in returns a device; PUT /auth/desktop/pin then answers 204; GET /me says pin_set true', async () => {
  const data = await signInWindows(staffPhone); expect(Object.keys(data.device).sort()).toEqual(['device_token', 'expires_at']);
  expect((await putPin(data.session.access_token, '2580')).status).toBe(204);
  expect((await me(data.session.access_token)).pin_set).toBe(true);
});
it('PUT /auth/desktop/pin with 1234 is PIN_TOO_SIMPLE (422)');
it('the right PIN answers the DesktopQuickSession keys and a new device token', /* keys ['access_token','device_expires_at','device_token','expires_at','refresh_token'] */);
it('a wrong PIN is PIN_INVALID with attempts_left 4; the fifth wrong gives 0; the next is DESKTOP_CODE_REQUIRED');
it('forgot PIN: the quick code signs in, clears the lock, and PUT /auth/desktop/pin succeeds on that session');
it('a sign_in flood on a staff number does not block the PIN-unlock code', /* 10 failed sign_in checks → POST /auth/desktop/quick-challenges 201 and fake.sent has the phone */);
it('PIN attempts faster than one per 2 s per device are RATE_LIMITED');
it('a Windows desk sign-in claim returns a device too');
it('after a Windows desk sign-in, PUT /auth/desktop/pin answers 204 and a PIN sign-in then works', /* D383: deskSignInWindows → putPin 204 → POST /auth/desktop/pin-sessions with data.device.device_token → 200 */);
it('a locked PIN is cleared by a Windows desk sign-in followed by PUT /auth/desktop/pin', /* five wrong PINs → DESKTOP_CODE_REQUIRED; desk sign-in, putPin 204; the new PIN → 200 */);
```

  - `sign-in-real.test.ts`: add `a Windows code sign-in, PUT /auth/desktop/pin, then a PIN sign-in mints a session the API resolves`.
  - `problem.test.ts`: `toProblem(new PinInvalidError(3), 'r1')` gives status 401 and a body matching `{ code: 'PIN_INVALID', attempts_left: 3 }`.
  - `env.test.ts`: `PIN_PEPPER is optional and, when set, at least 32 characters`.
  - `route-guard.test.ts`: append `{ method: 'POST', path: '/api/v1/auth/desktop/pin-sessions' }`.

- [ ] **Step 6: Run** `npx -y pnpm@12.4.1 exec vitest run --project api apps/api/test/desktop-pin.test.ts apps/api/test/desktop-auth.test.ts apps/api/test/problem.test.ts apps/api/test/env.test.ts apps/api/test/route-guard.test.ts`. Expected: FAIL.

- [ ] **Step 7: Implement.**
  - `PUT /pin` is signed in, through `runIdempotent(c, 'desktop.pin_set', body, …, { secretFields: ['pin'] })`:
    - `pinTooSimple` gives `PIN_TOO_SIMPLE`;
    - a fresh 16-byte salt;
    - `desktop_pin_set`;
    - answer 204.
  - `POST /pin-sessions`, in this order:
    1. Take `pinIpTenMinutes` and `pinDevice`.
    2. tx1: `desktop_pin_attempt`.
    3. Compare with `timingSafeEqual(pinDigest(…), stored)`. A mismatch is `PinInvalidError(attempts_left)`.
    4. `mintAndRegister(… desktop_pin_complete(digest, deviceDigest(next), session, make_interval(secs => DESKTOP_DEVICE_TTL_SECONDS)) …)`.
    5. Answer in the `DesktopQuickSession` shape.
  - In quick-sessions, run `app.session_register_for(account, minted.session_id, 'desktop_code')` and `app.desktop_pin_unlock(challenge_id)` in the transaction that calls `desktop_quick_complete`.
  - For a `client = 'windows'` challenge or request, the sign-in verify and the desk claim also call `desktop_device_issue_for` in the register transaction, and answer `device`.
  - `/me` adds `pin_set: app.desktop_pin_is_set()`.
  - Add the errors and strings (count 112), then regenerate OpenAPI and Kotlin.

- [ ] **Step 8: Run** the Step 6 command, `node scripts/openapi/check.mjs`, then `npx supabase db reset >/dev/null 2>&1 && bash scripts/gate.sh`. Expected: PASS, exit 0. With the keys exported, the new `sign-in-real.test.ts` PIN test PASSES and is not skipped.

- [ ] **Step 9: Commit**

```bash
git add supabase/migrations/20261107000500_desktop_pins.sql apps/api/src/desktop/pin.ts apps/api/src/desktop/devices.ts apps/api/src/routes/desktop-auth.ts apps/api/src/routes/sign-in.ts apps/api/src/routes/desk-sign-in.ts apps/api/src/routes/me.ts apps/api/src/http/problem.ts apps/api/src/env.ts apps/api/src/app.ts packages/booking-domain/src/errors.ts packages/booking-domain/test/errors.test.ts packages/strings/src/errors.ts apps/android/app/src/main/kotlin/dev/omni/pilot/strings/Generated.kt packages/api-contract/src/desktop.ts packages/api-contract/src/responses.ts packages/api-contract/openapi.json apps/android/app/src/main/kotlin/dev/omni/pilot/api/model tests/integration/db/desktop-pins.test.ts tests/integration/db/rls.test.ts apps/api/test/desktop-pin.test.ts apps/api/test/desktop-auth.test.ts apps/api/test/problem.test.ts apps/api/test/env.test.ts apps/api/test/route-guard.test.ts apps/api/test/sign-in-real.test.ts
git commit -m "feat(desktop): per-person 4-digit PIN sign-in and a registered, assured quick-code session"
```

---

### Task 6: Account recovery after a number change (D097 as revised)

**Files:**
- Create: `supabase/migrations/20261107000600_account_recovery.sql`
- Create: `apps/api/src/routes/recoveries.ts`, mounted with `app.route('/api/v1', recoveryRoutes(deps))` beside `staffAdminRoutes`
- Modify: `apps/api/src/app.ts`, `packages/booking-domain/src/roles.ts` (`'accounts.recover': FAMILY_NO_FITNESS`), `packages/booking-domain/test/roles.test.ts` (MATRIX row `['accounts.recover', MGR_NO_FITNESS]`)
- Modify, where Step 4 changes an expectation: `tests/integration/db/staff-admin.test.ts`, `tests/integration/db/staff-phone.test.ts`, `tests/integration/db/desk-verification.test.ts`, `apps/api/test/staff-admin.test.ts`
- Modify: `packages/booking-domain/src/errors.ts` (`PHONE_CHANGE_NEEDS_RECOVERY: 409`), `errors.test.ts` (113), `packages/strings/src/errors.ts`, `Generated.kt`
- Modify: `packages/api-contract/src/requests.ts`:

  ```ts
  RecoveryBody = z.strictObject({ member_id: ID.nullable(), staff_id: ID.nullable(), new_phone_e164, id_checked: z.literal(true), reason: z.string().trim().min(1).max(200) })
    .refine((b) => (b.member_id === null) !== (b.staff_id === null))
  ```

- Modify: `packages/api-contract/src/responses.ts`: `RecoveryStarted = z.object({ recovery_id: z.string(), state: open(['awaiting_verification','completed']), revoked_sessions: z.number().int(), revoked_devices: z.number().int() })`
- Test: `tests/integration/db/account-recovery.test.ts`, `apps/api/test/recoveries.test.ts`, `packages/booking-domain/test/roles.test.ts`, plus the four candidate files above (they must pass)

**Interfaces:**
- Consumes: T2 `sign_in_bind` and `sign_in_lookup`; T3 `account_revoke_sessions` and `account_outranks`; T4 `desk_sign_in_bind`; T5 `desktop_pins`; `app.staff_outranks_actor(uuid)`.
- Produces (SQL):
  - `recovery_requests` changes:
    - `member_id` drops NOT NULL;
    - new `staff_id uuid`, FK `(organization_id, staff_id)` → `staff_members (organization_id, id)`;
    - CHECK `recovery_requests_one_subject ((member_id IS NULL) <> (staff_id IS NULL))`;
    - unique `recovery_requests_one_unfinished_staff_key (staff_id) WHERE state IN ('pending_revocation','awaiting_verification')`.
  - `app.account_recover(p_member uuid, p_staff uuid, p_new_phone text, p_reason text) RETURNS jsonb`
  - `app.guard_held_phone()` trigger, `BEFORE UPDATE OF phone_e164` on `app.phone_registry` and `app.staff_members`
  - `CREATE OR REPLACE` of `sign_in_lookup`, `sign_in_bind` and `desk_sign_in_bind` with the recovery branch
  - the `role_permissions` row for `accounts.recover`
- Produces (TS): `recoveryRoutes(deps: AppDeps): Hono<AppEnv>` with `POST /branches/:branch_id/recoveries`, through `runIdempotent(c, 'accounts.recover', body, …)` and `requirePermission(actor.role, 'accounts.recover', 'STAFF_GRANT_REQUIRED')`.

- [ ] **Step 1: Write the failing DB tests** in `account-recovery.test.ts`.

```ts
it('a manager recovers a member: the phone rows move, the account loses its verified phone, every session ends, the PIN goes, the recovery awaits verification', async () => {
  const [r] = await asApi(ctxOf(b, manager), (tx) => tx`select app.account_recover(${member.memberId}::uuid, null, ${newPhone}, 'lost phone') as r`);
  expect(r!.r.state).toBe('awaiting_verification');
  // phone_registry and member_records phone_e164 = newPhone; app_accounts verified_phone_e164 null, proof revision +1;
  // session_access revoked; auth.sessions 0; device_push_tokens revoked; desktop_pins row gone; live member binding revoked;
  // recovery_requests old_account_id = account, new_phone_e164 = newPhone; audit 'account_recovery_started'
});
it('the next code sign-in for the new number binds the old account and completes the recovery', /* sign_in_lookup(newPhone) → the old account; sign_in_bind(newPhone, null) → the same id; state completed */);
it('a desk sign-in for the new number also completes it');
it('the old number then finds no account', /* sign_in_lookup(oldPhone) → no rows */);
it('refusals: own account FORBIDDEN; grants or a binding in another organization FORBIDDEN; a staff subject who outranks ROLE_GRANT_FORBIDDEN; a new number held by an account PHONE_ALREADY_BOUND; registered in the organization PHONE_ALREADY_REGISTERED; a second unfinished recovery RECOVERY_IN_PROGRESS; a receptionist STAFF_GRANT_REQUIRED');
it('a subject with no account gets the new phone and a completed recovery row');
it("app_api cannot change a phone a live account holds (PHONE_CHANGE_NEEDS_RECOVERY), and can still change one no account holds");
```

- [ ] **Step 2: Run** `npx -y pnpm@12.4.1 exec vitest run --project db tests/integration/db/account-recovery.test.ts`. Expected: FAIL, `function app.account_recover(...) does not exist`.

- [ ] **Step 3: Write `20261107000600_account_recovery.sql`.**
  - `account_recover`, in this order:
    1. `actor_can('accounts.recover')`, else `STAFF_GRANT_REQUIRED`.
    2. Find the subject in `ctx_branch` (member) or `ctx_org` (staff), else `NOT_FOUND`.
    3. Lock the old and new phones in ascending text order.
    4. The account is the member's live binding account, or `staff_members.account_id`.
    5. Refusals, in the order of the test.
    6. Update `phone_registry.phone_e164` and `member_records.phone_e164`, or `staff_members.phone_e164`.
       - `guard_staff_phone` fires only for `current_user = 'app_api'`, so this definer function is not stopped by it.
       - `guard_held_phone` skips when `current_user <> 'app_api'`.
    7. Revoke the member's live bindings with `revocation_reason 'recovery'`.
    8. Set the account's `verified_phone_e164 = NULL`, `phone_verified_at = NULL` and `phone_proof_revision + 1`.
    9. `DELETE FROM app.desktop_pins`, then `account_revoke_sessions(account, p_reason)`.
    10. Insert `recovery_requests` with state `awaiting_verification` (or `completed` when there is no account), `id_check_attested true` and the actor columns.
    11. Write the audit row and return the jsonb.
  - The recovery branch, in all three lookup and bind functions: when no account holds the phone but an `awaiting_verification` recovery has `new_phone_e164 = phone`, use its `old_account_id`.
    - `bind` sets `verified_phone_e164 = phone`, `phone_verified_at = now()` and `phone_proof_revision + 1`.
    - It sets the recovery to `completed` with `new_account_id = old_account_id`, and writes the audit row `account_recovery_completed`.
  - `guard_held_phone` raises `PHONE_CHANGE_NEEDS_RECOVERY` when `current_user = 'app_api'`, the phone changes, and `OLD.phone_e164` is the `verified_phone_e164` of an account with `access_state <> 'disabled'`.

- [ ] **Step 4: Run** the Step 2 command, `npx -y pnpm@12.4.1 test:db` and `npx -y pnpm@12.4.1 test:api`. Expected: PASS. An existing test that, as app_api, edits a phone a live account holds now gets `PHONE_CHANGE_NEEDS_RECOVERY`; change its expectation to that code. The candidates are `tests/integration/db/staff-admin.test.ts`, `tests/integration/db/staff-phone.test.ts`, `tests/integration/db/desk-verification.test.ts` and `apps/api/test/staff-admin.test.ts`. Tests that edit unheld phones are unchanged.

- [ ] **Step 5: Write the failing API tests** in `recoveries.test.ts`.

```ts
it('POST /branches/:b/recoveries by a manager answers 201 with the recovery and the counts', /* keys ['recovery_id','revoked_devices','revoked_sessions','state'] */);
it('id_checked false is INVALID_REQUEST; both or neither subject is INVALID_REQUEST');
it('a fitness manager is STAFF_GRANT_REQUIRED (accounts.recover is not theirs)');
it('the person then signs in with the new number by code and lands in the same account', /* FakeMinter: account_id equals the old account; minter.created is empty */);
```

- [ ] **Step 6: Run** `npx -y pnpm@12.4.1 exec vitest run --project api apps/api/test/recoveries.test.ts`. Expected: FAIL (route missing).

- [ ] **Step 7: Implement** the route. Add the error and string as in T2 Step 8 (count 113). In `roles.test.ts`, add the MATRIX row from Files.

- [ ] **Step 8: Run** the Step 6 command, then `npx supabase db reset >/dev/null 2>&1 && bash scripts/gate.sh`. Expected: PASS, exit 0.

- [ ] **Step 9: Commit**

```bash
git add supabase/migrations/20261107000600_account_recovery.sql apps/api/src/routes/recoveries.ts apps/api/src/app.ts packages/booking-domain/src/roles.ts packages/booking-domain/test/roles.test.ts packages/booking-domain/src/errors.ts packages/booking-domain/test/errors.test.ts packages/strings/src/errors.ts apps/android/app/src/main/kotlin/dev/omni/pilot/strings/Generated.kt packages/api-contract/src/requests.ts packages/api-contract/src/responses.ts tests/integration/db/account-recovery.test.ts apps/api/test/recoveries.test.ts tests/integration/db/staff-admin.test.ts tests/integration/db/staff-phone.test.ts tests/integration/db/desk-verification.test.ts apps/api/test/staff-admin.test.ts
git commit -m "feat(auth): manager account recovery that binds only on the next code or desk sign-in"
```

---

### Task 7: Store-review logins and the demo organization

**Files:**
- Create: `supabase/migrations/20261107000700_demo_orgs.sql`
- Create: `packages/branch-setup/src/demo.ts` and `packages/branch-setup/src/demo-cli.ts`. They replace the design's `scripts/review/seed-demo.mts` so that they are typechecked and tested like `cli.ts`.
- Modify: `package.json`: script `"review:seed-demo": "tsx packages/branch-setup/src/demo-cli.ts"`
- Modify: `apps/api/src/env.ts` (`REVIEW_LOGINS`), `apps/api/src/routes/sign-in.ts`
- Test: `tests/integration/db/review-demo.test.ts`, `apps/api/test/review-logins.test.ts`, `apps/api/test/env.test.ts`

**Interfaces:**
- Consumes: T1's `sign_in_code_start` and the code-request route; T6's `sign_in_lookup` body (20261107000600); `LANDMARK.hours` (`packages/branch-setup/src/spec.ts`); `postgres`.
- Produces (SQL):
  - `organizations.is_demo boolean NOT NULL DEFAULT false`
  - trigger `organizations_is_demo_guard`: `FORBIDDEN` when `current_user IN ('app_api','app_worker')` and `is_demo` is set on INSERT, or changes on UPDATE
  - `app.sign_in_review_phone_ok(p_phone text) RETURNS boolean`: true only when at least one `phone_registry` or `staff_members` row has the phone, and every such row is in an organization with `is_demo`
  - `CREATE OR REPLACE app.sign_in_lookup(text)`, copied from 20261107000600 with its recovery branch, where `dormant` is also false when `app.sign_in_review_phone_ok(p_phone)`. Store reviewers cannot reach a desk, and a review account may sit unused for more than 12 months. `sign_in_bind` reads dormancy from `sign_in_lookup` (T2 Step 3), so it follows without being replaced.
- Produces (TS):
  - `env.REVIEW_LOGINS`: an optional JSON string, parsed to `{ phone_e164: string; code: string }[]` (`PHONE_E164`, `/^\d{6}$/`, at most 5 entries; invalid JSON is an issue on path `['REVIEW_LOGINS']`). `Env` is the parsed output (as with `APPLE_ENABLED`), so tests that build `testApp` pass the parsed array, and only `env.test.ts` passes the JSON string through `parseEnv`.
  - `DEMO_ORG_ID = '1e1fe872-d2de-4884-9ba0-1b8394577bd7'`, `DEMO_BRANCH_ID = 'e8c833f1-b178-4bed-8f75-c64340d5d789'`
  - `seedDemo(sql: postgres.Sql, input: { memberPhone: string; trainerPhone: string }): Promise<{ created: number }>`:
    - org (`is_demo = true`), branch with `LANDMARK` hours, a trainer staff row in state `invited` with a trainer grant (as branch-setup's `setup.ts:181-182` creates the manager, so it links to the reviewer's account at the first code sign-in), registered member assigned to the trainer;
    - idempotent: a second run creates 0.
  - `demoMain(argv: string[], env: Record<string, string | undefined>, out: (line: string) => void): Promise<number>`:
    - reads `SETUP_DATABASE_URL` and the two phones from `REVIEW_LOGINS` (member first, trainer second);
    - refuses a non-local URL without `--confirm 1e1fe872`, as `checkTarget` does.

- [ ] **Step 1: Write the failing DB tests** in `review-demo.test.ts`.

```ts
it('app_api cannot set is_demo', /* manager context update organizations set is_demo = true → expectRule(…, 'FORBIDDEN') */);
it('sign_in_review_phone_ok is false with no rows, false when one row is in a normal organization, true when every row is in demo organizations', async () => {
  expect((await owner`select app.sign_in_review_phone_ok(${randomPhone()}) as ok`)[0]!.ok).toBe(false);
  // owner sets is_demo on org A; member phone in A → true; same phone also staff in org B (not demo) → false
});
it('seedDemo creates one demo organization with a trainer and a member assigned to them, and a second run creates nothing', /* the trainer row is invited with account_id null */);
it('a review number unused for 13 months is not dormant', /* demo-org member phone; account created_at and session rows moved back 13 months → sign_in_lookup dormant false; the same in a normal organization → true */);
```

- [ ] **Step 2: Run** `npx -y pnpm@12.4.1 exec vitest run --project db tests/integration/db/review-demo.test.ts`. Expected: FAIL, `column "is_demo" does not exist`.

- [ ] **Step 3: Write `20261107000700_demo_orgs.sql`, then `demo.ts` and `demo-cli.ts`.** `seedDemo` inserts as `owner` with `ON CONFLICT DO NOTHING` on fixed ids.

- [ ] **Step 4: Run** the Step 2 command. Expected: PASS.

- [ ] **Step 5: Write the failing API tests** in `review-logins.test.ts`. They run `testApp({ env: { ...testEnv, REVIEW_LOGINS: [{ phone_e164: demoMember, code: '246810' }] } })` (the parsed value, since `testApp` does not run `parseEnv`), with `newCode` fixed at `123456`.

```ts
it('a listed number whose rows are all in demo organizations signs in with the fixed code and is sent nothing', async () => {
  const { id, install } = await codeFor(demoMember);
  expect(fake.sent).toEqual([]);
  expect((await verify(id, '246810', install)).status).toBe(200);
});
it('a listed number that is also in a normal organization gets a real code; the fixed code is CHALLENGE_INVALID');
it('an unlisted number in a demo organization is treated like any other number');
it('a review number is still limited by codeIpHour', /* publicLimits codeIpHour { bucket: `ip:${randomUUID()}`, max: 1, windowSeconds: 3600 }: second request for demoMember → 429 RATE_LIMITED */);
```

  `env.test.ts`: `REVIEW_LOGINS must be a JSON list of a phone and a six-digit code`, through `parseEnv`: a valid JSON string parses to the array; invalid JSON, a bad phone, a five-digit code or six entries each give an issue on path `['REVIEW_LOGINS']`.

- [ ] **Step 6: Run** `npx -y pnpm@12.4.1 exec vitest run --project api apps/api/test/review-logins.test.ts apps/api/test/env.test.ts`. Expected: FAIL.

- [ ] **Step 7: Implement** the review branch in `POST /codes`. When the phone is in `REVIEW_LOGINS` and `app.sign_in_review_phone_ok(phone)` is true:
  - the code digest is `codeDigest(key, id, entry.code)`;
  - the send is skipped;
  - the floor, the limits and the answer are unchanged.

- [ ] **Step 8: Run** the Step 6 command, then `npx supabase db reset >/dev/null 2>&1 && bash scripts/gate.sh`. Expected: PASS, exit 0.

- [ ] **Step 9: Commit**

```bash
git add supabase/migrations/20261107000700_demo_orgs.sql packages/branch-setup/src/demo.ts packages/branch-setup/src/demo-cli.ts package.json apps/api/src/env.ts apps/api/src/routes/sign-in.ts tests/integration/db/review-demo.test.ts apps/api/test/review-logins.test.ts apps/api/test/env.test.ts
git commit -m "feat(auth): store-review logins that work only for numbers whose rows are all in demo organizations"
```

---

### Task 8: Contract manifest, api-client and docs

**Files:**
- Modify: `packages/api-contract/src/openapi/manifest.ts`, `packages/api-contract/openapi.json`, `apps/android/app/src/main/kotlin/dev/omni/pilot/api/model`
- Modify: `packages/api-client/src/client.ts`
- Modify: `docs/API.md`, `docs/pilot/AUTHENTICATION.md`, `docs/DECISIONS.md` (one implementation note only), `docs/STATUS.md`, `docs/WORKLOG.md`, `FILE_MANIFEST.json`
- Test: `packages/api-contract/test/openapi.test.ts`, `packages/api-client/test/client.test.ts`, `packages/api-client/test/desktop.test.ts`

**Interfaces:**
- Consumes: every contract schema from T1-T6.
- Produces:
  - **Manifest entries.** Public ones use `auth: 'none', actingRole: false`. `signInCodes` is `idempotent: true`, because the route requires the key (T1 Step 7; `sign_in_code_start` replays it, not `runIdempotent`) and `build.ts:126` adds the `IdempotencyKey` parameter only for `idempotent` routes; the other public routes take no key and are `idempotent: false`. The others use the `branchRead` or `branchMutate` presets.
    - `POST /auth/sign-in/codes` (`signInCodes`), `POST /auth/sign-in/codes/{id}/verify` (`signInVerify`)
    - `POST /auth/desk-sign-in` (`deskSignInOpen`), `POST /auth/desk-sign-in/status` (`deskSignInStatus`), `POST /auth/desk-sign-in/withdraw` (`deskSignInWithdraw`)
    - `POST /branches/{branch_id}/staff/{staff_id}/sessions/revoke` (`revokeStaffSessions`), `POST /branches/{branch_id}/members/{member_id}/sessions/revoke` (`revokeMemberSessions`)
    - `POST /branches/{branch_id}/recoveries` (`recoverAccount`)
    - the staff desk routes: `GET /branches/{branch_id}/desk-verifications` (`listDeskRequests`), `POST …/{id}/approve` (`approveDeskRequest`), `POST …/{id}/decline` (`declineDeskRequest`)
    - The PIN routes stay out of the manifest; they are desktop only.
  - **api-client calls.**
    - `signInStartCode(b: SignInCodeBody, m?: Mutation)`: `public: true, mutating: true`
    - `signInVerify(id: string, b: SignInVerifyBody)`: `public: true`
    - `deskSignInOpen(b: DeskSignInBody)`, `deskSignInStatus(pickupToken: string)`, `deskSignInWithdraw(pickupToken: string)`: `public: true`
    - `desktopPinSession(deviceToken: string, pin: string)`: `public: true`
    - `desktopSetPin(pin: string, m?: Mutation)`
    - `revokeStaffSessions(branchId: string, staffId: string, b: RevokeSessionsBody, role: ActingRole, m?: Mutation)` and `revokeMemberSessions(branchId: string, memberId: string, b, role, m?)`
    - `recoverAccount(branchId: string, b: RecoveryBody, role: ActingRole, m?: Mutation)`

- [ ] **Step 1: Write the failing client tests.**
  - `client.test.ts`:
    - `signInStartCode posts to /api/v1/auth/sign-in/codes with an Idempotency-Key and no Authorization header`;
    - `deskSignInStatus posts the pickup token without Authorization`;
    - `revokeStaffSessions posts to /branches/B/staff/S/sessions/revoke with the acting role`;
    - `recoverAccount posts to /branches/B/recoveries`.
  - `desktop.test.ts`: `desktopPinSession posts to /api/v1/auth/desktop/pin-sessions without Authorization`, and `desktopSetPin puts to /api/v1/auth/desktop/pin with the bearer token`.
  - Assertions on `calls[0]!.url`, the method, and `headers(calls[0]!).get('authorization')`: `toBeNull()` for the public calls and `'Bearer session-token'` for the session calls, in the style of `desktop.test.ts:39` and `:58`.
  - `openapi.test.ts`: `it('POST /auth/sign-in/codes lists the Idempotency-Key parameter')`: `doc.paths['/auth/sign-in/codes'].post.parameters` maps to `$ref`s that include `'#/components/parameters/IdempotencyKey'`.

- [ ] **Step 2: Run** `npx -y pnpm@12.4.1 exec vitest run --project domain packages/api-client/test/client.test.ts packages/api-client/test/desktop.test.ts packages/api-contract/test/openapi.test.ts`. Expected: FAIL (`signInStartCode is not a function`, and the openapi test finds no `/auth/sign-in/codes` path).

- [ ] **Step 3: Implement** the client calls and the manifest entries. Run `npx -y pnpm@12.4.1 openapi:generate` and `npx -y pnpm@12.4.1 openapi:kotlin`.

- [ ] **Step 4: Run** the Step 2 command and `node scripts/openapi/check.mjs`. Expected: PASS and `openapi.json is current.`

- [ ] **Step 5: Update the docs** with a byte-preserving Python script saved with the Write tool (`.claude/rules/docs.md`).
  - Check that `grep -c "^| D38[3-6] " docs/DECISIONS.md` prints `4`. The owner answers D383-D386 reach `main` with this plan (see Spec), so do not add them again; if the count is not 4, stop and report.
  - Append under "Implementation notes (not new rules)" one bullet, starting `Phone sign-in server rulings (Claude, not user-confirmed; D376-D379 and D383-D386 are the user's answers; the plan is docs/superpowers/plans/2026-11-07-phone-sign-in-server.md):`. It lists:
    1. Option A: synthetic `<account-uuid>@accounts.invalid` users and admin-minted GoTrue sessions after the API checks the code; it settles D251's candidate and revises D164 (Supabase Auth no longer provides the sign-in itself). Add the S1 configuration chosen.
    2. D198's cap now also counts `sign_in`. `desktop_quick` counts separately, both for failed checks and for the hourly cap.
    3. The public limits table, as placeholders, with a global cap of 1000 an hour, counted per request, and a daily send budget of 2000 real sends (`sendGlobalDay`): past it a registered number gets the same 201 and no code, and the API logs `sign_in_send_budget` at 50% and 100% (critique: WhatsApp cost pumping and Meta's 250-recipient launch tier).
    4. Dormancy: `GREATEST(max(session_access.signed_in_at), max(session_access.last_seen_at), app_accounts.created_at)` older than 12 months. It is checked only after a correct code, the desk path ignores it, and a review number (item 9) is never dormant.
    5. Desk: one open sign-in request per phone and per install; the approver types the reference; an approved request expires after 30 minutes; the desk link is org-scoped; the rank ceiling covers every organization and is re-checked at claim.
    6. Members are still bound through `POST /me/admission-checks` after the sign-in.
    7. PIN: `HMAC-SHA256(PIN_PEPPER, account_id‖salt‖pin)`; repeated and straight-run PINs are refused; setting one needs a code within 10 minutes; a PIN sign-in session is not assured.
    8. Recovery binds only on the next code or desk sign-in, never for oneself, and never for an account with another organization's grants or bindings.
    9. Review logins need at least one row, with all rows in demo organizations. Only the operator sets `is_demo`.
    10. Every authenticated call slides the 90 days, background ones included.
    11. A phone that a live account holds can change only through recovery (`guard_held_phone`, `PHONE_CHANGE_NEEDS_RECOVERY`).
    12. `IP_KEY` and `PIN_PEPPER` are optional and fall back to keys derived from `REQUEST_DIGEST_KEY`; set `PIN_PEPPER` before P3 ships.
    13. Fitness managers are excluded from `staff.sessions_revoke`, `members.sessions_revoke` and `accounts.recover` (assistant default, matching D097, D288 and `members.admission`).
    14. A desk claim does not yet notify the account's other devices (critique C1 asked for it). `notification_inbox` rows are addressed to one member or staff record in one branch, not to an account, and the notice needs new owner-approved copy and P2/P3 screens; the `desk_sign_in_claimed` audit row records the approver meanwhile.
    15. Setting a PIN and a PIN lockout write `desktop.pin_set` and `desktop.pin_locked` audit rows, one per branch the account holds a live grant in, with no digest.
  - `docs/API.md`: one section, "Phone sign-in (P1, beside the old routes)", listing the new routes with their bodies, answers and error codes.
  - `docs/pilot/AUTHENTICATION.md`: one paragraph under "Identity, admission and grants" pointing to D376-D379, D383-D386 and the note.
  - `docs/STATUS.md`: one line.
  - `docs/WORKLOG.md`: one entry in the `docs/COLLABORATION.md` format, holding the S1 table, the verification output, the open items (the Follow-up plans below), the rule that P1 must not serve real users, staging included, until plan R ships the S1 configuration and R1-R11 pass, and the owner actions:
    - `PIN_PEPPER`, `IP_KEY` and `REVIEW_LOGINS` in 1Password ("GymBro staging - API keys") and in Vercel staging;
    - the hosted Auth settings, which are applied in R.
  - Then `git add` the docs and run `node scripts/update-manifest.mjs`.

- [ ] **Step 6: Run** `npx supabase db reset >/dev/null 2>&1 && bash scripts/gate.sh`. Expected: PASS, exit 0.

- [ ] **Step 7: Commit**

```bash
git add packages/api-contract/src/openapi/manifest.ts packages/api-contract/openapi.json apps/android/app/src/main/kotlin/dev/omni/pilot/api/model packages/api-contract/test/openapi.test.ts packages/api-client/src/client.ts packages/api-client/test/client.test.ts packages/api-client/test/desktop.test.ts docs/API.md docs/pilot/AUTHENTICATION.md docs/DECISIONS.md docs/STATUS.md docs/WORKLOG.md FILE_MANIFEST.json
git commit -m "docs(auth): phone sign-in server contract, client calls and plan-time rulings"
```

---

## Follow-up plans

These come after P1, in this order. Each needs its own plan.

- **P2, Android:**
  - the phone and code screens;
  - desk sign-in with polling;
  - the staff approval list with the typed reference;
  - revoke and recovery screens;
  - the D093 pending screen before any account exists;
  - initials until D209's account-photo upload is built.
- **P3, Windows:**
  - phone and code, or desk, then set PIN;
  - the photo-and-PIN sign-in and the quick-code unlock;
  - the device token in `remembered.bin`;
  - masked PIN boxes;
  - a manager control to forget one PC. P1 adds no server route for it, so P3 (or R) must add one as server work: revoke one `desktop_devices` row with reason `forgotten`.
- **R, removal, after P2 and P3:**
  - email, Google, Apple and Microsoft sign-in;
  - the old routes and the writers of `phone_attach`;
  - `complete_phone_attach`, `desktop_device_issue` and the pending path of `admit_account`;
  - the S1 configuration, the `omnipilot://` redirects removed, and a raised `token_verifications` in `supabase/config.toml`;
  - the `supabase-config.test.ts` additions, including `enable_manual_linking = false` and `double_confirm_changes = true` (S1 R7 and R10 rely on them), and `auth-phone-closed.test.ts` moved to an admin-created user;
  - the hosted dashboard changes, which the owner makes, including the production `inactivity_timeout = "2160h"` and a raised token-verification rate limit (every code, desk and PIN sign-in is one `/verify` call from the API's egress IP, the local config allows 30 per 5 minutes per IP, and the hosted value must be checked against launch-day volume; design section 7);
  - the `DESKTOP_MIN_VERSION` bump;
  - required contract fields;
  - the error and string removals, including the password wording in `DESKTOP_DEVICE_UNKNOWN`;
  - the AGENTS.md, CLAUDE.md and docs rewrites.
- **Still open, not in any plan yet:**
  - account deletion that also deletes `auth.users`;
  - notices to a person's other devices on a desk sign-in, a PIN lockout or a PIN change (deferred from critique C1; the reason is T8 note item 14);
  - sizing the send budget and the global cap to launch-day volume and Meta's 250-recipient tier (P1 ships the 2000-a-day budget and its log line);
  - a short re-mint window when a verify answer is lost;
  - changing the PIN with the current PIN instead of a code.
