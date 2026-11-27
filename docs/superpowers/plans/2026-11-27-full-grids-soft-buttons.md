# Full-screen grids and soft-tone buttons (S21, D533) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The phone's week and month grids fill the screen. The month shows first names. The plus becomes Gmail's compose button. Every yellow button in both apps takes a soft tone.

**Architecture:**
- Two new theme tokens, `accentSoft` and `onAccentSoft`, are added in `packages/client-core/src/theme.ts`. They are mirrored in Android `ui/theme/Tokens.kt` and emitted on Windows as `--accent-soft` and `--on-accent-soft`.
- Buttons switch their fill to the new tokens; marks keep `accent`.
- The phone calendar screens move their side margins from the whole column to the non-grid rows.
- `MonthGrid` learns a label mode and a corner reserve for the floating button.

**Tech Stack:** Kotlin, Jetpack Compose, Material 3, Robolectric; React DOM and CSS (electron-vite), Vitest.

**Spec:** The user's S21 request is in the slice-2 table row S21 of `docs/superpowers/plans/2026-11-22-changes-slice-2.md`. The research is in `docs/research/SLICE_2_UX_RESEARCH.md` §S21, main checkout, uncommitted. The user's answers, 2026-11-27, through AskUserQuestion:
1. Month line: "First name, bigger (Recommended)".
2. Plus button: "Look at this example from gmail for android. i want the button to be the same shape but a square plus button and not rectangle. what important is the style and design of the button in the example picture, i want you to follow that. with the shadow and everything". The picture shows Gmail's compose FAB: a rounded square, a pale tonal fill, a darker icon and Material's resting shadow, floating at the bottom corner (bottom left in Hebrew).
3. Plus colour: "Gmail's soft tone (Recommended)".
4. Grid edges: "Full width, ending at the bar (Recommended)".
5. "if we change the tone of that element we need to change it eveywhere", then: "Every yellow button, both apps (Recommended)". That covers the main action buttons, the round yellow pencil buttons and the plus. Non-button marks keep the bright yellow: today's date, the selected view, badges, chips and focus rings.

## Global Constraints

- Soft-tone values. `accentSoft` / `onAccentSoft`:
  - Gold's light: `#FFE48A` / `#111111`.
  - Gold's dark: `#4A3D00` / `#FFE48A`.
  - GymBro light: `#CCCCC8` / `#111111` (first planned as `#E4E4E1`; changed in the final review so it stands clear of the disabled fill).
  - GymBro dark: `#575757` / `#F5F5F5` (first planned as `#454545`, for the same reason).
  - Disabled buttons keep today's disabled colours (`border` fill, `muted` text).
- D143: yellow is never text on white. `#FFE48A` text appears only on `#4A3D00`.
- D445: an icon on a filled button draws its outline only (`AppIcons.outline`); keep that on the soft fill.
- Windows grids are not paired (D433): no floating plus, no edge-to-edge, `MAX_CHIPS = 3` stays. Windows buttons are paired.
- No new strings. No API, contract or database change.
- Never edit generated files. Android uses `apps/android/gradlew` only. Desktop styles: load the `frontend-design` skill first.

## Review Focus

- A button that is selected or pressed in a segmented control (the calendar's selected view, chosen chips) is a mark, not an action: it keeps the bright accent on both apps.
- In Month, the cells under the floating plus in the last week row show "+N" sooner instead of being covered. A neighbouring month's day under the button changes nothing.
- A long or single-word name in a month line is cut with an ellipsis, never wrapped. A name in English reads left to right inside the right-to-left grid.
- A month line falls back to the start time when the item has no name: no `display_name`, or a tour whose guest was erased (D398).
- The disabled primary button on the soft tone is still visibly different from the enabled one, in all four themes.

---

### Task 1: Soft-tone tokens in all three places

**Files:**
- Modify: `packages/client-core/src/theme.ts`.
- Modify: `apps/android/app/src/main/kotlin/dev/omni/pilot/ui/theme/Tokens.kt`.
- Modify: `apps/desktop/src/renderer/ui/tokens.css.ts`.
- Test: the client-core theme test, beside the existing theme tests.
- Test: `apps/android/app/src/test/kotlin/dev/omni/pilot/ui/theme/TokensTest.kt`.
- Test: the desktop test for `themeVars`. Find it with Grep for `themeVars`.

**Interfaces:**
- Produces: `ThemeColors.accentSoft`, `ThemeColors.onAccentSoft`; `OmniColors.accentSoft`, `OmniColors.onAccentSoft`; the CSS vars `--accent-soft` and `--on-accent-soft`.

- [ ] **Step 1: Failing tests.**
  - client-core: `brandTokens.golds.light.accentSoft === '#FFE48A'`, and the other seven values from Global Constraints.
  - Android `TokensTest`: the same eight values on `Tokens.light`, `dark`, `gymbroLight` and `gymbroDark`, as `Color(0xFF…)`.
  - Desktop: `themeVars('light', 'golds')['--accent-soft'] === '#FFE48A'`, and `themeVars('dark', 'gymbro')['--on-accent-soft'] === '#F5F5F5'`.
- [ ] **Step 2: Run them and watch them fail.**
- [ ] **Step 3: Add the two fields.** Do it in the type and both base themes, then override them in the GymBro spreads. Mirror the change in Android `OmniColors` (and its `copy` calls) and in `themeVars`.
- [ ] **Step 4: Run the tests until they pass.** Then run `npx -y pnpm@12.4.1 typecheck`.

### Task 2: Phone buttons and the new plus (Android)

**Files:**
- Modify: `apps/android/app/src/main/kotlin/dev/omni/pilot/ui/Button.kt` (the Primary `OmniButton` and the Primary `RoundButton`).
- Create: `apps/android/app/src/main/kotlin/dev/omni/pilot/ui/AddFab.kt`.
- Delete: `ui/glass/GlassFab.kt`.
- Modify: `appointments/staff/StaffCalendarScreen.kt` (the two call sites).
- Test: the existing button tests, a new `AddFabTest.kt`, and any test that names `GlassFab`.

**Interfaces:**
- Consumes: `OmniColors.accentSoft` and `onAccentSoft` (Task 1).
- Produces: `@Composable fun AddFab(onClick: () -> Unit, contentDescription: String, modifier: Modifier = Modifier)`.

- [ ] **Step 1: Failing tests.**
  - `AddFab`: 56 × 56 dp (`assertWidthIsEqualTo` / `assertHeightIsEqualTo`); the content description is read; a click calls `onClick`; `fab-icon` draws the outline of `AppIcons.Plus`.
  - Primary `OmniButton` and the Primary round button fill with `accentSoft`. Where the existing tests check colours, use their method; otherwise check `captureToImage()` at the centre if the project's Robolectric setup supports it, and skip that assertion if not.
- [ ] **Step 2: Run them and watch them fail.**
- [ ] **Step 3: Build `AddFab` on Material 3's `FloatingActionButton`.**
  - `shape = RoundedCornerShape(16.dp)`, 56 dp, `containerColor = c.accentSoft`, `contentColor = c.onAccentSoft`.
  - `elevation = FloatingActionButtonDefaults.elevation()`, which gives the resting and pressed shadow, as in Gmail.
  - The icon is `AppIcons.outline(AppIcons.Plus)` at 24 dp with `drawsIcon("fab-icon", …)`.
  - Replace both `GlassFab` calls with `AddFab`, keeping the tags `add-booking` and `add-tour` and their positions.
- [ ] **Step 4: Switch the Primary `OmniButton` and the Primary `RoundButton` to the soft tone.**
  - Set `containerColor = c.accentSoft` and `contentColor = c.onAccentSoft`, and make the busy spinner use `onAccentSoft`.
  - Keep the Danger, Secondary and Quiet variants, and the disabled colours, as they are.
  - Keep the white highlight border only if it still shows on `#FFE48A`; otherwise drop it and ledger the call.
- [ ] **Step 5: Run the tests until they pass.** Run the class tests plus `bash scripts/android-gate.sh`.

### Task 3: Phone grids fill the screen; the month shows first names (Android)

**Files:**
- Modify: `apps/android/app/src/main/kotlin/dev/omni/pilot/calendar/MonthGrid.kt`.
- Modify: `appointments/staff/StaffCalendarScreen.kt`.
- Modify: `appointments/member/MemberAppointmentsScreen.kt`.
- Test: `MonthGridTest` (find it), the staff and member calendar screen tests.

**Interfaces:**
- Consumes: `AddFab`'s size, 56 dp at 16 dp from the end and the bottom (Task 2).
- Produces:
  - `enum class MonthLabel { Time, FirstName }`.
  - `MonthGrid(…, label: MonthLabel = MonthLabel.Time, endReserve: DpSize = DpSize.Zero)`.

- [ ] **Step 1: Failing tests (`MonthGrid`).**
  - With `label = FirstName`, an appointment of "Dana Levi" reads "Dana".
  - A couples session (`partner_member_id` set) reads "Dana+".
  - A tour of guest "Noa Cohen" reads "◆ Noa".
  - A tour with `guest = null` reads its start time.
  - A cancelled item keeps the strike-through.
  - With `label = Time`, the line reads the start time, as today.
  - The weekday row `month-weekday-0` is 28 dp tall.
  - With `endReserve = DpSize(72.dp, 72.dp)` and the same items on the last week's first and last in-month day, the last day shows `month-more-<date>` and the first does not.
- [ ] **Step 2: Failing tests (screens).**
  - On the staff screen in Week and in Month, the grid's left edge is at 0 dp and its right edge at the screen width.
  - `calendar-top-bar` (or the top bar's tag) still starts 16 dp in.
  - The same holds on the member screen's Month.
- [ ] **Step 3: Run the tests and watch them fail.**
- [ ] **Step 4: Change `MonthGrid`.**
  - `LETTERS_HEIGHT` becomes 28 dp, with 14 sp letters.
  - The day number goes to 14 sp, in a 24 dp pill that grows with the font as today.
  - Lines become 18 dp at 12 sp, still growing with the font.
  - `FirstName` text is the first whitespace-separated word of `member.display_name`, plus "+" for a couples session. A tour is "◆ " plus the guest's first word. The time is the fallback.
  - Names use the natural text direction, `maxLines = 1` and `TextOverflow.Ellipsis`. Times keep `LtrStyle`.
  - In the last week row, a cell whose span, measured from the end edge, overlaps `[0, endReserve.width]` computes its line count from `weekHeight - endReserve.height`.
- [ ] **Step 5: Change the staff screen.**
  - Drop the column's side padding. `CalendarTopBar`, `ProviderPicker` and the error `Banner` each get `padding(horizontal = 16.dp)`, and so does the List body.
  - The Day, Week and Month bodies get no side padding. Day is the same time grid as Week.
  - The top bar's top padding goes from 24 dp to 8 dp.
  - The Day, Week and Month bodies end at the bar: `contentBottomPadding(0.dp)`. The hour labels keep at least 4 dp from the screen edge.
  - Month passes `label = MonthLabel.FirstName` and, while a plus shows, `endReserve = DpSize(72.dp, 72.dp)`.
- [ ] **Step 6: Change the member screen** the same way. `MemberTop` keeps its margins and Month keeps `label = Time`: a member's own sessions are with their own trainer.
- [ ] **Step 7: Run the tests until they pass.** Run the classes, then `bash scripts/android-gate.sh`.

### Task 4: Windows buttons take the soft tone (desktop)

**Files:** the CSS rules under `apps/desktop/src/renderer` that fill an action button with `var(--accent)`. List them with Grep for `background: var(--accent)`, read each rule's selector and markup, and classify it. Tests go in `apps/desktop/test/renderer/`.

**Interfaces:**
- Consumes: `--accent-soft` and `--on-accent-soft` (Task 1).

- [ ] **Step 1: Classify every `var(--accent)` fill.**
  - An action button is soft. That includes the primary button class, the calendar's arrows and Today (calendar.css:76, the "primary look"), round icon buttons and the "New appointment" header button.
  - A mark stays: today's date, the selected view or tab (`aria-selected`, `aria-pressed="true"`, `.active`/`.selected`), chosen chips, badges, counts and focus rings.
  - Write the list with the reason for each into the ledger.
- [ ] **Step 2: Failing test.** It reads the style sheets as text (`?raw` imports or `fs`) and asserts the following. A test that the primary button's computed `background-color` resolves to `--accent-soft` is also fine where jsdom allows it.
  - Each rule on the action list uses `var(--accent-soft)` with `color: var(--on-accent-soft)`.
  - Each rule on the mark list still uses `var(--accent)`.
- [ ] **Step 3: Switch the action rules.** Their hover and active states follow the soft tone. Use a `color-mix` toward `--on-accent-soft` where they used to darken the accent.
- [ ] **Step 4: Run the tests until they pass.** Run `npx -y pnpm@12.4.1 test:desktop` and `npx -y pnpm@12.4.1 typecheck`.

### Task 5: Docs, full gate, PR

- [ ] DECISIONS:
  - A D533 row after D532, with the user's answers quoted.
  - The note "Full-screen grids and soft-tone buttons (S21; D533)" with the rulings.
  - D533 revises D421's chip content and sizes, D420's look of the plus (not its place) and D433's yellow buttons on Windows.
- [ ] FRONTEND_PLAN: one bullet after the S19 one.
- [ ] STATUS: one line. Slice table: S21 built (D533).
- [ ] WORKLOG handoff. Name what was not paired: the Windows grids (D433).
- [ ] Full gate: `typecheck`, `test:hooks`, `test`, `test:desktop`, `test:api`, `bash scripts/android-gate.sh`.
- [ ] Final whole-branch review, PR, pre-merge-review, merge.
