# Activity, the three-tab bar, the side menu and New appointment (S17, S22, S26, S34, S35) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Notifications and requests become one list, Activity (פעילות), with a red count, in both apps (part A, one PR). Then the phone's bottom bar becomes Home, Appointments, Activity, with Branch and Settings in a side menu, and Home's "New tour" becomes "New appointment" (part B, a second PR).

**Architecture:** One new API feed, `GET /branches/{branch_id}/me/activity`, merges the reader's notices and the credit requests the acting role may see into one newest-first list. Notices about a visible request fold into that request's row, and a count endpoint gives the badge. Both apps render the feed; no push, worker or migration change, because the managers' request notices still exist and still buzz. Part B is phone UI only (Compose `ModalNavigationDrawer`), plus the Windows desk button.

**Tech Stack:** TypeScript, Hono, Drizzle SQL, Zod, OpenAPI 3.1, Vitest (API, local Supabase); Kotlin, Jetpack Compose, Robolectric (`apps/android`); React DOM, Electron main, Vitest (`apps/desktop`).

**Spec:** the S17, S22, S26, S34 and S35 sections of `docs/research/SLICE_2_UX_RESEARCH.md` (untracked, main checkout, lines 756-1006), the slice table in `docs/superpowers/plans/2026-11-22-changes-slice-2.md`, and the user's answers below (D528-D530).

**User's answers (2026-11-27, AskUserQuestion):**
- Phone structure: "Bar of 3 + side menu (Recommended)". Menu side: "Follow the language (Recommended)".
- Requests: "requests and notifications merge into one tab."
- Layout: "One mixed list by time" (not requests pinned on top, not a two-way switch).
- Bell: first "Home's title bar only (Recommended)", then, after the merge, "No bell, count on the tab (Recommended)".
- Red count: first "Bell + Home tab (Recommended)", replaced by the count on the tab.
- Windows: "Merge as the phone -> call this new tab -> activity".
- Filter: "Chips: All · Unread · Requests (Recommended)". Hebrew name: "פעילות (Recommended)".
- Managers and new requests: "so now that they are merged, a request doesn't need to get a notification on the side of the user that needs to accept/decline a request ( a manager )", then "Drop the row, keep the buzz (Recommended)".
- S22: "Everyone who can book (Recommended)".

## Global Constraints

Part A (Activity):
- One item per row, newest first, `type` `notice` or `request`. A notice's `at` is the inbox list's shown time (`SHOWN` in `apps/api/src/routes/inbox.ts`). A request's `at` is `created_at` while open and `decided_at` once approved or rejected. Order is `at` desc, then `id` desc, and the cursor is `(at, id)`.
- Notices: the rows `/me/notifications` lists, with `visibility_state = 'visible'` and `not_before <= now`, for the same reader.
- Requests: staff actors only (a member gets none), from the actor's organization and branch. States are `open`, `approved` and `rejected` (never `withdrawn`), under the row policy `listCreditRequests` relies on.
- Fold: a notice with `target.kind = 'credit_request'` whose request is in the request set is not its own row. When unread, its id goes into that request's `notice_ids`. A notice whose request is not in the set (hidden from the acting role, withdrawn, another branch) stays a notice row.
- `attention`: for a notice, `read_at` is null. For a request, it is open and the acting role may decide it (not `requested_by` the actor; `free_workout` needs `requests.decide_free_workout`, `no_charge_cancel` needs `requests.decide_no_charge`, the `DECIDE` map in `apps/api/src/credit-requests/decide.ts:49-52`), or `notice_ids` is non-empty.
- Filters: `all` (default) is every row; `unread` is the rows with `attention`; `requests` is the request rows only (empty for a member).
- Count: the number of `attention` rows, capped at 100. Apps show 1-99, then `99+`, and nothing at 0.
- The managers' notices (`credit_request_free_workout`, `credit_request_no_charge`) are still created, so the phone push and the Windows pop-up stay. Workers, push and migrations do not change.
- Opening a request row marks each id in its `notice_ids` read through the existing `POST …/me/notifications/{id}/read`, then refreshes the count. Deciding refreshes the list and the count at once.
- Home gets no bell. Activity's own badge is the only red count.
- The badge is red: on the phone, `Badge(containerColor = danger, contentColor = onError)` from `ui/theme/Tokens.kt`, on the tab icon. On Windows, `.badge` is `background: var(--danger); color: var(--bg)` (as `.btn-danger`, `ui/ui.css:200-203`). Its spoken label is `shell.unread`.
- Rows: a notice looks like today's inbox row. An open request is the S14 `RequestCard`, with round ✓/✗ when the acting role may decide it. A decided request is the S14 compact `RequestRow`, which opens it. A request with `notice_ids` carries the unread marker.
- Day headings: the Asia/Jerusalem day of `at`, reading "Today" or "Yesterday", otherwise the app's existing weekday-and-date format.
- Chips above the list: All (selected at first), Unread, Requests. Requests shows only for a role with a request permission (phone `RequestPowers.sees`; the Windows request flag `sectionsFor` reads). The chip goes back to All when the acting role changes. A selected chip is the accent fill with on-accent text, never yellow text on white (D143/D144).
- D380: every Activity model and count is per acting role, read again when the role changes.
- New strings, en / he drafts:
  - `tabs.activity` and `activity.title`: "Activity" / "פעילות".
  - `activity.filterAll`: "All" / "הכול".
  - `activity.filterUnread`: "Unread" / "שלא נקראו".
  - The Requests chip reuses `requests.title`.
  - `activity.empty`: "Nothing here yet." / "עדיין אין כאן כלום."
  - `activity.emptyUnread`: "Nothing unread." / "אין פריטים שלא נקראו."
  - `activity.emptyRequests`: "No requests yet." / "עדיין אין בקשות."
  - `activity.dayToday`: "Today" / "היום"; `activity.dayYesterday`: "Yesterday" / "אתמול".
  - Follow `.claude/rules/strings.md`. Remove a key only when no code in either app uses it any more, in both catalogs.
- Load the `frontend-design` skill before styling. Keep each file's line endings. Never edit `api/model/**` or `Generated.kt` by hand (`openapi:kotlin`, `strings:kotlin`).

Part B (bar and menu):
- Phone bar: Home, Appointments (middle), Activity, for every role.
- Side menu: a Material 3 `ModalNavigationDrawer` from the start edge (right in Hebrew, left in English: Compose's layout direction does this). It holds the round photo (member photo or staff card photo), the name and the acting-role line (D425), then Branch and Settings. A round 48 dp glass button with the Phosphor duotone `List` icon in the text colour opens it. The button sits at the start corner of every main screen's title bar (`GlassTopBar`'s `navigationIcon` through `ScreenFrame`) and at the start of `CalendarTopBar`. It has no visible label or tooltip. Its spoken labels are `shell.menu.open` "Open menu" / "פתיחת תפריט" and `shell.menu.close` "Close menu" / "סגירת תפריט". Back closes an open menu before anything else. Choosing the destination already shown pops it to its root (D283).
- `List` goes into `ui/AppIcons.kt` and `apps/desktop/src/renderer/ui/icons.ts` together (the icon-set test requires the same sets).
- S22: Home's "New tour" card becomes "New appointment" (`calendar.newAppointment`, a plus per D415/D445). Staff see it under the calendar plus's check (`canBook`, never a role name) and open the booking form, whose type list ends with Tour for tour roles (D450). A member sees "Book with {trainer}" (`appointments.bookWith`) only while the Appointments screen shows its Book button, and opens `BOOK_SELF`. The tag `home-new-tour` becomes `home-new-appointment`. Windows: the desk page's two buttons become one primary `calendar.newAppointment` button opening `NewAppointmentDialog` with `start='book'`.

## Review Focus

1. A manager opens a request (marking its notice read) but doesn't decide: it still counts and keeps its ✓/✗; once decided, the count drops at once, not at the next 60 s poll. Pinned in Task 1 (API) and Tasks 2-3 (decide refreshes the count).
2. Paging through mixed rows: 35 notices and 5 requests interleaved in time come back over two pages, each item exactly once and in order; a client also drops an id it already holds. Pinned in Task 1 and in each app's model test.
3. One person, two roles (manager and trainer): as trainer, Activity shows only their own requests and nothing decidable, and the count changes when the role switches. Pinned in Task 1 and Task 2's role-change case.
4. A notice about a request the acting role can't see (withdrawn, or no permission) shows as a plain notice and opens; it is not lost in the fold. Pinned in Task 1.
5. A Windows pop-up for a request notice, clicked when that request is not in the loaded page, opens Activity with that request's window. Pinned in Task 3.

---

## Part A: Activity (one PR)

### Task 1: Contract, strings and the Activity API

**Files:**
- Create: `packages/api-contract/src/activity.ts` (exported from `packages/api-contract/src/index.ts`), `apps/api/src/routes/activity.ts`, `apps/api/test/activity.test.ts`
- Modify: `packages/api-contract/src/openapi/manifest.ts` (two entries after `markNotificationRead`), `apps/api/src/app.ts:152` (mount after `inboxRoutes`), `apps/api/src/credit-requests/list.ts` (export the select and `toRequest` for reuse), `apps/api/src/routes/inbox.ts` (export what the feed reuses: `COLUMNS`, `SHOWN`, `project`, `loadReader`, `subjectForms`), `packages/strings/src/catalog.en.ts`, `packages/strings/src/catalog.he.ts`
- Regenerate: `npx -y pnpm@12.4.1 openapi:generate`, `npx -y pnpm@12.4.1 openapi:kotlin`, `npx -y pnpm@12.4.1 strings:kotlin`

**Interfaces:**
- Produces (contract):
  - `ActivityQuery = z.strictObject({ filter: z.enum(['all','unread','requests']).optional(), cursor: z.string().optional(), limit: <InboxQuery's limit> })`.
  - `ActivityItem = z.object({ type: z.enum(['notice','request']), id: z.string(), at: z.string(), attention: z.boolean(), notice: Notification.nullable(), request: CreditRequest.nullable(), notice_ids: z.array(z.string()) })`. It is flat, not a union, so the Kotlin generator handles it; `id` is the notice's or the request's id.
  - `ActivityCount = z.object({ count: z.number().int() })`.
- Produces (API):
  - `GET /api/v1/branches/{branch_id}/me/activity` (operationId `activity`, `branchRead`, list response with `next_cursor`, `has_more`, `as_of`).
  - `GET /api/v1/branches/{branch_id}/me/activity/count` (operationId `activityCount`, one `ActivityCount`).

- [ ] **Step 1: Failing API tests** in `activity.test.ts`, on the existing seeding helpers of `credit-request-notices.test.ts` and `inbox.test.ts`:
  - A manager's free-workout request from a trainer is one `request` row with `attention: true`, and its manager notice is not a separate row.
  - The manager reads that notice: the row stays `attention: true` and the count is unchanged. After approval, the row sits at `decided_at`, `attention: false`, and the count drops by one.
  - The trainer (requester) sees the approved request as one row with the approval notice's id in `notice_ids` and `attention: true`. After that id is marked read, `attention: false`.
  - 35 notices and 5 requests with interleaved times: `limit=30`, then the cursor, returns all 40 once, in `(at desc, id desc)` order.
  - `filter=unread` returns only `attention` rows. `filter=requests` returns only request rows, and an empty list for a member.
  - The same person acting as trainer: no decidable rows and a count without the branch's open requests (D380).
  - A notice whose request was withdrawn, and one whose request the acting role cannot see, are `notice` rows.
  - Another branch's and another organization's rows never appear.
  - The count is capped at 100 (seed 101 unread).
  - A member's feed is their notices only.
- [ ] **Step 2: Run and see them fail.** With the local stack up: `npx vitest run apps/api/test/activity.test.ts`. Expected: FAIL (404 on the route).
- [ ] **Step 3: Implement** the contract, the two manifest entries, the route (one SQL statement under `withActor` for the page: notice set, request set, fold, keyset; one for the count) and the strings. Regenerate OpenAPI, the Kotlin models and `Generated.kt`.
- [ ] **Step 4: Run** `npx vitest run apps/api/test/activity.test.ts apps/api/test/inbox.test.ts apps/api/test/credit-request-notices.test.ts packages/strings packages/api-contract`, then `npx -y pnpm@12.4.1 openapi:check` and `npx -y pnpm@12.4.1 typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(api): an Activity feed of notices and requests, with a count (S17, S34, D529)`.

### Task 2: Phone app: the Activity tab (Kotlin)

**Files:**
- Create, under `apps/android/app/src/main/kotlin/dev/omni/pilot/`: `activity/ActivityModel.kt` (paged feed per filter), `activity/ActivityScreen.kt`, `activity/ActivityCount.kt` (shell-level count)
- Modify:
  - `api/Endpoints.kt`: `activity(branchId, role, query)` and `activityCount(branchId, role)`, beside `notifications` (:286).
  - `shell/Tabs.kt`: `Tab.Inbox` becomes `Tab.Activity("activity", K.TABS_ACTIVITY)` with the Bell icon, in Inbox's place. Its root is `ActivityScreen`. `inbox/{id}` and `request/{id}` belong to its stack. Push taps (:511-538) open in Activity. The tab icon gets a `BadgedBox`.
  - `home/HomeScreen.kt` and `home/HomeViewModel.kt`: the requests section and Home's requests model go.
  - `requests/RequestViews.kt`: `RequestCard` and `RequestRow` are reused; `RequestsSection` goes when unused.
  - `inbox/InboxScreen.kt`: its row composable is reused; the screen goes when unused.
- Test: new `activity/ActivityModelTest.kt`, `activity/ActivityScreenTest.kt`, `activity/ActivityCountTest.kt`; update `shell/TabStackNavigationTest.kt`, `shell/AppRootTest.kt`, `requests/RequestViewsTest.kt`, `home/HomeScreenTest.kt`

**Interfaces:**
- Consumes: Task 1's generated `ActivityItem`, `ActivityCount`, `ActivityQuery` models.
- Produces:
  - `class ActivityModel` with `state: StateFlow<ActivityState>`; `ActivityState(items, filter, hasMore, loaded, error)`; `setFilter(filter)`, `refresh()`, `loadMore()`, `open(item)` (marks `notice_ids` or the notice read) and `decide(...)` (as `RequestsModel.decide`).
  - `class ActivityCount` with `count: StateFlow<Int>` and `refresh()`.
  - Tags: `tab-activity`, `activity-chip-all`, `activity-chip-unread`, `activity-chip-requests`, `activity-badge`, `activity-day-<yyyy-mm-dd>`.

- [ ] **Step 1: Failing tests.**
  - Model: paging drops an id it already holds, and a filter change reads from a null cursor. `open` of a request posts each `notice_ids` read and then refreshes the count. `decide` refreshes the list and the count.
  - Screen (Robolectric): the chips (no Requests chip for a member or a role without request powers). Day headings Today, Yesterday and a date in `Asia/Jerusalem` (a fixed clock). A decidable open request shows ✓/✗; a decided one is the compact row; the unread marker shows on a notice and on a request with `notice_ids`.
  - Badge: `99+` at 100, hidden at 0, colours `danger`/`onError`, spoken `shell.unread`.
  - Shell: the bar order is Home, Appointments, Branch, Activity, Settings. A push about a request opens it in Activity. A role switch resets the chip to All and reads the count again. Home has no requests section.
- [ ] **Step 2: Run and see them fail**, one class at a time: `ANDROID_HOME="$(cygpath -u "$LOCALAPPDATA/Android/Sdk")" apps/android/gradlew -p apps/android --no-daemon -q testDebugUnitTest --tests "<class>"`.
- [ ] **Step 3: Implement.** The count refreshes when the shell starts, on lifecycle `ON_START`, every 60 s while started, after `open`/`decide`, on a foreground push if the app has that event (if it has none, say so in the report), and per acting role (its retained key carries the role, as Inbox's does at `Tabs.kt:612-614`).
- [ ] **Step 4: Run** the new and touched classes, then `bash scripts/android-gate.sh`. Expected: all pass. Each changed old case is named in the report.
- [ ] **Step 5: Commit** `feat(android): Activity replaces the Notifications tab and Home's requests, with a red count (S17, S34, D529)`.

### Task 3: Windows: the Activity section (React and main)

**Files:**
- Create: `apps/desktop/src/renderer/activity/ActivityPage.tsx`, `apps/desktop/src/renderer/activity/api.ts`
- Modify:
  - `src/renderer/app/routes.ts`: `inbox` and `requests` become one `activity` section, in the requests section's place (right after `desk`), for every staff role. Label `tabs.activity`, bell icon (D437).
  - `src/renderer/app/Sidebar.tsx`: one badge on Activity.
  - `src/renderer/app/App.tsx`: the count comes from main. A notification click opens `activity` with that notice; the page no longer overwrites the count (today `InboxPage.tsx:74-76` does).
  - `src/renderer/app/shell.css:116-127`: the red `.badge`.
  - `src/main/notify.ts:222-225`: the count reads `activityCount`. The pop-up poll at :189 does not change.
  - The preload/IPC names for the count.
  - `InboxItem.tsx`, `RequestCard.tsx`, `RequestRow.tsx`, `RequestWindow.tsx` and `DecideDialog` are reused. `InboxPage.tsx` and `RequestsPage.tsx` go when unused.
- Test: new `test/renderer/activity.test.tsx`; update `test/main/notify.test.ts`, `test/main/ipc.test.ts`, `test/renderer/app.test.tsx`, `test/renderer/inbox.test.tsx` and the requests page tests.

**Interfaces:**
- Consumes: Task 1's `activity` and `activityCount` operations (the client's generated or hand-written call, as `inbox/api.ts` does today).
- Produces: `ActivityPage({ openId, onCountChange })`, where `onCountChange()` asks App to read the count again; `data-testid`s `activity-chip-all|unread|requests`, `activity-badge`.

- [ ] **Step 1: Failing tests.**
  - The sidebar has one Activity item (no Requests, no Notifications) with a red badge: `99+` at 100, none at 0.
  - The chips, as on the phone (no Requests chip for a role without request flags).
  - The day headings. Load more drops duplicate ids.
  - A decidable open request decides through `DecideDialog`, and the count is read again right after.
  - A pop-up click for a request notice not on the loaded page opens `RequestWindow` for that request. A click for another notice shows it as the inbox did.
  - Main's count reads `/me/activity/count`.
- [ ] **Step 2: Run and see them fail.** `cd apps/desktop && npx vitest run test/renderer/activity.test.tsx` (and each touched file).
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npx -y pnpm@12.4.1 test:desktop` and `npx -y pnpm@12.4.1 typecheck` from the repo root. Expected: all pass. Each changed old case is named in the report.
- [ ] **Step 5: Commit** `feat(desktop): one Activity section for notices and requests, with a red count (S17, S34, D529)`.

### Task 4: Docs, gate and pull request (main session)

- [ ] `docs/DECISIONS.md`: rows D528 (phone navigation, S26/S35), D529 (Activity, S17/S34) and D530 (New appointment, S22), with the user's answers verbatim. Implementation notes "Activity (S17, S34)" and "Phone navigation (S26, S35)" hold Claude's rulings. D529 revises D414's push-tap ruling and plan 34 ruling 4 (requests on Home); D528 revises D426's "Settings is the last tab"; D530 revises D238's desk label and D404's and D450's "New tour" entries.
- [ ] `FRONTEND_PLAN.md`, `STATUS.md`, slice rows S17, S22, S26, S34, S35, this plan's "Changed during execution", WORKLOG.
- [ ] `npx supabase db reset`, then `GATE_ANDROID=1 ANDROID_HOME="$(cygpath -u "$LOCALAPPDATA/Android/Sdk")" bash scripts/gate.sh`; quote the result.
- [ ] Commit, `node scripts/update-manifest.mjs`, push, PR, pre-merge-review.

## Part B: the bar of three, the side menu and New appointment (second PR, after part A merges)

### Task 5: Phone shell: three tabs and the side menu

**Files:**
- Create: `apps/android/app/src/main/kotlin/dev/omni/pilot/shell/SideMenu.kt` (the drawer sheet, its header and its items), `shell/MenuButton.kt`
- Modify:
  - `shell/Tabs.kt`: the bar loops over `barTabs = listOf(Home, Appointments, Activity)`. Branch and Settings keep their stacks and open from the menu through `openTab`. The drawer state lives in the shell, and Back closes it first.
  - `ui/Screen.kt`: `ScreenFrame` passes a menu button into `GlassTopBar`'s `navigationIcon` on tab roots.
  - `calendar/CalendarTopBar.kt`: a leading menu slot, used by both calendars.
  - `ui/AppIcons.kt`, `apps/desktop/src/renderer/ui/icons.ts`: the `List` icon.
  - The two catalogs: `shell.menu.open` and `shell.menu.close`.
- Test: new `shell/SideMenuTest.kt`; update `shell/TabStackNavigationTest.kt`, `shell/AppRootTest.kt`, `calendar/CalendarTopBarTest.kt` if present, and the icon-set tests in both apps.

**Interfaces:**
- Produces: tags `shell-menu-button`, `shell-menu`, `shell-menu-branch`, `shell-menu-settings`; `@Composable fun MenuButton(onClick: () -> Unit)`.

- [ ] **Step 1: Failing tests.**
  - The bar has exactly three items in the order Home, Appointments, Activity, and Appointments is in the middle in both directions.
  - The menu button opens the menu. In Hebrew the menu enters from the right (the drawer's bounds are at the end of the window in LTR terms).
  - Branch and Settings open their stacks. Choosing the destination already shown pops it to its root.
  - Back closes the menu and leaves the page as it was.
  - The header shows the photo, the name and the role line.
  - The button's spoken label is `shell.menu.open`, and it has no visible text.
  - Activity's badge is still on the bar.
- [ ] **Step 2: Run and see them fail** (one class at a time, the Task 2 command).
- [ ] **Step 3: Implement**, with the context7 docs for `ModalNavigationDrawer` at Compose BOM 2026.09.00 checked first.
- [ ] **Step 4: Run** the touched classes, then `bash scripts/android-gate.sh`, and `npx -y pnpm@12.4.1 test:desktop` for the icon set. Expected: all pass.
- [ ] **Step 5: Commit** `feat(android): a bar of Home, Appointments and Activity, and a side menu for Branch and Settings (S26, S35, D528)`.

### Task 6: New appointment on Home and the desk (both apps)

**Files:**
- Modify: `apps/android/app/src/main/kotlin/dev/omni/pilot/home/HomeScreen.kt:118-119`, `home/HomeViewModel.kt` (the staff `canBook` check as `StaffCalendarViewModel.kt:96` computes it; the member's Book-button condition as `MemberAppointmentsScreen.kt:141-161` computes it, shared rather than copied), `shell/Tabs.kt` (Home's card opens `BOOK` or `BOOK_SELF` on top of Home), `apps/desktop/src/renderer/desk/DeskPage.tsx:67-81`
- Test: `home/HomeScreenTest.kt`, `shell/TabStackNavigationTest.kt`, `apps/desktop/test/renderer/desk.test.tsx`, `test/renderer/appointments/newAppointment.test.tsx`, `test/renderer/tours/tours.test.tsx`

- [ ] **Step 1: Failing tests.**
  - A receptionist's Home card reads "New appointment", and its form's type list ends with Tour.
  - A trainer gets the card; a role that cannot book gets none.
  - A member with an assigned trainer and sessions left gets "Book with {trainer}", which opens self-booking. An inactive member, or one without a trainer, gets no card.
  - Back from the form returns to Home. After a save the app is in Appointments with the new appointment open (D414).
  - Windows: the desk has one "New appointment" button and no "New tour" button; the dialog opens on the booking form with Tour in the type list.
- [ ] **Step 2: Run and see them fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the touched classes, `bash scripts/android-gate.sh`, `npx -y pnpm@12.4.1 test:desktop`. Expected: all pass.
- [ ] **Step 5: Commit** `feat: Home's New tour becomes New appointment for everyone who can book; one desk button on Windows (S22, D530)`.

### Task 7: Docs, gate and pull request (main session)

- [ ] D528 and D530 rows marked built, `FRONTEND_PLAN.md`, `STATUS.md`, slice rows, "Changed during execution", WORKLOG; gate as in Task 4; commit, manifest, push, PR, pre-merge-review.

## Claude's rulings (to confirm)

1. The managers' request notices are still stored, because the push and the Windows pop-up depend on them; Activity folds them into the request's row, so no separate notice row shows ("Drop the row, keep the buzz").
2. The red count is the unread notices plus the open requests the acting role may decide; a request counts until it is decided, even after it is opened. A requester's decided request counts until they open it.
3. A request sits at its latest event: when it was filed while open, and when it was decided after that. Withdrawn requests don't show.
4. Activity keeps the bell icon (D437) and today's notice rows. The Requests chip uses the existing "Requests" word.
5. Windows: Activity takes the Requests item's place, right after the desk. The pop-ups don't change.
6. Day headings Today, Yesterday, then the date, as in the layout the user picked.
7. Part A keeps the five-tab bar with Activity in Notifications' place; part B makes it three.
8. The menu button is a glass button in the text colour (not yellow), with no visible label (as in S01's answer); the menu holds Branch and Settings, and later S18's customer-service link.
9. S22: staff's card is "New appointment" (`calendar.newAppointment`); a member's card is "Book with {trainer}"; the receptionist's one-tap tour is one pick away in the type list.

## Changed during execution

Part A (2026-11-27):
- Task 1: the Kotlin generator names the Activity item's `type` enum `ActivityItemType` (a `NAME_OVERRIDES` entry in `scripts/openapi/kotlin.mjs`), not a bare `Type`.
- Task 1: a notice about a request the acting role cannot see stays a plain notice row and counts while unread.
- Task 3: Windows has no generated client, so `activity` and `activityCount` were added to `packages/api-client` by hand; `bridge.inbox.unreadCount` takes the acting role through the preload and IPC (validated in main), so a manager who is also a trainer gets the count of the role they act in (D380). Open request cards also get a quiet "Open request" button for keyboard users.
- Task 2: the phone has no foreground push handler, so the count is read on shell start, on return to the app, every 60 s, after an open, a decision or a read, and on a role change. `RequestCard` opens on a tap of its body with an `onClick` semantic, so its round ✓/✗ stay separate for TalkBack.
- Tasks 2 and 3: both workers wrote the tests before the code but first ran them after it. The main session checked by breaking the code: Windows 5 of 5 caught; phone 2 of 4 at first. The role-switch test now also switches back (the models are kept per role, so only the return showed a kept list), and the phone badge draws and exposes one colour value; both then caught.

Part B (2026-11-27):
- Review of PR #216, round 3: two phone nits were deferred here by the user's choice ("Merge now, fix in part B (Recommended)"): the shell now collects `RequestChanges` and reads the Activity count again after a decision made anywhere, and the phone's plain reload keeps the pages already loaded (Windows' rule, with times compared at microsecond precision). Both were built in Task 5.
- Task 5: the menu button is on tab roots only, and the drawer has no edge swipe (it would fight the system Back gesture and the calendar swipes), so a page open on a stack goes Back first; the staff header photo is read with `myCard` while the menu is open; the sheet stays composed and is hidden from semantics while shut, so its close animation does not snap.
- Task 6 ran in two halves: Windows beside Task 5, the phone after it (both edit `shell/Tabs.kt`). "Book with {trainer}" uses the member's existing Book-button condition (may book and has an assigned trainer) with no sessions-left check, as the Appointments tab's Book button does. Staff's "can book" on Home is "some provider kind has a bookable type for this role" (`canBookSomewhere`), since Home has no provider chosen. Only a form opened from Home lands on the new appointment after a save; the calendar's flow is unchanged.
