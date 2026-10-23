# API-Owned SMS Verification Implementation Plan (plan 10)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Close the two Supabase Auth phone risks found in plan 9:
- Any signed-in user could make Supabase send an SMS to any number.
- Phone-change confirmation was not bound to the caller.

The fix is to make the API the only route to an SMS: it calls Twilio Verify directly, and Supabase Auth's own phone and MFA-phone features are switched off.

**Architecture:**
- **Port:** the API's SMS port changes from "Supabase Auth with the user's JWT" (`GoTrueVerifyClient`) to a provider port, `SmsVerifyClient`, with two calls: `start` and `check`.
- **Implementations:**
  - Twilio Verify (`TwilioVerifyClient`).
  - A test fake.
  - A local dev client that accepts a fixed code.
  - A fail-closed disabled client.
- **Unchanged:** the phone-attach and staff step-up routes keep their challenge rows, limits, D181 neutrality and idempotency.
- **Evidence:** the evidence for a bind becomes the provider's approval of a challenge that is already tied to the caller's account and session. `auth.users.phone` is no longer written or read.
- **Supabase config:** phone MFA is turned off and the test OTP is removed. With no SMS provider configured in Supabase, its phone change and phone factors fail. A local integration test pins this.

**Tech Stack:**
- TypeScript, Hono API, Drizzle, Vitest.
- Twilio Verify v2 REST: form-encoded requests, Basic auth.
- Supabase CLI local stack.
- Expo app (Jest) for one Account change.

**Spec:**
- `docs/DECISIONS.md`: D197 (added with this plan; revises D165 and D117), plus D091–D096, D160, D167, D181, D182.
- `docs/pilot/AUTHENTICATION.md`.
- `docs/WORKLOG.md`, plan 9 entry, "Pre-existing server security findings".

## Global Constraints

- **Codes:** the API never generates, stores or logs a code. Twilio Verify generates, sends and checks it (D197).
- **D181:** issue answers stay byte-identical in shape and take the same least time (`ISSUE_RESPONSE_FLOOR_MS`) for registered and unregistered numbers. Only an eligible number (`app.phone_sms_eligible`) gets a `start` call.
- **D167:** staff codes go only to the recorded staff phone, which must equal the account's verified phone.
- **No new accounts:** no Twilio account or Supabase project setting is created in this plan (cloud provisioning stays unauthorized). Twilio is exercised only through a mocked `fetch`.
- **Secrets:** Twilio credentials come only from environment variables and are never logged or written to the repo.
- **Dev mode:** `VERIFY_MODE=dev` must refuse to start when `VERCEL_ENV` is set (any Vercel deployment). `fake` still refuses outside tests.
- **Code length:** `phone_code_digits` stays `6`; codes are six digits (`/^\d{6}$/`, unchanged request schemas).
- **Commands:**
  - `./node_modules/.bin/vitest run --project <domain|db|api>`
  - `cd apps/mobile && ./node_modules/.bin/jest --forceExit`
  - typecheck: `npx -y pnpm@12.4.1 typecheck`
- **Baseline counts at `378306a`:** domain 263, db 655, api 845, mobile 116.
- **Commit trailer:** `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Refresh `FILE_MANIFEST.json` for every changed file before the final commit.

## Review Focus

1. **Two accounts, one registered number.** Both start a challenge and the provider approves the code for whichever checks first. The second account must get `PHONE_ALREADY_BOUND` (or `CHALLENGE_EXPIRED`), never a bind. Test in Task 2.
2. **Provider approves, then the transaction fails** (for example on `PHONE_ALREADY_BOUND`). The Twilio verification is consumed, so the challenge must end and a resend must work. A replay with the same key must not call `check` again. Tests in Task 2.
3. **Timeout during `check`.** Twilio may have approved the code even though we never saw the answer. The retry's `check` then sees 404, which maps to `CHALLENGE_EXPIRED` and leads the user to a resend. It must never be a 500, and never a bind without approval. Test in Task 1 (mapping) and Task 2 (route).
4. **Direct Supabase calls after the change.** A real user JWT calling `PUT /auth/v1/user {phone}` or `POST /auth/v1/factors {factor_type:'phone'}` must fail, and must leave `auth.users.phone` and `phone_change` empty. Test in Task 3.
5. **A misconfigured deployment.** `VERIFY_MODE=dev` with `VERCEL_ENV` set, `twilio` without its three variables, or the retired `supabase` value must all fail at start. Tests in Task 1.

---

## File Structure

| File | Change |
|---|---|
| `apps/api/src/sms/verify-client.ts` | Rewrite: `SmsVerifyClient` port, `TwilioVerifyClient`, `FakeVerifyClient`, `DevVerifyClient`, `DisabledVerifyClient` |
| `apps/api/src/env.ts`, `apps/api/src/index.ts` | `VERIFY_MODE` `twilio \| dev \| disabled \| fake`; Twilio variables; drop `SUPABASE_PUBLISHABLE_KEY` (only the GoTrue client used it) |
| `apps/api/src/app.ts` | `AppDeps.verify: SmsVerifyClient` |
| `apps/api/src/routes/phone.ts`, `apps/api/src/routes/staff.ts` | Use `start`/`check`; drop the `auth.users` evidence check and the `transient.session` |
| `apps/api/src/sms/challenges.ts` | Doc comments only ("Supabase" becomes "the provider"); `recordProvider` keeps working with only `providerChallengeId` |
| `apps/api/src/routes/me.ts`, `packages/api-contract/src/responses.ts` | `Me.verified_phone_e164: string \| null` |
| `supabase/migrations/20261023000100_drop_auth_user_phone.sql` | `DROP FUNCTION app.auth_user_phone(uuid)` |
| `supabase/config.toml` | `[auth.mfa.phone] enroll_enabled = false`, `verify_enabled = false`; remove `[auth.sms.test_otp]` |
| `apps/api/test/verify-client.test.ts`, `phone-challenge.test.ts`, `staff-step-up.test.ts`, `problem.test.ts`, `support/harness.ts` | Updated |
| `apps/api/test/env.test.ts` | New (or extend the existing env test if one exists) |
| `apps/api/test/auth-phone-closed.test.ts` | New: real local Auth |
| `tests/integration/db/sms-challenges.test.ts` | Drop the `auth_user_phone` cases |
| `apps/mobile/src/app/(tabs)/account.tsx` + test | Phone from `/me` |
| Docs | DECISIONS (D197, in the plan commit), AUTHENTICATION, LAUNCH_READINESS O5/O7/O12, INFRASTRUCTURE env list, `apps/mobile/README.md` step 8, AGENTS.md and CLAUDE.md D117 line, STATUS, WORKLOG |

---

### Task 1: Provider port, Twilio client and environment

**Files:**
- Rewrite: `apps/api/src/sms/verify-client.ts`
- Modify: `apps/api/src/env.ts`, `apps/api/src/index.ts`, `apps/api/src/app.ts` (type only)
- Test: `apps/api/test/verify-client.test.ts` (rewrite), `apps/api/test/env.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export type SmsLocale = 'he' | 'en';
  export interface SmsVerifyClient {
    /** Sends a code to the number. Throws RATE_LIMITED (RetryableError) or SMS_UNAVAILABLE. */
    start(phoneE164: string, locale: SmsLocale): Promise<{ providerChallengeId: string }>;
    /** Resolves only when the provider approves `code` for the number. Throws CHALLENGE_INVALID,
     *  CHALLENGE_EXPIRED, RATE_LIMITED (RetryableError) or SMS_UNAVAILABLE. */
    check(phoneE164: string, code: string): Promise<void>;
  }
  export class TwilioVerifyClient implements SmsVerifyClient {
    constructor(o: { accountSid: string; authToken: string; serviceSid: string; fetch?: typeof fetch; timeoutMs?: number });
  }
  export class FakeVerifyClient implements SmsVerifyClient {
    static readonly CODE: '123456';
    readonly calls: { method: 'start' | 'check'; args: unknown[] }[];
    failNext(code: ErrorCode, retryAfterSeconds?: number): void;
  }
  export class DevVerifyClient implements SmsVerifyClient {}   // accepts 123456 for any number
  export class DisabledVerifyClient implements SmsVerifyClient {} // every call SMS_UNAVAILABLE
  ```
- `Env` gains:
  - `VERIFY_MODE: 'twilio' | 'dev' | 'disabled' | 'fake'`
  - `TWILIO_ACCOUNT_SID?`, `TWILIO_AUTH_TOKEN?`, `TWILIO_VERIFY_SERVICE_SID?`
  - `VERCEL_ENV?`

  It loses `SUPABASE_PUBLISHABLE_KEY`.

**Twilio requests:**
- **Base URL:** `https://verify.twilio.com/v2/Services/{serviceSid}`.
- **Headers:** `authorization: Basic base64(accountSid:authToken)` and `content-type: application/x-www-form-urlencoded`.
- **Timeout:** 10 s via `AbortSignal.timeout`.
- **`start`:** `POST /Verifications` with `To`, `Channel=sms` and `Locale` (`he` or `en`).
- **`check`:** `POST /VerificationCheck` with `To` and `Code`.

**Error mapping.** Read Twilio's numeric `code` from the JSON body. If a number below differs from Twilio's current Verify error reference, keep the mapping by meaning and note it in WORKLOG. Provider text never reaches our errors or logs.

| Call | Provider answer | Result |
|---|---|---|
| start | 2xx with string `sid` | `{ providerChallengeId: sid }` |
| start | 429, or `code` 60203 (max send attempts) | `RetryableError('RATE_LIMITED', retry-after header or 600)` |
| start | anything else: 60200 invalid number, 60410 fraud block, 60605 geo block, 401, 5xx, network, timeout, bad JSON | `SMS_UNAVAILABLE` |
| check | 200 and `status === 'approved'` | resolves |
| check | 200 with any other status | `CHALLENGE_INVALID` |
| check | 404, or `code` 20404 or 60202 (max check attempts) | `CHALLENGE_EXPIRED` |
| check | 429 | `RetryableError('RATE_LIMITED', retry-after or 60)` |
| check | anything else | `SMS_UNAVAILABLE` |

- [ ] **Step 1: Write the failing client tests** in `verify-client.test.ts`, using a `fetch` stub that records the request:
  - `start sends To, Channel=sms and Locale form fields to the service's Verifications URL with Basic auth`
  - `check sends To and Code to VerificationCheck and resolves only on status approved`
  - `check maps status pending to CHALLENGE_INVALID`
  - one test per table row for the 404, 60202, 429, 60203 and 60410 mappings
  - `a network error or timeout is SMS_UNAVAILABLE (start and check)`
  - `provider text never appears in the thrown error message`: the body has `message: "secret-detail"`, and the error message must not contain it.
  - `FakeVerifyClient approves 123456, rejects others with CHALLENGE_INVALID, records calls, failNext fails once`
  - `DevVerifyClient approves 123456 for any number and never logs the phone number`: spy on `console.info` and `console.error`; no logged string contains the number.
  - `DisabledVerifyClient: start and check are SMS_UNAVAILABLE`
- [ ] **Step 2: Write the failing env tests** in `env.test.ts`:
  - `twilio without TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN or TWILIO_VERIFY_SERVICE_SID is rejected`
  - `dev with VERCEL_ENV set is rejected`
  - `the retired value supabase is rejected`
  - `twilio with all three variables parses`
- [ ] **Step 3: Run them.** `./node_modules/.bin/vitest run --project api verify-client env`. Expected: FAIL (the exports do not exist).
- [ ] **Step 4: Implement the port and the four classes.**
  - Rewrite `verify-client.ts`.
  - Change `env.ts`: a `superRefine` for the Twilio trio and for `dev`/`VERCEL_ENV`.
  - Change `index.ts`: `verifyClient(e)` switches on the four modes; `fake` still throws.
  - Change `AppDeps.verify` to `SmsVerifyClient`.
  - Update `test/support/harness.ts`: drop `SUPABASE_PUBLISHABLE_KEY` from `testEnv`.
  - Update `test/problem.test.ts`: its env literal.
- [ ] **Step 5: Run them.** Same command. Expected: PASS. The route tests still fail to compile until Task 2; that is expected, and the next task fixes them.
- [ ] **Step 6: Commit** `feat(api): Twilio Verify provider port (D197)`.

### Task 2: Phone-attach and staff routes on the provider port

**Files:**
- Modify: `apps/api/src/routes/phone.ts`, `apps/api/src/routes/staff.ts`, `apps/api/src/sms/challenges.ts` (comments), `apps/api/src/routes/me.ts`, `packages/api-contract/src/responses.ts`
- Create: `supabase/migrations/20261023000100_drop_auth_user_phone.sql`
- Test: `apps/api/test/phone-challenge.test.ts`, `apps/api/test/staff-step-up.test.ts`, `tests/integration/db/sms-challenges.test.ts`, the contract response test for `/me`

**Interfaces:**
- Consumes: `SmsVerifyClient` from Task 1.
- Produces: `Me.verified_phone_e164: z.string().nullable()` in `@omni/api-contract`.
- Unchanged: `PhoneVerified.session` and `StaffVerified.session` stay optional in the contract (old app builds), but the API no longer sends them.

**Route behaviour:**
- **Phone issue:** for an eligible number, `sendQuietly(deps.verify.start(phone, locale).then(() => {}), budget)`. `locale` is the account's `language` from the same row `/me` reads, defaulting to `'he'`.
- **Phone verify:** `await deps.verify.check(attempt.phoneE164, code)`, then the existing `phone_bound_elsewhere`, held-phone, `markVerified` and `complete_phone_attach` steps. Remove the `app.auth_user_phone` block and the `transient`.
- **Staff issue:** `const sent = await deps.verify.start(issued.phoneE164, locale)`, then `recordProvider(tx, issued.id, { providerChallengeId: sent.providerChallengeId })`. The response `expires_at` is the row's (unchanged TTL). Keep `recordCodes: ['SMS_UNAVAILABLE']`.
- **Staff verify:** keep the grant check. Keep "no `providerChallengeId` means `CHALLENGE_EXPIRED`", and drop the `factorId` condition. Then `await deps.verify.check(attempt.phoneE164, code)`. Remove the `transient`.

- [ ] **Step 1: Update the route tests to the new port, then add the new ones.** Mechanical rewrites:
  - `requestPhoneChange` becomes `start`.
  - `verifyPhoneChange`, `verifyPhoneFactor` and `challengePhoneFactor` calls become `check` or `start`.
  - Assertions on session tokens in the first response are replaced by `expect(body.session).toBeUndefined()`.
  - Delete `Supabase accepts but auth.users holds another number` and `... phone_confirmed_at is empty`; they have no meaning now.

  New tests:
  - `phone verify binds the challenge's number to the caller's account without reading auth.users`: the fake approves, `/me` shows `verified_phone_e164` equal to the number, and `auth.users.phone` for the user is still null.
  - `phone issue passes the account language as the SMS locale`: an `en` account gives `calls[0].args[1] === 'en'`.
  - `two accounts verifying the same registered number: the first binds, the second gets PHONE_ALREADY_BOUND and is not bound` (Review Focus 1).
  - `an approval followed by PHONE_ALREADY_BOUND ends the challenge; a new issue and verify work after the wait` (Review Focus 2).
  - `a provider timeout during check answers SMS_UNAVAILABLE; a retry that the provider reports as 404 answers CHALLENGE_EXPIRED and binds nothing` (Review Focus 3). Use `failNext('SMS_UNAVAILABLE')`, then `failNext('CHALLENGE_EXPIRED')`.
  - `staff issue records the provider id; a challenge without one is CHALLENGE_EXPIRED on verify without calling check`.
  - `the provider is never asked with a bearer token`: the fake's recorded args contain no string that starts with `eyJ`.
- [ ] **Step 2: Run them.** `./node_modules/.bin/vitest run --project api phone-challenge staff-step-up`. Expected: FAIL.
- [ ] **Step 3: Implement the route changes and `/me`.** Add `verified_phone_e164` to the `/me` query and the `Me` schema. Add the migration (`DROP FUNCTION app.auth_user_phone(uuid);`). In `tests/integration/db/sms-challenges.test.ts`, remove the `describe('app.auth_user_phone')` block and the name from the function list at line 386.
- [ ] **Step 4: Reset the local DB and run the gate.**
  - `npx supabase db reset`
  - typecheck
  - `vitest --project domain`, `--project db`, `--project api`

  Expected: all pass. db is 655 minus the removed `auth_user_phone` cases; api is 845 plus the new tests minus the two deleted.
- [ ] **Step 5: Commit** `feat(api): phone and staff codes through the provider port; drop auth.users evidence (D197)`.

### Task 3: Close Supabase's own phone routes

**Files:**
- Modify: `supabase/config.toml`
- Create: `apps/api/test/auth-phone-closed.test.ts`

**Interfaces:**
- Consumes: the local stack at `SUPABASE_URL` from `test/support/harness.ts`. The local publishable key comes from `npx supabase status -o env` (`PUBLISHABLE_KEY`). The test reads it from `process.env.SUPABASE_PUBLISHABLE_KEY` and skips with a clear message when it is unset, so CI without the key stays green.
  - Check whether CI exports the key. If it does, the test runs there too; say which in WORKLOG.

- [ ] **Step 1: Write the failing integration test** `auth-phone-closed.test.ts`. It signs up a fresh user with `POST /auth/v1/signup` (email `closed+<uuid>@example.invalid`, random password; email confirmations are off locally) to get a real access token. Then:
  - `PUT /auth/v1/user {phone:'+972500001111'} is rejected and leaves phone and phone_change empty`: the status is not 2xx; `owner` SQL on `auth.users` shows `phone is null` and `phone_change = ''` (or null).
  - `POST /auth/v1/factors {factor_type:'phone', phone:'+972500001111'} is rejected`
  - `POST /auth/v1/otp {phone:'+972500001111'} is rejected` (phone sign-in)
- [ ] **Step 2: Run it** against the current config. `SUPABASE_PUBLISHABLE_KEY=<local> ./node_modules/.bin/vitest run --project api auth-phone-closed`. Expected: the factors test FAILS, because phone MFA enroll is enabled. If the phone-change test already passes (no SMS provider configured), note that it pins existing behaviour.
- [ ] **Step 3: Change `config.toml`.**
  - `[auth.mfa.phone]`: `enroll_enabled = false`, `verify_enabled = false`.
  - Delete the `[auth.sms.test_otp]` table.
  - Keep `[auth.sms.twilio] enabled = false`.
  - Keep `[auth.sms] enable_signup = false`.
  - Restart: `npx supabase stop && npx supabase start`.
- [ ] **Step 4: Run it again.** Expected: PASS. Then run the full api project. Expected: PASS.
- [ ] **Step 5: Commit** `fix(auth): Supabase Auth cannot send SMS; phone MFA off (D197)`.

### Task 4: Mobile Account reads the phone from `/me`

**Files:**
- Modify: `apps/mobile/src/app/(tabs)/account.tsx` (line 41: `session?.user.phone` becomes `me.data?.verified_phone_e164`)
- Test: `apps/mobile/test/tabs/account.test.tsx`, plus fixtures in `apps/mobile/test/tabs/fixtures.ts` and `apps/mobile/test/screens/mocks.ts` that build `Me` objects

- [ ] **Step 1: Write the failing test** `account shows the verified phone from /me, left-to-right`. It uses `memberMe` with `verified_phone_e164: '+972500009999'` and a session whose `user.phone` is undefined, and expects `isolated('+972500009999')`. Add `verified_phone_e164` to every `Me` fixture.
- [ ] **Step 2: Run it.** `cd apps/mobile && ./node_modules/.bin/jest test/tabs/account.test.tsx --forceExit`. Expected: FAIL.
- [ ] **Step 3: Change `account.tsx`.** The phone row shows only when the value is non-null (as now).
- [ ] **Step 4: Run all mobile tests.** Expected: 116 plus the new test, all passing.
- [ ] **Step 5: Commit** `fix(mobile): Account phone from /me (D197)`.

### Task 5: Documents, local walkthrough and the gate

**Files:**
- `docs/pilot/AUTHENTICATION.md`: replace "Supabase Auth phone verification" wording with D197.
- `docs/pilot/LAUNCH_READINESS.md`:
  - O7 is rewritten as the hosted settings to check:
    - Supabase phone provider off and phone MFA off.
    - A Twilio Verify service with code length 6 and Fraud Guard on.
    - Geo permissions per D182.
  - O12: `VERIFY_MODE=twilio` plus the three variables in every deployed environment; `dev` and `fake` refuse to start.
  - O5: add "Supabase sends no SMS".
- `docs/INFRASTRUCTURE.md`: in the env list, drop `SUPABASE_PUBLISHABLE_KEY` for the API and add the Twilio variables as sensitive values.
- `apps/mobile/README.md` step 8: replace the temporary Send SMS hook with `VERIFY_MODE=dev` (code `123456`, refused on Vercel).
- `AGENTS.md` and `CLAUDE.md`: the D117 sentence about "Supabase's native adapter" gets "(D197: the API calls Twilio Verify directly)".
- `docs/STATUS.md` and `docs/WORKLOG.md`: the plan 10 handoff closes both findings.
- `FILE_MANIFEST.json`

- [ ] **Step 1: Make the edits above.** D197 itself is already in DECISIONS.
- [ ] **Step 2: Run the full gate.** Typecheck, domain, db, api (with `SUPABASE_PUBLISHABLE_KEY` set so Task 3's test runs), mobile. Quote the counts in WORKLOG.
- [ ] **Step 3: Run the local walkthrough on the emulator** (as in the README) with `VERIFY_MODE=dev`:
  - S-02 verifies with `123456`.
  - S-04 staff step-up verifies with `123456`.
  - Account shows the phone.

  If the emulator is not available, write "not run" in WORKLOG.
- [ ] **Step 4: Refresh the manifest and commit** `docs: API-owned SMS verification (D197)`.
