# Android members, part 2: hand-off, length, colours, couples booking (plan 28b)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The native Android app gains the five features plan 28 left out (D276): trainer hand-off, changing an appointment's length, private appointment colours (per appointment from the detail and per type from Account), couples booking for staff and for a linked member's self-booking, and the consultant-required banner on the booking form that opens plan 28's consultant window.

**Architecture:**
- **No server change.** Every route exists: `POST /branches/{branch_id}/appointments/{id}/move` (with `provider_staff_id`), `PATCH /branches/{branch_id}/appointments/{id}/duration`, `GET /me/colours`, `PUT /me/colours/types/{id}`, `PUT /appointments/{id}/my-colour`.
- **Contract generation (Task 1):** the OpenAPI manifest gains the four routes it lacks (move is there). The two PUTs answer 204 with no body, so `build.ts` gains a fourth response kind `'none'`. The appointment's inline colour object becomes a shared component so the Kotlin generator does not rename the existing `Key` enum. The generator itself does not change; generated output is never hand-edited.
- **Hand-off reuses Move.** `MoveViewModel`/`MoveScreen` take a `MoveMode` (`Time` or `Handoff`), so the key, version-conflict, slot-gone and overlap logic stays in one place and the layout matches Move (D279). Hand-off mode adds a trainer step first, reads the target trainer's times (published only, no `exclude_appointment_id`, no member), probes 30 days to open the first week with a published time, and sends `provider_staff_id`.
- **Length** is a small window model (`DurationModel`) hosted by the detail view model, following plan 28's `AssignModel` pattern (`Submission` on the app scope).
- **Colours:** one shared `ColourWindow` composable serves the detail row and the new Account screen `AppointmentColoursScreen`. Colour writes go through `ApiClient.unit("PUT")` with an explicit `JsonObject` body so `"colour_key": null` reaches the server; no acting role is sent. After a write `AppointmentChanges` bumps its version; a per-type change uses a new `changedAll()`, which the detail's `watch()` also hears.
- **Couples booking** extends `typesForRole`, `BookingViewModel` and `SelfBookingViewModel` along Expo's `BookingForm.tsx` and `SelfBooking.tsx`. The body still sends one `member_id`.
- **Consultant banner:** `BookingViewModel` hosts plan 28's `ConsultantModel`/`ConsultantDialog`.

**Tech Stack:** as plan 28 (Kotlin 2.4.21, Compose BOM 2026.09.00, Navigation Compose 2.10.2, OkHttp 5.5.1, kotlinx-serialization 1.12.0, JUnit 4, Robolectric 4.17 on SDK 35, `FakeApi`). TypeScript side: zod 4, Vitest, `tsx`, Node for `kotlin.mjs`.

**Spec:**
- Decisions: D136 (hand-off: confirm first; member and both trainers notified; the assigned trainer stays); D168, D141 (length: provider and managers; after the start a manager only); D210, D246 (colours are private, change no version, notify nobody; precedence appointment → type → kind default; fixed defaults trainer blue, couples teal, counselling berry; a pick applies at once, no feedback); D224 (a couple shares a trainer); D236, D237, D238 (centred windows; active buttons with a red line; first free week); D245 (assigned consultant); D276–D278 (plan 28).
- New decisions committed with this plan (user answers of 2026-10-31):
  - **D279 Hand-off** is a full screen with the layout of the Android Move screen: trainer choice, the week of times, the reason, then the centred confirm window. Entry in the appointment detail. Gate (client-side, as Expo): `(trainer || manager) && provider.kind == trainer && allowed_actions has move`. Sent through the move route with `provider_staff_id`.
  - **D280 Length change** is a centred window: a −15/+15 stepper clamped to 15–240, the new end time, a reason, then confirm. Gate: `allowed_actions` has `duration`. `PATCH .../duration` with `DurationBody`.
  - **D281 Colours, both levels.** Per appointment: a colour row in the detail below the colour bar opens a centred window with "default" plus the six colours as radio rows. Per type: an "Appointment colours" screen from Account. `colour_key: null` clears and is sent as an explicit JSON null. After a change the calendar and the detail redraw.
  - **D282 Couples booking for staff and members.** Staff: the booking form offers the couples type wherever Expo's `typesForRole` does (on Android: for a trainer provider); unlinked members are listed disabled with the reason; switching types drops an unlinked pick and keeps a linked one; the couples count shows beside workouts; the body sends the one `member_id` and no partner field. Member: self-booking offers the couples types to a linked member.
  - The consultant-required banner is in D276's scope and needs no new decision.
- Behaviour reference:
  - Expo: `apps/mobile/src/appointments/{HandoffForm,DurationSheet,ColourSheet,AppointmentDetail,BookingForm,SelfBooking,MemberSearch}.tsx`, `apps/mobile/src/appointments/colour.ts`, `apps/mobile/src/account/AppointmentColours.tsx`, `apps/mobile/src/app/(tabs)/account.tsx:184`, `apps/mobile/src/app/colours.tsx`.
  - Expo tests are the behaviour spec: `apps/mobile/test/appointments/{handoff,duration,colourSheet,bookingForm,selfBooking}.test.tsx`, `colour.test.ts`, `apps/mobile/test/account/appointmentColours.test.tsx`.
  - Desktop: `apps/desktop/src/renderer/appointments/{HandoffDialog,DurationDialog,BookDialog}.tsx`, `account/AppointmentColours.tsx`.

**Rulings made while planning (assistant, open to the user's change):**
1. The length window's confirm stays disabled until the length changes (as Expo `DurationSheet.tsx`). D237 keeps reason and pick buttons active; an unchanged length is neither, and an active button would need a new string.
2. Only hand-off gets the first-free-week jump (`booking.jumped` / `booking.noneSoon`, as Expo's hand-off). Move and staff Booking stay as plan 27 built them.
3. Success feedback is the key only: hand-off names the new trainer (`feedback.handedOff {name}`); length shows `feedback.duration`. Expo's date-and-time lines are not ported (Android `Feedback` has no helper for them, as plan 27's move and booking).
4. The colour window uses radio rows (one ≥48 dp row per choice, announced as a radio button), not Expo's 3×2 grid. A pick shows no feedback (D246); a failure shows the screen's error banner.
5. After a consultant is assigned from the booking form, the chosen provider stays (Expo only re-reads the member, `BookingForm.tsx:579-586`); booking with another consultant then goes through the existing other-consultant window.
6. Couples is offered by the provider's kind, not the role: Android picks the provider first, so a trainer provider unlocks couples. The staff calendar keeps solo types; couples is never the default type.
7. The two colour PUTs still send an idempotency key (`ApiClient` adds one to every non-GET; the routes ignore it). Changing `ApiClient` is out of scope.
8. Self-booking reads the member's own record first (the existing own-member read in `readWorkouts`); if it fails, the member gets workout types only, as Expo.

## Global Constraints

- Everything in plan 26's, 27's and 28's Global Constraints still holds: build pins; generated files never hand-edited; open enums as value classes; `Asia/Jerusalem`; one `Mutation` per intent (key made when the window opens, reused on retry, new after any server answer or a changed input); after `VERSION_CONFLICT` reload, keep the input, resend only on the next press; role gates only hide what the server refuses; D237 red lines; strings only from `packages/strings`; LTR-isolated times; plan 27/28 test pitfalls; the commit procedure; `DECISIONS.md` rows appended byte-wise, CRLF.
- **Strings.** No new string. Every key used exists in `packages/strings/src/catalog.en.ts`: `handoff.*`, `feedback.handedOff`, `reassign.pickRequired`, `duration.*`, `feedback.duration`, `standing.minutesLess/minutesMore/slotMinutes`, `colour.*`, `colours.*`, `couples.notLinked`, `booking.memberNotCouple`, `booking.memberNotTrainee`, `booking.jumped`, `booking.noneSoon`, `member.couplesLeft`, `appointments.memberInactive`, `booking.chooseConsultant`, and `CONSULTANT_REQUIRED` in `errors.ts`. A task that finds one missing adds it with the Edit tool and lists it in the WORKLOG for Hebrew review.
- **Colour writes:** no branch and no acting-role header; the body is a hand-built `JsonObject` (as `extendPackageExpiry`); success is any 2xx; no `Feedback.show` on success (D246); failure shows the screen's error banner. No colour source ever reads `AppointmentType.color` or a colour snapshot: the server resolves precedence into `appt.colour`.
- **Hand-off reads:** availability for the target trainer only, never with `member_id` or `exclude_appointment_id`; only `published_locked` starts are offered.
- **Couples:** the staff calendar's free-time booking keeps solo types (`typesForRole(..., couples = false)`); a couples type is never the default type; no request body carries a partner id.
- **Member role:** never calls a staff members route (list or search) or `providers(kind = "consultant")`. Its one member read is its own record (`GET /branches/{b}/members/{acting.memberId}`, which `SelfBookingViewModel.readWorkouts` already makes).
- **Routes:** `appointments/{id}/handoff` sits under the `appointments` stack, so a role switch clears it. `account/colours` sits under Account, so the tab stays selected (`substringBefore('/')`) and survives a role switch (colours belong to the account).
- **Contract tests** run with `npx vitest run packages/api-contract` (the `pnpm --filter @omni/api-contract test` form runs nothing).
- **Out of scope:** the first-free-week jump on Move and staff Booking; date-and-time feedback lines; any colour feedback window; the desk Home and the branch tab (plan 29).

## Review Focus

1. **Hand-off shares Move's write discipline without leaking Move's reads.** One key per intent, reused on a network retry; slot-gone clears the time and rereads; the overlap token resends with a new key; `VERSION_CONFLICT` rereads and closes when `Handoff` is no longer offered; availability goes to the target trainer with no exclude and no member; draft starts are never offered. Tests (Task 3): `handoff asks the new trainer without member or exclude`, `handoff offers published starts only`, `handoff network retry reuses the key`, `handoff OUTSIDE_AVAILABILITY clears the time and rereads`, `handoff conflict closes when handoff is no longer allowed`, `move mode still sends exclude and no provider`.
2. **Resetting a colour reaches the server as an explicit null, with no acting role.** Tests: Task 1 (`setAppointmentColour null sends colour_key null`, `colour writes send no acting role and no branch`), Task 5 (`default sends null`).
3. **A colour change refreshes the calendar and the detail and shows no feedback (D246); a per-type change reaches an open detail of another appointment.** Tests: Task 5 (`a pick bumps the appointment version and shows no feedback`, `a failed pick shows the error and keeps the colour`), Task 6 (`a type pick refreshes an open detail`, `a type pick shows no feedback`).
4. **Couples leaks** (calendar offers couples, a couples default, a consultant provider offers couples, an unlinked member is pickable, a linked pick is dropped, a partner field in the body, an unlinked member offered couples on self-booking). Tests: Task 7 (`calendar types never include couples`, `couples is never the default type`, `a consultant provider gets no couples type`, `unlinked members are disabled with the reason`, `switching to couples drops an unlinked pick and keeps a linked one`, `couples body sends one member_id`, `an unlinked member is not offered couples`).
5. **The consultant banner and the member role.** After the window assigns a consultant the form re-reads the member, so the banner goes and the next booking sends the new version; the member role never calls a members list, a members search or the consultant providers. Tests: Task 8 (`after assigning, the member is read again and the banner goes`), Task 7 (`self-booking reads only its own member`).

---

### Task 1: Duration and colour routes in the contract and the Kotlin client

**Files:**
- Modify: `packages/api-contract/src/openapi/manifest.ts`, `packages/api-contract/src/openapi/build.ts` (the `'none'` response kind), `packages/api-contract/test/openapi.test.ts`
- Generated (run, commit, never edit): `packages/api-contract/openapi.json`, `apps/android/app/src/main/kotlin/dev/omni/pilot/api/model/*.kt`
- Modify: `apps/android/app/src/main/kotlin/dev/omni/pilot/api/Endpoints.kt`
- Test: `apps/android/app/src/test/kotlin/dev/omni/pilot/api/ColourEndpointsTest.kt` (new), `apps/android/app/src/test/kotlin/dev/omni/pilot/api/ModelsTest.kt` (extend)

**Interfaces:**
- Produces (manifest):
  - `changeDuration`: PATCH `/branches/{branch_id}/appointments/{id}/duration`, `branchMutate`, body `DurationBody`, response `one` `Appointment`.
  - `myColours`: GET `/me/colours`, `read`, response `one` `MyColours`.
  - `setTypeColour`: PUT `/me/colours/types/{id}`, bearer only (`actingRole: false`, `idempotent: false`) as a new preset `meWrite`, body `SetColourBody`, response `{ kind: 'none' }`.
  - `setAppointmentColour`: PUT `/appointments/{id}/my-colour`, same preset, body and response.
- Produces (components): `AppointmentColour` (the open document object `{ key: openString(COLOUR_KEYS), source: openString([...]) }`), now referenced by `Appointment.colour` instead of inlined; `TypeColour` (`appointment_type_id`, `kind`, `name_he`, `name_en`, `colour: $ref AppointmentColour`; named so it cannot collide with `AppointmentType`); `MyColours` (`types: TypeColour[]`); `DurationBody`; `SetColourBody`.
- Produces (`build.ts`): `Route.response` widens to `{ kind: 'one' | 'list' | 'array'; schema } | { kind: 'none' }`; `'none'` emits `responses: { '<status ?? 204>': { description: 'No content' } }` with no content.
- Produces (Kotlin, `Endpoints.kt`):
  - `suspend fun ApiClient.changeDuration(branchId: String, role: ActingRole, id: String, body: DurationBody, mutation: Mutation): Appointment`
  - `suspend fun ApiClient.myColours(): MyColours`
  - `suspend fun ApiClient.setTypeColour(typeId: String, key: Key?)`
  - `suspend fun ApiClient.setAppointmentColour(appointmentId: String, key: Key?)`
  - The two setters call `unit("PUT", path, buildJsonObject { put("colour_key", key?.value?.let(::JsonPrimitive) ?: JsonNull) }, JsonObject.serializer())` (`ApiClient.kt:85`: `role` and `mutation` default to null, and `execute` adds a fresh idempotency key to every non-GET, ruling 7). `myColours` is `one("GET", "/me/colours", MyColours.serializer())`, as `me()`.
- Consumes: `DurationBody`, `SetColourBody`, `MyColoursResponseSchema` from `packages/api-contract/src/{appointments,colours}.ts`. If the document version needs the open `key`, use a document-side `MyColours` schema like `AppointmentDocument`.

- [ ] **Step 1: Failing contract tests** in `openapi.test.ts`: `changeDuration is a branch mutation returning Appointment`; `colour PUTs have no acting role and a 204 with no content`; `Appointment.colour and TypeColour.colour share the AppointmentColour component`; `SetColourBody.colour_key is nullable`.
- [ ] **Step 2: Run** `npx vitest run packages/api-contract`. Expect FAIL.
- [ ] **Step 3: Implement** the components, the preset and the `'none'` kind.
- [ ] **Step 4: Generate** `npx -y pnpm@12.4.1 openapi:generate && npx -y pnpm@12.4.1 openapi:kotlin`, then `git diff --stat apps/android/app/src/main/kotlin/dev/omni/pilot/api/model/`. Expect only new files (`DurationBody.kt`, `SetColourBody.kt`, `ColourKey.kt`, `MyColours.kt`, `TypeColour.kt`, plus a `TypeColourKind`-style enum if `kind` is emitted). `Key.kt`, `AppointmentColour.kt`, `AppointmentColourSource.kt`, `Appointment.kt` must show **no diff**; if they change, adjust the component naming, not the generator.
- [ ] **Step 5: Failing Kotlin tests:** `ColourEndpointsTest`: `setAppointmentColour null sends colour_key null` (raw body equals `{"colour_key":null}`), `setTypeColour sends the key`, `colour writes send no acting role and no branch`, `a 204 counts as success`, `myColours reads types with an unknown key`; `ModelsTest`: `DurationBody encodes without a null overlap token`. Run `cd apps/android && ./gradlew testDebugUnitTest --tests '*ColourEndpointsTest*' --tests '*ModelsTest*'`. Expect FAIL.
- [ ] **Step 6: Implement** the endpoints; rerun, expect PASS; then `bash scripts/android-gate.sh`.
- [ ] **Step 7: Commit** `feat(android): duration and colour routes in the contract and client`.

### Task 2: Detail actions by viewer, hand-off route and factories, detail scope, `changedAll`

**Files:**
- Modify: `apps/android/app/src/main/kotlin/dev/omni/pilot/appointments/detail/AppointmentDetailViewModel.kt`, `.../appointments/detail/AppointmentDetailScreen.kt`, `.../appointments/detail/MoveViewModel.kt` (only the `detailActions(role)` call at line 303), `.../appointments/AppointmentChanges.kt`, `.../shell/AppRoot.kt`, `.../shell/Tabs.kt`
- Test: `apps/android/app/src/test/kotlin/dev/omni/pilot/appointments/detail/AppointmentDetailViewModelTest.kt` (lines 54, 63 call `detailActions()`), `AppointmentDetailScreenTest.kt`, `apps/android/app/src/test/kotlin/dev/omni/pilot/shell/*NavigationTest*.kt` (extend plan 27/28's)

**Interfaces:**
- Produces:
  - `enum class DetailAction { Contact, Reminder, Move, Handoff, Duration, Cancel }` (order as Expo's buttons, `AppointmentDetail.tsx:206-282`).
  - `fun Appointment.detailActions(viewer: ActingRole): List<DetailAction>`: `Handoff` when `viewer in {trainer, manager} && provider.kind == TRAINER && MOVE in allowed_actions`; `Duration` when `DURATION in allowed_actions`. Callers updated: `AppointmentDetailScreen.kt:182`, `AppointmentDetailViewModel.kt:258`, `MoveViewModel.kt:303`, the two test sites.
  - `AppointmentChanges.ALL: String` (sentinel) and `fun changedAll()` (bumps `version`, emits `ALL`); `AppointmentDetailViewModel.watch()` reloads when the event is its id or `ALL`.
  - `AppointmentDetailViewModel(api, acting, id, external, scope: CoroutineScope, newKey)`: the new `scope` is for window submissions (Tasks 4, 5); `AppServices.appointmentDetail` passes it.
  - `Routes.HANDOFF = "appointments/{id}/handoff"`, retained key `"Home:handoff:${role.wire}:${backStack.id}"`, factory `AppServices.handoff(acting, id): MoveViewModel` (Time mode until Task 3 adds `MoveMode.Handoff`).
  - `AppointmentDetailScreen(..., onHandoff: (String) -> Unit)`: a Handoff button `handoff-open` (`handoff.action`) and a Duration button `duration-open` (`duration.action`; its window comes in Task 4).
- Consumes: plan 27 `AppServices.retained`, `Routes`, the back-stack pattern.

- [ ] **Step 1: Failing tests:** `detail actions by viewer` (trainer and manager get Handoff on a trainer-provider appointment with move; receptionist and consultant never; no Handoff on a consultant meeting; Duration only with `duration`); `actions keep Expo's order`; `a changedAll event reloads the detail`; `handoff opens the hand-off route, not an appointment called handoff`; `a role switch leaves the hand-off screen`.
- [ ] **Step 2: Run** `./gradlew testDebugUnitTest --tests '*AppointmentDetail*' --tests '*Navigation*'`. Expect FAIL.
- [ ] **Step 3: Implement**; rerun, expect PASS; then `bash scripts/android-gate.sh`.
- [ ] **Step 4: Commit** `feat(android): detail actions by viewer, hand-off route, changedAll`.

### Task 3: Hand-off screen through `MoveMode`

**Files:**
- Modify: `apps/android/app/src/main/kotlin/dev/omni/pilot/appointments/detail/MoveViewModel.kt`, `.../appointments/detail/MoveScreen.kt`, `.../shell/AppRoot.kt` (the `handoff` factory passes `MoveMode.Handoff`)
- Test: `apps/android/app/src/test/kotlin/dev/omni/pilot/appointments/detail/HandoffViewModelTest.kt` (new), `HandoffScreenTest.kt` (new), `MoveViewModelTest.kt` (regression)

**Interfaces:**
- Produces:
  - `enum class MoveMode(val tag: String, val action: DetailAction) { Time("move", DetailAction.Move), Handoff("handoff", DetailAction.Handoff) }`
  - `MoveViewModel(api, acting, id, mode: MoveMode = MoveMode.Time, newKey, today)`; `MoveState` gains `trainers: List<Provider>`, `trainersLoaded: Boolean`, `target: Provider?`, `targetMissing: Boolean`, `jumped: Boolean`, `noneSoon: Boolean`; new `suspend fun pickTrainer(id: String)`.
  - Hand-off `load()`: after the appointment, reads `providers(branchId, role, kind = "trainer")`, keeps `candidates(all, TRAINER, appt.provider.staff_id)` (plan 28 `members/AssignModel.kt:36`), reads no times until a trainer is picked.
  - `pickTrainer`: clears day, time and key; probes `rangeOf(today, today + 29)` for the target (`AvailabilityQuery(target.id, appt.type.id, from, to, durationMinutes = appt.duration_minutes)`, no exclude, no member); `shown` = the week of the first `published_locked` start, `jumped` = that week is not this week, `noneSoon` = none; then reads that week.
  - `readTimes()` in hand-off mode: the target, no exclude, `offered_starts.filter { it.state == OfferedStartState.PUBLISHED_LOCKED }`. `openConfirm()` also sets `targetMissing`.
  - Body `MoveBody(..., provider_staff_id = target.id)`. Success: `Feedback.show(K.FEEDBACK_HANDED_OFF, mapOf("name" to target.display_name))`, then `AppointmentChanges.changed(id)`. After `VERSION_CONFLICT` the close check is `mode.action !in appt.detailActions(role)`.
  - `MoveScreen` in hand-off mode: every Move tag with the `mode.tag` prefix (`handoff`, `handoff-back`, `handoff-error`, `handoff-time-required`, `handoff-reason`, `handoff-open`, `handoff-dialog`, `handoff-summary`, `handoff-confirm`, `handoff-overlap-dialog`, `handoff-overlap-confirm`); trainer step: label `handoff.choose`, one ≥48 dp radio row per trainer `trainer-<id>`, `handoff-none` (`handoff.none`) when empty, `handoff-trainer-required` (`reassign.pickRequired`); banners `week-jumped` (`booking.jumped`) and `week-none-soon` (`booking.noneSoon`); `TimeChips(showDraft = false)`; title `handoff.action`; summary `handoff.summary {type,name,trainer,day,time}` then `handoff.notify`; confirm `handoff.confirm`.
- Consumes: Task 2's route and factory.

- [ ] **Step 1: Failing tests** (port `handoff.test.tsx`): `lists enabled trainers other than the current provider`; `handoff asks the new trainer without member or exclude`; `handoff offers published starts only`; `needs a trainer, a time and a reason`; `the confirm window names the new trainer and says both are notified`; `sends provider_staff_id and the version, then goes back`; `handoff network retry reuses the key`; `handoff OUTSIDE_AVAILABILITY clears the time and rereads`; `overlap resend carries the token with a new key`; `handoff conflict closes when handoff is no longer allowed`; `feedback names the new trainer`; `opens on the first week with a published time`; `says so when nothing is free in the coming month`; regression `move mode still sends exclude and no provider`.
- [ ] **Step 2: Run** `./gradlew testDebugUnitTest --tests '*Handoff*' --tests '*MoveViewModelTest*' --tests '*MoveScreenTest*'`. Expect FAIL.
- [ ] **Step 3: Implement**; rerun, expect PASS; then `bash scripts/android-gate.sh`.
- [ ] **Step 4: Commit** `feat(android): trainer hand-off on the move screen`.

### Task 4: Length change window

**Files:**
- Create: `apps/android/app/src/main/kotlin/dev/omni/pilot/appointments/detail/DurationModel.kt`, `.../appointments/detail/DurationDialog.kt`
- Modify: `.../appointments/detail/AppointmentDetailViewModel.kt` (`openDuration`, `closeDuration`, `DetailExtras.duration: DurationModel?`), `.../appointments/detail/AppointmentDetailScreen.kt`
- Test: `apps/android/app/src/test/kotlin/dev/omni/pilot/appointments/detail/DurationModelTest.kt` (new), `DurationDialogTest.kt` (new)

**Interfaces:**
- Produces:
  - `class DurationModel(api, acting, scope, appt: () -> Appointment, onConflict: suspend () -> Unit, newKey)`, `state: StateFlow<DurationState>`; `DurationState(minutes, reason, reasonMissing, overlap: MoveStep.Overlap?, busy, error, done)` with `val changed: Boolean`; `less()`, `more()` (through `Standing.clampMinutes` and `Standing.STEP_MINUTES`), `setReason(text)` (500 characters; a new key on change), `submit()`, `confirmOverlap()`.
  - The key is made on the first `submit()` and reused on a network retry. Body `DurationBody(minutes, appt.version, true, reason.trim(), overlapToken)`. `SLOT_GONE`-set codes keep the window, the reason and the message; overlap opens the overlap step and its resend carries the token with a new key; `VERSION_CONFLICT` calls `onConflict()` (detail reload), keeps the input, closes when `Duration !in detailActions(role)`; `NOT_FOUND` closes and the detail shows gone. Success: close, `Feedback.show(K.FEEDBACK_DURATION)`, `AppointmentChanges.changed(id)`.
  - `DurationDialog(model, onDismiss)`: `OmniDialog` tag `duration-dialog`; `duration-less` / `duration-more` (`standing.minutesLess/minutesMore`, disabled at the limits); `duration-value` (`standing.slotMinutes {n}`); `duration-end` (`duration.newEnd {time}`, LTR-isolated, `starts_at` + minutes in Jerusalem time); `duration-reason` (`appointments.reason`, red line `common.reasonRequired` tag `duration-reason-error`); `duration-confirm` (`duration.confirm`, disabled while the length is unchanged: ruling 1); `duration-error`; overlap `duration-overlap-dialog`, `duration-overlap-confirm`.
- Consumes: `changeDuration` (Task 1), the detail `scope` and `Duration` action (Task 2), `members/Standing.kt`.

- [ ] **Step 1: Failing tests** (port `duration.test.tsx`): `starts at the current duration and shows the end` (start `2026-10-27T07:00:00Z`, 75 minutes, end `10:15`); `clamps at 15 and 240`; `needs a reason and a changed length`; `sends the DurationBody and closes`; `network retry reuses the key`; `overlap resend carries the token with a new key`; `a slot error keeps the window with the reason`; `version conflict reloads and the next press sends the new version`; `success shows the duration feedback and bumps the version`.
- [ ] **Step 2: Run** `./gradlew testDebugUnitTest --tests '*Duration*'`. Expect FAIL.
- [ ] **Step 3: Implement**; rerun, expect PASS; then `bash scripts/android-gate.sh`.
- [ ] **Step 4: Commit** `feat(android): change an appointment's length`.

### Task 5: Colour window and the detail colour row

**Files:**
- Create: `apps/android/app/src/main/kotlin/dev/omni/pilot/appointments/ColourWindow.kt`, `.../appointments/Colours.kt` (`defaultColourKey`, `COLOUR_CHOICES`)
- Modify: `.../appointments/detail/AppointmentDetailViewModel.kt` (`openColour`, `closeColour`, `pickColour`, `DetailExtras.colour: ColourOpen?`), `.../appointments/detail/AppointmentDetailScreen.kt` (the row below the header `Row`, lines 140–150)
- Test: `apps/android/app/src/test/kotlin/dev/omni/pilot/appointments/ColourWindowTest.kt` (new), `ColourSourceTest.kt` (new), `detail/AppointmentDetailColourTest.kt` (new)

**Interfaces:**
- Produces:
  - `fun defaultColourKey(kind: AppointmentTypeKind): Key` (trainer → BLUE, couples → TEAL, consultant → BERRY, otherwise GRAPHITE); `val COLOUR_CHOICES: List<Key>` (blue, teal, violet, orange, berry, graphite).
  - `@Composable fun ColourWindow(title: String, selected: Key?, inherited: Key?, onPick: (Key?) -> Unit, onDismiss: () -> Unit)` (`selected == null` = default): `OmniDialog` tag `colour-dialog`, a `selectableGroup()` column `colour-choices`; first row `colour-default` (label `colour.defaultNamed {name}` when `inherited` is known, else `colour.default`; dot `colour-default-dot` in the inherited swatch); then `colour-<key>` with a dot and `colour.name.<key>`; every row ≥48 dp, `selectable(role = Role.RadioButton)`, with a visible checked mark.
  - Detail: row `colour-open` (dot, `colour.row`, `colour.name.<key>`; content description `colour.row: <name>`), hidden when cancelled, shown to every viewer; window title `colour.sheetTitle`; `selected` = `appt.colour.key` when `source == APPOINTMENT`, else null; `inherited` = for an appointment-level colour, the type's key from `myColours()` (best effort, null on failure), else `appt.colour.key`.
  - `pickColour(key: Key?)`: closes the window, sends `setAppointmentColour`; a second pick while one is out does nothing; success → `AppointmentChanges.changed(id)` (the detail reloads through `watch`) and **no `Feedback.show`**; failure → `extras.error` (`appt-error`).
- Consumes: Task 1 endpoints, `Palette.swatch`, Task 2 `scope`.

- [ ] **Step 1: Failing tests** (port `colourSheet.test.tsx`, `colour.test.ts`): `default is checked when the colour is inherited`; `default names the inherited colour`; `an appointment-level colour reads the type colour for the default`; `picking a colour sends the key and closes`; `default sends null`; `a pick bumps the appointment version and shows no feedback`; `a failed pick shows the error and keeps the colour`; `a second pick while one is out sends nothing`; `no colour row on a cancelled appointment`; `the member sees the colour row`; `rows are radio buttons at least 48 dp`; `defaultColourKey per kind`; `ColourSourceTest`: no file under `src/main/kotlin` outside `api/model/` reads `.color` of an `AppointmentType` or `color_snapshot` (a source scan, as Expo's `colour.test.ts`).
- [ ] **Step 2: Run** `./gradlew testDebugUnitTest --tests '*Colour*'`. Expect FAIL.
- [ ] **Step 3: Implement**; rerun, expect PASS; then `bash scripts/android-gate.sh`.
- [ ] **Step 4: Commit** `feat(android): private appointment colour from the detail`.

### Task 6: Appointment colours screen from Account

**Files:**
- Create: `apps/android/app/src/main/kotlin/dev/omni/pilot/account/AppointmentColoursViewModel.kt`, `.../account/AppointmentColoursScreen.kt`
- Modify: `.../account/AccountScreen.kt` (`onColours: () -> Unit`, row `colours-link`), `.../shell/Tabs.kt` (route `account/colours`), `.../shell/AppRoot.kt` (factory `appointmentColours()`)
- Test: `apps/android/app/src/test/kotlin/dev/omni/pilot/account/AppointmentColoursViewModelTest.kt` (new), `AppointmentColoursScreenTest.kt` (new), `AccountScreenTest.kt` (extend)

**Interfaces:**
- Produces:
  - `AppointmentColoursViewModel(api, scope)`: `state: StateFlow<ColoursState(loaded, types: List<TypeColour>, open: TypeColour?, busy, error)>`; `load()`, `open(typeId)`, `close()`, `pick(key: Key?)`. `pick` closes, sends `setTypeColour`, then reloads the list and calls `AppointmentChanges.changedAll()`; no feedback; failure shows the `colours-error` banner.
  - `AppointmentColoursScreen(vm, onBack)`: tag `appointment-colours`, title `colours.title`, Back `colours-back`, hint `colours.hint`; rows `type-colour-<typeId>` with dot `type-colour-dot-<typeId>`, the type name (Hebrew or English by language) and `colour.name.<key>`; window title `colour.typeSheetTitle`; `selected` = the key when `source == TYPE`; `inherited` = `defaultColourKey(kind)`; retry `colours-retry`.
- Consumes: `ColourWindow`, `defaultColourKey` (Task 5); `myColours`, `setTypeColour` (Task 1); `changedAll` (Task 2).

- [ ] **Step 1: Failing tests** (port `appointmentColours.test.tsx`): `lists each type with its colour`; `the default names the kind colour`; `a type pick sends the key and reloads`; `default sends null`; `a type pick refreshes an open detail`; `a type pick shows no feedback`; `a failed read shows retry`; `Account opens the colours screen and the Account tab stays selected`.
- [ ] **Step 2: Run** `./gradlew testDebugUnitTest --tests '*AppointmentColours*' --tests '*AccountScreenTest*'`. Expect FAIL.
- [ ] **Step 3: Implement**; rerun, expect PASS; then `bash scripts/android-gate.sh`.
- [ ] **Step 4: Commit** `feat(android): appointment colours per type from Account`.

### Task 7: Couples booking for staff and for a linked member

**Files:**
- Modify: `apps/android/app/src/main/kotlin/dev/omni/pilot/appointments/staff/ProviderPicker.kt`, `.../appointments/staff/BookingViewModel.kt`, `.../appointments/staff/BookingScreen.kt`, `.../appointments/staff/StaffCalendarViewModel.kt` (passes `couples = false` explicitly), `.../appointments/member/SelfBookingViewModel.kt`, `.../appointments/member/SelfBookingScreen.kt`
- Test: `apps/android/app/src/test/kotlin/dev/omni/pilot/appointments/staff/ProviderPickerTest.kt` (rewrite `couples is never offered`, line 78, as `calendar types never include couples`; do not delete it), `BookingViewModelTest.kt`, `BookingScreenTest.kt`, `.../appointments/member/SelfBookingViewModelTest.kt`, `SelfBookingScreenTest.kt`

**Interfaces:**
- Produces:
  - `fun typesForRole(types, role, providerKind, couples: Boolean = false)`: when `couples && providerKind == trainer`, the enabled `COUPLES_SESSION` types are added to the trainer types; consultant providers never get couples.
  - `BookingViewModel.typesFor` passes `couples = true`. The default `type` is the first non-couples type by `name_he` (couples only when it is the only type). `BookingState.credit`: `COUPLES_SESSION` → `member.couples_credit`. `fits(m, s)` for couples is `m.couple_id != null` plus the trainer filter; `queryMembers` filters by trainer for couples too. `BookingState.droppedReason: String?`: `K.BOOKING_MEMBER_NOT_COUPLE` for an unlinked member dropped under couples, else `K.BOOKING_MEMBER_NOT_TRAINEE` (tag `booking-member-dropped`).
  - `BookingScreen` passes `MemberSearch(disabledReason = …)`: inactive → `appointments.memberInactive`; couples and unlinked → `tAbout(formFor(m.form_of_address), K.COUPLES_NOT_LINKED)`. `member-picked-name` and the summary name read "A + B" with `partner.display_name`. `CreditPart` shows `member.couplesLeft` (`book-sessions-left`) for couples. `BookBody` unchanged (one `member_id`).
  - `SelfBookingViewModel` reads its own member first (the same `api.member(branchId, role, acting.memberId)` call `readWorkouts` makes; on failure, treated as unlinked). `types` = enabled `TRAINER_SESSION` plus `COUPLES_SESSION` when `couple_id != null`; `SelfBookingState.types`, `type`; `pickType(id)`; with more than one type no availability is read until a pick; provider `providers(kind = "trainer", typeId = type.id)` as today.
  - `SelfBookingScreen`: a `type-step` column holding `Segmented(testTag = "type")` (options `type-<id>`); `self-booking-workouts` plus a new `self-booking-couples` line (`member.couplesLeft`); `PARTNER_OVERLAP` and `PARTNER_NO_CREDIT` show their `errors.ts` text in `book-error`.
- Consumes: plan 27 booking; plan 28 `MemberSearch` (already shows `member.couplesLeft`).

- [ ] **Step 1: Failing tests** (port `bookingForm.test.tsx:128, :137, :405, :413, :429, :435, :444, :719, :728, :765` and `selfBooking.test.tsx`): `calendar types never include couples`; `a trainer provider offers the couples type`; `a consultant provider gets no couples type`; `couples is never the default type`; `unlinked members are disabled with the reason`; `switching to couples drops an unlinked pick and keeps a linked one`; `the dropped line says not a couple`; `the picked name and summary show both partners`; `the couples count shows`; `couples body sends one member_id`; `PARTNER_NO_CREDIT offers a manager the override`; `two trainer-session types show a type step`; `a linked member is offered couples and sees both counts`; `an unlinked member is not offered couples`; `PARTNER_OVERLAP shows its copy`; `self-booking reads only its own member` (asserts every request path: no `/members?`, no search, no `kind=consultant`).
- [ ] **Step 2: Run** `./gradlew testDebugUnitTest --tests '*ProviderPicker*' --tests '*Booking*' --tests '*SelfBooking*' --tests '*StaffCalendar*'`. Expect FAIL.
- [ ] **Step 3: Implement**; rerun, expect PASS; then `bash scripts/android-gate.sh`.
- [ ] **Step 4: Commit** `feat(android): couples booking for staff and linked members`.

### Task 8: Consultant-required banner on the booking form

**Files:**
- Modify: `apps/android/app/src/main/kotlin/dev/omni/pilot/appointments/staff/BookingViewModel.kt`, `.../appointments/staff/BookingScreen.kt`, `.../shell/AppRoot.kt` (`booking` factory passes `scope`)
- Test: `apps/android/app/src/test/kotlin/dev/omni/pilot/appointments/staff/BookingViewModelTest.kt`, `BookingScreenTest.kt`

**Interfaces:**
- Produces:
  - `BookingViewModel(api, acting, args, scope: CoroutineScope, newKey, today, debounceMs)`.
  - `BookingState.needsConsultant` = `type?.kind == CONSULTANT_MEETING && member != null && member.assigned_consultant == null`; `BookingState.consultant: ConsultantModel?`; `consultantError: String?`.
  - `suspend fun openConsultant()`: reads `providers(kind = "consultant")`; on success builds `ConsultantModel(api, acting, scope, member = { state.member!! }, providers, onConflict = ::rereadMember, newKey)`; on failure sets `consultantError`. `closeConsultant()`. `suspend fun consultantDone()`: closes, rereads `api.member(branchId, role, member.id)` and replaces the pick (best effort); the provider is **not** changed (ruling 5).
  - `BookingScreen`: banner `book-consultant-required` (info tone, text `resolveError("CONSULTANT_REQUIRED")`), button `book-choose-consultant` (`booking.chooseConsultant`, secondary); hosts plan 28's `ConsultantDialog(model, onDone, onDismiss)` (`consultant-dialog`).
- Consumes: `members/ConsultantModel.kt`, `members/ConsultantDialog.kt`.

- [ ] **Step 1: Failing tests** (port `bookingForm.test.tsx:811-816`): `a counselling type with no assigned consultant shows the banner`; `no banner for a workout or with a consultant assigned`; `choose consultant opens the consultant window with consultant providers`; `after assigning, the member is read again and the banner goes`; `the provider stays after assigning`; `a failed providers read shows the error and opens nothing`.
- [ ] **Step 2: Run** `./gradlew testDebugUnitTest --tests '*BookingViewModelTest*' --tests '*BookingScreenTest*'`. Expect FAIL.
- [ ] **Step 3: Implement**; rerun, expect PASS; then `bash scripts/android-gate.sh`.
- [ ] **Step 4: Commit** `feat(android): consultant-required banner on booking`.

### Task 9: Documentation, decisions and the walkthrough

**Files:**
- Modify: `docs/DECISIONS.md` (append D279–D282 byte-wise, CRLF, via a Python script written with the Write tool), `docs/STATUS.md`, `docs/WORKLOG.md` (append), `apps/android/README.md` (the `'none'` response kind; the shared `AppointmentColour` component)
- Create: `docs/walkthroughs/plan28b/` screenshots (downscaled, as plan 27)

- [ ] **Step 1: Decisions, STATUS, README.** Append D279, D280, D281 and D282 with the wording in **Spec**; source "Explicit user answer 2026-10-31", same columns as D278. STATUS: plan 28b built, next plan 29. Update the README.
- [ ] **Step 2: Full gate** `GATE_ANDROID=1 bash scripts/gate.sh`; quote the totals in the WORKLOG.
- [ ] **Step 3: Emulator walkthrough.**
  - **Setup:** local stack, `VERIFY_MODE=dev`, synthetic accounts only, `omni_pixel` (API 36), the debug APK built with the walkthrough branch id. Each role passes once in Hebrew RTL light and once in English LTR dark. No full worker push pass; run the outbox step for the walkthrough branch only, as plan 27. Nobody else uses the emulator window during a pass.
  - **Trainer:** hand off a workout (the list leaves out yourself; the week opens on the first published week with the jumped line; only published times; the confirm names the new trainer and says both are notified; the feedback names them). Change a length to 75 minutes (the end moves; confirm disabled until changed; no reason shows the red line). Set a colour on one appointment, then "default" (calendar and detail redraw, no feedback). Book a couples session for a linked trainee (the unlinked member is disabled with the reason; "A + B" and the couples count show); free-time booking from the calendar offers no couples.
  - **Manager:** hand off; change a length after the start; book with a `PARTNER_NO_CREDIT` override.
  - **Consultant, receptionist:** no hand-off button; book counselling for a member with no consultant (banner → window → banner goes); a consultant provider shows no couples type.
  - **Member:** a linked member gets the type step and both counts; an unlinked one has no couples. Account → Appointment colours: change the couples colour; an open detail and the calendar redraw. A member's colour row on a detail works.
  - **Recording:** PASS/FAIL per step in the WORKLOG with screenshots; list the planning rulings for the user.
- [ ] **Step 4: Commit** `docs: plan 28b Android hand-off, length, colours and couples booking built`. Push `feat/android-members-2` and open the PR stacked on plan 28's PR #43 (`feat/android-members`).
