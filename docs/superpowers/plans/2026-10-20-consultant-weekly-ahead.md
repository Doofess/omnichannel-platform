# Consultant Weekly-Ahead Periods Implementation Plan (Plan 6)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace consultants' anchored two-week periods with weekly periods that lock one week earlier than trainers' periods, so consultants set availability two weeks ahead and no launch-date anchor is needed (D183).

**Architecture:**
- The period kind stays derived from the provider kind, 1:1. The value `two_weekly` becomes `weekly_ahead`: still Sunday to Saturday, but it locks on Friday 12:00 nine days before the start (trainers: two days) and its lock reminder is the Wednesday 18:00 eleven days before (trainers: four days).
- One domain function (`periodSchedule`) and one set of SQL CHECKs carry the offsets. The anchor column, its trigger and every anchor branch are removed.
- Every period is seven days long, so day offsets are 0–6 everywhere and the 14-day code paths go.

**Tech Stack:** Unchanged (plan 5 stack). No new dependencies.

**Spec:**
- `docs/DECISIONS.md` D183 (this change), which replaces the two-week parts of D106, D125 and D147. Still binding: D113 (Sunday start), D125 (Friday 12:00 lock, auto-publish), D126 (Wednesday 18:00 reminder), D139, D154.
- `docs/pilot/DATA_MODEL_AND_API.md` §4.4: the algorithm is unchanged except step 1 (which periods exist and when they lock).

## Global Constraints

- **Carried forward:** the Global Constraints of plans 2–5 still apply. That means synthetic data only, no secrets in Git, `SECURITY DEFINER` rules (`SET search_path = ''`, EXECUTE revoked from PUBLIC), the worker policy naming `<table>_worker_<cmd>`, Supabase CLI and Docker CLI only, and the attribution trailers.
- **Migration numbering:** `20261020000400_consultant_weekly_ahead.sql`, after `20261020000300`.
- **Local time:** all local-time logic goes through `@omni/booking-domain` in `Asia/Jerusalem`. Never use `Date` arithmetic or fixed offsets.
- **Exact offsets (D183):**
  - `weekly`: `ends_on = starts_on + 7`; `locks_at` = (`starts_on − 2`) 12:00 local; `lock_reminder_at` = (`starts_on − 4`) 18:00 local.
  - `weekly_ahead`: `ends_on = starts_on + 7`; `locks_at` = (`starts_on − 9`) 12:00 local; `lock_reminder_at` = (`starts_on − 11`) 18:00 local.
- **Kind mapping:** trainer → `weekly`, consultant → `weekly_ahead`. This applies to periods and templates.
- **No silent data conversion:** the migration raises if any `two_weekly` period or template exists. Nothing has been launched, so none should exist. A non-empty database is a person's call, not the migration's.
- **Copy:** `provider_lock_reminder` keeps the user-approved weekly wording for both kinds. The `period_kind` argument and the two-weeks variant are removed.

## Review Focus

1. **DST at a nine-day lead.** Consultant week 2027-04-04 locks Friday 2027-03-26 (the spring-forward day) at 12:00 UTC+3 = `2027-03-26T09:00:00Z`; its reminder is Wednesday 2027-03-24 18:00 UTC+2 = `2027-03-24T16:00:00Z`. Consultant week 2026-11-01 locks `2026-10-23T09:00:00Z` (UTC+3) with reminder `2026-10-21T15:00:00Z`, while its windows are UTC+2. → Task 1 `periodSchedule` cases and Task 2 `period_lock_check_accepts_dst_week_values`.
2. **The first worker run inside the lead.** A consultant week whose lock has already passed is never created, even though the same Sunday's trainer week is. → Task 3, test `creates four trainer drafts and three consultant drafts`.
3. **One Friday publishes two different Sundays.** On Friday F at 12:00 the trainer week starting F+2 and the consultant week starting F+9 publish. Neither publishes early, and each notifies its own audience. → Task 3, test `one Friday publishes the trainer week after it and the consultant week after that`.
4. **Leftover two-week rows.** The migration refuses to run, so a 14-day period never ends up mislabelled as a 7-day one. → Task 2 Step 3, item 1: a one-time `DO` block. The reviewer reads it; there is no unit test, because the block cannot be tested after the migration has run.
5. **Reminder wording at a long lead.** On Wednesday, a consultant reads that a week starting more than a week later locks this Friday. The body names both dates. → Task 1, render test `weekly_ahead_reminder_names_both_dates`.

---

### Task 1: Domain schedule, materialization and copy (no DB)

**Files:**
- Modify: `packages/booking-domain/src/periods.ts`, `packages/booking-domain/src/messages.ts`
- Test: `packages/booking-domain/test/periods.test.ts`, `availability.test.ts`, `messages.test.ts`

**Interfaces:**
- Produces:
  - `type PeriodKind = 'weekly' | 'weekly_ahead'`
  - `periodKindFor(providerKind: 'trainer' | 'consultant'): PeriodKind`
  - `periodSchedule(input: { startsOn: Temporal.PlainDate; kind: PeriodKind; timeZone: string }): { startsOn; endsOn; locksAt; lockReminderAt }`. The `anchorSunday` parameter is removed.
  - `periodStartsToMaterialize(input: { today: Temporal.PlainDate; horizonDays: number }): Temporal.PlainDate[]`: every Sunday strictly after `today` up to `today + horizonDays` inclusive. `kind` and `anchorSunday` are removed.
  - Template `provider_lock_reminder` args: `{ period_start: Temporal.Instant; locks_at: Temporal.Instant }`.
  - `CONFIGURATION_INCOMPLETE` stays in `errors.ts`, because spec §4.4 step 6 still uses it for missing configuration.

- [ ] **Step 1: Write the failing tests (replace the two-weekly and anchor cases).**
  - `periodSchedule`:
    - `weekly` 2027-01-10 → ends 2027-01-17, locks `2027-01-08T10:00:00Z`, reminder `2027-01-06T16:00:00Z`.
    - `weekly_ahead` 2027-01-17 → ends 2027-01-24, locks `2027-01-08T10:00:00Z`, reminder `2027-01-06T16:00:00Z`.
    - `weekly_ahead` 2027-04-04 → locks `2027-03-26T09:00:00Z`, reminder `2027-03-24T16:00:00Z`.
    - `weekly_ahead` 2026-11-01 → locks `2026-10-23T09:00:00Z`, reminder `2026-10-21T15:00:00Z`.
    - A non-Sunday start still throws `INVALID_REQUEST`.
  - `periodKindFor('trainer') === 'weekly'` and `periodKindFor('consultant') === 'weekly_ahead'`.
  - `periodStartsToMaterialize({ today: 2027-01-06, horizonDays: 28 })` → `[2027-01-10, 2027-01-17, 2027-01-24, 2027-01-31]`. If today is Sunday 2027-01-10, that Sunday is excluded.
  - `availability.test.ts`: delete `a two-weekly period reaches day offset 7 and beyond`.
  - `messages.test.ts`: delete `he_two_weekly` and `en_two_weekly`. Drop `period_kind` from the fixture args. Add `weekly_ahead_reminder_names_both_dates`: with `period_start` 2027-01-17 and `locks_at` 2027-01-08 12:00 local, the Hebrew body is exactly `הזמינות שלך לשבוע שמתחיל ב-17/01 תינעל ותפורסם ב-08/01 בשעה 12:00. אפשר לעדכן אותה עד אז.` and the English body is exactly `Your availability for the week starting 17/01 locks and is published on 08/01 at 12:00. You can change it until then.`
- [ ] **Step 2:** Run `pnpm test`. Expected: the new cases fail (`weekly_ahead` unknown, `periodKindFor` missing, args mismatch).
- [ ] **Step 3: Implement.**
  - `periodSchedule` takes a lead of `kind === 'weekly_ahead' ? 7 : 0` days on top of the −2 and −4 offsets.
  - `endsOn` is always +7.
  - Remove the anchor code and the `period_kind` arg kind in `messages.ts`.
- [ ] **Step 4:** Run `pnpm test` and `pnpm exec tsc -p packages/booking-domain/tsconfig.json`. Expected: domain tests pass. Callers in `apps/api` and `tests/integration` will not typecheck until Tasks 2–3; that is expected here.
- [ ] **Step 5:** Commit `feat(domain): consultant periods are weekly and lock a week earlier (D183)`.

### Task 2: Migration and DB tests

**Files:**
- Create: `supabase/migrations/20261020000400_consultant_weekly_ahead.sql`
- Modify: `tests/integration/db/support/fixtures.ts` (remove `setAnchor`; `seedPeriod` uses `periodKindFor` and the new `periodSchedule`; `opts.kind` becomes `PeriodKind`)
- Test: `tests/integration/db/availability.test.ts`, `hardening.test.ts`, `rls.test.ts`, `foundation.test.ts`, and the `setAnchor` callers `appointments.test.ts`, `hardening3.test.ts`, `review-fixes.test.ts`, `period-publication.test.ts`

**Interfaces:**
- Consumes: Task 1's `periodKindFor`, `periodSchedule`, `PeriodKind`.
- Produces:
  - `availability_periods.period_kind` and `availability_templates.period_kind` take `('weekly','weekly_ahead')`.
  - The CHECKs below.
  - `app.check_period_kind()` maps consultant → `weekly_ahead`.
  - `branch_pilot_settings.consultant_anchor_sunday` is dropped.

- [ ] **Step 1: Write the failing DB tests.** Rewrite the anchor and two-weekly tests in place, keeping their file locations:
  - `consultant_periods_are_weekly_ahead`, replacing `trainer_periods_weekly_consultant_periods_two_weekly`: a consultant `weekly` period is rejected with `INVALID_REQUEST`, and a `weekly_ahead` one is accepted.
  - `period_lock_check_accepts_dst_week_values`: add the two `weekly_ahead` DST rows from Review Focus 1. Both insert, and a `weekly_ahead` row carrying `weekly` lock values is rejected (23514).
  - `override_offset_must_fit_period_kind` and `template_window_offset_by_kind`: day offset 7 is rejected for both kinds.
  - Delete `two_weekly_needs_anchor`, the H4 anchor test, the anchor half of `rls.test.ts:1042` (keep its kind half), the anchor-is-Sunday case in `foundation.test.ts`, and every `setAnchor` call.
  - The leftover-row guard (Step 3, item 1) is a one-time `DO` block. After the migration has run there is nothing left to test, so the guard is not unit-tested. It is checked by reading it and by `db reset` passing on an empty database (Review Focus 4).
- [ ] **Step 2:** Run `pnpm exec supabase db reset; pnpm test:db`. Expected: the new and rewritten tests fail.
- [ ] **Step 3: Write the migration, in this order:**
  1. The guard: `RAISE EXCEPTION ... 'two_weekly rows exist'` if any period or template has `period_kind = 'two_weekly'`.
  2. Drop the anchor triggers (`availability_periods_anchor_*`), `app.check_period_anchor()`, and the `consultant_anchor_sunday` column with its CHECK.
  3. Replace the kind CHECKs on both tables with `IN ('weekly','weekly_ahead')`.
  4. Replace `availability_periods_ends_on_check` with `ends_on = starts_on + 7`.
  5. Replace `availability_periods_locks_at_check` with `locks_at = ((starts_on - CASE period_kind WHEN 'weekly_ahead' THEN 9 ELSE 2 END) + time '12:00') AT TIME ZONE 'Asia/Jerusalem'`.
  6. Replace `availability_periods_lock_reminder_at_check` the same way with 11/4 and 18:00.
  7. Set both `day_offset` CHECKs to `BETWEEN 0 AND 6`. Drop `check_window_offset()` and `check_kind_change_offsets()` with their triggers, since the CHECKs now cover them.
  8. `CREATE OR REPLACE app.check_period_kind()`, keeping its `FOR SHARE OF pp` and `SECURITY DEFINER`, with mapping `WHEN 'trainer' THEN 'weekly' ELSE 'weekly_ahead'`.
- [ ] **Step 4:** Run `pnpm exec supabase db reset; pnpm test:db`. Expected: all pass.
- [ ] **Step 5:** Commit `feat(db): weekly_ahead consultant periods, drop the cycle anchor (D183)`.

### Task 3: Worker and API

**Files:**
- Modify:
  - `apps/api/src/worker/periods.ts`: use `periodKindFor`, drop the anchor read and the `CONFIGURATION_INCOMPLETE` branch.
  - `apps/api/src/worker/handlers.ts` `providerLockDue`: drop `period_kind` from the query and args.
  - `apps/api/src/worker/main.ts`: update the comments at `:40` and `:87`.
  - `apps/api/test/support/booking.ts`: remove `setAnchor(SUNDAY)` and the anchor comment; `addTemplate` takes `PeriodKind`.
- Test: `apps/api/test/worker-periods.test.ts`, `worker-run.test.ts`, `worker-reminders.test.ts`

**Interfaces:**
- Consumes: Task 1 (`periodKindFor`, `periodSchedule`, `periodStartsToMaterialize`); Task 2 schema.
- Produces: `MaterializeResult` keeps its shape. `errors` no longer receives `CONFIGURATION_INCOMPLETE` from the anchor.

- [ ] **Step 1: Write the failing tests.**
  - `creates four trainer drafts and three consultant drafts`, replacing the four-and-two test:
    - Clock Wednesday 2027-01-06 10:00 local. Trainer starts are 01-10, 01-17, 01-24 and 01-31. Consultant starts are 01-17, 01-24 and 01-31; 01-10 is skipped because its lock 01-01 has passed.
    - Every period has `ends_on = starts_on + 7`.
    - The consultant 01-17 job's `deliver_after` is `2027-01-06T16:00:00Z`, still scheduled.
    - A second run creates 0.
  - `one Friday publishes the trainer week after it and the consultant week after that`:
    - Use real-clock dates that are already due: trainer week 2026-01-04 and consultant week 2026-01-11, both locking `2026-01-02T10:00:00Z`.
    - At `2026-01-02T09:59:59Z` → 0. At `2026-01-02T10:00:00Z` → 2.
    - After `processOutbox`, there is a `slots_published_trainer` row for the trainee and a `slots_published_consultant` row for the receptionist.
  - Delete `a missing consultant anchor skips consultants only`. In `worker-run.test.ts`, replace the `CONFIGURATION_INCOMPLETE` note cases with a runOnce whose periods step has no notes.
  - Change the `two_weekly` template in the move/publication test (`:656`) to `weekly_ahead` with offsets in 0–6.
  - `worker-reminders.test.ts:397`: drop `period_kind` from the expected args. Add a consultant `weekly_ahead` lock reminder emitted at its Wednesday 18:00 that renders the Task 1 body.
- [ ] **Step 2:** Run `pnpm exec supabase db reset; pnpm test:api -- worker-periods worker-run worker-reminders`. Expected: the new tests fail.
- [ ] **Step 3:** Implement the file changes above.
- [ ] **Step 4:** Run `pnpm exec supabase db reset; pnpm test; pnpm test:db; pnpm test:api; pnpm typecheck`. Expected: all pass, typecheck 0.
- [ ] **Step 5:** Commit `feat(worker): materialize weekly_ahead consultant periods (D183)`.

### Task 4: Docs, launch checklist, final gate

**Files:**
- Modify:
  - `docs/pilot/DATA_MODEL_AND_API.md`: `:23` and `:87` enum; `:66` drop the anchor column; `:88` offsets 0–6; §4.4 step 1 and the note at `:228`; `:427` "computes kind/end/lock/reminder from role"; `:444` pilot-settings without the anchor, plus lead days per kind; the `:546` test-matrix row.
  - `docs/pilot/LAUNCH_READINESS.md`: O17 is marked retired by D183. Add a line to O16: start the worker at least 16 days before members start booking. A consultant week is created only while its lock is ahead, so the first bookable consultant week starts 9–15 days after the worker's first run (trainers: 2–8 days).
  - `docs/STATUS.md`, `docs/WORKLOG.md`: a handoff entry.
  - `docs/PERMISSIONS.md:17`: if it says two-weekly.
  - `FILE_MANIFEST.json`: same convention as plan 5. Working-tree sha256 and bytes, CRLF file, and only the changed entries in the diff.
- [ ] **Step 1:** Run `grep -rn "two_weekly\|two-weekly\|consultant_anchor\|anchorSunday\|setAnchor" --include=*.ts --include=*.sql --include=*.md . | grep -v node_modules | grep -v docs/superpowers/plans | grep -v DECISIONS.md`. Expected: only historical migrations (000400 and earlier) and DECISIONS history.
- [ ] **Step 2:** Run the full gate: `pnpm exec supabase db reset; pnpm test; pnpm test:db; pnpm test:api; pnpm typecheck`, then `pnpm worker --once` with the local worker URL. Expected: everything passes, the worker exits 0, and its periods line has no `CONFIGURATION_INCOMPLETE` note.
- [ ] **Step 3:** Commit `docs: consultant weekly-ahead periods; retire O17 (D183)`.

## Rulings this plan makes

- **Kind value:** a new value `weekly_ahead` replaces `two_weekly`; no separate lead-time column. The kind is already 1:1 with the provider kind. Cost if wrong: one more migration if the lead ever needs to vary per provider.
- **Leftover rows:** the migration raises on existing `two_weekly` rows rather than converting them. Cost if wrong: a manual cleanup before deploying, if a hosted database has drafts.
- **Horizon:** stays 28 days for both kinds, so the farthest consultant week can be edited for about 19 days before it locks. Cost if wrong: one constant.
- **`CONFIGURATION_INCOMPLETE`:** stays in the error table for other configuration gaps (§4.4 step 6). Cost if wrong: an unused code.
- **Day-offset triggers:** dropped in favour of plain CHECKs, since every period is seven days. Cost if wrong: re-adding them if a longer period kind returns.
