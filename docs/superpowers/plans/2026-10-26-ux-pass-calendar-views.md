# Usability pass and calendar views (phone) — Implementation Plan (plan 20)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The phone app becomes easy for a technophobic audience (D237), and everyone gets Google Calendar-style day, week and month views.
- After each action, a confirmation window says what happened.
- Reason-required buttons stay active and explain what is missing when tapped.
- The week picker shows the month, has worded buttons and opens on the first week with free times.
- Desk Home lists today's appointments and offers large shortcuts.
- Day / week / month / list views exist for every role, and the phone remembers each person's last choice.
- The rest of the plan 19 friction list and its user-visible leftovers are fixed.

**Architecture:**
- **Clients:** `apps/mobile` only, plus one `packages/api-client` method. No API, contract or database change.
- **Shared parts:** new shared parts live in `apps/mobile/src/ui/` (feedback window, period header) and a new `apps/mobile/src/calendar/` folder (view switch, preference, week grid, month grid, range data, date text).
- **Data:** staff read `GET /calendar` (31-day cap, already used by the day timeline). Members read `GET /appointments?view=all&status=confirmed&from=&to=` (their own rows, by RLS) through a new client method that follows the pages.
- **Time:** `Temporal` in `Asia/Jerusalem`, as before.

**Tech Stack:** as plans 18–19. No new dependency.

**Spec:**
- User answers, 2026-10-26 (recorded as D238 and D239 in Task 10):
  - The pass itself: do the recommended option (the usability pass before colours/holidays). All four of its questions were answered with the recommended option:
    - success = a centred window with a summary and one large "סגירה" button;
    - reason-required buttons = always active, and a tap without a reason shows a red line under the box and puts the cursor there;
    - week = open on the first week with free times and say so; the heading shows the month and dates; worded "שבוע קודם" / "שבוע הבא" buttons;
    - desk Home = today's branch appointments plus large shortcuts (קביעת תור, מתאמנים, אישורים בדלפק).
  - Calendar views. The user's words: "we need to make sure we include a google calander style day/week/month viewing options for everyone."
    - Build them in this pass.
    - Week view = the Google-style time grid ("option 1, which is also how its done in Calmark").
    - The tab remembers each person's last choice; the first time, staff start on יום and members on רשימה.
- D236 (centred pop-ups), D237 (technophobic audience), the plan 19 WORKLOG friction list and its deferred minors.
- Plans 18–19 Global Constraints and rulings still hold unless a ruling below changes them.
- The API as built:
  - `apps/api/src/routes/booking-read.ts:503` (`GET /appointments`, `view` ∈ upcoming/history/all, optional `from`/`to`, uncapped);
  - `booking-read.ts:557` (`GET /calendar`, staff only, `from`/`to` required, 31-day cap, confirmed only, optional `provider_staff_id`);
  - `booking-read.ts:273` (`GET /availability`, 31-day cap).

## Global Constraints

- **Worktree and branch:**
  - Worktree `C:\dev\omni-wt-ux`, branch `feat/ux-pass`, stacked on `feat/appointment-actions` (PR #32, on #31, #30, #29).
  - GitHub Actions minutes are used up until 2026-11-01. The PR is opened with base `feat/appointment-actions` and waits.
- **Commands:**
  - pnpm = `npx -y pnpm@12.4.1`.
  - Mobile tests: `npx -y pnpm@12.4.1 --filter @omni/mobile test` (one file: `npx jest <file>` from `apps/mobile`). Strings: `--filter @omni/strings test`. Client: `--filter @omni/api-client test`.
  - Full gate at the end of each task: `npx supabase db reset >/dev/null 2>&1 && bash scripts/gate.sh`, exit 0; use `set -o pipefail` when piping. Run it with Metro, the API and the emulator stopped.
  - `FILE_MANIFEST.json`: stage the files, run `node scripts/update-manifest.mjs`, `git add FILE_MANIFEST.json`, then commit.
- **Line endings and formatting:**
  - Mobile `src` and `test` files are CRLF; string catalogs and docs are LF. Preserve each file's endings.
  - Never run prettier: the repo has no config.
- **Data:** synthetic only. Send no live message. Never read `.env` files.
- **Copy:**
  - Every new string has a key in `packages/strings/src/catalog.he.ts` and `catalog.en.ts`.
  - Hebrew follows D204: `g(m, f, slash)` when the form of address is known (staff copy about a member uses `tAbout(member.form_of_address, …)`); impersonal "אפשר/צריך + infinitive" otherwise; gerund buttons.
  - The values fixed in this plan are used verbatim.
- **D237 rules for every touched screen:**
  - words next to or instead of icons;
  - tap targets at least 44×44 (buttons 48 high);
  - no button greyed out for a missing input (loading and in-flight states may still block);
  - a confirmation after every completed write;
  - dates as words ("יום שני, 3 בנובמבר"), never `YYYY-MM-DD`.
- **Colours, RTL, glass, query keys, writes:** as plans 18–19. Yellow is never text on white. Rows flip with RTL (Sunday at the start edge).
- **iOS testing waits for a Mac.**

## Rulings in this plan (Claude, not user-confirmed; listed in the PR)

1. **Numbering:** this is plan 20; personal colours and holidays (D210/D212/D214) become plan 21. D235's "plan 20" wording is updated in D238.
2. **Feedback window:** a `FeedbackProvider` mounted once at the app root shows the window, so it survives `router.back()` / `dismissTo`.
   - The window has a title line, optional detail lines and one "סגירה" button. It never closes on its own.
   - The standing-times summary screens (save, stop) already confirm and stay as they are.
3. **Required fields on tap:** the same rule covers a required pick (the trainer in ReassignSheet).
   - A missing value is checked on press; the error clears as soon as the value is filled.
   - A button stays blocked only while loading, while sending, or while data it needs is missing (for example UnlinkSheet's `version === undefined`).
4. **First free week:** booking, move and hand-off run one extra availability query, with the same parameters as the week query, over today … today+29 (a 30-day span, under the 31-day cap).
   - If the first day with a bookable start is not in the shown week, the shown week moves to it and an info line says so.
   - The jump stays armed until the person presses a week button or picks a day; changing provider, type or member arms it again.
   - Self-booking reuses its existing 14-day window and needs no new query.
   - No free time in 30 days: stay on the current week and show "אין זמנים פנויים בחודש הקרוב."
5. **Member kept on a type/provider switch:**
   - A trainer session keeps the member when `member.assigned_trainer?.staff_id` equals the new provider.
   - Couples keep the member when `member.couple_id != null`.
   - A consultant meeting always keeps the member.
   - Otherwise the pick is dropped and a line names the member and the reason.
6. **Month names** come from catalog keys `calendar.month.1..12`, not `Intl`. That keeps the output deterministic and testable and avoids relying on Hermes `Intl`.
7. **Calendar data:**
   - **Staff:** `api.calendar`, for the provider chosen in the existing `ProviderPicker`, which stays above every view.
   - **Members:** `api.appointmentsInRange` (new), which returns confirmed appointments only. Cancelled ones stay in the list view's history.
   - **Month:** fetched as the first … last day of the month (at most 31 days). Days of the neighbouring months fill the grid greyed, with no marks and not pressable.
8. **Week grid:** appointments only. Free time stays in the Day view, which keeps tap-to-book.
   - Tapping a block opens the appointment. Tapping a day heading opens that day in the Day view.
   - Overlapping blocks (possible for a member) share the column side by side.
9. **List view:**
   - Members keep today's list (upcoming/history).
   - Staff get the chosen provider's upcoming appointments.
   - Both are grouped under day headings, which also gives dates to the member page's upcoming rows.
10. **One date context:** switching view keeps the selected date. Each period header has a "היום" button when the shown period does not contain today. Booking's `day` param still selects the booked day.
11. **Visibility:** the branch visibility form moves from a native `formSheet` route into a centred `Sheet` opened on the team member page (D236). The route `branch/visibility/[staffId]` and its `_layout` entry are removed. Each switch gets a word: "מוצג" / "מוסתר".
12. **Avatar:** `MediaImage` takes an optional `fallbackName` and shows the name's initials on the surface colour instead of "▣".
13. **Desk Home (receptionist, manager):** "היום בסניף" lists today's confirmed branch appointments (`api.calendar`, today's range, no provider), each row showing the time, type colour, member and provider. Below that come three large buttons: קביעת תור (booking form), מתאמנים (members screen) and ממתינים לאישור (desk approvals, existing key `desk.open`). The `home.placeholder.*` keys are removed.

## Review Focus

1. **DST and month edges:** a month containing the October/March clock change, and a 31-day month. The month query must stay within 31 days and the grid must not shift a day. A test pins March 2027 (DST on 26 March) with a 31-day range.
2. **RTL week grid:** Sunday sits at the right edge in Hebrew and the left edge in English. The hour labels sit on the start edge, and block positions don't mirror wrongly. A test checks the first column's date in both languages.
3. **Stale preference:** an unknown stored view value (for example from a later version) falls back to the role default, and storage failure never blocks the screen. A test covers a rejected `AsyncStorage.getItem`.
4. **Feedback after a failed write:** a refused write (an error code) shows the error banner and never the success window. One test per action family (booking, cancel, reassign).
5. **Jump never fights the person:** after the person presses "שבוע הבא", a refetch must not move the week back. A test presses next week and then resolves the probe query.

---

### Task 1: Shared parts — feedback window, required fields, scrolling pop-ups, date text, initials

**Files:**
- Create: `apps/mobile/src/ui/Feedback.tsx`
- Create: `apps/mobile/src/calendar/dates.ts`
- Modify: `apps/mobile/src/ui/Sheet.tsx`, `apps/mobile/src/ui/TextField.tsx`, `apps/mobile/src/ui/MediaImage.tsx`, `apps/mobile/src/app/_layout.tsx` (mount the provider inside the existing providers, beneath LocaleProvider and ThemeProvider), `packages/strings/src/catalog.he.ts`, `catalog.en.ts`
- Test: `apps/mobile/test/ui.test.tsx` (extend), `apps/mobile/test/calendar/dates.test.tsx` (new)

**Interfaces:**
- Produces:
  - `FeedbackProvider({ children })`.
  - `useFeedback(): { success(title: string, lines?: string[]): void }`. It renders `Sheet` with testID `success` (so `success-modal` / `success-panel`), title text testID `success-title`, and button testID `success-close`.
  - `TextField` new optional prop `inputRef?: React.Ref<TextInput>`.
  - `Sheet` children inside a `ScrollView` (`keyboardShouldPersistTaps="handled"`).
  - `MediaImage` new optional prop `fallbackName?: string`.
  - `useDateText()` in `calendar/dates.ts`, returning:
    - `day(d: PlainDate): string`, "יום שני, 3 בנובמבר" / "Monday, 3 November";
    - `long(d: PlainDate | string): string`, "3 בנובמבר 2026" / "3 November 2026", which also accepts `YYYY-MM-DD`;
    - `month(year: number, month: number): string`, "נובמבר 2026";
    - `week(days: PlainDate[]): string`, "3–9 בנובמבר 2026", "29 בנובמבר – 5 בדצמבר 2026" across months, "28 בדצמבר 2026 – 3 בינואר 2027" across years.
  - All of them use `hours.weekday.0..6` and `calendar.month.1..12`. The numbers are wrapped LTR as `formatDayHeader` does.

- [ ] **Step 1: Write the failing tests**
  - `ui.test.tsx`:
    - "success window shows title and lines and closes on סגירה": a probe component calls `success('התור נקבע', ['יום שני, 3 בנובמבר'])`. Assert that `success-title` has the text, the line is shown, and pressing `success-close` removes `success-modal`.
    - "sheet content scrolls": a `Sheet` renders a `ScrollView` (`UNSAFE_getByType(ScrollView)` inside `x-panel`).
    - "MediaImage shows initials without media": `fallbackName="Dana Levi"` renders `DL`, and `▣` is absent.
  - `dates.test.tsx` (he and en):
    - `day(2026-11-02)` → "יום שני, 2 בנובמבר".
    - `long('2026-11-03')` → "3 בנובמבר 2026".
    - `month(2027, 3)` → "מרץ 2027".
    - `week` on the three range shapes above, using `\u2066…\u2069`-stripped comparison as existing time tests do.

- [ ] **Step 2: Run them, expect FAIL (modules or props missing).**

- [ ] **Step 3: Implement.**
  - Catalog keys:
    - `feedback.close` "סגירה" / "Close"
    - `common.reasonRequired` "צריך לכתוב סיבה" / "Please write a reason"
    - `calendar.month.1..12`: ינואר, פברואר, מרץ, אפריל, מאי, יוני, יולי, אוגוסט, ספטמבר, אוקטובר, נובמבר, דצמבר / January … December
  - The Hebrew `day()` form is `יום <weekday long>, <d> ב<month>`. Check `hours.weekday.*` values: if they already start with "יום", don't double it.

- [ ] **Step 4: Run the tests, expect PASS; then `--filter @omni/strings test` and the full mobile suite.**

- [ ] **Step 5: Commit** `feat(mobile): feedback window, scrolling pop-ups, date text and initials` (manifest first).

### Task 2: Reason and pick buttons explain on tap

**Files:**
- Modify (each removes the `disabled` that tests a missing reason or pick, and adds the on-press check with `error` on the field and focus via `inputRef`):
  - `apps/mobile/src/appointments/CancelSheet.tsx`
  - `OverrideSheet.tsx`
  - `DurationSheet.tsx` (only if its reason is required)
  - `apps/mobile/src/members/ReassignSheet.tsx` (also the trainer pick)
  - `UnlinkSheet.tsx`
  - `SeriesForm.tsx` (save for a manager; `StopSeriesSheet`)
  - `apps/mobile/src/cards/VisibilitySheet.tsx` (only if its reason is required)
- Modify: the catalogs:
  - `reassign.pickRequired` "צריך לבחור מאמן" / "Please choose a trainer";
  - change `appointments.overrideHelp` to "האימון לא יירשם בחבילה. צריך לכתוב סיבה." / "No workout is taken from the package. A reason is required.".
- Test: `apps/mobile/test/appointments/detail.test.tsx`, `override` tests (find with grep `override-confirm`), `test/members/reassign.test.tsx`, `partner.test.tsx`, `standing.test.tsx`, `test/appointments/duration.test.tsx`, `test/cards/visibility.test.tsx`.

**Interfaces:**
- Consumes: `TextField` `error` and `inputRef` (Task 1), `common.reasonRequired`.

- [ ] **Step 1: Rewrite every `toBeDisabled()` assertion about a missing reason or pick** as: the button is enabled; pressing it shows `<field testID>-error` with "צריך לכתוב סיבה" (or `reassign-pick-error` with "צריך לבחור מאמן"); the API method was not called. Then typing a reason removes the error.

- [ ] **Step 2: Run the touched test files, expect FAIL.**

- [ ] **Step 3: Implement.** Each sheet holds a `reasonError` (and `pickError`) boolean, set on press when the value is empty and cleared on change.

- [ ] **Step 4: Run them and the full mobile suite, expect PASS.**

- [ ] **Step 5: Commit** `feat(mobile): required reasons explain on tap instead of greying the button`.

### Task 3: A confirmation after every action

**Files:**
- Modify:
  - `apps/mobile/src/appointments/BookingForm.tsx`, `SelfBooking.tsx`, `MoveForm.tsx`, `HandoffForm.tsx`, `CancelSheet.tsx`, `DurationSheet.tsx`
  - `apps/mobile/src/members/ReassignSheet.tsx`, `LinkPartner.tsx`, `UnlinkSheet.tsx`, `SeriesForm.tsx` (plural only)
  - `apps/mobile/src/cards/VisibilitySheet.tsx`
  - the save paths of `apps/mobile/src/cards/useCardSave.ts` and `apps/mobile/src/branch/useBranchSave.ts`
  - the catalogs
- Test: the existing test file of each touched component.

**Interfaces:**
- Consumes: `useFeedback` and `useDateText` (Task 1); `formatRange` from `appointments/time.ts`.

Copy (he / en). `{when}` = `day(localDate(starts_at))` + ", " + `formatRange(starts_at, ends_at)`:

| Key | he | en |
|---|---|---|
| `feedback.booked` | התור נקבע | Appointment booked |
| `feedback.moved` | התור הועבר | Appointment moved |
| `feedback.handedOff` | התור הועבר ל{name} | Session handed to {name} |
| `feedback.cancelled` | התור בוטל | Appointment cancelled |
| `feedback.duration` | משך התור עודכן | Length updated |
| `feedback.reassigned` | המאמן הוחלף ל{name} | Trainer changed to {name} |
| `feedback.linked` | {a} ו{b} קושרו כזוג | {a} and {b} are linked as a couple |
| `feedback.unlinked` | הקישור כזוג בוטל | Couple link removed |
| `feedback.saved` | השינויים נשמרו | Changes saved |
| `standing.summaryBookedOne` | תור אחד נקבע. | 1 session booked. |
| `standing.summaryCancelledOne` | תור אחד בוטל. | 1 session cancelled. |

Detail lines:
- booked, moved, handed off and duration: `{when}`, plus `appointments.with` for the provider;
- cancelled: `{when}`.

- [ ] **Step 1: Write the failing tests.**
  - One success test per component: after the resolved write, `success-title` shows the key's text and the expected `{when}` line.
  - Review Focus 4: a rejected write (for example `BOOKING_CONFLICT` / `VERSION_CONFLICT`) shows the error banner and no `success-modal`, in the booking, cancel and reassign tests.
  - SeriesForm: `n = 1` shows "תור אחד נקבע.".

- [ ] **Step 2: Run, expect FAIL.**

- [ ] **Step 3: Implement.** Call `success(...)` after the invalidation and before or right after the existing navigation. In SeriesForm, pick the `…One` key when `n === 1`.

- [ ] **Step 4: Run the touched tests and the full mobile suite, expect PASS.**

- [ ] **Step 5: Commit** `feat(mobile): confirmation window after every completed action`.

### Task 4: Week header with month and worded buttons; open on the first free week

**Files:**
- Create: `apps/mobile/src/ui/PeriodHeader.tsx`, `apps/mobile/src/appointments/useFirstFreeWeek.ts`
- Modify:
  - `apps/mobile/src/appointments/WeekStrip.tsx`: remove the icon arrows and the `onPrevWeek`/`onNextWeek` props; callers render `PeriodHeader` above it.
  - `BookingForm.tsx`, `MoveForm.tsx`, `HandoffForm.tsx`, `SelfBooking.tsx`, `StaffCalendar.tsx`.
  - The catalogs: `appointments.prevWeek` → "שבוע קודם", `appointments.nextWeek` → "שבוע הבא". New keys:

| Key | he | en |
|---|---|---|
| `calendar.prevDay` | יום קודם | Previous day |
| `calendar.nextDay` | יום הבא | Next day |
| `calendar.prevMonth` | חודש קודם | Previous month |
| `calendar.nextMonth` | חודש הבא | Next month |
| `booking.jumped` | השבוע אין זמנים פנויים, לכן מוצג השבוע הראשון שיש בו זמנים. | This week has no free times, so the first week with free times is shown. |
| `booking.noneSoon` | אין זמנים פנויים בחודש הקרוב. | No free times in the coming month. |

- Test: `apps/mobile/test/ui.test.tsx` (PeriodHeader), `test/appointments/booking.test.tsx`, `move.test.tsx`, `handoff.test.tsx`, `self-booking` test (find by grep `book-self`), and the WeekStrip tests (grep `week-prev`).

**Interfaces:**
- Produces:
  - `PeriodHeader({ title, prevLabel, nextLabel, onPrev, onNext, onToday?, testID })` renders `[prev button][title][next button]`. Each button is a secondary `Button` with its word; the title is a `Text` with `accessibilityRole="header"`. An optional "היום" button (`appointments.today`) shows below when `onToday` is given. TestIDs: `${testID}-prev`, `-next`, `-title`, `-today`.
  - `useFirstFreeWeek(opts: { enabled: boolean; params: AvailabilityParams | null; durationMinutes: number; armKey: string; shownWeekStart: PlainDate; onJump(d: PlainDate): void }): { jumped: boolean; noneSoon: boolean; disarm(): void }`.
    - It uses `api.availability` over `rangeOf(today, addDays(today, 29))` and `startsByDay(...)`.
    - `armKey` = provider|type|member; a change re-arms the jump.
    - Callers call `disarm()` from week buttons and day picks.

- [ ] **Step 1: Write the failing tests.**
  - PeriodHeader renders its words and calls handlers.
  - Booking: availability for the current week is empty and the probe returns a slot 9 days ahead → the week strip shows that week's days, `booking.jumped` is shown, and the header title is the `week()` text.
  - Review Focus 5: press `week-header-next`, then resolve the probe → the week does not move back.
  - Probe empty → `booking.noneSoon`.
  - Move and hand-off: one jump test each.
  - Self-booking: an empty first week jumps within its 14-day data.
  - Replace the `week-prev`/`week-next` testIDs with `week-header-prev`/`-next`.

- [ ] **Step 2: Run, expect FAIL.**

- [ ] **Step 3: Implement.**
  - `StaffCalendar` uses `PeriodHeader` with the `week()` title and `onToday`.
  - The booking forms use the same header with no "היום" button.

- [ ] **Step 4: Run the touched tests and the full mobile suite, expect PASS.**

- [ ] **Step 5: Commit** `feat(mobile): week header with month and worded buttons, open on the first free week`.

### Task 5: Booking keeps a still-valid member; confirm spacing

**Files:**
- Modify: `apps/mobile/src/appointments/BookingForm.tsx` (the `scope`/`picked` logic at about lines 148–154 and the confirm view's spacing), catalogs.
- Test: `apps/mobile/test/appointments/booking.test.tsx`.

Copy (gendered by the member's form of address via `tAbout`):
- `booking.memberNotTrainee`: g("{name} לא משויך למאמן הזה. צריך לבחור מתאמן אחר.", "{name} לא משויכת למאמן הזה. צריך לבחור מתאמנת אחרת.", "{name} לא משויך/ת למאמן הזה. צריך לבחור מתאמן/ת אחר/ת.") / "{name} is not assigned to this trainer. Please choose another member."
- `booking.memberNotCouple`: g("{name} לא מקושר כזוג. צריך לבחור מתאמן אחר.", "{name} לא מקושרת כזוג. צריך לבחור מתאמנת אחרת.", "{name} לא מקושר/ת כזוג. צריך לבחור מתאמן/ת אחר/ת.") / "{name} is not linked as a couple. Please choose another member."

- [ ] **Step 1: Write the failing tests** (ruling 5):
  - Change provider to the member's own trainer → the member is kept.
  - Change to another trainer → the member is dropped and `booking.memberNotTrainee` is shown with the name.
  - Personal → couples with `couple_id` set → kept.
  - Without `couple_id` → dropped with `booking.memberNotCouple`.
  - A consultant meeting provider change → kept.

- [ ] **Step 2: Run, expect FAIL.**

- [ ] **Step 3: Implement.** Replace the scope string with a validity check against the new type/provider. Keep the dropped member's name in state for the line until the next pick. The confirm view gets `gap: 16` between the summary text and the buttons.

- [ ] **Step 4: Run, expect PASS; full mobile suite.**

- [ ] **Step 5: Commit** `feat(mobile): booking keeps a member who still fits and explains a drop`.

### Task 6: Calendar data, view preference, view switch, grouped lists

**Files:**
- Modify: `packages/api-client/src/client.ts` (new method), `packages/api-client/test/*` (the existing client test file).
- Create:
  - `apps/mobile/src/calendar/viewPref.ts`
  - `ViewSwitch.tsx`
  - `useRangeAppointments.ts`
  - `group.ts`
  - `DayHeading.tsx`
- Modify:
  - `apps/mobile/src/appointments/queries.ts`: `useAppointmentList(view, providerId?)` adds `provider_staff_id`; `apptKeys.list` gains `providerId`; new key `apptKeys.range(branchId, role, providerId, from, to)` under the `'calendar'` prefix so `invalidateBooking` covers it.
  - `AppointmentList.tsx`: day headings.
  - `apps/mobile/src/members/MemberPage.tsx`: upcoming rows under day headings.
  - Catalogs: `calendar.view.day` יום / Day, `calendar.view.week` שבוע / Week, `calendar.view.month` חודש / Month, `calendar.view.list` רשימה / List.
- Test:
  - `packages/api-client/test/…` (method);
  - `apps/mobile/test/calendar/viewPref.test.tsx`;
  - `apps/mobile/test/calendar/group.test.ts`;
  - the AppointmentList and MemberPage tests (headings).

**Interfaces:**
- Produces:
  - `api.appointmentsInRange(branchId, role, q: { from: string; to: string; provider_staff_id?: string }): Promise<Appointment[]>`: `allPages('/branches/:id/appointments', Appointment, role, { ...q, view: 'all', status: 'confirmed' })`.
  - `type CalendarView = 'day' | 'week' | 'month' | 'list'`.
  - `useCalendarView(role: ActingRole): [CalendarView, (v: CalendarView) => void, ready: boolean]`.
    - It uses AsyncStorage key `calendarView.<role>`.
    - Default: `member` → `list`, any staff role → `day`.
    - Unknown stored values and storage errors fall back to the default.
  - `ViewSwitch({ value, onChange })` is a `Segmented` with testID `calendar-view`. Options in order: יום, שבוע, חודש, רשימה.
  - `useRangeAppointments(range: { from: string; to: string; key: string }, providerId: string | null)`: staff use `api.calendar` (enabled only with a provider); members use `api.appointmentsInRange`.
  - `groupByDay(appts: readonly Appointment[]): { day: PlainDate; items: Appointment[] }[]` groups by local start date, in order.
  - `DayHeading({ day })` renders `useDateText().day`.

- [ ] **Step 1: Write the failing tests.**
  - Client: `appointmentsInRange` sends `view=all&status=confirmed&from&to` and follows `next_cursor`.
  - viewPref: defaults per role; a stored `week` is restored; setting stores the value; Review Focus 3 (garbage value and rejected `getItem` → default).
  - `groupByDay` across midnight Asia/Jerusalem (22:30Z on 2026-11-02 is 3 November locally).
  - AppointmentList shows a `DayHeading` per day; MemberPage upcoming shows the heading "יום שלישי, 3 בנובמבר" above its row.

- [ ] **Step 2: Run, expect FAIL.**

- [ ] **Step 3: Implement.**

- [ ] **Step 4: Run, expect PASS** (client, strings, full mobile suite).

- [ ] **Step 5: Commit** `feat(mobile): calendar data, remembered view choice and dated lists`.

### Task 7: Week grid, month grid and the calendar screen for every role

**Files:**
- Create: `apps/mobile/src/calendar/WeekGrid.tsx`, `MonthGrid.tsx`, `lanes.ts`, `CalendarScreen.tsx`.
- Modify:
  - `apps/mobile/src/app/(tabs)/appointments/index.tsx`: render `CalendarScreen` for every role.
  - `apps/mobile/src/appointments/StaffCalendar.tsx`: keep it as the staff Day view body (provider picker lifted into `CalendarScreen`).
  - `MemberAppointments.tsx`: the top block (counts, book button, rejoin) stays above the switch.
  - Catalogs: `calendar.count` "{n} תורים" / "{n} appointments", `calendar.countOne` "תור אחד" / "1 appointment", `calendar.empty.day` "אין תורים ביום הזה" / "No appointments on this day", `calendar.empty.week` "אין תורים בשבוע הזה" / "No appointments this week", `calendar.empty.month` "אין תורים בחודש הזה" / "No appointments this month".
- Test: `apps/mobile/test/calendar/lanes.test.ts`, `weekGrid.test.tsx`, `monthGrid.test.tsx`, `calendarScreen.test.tsx`; existing StaffCalendar and MemberAppointments tests updated.

**Interfaces:**
- Consumes: Task 6 (`useCalendarView`, `ViewSwitch`, `useRangeAppointments`, `groupByDay`), Task 4 (`PeriodHeader`), Task 1 (`useDateText`), `layoutDay`, `START_HOUR`/`END_HOUR` from `DayTimeline`.
- Produces:
  - `lanesOf(items: LayoutItem[]): { item: LayoutItem; lane: number; lanes: number }[]`: overlapping blocks get side-by-side lanes.
  - `WeekGrid({ days, appts, onAppt(id), onDay(d) })`:
    - 7 columns, Sunday at the start edge, and an hour column on the start edge at 48 px per hour from `START_HOUR` to `END_HOUR`.
    - Blocks use the type colour, testID `week-appt-<id>`, and `accessibilityLabel` = type name, time range and the other party.
    - Day headings use testID `week-col-<YYYY-MM-DD>`, the weekday letter and the day number, and mark today.
    - Vertical scroll.
  - `MonthGrid({ year, month, appts, onDay(d) })`:
    - Weeks Sunday to Saturday.
    - A cell (`month-day-<YYYY-MM-DD>`) shows the day number and up to 3 type-colour dots, with "+N" beyond that. Its `accessibilityLabel` is `day()` plus the count text.
    - Today is outlined; neighbouring-month days are greyed and not pressable.
  - `CalendarScreen()`:
    - **Staff:** members button, `ProviderPicker`, `ViewSwitch`, then the view.
    - **Member:** the MemberAppointments top block, `ViewSwitch`, then the view.
    - Day: the existing day timeline (staff), or `DayTimeline` with the member's own appointments and no free time (member).
    - Week: `PeriodHeader` with the week title and `WeekGrid`.
    - Month: `PeriodHeader` with the month title and `MonthGrid`.
    - List: `AppointmentList` (member upcoming/history; staff upcoming for the provider).
    - `onDay` switches to Day on that date. An empty period shows its `calendar.empty.*` line.

- [ ] **Step 1: Write the failing tests.**
  - `lanesOf`: two overlapping items → lanes 0 and 1 of 2; a third later one → lane 0 of 1.
  - WeekGrid:
    - Review Focus 2: in Hebrew and in English the first rendered column is Sunday's `week-col-` (order of testIDs).
    - A 10:00–11:00 block's `top` = (10 − START_HOUR) × 48.
    - Pressing a block calls `onAppt`; pressing a heading calls `onDay`.
  - MonthGrid:
    - November 2026 starts on Sunday 1 November.
    - Four appointments on one day show 3 dots and "+1".
    - A neighbouring-month cell is disabled.
    - Review Focus 1: March 2027 renders 31 day cells, and the screen queries `from` = 2027-03-01T00:00+02:00 and `to` = 2027-04-01T00:00+03:00.
  - CalendarScreen:
    - A member opens on רשימה and a trainer on יום (first run).
    - Choosing שבוע persists, and a remount opens on שבוע.
    - A member's week fetches `appointmentsInRange`; a trainer's month fetches `calendar` with the provider.
    - Tapping a month day opens Day on that date.
    - "היום" returns to today.

- [ ] **Step 2: Run, expect FAIL.**

- [ ] **Step 3: Implement.**

- [ ] **Step 4: Run, expect PASS; full mobile suite.**

- [ ] **Step 5: Commit** `feat(mobile): day, week and month calendar views for every role`.

### Task 8: Member page, lists and branch screens

**Files:**
- Modify:
  - `apps/mobile/src/members/MemberPage.tsx`: `long()` for the membership expiry.
  - `StandingSection.tsx`: `long()` for skipped dates; hide `standing-add` when `!member.bookable`.
  - `SeriesForm.tsx`: `long()` for skipped dates; `BookedChoice` becomes two large choice rows (testIDs `<testID>-keep`, `<testID>-cancel`, `accessibilityRole="radio"`, `accessibilityState.checked`), each with a bold title and an explanation line.
  - `apps/mobile/src/app/(tabs)/home.tsx`: the couples line for members.
  - `apps/mobile/src/appointments/MemberSearch.tsx`: the couples count when `couple_id != null && couples_credit`.
  - `apps/mobile/src/cards/VisibilitySheet.tsx`, `src/app/(tabs)/branch/team/[staffId].tsx`, delete `src/app/(tabs)/branch/visibility/[staffId].tsx`, `src/app/(tabs)/branch/_layout.tsx`: ruling 11.
  - `apps/mobile/src/branch/TeamList.tsx`: `fallbackName`.
  - The catalogs.
- Test: `test/members/memberPage` / `standing.test.tsx` / `reassign.test.tsx` (as found), the home test, the MemberSearch test, `test/cards/visibility.test.tsx`, the team list test.

Copy:

| Key | he | en |
|---|---|---|
| `standing.keepExplain` | התורים שכבר נקבעו יישארו ויתקיימו כרגיל. | Sessions already booked stay and go ahead as usual. |
| `standing.cancelExplain` | התורים שכבר נקבעו יבוטלו, והמתאמנים יקבלו הודעה. | Sessions already booked are cancelled, and the members are notified. |
| `standing.keep` | להשאיר אותם | Keep them |
| `standing.cancelBooked` | לבטל אותם | Cancel them |
| `visibility.shown` | מוצג | Shown |
| `visibility.hidden` | מוסתר | Hidden |

- [ ] **Step 1: Write the failing tests.**
  - Expiry shows "3 בנובמבר 2026", not `2026-11-03`.
  - A skipped date shows as a word.
  - An inactive member gets no `standing-add`.
  - Member Home shows `member.couplesLeft` when linked.
  - A MemberSearch row shows both counts.
  - The stop sheet has `stop-booked-keep` checked by default with its explanation; pressing `-cancel` sends `booked_future: 'cancel'`.
  - The team member page opens visibility as `visibility-modal` (no router push); each row shows מוצג/מוסתר and the word changes on toggle.
  - A team row without a photo shows initials.

- [ ] **Step 2: Run, expect FAIL.**

- [ ] **Step 3: Implement.**

- [ ] **Step 4: Run, expect PASS; full mobile suite; confirm with grep that no file still references `branch/visibility`.**

- [ ] **Step 5: Commit** `feat(mobile): dated member page, explained choices, centred visibility and initials`.

### Task 9: Desk Home

**Files:**
- Create: `apps/mobile/src/appointments/DeskToday.tsx`.
- Modify: `apps/mobile/src/app/(tabs)/home.tsx`; the catalogs: add `home.today` "היום בסניף" / "Today at the branch", `home.todayEmpty` "אין היום תורים בסניף" / "No appointments at the branch today", `home.book` "קביעת תור" / "Book an appointment" (reuse an existing key with exactly this value if there is one); remove `home.placeholder.receptionist` and `home.placeholder.manager`.
- Test: the home test (grep `home-placeholder`).

**Interfaces:**
- Consumes: `api.calendar` with `dayRange(todayLocal())` and no provider; `AppointmentRow` (`viewer="staff"`, now with provider name); `apptKeys.range`.
- Produces: `DeskToday()`, which renders `home.today`, one row per appointment (opens the detail), or `home.todayEmpty`. Below come the buttons `home-book` (booking form), `home-members` (members screen) and `desk-approvals-link` (kept).

- [ ] **Step 1: Write the failing tests.**
  - A manager sees the today list from a `calendar` call without `provider_staff_id` and with today's range.
  - Pressing a row pushes its detail.
  - The three buttons route correctly.
  - An empty day shows `home.todayEmpty`.
  - `home-placeholder` is gone.
  - A trainer still sees the next-appointment card.

- [ ] **Step 2: Run, expect FAIL.**

- [ ] **Step 3: Implement.** If `AppointmentRow` for staff lacks the provider name, add it for this use with a prop `showProvider?: boolean`.

- [ ] **Step 4: Run, expect PASS; full mobile suite; full gate.**

- [ ] **Step 5: Commit** `feat(mobile): desk Home with today's branch appointments and shortcuts`.

### Task 10: Gate, review, walkthrough, docs, PR

- [ ] **Step 1: Full gate** (`npx supabase db reset >/dev/null 2>&1 && bash scripts/gate.sh`), exit 0. Quote the totals.
- [ ] **Step 2: Opus whole-branch review** of `feat/appointment-actions..HEAD` with this plan and the Review Focus. Fix Critical/Important findings test-first, then run the gate again.
- [ ] **Step 3: Android walkthrough** (emulator `omni_pixel`, local stack, `VERIFY_MODE=dev`, synthetic data seeded as in plan 19). Check each item in light and dark, Hebrew and English:
  1. the success window after booking, moving and cancelling;
  2. reason taps;
  3. the first-free-week jump and the worded buttons;
  4. member kept or explained;
  5. the day, week and month views as a member, a trainer and a manager, plus the remembered choice after an app restart;
  6. tapping in the month and week views;
  7. desk Home;
  8. the visibility window;
  9. a tall pop-up scrolls;
  10. dates as words;
  11. initials.
- [ ] **Step 4: Docs.**
  - `docs/DECISIONS.md`:
    - D238: the four usability answers and ruling 1's renumbering, with the source "explicit user answers 2026-10-26, all recommended options";
    - D239: calendar views for every role, quoting the user's words "we need to make sure we include a google calander style day/week/month viewing options for everyone." and "option 1, which is also how its done in Calmark", plus the remembered choice.
  - `docs/FRONTEND_PLAN.md`: a plan 20 section.
  - `docs/STATUS.md`.
  - `apps/mobile/README.md`: walkthrough gaps.
  - `docs/WORKLOG.md`: an entry in the COLLABORATION format.
  - Tick this plan's boxes.
  - Manifest.
- [ ] **Step 5: Push and open the PR** with base `feat/appointment-actions`. The body lists the rulings, deferred minors and the walkthrough result. No auto-merge.
