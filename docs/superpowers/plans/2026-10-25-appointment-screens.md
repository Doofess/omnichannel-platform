# Appointment screens (phone) — Implementation Plan (plan 18)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every role gets appointment screens in the iOS/Android app, built on the booking API that already exists.
- A new תורים tab for every role.
- Members get their upcoming and past appointments, self-booking with their assigned trainer, and a "message your trainer" action.
- Staff get a day timeline for one provider at a time, with free time shown in it.
- Staff book personal training sessions and consultant meetings by role, and move or cancel appointments as `allowed_actions` permits.
- Home gets a next-appointment card.

**Architecture:**
- **Clients:** screens live in `apps/mobile` (Expo SDK 58, Expo Router, TanStack Query 5). They call new typed methods in `packages/api-client`, which parse responses with new Zod schemas in `packages/api-contract/src/appointments.ts`.
- **API:** no API change. Every route already exists (plan 3, booking core; plan 7, availability; plan 14, members).
- **Domain:** start times are computed on the device with `offeredStarts` from `@omni/booking-domain`, the same function the server uses. The server stays the judge: a booking that no longer fits fails with `SLOT_UNAVAILABLE` or `OUTSIDE_AVAILABILITY`.
- **Time:** all date maths uses `Temporal` in `Asia/Jerusalem`, never the device time zone.

**Tech Stack:**
- Already in the app: Expo SDK 58 (RN 0.88, React 19.3), `expo-router` 58, TanStack Query 5, Zod 4.6.7, `react-native-reanimated` 4.7.1, `react-native-gesture-handler` ~3.3.0, jest-expo 58 with `@testing-library/react-native` 14.
- Added: `temporal-polyfill` to `apps/mobile` dependencies, at the same range as `packages/booking-domain` (`^1.0.6`).
- No calendar or date-picker library. The week strip, the timeline and the time chips are our own components.

**Spec:**
- User answers, 2026-10-25, recorded as D234 in Task 9:
  - two plans: this one, then plan 19 (couples booking, standing times, hand-off, duration change, D210 personal colours, D212 holidays);
  - staff see a day timeline;
  - staff start a booking from "+" or from a free gap;
  - the tab is called תורים for every role;
  - receptionists and managers see one provider at a time, chosen with a picker.
- `docs/DECISIONS.md`:
  - D098/D223: inactive members keep everything and can make no new bookings.
  - D100–D105, D122: who books, moves and cancels.
  - D102, D114, D125/D126: member self-booking, published only, trainer notice.
  - D104: members cannot move or cancel; trainer WhatsApp or branch number.
  - D105/D131: cancel asks whether to return the workout, default yes.
  - D107: no attendance tracking.
  - D116: the manual WhatsApp reminder; opening WhatsApp is not delivery.
  - D123/D130: overlap warning for staff, rejection for members.
  - D141: after start, only a manager.
  - D153: never outside branch hours (the server enforces it).
  - D169/D170: 30-minute start grid.
  - D087: no past-day greying.
  - D143/D144/D211: colours and glass.
  - D149/D152/D204: Hebrew copy.
- The API as built:
  - `apps/api/src/routes/booking-read.ts`, `booking-write.ts`, `booking-contact.ts`, `members.ts`;
  - `apps/api/src/booking/project.ts` (the Appointment projection);
  - `packages/booking-domain/src/permissions.ts` (`allowedActions`) and `availability.ts` (`offeredStarts`, `Window`).
- `docs/FRONTEND_PLAN.md` phone layout proposals: single-column lists and day views, explicit controls, full-screen staged forms, nothing that needs dragging.

## Global Constraints

- **Worktree and branch:**
  - Worktree `C:\dev\omni-wt-plan18`, branch `feat/appointment-screens`, stacked on `feat/card-branch-screens` (PR #30, which is stacked on #29).
  - GitHub Actions minutes are used up until 2026-11-01. The PR is opened with base `feat/card-branch-screens` and waits.
  - Do not bypass the `main` ruleset.
- **Commands:**
  - pnpm runs as `npx -y pnpm@12.4.1`.
  - Mobile tests: `npx -y pnpm@12.4.1 --filter @omni/mobile test`. Contract and client tests: `--filter @omni/api-contract test` and `--filter @omni/api-client test`.
  - Full gate after every task: `npx supabase db reset >/dev/null 2>&1 && bash scripts/gate.sh`, which must exit 0. Use `set -o pipefail` whenever its output is piped.
- **Data:** synthetic data only. Send no live message. Never read `.env` files.
- **Copy:**
  - Every new string has a key in `packages/strings/src/catalog.he.ts` and `catalog.en.ts`. Error codes reuse `errors.ts`, which already covers every booking code; add any code that is missing.
  - Hebrew follows D204: `g(m, f, slash)` for instructions when the form of address is known, impersonal "אפשר/צריך + infinitive" otherwise, gerund buttons.
  - Fixed terms: תורים (tab), קרובים (upcoming), היסטוריה (history), קביעת תור (book), הזזה (move), ביטול (cancel), סיבה (reason), פנוי (free), טיוטה (draft), בוטל (cancelled), מתאמן/מתאמנת (member, by the member's form of address), אימונים שנותרו (workouts left).
  - Type names come from the server (`name_he`/`name_en`), never from the catalog.
  - No line may contain `draft copy`; `strings.test.ts` enforces this.
- **Colours (D143/D144):**
  - Yellow `accent` is a fill under `onAccent` text and is never text on white.
  - Appointment blocks use the type's server `color` as a tinted fill plus a leading-edge bar (D214 shape). Personal recolouring is plan 19.
  - State is never carried by colour alone. "בוטל", "טיוטה", "פנוי", "היסטוריה" and "לא פעיל" each carry a word.
  - Past days and past appointments are not greyed (D087).
- **RTL:** use logical styles (`marginStart`, `paddingEnd`, `start`/`end`) and no `left`/`right`. Times, dates in digits, phone numbers and time ranges render inside `ui/Ltr`. In Hebrew the timeline's hour labels sit on the right (start) side.
- **Glass and depth (D211):** sheets and the floating "+" button are glass. Lists, the timeline and appointment blocks are solid. "Reduce transparency" and "reduce motion" behave as in plan 17.
- **Time (all tasks):**
  - Every instant is shown and bucketed in `Asia/Jerusalem` (`PILOT_TIME_ZONE` from `@omni/booking-domain`), whatever the device zone.
  - A week runs Sunday to Saturday.
  - Requests send instants as `Temporal.Instant#toString()` (UTC `Z`), which the API accepts.
- **Writes:**
  - Every mutating call sends an `Idempotency-Key`. One key is made per confirm press and reused if that same submit is retried after a network error or timeout. Any change to the body (an overlap confirmation, a credit override) gets a new key.
  - Move and cancel send `expected_version` from the last read. `VERSION_CONFLICT` refetches the appointment, shows `errors.VERSION_CONFLICT`, and keeps the typed reason.
  - Every request sends the acting role, as the client already does.
- **Query keys:** the role is part of every key (as in plan 17). Every booking write invalidates the prefixes `['appointments']`, `['calendar']`, `['availability']`, `['appointment']` and `['member']`.
- **Couples sessions:** they show in lists, the timeline and detail, with the partner's name. Move and cancel work through `allowed_actions`. Booking a couples session, and the couples type in any booking form, wait for plan 19.
- **iOS testing waits for a Mac.** iOS paths are unit-tested only.

## Rulings in this plan (Claude, not user-confirmed; listed in the PR)

1. **Tab order (RTL, start to end):** בית, תורים, הסניף, התראות, חשבון. The תורים tab shows the member screen for the `member` role and the staff timeline for every staff role.
2. **Member list:** a segmented control קרובים / היסטוריה over `GET /appointments?view=upcoming|history`, infinite-scrolled 50 at a time.
   - The header shows the trainer-session credit `available` from the member's own `GET /members/:id`, as "אימונים שנותרו: N".
   - A "קביעת תור עם {trainer}" button shows when `bookable` is true and `assigned_trainer` is set.
   - Without a trainer, the header says the member has no assigned trainer yet, with the branch WhatsApp link.
   - When the member is not bookable, a rejoin banner shows (D098); the plan 9 copy `member.inactive` is reused if present, else a new key is added.
3. **Self-booking range:** the member sees today to 13 days ahead (14 local days, one availability request). Trainer weeks publish only one week ahead, so a longer range would show empty days.
   - Days with at least one offered start are tappable; the others show "אין זמנים" and are not tappable.
   - The duration is the type default; members cannot change it (server rule).
   - With more than one enabled `trainer_session` type, the member first picks the type; with exactly one, that step is skipped.
4. **Staff timeline span:** 06:00 to 23:00 local for every day, 64 px per hour (the widest regular hours, D150). It scrolls to the first block or gap of the day, or to the current time on today.
   - Free time comes from `GET /availability` for the provider's own default type: the first enabled non-couples type of the provider's kind, sorted by `name_he`.
   - A free window in a draft period is labelled "פנוי · טיוטה"; a published one, "פנוי".
   - Appointment blocks show the start–end time, the member's name and the type name. A `history: true` row is labelled "היסטוריה" and opens read-only.
5. **Provider picker by role**, from `GET /providers`:
   - Trainers have no picker and always see themselves.
   - Consultants open on themselves and may pick any trainer: they book trainer sessions (D103).
   - Receptionists pick among consultants.
   - Managers pick anyone.
   - The last choice per role is kept in AsyncStorage key `calendar-provider:{role}`. A stored id that is no longer in the list falls back to the first entry, or to the user's own staff id when it is listed.
6. **Staff booking form:** one staged screen.
   - **Type**, offered by role: trainer and consultant get the trainer-session types; receptionist gets consultant-meeting types; manager gets both. Couples types are left out (plan 19).
   - **Provider:** a trainer is locked to themselves.
   - **Member search:** debounced 300 ms over `GET /members?search=`. For a trainer-session type it adds `assigned_trainer_id={provider}`, so only that trainer's trainees appear.
   - **Day and time:** the week strip plus time chips, from `GET /availability` with `member_id`.
   - **Confirm.**
   - A gap tap opens the form with provider, type and day filled and that start preselected when it is still offered.
   - Inactive members are listed but disabled, with "לא פעיל". Eligibility `reason_codes` show as a banner, using `errorMessage(code)`.
7. **Overlap (D123):** `MEMBER_OVERLAP_CONFIRMATION_REQUIRED` opens a sheet listing the conflicting times. "לקבוע בכל זאת" resends the same body plus `overlap_confirmation`. Members never get this sheet: `MEMBER_SELF_BOOKING_OVERLAP` is a plain error.
8. **Manager override:** a manager whose booking fails with `NO_CREDIT` or `PACKAGE_EXPIRED` is offered "לקבוע בלי אימון מהחבילה", which asks for a reason (1–500 characters) and resends with `credit_override: { reason }`. No other role sees it.
9. **Move:**
   - Same provider and type. Day strip plus time chips from `GET /availability` with `member_id` and, for staff, `duration_minutes` = the appointment's duration.
   - Reason is required. The confirm sheet sends `confirmed: true`.
   - The appointment's own current time is busy in availability, so a move by less than its own length is not offered. This is accepted for the pilot and noted in the PR.
   - Moving to another provider is plan 19 (hand-off).
10. **Cancel:**
    - A sheet with a required reason (1–500 characters).
    - Workout kinds get a "להחזיר את האימון" switch, default on (D105/D131), sent as `return_credit`. Consultant meetings send no `return_credit`.
    - The sheet sends `confirmed: true`.
11. **Detail actions** come only from `allowed_actions`:
    - `contact`: the member's "שליחת הודעה למאמן" / "שליחת הודעה לסניף" by `destination`. It opens `whatsapp_url` with `Linking.openURL`.
    - `prepared_reminder`: the trainer's "תזכורת בוואטסאפ". For a couples session the trainer first picks the partner. It opens the URL and then shows "וואטסאפ נפתח. השליחה עצמה לא נבדקת." (D116).
    - `move` and `cancel`.
    - `duration` is ignored until plan 19.
12. **Inbox:** a notification whose `target.kind` is `appointment` gets an "פתיחת התור" button that opens `/(tabs)/appointments/{id}`. `NOT_FOUND` there shows `inbox.gone`.
13. **Home:**
    - The member sees a next-appointment card (the first upcoming row) and the credit line.
    - A trainer or consultant sees their own next appointment, through `GET /appointments?view=upcoming&provider_staff_id={own}&limit=1`.
    - Receptionists and managers keep the current home.
    - The plan 9 placeholder text is removed for members, trainers and consultants.

## Review Focus

1. **Device in another time zone, or a DST day.** A phone set to Europe/London, or a Friday on which Israel starts DST (2027-03-26), must still show Israeli times and the right day buckets, and a 23- or 25-hour day must not shift blocks by an hour. Tests in Task 2.
2. **Double tap or a dropped connection on "confirm".** A second press while a write is pending does nothing. A retry after a timeout reuses the same `Idempotency-Key`, so one booking results. Tests in Tasks 5 and 7.
3. **The slot is taken meanwhile.** `SLOT_UNAVAILABLE`, `OUTSIDE_AVAILABILITY` or `PROVIDER_UNAVAILABLE` shows the error, refetches availability, keeps the chosen day and member, and clears only the chosen time. Tests in Tasks 5 and 7.
4. **Someone else changed the appointment first.** A move or cancel answered `VERSION_CONFLICT` refetches, shows the message, keeps the typed reason, and resends with the new version only on a new press. Tests in Tasks 4 and 8.
5. **Role switch while the tab is open.** The tab swaps between member and staff screens. No `/calendar` request is ever sent with the `member` role, and the provider picker resets to the new role's stored choice. Tests in Tasks 3 and 6.

---

## File Structure

```
packages/api-contract/src/appointments.ts   Appointment, AppointmentType, Provider, Availability, AppointmentContact,
                                             PreparedReminder, OverlapConflict; BookBody, MoveBody, CancelBody; queries
packages/api-contract/src/index.ts          re-export
packages/api-contract/src/envelope.ts       Problem: + conflicts?, overlap_confirmation?
packages/api-client/src/client.ts           ApiProblem: + conflicts, overlapConfirmation, currentVersion; 14 methods
packages/strings/src/{catalog.he,catalog.en,errors}.ts

apps/mobile/src/appointments/time.ts        weekOf, dayRange, localDate, formatTime, formatDayHeader, addDays (pure)
apps/mobile/src/appointments/slots.ts       startsByDay(free_windows, duration) (pure, uses offeredStarts)
apps/mobile/src/appointments/layout.ts      layoutDay(...) for the timeline (pure)
apps/mobile/src/appointments/queries.ts     keys + hooks; invalidateBooking(qc)
apps/mobile/src/appointments/useSubmit.ts   one idempotency key per press, retry reuse, in-flight guard
apps/mobile/src/appointments/AppointmentRow.tsx, AppointmentList.tsx, MemberAppointments.tsx, NextAppointmentCard.tsx
apps/mobile/src/appointments/WeekStrip.tsx, TimeChips.tsx, DayTimeline.tsx, ProviderPicker.tsx, StaffCalendar.tsx
apps/mobile/src/appointments/BookingForm.tsx, MemberSearch.tsx, OverlapSheet.tsx, OverrideSheet.tsx
apps/mobile/src/appointments/AppointmentDetail.tsx, CancelSheet.tsx, MoveForm.tsx, SelfBooking.tsx
apps/mobile/src/ui/Sheet.tsx                generic glass bottom sheet (Modal)
apps/mobile/src/ui/Segmented.tsx            two-or-more option segmented control
apps/mobile/src/app/(tabs)/_layout.tsx      + appointments tab
apps/mobile/src/app/(tabs)/appointments/_layout.tsx, index.tsx, [id].tsx, book.tsx, book-self.tsx, move/[id].tsx
apps/mobile/src/app/(tabs)/home.tsx         next-appointment card
apps/mobile/src/app/(tabs)/inbox/[id].tsx   open-appointment button
apps/mobile/test/appointments/*.test.ts(x)
```

---

### Task 1: Contract schemas and the typed client

**Files:**
- Create: `packages/api-contract/src/appointments.ts`
- Modify: `packages/api-contract/src/index.ts`, `packages/api-contract/src/envelope.ts`, `packages/api-client/src/client.ts`, `apps/mobile/test/screens/mocks.ts`
- Test: `packages/api-contract/test/contract.test.ts`, `packages/api-client/test/client.test.ts`

**Interfaces:**
- Produces (contract; responses are forward-compatible `z.object`, requests `z.strictObject`, as in `profiles.ts`):
  - `Appointment`: the `toAppointment` projection.
    - Required: `id`, `branch_id`, `member` `{id, display_name?}`, `couple_id` (nullable), `partner_member_id` (nullable), `partner_display_name` (nullable), `provider` `{staff_id, display_name?, kind: open(['trainer','consultant'])}`, `type` `{id, name_he, name_en (nullable), color}`, `starts_at`, `ends_at`, `duration_minutes`, `status: open(['confirmed','cancelled'])`, `version`, `history`, `allowed_actions: z.array(open(['move','duration','cancel','contact','prepared_reminder']))`.
    - Optional: `credit` and `partner_credit` (`{source, package_id?, package_expired_now?, returned}`), `cancel_reason`, `created_by` `{actor_id, role}`, `outside_branch_hours`, `hours_revision`.
  - `AppointmentType`: `{id, branch_id, kind: open(['trainer_session','couples_session','consultant_meeting']), name_he, name_en (nullable), color, default_duration_minutes, enabled, version}`.
  - `Provider`: `{id, display_name, form_of_address?, state?, version?, provider_profiles: {id, branch_id, kind, enabled}[]}`.
  - `FreeWindow`: `{period_id, state: open(['draft','published_locked']), window_id?, period_version, starts_at, ends_at}`.
  - `Availability`: `{provider_staff_id, appointment_type_id, duration_minutes, timezone, from, to, free_windows: FreeWindow[], eligibility: {bookable, reason_codes: string[], min_notice_hours?: number | null}}`.
  - `AppointmentContact`: `{destination: open(['trainer','branch']), whatsapp_url}`.
  - `PreparedReminder`: `{whatsapp_url, prepared_text, delivery_status}`.
  - `OverlapConflict`: `{appointment_id?, starts_at, ends_at}`.
  - `BookBody`, `MoveBody`, `CancelBody`: field for field the server's `CreateAppointment`, `MoveAppointment` and `CancelAppointment` in `apps/api/src/routes/booking-write.ts:41-67` (same limits).
  - `AppointmentListQuery`: `{view?, status?, provider_staff_id?, member_id?, from?, to?, limit?, cursor?}`.
- `envelope.ts` `Problem` gains `conflicts: z.array(z.looseObject({})).optional()` and `overlap_confirmation: z.string().optional()`.
- `ApiProblem` gains `conflicts: OverlapConflict[]` (default `[]`), `overlapConfirmation?: string` and `currentVersion?: number`, each filled from the problem body.
- Produces (client methods; all take `role: ActingRole` last-but-mutation like the existing ones):
  - Reads:
    - `appointmentTypes(branchId, role): Promise<AppointmentType[]>`, following cursors to the end with `limit=100`.
    - `providers(branchId, role, q?: {kind?, appointment_type_id?, member_id?}): Promise<Provider[]>`.
    - `availability(branchId, role, q: {provider_staff_id, appointment_type_id, from, to, member_id?, duration_minutes?}): Promise<Availability>`.
    - `appointments(branchId, role, q?: AppointmentListQuery): Promise<OkList<Appointment>>`, one page.
    - `calendar(branchId, role, q: {from, to, provider_staff_id?}): Promise<Appointment[]>`, following cursors with `limit=100`.
    - `appointment(branchId, id, role): Promise<Appointment>`.
    - `appointmentContact(branchId, id, role): Promise<AppointmentContact>`.
    - `preparedReminder(branchId, id, role, q?: {language?, member_id?}): Promise<PreparedReminder>`.
    - `members(branchId, role, q?: {search?, assigned_trainer_id?, active?, limit?, cursor?}): Promise<OkList<Member>>`.
    - `member(branchId, id, role): Promise<Member>`.
  - Writes (`m` is the existing `Mutation` type, which carries the `idempotencyKey`):
    - `book(branchId, b: BookBody, role, m?): Promise<Appointment>`;
    - `moveAppointment(branchId, id, b: MoveBody, role, m?): Promise<Appointment>`;
    - `cancelAppointment(branchId, id, b: CancelBody, role, m?): Promise<Appointment>`.
- `mocks.ts` `mockApi` gains a `jest.fn()` for each new method.

- [x] **Step 1: Write failing contract tests**:
  - `Appointment parses a member projection and a staff projection with credit and created_by`;
  - `Appointment keeps an unknown allowed action as a string` (open enum);
  - `BookBody rejects duration 20 and accepts 45`;
  - `CancelBody requires confirmed true`.
- [x] **Step 2: Write failing client tests**, using the existing fetch double in `client.test.ts`:
  - `calendar follows next_cursor until has_more is false`: two pages, one returned array of 3.
  - `book sends idempotency-key from the given mutation`: `m = { idempotencyKey: 'k1' }`, header `k1`.
  - `book problem carries overlapConfirmation and conflicts`: 409 body `{code:'MEMBER_OVERLAP_CONFIRMATION_REQUIRED', overlap_confirmation:'tok', conflicts:[{starts_at, ends_at}]}`; then `e.overlapConfirmation === 'tok'` and `e.conflicts.length === 1`.
  - `cancel VERSION_CONFLICT carries currentVersion`.
  - `availability encodes from/to and member_id in the query`.
- [x] **Step 3: Run them and confirm they fail.** `npx -y pnpm@12.4.1 --filter @omni/api-contract test` and `--filter @omni/api-client test`. Expected: failures naming the missing exports and methods.
- [x] **Step 4: Implement the schemas, the `Problem` and `ApiProblem` fields, and the methods.** Paths reuse `e()` encoding; queries go through the same `URLSearchParams` helper the inbox uses.
- [x] **Step 5: Run both packages' tests, then the full gate.** Expected: pass, gate exit 0.
- [x] **Step 6: Commit** `feat(client): appointment contract and client methods`.

### Task 2: Time, slot and layout helpers, plus the shared Sheet and Segmented control

**Files:**
- Modify: `apps/mobile/package.json` (add `temporal-polyfill` `^1.0.6`)
- Create: `apps/mobile/src/appointments/time.ts`, `slots.ts`, `layout.ts`, `apps/mobile/src/ui/Sheet.tsx`, `apps/mobile/src/ui/Segmented.tsx`
- Test: `apps/mobile/test/appointments/time.test.ts`, `slots.test.ts`, `layout.test.ts`, `apps/mobile/test/ui.test.tsx` (extend)

**Interfaces:**
- Produces (`time.ts`; `PlainDate` = `Temporal.PlainDate`, zone always `PILOT_TIME_ZONE`):
  - `todayLocal(now?: Temporal.Instant): PlainDate`.
  - `localDate(iso: string): PlainDate`.
  - `weekOf(d: PlainDate): PlainDate[]`: the 7 dates from Sunday.
  - `addDays(d: PlainDate, n: number): PlainDate`.
  - `dayRange(d: PlainDate): { from: string; to: string }`: local midnight to the next local midnight, as instant strings.
  - `rangeOf(first: PlainDate, lastInclusive: PlainDate): { from: string; to: string }`.
  - `minutesFromDayStart(iso: string, d: PlainDate): number`: minutes since local 00:00 of `d`, by wall clock.
  - `formatTime(iso: string): string`: `HH:MM`, 24-hour.
  - `formatDayHeader(d: PlainDate, lang: 'he' | 'en'): string`: weekday and day/month, e.g. `יום ו׳, 26.3`.
  - `formatRange(startIso: string, endIso: string): string`.
- Produces (`slots.ts`):
  - `startsByDay(free: FreeWindow[], durationMinutes: number, now: Temporal.Instant): Map<string /* YYYY-MM-DD */, { startsAt: string; state: 'draft' | 'published_locked' }[]>`.
  - It maps each `FreeWindow` to the domain `Window` and calls `offeredStarts(windows, duration, { now, minNoticeHours: null, gridMinutes: 30, timeZone: PILOT_TIME_ZONE })`. The server has already applied the notice to the windows.
- Produces (`layout.ts`):
  - `layoutDay(d: PlainDate, appts: Appointment[], free: FreeWindow[], opts: { startHour: 6; endHour: 23; pxPerHour: 64 }): { kind: 'appt' | 'free'; id: string; top: number; height: number; startsAt: string; endsAt: string; state?: string; appt?: Appointment }[]`.
  - Items are clipped to the span and sorted by `top`.
  - A block taller than the span is clipped; one wholly outside the span is dropped and counted in `hiddenBefore` / `hiddenAfter`, which the screen shows as "N תורים לפני 06:00".
- Produces (UI):
  - `Sheet({ visible, onClose, title, children, testID })`: `Modal` with `transparent`, a `GlassSurface` panel at the bottom, a backdrop that closes it, and an accessible close button.
  - `Segmented<T extends string>({ options: {value: T; label: string}[], value: T, onChange, testID })`.

- [x] **Step 1: Write failing tests**:
  - `weekOf(2026-10-28)` starts on `2026-10-25` (Sunday).
  - `dayRange(2027-03-26)` → `from` `2027-03-25T22:00:00Z`, `to` `2027-03-26T21:00:00Z` (a 23-hour day).
  - `dayRange(2026-10-25)` → `from` `2026-10-24T21:00:00Z`, `to` `2026-10-25T22:00:00Z` (a 25-hour day).
  - `formatTime('2026-10-27T05:30:00Z')` → `07:30` and `formatTime('2027-03-26T05:30:00Z')` → `08:30` (after the DST start). Both hold under any device zone because the helpers read `Temporal` wall-clock fields in `PILOT_TIME_ZONE`. A grep test asserts that `apps/mobile/src/appointments/` never calls `toLocaleTimeString`, `getHours` or `getDate`.
  - `minutesFromDayStart` on 2027-03-26 for `08:00` local → `480`.
  - `startsByDay`: a window 08:00–10:00 local on 2026-11-01 with duration 60 → starts `08:00, 08:30, 09:00` keyed `2026-11-01`; a draft window keeps `state: 'draft'`.
  - `layoutDay`: an appointment 08:00–09:00 → `top 128`, `height 64`; a free window 05:00–07:00 → clipped to `top 0`, `height 64`; an appointment 23:30–00:30 → dropped with `hiddenAfter 1`.
  - `Sheet` renders its title, and the backdrop press calls `onClose`.
  - `Segmented` calls `onChange('history')`.
- [x] **Step 2: Run them and confirm they fail.**
- [x] **Step 3: Install and implement.** `npx expo install` is not needed: `npx -y pnpm@12.4.1 --filter @omni/mobile add temporal-polyfill@^1.0.6`. Import `Temporal` from `temporal-polyfill`. `formatTime` and `formatDayHeader` use `Temporal` wall-clock fields, not `Intl` with the device zone.
- [x] **Step 4: Run the mobile tests and the full gate.** Expected: pass, gate exit 0.
- [x] **Step 5: Commit** `feat(mobile): appointment time, slot and timeline helpers; Sheet and Segmented`.

### Task 3: The תורים tab, queries, and the member list

**Files:**
- Create: `apps/mobile/src/appointments/queries.ts`, `AppointmentRow.tsx`, `AppointmentList.tsx`, `MemberAppointments.tsx`, `apps/mobile/src/app/(tabs)/appointments/_layout.tsx`, `index.tsx`
- Modify: `apps/mobile/src/app/(tabs)/_layout.tsx`, `packages/strings/src/catalog.{he,en}.ts`
- Test: `apps/mobile/test/appointments/memberList.test.tsx`, `apps/mobile/test/appointments/tab.test.tsx`

**Interfaces:**
- Consumes: Task 1 client methods; Task 2 `formatRange`, `formatDayHeader`, `localDate`, `Segmented`.
- Produces (`queries.ts`):
  - `apptKeys`:
    - `list(branchId, role, view)` → `['appointments', branchId, role, view]`;
    - `one(branchId, id, role)` → `['appointment', branchId, id, role]`;
    - `calendar(branchId, role, providerId, weekStart)` → `['calendar', …]`;
    - `availability(branchId, role, providerId, typeId, memberId | null, from, durationMinutes | null)` → `['availability', …]`;
    - `types(branchId, role)`;
    - `providers(branchId, role, typeId | null)`;
    - `member(branchId, memberId, role)` → `['member', …]`;
    - `members(branchId, role, search, trainerId | null)`.
  - `invalidateBooking(qc: QueryClient): Promise<void>`: invalidates the five prefixes in Global Constraints.
  - Hooks:
    - `useAppointmentList(view)` with `useInfiniteQuery`, `limit 50`;
    - `useAppointment(id)`;
    - `useOwnMember()`, which reads `member_id` from `me.branches` for the acting branch and is disabled without it;
    - `useAppointmentTypes()`;
    - `useProviders(typeId?)`.
  - All hooks use `staleTime: 60_000`.
- Produces (components):
  - `AppointmentRow({ appt, viewer: 'member' | 'staff', onPress })`. It shows:
    - the leading colour bar from `type.color`;
    - the time range in `Ltr`;
    - the type name in the UI language;
    - the provider's name for members, or the member's name (and partner's) for staff;
    - the words "בוטל" and "היסטוריה" when they apply.
  - `AppointmentList({ view, viewer })`: sections by local day with a `formatDayHeader` header, an empty state and "טעינת עוד".
- Tab: `(tabs)/_layout.tsx` adds `appointments` with `t('tabs.appointments')` = תורים / Appointments in the Ruling 1 order. `index.tsx` renders `MemberAppointments` when the role is `member`, else `StaffCalendar` (Task 6; until then a `Text` stub with testID `staff-calendar-pending`, replaced in Task 6).

- [x] **Step 1: Write failing tests** (`renderScreen` from `test/screens/helpers.tsx`):
  - `member sees upcoming rows grouped by day, newest-first in history`: switching the segment calls `appointments` with `view: 'history'`.
  - `member header shows workouts left and the book button`: member `bookable: true`, `credit.available 3`, `assigned_trainer` set → "אימונים שנותרו: 3" and the `book-self` button.
  - `inactive member sees the rejoin banner and no book button`.
  - `member without a trainer sees the no-trainer note and no book button`.
  - `cancelled row shows the word בוטל`.
  - `tab shows the staff screen for a trainer and never calls calendar as member`: render as `member`, then switch the acting role to `trainer`; `calendar` mock calls all carry role `trainer`. Review Focus 5.
- [x] **Step 2: Run and confirm failure.**
- [x] **Step 3: Implement.** Strings: `tabs.appointments`, `appointments.upcoming`, `appointments.history`, `appointments.empty.upcoming`, `appointments.empty.history`, `appointments.workoutsLeft`, `appointments.bookWith`, `appointments.noTrainer`, `appointments.cancelled`, `appointments.historyTag`, `appointments.loadMore`.
- [x] **Step 4: Run the mobile tests and the full gate.**
- [x] **Step 5: Commit** `feat(mobile): appointments tab and member appointment list`.

### Task 4: Appointment detail, contact, WhatsApp reminder and cancel

**Files:**
- Create: `apps/mobile/src/appointments/AppointmentDetail.tsx`, `CancelSheet.tsx`, `useSubmit.ts`, `apps/mobile/src/app/(tabs)/appointments/[id].tsx`
- Modify: `apps/mobile/src/app/(tabs)/inbox/[id].tsx`, strings
- Test: `apps/mobile/test/appointments/detail.test.tsx`, `apps/mobile/test/appointments/useSubmit.test.tsx`, `apps/mobile/test/tabs/inbox.test.tsx` (extend)

**Interfaces:**
- Consumes: Task 1 `appointment`, `appointmentContact`, `preparedReminder`, `cancelAppointment`, `ApiProblem`; Task 2 `Sheet`; Task 3 `useAppointment`, `invalidateBooking`.
- Produces:
  - `useSubmit<B, R>(send: (body: B, m: Mutation) => Promise<R>): { submit(body: B): Promise<R | undefined>; pending: boolean; error: ApiProblem | ApiNetworkError | null; reset(): void }`.
  - `submit` ignores calls while `pending`.
  - It keeps the last `{bodyJson, key}`: when the next body serialises the same and the last attempt ended in `ApiNetworkError`, it reuses the key; otherwise it makes a new one with `newIdempotencyKey()`.
  - `CancelSheet({ appt, visible, onClose, onDone })`.

- [x] **Step 1: Write failing tests**:
  - `useSubmit reuses the key after a network error and not after a problem`: three calls → keys `k1, k1, k2` (the 2nd after an `ApiNetworkError`, the 3rd after a 409).
  - `useSubmit ignores a second press while pending`. Review Focus 2.
  - `member detail shows message-trainer and no move or cancel` (`allowed_actions: ['contact']`); pressing it calls `Linking.openURL` with the `whatsapp_url`.
  - `trainer detail shows the WhatsApp reminder and the not-delivery note after opening`.
  - `couples reminder asks which partner first` and passes `member_id`.
  - `cancel sends reason, confirmed true and return_credit true by default for a workout`.
  - `cancel of a consultant meeting sends no return_credit and shows no switch`.
  - `cancel VERSION_CONFLICT refetches, shows the message and keeps the reason`. Review Focus 4.
  - `cancel needs a reason`: the confirm button is disabled while the reason is blank.
  - `inbox appointment notification opens the appointment` (`router.push('/(tabs)/appointments/a1')`).
- [x] **Step 2: Run and confirm failure.**
- [x] **Step 3: Implement.**
  - Detail shows: the type and its colour bar, `formatDayHeader` plus `formatRange`, the provider, and for staff the member (and partner).
  - Staff also see the credit line: "מתוך חבילה" / "ללא אימון (אישור מנהל)" / "האימון הוחזר", and "חבילה פגה" when `package_expired_now` is true. For staff the cancel reason and the outside-hours flag "מחוץ לשעות הסניף" show when present.
  - Members see none of these fields; the API does not send them.
  - Actions follow Ruling 11.
- [x] **Step 4: Run the mobile tests and the full gate.**
- [x] **Step 5: Commit** `feat(mobile): appointment detail, contact, reminder and cancel`.

### Task 5: Member self-booking

**Files:**
- Create: `apps/mobile/src/appointments/WeekStrip.tsx`, `TimeChips.tsx`, `SelfBooking.tsx`, `apps/mobile/src/app/(tabs)/appointments/book-self.tsx`
- Modify: strings
- Test: `apps/mobile/test/appointments/selfBooking.test.tsx`, `apps/mobile/test/appointments/weekStrip.test.tsx`

**Interfaces:**
- Consumes: Task 2 `startsByDay`, `rangeOf`, `todayLocal`, `addDays`, `weekOf`, `Sheet`; Task 3 hooks; Task 4 `useSubmit`.
- Produces:
  - `WeekStrip({ days: PlainDate[], selected: PlainDate, onSelect, marks?: Map<string, 'has' | 'none'>, onPrevWeek?, onNextWeek? })`.
    - Seven day cells in RTL order (Sunday at the start edge). Each has the weekday letter and the day number in `Ltr`.
    - "היום" under today. "אין זמנים" as an accessibility label on `none` cells, which are not pressable.
    - Week arrows show only when their handler is given.
  - `TimeChips({ starts: {startsAt: string; state: string}[], selected?: string, onSelect, showDraft: boolean })`. Chips in `Ltr` `HH:MM`; with `showDraft`, a draft start is labelled "טיוטה".

- [x] **Step 1: Write failing tests**:
  - `self-booking asks for the member's trainer and type`: `providers` (member) → one trainer; `appointmentTypes` → one `trainer_session` type, so no type step.
  - `availability is requested once for today to 13 days ahead without member_id`.
  - `days without starts are not pressable`.
  - `confirm books with provider, type and starts_at and no duration`, then invalidates and navigates back to the list.
  - `eligibility NO_CREDIT shows the message and no chips`.
  - `SLOT_UNAVAILABLE refetches availability, keeps the day and clears the time`. Review Focus 3.
  - `MEMBER_SELF_BOOKING_OVERLAP shows the plain error, with no overlap sheet`.
  - `two trainer-session types show a type step first`.
- [x] **Step 2: Run and confirm failure.**
- [x] **Step 3: Implement** per Ruling 3. The confirm sheet reads "קביעת {type} עם {trainer}, {day} ב-{time}". A press calls `useSubmit` with `client.book`.
- [x] **Step 4: Run the mobile tests and the full gate.**
- [x] **Step 5: Commit** `feat(mobile): member self-booking with the assigned trainer`.

### Task 6: Staff day timeline and provider picker

**Files:**
- Create: `apps/mobile/src/appointments/DayTimeline.tsx`, `ProviderPicker.tsx`, `StaffCalendar.tsx`
- Modify: `apps/mobile/src/app/(tabs)/appointments/index.tsx` (replace the stub), strings
- Test: `apps/mobile/test/appointments/staffCalendar.test.tsx`, `apps/mobile/test/appointments/providerPicker.test.tsx`

**Interfaces:**
- Consumes: Task 2 `layoutDay`, `weekOf`, `rangeOf`, `dayRange`, `formatRange`; Task 3 hooks; Task 5 `WeekStrip`.
- Produces:
  - `useProviderChoice(role, ownStaffId): { providers: Provider[]; providerId: string | null; setProviderId(id: string): void; locked: boolean }`. It implements Ruling 5 and stores the choice in AsyncStorage `calendar-provider:{role}`.
  - `providerDefaultType(types: AppointmentType[], kind: 'trainer' | 'consultant'): AppointmentType | undefined`. It returns the first enabled non-couples type of that kind by `name_he`.
  - `DayTimeline({ day, items, onAppt(id), onFree(startsAt) })`.
    - Hour lines and `HH:00` labels on the start edge.
    - Appointment blocks: tinted fill at 16% opacity of `type.color` with a 4 px leading bar, solid.
    - Free blocks: a dashed outline in `colors.border` with "פנוי" or "פנוי · טיוטה" and a "+" icon.
  - `StaffCalendar()`: the picker, then the week strip, then the timeline, plus a floating glass "+" that opens `/(tabs)/appointments/book` with the provider filled.
    - Data: `calendar` for the selected week (`rangeOf(weekStart, weekStart+6)`, provider filter) and `availability` for the same week (provider default type, no `member_id`).
    - Tapping a free block opens `book` with `providerId`, `typeId` and `startsAt` = the first start in that block on the 30-minute grid, from `startsByDay`.

- [x] **Step 1: Write failing tests**:
  - `trainer sees no picker and their own week`: `calendar` is called with `provider_staff_id` = own id and a Sunday-to-Sunday range.
  - `receptionist picker lists consultants only`: `providers` called with `kind: 'consultant'`.
  - `consultant opens on themselves and may pick a trainer`.
  - `manager's stored choice is restored and a stale stored id falls back`.
  - `role switch resets the picker to that role's stored choice`. Review Focus 5.
  - `blocks show time, member and type; a draft free window says פנוי · טיוטה`.
  - `tapping a free block opens book with provider, type and the first grid start`. For a free window 09:10–10:30 → `startsAt` 09:30 local.
  - `week arrows load the previous and next week`.
  - `an appointment after 23:00 shows the hidden-after note`.
- [x] **Step 2: Run and confirm failure.**
- [x] **Step 3: Implement.** Use `ScrollView` with `scrollTo` once on layout to the first item or the current time (Ruling 4). Under reduce-motion there is no animated scroll.
- [x] **Step 4: Run the mobile tests and the full gate.**
- [x] **Step 5: Commit** `feat(mobile): staff day timeline with provider picker and free time`.

### Task 7: Staff booking form, overlap and manager override

**Files:**
- Create: `apps/mobile/src/appointments/BookingForm.tsx`, `MemberSearch.tsx`, `OverlapSheet.tsx`, `OverrideSheet.tsx`, `apps/mobile/src/app/(tabs)/appointments/book.tsx`
- Modify: strings
- Test: `apps/mobile/test/appointments/bookingForm.test.tsx`

**Interfaces:**
- Consumes: Tasks 1–6 (`members`, `availability`, `book`, `useSubmit`, `WeekStrip`, `TimeChips`, `startsByDay`, `useProviders`, `useAppointmentTypes`).
- Produces:
  - `book.tsx` reads route params `providerId?`, `typeId?`, `startsAt?`.
  - `typesForRole(types: AppointmentType[], role: ActingRole): AppointmentType[]`, per Ruling 6.
  - `MemberSearch({ trainerId: string | null, onPick(member: Member), selectedId? })`: debounced 300 ms. Rows show the name, the phone in `Ltr`, "לא פעיל" (disabled) when `bookable` is false, and the credit `available` when the API gives it.
  - `OverlapSheet({ conflicts, onConfirm, onClose })` and `OverrideSheet({ onConfirm(reason), onClose })`.

- [x] **Step 1: Write failing tests**:
  - `trainer: type list has no consultant meeting and no couples type; provider locked to self`.
  - `receptionist: only consultant-meeting types`.
  - `member search filters by the trainer for a trainer session and not for a consultant meeting` (`assigned_trainer_id` present or absent).
  - `inactive member is listed but cannot be picked`.
  - `prefill from a gap preselects provider, type, day and time`.
  - `prefilled time no longer offered leaves no time selected`.
  - `availability carries member_id once a member is picked; draft starts are labelled`.
  - `book sends member_id, provider, type, starts_at`.
  - `overlap: 409 opens the sheet with the conflict times; confirming resends with overlap_confirmation and a new key`.
  - `manager NO_CREDIT offers the override; the trainer does not get it; override resends credit_override with the reason`.
  - `SLOT_UNAVAILABLE refetches availability and keeps member and day`. Review Focus 3.
  - `timeout then retry reuses the key and one booking results`: the first `book` rejects with `ApiNetworkError`, the second resolves; both calls carry the same `idempotencyKey`. Review Focus 2.
- [x] **Step 2: Run and confirm failure.**
- [x] **Step 3: Implement** per Rulings 6–8. After success: `invalidateBooking`, then go back to the timeline on the booked day.
- [x] **Step 4: Run the mobile tests and the full gate.**
- [x] **Step 5: Commit** `feat(mobile): staff booking with overlap confirmation and manager override`.

### Task 8: Move, and Home's next-appointment card

**Files:**
- Create: `apps/mobile/src/appointments/MoveForm.tsx`, `NextAppointmentCard.tsx`, `apps/mobile/src/app/(tabs)/appointments/move/[id].tsx`
- Modify: `AppointmentDetail.tsx` (the move button opens the form), `apps/mobile/src/app/(tabs)/home.tsx`, strings
- Test: `apps/mobile/test/appointments/move.test.tsx`, `apps/mobile/test/tabs/home.test.tsx`

**Interfaces:**
- Consumes: Tasks 1–7 (`moveAppointment`, `availability`, `WeekStrip`, `TimeChips`, `OverlapSheet`, `useSubmit`, `useAppointment`, `invalidateBooking`).
- Produces: `NextAppointmentCard({ appt })`; `MoveForm({ appt })`.

- [x] **Step 1: Write failing tests**:
  - `move asks availability with member_id and the appointment's duration` (for staff).
  - `move sends starts_at, expected_version, confirmed true and the reason`.
  - `move VERSION_CONFLICT refetches, shows the message, keeps the reason and the chosen time`. Review Focus 4.
  - `move overlap resends with overlap_confirmation`.
  - `after-start appointment shows no move or cancel for a trainer` (`allowed_actions: []`).
  - `member home shows the next appointment and workouts left`.
  - `trainer home asks for own upcoming with limit 1`.
  - `manager home keeps the desk link and has no next card`.
- [x] **Step 2: Run and confirm failure.**
- [x] **Step 3: Implement** per Rulings 9 and 13. Strings: `home.placeholder.member`, `home.placeholder.trainer` and `home.placeholder.consultant` are removed. Delete any key no screen uses.
- [x] **Step 4: Run the mobile tests and the full gate.**
- [x] **Step 5: Commit** `feat(mobile): move appointments and the next-appointment card`.

### Task 9: Emulator walkthrough and docs

**Files:**
- Modify:
  - `docs/DECISIONS.md` (D234);
  - `docs/STATUS.md`;
  - `docs/WORKLOG.md` (append-only handoff per `docs/COLLABORATION.md`);
  - `docs/FRONTEND_PLAN.md` (the appointment screens as built);
  - `docs/pilot/LAUNCH_READINESS.md` (iOS checks);
  - this plan (tick boxes).

- [x] **Step 1: Walk through on the Android emulator** against the local stack, with synthetic data only: a trainer with a published week, a consultant, a receptionist, a manager, and one member with a package and one without. Record pass or fail for each:
  1. member list, both segments;
  2. member self-booking, plus a member with no credit;
  3. message-trainer opens WhatsApp (or the share sheet on an emulator without WhatsApp);
  4. trainer timeline: the week, a draft gap, and booking from a gap;
  5. receptionist books a consultant meeting from "+";
  6. staff overlap confirmation;
  7. manager override;
  8. move, then cancel with the workout returned;
  9. notification → open the appointment;
  10. dark mode, English LTR and reduce motion.

  Record anything not run, and why. iOS is not run.
- [x] **Step 2: Docs.**
  - **DECISIONS:** D234, the user's five answers of 2026-10-25 (Spec section), source "Explicit user answers, 2026-10-25".
  - **STATUS:** plan 18 built, stacked on #30.
  - **FRONTEND_PLAN:** what is built, with Rulings 1–13 marked as Claude rulings.
  - **WORKLOG:** the handoff, with the gate output.
- [x] **Step 3: Final gate**, quoting its output. Then commit `docs: plan 18 built` and push the branch.
- [ ] **Step 4: Whole-branch Opus review** (`708dbfc..HEAD`). Fix Critical and Important findings, then rerun the gate. Open the PR against `feat/card-branch-screens` with rulings, deferred minors and the walkthrough results. No auto-merge until #29 and #30 have merged and the base is retargeted to `main`.

## Not in this plan

- Plan 19:
  - booking couples sessions;
  - standing weekly times (series screens);
  - trainer hand-off to another trainer's slot (D136);
  - duration change (D168);
  - D210 personal colours and the colour picker;
  - D212 holidays on the calendar (needs the reviewed per-year table first).
- Provider availability editing screens (option B), member administration screens (option C).
- The Windows Electron app.
- Side-by-side multi-provider views (user chose one provider at a time).
- Attendance (D107: none in the pilot).
