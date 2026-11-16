# Android change list Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the user's Android change list (30 items, handed over 2026-11-11), one item at a time.

**Architecture:** One branch, `feat/android-change-list`, in the worktree `.claude/worktrees/android-change-list`. Each list item is one task with its own commit. This file grows: a task's section is written when its turn comes, after its open questions are asked. Most items are Android only; an item that changes a rule or the API contract also changes the server and the Windows app, and says so.

**Tech Stack:** Kotlin and Jetpack Compose (`apps/android`), TypeScript (Hono API, Zod contract, React DOM desktop), Vitest, Robolectric.

**Spec:** the user's list (their OneDrive hand-off file `frontend_changes_kotlin_app.md`, read on 2026-11-11 when they named it; do not open it again unasked) as summarised in the table below, and the decision row of each task in `docs/DECISIONS.md`.

## Global Constraints

- One task at a time, in list order unless the user reorders. Do not start the next task until the user has checked the current one on the emulator and said it is fine (user answer 2026-11-11, "Yes, I check each one").
- One commit per task after `bash scripts/android-gate.sh` passes (and the TypeScript tests of any package the task touched). A PR about every five tasks (user answer 2026-11-11, "One branch, PR every few tasks"), with `gh pr merge --auto --merge`.
- Open design questions go to the user through `AskUserQuestion` before the task's section is written. Each task records its decision in `docs/DECISIONS.md` (next free number) before code.
- New or changed Hebrew needs the user's approval; reuse approved strings where they fit. Strings live in `packages/strings/src/catalog.he.ts` and `catalog.en.ts`; run `npx -y pnpm@12.4.1 strings:kotlin` after changing them.
- Generated files are never edited by hand: `pnpm openapi:generate`, `pnpm openapi:kotlin`, `pnpm strings:kotlin`.
- The user hand-tests on the emulator `omni_pixel` against the local stack with `seed:local` data. Do not run `npx supabase db reset` while they test. A task that needs a migration applies it with `npx supabase migration up`; the full reset-and-gate run happens before a PR, followed by `bash scripts/android-device.sh` and `seed:local` again.
- The dev API (port 8790) runs from whichever checkout started it. After a task changes `apps/api` or a package it imports, stop that API process by PID and start it again from this worktree (`bash scripts/android-device.sh`), then install the new app build.
- `frontend-design` skill before any styling or layout change (`.claude/rules/tools.md`); D143/D144 colours.
- Docs keep their line endings; edit them with byte-preserving scripts. After `git add`, run `node scripts/update-manifest.mjs`, then `git add FILE_MANIFEST.json`, then commit, as separate commands.

## Review Focus

- A branch whose stored page still has a reception number from before task 1: the page and the editor must simply not show it, and a save must not fail.
- An older installed app that still sends `reception_phone_e164`: the strict body refuses it with `INVALID_REQUEST`; acceptable before the pilot (no released build), but say so in the PR.
- Task 2: Android's back (button or gesture) while a save is running on an edit screen must stay blocked; back on the code screen while a code check is running must do nothing; the branch page opened before sign-in must return to sign-in, not leave the app; a double back tap must not pop two screens.
- Task 3: after the gallery or location editor saves and returns to the edit screen, a Save there must not fail on a stale version, and text typed before opening the editor must still be there; the popup over the branch page before sign-in; right-to-left swipe order in the popup and scroll order in the row; a branch with no pictures (no row) and with one picture (no swipe); a picture whose signed link has expired.
- Task 4: an arrow-only stepper must still say its word to a screen reader and point the reading direction's way in Hebrew and English; a stepper with one side missing keeps the title centred; an icon beside text must not make a narrow button's Hebrew text wrap badly (the price and staff rows have two buttons side by side); no brand file for Google Maps or Waze may be in the repository before its approval (D416).
- Task 8: a day with more items than fit ("+N" plus the chips shown equals the day's items); February 2026 (four weeks) and a six-week month; a large font; the + button over the last week's corner cell; a cancelled appointment and a tour in a month cell; dark mode under Gold's theme (today's circle stays yellow with dark digits).
- Task 9: two quick swipes before the first settles (the period must end two on, not three); Today pressed during a slide; a tap on a week spot or a block while a slide settles must book or open in the week on show; 31 January swiped into February; right to left in Hebrew and left to right in English; a short month that scrolls inside the vertical pager; a tours entry; a member's Day view (strip and timeline); a title for a week across a year end; the view menu with a screen reader.

## The list

| # | Item (the user's words, shortened) | Status |
|---|---|---|
| L01 | Branch screen: the WhatsApp number goes, it is the reception number; the code-sender number is never shown | Task 1 below (D411): built; the user checked it 2026-11-11 ("task 1 looks right") |
| L02 | No in-app back button where Android's own back button does the job | Task 2 below (D412), with L21: built; the user approved it 2026-11-12 |
| L03 | Gallery is not its own screen when viewing a branch, only when a manager adds to it from the edit screen | Task 3 below (D413): built; the user approved it 2026-11-12 |
| L04 | Icons instead of text on buttons where intuitive (map location, previous and next week as arrows) | Task 4 below (D415, D416): built; the user approved it 2026-11-14; the arrows and Today turned yellow after it (D418, approved 2026-11-15); the map buttons stay words until Google and Waze approve their icons (step 6) |
| L05 | The Members button moves from the appointments screen to Home | Task 5 below (D417): built; the user approved it 2026-11-15 |
| L06 | Manager on the appointments screen: where is the add button? Tapping week cells does nothing | Task 7 below (D420): the + was there (the user keeps it); a tap on an empty week spot books at that time; built; the user approved it 2026-11-15 |
| L07 | Week and month cells become tall rectangles like Google or Outlook calendar; a manager's cell lists several appointments, one per line | Task 8 below (D421), from the user's Outlook picture (2026-11-15): an Outlook-like month with one chip per appointment and taller week hours; built; the user approved it 2026-11-15. Then task 9 (D422, D423, the user's follow-ups of 2026-11-15): a swipe moves the period, an Outlook-like top row and month grid; built; the user approved it and the new Hebrew 2026-11-16 |
| L08 | Remove the summary text between the calendar and the previous/next buttons (week and month views) | Task 6 below (D419), taken before L06 (user, 2026-11-15): built; the user approved it 2026-11-15 |
| L09 | Account screen shows the signed-in person's role. Staff only; members see no role (user, 2026-11-11: "later in the settings/account screen, for staff only, add their role somewhere in there") | Task 11 below (D425): the acting role on one line under the name; built; the user approved it 2026-11-16 |
| L10 | Account becomes Settings, with the account inside it; appointment colours on the same screen, not a sub-screen | Task 11 below (D426): one Settings screen with sections, the colours on it; built; the user approved it and the new Hebrew 2026-11-16 |
| L11 | Switching tabs in the bottom bar forgets the sub-screens that were open | not reproduced, waiting for the user (2026-11-16, [part 2](2026-11-16-android-change-list-2.md)): the user's answer was "It forgets; fix it", but no case was found. Tests of each tab keeping its page across visits to the others pass on the current code (`TabStackNavigationTest`, three added), and on the emulator Home (the members list, then a member's page), Notices (an open notice), Branch (the page editor) and Appointments (the chosen view and day) each came back as they were left. When the item was written a page opened from Home was moved into the Appointments tab; D414 ended that the same day. Tapping the tab one is already on returns it to its first screen by design (D283). Closed on 2026-11-16 unless it is reported again: after the report the user answered "go on its good" (Claude's reading of that answer) |
| L12 | Home title: "good morning/afternoon/evening/night, + full name" by time of day | done, D435 ([part 2](2026-11-16-android-change-list-2.md)); after the report the user answered "go on its good" on 2026-11-16, read by Claude as approval. As asked: the app receives no member name today, so this item adds it to what the app receives, and Settings then shows it for members too (user, 2026-11-16) |
| L13 | Icons beside screen titles | done, D437 ([part 3](2026-11-16-android-change-list-3.md)), waiting for the user's check. Every titled screen, and on Windows the page titles and the side menu (user, 2026-11-16); the icon chosen for each screen is Claude's |
| L14 | Staff screen: "you" instead of "your account", Hebrew too | done, D438 ([part 3](2026-11-16-android-change-list-3.md)), waiting for the user's check. Hebrew by form of address (user, 2026-11-16) |
| L15 | Phone numbers shown without the +972 prefix | done, D439 ([part 3](2026-11-16-android-change-list-3.md)), waiting for the user's check. Shown as 050-970-0001 (user, 2026-11-16) |
| L16 | Optional full name in English and in Hebrew; shown in the viewer's language when there is one | open (server and Windows too) |
| L17 | New appointment (manager): staff picker becomes a dropdown, under a new "appointment type" dropdown that filters it | open |
| L18 | A much nicer sign-in screen, with privacy policy and terms | open |
| L19 | The sign-in screen remembers the last account that signed in, like the desktop app | open |
| L20 | Other brands (WhatsApp, Google Maps, Waze) styled in their colours and logo | open |
| L21 | Code screen: no "change number"; Android's back button does it | in task 2 (D412): built; the user approved it 2026-11-12 |
| L22 | Code screen: "verify at the reception" appears only after a second send, in place of "send again" | open (the user's screenshot 094022) |
| L23 | Hebrew guiding text more direct ("כתוב לנו בוואטסאפ" rather than "ניתן לכתוב לנו בוואטסאפ") | open |
| L24 | "Phone isn't registered" instead of "wrong code" for an unknown phone | open (conflicts with D181; ask) |
| L25 | Ask for gender at registration instead of the form of address | open |
| L26 | Trainers set a custom colour per trainee, seen in their calendar | open |
| L27 | More member fields: gender, both-language names, email (contact only), birth date and age, membership plan (three plans); required in the pilot: a name in one language, phone, gender, birth date | open |
| L28 | A trainer's trainee list takes 8-10 s locally; at most 3-4 s on real Supabase | open (measure first) |
| L29 | Member list cards: personal and couples counts in short words, round picture on the other side, active badge, gender icon, age | open (the user's screenshot 104220) |
| L30 | Trainer booking: pick the member first (only members with any workouts, or linked to one who has couples workouts), then the type only when both are possible; same on the trainee side | open (with D410) |
| L31 | Dark mode's black becomes a dark grey (user, 2026-11-16: "can you turn the black in dark mode to be a dark grey instead ?"; not one of the 30) | Task 10 below (D424): charcoal `#1F1F1F`, Android and Windows; built; the user approved it 2026-11-16 |

Also waiting, not from the list: D410's greyed-out couples type (fold into L30), and a possible check that refuses a `+972` number that is too short (offered to the user 2026-11-11, not answered).

---

### Task 1 (L01): one branch number, WhatsApp only (D411)

The branch's own number is the reception's WhatsApp number, already stored as `branches.whatsapp_phone_e164` and already required. The separate reception phone leaves the API contract and both apps. Branches take no incoming calls, so the branch page has the WhatsApp button and the customer-service call button and no reception call button. No migration in this task: the column `branch_profiles.reception_phone_e164` stays in the database unused and is dropped by the first migration this list needs (L16 or L27), together with a re-made `app.public_branch_info`.

**Files:**
- Modify: `packages/api-contract/src/profiles.ts` (`BranchInfo.phones` loses `reception`; `BranchInfoBody` loses `reception_phone_e164`; the comment says "the two numbers")
- Modify: `apps/api/src/branch-info/load.ts` (no `reception` in the answer), `apps/api/src/branch-info/save.ts` (neither reads nor writes the column: the insert leaves it null, the update leaves it alone, the audit snapshot drops it)
- Regenerate: `packages/api-contract/openapi.json`, `apps/android/app/src/main/kotlin/dev/omni/pilot/api/model/*.kt`
- Modify: `apps/android/.../branch/ContactButtons.kt` (order: WhatsApp, customer service, Google Maps, Waze; WhatsApp takes the default button variant the reception button had; tag `branch-call-reception` is gone)
- Modify: `apps/android/.../branch/edit/BranchInfoEditModel.kt` (`enum class BranchPhone { Service, Whatsapp }`; draft, snapshot and body lose `reception`), `BranchInfoEditScreen.kt` (fields in order: WhatsApp with the existing label `K.BRANCH_EDIT_WHATSAPP_PHONE`, then customer service; tag `branch-edit-reception` is gone), `api/Endpoints.kt` (drop `reception_phone_e164` from the explicit-nulls list)
- Modify: `apps/desktop/src/renderer/branch/BranchInfoDialog.tsx` (two phone fields, WhatsApp first), `ContactActions.tsx` (no reception row)
- Modify: `packages/strings/src/catalog.he.ts`, `catalog.en.ts`: remove `branch.reception` and `branchEdit.receptionPhone` (no new strings); regenerate `strings/Generated.kt`
- Test: `packages/api-contract/test/contract.test.ts`, `packages/api-client/test/client.test.ts`, `apps/api/test/branch-info.test.ts`, `apps/desktop/test/renderer/branch/*.test.tsx`, Android `api/BranchWriteEndpointsTest.kt`, `api/WireNullsTest.kt`, `branch/BranchFixtures.kt`, `branch/BranchPageTest.kt`, `branch/BranchTabScreenTest.kt`, `branch/edit/BranchEditFixtures.kt`, `branch/edit/BranchEditScreensTest.kt`, `branch/edit/BranchInfoEditModelTest.kt`
- Docs: `docs/pilot/DATA_MODEL_AND_API.md` (the `branch_profiles` row marks `reception_phone_e164` as unused since D411; the branch-info routes), `docs/BRANCH_INFORMATION.md` line 15 ("reception, customer service and WhatsApp numbers" becomes the two numbers), `docs/API.md` if it lists the body, `docs/STATUS.md`, `docs/WORKLOG.md`

**Interfaces:**
- Produces: `GET /branches/:id/info` answers `phones: { customer_service, whatsapp }`; `PUT` body is `{ address_he, address_en, customer_service_phone_e164, whatsapp_phone_e164, background_media_id?, expected_version }`, strict, so a body with `reception_phone_e164` is `INVALID_REQUEST`. `whatsapp_phone_e164: null` is still refused ("The branch WhatsApp number cannot be cleared.").

- [x] **Step 1: failing server tests.** In `apps/api/test/branch-info.test.ts`: (a) a save without `reception_phone_e164` succeeds and the read's `phones` has exactly the keys `customer_service` and `whatsapp`; (b) a save that includes `reception_phone_e164: '+972501234567'` answers 400 `INVALID_REQUEST`; (c) a page whose row already holds a reception number (set it with the test's direct SQL helper) reads without `reception` and saves fine, and the stored column is unchanged. In `packages/api-contract/test/contract.test.ts`: `BranchInfoBody` rejects the extra key. Run them and see them fail.
- [x] **Step 2: contract and API.** Make the changes listed for `profiles.ts`, `load.ts`, `save.ts`; fix the other tests the change breaks (`client.test.ts` fixtures). Run `npx -y pnpm@12.4.1 openapi:generate` and `openapi:kotlin`. Run `npx vitest run apps/api/test/branch-info.test.ts packages/api-contract packages/api-client` (the project's usual invocation) and `npx -y pnpm@12.4.1 typecheck`: pass.
- [x] **Step 3: failing Android tests.** `BranchPageTest`: with a page that has both numbers, the tags `branch-whatsapp` and `branch-call-customer-service` exist and `branch-call-reception` does not; `branch-whatsapp` comes first. `BranchInfoEditModelTest`: the body sent has no `reception_phone_e164`; an empty WhatsApp field still blocks the save. `BranchEditScreensTest`: `branch-edit-whatsapp` and `branch-edit-service` exist, `branch-edit-reception` does not. See them fail.
- [x] **Step 4: Android code and strings.** Make the listed Android changes, remove the two strings, run `npx -y pnpm@12.4.1 strings:kotlin`. Run `bash scripts/android-gate.sh`: pass.
- [x] **Step 5: Windows.** Failing test first in `apps/desktop/test/renderer/branch/` (the dialog shows two phone fields and sends no `reception_phone_e164`; the contact actions show no reception row), then the two components. Run the desktop tests: pass.
- [x] **Step 6: docs, commit.** Docs as listed, STATUS line, WORKLOG entry; manifest; commit `feat(branch): one branch number, WhatsApp only (D411)`.
- [x] **Step 7: hand to the user.** Restart the dev API from this worktree (stop the old one by PID), install the build on the emulator, and ask the user to check: branch page buttons, the edit screen's two numbers, a save.

---

### Task 2 (L02 + L21): no in-app Back where Android's back does the job (D412)

Android only; no API, contract, Windows or string change. Every screen draws its own `OmniButton(str(K.COMMON_BACK), ...)` (there is no shared top bar), and inside the tabs `NavHost` (`shell/Tabs.kt`) Android's back already pops the same entry the button popped. The button goes; the screen's own `BackHandler`, where it has one, stays.

**Files** (under `apps/android/app/src/main/kotlin/dev/omni/pilot/`):
- Remove the Back button (tag in brackets): `account/AppointmentColoursScreen.kt` (`colours-back`), `branch/StaffCardScreen.kt` (`card-back`), `branch/PublicBranchScreen.kt` (`branch-public-back`; its `BackHandler` stays), `appointments/detail/AppointmentDetailScreen.kt` (`appt-back`), `appointments/detail/MoveScreen.kt` (`<tag>-back`), `branch/edit/CertificateAddScreen.kt` (`cert-add-back`; its `BackHandler` keeps cancelling the upload), `branch/edit/CardEditScreen.kt` (`card-edit-back`), `branch/edit/BranchInfoEditScreen.kt` (`branch-edit-back`), `branch/edit/LocationEditScreen.kt` (`location-back`), `branch/edit/VisibilityScreen.kt` (`visibility-back`), `branch/edit/GalleryEditScreen.kt` (`gallery-edit-back`), `desk/DeskApprovalsScreen.kt` (`desk-back`), `tours/TourDetailScreen.kt` and `tours/TourBookScreen.kt` (`tour-back`), `inbox/InboxDetailScreen.kt` (`inbox-back`), `members/PurchaseHistoryScreen.kt` (`purchases-back`), `members/SeriesFormScreen.kt` (`series-gone-back`, twice), `requests/RequestScreen.kt` (`request-back`), `sales/SalesScreen.kt` (`sales-back`), `staff/StaffScreen.kt` (`staff-back-screen`). A grep for `K.COMMON_BACK` is the truth; this list is the reading of 2026-11-11.
- Modify: `onboarding/PhoneScreen.kt`: the `change-number` button goes; on the code step a `BackHandler` does what the button did (`code = ""`, `vm.changeNumber()`), and does nothing while `state.busy`. On the number step back is not intercepted (it leaves the app, as now).
- Keep, do not touch: `staff/StaffViews.kt` (`staff-back`), `members/RegisterMemberDialog.kt` (`register-back`), `sales/PriceViews.kt` (`price-back`), `appointments/staff/BookingScreen.kt` (`other-consultant-back`), `sales/MonthlyView.kt` (month step), `media/ImageViewer.kt` and `media/PdfViewer.kt` (`viewer-close`), `accounts/RecoveryDialog.kt` (it uses `K.PHONE_CHANGE_NUMBER` as its confirm label).
- An `onBack` parameter that nothing in the screen uses any more is removed with its argument at the call site (`shell/Tabs.kt`, `shell/AppRoot.kt`); one that a `BackHandler` or an after-save path still uses stays.
- Where a removed button shared a row with another button, the other button keeps its place and takes the row; no other layout change (`frontend-design` only if a row has to be rearranged).
- Test: the screen tests that click a removed tag (13 test files use `-back` tags), `onboarding` phone screen tests. Android's back is driven through `LocalOnBackPressedDispatcherOwner` as in `branch/edit/BranchEditScreensTest.kt:147`.
- Docs: `docs/FRONTEND_PLAN.md` (one line under the Android notes: no in-app Back where the system back does the job, D412), `docs/STATUS.md`, `docs/WORKLOG.md`.

**Interfaces:** none.

- [x] **Step 1: failing tests.** Phone screen: on the code step there is no `change-number`; Android's back returns to the number step with the code field cleared; while the code check is running back does nothing; on the number step no handler is enabled. For each screen above: the tag is absent. For the screens with their own handler (`PublicBranchScreen`, `CertificateAddScreen`) Android's back still calls `onBack` (and still cancels the certificate upload). For the edit screens: back while busy is still swallowed (those tests exist; keep them green). If the tabs host has a test harness, one navigation test: open an appointment's details, Android's back shows the list again. See them fail.
- [x] **Step 2: code.** Remove the buttons and the dead `onBack` parameters, add the code-step handler. Tests that used a removed button to leave a screen now use Android's back. Run the affected test classes, then `bash scripts/android-gate.sh`: pass.
- [x] **Step 3: docs, commit.** Docs as listed; manifest; commit `feat(android): no in-app Back where Android's back does the job (D412)`. Found in the user's check and built after it, each with its own commit: back while a page is still opening, the emulator's `hw.keyboard=yes`, and D414 (back returns to the screen the page was opened from; back by key or swipe cross-fades).
- [x] **Step 4: hand to the user.** Install the build and ask the user to check: back from each kind of screen (details, edit, the branch page before sign-in), the code screen's back, and that the dialogs' Back step and the viewer's Close are still there.

---

### Task 3 (L03): gallery slider on the branch page, editors open from the edit screen (D413)

Android, plus one new string and the local fake data. No API or contract change; Windows unchanged. Load the `frontend-design` skill before the layout work; colours and shapes follow D143/D144 and the page's existing 12 dp corners.

**Files** (Android paths under `apps/android/app/src/main/kotlin/dev/omni/pilot/`):
- Modify: `branch/BranchPage.kt`. Order: background and name, `ContactButtons`, the manager's edit button, the gallery row, the hours card, then the rest. The gallery is one horizontally scrolling row (tag `branch-gallery`, cells `gallery-<index>`, content description `K.VIEWER_PICTURE_OF` as now) of square pictures with rounded corners, about a third of the screen wide so the next one peeks in; no heading; no row when there are no pictures. The 4-column grid goes. `EditButtons` shows only `branch-edit-open-info`.
- Create: `branch/GalleryPopup.kt`. The tapped picture pops out over the page on a dimmed scrim (tags `gallery-popup`, `gallery-popup-scrim`, `gallery-popup-pager`): a pager starting at the tapped index, swiped sideways in reading order like `media/ImageViewer.kt`; a tap on the scrim or Android's back closes it; no Previous, Next or Close buttons. `branch/BranchTabScreen.kt` and `branch/PublicBranchScreen.kt` show it in place of `GalleryViewer`, which goes if nothing else uses it. `media/ImageViewer.kt` stays for certificate pictures.
- Modify: `branch/edit/BranchInfoEditScreen.kt`: two secondary buttons after the form's fields, `branch-edit-open-gallery` (`K.BRANCH_EDIT_GALLERY`) and `branch-edit-open-location` (the new `K.BRANCH_EDIT_OPEN_LOCATION`), off while busy; parameters `onOpenGallery: () -> Unit` and `onOpenLocation: (() -> Unit)?` (null hides the button, with the gate the branch page used). `shell/Tabs.kt` passes them at the edit route; `BranchEditActions` on the page keeps only `info`.
- Modify: `branch/edit/BranchInfoEditModel.kt` (or the route) so that returning from the gallery or location editor after a save leaves the edit screen with the new version and the typed text (see Review Focus).
- Strings: `packages/strings/src/catalog.en.ts` `'branchEdit.openLocation': 'Edit branch location'`, `catalog.he.ts` `'עריכת מיקום הסניף'` (approved by the user 2026-11-11); `npx -y pnpm@12.4.1 strings:kotlin`. `branchEdit.location` stays (the editor's title, and Windows).
- Modify: `apps/api/src/local-seed/` (`write.ts` and friends): the Landmark branch page gets a verified location (HaArba'a St 13, about 32.0707, 34.7867; synthetic, no place id) and six generated pictures in its gallery, through the same media path the API uses. If the media path makes that more than a small addition, leave the pictures out, say so, and push sample images to the emulator with `adb` instead.
- Test: `branch/BranchPageTest.kt`, `branch/BranchTabScreenTest.kt`, the public branch screen test, a new `branch/GalleryPopupTest.kt`, `branch/edit/BranchEditScreensTest.kt`, `branch/edit/BranchInfoEditModelTest.kt`, `shell/` navigation tests, the local-seed test if there is one.
- Docs: `docs/FRONTEND_PLAN.md` (the change-list section; the plan 37 viewer line now names certificates only), `docs/STATUS.md`, `docs/WORKLOG.md`.

**Interfaces:** none outside Android. New string key `branchEdit.openLocation`.

- [x] **Step 1: failing tests.** Page: the row sits between the edit button and the hours card; cells are square and the row scrolls sideways with eight pictures; no row without pictures; the page has `branch-edit-open-info` and neither `branch-edit-open-gallery` nor `branch-edit-open-location`. Popup: a tap on `gallery-2` opens the popup on the third picture; a swipe shows the neighbour; a tap on the scrim closes; Android's back closes; `viewer-close`, `viewer-previous` and `viewer-next` do not exist; the same before sign-in. Edit screen: both open buttons exist and call their callbacks; the location one is absent when its callback is null; both are off while a save is out. Navigation: edit screen, gallery editor, Android's back, the edit screen is there with its typed text. Model: after the gallery editor saved, a Save from the edit screen succeeds. See them fail.
- [x] **Step 2: Android code and the string.** `frontend-design` first. Then the changes above; `strings:kotlin`. Affected test classes, then `bash scripts/android-gate.sh`: pass.
- [x] **Step 3: local fake data.** Failing test first where the seed has tests; then the location and the pictures; `npx -y pnpm@12.4.1 typecheck` and the seed's tests: pass. Run `npx -y pnpm@12.4.1 seed:local` against the local stack (no reset).
- [x] **Step 4: docs, commit.** Docs as listed; manifest; commit `feat(android): gallery slider on the branch page, editors open from the edit screen (D413)`.
- [x] **Step 5: hand to the user.** Restart the dev API from this worktree, install the build, and ask the user to check: the row and its scrolling, the popup (swipe, tap outside, back), the single edit button, the two buttons inside the edit screen, the Google Maps and Waze buttons with the test location, and the page before sign-in.

---

### Task 4 (L04): icons on buttons (D415)

Android only. No new strings, no API or contract change; Windows unchanged. Load the `frontend-design` skill before the layout work; colours and shapes follow D143/D144 and the existing buttons. The map buttons are step 5: the search for the apps' official icons (2026-11-12) found none that may be used without the brands' approval, and the user chose to ask the brands first and to have the app ready for the icons (D416).

**Design (within the existing system):** an arrow-only button is the Secondary button at its minimum size: a 48 dp circle with the same outline, fill, press depth and disabled look as `OmniButton(variant = Secondary)`, holding one 24 dp icon in the text colour. An icon beside text is 20 dp, sits before the text with an 8 dp gap, and takes the text's colour in every variant and state (yellow is never the icon's colour on white). Nothing else about the buttons changes.

**Files** (Android paths under `apps/android/app/src/main/kotlin/dev/omni/pilot/`):
- Modify: `ui/Button.kt`. `OmniButton` gains `icon: ImageVector? = null`, drawn before the text with `contentDescription = null`; a busy button shows its spinner in place of icon and text as now. New `OmniIconButton(icon, contentDescription, onClick, modifier, enabled)`: the 48 dp round Secondary button above, role Button, the description as its label.
- Modify: `calendar/PeriodHeader.kt`. The previous and next buttons become `OmniIconButton`s with `Icons.AutoMirrored.Filled.KeyboardArrowLeft` and `KeyboardArrowRight` (they mirror in Hebrew, so previous sits at the start and points to the start) and `prevLabel` / `nextLabel` as their descriptions. Tags stay `<tag>-prev`, `<tag>-next`, `<tag>-today`. A side without a handler keeps an empty 48 dp space so the title stays centred. Today stays a word button. The KDoc says arrows (D415).
- Modify: `branch/ContactButtons.kt`: the customer-service call button gets `Icons.Filled.Call`.
- Modify, plus icon (`Icons.Filled.Add`): the buttons that add or create something: `K.CERTIFICATE_ADD` (`branch/edit/CertificateList.kt`), `K.PRICES_ADD` (`sales/PriceViews.kt`), `K.STAFF_ADD` (`staff/StaffViews.kt`), `K.MEMBER_ADMIN_REGISTER` (`members/MembersScreen.kt`), `K.PACKAGES_ADD` (`members/PackagesSection.kt`), `K.STANDING_ADD` (`members/StandingSection.kt`), `K.STANDING_ADD_SLOT` (`members/SeriesFormScreen.kt`), and any other `OmniButton` whose English text in `packages/strings/src/catalog.en.ts` starts with "Add", "New" or "Register" and opens a form or adds an item. Not Book buttons, not Home's "◆ New tour" row (the ◆ is the tours marker).
- Modify, pencil icon (`Icons.Filled.Edit`): the buttons that open an editor: `K.BRANCH_EDIT_TITLE` (`branch/BranchPage.kt`), `K.CARD_EDIT` (`branch/StaffCardScreen.kt`), `K.BRANCH_EDIT_GALLERY` and `K.BRANCH_EDIT_OPEN_LOCATION` (`branch/edit/BranchInfoEditScreen.kt`), `K.STANDING_EDIT` (`members/StandingSection.kt`), and any other `OmniButton` whose English text starts with "Edit" or "Change" and opens an edit screen or dialog. Not Save buttons.
- Test: a new `ui/ButtonIconTest.kt` (or the existing button test), `calendar/PeriodHeaderTest.kt` if there is one, and the screen tests that find a stepper button by its text.
- Docs: `docs/FRONTEND_PLAN.md` (the change-list section; the D237 line on the steppers), `docs/STATUS.md`, `docs/WORKLOG.md`.

**Interfaces:** `OmniButton(..., icon: ImageVector? = null)`, `OmniIconButton(icon: ImageVector, contentDescription: String, onClick: () -> Unit, modifier: Modifier = Modifier, enabled: Boolean = true)`.

- [x] **Step 1: failing tests.** `OmniButton` with an icon shows the text and one icon node, and a screen reader reads only the text; busy hides both. `OmniIconButton` has the Button role, its description, a 48 dp touch target, and does nothing when disabled. `PeriodHeader`: `-prev` and `-next` carry the labels as content descriptions and show no text; a missing handler leaves no button but keeps the title centred; `-today` still shows its word; in Hebrew the previous button is to the right of the title. The branch page's call button, one add button and one edit button each have their icon. See them fail.
- [x] **Step 2: the code.** `frontend-design` first. Then the changes above. Fix the tests that looked for a stepper button by its text. Affected test classes, then `bash scripts/android-gate.sh`: pass.
- [x] **Step 3: docs, commit.** Docs as listed; manifest; commit `feat(android): arrows on the steppers, icons on call, add and edit buttons (D415)`.
- [x] **Step 4: hand to the user.** Install the build and ask the user to check: the arrows on the day, week and month steppers in Hebrew and English (calendar, booking, move, new tour, the member's own calendar), the Today button, the call button, an add button and an edit button.
- [x] **Step 5: the map buttons (D416).** The user's decision: ask the brands first, and have the app ready. Built with steps 1 to 3: `MapMarks` and its `Approved` value in `branch/ContactButtons.kt` (both empty, so the buttons are words), `OmniMarkButton` in `ui/Button.kt` (the round button with a mark in its own colours), `ContactButtons(..., marks)`, and `branch/ContactButtonsTest.kt` (words without a mark; round, 48 dp, no words, the name as the label and one row with marks; the same links; one brand at a time), which uses a stand-in drawable.
- [ ] **Step 6: when a brand approves.** The user sends Google's and Waze's approval requests. On an approval: the brand's own file as a drawable under `apps/android/app/src/main/res/drawable`, its name in `MapMarks.Approved`, the test's first case updated, a look at the mark's size inside the 48 dp circle against the brand's clear-space rule, the approval noted in `docs/DECISIONS.md`, and the user's check on the emulator.
---

### Task 5 (L05): the Members card on Home (D417)

Android only. No new strings, no API or contract change; Windows unchanged. The card copies the look of the Sales, Staff and Waiting-for-approval cards, so no styling work.

**Files** (Android paths under `apps/android/app/src/main/kotlin/dev/omni/pilot/`):
- Modify: `home/HomeViewModel.kt`: `seesMembers` (every staff role, `acting.role.isStaff()`, as the calendar button was).
- Modify: `home/HomeScreen.kt`: `onMembers`; a `MembersCard` (tag `home-members`, text `K.MEMBERS_TITLE`) after the next-appointment card or line and the New tour card, before the requests section and the other cards; the KDoc and the "coming soon" condition count it.
- Modify: `appointments/staff/StaffCalendarScreen.kt`: the Members button (`members-open`) and the `onMembers` parameter go.
- Modify: `shell/Tabs.kt`: Home passes `onMembers = { nav.openMembers() }`; `AppointmentsTab` no longer does. The members list keeps its route; it opens on top of Home (D414).
- Test: `home/HomeScreenTest.kt` (the card for each staff role, its place, none for a member, the click), `shell/AppointmentsNavigationTest.kt` and `shell/TabStackNavigationTest.kt` (the tests that opened the list from the calendar open it from Home; the calendar has no `members-open`).
- Docs: `docs/FRONTEND_PLAN.md` (change-list section), `docs/STATUS.md`, `docs/WORKLOG.md`.

- [x] **Step 1: failing tests.** Home shows `home-members` for a trainer, consultant, receptionist and manager, not for a member; on a manager's Home it sits below `home-new-tour` and above `requests-section` and `home-sales`; on a trainer's Home below the next-appointment card; a tap opens `members` with the Home tab selected, and Android's back returns to Home; the staff calendar has no `members-open`. See them fail.
- [x] **Step 2: the code.** The changes above. The navigation tests that used `members-open` keep what they test, moved to the Home card (a stack kept across a tab switch and popped by a tap on the active tab, a page mid-save, a double tap, Back during the opening). Affected test classes, then `bash scripts/android-gate.sh`: pass.
- [x] **Step 3: docs, commit.** Docs as listed; manifest; commit `feat(android): the Members card on Home, not on the calendar (D417)`.
- [x] **Step 4: hand to the user.** Install the build and ask the user to check: the card on Home for a manager and a trainer, the list and a member page opened from it, Back to Home, the calendar without the button.

---

### Task 6 (L08): no count line above the calendars (D419)

Android only. No new strings, no API or contract change; Windows unchanged. A removal, so no styling work: the grid moves up to sit 8 dp under the stepper, as the column's spacing already gives.

**Files** (Android paths under `apps/android/app/src/main/kotlin/dev/omni/pilot/`):
- Modify: `appointments/staff/StaffCalendarScreen.kt`: `WeekBody` and `MonthBody` lose their `CountLine` call; the private `CountLine` goes.
- Modify: `appointments/member/MemberAppointmentsScreen.kt`: the same in its `WeekBody` and `MonthBody`; its private `CountLine` goes. `RangeError` stays.
- Modify: `packages/strings/src/catalog.he.ts` and `catalog.en.ts`: `calendar.empty.week` and `calendar.empty.month` go (used nowhere else, Windows included); then `npx -y pnpm@12.4.1 strings:kotlin`. `calendar.count`, `calendar.countOne` and `calendar.empty.day` stay (the month cells' spoken labels and the day view).
- Test: `appointments/staff/StaffCalendarScreenTest.kt`, `appointments/staff/StaffCalendarToursTest.kt`, `appointments/member/MemberAppointmentsScreenTest.kt`.
- Docs: `docs/FRONTEND_PLAN.md` (change-list section), `docs/STATUS.md`, `docs/WORKLOG.md`.

- [x] **Step 1: failing tests.** Staff calendar (manager): the week and the month with one appointment, and an empty month, show no `view-count` node and no "1 appointment" text, and the grid is there. Tours entry (receptionist, My tours): the week and the month with no tours show no `view-count` and no "No tours in this range". Member: after the week's and the month's appointments are read, no `view-count`. See them fail.
- [x] **Step 2: the code.** The changes above. Affected test classes, the strings tests, then `bash scripts/android-gate.sh`: pass.
- [x] **Step 3: docs, commit.** Docs as listed; manifest; commit `feat(android): no count line above the week and month calendars (D419)`.
- [x] **Step 4: hand to the user.** Install the build and ask the user to check: the week and month views of the staff calendar, a tours entry and a member's own calendar, with and without appointments.
- [x] **Step 5: the user's first look (2026-11-15).** "remove that and the Tours list message": a member's day view loses "No appointments on this day" (`day-empty`) and the tours list its empty message (`tour-list-empty`); `tours.empty.calendar` leaves the catalog; `calendar.empty.day` stays for the month cells' spoken labels. Tests: a member's empty day and an empty tours list show neither, red first. Commit `fix(android): no empty message on an empty day or tours list (D419)`. The user approved the task without a second look: "its ok. for this small change we can just move on".

---

### Task 7 (L06): a tap on an empty week spot books at that time (D420)

Android only. No new strings, no API or contract change; Windows unchanged. No styling change (a gesture only), so no `frontend-design` work.

**Found first (2026-11-15):** with the manager signed in, the + button (`add-booking`) shows on a provider's calendar in every view, bottom corner (bottom-left in Hebrew); the user keeps it. In the Week view only a day's heading (`week-col-<day>`) reacts, opening that day; the day columns (`week-body-<day>`) do nothing.

**Files** (Android paths under `apps/android/app/src/main/kotlin/dev/omni/pilot/`):
- Modify: `calendar/WeekGrid.kt`. New parameters `onSpot: ((LocalDate, LocalTime?) -> Unit)? = null` and `spotLabel: String? = null`. With `onSpot`, each `week-body-<day>` column takes a tap (`pointerInput` + `detectTapGestures`): the tapped hour is `START_HOUR + floor(y / pxPerHour)` (y in dp from the column's top, clamped to `START_HOUR..END_HOUR-1`), and the tap calls `onSpot(day, LocalTime.of(hour, 0))` unless that hour on that day ends at or before now (Asia/Jerusalem). Blocks keep their own click; a tap on a block must not reach `onSpot`. Each column also gets a semantics custom action labelled `spotLabel` that calls `onSpot(day, null)`, only for today and later days. Without `onSpot` nothing changes. The KDoc says so (D420).
- Modify: `appointments/staff/StaffCalendarScreen.kt`. `WeekBody` takes `onBook` and `onBookTour` and passes `onSpot` with the + button's conditions: on a tour entry with `state.tourBookable`, `{ d, _ -> onBookTour(d, state.tourKey.takeIf { it != MY_TOURS_KEY }) }` with `spotLabel = str(K.TOURS_NEW)`; on a provider with `state.canBook`, `{ d, t -> onBook(d, t?.let { the instant of d at t in Asia/Jerusalem, ISO-8601 }, provider.id) }` with `spotLabel = str(K.APPOINTMENTS_ADD_BOOKING)`; otherwise `null`. The screen KDoc mentions it.
- Modify: `appointments/staff/BookingViewModel.kt`. A start that came with the form (`presetStart`) selects the earliest offered start of that day in `[preset, preset + 60 min)`; a start kept from before a reload (`cur.chosen`) still needs an exact match. A preset that is itself offered selects itself, as before.
- Test: a new `calendar/WeekGridTest.kt`; `appointments/staff/StaffCalendarScreenTest.kt` and `StaffCalendarToursTest.kt`; `appointments/staff/BookingViewModelTest.kt`.
- Docs: `docs/FRONTEND_PLAN.md` (change-list section), `docs/STATUS.md`, `docs/WORKLOG.md`.

**Interfaces:** `WeekGrid(..., onSpot: ((LocalDate, LocalTime?) -> Unit)? = null, spotLabel: String? = null)`.

- [x] **Step 1: failing tests.** `WeekGridTest` (a week after today's, so no hour has passed, plus one before it): a tap at 10:30 in a day column calls `onSpot(day, 10:00)`; a tap at the top calls it with 06:00; a tap on an appointment block calls `onAppointment` and not `onSpot`; a tap in a past week calls nothing; without `onSpot` a tap calls nothing and the column has no custom action; with it the column's custom action is labelled `spotLabel` and calls `onSpot(day, null)`. `StaffCalendarScreenTest`: a manager's week, a tap on an empty spot books that day, that hour's instant and the provider; a receptionist without consultant meetings (no + button): a tap books nothing. `StaffCalendarToursTest`: a receptionist on My tours, a tap opens New tour for that day with a null giver. `BookingViewModelTest`: a preset of 10:00 with offered 10:30 and 11:00 selects 10:30; a preset that is offered selects itself; a preset with no offered start in its hour selects nothing. See them fail.
- [x] **Step 2: the code.** The changes above. Affected test classes, then `bash scripts/android-gate.sh`: pass.
- [x] **Step 3: docs, commit.** Docs as listed; manifest; commit `feat(android): a tap on an empty week spot books at that time (D420)`.
- [x] **Step 4: hand to the user.** Install the build and ask the user to check: as the manager, a tap on an empty spot in the week opens booking for that day with a time from that hour chosen (or none when the hour is full); a tap on an appointment still opens it; as the receptionist on My tours, a tap opens New tour for that day; a spot in the past does nothing.

---

### Task 8 (L07): tall month cells, one line per appointment, taller week hours (D421)

Android only. No new strings ("+N" is digits), no API or contract change; Windows unchanged. Styling change: `frontend-design` loaded; the look follows the user's Outlook picture within D143/D144 (today on the accent circle with `onAccent` digits, never yellow text on white).

**Files** (Android paths under `apps/android/app/src/main/kotlin/dev/omni/pilot/`):
- Modify: `calendar/MonthGrid.kt`. `MonthGrid` takes the appointments and tours instead of a count map. Each day of the month gets its items (appointments and tours by their Asia/Jerusalem start date, in start order, ties by id). One continuous grid: the weekday letters (24 dp), then the weeks, all the same height, (height - letters) / weeks and at least 64 dp; when that does not fit, the grid scrolls. A cell has 0.5 dp lines (as the week grid), the `surface` fill for the selected day of the month, else `bg`; at the top centre the day's number in a 22 dp circle, on `accent` with `onAccent` digits for today (tag `month-today`), else plain; then the chips, 16 dp tall (more under a larger font), 2 dp apart, the cell's width less 2 dp a side: a 4 dp-rounded `blockLook` tint with a 3 dp bar on the leading edge and the start time (`JerusalemTime.formatTime`, 11 sp bold, LTR, one line, clipped); cancelled: `surface`, muted bar, struck time; a tour chip uses `tourSwatch` and "◆" before the time. Tags `month-chip-<id>`. When the day has more items than lines fit, the last line is "+N" (muted, LTR, centred, tag `month-more-<date>`), where N plus the chips shown is the day's item count. The neighbouring months' days keep a muted number, no chips, 0.4 alpha and no tap. The spoken label (the day and its count) and the tags `month-grid`, `month-week-<w>`, `month-day-<date>` stay; `month-dot-<date>` goes. The KDoc says so (D421).
- Modify: `calendar/WeekGrid.kt`: the `pxPerHour` default becomes 72 (D421 in the KDoc).
- Modify: `appointments/staff/StaffCalendarScreen.kt`, `MonthBody`: the column no longer scrolls; `MonthGrid` gets `state.appts`, `state.tours` and `Modifier.weight(1f)`; the count map goes.
- Modify: `appointments/member/MemberAppointmentsScreen.kt`, `MonthBody`: the same with `state.range` and no tours.
- Test: `calendar/MonthGridTest.kt`, `calendar/WeekGridTest.kt`, `appointments/staff/StaffCalendarScreenTest.kt`, `appointments/staff/StaffCalendarToursTest.kt`, `appointments/member/MemberAppointmentsScreenTest.kt`.
- Docs: `docs/DECISIONS.md` (D421), `docs/FRONTEND_PLAN.md` (change-list section), `docs/STATUS.md`, `docs/WORKLOG.md`.

**Interfaces:** `MonthGrid(year: Int, month: Int, appts: List<Appointment>, selected: LocalDate, onDay: (LocalDate) -> Unit, modifier: Modifier = Modifier, tours: List<Tour> = emptyList())`.

- [x] **Step 1: failing tests.** `MonthGridTest`: the existing four on the new signature; a day with two appointments shows two chips with their start times in start order and keeps its count label, a day without has none; a tour chip shows the diamond and its time; ten items on a day in 80 dp rows show fewer than ten chips and a "+N" line whose N plus the chips is ten; in a 600 dp box the five weeks of October 2026 share the height ((600 - 24) / 5 dp each); in a 200 dp box each week is 64 dp and the last week still exists; today's number has `month-today` in the current month; a neighbouring day's appointment gets no chip. `WeekGridTest`: the tap test at the new hour height, and a day column is 17 x 72 dp tall. Screen tests: the month waits on a chip, not a dot. See them fail.
- [x] **Step 2: the code.** The changes above. Affected test classes, then `bash scripts/android-gate.sh`: pass.
- [x] **Step 3: docs, commit.** Docs as listed; manifest; commit `feat(android): tall month cells with one line per appointment, taller week hours (D421)`.
- [x] **Step 4: hand to the user.** Install the build and ask the user to check: as the manager, a month with several appointments on a day (chips, "+N", a tap opens the day), today and the selected day, a tours entry's month, a member's own month, the week's taller hours, and dark mode.

---

### Task 9 (L07 follow-ups): a swipe moves the period, an Outlook-like top and month grid (D422, D423)

Android only; no API or contract change; Windows unchanged. New strings: twelve short month names and the "1 בנוב׳" pattern (D423), for the user's approval at step 4. A layout and gesture change: `frontend-design` loaded before the top row and the grid.

**Files** (Android paths under `apps/android/app/src/main/kotlin/dev/omni/pilot/`):
- Create: `calendar/PeriodPager.kt` (D422). `PeriodPager(period: LocalDate, unit: ChronoUnit, vertical: Boolean, prevLabel: String, nextLabel: String, onShow: (LocalDate) -> Unit, testTag: String, modifier: Modifier = Modifier, content: @Composable (LocalDate) -> Unit)`. [period] is the first day of the period on show (the day, the week's Sunday, the month's 1st); [unit] is `DAYS`, `WEEKS` or `MONTHS`. A `HorizontalPager` (reading direction: in right-to-left the next page is on the left, which Compose's pager does by itself) or a `VerticalPager` (next below), with a large page count and the first composition's period in the middle as the origin; page p draws `content(origin.plus(p - MID, unit))` inside a box tagged `<testTag>-page-<date>`. When the pager settles on a page whose period differs from [period], it calls `onShow(thatPeriod)` (an absolute period, so two quick swipes end two periods on, not three). When [period] changes from outside (Today, a tap in the strip, the view menu), the pager jumps to that page without a slide unless it is already there or a drag is under way. The pager carries two semantics custom actions labelled [prevLabel] and [nextLabel], calling `onShow(period.minus(1, unit))` and `onShow(period.plus(1, unit))`. Also two helpers: `periodStart(day, unit)` (the day, `JerusalemTime.weekOf(day).first()`, `day.withDayOfMonth(1)`) and `carryInto(selected, start, unit)` (DAYS: start; WEEKS: start plus the selected day's Sunday-first weekday index; MONTHS: start with the selected day of the month, clamped to that month's length). KDoc cites D422.
- Create: `calendar/CalendarTopBar.kt` (D423). `CalendarTopBar(view: CalendarView, selected: LocalDate, onView: (CalendarView) -> Unit, onToday: (() -> Unit)?, modifier: Modifier = Modifier)`: one row. On the leading side the title, big and bold (larger than the old `headlineSmall` heading), a heading for a screen reader, tag `calendar-title`: `calendarTitle(view, selected)`, the month of the period on show (`calendar.month.N`), with its year when that is not this year (Asia/Jerusalem); a week across two months gives both months joined by "–" (each with its year when not this year); the List view shows the selected day's month. At the other end, with 8 dp between: the Today button when [onToday] is given (round 48 dp, the accent fill of D418 with `onAccent` content: a calendar mark with today's day of the month in it; screen-reader word `K.APPOINTMENTS_TODAY`; tag `calendar-today`), then the view-menu button (round 48 dp, neutral `surface` with the 0.5 dp border, an Outlook-like mark of six dots in a rounded square, screen-reader word `K.CALENDAR_VIEW_LABEL`; tag `calendar-view-menu`) opening a menu of `K.CALENDAR_VIEW_DAY`, `_WEEK`, `_MONTH`, `_LIST` whose items keep the switch's tags `calendar-view-<view>` and mark the view on show (a check mark and `selected` semantics). `calendarTitle` is a plain function for the tests. KDoc cites D423. `ViewSwitch.kt` and its test go if nothing else uses them.
- Modify: `calendar/MonthGrid.kt` (D423): the weekday letters become a row of the grid's cells with the same 0.5 dp lines (still 24 dp); the 1st of a month, in the month or a neighbour, reads `calendar.monthFirstDay` ("1 בנוב׳" / "1 Nov") in place of the plain number (muted on a neighbour's day), on an accent pill (22 dp tall, `onAccent` text) when it is today. Everything else of D421 stays.
- Modify: `appointments/staff/StaffCalendarScreen.kt`. The "Appointments" heading and `ViewSwitch` go; `CalendarTopBar` comes first, then the `ProviderPicker`, the error banner and the body. `onToday` is given when today is not in the period on show (Day: the selected day; Week: its week; Month: its month; List: none) and calls `vm.select(today)`. No body has a `PeriodHeader`. `DayBody`: the `WeekStrip` inside `PeriodPager(periodStart(selected, WEEKS), WEEKS, vertical = false, APPOINTMENTS_PREV_WEEK, APPOINTMENTS_NEXT_WEEK, onShow = { vm.select(carryInto(selected, it, WEEKS)) }, "strip-pager")`, drawing that page's week; the `DayTimeline` inside `PeriodPager(selected, DAYS, false, CALENDAR_PREV_DAY, CALENDAR_NEXT_DAY, onShow = { vm.select(it) }, "day-pager", Modifier.weight(1f))`, drawing that page's day, with `free`/`onFree` only on the selected day. `WeekBody`: `WeekGrid` inside `PeriodPager(..., WEEKS, false, APPOINTMENTS_PREV_WEEK, APPOINTMENTS_NEXT_WEEK, ..., "week-pager")`, drawing that page's week, `onSpot` as before. `MonthBody`: `MonthGrid` inside `PeriodPager(first, MONTHS, vertical = true, CALENDAR_PREV_MONTH, CALENDAR_NEXT_MONTH, ..., "month-pager", Modifier.weight(1f))`, drawing that page's month with `Modifier.fillMaxSize()`. Every page gets `state.appts`/`state.tours`; a page of another period must show none of them (check that `DayTimeline` and `WeekGrid` keep only their own days' items, and filter if not). `vm.prev()`/`vm.next()` stay. The screen KDoc says so (D422, D423).
- Modify: `appointments/member/MemberAppointmentsScreen.kt`: the same top row in place of its heading and switch, and the same pagers in its `DayBody` (strip by week, timeline by day), `WeekBody` and `MonthBody`, with `select` and `state.range`; the `vm.range` effects stay keyed on the selected period.
- Modify: `packages/strings/src/catalog.he.ts` and `catalog.en.ts`: `calendar.monthShort.1` to `.12` (he: ינו׳, פבר׳, מרץ, אפר׳, מאי, יוני, יולי, אוג׳, ספט׳, אוק׳, נוב׳, דצמ׳ with U+05F3; en: Jan to Dec) and `calendar.monthFirstDay` (he `{day} ב{month}`, en `{day} {month}`); then `npx -y pnpm@12.4.1 strings:kotlin`. Follow `.claude/rules/strings.md`.
- Test: new `calendar/PeriodPagerTest.kt` and `calendar/CalendarTopBarTest.kt`; `calendar/MonthGridTest.kt`; `appointments/staff/StaffCalendarScreenTest.kt`, `StaffCalendarToursTest.kt`; `appointments/member/MemberAppointmentsScreenTest.kt`; any other test that clicks `calendar-view-<view>` directly opens the menu first; the strings package tests.
- Docs: `docs/FRONTEND_PLAN.md` (change-list section), `docs/STATUS.md`, `docs/WORKLOG.md`.

**Interfaces:** `PeriodPager(...)`, `periodStart(day: LocalDate, unit: ChronoUnit): LocalDate`, `carryInto(selected: LocalDate, start: LocalDate, unit: ChronoUnit): LocalDate`, `CalendarTopBar(...)`, `calendarTitle(view: CalendarView, selected: LocalDate): String` (composable, it reads strings).

- [x] **Step 1: failing tests.** `PeriodPagerTest`: in English (left to right) a swipe left calls `onShow` with the next week's Sunday and a swipe right with the previous one; in Hebrew a swipe right calls it with the next week; vertical, a swipe up calls it with the next month's 1st and a swipe down with the previous; the two custom actions carry the labels and call `onShow` with the previous and next period; changing [period] from outside shows `<tag>-page-<new date>` and does not call `onShow`; a tap on a button inside the page reaches the button and calls no `onShow`; `carryInto`: 31 January into February is 28 February 2026, a Wednesday into another week is that week's Wednesday, a day is itself. `CalendarTopBarTest`: the title of a month view of this year is the month alone, of another year with the year; a week from 29 November to 5 December 2026 reads "נובמבר–דצמבר"; Today shows only with its handler, carries today's day number and its word, and calls the handler; the view menu opens four items, marks the view on show and calls `onView`; in Hebrew the title is right of the buttons. `MonthGridTest`: the weekday row has lines like the cells; 1 October and the neighbouring 1 November read "1 באוק׳" and "1 בנוב׳" (in English "1 Oct"); a 1st that is today has the accent pill. `StaffCalendarScreenTest`: there is no "Appointments" heading, no switch and no `*-header-*`; the title follows the view (month, a two-month week); a swipe on `week-pager` (Hebrew: right) moves the selected day seven days on and reads that week; a swipe up on `month-pager` moves to the next month; a swipe on `day-pager` moves a day; a swipe on `strip-pager` moves a week keeping the weekday; Today returns and then hides; the view menu changes the view; a neighbour week page drawn with the current state has no `appt-block-*`. `StaffCalendarToursTest`: a tours entry's month swipes to the next month. `MemberAppointmentsScreenTest`: a member's top row, week and month swipe. See them fail.
- [x] **Step 2: the code.** The changes above. Affected test classes, the strings tests, then `bash scripts/android-gate.sh`: pass.
- [x] **Step 3: docs, commit.** Docs as listed; manifest; commit `feat(android): swipe between periods and an Outlook-like calendar top (D422, D423)`.
- [x] **Step 4: hand to the user.** (Approved 2026-11-16, the check and the Hebrew.) Ask the user to approve the new Hebrew (the short month names and "1 בנוב׳"). Install the build and ask them to check, as the manager and as a member: the top row (big month title, Today only away from today, the view menu), the month swipes up and down a month at a time, the week and the day swipe sideways (next from the left in Hebrew), the strip swipes a week, a tap on an empty week spot still books and a tap on a block still opens it, the weekday row and "1 בנוב׳" in the month, and dark mode.

### Task 10 (L31): dark mode's black becomes a dark grey (D424)

Android and Windows through the shared colours; no API, contract or string change. A colour change: `frontend-design` loaded first.

- Modify: `packages/client-core/src/theme.ts` (dark `bg` `#1F1F1F`, `surface` `#2A2A2A`, `border` `#3D3D3D`, `glassTint` `rgba(31,31,31,0.72)`, `glassSolid` `#1F1F1F`).
- Modify: `apps/android/app/src/main/kotlin/dev/omni/pilot/ui/theme/Tokens.kt` (the same three values, and `raised` `#303030`).
- Test: `apps/android/app/src/test/kotlin/dev/omni/pilot/ui/theme/TokensTest.kt` (the mirror test's dark values; its contrast tests stay as they are and must still pass: danger at least 4.5 to 1 on the page, a card and a window, a window at least 1.2 to 1 against the scrimmed page, muted text at least 4.5 to 1 on a window).
- Docs: `docs/DECISIONS.md` (D424), `AGENTS.md`, `docs/pilot/README.md`, `docs/pilot/SCREEN_JOURNEYS.md`, `docs/FRONTEND_PLAN.md`, `docs/STATUS.md`, `docs/WORKLOG.md`.

- [x] **Step 1: failing test.** The mirror test with the new dark values: 1 of 4 failed.
- [x] **Step 2: the code.** The two files above. `TokensTest` and the pixel tests, `typecheck`, the Windows app's tests, then `bash scripts/android-gate.sh`: pass.
- [x] **Step 3: docs, commit.** Docs as listed; manifest; commit `feat(theme): dark mode is a dark grey, not black (D424)`.
- [x] **Step 4: hand to the user.** (Approved 2026-11-16.) Install the build with the emulator in dark mode and ask the user to check the grey on Home, the calendar (appointment colours on the grey), a window over the scrim, the bottom bar and the sign-in screen, and whether the shade is right.

### Task 11 (L09, L10): the Account tab becomes Settings, with the staff role and the colours on it (D425, D426)

Android only; no API or contract change; Windows unchanged. New strings: `tabs.settings`, `settings.title` (הגדרות / Settings) and `settings.display` (תצוגה / Display), for the user's approval at step 4. A layout change: `frontend-design` loaded before the screen.

The screen, top to bottom, in one `Screen` (the scrolling one):

```
הגדרות
[error banner, when the account model has one]
+ account card (surface, the radius and padding of the Home cards) ------+
| staff display name        account-name   (only when the app has one)   |
| acting role, muted        account-role   (only for a holder of a staff role)
| verified phone            phone                                        |
| פנייה            [form-masculine] [form-feminine] [form-neutral]       |
| תפקיד פעיל       [role-<wire>] ...       (only with more than one role) |
+------------------------------------------------------------------------+
תצוגה                        settings-display (a section heading)
  מראה   [theme-light] [theme-dark] [theme-system]
  שפה    [lang-he] [lang-en]
צבעי תורים                   settings-colours (a section heading)
  the colours section: hint, error, retry, loading, one row per type
[ התנתקות ]                  sign-out
```

**Files:**
- Rename and modify: `account/AccountScreen.kt` to `account/SettingsScreen.kt`. `SettingsScreen(vm: AccountViewModel, colours: AppointmentColoursViewModel, me: Me, roles: List<ActingRole>, branchId: String, modifier: Modifier = Modifier)`; no `onColours`. Title `K.SETTINGS_TITLE`. The name is `me.branches.firstOrNull { it.branch_id == branchId }?.staff_display_name`, shown only when not blank. The role line shows when `roles.any { it.isStaff() }` and reads `str(roleKey(resolveActingRole(roles, storedRole)))`, the member role's name included when such a person acts as a member. The two section headings use one private `SectionHeading(text, tag)` (a heading for TalkBack: `semantics { heading() }`). Every existing tag keeps its name; `colours-link` goes.
- Rename and modify: `account/AppointmentColoursScreen.kt` to `account/AppointmentColoursSection.kt`. `AppointmentColoursSection(vm: AppointmentColoursViewModel, modifier: Modifier = Modifier)`: the same content in a `Column` (tag `appointment-colours`) without the `Screen` frame or a title; it still calls `vm.load()` once per model and shows the `ColourWindow`. Its tags keep their names.
- Modify: `shell/Tabs.kt`. `Tab.Account` becomes `Tab.Settings("settings", K.TABS_SETTINGS)` with `Icons.Outlined.Settings`; the `COLOURS` route and its constant go; the tab shows `SettingsScreen(account, colours, me, roles, services.pilotBranchId)` where `colours` is `services.retained("Home:colours") { services.appointmentColours() }` (not keyed by role: the colours belong to the account and survive a role switch). Anything that stores or compares the tab key `"account"` (saved tab, tests) follows the new key.
- Modify: `packages/strings/src/catalog.he.ts` and `catalog.en.ts`: add `tabs.settings` and `settings.title` (he `הגדרות`, en `Settings`) and `settings.display` (he `תצוגה`, en `Display`); remove `tabs.account` and `account.title` only if nothing else in the repo (the Windows app included) reads them. Regenerate the Kotlin lookup with `npx -y pnpm@12.4.1 strings:kotlin`; never edit `strings/Generated.kt` by hand.
- Test: `account/AccountScreenTest.kt` becomes `account/SettingsScreenTest.kt`; `account/AppointmentColoursScreenTest.kt` becomes `account/AppointmentColoursSectionTest.kt` (the same ten cases against the section); `shell/TabStackNavigationTest.kt` and `shell/AppointmentsNavigationTest.kt` (every case that opened the colours page through `colours-link`); `shell/AppRootTest.kt` (the tab titles).
- Docs: `docs/FRONTEND_PLAN.md` (change-list section), `docs/STATUS.md`, `docs/WORKLOG.md`.

**Interfaces:** `SettingsScreen(...)` and `AppointmentColoursSection(...)` as above; `Tab.Settings`; `K.TABS_SETTINGS`, `K.SETTINGS_TITLE`, `K.SETTINGS_DISPLAY`. `AccountViewModel` and `AppointmentColoursViewModel` do not change.

- [x] **Step 1: failing tests.** `SettingsScreenTest` (the six existing cases adapted, plus): the title reads the Settings string in Hebrew and in English; a manager with one role and a display name sees `account-name` with that name and `account-role` reading `account.role.manager`, and no `role-*` buttons; a holder of trainer and consultant sees `account-role` with the acting role, and after a tap on the other role's button the line reads that role; a holder of trainer and member acting as the member sees `account-role` reading `account.role.member`; a person who is only a member sees neither `account-name` nor `account-role`, and `phone` is there; a staff member whose display name is null or blank has no `account-name` node and still has `account-role`; the colour rows (`type-colour-<id>`) are on the screen with no navigation and `colours-link` does not exist; top to bottom the order is `phone`, `settings-display`, `theme-light`, `lang-he`, `settings-colours`, the first `type-colour-<id>`, `sign-out` (compare the nodes' `boundsInRoot` tops read from the unmerged semantics tree, without scrolling); with the colours read failing, `colours-retry` shows, `sign-out` is still there and a tap on it signs out; with twelve appointment types `sign-out` is reached by `performScrollTo` and works. `AppointmentColoursSectionTest`: the ten cases against the section. `TabStackNavigationTest` and `AppointmentsNavigationTest`: a case about the colours page itself goes; a case that used the colours page only as "a tab with a page open" uses a page of another tab instead; the report lists each case with what happened to it and why, and no case about the bottom bar's behaviour is dropped. `AppRootTest`: the tab titles with `K.TABS_SETTINGS`. Run the changed classes: they fail to compile or fail on the new assertions.
- [x] **Step 2: the code.** The changes above. The changed classes, the strings tests (`npx -y pnpm@12.4.1 --filter @omni/strings test`), `npx -y pnpm@12.4.1 typecheck`, then `bash scripts/android-gate.sh`: pass.
- [x] **Step 3: docs, commit.** Docs as listed; manifest; commit `feat(android): the Account tab becomes Settings with the role and the colours on it (D425, D426)`.
- [x] **Step 4: hand to the user.** (Approved 2026-11-16, the check and the Hebrew; the member's name comes with L12, the user's answer.) Ask the user to approve the new Hebrew (הגדרות, תצוגה). Install the build and ask them to check, as the manager, as a person with two roles and as a member: the last tab's name and icon, the name and role at the top, the role line after a switch, the colours on the same screen and a colour change, sign out at the bottom, Hebrew and English, light and dark.

Review focus for task 11, each pinned by a test in step 1: a failed colours read must not take sign-out with it; a staff member without a display name; a person with a staff role acting as a member; many appointment types pushing sign-out off the screen; the role line after a switch.
