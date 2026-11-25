# Staff phone change by Save, the "not verified" marker and rank privacy (S07, D513, D516) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** In the staff card's edit mode the phone number is a field saved by Save in both apps; a changed number signs the person out at once; one marker "לא מאומת" replaces "not signed in yet"; and a manager no longer receives the email, home address and birth date of a person who outranks them in the acting branch.

**Architecture:** The number change keeps its one server path, `POST /branches/{branch_id}/recoveries` (`app.account_recover`), which already moves the number and signs the person out; it learns that the ID tick is not needed for a staff member with no account. The staff list answer gains `phone_verified` and `details_hidden` from the definer function that already feeds it. Both apps add the phone to the shared person form (`usePersonForm.ts`, `EditNamesModel.kt`) as a third call after names and details, with a question window on Save.

**Tech Stack:** PostgreSQL (Supabase CLI stack), Hono + Drizzle, Zod contract with generated OpenAPI and Kotlin models, React DOM (Electron renderer, Vitest), Kotlin + Jetpack Compose (Robolectric).

**Spec:** `docs/DECISIONS.md` rows D513 (with its note of 2026-11-25 on the three answers below) and D516; D512 (the card and edit mode this grows from), D378 and D203 (ID check), D377 (sign-out), D408 (branch isolation), D499 (access), D506 (the database keeps staff contact from the API's role), D431 (pairing).

## Global Constraints

- D513a: saving a new number sends no WhatsApp code and no message; there is no "send again" button.
- D513b: a person whose number changes is signed out when it changes, members and staff alike. The server does this today (`app.account_recover` step 9); this plan adds the missing tests and changes nothing in that step.
- D513c: one marker, "לא מאומת" (English "Not verified"), on the small row and by the phone field, for a person added and never signed in and for a changed number not verified yet. It replaces the "not signed in yet" line (`staff.invited`).
- User, 2026-11-25 ("A question on Save"): the card shows no tick. Pressing Save with a changed number opens a small window with the warning and the tick "בדקתי תעודה מזהה במקום"; its confirm stays off until the tick is on.
- User, 2026-11-25 ("No typed reason"): the manager types no reason on the staff card. The apps send the fixed reason `staff_card`.
- User, 2026-11-25 ("No tick before first sign-in"): for a person with no account the number is corrected like a plain field, with no question window and no tick. The server decides who has an account; the apps follow it.
- D516: for a person one of whose roles in the acting branch ranks above the viewer's acting role (`app.role_rank`), the server leaves out `email`, `home_address` and `birth_date`. Roles in other branches never count. It is not the edit rule `app.staff_outranks_actor`. The viewer's own row is never hidden. Names, roles, phone, access, gender, start date and branches stay. A client record is not covered.
- Who changes a number: holders of `accounts.recover`, never on their own row, never for a person the edit rule refuses. Gates follow permissions, never role names (D335).
- Phone numbers, emails, addresses, codes and tokens never reach a log, an error text or a test failure message.
- Never edit a migration that is on `main`; new files are numbered after `20261125000300`. `SECURITY DEFINER` functions set `search_path = ''` and schema-qualify everything. A changed signature means `DROP FUNCTION` and re-issued `REVOKE`/`GRANT`. Errors are bare codes. Lock order on the phone paths is unchanged (`.claude/rules/migrations.md`).
- Never edit generated files (`apps/android/.../api/model/**`, `.../strings/Generated.kt`, `packages/api-contract/openapi.json`, the manifest): regenerate with `npx -y pnpm@12.4.1 openapi:generate`, `openapi:kotlin`, `strings:kotlin`.
- Yellow is never text on white (D143/D144). Load the `frontend-design` skill before any styling or layout change in `apps/desktop` or `apps/android`.
- Hebrew: no existing copy is reworded. New Hebrew strings are drafts for the user's check (D319), listed in the WORKLOG entry. "לא מאומת" is the user's own wording.
- Tests first: every behaviour test is seen failing before the code that makes it pass.
- Commands: `npx -y pnpm@12.4.1 typecheck`; `test:db`, `test:api`, `test:desktop`; `bash scripts/android-gate.sh` (one run at a time); `bash scripts/gate.sh` (resets the local database: one job at a time).

## Decisions taken in this plan (Claude's rulings, for the user to confirm)

1. **One server path.** The staff card calls the existing recoveries route. No phone key is added to `PATCH .../staff/{id}/details`: the number change has its own locks, refusals and sign-out, and a second path would have to repeat them.
2. **Save order: names, details, then the number.** The number goes last because it signs the person out and because it is the call most likely to be refused. When it is refused, names and details that were sent stay saved, edit mode stays open with the error by the phone field, and the list is read again.
3. **The tick rule lives on the server.** `id_checked` becomes a boolean. `false` is accepted only for a staff subject when no account is involved; otherwise the answer is 409 `ID_CHECK_REQUIRED` and nothing changes. A member subject always needs `true`. The apps ask the question when the row's `state` is not `invited`; if the server still answers `ID_CHECK_REQUIRED` (the person signed in meanwhile), the app opens the question and sends again with a new idempotency key.
4. **`phone_verified`.** True when the person's account holds this same number as its verified phone. False for a person never signed in and for a changed number until the next sign-in. The marker shows when it is `false`.
5. **`details_hidden`.** The hidden rows carry `details_hidden: true` and no `email`, `home_address`, `birth_date` keys; other rows carry no `details_hidden` key. Kotlin models cannot tell an absent key from a null, so the flag is how the phone app knows to draw no row for the three fields. It is computed only from roles of the acting branch, which the row already shows, so it tells the viewer nothing new.
6. **Audit rows of a hidden person.** `audit_log_select` stops showing `staff.details` rows whose subject is hidden from the actor, the whole row. No route reads the audit log today; this keeps the database side of D506 in step.
7. **The phone app's number-change window leaves the staff card.** `RecoveryDialog` stays for members. The Windows app gets the number change for staff here; a member's number change on Windows is not part of this plan (named as not paired).
8. **A number that differs only in spelling is not a change.** The field compares the normalized E.164 value with the row's.
9. **After a saved number the note is the existing `recovery.done` text**, not "Details saved", because it tells the manager what the person must do next.

## Review Focus

- The person signs in for the first time between the list read and Save: no tick was asked, the server answers `ID_CHECK_REQUIRED`, nothing is changed, and the app asks the question (Task 1 DB test; Tasks 3 and 4 app test).
- The new number already belongs to someone (staff, member, or an account's verified phone): the error shows by the phone field, edit mode stays, typed text is kept, names and details already sent stay saved (Tasks 3 and 4).
- The number is retyped with spaces, dashes or as `05X…` and is the same number: Save stays off and no question opens (Tasks 3 and 4).
- A staff member with no account whose old number is also a member record that has an account: the tick is required, because an account is signed out (Task 1 DB test).
- A viewer acting in a lower role opens a person holding a higher role in another branch only: nothing is hidden and no flag is sent (Task 2 DB and API tests).

---

### Task 1: The ID tick becomes optional for a staff member with no account; sign-out tests

**Files:**
- Create: `supabase/migrations/20261125000400_recover_without_id_tick.sql`
- Modify: `packages/api-contract/src/requests.ts` (`RecoveryBody`), `apps/api/src/routes/recoveries.ts`, `packages/booking-domain/src/errors.ts`, `packages/strings/src/errors.ts` (both halves), generated OpenAPI and Kotlin models, `apps/android/.../accounts/RecoveryModel.kt` only if the regenerated `RecoveryBody` no longer compiles
- Test: `tests/integration/db/account-recovery.test.ts`, `apps/api/test/recoveries.test.ts`

**Interfaces:**
- Produces: `app.account_recover(p_member uuid, p_staff uuid, p_new_phone text, p_reason text, p_id_checked boolean) RETURNS jsonb` (the four-argument function is dropped; `REVOKE ALL … FROM PUBLIC`, `GRANT EXECUTE … TO app_api` re-issued). `RecoveryBody.id_checked: boolean`. Error code `ID_CHECK_REQUIRED` → 409, Hebrew draft "יש לאשר בדיקת תעודה מזהה לפני שינוי המספר.", English "Confirm the ID check before changing the number."

- [ ] **Step 1: DB tests, seen failing.** In `account-recovery.test.ts`:
  - `a staff member with no account moves to the new number without the ID tick`: `p_id_checked = false`, result `state = 'completed'`, `staff_members.phone_e164` is the new number, the `recovery_requests` row has `id_check_attested = false`.
  - `without the ID tick a staff member who has an account is refused and nothing moves`: expects `ID_CHECK_REQUIRED`; phone, sessions and `verified_phone_e164` unchanged.
  - `without the ID tick a member is always refused`: member subject with and without an account, `ID_CHECK_REQUIRED`.
  - `a staff member with no account whose number is a member record with an account needs the tick`: `ID_CHECK_REQUIRED`.
  - Existing calls gain `true` as the fifth argument and keep passing.
- [ ] **Step 2: The migration.** `DROP FUNCTION app.account_recover(uuid, uuid, text, text)`; recreate it from the body in `20261108000300_recovery_both_records.sql` with exactly three changes: the fifth parameter; after the refusals of step 5 and before any write, `IF NOT COALESCE(p_id_checked, false) AND (p_member IS NOT NULL OR v_account IS NOT NULL) THEN RAISE EXCEPTION 'ID_CHECK_REQUIRED'`; the insert stores `id_check_attested = COALESCE(p_id_checked, false)`. Replace `recovery_requests_attested` with `CHECK (id_check_attested OR old_account_id IS NULL)` (a staff member with no account may share the number with a member record that has no account either; both records move and the row then carries both ids). The file's header says which three lines differ from the copied body.
- [ ] **Step 3: Contract and route.** `id_checked: z.boolean()`, with the existing refine extended: a body with `member_id` and `id_checked: false` is `INVALID_REQUEST`. The route passes `body.id_checked` as the fifth argument. Add the error code and its two texts. Regenerate OpenAPI and Kotlin models.
- [ ] **Step 4: API tests, seen failing first where they assert new behaviour.** In `recoveries.test.ts`:
  - `a staff number change without the tick is 409 ID_CHECK_REQUIRED when the person has signed in, and 201 when they never have`.
  - `after a number change the staff member's session is refused` and `after a number change the member's session is refused`: a request with the old session after the 201 answers 401 (D513b; these two may pass at once, which is the point: say so in the report).
- [ ] **Step 5: Run** `npx supabase db reset >/dev/null 2>&1; npx -y pnpm@12.4.1 test:db; npx -y pnpm@12.4.1 test:api; npx -y pnpm@12.4.1 typecheck`. Expected: all pass.
- [ ] **Step 6: Commit** `feat(api): a staff number is corrected without the ID tick before the first sign-in (S07, D513)`.

### Task 2: `phone_verified` and `details_hidden` on the staff row; strings

**Files:**
- Create: `supabase/migrations/20261125000500_staff_row_verified_hidden.sql`
- Modify: `packages/api-contract/src/staff.ts` (`StaffRow`), `apps/api/src/staff/admin.ts` (`RowSet`, `loadRows`), `packages/strings/src/catalog.he.ts`, `catalog.en.ts`, generated OpenAPI, Kotlin models and `Generated.kt`
- Test: a new `tests/integration/db/staff-row-hidden.test.ts`, `apps/api/test/staff-admin.test.ts`

**Interfaces:**
- Produces: `app.staff_details_hidden(p_staff uuid) RETURNS boolean` (STABLE, SECURITY DEFINER, executable by `app_api`): true when `p_staff` is not `app.actor_staff_id()` and holds a live grant in `app.ctx_org()` and `app.ctx_branch()` whose `app.role_rank` is above `app.role_rank(app.ctx_role())`.
- Produces: `app.staff_admin_contacts()` returning `(staff_id uuid, email text, home_address jsonb, birth_date date, started_on date, phone_verified boolean, details_hidden boolean)`; `email`, `home_address`, `birth_date` are null when `details_hidden`.
- Produces: `StaffRow.phone_verified?: boolean` (always sent by this server) and `StaffRow.details_hidden?: true` (sent only when hidden; then `email`, `home_address`, `birth_date` are absent from the document).
- Produces: string key `staff.unverified` = "לא מאומת" / "Not verified".

- [ ] **Step 1: DB tests, seen failing.** `staff-row-hidden.test.ts`, each as an acting `staff.admin` through `asApi`:
  - `a vice manager gets no email, address or birth date of the branch manager, and gets the start date`.
  - `a branch manager gets a second branch manager's details` (a peer is not hidden).
  - `a role held only in another branch hides nothing`.
  - `a higher role whose access is off still hides`.
  - `the viewer's own row is never hidden`.
  - `phone_verified is false with no account, true when the account's verified phone is this number, false after a number change`.
  - `a staff.details audit row of a hidden person is not selected, and one of a visible person is`.
- [ ] **Step 2: The migration.** `app.staff_details_hidden`; `DROP FUNCTION app.staff_admin_contacts()` and recreate with the two columns and its `REVOKE`/`GRANT`; replace the policy `audit_log_select` from `20261124000200_staff_contact_barrier.sql` adding `AND NOT app.staff_details_hidden(subject_id)` inside its `staff.details` branch.
- [ ] **Step 3: API tests, seen failing.** In `staff-admin.test.ts`: `the list leaves the three keys out and sets details_hidden for a person who outranks the viewer here` (asserts with `not.toHaveProperty` for each key and `phone_verified` present); `a row that is not hidden has no details_hidden key`; `the row read after a write follows the same rule`.
- [ ] **Step 4: Contract and `loadRows`.** Add the two fields; `loadRows` selects `sc.phone_verified, sc.details_hidden` and builds the row without the three keys when hidden. Add `staff.unverified` to both catalogs. Regenerate OpenAPI, Kotlin models and Kotlin strings.
- [ ] **Step 5: Run** the three commands of Task 1 Step 5 plus `npx -y pnpm@12.4.1 test`. Expected: all pass.
- [ ] **Step 6: Commit** `feat(api): the staff row says whether the phone is verified and hides a higher-ranked person's details (D513, D516)`.

### Task 3: Windows — the phone as a field, the question on Save, the marker, hidden rows

**Files:**
- Modify: `apps/desktop/src/renderer/members/usePersonForm.ts`, `staff/StaffPage.tsx`, `staff/StaffPanel.tsx`, `staff/api.ts`, `apps/desktop/src/shared/bridge.ts` (the allowed call names), `staff/staff.css`
- Create: `apps/desktop/src/renderer/staff/PhoneChangeDialog.tsx`
- Test: `apps/desktop/test/renderer/staff/editMode.test.tsx`, `staff.test.tsx`

**Interfaces:**
- Consumes: `recoverAccount(branchId, {member_id: null, staff_id, new_phone_e164, id_checked, reason: 'staff_card'}, role, m)` from `@omni/api-client`; `StaffRow.phone_verified`, `StaffRow.details_hidden`; `ID_CHECK_REQUIRED`; `normalizePhone` (`renderer/auth/support.ts`); keys `staff.unverified`, `staff.phone`, `recovery.title`, `recovery.body`, `recovery.idChecked`, `recovery.done`.

- [ ] **Step 1: Tests, seen failing** (`editMode.test.tsx` unless noted):
  - `the phone is an input in edit mode for a holder of accounts.recover, and text on the own row and without the permission`.
  - `the same number typed with dashes or as 05X leaves Save off`.
  - `a number that is not a phone shows the phone error and sends nothing`.
  - `Save with a changed number of a signed-in person opens the question; its confirm is off until the tick is on; confirming sends names, details, then the number with id_checked true and the reason staff_card`.
  - `Save with a changed number of a person who never signed in sends id_checked false and opens no question`.
  - `ID_CHECK_REQUIRED opens the question and the second send carries a new idempotency key`.
  - `a refused number keeps edit mode, the typed number and the error by the field, and the list is read again`.
  - `after a saved number the note is recovery.done with the name`.
  - `an untouched phone follows the person when the row is read again`.
  - `staff.test.tsx`: `a row with phone_verified false shows Not verified on the row and by the phone field, and no "not signed in yet"`; `a row with details_hidden draws no email, address or birth date field`.
- [ ] **Step 2: Implement.** The phone joins `Values`, the follow block, `dirty` and `restart` in `usePersonForm.ts`; `submit` sends it last. `PhoneChangeDialog` is built on `ui/ConfirmDialog` with the checkbox in its body. The marker is a small tag beside the value; the `.st-invited` spans go.
- [ ] **Step 3: Run** `npx -y pnpm@12.4.1 typecheck; npx -y pnpm@12.4.1 test:desktop`. Expected: all pass.
- [ ] **Step 4: Commit** `feat(desktop): the staff phone is saved by Save, with the not-verified marker (S07, D513, D516)`.

### Task 4: Phone app — the same

**Files:**
- Modify: `apps/android/app/src/main/kotlin/dev/omni/pilot/members/EditNamesModel.kt`, `staff/StaffListModel.kt`, `staff/StaffPanel.kt`, `staff/StaffViews.kt`, `staff/StaffScreen.kt`
- Create: `apps/android/app/src/main/kotlin/dev/omni/pilot/staff/PhoneChangeDialog.kt`
- Test: `apps/android/app/src/test/kotlin/dev/omni/pilot/staff/StaffScreenTest.kt`, `members/EditNamesModelTest.kt`

**Interfaces:**
- Consumes: `ApiClient.recoverAccount(branchId, role, RecoveryBody, Mutation)`; `StaffRow.phone_verified`, `StaffRow.details_hidden`; `normalizePhone` (`onboarding/Phone.kt`); `K.STAFF_UNVERIFIED` and the `recovery.*` keys.

- [ ] **Step 1: Tests, seen failing.** The eleven behaviours of Task 3 Step 1 under the same titles, with the tags `staff-phone` (the input), `staff-unverified` (the marker), `phone-change-dialog`, `phone-change-id-checked`, `phone-change-confirm`; plus `the number-change button and its window are gone from the staff card`, and in `EditNamesModelTest`: `the member subject has no phone and sends no recovery`.
- [ ] **Step 2: Implement.** The staff subject carries the phone; `Opened`, `follow`, `isDirty` and `sendEdit` learn it (key `"$key:phone"`). Remove `staff-recover`, `EditControls.onRecover`, `AccountWindow.Recover` for staff and `StaffListModel.recoveryWindow`; `mayRecover` stays as the rule for the field. Android Back while the question is open closes the question only.
- [ ] **Step 3: Run** `bash scripts/android-gate.sh`. Expected: exit 0.
- [ ] **Step 4: Commit** `feat(android): the staff phone is saved by Save, with the not-verified marker (S07, D513, D516)`.

### Task 5: Documents, full gate, whole-branch review

**Files:**
- Modify: `docs/DECISIONS.md` (D513 and D516 rows: built, with the date; an implementation note carrying the nine rulings above and any made during the work), `docs/API.md`, `docs/pilot/DATA_MODEL_AND_API.md`, `docs/PERMISSIONS.md`, `docs/DATABASE.md`, `docs/STAFF_MEMBER_FLOWS.md`, `docs/FRONTEND_PLAN.md`, `docs/pilot/AUTHENTICATION.md` if it describes the ID tick as unconditional, `docs/STATUS.md` (one line), `docs/WORKLOG.md` (one entry in the `docs/COLLABORATION.md` format), `FILE_MANIFEST.json`

- [ ] **Step 1:** Update the documents; every place that states D467's unconditional rule, the "not signed in yet" line, the phone app's number-change window or the unconditional ID tick for staff is corrected.
- [ ] **Step 2:** `npx supabase db reset >/dev/null 2>&1; GATE_ANDROID=1 bash scripts/gate.sh; npx -y pnpm@12.4.1 openapi:check`. Expected: exit 0 and "openapi.json is current."
- [ ] **Step 3:** `git add` by path, `node scripts/update-manifest.mjs`, `git add FILE_MANIFEST.json`; commit in a separate command.
