# Android change list, part 3 (L13, L14, L15) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** Icons beside screen titles (L13), "you" on the own staff row in Hebrew (L14) and phone numbers shown without +972 (L15), in the Android app and the Windows app.

**Architecture:** L14 is one catalog entry. L15 is one pure formatter per language (`formatPhone`), called at every place a phone number is shown; stored values, typed values, API payloads and links keep E.164. L13 adds an optional icon to the shared title bar on Android and a small icon component on Windows; both draw the same Material outlined shapes from path data.

**Tech Stack:** Kotlin, Jetpack Compose (`ImageVector`, `addPathNodes`), Robolectric; TypeScript, React DOM, Vitest; `packages/strings`, `packages/client-core`.

**Spec:** the list in [2026-11-11-android-change-list.md](2026-11-11-android-change-list.md) (rows L13, L14, L15) and the user's answers of 2026-11-16 (AskUserQuestion), recorded as D437 (L13), D438 (L14) and D439 (L15).

## Global Constraints

- Pair every Android change with the Windows app (D431); name what is not paired and why.
- Icons take the text colour; yellow is never text or an icon on white (D143, D144). Icons beside titles are decoration: no content description, hidden from screen readers.
- Hebrew is RTL: the icon sits at the start of the title (the right in Hebrew, the left in English). A phone number is always laid out left to right (`isolate(...)` on Android, `<bdi dir="ltr">` on Windows).
- Never edit generated files; regenerate with `npx -y pnpm@12.4.1 strings:kotlin`.
- `frontend-design` skill before any styling or layout change.
- Tests first; watch each new test fail before the code.
- No new Hebrew or English copy besides D438's three forms.

## The user's answers (2026-11-16)

- L13 screens: "Every titled screen": the five tab screens show their tab's icon; inner screens get an icon of their own; sign-in and sign-up screens stay without one (L18 redesigns them).
- L13 Windows: "Page titles and side menu": each page title gets the same icon as on the phone, each side-menu item its page's icon before its name; the menu keeps its words.
- L14: "By form of address": `(אתה)` masculine, `(את)` feminine, `(את/ה)` when no form was chosen. English stays `(you)`.
- L15: "050-970-0001": leading 0, hyphens after the prefix and after the next three digits; numbers of other countries keep their + form; typing fields and WhatsApp links stay as they are.

## Icons (Material Icons, outlined, 24 px; google/material-design-icons, Apache 2.0)

Path data for all 23 was fetched once into `%TEMP%/omni-meta/title-icons.json` (name to a list of path strings; rectangles, circles and polygons already turned into paths). Both apps copy the strings from that file, so the shapes match.

| Where | Icon |
|---|---|
| Home (phone Home; Windows Home page and menu item) | `home` |
| Appointments (phone tab screens that show a title; Windows Calendar menu item) | `date_range` |
| Branch (phone Branch tab and the public branch page; Windows Branch page and menu item) | `place` |
| Notices (phone list; Windows page and menu item) | `notifications` |
| Settings (both) | `settings` |
| Members list (both) | `group` |
| A member's page (phone) | `person` |
| Link a partner (phone) | `group_add` |
| Purchase history (phone) | `history` |
| Standing appointments form (phone) | `event_repeat` |
| Staff (both) | `badge` |
| Sales (both) | `receipt_long` |
| Reception approvals (phone) | `how_to_reg` |
| Requests (both) | `task_alt` |
| Book an appointment, staff and member (phone) | `event_available` |
| Appointment details (phone) | `event` |
| Move, hand off (phone `MoveScreen`) | `edit_calendar` |
| Branch details editor (phone) | `storefront` |
| Gallery editor (phone) | `photo_library` |
| Visibility editor (phone) | `visibility` |
| A staff card and its editor (phone) | `contact_page` |
| Add a certificate (phone) | `workspace_premium` |
| Location editor (phone) | `map` |
| Sign-in, sign-up, pending and screens without a title | none |

## Review Focus

1. A phone number of another country, or one stored without its `+`: shown as `+<digits>`, never cut.
2. An Israeli landline (`+97231234567`) and a 07x number: `03-123-4567`, `077-123-4567`.
3. A phone inside a sentence in Hebrew: still left to right, hyphens in place.
4. A long title with an icon on a narrow phone: the title still ends in an ellipsis on one line, the icon keeps its size.
5. A screen whose title is absent (null): no icon, no empty gap.

---

### Task 1 (L14): the own staff row says "you" in Hebrew (D438)

**Files:** `packages/strings/src/catalog.he.ts`, `packages/strings/test/strings.test.ts`, generated `apps/android/.../strings/Generated.kt`.

- [x] Test `marks the viewer's own staff row with you, by form of address (L14, D438)`: `t('staff.you')` is `(אתה)`, `(את)`, `(את/ה)` in Hebrew by form and `(you)` in English. Seen failing.
- [x] `'staff.you': g('(אתה)', '(את)', '(את/ה)')`; `strings:kotlin`.
- [x] `vitest run packages/strings`: 39 passed. Commit.

Both apps read the key through their string lookup with the viewer's form of address, so no app code changes.

### Task 2 (L15, Android): phone numbers in the national form (D439)

**Files:** create `apps/android/app/src/main/kotlin/dev/omni/pilot/ui/PhoneFormat.kt`, test `apps/android/app/src/test/kotlin/dev/omni/pilot/ui/PhoneFormatTest.kt`; modify every Android screen that shows a phone number.

**Interfaces:** produces `fun formatPhone(e164: String): String` in package `dev.omni.pilot.ui`.

- [x] Test `formatPhone` with exactly these cases: `+972509700001` to `050-970-0001`; `972509700001` to `050-970-0001`; `+97231234567` to `03-123-4567`; `+972771234567` to `077-123-4567`; `+15551234567` unchanged; `15551234567` to `+15551234567`; `+9721234` unchanged; `` (empty) unchanged; `abc` unchanged. Run, see it fail.
- [x] Implement: strip one leading `+`; if the rest is digits only, starts with `972` and has 8 or 9 digits after it, the national number is `0` plus those digits, grouped 3-3-4 when it has ten digits and 2-3-4 when it has nine; any other digits-only value is `+` plus the digits; anything else is returned as given.
- [x] Every place the app shows a phone number to a person calls `formatPhone` (and keeps its `isolate(...)`; a `phone` argument of a catalog string is isolated by the lookup, so pass it `formatPhone(...)`). Not changed: the text inside typing fields, values sent to the API, `tel:` and WhatsApp links, test tags. A masked number, if one is shown, is left alone and reported.
- [x] Update the screen tests that pin a shown number; run the tests of each touched package; all pass.

### Task 3 (L15, Windows and shared TypeScript): the same form (D439)

**Files:** create `packages/client-core/src/phone.ts` (export from `index.ts`), test `packages/client-core/test/phone.test.ts`; modify every renderer file under `apps/desktop/src/renderer` that shows a phone number.

**Interfaces:** produces `export function formatPhone(e164: string): string` from `@omni/client-core`.

- [x] The same nine cases as Task 2, failing first; the same rule.
- [x] Every shown phone number in the renderer goes through `formatPhone` inside its `<bdi dir="ltr">`; the same exclusions as Task 2. Text composed by the API that carries a phone number is reported, not changed.
- [x] Update the renderer tests that pin a shown number; `pnpm --filter @omni/desktop test`, `vitest run packages/client-core` and `pnpm typecheck` pass.

### Task 4 (L13, Android): an icon beside every screen title (D437)

**Files:** create `apps/android/app/src/main/kotlin/dev/omni/pilot/ui/TitleIcons.kt`; modify `ui/glass/GlassTopBar.kt`, `ui/Screen.kt` and every screen in the table; tests `ui/TitleIconsTest.kt` and the title-bar test.

**Interfaces:** `GlassTopBar(title, modifier, icon: ImageVector? = null, navigationIcon, actions)`; `Screen(title, modifier, icon: ImageVector? = null, ...)` and `LazyScreen(title, modifier, icon: ImageVector? = null, ...)`; `object TitleIcons` with one lazily built `ImageVector` per name of the table in camel case (`TitleIcons.Home`, `TitleIcons.DateRange`, ...), built from the path strings with `addPathNodes`, 24 dp, viewport 24.

- [x] Tests first: every `TitleIcons` vector builds, with viewport 24 by 24; a `Screen` with a title and an icon shows a node tagged `title-icon` before the title; a `Screen` without an icon, or with a null title, shows none; Home, Members and Settings show one. See them fail.
- [x] The bar draws the icon at the start of the title: 24 dp, the text colour, no content description, a fixed size that the title's ellipsis never squeezes.
- [x] Each screen of the table passes its icon; `PlaceholderScreen` passes its tab's icon when it has one.
- [x] The tests of `ui`, `shell`, `home`, `members`, `account` and every other touched package pass.

### Task 5 (L13, Windows): icons on page titles and the side menu (D437)

**Files:** create `apps/desktop/src/renderer/ui/TitleIcon.tsx`; modify `app/routes.ts` (`SECTION_ICON: Record<Section, TitleIconName>`), `app/Sidebar.tsx`, the eight pages with an `<h1>` (account, branch, desk, inbox, members, requests, sales, staff) and their styles; tests beside the existing sidebar and page tests.

**Interfaces:** `TitleIcon({ name, size })` renders one `<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" focusable="false" data-icon={name}>` with one `<path>` per path string; `TitleIconName` is the union of the nine names Windows uses (`home`, `task_alt`, `date_range`, `group`, `receipt_long`, `badge`, `place`, `notifications`, `settings`).

- [x] Tests first: every side-menu item holds an `svg[data-icon]` with its section's name, before its label; each of the eight page titles holds its icon; the Home title still reads the greeting. See them fail.
- [x] Menu items: icon, then the name, then any badge; the icon follows the item's text colour in every state. Page titles: icon at the start of the title, aligned with the first line when the title wraps.
- [x] `pnpm --filter @omni/desktop test`, `pnpm typecheck` and the end-to-end tests pass.

### Task 6: documents

- [x] `docs/DECISIONS.md` D437, D438, D439; `docs/FRONTEND_PLAN.md`; `docs/STATUS.md`; rows L11 to L15 of the list in `2026-11-11-android-change-list.md`; `docs/WORKLOG.md`; `FILE_MANIFEST.json`.
