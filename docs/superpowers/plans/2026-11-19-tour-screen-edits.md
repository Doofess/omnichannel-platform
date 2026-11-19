# Tour screen: switches and one edit window Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** On a tour's screen, on Android and Windows, arrival and joined become two switches. A pencil opposite the title opens one window that edits the guest's details and the time together, in place of the "Move the tour" and "Correct details" buttons.

**Architecture:** Client-only change on both apps; the API, its contract and the database stay as they are. The edit window sends the existing move request and the existing guest-correction request, only those whose fields changed: the move first, then the guest, the second with the version the first returned.

**Tech Stack:** Kotlin and Jetpack Compose (`apps/android`), React DOM in Electron (`apps/desktop`), `packages/strings` (the Kotlin lookup is generated from it).

**Spec:** the user's requests of 2026-11-19 on this branch, recorded as D478 and D479 in `docs/DECISIONS.md`:
- "instead of יש הצטרפות write נרשם / לא נרשם and turn into a switch type of component do the same to the arrived part -> i'm talking about the tour screen";
- the AskUserQuestion answers "Off, reads לא הגיע (Recommended)", "As you wrote: נרשם, הגיע (Recommended)" and "With the WhatsApp buttons (Recommended)";
- "instead of the two buttons -> move and edit details, lets make a pencil icon for editin the tour that will sit on the oppisite side of the title";
- the AskUserQuestion answer "One edit window".

The tour rules are D382 and D396-D404 (`AGENTS.md`, "Tours").

## Global Constraints

- Pair Android with Windows (D431). Every behaviour below lands on both apps in the same task.
- Copy lives in `packages/strings/src/catalog.he.ts` and `catalog.en.ts`, kept in key parity. Regenerate the Kotlin lookup with `npx -y pnpm@12.4.1 strings:kotlin`; never edit `Generated.kt` by hand.
- Remove keys that end up unused from both catalogs. Never write Hebrew through a Bash heredoc: use the Edit tool or a Python script saved with the Write tool.
- Exact copy:
  - `tours.attendance.came` = "הגיע" / "Came".
  - `tours.attendance.didnt` = "לא הגיע" / "Didn't come".
  - `tours.joined.yes` = "נרשם" / "Joined".
  - `tours.joined.no` = "לא נרשם" / "Didn't join".
  - New `tours.edit` = "עריכת הסיור" / "Edit tour".
  - New `tours.edit.timeSaved` = "השעה החדשה נשמרה." / "The new time was saved.".
  - Masculine as the user wrote: a guest has no form of address.
- Styling: load the `frontend-design` skill before any styling or layout change. Use the existing tokens only. Yellow is never text on white (D143); a yellow switch track is not text.
- Each app's existing permissions decide what shows; the server still enforces them. Marking needs the `mark` action, moving `move`, and the guest fields `edit_guest` with a guest not yet erased (D398).
- Tests run without the database: Android unit tests (Robolectric) and the desktop Vitest suite.

## Review Focus

1. A partial save: the move is saved and the guest correction then fails (network, VERSION_CONFLICT). The window must stay open, say the new time was saved, and send only the details on the next Save, never the move twice.
2. A save with nothing changed sends no request and closes the window.
3. An erased guest (D398, name and phone gone after 90 days), with `move` allowed: the window shows only the time, and the pencil still shows.
4. A tour nobody marked yet (`attended` null): the arrival switch is off and reads "לא הגיע". Turning it off after it was on sends `attended: false`, never null.
5. RTL: the pencil sits at the end of the title row, the left side in Hebrew and the right in English. The switch thumb moves toward the end side when on, mirrored in Hebrew.

Each line has its test in the task that owns it.

---

### Task 1: arrival and joined switches (both apps)

**Files:**
- Strings: `packages/strings/src/catalog.he.ts`, `catalog.en.ts`, then the generated `Generated.kt` (by the generator).
- Android: modify `apps/android/app/src/main/kotlin/dev/omni/pilot/tours/TourDetailScreen.kt:92-106`. Reuse `SwitchRow` from `members/RegisterMemberDialog.kt:52`, which is `internal` in the same module, as is. Test: `apps/android/app/src/test/kotlin/dev/omni/pilot/tours/TourDetailTest.kt`.
- Windows: create `apps/desktop/src/renderer/ui/Switch.tsx` and its CSS, then modify `apps/desktop/src/renderer/tours/TourDetail.tsx:123-125` and `:150-192`. Tests: `apps/desktop/test/renderer/tours/tours.test.tsx` and a new `apps/desktop/test/renderer/ui/switch.test.tsx`.

**Interfaces (produces):**
- Windows: `export function Switch({ checked, onChange, disabled, children, testId }: { checked: boolean; onChange: (next: boolean) => void; disabled?: boolean; children: ReactNode; testId?: string })`.
  - It renders `<button type="button" role="switch" aria-checked>`: the label text, then a track and thumb that are `aria-hidden`.
  - Its accessible name is the label. Space and Enter toggle it, as a native button does.
- Android tags: `tour-attended` and `tour-joined` replace `tour-attended-came`, `-didnt`, `-unmarked`, `tour-joined-yes` and `-no`.

- [ ] **Step 1: Tests.**
  - Android `TourDetailTest`:
    - `an unmarked tour's arrival switch is off and reads לא הגיע`;
    - `turning arrival on sends attended true and the label reads הגיע`;
    - `turning arrival off after on sends attended false, not null`;
    - `the joined switch reads נרשם or לא נרשם and sends joined`;
    - `the old arrival and joined choices are gone`.
  - Desktop `switch.test.tsx`:
    - `a switch is a button with role switch and aria-checked`;
    - `clicking or Space calls onChange with the opposite value`;
    - `a disabled switch does not call onChange`.
  - Desktop `tours.test.tsx` (English UI):
    - `arrival and joined are switches named by their state` ("Didn't come", "Didn't join" on an unmarked tour);
    - `turning arrival off after Came sends attended false`;
    - `with the switches shown, the facts list has no attendance or joined rows and the auto-detected note sits under the joined switch`;
    - `a viewer who cannot mark sees Didn't come for an unmarked tour`.
  - Update the existing tests that press the old buttons, and list them in the report.
- [ ] **Step 2:** Run the Android tour tests and the desktop tour and switch tests: expected FAIL.
- [ ] **Step 3: Implement.**
  - **Arrival** is on when `attended == true`. Turning it on sends `attended: true`; turning it off sends `attended: false`. The label is "הגיע" when on and "לא הגיע" when off, which covers null too.
  - **Joined** is on when `joined`, and sends `joined`. The label is "נרשם" when on and "לא נרשם" when off.
  - **Android:** the two `MutedText` headings and `ChoiceRow`s give way to two `SwitchRow`s, arrival first. The `tour-joined-auto` note stays under them.
  - **Windows:** when the person may mark (`canMark`), the facts list leaves out its attendance and joined rows, and the two switches sit in `tour-marks`, with the auto-detected note under the joined switch. When they may not mark, the facts rows stay with the new words, and null reads "Didn't come".
  - **Strings:** `tours.attendance.unmarked` goes once nothing uses it.
  - The Windows switch is disabled while a write is busy.
- [ ] **Step 4:** Run from the repo root:
  ```bash
  npx -y pnpm@12.4.1 strings:kotlin
  (cd apps/desktop && npx vitest run test/renderer/tours test/renderer/ui/switch.test.tsx)
  export ANDROID_HOME="$(cygpath -u 'C:/Users/HighL/AppData/Local/Android/Sdk')"
  (cd apps/android && ./gradlew --no-daemon -q testDebugUnitTest --tests 'dev.omni.pilot.tours.*')
  ```
  Expected: all pass.

### Task 2: the pencil and one edit window (both apps)

**Files:**
- Strings: as in Task 1. Add `tours.edit` and `tours.edit.timeSaved`. Remove `tours.correct`, `tours.confirmMove` and `tours.move` if nothing uses them afterwards.
- Android:
  - `tours/TourDetailScreen.kt`: the title row; the windows at `:199-228` become one `EditWindow`.
  - `tours/TourDetailViewModel.kt:229-319`: the move and correct sections become one edit form.
  - Test: `tours/TourDetailTest.kt`.
- Windows:
  - `tours/TourDetail.tsx`: the head at `:129-136`; the actions at `:206-215`; the dialogs at `:220-227`.
  - `tours/TourDialog.tsx`: the move mode becomes the edit mode, with `GuestFields`.
  - `tours/GuestDialog.tsx`: delete it if unused.
  - Tests: `test/renderer/tours/tours.test.tsx`.

**Interfaces (produces):**
- Android tags:
  - `tour-edit-open` (the pencil);
  - `tour-edit-dialog`;
  - `tour-edit-name` and `tour-edit-phone`;
  - the time fields with prefix `tour-edit`, through `TourTimeFields(..., tag = "tour-edit")`;
  - the giver chips with prefix `tour-edit`;
  - `tour-edit-confirm`, `tour-edit-error` and `tour-edit-saved`.
- `tour-move-open`, `tour-correct-open`, `tour-move-*` and `tour-correct-*` go away.
- Windows: the pencil is `<button aria-label="Edit tour">` holding `Icon name="pencil-simple"`. The window's title is "Edit tour".

- [ ] **Step 1: Tests** (the same cases on both apps, named the same).
  - **The pencil:**
    - `the pencil sits opposite the title and opens the edit window`. On Android it is the end of the title row; on Windows it comes before Close in the head.
    - `the move and correct buttons are gone`.
    - `no pencil when neither move nor edit_guest is allowed`.
    - `an erased guest with move allowed: the pencil opens a window with only the time`.
    - `edit_guest without move: only the name and phone`.
  - **Saving:**
    - `only the name changed: one guest request, the window closes`.
    - `only the time changed: one move request with the giver unchanged`.
    - `both changed: the move first, then the guest with the version the move returned`.
    - `nothing changed: Save sends nothing and closes`.
    - `a blank name or a bad phone sends nothing, not even the move`.
    - `the move fails: nothing is saved, the window stays with the error`.
    - `the move is saved and the guest fails: the window stays open, shows the new time was saved and the error, and the next Save sends only the guest`.
  - **The Cancel button** stays where it was.
- [ ] **Step 2:** Run the Task 1 Step 4 commands: expected FAIL.
- [ ] **Step 3: Implement.**
  - **The pencil.** Android uses the existing `OmniIconButton` with `AppIcons.PencilSimple` (a 48 dp target) at the end of a row that holds the title heading. Windows puts the pencil button in `detail-head`, before Close. Both are labelled `tours.edit` for screen readers.
  - **The window.**
    - It is titled `tours.edit` and opens with the tour's current values.
    - The guest name and phone come first, only with `edit_guest` and a guest present. Then the time fields, and the giver for roles that may change it, only with `move`.
    - Last comes one Save button (`tours.save`).
  - **Validation.** Check the name and phone before any request, with the rules the old correct window used (`normalizePhone`, `TOUR_NAME_MAX`).
  - **Sending.**
    - A changed time or giver sends `moveTour` first. A changed name or phone then sends `editTourGuest`, with `expected_version` taken from the tour the move returned.
    - Each request keeps its own idempotency intent, as today.
  - **A partial save.** If the move saves and the guest request fails, the window stays open. It shows `tours.edit.timeSaved` and the error, and its baseline time becomes the saved one, so the next Save sends only the guest request.
  - **Success.** On full success, close the window and show the feedback the correct window used (`FEEDBACK_SAVED`).
  - **Conflicts.** A VERSION_CONFLICT or NOT_FOUND reloads the tour, as `write()` does today.
- [ ] **Step 4:** As in Task 1. Then `npx -y pnpm@12.4.1 typecheck` and `npx -y pnpm@12.4.1 test:desktop`. Expected: all pass.
