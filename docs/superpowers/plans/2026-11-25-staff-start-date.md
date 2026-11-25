# Staff start date in the chain (S04, D510) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every staff member can carry the date they started working in the chain; a manager must fill it in when adding a staff member and can fill it in or correct it later in the staff details window, in both apps.

**Architecture:** One nullable `date` column on the organization's staff record (`app.staff_members.started_on`), unreadable to the API role like the birth date and read only through `app.staff_admin_contacts()` for `staff.admin`. The contract carries it as an optional field on `StaffRow`, `CreateStaffBody` and `UpdateStaffDetailsBody`; the date rule lives once in the contract (`isStartDate`) and is mirrored in the phone app's `PersonDetails`. Both apps add one date field to the Add window and to the staff details window.

**Tech Stack:** PostgreSQL (Supabase CLI stack), Hono API with SQL in `apps/api/src/staff/admin.ts`, Zod contract and OpenAPI generation, Kotlin/Compose, React DOM, Vitest, Robolectric.

**Spec:** `docs/research/SLICE_2_UX_RESEARCH.md`, section "### S04: Staff start date in the chain" (untracked working file, never commit it), and decision row D510 in `docs/DECISIONS.md`.

## Decided

| Question | Answer | Source |
|---|---|---|
| Must a manager fill it in when adding staff? | Yes. People added before stay blank until a manager fills it in. A blank date shows no tenure. | User, 2026-11-25, "Required when adding (Recommended)" |
| Where is it kept? | Once, on the organization's staff record; it follows the person into every branch. | D510 |
| Who sees and edits it? | Only roles with `staff.admin`. | D510 (Claude's ruling, for the user to overrule) |
| Allowed dates | A real calendar date from 1980-01-01 to one year after today (Asia/Jerusalem), both inclusive. | D510 allows a future date; the one-year limit is ruling 3 below |

## Coordinator rulings (Claude's; each goes to the user in the final report)

1. The contract keeps `started_on` optional when adding (as the spec's option 1 says): the two apps' Add windows require it. The operator's import and older callers keep working.
2. Adding a phone that already is a staff member of the organization never changes a start date that is set; it fills in a blank one.
3. The latest allowed date is one year after today. D510 allows a future date for a new hire; the limit catches a mistyped year.
4. In a details write, a missing `started_on` means "leave it"; `null` clears it. The apps do not let a manager empty a date that was set (the field is required once it has a value); they send it only when it changed.
5. The start date is written to the audit log only in `staff.details` rows, which only `staff.admin` can read (D506). The `staff.create` and `staff.roles` rows do not hold it.
6. Showing the tenure on the staff list waits for S05 (D511). This plan shows the date only in the Add and details windows.
7. The person does not see their own start date in Settings.

## Global Constraints

- No role without `staff.admin` ever receives `started_on`: not in a list row, not in the answer to a write, not in an audit row. The API role `app_api` gets no SELECT grant on the column.
- Dates are `YYYY-MM-DD` strings in the contract and `date` in the database; "today" is Asia/Jerusalem (`PILOT_TIME_ZONE`, `JerusalemTime.today()`, `todayLocal()`).
- New fields go last in each contract object, so the generated Kotlin constructors keep their order.
- Never edit a migration that is on `main`; the new file is `supabase/migrations/20261125000100_staff_started_on.sql`. A function whose result changes is dropped and created again with its `REVOKE`/`GRANT EXECUTE` lines.
- No new error code: a bad date answers `DETAILS_INVALID`, as a bad birth date does.
- Hebrew is never written through a shell heredoc (Edit or Write tool only). Keys in `catalog.he.ts` and `catalog.en.ts` stay in parity. New Hebrew is a draft until the user checks it (D319).
- Every change to `apps/android` has its counterpart in `apps/desktop` (D431).
- pnpm runs as `npx -y pnpm@12.4.1`. The phone app is built and tested only by `bash scripts/android-gate.sh`, one run at a time.
- Tests first: each test is written and seen failing before the code that makes it pass.

## Review Focus

1. A fitness manager (manager family, no `staff.admin`) opens the staff list or reads the audit log: no start date anywhere, and a direct `SELECT started_on FROM app.staff_members` as `app_api` is refused (42501).
2. A manager adds a phone that already is staff elsewhere in the organization, with a different date: the person's existing date stays.
3. Dates at the edges, in both apps and on the server, with the same answer: 1979-12-31 refused, 1980-01-01 accepted, one year after today accepted, the day after that refused, 29/02 of a non-leap year and 31/04 refused.
4. A staff member added before this change (no date): the details window opens, a manager changes only the gender, and Save works without filling in the start date.
5. A details write that changes only the start date leaves the gender, the birth date and the account's form of address alone (issue #164: the columns a details edit writes).

---

### Task 1: Database, contract and API

**Files:**
- Create: `supabase/migrations/20261125000100_staff_started_on.sql`
- Modify: `packages/api-contract/src/details.ts`, `packages/api-contract/src/staff.ts`, the generated `packages/api-contract/openapi.json` (by `openapi:generate`), the generated Kotlin models under `apps/android/app/src/main/kotlin/dev/omni/pilot/api/model/` (by `openapi:kotlin`; touch no other Android file)
- Modify: `apps/api/src/staff/admin.ts` (`loadRows` and its row type, `createStaff`, `updateStaffDetails`), `apps/api/src/routes/staff-admin.ts` (pass `today` to `createStaff`)
- Test: `tests/integration/db/staff-contact-barrier.test.ts`, `tests/integration/db/person-details.test.ts`, `apps/api/test/staff-admin.test.ts`, `apps/api/test/staff-details.test.ts`, the contract's test file beside `details.ts` (find the one that tests `isBirthDate`)

**Interfaces:**
- Consumes: nothing from other tasks.
- Produces:
  - `packages/api-contract/src/details.ts`: `export const START_DATE_MIN = '1980-01-01'`; `export function latestStartDate(today: string): string` (the same day one year later; 29 February gives 28 February); `export function isStartDate(s: string, today: string): boolean` (a real calendar date with `START_DATE_MIN <= s <= latestStartDate(today)`). Exported from the package like `isBirthDate`.
  - `StaffRow.started_on: z.string().nullable().optional()` (last field); `CreateStaffBody.started_on: z.string().optional()` (last field); `UpdateStaffDetailsBody.started_on: z.string().nullable().optional()` (last field, after `expected_version`).
  - Database: `app.staff_members.started_on date`, `CONSTRAINT staff_members_started_on_check CHECK (started_on IS NULL OR started_on >= DATE '1980-01-01')`; `app.staff_admin_contacts()` returns `(staff_id uuid, email text, home_address jsonb, birth_date date, started_on date)`.

- [ ] **Step 1: Write the failing database tests**

In `staff-contact-barrier.test.ts`: the list of columns `app_api` cannot read becomes seven (the six plus `started_on`); `staff_admin_contacts()` gives a `staff.admin` actor the `started_on` of a staff member in reach and gives a fitness manager no rows (the existing shape of those tests). In `person-details.test.ts`: `started_on = '1979-12-31'` is refused by `staff_members_started_on_check`, `'1980-01-01'` and `NULL` are accepted.

- [ ] **Step 2: Run them and see them fail**

Run: `npx vitest run --project db tests/integration/db/staff-contact-barrier.test.ts tests/integration/db/person-details.test.ts`
Expected: FAIL (column "started_on" does not exist).

- [ ] **Step 3: Write the migration**

The column and its CHECK; no `GRANT SELECT (started_on)`; `DROP FUNCTION app.staff_admin_contacts()` and create it again with the fifth column, `SECURITY DEFINER`, `SET search_path = ''`, the same WHERE clause, then its `REVOKE ALL ... FROM PUBLIC` and `GRANT EXECUTE ... TO app_api` (copy from `20261124000200_staff_contact_barrier.sql`). The header comment says: the seventh unreadable column, why (D510: `staff.admin` only), and that the audit log needs no change because the date is written only into `staff.details` rows. Apply with `npx supabase migration up` (no reset).

- [ ] **Step 4: Run the database tests again**

Expected: PASS.

- [ ] **Step 5: Write the failing contract and API tests**

Contract: `isStartDate` with today `2026-11-25`: `1979-12-31` false, `1980-01-01` true, `2027-11-25` true, `2027-11-26` false, `2026-02-30` false, `2025-02-29` false, `not-a-date` false; `latestStartDate('2028-02-29')` is `2029-02-28`.

`staff-admin.test.ts`:
- adding staff with `started_on` stores it and the answer's row carries it
- adding staff without `started_on` still works and the row carries `null`
- `started_on` of `1979-12-31`, of more than a year ahead and of `2026-02-30` each answer `DETAILS_INVALID` and write nothing
- adding a phone that already is staff with a date keeps that date; adding one whose date is blank fills it in
- the `staff.create` audit row holds no `started_on`; a `staff.details` audit row holds it (before `null`, after the date)
- a fitness manager's list rows carry no start date (if the fitness manager cannot list staff at all, assert that instead and say so in the report)
- the exact key list of a row (the existing assertion near line 135) gains `started_on`

`staff-details.test.ts`:
- a details write with `started_on` sets it, changes it, and `null` clears it
- a details write without `started_on` leaves it alone
- an invalid `started_on` answers `DETAILS_INVALID`
- a start-date-only edit writes only that column (beside the existing "a birth-date-only edit leaves the account's form of address alone")

- [ ] **Step 6: Run them and see them fail**

Run: `npx -y pnpm@12.4.1 test:api -- staff-admin staff-details` and the contract test file.
Expected: FAIL on the new tests only.

- [ ] **Step 7: Contract, then API**

Contract fields and functions as in Interfaces. Then `npx -y pnpm@12.4.1 openapi:generate` and `npx -y pnpm@12.4.1 openapi:kotlin`.

API: `createStaff(tx, actor, body, operationId, today: Temporal.PlainDate)` validates a given `started_on` with `isStartDate` before anything is written; a new row is inserted with it; an existing row gets it only where its own is null; when a date was written, one `staff.details` audit row records it. `updateStaffDetails` treats `started_on` as ruling 4 says and includes it in the `staff.details` before and after images only when the body names it. `loadRows` reads `sc.started_on::text` from `app.staff_admin_contacts()` beside `birth_date`.

- [ ] **Step 8: Run everything for this task**

Run: `npx -y pnpm@12.4.1 typecheck`, `npx vitest run --project db`, `npx -y pnpm@12.4.1 test:api`, `npx -y pnpm@12.4.1 test`.
Expected: all pass; report the counts.

- [ ] **Step 9: Commit** (the coordinator commits after checking the report)

### Task 2: Strings (coordinator, inline)

**Files:**
- Modify: `packages/strings/src/catalog.he.ts`, `packages/strings/src/catalog.en.ts`, the generated `apps/android/app/src/main/kotlin/dev/omni/pilot/strings/Generated.kt` (by `strings:kotlin`)

**Interfaces:**
- Produces three keys, after `staff.phone` in both catalogs:

| Key | Hebrew (draft, D319) | English |
|---|---|---|
| `staff.startedOn` | תאריך תחילת עבודה | Start date |
| `staff.startedOnMissing` | צריך למלא תאריך תחילת עבודה. | Fill in the start date. |
| `staff.startedOnInvalid` | התאריך צריך להיות בין 1980 לשנה מהיום. | The date must be between 1980 and one year from today. |

  The field's sample text reuses `details.birthDateSample`.

- [ ] **Step 1:** Add the keys with the Edit tool; run `npx -y pnpm@12.4.1 strings:kotlin`.
- [ ] **Step 2:** Run `npx -y pnpm@12.4.1 test` (the strings parity tests). Expected: PASS.
- [ ] **Step 3:** Commit.

### Task 3: Windows app

**Files:**
- Modify: `apps/desktop/src/renderer/staff/StaffWindow.tsx` (the Add form), `apps/desktop/src/renderer/members/EditNamesDialog.tsx` (staff subjects only), the date input it shares with the birth date (`apps/desktop/src/renderer/ui/GenderBirthFields.tsx`: reuse its date input for the new field; take the allowed range as props instead of copying the component)
- Test: `apps/desktop/test/renderer/staff/staff.test.tsx`, `apps/desktop/test/renderer/members/EditNamesDialog.test.tsx`

**Interfaces:**
- Consumes: `isStartDate`, `latestStartDate`, `START_DATE_MIN` from the contract package; `CreateStaffBody.started_on`, `UpdateStaffDetailsBody.started_on`, `StaffRow.started_on`; the three string keys of Task 2.
- Produces: nothing for other tasks.

- [ ] **Step 1: Write the failing tests**

Add window: the form shows the start date field (label `staff.startedOn`) between the phone and the roles; Save with an empty date shows `staff.startedOnMissing` and sends nothing; an out-of-range or impossible date shows `staff.startedOnInvalid` and sends nothing; a good date is sent as `started_on` in `YYYY-MM-DD`; the role-change and other modes of the window do not show the field.

Details window: for a staff subject the field shows the row's `started_on`; for a member subject there is no such field; changing it sends `started_on` in the details write; saving without touching it sends no `started_on` key; a staff member with no date can save another change with the field left empty; emptying a date that was set shows `staff.startedOnMissing` and sends nothing; a bad date shows `staff.startedOnInvalid`.

- [ ] **Step 2: Run them and see them fail**

Run: `npx -y pnpm@12.4.1 --filter @omni/desktop exec vitest run test/renderer/staff/staff.test.tsx test/renderer/members/EditNamesDialog.test.tsx`
Expected: FAIL on the new tests only.

- [ ] **Step 3: Implement**

The field looks and behaves like the birth date field of the same window (same input, same sample text, same error placement), with its own label and range.

- [ ] **Step 4: Run** `npx -y pnpm@12.4.1 test:desktop` and `npx -y pnpm@12.4.1 typecheck`. Expected: all pass.

- [ ] **Step 5: Commit** (the coordinator commits after checking the report)

### Task 4: Android app

**Files:**
- Modify: `apps/android/app/src/main/kotlin/dev/omni/pilot/ui/PersonDetails.kt` (`START_DATE_MIN`, `latestStartDate`, `isStartDate`, the same rule as the contract), `ui/BirthDateField.kt` (the allowed range as parameters, defaults as today; no copy of the field), `staff/StaffWindowModel.kt` and `staff/StaffViews.kt` (the Add window), `members/EditNamesModel.kt`, `members/EditNamesDialog.kt` and `members/GenderBirthFields.kt` as needed (staff subjects only), `api/Endpoints.kt` (`withNulls` for `started_on` only when the write names it)
- Test: `ui/PersonDetailsTest.kt` (or the file that tests `isBirthDate`), `ui/BirthDateFieldTest.kt`, `staff/StaffWindowModelTest.kt`, `staff/StaffScreenTest.kt`, `members/EditNamesModelTest.kt` (under `apps/android/app/src/test/kotlin/dev/omni/pilot/`)

**Interfaces:**
- Consumes: the generated `CreateStaffBody.started_on`, `UpdateStaffDetailsBody.started_on`, `StaffRow.started_on` (Task 1); `K.STAFF_STARTED_ON`, `K.STAFF_STARTED_ON_MISSING`, `K.STAFF_STARTED_ON_INVALID` (Task 2).
- Produces: nothing for other tasks.

- [ ] **Step 1: Write the failing tests**

The same behaviours as Task 3's two lists, on the models and the screens, plus `PersonDetails.isStartDate` with the cases of Task 1 Step 5. A details write that does not change the date sends no `started_on` key in its JSON; one that clears nothing never sends `null`.

- [ ] **Step 2: Run the gate and see them fail**

Run: `bash scripts/android-gate.sh`
Expected: FAIL (compile failure on the new names, or the new tests).

- [ ] **Step 3: Implement**

The Add window's field sits between the phone and the roles, tagged `staff-started-on`; the details window's sits under the birth date, tagged `details-started-on`, for staff subjects only.

- [ ] **Step 4: Run the gate.** Expected: exit 0; report the tests-passed line.

- [ ] **Step 5: Commit** (the coordinator commits after checking the report)

### Task 5: Documents (coordinator)

**Files:**
- Modify: `docs/DECISIONS.md` (D510: built; D466 "Revised by D510"; one implementation note with the rulings), `docs/DATABASE.md`, `docs/API.md`, `docs/PERMISSIONS.md` (the seventh unreadable column, the three contract fields), `docs/FRONTEND_PLAN.md` (the field in the two windows), `docs/STATUS.md` (one line), `docs/WORKLOG.md` (the handoff, with the three draft Hebrew strings named for the user's check), `FILE_MANIFEST.json`

- [ ] **Step 1:** Byte-preserving script saved with the Write tool; `git add` by path; `node scripts/update-manifest.mjs`; `git add FILE_MANIFEST.json`.
- [ ] **Step 2:** Commit in a separate command.
