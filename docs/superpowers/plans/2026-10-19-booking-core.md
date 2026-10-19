# Booking Core Implementation Plan (Plan 3)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The booking endpoints of §5.4: members self-book their assigned trainer, staff book, move, change duration and cancel appointments with correct credit handling, and everyone reads exactly the appointments, calendar and availability their role allows.

**Architecture:**
- Each mutation runs the TypeScript domain rules inside the one request transaction that `runIdempotent` opens under `withActor` (D157). No booking logic lives in SQL functions. Postgres stays the final guard: the provider exclusion constraint, branch-hours and availability triggers, the ledger checks and RLS.
- New pure functions in `@omni/booking-domain` compute effective availability, offered start times and edit permissions. The API loads rows, calls them, and writes.
- RLS is widened only where a role legitimately writes during booking (member self-book, trainer/member credit consumption). Each widening comes with a guard trigger that pins what that role may change.
- Every committed mutation also inserts one `appointment_events` row and one `outbox_events` row in the same transaction. Delivery, reminders and inbox are the notifications plan; nothing here sends anything.

**Tech Stack:** The plan 2 stack unchanged (Hono 4.13.13, drizzle-orm 0.45.4, postgres 3.4.9, zod 4.6.7, temporal-polyfill 1.0.6, Vitest 5, Supabase CLI 2.121.0). No new dependencies.

**Spec:**
- `docs/DECISIONS.md` D098–D142, D147–D154, D157 and D166–D169 (plan 3 scope, staff step-up phone, duration edits, 30-minute grid).
- `docs/pilot/DATA_MODEL_AND_API.md` §3.1 (actor matrix), §4.1–§4.3 (book, cancel, move sequences), §5.2 (`Appointment`, `CreateAppointment`, `MoveAppointment`, `Availability`, `Type`), §5.4 (endpoints) and §6 (errors).
- Plan 2 ledger rulings carried forward: consultants booking trainer sessions need read-back of the row they created; receptionists see all consultant meetings; consultants see only their own meetings.

## Global Constraints

- Everything in plan 2's Global Constraints still applies (synthetic data, no secrets, `/api/v1`, envelopes, `Cache-Control`, migration rules, `SECURITY DEFINER` rules, CLI only, attribution trailer).
- Migrations are numbered after `20261019002300`.
- Instants on the wire are ISO strings with offset. All local-date logic uses `Asia/Jerusalem` through `@omni/booking-domain` `time.ts`; never `Date` arithmetic.
- Offered start times are on a 30-minute local grid (:00, :30), D169. A start that is off-grid is `INVALID_REQUEST` with `field_errors.starts_at = "off_grid"` for every actor.
- Members book only: their current assigned trainer, a `trainer_session` type, inside a **published** window, at least the trainer's `min_notice_hours` ahead, no overlap with their own confirmed appointments (`MEMBER_SELF_BOOKING_OVERLAP`, no bypass), funded by a package (no override). Inactive members are `MEMBER_INACTIVE` (D098).
- Staff may book draft effective availability (D129); staff overlaps with the member's other appointments need an acknowledgment token (D123); provider overlap is always blocked (exclusion → `SLOT_UNAVAILABLE`).
- Who may do what (§3.1, D100–D105, D122, D133, D136, D141, D168):
  - book trainer session: member (self), trainer (own current trainee), consultant, manager.
  - book consultant meeting: receptionist, manager. Consultants **cannot create** consultant meetings (D122).
  - move: trainer own session (incl. D136 hand-off to another trainer's published open slot); receptionist, manager and that meeting's consultant for consultant meetings; manager all.
  - duration: the appointment's own provider and managers (D168).
  - cancel: trainer own trainee session (credit choice required); receptionist, manager, that meeting's consultant for consultant meetings (credit fields forbidden); manager trainer sessions (credit choice, default yes).
  - after the original start: manager only, audited; everyone else `APPOINTMENT_IN_PAST` (D141).
  - members never move, cancel or change duration: `FORBIDDEN`.
- Funding (D132/D135/D138/D142/D148): `selectFundingPackage` picks the package; expiry inclusive on the Asia/Jerusalem start date; moves keep the original funding even if now expired or member inactive; cancel returns to the source package even if expired; override funding is reversed with `override_return` and never returns a workout.
- Duration: default from the type; staff may pass `duration_minutes` (positive multiple of 15, at most 240); members may not.
- Responses never include another member's name to a member, never return `organization_id`, and never expose override reasons to members.
- `FUNDING_MISMATCH` and `LEDGER_MISMATCH` become `INTERNAL_ERROR` (500) with an alarm log line, like `SMS_CHALLENGE_IMMUTABLE` (they mean the API wrote inconsistent rows).

## Review Focus

1. **Two requests racing for the last workout or the same slot.** Expect exactly one success; the loser gets `NO_CREDIT` or `SLOT_UNAVAILABLE` and leaves no package increment, ledger row, event or outbox row. Owner: Task 5.
2. **A member probing other members' data through availability, calendar or detail.** Expect free windows only (no names, no other appointment ids) and `NOT_FOUND` for others' appointments. Owner: Tasks 4 and 5.
3. **Move or cancel replayed with a new key after the first succeeded.** Expect `VERSION_CONFLICT` or `APPOINTMENT_CANCELLED` and never a second credit return. Owner: Tasks 6 and 7.
4. **Bookings around DST changes and at midnight.** A slot whose local time does not exist is never offered; a session ending after local midnight follows the start date's branch hours (`OUTSIDE_BRANCH_HOURS`). Owner: Tasks 3 and 5.
5. **A trainer reassigned away from a member mid-flow.** The old trainer still reads sessions that stayed with them (D133) but can no longer book, move, change or cancel them: retained read never confers edit power (§4.2 step 2, plan 2 `appointments_update` requires the current assignment). Owner: Tasks 5–7.

---

### Task 1: Booking write permissions (RLS + guards) and internal error codes

**Files:**
- Create: `supabase/migrations/20261019002400_booking_rls.sql`, `tests/integration/db/booking-rls.test.ts`
- Modify: `apps/api/src/http/problem.ts` (internal guard set), `apps/api/test/problem.test.ts`

**Interfaces:**
- Produces helper `app.actor_assigned_trainer() → uuid` (SECURITY DEFINER, `search_path=''`): the current member actor's live assigned trainer staff id, or null; checks `actor_session_ok()` and `ctx_role()='member'`.
- Policy changes (drop and recreate the named policies; keep every other predicate):
  - `appointments_insert`: add the member branch `ctx_role()='member' AND member_id = actor_member_id() AND kind='trainer_session' AND provider_staff_id = actor_assigned_trainer() AND created_by_role='member'`. Staff branch: consultant may insert only `kind='trainer_session'`; receptionist only `kind='consultant_meeting'`; trainer only trainer sessions for `actor_trains_member(member_id)` with `provider_staff_id = actor_staff_id()` (a D136 hand-off is a move, Task 7, never an insert).
  - `appointments_select`: add `created_by_staff_id = actor_staff_id()` for consultants (read-back of trainer sessions they booked).
  - `appointments_update`: members never; trainer only rows where `provider_staff_id = actor_staff_id()` (USING) and after update either still own provider or a hand-off (WITH CHECK allows any provider with an enabled trainer profile in the branch); consultant only own consultant meetings; receptionist only consultant meetings; manager all. WITH CHECK keeps `member_id`, `kind`, `branch_id` unchanged via a guard trigger (below).
  - `workout_packages_update`: also allow member (own `member_id`) and trainer (`actor_trains_member(member_id)`); receptionists lose package update entirely (D103).
  - `appointment_events_insert` and `outbox_events_insert`: allow the actor to insert rows only for an appointment it may insert or update under the appointment policies (`aggregate_kind='appointment'` for outbox), with `organization_id`/`branch_id` = context.
  - CHECK constraints: if `appointments.created_by_role`, `credit_ledger.actor_role` or `appointment_events`/`outbox_events` actor columns do not accept `member` (or require a staff id for every role), extend them so a member self-book with null staff id is valid; report what changed.
  - `credit_ledger_insert`: rows only for `appointment_id` the actor may insert/update under the appointment policies; member only `entry_kind='consume'`; trainer `consume|return`; `override_*` manager only.
- Guard triggers (`SECURITY INVOKER`, `search_path=''`, raise `P0001 FORBIDDEN`):
  - `app.guard_package_booking_update()` BEFORE UPDATE on `workout_packages`: when `ctx_role()` is `trainer`, only `used` may change and only by ±1; when `member`, only `used` and only by +1 (members never return credit).
  - `app.guard_appointment_identity()` BEFORE UPDATE on `appointments`: `member_id`, `kind`, `branch_id`, `organization_id`, `created_by_*` never change for any API role.
- `problem.ts`: add `FUNDING_MISMATCH` and `LEDGER_MISMATCH` to `INTERNAL_GUARDS`.

- [ ] **Step 1: Write failing DB tests** in `booking-rls.test.ts` (each through `asApi` with the matching actor):
  - `member inserts own trainer session with assigned trainer` succeeds; `with another trainer`, `for another member`, `a consultant_meeting` each fail with 42501.
  - `receptionist cannot insert a trainer session`; `consultant cannot insert a consultant meeting`.
  - `consultant reads back the trainer session it booked`.
  - `member bumps own package used by 1` succeeds; `member changes count` and `used by 2` raise `FORBIDDEN`; `member bumps another member's package` matches no row.
  - `trainer cannot update another trainer's appointment`; `nobody changes member_id or kind` (`FORBIDDEN`).
  - `member cannot insert override_consume ledger rows`; `member decrements used → FORBIDDEN`; `receptionist updates a package → 42501 or no row`.
  - `a full member self-book transaction as asApi(memberActor) inserts appointment, package +1, consume ledger, appointment_events and outbox_events rows and commits` (so Task 5 cannot hit an RLS or CHECK wall).
  - API `problem.test.ts`: `LEDGER_MISMATCH → 500 INTERNAL_ERROR`, `FUNDING_MISMATCH → 500`.
- [ ] **Step 2: Run** `pnpm test:db -- booking-rls` and `pnpm exec vitest run --project api problem`; expect FAIL.
- [ ] **Step 3: Write the migration and the `problem.ts` change.**
- [ ] **Step 4: Run** `pnpm exec supabase db reset && pnpm test:db && pnpm test:api`; expect PASS, with no existing test weakened.
- [ ] **Step 5: Commit** `feat(db): booking write permissions and guards`.

### Task 2: Staff step-up only to the recorded staff phone (D167)

**Files:**
- Create: `supabase/migrations/20261019002500_staff_phone.sql`
- Modify: `apps/api/src/routes/staff.ts`, `apps/api/test/staff-step-up.test.ts`, `tests/integration/db/support/fixtures.ts` (`seedStaff`, `seedStaffActor`, `seedVerifiedActor` record a phone)
- Modify: `packages/booking-domain/src/errors.ts`, `packages/booking-domain/test/errors.test.ts`, `docs/pilot/DATA_MODEL_AND_API.md` §6

**Interfaces:**
- `staff_members.phone_e164 text NULL` with the E.164 check used by `phone_registry`. Nullable now; staff administration (a later plan) makes it required on create.
- The migration backfills `phone_e164` from the linked account's `verified_phone_e164` for every existing staff row (pilot has no live staff yet; this keeps the seeded first manager, D094, able to step up). Until staff administration exists, a staff phone is recorded by the operator with a one-line SQL `update app.staff_members set phone_e164 = ... where id = ...` run as the owner; Task 9 writes this step into WORKLOG and LAUNCH_READINESS O10.
- New code `STAFF_PHONE_MISMATCH: 403`.
- Step-up issue reads the staff phone of the acting staff member and the account's `verified_phone_e164`. Null staff phone or a mismatch → 403 `STAFF_PHONE_MISMATCH` before any SMS is sent. The SMS goes to the staff phone. `app.complete_staff_step_up` re-checks the same equality after the challenge (CREATE OR REPLACE in this migration).

- [ ] **Step 1: Failing tests:** `migration backfill copies the account's verified phone to existing staff`; `step-up with no recorded staff phone → 403 STAFF_PHONE_MISMATCH, no SMS sent`; `verified phone differs from staff phone → 403, no SMS`; `matching phone → 201 and verify → 200`; DB: `complete_staff_step_up refuses when the staff phone changed after issue`.
- [ ] **Step 2: Run** `pnpm exec vitest run --project api staff-step-up`; expect FAIL.
- [ ] **Step 3: Implement**; update the code count test and §6 row.
- [ ] **Step 4: Run** `pnpm test && pnpm test:db && pnpm test:api`; expect PASS.
- [ ] **Step 5: Commit** `feat: staff step-up only to the manager-recorded staff phone (D167)`.

### Task 3: Domain — effective availability, offered starts and edit permissions

**Files:**
- Create: `packages/booking-domain/src/availability.ts`, `packages/booking-domain/src/permissions.ts`, `packages/booking-domain/test/availability.test.ts`, `packages/booking-domain/test/permissions.test.ts`
- Modify: `packages/booking-domain/src/index.ts`

**Interfaces (all Temporal, no I/O):**
- `type Window = { startsAt: Instant; endsAt: Instant; periodId: string; periodVersion: number; state: 'draft' | 'published_locked'; windowId: string | null }`
- `effectiveDraftWindows(input: { period: { id; version; startsOn: PlainDate; endsOn: PlainDate; overrideMode: 'inherit' | 'replace' }; templateWindows: LocalWindow[] | null; overrideWindows: LocalWindow[]; regular: RegularHoursRow[]; specials: SpecialDate[]; timeZone }): Window[]` — `replace` uses override windows, `inherit` uses the template, and no template means branch hours (D139/D147). Every window is clipped to that date's effective branch hours (D153); nonexistent or ambiguous local times are dropped, never shifted.
- `freeWindows(windows: Window[], busy: { startsAt: Instant; endsAt: Instant }[]): Window[]` — subtract the provider's confirmed appointments (half-open).
- `offeredStarts(free: Window[], durationMinutes: number, opts: { now: Instant; minNoticeHours: number | null; gridMinutes: 30; timeZone }): { startsAt: Instant; window: Window }[]` — starts on the local :00/:30 grid whose whole duration fits one free window and that meet notice when `minNoticeHours` is non-null.
- `type Actor = { role: 'member'|'trainer'|'consultant'|'receptionist'|'manager'; staffId: string | null; memberId: string | null; trainsMember: boolean }`
- `type ApptFacts = { kind: 'trainer_session'|'consultant_meeting'; providerStaffId: string; memberId: string; status: 'confirmed'|'cancelled'; startsAt: Instant }`
- `allowedActions(actor: Actor, appt: ApptFacts, now: Instant): ('move'|'duration'|'cancel'|'contact'|'prepared_reminder')[]` — encodes the Global Constraints matrix and D141; `contact` only for the member's own, `prepared_reminder` only for the trainer's own trainee session.
- `assertCan(action, actor, appt, now): void` — throws `DomainError('FORBIDDEN')`, or `APPOINTMENT_IN_PAST` when the action would be allowed before the start, or `APPOINTMENT_CANCELLED` for a cancelled row.

- [ ] **Step 1: Failing tests** (`availability.test.ts`): `inherit with no template = branch hours`; `replace ignores the template`; `windows clipped to special-day hours and empty on a closed date`; `free windows subtract a booked hour`; `offers :00 and :30 only`; `45-minute session not offered at 21:30 when hours end at 22:00`; `notice 6h hides starts before now+6h, exactly 6h is offered`; `spring-forward date offers no 02:00–02:59 start` and `fall-back ambiguous hour not offered`. (`permissions.test.ts`): one case per matrix line, plus `trainer after start → APPOINTMENT_IN_PAST`, `manager after start allowed`, `member any edit → FORBIDDEN`, `consultant cancels own meeting but not another consultant's`, `receptionist cannot touch trainer sessions`, `cancelled → APPOINTMENT_CANCELLED`.
- [ ] **Step 2: Run** `pnpm test`; expect FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `pnpm test && pnpm typecheck`; expect PASS.
- [ ] **Step 5: Commit** `feat(domain): effective availability, offered starts and edit permissions`.

### Task 4: Read endpoints — types, providers, availability, lists, calendar, detail

**Files:**
- Create: `apps/api/src/routes/booking-read.ts`, `apps/api/src/booking/load.ts` (row loaders shared with Tasks 5–8), `apps/api/src/booking/project.ts` (`toAppointment(row, actor, now)`), `apps/api/test/booking-read.test.ts`
- Create: `apps/api/test/support/booking.ts` (API-side seeding: a branch with hours, a trainer and consultant with profiles, a type of each kind, a published period, a member with assignment and package; reuses `tests/integration/db/support/fixtures.ts`)
- Modify: `apps/api/src/app.ts`

**Interfaces:**
- Routes under `/api/v1/branches/:branch_id` (acting role from `X-Acting-Role`; member role is `member`):
  - `GET /appointment-types?kind&enabled` → `List<Type>`; members get only enabled trainer-session types.
  - `GET /providers?kind&appointment_type_id&member_id` → `List<{staff_id, display_name, kind}>`; member gets only the assigned trainer.
  - `GET /availability?provider_staff_id&appointment_type_id&member_id&from&to&duration_minutes` → `Availability`. Members: published windows only, notice applied, `from/to` clamped to the published periods. Staff: draft effective windows too. `eligibility.reason_codes` from `TRAINER_NOT_ASSIGNED`, `NOTICE_NOT_CONFIGURED`, `PERIOD_UNPUBLISHED`, `MEMBER_INACTIVE`, `NO_CREDIT`. Range at most 31 days, otherwise `INVALID_REQUEST`.
  - `GET /appointments?view=upcoming|history&from&to&provider_staff_id&member_id&status&cursor&limit` → `List<Appointment>` (RLS scopes rows; member ignores `member_id`).
  - `GET /calendar?from&to&provider_staff_id&appointment_type_id&cursor&limit` → staff only (`STAFF_GRANT_REQUIRED` for members).
  - `GET /appointments/:id` → `Appointment`; not visible → `NOT_FOUND`.
- Cursor: opaque base64url of `(starts_at, id)`; `limit` 1–100, default 50.
- `toAppointment` fills `allowed_actions` from `allowedActions`, `credit` from the ledger (members see `source` and `returned`, never reasons), `history=true` when the actor reads it only through D133 retained access.

- [ ] **Step 1: Failing tests:**
  - `member sees only assigned trainer and trainer-session types`.
  - `member availability shows published free windows only, no ids of other appointments, notice applied`.
  - `staff availability includes draft windows`.
  - `availability for an unassigned trainer as member → eligibility.reason_codes contains TRAINER_NOT_ASSIGNED`.
  - `member list shows own appointments only; another member's id → 404`.
  - `trainer calendar shows own sessions and current trainees, not other trainers' sessions`; `receptionist calendar shows consultant meetings only`.
  - `member calendar → 403 STAFF_GRANT_REQUIRED`.
  - `cursor pagination returns every row once in starts_at order`.
  - `no response body contains organization_id`.
- [ ] **Step 2: Run** `pnpm exec vitest run --project api booking-read`; expect FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same command and `pnpm typecheck`; expect PASS.
- [ ] **Step 5: Commit** `feat(api): booking reads (types, providers, availability, lists, calendar, detail)`.

### Task 5: Book (`POST /appointments`)

**Files:**
- Create: `apps/api/src/routes/booking-write.ts`, `apps/api/src/booking/book.ts`, `apps/api/src/booking/overlap-token.ts`, `apps/api/test/book.test.ts`
- Modify: `apps/api/src/app.ts`

**Interfaces:**
- Body `CreateAppointment` (zod `.strict()`); response 201 `Appointment`, Idempotency-Key required.
- `bookAppointment(tx, actor, body, now, operationId) → AppointmentRow`, in order:
  1. Lock the member row (`FOR UPDATE`); member must be active (`MEMBER_INACTIVE`). Member actor: member id from the actor, provider must equal the assigned trainer (`TRAINER_NOT_ASSIGNED`), no `duration_minutes`/`credit_override` (`INVALID_REQUEST`).
  2. Type and provider: type enabled, provider has an enabled profile of the type's kind in the branch (`PROVIDER_UNAVAILABLE`); role may book that kind (`FORBIDDEN`).
  3. Containment: load the covering period `FOR SHARE`; member needs a published window from `offeredStarts` (also enforces notice, `NOTICE_TOO_SHORT`, `NOTICE_NOT_CONFIGURED`, `PERIOD_UNPUBLISHED`); staff use `effectiveDraftWindows` or published windows (`OUTSIDE_AVAILABILITY`). Off-grid start → `INVALID_REQUEST`.
  4. Member overlaps (confirmed, any provider) via `memberConflicts`: member actor → `MEMBER_SELF_BOOKING_OVERLAP`; staff without a matching `overlap_confirmation` → 409 `MEMBER_OVERLAP_CONFIRMATION_REQUIRED` with `overlap_confirmation` and the conflicting appointment ids in the problem body. Token = base64url HMAC-SHA256 (key `REQUEST_DIGEST_KEY`) of the sorted conflict ids and versions plus the requested range.
  5. Funding (trainer sessions only): lock the member's packages `FOR UPDATE`, `selectFundingPackage`; manager `credit_override` with no usable package inserts `credit_overrides` + `override_consume`; otherwise `used = used + 1 WHERE used < count` and a `consume` ledger row. Members and non-managers with `credit_override` → `FORBIDDEN`.
  6. Insert the appointment with type/role snapshots, `availability_period_id`, `availability_window_id` (published window or null), then `appointment_events('created')` and `outbox_events('appointment.created')` with `operation_id`.
- Exclusion violation rolls the whole transaction back (`SLOT_UNAVAILABLE`).

- [ ] **Step 1: Failing tests:**
  - `member books assigned trainer in a published slot → 201, one consume ledger row, package used +1, one event, one outbox row`.
  - `member: another trainer → TRAINER_NOT_ASSIGNED; draft-only time → PERIOD_UNPUBLISHED or OUTSIDE_AVAILABILITY; inside notice → NOTICE_TOO_SHORT; overlapping own appointment → MEMBER_SELF_BOOKING_OVERLAP; inactive → MEMBER_INACTIVE; no credit → NO_CREDIT; only expired package → PACKAGE_EXPIRED; off-grid → INVALID_REQUEST`.
  - `trainer books own trainee in draft time → 201`; `trainer books a non-trainee → FORBIDDEN or 404`.
  - `consultant books a trainer session → 201`; `consultant books a consultant meeting → FORBIDDEN`; `receptionist books a consultant meeting → 201 with no ledger row`.
  - `staff overlap without token → 409 with token; same request with token → 201; conflict set changed → 409 again`.
  - `manager zero-credit override → 201 with override_consume; trainer override → FORBIDDEN`.
  - `funding picks earliest expiry, then older purchase`.
  - Review Focus 1: `two members race for one provider slot → one 201, one SLOT_UNAVAILABLE, loser left no ledger/event/outbox row`; `one member, one workout, two slots raced → one 201, one NO_CREDIT`.
  - Review Focus 4: `start whose local time does not exist → INVALID_LOCAL_TIME or not offered`; `session crossing local midnight → OUTSIDE_BRANCH_HOURS`.
  - `same Idempotency-Key replays the 201 without a second debit`.
- [ ] **Step 2: Run** `pnpm exec vitest run --project api book`; expect FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `pnpm test:api && pnpm test:db`; expect PASS.
- [ ] **Step 5: Commit** `feat(api): book appointments with funding, overlap acknowledgment and containment`.

### Task 6: Cancel (`POST /appointments/:id/cancel`)

**Files:**
- Create: `apps/api/src/booking/cancel.ts`, `apps/api/test/cancel.test.ts`
- Modify: `apps/api/src/routes/booking-write.ts`

**Interfaces:**
- Body `{expected_version, confirmed: true, reason (1–500 chars), return_credit?: boolean}` strict. `confirmed` must be `true` (`INVALID_REQUEST`).
- `cancelAppointment(tx, actor, id, body, now, operationId)`: lock member then appointment; `assertCan('cancel')`; version check (`VERSION_CONFLICT` with `current_version`); trainer session requires `return_credit` boolean (`INVALID_REQUEST` when missing); consultant meeting forbids it (`INVALID_REQUEST`).
- Package funding with `return_credit=true`: one `return` ledger row reversing the original `consume` and `used = used - 1` on the source package (even if expired). `false`: debit stays; the choice is recorded in `cancel_return_credit`.
- Override funding: always one `override_return`, no package change, whatever `return_credit` says.
- Set `status='cancelled'`, `cancelled_at`, `cancel_reason`; `appointment_events('cancelled')`; `outbox_events('appointment.cancelled')`.

- [ ] **Step 1: Failing tests:** `trainer cancels own trainee session with return → used −1, return row`; `without return → debit kept, cancel_return_credit=false`; `missing return_credit → INVALID_REQUEST`; `consultant meeting with return_credit → INVALID_REQUEST`; `override-funded → override_return, no package change`; `expired source package receives the return`; `member cancel → FORBIDDEN`; `trainer after start → APPOINTMENT_IN_PAST; manager after start → 200 and audit_log row`; Review Focus 3: `second cancel with a new key → APPOINTMENT_CANCELLED, still one return row`; `stale expected_version → 409 VERSION_CONFLICT with current_version`; Review Focus 5: `trainer reassigned away cannot cancel`.
- [ ] **Step 2: Run** `pnpm exec vitest run --project api cancel`; expect FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `pnpm test:api && pnpm test:db`; expect PASS.
- [ ] **Step 5: Commit** `feat(api): cancel with credit return and override reversal`.

### Task 7: Move and duration (`POST /appointments/:id/move`, `PATCH /appointments/:id/duration`)

**Files:**
- Create: `apps/api/src/booking/move.ts`, `apps/api/test/move.test.ts`
- Modify: `apps/api/src/routes/booking-write.ts`

**Interfaces:**
- Move body `MoveAppointment` strict; duration body `{duration_minutes, expected_version, confirmed: true, reason, overlap_confirmation?}` strict.
- `moveAppointment(tx, actor, id, body, now, operationId)` and `changeDuration(...)` share one path: lock member then appointment, `assertCan('move'|'duration')`, version check, then validate the target range with the same containment, overlap-token and off-grid rules as Task 5 for staff. Update the row **in place** (never insert a second row). Funding, member, kind and branch never change (D138); moving an inactive-member or expired-funded session is allowed.
- D136 hand-off: `provider_staff_id` different from the current provider is allowed only for a trainer moving their own session (or a manager), only into the target trainer's **published** free window, and requires `confirmed: true`. The member's trainer assignment is not changed.
- Events: `appointment_events('moved'|'duration_changed')` with before/after ranges and providers; `outbox_events('appointment.moved'|'appointment.duration_changed')`, hand-off payload names both trainers.

- [ ] **Step 1: Failing tests:** `trainer moves own session within availability → 200, same row id, version +1`; `move A [10:00,11:00) to [10:30,11:30) succeeds alone and fails with SLOT_UNAVAILABLE when B holds [11:00,12:00), leaving A unchanged`; `hand-off to another trainer's published slot → provider changed, assignment unchanged`; `hand-off into draft time → OUTSIDE_AVAILABILITY`; `consultant moves own meeting; another consultant's → FORBIDDEN`; `receptionist moves a consultant meeting`; `duration by provider and manager → 200; receptionist duration → FORBIDDEN (D168)`; `duration past branch close → OUTSIDE_BRANCH_HOURS, row unchanged`; `moving an expired-funded session keeps its ledger untouched`; `member move → FORBIDDEN`; `trainer after start → APPOINTMENT_IN_PAST; manager after start → 200 + audit_log`; `stale version → VERSION_CONFLICT`; Review Focus 5: `trainer reassigned away can read but not move a session still with them (D133)`.
- [ ] **Step 2: Run** `pnpm exec vitest run --project api move`; expect FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `pnpm test:api && pnpm test:db`; expect PASS.
- [ ] **Step 5: Commit** `feat(api): move, trainer hand-off and duration changes`.

### Task 8: Contact links, prepared reminder and outside-hours list

**Files:**
- Create: `apps/api/src/routes/booking-contact.ts`, `apps/api/test/booking-contact.test.ts`
- Modify: `apps/api/src/app.ts`

**Interfaces:**
- `GET /appointments/:id/contact` (member own): `{destination: 'trainer'|'branch', whatsapp_url}`; trainer only when that trainer opted in (D104, `trainer_settings` / contact preference columns as they exist; if no opt-in column exists, always `branch` and report it), consultant meetings always branch; no number available → `CONTACT_UNAVAILABLE`.
- `GET /appointments/:id/prepared-whatsapp-reminder?language=he|en` (trainer, own trainee session): `{whatsapp_url, prepared_text, delivery_status: 'not_tracked'}`; Hebrew default text with date and time in Asia/Jerusalem; no send.
- `GET /appointments/outside-branch-hours?from&to&provider_staff_id&cursor&limit` (manager all in branch; trainer/consultant own only; D154): confirmed appointments that `isOutsideBranchHours` under current hours.
- `wa.me` URLs use digits only; message text is URL-encoded.

- [ ] **Step 1: Failing tests:** `member contact for own trainer session with opted-in trainer → trainer url`; `consultant meeting → branch url`; `other member's appointment → 404`; `prepared reminder for own trainee → Hebrew text containing the local time`; `consultant asks prepared reminder → FORBIDDEN`; `outside-hours list after a special-hours change shows the affected appointment to its provider and manager, not to other trainers`.
- [ ] **Step 2: Run** `pnpm exec vitest run --project api booking-contact`; expect FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same and `pnpm typecheck`; expect PASS.
- [ ] **Step 5: Commit** `feat(api): appointment contact links, prepared reminder and outside-hours list`.

### Task 9: Full verification and handoff

**Files:**
- Modify: `docs/WORKLOG.md`, `docs/STATUS.md`, `docs/pilot/DATA_MODEL_AND_API.md` (§5.4 rows that changed shape, the D167/D168/D169 notes)

- [ ] **Step 1:** Run `pnpm typecheck && pnpm test && pnpm exec supabase db reset && pnpm test:db && pnpm test:api`; all PASS; quote the summary lines.
- [ ] **Step 2:** Add the operator staff-phone SQL step (Task 2) to LAUNCH_READINESS O10. Append the WORKLOG handoff: changed files, verification output, deferred items (notifications/reminder delivery, members/packages/assignment administration, provider setup and publication jobs, staff administration making `staff_members.phone_e164` required, Q15 notification policy).
- [ ] **Step 3: Commit** `docs: plan 3 handoff`.

## Rulings this plan makes beyond D166–D169

- Off-grid starts are rejected for every actor, including staff bookings, moves and duration-shifted starts (D169 only fixes *offered* starts).
- Staff duration overrides are positive multiples of 15 minutes, at most 240.
- Retained-session access (D133) is read-only: no move, duration change or cancel by a trainer who is no longer assigned (§4.2 step 2).
- Notifications are recorded as `outbox_events` only; nothing is delivered in this plan.
- Existing staff get their step-up phone backfilled from their verified account phone; later staff phones are set by operator SQL until staff administration exists.

## Open Questions (not decided by this plan)

- **Q15 notifications:** what each `outbox_events` kind becomes (push, inbox, quiet hours) is the notifications plan's decision; this plan only records the events.
- **Q08 remainder:** buffers between sessions and the booking horizon beyond published periods are not modelled; availability ends where the periods end.
- **D104 trainer WhatsApp opt-in storage:** Task 8 reports whether a column exists; adding it belongs to provider setup.
