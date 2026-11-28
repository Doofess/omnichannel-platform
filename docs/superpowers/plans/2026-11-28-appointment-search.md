# Appointment search (S31) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Staff and members find appointments by typing, and staff with tour access find tours too. On the phone, search opens from an icon in the calendar's pill; on Windows, staff get a search box in the calendar header. Results cover every date, upcoming first, and open the same details (D538, D539).

**Architecture:** A new read endpoint, `GET /branches/{branch_id}/appointment-search?search=`, returns one keyset-paged stream. It holds the matching confirmed appointments, plus confirmed tours for roles with `tours.read`: first the upcoming part, soonest first, then the past part, most recent first, and each hit says which part it is in. Row security and the acting role decide what is seen (D380, D408), as for every other list. On the phone, `CalendarViewPill` gets a search segment. A full-screen search page with its own view model sits over the staff calendar and the member's appointments. `CalendarTopBar` moves the title to its own line when the pill has three buttons, and the title always carries the year. On Windows, a search box in `.cal-tools` shows results in place of the grid, in `ListView`'s look.

**Tech Stack:** TypeScript (Hono, Drizzle `sql`, Zod, Vitest against the local Supabase stack); Kotlin and Jetpack Compose (Material 3 1.4.0, Robolectric, `scripts/android-gate.sh`); Electron renderer (React DOM, Vitest and Testing Library).

**Spec:** `docs/DECISIONS.md` rows D538 and D539, and `docs/research/SLICE_2_UX_RESEARCH.md` section "S31: Appointment search in the pill" (its Claude's rulings). D539 overrides the research where they differ: confirmed only, the gym number for staff, the title on its own line beside a three-button pill, and the year always shown.

## Global Constraints

- D380 and D408: the server decides visibility through `withActor` (row security on `app.appointments` and `app.tours`) and the acting role. The search adds no grant and no union of roles. Tours are searched only when `can(actor.role, 'tours.read')` is true (the receptionist and the manager family).
- Only confirmed appointments and tours (D539). A cancelled one never appears.
- Erased tours never match (D398): a tour whose `guest_erased_at` is set, or that ended 90 days or more before `as_of`, matches no arm, not even the giver's name.
- Hard rule (D286, D287, D539): members never see a client number or a staff serial number. The search response has no field for either. A member's search never matches the client number, a phone or a member name; staff never match staff serial numbers.
- The term is read by `searchTerm` and `typedPhonePrefix` (`apps/api/src/members/search.ts`), with the members list's arms (`apps/api/src/routes/members.ts:70-91`): a name match is a plain `position(lower(term) in lower(translate(name, INVISIBLE_MARKS, '')))` (so `%` and `_` are literal), and a phone match is `starts_with(phone_e164, term)` or the typed prefix.
- The term must be at least 2 characters after `searchTerm`, and at most 100. The clients send nothing until the trimmed text has 2 characters and typing has paused for 300 ms, and the latest term wins.
- Strings come from `packages/strings` (both catalogs, key parity; read `.claude/rules/strings.md` first). New keys: `appointments.search.open` "חיפוש" / "Search" (the icon's spoken word); `appointments.search.field` "חיפוש תורים" / "Search appointments"; `appointments.search.clear` "ניקוי" / "Clear"; `appointments.search.empty` "לא נמצאו תורים." / "No appointments found.". The part headings reuse `appointments.upcoming` and `appointments.history`.
- Icon (D445): Phosphor MagnifyingGlass, duotone. tone `M192,112a80,80,0,1,1-80-80A80,80,0,0,1,192,112Z`, line `M229.66,218.34l-50.07-50.06a88.11,88.11,0,1,0-11.31,11.31l50.06,50.07a8,8,0,0,0,11.32-11.32ZM40,112a72,72,0,1,1,72,72A72.08,72.08,0,0,1,40,112Z`. The same strings go into `AppIcons.kt` and `icons.ts`.
- Hebrew is the default and lays out RTL; check both languages. Yellow is never text on white (D143).
- Synthetic data only. Never edit generated files by hand (`apps/android/.../api/model/**`, the generated strings, `openapi.json`): run the generators.
- Edit files byte for byte with their own line endings (several Kotlin test files are CRLF; docs follow `.claude/rules/docs.md`).
- Workers do not commit. Claude reviews and commits each task.

## Review Focus

1. Paging across the part boundary: with `limit=2`, a page that ends exactly at the last upcoming hit, and a page that holds the last upcoming hit and the first past hit, must give every hit once, in order, with no gap. The test is in Task 1.
2. A tour and an appointment at the same `starts_at`: the merge orders by (`starts_at`, `id`) across both tables, and paging never drops or repeats either one. The test is in Task 1.
3. A slow response for an older term arrives after a newer one: the phone and Windows show the newer term's results only. The tests are in Tasks 3 and 4.
4. Back on the phone while search is open: it closes search and leaves the calendar on the view it was on (D535's Back is not used). A second Back is the calendar's own. The test is in Task 3.
5. A Hebrew name pasted with direction marks, or a phone typed `050-970-0000`, `+972 50…` or `00972…`, finds the same appointments as the plain form. The test is in Task 1.

---

### Task 1: The search endpoint (contract, server, OpenAPI, client, strings)

**Files:**
- Create: `packages/api-contract/src/search.ts` (export it from `packages/api-contract/src/index.ts`)
- Modify: `packages/api-contract/src/openapi/manifest.ts` (a `searchAppointments` operation beside `listAppointments`, ~:742)
- Create: `apps/api/src/search/appointments.ts` (the predicates, the merge and the paging)
- Create: `apps/api/src/routes/search.ts`, registered where the tours routes are registered
- Modify: `packages/api-client/src/client.ts` (beside `appointments`, ~:546)
- Modify: `packages/strings/src/catalog.he.ts`, `packages/strings/src/catalog.en.ts` (the four keys)
- Regenerate: `npx -y pnpm@12.4.1 openapi:generate`, `openapi:kotlin`, `strings:kotlin`
- Test: `apps/api/test/appointment-search.test.ts` (harness: `apps/api/test/support/booking.ts`, `support/harness.ts`; tours as in `apps/api/test/tours.test.ts`); `packages/api-contract/test/contract.test.ts` if it lists the operations

**Interfaces:**
- Produces (contract):
  - `AppointmentSearchQuery = z.strictObject({ search: z.string(), limit: z.string().optional(), cursor: z.string().optional() })`
  - `AppointmentSearchHit = z.object({ kind: open(['appointment', 'tour']), upcoming: z.boolean(), appointment: AppointmentDocument.optional(), tour: Tour.optional() })`. Exactly one of `appointment` and `tour` is present, the one `kind` names. Clients skip a hit whose kind they do not know.
  - Operation `searchAppointments`: `GET /branches/{branch_id}/appointment-search`, `...branchRead`, list response of `AppointmentSearchHit` with `next_cursor`, `has_more` and `as_of`. Summary: "Confirmed appointments and tours the caller may see that match a typed term, upcoming first". (Not `/appointments/search`: Hono runs `/appointments/:id` first.)
- Produces (client): `searchAppointments(branchId: string, role: ActingRole, q: AppointmentSearchQuery): Promise<OkList<AppointmentSearchHit>>`.
- Produces (Kotlin, generated): `AppointmentSearchHit` in `api/model/`.

- [ ] **Step 1: Write the failing tests** in `appointment-search.test.ts`, each with a synthetic world (one branch, plus a second branch of the same organization; a trainer, a consultant, a receptionist and a manager; members with Hebrew and English names, phones and client numbers; a tour with a guest):
  - `a manager finds a member's appointments by Hebrew name, English name, phone in local, +972 and 00972 form with dashes, and gym number prefix`
  - `a manager finds appointments by the trainer's or consultant's name in either language and by the type's name in either language`
  - `a pasted name with direction marks finds the same appointments as the plain name`
  - `hits run upcoming soonest first, then past most recent first, each with its upcoming flag`
  - `paging with limit 2 gives every hit once across the part boundary` (the boundary at a page's end and in a page's middle)
  - `a tour and an appointment at the same start are both listed once, in (starts_at, id) order`
  - `cancelled appointments and cancelled tours never appear`
  - `a trainer finds only their own appointments` (a term that names another trainer's trainee finds none of that trainer's sessions)
  - `a receptionist finds consultant meetings and tours, never a trainer's session`
  - `a consultant finds no tours` (no `tours.read`)
  - `an appointment in another branch of the organization never matches` (D408)
  - `a tour is found by the guest's name, the guest's phone and the giver's name while kept, and never once erased or 90 days ended`
  - `a member finds their own appointments by the trainer's name and by type, never another member's`
  - `a member's all-digit term equal to their own client number finds nothing, and no hit carries a client number or a staff serial` (assert on the JSON keys of the whole response)
  - `the term is required: missing, one character, or marks only answer 400 with field search; a cursor of another shape answers INVALID_CURSOR`
  - `every page keeps the first page's as_of` (an appointment that ends between page 1 and page 2 stays in its part, as C10 in `booking-read.ts:552-564`)
- [ ] **Step 2: Run them to see them fail:** `npx vitest run --project api apps/api/test/appointment-search.test.ts` (the local stack is up: `npx supabase status`). Expected: FAIL, route not found.
- [ ] **Step 3: Contract and manifest:** add the schemas and the operation; run `openapi:generate`, `openapi:kotlin`, `openapi:check`.
- [ ] **Step 4: Server:** `searchAppointments(tx: Tx, q: { term: string; role: ActingRole; asOf: Temporal.Instant; after: string[] | null; limit: number }): Promise<{ hits: SearchHitRow[]; next_cursor: string | null; has_more: boolean }>` in `apps/api/src/search/appointments.ts`. Reuse `selectAppointments` (pass the match as a `where` predicate and `order`) and `selectTours`. `selectTours` sorts ascending only, so give it an `order: 'asc' | 'desc'` option with `'asc'` as the default. Matching:
  - Appointments, every role: the provider's names (`app.staff_members` `name_he` and `name_en` where the role can read the row, otherwise the `dir` display name that `appointmentSelect` already falls back to), and `type_name_he_snapshot` and `type_name_en_snapshot`.
  - Appointments, staff only (`role !== 'member'`): through `a.member_id` or `a.partner_member_id`, the member's `name_he` and `name_en`, `phone_e164` (the term or the typed prefix), and the `client_number` prefix for an all-digit term, joined as in `routes/members.ts`.
  - Tours, `tours.read` only, not erased: `guest_name`, `guest_phone_e164` (the term or the typed prefix), and the giver's names.
  - Upcoming part: `status = 'confirmed' and ends_at > as_of`, ascending. Past part: `status = 'confirmed' and ends_at <= as_of`, descending.
  - Paging: the cursor is `[part, starts_at, id, as_of]`, with part `u` or `p`. `starts_at` and `id` are empty for "the past part from its start". In the upcoming part, fetch `limit + 1` appointments and `limit + 1` tours after the cursor, merge them by (`starts_at`, `id`), and keep `limit + 1`. When the upcoming part does not fill the page, fill the rest from the past part the same way, descending. A page ends with `has_more` false only when neither part has a row left.
- [ ] **Step 5: Route:** `apps/api/src/routes/search.ts` parses `AppointmentSearchQuery` (`parseQuery`), `parseLimit`, and decodes the cursor with a new shape. The `as_of` handling is C10's, as in `booking-read.ts:552-564`. It returns `okList(c, hits.map(...toAppointment / toTour...), { next_cursor, has_more, as_of })`, and the term check gives `invalid('search', ...)`.
- [ ] **Step 6: Client and strings:** add `searchAppointments` to `packages/api-client`, add the four string keys, and run `strings:kotlin`.
- [ ] **Step 7: Run the tests to see them pass:** `npx vitest run --project api apps/api/test/appointment-search.test.ts`, then `npx -y pnpm@12.4.1 typecheck` and `npx vitest run --project api` (expected: all pass). Also run `npx -y pnpm@12.4.1 openapi:check` and `test:hooks`.

### Task 2: The phone's top bar: the year, the title on its own line and the search segment

**Files:**
- Modify: `apps/android/app/src/main/kotlin/dev/omni/pilot/calendar/CalendarTopBar.kt` (`monthWithYear` and `calendarTitle` :58-80, `CalendarTopBar` :95-170)
- Modify: `apps/android/app/src/main/kotlin/dev/omni/pilot/calendar/CalendarViewPill.kt` (the signature :122, the segments :160-180; fix the stale PersonRow comment ~:316, whose "(a tour entry)" example no longer holds: since S32 a provider row is heard as "<name>, <role>")
- Modify: `apps/android/app/src/main/kotlin/dev/omni/pilot/ui/AppIcons.kt` (`MagnifyingGlass`)
- Test: `.../test/.../calendar/CalendarViewPillTest.kt`, `CalendarTopBarTest.kt`, `CalendarTopBarFitTest.kt`

**Interfaces:**
- Consumes: `K.APPOINTMENTS_SEARCH_OPEN` (Task 1, generated).
- Produces: `CalendarViewPill(..., people: PeopleMenu? = null, onSearch: (() -> Unit)? = null, ...)`, and `CalendarTopBar(..., people: PeopleMenu? = null, onSearch: (() -> Unit)? = null)`. The search segment is tagged `calendar-search` and is first in reading order: search, people, views.

- [ ] **Step 1: Write the failing tests:**
  - CalendarTopBarTest: `the title always shows the year after the month` (this year too: "November 2026" / "נובמבר 2026"); `a week across two months of one year has the year once at the end` ("November–December 2026", joined by `TITLE_DASH`); `a week across the year end has both years` ("December 2026–January 2027"); `with search, people and views the title sits under the buttons` (the title's top is below the pill's bottom, at full width); `with two buttons the title stays beside them` (the same row).
  - CalendarViewPillTest: `the search segment shows only with onSearch, and is heard as its word`; `search comes first in reading order` (in Hebrew it is the rightmost segment); `pressing search while a panel is open closes the panel and calls onSearch`.
  - CalendarTopBarFitTest: every Month and Week title of 2026 and 2027 (the year-end week included) reads whole at 360 dp, in English and Hebrew, both beside a two-button pill (the side menu's button, Today, search and views) and on the full-width line of the three-button layout.
- [ ] **Step 2: Run them to see them fail:** `bash scripts/android-gate.sh` is the full gate. For a quick loop, run the Gradle `testDebugUnitTest --tests '*CalendarTopBar*' --tests '*CalendarViewPill*'` from `apps/android` (see `scripts/android-gate.sh` for the exact invocation). Expected: FAIL.
- [ ] **Step 3: Implement.**
  - `monthWithYear` always appends the isolated year. Within one year, `calendarTitle` gives `month1 + TITLE_DASH + month2 + " " + year`; across a year end, each month keeps its year.
  - Three-button layout (`onSearch != null && people != null`): a `Column` whose first row holds the side menu's button, a weighted spacer, Today and the pill. The title (with the same icon-then-steps fit over the full width) and the person line come below it. Otherwise the row is as today.
  - The steps may gain one last step, 20 sp on four lines, only if the year-end week needs it beside a two-button pill. Change nothing else in the steps.
  - The pill's search segment is a 48 dp button with `AppIcons.MagnifyingGlass` (24 dp) in the pill's own look, at the pill's leading edge.
- [ ] **Step 4: Run the tests to see them pass**, then `bash scripts/android-gate.sh` (expected: exit 0; drift, Kotlin models and strings ok).

### Task 3: The phone's search page, for staff and members

**Files:**
- Modify: `apps/android/app/src/main/kotlin/dev/omni/pilot/api/Endpoints.kt` (beside `appointments`, :337)
- Create: `apps/android/app/src/main/kotlin/dev/omni/pilot/appointments/search/AppointmentSearchViewModel.kt`
- Create: `apps/android/app/src/main/kotlin/dev/omni/pilot/appointments/search/AppointmentSearchPage.kt`
- Modify: `appointments/staff/StaffCalendarScreen.kt` (the top bar call and the BackHandler :132), `appointments/member/MemberAppointmentsScreen.kt` (the top bar call and the BackHandler :122)
- Test: `.../test/.../api/AppointmentEndpointsTest.kt`, new `.../appointments/search/AppointmentSearchViewModelTest.kt` and `AppointmentSearchPageTest.kt`, plus `StaffCalendarScreenTest.kt` and the member screen's test

**Interfaces:**
- Consumes: `AppointmentSearchHit` (Task 1, generated), `CalendarTopBar(onSearch = ...)` (Task 2), and `AppointmentRow(appt, viewer, onClick)`, `TourRow(tour, onClick)`, `groupByDay` (`calendar/Grouping.kt:11`) and the day header that `ListBody` draws (`StaffCalendarScreen.kt:341-344`).
- Produces: `suspend fun ApiClient.searchAppointments(branchId: String, role: ActingRole, search: String, cursor: String? = null, limit: Int = SEARCH_PAGE_SIZE): Paged<AppointmentSearchHit>`, with `SEARCH_PAGE_SIZE = 30`. `AppointmentSearchPage(vm: AppointmentSearchViewModel, viewer: ActingRole, onOpen: (String) -> Unit, onOpenTour: (String) -> Unit, onClose: () -> Unit)`.

- [ ] **Step 1: Write the failing tests:**
  - Endpoint: `searchAppointments sends search, limit and cursor to /branches/{id}/appointment-search` (in the style of `AppointmentEndpointsTest`).
  - View model (virtual time): `one character sends nothing`; `two characters send one request after 300 ms`; `typing within 300 ms sends only the last term`; `an older term's late answer never replaces a newer term's results`; `load more appends the next page and stops when has_more is false`; `a hit of an unknown kind is skipped`; `clearing empties the results and sends nothing`.
  - Page: `the field is focused when the page opens`; `results show the Upcoming heading, then day headings, then rows, and the History heading where the past part starts`; `no results shows "No appointments found."`; `the clear button empties the field and shows only when there is text`; `tapping an appointment calls onOpen with its id, and a tour calls onOpenTour`.
  - Screens: `the staff calendar's search icon opens the search page, and Back closes it with the view unchanged`, so the next Back is D535's; `a member's appointments screen has the search icon and opens the same page`; `a trainer's pill has search and views, no people`; `returning from an opened result shows the search with its results` (the view model is kept by the screen's back-stack entry).
- [ ] **Step 2: Run them to see them fail** (quick Gradle loop as in Task 2). Expected: FAIL.
- [ ] **Step 3: Implement:**
  - The view model holds `query`, `hits`, `nextCursor`, `loading` and `error`. A `setQuery(text)` cancels the previous job, waits 300 ms, and sends only when the trimmed text has at least 2 code points.
  - The page is a full-screen surface over the calendar's content. Its top row has a back arrow (tag `search-close`), an outlined field (tag `search-field`, the label `appointments.search.field`, IME action Search, focused with the keyboard up) and the clear button (tag `search-clear`). The `LazyColumn` (tag `search-results`) shows the part headings (tags `search-part-upcoming` and `search-part-past`), the day headings (tag `search-day-<date>`, in the order given: descending in the past part), `AppointmentRow` and `TourRow`. Then the load-more button (tag `search-load-more`, the List view's existing load-more string), the empty line (tag `search-empty`) and the app's usual error look.
  - Each screen holds `rememberSaveable` `searching` and its own `viewModel()` for search, and shows the page while `searching`. Its `BackHandler(enabled = searching)` is composed after the D535 handler, so it takes Back first.
- [ ] **Step 4: Run the tests to see them pass**, then `bash scripts/android-gate.sh`. Expected: exit 0.

### Task 4: Windows: the search box in the calendar header

**Files:**
- Modify: `apps/desktop/src/shared/bridge.ts` (the allowlist, :78) and the main-process handler that maps names to `packages/api-client` calls
- Modify: `apps/desktop/src/renderer/appointments/api.ts` (`searchAppointments`)
- Create: `apps/desktop/src/renderer/calendar/SearchResults.tsx`
- Modify: `apps/desktop/src/renderer/calendar/CalendarPage.tsx` (`.cal-tools` :309-328, the body :335-355)
- Modify: `apps/desktop/src/renderer/ui/icons.ts` (`MagnifyingGlass`), and the calendar's CSS beside `.cal-tools`
- Test: `apps/desktop/test/renderer/calendar/search.test.tsx`; the icon parity test (`titleIcon.test.tsx`) must still pass

**Interfaces:**
- Consumes: `searchAppointments` (Task 1, api-client) and the string keys (Task 1).
- Produces: `SearchResults({ branchId, role, term, selectedId, selectedTourId, onOpen(id, appt), onOpenTour(tour) })`, which renders `ListView`'s markup (`section.lv-day`, `h3.lv-heading`, `button.lv-row[data-appt]`, `button.lv-row.lv-row-tour[data-tour]`). Above each part it puts an `h2.lv-part` with `appointments.upcoming` or `appointments.history`, then a load-more button and `p.lv-empty` with `appointments.search.empty`. The root is `div.lv[data-testid="search-results"]`.

- [ ] **Step 1: Write the failing tests** (`search.test.tsx`, with the bridge mocked as in the existing calendar tests):
  - `one character sends nothing, two characters send one search after 300 ms`
  - `results replace the grid, grouped by part and day`
  - `an older term's late answer never replaces a newer term's results`
  - `a row opens the detail pane and a tour row opens the tour`
  - `Escape clears the box and brings the grid back`
  - `load more appends the next page`
  - `no results shows "No appointments found."`
- [ ] **Step 2: Run them to see them fail:** `npx -y pnpm@12.4.1 test:desktop -- search`. Expected: FAIL.
- [ ] **Step 3: Implement:**
  - The box is `<input type="search" className="field-input cal-search">`, with `aria-label` and `placeholder` both `appointments.search.field`, and the MagnifyingGlass icon at its leading edge. It sits first in `.cal-tools`.
  - Typing waits 300 ms before searching; Escape clears the box. While the trimmed term has at least 2 characters, `.cal-body` shows `SearchResults` in place of the view.
  - Search ignores the provider select and the type filter, as on the phone: it searches everything the role sees. The header, the view switch and the filters stay.
  - Opening a hit uses the existing `onOpenRow` and `onOpenTourRow`.
  - The CSS uses only the existing tokens. Load `frontend-design` before you style anything.
- [ ] **Step 4: Run the tests to see them pass**, then `npx -y pnpm@12.4.1 test:desktop` and `typecheck`. Expected: all pass.

### Task 5: Docs and the gate

**Files:** `docs/DECISIONS.md` (D538 built; the note "Appointment search (S31; D538, D539)" with Claude's rulings), `docs/API.md` (the endpoint), `docs/FRONTEND_PLAN.md`, `docs/STATUS.md`, the slice table in `docs/superpowers/plans/2026-11-22-changes-slice-2.md` (S31 built), `docs/WORKLOG.md`, `FILE_MANIFEST.json`.

- [ ] **Step 1:** Write the docs with byte-preserving edits (`.claude/rules/docs.md`), then run `node scripts/update-manifest.mjs` after `git add`.
- [ ] **Step 2:** Run the full gate: `bash scripts/gate.sh` with `GATE_ANDROID=1`, after `npx supabase db reset` (it reseeds the local database). Expected: exit 0. Quote the counts in the WORKLOG.
