# Counselling packages, assigned consultant and couples link confirmation — Implementation Plan (plan 21)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Members have three countable kinds (personal workouts, couples workouts, fitness counselling).
- Staff add packages of every kind from the phone.
- Counselling (the consultant meeting) uses one session per booking, and each member has an assigned consultant.
- A couples link takes effect only after both members confirm it.

**Architecture:**
- **Database:** three new migrations.
  - Counselling packages reuse `app.workout_packages` with kind `counselling`.
  - `app.consultant_assignments` mirrors `app.trainer_assignments`.
  - `app.couple_link_requests` holds the request. One `SECURITY DEFINER` function records an answer and performs the link when the second confirmation arrives.
- **API:** booking, cancel, packages, the member projection and the worker learn the third kind. New consultant-assignment and couple-request routes. `POST /couples` is replaced by `POST /couple-requests`.
- **Clients:** `packages/api-contract` and `packages/api-client` get the new shapes. The phone gets a packages section, an assigned-consultant row, counselling in booking and cancelling, the staff request flow and the member Home card.

**Tech Stack:** as plans 14–20 (Hono API, Drizzle `sql`, Supabase Postgres, Zod contracts, Expo/React Native, Jest, Vitest). No new dependency.

**Spec:**
- D240 (counselling packages), D241 (couples link confirmation), and the user answers of 2026-10-27 recorded as D242–D245 in `docs/DECISIONS.md` (committed with this plan).
- Still in force: D101/D115/D128/D135/D138/D142/D148 (credits), D122 (who moves and cancels consultant meetings), D124 (reassignment notices), D161 (default expiry), D201 (desk approvals), D205/D224–D227 (couples), D217/D222 (package price and expiry), D236/D237 (centred windows, technophobic UX), D238 (feedback window).
- Code as built: survey in this plan's Task list. Key places:
  - kinds: `packages/booking-domain/src/kinds.ts`;
  - funding: `packages/booking-domain/src/funding.ts`;
  - booking: `apps/api/src/booking/book.ts:58-63, 271-357`;
  - cancel: `apps/api/src/booking/cancel.ts:146-165`;
  - couples linking: `apps/api/src/couples/link.ts`, `apps/api/src/routes/couples.ts`;
  - packages: `apps/api/src/members/packages.ts`, `apps/api/src/routes/members.ts`;
  - trainer reassignment: `apps/api/src/members/assignments.ts`;
  - worker: `apps/api/src/worker/handlers.ts`;
  - funding guard: `supabase/migrations/20261025000100_couples.sql:397-430`;
  - desk requests: `supabase/migrations/20261023000600_desk_verification.sql`.

## Global Constraints

- **Worktree and branch:**
  - Worktree `C:\dev\omni-wt-pkg`, branch `feat/packages-links`, stacked on `feat/ux-pass` (PR #33, on #32 … #29).
  - GitHub Actions minutes are used up until 2026-11-01. Open the PR with base `feat/ux-pass` and let it wait.
- **Commands:**
  - pnpm = `npx -y pnpm@12.4.1`.
  - Filters: `@omni/booking-domain`, `@omni/api`, `@omni/api-contract`, `@omni/api-client`, `@omni/strings`, `@omni/mobile`. DB tests run with the gate (see `scripts/gate.sh` for the single-file command).
  - Full gate at the end of each task: `npx supabase db reset >/dev/null 2>&1 && bash scripts/gate.sh`, exit 0; use `set -o pipefail` when piping. Run it with Metro, the API and the emulator stopped.
  - `FILE_MANIFEST.json`: stage the files, run `node scripts/update-manifest.mjs`, `git add FILE_MANIFEST.json`, then commit.
- **Migrations:** follow `.claude/rules/migrations.md`.
  - New files `20261027000100_counselling.sql`, `20261027000200_consultant_assignments.sql`, `20261027000300_couple_requests.sql`.
  - Tests first.
  - Every new error code goes into `packages/booking-domain/src/errors.ts` and both halves of `packages/strings/src/errors.ts`.
- **Line endings and formatting:**
  - Mobile `src`/`test` files are CRLF. String catalogs, docs and SQL keep their current endings.
  - Never run prettier.
- **Data:** synthetic only. Send no live message. Never read `.env` files.
- **Copy:**
  - Every new string has a key in `packages/strings/src/catalog.he.ts` and `catalog.en.ts`.
  - Hebrew follows D204: `g(m, f, slash)` or `tAbout(member.form_of_address, …)`; impersonal "אפשר/צריך + infinitive"; gerund buttons.
  - The values fixed below are used verbatim.
- **D237 on every touched screen:**
  - words with icons;
  - tap targets ≥ 44×44 (buttons 48 high);
  - no button greyed for a missing input;
  - the D238 feedback window after every completed write;
  - dates as words.
- **iOS testing waits for a Mac.**

## Fixed values

| What | Value |
| --- | --- |
| Package kinds (wire) | `personal`, `couples`, `counselling` |
| Kind names (he / en) | אימונים אישיים / Personal workouts · אימוני זוגות / Couples workouts · ייעוץ כושר / Fitness counselling |
| Request lifetime | 7 days from `requested_at` (`expires_at = requested_at + interval '7 days'`) |
| Home card title | בקשת קישור לאימוני זוגות |
| Home card body | הצוות ביקש לקשר אותך עם {name} לאימוני זוגות. |
| Home card buttons | אישור · דחייה |
| Other-consultant warning | היועץ הקבוע של {member}: {assigned}. לקבוע עם {chosen} בכל זאת? — buttons: קביעה בכל זאת · חזרה |
| New error codes | `CONSULTANT_REQUIRED` 409, `CONSULTANT_CONFIRMATION_REQUIRED` 409, `COUPLE_REQUEST_OPEN` 409, `COUPLE_REQUEST_CLOSED` 409, `COUPLE_REQUEST_ANSWERED` 409 |
| New notice keys | `counselling_low` {usable}, `counselling_member_assigned_to_you` {member_name}, `counselling_member_reassigned_from_you` {member_name}, `couple_link_request` {partner_name}, `couple_link_declined` {member_name}, `couple_linked` {partner_name}, `couple_link_done` {member_a_name, member_b_name} |
| New event kinds | `member.consultant_reassigned`, `couple_request.created`, `couple_request.declined` (and the existing `couple.linked`, now sent) |

## Rulings in this plan (Claude, not user-confirmed; listed in the PR)

1. **No kind rename.**
   - The appointment kind stays `consultant_meeting` in the database, API and code. "Fitness counselling" is copy only.
   - The appointment type's own name is branch data. Seed scripts rename it to ייעוץ כושר; staging and production need a manual rename (listed in the WORKLOG).
2. **Legacy meetings:** a new column `appointments.unfunded_legacy boolean NOT NULL DEFAULT false` is set to true for every existing `consultant_meeting` row by the migration.
   - The funding guard requires no debit for those rows and exactly one counselling debit (or override) for every other consultant meeting.
   - Cancelling a legacy row has no return choice (`cancel_return_credit` stays null).
3. **Who books counselling:**
   - Receptionists, consultants and managers (D240), with any consultant of the branch as the provider.
   - The existing move/cancel rules of D122 are unchanged. Members still cannot book it.
4. **Credit visibility:**
   - `counselling_credit` on the member projection is shown to receptionists, consultants, managers and the member themself, and is null for trainers.
   - Receptionists still get `credit`/`couples_credit` as null.
5. **Package roles:**
   - `POST .../packages` with kind `counselling`: receptionist, consultant, manager.
   - Personal/couples: consultant, manager, as now.
   - `extend-expiry`: manager, any kind. The default expiry (D161) applies to counselling too.
6. **Assigned consultant:**
   - The booking API refuses a counselling booking for a member without a current assignment with `CONSULTANT_REQUIRED`.
   - When the chosen provider is not the assigned consultant, the API answers `CONSULTANT_CONFIRMATION_REQUIRED` with `assigned_consultant: {staff_id, display_name}` in the error details. It books when the body carries `other_consultant_confirmed: true`.
7. **Couple requests:**
   - `POST /branches/:b/couple-requests` (consultant, manager) replaces `POST /branches/:b/couples`, which is removed with its client method. Unlink stays as it is.
   - Request time checks: the D224 same-trainer rule, no live couple for either member, and no open request for either member.
   - The same checks run again when the second confirmation arrives. A failure there refuses that confirmation with the existing code (`COUPLE_TRAINER_MISMATCH` / `MEMBER_ALREADY_LINKED`) and writes nothing, so staff fix it and the member confirms again.
8. **Expiry is read lazily:**
   - An `open` row whose `expires_at <= now()` counts as expired everywhere. No scheduled job runs.
   - Creating a request for a member first sets their past-due open rows to `expired`.
9. **Answers:**
   - A member answers their own request in the app.
   - A receptionist or manager records a member's answer at the desk (`via = 'desk'`, D201).
   - Consultants and managers withdraw a request.
   - One decline closes the request.
10. **Notices:**
    - A new request → both members (`couple_link_request`).
    - A decline → the other member and the requesting staff member (`couple_link_declined`).
    - The link → both members (`couple_linked`) and the requesting staff member (`couple_link_done`).
    - Withdrawal and expiry send nothing; the Home card disappears.
11. **Import:** counselling counts and the assigned consultant join the D227 list of columns for the one later importer update.

## Review Focus

1. **A consultant meeting booked before the migration is moved or cancelled after it** → it keeps working, uses no session and offers no return choice. Test in Task 2 (`legacy meeting moves and cancels without funding`).
2. **A member answers a request after it expired, after a decline, or after a withdrawal** → `COUPLE_REQUEST_CLOSED`, nothing written, and the Home card goes away on refresh. Tests in Tasks 4 and 7.
3. **Both members confirm at the same moment** → exactly one couple row is created and both `couple_id`s point at it. The second transaction waits on the member locks and sees the first. Concurrency test in Task 4.
4. **A receptionist books counselling with zero sessions left** → refused with `NO_CREDIT`. Only a manager with a reason books, as an override, and cancelling it returns nothing. Test in Task 5.
5. **The trainer of one member changes while a request is open** → the final confirmation is refused with `COUPLE_TRAINER_MISMATCH`, the request stays open, and the Home card shows the error text. Test in Task 7.

---

### Task 1: Domain and strings for the third kind

**Files:**
- Modify: `packages/booking-domain/src/kinds.ts`, `packages/booking-domain/src/permissions.ts`, `packages/booking-domain/src/errors.ts`, `packages/booking-domain/src/messages.ts`
- Modify: `packages/strings/src/catalog.he.ts`, `packages/strings/src/catalog.en.ts`, `packages/strings/src/errors.ts`
- Test: `packages/booking-domain/test/kinds.test.ts` (create if absent), `packages/booking-domain/test/messages.test.ts`, `packages/booking-domain/test/permissions.test.ts`

**Interfaces:**
- Produces:
  - `PackageKind = 'personal' | 'couples' | 'counselling'`;
  - `packageKindFor('consultant_meeting') === 'counselling'`;
  - `isFundedKind(kind: AppointmentKind): boolean` (true for all three);
  - `isWorkoutKind` is unchanged (still false for consultant meetings);
  - the five error codes, the seven notice keys and their params (Fixed values).

- [x] **Step 1: Write the failing tests**
  - `kinds.test.ts`:
    - `packageKindFor('consultant_meeting')` is `'counselling'`;
    - `isFundedKind` is true for all three kinds;
    - `isWorkoutKind('consultant_meeting')` is false.
  - `messages.test.ts`: each new key renders he/en with its params, with no `{` left. `counselling_low` gives different text for usable 1 and 0.
  - `funding.test.ts`: `selectFundingPackage(pkgs, date, 'counselling')` ignores personal packages.
- [x] **Step 2: Run** `npx -y pnpm@12.4.1 --filter @omni/booking-domain test`. Expected: the new cases FAIL.
- [x] **Step 3: Implement the domain and strings changes.**
  - Add the domain types, functions, codes and messages listed above.
  - Copy for the error codes:
    - `CONSULTANT_REQUIRED`: "צריך לבחור יועץ קבוע לפני קביעת ייעוץ כושר."
    - `CONSULTANT_CONFIRMATION_REQUIRED`: "זה לא היועץ הקבוע. צריך לאשר את הבחירה."
    - `COUPLE_REQUEST_OPEN`: "כבר יש בקשת קישור פתוחה."
    - `COUPLE_REQUEST_CLOSED`: "הבקשה כבר לא פתוחה."
    - `COUPLE_REQUEST_ANSWERED`: "כבר נשלחה תשובה לבקשה הזו."
  - English: plain equivalents.
- [x] **Step 4: Run** the domain tests and `--filter @omni/strings test`. Expected: PASS.
- [x] **Step 5: Run the full gate and commit** `feat(domain): counselling package kind, couple-request and consultant codes and notices`.

### Task 2: Counselling funding in the database

**Files:**
- Create: `supabase/migrations/20261027000100_counselling.sql`
- Test: `tests/integration/db/counselling.test.ts`

**Interfaces:**
- Produces:
  - `workout_packages.kind` accepts `counselling` (no `couple_purchase_id`);
  - `appointments.unfunded_legacy`;
  - the funding guard as in ruling 2;
  - the cancel field check;
  - insert policies letting a consultant insert `consultant_meeting` rows;
  - package insert and ledger read policies letting a receptionist insert/read `counselling` packages and their ledger rows only.

- [x] **Step 1: Write the failing DB tests:**
  - `consultant meeting needs one counselling debit` (zero debits → `FUNDING_MISMATCH`; a personal-package debit → `FUNDING_MISMATCH`; one counselling debit → ok; one override → ok);
  - `legacy meeting moves and cancels without funding` (a row inserted with `unfunded_legacy = true` and no debit moves, then cancels with `cancel_return_credit` null; a non-legacy cancel without a return value fails the check);
  - `receptionist inserts counselling package, not personal`;
  - `receptionist reads counselling ledger only`;
  - `consultant may insert a consultant meeting`.
- [x] **Step 2: Run** them. Expected: FAIL.
- [x] **Step 3: Write the migration.**
  - Drop and re-add the kind check and the `couple_purchase_check` (`(kind = 'couples') = (couple_purchase_id IS NOT NULL)` still holds).
  - Add the column. Backfill `UPDATE app.appointments SET unfunded_legacy = true WHERE kind = 'consultant_meeting'`.
  - Then `CREATE OR REPLACE app.check_appointment_funding()`:
    - a consultant meeting needs `v_total = 0` when `unfunded_legacy`, else `v_total = 1 AND v_member = 1`;
    - the kind of every consume entry must match `CASE kind WHEN 'couples_session' THEN 'couples' WHEN 'consultant_meeting' THEN 'counselling' ELSE 'personal' END`.
  - Re-add `appointments_cancel_fields_check` so that a return value is required for every funded kind except legacy rows.
  - A trigger keeps `unfunded_legacy` immutable after insert, and only `false` can be inserted.
  - Extend the RLS policies named above. Copy each existing policy's shape and change only the role/kind predicate.
- [x] **Step 4: Run** the DB tests. Expected: PASS.
- [x] **Step 5: Run the full gate and commit** `feat(db): counselling packages fund consultant meetings`.

### Task 3: Consultant assignments in the database

**Files:**
- Create: `supabase/migrations/20261027000200_consultant_assignments.sql`
- Test: `tests/integration/db/consultant-assignments.test.ts`

**Interfaces:**
- Produces: `app.consultant_assignments`, identical in columns, constraints, indexes, immutability trigger and RLS shape to `app.trainer_assignments` (`20261019000500_appointments_credits.sql:18-60` plus its policies). The differences:
  - `consultant_staff_id` replaces `trainer_staff_id`;
  - a trigger checks that the staff member holds a live consultant grant in the branch;
  - insert is allowed to receptionist, consultant and manager;
  - select is allowed to the same roles, to the consultant named, and to the member for their own rows.

- [x] **Step 1: Write the failing DB tests:**
  - `one open assignment per member`;
  - `closed rows immutable`;
  - `trainer cannot insert`;
  - `receptionist inserts`;
  - `non-consultant staff refused` (a trainer's staff id as consultant → error).
- [x] **Step 2: Run** them. Expected: FAIL.
- [x] **Step 3: Write the migration.**
- [x] **Step 4: Run** them. Expected: PASS.
- [x] **Step 5: Run the full gate and commit** `feat(db): consultant assignments`.

### Task 4: Couple link requests in the database

**Files:**
- Create: `supabase/migrations/20261027000300_couple_requests.sql`
- Test: `tests/integration/db/couple-requests.test.ts`

**Interfaces:**
- Produces:
  - Table `app.couple_link_requests`:
    - `id uuid PK`, `organization_id`, `branch_id`, `member_a`, `member_b` (`member_a < member_b`, both FK to `member_records` in the branch);
    - `requested_by_staff_id`, `requested_at timestamptz DEFAULT now()`, `expires_at` (check `= requested_at + interval '7 days'`);
    - `a_answer`, `b_answer` (`confirmed` | `declined` | null), `a_answered_at`, `b_answered_at`, `a_via`, `b_via` (`app` | `desk`), `a_desk_staff_id`, `b_desk_staff_id`;
    - `state` (`open` | `linked` | `declined` | `withdrawn` | `expired`), `closed_at`, `withdrawn_by_staff_id`, `couple_id` (set when `linked`), `version int`.
    - A row that is not `open` is immutable.
    - A deferred constraint trigger rejects a second `open` row naming either member.
  - Function `app.couple_request_answer(p_request uuid, p_member uuid, p_answer text, p_via text, p_operation uuid) RETURNS TABLE (state text, couple_id uuid)`:
    - `SECURITY DEFINER`, `search_path = ''`.
    - Caller rules:
      - `app.ctx_role() = 'member'` requires `p_member` = the caller's member id in that branch and `p_via = 'app'`;
      - `receptionist`/`manager` require `p_via = 'desk'`;
      - anyone else gets `FORBIDDEN`.
    - Lock order: both member rows ascending (as `lockMemberPair`), then the request row.
    - Answer checks: an open, unexpired request, else `COUPLE_REQUEST_CLOSED`; an unanswered side, else `COUPLE_REQUEST_ANSWERED`.
    - Outcomes:
      - A decline closes the request and writes outbox `couple_request.declined`.
      - The second confirmation re-checks ruling 7. It then performs the link exactly as `linkCouple` does (`apps/api/src/couples/link.ts:100-145`): the couples row with `linked_by_staff_id` = the requester, both `member_records.couple_id`, the audit row and outbox `couple.linked`. Finally it sets `state = 'linked'`, `couple_id`.
  - REVOKE from PUBLIC; GRANT EXECUTE to the API role used by `withActor` (copy from `20261025000150_couples_member_booking.sql`).

- [x] **Step 1: Write the failing DB tests:**
  - `member confirms own side only`;
  - `second confirmation links`;
  - `decline closes`;
  - `expired request refuses answers`;
  - `withdrawn request refuses answers`;
  - `desk answer by receptionist`;
  - `trainer cannot answer`;
  - `trainer mismatch at completion writes nothing`;
  - `second open request for a member refused`;
  - `simultaneous confirmations link once`: park the first confirmation's transaction on the member lock with the existing helpers, run the second, then release. Assert one `app.couples` row and `state = 'linked'`.
- [x] **Step 2: Run** them. Expected: FAIL.
- [x] **Step 3: Write the migration.**
- [x] **Step 4: Run** them. Expected: PASS.
- [x] **Step 5: Run the full gate and commit** `feat(db): couple link requests confirmed by both members`.

### Task 5: Counselling in booking, cancelling, packages and notices (API)

**Files:**
- Create: `apps/api/src/members/consultants.ts`
- Modify: `apps/api/src/booking/book.ts`, `apps/api/src/booking/cancel.ts`, `apps/api/src/booking/load.ts`, `apps/api/src/members/packages.ts`, `apps/api/src/members/project.ts`, `apps/api/src/routes/members.ts`, `apps/api/src/routes/booking-write.ts`, `apps/api/src/worker/handlers.ts`
- Modify: `packages/api-contract/src/members.ts`, `packages/api-contract/src/appointments.ts`, `packages/api-client/src/client.ts`
- Test: `apps/api/test/counselling.test.ts`; extend `packages/api-client/test/*` for the new methods

**Interfaces:**
- Consumes: Task 1 domain, Task 2 schema, Task 3 table.
- Creates `apps/api/src/members/consultants.ts` with `currentConsultant(tx, memberId): Promise<string | null>` (Task 6 adds the rest of that file).
- Produces:
  - `MAY_BOOK.consultant_meeting = ['receptionist', 'consultant', 'manager']`.
  - `CreateAppointmentBody.other_consultant_confirmed?: true`.
  - `Appointment.unfunded_legacy: boolean` on the appointment contract.
  - `Member.counselling_credit: MemberCredit | null` and `Member.assigned_consultant: {staff_id, display_name} | null` (ruling 4 visibility).
  - `PACKAGE_KINDS` gains `counselling`.
  - Client methods:
    - `listPackages(branchId, memberId)`;
    - `createPackage(branchId, memberId, body)`;
    - `extendPackageExpiry(branchId, memberId, packageId, body)`.

- [x] **Step 1: Write the failing API tests** (`counselling.test.ts`):
  - `receptionist books counselling and one session is used`;
  - `consultant books counselling for another consultant`;
  - `member cannot book counselling`;
  - `zero sessions: receptionist gets NO_CREDIT, manager override with reason books`;
  - `expired counselling package gives PACKAGE_EXPIRED`;
  - `no assigned consultant gives CONSULTANT_REQUIRED`;
  - `other consultant needs other_consultant_confirmed` (first call 409 with `assigned_consultant` in details, second call 201);
  - `cancel with return gives the session back to its package`;
  - `cancel without return keeps it used`;
  - `cancelling an override returns nothing`;
  - `legacy meeting cancels without a return choice`;
  - `counselling_low at 1 and 0` (worker run as in `couples-notices.test.ts`);
  - `receptionist creates counselling package, gets FORBIDDEN for personal`;
  - `member projection shows counselling_credit to receptionist and null to trainer`.
- [x] **Step 2: Run** `--filter @omni/api test -- counselling`. Expected: FAIL.
- [x] **Step 3: Implement the API changes.**
  - In `book.ts`, the single-member funding branch uses `packageKindFor(type.kind)` and runs for every `isFundedKind` kind except couples. It passes the kind to `memberPackages` and `selectFundingPackage`.
  - The consultant checks (ruling 6) run under the member lock, before funding.
  - `cancel.ts` treats a non-legacy consultant meeting like a trainer session for `return_credit`.
  - The worker's threshold path sends `counselling_low` for a counselling package.
- [x] **Step 4: Run** the API tests. Expected: PASS. Then run the api-client tests.
- [x] **Step 5: Run the full gate and commit** `feat(api): counselling sessions funded by packages`.

### Task 6: Consultant assignment API

**Files:**
- Modify: `apps/api/src/members/consultants.ts`, `apps/api/src/routes/members.ts`, `apps/api/src/worker/handlers.ts`, `packages/api-contract/src/members.ts`, `packages/api-client/src/client.ts`
- Test: `apps/api/test/consultant-assignment.test.ts`

**Interfaces:**
- Produces:
  - `reassignConsultant(tx, actor, memberId, body: { consultant_staff_id: string; reason: string; expected_member_version: number }, operationId): Promise<Member>` and `currentConsultant(tx, memberId): Promise<string | null>`. Mirror `reassignTrainer` (`assignments.ts:118`) minus the couple fan-out.
  - Routes `GET` and `POST /branches/:branch_id/members/:id/consultant-assignments` (receptionist, consultant, manager).
  - Event `member.consultant_reassigned` {member_id, from_staff_id, to_staff_id}, handled like `trainerReassigned` with the two `counselling_member_*` keys.
  - Client methods `consultantAssignments(branchId, memberId)` and `reassignConsultant(branchId, memberId, body)`.
- [x] **Step 1: Write the failing tests:**
  - `receptionist assigns the first consultant`;
  - `reassign notifies old and new consultant`;
  - `trainer gets FORBIDDEN`;
  - `non-consultant staff id gets INVALID_REQUEST`;
  - `booked sessions stay with the old consultant`;
  - `version conflict`.
- [x] **Step 2: Run** them. Expected: FAIL.
- [x] **Step 3: Implement the routes, handler, contract and client.**
- [x] **Step 4: Run** them. Expected: PASS.
- [x] **Step 5: Run the full gate and commit** `feat(api): assigned consultant`.

### Task 7: Couple request API

**Files:**
- Create: `apps/api/src/couples/requests.ts`, `apps/api/src/routes/couple-requests.ts`
- Modify: `apps/api/src/routes/couples.ts` (remove `POST /couples`), `apps/api/src/couples/link.ts` (drop `linkCouple` and its body type; keep unlink and load), `apps/api/src/members/project.ts`, `apps/api/src/worker/handlers.ts`, the route index that mounts routes, `packages/api-contract/src/couples.ts`, `packages/api-client/src/client.ts`
- Modify tests that called `POST /couples` to create a couple through the request flow, using a shared test helper `linkViaRequest(...)` in the API test helpers
- Test: `apps/api/test/couple-requests.test.ts`

**Interfaces:**
- Consumes: Task 4 table and function.
- Produces routes:
  - `POST /branches/:b/couple-requests` {member_ids: [string, string]} → 201 `CoupleRequest` (consultant, manager; ruling 7 checks; writes outbox `couple_request.created`).
  - `POST /branches/:b/couple-requests/:id/withdraw` {expected_version} → 200 (consultant, manager).
  - `POST /branches/:b/couple-requests/:id/desk-answer` {member_id, answer: 'confirm' | 'decline'} → 200 (receptionist, manager).
  - `GET /branches/:b/me/couple-requests` → the member's open, unexpired, unanswered requests `[{id, partner_name, expires_at}]`.
  - `POST /branches/:b/me/couple-requests/:id/confirm` and `/decline` → 200.
- `Member.open_couple_request: { id, other_member_id, other_display_name, this_answer, other_answer, expires_at, version } | null` (staff projection only).
- Worker:
  - `couple_request.created` sends `couple_link_request` to both members.
  - `couple_request.declined` sends `couple_link_declined` to the other member and the requester.
  - `couple.linked` now sends `couple_linked` to both members and `couple_link_done` to the requester. Events from before this plan carry no `request_id` and still send nothing.
- Client methods:
  - `createCoupleRequest`, `withdrawCoupleRequest`, `deskAnswerCoupleRequest`;
  - `myCoupleRequests`, `confirmCoupleRequest`, `declineCoupleRequest`;
  - `linkCouple` is removed.
- All writes go through `runIdempotent`.
- [x] **Step 1: Write the failing tests:**
  - `consultant creates request, both members notified`;
  - `second open request refused`;
  - `trainer mismatch at request time`;
  - `both confirm links and books couples` (a couples booking succeeds after);
  - `decline notifies the other member and requester`;
  - `expired request: confirm gives COUPLE_REQUEST_CLOSED and a new request is allowed`;
  - `withdraw then confirm gives COUPLE_REQUEST_CLOSED`;
  - `desk answer by receptionist`;
  - `trainer reassigned while open: final confirm COUPLE_TRAINER_MISMATCH, request still open`;
  - `member sees only own requests`;
  - `POST /couples is gone (404)`.
- [x] **Step 2: Run** them. Expected: FAIL.
- [x] **Step 3: Implement the routes, worker handlers, contract, client and test helper.** Then update the existing couples tests to use `linkViaRequest`.
- [x] **Step 4: Run** the whole API suite. Expected: PASS.
- [x] **Step 5: Run the full gate and commit** `feat(api): couples link requests confirmed by both members`.

### Task 8: Phone — packages section and assigned consultant on the member page

**Files:**
- Create: `apps/mobile/src/members/PackagesSection.tsx`, `apps/mobile/src/members/AddPackageSheet.tsx`, `apps/mobile/src/members/ExtendExpirySheet.tsx`, `apps/mobile/src/members/ConsultantSheet.tsx`
- Modify: `apps/mobile/src/members/MemberPage.tsx`, `apps/mobile/src/members/queries.ts`, catalogs
- Test: `apps/mobile/test/members/packages-section.test.tsx`, `apps/mobile/test/members/consultant-sheet.test.tsx`

**Interfaces:**
- Consumes: Task 5 and 6 client methods and `Member` fields.

**UI:**
- **Packages section:** replaces the member page's credit lines. It has one block per kind the viewer may see (ruling 4).
- **Each block:**
  - the kind name and "נשארו X";
  - expired-but-unused, when > 0;
  - a list of packages with count/used/expiry date in words;
  - a "הוספת חבילה" button for roles allowed by ruling 5;
  - for managers, "הארכת תוקף" on each package.
- **AddPackageSheet:**
  - number of sessions (required, 1–200);
  - expiry date (default from D161, a "ללא תוקף" switch);
  - price per session in ₪ (optional; sent as agorot).
  - Couples are offered only when the member has a live partner, and the sheet says both partners get the package.
- **ConsultantSheet:** opened from a "יועץ קבוע" row under the trainer row. A consultant picker and a required reason, using the ReassignSheet pattern and D238 rule 3.
- [x] **Step 1: Write the failing tests:**
  - `receptionist sees counselling block only, with add button`;
  - `trainer sees no counselling block`;
  - `add package sends agorot and default expiry`;
  - `missing count shows red line, no request`;
  - `manager sees extend expiry`;
  - `consultant sheet requires a reason and sends reassign`.
- [x] **Step 2: Run** `npx jest test/members` from `apps/mobile`. Expected: FAIL.
- [x] **Step 3: Implement the four components and the member page changes.**
- [x] **Step 4: Run** the mobile suite. Expected: PASS.
- [x] **Step 5: Run the full gate and commit** `feat(mobile): packages section and assigned consultant`.

### Task 9: Phone — counselling booking and cancelling, and member counts

**Files:**
- Modify: `apps/mobile/src/appointments/BookingForm.tsx`, `apps/mobile/src/appointments/ProviderPicker.tsx`, `apps/mobile/src/appointments/CancelSheet.tsx`, the member Home in `apps/mobile/src/app/(tabs)/home.tsx` (or the component it renders), catalogs
- Test: extend `apps/mobile/test/appointments/booking-form.test.tsx` and `cancel-sheet.test.tsx`, plus the member home test

**Behaviour:**
- **Consultants** get the consultant meeting type in the booking form.
- **Choosing the counselling type** preselects `member.assigned_consultant` as the provider.
- **No assigned consultant:** the form shows `CONSULTANT_REQUIRED` copy with a "בחירת יועץ" button that opens ConsultantSheet.
- **Another consultant:** a `CONSULTANT_CONFIRMATION_REQUIRED` answer opens the Fixed-values warning window. "קביעה בכל זאת" re-sends with `other_consultant_confirmed: true`.
- **Session counts:** the form shows the member's sessions left for the chosen kind. At zero, managers get the existing override-reason field; others see the `NO_CREDIT` copy before sending.
- **CancelSheet:** offers the return switch for a consultant meeting unless `unfunded_legacy`.
- **Member Home:** shows "ייעוץ כושר: נשארו X" next to the workout counts when X > 0 or a counselling package exists.
- [x] **Step 1: Write the failing tests**, one per behaviour line above.
- [x] **Step 2: Run** them. Expected: FAIL.
- [x] **Step 3: Implement.**
- [x] **Step 4: Run** the mobile suite. Expected: PASS.
- [x] **Step 5: Run the full gate and commit** `feat(mobile): counselling booking and cancelling`.

### Task 10: Phone — couples link requests

**Files:**
- Modify: `apps/mobile/src/members/LinkPartner.tsx` (sends a request), `apps/mobile/src/members/MemberPage.tsx` (partner row shows the open request)
- Create: `apps/mobile/src/home/CoupleRequestCard.tsx` (or the folder the member Home components live in)
- Modify: the member Home, the inbox notice tap target, catalogs
- Test: `apps/mobile/test/members/link-request.test.tsx`, `apps/mobile/test/home/couple-request-card.test.tsx`

**Behaviour:**
- **LinkPartner:**
  - the button reads "שליחת בקשת קישור";
  - the D238 window says both members must confirm in the app or at the desk within 7 days.
- **Member page partner row**, while a request is open:
  - "ממתין לאישור" with each side's state (אישר/ה, ממתין/ה, as `tAbout`) and the expiry date in words;
  - "ביטול הבקשה" for consultants and managers;
  - "אישור בדלפק" / "דחייה בדלפק" for receptionists and managers, per member who has not answered.
- **CoupleRequestCard:**
  - at the top of the member Home, one per request from `myCoupleRequests`, with the Fixed-values title, body and buttons;
  - "דחייה" first opens a centred confirm window;
  - after an answer, the D238 window and a refetch;
  - an error answer shows its catalog text in the card and leaves the card in place.
- **Inbox:** tapping `couple_link_request` opens Home.
- [x] **Step 1: Write the failing tests**, one per behaviour line above, including `closed request error leaves card with text`.
- [x] **Step 2: Run** them. Expected: FAIL.
- [x] **Step 3: Implement.**
- [x] **Step 4: Run** the mobile suite. Expected: PASS.
- [x] **Step 5: Run the full gate and commit** `feat(mobile): couples link requests and member confirmation`.

### Task 11: Walkthrough, docs, PR

**Files:**
- Modify:
  - `docs/DECISIONS.md` (implementation notes for D240–D245 and the rulings);
  - `docs/pilot/DATA_MODEL_AND_API.md` (tables, routes, codes);
  - `docs/API.md` if it lists couples routes;
  - `docs/STATUS.md`;
  - `README.md` plan list;
  - `docs/WORKLOG.md` (handoff entry, including the manual staging/production rename of the consultant-meeting type to ייעוץ כושר);
  - this plan's checkboxes.
- Modify: seed/walkthrough scripts that name the consultant type.

- [x] **Step 1: Seed and walk through on the Android emulator** (API + Metro).
  - **Receptionist:** assign a consultant, add a counselling package, book counselling (assigned, then another consultant with the warning), cancel with return.
  - **Manager:** zero-credit override.
  - **Consultant:** create a couple request.
  - **Members:** member A confirms on Home; member B declines → a new request → both confirm → the couples booking works.
  - **Desk:** a receptionist records a desk answer.
  - Note each finding and fix it before continuing.
- [x] **Step 2: Run the full gate** with Metro/API/emulator stopped. Quote the counts.
- [x] **Step 3: Update the docs and commit** `docs: plan 21 built, walkthrough, D240-D245 notes`.
- [x] **Step 4: Push and open the PR** with base `feat/ux-pass`, no auto-merge. List the rulings in the body.
