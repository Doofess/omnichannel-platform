# Standing Appointments Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A trainer (or a branch manager for them) gives one current trainee standing weekly times. Each occurrence is booked automatically as an ordinary trainer session. An occurrence that can't be booked is skipped, and the trainer is notified.

**Architecture:**
- **Series storage:** a series is stored with its weekly slots in new tables.
- **Who books, and when:** each occurrence is booked inside its own transaction, in three steps:
  1. A SQL function locks the same scope a booking locks.
  2. Shared TypeScript decides containment and funding with the existing booking helpers, under those locks.
  3. A SECURITY DEFINER SQL function writes the booking, or records a skip.

  Two callers run these steps:
  - The API, when a series is saved: weeks that already exist.
  - A new worker step after period materialization: newly created weeks.
- **Why not reuse `bookAppointment`:** the worker can't call it, because `app_worker` has no appointment or credit write grants and `lock_booking_scope` needs a signed-in actor. Instead, the worker gets two narrow, checked write functions; this mirrors `worker_publish_period`.
- **Hours-change notices:** a second worker step finds booked occurrences that later fell outside branch hours and queues one trainer notice per appointment.

**Tech Stack:** TypeScript and Hono (`apps/api`), Temporal, Drizzle `sql` tagged queries, Postgres 17 / Supabase migrations, Vitest (`domain`, `db`, `api` projects), pnpm.

**Spec:** `docs/DECISIONS.md` D188–D191, plus D101, D124, D148, D153, D154, D168, D169, D185 and D186. There is no separate spec document.

## Global Constraints

- **Time:**
  - Time zone `Asia/Jerusalem` (`PILOT_TIME_ZONE`).
  - Slot weekday `0` = Sunday … `6` = Saturday, matching template `day_offset` 0–6 of a `weekly` template.
  - Slot start times sit on the 30-minute grid (`:00`/`:30`, D169).
- **Series rules:**
  - Only `trainer_session` appointment types. Slot duration follows the staff duration rule `book.ts` applies (D168) and defaults to the type's `default_duration_minutes`.
  - A series has 1–14 slots. Slots of one series must not overlap each other on the same weekday.
  - At most one `active` series per (member, trainer).
- **Booking:** a credit is used when an occurrence is booked, chosen by `selectFundingPackage` (D101, D132, D135). There's no manager credit override for standing occurrences.
- **Authority:**
  - The trainer, for their own current trainee (D124).
  - A branch manager on the trainer's behalf, with a 1–500 character reason, audited exactly as D185 edits are (`reasonOf` and `audit` in `apps/api/src/availability/edit.ts`).
  - Receptionists, consultants and members get `403 FORBIDDEN` on every standing route.
- **Notifications:**
  - Trainee: each booked occurrence emits the same `appointment.created` outbox event, payload v2, as `book.ts:270-291`. The trainee gets nothing for a skip (D190).
  - Trainer: push and inbox for skips (`standing.occurrence_skipped`) and for later hours conflicts (`standing.occurrence_outside_hours`).
  - At save time, skips are notified only when the saver is not the series' trainer, because a trainer saving their own series sees the outcomes in the response.
- **Idempotency:** each (slot, local date) is settled at most once, as booked or skipped. A cancelled occurrence is not rebooked.
- **SQL functions:** every new function is `SECURITY DEFINER`, has `SET search_path = ''`, gets `REVOKE ALL … FROM PUBLIC` and explicit `GRANT EXECUTE`. Functions granted to `app_worker` check `session_user` the way `app.worker_publish_period` does.
- **Worker grants:** `app_worker` gets no new INSERT or UPDATE grant on any table. It writes only through the new functions.
- **Data:** synthetic test data only, and no secrets in Git.
- **Deploy:** migration `20261021000100` ships together with the matching API and worker build, since the worker calls its functions.

## Review Focus

1. **DST nights.** On 2027-03-26 the gap means a Friday 02:00 local slot doesn't exist: skip it as `INVALID_LOCAL_TIME`. On 2027-10-31 01:30 is ambiguous: book the earlier instant, and only once.
2. **Repeated worker passes and crashes.** Every 15-second pass, and a crash between the lock and the write, must never double-book, double-debit or re-notify the same (slot, date).
3. **The trainee self-books the same trainer time while the worker books it.** One wins. The worker's loser becomes a `SLOT_UNAVAILABLE` skip and the member's loser gets the existing 409. There must be no deadlock with an availability edit or a booking that locks the same periods.
4. **The last credit and expiry.** With one credit left, two occurrences in one pass: the earlier date books, the later one is a `NO_CREDIT` skip. A package that expires between two occurrences gives `PACKAGE_EXPIRED` for the later one.
5. **Change with keep versus cancel.**
   - Keep must not book the new times into weeks that already exist.
   - Cancel must:
     - return each credit to its source package (D148);
     - cancel before booking in the same transaction, so the new times don't hit `MEMBER_OVERLAP` against the just-cancelled ones.

---

### Task 1: Domain — standing slots, occurrences, codes and copy

**Files:**
- Create: `packages/booking-domain/src/standing.ts`
- Modify: `packages/booking-domain/src/index.ts` (export), `packages/booking-domain/src/errors.ts`, `packages/booking-domain/src/messages.ts`
- Test: `packages/booking-domain/test/standing.test.ts`, `packages/booking-domain/test/messages.test.ts` (extend)

**Interfaces:**
- Produces:
  - `type StandingSlot = { weekday: number; localTime: Temporal.PlainTime; durationMinutes: number }`
  - `type StandingSkipReason = 'OUTSIDE_BRANCH_HOURS' | 'OUTSIDE_AVAILABILITY' | 'NO_CREDIT' | 'PACKAGE_EXPIRED' | 'POLICY_UNRESOLVED' | 'MEMBER_OVERLAP' | 'SLOT_UNAVAILABLE' | 'MEMBER_INACTIVE' | 'TYPE_DISABLED' | 'INVALID_LOCAL_TIME'`, plus `STANDING_SKIP_REASONS` as a readonly array of the same values.
  - `validateStandingSlots(slots: readonly StandingSlot[]): { ok: true } | { ok: false; field: string; reason: 'count' | 'weekday' | 'off_grid' | 'overlap' }`
  - `slotsOutsideTemplate(slots: readonly StandingSlot[], windows: readonly { dayOffset: number; localStart: Temporal.PlainTime; localEnd: Temporal.PlainTime }[]): number[]`, returning the indexes of slots that no single window of that weekday contains.
  - `occurrenceRange(localDate: Temporal.PlainDate, slot: StandingSlot, tz: string): { ok: true; startsAt: Temporal.Instant; endsAt: Temporal.Instant } | { ok: false; reason: 'INVALID_LOCAL_TIME' }`. A nonexistent local time gives `INVALID_LOCAL_TIME`, and an ambiguous one resolves to the earlier instant (`disambiguation: 'earlier'`, checked by round-trip).
  - `occurrenceDates(weekStartsOn: Temporal.PlainDate, weekEndsOn: Temporal.PlainDate, slot: StandingSlot, booksFrom: Temporal.PlainDate): Temporal.PlainDate[]`
  - New `ERROR_HTTP_STATUS` entries: `STANDING_SERIES_EXISTS: 409` and `OUTSIDE_DEFAULT_WEEK: 422`.
  - New template keys:
    - `standing_occurrence_skipped: { member_name: string; starts_at: Temporal.Instant; reason: StandingSkipReason }`, trainer-facing.
    - `standing_occurrence_outside_hours: { member_name: string; starts_at: Temporal.Instant }`, trainer-facing.

- [ ] **Step 1: Write the failing tests** in `standing.test.ts`.
  - `validateStandingSlots`:
    - 0 slots and 15 slots → `count`
    - weekday 7 → `weekday`
    - 19:15 → `off_grid`
    - Mon 19:00/60 and Mon 19:30/60 → `overlap`
    - Mon 19:00 and Thu 17:00 → `ok`
  - `slotsOutsideTemplate`:
    - a Monday window 18:00–21:00 contains Mon 19:00/60; returns `[]`
    - Mon 20:30/60 → `[0]`
    - two touching windows 18:00–19:00 and 19:00–20:00 do NOT contain 18:30/60, because containment needs a single window → `[0]`
  - `occurrenceRange`:
    - `2027-03-26` 02:00 → `INVALID_LOCAL_TIME`
    - `2027-10-31` 01:30 → `startsAt` equals `2027-10-30T22:30:00Z` (UTC+3, the earlier instant)
    - `2026-11-02` 19:00/60 → `2026-11-02T17:00:00Z` to `18:00Z`
  - `occurrenceDates`: week `2026-11-01`..`2026-11-07`:
    - weekday 1 → `[2026-11-02]`
    - with `booksFrom` `2026-11-03` → `[]`
  - Extend `messages.test.ts` so both new keys render non-empty Hebrew (both `form`s) and English for every `StandingSkipReason`.
- [ ] **Step 2: Run** `pnpm exec vitest run --project domain standing messages`. Expected: FAIL (module not found).
- [ ] **Step 3: Implement** `standing.ts`, the two error codes and the two templates. The copy is fixed. Use gender-neutral Hebrew, so it is the same for both forms. Date and time formatting reuses the helpers the other appointment templates use.
  - `standing_occurrence_skipped`:
    - HE title `אימון קבוע לא נקבע`
    - HE body `האימון של {member_name} ב{day} {date} בשעה {time} לא נקבע: {reason}. אפשר לקבוע מועד אחר דרך הזמינות.`
    - EN title `Standing session not booked`
    - EN body `{member_name}'s session on {day} {date} at {time} wasn't booked: {reason}. You can book another time from your availability.`
  - Reason phrases (HE / EN):

    | Code | Hebrew | English |
    |---|---|---|
    | `OUTSIDE_BRANCH_HOURS` | `המכון סגור בשעה הזו` | `the gym is closed then` |
    | `OUTSIDE_AVAILABILITY` | `השעה לא בזמינות השבוע` | `that time isn't in this week's availability` |
    | `NO_CREDIT` | `לא נשארו אימונים בכרטיסייה` | `no sessions left on the package` |
    | `PACKAGE_EXPIRED` | `תוקף הכרטיסייה פג` | `the package has expired` |
    | `POLICY_UNRESOLVED` | `צריך בירור בקבלה לגבי הכרטיסייה` | `the package needs a check at the front desk` |
    | `MEMBER_OVERLAP` | `כבר יש למתאמן אימון בשעה הזו` | `the trainee already has a booking then` |
    | `SLOT_UNAVAILABLE` | `השעה כבר תפוסה` | `that time is already taken` |
    | `MEMBER_INACTIVE` | `המנוי לא פעיל` | `the membership isn't active` |
    | `TYPE_DISABLED` | `סוג האימון לא זמין` | `the session type isn't available` |
    | `INVALID_LOCAL_TIME` | `השעה לא קיימת בגלל מעבר שעון` | `the clocks change at that time` |

  - `standing_occurrence_outside_hours`:
    - HE title `אימון קבוע מחוץ לשעות הפעילות`
    - HE body `האימון של {member_name} ב{day} {date} בשעה {time} נמצא עכשיו מחוץ לשעות הפעילות של המכון. הוא עדיין רשום, אפשר להזיז או לבטל אותו.`
    - EN title `Standing session outside opening hours`
    - EN body `{member_name}'s session on {day} {date} at {time} is now outside the gym's hours. It's still booked; move or cancel it.`
- [ ] **Step 4: Run** the same command. Expected: PASS. Then run `pnpm test`. Expected: all domain tests pass.
- [ ] **Step 5: Commit** `feat(domain): standing slots, occurrences and notices (D188-D190)`.

### Task 2: DB — series tables, RLS and series write functions

**Files:**
- Create: `supabase/migrations/20261021000100_standing_series.sql`. Task 3 appends to this same file.
- Test: `tests/integration/db/standing-series.test.ts`

**Interfaces:**
- Produces these tables, each with `organization_id` and `branch_id` and composite FKs in the style of `20261019000500_appointments_credits.sql`:
  - `app.standing_series`:
    - `id`, `member_id`, `trainer_staff_id`, `provider_profile_id`, `appointment_type_id`
    - `books_from date NOT NULL`
    - `state text CHECK (state IN ('active','stopped'))`, `stopped_at`, `stop_reason text CHECK (stop_reason IN ('stopped_by_staff','trainee_reassigned'))`
    - `created_by_account_id`, `created_by_staff_id`, `created_by_role text CHECK (IN ('trainer','manager'))`
    - `created_at`, `updated_at`, `version bigint`
    - a partial unique index on `(member_id, trainer_staff_id) WHERE state = 'active'`
  - `app.standing_series_slots`: `id`, `series_id`, `weekday smallint CHECK 0–6`, `local_time time CHECK on :00/:30`, `duration_minutes smallint CHECK > 0`, `retired_at timestamptz NULL`. Rows are immutable except setting `retired_at` once.
  - `app.standing_occurrences`:
    - `slot_id`, `local_date`, `PRIMARY KEY (slot_id, local_date)`, `series_id`
    - `outcome text CHECK (IN ('booked','skipped'))`, `skip_reason text NULL`, `appointment_id uuid NULL`, `created_at`
    - `CHECK ((outcome = 'booked') = (appointment_id IS NOT NULL))` and `CHECK ((outcome = 'skipped') = (skip_reason IS NOT NULL))`
  - `ALTER TABLE app.appointments ADD COLUMN standing_series_id uuid NULL`, with a composite FK to `standing_series`.
- Produces these functions:
  - `app.save_standing_series(p_series uuid, p_profile uuid, p_member uuid, p_type uuid, p_books_from date, p_slots jsonb, p_expected_version bigint) RETURNS TABLE (series_id uuid, version bigint)`.
    - `p_series` NULL creates a series. Otherwise it retires the current slots, inserts the new slots, sets `books_from` and bumps `version`.
    - `p_slots` is `[{weekday, local_time, duration_minutes}]`.
    - Raises:
      - `FORBIDDEN`: the actor is not the profile's trainer and not a manager of the branch.
      - `NOT_FOUND`
      - `TRAINER_NOT_ASSIGNED`: the member's current assignment is not this trainer.
      - `STANDING_SERIES_EXISTS`
      - `VERSION_CONFLICT`
      - `INVALID_REQUEST`: not a `trainer_session` type, or a consultant profile.
  - `app.stop_standing_series(p_series uuid, p_expected_version bigint, p_reason text) RETURNS bigint`, which returns the new version and raises the same authority and version codes.
- RLS and grants:
  - `app_api`: SELECT on all three tables, for the series' trainer or a manager of the branch. Model the predicates on `app.actor_owns_profile` and the manager branch check used in `20261020000500`.
  - No direct INSERT or UPDATE grant to `app_api`: writes go through the functions.
  - `app_worker`: SELECT on all three tables, and SELECT on `appointments.standing_series_id`.

- [ ] **Step 1: Write the failing DB tests**, using the `owner`, `asApi` and `withWorker` helpers from `tests/integration/db/support/db.ts`.
  - The trainer saves a series for their own trainee, and gets version 1 with two slots.
  - Saving for a trainee assigned to another trainer → `TRAINER_NOT_ASSIGNED`.
  - A second active series for the same pair → `STANDING_SERIES_EXISTS`.
  - A receptionist → `FORBIDDEN`. A manager of the branch → succeeds.
  - A change with a stale version → `VERSION_CONFLICT`. A good change retires the old slots and inserts the new ones, version 2.
  - Stop sets `state='stopped'` and `stop_reason='stopped_by_staff'`.
  - Another trainer's SELECT sees 0 rows. `app_worker` sees the rows. `app_api` INSERT into `app.standing_occurrences` → permission denied.
  - A slot at `19:15` is rejected by the CHECK.
- [ ] **Step 2: Run** `pnpm exec supabase db reset; pnpm exec vitest run --project db standing-series`. Expected: FAIL (relation does not exist).
- [ ] **Step 3: Write the migration section** for the tables, RLS, grants and the two functions. The authority check reads the actor context (`app.ctx_*`, `app.actor_is_staff`) as `app.lock_availability_edit` does.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(db): standing series tables and write functions (D188, D191)`.

### Task 3: DB — occurrence lock, book, skip and hours-notice functions

Implementer: `worker` with `effort: high` (concurrency and security).

**Files:**
- Modify: `supabase/migrations/20261021000100_standing_series.sql` (append; no other migration file)
- Test: `tests/integration/db/standing-occurrences.test.ts`

**Interfaces:**
- Consumes: the Task 2 tables.
- Produces:
  - `app.lock_standing_occurrence(p_slot uuid, p_local_date date) RETURNS TABLE (status text, series_id uuid, member_id uuid, trainer_staff_id uuid, provider_profile_id uuid, appointment_type_id uuid, weekday smallint, local_time time, duration_minutes smallint, books_from date, period_ids uuid[])`
    - `status` is one of:
      - `ok`
      - `settled`: an occurrence row exists.
      - `inactive`: the series is stopped or the slot is retired.
      - `reassigned`: the current assignment is not the series trainer. In that case the function also stops the series with `stop_reason='trainee_reassigned'`.
    - It takes the same row locks, in the same order, as `app.lock_booking_scope`: settings, member, assignment, trainer settings, then every period of the provider overlapping `p_local_date`, in ascending id order. Then it locks the member's `workout_packages` `FOR UPDATE`, as `book.ts:208` does. Finally it locks the series row `FOR SHARE`.
    - Refactor: extract `app.lock_booking_scope_core(p_org uuid, p_branch uuid, p_member uuid, p_provider uuid, p_period uuid)`, with no auth and not granted to anyone. `lock_booking_scope` keeps its signature and auth checks and calls the core.
  - `app.book_standing_occurrence(p_slot uuid, p_local_date date, p_starts_at timestamptz, p_ends_at timestamptz, p_period uuid, p_window uuid, p_package uuid, p_notify boolean) RETURNS TABLE (appointment_id uuid, skip_reason text)`.
    - **It re-verifies:**
      - the slot is active and unsettled;
      - `p_starts_at > now()`;
      - `p_starts_at AT TIME ZONE 'Asia/Jerusalem'` equals `p_local_date` + slot `local_time`;
      - `p_ends_at - p_starts_at` equals the slot duration;
      - `p_period` belongs to the provider.

      Any mismatch raises `INVALID_REQUEST`.
    - **Member overlap:** the same predicate as `app.member_busy` gives the skip `MEMBER_OVERLAP`.
    - **Debit guard:** `UPDATE app.workout_packages SET used = used + 1 WHERE id = p_package AND member_id = … AND used < count AND (expires_on IS NULL OR expires_on >= p_local_date)`. No row raises `FUNDING_CHANGED`.
    - **Inserts:** the appointment (`standing_series_id` set; `created_by_*` copied from the series), `appointment_events` (`created`, version 1), the `credit_ledger` `consume` row, and the `appointment.created` outbox event. That event has payload v2 with `funded_by:'package'` and `usable_after` computed after the debit exactly as `book.ts:273-277` does, and dedup key `appointment.created:<id>:1`. Last, the occurrence row with `outcome='booked'`.
    - **Constraint errors:** inside a `BEGIN … EXCEPTION` block:
      - `exclusion_violation` on `appointments_provider_no_overlap` → skip `SLOT_UNAVAILABLE`;
      - the `check_branch_hours` trigger error → skip `OUTSIDE_BRANCH_HOURS`.
    - Every skip goes through `record_standing_skip` with `p_notify`.
  - `app.record_standing_skip(p_slot uuid, p_local_date date, p_starts_at timestamptz, p_reason text, p_notify boolean) RETURNS void`.
    - It inserts the occurrence with `outcome='skipped'`. `p_reason` must be one of the `StandingSkipReason` values, enforced by a CHECK on `standing_occurrences.skip_reason`.
    - When `p_notify` is set, it also inserts an outbox `standing.occurrence_skipped`: `aggregate_kind 'standing_series'`, payload `{series_id, slot_id, local_date, starts_at, reason}`, dedup `standing.skipped:<slot>:<local_date>`, and `ON CONFLICT DO NOTHING`.
  - `app.worker_queue_standing_hours_notices() RETURNS integer`.
    - For confirmed appointments with `standing_series_id IS NOT NULL`, `starts_at > now()` and `NOT app.fits_branch_hours(...)`, it inserts the outbox `standing.occurrence_outside_hours`: payload `{appointment_id, series_id}`, dedup `standing.outside_hours:<appointment_id>`, `ON CONFLICT DO NOTHING`.
    - It returns the number inserted.
- Grants:
  - Lock, book and skip: EXECUTE to `app_api` and `app_worker`. The hours-notice function: to `app_worker` only.
  - `session_user` must be `app_api_authenticator` or `app_worker_authenticator`. Under `app_api`, the actor must be the series' trainer or a manager of its branch, else `FORBIDDEN`.
  - Add `GRANT SELECT (purchased_at) ON app.workout_packages TO app_worker`. `selectFundingPackage` needs it for its tie rule.

- [ ] **Step 1: Write the failing DB tests.**
  - Lock then book (as worker): one appointment with `standing_series_id`, `used` +1, one ledger `consume`, one `appointment.created` outbox row, occurrence `booked`.
  - Book the same (slot, date) again → lock returns `settled`.
  - With 0 credits left, the debit guard → `FUNDING_CHANGED`.
  - A provider appointment already at that time → `skip_reason='SLOT_UNAVAILABLE'`, occurrence `skipped`, one `standing.occurrence_skipped` outbox row. Repeating the skip writes no second outbox row.
  - A member appointment overlapping → `MEMBER_OVERLAP`.
  - Special hours closing that date → `OUTSIDE_BRANCH_HOURS`.
  - `p_notify=false` → no outbox row.
  - `p_starts_at` one hour off the slot time → `INVALID_REQUEST`.
  - Assignment moved to another trainer → lock returns `reassigned` and the series is stopped.
  - Hours notice: book, then insert special hours closing that date → the function returns 1. A second call returns 0.
  - **Two connections** (`connect()`, as in `concurrency.test.ts`):
    - Connection A holds `lock_standing_occurrence`. Connection B's `lock_booking_scope` for the same member blocks until A commits.
    - A `lock_availability_edit` on the provider and a `lock_standing_occurrence` don't deadlock in either start order.
  - `app_api` signed in as another trainer → `FORBIDDEN`.
  - The existing `lock_booking_scope` tests still pass.
- [ ] **Step 2: Run** `pnpm exec supabase db reset; pnpm exec vitest run --project db standing-occurrences`. Expected: FAIL.
- [ ] **Step 3: Implement** the appended migration section.
- [ ] **Step 4: Run** `pnpm exec supabase db reset; pnpm test:db`. Expected: all DB tests pass (580 plus the new ones).
- [ ] **Step 5: Commit** `feat(db): standing occurrence booking functions (D189, D190)`.

### Task 4: Shared occurrence booker

**Files:**
- Create: `apps/api/src/standing/occurrence.ts`
- Test: `apps/api/test/standing-occurrence.test.ts`

**Interfaces:**
- Consumes:
  - Task 1: `occurrenceRange`, `StandingSkipReason`, `selectFundingPackage`.
  - Task 3: the SQL functions.
  - Existing read helpers: `periodsOverlapping`, `assembleWindows` (`apps/api/src/booking/assemble.ts:63`), `publishedWindows` and `memberPackages`.
- Produces:
  - `type OccurrenceOutcome = { localDate: string; localTime: string; outcome: 'booked'; appointmentId: string } | { localDate: string; localTime: string; outcome: 'skipped'; reason: StandingSkipReason } | { localDate: string; localTime: string; outcome: 'settled' | 'inactive' | 'reassigned' }`
  - `bookStandingOccurrence(tx: Tx, slotId: string, localDate: Temporal.PlainDate, opts: { notifySkip: boolean; now: Temporal.Instant }): Promise<OccurrenceOutcome>`. It works the same under `app_api` (`withActor`) and `app_worker` (`withWorker`).

The flow runs inside the caller's transaction:
1. Call `lock_standing_occurrence`. Any status other than `ok` returns that status.
2. Compute `occurrenceRange`. `INVALID_LOCAL_TIME` → `record_standing_skip`.
3. Run checks in `book.ts` order:
   - The member is inactive → `MEMBER_INACTIVE`.
   - The type is disabled → `TYPE_DISABLED`.
   - Containment: `assembleWindows` with `includeDrafts: true` over the locked periods. No containing window → `OUTSIDE_BRANCH_HOURS` if a published window covers the range (as `containment.ts:84-91` decides), else `OUTSIDE_AVAILABILITY`.
   - `selectFundingPackage` on `memberPackages` → `NO_CREDIT`, `PACKAGE_EXPIRED` or `POLICY_UNRESOLVED`.
4. Call `book_standing_occurrence`. A `FUNDING_CHANGED` raise means the lock order is broken, so rethrow it; never retry silently.

Under `app_worker`, add only the SELECT grants or policies these reads need. Name each one in the Task 3 migration section with a comment. A read helper that calls an `app_api`-only function needs a ruling in the ledger. Don't widen it to `app_worker` without one.

- [ ] **Step 1: Write the failing tests**, using `seedBookingWorld`, `assignTrainer`, `addTemplate`, `addWindow` and a series saved through `app.save_standing_series` as owner.
  - Each of these runs once as worker and once as the trainer actor, and returns the right outcome and rows:
    - booked
    - `OUTSIDE_AVAILABILITY`: a draft week whose override removes Monday evening
    - `NO_CREDIT`
    - `PACKAGE_EXPIRED`: the package expires the day before
    - `INVALID_LOCAL_TIME`: a Friday 02:00 slot, booked into week `2027-03-21`
  - A second call → `settled`.
  - Two occurrences in one week with 1 credit: Monday is booked, Thursday is `NO_CREDIT`.
- [ ] **Step 2: Run** `pnpm exec vitest run --project api standing-occurrence`. Expected: FAIL.
- [ ] **Step 3: Implement** `occurrence.ts`.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(api): shared standing occurrence booker`.

### Task 5: Worker steps and trainer notices

**Files:**
- Create: `apps/api/src/worker/standing.ts`
- Modify:
  - `apps/api/src/worker/main.ts`: add the steps after `periods`, before `reminders`.
  - `apps/api/src/worker/handlers.ts`: two handlers and the `HANDLERS` map. Widen the inbox category union at `:120` with `'standing'`.
- Test: `apps/api/test/worker-standing.test.ts`

**Interfaces:**
- Consumes: `bookStandingOccurrence` (Task 4) and `app.worker_queue_standing_hours_notices` (Task 3).
- Produces:
  - `bookStandingOccurrences(db: WorkerDb, clock: WorkerClock, scope?: { branchId?: string }): Promise<{ booked: number; skipped: number }>`.
    - It finds the due (slot, date) pairs: active series × non-retired slots × existing periods (`draft` or `published_locked`) of the series' provider whose dates fall on the slot weekday, where the date ≥ `books_from`, the occurrence start is after now, and no occurrence row exists.
    - It calls `bookStandingOccurrence(tx, …, { notifySkip: true })` in its own `withWorker` transaction for each pair, ordered by date then slot id.
    - A thrown occurrence is logged by slot id and date, and the loop continues.
  - `queueStandingHoursNotices(db: WorkerDb): Promise<number>`.
  - Step names `standing` and `standingHours` in `StepName`, with `Steps` entries so tests can stub them.
  - Handlers:
    - `standing.occurrence_skipped` puts `standing_occurrence_skipped` to the series' trainer.
    - `standing.occurrence_outside_hours` puts `standing_occurrence_outside_hours` to the appointment's provider.

    Both use `put()` with `target_kind 'standing_series'` and `target_id` = the series id, and only when `mayReceive`/`staffMayHear` allows it.

- [ ] **Step 1: Write the failing tests.**
  - `runOnce` on a world with a series and four materialized weeks:
    - books four Mondays;
    - processes their `appointment.created` events, so the trainee gets four `appointment_booked_by_staff` inbox rows;
    - a second `runOnce` books nothing new.
  - A closed special date on the second Monday, set before the run → that week is skipped. The trainer gets one `standing_occurrence_skipped` inbox row and the trainee none.
  - Close the third Monday after it was booked → the next run queues one notice, and the trainer gets one `standing_occurrence_outside_hours` row. The run after that adds none.
  - Advance the clock so the materializer creates week 5 → that pass books it.
  - One occurrence throwing (stub) doesn't stop the others.
- [ ] **Step 2: Run** `pnpm exec vitest run --project api worker-standing`. Expected: FAIL.
- [ ] **Step 3: Implement** the code.
- [ ] **Step 4: Run** `pnpm exec vitest run --project api worker-standing worker-run worker-events`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(worker): book standing occurrences and notify trainers (D189, D190)`.

### Task 6: API routes

**Files:**
- Create: `apps/api/src/standing/series.ts` (service), `apps/api/src/routes/standing-series.ts`
- Modify: `apps/api/src/app.ts`, which mounts the routes beside `providerAvailabilityRoutes`.
- Test: `apps/api/test/standing-series-routes.test.ts`

**Interfaces:**
- Consumes:
  - From Task 1: `validateStandingSlots`, `slotsOutsideTemplate`, `occurrenceDates`.
  - From Task 2: the write functions.
  - From Task 4: `bookStandingOccurrence`.
  - Existing: `cancelAppointment` (`apps/api/src/booking/cancel.ts:46`); `reasonOf` and `audit` (`availability/edit.ts`); `profileOr404` and `isOwnProfile` (`routes/provider-availability.ts`); `runIdempotent`; `withActor`.
- Produces, under `/branches/:branch_id/providers/:profile_id`:
  - `GET standing-series` → `{ series: [{ id, version, member_id, member_name, appointment_type_id, books_from, state, stop_reason, slots: [{ id, weekday, local_time, duration_minutes }], occurrences: OccurrenceView[] }] }`
    - It includes active series, plus series stopped within the last 28 days.
    - `OccurrenceView` is `{ local_date, local_time, outcome, reason?, appointment_id?, appointment_status? }` for dates from today on.
  - `POST standing-series` with body `{ member_id, appointment_type_id, books_from?: date (default today local), slots: [{ weekday, local_time: 'HH:MM', duration_minutes? }], reason? }` → `201 { series, occurrences: OccurrenceOutcome[] }`.
  - `PUT standing-series/:series_id` with body `{ expected_version, slots, booked_future?: 'keep' | 'cancel' (default 'keep'), reason? }` → `200 { series, occurrences, cancelled: string[] }`.
  - `POST standing-series/:series_id/stop` with body `{ expected_version, booked_future?: 'keep' | 'cancel', reason? }` → `200 { series, cancelled: string[] }`.

The write order inside one `runIdempotent` transaction:
1. Authority: the own trainer, or a manager with `reasonOf`.
2. Validate the slots, then check `slotsOutsideTemplate` against the provider's `weekly` template. Any index outside the template gives `422 OUTSIDE_DEFAULT_WEEK` with `conflicts: [{ index }]`.
3. If `booked_future='cancel'`, call `cancelAppointment` with `{ return_credit: true }` for each confirmed appointment that has this `standing_series_id` and `starts_at > now`.
4. Set `books_from`:
   - `keep` on PUT: the Sunday after the provider's latest existing period ends, or today if that is later.
   - `cancel`: today, or the original `books_from` if that is later.
   - On create: the body value.
5. Save, via `app.save_standing_series` or `app.stop_standing_series`.
6. On create and change, book every due (slot, date) in existing periods with `notifySkip = !isOwnProfile`.
7. If the actor is a manager, call `audit()`.

Errors:
- `403 FORBIDDEN`
- `404 NOT_FOUND`
- `409 TRAINER_NOT_ASSIGNED`, `409 STANDING_SERIES_EXISTS`, `409 VERSION_CONFLICT`
- `422 INVALID_REQUEST`, `422 OUTSIDE_DEFAULT_WEEK`
- the existing reason-required code from `reasonOf`

- [ ] **Step 1: Write the failing route tests.**
  - The trainer POSTs Mon 19:00 and Thu 17:00 for their trainee with four existing weeks. Response 201 lists 8 outcomes, all `booked`, and the trainee's credits drop by 8.
  - With a closed date in week 2 → that occurrence is `skipped` with `OUTSIDE_BRANCH_HOURS`, and no trainer notice, because the trainer is the saver.
  - The same as a manager with a reason → 201, one audit row, and a trainer notice for the skip.
  - A manager without a reason → the reason-required error.
  - Receptionist, consultant and member → 403.
  - A slot at 22:00 outside the template → 422 `OUTSIDE_DEFAULT_WEEK` with `conflicts [{index:0}]`.
  - A second POST for the same pair → 409 `STANDING_SERIES_EXISTS`.
  - Another trainer's trainee → 409 `TRAINER_NOT_ASSIGNED`.
  - PUT changing Monday to Tuesday with `keep`: existing Monday bookings stay, no Tuesday is booked in existing weeks, and the next worker pass books week 5 on Tuesday only.
  - PUT with `cancel`: future Monday appointments are cancelled with credits back on their source package, and Tuesdays are booked in the existing weeks.
  - Stop with `cancel` → `cancelled` lists them, and the worker books nothing afterwards.
  - GET as the trainer shows the occurrences with reasons. GET as another trainer → 403.
  - Replaying POST with the same `Idempotency-Key` returns the same body.
- [ ] **Step 2: Run** `pnpm exec vitest run --project api standing-series-routes`. Expected: FAIL.
- [ ] **Step 3: Implement** the service and the routes.
- [ ] **Step 4: Run** `pnpm exec supabase db reset; pnpm test; pnpm test:db; pnpm test:api; pnpm typecheck`. Expected: everything green, and typecheck exits 0.
- [ ] **Step 5: Commit** `feat(api): standing appointment routes (D188, D191)`.

### Task 7: Docs

**Files:**
- Modify:
  - `docs/pilot/DATA_MODEL_AND_API.md`:
    - §2.4: the three tables and `appointments.standing_series_id`.
    - §4: a new subsection "Standing appointments", covering booking time, skips, the hours notice and idempotency.
    - §5: the four routes, beside the provider availability routes.
    - §6: the new codes.
    - Line ~389: remove "recurrence" from the list of absent routes.
  - `docs/PERMISSIONS.md`: trainer and manager rows, and the pilot notification recipients.
  - `docs/pilot/SCREEN_JOURNEYS.md`: a new `T-09 | שעות קבועות` row (a list of a trainer's standing series, a setup form with weekday + time chips, an occurrence list with skip reasons, and a change/stop dialog with keep/cancel), plus a short worked journey.
  - `docs/STATUS.md`, `docs/WORKLOG.md`.
  - `docs/pilot/LAUNCH_READINESS.md`: deploy migration `20261021000100` with the matching API and worker build.
  - `FILE_MANIFEST.json`: run the manifest refresh for every added or changed file. The file uses CRLF line endings.

- [ ] **Step 1: Edit** the docs. The facts must match the code from Tasks 1–6: route paths, codes and template keys.
- [ ] **Step 2: Run** `pnpm test` (the manifest and docs checks run in the domain project, if present). Expected: PASS.
- [ ] **Step 3: Commit** `docs: standing appointments (D188-D191)`.
