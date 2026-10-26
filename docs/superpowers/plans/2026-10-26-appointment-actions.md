# Appointment actions and the member page (phone) — Implementation Plan (plan 19)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Staff and members get the remaining appointment workflows in the iOS/Android app, on the API that already exists.
- Booking couples sessions (staff and either partner).
- A staff member page: workouts left, upcoming appointments, the assigned trainer (change it), the couple partner (link and unlink) and standing weekly times.
- Standing weekly times: list, add, edit, stop, from the member page.
- Trainer hand-off of a session to another trainer (D136).
- Duration change (D168).
- A move may overlap the appointment's own current time.

**Architecture:**
- **Clients:** screens live in `apps/mobile` (Expo SDK 58, Expo Router, TanStack Query 5), as in plan 18. New typed methods in `packages/api-client`; new Zod schemas in `packages/api-contract`.
- **API:** one change. `GET /availability` takes `exclude_appointment_id` (staff only), so a move can reuse the appointment's own time. Every other route exists: couples (plan 15), standing series (plan 8), member reassignment (plan 14), move/hand-off/duration (plan 3).
- **Domain:** the server stays the judge, as in plan 18. The phone shows only what `allowed_actions` and the role allow, and maps every refusal to its error copy.
- **Time:** `Temporal` in `Asia/Jerusalem`, never the device zone. Standing slots are weekday 0 (Sunday) to 6 plus a local `HH:MM`, on the 30-minute grid (D169).

**Tech Stack:** as plan 18. No new dependency.

**Spec:**
- User answers, 2026-10-26, recorded as D235 in Task 8:
  - plan 19 = the existing-API screens (couples booking, standing times, hand-off, duration change, the move fix); plan 20 = D210/D214 personal colours and D212 holidays, backend and screens together;
  - a staff member page holds the assigned trainer (D124 change), the couple partner (link/unlink) and standing weekly times;
  - standing weekly times live on the member page.
- D234 (two plans, staff day timeline, provider picker); plan 18's Global Constraints and Rulings 1–13 still hold.
- `docs/DECISIONS.md`:
  - D124/D224: consultants and managers reassign trainers; future sessions with the old trainer stay; reassigning either linked partner reassigns both; both trainers are notified.
  - D136: trainer hand-off needs confirmation; D141 after start only a manager.
  - D168: duration change by the provider's roles (server `allowed_actions` includes `duration`).
  - D188–D191: standing times — trainer for own trainees, manager on their behalf with a reason; inside the trainer's default week; stop by itself on reassignment; skipped occurrences notify the trainer; change/stop asks keep (default) or cancel for booked future occurrences.
  - D205/D224–D226: couples — linked by consultant or manager, same current trainer, one partner at a time; staff or either partner book; manager override per partner.
  - D098/D206/D213/D223: inactive members keep everything and get no new bookings.
- The API as built:
  - `apps/api/src/routes/couples.ts`, `packages/api-contract/src/couples.ts`;
  - `apps/api/src/routes/standing-series.ts`, `apps/api/src/standing/series.ts` (bodies at lines 55–78, `listSeries` at 318, write results `{ series, occurrences }` / `{ series, occurrences, cancelled }` / `{ series, cancelled }`);
  - `apps/api/src/routes/members.ts:145,156` (assignments list, reassign), `packages/api-contract/src/members.ts:165-186`;
  - `apps/api/src/routes/booking-write.ts:67,135` (duration), `apps/api/src/booking/move.ts:174-206` (hand-off rules);
  - `apps/api/src/routes/booking-read.ts:273` (availability);
  - `packages/booking-domain/src/permissions.ts` (`allowedActions`).

## Global Constraints

- **Worktree and branch:**
  - Worktree `C:\dev\omni-wt-plan19`, branch `feat/appointment-actions`, stacked on `feat/appointment-screens` (PR #31, stacked on #30 and #29).
  - GitHub Actions minutes are used up until 2026-11-01. The PR is opened with base `feat/appointment-screens` and waits. Do not bypass the `main` ruleset.
- **Commands:**
  - pnpm runs as `npx -y pnpm@12.4.1`.
  - Mobile tests: `npx -y pnpm@12.4.1 --filter @omni/mobile test`. Contract and client: `--filter @omni/api-contract test`, `--filter @omni/api-client test`. API: `npx vitest run --project api <file>` after `npx supabase db reset`.
  - Full gate after every task: `npx supabase db reset >/dev/null 2>&1 && bash scripts/gate.sh`, exit 0. Use `set -o pipefail` whenever its output is piped.
  - `FILE_MANIFEST.json`: stage the files, run `node scripts/update-manifest.mjs`, `git add FILE_MANIFEST.json`, then commit.
- **Data:** synthetic only. Send no live message. Never read `.env` files.
- **Copy:** every new string has a key in `packages/strings/src/catalog.he.ts` and `catalog.en.ts`; no line contains `draft copy`. Hebrew follows D204 (`g(m, f, slash)` when the form of address is known; impersonal "אפשר/צריך + infinitive" otherwise; gerund buttons). Error codes reuse `errors.ts`; add a code only if it is missing.
  - Fixed terms (plan 18's list still applies): מתאמנים (members screen title and button), בן/בת זוג (partner), קישור כזוג (link), ביטול הקישור (unlink), החלפת מאמן (change trainer), תורים קבועים (standing weekly times), הוספת תור קבוע (add), עצירה (stop), העברה למאמן אחר (hand-off), שינוי משך (duration change), דקות (minutes), אימונים זוגיים שנותרו (couples workouts left), להשאיר / לבטל (keep / cancel booked future sessions).
  - Weekday names reuse `hours.weekday.0..6` (long) and `appointments.weekdayShort.0..6`.
- **Colours, RTL, glass, time, writes, query keys:** exactly as plan 18's Global Constraints. Every new write invalidates with `invalidateBooking(qc)` plus the new prefixes `['standing']` and `['couple']`.
- **Roles (server-enforced; the phone hides what the role cannot do):**
  - member page read: trainer, consultant, receptionist, manager;
  - change trainer, link and unlink: consultant, manager;
  - standing times: trainer (own trainee only) and manager; nobody else ever calls `/standing-series`;
  - hand-off: trainer (own session, `allowed_actions` has `move`) and manager, workout kinds only;
  - duration: `allowed_actions` has `duration`.
- **iOS testing waits for a Mac.**

## Rulings in this plan (Claude, not user-confirmed; listed in the PR)

1. **Members screen:** staff reach it from a "מתאמנים" button in the תורים tab header (staff only) and from the member's name on an appointment detail. It reuses `MemberSearch`; a trainer's list opens narrowed to their own trainees, with a switch "כל המתאמנים" to search everyone. Routes: `/(tabs)/appointments/members` and `/(tabs)/appointments/member/[id]`.
2. **Member page order:** name and state ("לא פעיל" when not `active`, membership expiry when set); workouts left (personal, and couples when `couples_credit` is set); assigned trainer; partner; standing weekly times (trainer of this member and manager only); upcoming appointments (`GET /appointments?member_id=&view=upcoming&limit=20`, tap opens the detail); a "קביעת תור" button opening the booking form with the member preselected.
3. **Change trainer:** a sheet lists trainers from `GET /providers?kind=trainer` (enabled trainer profile, excluding the current one), a required reason (1–500), and two fixed notes: future sessions with the old trainer stay (D124) and standing times with the old trainer stop (D188). For a linked member it adds "גם בן/בת הזוג יעברו למאמן הזה" (D224). Sends `ReassignBody` with the member's version.
4. **Link partner:** a full screen with `MemberSearch` narrowed by `assigned_trainer_id` = this member's trainer (D224). The member themself, members already in a couple (`couple_id` set) and inactive members are listed but disabled, with the reason as a word. A confirm sheet names both members; it sends `member_ids` [this, picked] with both versions. A member without an assigned trainer shows "צריך קודם לשייך מאמן" and no link button.
5. **Unlink:** a sheet with a required reason; it reads the couple (`GET /couples/:id`) for its version when opened. `COUPLE_HAS_FUTURE_SESSIONS` shows its error copy and keeps the sheet open.
6. **Standing times section:** lists the series of the member's current trainer's profile (from `GET /providers`, the trainer's enabled `trainer` profile) whose `member_id` or `partner_member_id` is this member, active first, then stopped ones (the server keeps them 28 days) labelled "נעצר". Each shows its slots as "יום ב׳ 19:00 · 60 דקות", and the next skipped occurrences with `errorMessage(reason)`. Without an assigned trainer the section is hidden.
7. **Series form** (`/(tabs)/appointments/standing/[memberId]`, `?seriesId=` to edit): type (personal; couples too when the member is linked), then 1–14 slot rows, each weekday chips (Sunday first), time chips 06:00–22:30 every 30 minutes, and minutes −/+ in steps of 15 (15–240, default the type's `default_duration_minutes`). A manager must enter a reason; a trainer may leave it empty. Edit and stop ask "תורים שכבר נקבעו: להשאיר / לבטל", default להשאיר (D191), sent as `booked_future`. After a write, a summary lists the occurrences the server returned: booked count, and each skipped date with its reason.
8. **Couples booking (staff):** couples types join the trainer-session types offered to trainers, consultants and managers. For a couples type, member search lists only linked members (others disabled, "לא מקושר/ת לזוג"), narrowed to the provider's trainees as for personal sessions; the picked row shows "{name} + {partner}". The manager override also opens on `PARTNER_NO_CREDIT` and `PARTNER_PACKAGE_EXPIRED` (D226).
9. **Couples self-booking (member):** a linked member's type step offers the couples types beside the personal ones; the header shows both counts. Partner refusals show their `PARTNER_*` copy.
10. **Hand-off** (`/(tabs)/appointments/handoff/[id]`, from the detail when the role is trainer or manager, the kind is a workout and `allowed_actions` has `move`): pick a trainer (enabled trainer profile, not the current provider), then a day and time from that trainer's availability with the appointment's duration and no `member_id`, showing **only** `published_locked` windows (the server requires published time for a hand-off). A required reason; the confirm sheet names the new trainer and says both trainers are notified; sends `MoveBody` with `provider_staff_id`, `confirmed: true`.
11. **Duration change:** a sheet from the detail (when `allowed_actions` has `duration`) with minutes −/+ in steps of 15 (15–240), starting at the current duration, a required reason, and the new end time shown. Sends `DurationBody`. `MEMBER_OVERLAP_CONFIRMATION_REQUIRED` opens the existing overlap sheet; slot errors keep the sheet open.
12. **Move with own time:** the move screen sends `exclude_appointment_id` = the appointment's id, so times overlapping its own current range are offered (plan 18 ruling 9's limitation removed).

## Review Focus

1. **Someone else changed the member first.** Link, unlink and change-trainer answered `VERSION_CONFLICT` refetch the member (and the picked member or couple), show the message, keep the reason and the selection, and resend only on a new press. Tests in Tasks 3 and 4.
2. **Reassigning one partner moves both.** After a successful change on a linked member, the partner's page and both trainers' lists are fresh: the write invalidates every `['member']` and `['members']` key. Test in Task 3.
3. **Hand-off into draft time.** A target trainer's draft windows are never offered, so a hand-off cannot fail with `OUTSIDE_AVAILABILITY` for that reason; if the server still refuses, the chosen time clears and availability refetches. Test in Task 6.
4. **A role that may not see standing times.** A consultant (or a consultant who is also a trainer, acting as consultant) never sends a `/standing-series` request and sees no section; a trainer viewing someone else's trainee sees none either. Test in Task 4.
5. **Slot labels on a device in another zone or locale.** Weekday 0 is Sunday and `local_time` is shown as sent, whatever the device zone or first day of week; a series slot on a DST-change Friday still shows its local `HH:MM`. Test in Task 4.

---

## File Structure

```
apps/api/src/routes/booking-read.ts           availability: exclude_appointment_id (staff only)
apps/api/test/booking-read.test.ts            exclude tests
apps/api/test/contract-responses.test.ts      series, couple, reassign, duration responses parse
packages/api-contract/src/appointments.ts     DurationBody; AvailabilityQuery gains exclude_appointment_id
packages/api-contract/src/standing.ts         StandingSlot, StandingOccurrence, StandingSeries, SeriesList,
                                              SeriesWriteResult, CreateSeriesBody, ChangeSeriesBody, StopSeriesBody
packages/api-contract/src/index.ts            re-export
packages/api-client/src/client.ts             9 methods + availability exclude param
packages/strings/src/{catalog.he,catalog.en}.ts

apps/mobile/src/members/queries.ts            memberKeys + useMember, useMemberUpcoming, useCouple, useTrainerProfile,
                                              useStandingSeries
apps/mobile/src/members/MembersScreen.tsx     search screen (ruling 1)
apps/mobile/src/members/MemberPage.tsx        sections (ruling 2)
apps/mobile/src/members/ReassignSheet.tsx     ruling 3
apps/mobile/src/members/LinkPartner.tsx       ruling 4
apps/mobile/src/members/UnlinkSheet.tsx       ruling 5
apps/mobile/src/members/StandingSection.tsx   ruling 6
apps/mobile/src/members/SeriesForm.tsx        ruling 7 (+ StopSeriesSheet inside)
apps/mobile/src/members/slots.ts              formatSlot, gridTimes, clampMinutes (pure)
apps/mobile/src/appointments/HandoffForm.tsx  ruling 10
apps/mobile/src/appointments/DurationSheet.tsx ruling 11
apps/mobile/src/appointments/{BookingForm,SelfBooking,MemberSearch,MoveForm,AppointmentDetail,StaffCalendar,
                              MemberAppointments}.tsx   changes
apps/mobile/src/app/(tabs)/appointments/members.tsx, member/[id].tsx, standing/[memberId].tsx,
                                        link/[memberId].tsx, handoff/[id].tsx
apps/mobile/test/members/*.test.ts(x), apps/mobile/test/appointments/{handoff,duration}.test.tsx
```

---

### Task 1: Availability can exclude the appointment being moved

**Files:**
- Modify: `apps/api/src/routes/booking-read.ts:273-480`, `packages/api-client/src/client.ts` (the inline `availability` query type gains `exclude_appointment_id?: string`; the contract has no availability query schema)
- Test: `apps/api/test/booking-read.test.ts` (inside `describe('GET /availability')`), `packages/api-client/test/client.test.ts`

**Interfaces:**
- Produces: query param `exclude_appointment_id` (uuid). Staff only. The appointment must be visible to the viewer (else `NOT_FOUND`); when it is confirmed and its `provider_staff_id` equals `provider_staff_id`, its exact `[starts_at, ends_at)` range is removed from `busy` before `freeWindows`. For another provider it changes nothing. A member sending it gets `INVALID_REQUEST` on field `exclude_appointment_id`.

- [x] **Step 1: Write the failing tests** in `booking-read.test.ts`, reusing the world and helpers already in that describe:
  - `it('exclude_appointment_id frees the appointment's own range for its provider')`: book a 60-minute session 10:00–11:00 in a free window 09:00–13:00; without the param no start in [09:30, 10:30] is offered for 60 minutes; with it, 09:30, 10:00 and 10:30 are offered.
  - `it('exclude_appointment_id for another provider changes nothing')`: same session; availability of a second trainer with the param equals the response without it.
  - `it('exclude_appointment_id from a member is INVALID_REQUEST')`: `problem.code === 'INVALID_REQUEST'` and the field is `exclude_appointment_id`.
  - `it('an unknown exclude_appointment_id is NOT_FOUND')`: `randomUUID()` → 404 `NOT_FOUND`.
- [x] **Step 2: Run** `npx supabase db reset >/dev/null 2>&1; npx vitest run --project api apps/api/test/booking-read.test.ts -t exclude` — expect 4 FAIL.
- [x] **Step 3: Implement** in the route: parse with `uuidParam(q, 'exclude_appointment_id')`; reject for members with `invalid('exclude_appointment_id', 'Not allowed for a member.')`; load the row with `getAppointment(tx, id, now)` from `apps/api/src/booking/load.ts:648` (RLS-respecting, as `move.ts` uses it); `NOT_FOUND` when absent; filter `busy` by exact instant equality when the row is confirmed and same provider. Add the param to the client's `availability` query type.
- [x] **Step 4: Run** the four tests, then the whole file — expect PASS. Client test: `availability` with `exclude_appointment_id` puts it in the query string.
- [x] **Step 5: Commit** `feat(api): availability can exclude the appointment being moved`.

### Task 2: Contracts and the typed client

**Files:**
- Create: `packages/api-contract/src/standing.ts`
- Modify: `packages/api-contract/src/appointments.ts` (`DurationBody`), `packages/api-contract/src/index.ts`, `packages/api-client/src/client.ts`, `apps/mobile/test/screens/mocks.ts` (new client methods as `jest.fn()`)
- Test: `packages/api-contract/test/contract.test.ts`, `packages/api-client/test/client.test.ts`, `apps/api/test/contract-responses.test.ts`

**Interfaces:**
- Produces (contract; requests strict, responses tolerant with `open()` enums, as plan 18):
  - `DurationBody = { duration_minutes: 15..240 step 15, expected_version, confirmed: true, reason 1–500, overlap_confirmation? }`.
  - `StandingSlot = { id: string, weekday: 0..6, local_time: 'HH:MM', duration_minutes: number }`; `StandingSlotBody = { weekday, local_time, duration_minutes? }`.
  - `StandingOccurrence = { local_date, local_time, outcome: open(['booked','skipped']), reason?: string, appointment_id?: string, appointment_status?: string }`.
  - `StandingSeries = { id, version, member_id, member_name: string|null, partner_member_id: string|null, partner_name: string|null, appointment_type_id, books_from, state: open(['active','stopped']), stop_reason: string|null, slots: StandingSlot[], occurrences?: StandingOccurrence[] }`.
  - `SeriesList = { series: StandingSeries[] }` (inside `Ok`); `SeriesWriteResult = { series: StandingSeries, occurrences?: StandingOccurrence[], cancelled?: unknown[] }`.
  - `CreateSeriesBody`, `ChangeSeriesBody`, `StopSeriesBody` mirroring `apps/api/src/standing/series.ts:61-78` (`booked_future: 'keep'|'cancel'`).
- Produces (client, all `(…, role: ActingRole, m?: Mutation)` for writes, as plan 18):
  - `changeDuration(branchId, id, b: DurationBody, role, m): Promise<Appointment>` — `PATCH /appointments/:id/duration`
  - `couple(branchId, coupleId, role): Promise<Couple>`; `linkCouple(branchId, b: LinkCoupleBody, role, m): Promise<CoupleResult>`; `unlinkCouple(branchId, coupleId, b: UnlinkCoupleBody, role, m): Promise<CoupleResult>`
  - `reassignTrainer(branchId, memberId, b: ReassignBody, role, m): Promise<ReassignResult>`
  - `standingSeries(branchId, profileId, role): Promise<StandingSeries[]>`; `createSeries(branchId, profileId, b, role, m)`, `changeSeries(branchId, profileId, seriesId, b, role, m)`, `stopSeries(branchId, profileId, seriesId, b, role, m)`: `Promise<SeriesWriteResult>`
  - `appointments` already takes `member_id` (`AppointmentListQuery`, `appointments.ts:160`); no change.

- [x] **Step 1: Write the failing contract tests:** each request schema rejects an unknown key and accepts a minimal valid body; `DurationBody` rejects 50 and 255; `StandingSlotBody` rejects weekday 7 and `local_time: '7:00'`; responses accept an unknown `outcome` value.
- [x] **Step 2: Write the failing client tests:** each method's method, path, `Idempotency-Key` on writes, acting-role header, and parsed result, against the existing fetch stub.
- [x] **Step 3: Write the failing API response tests** in `contract-responses.test.ts`: create a series for a seeded trainer/trainee, list it, change it, stop it; link and read a couple; reassign; change a duration — each response parses with the new strict-enough contract (`Ok(SeriesList)`, `Ok(SeriesWriteResult)`, `Ok(Couple)`, `Ok(CoupleResult)`, `Ok(ReassignResult)`, `Ok(Appointment)`).
- [x] **Step 4: Run all three** — expect FAIL. **Implement** the schemas and methods. **Run** — expect PASS.
- [x] **Step 5: Commit** `feat(contract): standing series, duration and couple client methods`.

### Task 3: Members screen, member page, change trainer

**Files:**
- Create: `apps/mobile/src/members/{queries.ts,MembersScreen.tsx,MemberPage.tsx,ReassignSheet.tsx}`, routes `members.tsx`, `member/[id].tsx`
- Modify: `StaffCalendar.tsx` (header "מתאמנים" button, staff only), `AppointmentDetail.tsx` (staff: member and partner names are links to the member page), `MemberSearch.tsx` (optional `disabledReason?: (m: Member) => string | null` prop, default today's inactive rule), catalogs
- Test: `apps/mobile/test/members/{memberPage,reassign}.test.tsx`

**Interfaces:**
- Produces: `memberKeys = { one(branchId, id, role), upcoming(branchId, id, role), couple(branchId, coupleId, role), series(branchId, profileId, role) }` with first elements `'member'`, `'appointments'`, `'couple'`, `'standing'`. Hooks `useMember(id)`, `useMemberUpcoming(id)`, `useCouple(coupleId | null)`, `useTrainerProfile(staffId | null): string | null` (the enabled `trainer` profile id from `useProviders()`), `useStandingSeries(profileId | null, enabled: boolean)`.
- Produces: `MemberSearch` prop `disabledReason`. Route `/(tabs)/appointments/member/{id}`.

- [x] **Step 1: Failing tests (`memberPage.test.tsx`):** sections render in ruling 2's order for a manager; "לא פעיל" shows for `active: false`; couples count shows only when `couples_credit` is set; upcoming rows open `/(tabs)/appointments/{id}`; "קביעת תור" pushes the book route with `memberId`; the calendar header button is absent for the member role; tapping the member name on a staff detail opens the member page.
- [x] **Step 2: Failing tests (`reassign.test.tsx`):** button shown to consultant and manager only; trainer list excludes the current trainer; the D224 note shows only for a linked member; a send carries `trainer_staff_id`, `expected_member_version`, `reason`; `VERSION_CONFLICT` refetches the member, keeps reason and choice (Review Focus 1); success invalidates `['member']` and `['members']` (Review Focus 2).
- [x] **Step 3: Run** — FAIL. **Implement.** `book.tsx` and `BookingForm` accept `memberId` and preselect it after loading the member.
- [x] **Step 4: Run** the mobile suite — PASS.
- [x] **Step 5: Commit** `feat(mobile): member page and trainer change`.

### Task 4: Partner link and unlink, standing weekly times

**Files:**
- Create: `apps/mobile/src/members/{LinkPartner.tsx,UnlinkSheet.tsx,StandingSection.tsx,SeriesForm.tsx,slots.ts}`, routes `link/[memberId].tsx`, `standing/[memberId].tsx`
- Modify: `MemberPage.tsx`, catalogs
- Test: `apps/mobile/test/members/{partner,standing,slots}.test.ts(x)`

**Interfaces:**
- Consumes: Task 2 client methods; Task 3 hooks and `disabledReason`.
- Produces: `formatSlot(slot: { weekday: number; local_time: string; duration_minutes: number }, t): string`; `gridTimes(): string[]` (`'06:00'`…`'22:30'`, 34 entries); `clampMinutes(n: number): number` (15–240, multiple of 15).

- [x] **Step 1: Failing pure tests (`slots.test.ts`):** `gridTimes()` has 34 entries from `06:00` to `22:30`; `clampMinutes(10) === 15`, `clampMinutes(250) === 240`; `formatSlot({ weekday: 0, local_time: '19:00', duration_minutes: 60 })` is "יום א׳ 19:00 · 60 דקות" in Hebrew and starts with "Sun" in English, with the jest timezone set to `Europe/London` (Review Focus 5).
- [x] **Step 2: Failing tests (`partner.test.tsx`):** link button for consultant and manager only and only with an assigned trainer; the search is narrowed by `assigned_trainer_id`; self, linked and inactive members are disabled with a word; confirm sends both ids and versions in that order; `VERSION_CONFLICT` refetches both members and keeps the pick; unlink reads the couple version, requires a reason, and keeps the sheet open on `COUPLE_HAS_FUTURE_SESSIONS`.
- [x] **Step 3: Failing tests (`standing.test.tsx`):** for a consultant, and for a trainer viewing another trainer's trainee, no `standingSeries` call is made and no section renders (Review Focus 4); for the member's trainer the section lists only this member's series (also as partner), active before stopped, with skipped reasons; the form sends `CreateSeriesBody` with slots and the type; a manager cannot save without a reason, a trainer can; edit and stop send `booked_future: 'keep'` unless "לבטל" is chosen; the summary after a write lists booked count and skipped dates.
- [x] **Step 4: Run** — FAIL. **Implement.** **Run** the mobile suite — PASS.
- [x] **Step 5: Commit** `feat(mobile): partner link and standing weekly times`.

### Task 5: Couples booking

**Files:**
- Modify: `BookingForm.tsx` (`typesForRole`, member search filter, override codes), `SelfBooking.tsx`, `MemberAppointments.tsx` (couples count), catalogs
- Test: `apps/mobile/test/appointments/{bookingForm,selfBooking,memberList}.test.tsx`

**Interfaces:**
- Produces: `typesForRole` returns `couples_session` types for trainer, consultant and manager; `FUNDING` gains `PARTNER_NO_CREDIT` and `PARTNER_PACKAGE_EXPIRED`.

- [x] **Step 1: Failing tests:** a trainer's type list includes the couples type and a receptionist's does not; for a couples type, unlinked members are disabled with "לא מקושר/ת לזוג" and the picked row shows both names; the book body has the one `member_id` (no partner field); a manager's `PARTNER_NO_CREDIT` opens the override sheet and resends with `credit_override`; a linked member's self-booking offers the couples type and shows both counts; an unlinked member's does not offer it; `PARTNER_OVERLAP` shows its copy.
- [x] **Step 2: Run** — FAIL. **Implement.** **Run** the mobile suite — PASS.
- [x] **Step 3: Commit** `feat(mobile): couples booking`.

### Task 6: Hand-off, duration change, move over own time

**Files:**
- Create: `apps/mobile/src/appointments/{HandoffForm.tsx,DurationSheet.tsx}`, route `handoff/[id].tsx`
- Modify: `AppointmentDetail.tsx` (two actions), `MoveForm.tsx` (`exclude_appointment_id`), catalogs
- Test: `apps/mobile/test/appointments/{handoff,duration,move,detail}.test.tsx`

**Interfaces:**
- Consumes: `changeDuration`, `availability` with `exclude_appointment_id` (Tasks 1–2); `useSubmit`, `OverlapSheet`, `startsByDay`, `WeekStrip`, `TimeChips` (plan 18).

- [x] **Step 1: Failing tests (`detail.test.tsx`):** "העברה למאמן אחר" shows for a trainer or manager on a workout session with `move` allowed, not for a consultant meeting or a receptionist; "שינוי משך" shows only with `duration` allowed.
- [x] **Step 2: Failing tests (`handoff.test.tsx`):** the trainer list excludes the current provider; a response with one draft and one published window offers starts only from the published one (Review Focus 3); the body has `provider_staff_id`, `starts_at`, `expected_version`, `confirmed: true`, `reason`; `OUTSIDE_AVAILABILITY` clears the time and refetches.
- [x] **Step 3: Failing tests (`duration.test.tsx`):** −/+ clamps at 15 and 240; the new end time shows; the body is `DurationBody`; `MEMBER_OVERLAP_CONFIRMATION_REQUIRED` opens the overlap sheet and the resend carries `overlap_confirmation` with a new idempotency key.
- [x] **Step 4: Failing test (`move.test.tsx`):** the availability call includes `exclude_appointment_id: appt.id`.
- [x] **Step 5: Run** — FAIL. **Implement.** **Run** the mobile suite — PASS.
- [x] **Step 6: Commit** `feat(mobile): hand-off, duration change and move over own time`.

### Task 7: Full gate and whole-branch review

- [x] **Step 1:** `npx supabase db reset >/dev/null 2>&1 && bash scripts/gate.sh` — exit 0; quote the counts.
- [x] **Step 2:** whole-branch Opus review of `dc460e1..HEAD`; fix Critical and Important findings test-first; rerun the gate.

### Task 8: Emulator walkthrough and docs

**Files:**
- Modify: `docs/DECISIONS.md` (D235), `docs/STATUS.md`, `docs/FRONTEND_PLAN.md`, `docs/WORKLOG.md`, `apps/mobile/README.md` (walkthrough notes), this plan (tick boxes)

- [x] **Step 1: Walk through on the Android emulator** against the local stack, synthetic data only, recording pass or fail: (1) members screen as trainer and manager; (2) change trainer of a linked member, both partners move; (3) link and unlink a couple, plus unlink refused with a future couples session; (4) add, edit and stop a standing series, with one skipped occurrence shown; (5) staff books a couples session; (6) a linked member self-books one; (7) manager override for a partner without credit; (8) hand-off to another trainer's published time; (9) duration change; (10) move by 30 minutes over the session's own time; (11) the plan 18 leftovers: keyboard in the cancel and override sheets, hiding a certificate; (12) dark mode and English LTR. iOS is not run.
- [x] **Step 2: Docs.** DECISIONS D235 (the three answers of 2026-10-26, "Explicit user answers, 2026-10-26, asked while planning plan 19"); STATUS (plan 19 built, stacked on #31; plan 20 next); FRONTEND_PLAN (built, rulings 1–12 marked as Claude rulings); WORKLOG handoff with the gate output.
- [ ] **Step 3: Final gate**, quote it; commit `docs: plan 19 built`; push; open the PR against `feat/appointment-screens` with rulings, deferred minors and walkthrough results. No auto-merge until the stack below has merged and the base is retargeted to `main`.

## Not in this plan

- Plan 20: D210/D214 personal colours (table, API, picker) and D212 holidays (reviewed per-year table, generator, API, calendar markers).
- Member administration beyond this page: packages, activity, membership expiry, registration, revoke (API exists, plan 14).
- Provider availability editing screens; the Windows Electron app; attendance (D107).
