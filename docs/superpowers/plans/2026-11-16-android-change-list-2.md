# Android change list, part 2 (issue #122, L11, L12, picture age limit) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Continue the Android change list after PR #121: fix the swipe pager (issue #122), settle L11 (tabs forgetting open pages), build L12 (a greeting with the person's name as the Home title) on Android and Windows, and give the Android picture cache the seven-day limit Windows got in D434.

**Architecture:** `/me` gains the member's own name per branch (`member_display_name`, from `customers.display_name` through the live member binding). Five shared strings carry the greeting. Each app picks the greeting from the hour in Asia/Jerusalem and the name from the acting role. The Android disk cache separates "stored" (file modified time) from "last read" (file access time), as the Windows cache does.

**Tech Stack:** PostgreSQL function in a Supabase migration, Zod contract + generated OpenAPI and Kotlin models, `packages/strings`, Kotlin/Compose (Robolectric tests), Electron React renderer (Vitest).

**Spec:** the list in `docs/superpowers/plans/2026-11-11-android-change-list.md` (L11, L12), issue #122, D434 (open choice), and the user's answers of 2026-11-16 (AskUserQuestion), recorded by Task 8 as D435 and D436:
- L11: "It forgets; fix it" (the user saw a tab come back on its first screen; it should keep the open page).
- L12 hours and words: "5 / 12 / 17 / 22 (Recommended)": בוקר טוב 05:00-11:59 (Good morning), צהריים טובים 12:00-16:59 (Good afternoon), ערב טוב 17:00-21:59 (Good evening), לילה טוב 22:00-04:59 (Good night); Israel time; example "בוקר טוב, דנה לוי".
- L12 on Windows: "Title of Home (Recommended)": the Home page gets the greeting and name as its title; trainers and consultants, who have no Home on Windows, see no greeting.
- Android cache: "Yes, 7 days (Recommended)": a picture kept on the phone is deleted 7 days after it was downloaded and fetched again when needed, as on Windows.
- From the list (user, 2026-11-16): the app receives no member name today, so L12 adds it to what the app receives, and Settings then shows it for members too.

## Global Constraints

- pnpm runs as `npx -y pnpm@12.4.1`. Gradle only through `apps/android/gradlew`. Never edit generated files (`apps/android/.../api/model/**`, `.../strings/Generated.kt`, the OpenAPI manifest): regenerate with `npx -y pnpm@12.4.1 openapi:generate`, `openapi:kotlin`, `strings:kotlin`.
- Hebrew is written with the Edit or Write tool, never through a shell heredoc. The only new Hebrew is the four greetings above, exactly as written.
- Hours are read in `Asia/Jerusalem`, never in the device's zone: morning 05:00-11:59, afternoon 12:00-16:59, evening 17:00-21:59, night 22:00-04:59.
- Yellow is a fill under `--on-accent`/`onAccent` text, never text on a light surface (D143/D144). Load the `frontend-design` skill before a styling change.
- Secrets only through `op run`; never read `.env` files; synthetic data only; no live messages.
- A migration is applied locally with `npx supabase migration up` (no `db reset` while a build is on the emulator for the user).
- Workers do not commit; the session owner reads the diff, runs the suites and commits.
- Pair Android with Windows (D431): Task 6 is the Windows half of L12; the pager, the tab bar and the phone cache have no Windows counterpart to change (no swipe, a sidebar, D434 already there).

## Review Focus

- A name so long that the Home title does not fit one line (Hebrew and English, large font): it must wrap or shrink, never push the content off screen or overlap.
- An account that is both staff and member at the branch: the name follows the acting role; a staff member without a display name falls back to their member name, then to the greeting alone.
- An older API that sends no `member_display_name`, and an older app reading the new field: both keep working (the field is optional).
- A member whose binding was revoked: `/me` must not return the name.
- The greeting at exactly 05:00, 12:00, 17:00 and 22:00 Israel time on a device set to another zone, and a Home left open across a boundary.
- The phone cache with files kept by the previous build (their modified time is the last read): they expire seven days after that read; a device clock set back; a file the sweep cannot delete.

---

### Task 1: the swipe pager shows an outside change skipped under a finger (issue #122) — done

Commit `fix(android): the swipe pager shows an outside change skipped under a finger (#122)`. `PeriodPager.kt` remembers the outside period it skipped while a finger was dragging and shows it when the scroll comes to rest, if the finger did not turn the page and it is still the period. Tests in `PeriodPagerTest.kt`: `an outside change during a drag that does not turn the page is shown when the finger lifts` (failed before), and two controls. No Windows counterpart (D422).

### Task 2: L11, tabs keep their open pages — tests done, emulator check in Task 9

Commit `test(android): each tab keeps its open page across visits to the others (L11)`: three new cases in `TabStackNavigationTest.kt`, all passing on the current code. No forgotten page was found in code or tests; when the item was written (2026-11-11) a page opened from Home was moved into the Appointments tab, which D414 ended the same week. Task 9 tries the tabs on the emulator and asks the user where they see it if nothing shows.

### Task 3: `/me` returns the member's own name

**Files:**
- Create: `supabase/migrations/20261116000300_me_member_name.sql`
- Modify: `packages/api-contract/src/responses.ts` (`MeBranch`), the generated OpenAPI output and Kotlin models (by the generators)
- Test: `apps/api/test/me.test.ts`, and the db test of `app.me_branches()` if one exists

**Interfaces:**
- Produces: `MeBranch.member_display_name: z.string().optional()` (Kotlin: `MeBranch.member_display_name: String?`), present exactly when `member_id` is: the `display_name` of the customer behind the caller's live member binding at that branch.

- [ ] **Step 1: failing API test.** In `apps/api/test/me.test.ts`: a member's `/me` carries `member_display_name` equal to the customer's `display_name` in the branch entry; an account with only a staff grant has no such field; an account whose binding is revoked has no such field. Run `npx vitest run --project api apps/api/test/me.test.ts`; expected: the first assertion fails (field absent).
- [ ] **Step 2: migration.** `CREATE OR REPLACE FUNCTION app.me_branches()` copied from its newest definition (`supabase/migrations/20261101000100_roles_permissions.sql:292-393`; confirm no later migration redefines it), adding to the built object `'member_display_name'`: the `app.customers.display_name` joined through `app.member_records` (`organization_id`, `customer_id`) for `ms.member_id`. Keep `SECURITY DEFINER`, `SET search_path = ''`, schema-qualified names, and the `REVOKE`/`GRANT` lines. Apply with `npx supabase migration up`.
- [ ] **Step 3: contract.** Add the field to `MeBranch` after `member_active`, with a one-line comment. Run `npx -y pnpm@12.4.1 openapi:generate` and `npx -y pnpm@12.4.1 openapi:kotlin`.
- [ ] **Step 4: verify.** `npx vitest run --project api apps/api/test/me.test.ts` passes; `npx vitest run --project db` passes; `npx -y pnpm@12.4.1 typecheck` exit 0.

### Task 4: greeting strings

**Files:** `packages/strings/src/catalog.en.ts`, `packages/strings/src/catalog.he.ts`, generated `Generated.kt`.

**Interfaces:**
- Produces: `greeting.morning` (Good morning / בוקר טוב), `greeting.afternoon` (Good afternoon / צהריים טובים), `greeting.evening` (Good evening / ערב טוב), `greeting.night` (Good night / לילה טוב), `greeting.named` (`{greeting}, {name}` in both languages). Kotlin: `K.GREETING_MORNING`, `K.GREETING_AFTERNOON`, `K.GREETING_EVENING`, `K.GREETING_NIGHT`, `K.GREETING_NAMED`.

- [ ] **Step 1:** add the five keys to both catalogs (follow how an existing key with a placeholder, such as `colour.defaultNamed`, is written in each catalog).
- [ ] **Step 2:** `npx -y pnpm@12.4.1 strings:kotlin`; `npx vitest run --project domain` (the strings tests) passes except the known `packages/member-import/test/paths.test.ts` worktree failure.

### Task 5: Android, the greeting on Home and the member's name in Settings

**Files:**
- Create: `apps/android/app/src/main/kotlin/dev/omni/pilot/home/Greeting.kt`, `apps/android/app/src/test/kotlin/dev/omni/pilot/home/GreetingTest.kt`
- Modify: `home/HomeScreen.kt`, `shell/Tabs.kt` (the Home and Settings tab roots), `account/SettingsScreen.kt`
- Test: `home/HomeScreenTest.kt`, `account/SettingsScreenTest.kt`

**Interfaces:**
- Consumes: `MeBranch.member_display_name` (Task 3), the `K.GREETING_*` keys (Task 4).
- Produces: `fun greetingKey(now: Instant): String` (one of the four `K.GREETING_*` keys by the Jerusalem hour); `fun nextGreetingChange(now: Instant): Instant` (the next 05:00, 12:00, 17:00 or 22:00 in Jerusalem, strictly after `now`); `fun displayNameFor(me: Me, branchId: String, role: ActingRole): String?` (a staff role: `staff_display_name`, else `member_display_name`; the member role: `member_display_name`, else `staff_display_name`; blank counts as absent).

- [ ] **Step 1: failing tests.** `GreetingTest`: 04:59 night, 05:00 morning, 11:59 morning, 12:00 afternoon, 16:59 afternoon, 17:00 evening, 21:59 evening, 22:00 night, each as a Jerusalem wall time turned into an `Instant`; `nextGreetingChange` from 11:59 is 12:00 the same day and from 23:30 is 05:00 the next day; `displayNameFor` for the four cases above. `HomeScreenTest`: the title is `Good morning, Dana Levi` at 09:00 for a member with that `member_display_name` and for a trainer with that staff name; the greeting alone when no name is known; the tab label still reads Home. `SettingsScreenTest`: a member sees their name on the `account-name` line and no role line.
- [ ] **Step 2: run them and see them fail** (`testDebugUnitTest --tests` for the three classes).
- [ ] **Step 3: implement.** `HomeScreen` takes `name: String?` and `now: () -> Instant` and titles the screen `str(K.GREETING_NAMED, …)` or the greeting alone; a `LaunchedEffect` waits until `nextGreetingChange` and redraws the title. `Tabs.kt` passes `displayNameFor(me, services.pilotBranchId, role)` and the services clock. `SettingsScreen` uses `displayNameFor` for its name line with the acting role it already receives or is given; the role line stays for holders of a staff role only (D425). A long title must wrap or shrink inside the existing `Screen` title; fix `Screen` only if a test shows it cut off.
- [ ] **Step 4: run** the three classes plus `TabStackNavigationTest` and see them pass.

### Task 6: Windows, the greeting as the Home title

**Files:**
- Create: `apps/desktop/src/renderer/desk/greeting.ts`, `apps/desktop/test/renderer/desk/greeting.test.ts`
- Modify: `apps/desktop/src/renderer/desk/DeskPage.tsx`, its stylesheet, `apps/desktop/src/renderer/app/App.tsx`
- Test: a render test of `DeskPage` (new file `apps/desktop/test/renderer/desk/deskTitle.test.tsx` unless a DeskPage test file exists)

**Interfaces:**
- Consumes: the `greeting.*` strings (Task 4).
- Produces: `greetingKey(now: Date): 'greeting.morning' | 'greeting.afternoon' | 'greeting.evening' | 'greeting.night'` and `msToNextGreeting(now: Date): number` (Jerusalem hours via `Intl.DateTimeFormat` with `timeZone: 'Asia/Jerusalem'`); `DeskPage` prop `displayName: string | null`.

- [ ] **Step 1: failing tests.** The same eight boundary times as Task 5 for `greetingKey`; `msToNextGreeting` from 11:59:00 is 60 000; `DeskPage` renders an `h1[data-testid="desk-title"]` reading `Good morning, Dana Levi` at 09:00 Israel time with `displayName="Dana Levi"`, the greeting alone with `displayName={null}`, and changes to `Good afternoon, Dana Levi` when the clock passes 12:00 (fake timers).
- [ ] **Step 2: see them fail**, then implement: the title is the page's first element, styled like the other pages' `h1`; `App.tsx` passes the staff display name of the acting branch, the same expression it passes to `AccountPage`.
- [ ] **Step 3: run** `npx -y pnpm@12.4.1 --filter @omni/desktop test`, `npx -y pnpm@12.4.1 typecheck`, `npx -y pnpm@12.4.1 --filter @omni/desktop test:e2e`.

### Task 7: Android, a kept picture expires after seven days

**Files:** `apps/android/app/src/main/kotlin/dev/omni/pilot/media/DiskImageCache.kt`; test `apps/android/app/src/test/kotlin/dev/omni/pilot/media/DiskImageCacheTest.kt`.

**Interfaces:**
- Produces: `const val IMAGE_CACHE_MAX_AGE_MS = 604_800_000L` (top level in `DiskImageCache.kt`). No constructor change.

Rules (the Windows cache's, D434): a file's modified time is when the picture was stored and its access time (`java.nio.file` `BasicFileAttributeView.setTimes`, minSdk 26) is when it was last read. `put` sets both to `clock()`. `get` returns null and deletes the file when `clock() - modified >= IMAGE_CACHE_MAX_AGE_MS`; otherwise it returns the bytes and moves only the access time. The folder is swept for expired files at the first `get` after the cache is built, then at most once an hour of `get`s (`3_600_000` ms; also when the clock went backwards), and at every `put`. The size limit then deletes the least recently read (access time, ties by name). A file that cannot be read or deleted is skipped; nothing throws and nothing is logged. A file stamped in the future is not expired.

- [ ] **Step 1: failing tests** (settable clock, temp folder, as the existing tests build the cache): expired at exactly seven days and not one millisecond before; reading does not extend the seven days; a new download restarts them; the first read after start deletes other expired files; no second sweep within the hour and one after it; a `put` sweeps; the size limit evicts the least recently read, not the oldest stored; a file from the previous build (modified time only) expires seven days after that time; a future-stamped file is served; a folder entry that cannot be deleted does not fail the read or the store.
- [ ] **Step 2: see them fail**, implement, see them pass with the whole `dev.omni.pilot.media.*` package.

### Task 8: documents

`docs/DECISIONS.md`: D435 (the greeting: hours, words, Israel time, name by acting role, `/me` field, Settings shows a member's name, Windows Home title, rulings) and D436 (the Android seven-day limit, closing D434's open choice; D430's "Everything is erased at sign-out" gains the age limit by reference). `docs/superpowers/plans/2026-11-11-android-change-list.md`: L11 and L12 statuses. `docs/FRONTEND_PLAN.md` (Android Home and Settings lines, Windows Home), `docs/API.md` or the `/me` description where the fields are listed, `docs/STATUS.md`, `docs/WORKLOG.md` (handoff format, "Paired with the Windows app"), `FILE_MANIFEST.json`. Byte-preserving scripts; existing line endings kept.

### Task 9: gates, emulator, hand to the user

- [ ] Full gates: `bash scripts/gate.sh` after `npx supabase db reset`, then `bash scripts/android-gate.sh` with nothing else running.
- [ ] Start the emulator `omni_pixel` and `bash scripts/android-device.sh` from this checkout, `seed:local`, install the build.
- [ ] L11 on the emulator: as the manager and as a member, open a page in each tab that has one, visit the other tabs and return; note anything that comes back on its first screen or loses what was typed. Fix what shows (test first), or ask the user where they see it.
- [ ] Ask the user to check: the pager (drag a little, tap Today with another finger or let a slow answer arrive, release), the tabs, the Home greeting as a member and as staff in Hebrew and English, the member's name in Settings, the Windows Home title.
