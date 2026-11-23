# Staff in Several Branches (S03), Part 1: Per-Branch Sign-Out Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A manager's "sign out" ends a person's login to that one branch when the person also has another branch, and the way back into that branch is a fresh WhatsApp code (or that branch's reception approval), on every device.

**Architecture:** A marker row per (account, branch) records when the branch was signed out. Each session and each Windows device carries the time its last WhatsApp code (or reception approval) was proved; a PIN session copies its device's time. A branch is signed out for a session when that proof is not newer than the marker. The check sits in the two database helpers every branch request already passes (`app.actor_has_role`, `app.actor_member_id`), and the API names the refusal `BRANCH_SIGNED_OUT` (403). A person with no other usable branch keeps today's account-wide revoke, so the one-branch pilot behaves exactly as before.

**Tech Stack:** PostgreSQL (Supabase CLI stack), Hono API with Drizzle, Zod contract and OpenAPI, Vitest, Kotlin (Android), Electron with React DOM (Windows).

**Spec:** `docs/research/SLICE_2_UX_RESEARCH.md`, section S03 (lines 83-141), option 1, as changed by the user's answers below. This plan is part 1 of 2. Part 2 (the branch chooser, the "Switch branch" row in Settings, the last-used branch per device) gets its own plan after part 1 is on `main`; its outline is at the end.

## User decisions (2026-11-23, through AskUserQuestion)

1. After a branch manager signs a person out of one branch, the person needs a fresh WhatsApp code to get back into that branch, also on a phone or PC still signed in to another branch.
2. One chooser for every account with two or more usable branches (part 2).
3. A "Switch branch" row in Settings as well; switching keeps the other branches' sign-ins (part 2).
4. A reception approval reopens only its own branch.
5. Clients of two branches are not part of S03 (a later item).
6. Copy, approved as written (see Global Constraints).

Assistant rulings (not asked; recorded as such in D502): push stays account-level with per-branch suppression; a person with no other usable branch keeps the account-wide revoke; the refusal for a manager changing the number of a person who also works elsewhere is a later small PR; D370's theme switch across organizations is moot today (no per-organization theme column exists); when access is also off or the card is hidden, that refusal wins over `BRANCH_SIGNED_OUT`.

## Global Constraints

- Branch `feat/staff-several-branches`, from `main` at `8e9409c7`. Never `git add -A`; never add `docs/research/SLICE_2_UX_RESEARCH.md`.
- pnpm runs as `npx -y pnpm@12.4.1`. Only one job at a time may run `npx supabase db reset`; a task that does not own the migration never resets the database.
- New migration: `supabase/migrations/20261123000200_branch_sign_out.sql`. Never edit an earlier migration. Every replaced function is copied from its latest definition (table in Task 1) and keeps its signature, so no `DROP` and no new grants for it. `SECURITY DEFINER` functions set `search_path = ''` and schema-qualify everything.
- Times that are compared with each other (`signed_out_at`, `code_proved_at`) are `pg_catalog.clock_timestamp()` read after the account row lock is held, never `now()`.
- Lock order: the account row before the marker row, a session row or a device row. The migration header adds the line "3a. `account_branch_signouts`, right after the account row" to the order written in `20261108000100_pin_lock_order.sql`.
- Error code: `BRANCH_SIGNED_OUT`, HTTP 403.
- Copy, exact:
  - `BRANCH_SIGNED_OUT` Hebrew (the same text for all three forms of address): `נותקת מהסניף הזה. כדי להיכנס אליו שוב צריך קוד חדש בוואטסאפ.`
  - `BRANCH_SIGNED_OUT` English: `You were signed out of this branch. Signing in to it again takes a new WhatsApp code.`
  - `sessions.revoke`: he `ניתוק מהסניף בכל המכשירים`, en `Sign out of this branch on all devices`
  - `sessions.revokeConfirm`: he `לנתק את {name} מהסניף הזה בכל המכשירים? ניתן להיכנס שוב עם קוד בוואטסאפ או בקבלה.`, en `Sign {name} out of this branch on all devices? They can sign in again with a WhatsApp code or at reception.`
  - `sessions.revoked`: he `החיבור של {name} לסניף נותק בכל המכשירים.`, en `{name} was signed out of this branch on all devices.`
- No other new user-facing string without the user's approval. A task that needs one stops and reports it.
- Synthetic data only. No live WhatsApp, SMS or Meta message; tests use the existing fakes.
- Android changes are paired with the Windows app (D431).
- Docs are edited byte-preserving (several are mixed CRLF and LF); `docs/WORKLOG.md` is append-only; run `node scripts/update-manifest.mjs` after `git add` of docs.
- Commit messages end with `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>`.

## Review Focus

1. A PIN sign-in on a PC after the branch was signed out: the new PIN session must still be refused at that branch until a WhatsApp code is proved on that PC. (Task 1 test "a PIN session after the sign-out is still signed out".)
2. A code sign-in racing the revoke: whichever takes the account row second decides. A sign-in that started before the revoke but stamps after it gets in; one that stamped before it does not. (Task 1 race tests.)
3. The person's other branch: the same session keeps working there, before and after the sign-out, with no new code. (Task 1 and Task 2 tests.)
4. A person with one branch: the revoke is today's, to the row: sessions revoked, Windows devices revoked, push tokens revoked, no marker row. (Task 1 test; the existing revoke tests stay green unchanged.)
5. A session nobody stamped (a row from before the migration, or one registered by `app.register_session`): signed out at a marked branch, unaffected at every other branch. (Task 1 test.)

---

### Task 1: Database: marker, proof times, the check, the two revokes

Concurrency and security task.

**Files:**
- Create: `supabase/migrations/20261123000200_branch_sign_out.sql`
- Create: `tests/integration/db/branch-sign-out.test.ts`
- Modify (only where an existing assertion now needs the new columns or the per-branch case): `tests/integration/db/sliding-sessions.test.ts`, `desktop-pins.test.ts`, `desktop-devices.test.ts`, `desk-sign-in.test.ts`, `staff-branch-access.test.ts`, and the lock-order test file that holds the existing revoke races

**Latest definitions to copy from** (under `supabase/migrations/`; confirm each with a grep for `FUNCTION app.<name>(` before copying, a later file wins):

| Function | File and lines |
|---|---|
| `session_register_for` | `20261107000200_sign_in_accounts.sql:118` |
| `desktop_pin_complete`, `desktop_quick_complete`, `account_revoke_sessions` | `20261108000100_pin_lock_order.sql:177`, `:225`, `:270` |
| `desktop_device_issue`, `desktop_device_issue_for` | `20261107000500_desktop_pins.sql` (about `:236`) |
| `staff_sessions_revoke`, `member_sessions_revoke` | `20261107000300_sliding_sessions.sql:168`, `:214` |
| `actor_has_role` | `20261122000100_staff_branch_access.sql:63` |
| `actor_member_id`, `me_branches` | `20261122000400_phone_pools_per_branch.sql:350`, `:399` |
| `desk_sign_in_complete` | `20261107000400_desk_sign_in.sql:408` |

**Interfaces:**
- Produces, table `app.account_branch_signouts`: `id uuid PRIMARY KEY DEFAULT gen_random_uuid()`, `account_id uuid NOT NULL` (FK `app.app_accounts`), `organization_id uuid NOT NULL`, `branch_id uuid NOT NULL` (FK `(organization_id, branch_id)` to `app.branches (organization_id, id)`), `signed_out_at timestamptz NOT NULL`, `signed_out_by_staff_id uuid NULL`, `UNIQUE (account_id, branch_id)`, an index on the branch FK. Row security enabled and forced, no policy and no table grant for `app_api` or `app_worker`: only DEFINER functions reach it.
- Produces, columns: `code_proved_at timestamptz NULL` and `desk_branch_id uuid NULL` on `app.session_access` and on `app.desktop_devices`. No backfill: NULL means "no proof newer than any marker".
- Produces, functions:
  - `app.session_branch_signed_out(p_session uuid, p_branch uuid) RETURNS boolean`, STABLE DEFINER, no grant. True when a marker exists for the session's account and `p_branch` and the session's `code_proved_at` is NULL, or `<= signed_out_at`, or its `desk_branch_id` is not NULL and differs from `p_branch`.
  - `app.actor_branch_signed_out() RETURNS boolean` = the above for `app.ctx_session()`, `app.ctx_branch()`; EXECUTE to `app_api`.
  - `app.account_has_other_branch(p_account uuid, p_branch uuid) RETURNS boolean`, STABLE DEFINER, no grant. True when the account has, in a branch other than `p_branch`, a staff row with a live `can_read` grant whose access is on (`app.staff_access_on`), or a live member binding to a card that is not hidden.
  - `app.account_branch_signed_in(p_account uuid, p_branch uuid) RETURNS boolean`, STABLE DEFINER, EXECUTE to `app_worker`. True when no marker exists for the pair, or some `valid` session of the account in the account's current security epoch is not signed out of `p_branch`.
- Produces, behaviour of replaced functions:
  - `session_register_for`: after its account `FOR SHARE`, the inserted row gets `code_proved_at = clock_timestamp()` for proofs `'code'`, `'desktop_code'` and `'desk'`, NULL for `'pin'`; `desk_branch_id` stays NULL here.
  - `desk_sign_in_complete`: after its register call, sets the session's `desk_branch_id` to the request's branch.
  - `desktop_pin_complete`: after its register call, copies the device's `code_proved_at` and `desk_branch_id` onto the new session row.
  - `desktop_quick_complete`: its device UPDATE also sets `code_proved_at = clock_timestamp()`, `desk_branch_id = NULL`.
  - `desktop_device_issue` and `desktop_device_issue_for`: the new device row copies the issuing session's two values.
  - `staff_sessions_revoke`, `member_sessions_revoke`: all existing checks and the audit row stay. With an account: take the account row `FOR UPDATE`; if `app.account_has_other_branch(v_account, v_branch)`, upsert the marker (`signed_out_at = clock_timestamp()`, `signed_out_by_staff_id = app.actor_staff_id()`) and answer `revoked_sessions` = the account's `valid` sessions, `revoked_devices` = 0; otherwise call `app.account_revoke_sessions` as today. The audit row's `after_redacted` gains `"scope": "branch"` or `"scope": "account"`; the returned JSON keeps exactly today's two keys.
  - `actor_has_role`, `actor_member_id`: add `AND NOT app.actor_branch_signed_out()` beside `app.actor_session_ok()`. `actor_session_ok` itself is not changed (account routes use it).
  - `me_branches`: each entry gains `branch_name_he`, `branch_name_en` (from `app.branches`, as stored, null allowed where the column allows it) and `signed_out` (`app.session_branch_signed_out(v_session, branch)`). A signed-out branch is still listed with its roles.
- Any other path that proves a code on an existing session (`mark_session_assured`, the phone attach, `app.register_session`) is left unstamped. The report says, for each, what it does today.

- [ ] **Step 1: Write the failing tests** in `tests/integration/db/branch-sign-out.test.ts`, with the helpers the neighbouring files use (`sliding-sessions.test.ts`, `desktop-pins.test.ts`, `staff-branch-access.test.ts`). The world: one organization, branches A and B, a staff member with a live grant in both, a manager in each. Test names and what each asserts:
  - `a person with one branch: the revoke is account-wide as before` : sessions `revoked`, devices revoked, push tokens revoked, zero rows in `account_branch_signouts`, audit scope `account`.
  - `a person with two branches: the revoke marks the branch and keeps the session` : one marker row for (account, A), the session row still `valid`, `actor_has_role` false at A and true at B for the same session, answer `{revoked_sessions: n, revoked_devices: 0}`, device rows and push tokens untouched, audit scope `branch`.
  - `a second revoke moves the marker forward` : one row, a later `signed_out_at`.
  - `a new code session after the sign-out gets in` : a session registered with proof `'code'` after the marker has `actor_has_role` true at A.
  - `a PIN session after the sign-out is still signed out` : device proved before the marker, `desktop_pin_complete` after it: false at A, true at B.
  - `a quick code on the PC reopens the branch for later PIN sessions` : `desktop_quick_complete` after the marker, then a PIN session: true at A.
  - `a new device copies its session's proof` : `desktop_device_issue_for` from a code session after the marker, then a PIN session on it: true at A.
  - `a reception approval reopens only its own branch` : markers for A and B (the person has a third usable branch C, or the markers are written by owner SQL); a desk session with `desk_branch_id = A` is true at A and false at B; a WhatsApp code session is true at both.
  - `an unstamped session is signed out only at the marked branch` : `code_proved_at` NULL: false at A, true at B.
  - `a member who is staff elsewhere: member_sessions_revoke marks the branch` : `actor_member_id` NULL at A afterwards, the staff role at B still works.
  - `a hidden card elsewhere does not count as another branch` : the only other tie is a binding to a hidden card: account-wide revoke.
  - `a branch whose access is off does not count as another branch` : account-wide revoke.
  - `me_branches lists a signed-out branch with signed_out true and its names` : both branches listed, `signed_out` true at A and false at B, names equal to the `app.branches` values.
  - `account_branch_signed_in follows the sessions` : true with no marker; false after the marker; true again once a new code session exists; `app_worker` can execute it and `app_api` cannot read the table.
  - `the marker table is closed to app_api` : a direct select as `app_api` returns a permission error.
  - Races, in the file that holds the existing revoke races, with the existing parking helpers: `revoke waits for a PIN sign-in that holds the account row, and that session is signed out`; `a code sign-in waiting behind the revoke gets in`; `a quick code waiting behind the revoke reopens the branch`.
- [ ] **Step 2: Run them and see them fail** : `npx supabase db reset >/dev/null 2>&1; npx vitest run --project db tests/integration/db/branch-sign-out.test.ts` (use the project name the neighbouring files run under). Expected: failures naming the missing table or function.
- [ ] **Step 3: Write the migration** as specified under Interfaces, with the lock-order header.
- [ ] **Step 4: Run the database suite** : `npx supabase db reset >/dev/null 2>&1` then the whole db project. Expected: all pass, including every existing revoke, PIN, device and desk test (changed only where listed under Files).
- [ ] **Step 5: Commit** : the migration and the test files, message `feat(db): per-branch sign-out marker and code-proof times (S03)`.

### Task 2: API, error code, strings, contract

Security task (refusal order). Depends on Task 1. Does not reset the database.

**Files:**
- Modify: `packages/booking-domain/src/errors.ts`, `packages/booking-domain/test/errors.test.ts` (code count 126 to 127)
- Modify: `packages/strings/src/errors.ts`, `packages/strings/src/catalog.he.ts` (`:1043-1045`), `packages/strings/src/catalog.en.ts` (`:869-871`)
- Modify: `apps/api/src/auth/session.ts` (`roleRefusal`), `apps/api/src/routes/me.ts`, `packages/api-contract/src/responses.ts` (`MeBranch`)
- Regenerate: `openapi:generate`, `openapi:kotlin`, `strings:kotlin`
- Test: `apps/api/test/sessions.test.ts`, `me.test.ts`, `staff-access.test.ts`, `desktop-pin.test.ts`, `desktop-auth.test.ts`

**Interfaces:**
- Consumes: `app.actor_branch_signed_out()`, the new `me_branches` keys, the revoke behaviour of Task 1.
- Produces: `BRANCH_SIGNED_OUT: 403` beside `STAFF_ACCESS_OFF`; `MeBranch` gains `branch_name_he: string | null`, `branch_name_en: string | null` (nullability as `branchProjection` in `booking-read.ts` has it) and `signed_out: boolean` (optional in the schema, default false, as `staff_access_off` is); the Kotlin models and the Android strings regenerated.
- `roleRefusal` answers `BRANCH_SIGNED_OUT` only when the marker is the only reason: for a staff role after `STAFF_ACCESS_OFF`, `PHONE_NOT_VERIFIED` and `STAFF_PHONE_MISMATCH` have been ruled out and a live grant exists; for `member` after `MEMBER_NOW_STAFF` has been ruled out and a live binding to a visible card exists. Everything else keeps today's code.
- An account-level route that returns one branch's data (check the notification inbox and any other route that is not under a branch claim) leaves out a branch that is signed out for the session. The report lists the routes checked.

- [ ] **Step 1: Write the failing tests**:
  - `sessions.test.ts`: `a manager's sign-out of a two-branch staff member: 403 BRANCH_SIGNED_OUT at this branch, 200 at the other, same token`; `after a new code sign-in the branch opens again`; `a one-branch staff member is signed out everywhere (SESSION_REVOKED), as before`; `access off wins over the sign-out (STAFF_ACCESS_OFF)`; `the answer of the revoke route has only revoked_sessions and revoked_devices`.
  - `me.test.ts`: `/me lists the signed-out branch with signed_out true and both names`; `signed_out is false without a marker`.
  - `desktop-pin.test.ts` or `desktop-auth.test.ts`: `a PIN sign-in after the sign-out: BRANCH_SIGNED_OUT at that branch; after a quick code on the PC a PIN sign-in gets in`.
  - `errors.test.ts`: the count.
- [ ] **Step 2: Run them and see them fail** : `npx vitest run --project api apps/api/test/sessions.test.ts apps/api/test/me.test.ts`.
- [ ] **Step 3: Implement** the code, the strings (exact copy from Global Constraints), `roleRefusal`, the contract, then regenerate.
- [ ] **Step 4: Run** `npx -y pnpm@12.4.1 typecheck` and the api and domain projects. Expected: all pass; any test that pinned the old `sessions.*` English or Hebrew text is updated to the new text.
- [ ] **Step 5: Commit** : `feat(api): BRANCH_SIGNED_OUT, /me signed_out and branch names, revoke copy (S03)`.

### Task 3: Push worker

Security task. Depends on Task 1; runs beside Task 2. Does not reset the database.

**Files:**
- Modify: `apps/api/src/worker/push.ts` (`plan()` beside the access-off skip near `:75`; the send-time recheck `:260-334`)
- Test: `apps/api/test/worker-push.test.ts`

**Interfaces:**
- Consumes: `app.account_branch_signed_in(p_account uuid, p_branch uuid)`.
- Produces: a notice of a branch the account is signed out of is not sent; the suppression reason is `branch_signed_out`, at plan time and again at send time.

- [ ] **Step 1: Write the failing tests** : `a notice of a signed-out branch is not pushed`; `the same account's notice of its other branch is pushed`; `signed out between planning and sending: suppressed with branch_signed_out`; `after a new code sign-in the branch's notices are pushed again`.
- [ ] **Step 2: Run and see them fail.** `npx vitest run --project api apps/api/test/worker-push.test.ts`
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run the file again.** Expected: all pass.
- [ ] **Step 5: Commit** : `feat(worker): no push for a branch the account is signed out of (S03)`.

### Task 4: Both apps on today's fixed branch

Two workers in parallel (Android, Windows), after Task 2. No layout change and no new string: the message is the `BRANCH_SIGNED_OUT` error text, shown where each app already shows a sign-in message.

**Android files:** `apps/android/app/src/main/kotlin/dev/omni/pilot/auth/SessionEnd.kt`, `auth/AuthRepository.kt` (`onProblem` near `:137`), `gate/GateViewModel.kt`; tests `SessionEndTest`, `AuthRepositoryTest`, `GateViewModelTest`.
- Behaviour: `BRANCH_SIGNED_OUT` on any request, or `/me` showing `signed_out` for the app's branch, runs the person's own sign-out (the remembered card stays, `onboarding/ForgetOnSessionEnd.kt`) and the sign-in screen shows the `BRANCH_SIGNED_OUT` text. Tapping the card sends a code as today (D455). It is not treated as `SESSION_REVOKED` (the card is not forgotten).
- Tests: `BRANCH_SIGNED_OUT ends the session by the person's own sign-out and keeps the remembered card`; `the sign-in screen shows the BRANCH_SIGNED_OUT text`; `/me with signed_out for the app's branch does the same`; `SESSION_REVOKED still forgets as before`.
- Verify: `bash scripts/android-gate.sh`, expected `android: tests ok` and the drift, models and strings checks ok.

**Windows files:** `apps/desktop/src/main/auth.ts` (`establish` `:171-221`, the problem handling near `:187`), `apps/desktop/src/shared/bridge.ts` if a new end reason is needed, the renderer sign-in screen that shows end reasons; tests `apps/desktop/test/main/auth.test.ts` and the renderer test of that screen.
- Behaviour: after a PIN sign-in, `/me` with `signed_out` for the app's branch (or a later `BRANCH_SIGNED_OUT`) ends the session with the `BRANCH_SIGNED_OUT` text, keeps the device, the PIN and the remembered person, and that person's next sign-in on this PC goes through the existing WhatsApp code step (`quickStart`, `quickVerify`, `auth.ts:657-708`) instead of the PIN. After the code the PIN works again. Device revoke is never called for this.
- Tests: `signed_out at the branch after a PIN sign-in: the session ends with the BRANCH_SIGNED_OUT text, the device and the remembered entry stay`; `the next sign-in of that person asks for a WhatsApp code`; `after the code, establish succeeds`; `SESSION_REVOKED still ends as before`.
- Verify: `npx -y pnpm@12.4.1 typecheck` and the desktop project.

- [ ] **Step 1 (each app): the failing tests above.**
- [ ] **Step 2: see them fail.**
- [ ] **Step 3: implement.**
- [ ] **Step 4: the verification commands above.**
- [ ] **Step 5: commit**, one commit per app: `feat(android): BRANCH_SIGNED_OUT asks for a new code (S03)`, `feat(desktop): BRANCH_SIGNED_OUT asks for a new code (S03)`.

### Task 5: Docs

**Files:** `docs/DECISIONS.md` (row D502 after D501: per-branch sign-out; the user decisions and the assistant rulings above, each labelled; notes that D377 and D384 now end one branch's login when the person has another branch), `docs/DATABASE.md`, `docs/API.md`, `docs/PERMISSIONS.md` (only if it describes the revoke), `docs/pilot/AUTHENTICATION.md`, `docs/STATUS.md` (one line), `docs/WORKLOG.md` (appended handoff in the `docs/COLLABORATION.md` format, with what was not paired and why), `FILE_MANIFEST.json`.

- [ ] **Step 1:** edit the documents byte-preserving; no rewrite of historical rows beyond a "revised by D502" note where the project already uses that form.
- [ ] **Step 2:** `git add` the docs, `node scripts/update-manifest.mjs`, `git add FILE_MANIFEST.json`.
- [ ] **Step 3:** commit `docs: D502 per-branch sign-out (S03 part 1)`.

### Final verification

- [ ] `npx supabase db reset >/dev/null 2>&1` then `GATE_ANDROID=1 bash scripts/gate.sh`: exit 0, with the counts quoted in the handoff.

---

## Part 2 outline (its own plan after part 1 merges)

- A shared `branchOptions(me, { staffOnly })` helper in client-core beside `rolesAt`, mirrored in Kotlin.
- Android: a per-device store of the chosen branch (last-used per account); a `ChooseBranch` gate state between Pending and Details; every reader of `BuildInfo.pilotBranchId` reads the chosen branch; retained models keyed by branch; the "Switch branch" row in Settings; a push tap for another usable branch switches first; a branch with access off greyed; a signed-out branch offers "send a code".
- Windows: `currentBranchId` in the main process with `chooseBranch`; the chooser after the PIN or code step with the last-used branch preselected (remembered per person per PC); the bridge exposes `branch.current/choose/onChange`; the query cache cleared on a switch; the poller restarted.
- Decisions to revise there: D408 (any staff member with several branches chooses one), D499 and D500 (go to the chooser instead of ending the session when another branch is usable), D452, D456, D457, D459.
- New strings (chooser title, rows, "needs a new code", "Switch branch") go to the user for approval before that plan is written. The D499 confirmation text ("signed out on every device") is checked against the new behaviour then.
