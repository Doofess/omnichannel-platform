# Calendar View Pill (S33) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** On the phone, the calendar's round view button becomes a neutral pill that shows the icon of the view on show and grows into a rounded menu panel of Day, Week, Month and List, each with its icon, the view on show in a filled row. On Windows, the four buttons of the segmented view switch get the same icons before their words.

**Architecture:** UI only, with no API, contract, migration or string change. Four view icons join the shared icon set (`AppIcons.kt` and `icons.ts`, equal paths, D445). On Android a new `CalendarViewPill` composable in the `calendar` package replaces the round button and its stock `DropdownMenu` inside `CalendarTopBar`: a `Popup` anchored on the pill whose container animates from the pill's bounds to the panel's full size (a container transform) and back on dismissal. S32 (people) and S31 (search) add their icons to the same pill later, on its start side.

**Tech Stack:** Kotlin, Jetpack Compose (BOM 2026.09.00, material3 1.4.0, no Expressive APIs: they are experimental in 1.4.0), Robolectric (`apps/android`); React DOM, Vitest, Testing Library (`apps/desktop`).

**Spec:** the user's answers of 2026-11-28 through AskUserQuestion. S33: "Pill grows, Android look (Recommended)" (the pill grows into a rounded panel; the rows follow Material 3, each view's icon and word, the view on show in a filled rounded row, no iOS tick column) and "The view on show (Recommended)" (closed, the view button shows the icon of the view on show). The same session answered S32 ("One at a time (Recommended)", "Small line under the title (Recommended)") and S31 ("Member, staff and type (Recommended)", "All dates, upcoming first (Recommended)", "Yes, the same icon"); those are recorded here (D537, D538) and built in later pieces of work. Research: `docs/research/SLICE_2_UX_RESEARCH.md` section S33, rechecked against D534 on 2026-11-28 (Google Calendar and Outlook for Android open views from a top-bar icon or the side menu; Material 3's newer menus give rows a leading icon and fill the selected row; no stock Compose "pill into panel").

## Global Constraints

- View icons, in both apps: Day `CalendarDot` (Phosphor), Week `CalendarWeek` (the app's own: Phosphor `CalendarDots` with its two rows of dots replaced by one row of three at y=152, centres x=84, 128, 172, radius 12), Month `CalendarDots` (Phosphor), List `ListBullets` (Phosphor). Windows names: `calendar-dot`, `calendar-week`, `calendar-dots`, `list-bullets`.
- `CalendarWeek` tone path = the `CalendarDots` tone path. Line path = the `CalendarDots` line path up to and including `V208Z`, then `M96,152a12,12,0,1,1-12-12A12,12,0,0,1,96,152Zm44,0a12,12,0,1,1-12-12A12,12,0,0,1,140,152Zm44,0a12,12,0,1,1-12-12A12,12,0,0,1,184,152Z`.
- The pill: 48 dp tall, fully rounded, `c.surface` with a 0.5 dp `c.border` line (today's neutral button look, D423), one 48 by 48 dp segment holding the 24 dp icon of the view on show in `c.text`.
- The panel: `c.surface`, 0.5 dp `c.border`, 3 dp shadow, 16 dp corners, 4 dp inner padding, at least 200 dp wide. Rows 48 dp tall, 12 dp corners, 12 dp side padding, a 24 dp icon, 12 dp gap, the word at 16 sp. The view on show: `c.accentSoft` fill with `c.onAccentSoft` icon and bold word (the soft tone of D533; yellow is never text on white, D143). Other rows: no fill, `c.text`, normal weight. No check mark.
- The panel's top-end corner sits on the pill's top-end corner (top-left in Hebrew, top-right in English), clamped inside the window.
- Motion: one progress value 0 to 1, `tween(250, easing = CubicBezierEasing(0.2f, 0f, 0f, 1f))` (Material 3's standard easing), on open and in reverse on close; the container's width and height go from the pill's size to the panel's full size and its corners from 24 dp to 16 dp. The pill's icon, drawn at the panel's top-end, fades out over the first third; the rows fade in over the last two thirds. With OS animations off (`motionEnabled`, `ui/glass/GlassMode.kt:29`) the panel opens and closes at once.
- Dismissal: choosing a row, tapping outside (no scrim), or Back. Back closes the panel first, before S24's calendar handler (D535) and the screen's other handlers.
- Tags kept: `calendar-view-menu` on the pill's view button, `calendar-view-<view>` on the rows with `selected` semantics (D423). New tags: `calendar-view-icon-<view>` on the pill's icon, `calendar-view-row-icon-<view>` on each row's icon, `calendar-view-panel` on the panel.
- The pill's view button: content description `K.CALENDAR_VIEW_LABEL`, state description the word of the view on show, role Button. No new strings.
- The Today button stays a separate round soft-tone button before the pill, shown only when today is off screen (D418, D533).
- Windows: the segmented switch stays (D433); each of its four buttons shows its icon (16 px, decorative) before its word. The growing panel is phone-only and not paired (D431): Windows has no menu.

## Review Focus

- Hebrew (RTL): the panel grows from the pill's left edge rightwards and down, not from the right edge of the screen.
- Back with the panel open on a view other than the first: the first Back only closes the panel and the view stays; the next Back is S24's.
- Dismissal during the opening animation (a fast second tap or Back): the panel reverses from where it is and the pill's icon is back, with no stuck half-open panel.
- Large font size (200%): the rows' words stay on one line or wrap inside the 48 dp minimum height, and the panel widens beyond 200 dp instead of cutting them.
- Dark mode: the panel is the charcoal surface (D424), and the filled row keeps its soft tone with readable `onAccentSoft` content.

---

### Task 1: The four view icons in both apps (inline)

**Files:**
- Modify: `apps/android/app/src/main/kotlin/dev/omni/pilot/ui/AppIcons.kt` (four `val`s and the KDoc's note on app-drawn shapes)
- Modify: `apps/android/app/src/test/kotlin/dev/omni/pilot/ui/AppIconsTest.kt` (the list of icons it builds)
- Modify: `apps/desktop/src/renderer/ui/icons.ts` (four `IconName`s and `ICONS` entries, header note)
- Modify: `docs/THIRD_PARTY_NOTICES.md` (`CalendarWeek` is a second app-drawn shape, adapted from Phosphor `CalendarDots`, MIT)
- Test: `apps/desktop/test/renderer/ui/titleIcon.test.tsx` (unchanged; it checks every `ICONS` entry against `AppIcons.kt`)

**Interfaces:**
- Produces: `AppIcons.CalendarDot`, `AppIcons.CalendarWeek`, `AppIcons.CalendarDots`, `AppIcons.ListBullets` (`ImageVector`); `IconName` members `'calendar-dot' | 'calendar-week' | 'calendar-dots' | 'list-bullets'`.

- [ ] **Step 1:** Add the four icons with the paths from Global Constraints and Phosphor's duotone SVGs (`raw.githubusercontent.com/phosphor-icons/core/main/assets/duotone/<name>-duotone.svg`), in both files.
- [ ] **Step 2:** Run `npx -y pnpm@12.4.1 --filter @omni/desktop exec vitest run test/renderer/ui/titleIcon.test.tsx` and, from `apps/android`, `./gradlew -q :app:testDebugUnitTest --tests "dev.omni.pilot.ui.AppIconsTest"`. Expected: pass, with four new cases in each.
- [ ] **Step 3: Commit** `feat: four calendar view icons for both apps (S33)`.

### Task 2: The phone's view pill and its growing panel (worker)

**Files:**
- Create: `apps/android/app/src/main/kotlin/dev/omni/pilot/calendar/CalendarViewPill.kt`
- Modify: `apps/android/app/src/main/kotlin/dev/omni/pilot/calendar/CalendarTopBar.kt` (replace the view `Surface`, its `DropdownMenu` and `ViewMark` with `CalendarViewPill`; update the KDoc)
- Test: `apps/android/app/src/test/kotlin/dev/omni/pilot/calendar/CalendarViewPillTest.kt` (new)
- Test: `apps/android/app/src/test/kotlin/dev/omni/pilot/calendar/CalendarTopBarTest.kt` (the menu test at :113 follows the new rows; no check mark)
- Test: `apps/android/app/src/test/kotlin/dev/omni/pilot/appointments/staff/StaffCalendarScreenTest.kt` (Back order)

**Interfaces:**
- Consumes: Task 1's four `AppIcons`; `motionEnabled(context)`; `LocalOmniColors`; `K.CALENDAR_VIEW_LABEL`, `K.CALENDAR_VIEW_DAY|WEEK|MONTH|LIST`.
- Produces: `fun CalendarView.icon(): ImageVector` and `@Composable fun CalendarViewPill(view: CalendarView, onView: (CalendarView) -> Unit, modifier: Modifier = Modifier, motion: Boolean = motionEnabled(LocalContext.current))` in `CalendarViewPill.kt`. `CalendarTopBar`'s signature is unchanged.

- [ ] **Step 1: Write the failing tests** (`CalendarViewPillTest`, Robolectric, both `he` and `en` where it says so):
  - `the view button shows the icon of the view on show`: for each view, `calendar-view-icon-<view>` exists (unmerged tree) and no other view's icon tag does.
  - `the view button tells a screen reader the view on show`: the `calendar-view-menu` node's `StateDescription` is the view's word.
  - `the panel lists Day, Week, Month and List in that order, each with its icon`: after a click on `calendar-view-menu`, the four `calendar-view-<view>` rows exist with increasing top positions, each holding `calendar-view-row-icon-<view>`.
  - `only the view on show is selected and no row has a check mark`: `selected` true on it, false on the other three; no node with the `Check` icon.
  - `choosing a row calls onView and closes the panel`: click `calendar-view-month` gives `onView(month)` once; then `calendar-view-panel` does not exist.
  - `with motion on the panel starts at the pill's size`: `mainClock.autoAdvance = false`, click, advance one frame: the panel's width is below its width after `mainClock.advanceTimeBy(300)`.
  - `with motion off the panel is full size on the first frame`: `motion = false`, the same frame check gives the full width.
  - `the panel's top-end corner sits on the pill's top-end corner` (`he` and `en`): compare `positionOnScreen` plus size of `calendar-view-panel` and `calendar-view-menu` (1 px tolerance): equal tops, and equal right edges in English, equal left edges in Hebrew. If Robolectric does not place popups at their anchor, report that instead of loosening the test.

  `StaffCalendarScreenTest`: `Back with the view panel open closes it and leaves the view`: start on Month, open a day (Day on show, S24's handler on), open the panel, press Back through the dispatcher as the S24 tests do: the panel is gone and the view is still Day; a second Back shows Month.

- [ ] **Step 2: Run them and watch them fail.** From `apps/android`: `./gradlew -q :app:testDebugUnitTest --tests "dev.omni.pilot.calendar.*" --tests "dev.omni.pilot.appointments.staff.StaffCalendarScreenTest"`. Expected: the new tests fail (no `CalendarViewPill`); the old ones pass.

- [ ] **Step 3: Implement** `CalendarViewPill` to the Global Constraints. Approach: a `MutableTransitionState<Boolean>` drives one `animateFloat` progress (`snap()` when `motion` is false); the `Popup` stays composed while the state is open or animating. A custom `PopupPositionProvider` puts the panel's top-end at the anchor's top-end for the layout direction and clamps it inside the window. The panel measures its rows at full size, lays its container out at the size interpolated between the pill's measured size and that full size, and clips to the interpolated corner shape. `PopupProperties(focusable = true)` gives outside taps and Back. Add a `BackHandler(enabled = open)` inside the pill so the dispatcher closes the panel before the screen's handlers (the pill composes after the screen's S24 handler, so it is registered later and runs first). Replace the button in `CalendarTopBar` and remove `ViewMark` and the `DropdownMenu` imports it no longer uses.

- [ ] **Step 4: Run the tests and watch them pass.** The Step 2 command, then the member screen (`--tests "dev.omni.pilot.appointments.member.*"`) and `--tests "dev.omni.pilot.shell.*"` (side menu and tab tests use the tags). Expected: all pass.

- [ ] **Step 5: Commit** `feat(android): the calendar's view pill grows into its menu, an icon per view (S33, D536)`.

### Task 3: Windows icons on the segmented view switch (inline)

**Files:**
- Modify: `apps/desktop/src/renderer/calendar/CalendarPage.tsx:316-322` (an `Icon` before each word, from a `VIEW_ICONS` map)
- Modify: `apps/desktop/src/renderer/calendar/calendar.css` (`.cal-seg button`: inline-flex, centred, 6 px gap)
- Test: the calendar page test that covers the switch (find it with `data-view` under `apps/desktop/test/renderer/calendar/`)

**Interfaces:**
- Consumes: Task 1's icon names; `Icon` (`ui/Icon.tsx`, `size` prop).
- Produces: `VIEW_ICONS: Record<'day' | 'week' | 'month' | 'list', IconName>`.

- [ ] **Step 1: Failing test** `each view button shows its icon before its word`: for each `button[data-view=v]`, its first child is `svg[data-icon=VIEW_ICONS[v]]` with `aria-hidden="true"`, and the button's accessible name is still the word alone.
- [ ] **Step 2:** Run it (`npx -y pnpm@12.4.1 --filter @omni/desktop exec vitest run <file>`). Expected: fail.
- [ ] **Step 3:** Implement. Load the `frontend-design` skill before the CSS (`.claude/rules/tools.md`).
- [ ] **Step 4:** Run it, then `npx -y pnpm@12.4.1 test:desktop`. Expected: all pass.
- [ ] **Step 5: Commit** `feat(desktop): an icon before each view word in the calendar switch (S33, D536)`.

### Task 4: Docs (inline)

**Files:** `docs/DECISIONS.md` (rows D536 S33, D537 S32's answers, D538 S31's answers, each with the user's words; a note "View pill (S33)" with Claude's rulings: the icons, sizes, motion, the Back order, what Windows does not pair), `docs/FRONTEND_PLAN.md` (an S33 bullet), `docs/STATUS.md` (one line), `docs/superpowers/plans/2026-11-22-changes-slice-2.md` (S33 "built (D536)"; S32 "decided (D537)"; S31 "decided (D538)"), `docs/WORKLOG.md` (the handoff entry).

- [ ] **Step 1:** Write them with a byte-preserving script (`.claude/rules/docs.md`), `git add`, then `node scripts/update-manifest.mjs` and add `FILE_MANIFEST.json`.
- [ ] **Step 2:** Run `bash scripts/android-gate.sh` and `npx -y pnpm@12.4.1 test:desktop`; quote the totals in the work log.
- [ ] **Step 3: Commit** `docs: the calendar view pill (S33, D536), with the S31 and S32 answers (D537, D538)`.
