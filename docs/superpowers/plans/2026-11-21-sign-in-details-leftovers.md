# First-sign-in details leftovers (issue #164) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Close the items the reviews of PR #163 left out: two lock orders, four database guards, two form-of-address gaps, the importer's version message and the small Android and Windows points.

**Architecture:** Three new migrations (never an edit of a merged one) carry the ordered locks, the guards and the form-of-address follow-up; the API calls one new ordering function before it locks a staff row. The importer refuses old templates at the file level. The apps get a shared string pattern and per-item fixes, Android paired with Windows where the same screen exists (D431).

**Tech Stack:** PostgreSQL (Supabase CLI stack on 127.0.0.1:54322), Hono API with Drizzle `sql`, Vitest, Kotlin/Compose with Robolectric, Electron/React DOM, `packages/strings`.

**Spec:** GitHub issue #164 (`gh issue view 164`), plus the user's answers of 2026-11-21 recorded under "Decisions" below.

## Decisions (user, 2026-11-21, AskUserQuestion)

- The two-companies case (staff in one company, client in another, staff form only) is deferred to its own issue ("Defer it").
- The birth date sample is `DD/MM/YYYY` in Hebrew and in English ("DD/MM/YYYY in both").
- Certificates stay as they are: Windows saves each at once, Android uploads on Save ("Leave as is").
- Confirmed as built: the D467 reach; staff with permission may clear a member's gender or birth date; the Windows date input follows the PC's regional order.

Claude's rulings (implementation, not new rules):

- R1. One function, `app.lock_staff_in_order`, takes the documented order (phone advisory lock, account row, staff row) for every staff-administration write that can reach a trigger: role changes, deactivation, details.
- R2. A lock that finds its unlocked read stale raises SQLSTATE `40001`, which the API already retries (`apps/api/src/ops/idempotency.ts`) and otherwise answers as the retryable 503. Corrected by the final review: the retry is an opt-in of each route (`retryTransientDb`), and none of the four routes had it, so they answered 503; the fix pass switched it on for `staff.roles`, `staff.details`, `staff.deactivate` and `member.photo`.
- R3. Gender is written only when it changes, so a birth-date-only edit fires no gender trigger.
- R4. A newly bound or linked account takes its record's form of address only when the account has none.
- R5. `app.set_member_photo` retires the photo it replaces; the API stops doing it for member photos.
- R6. Template versions 1 and 2 are refused as a file (they cannot carry the required gender).
- R7. `MyPhotoModel`'s duplicated pick-and-crop state machine is not refactored here (no behaviour change; goes to the follow-up issue). The digest of a batch validated before PR #163 needs no code: validating again is the designed answer and no batch was waiting.

## Global Constraints

- Never edit a migration on `main`; new files only, numbered `20261121000100`, `20261121000200`, `20261121000300`.
- `SECURITY DEFINER` functions set `search_path = ''` and schema-qualify everything; every new function gets `REVOKE ALL ... FROM PUBLIC` and `GRANT EXECUTE ... TO app_api`.
- Errors are bare codes. This plan adds no new error code: guards raise `FORBIDDEN`, stale locks raise SQLSTATE `40001`.
- Lock order on phone paths: per-phone advisory lock (`pg_catalog.hashtextextended('phone:' || phone, 0)`), account request rows, account row, then registry, member, staff rows. Media rows before the member record.
- Tests first: write the test, run it, see it fail for the expected reason, then write the code. Synthetic data only.
- Only one job at a time resets the local database. Workers do NOT run `supabase db reset`; they apply their migration with `psql` against 127.0.0.1:54322 or ask. The full reset and gate are run once per task by the main session.
- pnpm is `npx -y pnpm@12.4.1`. Never read `.env` files. Never kill processes by image name.
- New visible text goes through `packages/strings` (both languages), then `npx tsx packages/strings/scripts/generate-kotlin.ts`.
- Yellow is never text on white; styling changes load the `frontend-design` skill first (none is expected here).
- Commit after each task with a message in the repository's style; end it with `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>`.

## Review Focus

1. A manager edits a staff member's gender in the same instant the person saves their own details: both finish, neither gets a 503, and the account's form of address is the later write's (Task 1 test).
2. A manager revives a disabled staff member while that phone is signing in: no deadlock, and the phone-kind guard still refuses a phone that became a client's meanwhile (Task 1 test).
3. A member whose photo was uploaded from an earlier account replaces it: the old row and its small version become `retired`, not left `attached` (Task 2 test).
4. A member's own upload flow (attach, replace, clear) still works under the new media guard, and a staff card photo, background, certificate and gallery upload too (Task 2 runs the existing media and photo suites).
5. A person with an existing form of address who is linked to a record of another gender keeps their form until that record's gender is edited (Task 3 test).

---

### Task 1: Ordered locks for staff administration

**Files:**
- Create: `supabase/migrations/20261121000100_staff_lock_order.sql`
- Modify: `apps/api/src/staff/admin.ts` (`changeStaffRoles`, `deactivateStaff`, `updateStaffDetails`)
- Test: `tests/integration/db/staff-lock-order.test.ts` (new), and the staff administration suite under `apps/api/test/` that already covers `updateStaffDetails`

**Interfaces:**
- Produces: `app.lock_staff_in_order(p_staff_id uuid) RETURNS void`, `SECURITY DEFINER`. Requires `app.actor_session_ok()` and `app.actor_can('staff.admin')`, else `STAFF_GRANT_REQUIRED`. Scope is `app.ctx_org()`. An unknown id returns without error (the API's `lockStaff` answers `NOT_FOUND`). Steps: read `phone_e164` and `account_id` unlocked; take the phone advisory lock when the phone is not null; lock the account row `FOR UPDATE` when the account is not null; lock the staff row `FOR UPDATE`; if either value now differs from the unlocked read, `RAISE EXCEPTION USING ERRCODE = '40001', MESSAGE = 'STAFF_LOCK_RETRY'`.
- Produces (API): `async function lockStaffInOrder(tx: Tx, staffId: string): Promise<void>` in `admin.ts`, called immediately before `lockStaff` in the three functions above. `createStaff` is unchanged (it already takes the phone lock first).

- [ ] **Step 1: Write the failing database tests** in `staff-lock-order.test.ts`, using the park-a-backend helpers of `tests/integration/db/concurrency.test.ts`:
  - `lock_staff_in_order waits for the phone lock without holding the staff row`: session A holds the phone advisory lock; session B (a manager's actor context) calls the function and blocks; session C takes the staff row `FOR UPDATE NOWAIT` and succeeds; A commits and B returns.
  - `lock_staff_in_order waits for the account row without holding the staff row`: same shape with A holding the account row.
  - `a phone that changed between the read and the lock raises 40001`.
  - `an actor without staff.admin gets STAFF_GRANT_REQUIRED`; `an unknown staff id returns`.
- [ ] **Step 2: Run them, expect failure** (`function app.lock_staff_in_order(uuid) does not exist`): `npx -y pnpm@12.4.1 vitest run tests/integration/db/staff-lock-order.test.ts`
- [ ] **Step 3: Write the migration** with the function, its comment, `REVOKE`/`GRANT`. Add one more block to the same file (issue item "the data check takes no table lock"): a `DO` block that runs `LOCK TABLE app.member_records, app.staff_members IN SHARE ROW EXCLUSIVE MODE` and then repeats the pair count of `20261120000100_phone_one_kind.sql:19-31`, raising `PHONE_KIND_CONFLICT_IN_DATA: % pairs`. Apply it locally with `psql` (do not reset).
- [ ] **Step 4: Write the failing API tests**: (a) with the staff member's account row held by another connection, `updateStaffDetails` with a new gender leaves the staff row unlocked while it waits (a `NOWAIT` select succeeds), then completes; (b) `changeStaffRoles` on a `disabled` staff member waits on a held phone lock the same way; (c) `a birth-date-only edit leaves the account's form of address alone`: set the account's `form_of_address` (as owner) to a value different from the record's, change only `birth_date`, expect the account's value unchanged; (d) `a gender edit still moves the account's form of address`.
- [ ] **Step 5: Implement** `lockStaffInOrder` and its three calls. In `updateStaffDetails` write `gender` only when it differs from the stored value and `birth_date` only when it differs (R3): build the `SET` list from the changed columns, one statement.
- [ ] **Step 6: Run** the new file and the staff administration suites; expect all green.
- [ ] **Step 7: Survey, report only**: list every path in `apps/api/src` and the latest definition of each SQL function that changes `member_records.admission_state` away from `'revoked'` or changes `member_records.phone_e164`, and say for each whether the phone advisory lock is already held when the row is written. Do not change them; the report decides.
- [ ] **Step 8: Commit** `fix: staff administration takes the phone lock and the account row before the staff row (#164)`

### Task 2: Media and member photo guards

**Files:**
- Create: `supabase/migrations/20261121000200_media_photo_guards.sql`
- Modify: `apps/api/src/members/photo.ts` (drop the member-photo `retireMedia` call, keep `lockMedia`)
- Test: `tests/integration/db/media-photo-guards.test.ts` (new); the existing media and member photo suites in `apps/api/test/` and `tests/integration/db/`

**Interfaces:**
- Produces: trigger function `app.guard_member_photo()` and trigger `member_records_photo_guard BEFORE UPDATE OF photo_media_id ON app.member_records`: when `current_user = 'app_api'` and the value changes, `FORBIDDEN` (pattern of `app.guard_person_contact`, `SECURITY INVOKER`).
- Produces: trigger function `app.guard_media_update()` and trigger `media_objects_update_guard BEFORE UPDATE ON app.media_objects`: when `current_user = 'app_api'`, only `state`, `byte_size`, `attached_at`, `retired_at`, `updated_at` and `version` may differ between `OLD` and `NEW`, and `state` may only stay, go `pending` to `attached`, or `attached` to `retired`; anything else is `FORBIDDEN`. Before writing it, list every `update app.media_objects` in `apps/api/src` that runs as `app_api` (not the worker role); if one sets another column or makes another transition, add exactly that to the allowed set and name it in the report.
- Changes: `app.set_member_photo(p_member_id uuid, p_media_id uuid) RETURNS bigint` keeps its signature and checks. New order: read the member's current `photo_media_id` unlocked; lock the new row (as today) and the current row with its `small_media_id` sibling, in id order; lock the member record; if the current photo differs from the unlocked read raise SQLSTATE `40001`; write the slot; then set `state = 'retired', retired_at = pg_catalog.now()` on the replaced row and its small sibling where `state = 'attached'`, scoped to the organization and branch.

- [ ] **Step 1: Write the failing tests**: `app_api cannot write member_records.photo_media_id directly (FORBIDDEN)`; `set_member_photo still sets and clears it`; `app_api cannot change a media row's purpose, object_path or uploaded_by_account_id (FORBIDDEN)`; `app_api cannot move a retired row back to attached (FORBIDDEN)`; `pending to attached and attached to retired pass for a member's own upload and for staff`; `replacing a photo uploaded by another account retires the old row and its small version`; `clearing the photo retires it`.
- [ ] **Step 2: Run, expect the guard tests to fail** (the writes succeed today; the old row stays `attached`).
- [ ] **Step 3: Write the migration** (`CREATE OR REPLACE` for `set_member_photo`, copying its `REVOKE`/`GRANT`), apply with `psql`.
- [ ] **Step 4: Remove** the `retireMedia` call for the replaced member photo in `photo.ts`; the staff paths in `apps/api/src/media/uploads.ts` are unchanged.
- [ ] **Step 5: Run** the new file plus every existing test file that mentions `media_objects`, `member_photo` or `set_member_photo`; expect green.
- [ ] **Step 6: Commit** `fix: the database guards a member's photo slot and media row updates; the photo function retires what it replaces (#164)`

### Task 3: Form of address follows a new link

**Files:**
- Create: `supabase/migrations/20261121000300_form_of_address_link.sql`
- Test: `tests/integration/db/person-details.test.ts` (extend)

**Interfaces:**
- Changes: `app.set_member_details(uuid, bigint, text, date)` keeps its signature, checks and lock order; it writes `gender` only when it differs and `birth_date` only when it differs (R3).
- Produces: trigger function `app.account_form_on_link()` (`SECURITY DEFINER`) with two triggers: `AFTER INSERT ON app.member_auth_bindings` and `AFTER INSERT OR UPDATE OF account_id ON app.staff_members` (`WHEN (NEW.account_id IS NOT NULL)`). It sets `app_accounts.form_of_address` to the record's (`customers.form_of_address` through the member record; `staff_members.form_of_address`) only where the account's is null and the record's is not (R4).

- [ ] **Step 1: Write the failing tests**: `a birth-date-only set_member_details leaves the bound account's form of address alone`; `a member registered with a gender: the account takes the form at the binding, before the details form is saved` (bind through the sign-in function the suite already uses); `a staff member with a gender: the account takes the form when link_staff_for_phone links it`; `an account that already has a form keeps it when bound to a record of another gender`; `a record without a gender leaves the account's form null`.
- [ ] **Step 2: Run, expect those to fail.**
- [ ] **Step 3: Write the migration**, apply with `psql`.
- [ ] **Step 4: Check the lock order, report only**: for the latest definition of every function that inserts into `app.member_auth_bindings` or sets `staff_members.account_id`, say whether the account row is already locked or was inserted in the same transaction before the write. List any that is not.
- [ ] **Step 5: Run** `person-details.test.ts`, the sign-in, desk sign-in, recovery and staff-link suites; expect green.
- [ ] **Step 6: Commit** `fix: a new link gives the account its record's form of address; a birth-date edit no longer resets it (#164)`

### Task 4: Importer refuses template versions 1 and 2 as a file

**Files:**
- Modify: `packages/member-import/src/reader.ts` (`checkVersion`, `READABLE_VERSIONS`)
- Test: `packages/member-import/test/reader.test.ts`

- [ ] **Step 1: Write the failing tests**: a version 1 workbook and a version 2 workbook each throw `ImportFileError` with kind `template_version` and a message that contains `version 3` and the command that writes the template; a version 3 workbook still reads.
- [ ] **Step 2: Run, expect failure** (versions 1 and 2 are read today).
- [ ] **Step 3: Implement.** Message, in the style of the existing `template_version` error: `This file uses template version {n}. Gender is required in every row, so version 3 is needed: write a new template and copy the rows into it.` followed by the existing template command name. Leave the v1 and v2 column definitions only if another module still imports them; otherwise remove what became unreachable and its tests.
- [ ] **Step 4: Run** `npx -y pnpm@12.4.1 --filter ./packages/member-import test`; expect green.
- [ ] **Step 5: Commit** `fix(import): a version 1 or 2 file is refused once, with the way to version 3 (#164)`

### Task 5: Strings

**Files:**
- Modify: `packages/strings/src/catalog.en.ts`, `packages/strings/src/catalog.he.ts`
- Regenerate: `apps/android/app/src/main/kotlin/dev/omni/pilot/strings/Generated.kt`

**Interfaces:**
- Produces: `details.birthDateSample` = `DD/MM/YYYY` in both languages; `common.labelValue` = `{label}: {value}` in both languages. Kotlin keys `K.DETAILS_BIRTH_DATE_SAMPLE`, `K.COMMON_LABEL_VALUE` (whatever the generator derives; later tasks use the generated names).

- [ ] **Step 1:** add the two keys beside `details.birthDate` and with the other shared patterns; run `npx tsx packages/strings/scripts/generate-kotlin.ts`.
- [ ] **Step 2:** `npx -y pnpm@12.4.1 --filter ./packages/strings test`; expect green.
- [ ] **Step 3: Commit** `feat(strings): the birth date sample and the label-value pattern (#164)`

### Task 6: Android

**Files (all under `apps/android/app/src/main/kotlin/dev/omni/pilot/`, tests under the matching `src/test` path):**
- `ui/BirthDateField.kt`, `members/About.kt`, `members/MemberPageScreen.kt:164`, `members/MemberPhotos.kt`, `members/MembersViewModel.kt`, `onboarding/DetailsFormModel.kt`, `onboarding/DetailsFormScreen.kt` and the composable that creates the model, `AppGraph.kt`, `media/DiskImageCache.kt`, `account/AccountViewModel.kt` (check only)

**Interfaces:** consumes the two string keys of Task 5.

Each item is its own test-first cycle and its own commit.

- [ ] **6a. Birth date sample from the catalog.** `BIRTH_DATE_PLACEHOLDER` goes; the field shows `str(K.DETAILS_BIRTH_DATE_SAMPLE)`. `DetailsFormScreenTest` asserts the catalog string.
- [ ] **6b. Label and value through the pattern.** The three lines of `About.kt:44-47` and the content description of `MemberPageScreen.kt:164` use `common.labelValue`; the email keeps its `isolate`. Tests assert the same visible text as today.
- [ ] **6c. A photo set after the list loaded.** In `MemberPhotos`, an id answered without a photo may be asked again once 60 s have passed since it was asked; an id answered with a photo is still asked once per epoch. The clock is injected (the nanosecond source the view model already uses for its cooldown). `MemberPhotosTest`: `an id without a photo is asked again after 60 s and not before`; `an id with a photo is not asked again`.
- [ ] **6d. The details form survives process death.** The typed text (both names, gender, the birth date text, email, home address) is kept with `rememberSaveable` at the composable that creates `DetailsFormModel` and handed to the model as its starting draft; a locked field ignores the draft. The picked photo and drafted certificates are not kept. Test: recreate the model from a saved draft and assert the fields; assert a locked field keeps the server value.
- [ ] **6e. Saved but not reread.** `DetailsState` gains `saved: Boolean`, true from a successful write until a reread succeeds. While it is true every field, the photo buttons and the certificate controls are disabled and Save stays enabled (it rereads). `DetailsFormModelTest` and `DetailsFormScreenTest` cover it.
- [ ] **6f. The picture cache and an empty user id.** The cache's `owner` in `AppGraph.kt` returns null for an empty id, and `DiskImageCache` with no owner neither reads, writes nor wipes. Test: `an empty owner leaves the folder as it is`; `the same user's files are read once the id arrives`.
- [ ] **6g. Check only: the saved message after an email save.** `AccountViewModel.kt:123-125` already calls `Feedback.show(K.FEEDBACK_SAVED)`. Write or find the `SettingsScreenTest` case that shows the message on screen after a contact save. If it shows, change nothing and report the test name; if it does not, make it show and say why it did not.
- [ ] **Run** `bash scripts/android-gate.sh` at the end; expect green.

### Task 7: Windows

**Files:** `apps/desktop/src/renderer/members/RegisterMemberDialog.tsx`, `apps/desktop/src/renderer/members/MemberPane.tsx`, `apps/desktop/src/renderer/account/MyDetails.tsx`; tests `apps/desktop/test/renderer/members/register.test.tsx`, the member pane test, the My details test.

- [ ] **7a. The "more details" group stays open.** `open` becomes component state: it starts closed, opens when a field inside gets a value or an error, follows the person's own toggle (`onToggle`), and never closes by itself. Test: open the group, type an email, clear it, the group is still open; a validation error opens a closed group.
- [ ] **7b. Label and value through the pattern.** `MemberPane.tsx:155` and `:160` use `common.labelValue`; the email value stays left-to-right (keep the `<bdi dir="ltr">` if the renderer's `t` can take an element, otherwise wrap the value in U+2066 and U+2069 with a small helper next to the renderer's other text helpers). Tests assert the same visible text.
- [ ] **7c. A person without a name.** `MyDetails.tsx` shows one row with `person.noName` when both names are null, as Android's `MyDetailsSection.kt:92-93` does. Test in the My details suite.
- [ ] **Run** `npx -y pnpm@12.4.1 --filter ./apps/desktop test`; expect green.
- [ ] **Commit** `fix(desktop): the register group stays open, label-value pattern, a nameless person's row (#164)`

### Task 8: Documents and the issue (main session)

- [ ] `docs/DECISIONS.md`: rows for the user's four answers above, and the rulings R1-R7 under "Implementation notes (not new rules)".
- [ ] A note where the staging apply steps live: set `lock_timeout` before applying `20261120000200` and the three migrations of this plan.
- [ ] `docs/STATUS.md` one line; `docs/WORKLOG.md` handoff with the D431 pairing list; `node scripts/update-manifest.mjs` after `git add`.
- [ ] A new issue for what stays open (the two-companies form, `MyPhotoModel`'s duplicated state machine, anything the Task 1 and Task 3 surveys list); a comment on #164 naming where each item went.
- [ ] Full verification: `npx supabase db reset >/dev/null 2>&1 && bash scripts/gate.sh`, then `bash scripts/android-gate.sh`.
