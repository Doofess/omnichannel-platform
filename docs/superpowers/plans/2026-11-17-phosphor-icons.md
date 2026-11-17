# Phosphor Duotone Icons In Both Apps Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every icon the Android app and the Windows app draw comes from Phosphor Icons in the duotone weight, with the same path data in both apps.

**Architecture:** As today (D437), the apps hold icon path data in their own source and add no icon dependency: one Kotlin object and one TypeScript module, kept identical by the Windows drift test. A duotone icon is two filled paths on a 256 by 256 grid: a tone layer drawn at 20% of the icon's colour, then the outline at full colour. The Android app stops using `androidx.compose.material.icons` and drops that dependency.

**Tech Stack:** Kotlin and Jetpack Compose (`ImageVector`), React DOM and inline SVG, Vitest, the Android gate.

**Spec:** the user's request and answers of 2026-11-17. The user wrote: "can you somehow show me the different icons, i can only see the sun icon which i dislike. maybe we should use a better icon library instead of generating them or whatever way we are getting them now". Shown a comparison page of ten icon sets (rows A to J), the user answered "G" (row G: Phosphor, duotone) to "Which row should the Home title use?" and "All icons in both apps now" to how far the change should go. Which Phosphor shape stands for which page or button is Claude's choice (2026-11-17), for the user to overrule; the sheet `map.html` beside this plan's inputs shows each choice with other candidates.

## Global Constraints

- Icon source: `github.com/phosphor-icons/core`, `assets/duotone/<name>-duotone.svg`, MIT License, "Copyright (c) 2023 Phosphor Icons". The path data is given in `chosen.json` (35 entries, each with one `tone` path and one `line` path, already checked to be paths only). Do not fetch icons again and do not redraw or round any path.
- Names: Kotlin uses the Phosphor name in PascalCase (`chosen.json` field `kotlin`), TypeScript the Phosphor kebab name (field `phosphor`). No Material name remains in code or tests.
- The tone layer is the icon's own colour at alpha 0.2, in every theme and in dark mode. Tint and size at each call site stay as they are today.
- No icon library dependency is added in either app (D437 stays). The Android dependency `material-icons-core` is removed once nothing uses it.
- Not changed: brand marks (WhatsApp, map apps), the launcher icon layers, the notification small icon `ic_stat_notice`, and any layout, spacing or colour.
- Previous and next keep their behaviour in right-to-left layouts: where the old icon mirrored itself, the new one does too.
- D431: both apps change in the same piece of work. The handoff names anything not converted and why.
- Hebrew and English copy does not change. `.claude/rules/android.md` and `.claude/rules/docs.md` apply. Load the `frontend-design` skill before changing anything that draws.
- Line endings: `TitleIcons.kt` and `TitleIcon.tsx` are CRLF in the working tree; new and rewritten files keep the line ending of the file they replace.

## Review Focus

- An icon whose tone layer is drawn at full colour (a solid blob) or not at all: the Android test checks alpha 0.2 on the first path of every icon, and the Windows test checks `opacity` on the tone path.
- The two apps drifting apart: the drift test compares both layers of all 35 icons.
- Previous and next pointing the wrong way in Hebrew: the carets are built with `autoMirror = true` on Android, and the Windows call sites keep the direction logic they have today; existing tests of those controls must pass unchanged in meaning.
- A page that lost its icon or shows another page's icon: the mapping table in Task 1 is one-to-one with today's names; `ScreenTitleIconTest`, `HomeScreenTest`, `shell.test.tsx` and `desk.test.tsx` cover the wiring.
- A leftover Material icon or glyph: Task 3 ends with a Grep that must find none.

---

### Task 1: The icon data and renderers (both apps)

**Files:**
- Rename and rewrite: `apps/android/app/src/main/kotlin/dev/omni/pilot/ui/TitleIcons.kt` to `ui/AppIcons.kt`
- Rename and rewrite: `apps/android/app/src/test/kotlin/dev/omni/pilot/ui/TitleIconsTest.kt` to `ui/AppIconsTest.kt`
- Create: `apps/desktop/src/renderer/ui/icons.ts`, `apps/desktop/src/renderer/ui/Icon.tsx`
- Modify: `apps/desktop/src/renderer/ui/TitleIcon.tsx`, `apps/desktop/test/renderer/ui/titleIcon.test.tsx`

**Interfaces:**
- Kotlin: `object AppIcons` with one `val <Kotlin name>: ImageVector by lazy { duotone("<Kotlin name>", tone = "<tone path>", line = "<line path>") }` per entry of `chosen.json`, in that file's order. `private fun duotone(name: String, tone: String, line: String, autoMirror: Boolean = false): ImageVector` builds `ImageVector.Builder(name, 24.dp, 24.dp, 256f, 256f, autoMirror = autoMirror)`, adds the tone path with `fill = SolidColor(Color.Black), fillAlpha = 0.2f`, then the line path with `fill = SolidColor(Color.Black)`. `CaretLeft` and `CaretRight` pass `autoMirror = true` (`chosen.json` field `mirror`).
- TypeScript `icons.ts`: `export type IconName = 'house' | ...` (the 35 kebab names) and `export const ICONS: Record<IconName, { tone: string; line: string }>`.
- TypeScript `Icon.tsx`: `export function Icon({ name, size = 20 }: { name: IconName; size?: number })` renders `<svg width={size} height={size} viewBox="0 0 256 256" fill="currentColor" aria-hidden="true" focusable="false" data-icon={name}><path d={tone} opacity={0.2} /><path d={line} /></svg>`.
- `TitleIcon.tsx` keeps exporting `TitleIcon({ name, size })` as today's call sites use it, now a thin wrapper over `Icon`; `TitleIconName` becomes an alias of `IconName` so Task 2 can rename call sites in one pass. `PATHS` is removed.
- The header comment of both data files names the source, the licence and `docs/THIRD_PARTY_NOTICES.md`.

**Steps:**
- [ ] Write the failing tests. `AppIconsTest`: `all 35 icons build on a 256 grid at 24 dp` (list every icon), `every icon draws its tone at a fifth of the colour, then its outline` (the root group's first `VectorPath` has `fillAlpha == 0.2f`, the second `1f`, and there are exactly two), `previous and next mirror in right-to-left` (`CaretLeft.autoMirror` and `CaretRight.autoMirror` are true, `House.autoMirror` false). `titleIcon.test.tsx`: `%s_renders_its_tone_and_outline` (two paths, the first with `opacity="0.2"`), `%s_has_the_same_shape_as_the_phone_app` (reads `AppIcons.kt?raw`, compares tone and line of every `IconName` with the Kotlin entry of the same Phosphor name), `the_two_apps_list_the_same_icons` (35 on both sides).
- [ ] Run to fail: `bash scripts/android-gate.sh` stops on the unresolved `AppIcons`; `npx -y pnpm@12.4.1 --filter @omni/desktop test -- titleIcon` fails on the missing module.
- [ ] Generate both data files from `chosen.json` with a script kept outside the repository, so no path is typed by hand. Keep CRLF.
- [ ] Until Task 2 lands, keep the old names compiling with a temporary block in each app: Kotlin `object TitleIcons` whose 27 old names point at the new icons by the mapping below, and TypeScript old snake-case names accepted by `TitleIcon`. Both temporary blocks are deleted in Task 2.
- [ ] Run to pass: the two test commands, then `npx -y pnpm@12.4.1 typecheck`.
- [ ] Commit: `feat(icons): Phosphor duotone icon data and renderers in both apps (D445)`

Mapping from today's names (the `replaces` field of `chosen.json` carries the same):

| Today (Kotlin / Windows) | Phosphor |
|---|---|
| Home / `home` | house |
| DateRange / `date_range` | calendar-blank (with today's day, see the user's choices below) |
| Place / `place` | map-pin |
| Notifications / `notifications` | bell |
| Settings / `settings` | gear-six |
| Group / `group` | users |
| TaskAlt / `task_alt` | seal-check |
| ReceiptLong / `receipt_long` | receipt |
| Badge / `badge` | user-circle-gear |
| WbTwilight / `wb_twilight` | sun-horizon |
| WbSunny / `wb_sunny` | sun |
| NightsStay / `nights_stay` | cloud-moon |
| Bedtime / `bedtime` | moon-stars |
| Person | user |
| GroupAdd | link |
| History | clock-counter-clockwise |
| EventRepeat | repeat |
| HowToReg | user-check |
| EventAvailable | calendar-check |
| Event | calendar-check |
| EditCalendar | swap |
| Storefront | buildings |
| PhotoLibrary | images |
| Visibility | eye |
| ContactPage | identification-card |
| WorkspacePremium | certificate |
| Map | map-trifold |

### Task 2: Page titles, the bottom bar and the side menu use the new names

**Files:**
- Android: every use of `TitleIcons.` (about 30 call sites: `shell/Tabs.kt`, `home/Greeting.kt`, the screens' `Screen(icon = ...)` calls, `calendar/CalendarTopBar.kt`) and their tests (`home/GreetingTest.kt`, `home/HomeScreenTest.kt`, others that name an icon)
- Windows: `app/routes.ts` (`SECTION_ICON`), `desk/greeting.ts` (`GREETING_ICON`), the pages that pass a title icon name, and their tests (`test/renderer/desk/greeting.test.ts`, `test/renderer/desk.test.tsx`, `test/renderer/shell.test.tsx`, others that name an icon)

**Interfaces:**
- Consumes Task 1's `AppIcons` and `IconName`.
- `DayPart.icon`: Morning `AppIcons.SunHorizon`, Afternoon `AppIcons.Sun`, Evening `AppIcons.CloudMoon`, Night `AppIcons.MoonStars`. `GREETING_ICON`: `'sun-horizon'`, `'sun'`, `'cloud-moon'`, `'moon-stars'`.
- The Compose semantics value `TitleIconName` keeps carrying `icon.name`, now the Phosphor Pascal name.

**Steps:**
- [ ] Change the tests that name an icon to the new names first and see them fail (for example `GreetingTest` expects `AppIcons.SunHorizon` in the morning; `greeting.test.ts` expects `'sun-horizon'`).
- [ ] Rename every call site by the mapping, delete the two temporary blocks of Task 1 and the `TitleIconName` alias (use `IconName`).
- [ ] Run to pass: `bash scripts/android-gate.sh`, `npx -y pnpm@12.4.1 --filter @omni/desktop test`, `npx -y pnpm@12.4.1 typecheck`.
- [ ] Commit: `feat(icons): titles, tabs and the side menu draw Phosphor icons (D445)`

### Task 3: Buttons and small marks

**Files:**
- Android: every use of `androidx.compose.material.icons` (`Icons.Filled.Add`, `Edit`, `Call`, `Check`, `Close`, `Icons.AutoMirrored.Filled.KeyboardArrowLeft` and `KeyboardArrowRight`; Grep `material.icons` under `apps/android/app/src`), `ui/ButtonIconTest.kt`, `apps/android/app/build.gradle.kts`, `apps/android/gradle/libs.versions.toml`
- Windows: `ui/ButtonIcon.tsx`, `calendar/CalendarPage.tsx` (the chevrons), `ui/FeedbackDialog.tsx` (the tick), `update/UpdateButton.tsx` (the arrow), the text glyphs used as icons (`sales/MonthStepper.tsx` and `appointments/TimePicker.tsx` for previous and next, `auth/Remembered.tsx` for remove, the tick in `appointments/appointments.css`), their CSS and tests

**Interfaces:**
- Android: `Add` becomes `AppIcons.Plus`, `Edit` `AppIcons.PencilSimple`, `Call` `AppIcons.Phone`, `Check` `AppIcons.Check`, `Close` `AppIcons.X`, the two arrows `AppIcons.CaretLeft` and `AppIcons.CaretRight`. Sizes, tints and content descriptions stay.
- Windows: `ButtonIcon` keeps its props and draws `plus` and `pencil-simple` through `Icon` at its present size. The chevrons, the tick, the update arrow and the glyph characters are drawn with `Icon` (`caret-left`, `caret-right`, `check`, `arrow-circle-down`, `x`) at the size the element has today; accessible names and test ids stay. Where a glyph is a CSS `content` on a pseudo-element that cannot become an element without restructuring the component, leave it and list it in the handoff.

**Steps:**
- [ ] Failing tests first: `ButtonIconTest` uses `AppIcons.Plus` and `AppIcons.Phone`; one Windows test per converted control asserting `data-icon` (for example the calendar's previous button holds `[data-icon="caret-right"]` or `caret-left` as its direction logic gives today; the feedback dialog holds `[data-icon="check"]`; `ButtonIcon` add holds `[data-icon="plus"]`).
- [ ] Convert, then remove `implementation(libs.compose.icons.core)` and the `compose-icons-core` catalog line.
- [ ] Grep to confirm nothing is left: `material.icons` under `apps/android`, and `Material` or the old snake-case names under `apps/desktop/src` and `apps/desktop/test`.
- [ ] Run to pass: `bash scripts/android-gate.sh`, `npx -y pnpm@12.4.1 --filter @omni/desktop test`, `npx -y pnpm@12.4.1 typecheck`, `npx -y pnpm@12.4.1 --filter @omni/desktop test:e2e`.
- [ ] Commit: `feat(icons): buttons and small marks draw Phosphor icons, Material icons removed (D445)`

### Task 4: Docs

**Files:**
- Create: `docs/THIRD_PARTY_NOTICES.md` (Phosphor Icons: what is used, where, and the full MIT licence text from `PHOSPHOR_LICENSE.txt`)
- Modify: `docs/DECISIONS.md`, `docs/STATUS.md`, `docs/WORKLOG.md`, `FILE_MANIFEST.json`
- Add this plan as `docs/superpowers/plans/2026-11-17-phosphor-icons.md`

**Steps:**
- [ ] `docs/DECISIONS.md`: new row D445 after D440 (D441 to D444 are taken by the names work on another branch and will be inserted before it; D445 becomes the table's last row and takes the CRLF ending, D440 gets LF). Text: "All icons the two apps draw are Phosphor Icons in the duotone weight (MIT): page titles, the bottom bar, the side menu, the four time-of-day icons of the Home title, and buttons and small marks. The lighter tone is the icon's own colour at 20%. As before, the path data sits in both apps (no icon dependency) and a test keeps the two apps identical; the Android app no longer uses Material icons. Brand marks, the launcher icon and the notification icon are unchanged. Licence text: `docs/THIRD_PARTY_NOTICES.md`." Source column: "User, 2026-11-17: 'i can only see the sun icon which i dislike. maybe we should use a better icon library'; shown ten icon sets side by side, the user chose row 'G' (Phosphor, duotone) and 'All icons in both apps now'. Which Phosphor shape stands for which page or button is Claude's choice, for the user to overrule." Add to D437 and D440: "The icon set was later changed by D445 (Phosphor duotone)."
- [ ] `docs/STATUS.md`: one line. `docs/WORKLOG.md`: an appended handoff in the `docs/COLLABORATION.md` format with the mapping, what was not converted and why, the checks actually run with their counts, and the open question whether the store release needs an in-app licences page.
- [ ] `git add`, `node scripts/update-manifest.mjs`, `git add FILE_MANIFEST.json`.
- [ ] Commit: `docs: Phosphor duotone icons in both apps (D445)`

## The user's choices (2026-11-17)

After the plan above, the user went through the comparison sheet row by row and changed nine icons, so the set is 34 icons (`chosen.json` was rewritten) and the mapping table above shows the final names. The Call button is `phone-call` and the Windows update button `download-simple`. What changed:

| Role | Was | Now |
|---|---|---|
| Appointments tab, calendar title, calendar section of the side menu | calendar-dots | calendar-blank with today's day number |
| Settings | gear | gear-six |
| Requests | check-circle | seal-check |
| Staff | identification-badge | user-circle-gear |
| Link a partner title | user-plus | link |
| Appointment title | calendar-dot | calendar-check (the same icon as the booking titles) |
| Move an appointment title | arrows-left-right | swap |
| Branch details edit title | storefront | buildings |
| Call button | phone | phone-call |
| Windows update button | arrow-circle-down | download-simple |

The calendar icon shows the date: the user's answer was "option 3 if the date is synced with today and option 1 if not" (option 3 was Phosphor's calendar with a date number). The three places show the `calendar-blank` page with the day of the month in Asia/Jerusalem (1 to 31, no leading zero, Western digits), changing at midnight there. On the icon's 256 grid the number is centred on (128, 152), the middle of the page under the header band, bold, in the icon's own colour at full strength, in the app's own typeface, 96 units high (9 at 24 dp); it scales with the icon and not with the user's font-size setting. Both apps hold the same three numbers by name (`TODAY_ICON_CENTRE_X`, `TODAY_ICON_CENTRE_Y`, `TODAY_ICON_FONT`). Every other calendar icon stays a plain icon.
