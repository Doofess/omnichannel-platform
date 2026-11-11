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

## The list

| # | Item (the user's words, shortened) | Status |
|---|---|---|
| L01 | Branch screen: the WhatsApp number goes, it is the reception number; the code-sender number is never shown | Task 1 below (D411): built, waits for the user's check |
| L02 | No in-app back button where Android's own back button does the job | open |
| L03 | Gallery is not its own screen when viewing a branch, only when a manager adds to it from the edit screen | open |
| L04 | Icons instead of text on buttons where intuitive (map location, previous and next week as arrows) | open |
| L05 | The Members button moves from the appointments screen to Home | open |
| L06 | Manager on the appointments screen: where is the add button? Tapping week cells does nothing | open (find out first) |
| L07 | Week and month cells become tall rectangles like Google or Outlook calendar; a manager's cell lists several appointments, one per line | open (the user adds a picture) |
| L08 | Remove the summary text between the calendar and the previous/next buttons (week and month views) | open |
| L09 | Account screen shows the signed-in person's role | open |
| L10 | Account becomes Settings, with the account inside it; appointment colours on the same screen, not a sub-screen | open |
| L11 | Switching tabs in the bottom bar forgets the sub-screens that were open | open |
| L12 | Home title: "good morning/afternoon/evening/night, + full name" by time of day | open |
| L13 | Icons beside screen titles | open |
| L14 | Staff screen: "you" instead of "your account", Hebrew too | open |
| L15 | Phone numbers shown without the +972 prefix | open |
| L16 | Optional full name in English and in Hebrew; shown in the viewer's language when there is one | open (server and Windows too) |
| L17 | New appointment (manager): staff picker becomes a dropdown, under a new "appointment type" dropdown that filters it | open |
| L18 | A much nicer sign-in screen, with privacy policy and terms | open |
| L19 | The sign-in screen remembers the last account that signed in, like the desktop app | open |
| L20 | Other brands (WhatsApp, Google Maps, Waze) styled in their colours and logo | open |
| L21 | Code screen: no "change number"; Android's back button does it | open |
| L22 | Code screen: "verify at the reception" appears only after a second send, in place of "send again" | open (the user's screenshot 094022) |
| L23 | Hebrew guiding text more direct ("כתוב לנו בוואטסאפ" rather than "ניתן לכתוב לנו בוואטסאפ") | open |
| L24 | "Phone isn't registered" instead of "wrong code" for an unknown phone | open (conflicts with D181; ask) |
| L25 | Ask for gender at registration instead of the form of address | open |
| L26 | Trainers set a custom colour per trainee, seen in their calendar | open |
| L27 | More member fields: gender, both-language names, email (contact only), birth date and age, membership plan (three plans); required in the pilot: a name in one language, phone, gender, birth date | open |
| L28 | A trainer's trainee list takes 8-10 s locally; at most 3-4 s on real Supabase | open (measure first) |
| L29 | Member list cards: personal and couples counts in short words, round picture on the other side, active badge, gender icon, age | open (the user's screenshot 104220) |
| L30 | Trainer booking: pick the member first (only members with any workouts, or linked to one who has couples workouts), then the type only when both are possible; same on the trainee side | open (with D410) |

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
- [ ] **Step 7: hand to the user.** Restart the dev API from this worktree (stop the old one by PID), install the build on the emulator, and ask the user to check: branch page buttons, the edit screen's two numbers, a save.
