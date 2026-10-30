# Android members and the member page (plan 28)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The native Android app gains the staff Members list and the member page with every section and action the Expo app has, apart from the plan 28b ones: state, packages (add a package, extend or remove an expiry), trainer reassignment, consultant assignment, the partner (link request, desk answer, withdraw, unlink), standing weekly times (add, change, stop), and upcoming appointments with booking for that member. Entry points are the worded "Members" button above the staff calendar and member names in the appointment detail. The member's Home gets the card to confirm or decline a couple link request. Inbox items about a member, a couple or a link request open the member page or Home.

**Architecture:**
- **No server change.** Every route exists (`apps/api/src/routes/{members,couples,couple-requests,standing-series}.ts`). The work is client-side plus generator tooling.
- **Contract generation:** the plan 26/27 OpenAPI manifest gains the 17 package, assignment, couple, link-request and standing routes. Two shapes the Kotlin generator cannot read yet: `CreatePackageResult` (a union of two inline objects) and the tuples `CoupleResult.members`, `CreatePackageResult.packages` and `CreateCoupleRequestBody.member_ids` (zod 4 emits `prefixItems` + `items:false`). `scripts/openapi/kotlin.mjs` is extended for both (Task 1). Plan 27 set this precedent for primitive unions; generated output is never hand-edited.
- **Screens:** a new package `dev.omni.pilot.members`. It holds the list, the page and its section composables, one small model per centred window, the link and series full screens, and the pure gates and standing helpers. Member Home's card goes in `dev.omni.pilot.home`. Models follow plan 27: `StateFlow` state, `Mutex`, `errorRef`, `suspend` actions, built through `AppServices.retained`, tested with `FakeApi`. Screens get Robolectric Compose tests. Screen-level coroutine scopes, load-once latches and a version counter (as `AppointmentChanges.version`) apply as in plan 27.
- **Refresh:** a new `MemberChanges` object (events and `version`, the `AppointmentChanges` pattern) is emitted by every member write. Member writes that book or cancel appointments (standing create, change, stop) also emit `AppointmentChanges`.

**Tech Stack:** as plan 27 (Kotlin 2.4.21, Compose BOM 2026.09.00, Navigation Compose 2.10.2, OkHttp 5.5.1, kotlinx-serialization 1.12.0, Haze 2.0.1, JUnit 4, Robolectric 4.17 on SDK 35, `FakeApi`). TypeScript side: zod 4, Vitest, `tsx`, Node for `kotlin.mjs`.

**Spec:**
- Decisions: D098, D206, D213 (inactive members: the page opens, nobody books, no add-standing); D101, D115, D135, D148, D161, D222, D240, D244 (packages: who adds which kind, one-year default expiry, managers extend or remove an expiry, never earlier); D205, D215, D219 (couples packages and standing couples sessions); D124, D133, D171, D224 (reassignment, both partners together); D245 (assigned consultant); D188–D191, D169/D170 (standing times on the 30-minute grid; keep or cancel booked occurrences); D201, D241, D243 (link requests, the desk answer, 7-day expiry); D225 (partners see names only); D149/D152 (form of address); D236, D237, D238 (centred windows; reason and pick buttons stay active and explain; feedback after each action); D273 (plan 27 scope).
- New decisions committed with this plan (user answers of 2026-10-30): **D276** splits D273's plan 28. Plan 28 is the Members list and member page, with packages add and extend and the member Home link-request card. Plan 28b is hand-off, length change, couples booking, the colour picker and the consultant-required banner. Plan 29 is the branch tab. Each has its own branch, PR and walkthrough. **D277** covers Android Members entry and window kinds. The entry is as in Expo: a worded "Members" button above the staff calendar, and member names in the staff appointment detail open the member page. Receptionist and manager Home keep the coming-soon line. Long workflows (partner search and link, the standing-times form) are full screens. Short edits and confirmations are centred windows (D236). **D278** covers the standing time picker and confirmations. A compact start-time field opens a centred list of half-hour times, like the desktop `SeriesDialog` dropdown; weekday and duration stay as in Expo. Recording a desk answer or withdrawing a link request first asks in a centred window naming both members and the action (desktop `RequestDialog`).
- Behaviour reference:
  - The Expo files each Kotlin screen ports: `apps/mobile/src/members/{MembersScreen,MemberPage,PackagesSection,AddPackageSheet,ExtendExpirySheet,ReassignSheet,ConsultantSheet,LinkPartner,CoupleRequestRow,UnlinkSheet,StandingSection,SeriesForm,queries,skipText}.tsx|ts`, `apps/mobile/src/home/CoupleRequestCard.tsx`, `apps/mobile/src/appointments/MemberSearch.tsx`, `BookingForm.tsx:146-197` (member preset), `apps/mobile/src/calendar/CalendarScreen.tsx:101`, `AppointmentDetail.tsx:170-190`, `apps/mobile/src/app/(tabs)/inbox/[id].tsx:45-80`, `packages/client-core/src/standing.ts`.
  - The Expo tests are the behaviour spec: `apps/mobile/test/members/*.test.tsx` and `apps/mobile/test/home/couple-request-card.test.tsx`.
  - Desktop, where the user chose its behaviour: `apps/desktop/src/renderer/members/SeriesDialog.tsx:228-235` (time dropdown) and `CoupleRequestRow.tsx:66-125` (`RequestDialog`). For role gates, compare `MemberDialogs.tsx:187-194` and `useMember.ts:61-63`.

## Global Constraints

- Everything in plan 26's and plan 27's Global Constraints still holds:
  - build pins;
  - generated files are never hand-edited;
  - tolerant responses, with open enums as `@JvmInline value class`;
  - every date and time in `Asia/Jerusalem`;
  - one `Mutation` per user intent;
  - glass only on floating parts;
  - strings only from `packages/strings`;
  - secrets stay out;
  - no live messages;
  - `docs/DECISIONS.md` rows are appended byte-wise.
- **Keys and versions.** A window's key is made when it opens and reused for every retry of that intent (network error, double tap). A changed pick or reason makes a new key. Any server answer ends the intent. After `VERSION_CONFLICT` the page reloads, the window keeps its input, and the next press sends the reloaded version (member, package, couple, series or request) with a new key. It never resends a stale version by itself.
- **Explicit nulls.** `OmniJson` has `explicitNulls = false`, so a required nullable body field would be dropped. `ExtendExpiryBody.expires_on = null` (remove the expiry, D222) must reach the server as `"expires_on": null`. The call function writes that body as an explicit `JsonObject`.
- **Role gates.** They only hide what the server would refuse; the server stays the authority. A role that may not use a route never calls it. Consultants, receptionists and trainers viewing another trainer's trainee never call `standing-series`. A member with every credit null never calls `packages`. A member never reaches any members route.
- **Routes.** Every new route starts with `appointments/`, so the plan 27 role switch clears it. Staff-only routes render nothing under the member role.
- **Window kinds (D277).** Link partner and the standing-times form are full screens. Everything else is an `OmniDialog`. Following D237, buttons that need a pick or a reason stay enabled. A press without one shows a red line under the field (`common.reasonRequired`, `reassign.pickRequired`, `consultant.pickRequired`, `packages.countInvalid`, `packages.priceInvalid`, `standing.rowsIncomplete`), moves focus there, and sends nothing.
- **After a successful write:**
  - `MemberChanges.changed(...)` for every member it touched (both partners where the server changes both);
  - `AppointmentChanges.changed(...)` when appointments were booked or cancelled;
  - the window closes, then `Feedback.show(key, args, lines)`.
- **Copy and formats.**
  - Copy about a member uses that member's form of address (`Strings.tAbout(formFor(member.form_of_address), ...)`). Copy addressed to the viewer uses the viewer's. The two examples: `standing.managerReason` follows the viewer, while `partner.waiting`, `standing.skip.*`, `standing.noAccess`, `packages.firstTrainer`, `partner.self` and `partner.linked` follow the member.
  - Dates are words (`dateText`), never `YYYY-MM-DD`.
  - Phone numbers and times are LTR-isolated.
- **Strings.** Every key exists except `standing.startTime` (Task 8). New Hebrew goes in with the Edit tool, never a Bash heredoc (`.claude/rules/strings.md`), and is listed in the WORKLOG for the user's Hebrew review.
- **Out of scope (D276):**
  - trainer hand-off, duration change and the colour picker;
  - couples booking: the booking form offers no couples type, though couples sessions still list and open;
  - the consultant-required banner (the booking form still shows `CONSULTANT_REQUIRED` as text);
  - member activity and membership-expiry editing (not on the Expo page either);
  - the desk Home and the branch tab.
- **Test pitfalls from plan 27:**
  - Robolectric measures text at about 1 px per letter, so assert on tags and semantics, not widths.
  - Anything below the fold needs `performScrollTo()` before a click.
  - `FakeApi` serves one request at a time, so a test that holds one answer must release it before expecting the next request.
  - Fixtures are pinned to fixed dates, never the real today.
- **Commits.** Stage the files, run `node scripts/update-manifest.mjs`, `git add FILE_MANIFEST.json`, then commit. Messages end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Docs keep their line endings (`.claude/rules/docs.md`); `DECISIONS.md` is CRLF.

## Review Focus

1. **Someone else changed the member, package, couple, series or request while a window was open (`VERSION_CONFLICT`).** The page reloads, the window keeps its pick and reason, and only the next press resends, with the new version and a new key. The extend window closes once its package is gone, and the stop window once its series is no longer active. Tests: Task 5 (`version conflict reloads the member and the next press sends the new version`), Task 4 (`extend closes when the package is gone`), Task 6 (`unlink conflict reloads the couple and keeps the reason`), Task 8 (`stop after a conflict sends the reloaded version`, `stop closes when the series is no longer active`).
2. **Navigation.** The route `appointments/members` must not be taken as an appointment called "members". A page for one member must not survive a role switch; a member must never land on a staff member page. Tests: Task 2 (`members opens the list, not an appointment`, `a role switch leaves the member page`).
3. **Role-gate leaks.**
   - A consultant or receptionist calls `standing-series`.
   - A trainer sees Book or standing times on another trainer's trainee.
   - A receptionist sees workouts.
   - A trainer sees counselling.
   - A member with every credit null crashes the page or calls `packages`.

   Tests: Task 3 (`gates for every role`, `a trainer gets no book button on another trainer's trainee`, `null credits make no packages call`), Task 4 (`receptionist sees the counselling block only`, `trainer sees no counselling block`), Task 8 (`consultant and receptionist never call standing-series`).
4. **A write made on another screen leaves the page or the calendar stale.** This covers a booking from the page, a link request from the link screen, a series saved on the series form, and a reassignment that also moves the partner. Tests: Task 3 (`returning from a booking reloads upcoming`), Task 5 (`reassigning a linked member refreshes the partner's page`), Task 6 (`after the link request the page shows the pending request`), Task 8 (`saving a series refreshes the calendar and the page`).
5. **The member's link-request card shows staff wording or loses the card.** These codes show `couple.card.contactReception` and keep the card: `COUPLE_TRAINER_MISMATCH`, `MEMBER_ALREADY_LINKED`, `INVALID_REQUEST` and `MEMBER_INACTIVE`, and any 4xx other than 401, 408 and 429. A network failure keeps the generic text. `COUPLE_REQUEST_CLOSED` and `COUPLE_REQUEST_ANSWERED` show their own text. An error never refetches the list. Tests: Task 7 (`staff-worded refusals show the reception copy and keep the card`, `a network failure keeps the generic text`, `a closed request keeps the card with its text`).

---

### Task 1: Member, couple and standing routes in the contract, generator and Kotlin client

**Files:**
- Modify: `packages/api-contract/src/openapi/manifest.ts` (components, bodies, routes), `packages/api-contract/src/openapi/build.ts` (the `'array'` response kind), `packages/api-contract/test/openapi.test.ts`
- Modify: `scripts/openapi/kotlin.mjs` (tuples, non-discriminated object unions)
- Generated (run, commit, never edit): `packages/api-contract/openapi.json`, `apps/android/app/src/main/kotlin/dev/omni/pilot/api/model/*.kt`
- Modify: `apps/android/app/src/main/kotlin/dev/omni/pilot/api/Endpoints.kt`
- Test: `apps/android/app/src/test/kotlin/dev/omni/pilot/api/MemberEndpointsTest.kt` (new), `ModelsTest.kt` (extend)

**Interfaces:**
- **Produces (manifest operationIds, `branchRead`/`branchMutate` unless noted):**
  - **Packages:**
    - `listPackages` (GET `/branches/{branch_id}/members/{id}/packages`, query `cursor?`,`limit?`, list)
    - `createPackage` (POST same path, body `CreatePackageBody`, status 201, `CreatePackageResult`)
    - `extendPackageExpiry` (POST `.../packages/{package_id}/extend-expiry`, `ExtendExpiryBody`, `Package`)
  - **Assignments:**
    - `reassignTrainer` (POST `.../members/{id}/trainer-assignments`, `ReassignBody`, `ReassignResult`)
    - `reassignConsultant` (POST `.../members/{id}/consultant-assignments`, `ReassignConsultantBody`, `Member`)
  - **Couples and link requests:**
    - `getCouple` (GET `/branches/{branch_id}/couples/{id}`, `Couple`)
    - `unlinkCouple` (POST `.../couples/{id}/unlink`, `UnlinkCoupleBody`, `CoupleResult`)
    - `createCoupleRequest` (POST `/branches/{branch_id}/couple-requests`, `CreateCoupleRequestBody`, status 201, `CoupleRequest`)
    - `withdrawCoupleRequest` (POST `.../couple-requests/{id}/withdraw`, `WithdrawCoupleRequestBody`)
    - `deskAnswerCoupleRequest` (POST `.../couple-requests/{id}/desk-answer`, `DeskAnswerCoupleRequestBody`)
    - `myCoupleRequests` (GET `/branches/{branch_id}/me/couple-requests`). The API answers `ok(c, rows)`, a bare array with no `page`. `build.ts:129-137` gives `kind: 'list'` a required `page` and `kind: 'one'` a single `$ref`. So `build.ts` gains a third kind, `'array'`: `data: { type: 'array', items: ref(name) }`, `required: ['data', 'request_id']`, no `page`. That keeps `MemberCoupleRequest` an object component the Kotlin generator already reads.
    - `confirmCoupleRequest` and `declineCoupleRequest` (POST `.../me/couple-requests/{id}/confirm|decline`, no body, `CoupleRequestAnswered`)
  - **Standing:**
    - `standingSeries` (GET `/branches/{branch_id}/providers/{profile_id}/standing-series`, `SeriesList`)
    - `createSeries` (POST same, `CreateSeriesBody`, status 201, `SeriesWriteResult`)
    - `changeSeries` (PUT `.../standing-series/{series_id}`, `ChangeSeriesBody`)
    - `stopSeries` (POST `.../{series_id}/stop`, `StopSeriesBody`)
  - **Components added:** `Package`, `CreatePackageResult`, `Assignment`, `ReassignResult`, `Couple`, `CouplePartner`, `CoupleResult`, `CoupleRequest`, `CoupleRequestParty`, `MemberCoupleRequest`, `CoupleRequestAnswered`, `StandingSlot`, `StandingOccurrence`, `StandingSeries`, `SeriesList`, `SeriesWriteResult`.
  - **Bodies:** `CreatePackageBody`, `ExtendExpiryBody`, `ReassignBody`, `ReassignConsultantBody`, `CreateCoupleRequestBody`, `WithdrawCoupleRequestBody`, `DeskAnswerCoupleRequestBody`, `UnlinkCoupleBody`, `CreateSeriesBody`, `ChangeSeriesBody`, `StopSeriesBody`, `StandingSlotBody`.
  - **Not added:** the `consultantAssignments` GET; no screen reads it.
- **Produces (generator):**
  - An array whose `prefixItems` all have the same `$ref` or primitive type becomes `List<T>`.
  - A top-level `anyOf` of object schemas with no shared `state` const becomes one class. Its fields are the union of the members' properties, each typed by `typeOf`, and non-null only when every member requires it. `CreatePackageResult(package: Package? = null, packages: List<Package>? = null, member: Member)`.
  - The existing `MeDeskVerification` merge is unchanged; its output must be byte-identical.
- **Produces (Kotlin, `Endpoints.kt`, all `suspend fun ApiClient.…`):**
  - **Packages:**
    - `packages(branchId, role, memberId): List<Package>` (all pages)
    - `createPackage(branchId, role, memberId, body: CreatePackageBody, m: Mutation): CreatePackageResult`
    - `extendPackageExpiry(branchId, role, memberId, packageId, body: ExtendExpiryBody, m): Package` (explicit `expires_on` null)
  - **Assignments:**
    - `reassignTrainer(branchId, role, memberId, body: ReassignBody, m): ReassignResult`
    - `reassignConsultant(branchId, role, memberId, body: ReassignConsultantBody, m): Member`
  - **Couples and link requests:**
    - `couple(branchId, role, coupleId): Couple`
    - `unlinkCouple(branchId, role, coupleId, body: UnlinkCoupleBody, m): CoupleResult`
    - `createCoupleRequest(branchId, role, body: CreateCoupleRequestBody, m): CoupleRequest`
    - `withdrawCoupleRequest(branchId, role, id, body: WithdrawCoupleRequestBody, m): CoupleRequest`
    - `deskAnswerCoupleRequest(branchId, role, id, body: DeskAnswerCoupleRequestBody, m): CoupleRequest`
    - `myCoupleRequests(branchId): List<MemberCoupleRequest>` (acting role `member`). The generic `ApiClient.one(..., ListSerializer(MemberCoupleRequest.serializer()))` already decodes a bare `data` array (`ApiClient.kt:49-62`), so no new helper is needed. `kotlin.mjs` reads components only, never envelopes, so the third kind changes nothing there.
    - `confirmCoupleRequest(branchId, id, m): CoupleRequestAnswered`
    - `declineCoupleRequest(branchId, id, m): CoupleRequestAnswered`
  - **Standing:**
    - `standingSeries(branchId, role, profileId): List<StandingSeries>` (unwraps `.series`)
    - `createSeries(branchId, role, profileId, body: CreateSeriesBody, m): SeriesWriteResult`
    - `changeSeries(branchId, role, profileId, seriesId, body: ChangeSeriesBody, m): SeriesWriteResult`
    - `stopSeries(branchId, role, profileId, seriesId, body: StopSeriesBody, m): SeriesWriteResult`
- **Rules:**
  - Paths and headers match `packages/api-client/src/client.ts:486-560` exactly.
  - Open enums from the contract (`StandingSeries.state`, `StandingOccurrence.outcome`) come out as value classes.
  - `Package.kind` is a closed `z.enum` in the contract, so it stays a closed Kotlin enum (a ruling; see the report).

- [ ] **Step 1: Write the failing TS test** in `openapi.test.ts`: `the member routes are in the document`. Every operationId above exists with its method, path and success status. `CreateCoupleRequestBody.properties.member_ids.prefixItems` has two items. `StandingSeries.properties.state` carries `x-open-enum`. The `myCoupleRequests` envelope has an array `data` and no `page` in `required`.
- [ ] **Step 2: Run** `npx -y pnpm@12.4.1 --filter @omni/api-contract test`. Expect FAIL.
- [ ] **Step 3: Add the manifest entries**, then run `npx -y pnpm@12.4.1 openapi:generate && npx -y pnpm@12.4.1 openapi:kotlin`. Expect a throw on `CreatePackageResult` and `List<JsonElement>` for the tuples. Extend `kotlin.mjs` as specified and regenerate. `git diff` on the existing models must be empty apart from the new files.
- [ ] **Step 4: Write the failing Kotlin tests** (`MemberEndpointsTest`, FakeApi):
  - `packages follows the cursor`;
  - `remove expiry sends an explicit null`: the body JSON has the key `expires_on` with value `null`, plus `expected_version` and `reason`;
  - `create request sends both ids as an array` (`member_ids:["m1","m2"]`);
  - `my couple requests acts as member` (header `x-acting-role: member`);
  - `confirm sends no body and the key`;
  - `standing series unwraps the list`;
  - `change series is a PUT`;
  - `a couples package result decodes both packages`;
  - `a personal package result decodes one`;
  - `unknown series state and outcome decode` (`state:"paused"`, `outcome:"deferred"`).
- [ ] **Step 5: Implement** `Endpoints.kt`. Run `cd apps/android && ./gradlew testDebugUnitTest --tests '*MemberEndpointsTest*'` (PASS), then `bash scripts/android-gate.sh` (drift and Kotlin model checks green).
- [ ] **Step 6: Commit** `feat(android): member, couple and standing routes in the contract and the Kotlin client`.

### Task 2: Members list, entry points, routes and member-write plumbing

**Files:**
- Create: `apps/android/app/src/main/kotlin/dev/omni/pilot/members/{MemberChanges.kt,MembersViewModel.kt,MembersScreen.kt}`
- Modify:
  - `appointments/staff/MemberSearch.kt` (adds `disabledReason`, a selected mark and the couples line)
  - `appointments/staff/BookingScreen.kt` (passes the booking rule)
  - `appointments/staff/StaffCalendarScreen.kt` (the Members button)
  - `appointments/detail/AppointmentDetailScreen.kt` (member and partner names become links for staff)
  - `ui/Feedback.kt` (args and lines)
  - `shell/Tabs.kt` (routes)
  - `shell/AppRoot.kt` (factories)
- Test: `apps/android/app/src/test/kotlin/dev/omni/pilot/members/{MembersViewModelTest.kt,MembersScreenTest.kt}`, `shell/AppointmentsNavigationTest.kt` (extend), `appointments/detail/AppointmentDetailScreenTest.kt` (extend), `ui/FeedbackTest.kt` (new)

**Interfaces:**
- **Produces:**
  - `object MemberChanges { val events: SharedFlow<String>; val version: StateFlow<Long>; fun changed(vararg memberIds: String) }`.
  - `object Feedback { fun show(key: String, args: Map<String, Any> = emptyMap(), lines: List<FeedbackLine> = emptyList()) }` with `data class FeedbackLine(key: String, args: Map<String, Any> = emptyMap())`. Words are resolved when shown; existing `show(key)` callers keep compiling.
  - `MemberSearch(..., disabledReason: @Composable (Member) -> String? = { if (it.bookable) null else str(K.APPOINTMENTS_MEMBER_INACTIVE) }, selectedId: String? = null)`. It adds the `member.couplesLeft {n}` line when `couple_id != null && couples_credit != null`.
  - `MembersState(all: Boolean, ownStaffId: String?, text: String, results: List<Member>, searched: Boolean, error: String?)`.
  - `MembersViewModel(api, acting, debounceMs = 300)` with `load()`, `search(text)`, `setAll(on: Boolean)`, `watch()` (refreshes on `MemberChanges`).
  - Routes in `Tabs.kt`:
    - `MEMBERS = "appointments/members"`
    - `MEMBER = "appointments/member/{id}"`
    - `LINK = "appointments/link/{memberId}"`
    - `STANDING = "appointments/standing/{memberId}?series={series}"`
    - `BOOK` gains `&member={member}`
  - `fun NavController.openMember(id: String)` switches to the Appointments tab and pushes `MEMBER`. `fun bookForMember(memberId: String): String`.
- **Rules** (ports of `MembersScreen.tsx`, `MemberSearch.tsx`, `CalendarScreen.tsx:101`, `AppointmentDetail.tsx:170-190`):
  - **The list.** A trainer's list opens narrowed to their own trainees (`assigned_trainer_id = ownStaffId`), under a `members.allMembers` switch row (whole row at least 48 dp, tag `members-all`). The switch widens the list to everyone. A trainer with no own card and the switch off sees no list. Other staff search everyone.
  - **Searching.** It is sent 300 ms after the last key, gets only the first page (as Expo), and no row is disabled (`disabledReason = { null }`). A pick opens `MEMBER`. The booking form keeps the inactive rule.
  - **The Members button.** `OmniButton` with `members.title`, secondary, tag `members-open`, placed above the provider picker for every staff role. The member tab has none.
  - **Detail names.** On a staff detail the member name (`appt-member-link`) and the partner name (`appt-partner-link`) are links with `Role.Button` semantics that open `MEMBER`. A member's detail keeps plain text.
  - **Route guards.** `MEMBERS`, `MEMBER`, `LINK` and `STANDING` render nothing for `ActingRole.member`. Their models are retained per back-stack entry: `"Home:members:${role.wire}"` for the list, and `":${backStack.id}"` for the page, link and series screens.

- [ ] **Step 1: Write the failing tests:**
  - `MembersViewModelTest`:
    - `a trainer starts on their own trainees` (`assigned_trainer_id` = card id);
    - `all members drops the trainer filter`;
    - `a receptionist searches everyone`;
    - `typing waits 300 ms and sends search`;
    - `a member change refreshes the list`.
  - `MembersScreenTest`:
    - `an inactive member opens from the Members list` (row enabled, `onOpen` called);
    - `rows show workouts and couples workouts left`.
  - `AppointmentsNavigationTest`:
    - `the members button opens the list` (staff) and `a member has no members button`;
    - `members opens the list, not an appointment` (no `GET .../appointments/members` request; tag `members` shown);
    - `a staff detail name opens the member page`;
    - `a role switch leaves the member page` (manager opens `MEMBER`, switches to trainer: the stack is back at the calendar).
  - `AppointmentDetailScreenTest`: `a member sees the name as plain text`.
  - `FeedbackTest`: `args and lines are shown in the current language`.
- [ ] **Step 2: Run.** FAIL. **Step 3: Implement.** **Step 4: Run.** PASS; gate green.
- [ ] **Step 5: Commit** `feat(android): members list, the members button and member links`.

### Task 3: Member page shell: state, trainer and consultant lines, partner line, upcoming and booking

**Files:**
- Create: `apps/android/app/src/main/kotlin/dev/omni/pilot/members/{MemberGates.kt,MemberPageViewModel.kt,MemberPageScreen.kt}`
- Modify: `appointments/staff/BookingViewModel.kt` (`BookArgs.member`, the preset), `shell/Tabs.kt` (`MEMBER` and `BOOK` wiring), `shell/AppRoot.kt`
- Test: `apps/android/app/src/test/kotlin/dev/omni/pilot/members/{MemberGatesTest.kt,MemberPageViewModelTest.kt,MemberPageScreenTest.kt,MemberFixtures.kt}`, `appointments/staff/BookingViewModelTest.kt` (extend)

**Interfaces:**
- **Consumes:** Task 1 endpoints; Task 2 `MemberChanges`, routes; plan 27 `ActingContext.ownStaffId()`, `groupByDay`, `AppointmentRow`, `AppointmentChanges.version`.
- **Produces:**
  - `data class MemberGates(canReassign, canSeeConsultant, canChangeConsultant, canLink, canUnlink, canWithdraw, canDesk, canBook, canStand: Boolean, canAdd: Set<String>, canExtend: Boolean)` from `fun memberGates(role: ActingRole, member: Member, ownStaffId: String?): MemberGates`. The rules:
    - reassign, link, unlink and withdraw: consultant and manager;
    - see and change the consultant: receptionist, consultant and manager;
    - desk answer: receptionist and manager;
    - book: `member.bookable && (role != trainer || ownStaffId == member.assigned_trainer?.staff_id)`;
    - stand: `assigned_trainer != null && (manager || (trainer && ownStaffId == assigned_trainer.staff_id))`;
    - add: `counselling` for receptionist, consultant and manager, `personal` for consultant and manager;
    - extend: manager.
  - `MemberPageState(member: Member?, ownStaffId: String?, gates: MemberGates?, packages: List<Package>?, upcoming: List<Appointment>?, standing: StandingState? /* Task 8 */, loading, error: String?)`.
  - `MemberPageViewModel(api, acting, memberId)` with `load()` (a load-once latch), `reload()` (member, then packages, then standing; upcoming reads again too) and `watch()`. `watch()` reloads on `MemberChanges.events` naming this member. On return it reloads when `MemberChanges.version` or `AppointmentChanges.version` moved since the last read.
  - `BookArgs(day, start, provider, member: String? = null)`.
- **Rules** (port of `MemberPage.tsx`, `useMember.ts:14-55`):
  - **Section order.** Tags `section-state`, `section-credit` (Task 4), `section-trainer`, `section-partner`, `section-standing` (Task 8), `section-upcoming`, then `member-book`.
  - **State section.** Name as heading; phone LTR; `appointments.memberInactive` when `!active`; `member.expires {date}` in words when `membership_expires_on` is set.
  - **Trainer section.** `member.trainer {name}` or `member.noTrainer`. Buttons `reassign-open` and `consultant-open` per gates (windows in Task 5). Consultant line `member-consultant` (`member.consultant {name}` / `member.noConsultant`) for `canSeeConsultant`.
  - **Partner section.**
    - With a partner: a row `member-partner` with `member.partner {name}` that opens the partner's page.
    - With an open request: the request row (Task 6).
    - Otherwise: `member.noPartner`.
    - `partner-link` when `canLink && no partner && no request && trainer`, `partner.needTrainer` when there is no trainer; `partner-unlink` when `canUnlink && partner`.
  - **Upcoming.** `appointments(member_id, view=upcoming, limit=20)`, grouped under day headings. Rows use `viewer = member`, so they name the provider, not the member (Expo F10). A tap opens the appointment. `appointments.empty.upcoming` when empty.
  - **Book.** `member-book` (`appointments.bookTitle`) opens `bookForMember(id)`.
  - **Packages and errors.** Packages are read only when any credit is non-null. A failed member read shows a `member-error` banner and nothing else.
  - **Booking preset** (port of `BookingForm.tsx:146-197`). With `args.member`, `load()` also reads `member(id)`. Provider choice, in order: `args.provider`; then the member's assigned trainer when the role's `providerChoices` list them; then the member's assigned consultant when listed (D245, the receptionist case); then plan 27's default. The member is picked once type and provider settle, and only when `bookable` and it fits the type (`fits`). The search box is then hidden (`member-picked`).

- [ ] **Step 1: Write the failing tests:**
  - `MemberGatesTest`:
    - `gates for every role`: one table assertion per role (member, trainer own trainee, trainer other trainee, consultant, receptionist, manager);
    - `an inactive member cannot be booked by anyone` (D098).
  - `MemberPageViewModelTest`:
    - `reads the member and twenty upcoming`;
    - `null credits make no packages call`;
    - `a member change for this member reloads`, and `a change for another member does not`;
    - `returning from a booking reloads upcoming` (bump `AppointmentChanges.version` while the page is not watching; `load()` reads again);
    - `a failed read shows the error`.
  - `MemberPageScreenTest`:
    - `manager sees the sections in order`;
    - `inactive shows the inactive word and no book button`;
    - `the expiry reads as words`;
    - `upcoming rows name the provider and open the appointment`;
    - `a trainer gets no book button on another trainer's trainee`;
    - `the partner row opens the partner's page`;
    - `no partner and no trainer says a trainer is needed first` (consultant).
  - `BookingViewModelTest`:
    - `a member preset picks the member`;
    - `a member preset uses the member's trainer, not the first provider` (manager; every availability request has `provider_staff_id` = assigned trainer);
    - `a receptionist preset uses the assigned consultant`;
    - `an inactive member preset is not picked`.
- [ ] **Step 2: Run.** FAIL. **Step 3: Implement.** **Step 4: Run.** PASS; gate green.
- [ ] **Step 5: Commit** `feat(android): the member page with state, trainer, partner, upcoming and booking`.

### Task 4: Packages section with add and extend windows

**Files:**
- Create: `apps/android/app/src/main/kotlin/dev/omni/pilot/members/{PackageRules.kt,PackagesSection.kt,AddPackageModel.kt,AddPackageDialog.kt,ExtendExpiryModel.kt,ExtendExpiryDialog.kt,ExpiryField.kt}`
- Test: `apps/android/app/src/test/kotlin/dev/omni/pilot/members/{PackageRulesTest.kt,AddPackageModelTest.kt,ExtendExpiryModelTest.kt,PackagesSectionTest.kt}`

**Interfaces:**
- **Consumes:** Task 1 `packages`, `createPackage`, `extendPackageExpiry`; Task 3 page state and gates; plan 27 `OmniDialog`.
- **Produces:**
  - `object PackageRules`:
    - `MAX_COUNT = 200`, `MAX_PRICE_MINOR = 10_000_000`;
    - `fun priceToMinor(text: String): Long?`, which accepts `^\d{1,6}([.,]\d{1,2})?$` up to 100,000 ₪, else null;
    - `fun defaultExpiry(today: LocalDate): LocalDate` (`plusYears(1)`, 29 February becomes 28, D161);
    - `fun step(value: LocalDate, weeks: Long = 0, months: Long = 0, min: LocalDate): LocalDate`, clamped to `min`.
  - `AddPackageState(kind, count, price, expiry: LocalDate, noExpiry, trainerId: String?, countError, priceError, trainerError, busy, error)` and `AddPackageModel(api, acting, member: () -> Member, initialKind: String, trainers: List<Provider>, onConflict: suspend () -> Unit)`. Methods: `setKind`, `setCount`, `setPrice`, `stepExpiry(weeks, months)`, `setNoExpiry`, `pickTrainer`, and `suspend fun confirm(): Boolean`.
  - `ExtendExpiryModel(api, acting, memberId, pkg: () -> Package?, onConflict)` with `date`, `none`, `reason`, `reasonError`, `confirm()`, and `val gone: Boolean` (true once `pkg()` is null).
- **Rules** (ports of `PackagesSection.tsx`, `AddPackageSheet.tsx`, `ExtendExpirySheet.tsx`; D244, D222):
  - **Blocks.** One `OmniCard` per kind whose credit is non-null, in the order personal, couples, counselling (tags `package-block-<kind>`). This is how receptionists see counselling only and trainers see no counselling. Each block shows:
    - its title, `package.kind.<kind>`;
    - `packages.left {n}`;
    - `packages.expiredUnused {n}` when above 0;
    - `packages.empty` when loaded and the block has no packages;
    - one row per package (`package-row-<id>`): `packages.row {used,count,date}` or `packages.rowNoExpiry`, plus `packages.expiredTag` when `expired_now`;
    - for a manager, `package-extend-<id>` on rows that have an expiry;
    - `package-add-<kind>` for the kinds in `gates.canAdd`. The couples block has no add button; couples are added from the personal one.
  - **Add window.**
    - Title `packages.add`.
    - The kind chips personal and couples show only when opened from personal, the member has a partner, and the role is consultant or manager. Couples shows `packages.couplesNote {partner}`.
    - A personal package for a member with no trainer shows `packages.firstTrainer` (member's form) and trainer chips, from `providers(kind="trainer")` filtered to an enabled trainer profile.
    - Count: field label `packages.countPersonal` or `packages.countCounselling`, digits only, at most 4 characters, 1–200.
    - `ExpiryField`: date in words with `packages.weekBack/weekFwd/monthBack/monthFwd` buttons, never before today; a `packages.noExpiry` switch row whose whole row toggles and is at least 48 dp tall.
    - Price: `packages.price`, optional.
    - Confirm `packages.confirm`.
    - The body: `{kind, count, expires_on?, price_per_workout_minor?, first_trainer_staff_id? (only when needed), expected_member_version}`.
    - Success: `MemberChanges.changed(member, partner when couples)`, then `feedback.packageAdded`.
  - **Extend window** (manager).
    - Title `packages.extend`.
    - The date starts at the current expiry plus one month, and is never on or before the current expiry. `packages.noExpiry` removes it.
    - Reason required (`appointments.reason`, 500 characters).
    - Confirm `extend.confirm`.
    - The body: `{expires_on: date | null, expected_version: pkg.version, reason}`.
    - The window reads its package from the page's list by id on every render. After a reload without it, it closes.
  - **Server refusals** show as `errorMessage` in the window: `VERSION_CONFLICT` (reload, keep input), `EXPIRY_NOT_EXTENDED`, `PACKAGE_INVALID`, `COUPLE_REQUIRED`, `TRAINER_NOT_ASSIGNED`, `MEMBER_INACTIVE`, `FORBIDDEN`.

- [ ] **Step 1: Write the failing tests:**
  - `PackageRulesTest`:
    - `price in shekels becomes agorot` (`"120"`→12000, `"99,5"`→9950, `"100000.01"`→null, `"1.234"`→null);
    - `default expiry is one year, 29 February becomes 28`;
    - `steps never go before the minimum`.
  - `AddPackageModelTest`:
    - `add package sends agorot and the default expiry` (today pinned 2026-10-30, so `expires_on: "2027-10-30"`);
    - `no expiry leaves the date out`;
    - `a missing count shows the line and sends nothing`;
    - `a member without a trainer must pick one, which is sent as first_trainer_staff_id`;
    - `a couples package sends the couples kind and marks both members changed`;
    - `version conflict reloads and keeps the input`.
  - `ExtendExpiryModelTest`:
    - `reason is required`;
    - `extend sends the package version and the date`;
    - `remove expiry sends null`;
    - `extend closes when the package is gone`.
  - `PackagesSectionTest`:
    - `receptionist sees the counselling block only, with its add button`;
    - `trainer sees no counselling block`;
    - `couples is not offered without a partner`;
    - `only a manager sees extend expiry`;
    - `the no expiry row toggles from its label`;
    - `the expiry reads as words and expired-but-unused shows`.
- [ ] **Step 2: Run.** FAIL. **Step 3: Implement.** **Step 4: Run.** PASS; gate green.
- [ ] **Step 5: Commit** `feat(android): member packages with add and extend windows (D244, D222)`.

### Task 5: Trainer reassignment and consultant assignment windows

**Files:**
- Create: `apps/android/app/src/main/kotlin/dev/omni/pilot/members/{ReassignModel.kt,ReassignDialog.kt,ConsultantModel.kt,ConsultantDialog.kt,ProviderChips.kt}`
- Test: `apps/android/app/src/test/kotlin/dev/omni/pilot/members/{ReassignModelTest.kt,ConsultantModelTest.kt,ReassignDialogTest.kt}`

**Interfaces:**
- **Consumes:** Task 1 `reassignTrainer`, `reassignConsultant`, plan 27 `providers`; Task 3 gates and `reload`.
- **Produces:**
  - `ReassignModel(api, acting, member: () -> Member, onConflict: suspend () -> Unit)` with `trainers: List<Provider>` (an enabled trainer profile, not the current trainer), `pick(id)`, `setReason(text)`, `suspend fun confirm(): String?` (the new trainer's name on success).
  - `ConsultantModel(...)`, the same over enabled consultant profiles.
  - `ProviderChips(providers: List<Provider>, selected: String?, onPick: (String) -> Unit, tagPrefix: String)`, a wrapping row of chips at least 48 dp tall.
- **Rules** (ports of `ReassignSheet.tsx`, `ConsultantSheet.tsx`; D124, D224, D245):
  - **Reassign window.** For consultants and managers.
    - Title `reassign.action`, `reassign.choose`.
    - Chips `trainer-<id>`; `reassign.none` when the list is empty.
    - Reason required, 500 characters.
    - Fixed notes `reassign.noteOld` and `reassign.noteStanding`, plus `reassign.noteCouple` (`reassign-couple-note`) for a linked member.
    - Confirm `reassign.confirm`.
    - The body: `{trainer_staff_id, expected_member_version, reason}`.
    - Success: `MemberChanges.changed(member, partner)`, because the server reassigns both partners (D224), then `feedback.reassigned {name}`.
  - **Consultant window.** For receptionists, consultants and managers.
    - Title `consultant.action`, `consultant.choose`.
    - Chips `consultant-<id>`; `consultant.none` when the list is empty.
    - Reason required.
    - Confirm `consultant.confirm`.
    - The body: `{consultant_staff_id, expected_member_version, reason}`.
    - Success: `feedback.consultantChanged {name}`.
  - **Both windows.** A press without a pick shows `reassign.pickRequired` / `consultant.pickRequired`; one without a reason shows `common.reasonRequired` and focuses the field. `VERSION_CONFLICT` reloads the member and keeps the pick and reason; the next press sends the new version. Other refusals (`PROVIDER_UNAVAILABLE`, `FORBIDDEN`, `NOT_FOUND`, `MEMBER_INACTIVE`) show `errorMessage` and no feedback window.

- [ ] **Step 1: Write the failing tests:**
  - `ReassignModelTest`:
    - `lists enabled trainers except the current one`;
    - `needs a trainer and a reason, then sends the version`;
    - `version conflict reloads the member and the next press sends the new version` (first 409 with the version-3 body; reload returns version 4; the second press body has 4 and a different `idempotency-key`);
    - `a retried reassign reuses its key` (`NetworkFailure` then OK);
    - `reassigning a linked member refreshes the partner's page` (`MemberChanges` names both ids).
  - `ConsultantModelTest`:
    - `lists enabled consultants except the current one`;
    - `requires a reason and sends the consultant`.
  - `ReassignDialogTest`:
    - `the couple note shows only for a linked member`;
    - `a refused reassign shows the error and no feedback`.
- [ ] **Step 2: Run.** FAIL. **Step 3: Implement.** **Step 4: Run.** PASS; gate green.
- [ ] **Step 5: Commit** `feat(android): trainer reassignment and consultant assignment (D124, D245)`.

### Task 6: Partner: link screen, request row with confirmation windows, unlink window

**Files:**
- Create: `apps/android/app/src/main/kotlin/dev/omni/pilot/members/{LinkPartnerViewModel.kt,LinkPartnerScreen.kt,CoupleRequestRow.kt,RequestAnswerModel.kt,RequestAnswerDialog.kt,UnlinkModel.kt,UnlinkDialog.kt}`
- Modify: `shell/Tabs.kt` (`LINK`), `shell/AppRoot.kt`
- Test: `apps/android/app/src/test/kotlin/dev/omni/pilot/members/{LinkPartnerViewModelTest.kt,LinkPartnerScreenTest.kt,RequestAnswerModelTest.kt,CoupleRequestRowTest.kt,UnlinkModelTest.kt}`

**Interfaces:**
- **Consumes:** Task 1 couple and request endpoints; Task 2 `MemberSearch(disabledReason)`; Task 3 page and gates.
- **Produces:**
  - `LinkPartnerViewModel(api, acting, memberId)` with `load()`, `search(text)`, `pick(m: Member)` (opens the confirm), `dismiss()`, `suspend fun confirm(): Boolean`.
  - `sealed interface RequestAction { data class Desk(memberId: String, name: String, answer: String /* confirm|decline */); data object Withdraw }`.
  - `RequestAnswerModel(api, acting, member: () -> Member, action: RequestAction, onConflict)` with `val request: MemberOpenCoupleRequest?` (read live from `member()`), `confirm(): Boolean`, and `gone` (true once the member has no open request with that id).
  - `UnlinkModel(api, acting, member: () -> Member)` with `load()` (reads `couple(couple_id)` for its version), `setReason`, `confirm(): Boolean`.
- **Rules** (ports of `LinkPartner.tsx`, `CoupleRequestRow.tsx`, `UnlinkSheet.tsx`; desktop `RequestDialog` for D278; D224, D241, D243, D201):
  - **Link screen** (full screen, `LINK`).
    - Heading with the member's name, `partner.choose`, `partner.sameTrainer`.
    - `MemberSearch` narrowed to the member's trainer (`assigned_trainer_id`). Rows that cannot be picked show a word: self (`partner.self`, member's form), already in a couple (`partner.linked`, their form), inactive (`appointments.memberInactive`).
    - Without a trainer, only `partner.needTrainer` shows.
    - A pick opens a centred window: title `partner.link`, `partner.summary {a,b}`, `partner.window`, confirm `partner.confirm`.
    - The body: `{member_ids: [member, picked]}`.
    - A refusal keeps the window open with `errorMessage` (`COUPLE_TRAINER_MISMATCH`, `MEMBER_ALREADY_LINKED`, `COUPLE_REQUEST_OPEN`, `MEMBER_INACTIVE`).
    - Success: `MemberChanges.changed(both)`, pop back, then `feedback.linkRequested` with line `partner.window`.
  - **Request row** (`partner-request`).
    - `partner.pending`.
    - One `partner.sideState {name,state}` line per side, where state is `partner.answered` or `partner.waiting` in that side's form (`partner-request-this`, `partner-request-other`).
    - `partner.expiresOn {date}` in words.
    - For `canDesk`, for each side that has not answered: `desk-confirm-<id>` (`partner.deskConfirm {name}`) and `desk-decline-<id>` (`partner.deskDecline {name}`).
    - For `canWithdraw`: `request-withdraw` (`partner.withdraw`, danger).
  - **Confirmation window** (D278). Each button only opens it. Title and confirm label are the button's label; the body is `partner.summary {a: member, b: other}`; the confirm is danger only for withdraw; `common.back` closes and sends nothing.
    - Desk body: `{member_id, answer}`. Withdraw body: `{expected_version: request.version}`, read from the current member.
    - `VERSION_CONFLICT` reloads the member and keeps the window. If the request is gone after the reload, the window closes.
    - `COUPLE_REQUEST_CLOSED` and `COUPLE_REQUEST_ANSWERED` show their text and reload.
    - Success: `MemberChanges.changed(both)`, then `feedback.deskAnswered` or `feedback.linkWithdrawn`.
  - **Unlink window.** For consultants and managers.
    - Title `unlink.action`; `member.partner {name}`.
    - Reads the couple on open; a failed read shows `unlink-load-error`, and confirm stays disabled until the version is known.
    - Reason required.
    - Confirm `unlink.confirm` (danger).
    - The body: `{reason, expected_version: couple.version}`.
    - `COUPLE_HAS_FUTURE_SESSIONS` keeps the window with its message. `VERSION_CONFLICT` reloads the couple and the member and keeps the reason.
    - Success: `MemberChanges.changed(both)`, then `feedback.unlinked`.

- [ ] **Step 1: Write the failing tests:**
  - `LinkPartnerViewModelTest`:
    - `narrows the search to the member's trainer`;
    - `confirm sends a request naming both members`;
    - `a refused request keeps the window open with the error`;
    - `after the link request the page shows the pending request` (the page model reloads on the `MemberChanges` event).
  - `LinkPartnerScreenTest`:
    - `self, linked and inactive members cannot be picked and say why`;
    - `the window names both members and the 7-day rule`.
  - `RequestAnswerModelTest`:
    - `desk confirm asks first and sends nothing on back`;
    - `desk decline sends decline for that member`;
    - `withdraw sends the request version`;
    - `withdraw after a conflict sends the reloaded version`;
    - `the window closes when the request is gone`.
  - `CoupleRequestRowTest`:
    - `shows each side's state in their own form and the expiry in words`;
    - `receptionists and managers get desk buttons only for sides that have not answered`;
    - `consultants and managers can withdraw, receptionists cannot`;
    - `a consultant sees no desk buttons`.
  - `UnlinkModelTest`:
    - `reads the couple version, needs a reason, and sends both`;
    - `keeps the window open on COUPLE_HAS_FUTURE_SESSIONS`;
    - `unlink conflict reloads the couple and keeps the reason`.
- [ ] **Step 2: Run.** FAIL. **Step 3: Implement.** **Step 4: Run.** PASS; gate green.
- [ ] **Step 5: Commit** `feat(android): partner link requests, desk answers and unlink (D241, D278)`.

### Task 7: Member Home link-request card and inbox targets

**Files:**
- Create: `apps/android/app/src/main/kotlin/dev/omni/pilot/home/{CoupleRequestsViewModel.kt,CoupleRequestCard.kt}`
- Modify: `home/HomeScreen.kt` (cards above the next appointment, member only), `inbox/InboxDetailScreen.kt`, `inbox/InboxDetailViewModel.kt`, `shell/Tabs.kt` (Home and member openers), `shell/AppRoot.kt`
- Test: `apps/android/app/src/test/kotlin/dev/omni/pilot/home/{CoupleRequestsViewModelTest.kt,CoupleRequestCardTest.kt}`, `inbox/InboxDetailScreenTest.kt` (extend)

**Interfaces:**
- **Consumes:** Task 1 `myCoupleRequests`, `confirmCoupleRequest`, `declineCoupleRequest`, `couple`; Task 2 `openMember`.
- **Produces:**
  - `CoupleRequestsState(requests: List<MemberCoupleRequest>, busyId: String?, declining: String?, errors: Map<String, String> /* request id -> error ref or "couple.card.contactReception" */)`.
  - `CoupleRequestsViewModel(api, acting)` with `refresh()` (members only; other roles make no call), `confirm(id)`, `askDecline(id)`, `dismissDecline()`, `decline()`.
  - `fun memberCardError(e: Throwable): String`.
  - `InboxDetailScreen(..., onOpenHome: () -> Unit, onOpenMember: (String) -> Unit)`; `InboxDetailViewModel.memberTarget(): String?` (a member id, or for a couple target `couple(id).member_a.member_id`; null on failure).
- **Rules** (ports of `CoupleRequestCard.tsx`, `inbox/[id].tsx:45-80`; D243):
  - **The card.** One `OmniCard` per request at the top of the member Home (`couple-request-<id>`): accent bar on the leading edge, `couple.card.title` as heading, `couple.card.body {name}`, `couple.card.expires {date}` in words, `couple-confirm-<id>` (`couple.card.confirm`), and `couple-decline-<id>` (`couple.card.decline`, secondary). Both buttons are disabled while one is sending.
  - **Decline window.** It opens first: title `couple.decline.title`, body `couple.decline.body {name}`, `couple-decline-confirm` (danger), `couple-decline-back`. It has no close cross (Expo `showClose={false}`).
  - **Confirm.** When the answer's `state == "linked"`: `feedback.coupleLinked {name}`. Otherwise: `feedback.coupleConfirmed` with line `feedback.coupleConfirmedLine {name}`.
  - **Decline.** `feedback.coupleDeclined`. Either answer then refreshes the list. It does not emit `AppointmentChanges`: no appointment changed, and the member has no member page.
  - **Errors** use `memberCardError`. A 4xx `ApiProblem` other than 401, 408 and 429, and not `COUPLE_REQUEST_CLOSED` or `COUPLE_REQUEST_ANSWERED`, gives `couple.card.contactReception`. Anything else gives `errorRef(e)`. The card stays and the list is not read again.
  - **Inbox targets.**
    - A member with `target.kind` `couple_request` or `couple` gets `inbox-open-home` (`inbox.openHome`).
    - Staff with `member` or `couple` get `inbox-open-member` (`inbox.openMember`). A couple opens `member_a`; a failed couple read does nothing.
    - Push taps keep plan 27's behaviour: non-appointment pushes open the inbox item.
  - **Receptionist and manager Home** keep `tabs.comingSoon` (D277).

- [ ] **Step 1: Write the failing tests:**
  - `CoupleRequestsViewModelTest`:
    - `a staff role makes no call`;
    - `confirm sends the key and refreshes`;
    - `the second confirmation says the couple is linked`;
    - `decline sends nothing until the window is confirmed`;
    - `staff-worded refusals show the reception copy and keep the card` (one case each for `COUPLE_TRAINER_MISMATCH`, `MEMBER_ALREADY_LINKED`, `INVALID_REQUEST`, `MEMBER_INACTIVE`; `myCoupleRequests` is called once);
    - `a network failure keeps the generic text`;
    - `a closed request keeps the card with its text`;
    - `a failed decline shows the same reception copy`.
  - `CoupleRequestCardTest`:
    - `shows the title, body, expiry in words and both buttons, one card per request`;
    - `going back from the decline window sends nothing`.
  - `InboxDetailScreenTest`:
    - `a couple request notice opens Home for a member`;
    - `a member notice opens the member page for staff`;
    - `a couple notice opens the first member for staff`.
- [ ] **Step 2: Run.** FAIL. **Step 3: Implement.** **Step 4: Run.** PASS; gate green.
- [ ] **Step 5: Commit** `feat(android): member Home link-request card and member and Home inbox targets`.

### Task 8: Standing weekly times: section, series form with the half-hour picker, stop window

**Files:**
- Modify: `packages/strings/src/catalog.he.ts`, `catalog.en.ts` (`standing.startTime`; Edit tool only); generated `strings/Generated.kt` (`npx -y pnpm@12.4.1 strings:kotlin`)
- Create: `apps/android/app/src/main/kotlin/dev/omni/pilot/members/{Standing.kt,StandingSection.kt,TimeField.kt,BookedChoice.kt,SeriesFormViewModel.kt,SeriesFormScreen.kt,StopSeriesModel.kt,StopSeriesDialog.kt}`
- Modify: `members/MemberPageViewModel.kt` (`StandingState`), `shell/Tabs.kt` (`STANDING`), `shell/AppRoot.kt`
- Test: `apps/android/app/src/test/kotlin/dev/omni/pilot/members/{StandingTest.kt,StandingSectionTest.kt,SeriesFormViewModelTest.kt,SeriesFormScreenTest.kt,StopSeriesModelTest.kt}`

**Interfaces:**
- **Consumes:** Task 1 standing endpoints, plan 27 `providers`, `appointmentTypes`; Task 3 gates and page.
- **Produces:**
  - `object Standing`:
    - `val GRID: List<String>`, 06:00 to 22:30 in 30-minute steps, 34 entries (D169);
    - `MIN_MINUTES = 15`, `MAX_MINUTES = 240`, `STEP_MINUTES = 15`;
    - `fun clampMinutes(n: Int): Int`;
    - `fun formatSlot(weekday: Int, localTime: String, minutes: Int, ctx: StringContext): String` ("יום א׳ 19:00 · 60 דקות");
    - `fun ownSkipKey(code: String?): String?` (`MEMBER_OVERLAP`, `TYPE_DISABLED`).
  - `StandingState(allowed: Boolean, profileId: String?, series: List<StandingSeries>?, fresh: Boolean, error: String?)`, read by `MemberPageViewModel` only when `gates.canStand`. It reads `providers()`, takes the assigned trainer's enabled trainer profile, then calls `standingSeries(profileId)`; with no profile the list is empty.
  - `TimeField(value: String?, onPick: (String) -> Unit, label: String, testTag: String)`.
  - `data class SlotRow(weekday: Int?, time: String?, minutes: Int?)`.
  - `SeriesFormState(member, types: List<AppointmentType>, typeId, rows: List<SlotRow>, booked: String /* keep|cancel */, reason, rowsError, reasonError, busy, error, result: SeriesWriteResult?, waiting: Boolean)`.
  - `SeriesFormViewModel(api, acting, memberId, seriesId: String?)` with `load()`, `setType`, `setWeekday(i, d)`, `setTime(i, t)`, `stepMinutes(i, delta)`, `addRow()`, `removeRow(i)`, `setBooked`, `setReason`, `save()`.
  - `StopSeriesModel(api, acting, profileId, series: () -> StandingSeries?, onConflict)` with `booked`, `reason`, `confirm()`, `result`, and `gone` (the series is missing or not `active`, and there is no result).
- **Rules** (ports of `StandingSection.tsx`, `SeriesForm.tsx`, `skipText.ts`, `client-core/standing.ts`; desktop `SeriesDialog.tsx:228` for the time; D188–D191, D219, D278):
  - **Section** (`section-standing`). Shown only for `canStand`.
    - Title `standing.title`; `standing.error` banner on a failed read; `standing.none` when empty.
    - Only the series naming this member (`member_id` or `partner_member_id`), active first.
    - Each is an `OmniCard` (`series-<id>`) with `standing.stopped` when not active, one `formatSlot` line per slot, and up to 5 skipped occurrences as `standing.skipped {date, reason}`. The reason is the own key in the member's form when `ownSkipKey` gives one, else `errorMessage`.
    - Active series get `series-edit-<id>` (opens `STANDING?series=`) and `series-stop-<id>` (danger, opens the stop window).
    - `standing-add` shows when `member.bookable`.
  - **Series form** (full screen).
    - No access shows `standing.noAccess` (member's form) and nothing else.
    - Editing waits for the stored series (`common.loading`), so early taps are not overwritten.
    - **Type** (`standing.type`). Chips of enabled `trainer_session` types, plus `couples_session` for a linked member (D219). An edit shows the fixed type name instead.
    - **Slots** (`standing.slots`). One bordered row per slot (`slot-<i>`), 1–14 rows, with title `standing.slotTitle {n}`.
      - Weekday chips `slot-<i>-day-<d>` (`appointments.weekdayShort.<d>`).
      - The `TimeField` (`slot-<i>-time`). It shows the time or "—"; a tap opens a centred `OmniDialog` titled `standing.startTime` with the `GRID` as a scrolling list. Each option (`time-<HH:mm>`) is at least 48 dp tall, the current one is marked, and the list opens scrolled to it. A tap picks and closes.
      - The duration: − and + steppers (`slot-<i>-minus` / `-plus`, labels `standing.minutesLess` / `standing.minutesMore`) around `standing.slotMinutes {n}`, starting at the type's `default_duration_minutes` clamped.
      - `slot-<i>-remove` when there is more than one row; `slot-add` (`standing.addSlot`), disabled at 14.
    - **Booked choice.** An edit shows the `BookedChoice` radio rows: `standing.bookedFuture` above `standing.keep` / `standing.keepExplain` (default) and `standing.cancelBooked` / `standing.cancelExplain`.
    - **Reason.** Optional for a trainer, required for a manager (`standing.managerReason`, viewer's form).
    - **Save** (`series-save`). A row missing a day or time shows `standing.rowsIncomplete` and sends nothing.
    - **Bodies.** Create: `{member_id, appointment_type_id, slots, reason?}`. Change: `{expected_version, slots, booked_future, reason?}` (PUT).
    - **After save.** The screen shows the summary (`series-summary`): `standing.summaryBooked {n}` or `summaryBookedOne`, `standing.summaryCancelled {n}` or `summaryCancelledOne` when any were cancelled, and each skipped date with its reason. `series-done` pops.
    - `VERSION_CONFLICT` reloads the series list and keeps the rows. `STANDING_SERIES_EXISTS`, `TRAINER_NOT_ASSIGNED`, `COUPLE_REQUIRED`, `INVALID_REQUEST` and `INVALID_LOCAL_TIME` show `errorMessage`.
  - **Stop window.**
    - Title `standing.stopTitle`.
    - `BookedChoice` (default keep); reason as in the form.
    - Confirm `standing.stopConfirm`.
    - The body: `{expected_version, booked_future, reason?}`.
    - The result shows `summaryCancelled{One}` and `stop-done`.
    - The window reads its series from the page's list by id. Once it is not active and there is no result, it closes.
  - **Every successful save or stop:** `MemberChanges.changed(member, partner?)`, plus `AppointmentChanges.changed(id)` for each booked occurrence's `appointment_id` and each `cancelled` id (the series id when there are none), so the calendar and Home refresh.
  - **New string**, flagged for the user's Hebrew review. `standing.startTime` is a neutral noun label that addresses nobody, so it takes one Hebrew form, `'שעת התחלה'`, and English `'Start time'`. If the review wants address forms, the slash form must avoid final-letter words.

- [ ] **Step 1: Write the failing tests:**
  - `StandingTest`:
    - `the grid runs 06:00 to 22:30 every 30 minutes` (34 entries);
    - `minutes are clamped to 15..240 in steps of 15`;
    - `weekday 0 is Sunday and the time is kept as sent`;
    - `own skip keys are MEMBER_OVERLAP and TYPE_DISABLED`.
  - `StandingSectionTest`:
    - `consultant and receptionist never call standing-series` (no request to `.../standing-series`);
    - `a trainer viewing another trainer's trainee neither`;
    - `a manager sees it`;
    - `lists only this member's series, active first, with skipped reasons in words`;
    - `an inactive member gets no add button`;
    - `a skipped overlap names a female member in the feminine`.
  - `SeriesFormViewModelTest`:
    - `creates with the type and slots, and a trainer may leave the reason empty` (body `slots: [{0,"19:00",75},{3,"06:30",60}]`);
    - `offers the couples type for a linked member with its default minutes`;
    - `a manager cannot save without a reason`;
    - `an incomplete row shows the line and sends nothing`;
    - `edit keeps booked sessions by default and sends cancel when chosen`;
    - `edit waits for the stored series`;
    - `saving a series refreshes the calendar and the page` (`AppointmentChanges.version` and `MemberChanges.version` both moved);
    - `the summary says one session booked for a single booking`.
  - `SeriesFormScreenTest`:
    - `the time field opens a centred list of half-hour times and picks one` (tap `slot-0-time`, the dialog shows `time-06:00`…`time-22:30`, tap `time-19:00`, the field reads 19:00);
    - `no access reads in the member's form`.
  - `StopSeriesModelTest`:
    - `keeps booked sessions by default`;
    - `cancels them when chosen and a manager needs a reason`;
    - `stop after a conflict sends the reloaded version` (3, then 4);
    - `stop closes when the series is no longer active`;
    - `the stop summary says one session cancelled`.
- [ ] **Step 2: Add the string** with the Edit tool, run `npx -y pnpm@12.4.1 strings:kotlin` and `npx -y pnpm@12.4.1 --filter @omni/strings test` (catalog parity).
- [ ] **Step 3: Run** the Kotlin tests. FAIL. **Step 4: Implement.** **Step 5: Run.** PASS; gate green.
- [ ] **Step 6: Commit** `feat(android): standing weekly times with the half-hour picker (D188-D191, D278)`.

### Task 9: Documentation, decisions and the walkthrough

**Files:**
- Modify: `docs/DECISIONS.md` (append D276–D278 rows byte-wise, CRLF, with a Python script saved by the Write tool), `docs/STATUS.md`, `docs/WORKLOG.md` (append), `apps/android/README.md` (the generator now reads tuples and non-discriminated unions)
- Create: `docs/walkthroughs/plan28/` screenshots (downscaled, as plan 27)

- [ ] **Step 1:** Append D276, D277 and D278 with the wording in **Spec** above. Each takes the source "Explicit user answer 2026-10-30" and the same columns as D275. Update STATUS: plan 28 built; next plan 28b, then plan 29. Update the README.
- [ ] **Step 2: Full gate:** `bash scripts/gate.sh`, `npx -y pnpm@12.4.1 test:desktop`, `bash scripts/android-gate.sh`. Quote the totals in the WORKLOG.
- [ ] **Step 3: Emulator walkthrough.**
  - **Setup:** local stack, `VERIFY_MODE=dev`, synthetic accounts only, `omni_pixel` (API 36). Each role passes once in Hebrew RTL and once in English LTR, in light and in dark (switch the device theme between passes). Do not run a full worker push pass: the local database holds live synthetic Expo tokens. Run the outbox step for the walkthrough branch only, as in plan 27.
  - **Member:** a staff-sent link request shows as a Home card. Decline opens the confirm window; back sends nothing. Confirm shows the feedback. The inbox notice's "Go to Home" opens Home.
  - **Trainer:**
    - The Members button opens their trainees; "All members" widens the list.
    - Their own trainee's page has no counselling, Book and standing times. Add a standing time: the time field opens the half-hour list. The summary shows booked and skipped occurrences, and the calendar shows the new sessions.
    - Edit with "cancel booked"; stop with "keep".
    - Another trainer's trainee: no Book, no standing times.
    - In an appointment detail the member's name opens the page.
  - **Consultant:**
    - Add a personal package with price and default expiry, and a couples package for a linked member.
    - Reassign the trainer of a linked member; the partner's page shows the new trainer.
    - Change the consultant.
    - Send a link request from the link screen, see the pending row, withdraw it through the confirm window.
    - Unlink a couple with future couples sessions: the message stays in the window.
  - **Receptionist:** only the counselling block. Add counselling and change the consultant. Record a desk confirm, then a desk decline, each through the window naming both members. Book a counselling meeting from the page (the assigned consultant is preset). Home shows the coming-soon line.
  - **Manager:** extend an expiry, then remove it (the detail shows no expiry). Stop a series with a required reason. Book a workout from the page (the member's trainer is preset). An inactive member's page has no Book and no add-standing.
  - **Recording:** PASS/FAIL per step in the WORKLOG with screenshots; the new string goes under open items for Hebrew review.
- [ ] **Step 4: Commit** `docs: plan 28 Android members and the member page built`. Push `feat/android-members` and open the PR stacked on `feat/android-appointments` (PR #41).
