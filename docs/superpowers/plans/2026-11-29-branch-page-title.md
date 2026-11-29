# Branch page title and edit pencil (S36, S25) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The branch page's title becomes the branch's name with its address under it, the chain's logo sits at the end of the same bar, and the wide "עריכת דף הסניף" button becomes the round yellow pencil in the bar's corner, on Android and Windows.

**Architecture:** UI only: no API, contract, migration or string change. Android: `GlassTopBar` gains a subtitle, `Screen` passes a subtitle and end actions through, and `ScreenFrame` pads content by the bar's measured height instead of the fixed 56 dp; a `ChainLogo` reads a new `LocalBrand`. The Branch screen fills these from the loaded branch, and the page body drops its name, address and edit button. Windows: the branch section's `h1` becomes a header row with the same parts.

**Tech Stack:** Kotlin, Jetpack Compose, Robolectric (`apps/android`); React DOM, electron-vite, Vitest (`apps/desktop`); Python with Pillow for the one asset step.

**Spec:** `docs/research/SLICE_2_UX_RESEARCH.md` sections "S25" and "S36" (options, rulings, examples), with the user's answers of 2026-11-29 below. The slice table is in `docs/superpowers/plans/2026-11-22-changes-slice-2.md`.

## The user's answers (2026-11-29, AskUserQuestion)

- S25: "Build S25 (Recommended)", over D496's "in this page specifcally leave it as it is" (2026-11-22).
- Corner: "Pencil in the corner (Recommended)". In Hebrew the pencil is at the far left and the logo just inside it; without edit rights the logo is in the corner.
- Logo: "Clip to the badge circle (Recommended)": only the round badge shows, no white corners, nothing inside the badge changes; a transparent file can replace it later without code changes.
- Map pin: "Keep the pin (Recommended)" (D437).

Recorded as D540 (S36) and D541 (S25, revising D496's branch-page clause).

## Global Constraints

- Both apps change (D431). The handoff names anything not paired and why.
- Load the `frontend-design` skill before any styling or layout change. Yellow is never text on white (D143/D144); on Android follow Material 3's app bar (D534): title and subtitle at the start, actions at the end.
- "End" means the reading end: left in Hebrew, right in English. Use `Row` order and `inline-end`, never a hard-coded left or right.
- No string key is added or removed, and no API, contract, migration or generated file changes.
- The pencil is the existing `EditButton` (Android 48 dp, `ui/Button.kt`; Windows 40 px, `ui/EditButton.tsx`), label `branch.edit` ("עריכת דף הסניף" / "Edit branch page"; Android `K.BRANCH_EDIT`). Android keeps the tag `branch-edit-open-info`.
- The permission gates do not change: `branchEditOffered(acting)` on Android (it decides whether `edit` is passed), `staff.editBranchInfo` on Windows. The pencil shows only once the branch has loaded.
- The logo is decorative (Android `contentDescription = null`, Windows `alt=""`), 40 dp / 40 px, shown only under the Gold's look (Android `Brand.golds`, Windows `useBrand() === 'golds'`); under GymBro there is none.
- The map pin stays before the name (D437). While the branch loads or has failed, the title is "הסניף" (`branch.title` on Android, `tabs.branch` on Windows, as today) with no subtitle and no pencil.
- The name and the address wrap to as many lines as they need and are never cut (pre-merge review round 5; first planned as two lines for the name and one for the address, each then an ellipsis), in at most 40% of the screen's height, beyond which they scroll inside the bar (round 7; Windows: 40% of the branch section). Other screens keep their one-line title and their content position.
- The address lines up with the name's first letter, not with the pin.

## Review Focus

1. A narrow phone (360 dp) with the menu button, the pin, the logo and the pencil: the pilot name "גולדס ג'ים לנדמרק" wraps rather than being cut, the logo stays 40 dp and the pencil 48 dp, and no two of them overlap. Task 3 tests it.
2. English (LTR): the pencil is at the far right and the logo just inside it, the mirror of Hebrew. Tasks 3 and 4 test both directions.
3. The bar grows when the branch loads (one line, then name and address): the page's first item must start below the taller bar, not under it. Task 2 tests the padding for a two-line bar and a plain one; Task 3 tests it on the loaded branch page.
4. While loading or after a failure there is no pencil even for an editor, and Retry is not under the bar. Tasks 3 and 4 test it.
5. Roles without `branch.hours_and_info` see no pencil in the bar or the body; Windows "Gallery" and "Map location" still show only for editors. Tests that found the old button by its words now look it up by its accessible name and assert it exists, because a by-text lookup would pass only because the button is gone. Tasks 3 and 4.

---

### Task 1: the clipped Gold's badge (Claude, inline)

**Files:**
- Create: `apps/android/app/src/main/res/drawable-{mdpi,hdpi,xhdpi,xxhdpi,xxxhdpi}/brand_golds_logo.png` (40, 60, 80, 120, 160 px)
- Create: `apps/desktop/src/renderer/ui/brand/golds-logo.png` (160 px)
- Modify: `README.md` (License paragraph: the logo is also bundled in the apps under D375's permission, still outside the MIT license)

**Interfaces:**
- Produces: the Android drawable `R.drawable.brand_golds_logo` and the Windows asset `ui/brand/golds-logo.png`, both square, transparent outside the badge.

- [ ] **Step 1:** A scratch script (not committed) reads `docs/assets/golds-gym-logo-user-supplied.png` (unchanged), finds the badge's bounding box from pixels whose darkest channel is below 200, takes its centre and the larger half-extent as the radius, and sets alpha to an anti-aliased disc of that radius minus 0.75 px (so the white-blended edge pixels go and the black ring stays). It crops to the disc's square, then writes each size with Lanczos.
- [ ] **Step 2:** Check: every corner pixel has alpha 0, the centre is opaque, a pixel 2 px inside the edge on each axis is opaque and dark; composite the 160 px file on white and on the dark-mode charcoal and look at both for a white rim or a cut ring.
- [ ] **Step 3:** Update `README.md`'s License paragraph. Commit the assets and README: `feat(brand): the Gold's badge clipped to its circle for the apps (D540)`.

### Task 2 (android): a subtitle, end actions and a measured bar in Screen

**Files:**
- Modify: `apps/android/app/src/main/kotlin/dev/omni/pilot/ui/glass/GlassTopBar.kt`
- Modify: `apps/android/app/src/main/kotlin/dev/omni/pilot/ui/Screen.kt`
- Modify: `apps/android/app/src/main/kotlin/dev/omni/pilot/ui/theme/Theme.kt` (`LocalBrand`)
- Create: `apps/android/app/src/main/kotlin/dev/omni/pilot/ui/ChainLogo.kt`
- Test: create `apps/android/app/src/test/kotlin/dev/omni/pilot/ui/ScreenTitleBarTest.kt` and `ui/ChainLogoTest.kt`; `ScreenTitleIconTest.kt` and `ScreenPinnedTest.kt` must still pass unchanged

**Interfaces:**
- Consumes: `R.drawable.brand_golds_logo` (Task 1).
- Produces:
  - `GlassTopBar(title: String, modifier: Modifier = Modifier, icon: ImageVector? = null, subtitle: String? = null, navigationIcon: ..., actions: ...)`. The title `Text` is tagged `top-bar-title` (it keeps `heading()`), the subtitle `top-bar-subtitle`, in `bodyMedium` and the muted colour. With a subtitle neither the title nor the subtitle has a line limit (round 5; first planned as 2 lines and 1), the bar is measured with at most 40% of the frame's height and its text column (`top-bar-text`) scrolls (round 7); without, the title keeps 1 line as today. Title and subtitle share one column after the icon.
  - `Screen(..., pinned = ..., subtitle: String? = null, actions: @Composable RowScope.() -> Unit = {}, content)`: the two new parameters go after `pinned` and before `content`, passed to `GlassTopBar`. `LazyScreen` is unchanged.
  - `ScreenFrame` tags the bar `screen-top-bar` and pads the content by the bar's measured height (status bar included, as the bar draws it) plus 8 dp, in the same frame. Use a `SubcomposeLayout` as Material's `Scaffold` does: measure the bar, then compose the body with that top padding, place the body first and the bar over it. A screen without a title keeps its 24 dp top.
  - `val LocalBrand: ProvidableCompositionLocal<Brand> = staticCompositionLocalOf { Brand.gymbro }` in `Theme.kt`, provided by `OmniTheme` from its `brand` parameter (round 1; first planned as `Brand.golds`).
  - `@Composable fun ChainLogo(modifier: Modifier = Modifier)`: under `Brand.golds` an `Image(painterResource(R.drawable.brand_golds_logo), contentDescription = null)` at 40 dp, tagged `chain-logo`; under `Brand.gymbro` nothing. The logo is the organization's; when D370's operator setting exists it supplies the image here.

- [ ] **Step 1: Write the failing tests** (`w400dp-h800dp`, `setOmni`):
  - `a subtitle shows under the title` — `Screen(title = "Name", subtitle = "Address")`: `top-bar-subtitle` has text "Address" and its top is below `top-bar-title`'s bottom.
  - `with a subtitle a long title takes two lines without an ellipsis` — a title of about 40 characters at `Modifier.width(240.dp)`: the title's layout has 2 lines and no ellipsized line (read it through `SemanticsActions.GetTextLayoutResult`, as `CalendarTopBarFitTest` does). Round 5 renamed it `with a subtitle a long title wraps to every line it needs, three or more, without an ellipsis`, with a longer title and three or more lines.
  - `without a subtitle the title keeps one line` — the same title, no subtitle: 1 line, ellipsized.
  - `the content starts 8 dp under a two-line bar with a subtitle` — the first content item's top equals `screen-top-bar`'s bottom + 8 dp (±1 px), and the bar is taller than 56 dp.
  - `a plain title bar keeps the content at 56 plus 8 dp` — no subtitle: the first item's top is 64 dp.
  - `actions sit at the end of the bar` — `actions = { Box(Modifier.size(40.dp).testTag("a")) }`: in Hebrew `a`'s left edge is left of the title's left edge, in English its right edge is right of the title's right edge.
  - `ChainLogoTest`: `under Gold's the logo is a 40 dp picture with no spoken name` (bounds 40×40, `ContentDescription` absent); `under GymBro there is no logo` (wrap in `CompositionLocalProvider(LocalBrand provides Brand.gymbro)`).
- [ ] **Step 2:** Run `cd apps/android && ./gradlew :app:testDebugUnitTest --tests "dev.omni.pilot.ui.ScreenTitleBarTest" --tests "dev.omni.pilot.ui.ChainLogoTest" -q`: they fail to compile (no `subtitle`, `actions`, `ChainLogo`, `LocalBrand`).
- [ ] **Step 3:** Implement the interfaces above.
- [ ] **Step 4:** Run the two classes and `--tests "dev.omni.pilot.ui.*"`: all pass. Do not commit; report the diff and the outputs.

### Task 3 (android): the Branch screen's title, logo and pencil

**Files:**
- Modify: `apps/android/app/src/main/kotlin/dev/omni/pilot/branch/BranchTabScreen.kt`
- Modify: `apps/android/app/src/main/kotlin/dev/omni/pilot/branch/BranchPage.kt` (drop the name and address block, the `edit` parameter and `EditButtons`; correct the KDoc that says a signed-out screen hosts the page, removed by D456)
- Test: `apps/android/app/src/test/kotlin/dev/omni/pilot/branch/BranchTabScreenTest.kt`, `BranchPageTest.kt`; `shell/AppRootTest.kt` must still pass (it taps `branch-edit-open-info`)

**Interfaces:**
- Consumes: Task 2's `Screen(subtitle, actions)`, `ChainLogo()`, the tags `top-bar-title`, `top-bar-subtitle`, `screen-top-bar`, `chain-logo`; the existing `EditButton(contentDescription, onClick, modifier)`.
- Produces: `BranchTabScreen` passes `title` = the name in the reader's language (`name_he` / `name_en`, as `BranchPage` picks them today) or `str(K.BRANCH_TITLE)` before `Ready`, `subtitle` = the address in that language or null, `icon = AppIcons.MapPin`, and `actions` = `ChainLogo()` then, only when the state is `Ready` and `edit != null`, `EditButton(str(K.BRANCH_EDIT), edit.info, Modifier.testTag("branch-edit-open-info"))`, 8 dp apart. `BranchPage(state, lang, today, images, links, onRetry, onExpired, onOpenGallery, teamSlot)` loses `edit` (the whole-branch review then removed `lang` too).

- [ ] **Step 1: Write the failing tests** in `BranchTabScreenTest` (Hebrew unless said; the fixture branch is "סניף" / "כתובת", English "Addr"):
  - `the bar shows the branch name with the address under it, and the page does not repeat them` — after load, `top-bar-title` is "סניף", `top-bar-subtitle` "כתובת", and each text exists once on screen.
  - `in English the bar shows the English name and address`.
  - `while the branch loads the bar says the branch title, with no subtitle and no pencil` — the branch request never answers, `edit` given: title `hebrew("branch.title")`, no `top-bar-subtitle`, no `branch-edit-open-info`, `chain-logo` shown.
  - `after a failure Retry sits below the bar and there is no pencil` — the branch answers 500: `branch-retry`'s top is below `screen-top-bar`'s bottom; no pencil.
  - `the editor's pencil is in the bar's corner and the logo just inside it` — Hebrew: the pencil's right edge is left of the logo's left edge and the pencil is inside `screen-top-bar`; English: mirrored; the pencil is 48 dp and its content description is `hebrew("branch.edit")`.
  - `a tap on the pencil opens the edit page` (replaces `a manager sees the one edit button after the contact buttons…`): no `performScrollTo`; `branch-edit-open-gallery` and `-location` still absent.
  - `without edit rights the logo is in the corner and there is no pencil`.
  - `the page's first item starts below the loaded two-line bar` — with a background picture, `branch-background`'s top ≥ `screen-top-bar`'s bottom.
  - `on a 360 dp phone the pilot name wraps and nothing overlaps` — `@Config(qualifiers = "w360dp-h740dp")`, the fixture name replaced by "גולדס ג'ים לנדמרק", `LocalOpenMenu` provided, `edit` given: the title has no ellipsized line; logo 40 dp, pencil 48 dp; the bounds of `shell-menu-button`, `title-icon`, `top-bar-title`, `chain-logo` and the pencil do not intersect.
  - In `BranchPageTest`: `the gallery row sits between the edit button and the hours card…` becomes `the gallery row sits between the contact buttons and the hours card, with no heading`; `the page has the one edit button…` and `the page has no edit button without edit rights` move to `BranchTabScreenTest` as above; tests that read "סניף בדיקה" in the body check the page by another node (`branch-hours`), and a new `the page body shows neither the name nor the address` asserts both are absent.
- [ ] **Step 2:** Run `--tests "dev.omni.pilot.branch.*"`: the new tests fail (no subtitle in the bar, the pencil not in the bar).
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run `--tests "dev.omni.pilot.branch.*" --tests "dev.omni.pilot.shell.AppRootTest" --tests "dev.omni.pilot.account.SettingsScreenTest"`: all pass. Do not commit; report the diff and the outputs.

### Task 4 (desktop): the Windows branch header

**Files:**
- Modify: `apps/desktop/src/renderer/branch/BranchPage.tsx`, `apps/desktop/src/renderer/branch/branch.css`
- Create: `apps/desktop/src/renderer/ui/ChainLogo.tsx`
- Test: `apps/desktop/test/renderer/branch/branch.test.tsx`

**Interfaces:**
- Consumes: `ui/brand/golds-logo.png` (Task 1), `useBrand()` (`app/Providers.tsx`), `EditButton({ label, onClick })`, `TitleIcon`.
- Produces: `ChainLogo()` returns `<img className="chain-logo" src={goldsLogoUrl} alt="" draggable={false} data-testid="chain-logo" />` under `'golds'` and `null` under `'gymbro'`. The branch section's top becomes `<header className="branch-head">` holding, at the start, a block with the `h1#branch-title` (the map-pin `TitleIcon`, then the name in the reader's language, or `t('tabs.branch')` before the branch loads) and a `<p className="branch-address">` under it; at the end, `ChainLogo` then, when `info` is loaded, `staff.editBranchInfo` holds and no staff card is open (whole-branch review; D541), `EditButton label={t('branch.edit')}` opening `{ kind: 'editInfo' }`. Neither sits inside the `h1`. The pane's `.bp-head` loses the name, the address and the primary "Edit branch page" button; for editors it keeps "Gallery" and "Map location" as text buttons at the top of the pane, and renders nothing for others.

- [ ] **Step 1: Write the failing tests** (the harness mounts English; pass `brand="golds"` to `Providers` for the logo tests):
  - `the heading is the branch name with the address under it, outside the heading` — the `h1` text is "Gold Landmark" (with its map-pin svg), `.branch-address` is "1 Example St" and is not inside the `h1`; "Gold Landmark" appears once in the section's text.
  - `before the branch loads the heading says Branch, with no address and no pencil` — `publicBranch` never resolves, manager.
  - `under Gold's the logo sits at the header's end with no text alternative; under GymBro there is none`.
  - `the manager's pencil is the header's last item, after the logo, and not inside the heading` — `pencilByName(host, 'Edit branch page')` exists, is inside `.branch-head`, follows `[data-testid="chain-logo"]` in document order, and a click opens the info editor as the old button did.
  - `editors keep Gallery and Map location in the pane; others have neither`.
  - Update `the manager sees Edit on the branch…` and `edit buttons follow branch.hours_and_info…` to look up the branch pencil with `pencilByName(…, 'Edit branch page')` instead of `buttonByText`.
- [ ] **Step 2:** Run `npx -y pnpm@12.4.1 --filter @omni/desktop exec vitest run test/renderer/branch/branch.test.tsx`: the new tests fail.
- [ ] **Step 3:** Implement. CSS: the header row wraps, aligns the end group to the block's centre, puts `inline-end` items with `margin-inline-start: auto`; the address is muted and indented by the title icon's width plus the gap so it starts under the name; the logo is 40 px round-cornered by its own transparency, never stretched.
- [ ] **Step 4:** Run the branch folder's tests and `npx -y pnpm@12.4.1 test:desktop`: all pass. If the live check in `docs/research/2026-11-28-chrome-devtools-mcp-desktop-live-check.md` can run against an already running local stack, take light and dark screenshots of the branch page as a manager and as a trainer; do not reset the database. Do not commit; report the diff, outputs and screenshots.

### Task 5: decisions, docs and the gate (Claude)

**Files:** `docs/DECISIONS.md` (D540, D541; D496 gets a pointer to D541), `docs/FRONTEND_PLAN.md` (one line beside D437/D496), `docs/superpowers/plans/2026-11-22-changes-slice-2.md` (S25 and S36 rows), `docs/STATUS.md` (one line), `docs/WORKLOG.md` (handoff), `FILE_MANIFEST.json`.

- [ ] **Step 1:** Write the rows: D540 records S36 with the user's answers (logo clipped, pin kept) and Claude's rulings (decorative logo, Gold's only, "הסניף" while loading, two-line name (round 5: name and address wrap without a limit), the body no longer repeats name and address, the measured bar); D541 records S25 (the pencil in the corner, the logo inside it; revises D496's branch-page clause; Windows "Gallery" and "Map location" not paired, D413).
- [ ] **Step 2:** Full gate: `npx supabase db reset` is not needed (no database change): run `npx -y pnpm@12.4.1 typecheck`, `npx -y pnpm@12.4.1 test:desktop` and `bash scripts/android-gate.sh`; quote the results.
- [ ] **Step 3:** Whole-branch review by `omni-reviewer`, one fix pass, then the PR and the `pre-merge-review` skill.
