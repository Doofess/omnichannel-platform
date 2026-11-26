# Sales Date Range (S10) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** On the Sales screen's Monthly totals, a From date field and a To date field on one row replace the month steppers in both apps, so the totals can be read for any days and not only whole months.

**Architecture:** The monthly report keeps its route, its parameter names and its answer (one row per calendar month); `from` and `to` now each take a day or, as before, a month, and the first and last month count only the chosen days. The range rules live once in `packages/client-core/src/sales.ts` and once in the phone app's `sales/SalesRules.kt`, with the same names and the same test cases. The phone app gets its first calendar date picker (Material 3 `DatePicker` inside the app's own `OmniDialog`); the Windows app uses two native date inputs.

**Tech Stack:** Zod, Hono, Drizzle SQL, Vitest (`packages/api-contract`, `apps/api`, `packages/client-core`); React DOM, Vitest (`apps/desktop`); Kotlin, Jetpack Compose Material 3 from Compose BOM 2026.09.00, Robolectric (`apps/android`).

**Spec:** slice 2 item S10 (`docs/superpowers/plans/2026-11-22-changes-slice-2.md`), the research in `docs/research/SLICE_2_UX_RESEARCH.md` section S10 (kept in the main checkout; it predates the wheel birth-date picker), and the user's answers below, recorded as D518 (revising D330).

## The user's answers (2026-11-26, through AskUserQuestion)

- Results when the dates cut a month: "Month cards, clipped (Recommended)": a Total card, then one card per month as today; the first and last cards count only the chosen days and say which days they cover.
- Opening range: "11 months ago to today (Recommended)": from the 1st of the month 11 months ago, to today's date.
- Phone picker: "Month calendar (Recommended)": a centred window with a month calendar in the app's colours and language; days outside the allowed range are greyed out.

## Global Constraints

- Days are `YYYY-MM-DD` strings, months `YYYY-MM`; "today" is the date in Asia/Jerusalem.
- The range may touch at most 24 calendar months (the month of `from` through the month of `to`, both counted). `to` is never before `from`.
- The answer's shape does not change: `{ months: MonthTotals[] }`, every month of the range present, also with zeros.
- An older app that still sends two months gets exactly what it gets today.
- Permission stays `reports.branch_totals`; tenant and branch scope stay as they are.
- No new string keys. Copy comes from `packages/strings`; three existing texts change (Task 0). Hebrew is the default and lays out right to left.
- D143/D144: yellow is never text on white. In the picker the chosen day sits on the accent fill under `onAccent` text; today and the current year are in the text colour, marked by a ring, not by yellow text.
- D236: pop-ups are centred windows (`OmniDialog`), never bottom panes.
- The picker's language is the app's language (`LocalStrings`), not the device's. The week starts on Sunday in both languages.
- Do not edit generated files by hand (`apps/android/.../api/model/**`, the strings lookup, `packages/api-contract/openapi.json`): regenerate with `npx -y pnpm@12.4.1 openapi:generate`, `openapi:kotlin`, `strings:kotlin`.
- Load the `frontend-design` skill before styling or layout work, and query `context7` for the Material 3 date picker API of the installed version before using it.

## The range rules (same names in both apps)

In `packages/client-core/src/sales.ts` (TypeScript, days as strings) and `apps/android/.../sales/SalesRules.kt` (Kotlin, days as `LocalDate`, `DayRange(from, to)`):

- `defaultDayRange(now)`: `from` is the 1st of the month 11 months before today's month, `to` is today. At 2026-11-26 in Jerusalem: 2025-12-01 to 2026-11-26. At 2026-11-30T22:30Z it is already 1 December in Jerusalem: 2026-01-01 to 2026-12-01.
- `dayRangeProblem(from, to)`: `'order'` when `to < from`; `'tooLong'` when the months touched are more than 24; otherwise none. 2024-12-15 to 2026-11-10 is fine (24 months); 2024-11-30 to 2026-11-01 is too long (25).
- `fromBounds(to)`: the earliest and latest day From may take: the 1st of the month 23 months before `to`'s month, and `to` itself.
- `toBounds(from, today)`: `from` itself, and the earlier of today and the last day of the month 23 months after `from`'s month.
- `monthCoverage(month, from, to)`: none when the range covers the whole calendar month; otherwise the first and last covered day of that month. For 2026-11 in the range 2025-12-01 to 2026-11-26: 2026-11-01 and 2026-11-26. For 2026-02 in 2026-02-01 to 2026-02-28: none.
- `formatCoverage(first, last)`: `"1.11–26.11"` (day.month, no leading zeros, an en dash, no spaces), shown left to right in both languages.

## Review Focus

1. A day that does not exist (2026-02-30, 2026-13-01, 0000-01-01) answers `INVALID_REQUEST`, never a database error. Test in Task 1.
2. A sale on the day before `from` or the day after `to` is not counted; sales on `from` and on `to` are. Test in Task 1.
3. The phone picker's value is UTC midnight in milliseconds: the day chosen is the day shown, in any device time zone (a device west of UTC must not get the day before). Test in Task 3.
4. The device is in English while the app is in Hebrew (and the reverse): the picker's month and weekday names follow the app. Test in Task 3.
5. A cleared Windows date input (empty value) keeps the previous date and sends no request with an empty day. Test in Task 2.

---

### Task 0: Copy (done inline before the workers start)

**Files:** `packages/strings/src/catalog.he.ts`, `packages/strings/src/catalog.en.ts`, the generated Kotlin lookup (through `strings:kotlin`), any test that pins the old texts.

- [ ] `sales.from`: "From" / "מתאריך". `sales.to`: "To" / "עד תאריך". `sales.rangeOrder`: "The start date is after the end date." / "תאריך ההתחלה מאוחר מתאריך הסיום.". `sales.rangeTooLong` stays.
- [ ] `npx -y pnpm@12.4.1 strings:kotlin`; run the strings package tests; commit `feat(strings): the Sales range reads as dates (S10, D518)`.

### Task 1: The report takes days (contract and API)

**Files:**
- Modify: `packages/api-contract/src/sales.ts:62-68`, `apps/api/src/sales/history.ts:14,120-159`, `docs/API.md:223-225`
- Regenerate: `packages/api-contract/openapi.json` (and the Kotlin models, if the generator changes any)
- Test: `apps/api/test/purchase-history.test.ts` (`describe('monthly branch totals')`), `packages/api-contract/test/contract.test.ts` if it lists query schemas

**Interfaces:**
- Produces: `GET /branches/{branch_id}/reports/monthly?from=<day or month>&to=<day or month>`. A month as `from` means its first day; a month as `to` means its last day. `MonthlyQuery` stays `z.strictObject({ from, to })` with string values, so the TypeScript type and both apps' calls do not change.

- [ ] **Step 1: Write the failing tests** in `purchase-history.test.ts`:
  - `a day range counts only the chosen days of its first and last month`: sales on 2026-10-14, 2026-10-15, 2026-11-10 and 2026-11-11; `from=2026-10-15&to=2026-11-10` gives two months, each counting one sale.
  - `a range inside one month gives that one month`: `from=2026-10-15&to=2026-10-15` counts the sale of the 15th only.
  - `a month and a day may be mixed`: `from=2026-10&to=2026-11-10` counts from 1 October; `from=2026-10-15&to=2026-11` counts to 30 November.
  - `a day range may touch 24 months and not 25`: `from=2024-12-15&to=2026-11-10` is 200 with 24 months; `from=2024-11-30&to=2026-11-01` is `INVALID_REQUEST`.
  - `to before from by a day, and days that do not exist, are INVALID_REQUEST`: `from=2026-11-11&to=2026-11-10`, `from=2026-02-30&to=2026-03-01`, `from=2026-13-01&to=2026-12-01`, `from=0000-01-01&to=0000-01-02`, `from=2026-11-1&to=2026-11-10`.
  - 29 February 2028 is accepted as `from`.
  - In the existing bad-cases test, `from=2026-09-01&to=2026-11` moves to the accepted cases. Every other existing test stays as it is and passes unchanged.
- [ ] **Step 2: Run** `npx -y pnpm@12.4.1 --filter @omni/api exec vitest run test/purchase-history.test.ts` (or the package's own test command); expected: the new tests fail on `INVALID_REQUEST` for a day.
- [ ] **Step 3: Implement.** Contract: each of `from` and `to` is a real calendar day `YYYY-MM-DD` or a month `YYYY-MM`, years 1900 to 2099, with the message "Must be a day, YYYY-MM-DD, or a month, YYYY-MM.". API: turn the pair into a first day and a last day, refuse `to` before `from` and more than 24 months touched (field `to`, the existing messages), and count each month's sales between the later of its first day and the range's first day and the earlier of its last day and the range's last day. Bind every value; no string building of SQL. Load the `supabase-postgres-best-practices` skill before changing the query.
- [ ] **Step 4:** `npx -y pnpm@12.4.1 openapi:generate`, `openapi:kotlin`, `openapi:check`; update `docs/API.md` (the route's query and the notes paragraph).
- [ ] **Step 5: Run** the API package's whole suite, the contract package's suite and the type check. Expected: all pass.
- [ ] **Step 6: Commit** `feat(api): the monthly sales report takes days as well as months (S10, D518)`

### Task 2: Shared range rules and the Windows fields

**Files:**
- Modify: `packages/client-core/src/sales.ts`, `packages/client-core/test/sales.test.ts`
- Modify: `apps/desktop/src/renderer/sales/MonthlyTotals.tsx`, `apps/desktop/src/renderer/sales/sales.css`
- Delete: `apps/desktop/src/renderer/sales/MonthStepper.tsx` (its only user is `MonthlyTotals.tsx`); adjust `apps/desktop/test/renderer/ui/carets.test.tsx`
- Test: `apps/desktop/test/renderer/sales/monthly.test.tsx`

**Interfaces:**
- Produces (client-core, exported): `defaultDayRange(now: Temporal.Instant): { from: string; to: string }`, `dayRangeProblem(from: string, to: string): 'order' | 'tooLong' | null`, `fromBounds(to: string): { min: string; max: string }`, `toBounds(from: string, today: string): { min: string; max: string }`, `monthCoverage(month: string, from: string, to: string): { first: string; last: string } | null`, `formatCoverage(first: string, last: string): string`. The month helpers that other code still uses stay; remove only what nothing uses any more.

- [ ] **Step 1: Write the failing tests.** `sales.test.ts`: one test per rule with the values of "The range rules" above, plus `fromBounds('2026-11-26')` is 2024-12-01 to 2026-11-26, `toBounds('2025-12-01', '2026-11-26')` is 2025-12-01 to 2026-11-26, `toBounds('2023-01-15', '2026-11-26')` ends 2024-12-31. `monthly.test.tsx` (clock at the file's existing "now"):
  - `a manager opens on Monthly totals from the 1st of the month 11 months ago to today`: the request is `{ from: '2025-12-01', to: <today> }` and the two inputs show those values.
  - `From and To are date inputs side by side with their limits`: both are `input[type="date"]` in `.sl-range`, with `min` and `max` from `fromBounds` and `toBounds`.
  - `choosing a From day asks for the new range`: one request with the new `from`.
  - `a cleared date keeps the old one and asks nothing` (Review Focus 5).
  - `a From after To shows the order message and makes no call`, `a range over 24 months shows the length message and makes no call` (set the values directly; the limits only guide the picker).
  - `a month cut by the range says which days it covers`: the first row's month cell holds "1.11–26.11" for a range ending 2026-11-26, and a whole month's cell holds no such text.
  - Remove the stepper tests (`the month buttons carry the previous and next carets`, the two stepping tests).
- [ ] **Step 2: Run** the two test files; expected: fail (functions not exported, inputs not found).
- [ ] **Step 3: Implement.** Two `TextField type="date"` (as `members/ExpiryInput.tsx` does) labelled `sales.from` and `sales.to`, in one row; the coverage text sits under the month name in the month cell, muted, `dir="ltr"`. Follow the existing table and field styles.
- [ ] **Step 4: Run** the client-core suite, the desktop suite and the three desktop type checks (`tsc --noEmit -p tsconfig.web.json`, `tsconfig.node.json`, `tsconfig.e2e.json`). Expected: all pass.
- [ ] **Step 5: Commit** `feat(desktop): Sales totals by From and To dates (S10, D518)`

### Task 3: The phone app's date fields and calendar picker

**Files:**
- Modify: `apps/android/app/src/main/kotlin/dev/omni/pilot/sales/SalesRules.kt`, `sales/MonthlyModel.kt`, `sales/MonthlyView.kt`
- Create: `apps/android/app/src/main/kotlin/dev/omni/pilot/ui/DatePickerDialog.kt` (`OmniDatePickerDialog`), `apps/android/app/src/main/kotlin/dev/omni/pilot/ui/DateField.kt` (`DateField`)
- Test: `apps/android/app/src/test/kotlin/dev/omni/pilot/sales/MonthlyModelTest.kt`, `SalesScreenTest.kt`, the sales rules test, and new `apps/android/app/src/test/kotlin/dev/omni/pilot/ui/DatePickerDialogTest.kt`

**Interfaces:**
- Produces (`SalesRules.kt`): `data class DayRange(val from: LocalDate, val to: LocalDate)`, `defaultDayRange(now: Instant): DayRange`, `dayRangeProblem(from: LocalDate, to: LocalDate): RangeProblem?`, `fromBounds(to: LocalDate): DayRange`, `toBounds(from: LocalDate, today: LocalDate): DayRange`, `monthCoverage(month: String, from: LocalDate, to: LocalDate): DayRange?`, `formatCoverage(first: LocalDate, last: LocalDate): String`.
- Produces (`MonthlyModel`): `MonthlyState.from` and `.to` are `LocalDate`; `fun setFrom(day: LocalDate)` and `fun setTo(day: LocalDate)` replace `stepFrom` and `stepTo` and behave as they did (set the problem, drop the old rows, send nothing themselves). The request sends `from.toString()` and `to.toString()`.
- Produces (`ui`): `@Composable fun DateField(label: String, value: LocalDate, onClick: () -> Unit, modifier: Modifier = Modifier)`: a read-only field, at least 48 dp tall, showing the date as `d.M.yyyy` left to right with the `AppIcons.CalendarBlank` icon; the whole field is one button. `@Composable fun OmniDatePickerDialog(title: String, start: LocalDate, min: LocalDate, max: LocalDate, onChoose: (LocalDate) -> Unit, onDismiss: () -> Unit, testTag: String = "date-picker")`: `OmniDialog` holding the Material 3 `DatePicker` (calendar only, no typing mode, no Material title or headline) and the app's buttons `common.cancel` (Quiet) and `common.choose`, as `ui/BirthDatePicker.kt` does.
- Tags: `sales-from-field`, `sales-to-field` (replacing `sales-from-back/-fwd`, `sales-to-back/-fwd`), `date-picker`, and on a clipped month card `sales-month-<YYYY-MM>-days`.

- [ ] **Step 1: Write the failing tests.**
  - Sales rules test: the same cases as Task 2's `sales.test.ts`.
  - `MonthlyModelTest`: `the first call asks from the 1st of the month 11 months ago to today` (query `from=2025-12-01`, `to=` today for the test clock); `a new From day and a valid range asks again`; the two problem tests and the others keep their meaning with `setFrom`/`setTo`.
  - `SalesScreenTest`: `From and To sit side by side on one row` (same top, From at the start side in Hebrew); `a tap on From opens the picker with From's title, and choosing a day asks for the new range`; `a month cut by the range says which days it covers` (`sales-month-2026-11-days` reads "1.11–26.11"; a whole month has no such node); the order and length tests set the model directly.
  - `DatePickerDialogTest` (Robolectric): `the chosen day is the day shown, whatever the device time zone` (run with the default zone set to America/Los_Angeles and to Asia/Jerusalem; choosing through the state gives the same `LocalDate`; Review Focus 3); `days outside min and max cannot be chosen` (the selectable-dates rule refuses the day before `min` and the day after `max`, and accepts both ends); `the picker speaks the app's language, not the device's` (device locale English with the app in Hebrew shows the Hebrew month name of `start`, and the reverse; Review Focus 4); `the week starts on Sunday in both languages`; `Cancel closes without choosing`.
- [ ] **Step 2: Run** `apps/android/gradlew -p apps/android testDebugUnitTest --tests "dev.omni.pilot.sales.*" --tests "dev.omni.pilot.ui.DatePickerDialogTest" -q`; expected: fail to compile on the missing names.
- [ ] **Step 3: Implement.** Convert between the picker's UTC milliseconds and `LocalDate` with `ZoneOffset.UTC` only. Give the picker the app's locale and colours from `LocalOmniColors` through `DatePickerDefaults.colors` (see Global Constraints). The two fields share one `Row`, each `weight(1f)`. `MonthStepper` leaves `MonthlyView.kt`. Check how `shell/AppRoot.kt` and `shell/LocaleState.kt` give composables the app's language, and make Material's own words in the picker follow it.
- [ ] **Step 4: Run** the whole Android unit suite (`apps/android/gradlew -p apps/android testDebugUnitTest -q`). Expected: BUILD SUCCESSFUL.
- [ ] **Step 5: Commit** `feat(android): Sales totals by From and To dates with a calendar picker (S10, D518)`

### Task 4: Docs

**Files:** `docs/DECISIONS.md` (row D518 after D517, a note on D330's row is not written: rows are not rewritten; the implementation note with the rulings), `docs/FRONTEND_PLAN.md` (the Sales screen's range), `docs/STATUS.md`, `docs/WORKLOG.md` (append), the slice file's state table (S10), `FILE_MANIFEST.json`.

- [ ] Byte-preserving script, `git add`, `node scripts/update-manifest.mjs`, commit `docs: D518, Sales totals by dates (S10)`.

## Claude's rulings (for the user to confirm; none is a new rule)

1. The route and the parameter names stay; each of `from` and `to` takes a day or a month, so an app that was not updated keeps working.
2. The 24-month limit counts the calendar months the range touches.
3. To cannot be later than today (no sale is dated in the future).
4. From is limited to the 24 months before To, and To to the 24 months from From; to look further back, To moves first. The banners stay as a guard.
5. The picker shows the calendar only, with no typing mode.
6. The picker is Material's calendar inside the app's own pop-up, with the app's Cancel and Choose buttons, so no Material text button is yellow.
7. A cut month says its days as "1.11–26.11" under the month name; the running month is cut at today, so it always shows its days.
8. The dates in the fields read `d.M.yyyy` on the phone; the Windows inputs show the date in Windows' own format, as its other date fields do.
9. Hebrew copy for the user's check (D319): "מתאריך", "עד תאריך", "תאריך ההתחלה מאוחר מתאריך הסיום.".
10. The Windows month stepper component is deleted; the phone app's shared "previous month / next month" strings stay for the package expiry field.
