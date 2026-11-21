# Issue #165 leftovers Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Close the lines of issue #165 that have an effect a person or a developer meets: a stale member photo in the staff lists, two loose rules on media rows, a details draft that can write an older value back, the local gate's missing key and the unused readers of old import templates.

**Architecture:** One new migration tightens the media guard and the update policy. Both clients ask again for every member's photo after a minute (not only for members without one) and take the answer as the truth for the ids they asked about. The phone's details draft carries a fingerprint of the account's details it started from and is ignored when they differ. The importer reads the current template only and refuses versions 1 and 2 with today's message.

**Tech Stack:** PostgreSQL (Supabase CLI stack on 127.0.0.1:54322), Vitest, Kotlin/Compose with Robolectric, Electron/React DOM, bash.

**Spec:** GitHub issue #165 (`gh issue view 165 --json body`, and its first comment). The user's word of 2026-11-21: "go with 165", after the recommendation "one PR with the #165 leftovers that have a real effect, leaving the lock order".

## Scope

In: the stale member photo (Android, paired on Windows, D431), the two media-row rules, `scripts/gate.sh` and `sign-in-real.test.ts`, the version 1 and 2 import readers, and from the issue's first comment the details draft and the Windows wall clock.

Out, staying on #165: the two lock-order lines (they need two organizations), the two-companies form (D489), `app.account_form_on_link` after a cleared gender, `MyPhotoModel`'s duplicated state machine, the `RegisterMemberDialog` effect list, the three test-only lines, and the typed details in the phone's saved state (kept as built).

Claude's rulings (implementation, not new rules):

- R1. A photo is rechecked on the same one-minute rule as a missing one, when the list is read again. No new field in the list answer.
- R2. An answered photos call is the truth for the ids of that call: an id it does not name loses its picture. A failed or cancelled call changes nothing on screen.
- R3. The draft is tied to a fingerprint of the account version and the six detail values the server gave, not to the account version alone: a manager's edit of a staff member's details bumps the staff row's version, not the account's.
- R4. A media row's `byte_size` and `attached_at` change only in the move to `attached`, and `retired_at` only in the move to `retired`.
- R5. The staff arm of the update policy stops at member photo rows; the member's own arm and `app.set_member_photo` are unchanged.
- R6. Template versions 1 and 2 keep their `template_outdated` answer; the code that parsed their columns goes.

## Global Constraints

- Never edit a migration on `main`; the new file is `supabase/migrations/20261121000400_media_row_rules.sql`.
- `SECURITY DEFINER` functions set `search_path = ''` and schema-qualify everything. Errors are bare codes; this plan adds no new code (guards raise `FORBIDDEN`).
- Tests first: write the test, run it, see it fail for the expected reason, then write the code. Synthetic data only.
- Workers do NOT run `supabase db reset` and do NOT commit. Apply a migration locally with `docker exec -i supabase_db_omnichannel-platform psql -U postgres -d postgres -v ON_ERROR_STOP=1 < file` (there is no `psql` on the PATH). The main session commits each task, resets once and runs the gate.
- pnpm is `npx -y pnpm@12.4.1`. Never read `.env` files. Never print a key. Never kill processes by image name.
- No new visible text. No styling change.
- Android tests: `bash scripts/android-gate.sh`, or one class with Gradle from `apps/android`; only one Gradle run at a time.
- In this worktree a shell command is refused when its text holds the letters "git" outside a plain single `git` command; keep such text in files.

## Review Focus

1. Every upload that works today still works under the tighter guard and policy: a member's own photo (attach, replace, clear) and a staff member's card photo, background, certificate, gallery and branch pictures (Task 1 runs the existing media, card and photo suites).
2. A recheck that fails or is cancelled does not blank the pictures already on screen (Task 2 tests, both clients).
3. A recheck answered after the list moved on drops only the ids of its own call, never another row's picture (Task 2 tests, both clients).
4. A person whose details did not change elsewhere still gets their typed text back after the process is killed: the fingerprint is the same in a new process (Task 3 test with fixed expected value).
5. A version 1 or 2 file given to the importer still answers `template_outdated` with the hint, not a column error or a crash (Task 4 test).

---

### Task 1: Media row rules

**Files:**
- Create: `supabase/migrations/20261121000400_media_row_rules.sql`
- Test: `tests/integration/db/media-photo-guards.test.ts` (new `describe('media row rules (#165)')`; adapt the existing cases the new rules change)

**Interfaces:**
- Changes: `app.guard_media_update()` (latest text: `20261121000200_media_photo_guards.sql:31-54`), same signature, `SECURITY INVOKER`. In the `app_api` arm, after the two existing checks: with no state move, `byte_size`, `attached_at` and `retired_at` must each be `IS NOT DISTINCT FROM` the old value; in `pending -> attached`, `retired_at` must be unchanged; in `attached -> retired`, `byte_size` and `attached_at` must be unchanged. Otherwise `FORBIDDEN`. The worker arm and the operator exception stay.
- Changes: policy `media_objects_update` (latest text: `20261120000200_first_sign_in_details.sql:311-322`), `DROP` and `CREATE`. The staff arm becomes `(SELECT app.actor_is_staff(true)) AND purpose NOT IN ('member_photo', 'member_photo_small')` in `USING` and in `WITH CHECK`. The member arm is unchanged.

- [ ] **Step 1: Read** the table's checks (`20261025000300_media_cards_branch_info.sql:18-56`) and `attachMedia`/`retireMedia` (`apps/api/src/media/uploads.ts:84-117`) so the rules fit the statements that run as `app_api`.
- [ ] **Step 2: Write the failing tests**, in the file's own style (`asApi`, `expectRule`, `seedMedia`, `stateOf`):
  - `app_api cannot change byte_size, attached_at or retired_at without a state move`: one update each on an attached row of a staff purpose, each `FORBIDDEN`.
  - `an attach cannot set retired_at, and a retire cannot change byte_size or attached_at`: each `FORBIDDEN`.
  - `a staff member's update does not reach a member's photo row`: a member's attached `member_photo` row and its small row; as a staff actor, `update ... set state = 'retired', retired_at = now()` changes 0 rows and the state stays `attached`; the same for a member's pending row and `state = 'attached'`.
  - `the member still attaches their own photo row, and staff still attach and retire rows of the other purposes`.
- [ ] **Step 3: Run, expect the new guard and policy tests to fail** (the writes pass today): `npx vitest run --project db tests/integration/db/media-photo-guards.test.ts`
- [ ] **Step 4: Write the migration** with a header comment that names issue #165 and the two rules; apply it with the `docker exec` line of Global Constraints.
- [ ] **Step 5: Run** the file again, then every test file that mentions `media_objects`, `set_member_photo` or `member_photo` under `tests/integration/db` and `apps/api/test` (Review Focus 1). Expect green. A test that fails because it relied on a loose rule is reported, not silently changed, unless it is the staff update of a member photo row.

### Task 2: A member's photo is checked again (Android and Windows)

**Files:**
- Modify: `apps/android/app/src/main/kotlin/dev/omni/pilot/members/MemberPhotos.kt`
- Test: `apps/android/app/src/test/kotlin/dev/omni/pilot/members/MemberPhotosTest.kt`
- Modify: `apps/desktop/src/renderer/members/MemberList.tsx` (`askPhotos`, the effect at about lines 171-212)
- Test: `apps/desktop/test/renderer/members/memberCard.test.tsx`

**Interfaces:**
- Android: `NO_PHOTO_RETRY_NANOS` becomes `PHOTO_RECHECK_NANOS` (still `60_000_000_000L`); the `withPhoto` set goes; `shouldAsk(id)` is false only while `now - asked[id] < PHOTO_RECHECK_NANOS`. When a chunk is answered, the map becomes `old - chunk ids + answered entries` in one `update`. A failed or cancelled chunk leaves the map as it is and gives its ids back to be asked again, as today. `reset()` and the epoch are unchanged.
- Windows: `NO_PHOTO_RETRY_MS` becomes `PHOTO_RECHECK_MS` (still `60_000`); `HAS_PHOTO` goes; both reads of the time use `performance.now()` (monotonic), not `Date.now()`; an answered chunk sets `photos` to `prev` without the chunk's ids plus the answered entries, in one `setPhotos`. A failed call leaves `photos` as it is.

- [ ] **Step 1: Android tests first.** Replace `an id with a photo is not asked again` and add, with the injected `nanoTime`:
  - `an id with a photo is asked again after 60 s and not before`
  - `a replaced photo shows the new link after the recheck` (second answer has another `url`; the map holds it)
  - `a removed photo leaves the map after the recheck` (second answer omits the id)
  - `a failed recheck keeps the pictures already shown`
  - `a recheck drops only the ids of its own call` (ids A and B shown; a recheck of A alone answered empty leaves B)
- [ ] **Step 2: Run, expect failure**, then implement and run `MemberPhotosTest` and `MembersViewModel`'s tests green.
- [ ] **Step 3: Windows tests first.** Change the #164 test to the new rule and to a `performance.now` spy, and add the same four cases as Android's last four. Add `a system clock set back does not delay the recheck` (`Date.now` spied to go backwards, `performance.now` forward 60 s: the call is made).
- [ ] **Step 4: Run, expect failure**, implement, then `npx -y pnpm@12.4.1 test:desktop` green and `npx tsc -b` (or the repo's typecheck script) clean.

### Task 3: The details draft is tied to what it started from (Android)

**Files:**
- Modify: `apps/android/app/src/main/kotlin/dev/omni/pilot/onboarding/DetailsFormModel.kt` (`DetailsDraft`, its `Saver`, `Optional`'s comment, `withDraft`, `draft()`)
- Test: `apps/android/app/src/test/kotlin/dev/omni/pilot/onboarding/DetailsFormModelTest.kt`

**Interfaces:**
- `data class DetailsDraft(val accountId: String, val base: Int, val nameHe: String = "", ...)`. The saver writes `base` under the key `"base"`; a saved map without it restores as no draft (`null`).
- `internal fun detailsBase(me: Me): Int` in the same file: `listOf(me.account_version.toString(), s.nameHe, s.nameEn, s.gender ?: "", s.birthDate, s.email, s.homeAddress).hashCode()` where `s` is the state `initial(me.details)` gives. Strings only, so the value is the same in every process (no enum or object identity).
- `withDraft` returns the server state when `d.accountId != me.account_id || d.base != detailsBase(me)`. `draft()` writes `detailsBase` of the model's current `me`.
- `Optional`'s comment says what happens: the draft is saved from the form's first state on, and is harmless until something is typed because it is tied to the details it started from.
- No Windows counterpart: the Windows app has no saved draft (a closed app signs out, D252). Name this in the report.

- [ ] **Step 1: Write the failing tests:**
  - `a draft whose details were changed elsewhere is ignored`: draft from a model of `me`; a second `me` with the same account and another `email` in its details; the model built from it with the draft shows the server's values in every field.
  - `a draft of an older account version is ignored`.
  - `a draft of unchanged details is restored` (the existing recreate test, still green).
  - `the base is the same in every process`: `detailsBase` of a fixed `me` equals a literal `Int` written in the test.
  - `a saved draft without a base is not restored`; the saver and Parcel round-trip tests carry `base`.
- [ ] **Step 2: Run, expect failure** for the expected reason, implement, run `DetailsFormModelTest` and the `AppRoot`/details screen tests green.

### Task 4: The importer reads the current template only

**Files:**
- Modify: `packages/member-import/src/reader.ts`, `packages/member-import/src/cli.ts`, `packages/member-import/src/validate.ts` (the branches on the template version), whichever file defines `MEMBER_COLUMNS` and `MEMBER_COLUMNS_V2` if nothing else uses them
- Test: `packages/member-import/test/reader.test.ts`, `validate.test.ts`, `report.test.ts`, `template.test.ts`, `test/support/raw.ts`, `test/support/workbook.ts`

**Interfaces:**
- `readWorkbook(bytes)` is the one reader: it reads version 3 and throws `ImportFileError('template_outdated', ...)` with today's message and `OUTDATED_HINT` for versions 1 and 2. `readCurrentWorkbook` is removed and `cli.ts` calls `readWorkbook`. `READABLE_VERSIONS` goes; `TemplateVersion` is the current version only; `RawWorkbook.templateVersion` stays (value 3), so the validation digest of a file does not change.
- Before removing a column list, check with a search that only the old readers and their tests used it.

- [ ] **Step 1: Tests first:** `accepts_v1_v2_and_v3` becomes `reads_the_current_template`; `a_v1_or_v2_file_has_no_gender_birth_date_or_email_cells` goes; `refuses_a_v1_and_a_v2_file_as_outdated` runs against `readWorkbook` and asserts the code `template_outdated` and the hint for both versions (Review Focus 5); cases in `validate.test.ts` and `report.test.ts` that exist only for version 1 or 2 rows go, the others move to the version 3 fixture; `rawV1` and `rawV2` are deleted; `test/support/workbook.ts` keeps only what the refusal test needs to write a version 1 or 2 file.
- [ ] **Step 2: Run, expect failure**, then remove the code. Add one test that the digest of the version 3 fixture is what it was before the change (compute it before editing and write it in the test).
- [ ] **Step 3: Run** the package's tests and typecheck green; report every doc line that still says the importer reads versions 1 or 2 (do not edit docs).

### Task 5: The local gate has the stack's key (main session)

**Files:**
- Modify: `scripts/gate.sh`, `apps/api/test/sign-in-real.test.ts`

- [ ] **Step 1:** In `gate.sh`, when `SUPABASE_SECRET_KEY` is unset, read `PUBLISHABLE_KEY` and `SECRET_KEY` from `npx supabase status -o env` as `.github/workflows/ci.yml:38` does, and export them as `SUPABASE_PUBLISHABLE_KEY` and `SUPABASE_SECRET_KEY` without printing them; when the stack gives none, say so in one line and go on.
- [ ] **Step 2:** In `sign-in-real.test.ts`, build the admin client and the session minter inside the suite's hooks, so an unset key skips the suite instead of failing the file. Check `auth-closed.test.ts` and `desktop-auth.test.ts` for the same shape.
- [ ] **Step 3: Verify:** `env -u SUPABASE_SECRET_KEY npx vitest run --project api apps/api/test/sign-in-real.test.ts` reports the suite skipped and exits 0; with the key from the stack it runs and passes.

### Task 6: Documents and the issue (main session)

- [ ] `docs/DECISIONS.md`: an implementation note "Issue #165" with R1-R6 (not new rules). `docs/STATUS.md`: one line. `docs/WORKLOG.md`: the hand check of PR #166 (2026-11-21, results on issue #165) and this work, in the `docs/COLLABORATION.md` format. Doc lines Task 4 reported are corrected where they are maintained documents (never `docs/history/`, never an old plan).
- [ ] `node scripts/update-manifest.mjs` after `git add`.
- [ ] `npx supabase db reset`, then `bash scripts/gate.sh` and `GATE_ANDROID=1`; quote the results.
- [ ] Comment on issue #165 with what is closed and edit its body so the open lines are the ones under "Out" above.
