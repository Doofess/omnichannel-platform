# Period Publication Implementation Plan (Plan 5)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make availability bookable without hand-seeding. The worker creates each provider's upcoming draft periods, reminds the provider on Wednesday at 18:00, and on Friday at 12:00 locks and publishes every due period. Publishing turns on member self-booking and sends the existing "new times" notices.

**Architecture:**
- A new worker step `periods` runs first in each pass and has two parts:
  1. `materializePeriods` creates draft periods 28 days ahead, together with their `provider_lock` reminder jobs.
  2. `publishDuePeriods` publishes each due draft period in its own transaction.
- How a publication works:
  - The worker computes the windows in TypeScript with the same domain function staff already see (`effectiveDraftWindows`), plus the intervals that are already booked (D154).
  - It then calls a narrow `SECURITY DEFINER` function that, in one transaction, inserts the immutable published windows, proves every confirmed booking still fits, remaps the draft bookings to windows, flips the period state and writes the `availability.published` outbox event.
- The lock reminder reuses the plan 4 path: a reminder job emits a `reminder.due` event, the handler writes the inbox row, and push follows. The only new piece is the `provider_lock_reminder` template.
- No new API routes are added. Period editing (the POST/PUT routes in §5) belongs to the provider-setup plan.

**Tech Stack:** The plan 4 stack, unchanged. No new dependencies.

**Spec:**
- `docs/DECISIONS.md`:
  - D106, D112, D113, D125, D126: periods, automatic publication, Sunday start, Friday 12:00 lock, Wednesday 18:00 reminder.
  - D139, D150, D151, D153, D154: defaults come from branch hours, special dates, no booking outside hours, booked time survives when hours shrink.
  - D147: consultants share one two-week cycle anchored on the launch Sunday.
  - D129: staff draft bookings.
  - D134: no special notice for the first publication.
  - D172–D178: notices.
- `docs/pilot/DATA_MODEL_AND_API.md` §4.4, steps 1–6. This is the binding algorithm.

## Global Constraints

- **Carried forward:** the Global Constraints of plans 2–4 still apply. That means synthetic data only, no secrets in Git, the migration and `SECURITY DEFINER` rules (`SET search_path = ''`, EXECUTE revoked from PUBLIC), the worker policy naming `<table>_worker_<cmd>`, the Supabase CLI and Docker CLI only, and the attribution trailers.
- **Migration numbering:** after `20261020000100` (the D181 SMS migration).
- **Local time:** all local-time logic uses `Asia/Jerusalem` through `@omni/booking-domain` (`time.ts`, `periods.ts`). Never use `Date` arithmetic or fixed UTC offsets.
- **Lock order:** the same as `app.lock_booking_scope`. First `branch_pilot_settings` FOR SHARE (the shared branch-hours guard), then the period. Publication takes the period FOR UPDATE, and a booking holds it FOR SHARE, so the two serialize.
- **Time reads:** read the clock after the locks (X5). `published_at` and the event's `occurred_at` use `clock_timestamp()` inside the publish function.
- **Horizon:** `PERIOD_HORIZON_DAYS = 28`. A period is created only if its `locks_at` is still in the future when the worker runs.
- **Who gets periods:** only providers who are bookable today, using the predicate that `selectStaffProviders` (`apps/api/src/booking/load.ts:207`) applies. A draft period that already exists still publishes at its lock, even if its provider was disabled meanwhile, so that draft bookings get their windows.
- **Missing consultant anchor:** if `branch_pilot_settings.consultant_anchor_sunday` is null, consultants get no periods. The step reports `CONFIGURATION_INCOMPLETE` and trainers proceed.
- **Empty publication:** a period whose provider cleared all windows still publishes, with zero windows (D139).
- **No recreation:** publication never recreates or reversions appointments, credits or reminder jobs. Remapping a draft booking's `availability_window_id` keeps the appointment's `version`.
- **Copy:** Hebrew copy is proposed pending the user's review, and English is secondary (D049).

## Review Focus

1. **DST weeks.** Israel springs forward on Friday 2027-03-26 at 02:00 and falls back on Sunday 2027-10-31 at 02:00. The lock instant must still be 12:00 local, and window instants must be correct. → Task 3, test `publishes across the spring-forward week`.
2. **A booking racing the Friday 12:00 publication.** The booking either lands first and gets remapped, or waits and then sees a published period. It is never lost, and the publish never fails. → Task 3, test `a booking holding the period lock is included in the publication`.
3. **Draft bookings outside the current branch hours (D154).** Their interval is kept as a published window, and nothing is cancelled. → Task 3, test `booked time outside shrunk hours is published`.
4. **A worker that was down for days.** Several due periods publish oldest first. Materialization never creates a period whose lock has already passed. → Task 3, test `catches up after downtime`.
5. **A provider disabled between materialization and lock.** The period publishes, and the lock reminder is suppressed. → Task 3, test `disabled provider's draft still publishes`, and Task 4, test `no reminder for a disabled provider`.

---

### Task 1: Domain rules and copy (no DB)

**Files:**
- Modify: `packages/booking-domain/src/periods.ts`, `packages/booking-domain/src/availability.ts`, `packages/booking-domain/src/messages.ts`
- Test: `packages/booking-domain/test/periods.test.ts`, `availability.test.ts`, `messages.test.ts`

**Interfaces:**
- Produces:
  - `PERIOD_HORIZON_DAYS = 28`.
  - `periodStartsToMaterialize(input: { kind: PeriodKind; anchorSunday: Temporal.PlainDate | null; today: Temporal.PlainDate; horizonDays: number }): Temporal.PlainDate[]`.
  - `publicationSnapshot(drafts: readonly { startsAt: Temporal.Instant; endsAt: Temporal.Instant }[], booked: readonly { startsAt: Temporal.Instant; endsAt: Temporal.Instant }[]): { startsAt: Temporal.Instant; endsAt: Temporal.Instant }[]`.
  - Template `provider_lock_reminder` with args `{ period_kind: 'weekly' | 'two_weekly'; period_start: Temporal.Instant; locks_at: Temporal.Instant }`, `agreement: 'reader'` and `allForms`.

- [ ] **Step 1: Write the failing tests.**
  - `periodStartsToMaterialize`:
    - Weekly, today Wednesday 2027-01-06, horizon 28 → `[2027-01-10, 2027-01-17, 2027-01-24, 2027-01-31]`.
    - Today is a Sunday (2027-01-10) → that Sunday is excluded.
    - Two-weekly with anchor 2027-01-03, today 2027-01-06 → `[2027-01-17, 2027-01-31]`.
    - Two-weekly with a null anchor → throws `DomainError('CONFIGURATION_INCOMPLETE')`.
  - `publicationSnapshot`:
    - Touching intervals merge ([09–10) + [10–11) → [09–11)).
    - Overlapping intervals merge.
    - A booked interval outside every draft window is kept as its own window.
    - Empty plus empty → `[]`.
    - The output is sorted by `startsAt`.
  - `render('provider_lock_reminder', …)`:
    - Weekly, he → title `תזכורת: הזמינות ננעלת ביום שישי`, body `הזמינות שלך לשבוע שמתחיל ב-10/01 תינעל ותפורסם ב-08/01 בשעה 12:00. אפשר לעדכן אותה עד אז.`
    - Two-weekly, he → body starts `הזמינות שלך לשבועיים שמתחילים ב-`.
    - en weekly → title `Availability locks on Friday`, body `Your availability for the week starting 10/01 locks and is published on 08/01 at 12:00. You can change it until then.`
    - en two-weekly says `the two weeks starting`.
    - The key is in `TEMPLATE_KEYS`.
- [ ] **Step 2:** Run `pnpm test`. Expected: the new tests fail (missing exports or template).
- [ ] **Step 3:** Implement. `periodStartsToMaterialize` walks Sundays strictly after `today` up to `today + horizonDays` inclusive, and for two-weekly keeps those whose day distance to the anchor is divisible by 14. Reuse `periodSchedule` for the anchor check.
- [ ] **Step 4:** Run `pnpm test`. Expected: all domain tests pass (168 + new).
- [ ] **Step 5:** Commit `feat(domain): period materialization dates, publication snapshot, lock reminder copy`.

### Task 2: Worker grants and the publish function (DB)

**Files:**
- Create: `supabase/migrations/20261020000200_period_publication.sql`
- Test: `tests/integration/db/period-publication.test.ts`, using the fixtures in `tests/integration/db/support/fixtures.ts` (`seedBranch`, `seedPeriod`).

**Interfaces:**
- Produces:
  - Worker SELECT policies and grants on `availability_templates`, `availability_template_windows`, `availability_override_windows`, `published_availability_windows`, `branch_opening_hours`, `branch_special_hours`, `branch_special_hour_windows` and `branch_pilot_settings`.
  - Worker INSERT on `availability_periods`, with `WITH CHECK (state = 'draft' AND override_mode = 'inherit')`.
  - `app.worker_lock_period(p_period uuid) RETURNS TABLE (state text, version bigint, locks_at timestamptz)`.
  - `app.worker_publish_period(p_period uuid, p_version bigint, p_windows jsonb) RETURNS uuid`. `p_windows` is `[{starts_at, ends_at}]` and the return value is the event id.
  - `app.touch_appointment_version()`, which replaces `app.touch_version()` on `appointments`.
- Both worker functions are `SECURITY DEFINER`, guarded by `session_user = 'app_worker_authenticator'` like `app.worker_lock_appointment`, with EXECUTE granted only to the worker role.

- [ ] **Step 1: Write the failing DB tests.**
  - The worker role cannot UPDATE `availability_periods` directly. `app_api` cannot execute either worker function.
  - `worker_lock_period` takes `branch_pilot_settings` FOR SHARE, then the period FOR UPDATE. Check this by seeing that a second connection's `SELECT … FOR UPDATE NOWAIT` on the period fails while the lock is held.
  - `worker_publish_period` raises, and leaves nothing changed, when:
    - `clock_timestamp() < locks_at` (`PERIOD_NOT_DUE`);
    - the version differs (`STALE_VERSION`);
    - the period is already published (`PERIOD_LOCKED`);
    - a confirmed appointment of the period is not inside any given window (`PUBLICATION_CONTAINMENT`).
  - On success:
    - one `published_availability_windows` row exists per window;
    - the state is `published_locked`;
    - `published_at` and `publication_event_id` are set;
    - one `outbox_events` row exists with `event_kind = 'availability.published'`, `aggregate_kind = 'availability_period'`, `payload = {"period_id": …}`, `payload_version = 1` and `dedup_key = 'availability.published:<period_id>'`;
    - a confirmed draft booking (null `availability_window_id`) now points at its containing window, with the same `version`.
  - Any other appointment update still bumps `version`.
- [ ] **Step 2:** Run `pnpm exec supabase db reset; pnpm test:db`. Expected: the new tests fail.
- [ ] **Step 3:** Write the migration.
  - Copy the outbox insert columns from `apps/api/src/worker/reminders.ts:102`.
  - Seed periods in tests with `locks_at` in the past by choosing an old `starts_on`. The CHECKs derive `locks_at` from `starts_on`.
  - `touch_appointment_version` keeps `OLD.version` when `to_jsonb(NEW) - '{availability_window_id,updated_at,version}'` equals the same projection of OLD.
  - Leave `publication_event_id` without an FK (outbox retention is undecided).
- [ ] **Step 4:** Run `pnpm exec supabase db reset; pnpm test:db; pnpm test:api`. Expected: all pass (db 532 + new, api 651).
- [ ] **Step 5:** Commit `feat(db): worker period publication function and grants`.

### Task 3: Worker step `periods` (materialize and publish)

**Files:**
- Create: `apps/api/src/worker/periods.ts`
- Test: `apps/api/test/worker-periods.test.ts`, using the helpers in `apps/api/test/support/booking.ts` (`seedBookingWorld`, `addTemplate`, `SUNDAY`) and an injected clock as in `worker-reminders.test.ts:20`.

**Interfaces:**
- Consumes: Task 1's `periodStartsToMaterialize`, `publicationSnapshot` and `PERIOD_HORIZON_DAYS`; Task 2's functions; the existing `effectiveDraftWindows` and `WorkerClock`/`withWorker`.
- Produces:
  - `materializePeriods(db: WorkerDb, clock?: WorkerClock, opts?: { branchId?: string; horizonDays?: number }): Promise<{ periods: number; jobs: number; errors: string[] }>`
  - `publishDuePeriods(db: WorkerDb, clock?: WorkerClock, runId?: string, limit?: number, opts?: { branchId?: string }): Promise<{ published: number; failed: number }>`

- [ ] **Step 1: Write the failing tests.**
  - `creates four weekly trainer drafts and two consultant drafts`: clock 2027-01-06 10:00 local. Each period gets one `provider_lock` job with `nominal_due_at = deliver_after =` the Wednesday 18:00 local before it. A second run creates 0.
  - `a period whose lock reminder already passed gets a skipped job`: state `skipped`, reason `offset_passed`.
  - `missing anchor skips consultants only`: `errors` contains `CONFIGURATION_INCOMPLETE`, and trainer periods are created.
  - `no periods for a disabled provider`.
  - `nothing publishes before Friday 12:00`: clock at 11:59:59 → 0. At 12:00:00 → 1.
  - `publishes template windows clipped to branch hours`: the windows equal `effectiveDraftWindows` for that period. After `processOutbox`, every assigned trainee has a `slots_published_trainer` inbox row.
  - `no template publishes branch hours` (D139).
  - `cleared replace override publishes zero windows`: the state is still `published_locked`.
  - `booked time outside shrunk hours is published` (D154):
    - Set up a staff draft booking, then a special date that shrinks hours to exclude it.
    - After publishing, a window covers the booking, its `availability_window_id` is set and its `version` is unchanged.
    - Its `member_24h` job still emits through `emitDueReminders`.
  - `member can book only after publication`: member `GET /availability` shows no slots for that week before, and slots after. `POST /appointments` succeeds after.
  - `catches up after downtime`: two due periods of one trainer with the clock a week late. Both publish, oldest first, and `published_at` is the late time.
  - `a booking holding the period lock is included in the publication`:
    - Connection A runs `lock_booking_scope` on the period and inserts a draft booking without committing.
    - The publish starts.
    - A commits.
    - The publish completes and the booking is remapped.
  - `publishes across the spring-forward week`: the period starts 2027-03-28. `locks_at` is 2027-03-26 12:00 local (UTC+3). Windows on 2027-03-28 are 06:00–23:00 local, 17 h.
  - `disabled provider's draft still publishes`.
  - `a second pass is a no-op`: no new windows or events.
- [ ] **Step 2:** Run `pnpm exec supabase db reset; pnpm test:api -- worker-periods`. Expected: fail (module missing).
- [ ] **Step 3: Implement `periods.ts`.**
  - **materializePeriods:**
    - Reads each bookable provider profile of the scoped branch.
    - Inserts every missing start: `ON CONFLICT (provider_profile_id, starts_on) DO NOTHING`. An exclusion violation (23P01) skips that start.
    - Then, in one statement, inserts a `provider_lock` job for every draft period of the branch without one: `ON CONFLICT (period_id, kind) DO NOTHING`, and `skipped/offset_passed` when `lock_reminder_at < now`.
  - **publishDuePeriods:**
    - Selects up to `limit` draft periods with `locks_at <= now`, ordered by `locks_at, id`.
    - Per period, in its own transaction:
      1. `worker_lock_period` → skip unless draft.
      2. Read the clock.
      3. Read the template, override windows, branch hours and confirmed appointments of the period.
      4. Compute `publicationSnapshot(effectiveDraftWindows(…), booked)`.
      5. `worker_publish_period`.
    - A throw counts as `failed` and leaves the period due for the next pass.
- [ ] **Step 4:** Run `pnpm exec supabase db reset; pnpm test:api`. Expected: all pass.
- [ ] **Step 5:** Commit `feat(worker): materialize and publish availability periods`.

### Task 4: Provider lock reminder

**Files:**
- Modify: `apps/api/src/worker/reminders.ts` (`settle`), `apps/api/src/worker/handlers.ts` (`reminder.due`), `apps/api/src/worker/push.ts` (send-time recheck)
- Create, only if `reminder_jobs.reason_code` has a CHECK that lacks `locked`: `supabase/migrations/20261020000300_provider_lock_reason.sql`
- Test: `apps/api/test/worker-reminders.test.ts`, `worker-push.test.ts`

**Interfaces:**
- Consumes: Task 1's template; Task 2's `worker_lock_period`.
- Produces: `reminder.due` events with payload `{ job_id, period_id, kind: 'provider_lock' }`, `aggregate_kind 'availability_period'` and `dedup_key 'reminder:period:<period_id>:provider_lock'`.

- [ ] **Step 1: Write the failing tests.**
  - `provider lock reminder reaches the trainer on Wednesday 18:00`: the trainer gets one `provider_lock_reminder` inbox row whose Hebrew text matches Task 1. The member gets none.
  - `period already published → obsolete/locked`, with no notice.
  - `no reminder for a disabled provider`: the staff member is inactive or has no live trainer or consultant grant → no inbox row.
  - `push is skipped once the period locks`: an inbox row exists, the period is published before dispatch, and the push attempt ends `suppressed` with reason `period_locked`.
  - A `member_24h` job still behaves exactly as before (the existing tests stay green).
- [ ] **Step 2:** Run `pnpm test:api -- worker-reminders worker-push`. Expected: the new tests fail. Today `provider_lock` jobs become `obsolete/superseded`.
- [ ] **Step 3: Implement.**
  - **`settle`:** branches on `kind === 'provider_lock'`. It calls `worker_lock_period` and reads the clock. If the period is not draft, or `now >= locks_at`, the job becomes `obsolete/locked`. Otherwise it emits.
  - **Handler:** rechecks the same conditions. The recipient is the provider's staff member, who must be active and hold a live grant for the provider kind in that branch.
  - **`push.ts`:** gets the period recheck for `provider_lock_reminder`. Quiet hours do not apply, since 18:00 is outside them.
- [ ] **Step 4:** Run `pnpm exec supabase db reset; pnpm test:db; pnpm test:api`. Expected: all pass.
- [ ] **Step 5:** Commit `feat(worker): Wednesday provider lock reminder`.

### Task 5: Runner wiring, verification and handoff

**Files:**
- Modify: `apps/api/src/worker/main.ts`, `apps/api/test/worker-run.test.ts`
- Modify: `docs/pilot/DATA_MODEL_AND_API.md` (§4.4 implementation note), `docs/pilot/LAUNCH_READINESS.md`, `docs/STATUS.md`, `docs/WORKLOG.md`, `FILE_MANIFEST.json`

- [ ] **Step 1: Failing test.** `runOnce` reports a `periods` step that runs before `reminders`. A materialize failure does not stop publish or later steps.
- [ ] **Step 2: Implement.**
  - `StepName` gains `'periods'`.
  - The `periods` step runs `materializePeriods` then `publishDuePeriods`, and is counted like the other steps.
- [ ] **Step 3: Docs.**
  - **§4.4:** add a note naming the functions and the rulings below.
  - **LAUNCH_READINESS:** add a new blocker, "set `consultant_anchor_sunday` to the launch Sunday before launch; without it consultants get no periods". The worker-hosting blocker O16 now also covers publication.
  - **STATUS and WORKLOG:** add a handoff.
  - **Manifest:** regenerate with the manifest script.
- [ ] **Step 4: Full gate.** Run `pnpm exec supabase db reset; pnpm test; pnpm test:db; pnpm test:api; pnpm typecheck; pnpm worker --once`. Expected: everything passes, typecheck has 0 errors, and the worker exits 0.
- [ ] **Step 5:** Commit `feat(worker): run period publication each pass; docs handoff`.

## Rulings this plan makes

- **Horizon:** 28 days. Cost if wrong: one constant.
- **Lock reminder path:** it goes through the existing `reminder.due` path instead of a new event kind. Cost if wrong: one handler branch.
- **Window computation:** the windows are computed in TypeScript and validated in SQL, so the containment proof is still atomic. Cost if wrong: duplicating window logic in SQL later.
- **Remapping keeps the appointment version.** Otherwise plan 4 would mark every draft booking's reminders `superseded` at publication. Cost if wrong: a narrower trigger.
- **`publication_event_id` stays without an FK.** Cost if wrong: one later migration.
- **A disabled provider's existing draft still publishes.** ~~Its notices to trainees are still sent by the plan 4 handler. Cost if wrong: trainees get a "new times" notice for a provider who can't be booked.~~ Overturned in the final review: the cost named here is exactly what happened. The period still publishes (draft bookings need their windows), but the `availability.published` handler sends no notice when the provider is not bookable at handling time (same predicate as `materializeBranch`) or when the publication has zero windows; the event completes with no fan-out.

## Open Questions (not decided by this plan)

- The launch Sunday, which sets the consultant anchor (D147). The user confirmed on 2026-10-20 that the cycle is a fixed 14 days from a start Sunday they will name later, not one that restarts each month. Until they do, the anchor stays null.
- Period editing routes and screens: the provider-setup plan.

**Settled on 2026-10-20:** the user approved the Hebrew copy of `provider_lock_reminder` as written in Task 1.
