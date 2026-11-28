# Calendar Back to the First View (S24) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** On the phone, Android Back in the calendar returns straight to the view that was on show when the Appointments tab opened, and the next Back leaves the tab. On Windows, Alt+Left and the mouse's Back button do the same.

**Architecture:** UI state only, with no API, contract, migration or string change. Each calendar screen keeps its first view in saved UI state. While another view is on show, a Back handler (Android) or a key and mouse handler (Windows) returns to it, through the same call the view menu uses.

**Tech Stack:** Kotlin, Jetpack Compose, Robolectric (`apps/android`); React DOM, Vitest, Testing Library (`apps/desktop`).

**Spec:** the user's answers of 2026-11-28 (D535): "Straight to the first view (Recommended)" and "Alt+Left and the mouse's Back button (Recommended)". The research is `docs/research/SLICE_2_UX_RESEARCH.md` section S24. A D534 check found no documented behaviour in Google Calendar, Samsung Calendar or Outlook for Android, so the rule rests on Android's navigation guidance and the request's wording.

## Global Constraints

- The first view is the view on show when the calendar screen first showed its loaded view: the staff screen once `state.ready`, the member screen once its stored view has loaded, and the Windows page when it mounts.
- Back returns to the first view and keeps the selected day; the period follows that day. The next Back leaves the tab as today (the tab's normal Back, D239's remembered view unchanged by it).
- Returning goes through the view menu's own call (`vm.setView` for staff, `prefs.setCalendarView` for members, `choose` on Windows), so the remembered view (D239) becomes the view returned to.
- The Back handler is enabled only while the view on show differs from the first view (Android predictive back: enabled only while there is something to undo). The side menu's handler, and any later one for a view menu or search (S31, S33), sits on top and takes Back first.
- The first view lives in `rememberSaveable`, so it survives rotation and comes back with the tab's saved state (`openTab` saves and restores tab state, `shell/Tabs.kt:334-336`).
- Windows: Alt+Left (in both directions, as in Windows and browsers), the `BrowserBack` key, and mouse button 3 (`MouseEvent.button === 3`). No new control and no new string. The handler follows the existing key guards: nothing while the booking, move or new-tour dialog is open, or while focus is inside a `dialog`.
- D422: a swipe changes the period, not the view, so a swipe is never a step for Back.

## Review Focus

- A day opened from the week or month, then the day changed in the Day view: Back shows the first view on the changed day, not the day first opened.
- The first view is Day: nothing to undo until the view changes, and Back leaves straight away.
- The view menu changes the view several times: one Back still returns straight to the first view.
- Back while the side menu is open closes the menu and leaves the view alone.
- Windows opened on an appointment (drilled Day): Alt+Left after a view change returns to that day without overwriting the remembered view with "day".

---

### Task 1: Android Back in both calendar screens

**Files:**
- Modify: `apps/android/app/src/main/kotlin/dev/omni/pilot/appointments/staff/StaffCalendarScreen.kt`
- Modify: `apps/android/app/src/main/kotlin/dev/omni/pilot/appointments/member/MemberAppointmentsScreen.kt`
- Test: `apps/android/app/src/test/kotlin/dev/omni/pilot/appointments/staff/StaffCalendarScreenTest.kt`
- Test: `apps/android/app/src/test/kotlin/dev/omni/pilot/appointments/member/MemberAppointmentsScreenTest.kt`

**Interfaces:**
- Consumes: `StaffCalendarViewModel.setView(view)`, `openDay(day)`, `select(day)`, `state.view`, `state.ready`; on the member screen, `drilled`, `remembered`, `prefs.setCalendarView(ROLE, v)`.
- Produces: no new public API.

- [ ] **Step 1: Write the failing tests**

Staff (`StaffCalendarScreenTest`). Capture the dispatcher inside the content, as `BranchEditScreensTest.kt:225` does (`LocalOnBackPressedDispatcherOwner.current!!.onBackPressedDispatcher`), and press Back with `rule.runOnIdle { dispatcher.onBackPressed() }`:
- `Back from a day opened in the month returns to the month and the next Back is the tab's`: start on Month, tap a day cell (`month-day-<date>`), then Back. `vm.state.value.view == CalendarView.month`, `selected` is the tapped day, and `dispatcher.hasEnabledCallbacks()` is false.
- `Back after several view changes returns straight to the first view and remembers it`: start on Month, choose Week, then List, through `vm.setView`, then open a day with `vm.openDay`. One Back gives Month, and `prefs.calendarView(ActingRole.manager).first() == CalendarView.month`.
- `Back keeps the day moved to in the Day view`: start on Week, open a day, `vm.select(day + 1)`, then Back. The view is Week and `selected == day + 1`.
- `on the first view Back is left to the tab`: start on Week. `dispatcher.hasEnabledCallbacks()` is false.

Member (`MemberAppointmentsScreenTest`):
- `Back from a day opened in the month returns to the month`: with the stored view Month, tap a day. Back shows the month grid, and the next Back is the tab's.
- `Back after choosing another view returns to the first and remembers it`: start on List (members' default), choose Month from the view menu, then Back. The list shows and `prefs.calendarView(ActingRole.member).first() == CalendarView.list`.

- [ ] **Step 2: Run them and watch them fail**

Run: `./gradlew -q :app:testDebugUnitTest --tests "dev.omni.pilot.appointments.staff.StaffCalendarScreenTest" --tests "dev.omni.pilot.appointments.member.MemberAppointmentsScreenTest"` (from `apps/android`).
Expected: the new tests fail (the view stays, or Back has no handler). The old tests pass.

- [ ] **Step 3: Implement**

Staff: `var firstView by rememberSaveable { mutableStateOf<CalendarView?>(null) }`. Set it once from `state.view` when `state.ready` is first true (`LaunchedEffect(state.ready)`). Add `BackHandler(enabled = firstView != null && state.view != firstView) { firstView?.let { scope.launch { vm.setView(it) } } }`.
Member: the same `firstView`, set once from `view` when `stored` is a `Stored.Value`. In `BackHandler(enabled = firstView != null && view != firstView)`, set `drilled = null` and, when `remembered != firstView`, call `prefs.setCalendarView(ROLE, firstView)`.
Each handler gets a KDoc line naming D535.

- [ ] **Step 4: Run the tests and watch them pass**

Run the Step 2 command. Expected: all pass.

- [ ] **Step 5: Commit**

```bash
git add <the four files>
git commit -m "feat(android): Back in the calendar returns to the first view (S24, D535)"
```

### Task 2: Windows Alt+Left and the mouse's Back button

**Files:**
- Modify: `apps/desktop/src/renderer/calendar/CalendarPage.tsx`
- Test: `apps/desktop/test/renderer/calendar/back.test.tsx` (new, on the `viewsFixtures.tsx` and `fakeApi.ts` helpers)

**Interfaces:**
- Consumes: `view`, `drilled`, `setDrilled`, `choose(v)`, and the guards of the existing key handler (`CalendarPage.tsx:147-166`).
- Produces: none.

- [ ] **Step 1: Write the failing tests**
- `Alt+Left after a day opened from the month returns to the month`: the remembered view is Month. Click a day, then `fireEvent.keyDown(window, { key: 'ArrowLeft', altKey: true })`. The month grid shows and the event's `defaultPrevented` is true.
- `the mouse's Back button does the same`: `fireEvent.mouseUp(window, { button: 3 })`.
- `Alt+Left works the same in Hebrew (right to left)`.
- `on the first view Alt+Left is left alone`: `defaultPrevented` is false.
- `opened on an appointment, Alt+Left after choosing Week returns to that day and keeps Week remembered`.
- `while the booking dialog is open Alt+Left does nothing`.

- [ ] **Step 2: Run them and watch them fail**

Run: `npx -y pnpm@12.4.1 --filter @omni/desktop exec vitest run test/renderer/calendar/back.test.tsx`. Expected: they fail.

- [ ] **Step 3: Implement**

`const [first] = useState(() => ({ view, drilled }))`. `goBack(): boolean` returns false when `view === first.view`. Otherwise it calls `setDrilled(true)` when `first.drilled`, or `choose(first.view)`, then returns true. In the key handler, test for Alt+Left with no Ctrl, Meta or Shift (or `BrowserBack`) before the modifier early return, after the dialog guards; prevent the default only when `goBack()` returns true. Add a `mouseup` listener for `button === 3` with the same dialog guards.

- [ ] **Step 4: Run the tests and watch them pass**

Run the Step 2 command, then `npx -y pnpm@12.4.1 test:desktop`. Expected: all pass.

- [ ] **Step 5: Commit**

### Task 3: Cleanups carried from PR #220 (user's choice, 2026-11-28)

**Files:**
- Modify: `apps/android/app/src/test/kotlin/dev/omni/pilot/ui/AddFabTest.kt`: drop the unused `SemanticsProperties` and `getOrNull` imports.
- Modify: `apps/android/app/src/main/kotlin/dev/omni/pilot/calendar/MonthGrid.kt`: rename the shadowing `val lines = if (underButton) reserved else lines` to `cellLines`, with its uses in that cell.

- [ ] **Step 1:** Make both changes. Then run `./gradlew -q :app:testDebugUnitTest --tests "dev.omni.pilot.calendar.MonthGridTest" --tests "dev.omni.pilot.ui.AddFabTest"`. Expected: all pass.
- [ ] **Step 2: Commit**

### Task 4: Docs

**Files:** `docs/DECISIONS.md` (the D535 row and a note with Claude's rulings), `docs/FRONTEND_PLAN.md` (an S24 bullet), `docs/STATUS.md`, `docs/superpowers/plans/2026-11-22-changes-slice-2.md` (S24 "built (D535)"), `docs/WORKLOG.md`.

- [ ] **Step 1:** Write them, then run `node scripts/update-manifest.mjs` after `git add`.
- [ ] **Step 2: Commit**
