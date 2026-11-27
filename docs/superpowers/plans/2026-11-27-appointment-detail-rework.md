# Appointment Detail Rework (S19, D532) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rework the appointment detail on the phone and the Windows pane into grouped sections. The personal colour becomes a dot on the title row. Staff see which session of the package an appointment is ("אימון 7 מתוך 48 בחבילה") and the package's usage and expiry.

**Architecture:**
- **API:** a staff-only `credit.package_detail` (and `partner_credit.package_detail`) goes on every answer that carries one appointment: the single read, book, cancel, move and duration. One query per funded side; the calendar list read stays unchanged.
- **Session number:** counted in booking order. It is the package's imported used count plus the rank of this consume among the package's consumes that were not returned.
- **Apps:** both read it, and fall back to today's "מתוך חבילה" whenever it is missing.

**Tech Stack:** Hono, Drizzle SQL, Zod/OpenAPI (`apps/api`, `packages/api-contract`); Kotlin, Compose, Robolectric (`apps/android`); React DOM, Vitest (`apps/desktop`); `packages/strings`.

**Spec:**
- The user's slice-2 item S19 ("Manager's appointment detail screen: rework; 'session 7 of 48' instead of 'from a package'").
- The user's four answers of 2026-11-27 (below).
- The research section "S19: Manager's appointment detail screen rework" in `docs/research/SLICE_2_UX_RESEARCH.md`. That file is in the main checkout `C:\dev\omnichannel-platform\docs\research\`, not committed; read lines 1513-1577 only.

User's answers (D532):
1. Layout: "Grouped sections (Recommended)". A headline, then people, then the package, then warnings, then actions, with Cancel last and set apart. Windows keeps its side pane with labelled rows and gets the same content and order.
2. Colour row: "A small dot on the title row (Recommended)". It is the same feature and the same colour window (D210, D246, D281). It is a 48 dp target, read aloud as "צבע: כחול".
3. Package line: "Add usage and expiry below (Recommended)". A second, muted line reads "20 מתוך 48 נוצלו · בתוקף עד 12.1.2027" (or "ללא תוקף").
4. Numbering: "In booking order (Recommended)".
   - It counts sessions used before the import.
   - A move never changes a session's number.
   - A session cancelled with its workout returned frees its place, so later sessions move down by one.
   - Numbers never repeat.

## Global Constraints

- Pair both apps (D431). Facts, order, warnings and credit wording are identical on the phone and Windows; only the layout differs (full page versus side pane).
- Staff only. A member never gets `package_detail` (D225), and the member's own screen shows no credit rows (as today).
- D133: a history read (`history: true`) carries no `package_detail`.
- RLS decides, with no SECURITY DEFINER shortcut and no new migration:
  - When the package row isn't readable, `package_detail` is left out. This covers a trainer reading a member they no longer train, and a receptionist reading a trainer package.
  - `free` is true only when the package's sale is readable and its `source` is `free_workout`.
- Credit states stay distinct (D128, D138, D142, D148): from the package (numbered), manager override (no session), returned, and package expired now. A returned or override credit has no `package_detail`.
- Copy follows `.claude/rules/strings.md`:
  - Hebrew keeps אימון and counselling keeps ייעוץ.
  - English says "session" (D520); `אימון מתנה` is "Free session".
  - Keys stay in parity, and no new title keys are added.
- Contact and Reminder stay WhatsApp green with the logo (D460). The duration pencil stays on the time row (D496). The action set still comes only from the server's `allowed_actions`.
- Warnings carry a leading icon plus text, never colour alone, and yellow is never text on white (D143). Load the `frontend-design` skill before any styling change (`.claude/rules/tools.md`).
- Never edit generated files. After a contract or strings change run `npx -y pnpm@12.4.1 openapi:generate`, `npx -y pnpm@12.4.1 openapi:kotlin` and `npx -y pnpm@12.4.1 strings:kotlin`.
- Keep line endings: CRLF working copies, LF index. Edit through the Edit tool or byte-preserving scripts, never `sed -i`.

## Review Focus

- A duration change, move or cancel answer still carries `package_detail`, so the phone line doesn't fall back to "מתוך חבילה" after the change. This is pinned in Task 1 Step 1 (duration and move answers).
- A receptionist opening a trainer session gets no `package_detail`, and both apps show "מתוך חבילה". This is pinned in Task 1 (RLS) and in Tasks 2 and 3 (fallback).
- A couples session shows one labelled package block per partner, while the member of the couple sees none. This is pinned in Tasks 1, 2 and 3.
- A session whose workout was returned renumbers the later ones down, and the returned one has no number. This is pinned in Task 1.
- An imported package (used 20 at import) numbers its first app-booked session 21. This is pinned in Task 1.

---

### Task 1: Contract, API and strings

**Files:**
- Modify: `packages/api-contract/src/appointments.ts:13-18` (the `Credit` object)
- Modify: `apps/api/src/booking/load.ts` (`appointmentSelect`: add `cons.id::text as credit_entry_id` and `pcons.id::text as credit_partner_entry_id`; the `AppointmentRow` type gains both as `string | null`)
- Create: `apps/api/src/booking/credit-package.ts`
- Modify: `apps/api/src/routes/booking-read.ts:622-632` (the single read) and `apps/api/src/routes/booking-write.ts` (the four `toAppointment(row, viewer, now)` answers: book 201, cancel, move, duration)
- Modify: `packages/strings/src/catalog.he.ts`, `packages/strings/src/catalog.en.ts`
- Regenerate: `openapi.json`, the Kotlin models, the Kotlin strings
- Test: a new `apps/api/test/booking-package-detail.test.ts` (follow the fixtures of the existing booking read and cancel tests)

**Interfaces:**
- Produces the contract: `Credit.package_detail?: { number: int, count: int, used: int, expires_on: string | null /* YYYY-MM-DD */, free: boolean }`, on `credit` and `partner_credit`. Report the generated Kotlin class name.
- Produces `export type PackageDetail = { number: number; count: number; used: number; expires_on: string | null; free: boolean }` and `export async function withPackageDetails(tx: Tx, row: AppointmentRow, viewer: Viewer, out: Record<string, unknown>): Promise<Record<string, unknown>>` in `credit-package.ts`.
  - The function returns `out` unchanged for a member viewer or `out.history === true`.
  - Otherwise, for each of `credit` / `partner_credit` whose `source` is `package` and `returned` is false and whose entry id (`row.credit_entry_id` / `row.credit_partner_entry_id`) is not null, it sets `package_detail` when the query returns a row.
- Produces the string keys (he / en):
  - `appointments.credit.packageNumber`: `אימון {n} מתוך {count} בחבילה` / `Session {n} of {count} in the package`
  - `appointments.credit.packageNumberCounselling`: `ייעוץ {n} מתוך {count} בחבילה` / `Counselling session {n} of {count} in the package`
  - `appointments.credit.single`: `אימון בודד` / `Single session`
  - `appointments.credit.singleCounselling`: `ייעוץ בודד` / `Single counselling session`
  - `appointments.credit.free`: `אימון מתנה` / `Free session`
  - The usage line reuses `packages.row` / `packages.rowNoExpiry`, and `appointments.credit.package` stays as the fallback.

The number for consume entry `c` of package `p`, all under the request's RLS:

```sql
coalesce((select -sum(l.delta) from app.credit_ledger l where l.package_id = p.id and l.entry_kind = 'import_used'), 0)
+ (select count(*) from app.credit_ledger l
    where l.package_id = p.id and l.entry_kind = 'consume'
      and not exists (select 1 from app.credit_ledger r where r.reverses_entry_id = l.id)
      and (l.created_at, l.id) <= (c.created_at, c.id))
```

`count` and `used` are `p.count` and `p.used`, `expires_on` is `p.expires_on::text`, and `free` is `coalesce((select s.source = 'free_workout' from app.package_sales s where s.id = p.sale_id), false)`. The row comes from `app.credit_ledger c join app.workout_packages p on p.id = c.package_id where c.id = $entryId`; no row means no `package_detail`.

- [ ] **Step 1: Write the failing API tests.** Each test names its case:
  - A manager reads a session booked from a 48-session package as the 3rd of 3 consumes: `credit.package_detail` equals `{ number: 3, count: 48, used: 3, expires_on: <the package's date>, free: false }`.
  - After the 2nd session is cancelled with its workout returned, the 3rd reads `number: 2`, and the returned one has no `package_detail` and `returned: true`.
  - A package imported with 20 used numbers its first booked session 21.
  - A free-session package reads `free: true, count: 1`.
  - A couples session: the manager gets `package_detail` on both `credit` and `partner_credit`, with each partner's own numbers; the member of the couple gets none.
  - A receptionist reading a trainer session gets `credit` without `package_detail`; a trainer reading a session of a member they no longer train (history) gets none.
  - The member reading their own session gets none.
  - The answers of a duration change and of a move carry the same `package_detail` as the single read.
  - A manager-override credit has none.
  - The calendar list read carries none.
- [ ] **Step 2: Run them and see them fail.** Run `npx -y pnpm@12.4.1 --dir apps/api exec vitest run test/booking-package-detail.test.ts`. They fail on the missing `package_detail`.
- [ ] **Step 3: Implement** the contract field, the two entry-id columns, `withPackageDetails` and its five call sites (`await withPackageDetails(tx, row, viewer, toAppointment(row, viewer, now))`), and the string keys. Then regenerate: `openapi:generate`, `openapi:kotlin`, `strings:kotlin`.
- [ ] **Step 4: Run** the new tests and `npx -y pnpm@12.4.1 test:api` (all passing), `npx -y pnpm@12.4.1 typecheck` and `npx -y pnpm@12.4.1 test` (strings parity).
- [ ] **Step 5: Don't commit.** Report the changed files, the generated Kotlin class name and the test counts.

### Task 2: Android detail screen

**Files:**
- Modify: `apps/android/app/src/main/kotlin/dev/omni/pilot/appointments/detail/AppointmentDetailScreen.kt` (`Body` :167-264, `ColourOpenRow` :146-163)
- Test: `apps/android/app/src/test/kotlin/dev/omni/pilot/appointments/detail/AppointmentDetailScreenTest.kt` (and the fixtures it uses)

**Interfaces:**
- Consumes Task 1: the generated `package_detail` on the credit model, and `K.APPOINTMENTS_CREDIT_PACKAGE_NUMBER`, `…_PACKAGE_NUMBER_COUNSELLING`, `…_SINGLE`, `…_SINGLE_COUNSELLING`, `…_FREE`, `K.PACKAGES_ROW`, `K.PACKAGES_ROW_NO_EXPIRY`.
- Keeps these test tags: `appt-title`, `appt-range`, `duration-open`, `colour-open`, `appt-cancelled`, `appt-member-link`, `appt-partner-link`, `appt-credit`, `appt-credit-expired`, `appt-outside-hours`, `appt-cancel-reason`, `appt-provider-off`, `contact-open`, `reminder-open`, `cancel-open` and the move/hand-off tags.
- Adds these tags: `appt-credit-usage`, `appt-partner-credit`, `appt-partner-credit-usage`, `appt-partner-credit-expired`, `appt-credit-name`, `appt-partner-credit-name`.

The sections, top to bottom, each group separated by the app's existing divider:
1. **Headline** (every viewer):
   - The colour bar beside a column: the type title (`weight(1f)`) with the colour dot button at its end.
   - The dot button replaces `ColourOpenRow`. It is 48 dp, contains `ColourDot`, has `contentDescription` `"${str(K.COLOUR_ROW)}: $name"` and tag `colour-open`, and is hidden once cancelled.
   - Then the date, and the time row with the duration pencil.
   - Then the cancelled text and the history tag, when they apply, as muted lines inside the headline.
2. **People:**
   - Staff get the member `NameLink` with a trailing chevron that mirrors in RTL. Use the app's existing chevron icon.
   - A couples session puts the partner's link on a second row instead of "+".
   - Every viewer gets the provider line `K.APPOINTMENTS_WITH`, unchanged.
3. **Package** (staff, when `credit` is present):
   - One block per side. For a couples session each block starts with the member's name (muted): `appt-credit-name` / `appt-partner-credit-name`.
   - The primary line, by case:
     - returned: the returned keys;
     - override: the override keys;
     - no `package_detail`: `APPOINTMENTS_CREDIT_PACKAGE`;
     - `free`: `APPOINTMENTS_CREDIT_FREE`;
     - `count == 1`: single (counselling);
     - otherwise: `PACKAGE_NUMBER` (counselling) with `n` and `count`.
   - With `package_detail`, a muted usage line `PACKAGES_ROW` (`used`, `count`, the date as the member page formats a package's expiry), or `PACKAGES_ROW_NO_EXPIRY`.
   - Then the expired warning for that side.
4. **Warnings and notes** (staff), each warning a row with a leading warning icon:
   - Provider access off, moved here from the top.
   - Outside hours.
   - Then the cancel reason as a plain line.
5. **Errors, then actions:** Contact, Reminder, Move and Hand off as today, then Cancel with 16 dp of extra space above it.

- [ ] **Step 1: Write the failing screen tests:**
  - A manager sees `appt-credit` read `"אימון 7 מתוך 48 בחבילה"` and `appt-credit-usage` read the `packages.row` text with 20, 48 and the date.
  - Counselling reads `"ייעוץ 3 מתוך 6 בחבילה"`.
  - `free` reads `"אימון מתנה"`; a 1-session package reads `"אימון בודד"`.
  - No `package_detail` reads `"מתוך חבילה"` with no usage line.
  - Returned and override keep their texts with no usage line.
  - A couples session shows both blocks with the names.
  - A member sees no `appt-credit`.
  - `colour-open` sits on the title row: same top as `appt-title`, smaller than 64 dp tall, at least 48 dp wide. Its content description is `"צבע: <name>"`, a tap opens the colour window, and it is absent once cancelled.
  - The warning rows show their icon.
  - `cancel-open` is below `handoff-open` with at least 16 dp between them.
- [ ] **Step 2: Run them and see them fail.** Run `cd apps/android && ./gradlew -q :app:testDebugUnitTest --tests "dev.omni.pilot.appointments.detail.AppointmentDetailScreenTest"`.
- [ ] **Step 3: Implement the sections above.** Load `frontend-design` first.
- [ ] **Step 4: Run the class, then `bash scripts/android-gate.sh`** (all ok).
- [ ] **Step 5: Don't commit.** Report the changed files and the counts.

### Task 3: Windows detail pane

**Files:**
- Modify: `apps/desktop/src/renderer/calendar/DetailPane.tsx` (:152-245) and `apps/desktop/src/renderer/calendar/calendar.css` (the `.detail-colour*` and `.detail-note-warn` rules)
- Test: the Windows detail tests that use `detail-credit` and `colour-open` (`apps/desktop/test/renderer/appointments/actions.test.tsx`, `feedback.test.tsx`, `finalFixes.test.tsx`), plus new cases in the detail pane's own test file

**Interfaces:**
- Consumes Task 1: the contract's `package_detail` on `fresh.credit` / `fresh.partner_credit`, and the same keys through `t(...)`.
- Keeps these test ids: `detail-pane`, `duration-open`, `colour-open`, `detail-credit`, `detail-provider-off`, `detail-actions`.
- Adds these test ids: `detail-credit-usage`, `detail-partner-credit`, `detail-partner-credit-usage`.

The pane keeps its heading, its `dl` rows and its Status row, with these changes:
- **Colour:** the Type row's `dd` ends with the round colour dot button. It is at least 32 px, has `aria-label` `` `${t('colour.row')}: ${t(`colour.name.${key}`)}` `` and testid `colour-open`, and shows only with `fresh` and not cancelled. The full-width `.detail-colour` button goes.
- **Package:** under the `dl` comes one block per side, built from `fresh`, with the same text choice as Task 2. The partner's block and the name labels are for couples. Each block has a muted usage line and the expired warning.
- **Warnings:** the `detail-note-warn` lines (provider access off, moved from the top, and outside hours) each gain a leading warning icon (`aria-hidden`). The cancel reason and the history tag stay plain lines.
- **Actions:** the order is unchanged, and Cancel gets extra space above it.

- [ ] **Step 1: Write the failing tests.** They are the same cases as Task 2 Step 1, by test id:
  - the number line and the usage line;
  - counselling, free, single and fallback;
  - returned and override;
  - couples, both blocks with names;
  - the colour dot inside the Type row with its label, opening the colour dialog;
  - the warning icons.
- [ ] **Step 2: Run them and see them fail.** Run `npx -y pnpm@12.4.1 --dir apps/desktop exec vitest run <files>`.
- [ ] **Step 3: Implement.** Load `frontend-design` first.
- [ ] **Step 4: Run `npx -y pnpm@12.4.1 test:desktop` and `npx -y pnpm@12.4.1 typecheck`** (all passing).
- [ ] **Step 5: Don't commit.** Report the changed files and the counts.

### Task 4: Docs, gate, PR

**Files:**
- `docs/DECISIONS.md`: row D532 after D531, and the note "Appointment detail (S19; D532)" with the rulings in this plan.
- `docs/FRONTEND_PLAN.md`: the appointment detail section.
- `docs/pilot/DATA_MODEL_AND_API.md`: the single-appointment read and the four write answers carry `package_detail`.
- `docs/superpowers/plans/2026-11-22-changes-slice-2.md`: row S19 becomes built (D532).
- `docs/STATUS.md` and `docs/WORKLOG.md`.

- [ ] **Step 1: Write the docs** with a byte-preserving script.
- [ ] **Step 2: Run the full local gate:**
  - `typecheck`, `test:hooks`, `test`, `test:desktop` and `test:api`;
  - `test:db`, if any SQL under `supabase/` changed (none is planned);
  - `scripts/android-gate.sh`.
- [ ] **Step 3: Commit, update the manifest, push, open the PR,** then run the `pre-merge-review` skill.
