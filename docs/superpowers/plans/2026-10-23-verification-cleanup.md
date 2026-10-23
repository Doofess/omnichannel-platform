# Verification cleanup: channel-neutral names, staff desk verification, review minors, final Hebrew copy — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Finish the move to WhatsApp verification (D200–D202): no SMS-era or step-up names remain in the schema or code. Staff without WhatsApp can verify at the reception desk (D203). The nine deferred plan-12 review minors are fixed. The Hebrew copy is final (D204).

**Architecture:**
- One rename migration moves `app.sms_challenges` and every `sms_*` function to channel-neutral names. It redefines every function body that referenced the old names, and drops the unused step-up remnants.
- Catalog and source "naming guard" tests keep it that way.
- Desk verification gains a staff subject (the branch's active staff member recording the phone), approved by a receptionist or manager, never the requester.
- Minor fixes go into new migrations plus API, client and mobile changes. Plan 12's migrations are applied on staging, so they are never edited.

**Tech Stack:** PostgreSQL 17 (Supabase CLI local stack), plpgsql SECURITY DEFINER functions, Hono API (TypeScript), Zod contract, Expo/React Native, Vitest/Jest.

**Spec:**
- `docs/DECISIONS.md` D200–D202, plus D203/D204 added by Task 6.
- The user's 2026-10-23 answers:
  - "if a staff member doesn't have whatsapp for some reason he can get verified at the reception desk"
  - approval: "Receptionist or manager"
  - scope: "Rename SMS leftovers", "Fix the 9 deferred minors", "Deploy plan 12 to staging" (done before this plan)
  - "do the hebrew wording yourself, research hebrew wording in leading apps"
- Plan 12 review minors: PR #20 body, "Deferred minors".

## Global Constraints

- Every database change is a NEW migration dated `20261024…`. Never edit an existing migration: plan 12's are live on staging.
- No live WhatsApp/Meta sends, no SMS, synthetic data only.
- Run pnpm as `npx -y pnpm@12.4.1 …`. Never kill processes by image name.
- New SECURITY DEFINER functions:
  - `SET search_path = ''`
  - `REVOKE ALL … FROM PUBLIC` and `GRANT EXECUTE … TO app_api`
  - covered by the existing exposure test pattern
- Lock order everywhere: desk request → account → registry → member → staff member.
- D181 neutrality: opening a desk request never reveals whether a phone is registered.
- New or renamed error codes need en + he strings. Hebrew via `g(m, f, slash)` when it addresses the user, otherwise form-neutral.
- User-facing copy never says SMS.
- Gate after every task: `npx supabase db reset` then `.superpowers/sdd/gate.sh`. It runs typecheck, db, api, domain/packages and mobile, and must exit 0.

## Review Focus

1. The rename migration on staging data. Existing `sms_challenges` rows include `staff_step_up` purpose rows from before plan 12; they must migrate without a CHECK failure. Live challenges keep working across the rename.
2. A function body still naming `sms_challenges` or a renamed function fails only at call time. The catalog guard must scan `pg_proc.prosrc`, not just object names.
3. One phone that is both a registered member and an active staff member's phone. Desk approval must verify the account once, bind the member and leave the staff link to the operator.
4. A desk approval racing a code verification by another account for the same phone. Exactly one account ends with that verified phone.
5. A member whose desk request expired or was declined comes back. The app shows why and lets them open a new request.

---

### Task 1: Channel-neutral names; drop step-up remnants

**Files:**
- Create: `supabase/migrations/20261024000100_phone_challenges.sql`, `tests/integration/db/naming.test.ts`, `apps/api/test/naming.test.ts`
- Move: `apps/api/src/sms/*` → `apps/api/src/verification/*` (update every import)
- Modify: every TS file using the old names (`grep -rni sms apps/*/src packages/*/src tests apps/*/test`), `packages/booking-domain/src/errors.ts`, `apps/api/src/http/problem.ts`, `packages/strings/src/errors.ts`, the tests that set `staff_assurance`

**Name map (exact):**

| Old | New |
|---|---|
| table `app.sms_challenges`, plus each constraint, index, trigger and policy named `sms_challenges_*` | `app.phone_challenges`, `phone_challenges_*` |
| `app.sms_challenges_guard()` | `app.phone_challenges_guard()` |
| `app.sms_check_wait`, `app.sms_phone_check_wait`, `app.sms_issue_wait` | `app.code_check_wait`, `app.code_phone_check_wait`, `app.code_issue_wait` |
| any other `sms_` identifier (column, function, CHECK) | the `code_` prefix |
| error `SMS_UNAVAILABLE` (503) | `CODE_UNAVAILABLE` (503) |
| error `SMS_CHALLENGE_IMMUTABLE` (internal guard) | `CHALLENGE_IMMUTABLE` |
| TS `smsIssueFloorMs`, `smsSendDeadlineMs` | `codeIssueFloorMs`, `codeSendDeadlineMs` |

Other TS identifiers containing `sms`/`Sms`/`SMS` follow the same pattern.

**Removed:**
- column `app.session_access.staff_assurance` and its CHECK
- the `'staff_step_up'` challenge purpose: delete such rows first, then the narrower CHECK, plus any constraint naming step-up
- functions `app.account_staff_phone`, `app.account_staff_grants` (unused since D202)

Migration technique:
- `ALTER … RENAME` for every object.
- For every function whose current `prosrc` mentions an old name, `CREATE OR REPLACE` it with its current definition (`pg_get_functiondef` on a freshly reset local DB), with names substituted.
- `ALTER FUNCTION … RENAME` keeps grants. Re-check them in the exposure test.

**Interfaces:**
- Produces: the names above. Tasks 2–5 use only the new names.
- Mobile reads `CODE_UNAVAILABLE` where it read `SMS_UNAVAILABLE`, in `phone.tsx` and `useActions.ts`.

- [ ] **Step 1:** Write `tests/integration/db/naming.test.ts`, run it, and see it FAIL on `sms_challenges`. It asserts that no row matches `/sms|step_up|staff_assurance/i` in any of:
  - `pg_class.relname`, `pg_constraint.conname`, `pg_trigger.tgname`, `pg_policy.polname`
  - `pg_proc.proname` and `pg_proc.prosrc`
  - `information_schema.columns.column_name`
  - all of them for schema `app`
  - plus the CHECK definitions (`pg_get_constraintdef`)
- [ ] **Step 2:** Write `apps/api/test/naming.test.ts` and see it FAIL. It walks `apps/api/src`, `apps/mobile/src` and `packages/*/src`, and asserts that no file path or content matches `/sms|step.?up/i`. Its only allowlist entry is Task 4's `/me` compatibility line, which carries the marker comment `naming-guard: allow`.
- [ ] **Step 3:** Write the migration and the TS renames. Run `npx supabase db reset` and the gate; expect both guards GREEN and the whole gate green.
- [ ] **Step 4:** Commit: `refactor: channel-neutral verification names; drop step-up remnants`.

### Task 2: Staff desk verification (D203)

**Files:**
- Create: `supabase/migrations/20261024000200_desk_staff.sql`
- Modify:
  - `apps/api/src/routes/desk-verification.ts`
  - `packages/api-contract/src/{requests,responses}.ts`
  - `packages/api-client/src/client.ts`
  - `apps/mobile/src/app/desk-approvals.tsx`
  - `packages/strings/src/catalog.{en,he}.ts`
- Tests:
  - `tests/integration/db/desk-verification.test.ts`
  - `apps/api/test/desk-verification.test.ts`
  - `apps/mobile/test/screens/deskApprovals.test.tsx`

**Rules:**
- **Staff subject:** a `staff_members` row in the branch's organization with `phone_e164` = the request phone, `state = 'active'`, a live role grant in the acting branch, and `account_id IS NULL OR account_id = request account`.
- **Staff linked elsewhere:** a staff row with that phone linked to a different account makes approval answer `PHONE_ALREADY_BOUND`.
- **Request with no subject:** a request with neither a registered member nor a staff subject still answers `PHONE_NOT_REGISTERED`.
- **Approver:** a receptionist or manager with write access, as now.
- **No self-approval:** the request's `account_id` ≠ `app.ctx_account()`, otherwise `FORBIDDEN`. This is structurally unreachable today (acting staff have a verified phone), but it is enforced and tested.
- **Approval effect:**
  - set the account's verified phone (revision +1)
  - bind the member if there is a member subject (as now)
  - never set `staff_members.account_id`: linking stays an operator action, because desk approval must not grant staff powers
  - store the new `phone_proof_revision` on the request (new column `phone_proof_revision bigint`, set only when approved)
  - audit: the member path keeps `admission_events` `desk_bind`; the staff path writes `app.audit_log` with subject `staff_member` and action `desk_phone_verified` (extend that table's CHECKs if they restrict values)
- **Signatures:**
  - approve becomes `app.desk_request_approve(p_request uuid, p_member uuid, p_staff uuid)`. Each subject argument must equal what the list showed (NULL = none), else `VERSION_CONFLICT`. Drop the two-argument version.
  - `app.desk_requests_open()` adds the columns `staff_id uuid, staff_name text`.
- **API:**
  - `DeskApproveBody` = `{ member_id: ID | null, staff_id: ID | null }`, strict, at least one non-null; otherwise `VALIDATION_FAILED`.
  - `DeskRequestItem` gains `staff: {id, display_name} | null`.
- **Mobile:**
  - a row shows the member name, or the staff name with a "Staff" badge (`desk.staffBadge`: en "Staff", he "צוות"), or both
  - approve sends both ids as shown
  - `desk.noMember` becomes `desk.noMatch`: en "No member or staff with this phone"

- [ ] **Step 1:** Write the DB tests and see RED (unknown parameter/column):
  - staff-only phone approve sets the verified phone, no binding, an audit row, staff not linked
  - member+staff phone binds the member and verifies once
  - staff linked to another account → `PHONE_ALREADY_BOUND`
  - shown staff ≠ current → `VERSION_CONFLICT`
  - self-approval → `FORBIDDEN`
  - lists include `staff_id`/`staff_name`
- [ ] **Step 2:** Write the API and mobile tests and see RED:
  - list item `staff`
  - approve body validation
  - staff badge row
  - approve passes `staff_id`
- [ ] **Step 3:** Implement; gate green.
- [ ] **Step 4:** Commit: `feat: staff verify at the reception desk when WhatsApp is unavailable (D203)`.

### Task 3: Review minors, database side

**Files:**
- Create: `supabase/migrations/20261024000300_desk_minors.sql`
- Tests:
  - `tests/integration/db/desk-verification.test.ts`
  - new `tests/integration/db/phone-proven.test.ts`
  - `apps/api/test/desk-verification.test.ts`
  - `apps/api/test/me.test.ts` (or the actor test file)

- [ ] **Per-phone lock (minor 1).** `desk_request_approve` and `app.complete_phone_attach` take `pg_advisory_xact_lock(hashtextextended('phone:' || <phone>, 0))` before reading or writing the account phone. `complete_phone_attach` re-checks "held by another enabled account / live binding" under the lock and answers `PHONE_ALREADY_BOUND`.
  - Test: two connections, an approve for account A and an attach for account B on the same phone. Hold the first transaction and confirm via `pg_stat_activity` that the second waits, then commit. Exactly one of the two accounts has that phone and the other got `PHONE_ALREADY_BOUND`.
- [ ] **Expiry (minor 4).** An open request older than 24 hours counts as expired:
  - `desk_requests_open()` hides it
  - `desk_request_mine()` treats it as absent
  - approve and decline answer `DESK_REQUEST_CLOSED`
  - opening a new request withdraws it as now

  Store the window as a constant in the migration comment. Also, a successful `complete_phone_attach` sets the account's open request to `withdrawn`.
  - Tests: one per rule, with backdated `created_at`.
- [ ] **Withdraw truthfulness (minor 5).** `desk_request_withdraw` answers `DESK_REQUEST_CLOSED` when the account has no open request, including after a concurrent approve.
  - Tests: sequential, plus a two-connection approve-then-withdraw.
- [ ] **Phone proof (minor 6).** `app.account_phone_proven()` becomes: the session's revision is current, OR the account has an approved desk request whose `phone_proof_revision` equals the account's current revision and whose phone equals the verified phone.
  - This covers staff (Task 2) and members, and it replaces the binding clause.
  - A later same-phone code verify on another session leaves the account proven on that session; other sessions follow the normal rule.
  - New `phone-proven.test.ts` covers: code-verified session; desk-approved member on an old session; desk-approved staff on an old session; a phone change after desk approval makes the old session unproven; no session → `UNAUTHENTICATED`.
- [ ] **Declined result (minor 9c).** `desk_request_mine()` returns `{state:'open', …}` for an open request. It returns `{state:'declined', decided_at}` when the account's latest request was declined within the last 24 hours and none is open; otherwise null. `/me.desk_verification` passes `state` through.
- [ ] **Staff acting as member (minor 9a).** API test: a staff account whose verified phone mismatches its staff phone gets 200 on a member-role read (`/me` and one member route), but 403 `STAFF_PHONE_MISMATCH` on a staff route.
- [ ] Write each test first and see RED; implement; gate green. Commit: `fix: desk approval phone lock, request expiry, truthful withdraw, desk phone proof, declined state`.

### Task 4: Review minors, client side

**Files:**
- Modify:
  - `packages/api-client/src/client.ts`
  - `packages/api-contract/src/responses.ts`
  - `apps/api/src/routes/me.ts` (or where `/me` is built)
  - `apps/mobile/src/app/(onboarding)/desk-pending.tsx` and `phone.tsx`
  - `apps/mobile/src/app/desk-approvals.tsx`
  - `packages/strings/src/{catalog.en,catalog.he,errors}.ts`
- Tests: the matching client, api, mobile and strings tests.

- [ ] **Required role (minor 8).** The `role` argument of the staff desk client methods is required (no default). Typecheck is the RED for callers; add a client test asserting the request carries the given role.
- [ ] **Old builds (minor 2).** `/me` branches carry `staff_step_up_required: false` for pre-plan-12 builds. Mark the line `// naming-guard: allow — remove at the first store release (pre-plan-12 dev builds parse it)`. The contract does not declare it.
  - API test: each branch has `staff_step_up_required === false`.
- [ ] **Declined message (minor 9c).** When `/me.desk_verification.state === 'declined'`, the phone screen shows `deskPending.declined` above the code form: en "Reception declined your request. You can ask again at the desk." The desk option stays available.
  - Mobile test: declined state renders the message.
- [ ] **Neutral closed text (minor 7a).** `DESK_REQUEST_CLOSED` text becomes en "This request is no longer open." It reaches both members and staff. The staff list refreshes itself after that error.
- [ ] **Blank name (minor 7b).** A member or staff subject with an empty `display_name` shows `desk.noName`: en "Name not set". Mobile test.
- [ ] **D198 note (minor 9).** Recorded by Task 6 in the DECISIONS implementation notes; there is no code.
- [ ] Each test first, seen RED; gate green. Commit: `fix: required staff role, old-build /me field, declined and closed copy, unnamed subjects`.

### Task 5: Final Hebrew copy (D204)

**Files:**
- Modify: `packages/strings/src/catalog.he.ts`, `packages/strings/src/errors.ts`
- Tests: `packages/strings/test/strings.test.ts`
- Input: the research table at `C:\Users\HighL\AppData\Local\Temp\claude\C--dev-omnichannel-platform\825d6a33-853d-4dbb-9688-ccca775294bb\scratchpad\hebrew-copy-research.md`, reviewed by the controller. The controller appends the approved table to this task's brief before dispatch. Keys added by Tasks 2–4 get wording under the same conventions.

- [ ] **Step 1:** Add a strings test and see it FAIL: no line in `catalog.he.ts` or `errors.ts` contains `draft copy`.
- [ ] **Step 2:** Apply the approved wording key by key and remove every `// draft copy` marker. Keep the `{placeholders}` and the `g()` forms. Run the strings and mobile tests; the gate stays green.
- [ ] **Step 3:** Commit: `feat(strings): final Hebrew copy from app wording research (D204)`.

### Task 6: Decisions, docs, staging, PR (controller)

- [ ] **DECISIONS.md:**
  - D203: staff without WhatsApp verify at the desk; a receptionist or manager approves; never self; approval verifies the phone only and the staff link stays with the operator.
  - D204: Hebrew copy decided by Claude from research of leading Hebrew apps, at the user's request.
  - Implementation notes: the D198 cap covers staff (minor 9) and the renames.
- [ ] **Docs:** update `docs/pilot/AUTHENTICATION.md`, `docs/pilot/DATA_MODEL_AND_API.md` (renamed table and errors, desk staff fields, expiry, declined state) and `docs/INFRASTRUCTURE.md` if names appear. Add the WORKLOG handoff, STATUS and `FILE_MANIFEST.json`.
- [ ] **Final review:** an Opus whole-branch review, then one fix pass.
- [ ] **Push and PR:** push, open the PR with auto-merge, and wait for CI.
- [ ] **After merge, staging:**
  - `supabase db push --dry-run`, then push
  - `vercel deploy --prod` from `main`
  - smoke: configuration 200, `/me` 401
