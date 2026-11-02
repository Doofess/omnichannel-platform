# Credit requests and approvals Implementation Plan (plan 32)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** staff who may not cancel without charge or give free workouts ask for it; the branch manager family approves or rejects; approval returns the workout or grants the free workout; both sides get notices. The zero-credit booking override is removed.

**Architecture:** one table, `app.credit_requests`, holds both kinds (`free_workout`, `no_charge_cancel`). A requester's workout cancel takes effect at once with the workout used, and opens a `no_charge_cancel` request in the same transaction. Approval writes `return` ledger rows linked to the request (`credit_ledger.credit_request_id`); the cancelled appointment is never updated. Approving a free-workout request runs plan 31's grant. `credit_request.created` and `credit_request.decided` outbox events become push and inbox notices. The API checks `can()`; RLS and triggers check `app.actor_can()`.

**Tech Stack:** TypeScript, pnpm (`npx -y pnpm@12.4.1`), Zod, Hono API host on Next.js, SQL migrations on Supabase PostgreSQL, Vitest (projects `domain`, `db`, `api`), Kotlin (Android), Electron + React DOM (desktop).

**Spec:** `docs/superpowers/specs/2026-11-01-roles-packages-numbers-design.md` §3 (rows `credits.*`, `requests.*`), §7, §9 rulings 8, 9, 11. Decisions D291, D292, D299, D301, D303, and D311-D314 (the user's answers of 2026-11-02, already in `docs/DECISIONS.md`, uncommitted, Task 1 commits them).

## Global Constraints

- Permissions (`packages/booking-domain/src/roles.ts`, mirrored in `app.role_permissions`): `credits.cancel_no_charge` M, A, X; `credits.request_no_charge` T, C, V, F; `credits.grant_free_workout` and `requests.decide_free_workout` the manager family (M, V, F, A, X); `credits.request_free_workout` T, C, R; `requests.decide_no_charge` M, A, X. Don't change the matrix.
- The no-charge rule covers `trainer_session` and `couples_session` only (D312). Counselling and consultant meetings keep `return_credit` exactly as today (D131), receptionists included.
- A requester's workout cancel: `return_credit` must be `false` (`true` is `FORBIDDEN`); the workout stays used; `no_charge_request: { reason }` is optional and opens the request in the same transaction. No notice period returns a workout automatically (D301).
- One `no_charge_cancel` request covers both partners of a couples session; approval writes one `return` per unreversed `consume` entry, to that entry's own package (D148), even if the package has expired since. Rejection writes nothing to the ledger.
- A requester's series stop or save with `booked_future: 'cancel'` cancels each future occurrence with the workout used and opens one request per occurrence, with the stop's `reason` (required then) (D311). An approver's stop returns workouts directly, as today.
- Nobody decides their own request (D313): `REQUEST_OWN` (403), also enforced by a CHECK. A requester who lost the requesting role keeps open requests and still gets the decision notice, but can't withdraw (D314).
- A second decision on a closed request answers `REQUEST_CLOSED` (409). An idempotent replay returns the first answer.
- A free-workout request is `{ kind: 'personal'|'couples', reason }`; nothing is booked while it is open (D303). Approval takes optional `expires_on` and grants through plan 31's `grantFreeWorkout` logic as the approver, recording `sale_id`.
- `BookBody.credit_override` is removed (D303). `credit_overrides` rows and the `override_*` ledger kinds stay; cancelling an override-funded session still reverses it (D142). App-api sessions can no longer insert `credit_overrides` or `override_consume` rows.
- Every create, decision and withdrawal writes an `audit_log` row (D291).
- New error codes go into `packages/booking-domain/src/errors.ts` and `packages/strings/src/errors.ts` (en + he). New notice templates go into `packages/booking-domain/src/messages.ts` with the three Hebrew forms. All new Hebrew is listed in the PR for the user's review before merge.
- Migrations: `supabase/migrations/20261102000500_credit_requests.sql` (Task 2), `20261102000600_credit_request_outbox.sql` (Task 5).
- Kotlin models and strings are regenerated in Task 7 only (`openapi:kotlin`, `strings:kotlin`); Tasks 3-6 leave the Android build compiling against the old models.
- After `git add` of docs, run `node scripts/update-manifest.mjs`, then `git add FILE_MANIFEST.json`. Commit trailer `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Synthetic data only.

## Review Focus

1. **Two approvers decide the same request at once**: one wins, the other gets `REQUEST_CLOSED`, and each member has exactly one `return` row. Test: Task 4, step 1.
2. **A requester cancels an override-funded session** and sends `no_charge_request`: `INVALID_REQUEST` on `no_charge_request` (nothing to return), and nothing is written. Without it, the override is reversed as today. Test: Task 3, step 1.
3. **A couples no-charge approval after one partner's package expired**: each partner's workout returns to their own source package; the expired one still gets it back. Test: Task 4, step 1.
4. **A requester whose grant was revoked** can't withdraw (`FORBIDDEN`), an approver still approves, and the requester gets the decided notice. Test: Task 4, step 1 and Task 5, step 1.
5. **A couples free-workout request whose couple was unlinked before approval**: approval is refused with the grant's own error, and the request stays open. Test: Task 4, step 1.

---

### Task 1: Decisions and spec

**Files:**
- Modify: `docs/DECISIONS.md` (D311-D314 already inserted after D310), `docs/superpowers/specs/2026-11-01-roles-packages-numbers-design.md` (§7: the three rulings now cite D311, D313, D314 and D312; §9 rows 8, 9, 11: "settled by D311/D313-D314/D312")

- [ ] **Step 1:** Edit the spec with a byte-preserving script (see `.claude/rules/docs.md`).
- [ ] **Step 2:** `git add` both, `node scripts/update-manifest.mjs`, `git add FILE_MANIFEST.json`, commit `docs: plan 32 decisions D311-D314`.

### Task 2: `credit_requests`, the ledger link and the guards

**Files:**
- Create: `supabase/migrations/20261102000500_credit_requests.sql`, `tests/integration/db/credit-requests.test.ts`
- Modify: `tests/integration/db/support/fixtures.ts` (override seeding runs as owner if it runs as app_api today), `tests/integration/db/roles-permissions.test.ts` (policy inventory)

**Interfaces:**
- Produces: `app.credit_requests` (columns per spec §7, plus `expires_on date` null, used only by an approved free workout's record), `app.credit_ledger.credit_request_id uuid` (FK to `credit_requests`, same org and branch), the unique index `(credit_request_id, member_id) WHERE credit_request_id IS NOT NULL`, and the unique open index `(appointment_id) WHERE kind = 'no_charge_cancel' AND state = 'open'`.

- [ ] **Step 1: Write the failing db tests** in `credit-requests.test.ts` (acting through the app_api context helpers the other db tests use):
  - a trainer inserts an open `no_charge_cancel` for their own cancelled trainee session; a receptionist can't (no `credits.request_no_charge`); a receptionist inserts a `free_workout`; a manager can't insert either kind (`credits.request_*` not granted);
  - `requested_by_staff_id` must be the context staff, `requested_role` the context role;
  - a manager approves a trainer's no-charge request; a vice manager can't (no `requests.decide_no_charge`) but can approve a free-workout request; nobody updates `decided_by_staff_id` to the requester (CHECK `decided_by_staff_id IS DISTINCT FROM requested_by_staff_id`);
  - state moves only `open` → `approved|rejected|withdrawn`; a closed row is immutable; no delete; `version` bumps;
  - withdraw: only the requester, only while open, only with the request permission for that kind in the acting role;
  - a `return` ledger row linked to an approved `no_charge_cancel` request for that appointment is accepted although `cancel_return_credit` is false; linked to an open, rejected or other-appointment request it raises `LEDGER_MISMATCH`; a second linked `return` for the same member fails the unique index;
  - a trainer can't insert an unlinked `return` row for a workout any more (needs `credits.cancel_no_charge`); a manager still can;
  - app_api can no longer insert `credit_overrides` or `override_consume` rows; `override_return` still works;
  - select: the requester sees their own requests; staff whose acting role has the matching `requests.decide_*` see the branch's requests of that kind; other staff and members see none; nothing crosses org or branch.
- [ ] **Step 2:** `npx -y pnpm@12.4.1 exec vitest run --project db tests/integration/db/credit-requests.test.ts`. Expected: FAIL (relation missing).
- [ ] **Step 3: Write the migration.** Follow the couple-requests table (`20261027000300_couple_requests.sql`: touch-version, closed-immutable, no-delete triggers) and plan 31's policy style (every policy carries the org and branch predicates). The return guard: redefine `app.check_ledger_return_cancelled()` (latest in `20261025000170_couples_cancel.sql:26`) so a `return` with `credit_request_id` passes when the request is `approved`, `no_charge_cancel`, same appointment; keep every other path as is. Rewrite the `credit_ledger` insert policy (latest `20261101000210_permission_policies.sql:133`) so a `return` on a trainer or couples session needs `actor_can('credits.cancel_no_charge')`, and drop `override_consume` from what app_api may insert. Drop the `credit_overrides` insert policy (and update its comment at `20261101000210:23`).
- [ ] **Step 4:** Run the new file, then the whole db project (`npx -y pnpm@12.4.1 run db:reset` first). Expected: all pass. Fix any older test that inserted overrides as app_api by seeding as owner.
- [ ] **Step 5:** Commit `feat(db): credit requests and the approved-return path`.

### Task 3: No-charge cancels and the override removal (API)

**Files:**
- Modify: `packages/api-contract/src/appointments.ts` (`CancelBody.no_charge_request: z.strictObject({ reason: z.string().trim().min(1).max(500) }).optional()`; remove `credit_override` at :146), `apps/api/src/routes/booking-write.ts` (:46, :51-56), `apps/api/src/booking/cancel.ts`, `apps/api/src/booking/book.ts` (remove :60, :80-83, :115, :121, :313-314, :337-338, :355-360 and the override funding branch; keep `override_consume` reads elsewhere), `apps/api/src/auth/permissions.ts` (`mayReturnWorkoutCredit`), `apps/api/src/standing/series.ts` (`assertMayCancelBooked`, `cancelFuture`), `packages/api-contract/openapi.json` (regenerated)
- Create: `apps/api/src/credit-requests/create.ts`
- Test: `apps/api/test/cancel.test.ts`, `apps/api/test/couples-move-cancel.test.ts`, `apps/api/test/standing-series-routes.test.ts`, `apps/api/test/book.test.ts`, `apps/api/test/book-couples.test.ts`, new `apps/api/test/no-charge-requests.test.ts`

**Interfaces:**
- Consumes: Task 2's table and ledger guard.
- Produces: `insertNoChargeRequest(tx: Tx, actor: ActorContext, appointment: { id: string; member_id: string; couple_id: string | null }, reason: string, operationId: string): Promise<string>` (request id; writes the request and its audit row; Task 5 adds the outbox insert here). `mayReturnWorkoutCredit(role)` becomes `hasPermission(role, 'credits.cancel_no_charge')`.

- [ ] **Step 1: Write the failing tests** in `no-charge-requests.test.ts`:
  - a trainer cancels their trainee's session with `return_credit: false, no_charge_request: { reason }`: 200, the appointment is cancelled, `used` unchanged, one open request with the appointment, member and reason, one audit row;
  - a trainer sending `return_credit: true` on a workout gets `FORBIDDEN` and nothing changes; a trainer cancelling with `return_credit: false` and no `no_charge_request` writes no request;
  - a couples session cancelled by its trainer with a request: one request with `couple_id`, both partners' workouts used;
  - `no_charge_request` from a manager (has `credits.cancel_no_charge`) is `INVALID_REQUEST`; on a counselling session or consultant meeting it is `INVALID_REQUEST`; a receptionist cancelling counselling keeps `return_credit: true` (D312);
  - an override-funded trainer session cancelled by a trainer with `no_charge_request`: `INVALID_REQUEST`, nothing written; without it, the override is reversed (D142) as today;
  - a trainer stopping a series with `booked_future: 'cancel'` and a reason: each future occurrence cancelled, workouts used, one request per occurrence; without a reason `INVALID_REQUEST` on `reason`; a manager's stop still returns the workouts and opens none.
  Update the existing tests that expected trainers to return credits, and delete the override booking tests listed in the plan-32 inventory (`book.test.ts:642, 821-864`; `book-couples.test.ts:412-437`); `cancel.test.ts`'s `overrideSession()` seeds by SQL instead of `credit_override`. A book body with `credit_override` is now `INVALID_REQUEST` (unknown key).
- [ ] **Step 2:** `npx -y pnpm@12.4.1 exec vitest run --project api apps/api/test/no-charge-requests.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** In `cancelAppointment`, after the existing return-credit checks: a workout kind with `no_charge_request` needs `can(role, 'credits.request_no_charge')` and `return_credit === false`, at least one `consume` entry (not override), and then calls `insertNoChargeRequest` after the cancel write. `cancelFuture` passes `return_credit: mayReturnWorkoutCredit(actor.role)` and, when false, `no_charge_request: { reason }`; `assertMayCancelBooked` accepts `credits.request_no_charge` too and requires the reason then.
- [ ] **Step 4:** `npx -y pnpm@12.4.1 run openapi:generate`, then the whole api project and `domain`. Expected: all pass, `openapi:check` current.
- [ ] **Step 5:** Commit `feat(api): no-charge cancel requests; the zero-credit override is removed`.

### Task 4: Free-workout requests and decisions (API)

**Files:**
- Create: `packages/api-contract/src/credit-requests.ts`, `apps/api/src/credit-requests/{create,decide,list}.ts`, `apps/api/src/routes/credit-requests.ts`, `apps/api/test/credit-requests.test.ts`
- Modify: `apps/api/src/sales/free-workout.ts` (extract the locked grant), `apps/api/src/app.ts` (mount), `packages/api-contract/src/openapi/manifest.ts`, `packages/booking-domain/src/errors.ts`, `packages/strings/src/errors.ts`

**Interfaces:**
- Consumes: `insertNoChargeRequest` (Task 3), `grantFreeWorkout` (plan 31).
- Produces:
  - `POST /api/v1/branches/{b}/members/{id}/free-workout-requests` body `{ kind, reason }` (`credits.request_free_workout`) → `CreditRequest`;
  - `GET /api/v1/branches/{b}/credit-requests?state=open|approved|rejected|withdrawn` (default `open`, newest first, at most 100) → `{ requests: CreditRequest[] }`: the requests the acting role may decide (others' only) or the caller made;
  - `POST .../credit-requests/{id}/approve` body `{ note?, expected_version, expires_on? }` (`expires_on` free workouts only), `.../reject` body `{ note?, expected_version }`, `.../withdraw` body `{ expected_version }`; all `runIdempotent`;
  - `CreditRequest = { id, kind, state, member: { member_id, display_name }, partner: {…} | null, workout_kind: 'personal'|'couples'|null, appointment: { id, starts_at, kind } | null, reason, requested_by: { staff_id, display_name }, decided_by: {…} | null, decision_note, created_at, decided_at, sale_id, version }` (open enums for `kind` and `state`, as plan 31's contract does);
  - errors `REQUEST_CLOSED` (409) and `REQUEST_OWN` (403);
  - `applyFreeWorkout(tx, actor, memberId, input: { kind; reason; expires_on?: string }, operationId, today): Promise<CreatePackageResult>` in `free-workout.ts`, used by both the direct grant and approval (approval takes the member's lock and current version itself).

- [ ] **Step 1: Write the failing tests** in `credit-requests.test.ts`:
  - a receptionist requests a free workout: open request, audit row, no package; a manager requesting gets `FORBIDDEN`;
  - a fitness manager approves it with `expires_on`: one `package_sales` row `source 'free_workout'`, the package, `sale_id` on the request, state `approved`;
  - a couples request approved: one package per partner; with the couple unlinked first: refused with the grant's error, request still open;
  - a manager approves a trainer's no-charge request: one `return` row per member with `credit_request_id`, `used` back down, each to its own package (one partner's package expired: still returned); reject: no ledger rows;
  - two concurrent approvals (two connections): one 200, one `REQUEST_CLOSED`, one return row per member; replay with the same idempotency key returns the first answer; stale `expected_version` on an open request is `VERSION_CONFLICT`;
  - deciding your own request is `REQUEST_OWN`, even with the power to decide: a person with receptionist and manager grants requests a free workout as receptionist, then approves it acting as manager;
  - withdraw by the requester while open; after their grant is revoked, `FORBIDDEN`, and a manager can still approve;
  - the list: a trainer sees only their own; a manager sees the branch's no-charge and free-workout requests except their own; a vice manager sees free-workout requests but not no-charge ones; another branch's never.
- [ ] **Step 2:** Run the file. Expected: FAIL.
- [ ] **Step 3: Implement** the contract, routes, services and errors (English plus Hebrew drafts; mark the Hebrew for review in the ledger). Lock order for a no-charge approval: the request `FOR UPDATE`, then the members in ascending id, then the packages, matching `cancel.ts`.
- [ ] **Step 4:** `openapi:generate`, then api and domain projects. Expected: all pass.
- [ ] **Step 5:** Commit `feat(api): free-workout requests, approvals and the request list`.

### Task 5: Request notices

**Files:**
- Create: `supabase/migrations/20261102000600_credit_request_outbox.sql`
- Modify: `apps/api/src/credit-requests/{create,decide}.ts` (outbox inserts), `apps/api/src/worker/handlers.ts`, `apps/api/src/worker/recipients.ts` (if needed), `packages/booking-domain/src/messages.ts`
- Test: `apps/api/test/credit-request-notices.test.ts`, `tests/integration/db/credit-requests.test.ts` (outbox policy)

**Interfaces:**
- Produces: events `credit_request.created` (dedup `credit_request.created:{id}`) and `credit_request.decided` (dedup `credit_request.decided:{id}`), aggregate `credit_request`; notice templates `credit_request_free_workout` `{ member_name, requester_name }`, `credit_request_no_charge` `{ member_name, requester_name, starts_at }`, `credit_request_approved` and `credit_request_rejected` `{ member_name, request_kind, note }`; category `'credit'`.

- [ ] **Step 1: Write the failing tests:** `created` reaches every active staff member in the branch whose live grant's role has the matching `requests.decide_*`, once per person however many such roles they hold, never the requester, never another branch; `decided` reaches the requester only, also after their grant was revoked (D314) while their staff record is active; a replayed event writes no second inbox row; a failed notice never rolls back the decision (it runs in the worker).
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3: Implement** the outbox insert policy branch (as `20261027000500_couple_request_api.sql:36`), the inserts, the two handlers (a recipient query joining `staff_role_grants` to `role_permissions`), the templates with masculine, feminine and slash Hebrew.
- [ ] **Step 4:** db, api and domain projects. Expected: all pass.
- [ ] **Step 5:** Commit `feat(worker): credit request notices`.

### Task 6: Windows app drops the override and the requester's return choice

**Files:**
- Modify: `apps/desktop/src/renderer/appointments/BookDialog.tsx`, `CancelDialog.tsx`; delete `OverrideDialog.tsx`; `packages/strings/src/catalog.{en,he}.ts` (remove `appointments.overrideOffer`, `overrideHelp`, `overrideOfferCounselling`, `overrideHelpCounselling`; keep `appointments.credit.override*`)
- Test: `apps/desktop/test/renderer/appointments/book.test.tsx` (:175-200), `finalFixes.test.tsx` (:6, :123-129), the cancel dialog tests

- [ ] **Step 1: Tests:** at zero credit a manager sees `NO_CREDIT` and no override button; the book request never carries `credit_override`; on a trainer or couples session the cancel dialog offers the return choice only when the acting role's `role_permissions` (from `/me`) include `credits.cancel_no_charge`, and otherwise sends `return_credit: false`; counselling keeps the choice.
- [ ] **Step 2:** Run the desktop suite (`npx -y pnpm@12.4.1 --filter desktop test`). Expected: FAIL.
- [ ] **Step 3:** Implement. The request form itself is plan 35.
- [ ] **Step 4:** desktop suite and typecheck. Expected: all pass.
- [ ] **Step 5:** Commit `feat(desktop): no zero-credit override; return choice only for no-charge roles`.

### Task 7: Android drops the override and the requester's return choice

**Files:**
- Modify: `apps/android/.../appointments/staff/BookingViewModel.kt` (:18, :54-65, :76-108, :156-181, :453, :488-535, :565, :603-615) and its screen, `.../appointments/detail/AppointmentDetailViewModel.kt` (cancel), regenerated `api/model/*` (`BookBodyCreditOverride.kt` goes, `CancelBody.kt` gains `no_charge_request`), `Generated.kt` strings
- Test: `BookingViewModelTest.kt` (:230-256), the detail view-model tests

- [ ] **Step 1:** `npx -y pnpm@12.4.1 run openapi:kotlin` and `strings:kotlin`.
- [ ] **Step 2: Tests:** the Task 6 behaviours, in the view models.
- [ ] **Step 3:** Implement. The request form itself is plan 34.
- [ ] **Step 4:** `GATE_ANDROID=1`'s Android part (`bash scripts/gate.sh` with only android, as plan 31 did). Expected: tests, drift, models and strings ok.
- [ ] **Step 5:** Commit `feat(android): no zero-credit override; return choice only for no-charge roles`.

### Task 8: Docs, gate and handoff

**Files:** `docs/pilot/DATA_MODEL_AND_API.md` (§2 table, §5 endpoints, §6 errors), `docs/API.md`, `docs/DATABASE.md`, `docs/PERMISSIONS.md` if it lists cancel rules, `docs/DECISIONS.md` ("Plan 32 rulings" note), `docs/STATUS.md`, `docs/WORKLOG.md`, `FILE_MANIFEST.json`

- [ ] **Step 1:** Write the docs; the WORKLOG entry lists the Hebrew awaiting review.
- [ ] **Step 2:** `npx -y pnpm@12.4.1 run db:reset`, then `GATE_ANDROID=1 bash scripts/gate.sh`. Expected: exit 0; record the counts.
- [ ] **Step 3:** Commit, push, open the PR (the Hebrew list, the clients' interim state: no request form until plans 34-35), arm auto-merge only after the user approves the Hebrew.
