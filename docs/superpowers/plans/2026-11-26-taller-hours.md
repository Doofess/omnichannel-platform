# Taller Calendar Hours and Week Heading Cells (S09, S30) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One hour in the Day and Week grids is 144 dp/px tall on Android and Windows so a 10-minute tour is readable, tours carry no icon anywhere, and the Android week heading becomes bordered cells that join the grid.

**Architecture:** UI only: no API, contract, migration or string change. Android gets one shared hour constant that both grids default to, a `nameOnly` switch on `TourBlock`, and a bordered heading row in `WeekGrid`. Windows changes `PX_PER_HOUR` (the CSS and the drag maths already derive from it) and gives its `TourBlock` the same `nameOnly` switch.

**Tech Stack:** Kotlin, Jetpack Compose, Robolectric (`apps/android`); React DOM, electron-vite, Vitest (`apps/desktop`).

**Spec:** slice 2 items S09 and S30 (`docs/superpowers/plans/2026-11-22-changes-slice-2.md`), the research in `docs/research/SLICE_2_UX_RESEARCH.md` (sections S09 and S30, kept in the main checkout), and the user's answers below, recorded as D517.

## The user's answers (2026-11-26, through AskUserQuestion)

- Hour height: "144 dp (Recommended)".
- Day view: "Yes, same as week (Recommended)".
- S30 with S09: "Same PR (Recommended)".
- Tour label in the Week grid: "no icom", then to the follow-up: "Name only. the thing that will tell users which is what are the colors".
- Where the icon goes: "no icon associated with tours."

## Global Constraints

- One hour is 144 dp on Android (Week and Day) and 144 px on Windows (Week and Day). This revises D421 (72 dp, Day 64 dp) and D433 (72 px).
- No "◆" or any other icon, glyph or drawable beside a tour, in any view of either app. Colour (violet tint and bar; the hatch on Windows stays, it is a fill and not an icon) tells a tour from an appointment.
- Week grid tour block: the guest's first name only. A tour whose guest was erased shows the word from `tours.label` ("סיור"), so the block is never empty.
- Day view tour block: "סיור · first name", as today without the diamond. Lists keep the word and the full name.
- Every tour block and row keeps its accessible name (`tours.a11y`, `tours.a11yErased`), which still says "סיור".
- Tours keep their true height (24 dp at 144) with no floor; lanes are computed from the true height, so a floor would overlap back-to-back tours.
- No new string keys. App copy comes from `packages/strings` only (`K` on Android, `t()` on Windows).
- D143/D144: yellow is never text on white; today's day number stays on the accent circle under `onAccent` text.
- Load the `frontend-design` skill before changing any styling or layout.
- No literal non-ASCII escapes: write Hebrew and "·" as the characters themselves, as the neighbouring code does.

## Review Focus

1. Large font scale (1.3 and above): the 12 sp tour line in a 24 dp block is clipped to one line, never wrapped and never drawn outside the block. Test in Task 1.
2. A guest whose details were erased, or whose name is only spaces: the week block shows "סיור", not an empty strip. Tests in Tasks 1 and 3.
3. Three back-to-back 10-minute tours at the new hour height still share one lane and do not overlap. Test in Task 1.
4. Tapping an empty spot books the hour under the finger at 144 dp (the tap maths divides by the hour height). Test in Task 1 (the existing tap test, driven by the constant).
5. Hebrew (RTL): each heading cell sits exactly over its day column, and the corner cell over the hour gutter. Test in Task 2.

---

### Task 1: Android hour height and tour marks

**Files:**
- Modify: `apps/android/app/src/main/kotlin/dev/omni/pilot/calendar/DayLayout.kt` (new constant)
- Modify: `apps/android/app/src/main/kotlin/dev/omni/pilot/calendar/WeekGrid.kt:73,79,196-199`
- Modify: `apps/android/app/src/main/kotlin/dev/omni/pilot/calendar/DayTimeline.kt:77`
- Modify: `apps/android/app/src/main/kotlin/dev/omni/pilot/tours/TourBlock.kt:61-90,118`
- Modify: `apps/android/app/src/main/kotlin/dev/omni/pilot/calendar/MonthGrid.kt:116,238`
- Modify: `apps/android/app/src/main/kotlin/dev/omni/pilot/home/HomeScreen.kt:118`
- Modify: `apps/android/app/src/main/kotlin/dev/omni/pilot/appointments/staff/ProviderPicker.kt:123`
- Test: `apps/android/app/src/test/kotlin/dev/omni/pilot/calendar/WeekGridTest.kt`, `DayTimelineTest.kt`, `MonthGridTest.kt`, `apps/android/app/src/test/kotlin/dev/omni/pilot/tours/TourTimeTest.kt`, and a new `apps/android/app/src/test/kotlin/dev/omni/pilot/tours/TourBlockTest.kt`

**Interfaces:**
- Produces: `const val GRID_HOUR_DP = 144f` in `DayLayout.kt` (package `dev.omni.pilot.calendar`); `WeekGrid(pxPerHour: Float = GRID_HOUR_DP)` and `DayTimeline(pxPerHour: Float = GRID_HOUR_DP)`.
- Produces: `fun TourBlock(tour: Tour, onClick: () -> Unit, modifier: Modifier = Modifier, nameOnly: Boolean = false)`. `WeekGrid` passes `nameOnly = true`; `DayTimeline` keeps the default.

- [ ] **Step 1: Write the failing tests**

`WeekGridTest.kt`: replace the two `72f` literals with `GRID_HOUR_DP`, and rename `a day column is 17 hours of 72 dp` to `a day column is 17 hours of 144 dp` asserting `17 * 144f`.

`DayTimelineTest.kt` (`an appointment at 09-00 on 2026-10-25 sits 3 hours below the top`): the top offset is `432f` and the one-hour block is `144f` tall.

`MonthGridTest.kt`: `a tour chip shows the diamond and its time` becomes `a tour chip shows its time and no diamond`: the chip text holds the time and does not contain "◆".

`TourTimeTest.kt`: add `three back-to-back tours share one lane at the grid's hour height`: `layoutDay` with `GRID_HOUR_DP` gives the three tours `lanes == 1`, heights of `24f` (±0.01) and tops 24 apart.

New `TourBlockTest.kt` (Robolectric, same setup as the other Compose tests in `tours/`), each test rendering `TourBlock` in a 50 dp by 24 dp box in Hebrew:
- `in the week grid a tour shows only the guest's first name`: `nameOnly = true`, guest "גל כהן": the text node reads exactly "גל".
- `in the day view a tour shows the word and the first name, with no diamond`: default `nameOnly`: text is "סיור · גל".
- `an erased guest shows the word in the week grid`: `guest = null`, `nameOnly = true`: text is "סיור".
- `a name of spaces counts as no name`: guest name "  ", `nameOnly = true`: text is "סיור".
- `the accessible name still says tour`: the node tagged `tour-block-<id>` has the `tours.a11y` content description.
- `at font scale 1.5 the line stays inside the block`: with `Density(density, fontScale = 1.5f)`, the text node's bounds lie within the block's bounds and it is one line.

Add to `TourBlockTest.kt` for the list row: `a tour row shows the word and the full name with no diamond`: `TourRow` text is "סיור · גל כהן".

- [ ] **Step 2: Run them and see them fail**

Run: `apps/android/gradlew -p apps/android testDebugUnitTest --tests "dev.omni.pilot.calendar.*" --tests "dev.omni.pilot.tours.*" -q`
Expected: FAIL (unresolved `GRID_HOUR_DP`, unknown parameter `nameOnly`).

- [ ] **Step 3: Implement**

- `DayLayout.kt`: `const val GRID_HOUR_DP = 144f` with a KDoc line: one hour in the Day and Week grids, the same number as the Windows `PX_PER_HOUR` (D517).
- `WeekGrid.kt` and `DayTimeline.kt`: both defaults become `GRID_HOUR_DP`; update the KDoc sentence at `WeekGrid.kt:73`. `WeekGrid` passes `nameOnly = true` to `TourBlock`.
- `TourBlock.kt`: the line is `tour.guestFirstName() ?: str(K.TOURS_LABEL)` when `nameOnly`, otherwise the existing "סיור · first name" join; no "◆". Font `12.sp`, line height `14.sp`, still `maxLines = 1`, `TextOverflow.Clip`, `softWrap = false`. Rewrite the KDoc: colour (tint and bar) tells a tour; no icon (D517). `TourRow` line 118 loses "◆ ".
- `MonthGrid.kt:238`: the chip shows `time` for a tour as for any appointment; fix the KDoc at line 116.
- `HomeScreen.kt:118`: `LinkCard(str(K.TOURS_NEW), "home-new-tour", onNewTour)`.
- `ProviderPicker.kt:123`: no "◆ ". A giver's chip reads `str(K.TOURS_LABEL) + " · " + name`; the "my tours" chip (`MY_TOURS_KEY`) reads `str(K.TOURS_MINE)` alone. The "✓ " prefix of the selected chip stays (it is not a tour mark). If a test pins the old chip text, update it to this rule.

- [ ] **Step 4: Run the tests and the whole Android unit suite**

Run: `apps/android/gradlew -p apps/android testDebugUnitTest -q`
Expected: BUILD SUCCESSFUL, no failed test.

- [ ] **Step 5: Commit** `feat(android): one hour is 144 dp in Day and Week, and tours carry no icon (S09, D517)`

### Task 2: Android week heading as bordered cells (S30)

**Files:**
- Modify: `apps/android/app/src/main/kotlin/dev/omni/pilot/calendar/WeekGrid.kt:119-152`
- Test: `apps/android/app/src/test/kotlin/dev/omni/pilot/calendar/WeekGridTest.kt`

**Interfaces:**
- Consumes: Task 1's `WeekGrid`.
- Produces: test tag `week-corner` on the cell above the hour gutter. The existing tags `week-col-<date>`, `week-today`, `week-day-<date>` and `week-hidden-before` stay.

- [ ] **Step 1: Write the failing tests** (Hebrew, so the row is RTL)

- `each heading cell sits over its day column`: for all seven days, the left and right of `week-col-<d>` equal those of `week-body-<d>` within 0.5 dp.
- `the corner cell covers the hour gutter and is as tall as the heading`: `week-corner` is 32 dp wide, its left and right equal the hour gutter's, and its height equals that of a `week-col-<d>` cell; all seven heading cells have the same height, at least 56 dp.
- `the heading touches the grid`: the bottom of `week-col-<d>` equals the top of the scrolling grid's viewport within 0.5 dp.
- `the hidden-before line sits above the heading`: with one appointment before 06:00, the bottom of `week-hidden-before` is at or above the top of `week-col-<d>`.
- `a heading cell still opens its day`: clicking `week-col-<d>` calls `onDay(d)` (keep or extend the existing test).

- [ ] **Step 2: Run and see them fail**

Run: `apps/android/gradlew -p apps/android testDebugUnitTest --tests "dev.omni.pilot.calendar.WeekGridTest" -q`
Expected: FAIL (no node `week-corner`; the hidden-before line is below the heading).

- [ ] **Step 3: Implement in `WeekGrid.kt`**

The heading row becomes one table row: a bordered empty corner cell (`HOUR_COLUMN` wide, tag `week-corner`) and seven cells, each with `.border(0.5.dp, c.border)` (the body columns' border), all the same height, with no gap between the row and the grid. The cell content is unchanged: the weekday letter over the 28 dp number circle, accent circle for today, the same click, content description and tags. The "hidden before" line moves above the heading row. The heading stays outside the vertical scroll, so it stays pinned.

- [ ] **Step 4: Run the tests** (same command) — Expected: PASS.

- [ ] **Step 5: Commit** `feat(android): the week heading is a row of bordered cells joined to the grid (S30, D517)`

### Task 3: Windows hour height and week tour text

**Files:**
- Modify: `apps/desktop/src/renderer/calendar/TimeGrid.tsx:14,208`
- Modify: `apps/desktop/src/renderer/calendar/AppointmentBlock.tsx:82-115`
- Modify: `apps/desktop/src/renderer/tours/format.ts:10-21`
- Modify: `apps/desktop/src/renderer/tours/tours.css:17-25`
- Test: `apps/desktop/test/renderer/calendar/calendar.test.tsx:31-33`, `apps/desktop/test/renderer/tours/tours.test.tsx:50-75`

**Interfaces:**
- Produces: `export const PX_PER_HOUR = 144;`
- Produces: `useTourText()(tour)` returns `{ short, name, full }`, where `name` is the guest's first name, or the `tours.label` word when there is none.
- Produces: `TourBlock` prop `nameOnly?: boolean` (default false). `TimeGrid` passes `nameOnly={days.length > 1}`.

- [ ] **Step 1: Write the failing tests**

`calendar.test.tsx`: `the hour is 144 px tall, as on Android (D517)` with `expect(PX_PER_HOUR).toBe(144)`.

`tours.test.tsx`, in `show in the day, week, month and list views with their accessible name`: before switching to the day view, the week block's `.ab-name` text is exactly `'Gal'` and its `aria-label` is `'Tour, Gal Cohen, 10:00–10:10, Rina'`; the day-view assertions stay as they are. The erased-guest test stays (`.ab-name` is `'Tour'` in the week view). Add `a ten-minute tour is 24 px tall`: the week block's `--h` style is `24px`.

- [ ] **Step 2: Run and see them fail**

Run (from `apps/desktop`): `npx -y pnpm@12.4.1 exec vitest run test/renderer/calendar test/renderer/tours`
Expected: FAIL on the three assertions above.

- [ ] **Step 3: Implement**

`PX_PER_HOUR = 144`; `format.ts` adds `name`; `TourBlock` renders `text.name` when `nameOnly`, else `text.short`, and updates its comment; `.ab-tour` text becomes `0.75rem` (12 px) and stays one clipped line. Check how any view with several columns for one day (the dense multi-provider view, D381) calls `TimeGrid`: `nameOnly` must be true only when the grid shows more than one day, and the report says what was found. The hatch stays.

- [ ] **Step 4: Run the desktop suite and the type check**

Run (from `apps/desktop`): `npx -y pnpm@12.4.1 exec vitest run` and `npx -y pnpm@12.4.1 exec tsc --noEmit -p .` (or the package's own typecheck script).
Expected: all tests pass, no type errors.

- [ ] **Step 5: Commit** `feat(desktop): one hour is 144 px, and a week tour block shows the guest's first name (S09, D517)`

### Task 4: Docs

**Files:**
- Modify: `docs/DECISIONS.md` (row D517 after D516; the rulings under "Implementation notes"), `docs/FRONTEND_PLAN.md:302,326`, `docs/STATUS.md`, `docs/WORKLOG.md` (append), `docs/superpowers/plans/2026-11-22-changes-slice-2.md` (state table: S03 to S09 and S30), `FILE_MANIFEST.json` (through `node scripts/update-manifest.mjs`)

- [ ] **Step 1:** Write the edits with a byte-preserving Python script (each file keeps its own line endings).
- [ ] **Step 2:** `git add`, then `node scripts/update-manifest.mjs`, then add the manifest.
- [ ] **Step 3: Commit** `docs: D517, taller hours and the week heading (S09, S30)`

## Claude's rulings (for the user to confirm; none is a new rule)

1. Windows week grid also shows the name only, though its columns are wide enough for the word: the apps stay paired (D431). Cost if wrong: one prop flips back.
2. A week block with no guest name shows "סיור" rather than nothing.
3. The Day view keeps the word "סיור" before the first name; lists keep the word and the full name. Only the diamond goes.
4. The staff picker's tour chips read "סיור · name" (the "my tours" chip keeps its own text): with the diamond gone, a bare name would look like a provider chip. Cost if wrong: one line.
5. The month chip of a tour shows only its time; its violet bar tells it apart.
6. Tour text is 12 sp/px in the grids (was 10 sp and 11 px).
7. Tours keep no minimum height (true height is 24 dp at 144).
8. The Windows hatch on tours stays: it is the fill of the block, not an icon, and it is the non-colour cue there. Android has no such cue left after the diamond; the accessible name still says "סיור".
9. S30: heading cells use the body's border colour at 0.5 dp, the corner cell is empty, the "hidden before" line moves above the heading, the heading stays pinned.
