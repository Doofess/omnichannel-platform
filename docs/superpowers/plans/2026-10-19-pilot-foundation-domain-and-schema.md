# Pilot Foundation (Monorepo, Booking Domain, PostgreSQL Schema) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Produce the pnpm TypeScript monorepo with a tested, framework-independent `@omni/booking-domain` package and the complete pilot PostgreSQL schema (Supabase local), whose constraints, triggers and row-level security enforce the database-side invariants, proven by integration and concurrency tests.

**Architecture:** Pure domain rules (time zones, branch hours, funding order, reminder planning, period deadlines, notice) live in `packages/booking-domain` with no framework or database dependency. SQL migrations under `supabase/migrations` are the schema source of truth (D157: PostgreSQL constraints are the final guard; the API's Drizzle transactions come in plan 2). Database tests run with Vitest against the Supabase CLI local stack (D159), using unique synthetic tenants per test so they never truncate.

**Tech Stack:** Node 26, pnpm 12, TypeScript (strict), Vitest, `temporal-polyfill`, Supabase CLI local stack (PostgreSQL 17, `btree_gist`), `postgres` (postgres.js) driver in tests, GitHub Actions.

**Spec:** `docs/pilot/DATA_MODEL_AND_API.md` (§1 conventions, §2 tables, §2.4 funding, §3 invariants, §3.1 RLS, §4.4–4.5 periods/reminders, §6 error catalogue, §7.2 verification) together with `docs/DECISIONS.md` D090–D160. Where this plan says "as §2.x specifies", implement that table row's columns, checks, uniques and indexes exactly.

## Global Constraints

- Code lives in this repository: `apps/`, `packages/`, `supabase/`, `tests/` beside `docs/` (D156). This plan creates no `apps/*`.
- Synthetic data only: no real member, staff or gym data, names or phones in code, fixtures or tests. Test phones use `+97250000` followed by four digits. No secrets committed; `.env*` is git-ignored.
- Branch timezone is `Asia/Jerusalem`. Instants are `timestamptz`; local schedules use `date` and `time`. Intervals are half-open `[start,end)` (§1).
- Pilot branch regular hours (D150): Sunday–Thursday 06:00–23:00; Friday 07:00–17:00; Saturday 08:00–13:00 and 17:00–22:00. A special date replaces that date's regular hours; a closed special date has no windows (D151).
- An appointment fits branch hours only if its whole `[start,end)` lies inside **one** effective window of its start's local date (D153). An interval that crosses local midnight never fits. Branch-hour windows end no later than 23:59:59 (`time`'s `24:00` is rejected).
- Funding order (D132/D148/D135): eligible = remaining > 0 and (no expiry, or session-start local date ≤ `expires_on`); order by `expires_on` ascending with no-expiry last, then `purchased_at` ascending, then package UUID ascending. A tie on expiry where either `purchased_at` is null yields `POLICY_UNRESOLVED` (import order must not be guessed).
- Reminders (D108/D109/D127): nominal due = start − 24 h and start − 2 h as elapsed instants. Nominal strictly before "now" means `skipped`/`offset_passed`; equality is due now. A nominal local time in `[22:00,24:00)` or `[00:00,07:00)` is held to the next local 07:00. A held `deliver_after >= starts_at` means `dropped`/`quiet_hold_reaches_start`.
- Periods (D113/D125/D126/D147): start on a Sunday; weekly ends +7 local days and two-weekly +14, both exclusive. `locks_at` = preceding Friday 12:00 local and `lock_reminder_at` = preceding Wednesday 18:00 local, built from the local calendar, never by subtracting fixed UTC days. Two-weekly starts must be a multiple of 14 days from the branch's `consultant_anchor_sunday`; a null anchor is `CONFIGURATION_INCOMPLETE`. Edits are allowed only while now < `locks_at`.
- Trainer minimum notice is an integer 6–36 hours (D114) and applies to members only.
- Local wall times that do not exist or are ambiguous (DST transitions) are rejected with `INVALID_LOCAL_TIME`, never shifted silently (§6).
- Database triggers that reject a business rule raise `ERRCODE 'P0001'` with `MESSAGE` set to the exact §6 catalogue code (for example `MEMBER_INACTIVE`, `OUTSIDE_BRANCH_HOURS`, `PERIOD_LOCKED`). Internal integrity guards that only a bug can trip raise `MESSAGE 'LEDGER_MISMATCH'` or `'FUNDING_MISMATCH'`. Provider overlap stays SQLSTATE `23P01` (maps to `SLOT_UNAVAILABLE`).
- Application tables live in schema `app`, which is not exposed through the Supabase Data API. `anon` and `authenticated` have no privileges on it. No physical DELETE privilege is granted on any `app` table (§1 lifecycle).
- Migrations are SQL files named `supabase/migrations/<14-digit timestamp>_<name>.sql` and apply cleanly with `pnpm exec supabase db reset`.
- Every commit ends with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`; a worker may add its own trailer as well.

## Review Focus

1. **Triggers under RLS.** In production, writes come from the non-owner `app_api` role under RLS, not from the owner that most tests use. A booking insert by `app_api` with a correct transaction context must succeed, and one without context must fail closed. Test in Task 13: `api_role_can_book_with_context_and_fails_closed_without`.
2. **Pooled-connection context leak.** Context set with `set_config(..., true)` must not survive a commit on the same connection. Test in Task 13: `context_does_not_survive_commit_on_same_connection`.
3. **Shrunk hours must not block unrelated updates (D154).** After a manager shrinks the hours, cancelling an existing out-of-hours appointment or bumping its version must still succeed. Only a time change is re-checked. Test in Task 10: `cancel_after_hours_shrink_is_allowed`.
4. **Domain and SQL branch-hours divergence.** The TypeScript rule and `app.fits_branch_hours` must agree on every edge case: exact window bounds, the Saturday gap, closed special dates, midnight crossing and DST days. Test in Task 8: `sql_matches_domain_for_every_shared_case`, using the cases shared from Task 2.
5. **DST weeks.** Lock and reminder instants for the period that contains the October fall-back, and for the one after the March spring-forward, must come out at the correct local wall time. Tests in Task 5: `lock_instants_in_fall_back_week` and `lock_instants_in_spring_forward_week`. Matching CHECK test in Task 9: `period_lock_check_accepts_dst_week_values`.

---

## File Structure

```text
package.json                     # root scripts, packageManager, engines
pnpm-workspace.yaml              # packages/*, apps/*
tsconfig.base.json               # shared strict compiler options
vitest.config.ts                 # projects: domain, db
.nvmrc                           # 26
.github/workflows/ci.yml         # Task 14
packages/booking-domain/
  package.json  tsconfig.json
  src/index.ts                   # re-exports
  src/errors.ts                  # §6 catalogue → HTTP status, DomainError
  src/time.ts                    # zone conversion helpers (reject invalid/ambiguous)
  src/branch-hours.ts            # effective windows, containment (D150/D151/D153/D154)
  src/funding.ts                 # package selection (D132/D135/D148)
  src/reminders.ts               # member 24h/2h planning (D108/D109/D127)
  src/periods.ts                 # period schedule and lock (D113/D125/D126/D147)
  src/notice.ts                  # trainer notice (D114)
  src/overlap.ts                 # half-open overlap, member conflicts (D123/D130)
  test/*.test.ts
  test/cases/branch-hours-cases.ts   # shared with the SQL parity test
supabase/config.toml             # from `supabase init`
supabase/migrations/2026101900010{0..7}_*.sql
tests/integration/db/
  support/db.ts                  # connections, asApi, expectPgError
  support/fixtures.ts            # synthetic tenant builders
  *.test.ts
```

---

### Task 1: Monorepo scaffold and error catalogue

**Files:**
- Create: `package.json`, `pnpm-workspace.yaml`, `tsconfig.base.json`, `vitest.config.ts`, `.nvmrc`
- Modify: `.gitignore` (create if absent): `node_modules/`, `.env*`, `coverage/`, `supabase/.temp/`, `supabase/.branches/`, `*.tsbuildinfo`
- Create: `packages/booking-domain/package.json`, `packages/booking-domain/tsconfig.json`, `packages/booking-domain/src/index.ts`, `packages/booking-domain/src/errors.ts`
- Test: `packages/booking-domain/test/errors.test.ts`

**Interfaces:**
- Produces: `type ErrorCode` (union of every §6 code); `const ERROR_HTTP_STATUS: Readonly<Record<ErrorCode, number>>`; `class DomainError extends Error { readonly code: ErrorCode; constructor(code: ErrorCode, message?: string) }`. Package name `@omni/booking-domain`, with `exports: { ".": "./src/index.ts" }` (source-first; plan 2 and the apps compile it). Root scripts: `test` (`vitest run --project domain`), `test:db` (`vitest run --project db`), `typecheck` (`tsc -p packages/booking-domain/tsconfig.json`; Task 6 appends `&& tsc -p tests/integration/tsconfig.json`), `db:start` / `db:stop` / `db:reset` (`supabase start|stop|db reset`).

- [ ] **Step 1: Write the root files.** `package.json`: `"private": true`, `"packageManager": "pnpm@12.4.1"`, `"engines": { "node": ">=26" }`. `pnpm-workspace.yaml`: `packages: ["packages/*", "apps/*"]`. `tsconfig.base.json`: `strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `verbatimModuleSyntax`, `module`/`moduleResolution` `NodeNext`, `target` `ES2023`, `noEmit`. `vitest.config.ts` with `test.projects` = `{ name: 'domain', include: ['packages/*/test/**/*.test.ts'] }` and `{ name: 'db', include: ['tests/integration/db/**/*.test.ts'], fileParallelism: false, testTimeout: 30000 }`.

- [ ] **Step 2: Install tooling.** Run `pnpm add -Dw typescript vitest @types/node` and `pnpm add -D supabase postgres -w`. In `packages/booking-domain`, run `pnpm add temporal-polyfill`. Add `"@omni/booking-domain": "workspace:*"` to the root `devDependencies` so integration tests can import it, then run `pnpm install`. Commit `pnpm-lock.yaml`. Use the current stable versions at install time.

- [ ] **Step 3: Write the failing test** `packages/booking-domain/test/errors.test.ts`

```ts
import { describe, it, expect } from 'vitest';
import { ERROR_HTTP_STATUS, DomainError } from '../src/index.js';

describe('error catalogue (§6)', () => {
  it('maps representative codes to their HTTP status', () => {
    expect(ERROR_HTTP_STATUS.SLOT_UNAVAILABLE).toBe(409);
    expect(ERROR_HTTP_STATUS.OUTSIDE_BRANCH_HOURS).toBe(422);
    expect(ERROR_HTTP_STATUS.MEMBER_SELF_BOOKING_OVERLAP).toBe(409);
    expect(ERROR_HTTP_STATUS.APPOINTMENT_IN_PAST).toBe(409);
    expect(ERROR_HTTP_STATUS.OPERATION_EXPIRED).toBe(410);
    expect(ERROR_HTTP_STATUS.RATE_LIMITED).toBe(429);
    expect(ERROR_HTTP_STATUS.CONFIGURATION_INCOMPLETE).toBe(503);
    expect(ERROR_HTTP_STATUS.INVALID_LOCAL_TIME).toBe(400);
  });
  it('contains every §6 code exactly once', () => {
    expect(Object.keys(ERROR_HTTP_STATUS)).toHaveLength(68);
  });
  it('DomainError carries its code', () => {
    const e = new DomainError('NO_CREDIT');
    expect(e.code).toBe('NO_CREDIT');
    expect(e).toBeInstanceOf(Error);
  });
});
```

- [ ] **Step 4: Run it to make sure it fails.** Run `pnpm test`. Expected: FAIL, cannot resolve `../src/index.js`.

- [ ] **Step 5: Implement `errors.ts`.** Copy every code and status from the §6 table verbatim, one entry per code. The table has 68 codes; if your count differs, recount against §6 and correct the test's number, not the catalogue. Then export it from `index.ts`.

- [ ] **Step 6: Run** `pnpm test && pnpm typecheck`. Expected: PASS, no type errors.

- [ ] **Step 7: Commit:** `git add -A && git commit -m "build: scaffold pnpm monorepo and booking-domain error catalogue"`

---

### Task 2: Time helpers and branch hours

**Files:**
- Create: `packages/booking-domain/src/time.ts`, `packages/booking-domain/src/branch-hours.ts`, `packages/booking-domain/test/cases/branch-hours-cases.ts`
- Test: `packages/booking-domain/test/time.test.ts`, `packages/booking-domain/test/branch-hours.test.ts`

**Interfaces:**
- Consumes: `DomainError` (Task 1).
- Produces:
  - `const PILOT_TIME_ZONE = 'Asia/Jerusalem'`
  - `localInstant(date: Temporal.PlainDate, time: Temporal.PlainTime, timeZone: string): Temporal.Instant`. Throws `DomainError('INVALID_LOCAL_TIME')` for nonexistent or ambiguous wall times (use `disambiguation: 'reject'`, and also reject the ambiguous fall-back hour by comparing `'earlier'` with `'later'`).
  - `localDateOf(instant: Temporal.Instant, timeZone: string): Temporal.PlainDate`
  - `weekdaySun0(date: Temporal.PlainDate): number` (0 = Sunday, via `date.dayOfWeek % 7`)
  - `type LocalWindow = { start: Temporal.PlainTime; end: Temporal.PlainTime }`
  - `type RegularHoursRow = { weekday: number } & LocalWindow`
  - `type SpecialDate = { date: Temporal.PlainDate; closed: boolean; windows: LocalWindow[] }`
  - `effectiveWindows(date, regular: readonly RegularHoursRow[], specials: readonly SpecialDate[]): LocalWindow[]`
  - `fitsBranchHours(startsAt: Temporal.Instant, endsAt: Temporal.Instant, regular, specials, timeZone: string): boolean`
  - `isOutsideBranchHours(...)`: same parameters, the negation, for the D154 read flag.
  - `BRANCH_HOURS_CASES: readonly { name: string; startsAt: string; endsAt: string; special?: { date: string; closed: boolean; windows: [string, string][] }; expected: boolean }[]`, with ISO instants including offsets, evaluated against the D150 regular hours.
  - `PILOT_REGULAR_HOURS: readonly RegularHoursRow[]` (D150 values, exported from `test/cases` for tests only).

- [ ] **Step 1: Write the shared cases** in `test/cases/branch-hours-cases.ts`. At minimum include these (dates in November 2026, IST = UTC+2):
  - `sun 06:00-07:00 fits` → `2026-11-01T06:00+02:00`–`07:00+02:00`, true
  - `sun 22:00-23:00 fits exactly at close` → true
  - `sun 22:30-23:30 overruns close` → false
  - `sun 05:30-06:30 starts before open` → false
  - `sat 12:00-13:00 fits morning window` (2026-11-07) → true
  - `sat 12:30-13:30 spans the gap` → false
  - `sat 14:00-15:00 inside the gap` → false
  - `sat 17:00-18:00 fits evening window` → true
  - `fri 16:30-17:30 overruns friday close` (2026-11-06) → false
  - `crosses local midnight` `2026-11-01T23:30+02:00`–`2026-11-02T00:30+02:00` → false
  - `closed special date` 2026-11-02 closed → `10:00-11:00` false
  - `special date replaces regular` 2026-11-03 windows `[["10:00","14:00"]]`: `07:00-08:00` false, `10:00-11:00` true
  - `fall-back day` `2026-10-25T09:00+02:00`–`10:00+02:00` (Sunday, after the 02:00 change) → true
  - `day before fall-back` `2026-10-24T08:00+03:00`–`09:00+03:00` (Saturday morning) → true

- [ ] **Step 2: Write the failing tests.** In `time.test.ts`:
  - `localInstant(2026-11-01, 10:00, PILOT_TIME_ZONE)` equals `Temporal.Instant.from('2026-11-01T08:00Z')`.
  - The nonexistent `2027-03-26T02:30` throws `INVALID_LOCAL_TIME`.
  - The ambiguous `2026-10-25T01:30` throws `INVALID_LOCAL_TIME`.
  - `weekdaySun0(2026-11-01) === 0` and `weekdaySun0(2026-11-07) === 6`.

  In `branch-hours.test.ts`:
  - `it.each(BRANCH_HOURS_CASES)` asserts `fitsBranchHours(...) === expected` and `isOutsideBranchHours(...) === !expected`.
  - `effectiveWindows` for Saturday returns two windows in start order.

- [ ] **Step 3: Run** `pnpm test`. Expected: FAIL, the modules don't exist.

- [ ] **Step 4: Implement `time.ts` and `branch-hours.ts`.** Containment rule: compute the start's local date. If the end's local date differs, return false (note `[23:30, 00:30)` and an end at exactly 00:00 of the next date). Otherwise return true when some window satisfies `window.start <= localStart` and `localEnd <= window.end`.

- [ ] **Step 5: Run** `pnpm test && pnpm typecheck`. Expected: PASS.

- [ ] **Step 6: Commit:** `git commit -am "feat(domain): time-zone helpers and branch-hours containment (D150-D154)"`. Use `git add` for the new files first.

---

### Task 3: Funding package selection

**Files:**
- Create: `packages/booking-domain/src/funding.ts`
- Test: `packages/booking-domain/test/funding.test.ts`

**Interfaces:**
- Produces:
  - `type FundingPackage = { id: string; count: number; used: number; expiresOn: Temporal.PlainDate | null; purchasedAt: Temporal.Instant | null }`
  - `type FundingResult = { ok: true; packageId: string } | { ok: false; code: 'NO_CREDIT' | 'PACKAGE_EXPIRED' | 'POLICY_UNRESOLVED' }`
  - `selectFundingPackage(packages: readonly FundingPackage[], sessionStartLocalDate: Temporal.PlainDate): FundingResult`

- [ ] **Step 1: Write the failing tests.** Session date `2026-11-10`, with helper `pkg(id, {count, used, expiresOn, purchasedAt})`:
  - `earliest_expiry_first`: A expires 2026-12-31, B expires 2026-11-30 → `B`.
  - `no_expiry_last`: A has no expiry, B expires 2027-06-01 → `B`.
  - `inclusive_expiry_day` (D135): A expires `2026-11-10` → `A`. The same package with session date `2026-11-11` → `{ ok:false, code:'PACKAGE_EXPIRED' }`.
  - `older_purchase_breaks_equal_expiry` (D148): A and B both expire 2026-12-31; A purchased `2026-09-02T10:00Z`, B purchased `2026-09-01T10:00Z` → `B`.
  - `older_purchase_breaks_two_no_expiry` (D148): same, with both expiries null → the older one.
  - `uuid_breaks_identical_purchase_time`: ids `'00000000-0000-4000-8000-000000000002'` and `'…0001'`, same expiry and purchase instant → `'…0001'`.
  - `unknown_purchase_order_is_unresolved`: equal expiry, one `purchasedAt` null → `POLICY_UNRESOLVED`.
  - `null_purchase_without_tie_is_fine`: different expiries, one null `purchasedAt` → the earlier expiry.
  - `exhausted_packages_skipped`: A has `used === count` and an earlier expiry; B has credit → `B`.
  - `no_packages` → `NO_CREDIT`; all exhausted → `NO_CREDIT`.

- [ ] **Step 2: Run** `pnpm test`. Expected: FAIL.

- [ ] **Step 3: Implement `selectFundingPackage`.** Filter to `count - used > 0`. If none remain, return `NO_CREDIT`. Then filter to the date-eligible packages. If none remain, return `PACKAGE_EXPIRED`. Sort with the Global Constraints comparator. If the first two share an expiry (including both null) and either `purchasedAt` is null, return `POLICY_UNRESOLVED`. Otherwise return the first.

- [ ] **Step 4: Run** `pnpm test`. Expected: PASS.

- [ ] **Step 5: Commit:** `feat(domain): funding package selection (D132/D135/D148)`

---

### Task 4: Member reminder planning

**Files:**
- Create: `packages/booking-domain/src/reminders.ts`
- Test: `packages/booking-domain/test/reminders.test.ts`

**Interfaces:**
- Consumes: `localDateOf`, `localInstant` (Task 2).
- Produces:
  - `type ReminderKind = 'member_24h' | 'member_2h'`
  - `type ReminderPlan = { kind: ReminderKind; nominalDueAt: Temporal.Instant; deliverAfter: Temporal.Instant; state: 'scheduled' | 'skipped' | 'dropped'; reasonCode: null | 'offset_passed' | 'quiet_hold_reaches_start' }`
  - `planMemberReminders(startsAt: Temporal.Instant, now: Temporal.Instant, timeZone: string): [ReminderPlan, ReminderPlan]` (24 h first)

- [ ] **Step 1: Write the failing tests.** Use local helper `at('2026-11-10T06:30', tz)`. `now` defaults to `2026-11-01T12:00+02:00`.
  - `two_hour_held_to_start_is_dropped` (§4.5): start 06:30 → 2 h nominal 04:30, held to 07:00, so `dropped` / `quiet_hold_reaches_start`. The 24 h reminder: nominal 2026-11-09 06:30 is held to 2026-11-09 07:00, so `scheduled`, with `deliverAfter` at 07:00 local.
  - `hold_equal_to_start_is_dropped`: start 07:00 → 2 h nominal 05:00, held to 07:00 = start, so `dropped`.
  - `held_before_start_is_scheduled`: start 08:00 → 2 h `deliverAfter` = 07:00 local, `scheduled`.
  - `late_evening_hold_moves_to_next_morning`: start `2026-11-11T00:30` → 2 h nominal 2026-11-10 22:30, held to 2026-11-11 07:00, which is ≥ start, so `dropped`. The 24 h reminder: nominal 2026-11-10 00:30 is held to 2026-11-10 07:00, so `scheduled`.
  - `daytime_not_held`: start 2026-11-10 15:00 → both `deliverAfter === nominalDueAt`.
  - `passed_offsets_skipped`: now `2026-11-10T08:00`, start `09:00` → both `skipped` / `offset_passed`.
  - `equality_is_due_now`: now equals the 2 h nominal (start 12:00, now 10:00) → 2 h `scheduled`.
  - `elapsed_24h_across_fall_back`: start `2026-10-25T10:00+02:00` → 24 h nominal equals `2026-10-24T11:00+03:00` (elapsed, not wall-clock).

- [ ] **Step 2: Run** `pnpm test`. Expected: FAIL.

- [ ] **Step 3: Implement.** Order of checks: offset-passed first, then quiet hold, then the drop comparison. Build the next local 07:00 with `localInstant` on the nominal's local date (time < 07:00) or the following date (time ≥ 22:00), never with `+9h`.

- [ ] **Step 4: Run** `pnpm test`. Expected: PASS.

- [ ] **Step 5: Commit:** `feat(domain): member reminder planning with quiet hours (D108/D109/D127)`

---

### Task 5: Periods, notice and overlap

**Files:**
- Create: `packages/booking-domain/src/periods.ts`, `src/notice.ts`, `src/overlap.ts`
- Test: `packages/booking-domain/test/periods.test.ts`, `test/notice.test.ts`, `test/overlap.test.ts`

**Interfaces:**
- Produces:
  - `type PeriodKind = 'weekly' | 'two_weekly'`
  - `periodSchedule(input: { startsOn: Temporal.PlainDate; kind: PeriodKind; anchorSunday: Temporal.PlainDate | null; timeZone: string }): { startsOn; endsOn: Temporal.PlainDate; locksAt: Temporal.Instant; lockReminderAt: Temporal.Instant }`. Throws `DomainError('INVALID_REQUEST')` if the start isn't a Sunday or isn't congruent with the anchor. Throws `DomainError('CONFIGURATION_INCOMPLETE')` for `two_weekly` with a null anchor.
  - `isPeriodEditable(locksAt: Temporal.Instant, now: Temporal.Instant): boolean`
  - `isValidNoticeHours(hours: number): boolean`
  - `meetsMemberNotice(startsAt: Temporal.Instant, now: Temporal.Instant, minNoticeHours: number): boolean`
  - `type TimedAppointment = { id: string; startsAt: Temporal.Instant; endsAt: Temporal.Instant; status: 'confirmed' | 'cancelled' }`
  - `intervalsOverlap(aStart, aEnd, bStart, bEnd): boolean` (half-open)
  - `memberConflicts(existing: readonly TimedAppointment[], startsAt, endsAt): string[]` (ids of confirmed overlaps, input order)

- [ ] **Step 1: Write the failing tests.**
  - `weekly_schedule`: startsOn 2026-11-01 → endsOn 2026-11-08, `locksAt` `2026-10-30T10:00Z`, `lockReminderAt` `2026-10-28T16:00Z`.
  - `lock_instants_in_fall_back_week`: startsOn 2026-10-25 → `locksAt` `2026-10-23T09:00Z`, `lockReminderAt` `2026-10-21T15:00Z`.
  - `lock_instants_in_spring_forward_week`: startsOn 2027-03-28 → `locksAt` `2027-03-26T09:00Z` (Friday 12:00 IDT, the day DST starts), `lockReminderAt` `2027-03-24T16:00Z`.
  - `two_weekly_congruent`: anchor 2026-11-01, startsOn 2026-11-15 → endsOn 2026-11-29. startsOn 2026-11-08 throws `INVALID_REQUEST`. A null anchor throws `CONFIGURATION_INCOMPLETE`. A Monday start throws `INVALID_REQUEST`.
  - `editable_until_lock`: one second before `locksAt` → true; exactly at `locksAt` → false.
  - Notice: `isValidNoticeHours` is true for 6 and 36 and false for 5, 37 and 6.5. `meetsMemberNotice(start, start − 6h, 6)` is true; at `start − 6h + 1s` it is false.
  - Overlap: `[10,11)` vs `[11,12)` → false; `[10,11)` vs `[10:30,11:30)` → true. `memberConflicts` ignores cancelled rows and returns overlapping confirmed ids.

- [ ] **Step 2: Run** `pnpm test`. Expected: FAIL.

- [ ] **Step 3: Implement.** `locksAt = localInstant(startsOn.subtract({days:2}), 12:00)`; `lockReminderAt = localInstant(startsOn.subtract({days:4}), 18:00)`. Export everything from `index.ts`.

- [ ] **Step 4: Run** `pnpm test && pnpm typecheck`. Expected: PASS.

- [ ] **Step 5: Commit:** `feat(domain): period deadlines, trainer notice and overlap (D113/D114/D125/D126/D130)`

---

### Task 6: Supabase local stack, foundation migration and DB test harness

Prerequisite: Docker Desktop is running. If `pnpm db:start` cannot reach Docker, stop and ask the user to start it.

**Files:**
- Create: `supabase/config.toml` (via `pnpm exec supabase init`; set `project_id = "omnichannel-platform"`; leave `[api] schemas` as `["public", "graphql_public"]` so `app` stays unexposed; set `[db.seed] enabled = false`)
- Create: `supabase/migrations/20261019000100_foundation.sql`
- Create: `tests/integration/tsconfig.json` (extends `../../tsconfig.base.json`, includes `**/*.ts`), `tests/integration/db/support/db.ts`, `tests/integration/db/support/fixtures.ts`
- Test: `tests/integration/db/foundation.test.ts`

**Interfaces:**
- Produces (SQL):
  - Extension `btree_gist` in schema `extensions`; schema `app`; `REVOKE ALL ON SCHEMA app FROM PUBLIC, anon, authenticated`.
  - Role `app_api` with `NOLOGIN NOBYPASSRLS NOINHERIT`, created idempotently. Grant `app_api TO postgres` so tests can `SET ROLE`.
  - `app.touch_version()`: a BEFORE UPDATE trigger that sets `updated_at = now()` and `version = OLD.version + 1`.
  - `app.deny_change()`: a BEFORE UPDATE OR DELETE trigger for append-only tables that raises `'APPEND_ONLY'`.
  - `app.raise_rule(code text)`: a helper that raises `P0001` with message `code`.
  - Tables `organizations`, `branches` and `branch_pilot_settings` as §2.1/§2.2 specify. Add `UNIQUE(organization_id, id)` and, on branches, `UNIQUE(organization_id, id)` plus the composite FK. Add CHECK `timezone = 'Asia/Jerusalem'`, an E.164 CHECK `~ '^\+[1-9][0-9]{1,14}$'`, and a Sunday CHECK on `consultant_anchor_sunday`.
- Produces (TS, `support/db.ts`):
  - `DATABASE_URL` defaults to `postgresql://postgres:postgres@127.0.0.1:54322/postgres`.
  - `owner: postgres.Sql` (shared, `max: 10`)
  - `connect(): postgres.Sql` (a fresh single connection for concurrency tests)
  - `asApi<T>(ctx: { orgId: string; branchId: string; accountId?: string }, fn: (tx: postgres.TransactionSql) => Promise<T>): Promise<T>`: begins a transaction, runs `SET LOCAL ROLE app_api`, then `set_config('app.org_id'|'app.branch_id'|'app.account_id', value, true)`.
  - `asApiRaw<T>(fn)`: like `asApi` but only runs `SET LOCAL ROLE app_api` (used by Task 13).
  - `expectRule(p: Promise<unknown>, message: string)`: asserts SQLSTATE `P0001` and that exact message.
  - `expectSqlState(p, state: string)`
- Produces (TS, `support/fixtures.ts`): `seedBranch(): Promise<{ orgId: string; branchId: string }>`. It creates a fresh org, a branch (`name_he 'סניף בדיקה'`, WhatsApp `+972500000001`) and its `branch_pilot_settings` row, with random UUIDs. Later tasks add builders to this file.
- A Vitest `globalSetup` for the `db` project (`tests/integration/db/support/global-setup.ts`) runs `select 1` and, on failure, throws `"Local database unreachable: run pnpm db:start (needs Docker Desktop)"`.

- [ ] **Step 1: Initialize and start.** Run `pnpm exec supabase init` and edit `config.toml` as above. Then run `pnpm db:start`. Expected: the CLI prints the local DB URL on port 54322.

- [ ] **Step 2: Write the failing test** `foundation.test.ts`:
  - `app_schema_not_exposed`: `has_schema_privilege('anon','app','USAGE')` and the same for `authenticated` are false.
  - `api_role_is_safe`: `select rolbypassrls, rolcanlogin from pg_roles where rolname='app_api'` returns `{false,false}`.
  - `version_trigger`: inserting an organization, then `update ... set name=...`, yields `version = 2` and `updated_at >= created_at`.
  - `branch_rejects_non_pilot_timezone`: inserting a branch with `'Europe/Berlin'` fails with SQLSTATE `23514`.
  - `anchor_must_be_sunday`: setting `consultant_anchor_sunday = '2026-11-02'` fails with `23514`.

- [ ] **Step 3: Run** `pnpm test:db`. Expected: FAIL, the tables and role don't exist.

- [ ] **Step 4: Write the migration**, then run `pnpm db:reset`. Expected: the migration applies without errors.

- [ ] **Step 5: Run** `pnpm test:db`. Expected: PASS.

- [ ] **Step 6: Commit:** `feat(db): supabase local stack, app schema foundation and test harness (D159)`

---

### Task 7: Identity and admission tables

**Files:**
- Create: `supabase/migrations/20261019000200_identity.sql`
- Modify: `tests/integration/db/support/fixtures.ts`, adding `seedAccount(): Promise<string>` (inserts `auth.users(id, email)` with `test+<uuid>@example.invalid`, then `app.app_accounts`) and `seedMember(b, opts?: { active?: boolean; phone?: string }): Promise<{ customerId: string; memberId: string }>`
- Test: `tests/integration/db/identity.test.ts`

**Interfaces:**
- Produces: tables `app_accounts`, `session_access`, `auth_flow_contexts`, `account_auth_methods`, `customers`, `member_records`, `phone_registry`, `member_auth_bindings`, `admission_events` and `recovery_requests`, exactly as §2.1 specifies. Notes:
  - `app_accounts.id` references `auth.users(id) ON DELETE RESTRICT`.
  - `phone_registry` has the deferred composite FK to `member_records(organization_id, branch_id, id, phone_e164)`. Add that `UNIQUE` on `member_records`.
  - `member_auth_bindings` gets partial uniques `WHERE revoked_at IS NULL`.
  - `admission_events` gets the `app.deny_change()` trigger.
  - `recovery_requests` gets a partial unique `(member_id) WHERE state IN ('pending_revocation','awaiting_verification')`.
  - Mutable tables get `app.touch_version()`.

- [ ] **Step 1: Write the failing tests:**
  - `phone_unique_per_branch`: two members in the same branch with the same phone → `23505`. The same phone in a second branch → succeeds.
  - `e164_enforced`: phone `'0501234567'` → `23514`.
  - `one_live_binding_per_member_and_account`: a second unrevoked binding for the same member (different account) → `23505`. After setting `revoked_at` on the first, a new binding succeeds.
  - `registry_phone_must_match_member` (deferred FK): inserting a registry row whose phone differs from the member's fails at `COMMIT` with `23503`.
  - `admission_events_append_only`: an update → `P0001` with message `APPEND_ONLY`.
  - `verified_phone_columns_both_or_neither`: `app_accounts` with `verified_phone_e164` set and `phone_verified_at` null → `23514`.

- [ ] **Step 2: Run** `pnpm test:db`. Expected: FAIL.

- [ ] **Step 3: Write the migration.** Then `pnpm db:reset`.

- [ ] **Step 4: Run** `pnpm test:db`. Expected: PASS.

- [ ] **Step 5: Commit:** `feat(db): identity and admission tables (D091-D097)`

---

### Task 8: Staff, catalog, branch hours and `app.fits_branch_hours`

**Files:**
- Create: `supabase/migrations/20261019000300_staff_catalog_hours.sql`
- Modify: `fixtures.ts`, adding:
  - `seedRegularHours(b)`: inserts the D150 rows.
  - `seedProvider(b, kind: 'trainer' | 'consultant'): Promise<{ staffId: string; profileId: string }>`: creates `staff_members`, an active role grant and a `provider_profiles` row.
  - `seedType(b, kind, minutes = 60): Promise<string>`.
- Test: `tests/integration/db/hours.test.ts`

**Interfaces:**
- Consumes: `BRANCH_HOURS_CASES` from `packages/booking-domain/test/cases/branch-hours-cases.ts` (import by relative path).
- Produces:
  - Tables `staff_members`, `staff_role_grants`, `provider_profiles`, `trainer_settings`, `appointment_types`, `branch_opening_hours`, `branch_special_hours` and `branch_special_hour_windows`, as §2.2/§2.3 specify.
  - `CREATE TYPE app.timerange AS RANGE (subtype = time)`.
  - Window non-overlap via `EXCLUDE USING gist (branch_id WITH =, weekday WITH =, app.timerange(local_start, local_end) WITH &&)`, and the analogue keyed by `special_hours_id`.
  - `CHECK (local_start < local_end AND local_end <= '23:59:59')` on every window table.
  - `trainer_settings` gets `CHECK (min_notice_hours BETWEEN 6 AND 36)`.
  - A deferred constraint trigger on `branch_special_hours` and its windows: closed ⇒ zero windows; not closed ⇒ at least one.
  - `app.fits_branch_hours(p_org uuid, p_branch uuid, p_starts timestamptz, p_ends timestamptz) RETURNS boolean`, `STABLE`, `SECURITY INVOKER`, `search_path = ''`. It uses the branch's `timezone`, uses that date's special row if one exists (closed → false), and otherwise uses the regular weekday rows. The rule is the same as Task 2, including false when the local end date differs from the local start date.

- [ ] **Step 1: Write the failing tests:**
  - `sql_matches_domain_for_every_shared_case`: for each case, seed a fresh branch with regular hours and the case's `special` rows, then assert `app.fits_branch_hours(...) === expected`.
  - `overlapping_regular_windows_rejected`: a Sunday `10:00-12:00` alongside the seeded `06:00-23:00` → `23P01`.
  - `closed_special_with_window_rejected_at_commit` → `P0001`.
  - `open_special_without_windows_rejected_at_commit` → `P0001`.
  - `notice_range`: `min_notice_hours = 5` → `23514`; 36 → succeeds.
  - `window_end_24_rejected`: `local_end = '24:00'` → `23514`.

- [ ] **Step 2: Run** `pnpm test:db`. Expected: FAIL.

- [ ] **Step 3: Write the migration.** Then `pnpm db:reset`.

- [ ] **Step 4: Run** `pnpm test:db`. Expected: PASS.

- [ ] **Step 5: Commit:** `feat(db): staff, catalog, branch hours and SQL containment parity (D099/D137/D150-D153)`

---

### Task 9: Availability tables

**Files:**
- Create: `supabase/migrations/20261019000400_availability.sql`
- Modify: `fixtures.ts`, adding `seedPeriod(b, profileId, startsOn: string, opts?: { kind?: 'weekly' | 'two_weekly'; state?: 'draft' | 'published_locked' }): Promise<string>`. It computes `locks_at` and `lock_reminder_at` with `periodSchedule` from `@omni/booking-domain`.
- Test: `tests/integration/db/availability.test.ts`

**Interfaces:**
- Produces:
  - Tables `availability_templates`, `availability_template_windows`, `availability_periods`, `availability_override_windows` and `published_availability_windows`, as §2.3 specifies.
  - `availability_periods` CHECKs: `extract(dow from starts_on) = 0`; `ends_on = starts_on + 7` (weekly) or `+ 14` (two_weekly); `locks_at = ((starts_on - 2) + time '12:00') AT TIME ZONE 'Asia/Jerusalem'`; `lock_reminder_at = ((starts_on - 4) + time '18:00') AT TIME ZONE 'Asia/Jerusalem'`. If PostgreSQL rejects these expressions as non-immutable, enforce the same equalities in a BEFORE INSERT OR UPDATE trigger instead, raising `INVALID_LOCAL_TIME`.
  - `EXCLUDE USING gist (provider_profile_id WITH =, daterange(starts_on, ends_on) WITH &&)`.
  - Two-weekly anchor congruence, checked by a BEFORE INSERT trigger reading `branch_pilot_settings` (null anchor → `CONFIGURATION_INCOMPLETE`; not congruent → `INVALID_REQUEST`).
  - `published_availability_windows.open_range` generated `tstzrange(starts_at, ends_at, '[)')`, with `EXCLUDE (period_id WITH =, open_range WITH &&)` and the `app.deny_change()` trigger.
  - `app.guard_period_edit()`: a trigger on `availability_override_windows` (INSERT/DELETE) and on `availability_periods` (UPDATE of `override_mode`). It raises `PERIOD_LOCKED` when the parent is `published_locked` or `clock_timestamp() >= locks_at`.
  - Template window `day_offset` range `0..6` (weekly) or `0..13` (two_weekly), checked by trigger against the parent template.

- [ ] **Step 1: Write the failing tests:**
  - `period_must_start_sunday` → `23514`.
  - `period_lock_check_accepts_dst_week_values`: periods starting 2026-10-25 and 2027-03-28 with the Task 5 instants insert successfully; `locks_at` one hour off → `23514` (or `P0001 INVALID_LOCAL_TIME` with the trigger fallback).
  - `overlapping_periods_rejected` → `23P01`.
  - `two_weekly_needs_anchor`: a null anchor → `CONFIGURATION_INCOMPLETE`; anchor 2026-11-01 with start 2026-11-08 → `INVALID_REQUEST`.
  - `override_edit_after_lock_rejected`: a period starting 2026-01-04 (lock in the past) → inserting an override window raises `PERIOD_LOCKED`. A period starting 2027-01-03 → succeeds.
  - `published_windows_immutable_and_non_overlapping` → `23P01` on overlap, `APPEND_ONLY` on update.

- [ ] **Step 2: Run** `pnpm test:db`. Expected: FAIL.

- [ ] **Step 3: Write the migration.** Then `pnpm db:reset`.

- [ ] **Step 4: Run** `pnpm test:db`. Expected: PASS.

- [ ] **Step 5: Commit:** `feat(db): availability periods, lock guard and published windows (D106/D112/D125/D129)`

---

### Task 10: Assignments, packages, ledger and appointments

**Files:**
- Create: `supabase/migrations/20261019000500_appointments_credits.sql`
- Modify: `fixtures.ts`, adding:
  - `seedPackage(b, memberId, opts: { count: number; expiresOn?: string; purchasedAt?: string }): Promise<string>`: inserts the package plus its `opening` ledger entry in one transaction.
  - `bookTrainerSession(sql, b, args: { memberId; staffId; profileId; typeId; periodId; packageId; startsAt: string; minutes: number; accountId }): Promise<string>`: in one transaction it inserts the appointment, increments `used` with `WHERE used < count`, and inserts the `consume` ledger row.
  - `bookConsultantMeeting(...)`, which has no funding.
- Test: `tests/integration/db/appointments.test.ts`

**Interfaces:**
- Produces:
  - Tables `trainer_assignments`, `workout_packages`, `credit_overrides`, `credit_ledger`, `appointments` and `appointment_events`, as §2.4 specifies. Notes:
    - `appointments.slot` is generated as `tstzrange(starts_at, ends_at, '[)')`, with `EXCLUDE USING gist (provider_staff_id WITH =, slot WITH &&) WHERE (status = 'confirmed')`. No member exclusion.
    - CHECK `duration_minutes * interval '1 minute' = ends_at - starts_at`.
    - `trainer_assignments` gets `EXCLUDE USING gist (member_id WITH =, tstzrange(valid_from, valid_until, '[)') WITH &&)`.
    - `credit_ledger` gets: a partial unique `(appointment_id) WHERE entry_kind IN ('consume','override_consume')`; a unique `reverses_entry_id`; a unique `(package_id) WHERE entry_kind='opening'`; per-kind CHECKs on delta and on which references are set (§2.4); and `app.deny_change()`.
    - The `credit_overrides.appointment_id` FK is `DEFERRABLE INITIALLY DEFERRED`.
  - `app.check_member_active()`: BEFORE INSERT on `appointments`; raises `MEMBER_INACTIVE` unless the member row exists and is active (D098).
  - `app.check_branch_hours()`: BEFORE INSERT, or BEFORE UPDATE when `starts_at`, `ends_at` or `provider_staff_id` changes, on `status = 'confirmed'` rows. Raises `OUTSIDE_BRANCH_HOURS` unless `app.fits_branch_hours` is true (D153). It does not fire on cancellation or on updates to other columns (D154).
  - `app.check_package_ledger()`: a deferred constraint trigger on `workout_packages` (INSERT/UPDATE) and `credit_ledger` (INSERT). It checks `used = #consume − #return`, `count − used = Σ delta`, and that an opening entry exists, raising `LEDGER_MISMATCH` otherwise.
  - `app.check_appointment_funding()`: a deferred constraint trigger on `appointments` INSERT. A `trainer_session` needs exactly one `consume` or `override_consume` entry; a `consultant_meeting` needs none. Otherwise it raises `FUNDING_MISMATCH`.
  - `app.appointment_outside_branch_hours(a app.appointments) RETURNS boolean`: false when cancelled, otherwise `NOT app.fits_branch_hours(...)` (the D154 derived flag).

- [ ] **Step 1: Write the failing tests:**
  - `provider_overlap_rejected`: two confirmed `[10:00,11:00)` and `[10:30,11:30)` bookings for the same staff → `23P01`.
  - `adjacent_slots_allowed`: `[10,11)` and `[11,12)` both commit.
  - `cancelled_frees_slot`: cancel the first booking, then book the same slot again → succeeds.
  - `cross_branch_provider_conflict`: the same staff member holds a provider profile in two branches of one org, with overlapping bookings → `23P01`.
  - `different_providers_same_member_allowed` (D123): two overlapping bookings for one member with different trainers both commit at the database layer.
  - `inactive_member_blocked`: `seedMember({active:false})` → `MEMBER_INACTIVE`.
  - `outside_hours_blocked`: Saturday 14:00–15:00 → `OUTSIDE_BRANCH_HOURS`. Moving a valid booking into the gap → `OUTSIDE_BRANCH_HOURS`, and the row still has its original times.
  - `cancel_after_hours_shrink_is_allowed` (Review Focus 3):
    1. Book Sunday 21:00–22:00.
    2. Add a special date for that Sunday with window `06:00-20:00`.
    3. `app.appointment_outside_branch_hours` returns true.
    4. Updating `cancel_reason` alone succeeds, and cancelling succeeds.
    5. After cancelling, the flag is false.
  - `unfunded_trainer_session_rejected_at_commit`: an appointment without a ledger entry → `FUNDING_MISMATCH` at commit.
  - `ledger_must_match_package`: a `consume` without incrementing `used` → `LEDGER_MISMATCH` at commit.
  - `single_return_per_consume`: a second `return` reversing the same consume → `23505`.
  - `used_never_exceeds_count`: `update workout_packages set used = count + 1` → `23514`.
  - `one_current_assignment`: two open assignments for one member → `23P01`.

- [ ] **Step 2: Run** `pnpm test:db`. Expected: FAIL.

- [ ] **Step 3: Write the migration.** Then `pnpm db:reset`.

- [ ] **Step 4: Run** `pnpm test:db`. Expected: PASS.

- [ ] **Step 5: Commit:** `feat(db): appointments, credits and booking guards (D098/D101/D106/D123/D142/D153/D154)`

---

### Task 11: Concurrency proofs

**Files:**
- Test: `tests/integration/db/concurrency.test.ts` (uses `connect()` for two independent sessions)

**Interfaces:**
- Consumes: the Task 10 fixtures; `connect()`.

- [ ] **Step 1: Write the tests** (§4.1/§4.3/§7.2). Each opens two connections, `begin`s both, interleaves statements explicitly, then commits:
  - `concurrent_same_provider_one_wins`: A and B each insert an overlapping booking for one provider with different members and different packages. B blocks on A's exclusion check until A commits. B then gets `23P01`, B's package `used` is unchanged, and B's ledger has no consume.
  - `last_credit_race`: a package with count 1; two transactions book distinct free slots using the guarded increment `UPDATE ... SET used = used + 1 WHERE id = $1 AND used < count RETURNING id`. Exactly one returns a row; the other affects 0 rows and rolls back. The final state is `used = 1` and one consume.
  - `overlapping_self_move_succeeds`: booking A at `[10:00,11:00)` updated in place to `[10:30,11:30)` → commits, version 2.
  - `conflicting_move_rolls_back`: A at `[10,11)`, B at `[11,12)` for the same provider. Moving A to `[10:30,11:30)` → `23P01`. After rollback, A is still `[10,11)` with its original version and ledger.
  - `move_vs_cancel_race`: transaction 1 cancels B while transaction 2 moves A into B's slot. Whichever order the commits land in, there's never more than one confirmed row in the slot. Assert the final count is ≤ 1 and no error other than `23P01`.
  - `concurrent_returns_single`: two transactions each insert a `return` reversing the same consume → exactly one commits; the other gets `23505`.

- [ ] **Step 2: Run** `pnpm test:db -- concurrency`. Expected: PASS, since the earlier migrations implement the guards. If any test fails, treat it as a migration bug and fix the migration rather than the test.

- [ ] **Step 3: Commit:** `test(db): concurrency proofs for exclusion, last credit and moves (§4.1/§4.3)`

---

### Task 12: Notifications, operations, import and audit tables

**Files:**
- Create: `supabase/migrations/20261019000600_ops_notifications_import.sql`
- Test: `tests/integration/db/ops.test.ts`

**Interfaces:**
- Produces: tables `outbox_events`, `reminder_jobs`, `notification_inbox`, `device_push_tokens`, `push_attempts`, `api_operations`, `audit_log`, `import_batches`, `import_rows` and `import_source_links`, as §2.5 specifies, with every unique, partial index and exactly-one CHECK listed there. `audit_log` gets `app.deny_change()`.

- [ ] **Step 1: Write the failing tests:**
  - `outbox_dedup`: the same `(org, branch, dedup_key)` twice → `23505`.
  - `reminder_job_unique_per_version`: the same `(appointment_id, appointment_version, kind)` → `23505`. `kind = 'provider_lock'` with an `appointment_id` and no `period_id` → `23514`.
  - `inbox_exactly_one_recipient`: both or neither recipient set → `23514`.
  - `operation_key_unique`: the same `(request_principal_id, operation_kind, idempotency_key)` → `23505`.
  - `import_source_link_unique`: the same `(org, branch, source_system, external_member_key)` → `23505`.
  - `audit_append_only` → `APPEND_ONLY`.

- [ ] **Step 2: Run** `pnpm test:db`. Expected: FAIL.

- [ ] **Step 3: Write the migration.** Then `pnpm db:reset`.

- [ ] **Step 4: Run** `pnpm test:db`. Expected: PASS.

- [ ] **Step 5: Commit:** `feat(db): outbox, reminders, inbox, devices, operations, audit and import tables`

---

### Task 13: Row-level security and API role grants

Scope: tenant, branch and account isolation for `app_api`, plus grants. Per-actor role predicates (the §3.1 actor table) need the API's verified actor context and belong to plan 2.

**Files:**
- Create: `supabase/migrations/20261019000700_rls.sql`
- Test: `tests/integration/db/rls.test.ts`

**Interfaces:**
- Produces:
  - `app.ctx_org()`, `app.ctx_branch()` and `app.ctx_account()`: `STABLE` SQL functions returning `nullif(current_setting('app.<name>', true), '')::uuid`.
  - `ENABLE` and `FORCE ROW LEVEL SECURITY` on every `app` table.
  - Policies for `app_api`, choosing per table:
    - Branch-scoped tables (those with `branch_id`): `organization_id = app.ctx_org() AND branch_id = app.ctx_branch()`.
    - Organization-scoped tables (`organizations` via `id`, `branches`, `customers`, `staff_members`, `trainer_settings`): `organization_id = app.ctx_org()`.
    - Account-scoped tables (`app_accounts` via `id`, `session_access`, `account_auth_methods`, `auth_flow_contexts`, `device_push_tokens`, `push_attempts` via `recipient_account_id`, and `api_operations`): `account_id = app.ctx_account()`.
    - Each policy uses `USING` plus `WITH CHECK` for INSERT and UPDATE.
  - Grants: `USAGE ON SCHEMA app`. `SELECT, INSERT, UPDATE` on mutable tables. `SELECT, INSERT` only on append-only tables (`admission_events`, `credit_ledger`, `appointment_events`, `audit_log`, `published_availability_windows`). `EXECUTE` on the `app.*` functions. No `DELETE` and no `TRUNCATE`.

- [ ] **Step 1: Write the failing tests:**
  - `no_context_sees_nothing`: `asApi` with no `set_config`, selecting from `app.appointments` → 0 rows. This needs a variant `asApiRaw` that only sets the role.
  - `cross_org_isolation`: seed orgs A and B, each with a booking. With A's context, B's rows are invisible, and inserting a row carrying B's `organization_id` → `42501`.
  - `cross_branch_isolation`: same as above with two branches in one org.
  - `account_isolation`: with account X's context, `app_accounts` returns only X.
  - `no_delete_privilege`: `delete from app.appointments` as `app_api` → `42501`.
  - `api_role_can_book_with_context_and_fails_closed_without` (Review Focus 1): `bookTrainerSession` run inside `asApi` with full context commits, with the triggers reading hours, member and ledger under RLS. The same booking with only the role set fails, with `MEMBER_INACTIVE` (member invisible) or `42501`.
  - `context_does_not_survive_commit_on_same_connection` (Review Focus 2): on one `connect()` connection, run `begin; set_config('app.org_id', X, true); commit;` then `select current_setting('app.org_id', true)`, which returns `''` or null.

- [ ] **Step 2: Run** `pnpm test:db`. Expected: FAIL.

- [ ] **Step 3: Write the migration**, giving fixtures that run as owner the same behavior as before. Then run `pnpm db:reset`.

- [ ] **Step 4: Run** `pnpm test:db && pnpm test`. Expected: all PASS, with the earlier tasks' tests still green.

- [ ] **Step 5: Commit:** `feat(db): row-level security and app_api grants (§3.1)`

---

### Task 14: Continuous integration and handoff docs

**Files:**
- Create: `.github/workflows/ci.yml`
- Modify: `README.md` (add a "Development" section: prerequisites Node 26, pnpm, Docker Desktop; commands `pnpm install`, `pnpm test`, `pnpm db:start`, `pnpm db:reset`, `pnpm test:db`)
- Modify: `docs/STATUS.md`, `docs/WORKLOG.md` (handoff), `FILE_MANIFEST.json` (regenerate with the existing script: CRLF, case-insensitive sort, `indent=2`, `ensure_ascii=False`)

- [ ] **Step 1: Write `ci.yml`.** It triggers on push and pull request. Steps:
  1. `actions/checkout`
  2. `pnpm/action-setup`
  3. `actions/setup-node` with `node-version-file: .nvmrc` and `cache: pnpm`
  4. `pnpm install --frozen-lockfile`
  5. `pnpm typecheck`
  6. `pnpm test`
  7. `supabase/setup-cli` with `version: 2.121.0`
  8. `supabase db start`
  9. `pnpm test:db`

  Pin each action to its current major version.

- [ ] **Step 2: Verify locally.** Run `pnpm install --frozen-lockfile && pnpm typecheck && pnpm test && pnpm db:reset && pnpm test:db`. Expected: everything passes. Quote the summary lines in the WORKLOG entry.

- [ ] **Step 3: Update the docs and the manifest**, then commit: `chore: CI workflow, development setup and plan-1 handoff`.

- [ ] **Step 4: Push the branch and open a PR to `main`.** Confirm that the CI run is green before merging.
