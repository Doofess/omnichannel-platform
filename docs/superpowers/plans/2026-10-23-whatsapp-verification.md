# WhatsApp Verification Codes, Desk Approval and Staff Verify-Once Implementation Plan (plan 12, D200–D202)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Send the one-time six-digit phone code by WhatsApp (Meta Cloud API authentication template), with the API generating and checking codes itself. Let a receptionist or manager approve a member at the desk when no code arrives. Drop the per-session staff SMS step-up, so staff verify their phone once like members.

**Architecture:**
- The API generates the code and stores only an HMAC digest of it on the existing `app.sms_challenges` row. Checking is a constant-time comparison in the API, with no provider call.
- A `CodeSender` port replaces the Twilio `SmsVerifyClient`. It has a WhatsApp Cloud API implementation and fake, dev and disabled implementations.
- Desk approval adds `app.desk_verification_requests` and SECURITY DEFINER functions. They let a member open a request and let receptionists and managers list, approve or decline requests. Approval sets the account's verified phone and binds the member in one audited transaction.
- Staff authority changes. It no longer depends on a per-session `staff_assurance`. It depends on the account's verified phone equalling the staff member's recorded phone (D167).

**Tech Stack:** PostgreSQL (Supabase CLI local), Drizzle `sql`, Hono, Zod, Node `crypto`, `fetch`, Vitest, Expo/React Native with Jest.

**Spec:**
- `docs/DECISIONS.md` D200, D201 and D202.
- `docs/pilot/PHONE_VERIFICATION_OPTIONS.md` (Meta facts and rates).
- The owner's design answers of 2026-10-23:
  - Desk flow: a "waiting for approval" list in the staff app, showing name, phone and sign-up time. The receptionist checks the person and taps Approve. It works on phone and, later, desktop.
  - Approvers: receptionists and managers. Every approval is logged.
  - Non-delivery: there is no Meta webhook in the pilot. After the resend wait, the code screen offers "Didn't get a code? Verify at the desk".
- Rules this plan keeps:
  - D181: registered and unregistered numbers answer alike.
  - D198: the per-number failed-check cap.
  - D167: the recorded staff phone must equal the account's verified phone.
  - D092: admission by staff-pre-registered phone.
  - D097: recovery.

Meta send format, checked 2026-10-23 against developers.facebook.com, "Copy code authentication templates":
- Request: `POST https://graph.facebook.com/v26.0/<PHONE_NUMBER_ID>/messages`.
- Body: `{"messaging_product":"whatsapp","recipient_type":"individual","to":…,"type":"template","template":{"name":…,"language":{"code":…},"components":[{"type":"body","parameters":[{"type":"text","text":CODE}]},{"type":"button","sub_type":"url","index":"0","parameters":[{"type":"text","text":CODE}]}]}}`.
- The code appears twice and may be at most 15 characters.

## Global Constraints

- Worktree `C:\dev\omni-wt-plan12`, branch `feat/whatsapp-verification`, from current `main`. Never push to main; the PR needs CI `check`. Merge PR #19 (deadlock retry) first if it is still open, and rebase onto it.
- **No live WhatsApp, SMS or Meta calls**, in tests or by hand. Tests inject `fetch`. No Meta account exists. Creating one and paying for it is the owner's job.
- Never log a code, a phone number or an access token. Log events carry only an event name, a Meta numeric error code and an HTTP status.
- Keep these identifiers: error codes `SMS_UNAVAILABLE`, `CHALLENGE_INVALID`, `CHALLENGE_EXPIRED` and `RATE_LIMITED`, table `app.sms_challenges`, the `/api/v1/auth/phone-challenges` routes and their bodies. Rename only what the user sees: copy says "WhatsApp", never "SMS".
- Codes are 6 digits, from `crypto.randomInt(0, 1_000_000)` padded with leading zeros. Lifetime, attempts and resend wait stay as in `apps/api/src/sms/limits.ts` (Q02/Q17 placeholders).
- D181 is unchanged:
  - Only `app.phone_sms_eligible` numbers are sent a code.
  - Every issue response takes the same floor.
  - A challenge for an ineligible number stores a digest that no 6-digit input can match, so verifying it fails exactly like a wrong code.
  - A desk request answers the same whether or not the phone is registered.
- `VERIFY_MODE` becomes `whatsapp | dev | disabled | fake`. `dev` is refused on Vercel, as today. `fake` is for tests only.
- New DB functions:
  - are `SECURITY DEFINER` with `SET search_path = ''`;
  - check `app.actor_session_ok()`;
  - schema-qualify everything (`pg_catalog.`, `app.`);
  - raise bare section-6 codes;
  - are executable by `app_api` only.
- Existing migrations are never edited; changes go in new migrations `20261023000400`… in task order.
- Secrets live in 1Password, Projects vault (D199):
  - Generate a `VERIFY_CODE_KEY` per environment with `op` in the same step, and never print it.
  - Meta values are the owner's. Create the item `GymBro - WhatsApp` with empty fields `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID` and `WHATSAPP_TEMPLATE_NAME`.
- Hebrew is the default, English secondary. Every new string goes in both catalogs. Yellow is never text on white.
- Commits end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Commands, run from the worktree root:
  - `corepack pnpm install --frozen-lockfile` (first)
  - `npx supabase db reset` (after adding a migration; Docker must be running)
  - `./node_modules/.bin/vitest run --project db <file>`
  - `./node_modules/.bin/vitest run --project api <file>`
  - `corepack pnpm typecheck`
  - mobile: `cd apps/mobile && ./node_modules/.bin/jest --forceExit <file>`

## Review Focus

1. **Unsent challenge:** a caller issues a challenge for a number that is not registered, then tries `123456` and every other code. Verify must answer `CHALLENGE_INVALID`, count the attempt and reach `CHALLENGE_EXPIRED` after `MAX_ATTEMPTS`, exactly as for a sent code. A fixed test generator must not make an unsent challenge verifiable. Task 2 test.
2. **Desk approval races:**
   - Two staff tap Approve on one request at once: one gets 200 and the other `DESK_REQUEST_CLOSED`.
   - The member withdraws while staff approve: one wins cleanly.
   - Another account verifies the same number by code first: approval answers `PHONE_ALREADY_BOUND` and nothing is bound.

   Task 4 tests the first and third at the DB level, with concurrent clients for the first.
3. **Stale screen:** staff open the list, then the registry entry for that phone changes before Approve (the member is revoked or the number is re-registered to another member). Approval must answer `VERSION_CONFLICT` instead of binding a different person than the one shown. Approve carries the `member_id` that was shown. Task 4 test.
4. **Staff phone changed:** a manager changes a staff member's recorded phone after that staff member verified. Their next staff request answers `STAFF_PHONE_MISMATCH` at once, on every live session, and member-side access is unaffected. Task 1 test.
5. **Code arrives late:** a member opens a desk request and then the WhatsApp code arrives and they verify. The request disappears from the staff list and approve answers `DESK_REQUEST_CLOSED`. A member who already has a verified phone cannot open a request (`PHONE_CHANGE_NOT_ALLOWED` if different; same-phone answers `DESK_REQUEST_CLOSED`). Task 4 test.

---

### Task 1: Staff verify once (D202)

**Files:**
- Create `supabase/migrations/20261023000400_staff_verify_once.sql`.
- Modify:
  - `apps/api/src/auth/actor.ts` (`assertRole`)
  - `apps/api/src/auth/session.ts`: drop `staffAssurance` if unused afterwards
  - `apps/api/src/app.ts`: unmount `/api/v1/auth/staff-challenges`
- Delete:
  - `apps/api/src/routes/staff.ts`
  - `apps/api/test/staff-step-up.test.ts`
  - `apps/mobile/src/app/staff-step-up.tsx`
  - `apps/mobile/test/screens/staffStepUp.test.tsx`
- Modify the contract and strings:
  - `packages/api-contract/src/responses.ts` and `src/requests.ts`: drop `staff_step_up_required`, `StaffChallengeBody` and `StaffVerifyBody`
  - `packages/api-contract/test/contract.test.ts`
  - `packages/booking-domain/src/errors.ts`: drop `STAFF_STEP_UP_REQUIRED`
  - `packages/strings/src/errors.ts`
  - `packages/api-client` (drop the staff-challenge methods)
- Modify mobile:
  - `apps/mobile/src/gate.ts`
  - `apps/mobile/src/session/SessionProvider.tsx`
  - the mobile tests that mention step-up: `test/gate.test.ts`, `test/session.test.tsx`, `test/apiSessionEnd.test.tsx`, `test/screens/helpers.tsx`, `test/screens/signOut.test.tsx`, `test/tabs/fixtures.ts`
- Tests:
  - `tests/integration/db/staff-phone.test.ts`
  - `apps/api/test/acting-role.test.ts`
  - `apps/api/test/me.test.ts`
  - `apps/api/test/auth.test.ts`

**Interfaces:**
- Produces `app.actor_staff_phone_ok() RETURNS boolean`. It is STABLE SECURITY DEFINER. It is true when the actor's active `staff_members` row (`app.actor_staff_id()`) has `phone_e164` equal to the caller account's non-null `verified_phone_e164`.
- `app.actor_has_role(p_role, p_write)` is redefined: the `staff_assurance <> 'none'` clause is replaced by `app.actor_staff_phone_ok()`, and nothing else changes.
- `app.me_branches()` is redefined without the `staff_step_up_required` key. Copy the body of the latest definition (`20261019002100_me_and_signout.sql`, or any later `CREATE OR REPLACE`) and change only that key and the now-unused `v_assurance` lookup. Keep the session fence.
- `DROP FUNCTION app.complete_staff_step_up(uuid)`. The `staff_step_up` purpose, `session_access.staff_assurance` and its passkey value stay in the schema, unused by role checks (passkeys remain optional, D096/D160).
- `assertRole` order when `actor_has_role` is false and a grant exists:
  - the account has no verified phone: `PHONE_NOT_VERIFIED`;
  - the verified phone differs from the staff phone: `STAFF_PHONE_MISMATCH`;
  - otherwise: `STAFF_GRANT_REQUIRED`.
- Gate: `nextRoute` loses the `/staff-step-up` branch, and `Route` loses that member. Staff without a verified phone already go to `/phone` through `phone_verification_required`.

- [ ] **Step 1: Write the failing tests.**
  - db, `staff-phone.test.ts`, new `describe('D202 staff verify once')`:
    - `actor_has_role('receptionist')` is true for a session with `staff_assurance = 'none'` whose account verified phone equals the staff phone;
    - it is false after the staff phone is updated to another number (same session, no re-login);
    - it is false when the account has no verified phone;
    - `to_regprocedure('app.complete_staff_step_up(uuid)') is null`.
  - api, `acting-role.test.ts`:
    - a staff session that never stepped up gets 200 on a receptionist read;
    - with mismatched phones it gets 403 `STAFF_PHONE_MISMATCH`;
    - without a verified phone it gets 403 `PHONE_NOT_VERIFIED`.
  - api, `me.test.ts`: the branch entries have no `staff_step_up_required` key.
  - mobile, `gate.test.ts`: a manager with `phone_verification_required: false` goes to `/home` with no step-up.
- [ ] **Step 2: Run them and see them fail.**
  - `./node_modules/.bin/vitest run --project db tests/integration/db/staff-phone.test.ts`
  - `./node_modules/.bin/vitest run --project api apps/api/test/acting-role.test.ts apps/api/test/me.test.ts`
- [ ] **Step 3: Implement** the migration, the `assertRole` change, the deletions and the contract, error and mobile removals. Then `grep -rn "step_up\|StepUp\|STEP_UP" apps packages --include=*.ts --include=*.tsx` must print only the `sms_challenges` purpose literal in `apps/api/src/sms/challenges.ts` (`Purpose` type). Drop it there too if nothing else uses it.
- [ ] **Step 4: Run the tests and the suites.**
  - `npx supabase db reset`
  - the db, api and mobile suites in full
  - `corepack pnpm typecheck`

  All must pass.
- [ ] **Step 5: Commit** with the message `feat: staff verify their phone once; drop per-session step-up (D202)`.

### Task 2: API-generated codes behind a `CodeSender` port

**Files:**
- Create:
  - `supabase/migrations/20261023000500_code_digest.sql`
  - `apps/api/src/sms/codes.ts`
  - `apps/api/src/sms/code-sender.ts`
  - `apps/api/test/codes.test.ts`
- Delete `apps/api/src/sms/verify-client.ts` and its tests (`apps/api/test/verify-client.test.ts` if present).
- Modify:
  - `apps/api/src/sms/challenges.ts`
  - `apps/api/src/sms/limits.ts` (header comment: drop the Twilio sentence and state that the template's `code_expiration_minutes` must equal `CHALLENGE_TTL_MS` in minutes)
  - `apps/api/src/routes/phone.ts`
  - `apps/api/src/app.ts` (`AppDeps`)
  - `apps/api/src/index.ts`
  - `apps/api/src/env.ts`
  - the test helpers that build deps (grep `FakeVerifyClient`)
- Tests:
  - `apps/api/test/phone-challenge.test.ts`
  - `tests/integration/db/sms-challenges.test.ts`

**Interfaces:**
- Migration:
  - `ALTER TABLE app.sms_challenges ADD COLUMN code_digest bytea`, nullable because old rows have none.
  - `app.sms_challenges_guard()` is redefined to also raise `SMS_CHALLENGE_IMMUTABLE` when `NEW.code_digest IS DISTINCT FROM OLD.code_digest`.
- `codes.ts`:
  - `newCode(): string`: 6 digits.
  - `codeDigest(key: Buffer, challengeId: string, code: string): Buffer`: HMAC-SHA256 over `${challengeId}:${code}`.
  - `codeMatches(key: Buffer, challengeId: string, code: string, stored: Buffer | null): boolean`: `timingSafeEqual`. When `stored` is null it compares against a zero buffer of 32 bytes and returns false.
  - `unguessable(): string`: `randomBytes(16).toString('hex')`, never a valid 6-digit code.
- `code-sender.ts`:
  - `export type CodeLocale = 'he' | 'en'`
  - `export interface CodeSender { send(phoneE164: string, code: string, locale: CodeLocale): Promise<void> }`
  - Implementations:
    - `FakeCodeSender`: records `sent: { phoneE164; code; locale }[]` and can be set to fail with a `DomainError('SMS_UNAVAILABLE')`.
    - `DevCodeSender`: no-op; dev uses the fixed code.
    - `DisabledCodeSender`: always throws `DomainError('SMS_UNAVAILABLE')`.
- `AppDeps`: `verify: SmsVerifyClient` is replaced by `codeSender: CodeSender`, `codeKey: Buffer` and `newCode: () => string`. Tests and `dev` pass `() => '123456'`; `whatsapp` passes `newCode`.
- `startChallenge(tx, input & { codeDigestFor: (id: string) => Buffer })`: the API generates the row id with `crypto.randomUUID()` and inserts it with `code_digest`.
- `phone.ts` issue:
  - eligible: `code = deps.newCode()`, digest of `code`, then `sendQuietly(deps.codeSender.send(phone, code, locale), budget)`;
  - ineligible: digest of `unguessable()` and no send.
- `phone.ts` verify: `beginAttempt` returns `codeDigest: Buffer | null`. The route throws `CHALLENGE_INVALID` unless `codeMatches(deps.codeKey, attempt.id, code, attempt.codeDigest)`. `recordCodes: ['SMS_UNAVAILABLE']` is removed, because nothing in verify can now have an unknown outcome. `recordProvider` and the `providerChallengeId` and `factorId` fields go if unused.
- `sendQuietly` logs `code_send_failed` and `code_send_slow` instead of the `sms_*` names.
- env: `VERIFY_MODE: z.enum(['whatsapp','dev','disabled','fake'])`, and `VERIFY_CODE_KEY` (base64 that decodes to ≥ 32 bytes) required for `whatsapp` and `dev`. `disabled` uses `randomBytes(32)` made at start-up. The `TWILIO_*` keys are removed.

- [ ] **Step 1: Write the failing tests.**
  - `codes.test.ts`:
    - `newCode()` always matches `/^\d{6}$/` (1,000 samples);
    - `codeMatches` is true for the same id and code;
    - it is false for another id, another code or a `null` digest;
    - `unguessable()` does not match `/^\d{6}$/`.
  - `phone-challenge.test.ts` (adapt the existing cases from `FakeVerifyClient` to `FakeCodeSender` plus the fixed generator):
    - a registered number gets exactly one `sent` entry with code `123456` and locale `he`;
    - English accounts get `en`;
    - an unregistered number gets no `sent` entry, and verify with `123456` answers 400 `CHALLENGE_INVALID`, then `CHALLENGE_EXPIRED` once `MAX_ATTEMPTS` is used (Review Focus 1);
    - a sender failure still answers 201 with the same body;
    - a wrong code then the right code verifies.
  - db, `sms-challenges.test.ts`: as `app_api`, updating `code_digest` on an open row raises `SMS_CHALLENGE_IMMUTABLE`.
- [ ] **Step 2: Run them and see them fail.**
  - `./node_modules/.bin/vitest run --project api apps/api/test/codes.test.ts apps/api/test/phone-challenge.test.ts`
- [ ] **Step 3: Implement** as in Interfaces. `grep -rn "Twilio\|TWILIO\|SmsVerifyClient\|verify-client" apps/api/src` prints nothing.
- [ ] **Step 4: Run the tests and the suites.**
  - `npx supabase db reset`
  - the db and api suites in full
  - `corepack pnpm typecheck`

  All must pass.
- [ ] **Step 5: Commit** with the message `feat(api): generate and check phone codes in the API behind a CodeSender port (D200)`.

### Task 3: WhatsApp Cloud API sender and setup

**Files:**
- Create:
  - `apps/api/src/sms/whatsapp-sender.ts`
  - `apps/api/test/whatsapp-sender.test.ts`
  - `docs/pilot/WHATSAPP_SETUP.md`
  - `apps/api/.env.op`: new file with `op://` references only, for `op run --env-file`. Check that `.gitignore` does not swallow it.
- Modify `apps/api/src/env.ts` and `apps/api/src/index.ts`.

**Interfaces:**
- `class WhatsAppCodeSender implements CodeSender`, constructed with `{ accessToken: string; phoneNumberId: string; templateName: string; graphVersion: string; fetch?: typeof fetch; timeoutMs: number }`.
- `send` POSTs to `https://graph.facebook.com/${graphVersion}/${phoneNumberId}/messages` with `Authorization: Bearer …`, `Content-Type: application/json`, and the body in the Spec section:
  - `to` is the number without `+` (use `bare`);
  - `language.code` is `he` or `en`;
  - the code is in the body parameter and in the button with `sub_type: "url"`, `index: "0"`.
- `AbortSignal.timeout(timeoutMs)`; `index.ts` passes `ISSUE_SEND_DEADLINE_MS`.
- A non-2xx response or a network error throws `DomainError('SMS_UNAVAILABLE')`. Before that it logs `{"level":"error","event":"whatsapp_send_failed","status":<n>,"meta_code":<error.code or null>}`, and nothing else.
- env, when `VERIFY_MODE=whatsapp`:
  - required: `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_TEMPLATE_NAME`;
  - optional: `WHATSAPP_GRAPH_VERSION`, default `v26.0`.
- `WHATSAPP_SETUP.md` is the owner's guide:
  - a Meta business portfolio;
  - a WhatsApp Business Account plus a Cloud API app;
  - the dedicated number not on WhatsApp;
  - a system-user permanent token with `whatsapp_business_messaging`;
  - the authentication template, created in `he` and `en` under one name, with a copy-code button, `add_security_recommendation: true` and `code_expiration_minutes: 5`;
  - the 250-recipient daily cap of a new portfolio;
  - error 131026 (no WhatsApp on the number: the member uses the desk);
  - which 1Password fields to fill, and how to set the Vercel env from them.

  It states the rate ($0.0053 per authentication message to Israel, rate card effective 2026-10-01; see `PHONE_VERIFICATION_OPTIONS.md`) and that nothing has been created.
- 1Password:
  - Create `GymBro - WhatsApp` with the three empty fields.
  - Add a generated `VERIFY_CODE_KEY` field (32 random bytes, base64) to the existing `GymBro staging - API keys`, created by `op` without printing.
  - Production gets its own key when production exists.

- [ ] **Step 1: Write the failing tests** in `whatsapp-sender.test.ts`, with an injected `fetch` mock:
  - The URL is `https://graph.facebook.com/v26.0/PNID/messages`.
  - The bearer header is set.
  - `JSON.parse(body)` deep-equals the expected object for `+972501234567` → `"972501234567"` with code `"042137"` and locale `en`.
  - A 400 with `{"error":{"code":131026}}` throws `SMS_UNAVAILABLE`, and the logged line contains `131026` but neither the code nor the phone digits.
  - A mock that never resolves rejects within `timeoutMs + 50` ms.
  - env parsing rejects `VERIFY_MODE=whatsapp` without the three keys.
- [ ] **Step 2: Run them and see them fail.**
  - `./node_modules/.bin/vitest run --project api apps/api/test/whatsapp-sender.test.ts`
- [ ] **Step 3: Implement** the sender, the env and `index.ts` wiring, the setup doc, the `.env.op` references and the 1Password items.
- [ ] **Step 4: Run the tests, the api suite and `corepack pnpm typecheck`.** All must pass.
- [ ] **Step 5: Commit** with the message `feat(api): WhatsApp Cloud API code sender and owner setup guide (D200)`.

### Task 4: Desk verification in the database (D201)

**Files:**
- Create:
  - `supabase/migrations/20261023000600_desk_verification.sql`
  - `tests/integration/db/desk-verification.test.ts`

**Interfaces:**
- `admission_events_kind_check` is extended with `'desk_request'`, `'desk_bind'` and `'desk_decline'`.
- Table `app.desk_verification_requests`:
  - columns:
    - `id uuid pk`
    - `organization_id`, `branch_id` (FK to `app.branches (organization_id, id)`)
    - `account_id uuid NOT NULL REFERENCES app.app_accounts`
    - `phone_e164 text NOT NULL` (same CHECK as `member_records`)
    - `state text NOT NULL DEFAULT 'open'` CHECK `open | approved | declined | withdrawn`
    - `member_id uuid` (set on approval)
    - `decided_by_staff_id uuid`, `decided_role text`, `decided_session_id uuid`, `decided_at timestamptz`
    - `created_at`, `updated_at`, `version` (with `touch_version`)
  - partial unique index `(account_id) WHERE state = 'open'`;
  - RLS on with no policies and no table grants to `app_api` (functions only).
- Functions:
  - **`app.desk_request_open(p_branch uuid, p_phone text) RETURNS jsonb`**
    - Account actor; locks the account row.
    - If the account has a verified phone: `PHONE_CHANGE_NOT_ALLOWED` when it differs, `DESK_REQUEST_CLOSED` when it is the same.
    - Unknown branch: `NOT_FOUND`.
    - Sets the account's other open requests to `withdrawn`, inserts the request and logs a `desk_request` event (actor_role `member`).
    - Returns `{state:'open', requested_at}`, whatever the registry holds (D181).
  - **`app.desk_request_withdraw() RETURNS void`**: the caller's open requests become `withdrawn`.
  - **`app.desk_request_mine() RETURNS jsonb`**: the caller's open request `{branch_id, phone_e164, requested_at}` or null, only while the account has no verified phone.
  - **`app.desk_requests_open() RETURNS TABLE (id uuid, phone_e164 text, requested_at timestamptz, member_id uuid, member_name text, version bigint)`**
    - Requires `app.actor_has_role('receptionist') OR app.actor_has_role('manager')`.
    - Returns the open requests of `app.ctx_branch()` whose account still has no verified phone, oldest first.
    - `member_id` and `member_name` (`customers.display_name`) come from the branch's `phone_registry` row for that phone when its member is `registered`. Otherwise both are null.
  - **`app.desk_request_approve(p_request uuid, p_member uuid) RETURNS jsonb`**, in this order:
    1. Requires write on `receptionist` or `manager` (`actor_has_role(role, true)` for `app.ctx_role()`).
    2. Locks the request (open, in `ctx_branch`, else `DESK_REQUEST_CLOSED`), then the account, then the registry row, then the member.
    3. If the account has gained a verified phone: `DESK_REQUEST_CLOSED`.
    4. No registered member for the phone: `PHONE_NOT_REGISTERED`.
    5. Registry member ≠ `p_member`: `VERSION_CONFLICT`.
    6. Another enabled account holds the phone as verified or in a live binding (the `phone_bound_elsewhere` logic, written for the request's account): `PHONE_ALREADY_BOUND`.
    7. Sets `verified_phone_e164`, `phone_verified_at` and `phone_proof_revision + 1` on the account.
    8. Inserts the `member_auth_bindings` row (unique violation → `IDENTITY_BINDING_CONFLICT`).
    9. Request becomes `approved`, with `member_id` and the `decided_*` columns.
    10. Logs `desk_bind` with `actor_role = ctx_role()`, `actor_staff_id`, `actor_user_id`, `actor_session_id`, `member_id` and `registry_id`.
    11. Returns `{state:'approved', member_id}`.
  - **`app.desk_request_decline(p_request uuid) RETURNS jsonb`**: same role and lock rules; the request becomes `declined` and a `desk_decline` event is logged.
- **`app.admit_account`** is redefined (copy the latest body): the "this account already holds a live binding in the branch → admitted" step moves before the session phone-proof check, so a desk-approved member's existing session is admitted. Nothing else changes.
- New error codes in `packages/booking-domain/src/errors.ts`, with Hebrew and English text in `packages/strings/src/errors.ts`: `DESK_REQUEST_CLOSED: 409`, `PHONE_NOT_REGISTERED: 422`.

- [ ] **Step 1: Write the failing tests** in `desk-verification.test.ts`, using the fixture helpers of `admission.test.ts`:
  - **Open:** the answer for a registered phone and an unregistered phone is byte-identical.
  - **Open again:** opening a second time withdraws the first.
  - **Verified account:** an account with a verified phone gets `PHONE_CHANGE_NOT_ALLOWED` or `DESK_REQUEST_CLOSED`.
  - **List:**
    - visible to a receptionist and a manager, with `member_name` for a registered phone and null otherwise;
    - a trainer and a member get no rows or an error (pick `STAFF_GRANT_REQUIRED` via raise);
    - another branch's requests are not listed.
  - **Approve:**
    - binds the member;
    - sets the account phone, with `phone_proof_revision` up by 1;
    - logs exactly one `desk_bind` event with the staff id;
    - `app.admit_account` from the member's old session then returns `admitted`.
  - **Races and closed requests:**
    - two concurrent approvals (two clients, `Promise.allSettled`) give exactly one success and one `DESK_REQUEST_CLOSED`;
    - the member withdraws, then approve gives `DESK_REQUEST_CLOSED`.
  - **Stale and conflicting phones:**
    - the registry is re-pointed between list and approve: `VERSION_CONFLICT`, nothing bound;
    - another account verified the phone first: `PHONE_ALREADY_BOUND`, nothing bound.
  - **Decline** logs `desk_decline`.
  - **Code verify:** after the account verifies by code, the request is no longer listed.
  - **Exposure:** the new functions are `SECURITY DEFINER` with empty `search_path`, executable by `app_api` and not by `PUBLIC`.
- [ ] **Step 2: Run them and see them fail.**
  - `npx supabase db reset`
  - `./node_modules/.bin/vitest run --project db tests/integration/db/desk-verification.test.ts`
- [ ] **Step 3: Implement the migration.**
- [ ] **Step 4: Run the file, then the db suite in full, `tests/integration/db/admission.test.ts` included.** All must pass.
- [ ] **Step 5: Commit** with the message `feat(db): desk verification requests, staff approval and audit (D201)`.

### Task 5: Desk verification API, contract and client

**Files:**
- Create:
  - `apps/api/src/routes/desk-verification.ts`
  - `apps/api/test/desk-verification.test.ts`
- Modify:
  - `apps/api/src/app.ts` (mount)
  - `apps/api/src/routes/me.ts`
  - `packages/api-contract/src/{requests,responses}.ts` and its OpenAPI generation if present
  - `packages/api-contract/test/contract.test.ts`
  - `packages/api-client/src/*` (methods)

**Interfaces:**
- **Member, account routes** (mounted at `/api/v1/auth/desk-verification`):
  - `POST /` body `DeskRequestBody { branch_id: uuid, phone_e164 }` → 201 `{ state: 'open', requested_at }`.
    - Malformed phone: `PHONE_INVALID` before anything else.
    - Rate limit: ≤ 5 `desk_request.open` operations per account per 10 minutes, counted like `admission.ts`, else `RATE_LIMITED` with `Retry-After: 60`.
  - `POST /withdraw` → 200 `{ state: 'withdrawn' }`.
- **Staff, branch routes** (acting role `receptionist` or `manager`; any other role is `STAFF_GRANT_REQUIRED`):
  - `GET /api/v1/branches/:branchId/desk-verifications` → 200 `{ items: DeskRequestItem[] }`, where `DeskRequestItem = { id, phone_e164, requested_at, member: { id, display_name } | null, version }`.
  - `POST /api/v1/branches/:branchId/desk-verifications/:id/approve`, body `{ member_id: uuid }` → 200 `{ state: 'approved', member_id }`.
  - `POST /api/v1/branches/:branchId/desk-verifications/:id/decline` → 200 `{ state: 'declined' }`.
- Every POST runs through `runIdempotent`, with operation kinds `desk_request.open`, `desk_request.withdraw`, `desk_request.approve` and `desk_request.decline`, and SQL errors through `mapPgError`.
- `GET /api/v1/me` adds `desk_verification: { branch_id, phone_e164, requested_at } | null` from `app.desk_request_mine()`. The contract marks it optional; absent reads as null.
- api-client methods:
  - `openDeskRequest(body, opts)`
  - `withdrawDeskRequest(opts)`
  - `listDeskRequests(branchId)`
  - `approveDeskRequest(branchId, id, body, opts)`
  - `declineDeskRequest(branchId, id, opts)`

- [ ] **Step 1: Write the failing tests** in `desk-verification.test.ts`:
  - The full path:
    1. A member account (not verified) opens a request.
    2. `/me` shows `desk_verification`.
    3. A receptionist lists it with the member's name.
    4. The receptionist approves.
    5. `/me` then shows `phone_verification_required: false`, `desk_verification: null`, and the branch `admission: 'admitted'`.
  - A trainer gets 403 on list and approve.
  - Replaying an approve with the same idempotency key returns the same 200.
  - The open request answers identically (status and body keys) for registered and unregistered phones.
  - The sixth open in 10 minutes gets 429.
  - The contract test parses the new response shapes.
- [ ] **Step 2: Run them and see them fail.**
  - `./node_modules/.bin/vitest run --project api apps/api/test/desk-verification.test.ts`
- [ ] **Step 3: Implement** the routes, the `/me` field, the contract and the client methods.
- [ ] **Step 4: Run the file, the api and contract suites, and `corepack pnpm typecheck`.** All must pass.
- [ ] **Step 5: Commit** with the message `feat(api): desk verification endpoints and /me desk state (D201)`.

### Task 6: Mobile desk flow and WhatsApp copy

**Files:**
- Create:
  - `apps/mobile/src/app/(onboarding)/desk-pending.tsx`
  - `apps/mobile/src/app/desk-approvals.tsx`
  - `apps/mobile/test/screens/deskPending.test.tsx`
  - `apps/mobile/test/screens/deskApprovals.test.tsx`
- Modify:
  - `apps/mobile/src/app/(onboarding)/phone.tsx`
  - `apps/mobile/src/app/(tabs)/home.tsx`
  - `apps/mobile/src/gate.ts`
  - `packages/strings/src/catalog.{he,en}.ts`
  - `apps/mobile/test/screens/phone.test.tsx`
  - `apps/mobile/test/gate.test.ts`

**Interfaces:**
- **Gate:** `Route` gains `/desk-pending`. Also add it to `GATE_ROUTES`. When `phone_verification_required` is true and `me.desk_verification` is non-null, `nextRoute` answers `/desk-pending` instead of `/phone`.
- **Phone screen:** on the code step, once the resend countdown has finished, show a secondary button `phone.deskInstead`, testID `desk-instead`. It calls `openDeskRequest({ branch_id: pilotBranchId, phone_e164: phone })` through `useIdempotentCall`, then refreshes `me` so the gate moves to `/desk-pending`. The `phone.*` copy says WhatsApp:
  - `phone.codeSentTo`: "We sent a code by WhatsApp to {phone}" / "שלחנו קוד בוואטסאפ אל {phone}"
  - `phone.send`: "Send code by WhatsApp" / "שליחת קוד בוואטסאפ"
  - `phone.deskInstead`: "Didn't get a code? Verify at the desk" / "לא קיבלת קוד? אימות בדלפק"
- **Desk-pending screen:**
  - Shows `deskPending.title` "Verify at reception" / "אימות בקבלה".
  - Shows `deskPending.body` "Show this screen at reception. A staff member will confirm it's you." / "הציגו את המסך הזה בקבלה. איש צוות יאשר שזה אתם." Use the slash fallback per D152 if the catalogs use form-of-address variants for this key family.
  - Shows the phone in an `LtrSentence` and the request time via `formatWhen`.
  - Buttons:
    - `deskPending.checkAgain` (refresh `me`), testID `desk-check-again`;
    - `deskPending.useCode` "Try a WhatsApp code again" / "ניסיון חוזר עם קוד בוואטסאפ" (withdraw, then refresh `me`), testID `desk-use-code`;
    - sign out.
- **Desk approvals screen:** for acting role `receptionist` or `manager`.
  - Home shows a button `desk.open` "Waiting for approval" / "ממתינים לאישור", testID `desk-approvals-link`, for those roles only.
  - The screen lists `listDeskRequests` rows (`ListRow`):
    - the member name, or `desk.noMember` "No member with this phone" / "אין מנוי עם המספר הזה";
    - the phone (LTR);
    - the request time.
  - Each row has Approve (disabled without a member), testID `desk-approve-<id>`, and Decline, testID `desk-decline-<id>`. Both confirm first: `desk.confirmApprove` "Approve {name}? Check their ID first." / "לאשר את {name}? יש לבדוק תעודה מזהה קודם."
  - A `VERSION_CONFLICT` or `DESK_REQUEST_CLOSED` answer reloads the list and shows a Banner with the error text.

- [ ] **Step 1: Write the failing tests:**
  - `gate.test.ts`: the `/desk-pending` route rule.
  - `phone.test.tsx`: `desk-instead` is hidden while the countdown runs; after it, pressing it calls `openDeskRequest` with the entered phone.
  - `deskPending.test.tsx`: it renders the phone; `desk-use-code` calls `withdrawDeskRequest`.
  - `deskApprovals.test.tsx`:
    - it lists two fixture rows;
    - Approve is disabled for the row without a member;
    - approving sends `{ member_id }`;
    - a `VERSION_CONFLICT` answer refetches;
    - the home link is absent for a trainer.
- [ ] **Step 2: Run them and see them fail.**
  - `cd apps/mobile && ./node_modules/.bin/jest --forceExit test/gate.test.ts test/screens`
- [ ] **Step 3: Implement** the screens, the gate rule and the copy in both catalogs.
- [ ] **Step 4: Run the mobile suite in full and `corepack pnpm typecheck`.** All must pass.
- [ ] **Step 5: Commit** with the message `feat(mobile): WhatsApp code copy, desk verification for members and staff approvals (D201)`.

### Task 7: Docs and handoff

**Files:**
- Modify:
  - `docs/pilot/AUTHENTICATION.md` (SMS becomes WhatsApp code, desk approval, staff verify once)
  - `docs/pilot/LAUNCH_READINESS.md` (Meta portfolio, template approval, dedicated number, 250 cap instead of Twilio)
  - `docs/INFRASTRUCTURE.md` (secrets row: `VERIFY_CODE_KEY`, `WHATSAPP_*`; Twilio removed)
  - `apps/mobile/README.md`
  - `docs/STATUS.md`
  - `docs/WORKLOG.md` (append-only handoff in the `docs/COLLABORATION.md` format)
  - `docs/FILE_MANIFEST.md` (new files)
  - `docs/DECISIONS.md` (only an "implemented in plan 12" note under D200–D202; no new rule)

- [ ] **Step 1:** Update the documents. `grep -rn "Twilio" docs/pilot/AUTHENTICATION.md docs/pilot/LAUNCH_READINESS.md docs/INFRASTRUCTURE.md` then shows only historical mentions marked as superseded by D200.
- [ ] **Step 2: Run the full gate** (`corepack pnpm typecheck`, then db, api, domain and mobile) and quote the counts in the WORKLOG entry.
- [ ] **Step 3: Commit, push the branch and open the PR** with auto-merge (`gh pr merge --auto --merge`).
