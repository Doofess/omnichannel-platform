# Role Icons (S08) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every staff role shows its own icon before the role word in both apps: staff list, role chips, Settings role line and role switcher, remembered card and tile, team list, branch chooser.

**Architecture:** Eight new shapes go into the two mirrored icon files. Each app gets one display-only function from a role's wire name to its icon and one small "role word" component that draws the icon before the word; every screen that lists roles uses that component instead of a joined string. No server, contract, database or string change.

**Tech Stack:** Kotlin and Jetpack Compose (`apps/android`), React DOM and CSS (`apps/desktop`), Vitest, Robolectric through `scripts/android-gate.sh`.

**Spec:** `docs/research/SLICE_2_UX_RESEARCH.md`, section "S08: An icon per role" (untracked, never commit it), plus the user's answers of 2026-11-25 recorded in `docs/DECISIONS.md` row D514 (Task 4 writes it; until then the answers are in this plan's "Decided" list).

## Decided (user, 2026-11-25)

| Role (wire name) | Icon, Windows name | Icon, Kotlin name | Source |
|---|---|---|---|
| `trainer` | `barbell` | `Barbell` | Phosphor duotone |
| `consultant` | `clipboard-text` | `ClipboardText` | Phosphor duotone |
| `receptionist` | `waiter` | `Waiter` | drawn for the app (a person in a jacket with a bow tie); Phosphor has no such shape |
| `manager` | `briefcase` | `Briefcase` | Phosphor duotone |
| `vice_manager` | `shield-check` | `ShieldCheck` | Phosphor duotone |
| `fitness_manager` | `medal` | `Medal` | Phosphor duotone |
| `area_manager` | `globe-hemisphere-east` | `GlobeHemisphereEast` | Phosphor duotone |
| `chain_admin` | `crown` | `Crown` | Phosphor duotone |

- `member` and any word the app does not know: no icon, the word alone.
- Where now: staff lists, role chips, the Settings role line and switcher, remembered card (phone) and tile (Windows), the team list. The booking staff field, the tour giver and the calendar filter wait for S32/S33.

## Coordinator rulings

1. The branch chooser's role line (added after the spec was written) gets the icons too: it is a list of the person's roles like the others. Cost if wrong: one call site in each app goes back to words.
2. Sentences that name roles inside a confirmation or review window (`rolesText` in `StaffWindow.tsx` lines 177, 231, 232 and in `StaffViews.kt` lines 403, 412, 413) stay words only: an icon inside a sentence breaks the line. Cost if wrong: none seen.
3. Sizes: 20 dp / 20 px before a word in a line; in a chip 20 to 24 as the chip's height allows; never below 16.
4. The icon is decoration: hidden from screen readers, the role word is read once.
5. The icon takes the colour of its word (muted line, muted icon; selected chip, the chip's content colour). Yellow is never an icon colour on white (D143, D144).
6. None of the eight shapes mirrors in right-to-left.

## Global Constraints

- The eight shapes' path strings are in `C:\Users\HighL\AppData\Local\Temp\omni-meta\role-icons-tools\role-icon-paths.md` (`tone:` and `outline:` per icon). Copy them byte for byte; do not redraw, round or reformat them.
- No new or changed string, API contract, migration or permission. No behaviour may depend on a role's name (D335): the role-to-icon function is display only.
- Each icon sits beside its role word, never alone.
- Both apps get the change in the same piece of work (D431); anything not paired is named in the handoff.
- Load the `frontend-design` skill before any layout or style change (Tasks 2 and 3).
- Run pnpm as `npx -y pnpm@12.4.1`. The phone app is checked only with `bash scripts/android-gate.sh`, one Gradle run at a time. Never stop a process by image name.
- Workers do not commit, stash or touch files outside their task's list. The coordinator commits with `git commit -F <message file>`.
- Hebrew is right-to-left by default, English left-to-right: "before the word" means the start side in reading order in both.

## Review Focus

1. A role the app does not know (a new server role, or `member` in a role list): the word shows with no icon, no gap where the icon would be, no crash. Tests: Task 1 (`roleIcon` returns null), Task 2 and Task 3 (the component draws the word alone).
2. A person with four or more roles on a narrow screen or with a large font: the line wraps between roles, and an icon never ends a line apart from its word. Tests: Task 2 (the icon and its word share one no-wrap element), Task 3 (icon and word are one row item).
3. Right-to-left and left-to-right: the icon comes before its word in reading order in both languages, and no role icon is mirrored. Tests: Task 1 (none of the eight in `MIRRORS_IN_RTL`; `autoMirror` false), Task 2 (DOM order icon then word).
4. Dark mode and Gold's theme: the icon has the colour of its word. Tests: Task 2 (no colour set on the icon; it inherits), Task 3 (tint equals the text colour passed in).
5. Screen readers: the icon is not announced and existing text checks of a role line still read the same words. Tests: Task 2 (`aria-hidden`, the line's text content unchanged), Task 3 (no content description; the merged node carries the words).

---

### Task 1: The eight shapes and the role-to-icon function in both apps

**Files:**
- Modify: `apps/android/app/src/main/kotlin/dev/omni/pilot/ui/AppIcons.kt` (eight `val`s after the last icon; file comment)
- Modify: `apps/desktop/src/renderer/ui/icons.ts` (`IconName`, `ICONS`; file comment)
- Create: `apps/android/app/src/main/kotlin/dev/omni/pilot/ui/RoleIcons.kt`
- Create: `apps/desktop/src/renderer/ui/roleIcon.ts`
- Modify: `apps/android/app/src/test/kotlin/dev/omni/pilot/RoleNamesTest.kt` (one allow-list line)
- Test: `apps/desktop/test/renderer/ui/titleIcon.test.tsx` (count), `apps/desktop/test/renderer/ui/roleIcon.test.ts` (new), `apps/android/app/src/test/kotlin/dev/omni/pilot/ui/RoleIconsTest.kt` (new)

**Interfaces:**
- Produces (Windows): `export function roleIcon(role: string): IconName | null` in `ui/roleIcon.ts`.
- Produces (Android): `fun roleIcon(role: String): ImageVector?` in `ui/RoleIcons.kt` (package `dev.omni.pilot.ui`), keyed by wire name.
- Produces: `AppIcons.Barbell`, `ClipboardText`, `Waiter`, `Briefcase`, `ShieldCheck`, `Medal`, `GlobeHemisphereEast`, `Crown`; `IconName` values `'barbell' | 'clipboard-text' | 'waiter' | 'briefcase' | 'shield-check' | 'medal' | 'globe-hemisphere-east' | 'crown'`, in that order after the current last entry in both files.

- [ ] **Step 1: Failing tests.** In `titleIcon.test.tsx` change the icon count on both sides from 39 to 47. New `roleIcon.test.ts`:

```ts
it.each([
  ['trainer', 'barbell'], ['consultant', 'clipboard-text'], ['receptionist', 'waiter'], ['manager', 'briefcase'],
  ['vice_manager', 'shield-check'], ['fitness_manager', 'medal'], ['area_manager', 'globe-hemisphere-east'], ['chain_admin', 'crown'],
])('%s has the icon %s', (role, icon) => expect(roleIcon(role)).toBe(icon));
it('every staff role has an icon', () => { for (const r of STAFF_ORDER) expect(roleIcon(r)).not.toBeNull(); }); // STAFF_ORDER from @omni/client-core
it('a member and an unknown word have none', () => { expect(roleIcon('member')).toBeNull(); expect(roleIcon('janitor')).toBeNull(); expect(roleIcon('')).toBeNull(); });
it('no role icon mirrors in right-to-left', () => { for (const r of STAFF_ORDER) expect(MIRRORS_IN_RTL.has(roleIcon(r)!)).toBe(false); });
```

`RoleIconsTest.kt`: the same eight pairs against `AppIcons.*` (compare by `ImageVector.name`: `"Barbell"` and so on), every `ActingRole` except `member` has an icon, `member`, `"janitor"` and `""` give null, and each role icon's `autoMirror` is false.

- [ ] **Step 2: See them fail.** `npx -y pnpm@12.4.1 --filter @omni/desktop exec vitest run test/renderer/ui/titleIcon.test.tsx test/renderer/ui/roleIcon.test.ts` fails (39 found, `roleIcon` missing).
- [ ] **Step 3: Add the shapes** to both files from the paths file, same order, same strings. In each file's header comment add one sentence: `Waiter`/`waiter` is drawn for this app in the same duotone style and is not a Phosphor shape.
- [ ] **Step 4: Add the two functions.** A lookup table from wire name to icon; anything else returns null. Add to `RoleNamesTest.kt`'s allow-list: `"dev/omni/pilot/ui/RoleIcons.kt" to "maps each role to its icon (display)"`.
- [ ] **Step 5: Checks.** The vitest command of Step 2 passes; `npx -y pnpm@12.4.1 typecheck` exits 0; `bash scripts/android-gate.sh` exits 0.

### Task 2: Windows screens

**Files:**
- Create: `apps/desktop/src/renderer/ui/RoleWord.tsx`, and its styles in the stylesheet where `Icon`'s shared styles live (find it; otherwise `apps/desktop/src/renderer/ui/` beside the component, imported as the other ui styles are)
- Modify: `apps/desktop/src/renderer/staff/StaffPage.tsx` (role line, about line 150), `staff/RoleChips.tsx` (chip label, about line 48), `account/AccountPage.tsx` (acting role line about line 178; switcher chips about line 210), `auth/Remembered.tsx` (about line 78), `branch/TeamList.tsx` (about line 28), `auth/BranchChooser.tsx` (about lines 70 and 111)
- Test: `apps/desktop/test/renderer/ui/roleWord.test.tsx` (new); the existing tests of the screens above

**Interfaces:**
- Consumes: `roleIcon(role: string): IconName | null` (Task 1), `Icon` (`ui/Icon.tsx`, props `name`, `size`).
- Produces: `export function RoleWord(props: { role: string; children: ReactNode; size?: number })`: one element with class `role-word` and `data-role-word={role}` holding the icon (when the role has one) and then the word; `export function RoleLine(props: { roles: readonly string[]; word: (role: string) => string; separator?: string })`: the roles as `RoleWord`s with the separator (default `' · '`) as plain text between them.

- [ ] **Step 1: Failing tests** in `roleWord.test.tsx`:
  - `a role word draws its icon before the word`: `RoleWord role="trainer"` renders an `svg[aria-hidden="true"]` as the first child and the word after it.
  - `an unknown role and a member draw the word alone`: no `svg`, the text is the word, no empty element before it.
  - `the icon and its word do not break apart`: the `role-word` element's class sets no wrapping (assert the class name; the rule itself is `white-space: nowrap; display: inline-flex; align-items: center; gap: 4px`).
  - `the icon carries no colour of its own`: the `svg` has no `color`, `fill` other than `currentColor`, or `style` colour.
  - `a role line reads as before`: `RoleLine roles={['trainer','consultant']}` has text content exactly `"<trainer word> · <consultant word>"`.
  - One test per screen (in that screen's existing test file, or `roleWord.test.tsx` when the screen has none): the staff row of a trainer and consultant shows two `[data-role-word]` elements each with an `svg`; a role chip shows its icon; the Settings role line and each switcher chip show the icon; the remembered tile shows it; the team list shows it for trainer and consultant; the branch chooser's role line shows it and keeps its ` • ` separator.
- [ ] **Step 2: See them fail** with `npx -y pnpm@12.4.1 --filter @omni/desktop exec vitest run test/renderer/ui/roleWord.test.tsx`.
- [ ] **Step 3: Build `RoleWord` and `RoleLine`,** then replace each joined role string in the six files with them. Keep every existing test id, `data-*` attribute, key and the words themselves (`tAbout(null, ...)` stays where it is used today). The staff row's "not signed in yet" suffix stays after the roles.
- [ ] **Step 4: Checks.** `npx -y pnpm@12.4.1 test:desktop` passes; `npx -y pnpm@12.4.1 typecheck` exits 0.

### Task 3: Android screens

**Files:**
- Modify: `apps/android/app/src/main/kotlin/dev/omni/pilot/ui/RoleIcons.kt` (add the composables)
- Modify: `staff/StaffViews.kt` (row role line about line 253; chips about line 375), `members/ChoiceChip.kt` (optional leading icon), `account/SettingsScreen.kt` (acting role line about line 146; `ChipRow` about line 155), `onboarding/RememberedCard.kt` (about line 126), `branch/TeamList.kt` (`roleWords`, used at line 114 and in `branch/StaffCardScreen.kt` line 192), `onboarding/BranchChooserScreen.kt` (about line 92)
- Test: `apps/android/app/src/test/kotlin/dev/omni/pilot/ui/RoleIconsTest.kt` (extend), and the existing tests of those screens (`staff/StaffScreenTest.kt`, `account/SettingsScreenTest.kt`, `onboarding/RememberedCardTest.kt`, `onboarding/BranchChooserScreenTest.kt`, `branch/TeamListTest.kt`)

**Interfaces:**
- Consumes: `roleIcon(role: String): ImageVector?` (Task 1).
- Produces: `@Composable fun RoleWord(role: String, word: String, color: Color, style: TextStyle, modifier: Modifier = Modifier, iconSize: Dp = 20.dp)`: a row of the icon (tag `role-icon-<role>`, `contentDescription = null`, tinted `color`) and the word; `@Composable fun RoleLine(roles: List<Pair<String, String>>, color: Color, style: TextStyle, modifier: Modifier = Modifier, separator: String = " · ")`: a flow row of `RoleWord`s (wire name to word) with the separator between them, merged for accessibility so the line is one node reading the words. `ChoiceChip` gains `icon: ImageVector? = null` drawn before the label in the label's colour.

- [ ] **Step 1: Failing tests** (Robolectric Compose, as the neighbouring tests):
  - `a role word draws its icon before the word`: `RoleWord("trainer", ...)`: node `role-icon-trainer` exists (unmerged tree) and the word shows.
  - `an unknown role and a member draw the word alone`: no `role-icon-*` node, the word shows.
  - `a role line keeps each icon with its word`: `RoleLine` of four roles in a 200 dp wide box: every `role-icon-<r>` node's top edge equals its word's row (same line), all four words displayed.
  - The icon's colour is not tested: a tint cannot be read from the semantics tree. `RoleWord` passes its one `color` parameter to both the icon's tint and the word, and no call site passes a second colour; the report names each call site's colour.
  - `the icon is not announced`: the `role-icon-*` nodes have no content description.
  - One test per screen: staff row, role chips (`staff-chip-<r>` contains the icon), Settings role line and switcher, remembered card, team list (trainer and consultant only, other roles still dropped), branch chooser.
  - Update, do not delete, existing assertions that looked for a whole joined role string: they now look for the words.
- [ ] **Step 2: See them fail** in one `bash scripts/android-gate.sh` run (compile errors on the new names count as the failing run; say so in the report).
- [ ] **Step 3: Build the composables and use them** in the listed screens. `roleWords` in `TeamList.kt` becomes a list of (wire name, word) pairs so `RoleLine` can draw it; its two callers follow. Sentences inside confirmation windows keep `rolesText` (ruling 2).
- [ ] **Step 4: Checks.** `bash scripts/android-gate.sh` exits 0.

### Task 4: Documents (coordinator)

**Files:** `docs/DECISIONS.md`, `docs/THIRD_PARTY_NOTICES.md`, `docs/FRONTEND_PLAN.md`, `docs/STATUS.md`, `docs/WORKLOG.md`, `FILE_MANIFEST.json`

- [ ] **Step 1:** With a byte-preserving Python script: DECISIONS rows D510 to D514 (the user's answers of 2026-11-25 for S04, S05, S06, S07 and S08, in the user's words; D510 to D513 marked as decided and not built yet), a revision note on D445 (one icon is drawn for the app), and an implementation note for the role icons with the rulings above. THIRD_PARTY_NOTICES: the Phosphor paragraph says 46 shapes are Phosphor's and one (`Waiter`) is drawn for the app. FRONTEND_PLAN: one paragraph on role icons. STATUS: one line. WORKLOG: the handoff entry, plus the owed notes (round 3 of the PR #196 review; round 2 of PR #188 and PR #190; the `auth/support.ts` correction).
- [ ] **Step 2:** `git add` by path, `node scripts/update-manifest.mjs`, `git add FILE_MANIFEST.json`, commit.
