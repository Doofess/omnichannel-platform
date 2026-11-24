# Staff photo required on the first form, then replace only (the photo part of D505) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A staff member who has not finished the first-sign-in form must have a photo on one of their cards before the form saves, and a stored staff photo can be replaced but never removed, by anyone; plus the city search fix of issue #189 item 1.

**Architecture:** One new migration adds `app.account_has_staff_photo`, a photo check in `app.set_my_details` (the final guard), a `staff_photo` key in `app.me_details()` and a trigger that stops `app_api` from clearing `staff_cards.photo_media_id`. The API refuses the details form with `DETAILS_INCOMPLETE` first and tells both apps through the existing open list `MyDetails.missing` (new value `photo`). `saveCard` refuses a null photo over a stored one with `FORBIDDEN`. Both forms put the photo on the card before `PUT /me/details` while `photo` is missing; both card editors offer Remove only for a newly picked photo.

**Tech Stack:** PostgreSQL (Supabase migrations), Hono, Drizzle raw SQL, Zod, OpenAPI 3.1, Vitest, React DOM (Electron renderer), Kotlin with Jetpack Compose and Robolectric.

**Spec:** `docs/DECISIONS.md` row D505 (the photo part; the address part shipped in PR #188) and `docs/superpowers/specs/2026-11-23-required-marks-date-picker-design.md` section 3 ("Staff photo: required for every staff role, only for staff who have not finished the form yet. Once set, it can be replaced and not removed, also by a manager editing that card.") and section 1 (the star rules, D503). Issue #189 item 1 for Task 3.

## Findings that change a ruling

1. **Ruling 2, the wire.** The apps need a signal, so one goes on the wire, as a value in an existing list rather than a new key.
   - `confirmed` is not on the wire: `MyDetails` (`packages/api-contract/src/responses.ts:58-69`) carries `kind`, the six fields, `missing` and `locked`. An empty `locked` is only a guess at "not confirmed".
   - The server counts a photo on any active staff row's card, in any branch. A client sees only its acting branch's card, so with two branches it would block a Save the server accepts.
   - So `missing` lists `'photo'` exactly when the server would refuse the form for it. `missing` already means "what the form still needs"; `open(DETAIL_FIELDS)` accepts new values, and Kotlin's `Missing` is an open value class.
   - The value is appended in `myDetailsOf` (`apps/api/src/routes/me.ts:76-88`), not in the shared `missingDetails()`.
   - `profile_completion_required` does not change, because an unconfirmed account already needs the form. Nothing else reads `missing`: the only reader is Android's `incompleteFields` fallback (`DetailsFormModel.kt:634`).
2. **Ruling 3, which signal sets the order.** The photo goes first when `missing` contains `photo`, not for every unfinished staff member. An unfinished staff member whose photo is already stored keeps today's order: the photo was saved by a manager or sits on another branch's card, so the server does not need it first. Under D503 that field already holds a value, so it gets no star.
3. **Ruling 4, Android has no photo label.** The photo in `DetailsFormScreen.kt:200-219` has no label to carry the star, so `RequiredLabel(str(K.CARD_EDIT_PHOTO), …)` (an existing key) goes above the frame. This is a layout change. The "Optional" line under the photo (`details.optional`, Android `:218`, Windows `DetailsForm.tsx:267`) is hidden while the photo is required.
4. **Ruling 1, "staff" must mean "can save their own card", or some accounts are locked out.** The only way to a photo is `saveCard`, and `authorize` needs `actor_has_role`: a live grant, a matching staff phone and staff access on at that branch (`staff_access_on`, `20261122000100:51`). An unconfirmed account whose active staff row has every grant revoked, or access off at every branch, would get `DETAILS_INCOMPLETE` forever. Because the form comes before everything else (`Gate.kt:28`), a person who is also a member would lose the member features too. So the photo is required only when the account **can act as staff somewhere**: an active staff row with an unrevoked grant in a branch where `app.staff_access_on` is true. A trade-off for the coordinator to accept or overrule: such a person who finishes the form while blocked is confirmed and is never asked for the photo later.

Checked, no blocker for ruling 3:
- No API code reads `details_confirmed_at` except `me.ts`. `authorize()` (`apps/api/src/cards/save.ts:19-35`) needs a staff acting role with a write grant (`actor_is_staff(true)`), and the card's owner passes in any staff role (`cardSubject`, ruling 7).
- Android already calls `myCard`/`saveCard` with `pilotBranchId` and the first staff role (`DetailsFormModel.kt:664-672`). Windows already calls `myCard` before the form is confirmed (`DetailsForm.tsx:81-96`).
- A staff member with no names reads as `ללא שם` (`app.name_in`, `20261120000200`), so the card still parses.
- No read-only staff grant exists in use: staff administration and the local seed write `can_write = true` for every role (`apps/api/src/staff/admin.ts:163-169`, `apps/api/src/local-seed/write.ts:133`). A branch sign-out ends the session before the form (`GateViewModel.kt:103`).
- Test fixtures: `seedStaffActor` defaults to `write: false`, so any test that saves a card needs `{ write: true }`.

## Decisions on the plan's open points

1. **Has a photo:** some `app.staff_cards` row has a non-null `photo_media_id` and belongs to a staff row with the account's `account_id` and `state = 'active'`.
   - This counts any branch and any organization; a hidden photo counts.
   - **Has not finished the form:** `app_accounts.details_confirmed_at IS NULL`. A confirmed staff account is never asked, also when its form reopens.
   - Only accounts that can act as staff somewhere are asked (Finding 4). Members are unchanged.
2. **Server:** migration `supabase/migrations/20261124000100_staff_photo_required.sql`.
   - The cards are read without a lock: removal is refused everywhere (API and trigger), so a photo once seen stays.
   - An uncommitted photo save is simply not seen yet; the person saves again.
3. **Order in the apps while `missing` has `photo`:**
   - The photo is saved first: `myCard`, then the upload, then `saveCard` on the acting branch's card.
   - If that save fails, the failure shows and nothing else is sent.
   - If the photo saved and the details then fail, the photo stays on the card, and a retry neither uploads it again nor saves the card again.
   - Otherwise today's order: details, then the optional photo, with `details.photoFailed` on failure.
4. **UI:** the photo is starred only while `missing` has `photo` and the form is not frozen.
   - Save with no pick shows `details.required` at the photo and sends nothing.
   - No new string and no new error code.
5. **Replace only:** the refusal is `FORBIDDEN`. The candidates, with their English texts (`packages/strings/src/errors.ts`):

   | Code | English text | Verdict |
   |---|---|---|
   | `FORBIDDEN` | You are not allowed to do this. | **chosen**: the body is well formed and the action is allowed to nobody. The trigger raises the same code, as `guard_member_photo` does; 403 |
   | `DETAILS_INCOMPLETE` | Some required details are missing. | reads as a form error; wrong for a manager on another person's card |
   | `INVALID_REQUEST` | The request is not valid. | for malformed bodies, with field errors |
   | `NAME_REQUIRED` | All the names cannot be removed. | about names |
   | `MEDIA_INVALID` | The file was not accepted. … | about the file |

   A null on a card with no photo stays a no-op. The background and the certificates stay removable.

   Where a staff photo could be cleared (checked):
   - The only `app_api` writer of `staff_cards.photo_media_id` is `saveCard` (`save.ts:274-325`: the INSERT at `:287`, the UPDATE at `:322`).
   - `setVisibility` writes only the hidden columns.
   - `staff_cards_no_delete` blocks deletes.
   - The media worker (`apps/api/src/worker/media.ts`) runs as `app_worker` and updates `media_objects` only.
   - Staff deactivation, tour erasure and the local seed never touch cards, and no SQL function writes the column.

   So the trigger is safe for `app_api` and is planned; the owner role (migrations, operator) is not affected.
6. **City search key:** a hyphen, a maqaf or an en dash compares as a space. Measured on the 1,316 rows while writing this plan: no search key belongs to two different codes, either before or after the change.
7. **Docs:** Task 6 lists the lines to change. The WORKLOG, STATUS and DECISIONS handoff is the coordinator's.

## Global Constraints

- Branch `feat/staff-photo-required`. Migrations already on `main` are never edited; the new one is `20261124000100_staff_photo_required.sql`.
- No new user-facing string and no new error code. The texts are `details.required`, `details.optional`, `details.photoFailed`, `cardEdit.photo`, `media.*` and `common.*`. A missing photo is `DETAILS_INCOMPLETE`; a refused removal is `FORBIDDEN`.
- Stars (D503): a field that already holds a value gets no star, and neither does a frozen or locked one. The star uses the existing components (`RequiredLabel`/`RequiredMark`, Windows `FileDrop required`).
- Every Android change has its Windows counterpart in the same task pair (D431, Tasks 4 and 5).
- Generated files are never edited by hand: `apps/android/.../api/model/**`, `apps/android/.../strings/**`, `packages/api-contract/openapi.json`.
- Workers do not reset the database. The coordinator applies the new migration (`npx supabase migration up`) when Task 1 asks for it. One Gradle run at a time.
- Load the `frontend-design` skill before any styling or layout change in `apps/android` or `apps/desktop`.
- Tests use synthetic data only. Hebrew is written with the Edit or Write tool, never a shell heredoc.
- Docs are edited with a byte-preserving script; after `git add`, run `node scripts/update-manifest.mjs`.
- Checks: `npx -y pnpm@12.4.1 typecheck`, `npx vitest run --project db <names>`, `npx vitest run --project api <names>`, `npx -y pnpm@12.4.1 test:desktop`, `bash scripts/android-gate.sh`, `npx vitest run packages/client-core`.

## Review Focus

1. **The photo already exists elsewhere:** on the card of the account's other branch, or uploaded by a manager before the first sign-in. The server accepts the form with no pick, `missing` has no `photo`, there is no star, and today's order applies. Pinned by Task 1 (two branches) and Task 2 (the manager's upload, the other branch).
2. **A retry after the photo saved and the details failed:** one upload and one `saveCard` overall; the second Save sends only `PUT /me/details`. Pinned by Tasks 4 and 5.
3. **Clearing a stored photo directly.** A PATCH with `photo_media_id: null`, from the owner or from a manager with a reason, is 403 `FORBIDDEN`: the photo stays attached, nothing is retired and no audit row is written. A raw `app_api` UPDATE is `FORBIDDEN` by the trigger. The background can still be cleared. Pinned by Tasks 1 and 2.
4. **A confirmed member who later becomes staff:** the reopened form (email, both names) saves without a photo, and `missing` never lists `photo`. Pinned by Tasks 1 and 2.
5. **A lost card-save answer:** retried with a fresh key and the same media id, it is a 200 with no change, nothing retired and the version unchanged; a replay with the same `Idempotency-Key` returns the stored card. Pinned by Task 2.

---

## Tasks

### Task 1: migration and database tests

**Files:**
- Create: `supabase/migrations/20261124000100_staff_photo_required.sql`, `tests/integration/db/staff-photo.test.ts`
- Modify: `tests/integration/db/support/fixtures.ts` (new fixture below)
- Modify: `tests/integration/db/person-details.test.ts` and `tests/integration/db/staff-address.test.ts`. Their `setMyDetails` helpers (`person-details.test.ts:104-112`, `staff-address.test.ts:34-41`) confirm staff accounts. Each test that runs one for an unconfirmed staff actor seeds a card photo first (`person-details.test.ts` :458, :560, :601, :677, :1085 and `staff-address.test.ts`'s `set_my_details` describe at :276; run both files to find the rest).

**Interfaces:**
- Produces (SQL):
  - `app.account_has_staff_photo(p_account uuid) RETURNS boolean`: `LANGUAGE sql STABLE`, invoker, `SET search_path = ''`, `REVOKE ALL … FROM PUBLIC`. It is called only from the two definer functions below, which read `staff_cards` as the owner the way `app.staff_card_phone` does (`20261025000300:686`).
  - `app.set_my_details(text, text, text, date, text, integer, text, text)`: same signature, `CREATE OR REPLACE` (the grants stay). The body is `20261123000300:1473-1571` plus one check right after the `NOT_FOUND` check: `NOT v_confirmed`, `app.account_acts_as_staff(v_account)` and `NOT app.account_has_staff_photo(v_account)` together raise `'DETAILS_INCOMPLETE'`. Nothing is written yet, so the account version does not move.
  - `app.me_details()`: the body is `20261123000300:1577-1632`. The staff object gains `'staff_photo', app.account_has_staff_photo(v_account)` and `'staff_acts', app.account_acts_as_staff(v_account)`; the member object gains `'staff_photo', false, 'staff_acts', false`.
  - `app.account_acts_as_staff(p_account uuid) RETURNS boolean`: invoker, `STABLE`, `SET search_path = ''`, `REVOKE ALL … FROM PUBLIC`. It is true when the account has an active staff row with an unrevoked grant whose branch has `app.staff_access_on(sm.id, g.branch_id)` (Finding 4).
  - **RLS stop rule:** `staff_cards` and the grants have FORCE RLS. If the two-branch test shows the helpers do not see the other branch's rows from inside the definer functions, stop and report. Do not switch them to `SECURITY DEFINER` or touch `row_security` on your own.
  - `app.guard_staff_photo() RETURNS trigger`: invoker, modelled on `guard_member_photo` (`20261121000200:9-24`). When `current_user = 'app_api' AND OLD.photo_media_id IS NOT NULL AND NEW.photo_media_id IS NULL` it runs `RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'FORBIDDEN'`. Trigger: `staff_cards_photo_keep BEFORE UPDATE OF photo_media_id ON app.staff_cards FOR EACH ROW`.
  - The header comment cites D505, says why the cards take no lock, and lists the writers checked in Decision 5.
- Produces (fixture): `seedStaffCardPhoto(b: Branch, staffId: string, opts?: { hidden?: boolean }): Promise<{ cardId: string; mediaId: string }>`. As the owner, it inserts an attached `staff_photo` (`seedMedia(b, 'staff_photo')`) and the `staff_cards` row in `b` holding it (or sets it on an existing card); `hidden` also sets `photo_hidden_at`. Task 2's tests use it too.

- [ ] **Step 1: Write the failing tests in `staff-photo.test.ts`**, using `asApi`, `expectRule`, `seedStaffActor`, `seedMemberActor`, `seedBranchIn` and an account-context `setMyDetails` like `staff-address.test.ts:34`:
  - `set_my_details`:
    - An unconfirmed staff account with no card: `expectRule(…, 'DETAILS_INCOMPLETE')`. Afterwards the account version, the staff row's names and `details_confirmed_at IS NULL` are all unchanged.
    - A card that holds only a background: `DETAILS_INCOMPLETE`.
    - With its own card photo it returns version + 1; a hidden photo passes too.
    - Two branches: the account's staff row also has a grant in `seedBranchIn(a.orgId)`, and only that branch's card has a photo. Passes.
    - The only photo is on the card of the account's staff row in another organization whose state is not `'active'`: `DETAILS_INCOMPLETE`.
    - A confirmed staff account (owner sets `details_confirmed_at = now()`) with no photo: passes.
    - A member account: passes.
    - A confirmed member account later given an active staff row and a grant (owner insert, same `account_id`): passes with no photo.
    - An unconfirmed staff account whose only grant is revoked, or whose access is off at its only branch (a `staff_branch_access_off` row): passes with no photo, and `me_details().staff_acts` is `false`.
  - `me_details`: `staff_photo` is `false` with no photo, `true` with its own photo, `true` with only the other branch's photo, and `false` for a member.
  - Guard, as `app_api` through `asApi(ctxOf(b, actor), …)`:
    - The trainer owner sets `photo_media_id = null` on a card with a photo: `FORBIDDEN`, and the column is unchanged.
    - A manager (`write: true`): `FORBIDDEN`.
    - Null on a card with no photo: passes.
    - Replacing it with another attached `staff_photo` of the branch: passes.
    - `background_media_id = null`: passes.
    - The owner role clears it: passes.
- [ ] **Step 2: Run them to see them fail**
  Run: `npx vitest run --project db staff-photo`
  Expected: FAIL. The `DETAILS_INCOMPLETE` and guard cases do not raise, and `staff_photo` is undefined.
- [ ] **Step 3: Write the migration and the fixture, and seed photos in the existing callers**
- [ ] **Step 4: Ask the coordinator to apply the migration** (`npx supabase migration up`; no reset)
- [ ] **Step 5: Run the tests to see them pass**
  Run: `npx vitest run --project db staff-photo person-details staff-address phone-pools && npx tsc -p tests/integration/tsconfig.json`
  Expected: PASS, no type errors
- [ ] **Step 6: Commit** the migration, the fixture and the three test files: `feat(db): a staff photo before the first form, never cleared by the API (D505)`.

### Task 2: contract and API

**Files:**
- Modify: `packages/api-contract/src/responses.ts:48-69` (`DETAIL_FIELDS` gains `'photo'`; update the `MyDetails` comment); `packages/api-contract/openapi.json` and `apps/android/.../api/model/Missing.kt` (both regenerated, so no commit leaves the Kotlin models stale for the Android gate's `kotlin.mjs --check`)
- Modify: `apps/api/src/routes/me.ts:59-88, 178-181`; `apps/api/src/cards/save.ts:244-253`
- Test: `apps/api/test/me-details.test.ts`, `apps/api/test/cards.test.ts` (:331-342, :524-545), `apps/api/test/staff-details.test.ts:235` (seed a photo before the holder's `set_my_details`)

**Interfaces:**
- Consumes: `me_details().staff_photo: boolean`, `set_my_details` raising `DETAILS_INCOMPLETE`, and `seedStaffCardPhoto` (Task 1).
- Produces:
  - `MyDetails.missing` ends with `'photo'` exactly when `kind === 'staff'`, the account is unconfirmed, it acts as staff somewhere and no active staff row's card has a photo. In Kotlin this is `Missing.PHOTO` (regenerated here); in TypeScript it is `details.missing.includes('photo')` (Task 5).
  - `PATCH …/card` with `photo_media_id: null` on a card that has a photo answers 403 `FORBIDDEN` (Tasks 4 and 5 never send it).
- In `me.ts`:
  - `StoredDetails.staff_photo: boolean` and `StoredDetails.staff_acts: boolean`.
  - `function photoMissing(d: StoredDetails): boolean` returns `d.kind === 'staff' && !d.confirmed && d.staff_acts && !d.staff_photo`.
  - `myDetailsOf` appends `'photo'` when `photoMissing(d)`.
  - In `PUT /me/details` the first check becomes `missingDetails(…).length > 0 || photoMissing(current)`, which throws `DETAILS_INCOMPLETE`, before the name letters and formats.
- In `saveCard`: right after the version check, if `changes.photo === null && existing?.photo_media_id`, throw `new DomainError('FORBIDDEN')`. This happens before any lock on media, any write and any audit row.

- [ ] **Step 1: Write the failing tests**
  - In `me-details.test.ts`:
    - `'an unfinished staff PUT with no card photo is DETAILS_INCOMPLETE, moves nothing, and GET /me lists photo in missing'`.
    - `'a staff member saves their own card photo first, then PUT is 200 and missing has no photo'`: the actor is seeded with `{ write: true }`, then `PATCH /branches/:b/staff/:s/card` with an upload, acting as trainer.
    - `'a photo a manager saved on the trainer card before the first sign-in: no photo in missing, PUT 200'`.
    - `'a photo on the card of the account's other branch only: PUT 200'`.
    - `'a confirmed member who later became staff: the reopened form saves without a photo'`.
    - `'a member's missing never lists photo'`.
    - Every existing staff `PUT` that expects 200, `DETAILS_INVALID` or `NAME_INVALID` seeds `seedStaffCardPhoto` first.
  - In `cards.test.ts`:
    - :331 becomes `'replacing the photo retires the old file; clearing a stored photo is 403 FORBIDDEN and keeps it'`. After the refusal, `card.photo.media_id` is still `second.id`, `stateOf(second.id)` is `'attached'`, and the version is unchanged.
    - :524's "photo cleared" step expects `FORBIDDEN` with the pair still `['attached','attached']`. The background step stays, with its version renumbered.
    - New: `'a manager clearing a trainer's stored photo with a reason is 403 FORBIDDEN and writes no audit row'`.
    - New: `'photo_media_id null on a card with no photo is a no-op 200 at the same version'`.
    - New: `'the same media id sent again with the new version and a fresh key is 200, nothing retired, version unchanged'`.
- [ ] **Step 2: Run them to see them fail**
  Run: `npx vitest run --project api me-details cards`
  Expected: FAIL. `missing` lacks `photo`, the PUT passes, and the clear answers 200.
- [ ] **Step 3: Implement the contract value, `photoMissing` and the `saveCard` refusal; regenerate**
  Run: `npx -y pnpm@12.4.1 openapi:generate && npx -y pnpm@12.4.1 openapi:check && npx -y pnpm@12.4.1 openapi:kotlin && node scripts/openapi/kotlin.mjs --check`
  Expected: `openapi.json` changes only in the `missing` enum and its description; `Missing.kt` gains `PHOTO` and nothing else changes
- [ ] **Step 4: Run the tests to see them pass**
  Run: `npx vitest run --project api me-details cards staff-details staff-admin && npx -y pnpm@12.4.1 typecheck`
  Expected: PASS
- [ ] **Step 5: Commit**: `feat(api): the form needs a staff photo first; a stored staff photo is never cleared (D505)`.

### Task 3: city search key treats a hyphen as a space (issue #189 item 1)

**Files:**
- Modify: `packages/client-core/test/locality-vectors.json`, `packages/client-core/src/localities.ts:10-27`, `apps/android/app/src/main/kotlin/dev/omni/pilot/ui/LocalityMatch.kt:36-45`
- Test: `packages/client-core/test/localities.test.ts` and `apps/android/.../ui/LocalityMatchTest.kt` (both run the vectors)

**Interfaces:**
- `searchKey(s: string): string` (TypeScript) and `LocalityMatch.searchKey(s: String): String` (Kotlin) follow the same rules:
  - lower-case;
  - `-`, the maqaf `־` and the en dash `–` each become a space;
  - `׳` becomes `'` and `״` becomes `"`;
  - runs of whitespace become one space, and the result is trimmed (Kotlin keeps its BOM and no-break-space trim).
  - Kotlin's `AROUND_DASH` goes.
- `exactLocality` and `matchLocalities` keep their signatures.

- [ ] **Step 1: Change and add vectors**
  - The existing `searchKey` cases change: `"TEL AVIV - YAFO"`, `"Tel Aviv–Yafo"`, `"Tel Aviv – Yafo"`, `"tel aviv  -  yafo"` and `"tel aviv -yafo"` now give `"tel aviv yafo"`, and `"תל אביב־יפו"` gives `"תל אביב יפו"`.
  - New `searchKey` cases: `"תל אביב יפו"` → `"תל אביב יפו"`; `"תל אביב - יפו"` → `"תל אביב יפו"`; `"-"` → `""`; `"a--b"` → `"a b"`; `"-tel aviv-"` → `"tel aviv"`.
  - New `exactLocality` cases over the three-row list: `"תל אביב יפו"`, `"tel aviv yafo"` and `"Tel-Aviv-Yafo"` each give code 5000.
  - New `matchLocalities` case: `"תל אביב יפו"` gives `[5000]`.
- [ ] **Step 2: Run the vectors to see them fail**
  Run: `npx vitest run packages/client-core`
  Expected: FAIL on the changed and new cases
- [ ] **Step 3: Implement both ports**
- [ ] **Step 4: Run the tests and the collision check to see them pass**
  Run: `npx vitest run packages/client-core && apps/android/gradlew -p apps/android testDebugUnitTest --tests '*LocalityMatchTest'`
  Expected: PASS
  Run (local stack up; the rows come from `app.localities`, `20261123000300:28`): `psql postgresql://postgres:postgres@127.0.0.1:54322/postgres -At -F '|' -c "select code, name_he, coalesce(name_en, '') from app.localities" > "$TEMP/loc.txt"`, then a throwaway `npx tsx` script, saved with the Write tool outside the repo, that maps `searchKey` of each non-empty name to its set of codes and prints how many keys have more than one code.
  Expected: 1,316 rows read, `0` keys with two codes
- [ ] **Step 5: Commit**: `fix: a hyphen and a space match alike in the city search (#189)`.

### Task 4: Android

**Files:**
- Modify: `onboarding/DetailsFormModel.kt`
  - `:131-140` `initialDetails`, `:165-192` `DetailsState`, `:197` `FIELDS`
  - `:326-340` the photo pick and removal, `:478-498` `validate`, `:515-545` `submit`
  - `:607-620` `take`, `:627-636` `incompleteFields`, `:639-683` `sendFiles`
- Modify: `onboarding/DetailsFormScreen.kt:200-219` (`PhotoPicker`)
- Modify: `branch/edit/PictureSlot.kt:41-88`, `branch/edit/CardEditModel.kt` (`:456-469` `removePicture`, `:498-533` the snapshot), `branch/edit/CardEditScreen.kt:116-129`
- Test: `DetailsFormModelTest.kt`, `DetailsFormScreenTest.kt`, `CardEditModelTest.kt`, `CardEditScreenTest.kt:83`

**Interfaces:**
- Consumes: `Missing.PHOTO` in `me.details.missing`, and the card PATCH refusing a null (Task 2).
- Produces, in `DetailsFormModel` and `DetailsState`:
  - `DetailsState.photoRequired: Boolean = false`.
    - It starts as `d?.missing?.contains(Missing.PHOTO) == true`.
    - It becomes false once this form's photo save succeeds.
    - `take(fresh)` keeps it true only while `fresh.details.missing` still lists the photo.
  - `private var photoOnCard: PreparedFile? = null`: the pick already saved to the card; `sendFiles` skips that photo.
  - `private suspend fun savePhotoToCard(photo: PreparedFile)`.
    - It calls `myCard`, then `uploads.batch.ensure(role, listOf(photo))`, then `saveCard`.
    - It throws on any failure. A missing staff role or staff id at `pilotBranchId` is an `IllegalStateException`.
    - Today's staff branch of `sendFiles` calls it too.
  - `FIELDS` gains `"photo"`.
    - `validate` sets `errors["photo"] = K.DETAILS_REQUIRED` when `photoRequired && photo !is PictureSlot.New`.
    - `incompleteFields` applies the same rule in its local check.
  - `submit` while `photoRequired`:
    1. Validate.
    2. Set `busy`.
    3. Run `savePhotoToCard`. On failure: `error = errorRef(e)`, return, with no PUT and no certificate sent.
    4. Set `photoRequired = false` and `photoOnCard = file`.
    5. `writeDetails()`, then `sendFiles()` (certificates, and a photo picked after `photoOnCard`), as today.

    Otherwise the order is unchanged.
- Produces, in the screen:
  - `PhotoPicker` shows `RequiredLabel(str(K.CARD_EDIT_PHOTO), required = state.photoRequired && !frozen)` above the frame.
  - Under the buttons, the error `state.errors["photo"]` is tagged `details-photo-error`.
  - `MutedText(str(K.DETAILS_OPTIONAL))` shows only when `!state.photoRequired`.
- Produces, in the card editor:
  - `PictureSlotEditor(…, keepStored: Boolean = false)`: when `keepStored` is true, Remove is offered only for a `PictureSlot.New`.
  - `CardEditScreen` passes `keepStored = true` for the photo.
  - `CardEditModel.removePicture(SLOT_PHOTO)` puts the slot back to `PictureSlot.Keep` (the pick is dropped) and never sets `Remove`.
  - The snapshot's `removePhoto` and its `add("photo_media_id")` go.

- [ ] **Step 1: Check the models** (regenerated in Task 2)
  Run: `node scripts/openapi/kotlin.mjs --check`
  Expected: exit 0, with `Missing.PHOTO` present
- [ ] **Step 2: Write the failing tests**
  - `DetailsFormModelTest`, with a staff `details(missing = listOf("photo"))`:
    - `` `photo in missing and no pick shows details required at the photo and sends nothing` ``
    - `` `photo in missing sends GET me card, the upload, PATCH card, then PUT me details, then certificates` ``: asserted on the request order.
    - `` `a failed photo save shows its error and sends no PUT and no certificate` ``: PATCH card answers `MEDIA_INVALID`, so `state.error == "MEDIA_INVALID"`.
    - `` `after the photo saved and PUT failed, the retry sends one upload and one PATCH card in all and a second PUT` ``
    - `` `DETAILS_INCOMPLETE with photo in me details missing marks the photo` ``
    - `` `save sends PUT me details then the photo, then certificates` `` (`:228`) stays, with no photo in `missing`.
  - `DetailsFormScreenTest`:
    - With `photo` in `missing`, the photo label carries the star and no `לא חובה` shows under it.
    - A member's photo label has no star and keeps `לא חובה`.
    - Use the star helpers the file already uses for the email.
  - `CardEditModelTest`:
    - `` `a stored photo cannot be removed: removePicture keeps it and Save sends no photo_media_id` ``
    - `` `a picked photo dropped returns to the stored one` ``
  - `CardEditScreenTest:83`:
    - With a stored photo and background, `media.remove` shows once (the background's).
    - After a photo pick, it shows twice.
- [ ] **Step 3: Run them to see them fail**
  Run: `bash scripts/android-gate.sh`
  Expected: FAIL on the tests above
- [ ] **Step 4: Implement.** Load `frontend-design` before changing `PhotoPicker`.
- [ ] **Step 5: Run the gate to see it pass**
  Run: `npx -y pnpm@12.4.1 strings:kotlin && bash scripts/android-gate.sh`
  Expected: PASS, with no drift
- [ ] **Step 6: Commit**: `feat(android): staff photo first while the form needs it; a stored card photo is kept (D505)`.

### Task 5: Windows

**Files:**
- Modify: `apps/desktop/src/renderer/auth/DetailsForm.tsx` (`:75-105`, `:150-170`, `:186-227`, `:257-273`)
- Modify: `apps/desktop/src/renderer/branch/CardEditorDialog.tsx:174-199`
- Test: `apps/desktop/test/renderer/auth/DetailsForm.test.tsx`, `apps/desktop/test/renderer/branch/cardEditor.test.tsx`

**Interfaces:**
- Consumes: `me.details.missing` containing `'photo'`, and the card PATCH refusing a null (Task 2).
- Produces, in `DetailsForm`:
  - `const [photoRequired, setPhotoRequired] = useState(details?.missing.includes('photo') === true)`. `adopt(fresh)` keeps it true only while `fresh.missing` lists the photo.
  - `const sentPhoto = useRef<{ token: string; mediaId?: string; saved: boolean } | null>(null)`: what the current pick uploaded and whether the card holds it. `choosePhoto` and `dropPhoto` clear it.
  - `savePhoto(): Promise<string | null>` returns null when the photo is saved or there is nothing to save, and otherwise the failure text.
    - The text is `failureText` of the failed result, or of a thrown failure from `upload`, as in `CardEditorDialog.tsx:133-135`.
    - It reuses `sentPhoto.current.mediaId` and does nothing once `saved`.
  - In `save()`:
    - `validate` adds the photo error when `photoRequired && !photo`. The error is `details.required` under the drop, tagged `data-testid="details-photo-error"`.
    - While `photoRequired`: run `savePhoto()` first. A failure is `setFailure(text)` and stops. Success sets `setPhotoRequired(false)`. Then `putMyDetails`.
    - After the PUT, `savePhoto()` is a no-op for that saved pick, so `photo-failed` only follows an optional photo.
  - `FileDrop required={photoRequired}`. The `details.optional` line shows only when `!photoRequired`.
- Produces, in `CardEditorDialog.slotView('photo')`: the Remove button shows only for `slot.status === 'ready'`, and clicking it calls `setSlot('photo', { status: 'idle' })`. The background slot is unchanged.

- [ ] **Step 1: Write the failing tests**
  - `DetailsForm.test.tsx`:
    - `'stars the photo when missing lists it, with no Optional line under it'`. The `:443-449` assertion (no star on the photo) stays, for a fixture without `photo`.
    - `'photo in missing and none chosen: details.required at the photo and no call'`.
    - `'photo in missing: upload, saveCard, then putMyDetails, in that order'`.
    - `'a failed saveCard shows its failure and sends no putMyDetails'`.
    - `'a putMyDetails failure after the photo saved: the retry uploads once and calls saveCard once in all'`: `media.upload` 1 call, `saveCard` 1, `putMyDetails` 2.
    - `:335` and `:373` stay as they are.
  - `cardEditor.test.tsx`:
    - `'a stored photo has no Remove; a picked one can be dropped back to the stored one'`. With a stored photo there is no `[data-testid="photo-remove"]`; after a choose it appears, and after a click `photo-preview` is gone and Save stays disabled.
    - `'a stored background can still be removed and sends background_media_id null'`.
- [ ] **Step 2: Run them to see them fail**
  Run: `npx -y pnpm@12.4.1 test:desktop`
  Expected: FAIL on the tests above
- [ ] **Step 3: Implement.** Load `frontend-design` before the layout change under the drop.
- [ ] **Step 4: Run the tests to see them pass**
  Run: `npx -y pnpm@12.4.1 typecheck && npx -y pnpm@12.4.1 test:desktop`
  Expected: PASS
- [ ] **Step 5: Commit**: `feat(desktop): staff photo first while the form needs it; a stored card photo is kept (D505)`.

### Task 6: docs

**Files** (each line gets the new wording below, in one sentence):
- `docs/API.md:334` (`PUT /me/details`): "A staff account that has not finished the form and has no photo on any of its cards is refused with `DETAILS_INCOMPLETE`."
- `docs/API.md:342` (`GET /me`): "`missing` also lists `photo` for an unfinished staff account with no card photo; the apps star the photo and save it to the card first."
- `docs/PERMISSIONS.md:187`: "…and their photo (a staff photo is replaced, never removed, D505) and certificates…"
- `docs/PERMISSIONS.md:191`: "Once a staff photo is set it can be replaced but not removed, by its owner or by a manager (`FORBIDDEN`)."
- `docs/FRONTEND_PLAN.md:112` and `:285` (card editor): "A stored staff photo has no Remove; a newly picked one can be dropped, which returns to the stored one."
- `docs/FRONTEND_PLAN.md:341`: "a round photo, starred and required for staff who have not finished the form and have no photo yet, optional otherwise".
- `docs/FRONTEND_PLAN.md:346`: "While `missing` lists `photo`, the staff photo goes to the card before the details, and a failure stops the Save; otherwise the photo and certificates follow the details as before."
- `docs/AUTH_AND_PILOT.md:12`: "a photo, required for staff on their first form (D505), optional for members".
- `docs/pilot/AUTHENTICATION.md:10`: "A photo is required for staff who have not finished the form and optional for members; a staff photo can later be replaced, not removed."
- `docs/pilot/DATA_MODEL_AND_API.md:52`: "`app.set_my_details` refuses an unfinished staff account with no card photo (`DETAILS_INCOMPLETE`), and `app.me_details()` carries `staff_photo`."
- `docs/pilot/DATA_MODEL_AND_API.md:696`: "`null` clears a field or file, except a stored photo (`FORBIDDEN`)."
- `docs/STAFF_MEMBER_FLOWS.md:114`: "a photo (required for staff on their first form, optional for members) and optional certificates for staff".
- `docs/DATABASE.md:250-251`: add `staff_photo` and the photo check. A new line after `:254`: "`app.guard_staff_photo` (`staff_cards_photo_keep`): `app_api` may replace a staff photo but never clear it (`FORBIDDEN`)."
- `docs/superpowers/specs/2026-11-23-required-marks-date-picker-design.md:23` (star map, staff form): add "the photo, while the staff member has none on any card (D505)".
- The `docs/WORKLOG.md` entry, the `docs/STATUS.md` line and the `docs/DECISIONS.md` implementation notes belong to the coordinator: the `missing` value, the photo-first order, `FORBIDDEN`, the trigger and the search key.

- [ ] **Step 1: Edit with a byte-preserving script**, then `git add` and `node scripts/update-manifest.mjs`
- [ ] **Step 2: Verify** (the coordinator's call, once all tasks are in). The reset wipes the hand-check seed while the user is on the emulator, so tell the user first and reseed afterwards with `$TEMP/omni-meta/hc/api.sh`. Without a reset, run `$TEMP/omni-meta/hc/ci-nodb.sh` plus the db and api projects.
  Run: `npx supabase db reset >/dev/null 2>&1 && GATE_ANDROID=1 bash scripts/gate.sh`
  Expected: PASS
- [ ] **Step 3: Commit**: `docs: the staff photo rules of D505`.
