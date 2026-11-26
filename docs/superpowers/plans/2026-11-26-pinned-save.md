# Pinned Save Bar (S15, S29) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** On the phone, Save stays at the bottom of every edit page, above the tab bar, with a save icon and the same size; a test pins that Save on the Edit branch page lands on the branch page. On Windows, Save gets the same icon.

**Architecture:** `Screen` (phone, `ui/Screen.kt`) gets an optional `pinned` slot: a bar drawn over the bottom of the page frame, lifted above the tab bar, the keyboard and a feedback note, with the scrolling content padded by the bar's measured height. Each edit page moves its Save from the scrolling form into that slot. `OmniDialog` gets an `actions` slot for the register window. Windows dialogs already keep their footer in place, so Windows only gets the icon.

**Tech Stack:** Kotlin, Jetpack Compose, Robolectric (phone); React DOM, Vitest, Testing Library (Windows).

**Spec:** `docs/research/SLICE_2_UX_RESEARCH.md` sections S15 and S29 (untracked, in the main checkout at `C:\dev\omnichannel-platform\docs\research\`), and the user's answers below.

## The user's answers (AskUserQuestion, 2026-11-26)

- S15, what should change in where Save leads: **"Keep the flow, pin it with a test (Recommended)"**. The Edit branch page's own Save returns to the branch page; Save inside Gallery and inside Edit branch location returns to the Edit branch page. Nothing changes; a navigation test pins it.
- S29, the tab bar under the pinned Save: **"Keep the tab bar (Recommended)"**. Save sits just above the tab bar.
- S29, scope: **"All edit screens at once"** (the option named the card editor, gallery, branch location and register member), not "Edit branch page only (Recommended)".

## Global Constraints

- No test tag changes: `branch-edit-save`, `card-save`, `gallery-save`, `location-save`, `cert-add-save`, `series-save` and the register window's tags stay.
- No new strings and no changed strings. The icon is decoration: no content description.
- Save keeps its size: full width, 48 dp minimum height, primary (accent) fill with on-accent text (D143, D144: yellow is a fill, never text on white).
- The bar holds Save only. Back, Cancel, Remove, "Check on the map", "Gallery" and "Edit branch location" stay where they are.
- Save's enabled and busy conditions do not change. Where a page shows no Save today (loading, load error, the certificate page before a file is prepared, the series page before the member loads or after it is saved), it shows no bar.
- The tab bar stays visible on these pages.
- Where Save leads does not change on any page (S15).
- The icon is Phosphor `floppy-disk`: `AppIcons.FloppyDisk` on the phone, `'floppy-disk'` in `icons.ts` (both already added; the parity test counts 49).
- Load the `frontend-design` skill before a styling or layout change (`.claude/rules/tools.md`).
- Phone tests: run one class at a time, `ANDROID_HOME="$(cygpath -u "$LOCALAPPDATA/Android/Sdk")" apps/android/gradlew -p apps/android --no-daemon -q testDebugUnitTest --tests "<class>"`. Never the whole suite in the foreground. Windows tests: from `apps/desktop`, `npx vitest run test/renderer/<file>`.
- Do not commit; do not edit docs; do not touch generated files.

## Review Focus

1. The keyboard is up on a short phone: the bar rides above the keyboard and the focused last field is still above the bar. Test in Task 2 (the last row's bottom is at or above the bar's top after scrolling to the end).
2. A big font or a long Hebrew label makes Save taller: the content's padding follows the bar's measured height, not a constant. Test in Task 2 (a two-line pinned child).
3. The crop screen is up over a form: the bar is out of the accessibility tree together with the form. Test in Task 3 (Edit branch page).
4. A feedback note shows ("Changes saved", "no camera app"): the note never covers Save. Test in Task 2 (the bar rises by the note's height).
5. The map on the location page holds the scroll (`scrollEnabled = false`): Save is still shown. Test in Task 3.

---

### Task 1: The icon (done by the main session)

`floppy-disk` in `apps/desktop/src/renderer/ui/icons.ts`, `FloppyDisk` in `apps/android/.../ui/AppIcons.kt`, count 49 in `apps/desktop/test/renderer/ui/titleIcon.test.tsx`.

### Task 2: Phone, the `pinned` slot and the dialog's `actions` slot

**Files:**
- Modify: `apps/android/app/src/main/kotlin/dev/omni/pilot/ui/Screen.kt`
- Modify: `apps/android/app/src/main/kotlin/dev/omni/pilot/ui/glass/OmniDialog.kt`
- Test: `apps/android/app/src/test/kotlin/dev/omni/pilot/ui/ScreenPinnedTest.kt` (new), the existing `OmniDialog` test file (add cases)

**Interfaces (produces):**
- `Screen(title, modifier, icon, clearNote, scrollEnabled, bottom, pinned: (@Composable ColumnScope.() -> Unit)? = null, content)`. `pinned` and `bottom` may both be given.
- `OmniDialog(..., actions: (@Composable ColumnScope.() -> Unit)? = null, content)`.

**Layout of the bar** (tag `screen-pinned`):
- Drawn in the frame's `Box` after the scrolling content, aligned to the bottom, full width. Its background is the page colour (`c.bg`) and runs down to the bottom edge of the frame, so nothing of the form shows between Save and the tab bar. A 1 dp line in `c.border` along its top. No shadow.
- Inside: 16 dp at the sides, 12 dp above the children, and below them 12 dp plus the lift. Children in a column, 8 dp apart.
- The lift under a tab bar (`LocalBottomInset > 0`) is the larger of `LocalBottomInset` and the keyboard's height, as `contentBottomPadding` computes it. Outside a tab bar the frame's own safe-drawing padding already clears the system bar and the keyboard, so the lift is 0.
- While a `Feedback` note shows, the lift grows by `Feedback.heightPx`, whatever `clearNote` says.
- The scrolling content's bottom padding grows by the bar's measured height (the bar's own height above the lift), so the last item scrolls clear of the bar. Measure it; do not assume 72 dp.
- In the accessibility order the bar comes after the content. The frame's `modifier` (the pages pass `clearAndSetSemantics {}` while cropping) covers the bar too.
- `title = null` pages work the same way.

**`OmniDialog` actions:** when `actions` is given, they are drawn under the scrolling column, inside the panel, 12 dp below it, and do not scroll. The scrolling column keeps `weight(1f, fill = false)`.

- [ ] **Step 1: tests first** in `ScreenPinnedTest` (use the test helpers the other `ui` tests use: `rule.setOmni`, the 360 x 640 dp qualifier where the suite sets one):
  - `the pinned bar is shown without scrolling a tall page`: 40 rows of text, `pinned = { OmniButton("Save", {}, Modifier.testTag("pin")) }`; `pin` is displayed and `screen-pinned` exists.
  - `the pinned bar sits above the tab bar`: with `LocalBottomInset provides 80.dp`, the bottom of `pin` is at least 80 dp above the root's bottom.
  - `the last row scrolls clear of the bar`: after `performScrollTo()` on the last row, its bottom is at or above the top of `screen-pinned`.
  - `a taller bar pads the content by its own height`: the same with two stacked buttons in `pinned`.
  - `a feedback note lifts the bar`: `Feedback.setHeight(px)` for 60 dp moves the bottom of `pin` up by 60 dp; reset the height in the test's teardown.
  - `a page without pinned has no bar`: no `screen-pinned` node.
  - `a held scroll keeps the bar`: `scrollEnabled = false`, `pin` is displayed.
  - Dialog: `actions stay under a scrolling body`: a dialog with 40 rows and `actions = { OmniButton("Go", {}, Modifier.testTag("go")) }`; `go` is displayed without scrolling, and its top is at or below the scrolling column's bottom. `a dialog without actions is unchanged`.
- [ ] **Step 2:** run the class, see the new cases fail to compile or fail.
- [ ] **Step 3:** implement both slots. Update the KDoc of `Screen` (what `pinned` is, and that `bottom` is still never pinned) and of `OmniDialog`.
- [ ] **Step 4:** run `ScreenPinnedTest`, the `OmniDialog` test class and one existing page test class that uses `Screen` (`dev.omni.pilot.home.HomeScreenTest`); all pass.

### Task 3: Phone, the pages

**Files (all under `apps/android/app/src/main/kotlin/dev/omni/pilot/`):**
- `branch/edit/BranchInfoEditScreen.kt` (`branch-edit-save`), `branch/edit/CardEditScreen.kt` (`card-save`), `branch/edit/GalleryEditScreen.kt` (`gallery-save`), `branch/edit/LocationEditScreen.kt` (`location-save`), `branch/edit/CertificateAddScreen.kt` (`cert-add-save`), `members/SeriesFormScreen.kt` (`series-save`): Save moves from the scrolling form into `Screen(pinned = ...)` and gets `icon = AppIcons.FloppyDisk`.
- `members/RegisterMemberDialog.kt`: the three button groups (the form's Cancel and Continue, the confirmation's Back and Confirm, and the failed state's Retry, Open member and Cancel) move into `OmniDialog(actions = ...)`. No icon: none of them says Save.
- Icon only, the button stays where it is: `branch/edit/CertificateList.kt` (`cert-rename-save`), `account/MyDetailsSection.kt` (`my-details-save`), `staff/StaffPanel.kt` (`staff-save`), `tours/TourDetailScreen.kt` (`tour-edit-confirm`, only where its text is `K.TOURS_SAVE`).
- Not touched: `onboarding/DetailsFormScreen.kt` ("Save and continue" is a step of sign-up, not an edit page).
- Tests under `apps/android/app/src/test/kotlin/dev/omni/pilot/`: `branch/edit/BranchEditScreensTest.kt`, `branch/edit/CardEditScreenTest.kt`, `branch/edit/CertificateAddScreenTest.kt`, `branch/edit/LocationEditScreenTest.kt`, the series form's and the register window's test classes, `shell/AppRootTest.kt`.

**Rules:**
- A pinned Save is no longer inside a scrolling node, so `performScrollTo()` on it throws: remove those calls. Find every test that reaches these tags (`grep -rn "branch-edit-save\|card-save\|gallery-save\|location-save\|cert-add-save\|series-save" apps/android/app/src/test`).
- `BranchEditScreensTest` has a case that reads `positionInRoot.y` of `branch-edit-save` (about line 189): read what it asserts and keep its meaning; if it asserts Save's place among the form's buttons, replace it with "Save is displayed while the form is scrolled to its top and to its end".
- On the series page the muted line that says why Save is off (`series-no-profile`) stays as the last line of the form.
- On the location page "Check on the map" and Remove stay in the form, Remove last.
- On the Edit branch page "Gallery" and "Edit branch location" stay in the form.
- The page shows the bar only in the state where it shows Save today.

- [ ] **Step 1: tests first.** For each of the six pages, one case: with the form loaded, Save is displayed without scrolling. On the Edit branch page also: `the bar leaves the accessibility tree while cropping` (with the crop screen up, no node tagged `branch-edit-save` is found in the merged tree), and Save draws the floppy icon (use the suite's `drawsIcon` helper if a button's icon can be reached with it; otherwise skip the icon assertion and say so). On the location page: Save is displayed after the map was touched. Register window: with the form state, `register-continue` and `register-cancel` are displayed without scrolling at 360 x 640 dp; in the confirmation state `register-confirm`; in the failed state `register-retry`.
- [ ] **Step 2:** run each class, see the new cases fail.
- [ ] **Step 3:** move the buttons, add the icons, fix the `performScrollTo()` calls.
- [ ] **Step 4 (S15):** in `AppRootTest`, next to the Edit branch cases (about lines 484-500), add `Save on the Edit branch page lands on the branch page`: open the Branch tab, tap `branch-edit-open-info`, change the Hebrew address (`branch-edit-address-he`), tap `branch-edit-save`, then wait until `branch-edit-screen` is gone and `branch-edit-open-info` is shown. Add `Save in the gallery returns to the Edit branch page` only if the test's fake server can accept a gallery write without new plumbing; otherwise say it was left out. **If the first case fails, stop and report what the screen shows: that would be a real navigation bug, not something to work around.**
- [ ] **Step 5:** run each touched test class one at a time; all pass. Then `apps/android/gradlew -p apps/android --no-daemon -q lintDebug` in the background with its output to a file, and report its result.

### Task 4: Windows, the icon

**Files:**
- Modify: `apps/desktop/src/renderer/ui/ButtonIcon.tsx`: `ButtonIconName = 'add' | 'edit' | 'save'`, `save: 'floppy-disk'`; update the comment.
- Modify, `icon="save"` on each `Button` whose text is exactly one of `branchEdit.save`, `cardEdit.save`, `standing.save`, `tours.save`: `branch/BranchInfoDialog.tsx`, `branch/GalleryDialog.tsx`, `branch/LocationDialog.tsx`, `branch/CardEditorDialog.tsx` (two sites), `branch/CertificateEditor.tsx`, `account/MyDetails.tsx`, `staff/StaffPanel.tsx`, `members/SeriesDialog.tsx`, `tours/TourDialog.tsx` (only when the label is `tours.save`, not `tours.book`). Confirm the list with a search for those four keys; report any other site and treat it the same way.
- Not touched: `auth.setPin.save` ("Save PIN") and `details.save` ("Save and continue").
- The register member window: find it (search `memberAdmin.registerTitle`). If its Cancel, Continue, Back and Confirm buttons are in the dialog's `actions` footer, change nothing and say so. If they are in the scrolling body, move them to `actions`.
- Tests: the test that covers `ButtonIcon` or `Button`'s icon (find how the plus and pencil are asserted and assert `save` the same way); one assertion per dialog file above that its Save button holds the icon, in that dialog's existing test file.

- [ ] **Step 1:** tests first, see them fail. **Step 2:** implement. **Step 3:** run each touched test file; then `npx tsc --noEmit -p apps/desktop` (or the package's own typecheck script) clean.
- For each of the ten Save sites report whether the button is in a `Dialog` `actions` footer or in a page, so the handoff can say where Windows already keeps Save in place.

### Task 5: Docs and the gate (main session)

DECISIONS rows D524 (S15) and D525 (S29) with one implementation note, `FRONTEND_PLAN.md`, `STATUS.md`, the slice rows, WORKLOG, manifest; `npx supabase db reset`, then `GATE_ANDROID=1 bash scripts/gate.sh`.

## Claude's rulings (to confirm)

1. "All edit screens" is read as every full page of the phone app that ends in a button saying Save: the Edit branch page, the card editor, the gallery, the branch location, and also the two the option did not name, adding a certificate and the standing sessions form. The register window is a pop-up, not a page: its buttons stay at the bottom of the window while its fields scroll.
2. Not pinned: Save inside part of another page (My details in Settings, the staff panel, renaming a certificate, editing a tour), and "Save and continue" at sign-up.
3. The save icon goes on every button whose whole text is "Save", pinned or not, in both apps, as the plus and the pencil follow the button's meaning (D415). "Save PIN", "Save and continue", Continue and Confirm get no icon.
4. The icon is Phosphor's `floppy-disk` (D445 icons were the user's choice; this one is Claude's).
5. The bar is the page colour with a thin line on top, and its colour runs under the tab bar, so the form does not show between Save and the tabs.
6. While a note shows at the bottom ("Changes saved"), the bar rises above it for those four seconds.
7. With the keyboard up the bar rides above the keyboard.
8. A page shows the bar only when it shows Save today; nothing is added to a loading or failed page.
9. Windows: its edit windows already keep Save in a footer that does not scroll, so it gets the icon only.
10. S15: no change in where Save leads; the new test presses `branch-edit-save`.

## Changed during execution

- Task 2's bar is laid out under the scrolling body (a column: the body takes the rest of the height, the bar sits below it), not drawn over the bottom of the page with the content padded by its measured height. Drawn over the page, the scroll viewport still ran under the bar, so an item scrolled into view (`performScrollTo()`, and a field taking focus) could come to rest behind Save: seven `CertificateListTest` cases tapped the pinned Save instead of a certificate's buttons. `ScreenPinnedTest` pins it (`a row scrolled to lands above the bar, not under it`). The look is unchanged.
