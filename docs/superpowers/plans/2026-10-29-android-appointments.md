# Native Android app, plan 2: appointments core — Implementation Plan (plan 27)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The native Android app gains the appointments core: the member list (upcoming and history) with self-booking of the assigned trainer, the staff calendar in Day, Week, Month and List views with free time and tap-to-book, the staff booking form, the appointment detail with move, cancel, WhatsApp reminder and contact, Home's next appointment, and inbox and push taps that open an appointment. It also adds the D211 glass look on Android (blurred bars, centred pop-up windows and floating button, keeping the D143/D144 yellow accent).

**Architecture:**
- **Server (`apps/api`, `packages/api-contract`):** `GET /branches/:id/availability` adds `offered_starts`, the bookable start times the route already computes (`offeredStarts` over the free windows, filtered by funding and membership). Clients stop recomputing starts in Kotlin. The Expo and desktop apps keep `startsByDay` unchanged; the field is additive (D119).
- **Contract generation:** the plan 26 OpenAPI manifest gains the appointment, provider, type, member, availability, own-card and public-branch routes. `pnpm openapi:generate` and `pnpm openapi:kotlin` regenerate `openapi.json` and the Kotlin models; `Endpoints.kt` gains hand-written call functions; `ApiProblem` gains the overlap and consultant extras.
- **Calendar maths in Kotlin:** `packages/client-core` `time.ts`, `layout.ts`, `lanes.ts`, `group.ts` and `month.ts` (280 lines) are ported to `dev.omni.pilot.calendar` on `java.time` with `Asia/Jerusalem`. A TypeScript script runs the originals over fixed inputs (including both 2026/2027 clock changes) and writes a JSON vector file; Kotlin tests replay it. The file is committed with a drift check in the Android gate.
- **Look:** Haze 2.0.1 (`haze`, `haze-blur`) blurs the top bars, bottom navigation and floating button over the scrolling content. Centred pop-ups (D236) are Compose `Dialog`s whose window blurs what is behind it (API 31+ cross-window blur). One `GlassMode` decides blur, translucent or solid per device; the content itself stays opaque.
- **Screens:** package `dev.omni.pilot.appointments` (view models + screens), `dev.omni.pilot.calendar` (maths + the four views), `dev.omni.pilot.ui` (glass kit). ViewModels follow the inbox pattern (state `StateFlow`, `Mutex`, `errorRef`), are created through `AppServices.retained`, and are tested with `FakeApi`; screens with Robolectric Compose tests.

**Tech Stack:** as plan 26 (Kotlin 2.4.21, Compose BOM 2026.09.00 / ui 1.12.1 / material3 1.4.0, Navigation Compose 2.10.2, OkHttp 5.5.1, kotlinx-serialization 1.12.0, JUnit 4, Robolectric 4.17 on SDK 35, `FakeApi`) plus Haze 2.0.1 (`dev.chrisbanes.haze:haze`, `dev.chrisbanes.haze:haze-blur`; Apache-2.0; built against Kotlin 2.4.20 and Compose 1.12.1; checked on Maven Central 2026-10-29). TypeScript side: zod 4, Vitest, `tsx`.

**Spec:**
- Decisions: D239 (four views for every role, remembered per device, staff start on Day and members on List), D211 (glass on floating parts, solid buttons and cards with depth, content opaque, reduce-transparency/motion fallbacks), D236 (pop-ups as centred windows), D143/D144 (tokens, yellow never text on white), D210/D246 (personal colours: shown here, picking them is plan 28), D100–D104, D122, D123/D130 (who books, overlaps), D102 (member self-booking), D106/D112–D114 (published vs draft availability), D101/D115/D135 (credit and expiry), D108–D111 (notification taps), D119 (tolerant responses), D145 (every role in the app), D253/D267–D271 (Android stack and generation).
- New decisions committed with this plan (user answers of 2026-10-29): **D273** plan 27 scope (appointments core; plan 28 = member page, trainer hand-off, length change, couples booking, standing weekly times, colour picker, consultant assignment; plan 29 = branch tab, cards and editors); **D274** availability returns `offered_starts` (server computes starts; no Kotlin port of `offeredStarts`); **D275** Android glass: Haze backdrop blur on bars and floating button, window blur behind centred pop-ups, translucent fallback before Android 12 or when blur is off, solid when contrast is raised; yellow accent unchanged.
- Behaviour reference (the Expo files each Kotlin screen ports): `apps/mobile/src/calendar/CalendarScreen.tsx`, `WeekGrid.tsx`, `DayPane.tsx`, `MonthGrid.tsx`, `viewPref.ts`, `ViewSwitch.tsx`; `apps/mobile/src/appointments/MemberAppointments.tsx`, `AppointmentList.tsx`, `SelfBooking.tsx`, `StaffCalendar.tsx`, `DayTimeline.tsx`, `ProviderPicker.tsx`, `BookingForm.tsx`, `MemberSearch.tsx`, `OverlapSheet.tsx`, `OtherConsultantSheet.tsx`, `OverrideSheet.tsx`, `AppointmentDetail.tsx`, `MoveForm.tsx`, `CancelSheet.tsx`, `TimeChips.tsx`, `WeekStrip` (in `SelfBooking.tsx`), `NextAppointmentCard.tsx`, `colour.ts`, `queries.ts`; `apps/mobile/src/app/(tabs)/inbox/[id].tsx`, `home.tsx`; `apps/mobile/src/ui/Sheet.tsx`, `GlassSurface.tsx`, `GlassHeader.tsx`; `packages/client-core/src/{time,layout,lanes,group,month,slots}.ts`; `packages/api-client/src/client.ts:118-160, 436-485`.

## Global Constraints

- Everything in plan 26's Global Constraints still holds (build pins, generated files never hand-edited, tolerant responses with open enums as `@JvmInline value class`, header names, 30 s timeout, strings rules, D143 tokens, secrets, no live messages, `docs/DECISIONS.md` rows appended byte-wise).
- Every wall-clock read, day bucket and week uses `ZoneId.of("Asia/Jerusalem")`, never the device zone; weeks run Sunday to Saturday. Calendar requests longer than 744 hours are split at local midnights (`capRange`).
- Personal colour palette (from `packages/client-core/src/theme.ts`), light: `blue #2B8FD0`, `teal #00856A`, `violet #6A4BB5`, `orange #D55E00`, `berry #8E3A7E`, `graphite #5F6368`; dark: `blue #8FD0F5`, `teal #2FC9A0`, `violet #B39CF0`, `orange #F08A4B`, `berry #D38BC6`, `graphite #A8ADB3`. An unknown colour key draws as `graphite`. A block is a 16% tint of the swatch with a 4 dp bar on the leading edge; a cancelled block is `surface` with a dashed `muted` bar. Every block shows its type name as text (colour never carries meaning alone).
- Action visibility comes only from the server's `allowed_actions` (`move`, `cancel`, `contact`, `prepared_reminder`; `duration` is plan 28). Unknown actions are ignored. An unknown `status` draws as not cancelled.
- Every write sends one `Mutation` per user intent: the key is created when the confirm window opens and reused for every retry of that intent (network error, double tap); a changed choice (time, reason, override) makes a new key.
- Glass is only on floating parts: top bars, bottom navigation, the floating "+" button and the centred pop-up windows. Lists, calendars, cards and buttons are opaque. Text on glass uses `text` on a surface tint of at least 72% opacity; yellow is never text on white or on a light glass tint.
- Strings come from `packages/strings` keys that already exist for the Expo app; a key Android needs that does not exist is added to `packages/strings` (Hebrew in the three forms where it addresses the reader, English) and listed in the WORKLOG for Hebrew review. No hard-coded user-visible text.
- Out of scope (D273): couples booking (a couples appointment still lists, opens and reminds), duration change, trainer hand-off, the member page and Members button, the colour picker, consultant assignment (the booking form shows `CONSULTANT_REQUIRED` as text), the branch tab.

## Review Focus

1. **The autumn clock change (2026-10-25 and 2027-10-31, 25-hour days) and the spring one (2027-03-26).** An 09:00 appointment on those days must sit at 09:00 in Day and Week, the month that contains the autumn change (745 hours) must load in two requests, and no appointment may appear on two days or none. Vectors added to Task 3 (`dst days`), test added to Task 7 (`the October 2027 month asks in two ranges`).
2. **The chosen time is taken by someone else between the list and the confirm.** The member gets `SLOT_UNAVAILABLE`, `OUTSIDE_AVAILABILITY` or `PROVIDER_UNAVAILABLE` (staff also `SLOT_GONE`): the window closes, the time is cleared, the times reload, and the message shows; nothing is booked twice. Tests added to Task 6 (`a taken time clears the choice and reloads`) and Task 8 (`slot gone resets the time`).
3. **A double tap or a dropped connection on Confirm.** The retry reuses the same idempotency key, so the server answers once and one appointment exists. Tests added to Task 6 (`a retried booking reuses its key`) and Task 9 (`a retried cancel reuses its key`).
4. **Someone else changed the appointment while the detail was open (`VERSION_CONFLICT`).** Move and cancel reload the appointment, keep the typed reason and chosen time, and say why; they never resend with the stale version. Test added to Task 9 (`version conflict reloads and keeps the reason`).
5. **A newer API sends values this app does not know** (`allowed_actions: ["move","teleport"]`, `colour.key: "pink"`, `status: "no_show"`, `provider.kind: "physio"`). Everything decodes; the unknown action shows no button, the colour draws as graphite, the status draws as not cancelled. Tests added to Task 2 (`unknown appointment values decode`) and Task 5 (`unknown colour and status draw safely`).

---

### Task 1: Server returns the offered start times

**Files:**
- Modify: `packages/api-contract/src/appointments.ts:75-98` (add `OfferedStart`, `Availability.offered_starts`)
- Modify: `apps/api/src/routes/booking-read.ts:470-505`
- Test: `apps/api/test/availability-offered.test.ts` (new; follow the setup of the existing availability route tests, find them with `grep -l "/availability" apps/api/test`)

**Interfaces:**
- Produces: `OfferedStart = { starts_at: string; state: 'draft' | 'published_locked' (open); period_id: string; window_id?: string }`; `Availability.offered_starts: OfferedStart[]`, chronological, every start the response's `free_windows` can serve for `duration_minutes`, already filtered by notice, funding (`fundable`) and membership end (`withinMembership`).

- [ ] **Step 1: Write the failing tests** in `availability-offered.test.ts` against the local stack, with the existing fixture helpers:
  - `staff: offered_starts equals startsByDay over free_windows` — for a trainer with a draft and a published week, `res.offered_starts.map(s => s.starts_at)` equals the flattened `startsByDay(res.free_windows, res.duration_minutes, now)` values, and each `state` matches.
  - `member: offered_starts respects the notice and only funded dates` — a member whose package expires mid-range gets no start after the expiry date and none earlier than now + notice.
  - `move: the appointment's own time is offered with exclude_appointment_id`.
  - `no notice configured: offered_starts is empty`.
- [ ] **Step 2: Run** `npx -y pnpm@12.4.1 --filter @omni/api test -- availability-offered` — expect FAIL (`offered_starts` undefined).
- [ ] **Step 3: Implement.** Contract: `OfferedStart` as above (`state: open(['draft','published_locked'])`), `offered_starts: z.array(OfferedStart)` on `Availability`. Route: from `offered.filter(o => fundable(o.startsAt) && withinMembership(o.startsAt))` build `offered_starts` with `ts(o.startsAt)`, `o.window.state`, `o.window.periodId`, and `window_id` only when not null; the no-notice early return sends `offered_starts: []`.
- [ ] **Step 4: Run** the new tests, then `bash scripts/gate.sh` — expect green (Expo and desktop ignore the field).
- [ ] **Step 5: Commit** `feat(api): availability returns the offered start times (D274)`.

### Task 2: Appointment routes in the OpenAPI manifest, Kotlin models and call functions

**Files:**
- Modify: `packages/api-contract/src/openapi/manifest.ts` (components, bodies, routes), `packages/api-contract/test/openapi.test.ts`
- Generated (run, commit, never edit): `packages/api-contract/openapi.json`, `apps/android/app/src/main/kotlin/dev/omni/pilot/api/model/*.kt`
- Modify: `apps/android/app/src/main/kotlin/dev/omni/pilot/api/{Endpoints.kt,ApiProblem.kt,ApiClient.kt}`
- Test: `apps/android/app/src/test/kotlin/dev/omni/pilot/api/AppointmentEndpointsTest.kt` (new)

**Interfaces:**
- Consumes: Task 1 `OfferedStart`.
- Produces (manifest operationIds, each `branchRead`/`branchMutate` unless noted): `listAppointments` (GET `/branches/{branch_id}/appointments`, query `AppointmentListQuery`, list), `calendar` (GET `/branches/{branch_id}/calendar`, query `from`,`to`,`provider_staff_id?`, list), `getAppointment` (GET `.../appointments/{id}`), `bookAppointment` (POST `.../appointments`, body `BookBody`, status 201), `moveAppointment` (POST `.../appointments/{id}/move`, `MoveBody`), `cancelAppointment` (POST `.../appointments/{id}/cancel`, `CancelBody`), `appointmentContact` (GET `.../{id}/contact`), `preparedReminder` (GET `.../{id}/prepared-whatsapp-reminder`, query `language?`,`member_id?`), `appointmentTypes` (GET `/branches/{branch_id}/appointment-types`, list), `providers` (GET `/branches/{branch_id}/providers`, query `kind?`,`appointment_type_id?`,`member_id?`, list), `availability` (GET `/branches/{branch_id}/availability`, query as `booking-read.ts:274`), `members` (GET `/branches/{branch_id}/members`, query `search?`,`assigned_trainer_id?`,`active?`,`limit?`,`cursor?`, list), `getMember` (GET `/branches/{branch_id}/members/{id}`), `myCard` (GET `/branches/{branch_id}/me/card`, response `CardEnvelope = { card: StaffCard }`), `publicBranch` (GET `/public/branches/{branch_id}`, auth none, no acting role, response `BranchEnvelope = { branch: BranchInfo }`). Components added: `Appointment`, `AppointmentType`, `Provider`, `FreeWindow`, `OfferedStart`, `Availability`, `AppointmentContact`, `PreparedReminder`, `OverlapConflict`, `Member`, `MemberCredit`, `StaffCard`, `BranchInfo`, `CardEnvelope`, `BranchEnvelope`; bodies `BookBody`, `MoveBody`, `CancelBody`.
- Produces (Kotlin, `Endpoints.kt`, all `suspend fun ApiClient.…`): `appointments(branchId, role, q: AppointmentQuery): Paged<Appointment>`; `calendar(branchId, role, from: String, to: String, providerStaffId: String?): List<Appointment>` (follows `page.next_cursor` to the end); `appointment(branchId, role, id): Appointment`; `book(branchId, role, body: BookBody, m: Mutation): Appointment`; `moveAppointment(branchId, role, id, body: MoveBody, m): Appointment`; `cancelAppointment(branchId, role, id, body: CancelBody, m): Appointment`; `appointmentContact(branchId, role, id): AppointmentContact`; `preparedReminder(branchId, role, id, language: String, memberId: String?): PreparedReminder`; `appointmentTypes(branchId, role): List<AppointmentType>` (all pages); `providers(branchId, role, kind: String? = null, typeId: String? = null, memberId: String? = null): List<Provider>`; `availability(branchId, role, q: AvailabilityQuery): Availability`; `members(branchId, role, search: String?, assignedTrainerId: String?, cursor: String?): Paged<Member>`; `member(branchId, role, id): Member`; `myCard(branchId, role): StaffCard`; `publicBranch(branchId): BranchInfo`. `data class AppointmentQuery(view: String? = null, providerStaffId: String? = null, memberId: String? = null, limit: Int? = null, cursor: String? = null)`; `data class AvailabilityQuery(providerStaffId, appointmentTypeId, from, to, memberId: String? = null, durationMinutes: Int? = null, excludeAppointmentId: String? = null)`.
- Produces: `ApiProblem` gains `conflicts: List<OverlapConflict> = emptyList()`, `overlapConfirmation: String? = null`, `assignedConsultant: AssignedConsultant? = null` (`data class AssignedConsultant(staffId, displayName)`), parsed from the problem body keys `conflicts`, `overlap_confirmation`, `assigned_consultant` as `packages/api-client/src/client.ts:236-246` does.

- [ ] **Step 1: Write the failing TS test** in `openapi.test.ts`: `the appointment routes are in the document` — every operationId above exists with its method and path, `Availability.properties.offered_starts` exists, `Appointment.properties.allowed_actions.items` carries `x-open-enum`.
- [ ] **Step 2: Run** `npx -y pnpm@12.4.1 --filter @omni/api-contract test` — FAIL.
- [ ] **Step 3: Add the manifest entries**, then `npx -y pnpm@12.4.1 openapi:generate && npx -y pnpm@12.4.1 openapi:kotlin`. If the Kotlin generator rejects a shape (for example `AppointmentListQuery.limit` as string-or-number or `hours_revision` as number-or-string), fix the generator in `scripts/openapi/kotlin.mjs` to map a primitive union to `JsonPrimitive` and record it as a ruling; never hand-edit output.
- [ ] **Step 4: Write the failing Kotlin tests** in `AppointmentEndpointsTest.kt` (FakeApi):
  - `calendar follows the cursor to the end` — two pages, the result has both pages' rows, the second request carries `cursor`.
  - `book sends the acting role, the key and a strict body` — headers `x-acting-role: trainer`, `idempotency-key` = the Mutation's; body has no `member_id` key when null.
  - `an overlap problem carries its token and conflicts` — 409 body with `code`, `overlap_confirmation`, `conflicts[2]` → `ApiProblem.overlapConfirmation`, `conflicts.size == 2`.
  - `unknown appointment values decode` — an appointment JSON with `allowed_actions:["move","teleport"]`, `colour:{key:"pink",source:"default"}`, `status:"no_show"`, `provider.kind:"physio"`, and an extra key decodes; the values read back as their strings.
  - `publicBranch sends no acting role and no bearer` — assert the two headers are absent.
- [ ] **Step 5: Implement** `Endpoints.kt` and `ApiProblem` parsing; run `cd apps/android && ./gradlew testDebugUnitTest --tests '*AppointmentEndpointsTest*'` — PASS; then `bash scripts/android-gate.sh` (drift checks green).
- [ ] **Step 6: Commit** `feat(android): appointment routes in the contract and the Kotlin client`.

### Task 3: Calendar maths in Kotlin with parity vectors

**Files:**
- Create: `scripts/android/calendar-vectors.ts` (writes, and with `--check` compares, `apps/android/app/src/test/resources/calendar-vectors.json`)
- Create: `apps/android/app/src/main/kotlin/dev/omni/pilot/calendar/{JerusalemTime.kt,DayLayout.kt,Lanes.kt,Grouping.kt}`
- Test: `apps/android/app/src/test/kotlin/dev/omni/pilot/calendar/CalendarVectorsTest.kt`
- Modify: `scripts/android-gate.sh` (fourth drift check), root `package.json` (script `android:vectors`)

**Interfaces:**
- Produces (`object JerusalemTime`, `val ZONE = ZoneId.of("Asia/Jerusalem")`): `today(now: Instant = Instant.now()): LocalDate`; `localDate(iso: String): LocalDate`; `weekOf(d: LocalDate): List<LocalDate>` (Sunday first); `dayRange(d): Range`; `rangeOf(first, lastInclusive): Range`; `capRange(r: Range): List<Range>` (744 h); `minutesFromDayStart(iso, d): Double` (wall clock, as `time.ts:61`); `formatTime(iso): String` (`HH:mm`); `formatRange(startIso, endIso): String` (en dash). `data class Range(val from: String, val to: String)` with instants written as `Instant.toString()` (same text as Temporal's `Instant.toString()`).
- Produces: `data class LayoutItem(kind: Kind /* Appt, Free */, id: String, top: Float, height: Float, startsAt: String, endsAt: String, state: String?, appt: Appointment?)`; `data class DayLayout(items: List<LayoutItem>, hiddenBefore: Int, hiddenAfter: Int)`; `fun layoutDay(d: LocalDate, appts: List<Appointment>, free: List<FreeWindow>, startHour: Int, endHour: Int, pxPerHour: Float): DayLayout`; `data class Laned(item: LayoutItem, lane: Int, lanes: Int)`; `fun lanesOf(items: List<LayoutItem>, minHeight: Float = 0f): List<Laned>`; `fun groupByDay(appts: List<Appointment>): List<DayGroup>` (`DayGroup(day: LocalDate, items: List<Appointment>)`); `fun weeksOfMonth(year: Int, month: Int): List<List<LocalDate>>`; `fun startsByDay(offered: List<OfferedStart>): Map<LocalDate, List<OfferedStart>>` (groups the server's starts by Jerusalem date, order kept).

- [ ] **Step 1: Write the vector script.** It imports the client-core functions and writes `{ generatedBy, cases: { weekOf, dayRange, capRange, minutesFromDayStart, formatTime, layoutDay, lanesOf, groupByDay, weeksOfMonth } }`, each case `{ input, output }`. Fixed inputs (no `now`): dates 2026-10-24/25/26, 2027-03-25/26/27, 2027-10-30/31, 2026-12-31, 2027-01-01; months 2026-10, 2027-02, 2027-03, 2027-10; `capRange` of October 2027 (745 h, must give two ranges) and of November 2026; `layoutDay` over synthetic appointments that cross midnight, sit wholly before 06:00 and after 23:00, and straddle the span edge, with span 6–23 h and 48 and 64 px/hour; `lanesOf` with a chain of three overlaps, two touching blocks, and two 10-minute blocks with `minHeight` 32. `--check` regenerates in memory and exits 1 on any difference. First line of the JSON: `"generatedBy": "scripts/android/calendar-vectors.ts; do not edit"`.
- [ ] **Step 2: Run** `npx -y pnpm@12.4.1 android:vectors` and commit the JSON with the script.
- [ ] **Step 3: Write `CalendarVectorsTest.kt`**: one test per function (`weekOf vectors`, `dayRange vectors`, `capRange vectors`, `minutesFromDayStart vectors`, `formatTime vectors`, `layoutDay vectors`, `lanesOf vectors`, `groupByDay vectors`, `weeksOfMonth vectors`) and `dst days` (the 2026-10-25 and 2027-03-26 cases by name), each comparing every case exactly (floats with 1e-3 tolerance). Plus `startsByDay groups by Jerusalem date` (a start at `2026-10-29T21:30:00Z` is on 2026-10-29 local, one at `22:00Z` on 2026-10-30).
- [ ] **Step 4: Run** `./gradlew testDebugUnitTest --tests '*CalendarVectorsTest*'` — FAIL; implement the four files on `java.time` (`ZonedDateTime`, `LocalDateTime` wall arithmetic for `minutesFromDayStart`, `atStartOfDay(ZONE)` for midnights); run — PASS.
- [ ] **Step 5:** Add `npx -y tsx scripts/android/calendar-vectors.ts --check` to `scripts/android-gate.sh`; run the gate — green.
- [ ] **Step 6: Commit** `feat(android): calendar maths ported with parity vectors`.

### Task 4: Glass and depth kit

**Files:**
- Modify: `apps/android/gradle/libs.versions.toml`, `apps/android/app/build.gradle.kts` (Haze 2.0.1: `haze`, `haze-blur`)
- Create: `apps/android/app/src/main/kotlin/dev/omni/pilot/ui/glass/{GlassMode.kt,Glass.kt,GlassTopBar.kt,GlassNavigationBar.kt,GlassFab.kt,OmniDialog.kt}`, `apps/android/app/src/main/kotlin/dev/omni/pilot/ui/{OmniCard.kt,Pressable.kt,Segmented.kt}`, `apps/android/app/src/main/kotlin/dev/omni/pilot/ui/theme/Palette.kt`
- Modify: `apps/android/app/src/main/kotlin/dev/omni/pilot/shell/Tabs.kt` (bottom bar becomes `GlassNavigationBar`; the `Scaffold` content is the Haze source), `ui/Screen.kt` (title bar becomes `GlassTopBar`), `ui/Button.kt` (depth: 1 dp highlight, light shadow, press scale 0.97 unless motion is off)
- Test: `apps/android/app/src/test/kotlin/dev/omni/pilot/ui/glass/{GlassModeTest.kt,OmniDialogTest.kt}`, `apps/android/app/src/test/kotlin/dev/omni/pilot/ui/theme/PaletteTest.kt`

**Interfaces:**
- Produces: `enum class GlassMode { Blur, Translucent, Solid }`; `fun resolveGlassMode(sdk: Int, crossWindowBlurEnabled: Boolean, highContrast: Boolean): GlassMode` — `Solid` when `highContrast`; `Blur` when `sdk >= 31 && crossWindowBlurEnabled`; otherwise `Translucent`. `@Composable fun rememberGlassMode(): GlassMode` reads `Build.VERSION.SDK_INT`, `WindowManager.isCrossWindowBlurEnabled` (API 31+, with its listener so battery saver switches live), `AccessibilityManager.isHighContrastTextEnabled` (API 36+) or `UiModeManager.contrast >= 0.5f` (API 34+). `val LocalGlassMode`, `val LocalHazeState`. `fun motionEnabled(context): Boolean = ValueAnimator.areAnimatorsEnabled()`.
- Produces: `Modifier.glassSurface(shape: Shape): Modifier` — Blur: `hazeBlur` over `LocalHazeState` with tint `bg` at 72%, 1 dp `border` hairline; Translucent: `bg` at 94% + hairline; Solid: `surface` + hairline. `GlassTopBar(title: String, navigationIcon: (@Composable () -> Unit)? = null, actions: @Composable RowScope.() -> Unit = {})`. `GlassNavigationBar(content: @Composable RowScope.() -> Unit)`. `GlassFab(onClick, contentDescription: String, modifier)` — 56 dp, accent-yellow icon disc on a glass ring, `onAccent` icon. `OmniDialog(title: String, onDismiss: () -> Unit, modifier, showClose: Boolean = true, testTag: String = "dialog", content: @Composable ColumnScope.() -> Unit)` — Compose `Dialog` with `usePlatformDefaultWidth = false`, centred panel max 480 dp wide and 90% high, scrim black 40%, Blur mode sets the dialog window's `setBackgroundBlurRadius(24)` / `blurBehindRadius` (API 31+) and the panel uses `bg` at 82%; Translucent/Solid use the opaque panel. `OmniCard(onClick: (() -> Unit)?, modifier, content)` — solid `surface`, 12 dp corners, light shadow, press depth. `Segmented(options: List<Pair<String,String>>, selected: String, onSelect: (String) -> Unit, testTag: String)`. `object Palette { fun swatch(key: String, dark: Boolean): Color; const val BLOCK_TINT = 0.16f }`.

- [ ] **Step 1: Write the failing tests:**
  - `GlassModeTest`: `api 30 is translucent`, `api 31 with blur on is blur`, `api 31 with blur off (battery saver) is translucent`, `high contrast is always solid`.
  - `PaletteTest`: `light and dark swatches match client-core theme` (all 12 values from Global Constraints), `unknown key is graphite`.
  - `OmniDialogTest` (Robolectric): `title and close button show`, `close and back call onDismiss`, `content is centred and at most 480 dp wide` (assert bounds via `onNodeWithTag("dialog").getBoundsInRoot()` on a 600 dp-wide test window).
- [ ] **Step 2: Run** them — FAIL. Add Haze; open the AAR manifest of `haze-blur` 2.0.1 in the Gradle cache and record its `minSdkVersion`; if it is above 26, gate `hazeBlur` behind `sdk >= 31` (already true for Blur mode) and add `tools:overrideLibrary` only if Haze guards its own calls — otherwise stop and report.
- [ ] **Step 3: Implement** the kit and wire it into `Tabs.kt`, `Screen.kt`, `Button.kt`. Run the tests — PASS; run the existing screen tests — still PASS.
- [ ] **Step 4:** `bash scripts/android-gate.sh` — green; take one emulator screenshot of the Inbox tab in light and dark (API 35 image) to confirm the bars blur the list behind them; save under `docs/walkthroughs/plan27/`.
- [ ] **Step 5: Commit** `feat(android): glass bars, centred windows and depth (D211, D236, D275)`.

### Task 5: Appointments plumbing and the shared calendar views

**Files:**
- Create: `apps/android/app/src/main/kotlin/dev/omni/pilot/appointments/{ActingContext.kt,AppointmentChanges.kt,CalendarViewPref.kt,AppointmentBlock.kt,AppointmentRow.kt}`, `apps/android/app/src/main/kotlin/dev/omni/pilot/calendar/{DayTimeline.kt,WeekGrid.kt,MonthGrid.kt,ViewSwitch.kt}`
- Modify: `apps/android/app/src/main/kotlin/dev/omni/pilot/shell/{Prefs.kt,AppRoot.kt,Tabs.kt}`
- Test: `apps/android/app/src/test/kotlin/dev/omni/pilot/appointments/{ActingContextTest.kt,CalendarViewPrefTest.kt,AppointmentBlockTest.kt}`, `apps/android/app/src/test/kotlin/dev/omni/pilot/calendar/{DayTimelineTest.kt,MonthGridTest.kt}`

**Interfaces:**
- Consumes: Task 2 endpoints, Task 3 maths, Task 4 kit.
- Produces: `class ActingContext(api, branchId: String, role: ActingRole, me: Me)` with `val memberId: String?` (from `me.branches[branchId].member_id`), `suspend fun ownStaffId(): String?` (`myCard` once for trainer/consultant, cached; `null` for other roles or `NOT_FOUND`). `object AppointmentChanges { val events: SharedFlow<String>; fun changed(appointmentId: String) }` — every successful write emits; list, calendar, detail and Home view models refresh on it. `enum class CalendarView { day, week, month, list }`; `Prefs.calendarView(role: ActingRole): Flow<CalendarView?>`, `suspend fun setCalendarView(role, view)`; `fun defaultView(role) = if (role == member) list else day` (D239). Routes added in `Tabs.kt`: `APPOINTMENTS = "appointments"`, `APPOINTMENT = "appointments/{id}"`, `BOOK = "appointments/book?day={day}&start={start}&provider={provider}"`, `BOOK_SELF = "appointments/book-self"`, `MOVE = "appointments/{id}/move"`; `fun NavController.openAppointment(id: String)` switches to the Appointments tab and pushes `APPOINTMENT`.
- Produces composables: `AppointmentBlock(appt: Appointment, viewer: ActingRole, compact: Boolean, onClick)` (tint/bar from `Palette`, type name, time range, the other party's name: member sees provider, staff see member; cancelled marker; `historyTag` when `history`); `AppointmentRow(appt, viewer, onClick)` for lists; `DayTimeline(day: LocalDate, appts: List<Appointment>, free: List<FreeWindow>, pxPerHour = 64f, onAppointment: (String) -> Unit, onFree: ((FreeWindow) -> Unit)?)` — span 06:00–23:00, `layoutDay` then `lanesOf(minHeight = 28f)`, blocks under 28 dp drawn at 28 dp, free windows as dashed outlines with "+", `appointments.hiddenBefore/After` lines; `WeekGrid(week: List<LocalDate>, appts, pxPerHour = 48f, onDay: (LocalDate) -> Unit, onAppointment)` — 32 dp hour column, `lanesOf(minHeight = 32f)`, today's header marked; `MonthGrid(year, month, counts: Map<LocalDate, Int>, selected: LocalDate, onDay)` — weeks from `weeksOfMonth`, other-month days muted, a dot and `calendar.count`/`countOne` content description on days with appointments; `ViewSwitch(selected: CalendarView, onSelect)` on `Segmented` with `calendar.view.*`.

- [ ] **Step 1: Write the failing tests:**
  - `ActingContextTest`: `a member's id comes from me`, `a trainer's own staff id is read once`, `a receptionist has no own staff id and makes no card call`.
  - `CalendarViewPrefTest`: `first time staff get day and members get list`, `the choice is kept per role` (trainer → week does not change manager's).
  - `AppointmentBlockTest` (Robolectric): `member sees the provider name, staff see the member name`, `cancelled shows the cancelled tag`, `unknown colour and status draw safely` (colour `pink` → graphite bar colour via a test tag semantics property; status `no_show` → no cancelled tag).
  - `DayTimelineTest`: `an appointment at 09:00 on 2026-10-25 sits 3 hours below the top` (64 px/hour → top 192 dp), `two overlapping blocks sit side by side`, `appointments before 06:00 are counted in hiddenBefore text`, `tapping free time calls onFree`.
  - `MonthGridTest`: `October 2026 shows five weeks starting Sunday 27 September`, `tapping a day calls onDay with that date`.
- [ ] **Step 2: Run** — FAIL. **Step 3: Implement**; in `Tabs.kt` replace the Appointments placeholder with `AppointmentsTab(role)` that routes members to Task 6's screen and staff to Task 7's (stub composables until those tasks land). **Step 4: Run** — PASS; gate green.
- [ ] **Step 5: Commit** `feat(android): appointment blocks, calendar views and navigation`.

### Task 6: Member appointments and self-booking

**Files:**
- Create: `apps/android/app/src/main/kotlin/dev/omni/pilot/appointments/member/{MemberAppointmentsViewModel.kt,MemberAppointmentsScreen.kt,SelfBookingViewModel.kt,SelfBookingScreen.kt}`, `apps/android/app/src/main/kotlin/dev/omni/pilot/appointments/{WeekStrip.kt,TimeChips.kt}`
- Test: `apps/android/app/src/test/kotlin/dev/omni/pilot/appointments/member/{MemberAppointmentsViewModelTest.kt,SelfBookingViewModelTest.kt,SelfBookingScreenTest.kt}`

**Interfaces:**
- Consumes: Task 5 `ActingContext`, `AppointmentChanges`, views; Task 2 endpoints; Task 3 `startsByDay`.
- Produces: `MemberAppointmentsState(list: ListState /* upcoming|history, items, hasMore, loaded, busy, error */, member: Member?, trainerName: String?, branchWhatsapp: String?)`; `MemberAppointmentsViewModel.setList(view: String)`, `refresh()`, `loadMore()` (limit 50), `range(from: LocalDate, to: LocalDate)` for Day/Week/Month (`appointments` with `view=all` split by `capRange`). `SelfBookingState(days: List<LocalDate> /* today..+13 */, selectedDay, starts: Map<LocalDate, List<OfferedStart>>, chosen: OfferedStart?, eligibility, confirmOpen: Boolean, busy, error, done: Appointment?)`; `SelfBookingViewModel.load()`, `selectDay(d)`, `choose(s: OfferedStart)`, `openConfirm()`, `confirm()`, `dismissConfirm()`.
- Rules: the tab shows `appointments.workoutsLeft` from `member.credit.available`; a `bookWith` button when the member is bookable and has an assigned trainer; otherwise `appointments.noTrainer` and a `messageBranch` button only when the branch WhatsApp URL starts with `https://` (from `publicBranch(...).phones.whatsapp`); Day/Week/Month/List per D239 (no free time for members); List has `upcoming`/`history` (`appointments.empty.*`, `loadMore`). Self-booking: provider = `providers(kind=trainer, typeId=trainer_session type)` first entry; one `availability` call for today 00:00 to day 14 00:00 with no `member_id`; opens on the first day with a start (`booking.jumped` when it skipped); `eligibility.bookable == false` shows `errorMessage(reason_codes[0] ?: "NO_CREDIT")` and no times; the confirm `OmniDialog` shows `appointments.bookSummary` and `bookConfirm`; success emits `AppointmentChanges`, pops back and shows `feedback.booked`.

- [ ] **Step 1: Write the failing tests:**
  - `MemberAppointmentsViewModelTest`: `upcoming loads 50 and pages with the cursor`, `history switches the view`, `a change event refreshes`, `no trainer exposes the branch link only when it is https`.
  - `SelfBookingViewModelTest`: `asks availability for 14 days without member_id`, `opens on the first day with a start`, `not bookable shows the first reason and no times`, `confirm books with provider, type and start`, `a retried booking reuses its key` (first call `NetworkFailure`, second OK → both requests carry the same `idempotency-key`), `a taken time clears the choice and reloads` (book answers 409 `SLOT_UNAVAILABLE` → `chosen == null`, `confirmOpen == false`, a second availability request, `error` set), `self-booking overlap shows the message` (`MEMBER_SELF_BOOKING_OVERLAP` → error, no retry offered).
  - `SelfBookingScreenTest`: `chips show draft-free published times in HH:mm`, `confirm opens a centred window with the summary`.
- [ ] **Step 2: Run** — FAIL. **Step 3: Implement.** **Step 4: Run** — PASS; gate green.
- [ ] **Step 5: Commit** `feat(android): member appointments and self-booking`.

### Task 7: Staff calendar

**Files:**
- Create: `apps/android/app/src/main/kotlin/dev/omni/pilot/appointments/staff/{StaffCalendarViewModel.kt,StaffCalendarScreen.kt,ProviderPicker.kt}`
- Modify: `apps/android/app/src/main/kotlin/dev/omni/pilot/shell/Prefs.kt` (`calendarProvider(role): Flow<String?>`, `setCalendarProvider(role, id)`)
- Test: `apps/android/app/src/test/kotlin/dev/omni/pilot/appointments/staff/{StaffCalendarViewModelTest.kt,ProviderPickerTest.kt,StaffCalendarScreenTest.kt}`

**Interfaces:**
- Consumes: Task 5 views and context; Task 2 `calendar`, `availability`, `providers`, `appointmentTypes`.
- Produces: `fun providerChoices(role: ActingRole, providers: List<Provider>, ownStaffId: String?, branchId: String): List<Provider>` — trainer: only self (locked); consultant: self plus trainers; receptionist and manager: every provider with an enabled profile at the branch. `fun typesForRole(types: List<AppointmentType>, role: ActingRole, providerKind: String): List<AppointmentType>` — trainer: `trainer_session`; consultant: `trainer_session` when the provider is a trainer, `consultant_meeting` when it is themselves; receptionist: `consultant_meeting`; manager: the kind matching the provider; `couples_session` never (plan 28). `StaffCalendarState(view, selected: LocalDate, provider: Provider?, providers, appts: List<Appointment>, free: List<FreeWindow>, offered: List<OfferedStart>, loading, error)`; `StaffCalendarViewModel.setView`, `select(day)`, `prev()`, `next()` (by view: day/week/month), `setProvider(id)`, `refresh()`.
- Rules: one shared selected date across views; Week and Month tapping a day opens Day without changing the remembered view; Day loads the week's `calendar` once and `availability` for the selected day with the provider's first enabled type for this role (free time only when that type exists); Month asks only its own days, split by `capRange`; List shows `upcoming` for the provider (`appointments` with `provider_staff_id`, paged). Tapping free time opens `BOOK` with `day`, the first offered start inside that window and the provider; the `GlassFab` opens `BOOK` with the selected day and provider and shows only when `typesForRole` is not empty. Provider choice is remembered per role in `Prefs` (`calendarProvider(role)`).

- [ ] **Step 1: Write the failing tests:**
  - `ProviderPickerTest`: one test per role rule above, and `couples is never offered`.
  - `StaffCalendarViewModelTest`: `staff start on day`, `day asks the week's calendar and the day's availability`, `the October 2027 month asks in two ranges` (two `calendar` requests whose `from`/`to` meet at a local midnight), `tapping a week day opens day and keeps the remembered view`, `next in month view moves one month`, `a change event refreshes`, `a trainer cannot pick another provider`.
  - `StaffCalendarScreenTest`: `free time opens booking at its first offered start` (navigation argument asserted), `the plus button is hidden for a receptionist without consultant meetings`.
- [ ] **Step 2: Run** — FAIL. **Step 3: Implement.** **Step 4: Run** — PASS; gate green.
- [ ] **Step 5: Commit** `feat(android): staff calendar in four views with free time`.

### Task 8: Staff booking form

**Files:**
- Create: `apps/android/app/src/main/kotlin/dev/omni/pilot/appointments/staff/{BookingViewModel.kt,BookingScreen.kt,MemberSearch.kt}`
- Test: `apps/android/app/src/test/kotlin/dev/omni/pilot/appointments/staff/{BookingViewModelTest.kt,BookingScreenTest.kt}`

**Interfaces:**
- Consumes: Task 7 `providerChoices`, `typesForRole`; Task 6 `WeekStrip`, `TimeChips`; Task 2 endpoints and `ApiProblem` extras.
- Produces: `BookingState(type, provider, member: Member?, search: String, results: List<Member>, day, starts, chosen, credit: MemberCredit?, confirm: ConfirmStep? /* Summary, Overlap(conflicts, token), OtherConsultant(name), Override */, overrideReason: String, busy, error, done)`; `BookingViewModel(args: BookArgs(day: LocalDate?, start: String?, provider: String?))` with `setType`, `setProvider`, `search(text)` (debounced 300 ms, `members(search, assignedTrainerId = provider when type is trainer_session)`), `pickMember`, `selectDay`, `choose`, `openConfirm`, `confirm()`, `confirmOverlap()`, `confirmOtherConsultant()`, `setOverrideReason`, `confirmOverride()`.
- Rules (port of `BookingForm.tsx`): availability with `member_id` once a member is picked (provider-only before); chips show drafts with the draft marker; the member's credit line for the type (`workoutsLeft` / `member.counsellingLeft`); a non-manager facing zero credit sees `errorMessage("NO_CREDIT")`; `MEMBER_OVERLAP_CONFIRMATION_REQUIRED` → Overlap window listing conflicts (`appointments.overlapTitle/Body/Confirm`), confirm resends with `overlap_confirmation = token` and a new key; `CONSULTANT_CONFIRMATION_REQUIRED` → `booking.otherConsultant*` window naming `assignedConsultant`, confirm resends with `other_consultant_confirmed = true`; `NO_CREDIT` / `PARTNER_NO_CREDIT` for a manager → Override window (`appointments.overrideOffer` or `overrideOfferCounselling`, reason 1–500 chars) resending with `credit_override.reason`; `SLOT_GONE`, `SLOT_UNAVAILABLE`, `OUTSIDE_AVAILABILITY` → clear the time, close, reload; `CONSULTANT_REQUIRED` → message only (assignment is plan 28). Success emits `AppointmentChanges`, returns to the calendar on the booked day, `feedback.booked`.

- [ ] **Step 1: Write the failing tests** (`BookingViewModelTest`): `a trainer session searches only the trainer's trainees`, `availability includes member_id once a member is picked`, `overlap asks and resends with the token`, `other consultant asks and resends with the flag`, `a manager at zero credit is offered the override and sends the reason`, `a trainer at zero credit sees NO_CREDIT and no override`, `slot gone resets the time`, `consultant required shows the message`, `the overlap resend uses a new key, a network retry the same key`. `BookingScreenTest`: `preset day, start and provider from the free-time tap are selected`.
- [ ] **Step 2: Run** — FAIL. **Step 3: Implement.** **Step 4: Run** — PASS; gate green.
- [ ] **Step 5: Commit** `feat(android): staff booking with overlap, consultant and override confirmations`.

### Task 9: Appointment detail, move, cancel, reminder and contact

**Files:**
- Create: `apps/android/app/src/main/kotlin/dev/omni/pilot/appointments/detail/{AppointmentDetailViewModel.kt,AppointmentDetailScreen.kt,MoveViewModel.kt,MoveScreen.kt,CancelDialog.kt,ExternalLinks.kt}`
- Test: `apps/android/app/src/test/kotlin/dev/omni/pilot/appointments/detail/{AppointmentDetailViewModelTest.kt,MoveViewModelTest.kt,AppointmentDetailScreenTest.kt}`

**Interfaces:**
- Consumes: Task 2 endpoints; Task 5 context and `AppointmentChanges`; Task 6 chips.
- Produces: `sealed interface DetailState { Loading; Loaded(appt, viewer); Gone; Failed(error) }`; `AppointmentDetailViewModel(id)`: `load()`, `cancel(reason: String, returnCredit: Boolean)`, `reminder(memberId: String?)`, `contact()`, with `val links: SharedFlow<String>` (URLs to open). `fun interface ExternalLinks { fun open(url: String): Boolean }` (real one: `Intent.ACTION_VIEW`, `false` when no app handles it → `appointments.whatsappMissing` banner; add that key if absent). `MoveViewModel(id)`: `load()`, `selectDay`, `choose`, `setReason`, `openConfirm()`, `confirm()`, `confirmOverlap()`.
- Rules (ports of `AppointmentDetail.tsx`, `MoveForm.tsx`, `CancelSheet.tsx`): fields shown: type, date, time range, provider, staff-only member (and partner name for couples), credit line (`appointments.credit.package|returned|override|expired`), `outsideHours` for staff, cancel reason; buttons only from `allowed_actions`: `move` → MOVE screen, `cancel` → `CancelDialog` (reason required 1–500 trimmed, `return_credit` switch default on and shown only for a funded workout or funded counselling meeting, danger button is the confirmation, body `{expected_version, confirmed: true, reason, return_credit?}`), `prepared_reminder` → `preparedReminder(language = the UI language, memberId = chosen member for a couples appointment, asked in an `OmniDialog` with both names, else null)` then open `whatsapp_url` and show `appointments.reminderOpened` (opening is not delivery), `contact` → `appointmentContact` then open `whatsapp_url` (`messageTrainer` / `messageBranch` label by `destination`). Move: `availability` with `exclude_appointment_id`, `duration_minutes` = the appointment's and no `member_id`; reason required; body `{starts_at, expected_version, confirmed: true, reason}`; overlap as in Task 8. `VERSION_CONFLICT` on move or cancel reloads the appointment, keeps reason and chosen time, shows `errorMessage("VERSION_CONFLICT")`. `NOT_FOUND` → `Gone` (`inbox.gone`). Success emits `AppointmentChanges` and shows `feedback.moved` / `feedback.cancelled`.

- [ ] **Step 1: Write the failing tests:**
  - `AppointmentDetailViewModelTest`: `buttons follow allowed_actions only` (`["move","teleport"]` → move only), `cancel sends version, confirmed and reason`, `a retried cancel reuses its key`, `version conflict reloads and keeps the reason`, `reminder for a couple asks which member and sends member_id`, `reminder opens the url and says it was opened`, `no WhatsApp app shows the missing banner`, `not found is gone`.
  - `MoveViewModelTest`: `availability excludes the appointment itself`, `reason is required`, `version conflict reloads and keeps the reason and time`, `overlap asks and resends with the token`.
  - `AppointmentDetailScreenTest`: `a member sees contact but no move or cancel`, `the return switch is hidden for a manager-override session`.
- [ ] **Step 2: Run** — FAIL. **Step 3: Implement.** **Step 4: Run** — PASS; gate green.
- [ ] **Step 5: Commit** `feat(android): appointment detail with move, cancel, reminder and contact`.

### Task 10: Home next appointment, inbox and push into an appointment

**Files:**
- Create: `apps/android/app/src/main/kotlin/dev/omni/pilot/home/{HomeViewModel.kt,HomeScreen.kt}`
- Modify: `apps/android/app/src/main/kotlin/dev/omni/pilot/shell/Tabs.kt` (Home placeholder → `HomeScreen`; push tap with an appointment target), `inbox/InboxDetailScreen.kt` (target button), `inbox/NotificationTap.kt` (carry `targetKind`, `targetId` from the push data keys `target_kind`, `target_id`), the FCM message handler that builds `NotificationTap`
- Test: `apps/android/app/src/test/kotlin/dev/omni/pilot/home/HomeViewModelTest.kt`, `apps/android/app/src/test/kotlin/dev/omni/pilot/inbox/InboxDetailScreenTest.kt` (extend), `apps/android/app/src/test/kotlin/dev/omni/pilot/inbox/NotificationTapTest.kt` (extend or create)

**Interfaces:**
- Consumes: Task 5 `openAppointment`, `ActingContext`, `AppointmentChanges`.
- Produces: `HomeState(next: Appointment?, loaded, error)`; `HomeViewModel.refresh()` — members: `appointments(view=upcoming, limit=1)`; trainer/consultant: the same with `provider_staff_id = ownStaffId`; other roles make no call and show no card. `NotificationTap(notificationId, branchId, targetKind: String?, targetId: String?)`.
- Rules: the card (`home.nextTitle`, date, range, type, the other party) is an `OmniCard` that opens the appointment; `appointments.empty.upcoming` when there is none; the inbox detail shows `appointments.openFromInbox` for `target.kind == "appointment"` and opens it; a push tap marks read as today and then, for an appointment target, opens the appointment (whose `NOT_FOUND` shows `inbox.gone`); other target kinds keep today's inbox behaviour.

- [ ] **Step 1: Write the failing tests:** `HomeViewModelTest`: `a member asks for one upcoming`, `a trainer asks with their own staff id`, `a receptionist makes no call`, `a change event refreshes`. `InboxDetailScreenTest`: `an appointment target shows the open button and opens it`, `a member target shows no button`. `NotificationTapTest`: `push data with an appointment target opens the appointment after the read`, `a tap for an appointment the account cannot read shows inbox.gone`.
- [ ] **Step 2: Run** — FAIL. **Step 3: Implement.** **Step 4: Run** — PASS; gate green.
- [ ] **Step 5: Commit** `feat(android): home next appointment and appointment targets from inbox and push`.

### Task 11: Documentation, decisions and the walkthrough

**Files:**
- Modify: `docs/DECISIONS.md` (append D273–D275 rows byte-wise), `docs/STATUS.md`, `docs/WORKLOG.md` (append), `apps/android/README.md`, `docs/pilot/DATA_MODEL_AND_API.md` or `docs/API.md` (whichever documents the availability response: add `offered_starts`)
- Create: `docs/walkthroughs/plan27/` screenshots

- [ ] **Step 1:** Append D273, D274, D275 with the wording in **Spec** above (source: explicit user answers 2026-10-29; D275 adds "user: 'can we a do glass look but while still using the same accent'"). Update STATUS (plan 27 built, plan 28 next) and the README (Haze, vector drift check).
- [ ] **Step 2: Full gate:** `bash scripts/gate.sh`, `npx -y pnpm@12.4.1 test:desktop`, `bash scripts/android-gate.sh` — quote the totals in the WORKLOG.
- [ ] **Step 3: Emulator walkthrough** on the local stack (`VERIFY_MODE=dev`, synthetic accounts only, API 35 image; one pass on an API 30 image for the translucent fallback): member lists, Week and Month, self-books a published time, sees it on Home; trainer sees free time on Day, books a trainee from a free block, moves it with a reason, sends the prepared reminder (WhatsApp is not installed on the emulator: expect the missing banner) and cancels with the return switch; manager books at zero credit with an override; an inbox item opens its appointment; dark mode and Hebrew RTL on each screen; glass bars blur on API 35, translucent on API 30. Record PASS/FAIL per step in the WORKLOG with screenshots.
- [ ] **Step 4: Commit** `docs: plan 27 Android appointments core built`, push `feat/android-appointments`, open the PR stacked on `feat/android-foundation` (#39).
