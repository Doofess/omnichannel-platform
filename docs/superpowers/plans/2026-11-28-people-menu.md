# People menu in the calendar pill (S32) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** On the phone, the staff calendar's row of person chips becomes a people icon in the calendar's pill that grows into a scrollable menu of the people the acting role may see, one at a time, with the chosen person's name as a small line under the title (D537).

**Architecture:** `CalendarViewPill` (S33) gains an optional people segment. Both of its panels, views and people, use the same growing container (S33's motion, its Back handling and its not-yet-open guard). `CalendarTopBar` passes the people menu to the pill and draws the name line. `StaffCalendarScreen` builds the menu from the state it already holds (tour entries, providers, the chosen one), and the chip composable `ProviderPicker` is deleted. Its pure functions (`providerChoices` and the rest) stay. Android only: Windows keeps its provider select (D433).

**Tech Stack:** Kotlin, Jetpack Compose (BOM 2026.09.00, Material 3 1.4.0: no experimental Expressive menu APIs), Robolectric, `scripts/android-gate.sh`.

**Spec:** `docs/DECISIONS.md` row D537 (the user's answers) and the note "View pill (S33; D536)", which D537 builds on; `docs/research/SLICE_2_UX_RESEARCH.md` section "S32: People menu in the pill replaces the provider chips". D536 overrides the research's check mark: the chosen row is filled, with no check.

## Global Constraints

- D380: the menu lists exactly `state.providers` (already `providerChoices` for the acting role and branch, D408) and `state.tourEntries`. Never a union of roles.
- A role with no choice (`state.locked`, a trainer) or with no entries gets no people icon and no name line. Members get neither (`MemberAppointmentsScreen` passes no menu).
- One person at a time, as today's chips: choosing a provider calls `vm.setProvider(id)`, and choosing a tour entry calls `vm.setTours(key)`.
- The look follows D536 (S33): 48 dp rows, 24 dp icons, 16 sp words, the chosen row filled with `c.accentSoft` under `c.onAccentSoft` text in bold, and no check mark. Yellow is never text on white (D143).
- Hebrew is the default and lays out RTL; check both languages. App copy comes from `K` (no new strings are needed: `K.APPOINTMENTS_PROVIDER_PICKER`, `K.TOURS_MINE` and `K.TOURS_LABEL` exist).
- The test tags `provider-<id>` and `tours-<key>` stay on the rows, so the tests still find them.
- Edit files byte for byte with their own line endings (the Kotlin test files are CRLF).
- Never edit generated files (`api/model/**`, `strings/`).

## Review Focus

1. A long list (a manager's branch of 30 providers): the panel stays at most 60% of the window tall, scrolls, and opens with the chosen row in view. The test is in Task 1.
2. Switching panels: open views, close, open people. The closing panel keeps its own content while it shrinks; it never shows the other panel's rows. The test is in Task 1.
3. A second tap while the people panel grows picks nothing (S33's guard, which the people panel must share). The test is in Task 1.
4. A tour entry chosen: the line under the title reads "My tours" or "Tour · <name>", and the pill's state says the same. The test is in Task 2.
5. Hebrew: the people icon sits before the view icon in reading order, so to its right in Hebrew. The test is in Task 1.

---

### Task 1: The pill's people segment and panel

**Files:**
- Modify: `apps/android/app/src/main/kotlin/dev/omni/pilot/calendar/CalendarViewPill.kt`
- Test: `apps/android/app/src/test/kotlin/dev/omni/pilot/calendar/CalendarViewPillTest.kt`

**Interfaces:**
- Produces, in `CalendarViewPill.kt`:
  ```kotlin
  /** One row of the people menu (S32, D537): a tour entry or a provider. [tag] is the row's test tag (`tours-<key>` or `provider-<id>`), [role] the roleIcon key ("receptionist" for tour entries, "trainer" or "consultant" for providers). */
  data class PersonEntry(val tag: String, val name: String, val spoken: String, val role: String, val tour: Boolean)
  /** The people menu: [entries] tour entries first, [chosen] the tag of the entry on show, [onPick] gets the tag chosen. */
  data class PeopleMenu(val entries: List<PersonEntry>, val chosen: String?, val onPick: (String) -> Unit)
  fun CalendarViewPill(view: CalendarView, onView: (CalendarView) -> Unit, modifier: Modifier = Modifier, people: PeopleMenu? = null, motion: Boolean = motionEnabled(LocalContext.current))
  ```
- Tags: the people segment `calendar-people` (contentDescription `K.APPOINTMENTS_PROVIDER_PICKER`, stateDescription the chosen entry's `spoken`, `Role.Button`), its panel `calendar-people-panel`, and the scrolling list inside it `provider-picker`. The view segment and its panel keep their S33 tags.

- [ ] **Step 1: Write the failing tests** in `CalendarViewPillTest`. Add a `people` parameter to `show()` and a fixture `menu(n: Int = 3, chosen: String? = "provider-p1")`: entries `tours-mine` ("My tours", tour, receptionist), `tours-g2` ("Tour · Dana", tour, receptionist), then providers `provider-p1`..`provider-pN` ("Person 1".., role trainer; `provider-p2` consultant). `onPick` appends to a `pickedPeople` list.
  - `without people the pill is the view icon alone`: `calendar-people` count 0.
  - `the people icon comes before the view icon in reading order` (he: `calendar-people` left > `calendar-view-menu` left; en: smaller).
  - `the people icon tells the chosen name as its state`: StateDescription == `spoken` of `provider-p1`.
  - `the people panel lists the tour entries first, then the providers in order, the chosen one selected`: tops of `tours-mine` < `tours-g2` < `provider-p1` < `provider-p2` < `provider-p3`; `provider-p1` assertIsSelected; the others assertIsNotSelected.
  - `each person row shows its role icon`: under `tours-mine` the receptionist icon, under `provider-p1` the trainer icon and under `provider-p2` the consultant icon (the `drawsIcon` tags `role-icon-<role>`, useUnmergedTree).
  - `choosing a person picks its tag and closes the panel`: click `provider-p3` → `pickedPeople == ["provider-p3"]`, `picked` empty, `calendar-people-panel` count 0.
  - `a long people list scrolls in a panel at most 60% of the window tall and opens with the chosen row in view`: `menu(30, chosen = "provider-p30")`; the panel height ≤ 0.6 × 800 dp; `provider-p30` assertIsDisplayed.
  - `with motion on a second tap while the people panel opens picks nothing` (as S33's test: paused clock, click at 24 dp × 24 dp on `calendar-people-panel`, then let it run; `pickedPeople` empty, panel gone).
  - `the closing panel keeps its own rows`: with motion on, open views, choose Week, then at once (clock paused) open people; while the views panel shrinks, no `provider-*` row is under `calendar-view-panel`. Once it has closed, the people panel shows.
- [ ] **Step 2: Run them and watch them fail.** Run `apps/android/gradlew -p apps/android -q :app:testDebugUnitTest --tests "dev.omni.pilot.calendar.CalendarViewPillTest"`. Expected: compile failure (no `PeopleMenu`), then FAIL for each new test once it compiles.
- [ ] **Step 3: Implement.**
  - The pill becomes a capsule: the people segment, when present, comes before the view segment in a `Row`, and each segment is 48 × 48 with its own click and semantics. Without people it is S33's 48 dp circle.
  - One `open` state holds which panel is open (views, people or none), and a separate remembered "last panel" keeps the closing panel's content.
  - `GrowingPanel` grows from the whole pill's size (segments × 48 dp wide, 48 dp tall). The pill's icons stay at the top-end and fade as in S33. The content goes in a slot. Keep S33's `ready` guard, the press-to-close while not ready, the 8 dp room close and `BackHandler(enabled = open != null)`.
  - The people panel: a `Column` with `verticalScroll` and `heightIn(max = 60% of LocalConfiguration.screenHeightDp)`, at least 200 dp wide and at most 300 dp, with names on one line ending in an ellipsis. Tour rows come first, then a 0.5 dp `c.border` divider (only when both groups exist), then the providers.
  - Each row is the S33 `PanelRow` look with `roleIcon(entry.role)`, `semantics { contentDescription = spoken; selected = ... }`, and the tag `entry.tag`.
  - The chosen row comes into view on opening (`bringIntoViewRequester`).
- [ ] **Step 4: Run the tests.** Same command. Expected: all pass, including S33's 13 tests.
- [ ] **Step 5: Commit.** Run `git commit -F <msg> -- <the two files>` with the message "feat(android): a people menu in the calendar pill (S32, D537)".

### Task 2: The name line, the screen's menu, and the chips removed

**Files:**
- Modify: `apps/android/app/src/main/kotlin/dev/omni/pilot/calendar/CalendarTopBar.kt`, `apps/android/app/src/main/kotlin/dev/omni/pilot/appointments/staff/StaffCalendarScreen.kt` and `apps/android/app/src/main/kotlin/dev/omni/pilot/appointments/staff/ProviderPicker.kt` (delete the `ProviderPicker` composable and the imports only it used; keep every function above it).
- Test: `apps/android/app/src/test/kotlin/dev/omni/pilot/calendar/CalendarTopBarTest.kt`, `apps/android/app/src/test/kotlin/dev/omni/pilot/appointments/staff/StaffCalendarScreenTest.kt` and `apps/android/app/src/test/kotlin/dev/omni/pilot/appointments/staff/StaffCalendarToursTest.kt`.

**Interfaces:**
- Consumes `PersonEntry`, `PeopleMenu` and `CalendarViewPill(..., people = ...)` from Task 1.
- Produces:
  - `CalendarTopBar(view, selected, onView, onToday, modifier, people: PeopleMenu? = null)`. With a menu, the chosen entry's `name` is a muted line (`c.muted`, `bodyMedium`, one line ending in an ellipsis, tag `calendar-person`) under the title, inside the title's column. There is no line without a menu or without a chosen entry.
  - In `ProviderPicker.kt`:
    ```kotlin
    @Composable fun peopleMenu(state: StaffCalendarState, onProvider: (String) -> Unit, onTours: (String) -> Unit): PeopleMenu?
    ```
    It returns null when `state.locked` or when there are no entries.
    - Tour entries: tag `tours-<key>`. The name is `K.TOURS_MINE` for `MY_TOURS_KEY`, else `K.TOURS_LABEL + " · " + name`. Spoken is `K.TOURS_LABEL + ", " + name` (as today's chips). The role is "receptionist".
    - Providers: tag `provider-<id>`, name and spoken `display_name`, and the role "trainer" when `hasProfile("trainer")`, else "consultant".
    - Chosen: `tours-<tourKey>` when a tour entry is on show, else `provider-<provider.id>`.
    - `onPick` routes the tag back to `onTours(key)` or `onProvider(id)`.

- [ ] **Step 1: Write the failing tests.**
  - `CalendarTopBarTest`: `the chosen person's name shows as a line under the title`. The `calendar-person` text is the chosen name, and its top is ≥ the title's bottom. Also `without a people menu there is no name line`.
  - `StaffCalendarScreenTest`:
    - `a trainer's calendar has no people icon and no name line`.
    - `a manager picks a provider from the people menu and the calendar shows theirs, named under the title`. Open `calendar-people`, click `provider-<second>`, then wait until `vm.state.value.provider?.id` is the second. The `calendar-person` text is their name.
    - `Back with the people panel open closes it and keeps the provider`.
    - Change the receptionist test at line 204 to wait for `calendar-people` instead of `provider-c1`.
  - `StaffCalendarToursTest` (line 254): open `calendar-people` before the waits on `tours-mine`, `tours-g2` and `tours-g1`. Add `a chosen tour entry is named under the title`: after picking `tours-g2`, `calendar-person` reads `K.TOURS_LABEL + " · " + giver name`.
- [ ] **Step 2: Run them and watch them fail.** Run `apps/android/gradlew -p apps/android -q :app:testDebugUnitTest --tests "dev.omni.pilot.calendar.*" --tests "dev.omni.pilot.appointments.staff.*"`. Expected: FAIL (no line, no menu, and the chips still show).
- [ ] **Step 3: Implement.** In `StaffCalendarScreen`, pass `people = peopleMenu(state, { scope.launch { vm.setProvider(it) } }, { scope.launch { vm.setTours(it) } })` to `CalendarTopBar`, and remove the `ProviderPicker(...)` call. Then add the line to `CalendarTopBar` and delete the chip composable.
- [ ] **Step 4: Run the tests.** Same command, then `bash scripts/android-gate.sh`. Expected: all pass, and `gate exit 0`.
- [ ] **Step 5: Commit.** Use the message "feat(android): the name of the calendar on show under its title; the person chips are gone (S32, D537)".

### Task 3: Docs

**Files:** `docs/DECISIONS.md`, `docs/FRONTEND_PLAN.md`, `docs/STATUS.md`, `docs/superpowers/plans/2026-11-22-changes-slice-2.md`, `docs/WORKLOG.md` and `FILE_MANIFEST.json`.

- [ ] **Step 1: Update the docs.**
  - D537's last sentence becomes "Built 2026-11-28 (note "People menu (S32; D537)")".
  - Append that note with the rulings: the capsule, the shared growth, the 60% height, the width bounds, the role icons, the receptionist icon on tour rows, the divider, the chosen row in view, the line's look, and the D431 non-pairing.
  - Add the FRONTEND_PLAN bullet after the S33 one, and the STATUS line.
  - Change the S32 row of the slice table to "built (D537)".
  - Append the WORKLOG entry in the COLLABORATION format.
- [ ] **Step 2: Update the manifest.** Run `git add` on the docs, then `node scripts/update-manifest.mjs`, then `git add FILE_MANIFEST.json`. Commit with the message "docs: the people menu (S32, D537)".
