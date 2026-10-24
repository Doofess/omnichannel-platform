# Couples workouts: couple link, couples packages, couples sessions and standing couples times — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:**
- Consultants and managers link two members as a couple and enter couples packages for them.
- Staff and either partner book couples sessions with the couple's trainer. Each session uses one couples workout from each partner.
- Moves, hand-offs and cancellations, notices, reminders and standing weekly times all cover both partners.

**Architecture:**
- **Schema.** A new `app.couples` table holds link history. `member_records.couple_id` points at the live couple, so a member has at most one partner by construction. A couples session is an `appointments` row with the new kind `couples_session`, the couple's `couple_id`, and both partners: `member_id` is the couple's `member_a`, `partner_member_id` its `member_b`.
- **Credits.** Packages gain `kind` (`personal` | `couples`). A couples purchase writes one package row per partner, sharing a `couple_purchase_id`, count, price and expiry (D218). Funding, overrides and returns run once per partner.
- **Code.** Booking code stays in the existing command files and branches on the kind; there is no parallel couples copy of book/move/cancel. New `apps/api/src/couples/` holds link and unlink. Domain rules stay in `packages/booking-domain`, and wire schemas go in `packages/api-contract`.

**Tech Stack:** PostgreSQL 17 (Supabase CLI local stack), Hono API (TypeScript), Drizzle `sql`, Zod, Temporal, Vitest.

**Spec:**
- `docs/DECISIONS.md`:
  - D205: couples workouts.
  - D215: couples booking rule.
  - D217: optional price.
  - D218: one shared couples expiry.
  - D219: standing couples times.
  - D224–D227, recorded with this plan:
    - D224: the couple's trainer is both partners' personal trainer.
    - D225: partners see each other's name only.
    - D226: manager override per partner.
    - D227: couples import comes later.
- Rules carried over from earlier decisions:
  - Booking rules: D098/D213/D223 (activity), D101/D115/D135/D138/D142/D148 (credits), D102/D104/D139 (self-booking), D123/D130 (overlaps), D124/D136 (reassignment, hand-off), D141 (after start), D108–D111/D127 (notices, reminders), D188–D191 (standing).
- Existing behaviour these extend:
  - `docs/pilot/DATA_MODEL_AND_API.md`: §2.4, §4.1–§4.3, §4.7, §4.8, §5.5.
  - `docs/pilot/DATA_MODEL_AND_API.md` §5.4: appointment projections.

## Global Constraints

- **Migrations:**
  - New migrations only, after `20261024000700`: `20261025000100_couples.sql`, plus any later fix files.
  - `.claude/rules/migrations.md` applies:
    - SECURITY DEFINER functions use `search_path = ''`.
    - REVOKE/GRANT on every new function.
    - Bare error codes.
  - Before redefining a function or policy, find its latest definition: `grep -n "<name>" supabase/migrations/*.sql | tail -1`.
- **New error codes.** Each code is added in `packages/booking-domain/src/errors.ts` and `packages/strings/src/errors.ts` (he and en). Hebrew follows D204, with g(male, female, slash) where the form of address is known.
  - `COUPLE_REQUIRED`: a couples action for a member without a partner.
  - `MEMBER_ALREADY_LINKED`: linking a member who has a partner.
  - `COUPLE_TRAINER_MISMATCH`: partners without the same current trainer.
  - `COUPLE_HAS_FUTURE_SESSIONS`: unlinking with a future confirmed couples session.
  - `PARTNER_INACTIVE`, `PARTNER_NO_CREDIT`, `PARTNER_PACKAGE_EXPIRED`, `PARTNER_OVERLAP`: the partner's side of a couples booking fails. The member's own side keeps the existing codes.
  - HTTP status (the map in `booking-domain/src/errors.ts`): each `PARTNER_*` code takes the status of its member counterpart (`MEMBER_INACTIVE`, `NO_CREDIT`, `PACKAGE_EXPIRED`, `MEMBER_SELF_BOOKING_OVERLAP`); the other four are 409.
- **Lock order.**
  - Any write touching both partners locks the two `member_records` rows `FOR UPDATE` in ascending id order, through `app.lock_booking_scope_core` for bookings.
  - Then the couple row `FOR SHARE` (link and unlink: `FOR UPDATE`).
  - Then packages `FOR UPDATE` in id order, then assignments, exactly as plan 14.
  - Single-member writes are unchanged. Ascending member order means a personal booking and a couples booking for the same member cannot deadlock.
- **Notices are per member.** A partner reaches another member's data only through SECURITY DEFINER functions that check the live couple. RLS never widens a member's read of `member_records`, `customers` or packages (D225).
- **Data and tooling.** Synthetic data only; run pnpm as `npx -y pnpm@12.4.1 …`; wrap test commands in `timeout`.
- **Gate after every task:** `npx supabase db reset >/dev/null 2>&1 && bash scripts/gate.sh` exits 0.

## Rulings in this plan (Claude, not user-confirmed; listed in the PR)

1. **Canonical order.** `member_a < member_b` by uuid; a couples appointment's `member_id` is `member_a`. Who booked is in `created_by_*`.
2. **Linking prerequisites.**
   - Both members are in the branch with `admission_state = 'registered'`.
   - Neither has a partner.
   - Both have the same current trainer (D224).
   - Activity is not required, because new members start inactive (D220).
   - No notice goes to either member on link or unlink; it is an in-person staff action, audited.
3. **Unlinking.**
   - Unlink requires a reason (1–500) and no future confirmed couples session (D205).
   - It stops the couple's active standing series with stop reason `couple_unlinked`.
4. **Couples package entry.**
   - Entry on either partner credits both (D205), with the same count, price and expiry.
   - `trainer_staff_id` must be absent; a linked couple already has its trainer.
   - Extending or removing the expiry of either row applies to both rows of the purchase (D218).
5. **Reassignment (D224).** Reassigning a linked member reassigns the partner in the same transaction.
   - Two `member.trainer_reassigned` events are written, one per partner, so each trainer hears about each trainee.
   - `expected_member_version` applies to the requested member only.
6. **Credit visibility.** `Member.credit` stays personal. A new `Member.couples_credit` has the same shape and visibility rules.
7. **Appointment projections.** Appointment projections gain `partner_member_id` and `partner_display_name`, null for other kinds.
   - A member who is either partner sees the session and the other partner's name.
   - A trainer sees a couples session if they are its provider or train either partner.
8. **Partner failures in member self-booking.** The partner's failure uses the `PARTNER_*` codes. The partner's count and the other appointment are never revealed.
   - Staff get the same `PARTNER_*` codes, except that partner overlap joins the D123 confirmation: one token covers both partners' conflicts.
9. **Reminders.** One reminder job per appointment, as today. The `reminder.due` handler sends the member reminder to both partners.
10. **Low-workout notices.** The 1-and-0-left notices run per partner on couples counts, with couples wording.
11. **Appointment types.** Couples sessions use an appointment type of kind `couples_session` with a trainer provider profile.
    - Types have no write API, so test fixtures create one (`אימון זוגי` / `Couples training`, `#00856A`). The operator adds it to staging and production.
12. **Standing occurrences.** A standing couples occurrence that fails on either partner is skipped with the existing reasons (`MEMBER_INACTIVE`, `NO_CREDIT`, `PACKAGE_EXPIRED`, `MEMBER_OVERLAP`); the trainer's notice names the couple.

## Review Focus

1. **Two bookings racing for one partner.** A personal booking for A runs at the same moment as a couples booking for A+B, and the same holds with A and B swapped in id order. Both must finish or one gets a business error, never 40P01. Test in Task 5.
2. **A partner's last couples workout.** A couples booking where A has credit and B has none must fail as `PARTNER_NO_CREDIT` with A's package untouched: no debit survives the rollback. With a manager override for B only, A is debited and B gets an override. Tests in Task 5.
3. **Cancelling a couples session funded from two different packages per partner, one of them since expired.** Each workout returns to its own source package (D148). Test in Task 6.
4. **Unlink then relink to someone else with leftover couples credit.** The leftover credit is unusable while unlinked (`COUPLE_REQUIRED`) and usable again after relinking. A couples package entered for the new couple does not credit the old partner. Test in Task 4.
5. **A member reading the partner's data outside a shared session.** `GET members/:partner`, the partner's packages and credits, and the partner's personal appointments all stay hidden (NOT_FOUND/FORBIDDEN). Tests in Tasks 3 and 7.

---

### Task 1: Domain rules for couples

**Files:**
- Modify:
  - `packages/booking-domain/src/types.ts`, or wherever `AppointmentKind` is defined (`grep -rn "AppointmentKind =" packages/booking-domain/src`).
  - `packages/booking-domain/src/permissions.ts`, `funding.ts`, `messages.ts`, `errors.ts`, `index.ts`.
  - `packages/strings/src/errors.ts`.
- Test: `packages/booking-domain/test/permissions.test.ts`, `funding.test.ts`, `messages.test.ts`, `errors.test.ts`

**Interfaces:**
- Produces:
  - `AppointmentKind = 'trainer_session' | 'consultant_meeting' | 'couples_session'`, plus `isWorkoutKind(kind: AppointmentKind): boolean`, which is true for trainer and couples sessions.
  - `PackageKind = 'personal' | 'couples'` and `packageKindFor(kind: AppointmentKind): PackageKind | null`. A consultant meeting has no package kind (null).
  - `FundingPackage` gains `kind: PackageKind`. `selectFundingPackage(packages, date, kind: PackageKind = 'personal')` considers only that kind. `creditSummary(packages, today, kind = 'personal')` also filters by kind.
  - `selectCouplesFunding(a: readonly FundingPackage[], b: readonly FundingPackage[], date): { a: FundingResult; b: FundingResult }`. Each side uses `selectFundingPackage(…, 'couples')`, and the result reports both sides even when one fails.
  - The eight error codes listed in Global Constraints.
  - Message templates `couples_booked_by_partner` (to the other partner when one partner self-books) and `couples_workouts_low` (1 and 0 left), with he/en copy. Existing appointment templates render couples sessions through the type-name snapshot; no other templates are needed.

- [ ] **Step 1: Write the failing tests**

```ts
// permissions.test.ts — couples sessions follow trainer-session rules (D104, D141)
expect(allowedActions(trainerActor, couplesAppt(provider = trainerActor), before)).toEqual(allowedActions(trainerActor, trainerAppt, before));
expect(allowedActions(memberActor, couplesAppt(partner = memberActor), before)).toEqual(['contact']);
// funding.test.ts
const personal = pkg({ kind: 'personal', count: 5 }), couples = pkg({ kind: 'couples', count: 2 });
expect(selectFundingPackage([personal, couples], d, 'couples')).toEqual({ ok: true, packageId: couples.id });
expect(selectFundingPackage([personal], d, 'couples')).toEqual({ ok: false, code: 'NO_CREDIT' });
expect(creditSummary([personal, couples], d, 'couples')).toEqual({ available: 2, expiredUnused: 0 });
expect(selectCouplesFunding([couples], [], d)).toEqual({ a: { ok: true, packageId: couples.id }, b: { ok: false, code: 'NO_CREDIT' } });
// errors.test.ts — every new code has he and en strings (the existing completeness test covers it once the codes exist)
// messages.test.ts — couples_booked_by_partner renders he (male, female, slash) and en; couples_workouts_low for 1 and 0
```

- [ ] **Step 2: Run, expect FAIL.** Command: `timeout 600 npx -y pnpm@12.4.1 --filter @omni/booking-domain test`.
- [ ] **Step 3: Implement.** Every `kind === 'trainer_session'` in the domain that means "a workout" becomes `isWorkoutKind(kind)`. Keep the old `selectFundingPackage` call sites compiling through the `'personal'` default.
- [ ] **Step 4: Run the domain and strings tests, expect PASS; run `npx -y pnpm@12.4.1 typecheck`.**
- [ ] **Step 5: Commit:** `feat(domain): couples session kind, couples funding, couples messages and errors`

---

### Task 2: Migration for couples, couples packages, couples appointments and their guards

**Files:**
- Create: `supabase/migrations/20261025000100_couples.sql`
- Modify: `tests/integration/db/support/fixtures.ts` (a couples appointment type and a `linkCouple` helper)
- Test: `tests/integration/db/couples.test.ts` (new); run the whole db suite

**Interfaces:**
- Produces (schema):
  - **`app.couples`**:
    - Columns: `id`, `organization_id`, `branch_id`, `member_a uuid`, `member_b uuid`, `linked_at timestamptz default now()`, `unlinked_at timestamptz null`, `linked_by_staff_id uuid`, `unlinked_by_staff_id uuid null`, `unlink_reason text null`, `created_at`, `updated_at`, `version bigint`.
    - Checks: `member_a < member_b`; unlink fields all null or all set, with a nonblank reason.
    - Keys and FKs: member FKs to `member_records (organization_id, branch_id, id)`; unique `(organization_id, branch_id, id, member_a, member_b)`.
    - An unlinked row is immutable.
  - **`app.member_records.couple_id`**: `uuid NULL`, FK `(organization_id, branch_id, couple_id)` → couples. A deferred constraint trigger `check_couple_link` enforces three things:
    - A live couple has both members pointing at it.
    - A member points only at a live couple that names them.
    - Both members of a live couple have the same current trainer assignment, which is non-null (D224). It also fires on `trainer_assignments` insert/update.
  - **`app.workout_packages`**:
    - `kind text NOT NULL DEFAULT 'personal'` CHECK in (`personal`, `couples`).
    - `couple_purchase_id uuid NULL`; CHECK `(kind = 'couples') = (couple_purchase_id IS NOT NULL)`; unique `(couple_purchase_id, member_id)`.
    - A deferred trigger keeps a purchase's rows equal in `count`, `price_per_workout_minor` and `expires_on`, with exactly two rows, one per partner.
  - **`app.appointments`**:
    - Kind CHECK gains `couples_session`.
    - New columns `couple_id uuid NULL` and `partner_member_id uuid NULL`.
    - CHECK `(kind = 'couples_session') = (couple_id IS NOT NULL AND partner_member_id IS NOT NULL)`.
    - FK `(organization_id, branch_id, couple_id, member_id, partner_member_id)` → `couples (organization_id, branch_id, id, member_a, member_b)`.
    - New index `(organization_id, branch_id, partner_member_id, starts_at)` where partner is not null.
  - **`app.appointment_types`**: kind CHECK gains `couples_session`.
  - **`app.standing_series`**: gains `couple_id` and `partner_member_id` with the same CHECK/FK pattern; stop reason gains `couple_unlinked`.
  - **Credit-ledger and override FKs:**
    - `credit_ledger_appointment_fk` and `credit_overrides_appointment_fk` are dropped and re-added on `(organization_id, branch_id, appointment_id)` → `appointments (organization_id, branch_id, id)`, keeping the overrides FK `DEFERRABLE INITIALLY DEFERRED` and the ledger FK not deferrable.
    - A new trigger `check_credit_participant` requires the row's `member_id` to be the appointment's `member_id` or `partner_member_id`.
    - `credit_ledger_one_debit_per_appointment_key` becomes `(appointment_id, member_id)`, and `credit_overrides_appointment_key` becomes `(appointment_id, member_id)`.
  - **Functions:**
    - `app.check_appointment_funding()`: trainer session = exactly one debit, for `member_id`; couples session = exactly one debit for each of `member_id` and `partner_member_id`; consultant meeting = none. Every package debit's package kind must match (`personal` for trainer, `couples` for couples).
    - `app.check_member_active()`: also checks `partner_member_id` on insert (`MEMBER_INACTIVE`; the API maps the partner case to `PARTNER_INACTIVE` before it gets here).
    - `app.check_appointment_provider_kind()`: couples sessions need a trainer profile.
    - `appointments_cancel_fields_check`: `cancel_return_credit` is required for workout kinds.
    - `appointments_funded_kind_guard`: allows couples sessions.
    - `app.member_busy(member, from, to, exclude)`: counts confirmed appointments where the member is `member_id` or `partner_member_id`.
  - **RLS** (start each from its latest definition):
    - `appointments_select`: a member sees rows where they are `member_id` or `partner_member_id`. A trainer sees rows where `actor_trains_member` is true for either partner.
    - Appointment insert/update policies treat `couples_session` like `trainer_session` (same roles).
    - `couples`: select for staff of the branch and for a member who is `member_a` or `member_b`; insert/update for consultant and manager with `actor_is_staff(true)`.
    - The `member_records` column guard: `couple_id` changes only by consultant, manager or operator.
    - `outbox_events_insert` gains `aggregate_kind = 'couple'` events `couple.linked`/`couple.unlinked`. These are audit-only for now: the worker marks them done without notices.
  - **Definer functions** (`search_path = ''`, `STABLE`, granted to `app_api`):
    - `app.member_partner() RETURNS TABLE(couple_id uuid, member_id uuid, display_name text)`: the actor member's live partner, or no row.
    - `app.member_partner_names(p_ids uuid[]) RETURNS TABLE(member_id uuid, display_name text)`: names of the given ids that are partners on a couples appointment the actor member can see.

- [ ] **Step 1: Write the failing DB tests** (fixtures and actor sessions as `member-admin.test.ts` does):
  - Linking A and B with the same current trainer commits. With different trainers, the commit fails with `COUPLE_TRAINER_MISMATCH`. With A already linked, the second link fails on the FK/trigger (`MEMBER_ALREADY_LINKED`).
  - While linked, reassigning only A fails at commit (`COUPLE_TRAINER_MISMATCH`). Reassigning A and B in one transaction commits.
  - A couples appointment insert with debits for both partners from couples packages commits. A debit for only one partner fails, as does a debit from a personal package or a trainer session funded from a couples package.
  - A partner override plus a member debit commits. A second debit for the same member on one appointment fails on the unique index.
  - Inserting a couples appointment whose partner is inactive fails `MEMBER_INACTIVE`.
  - Member B (`partner_member_id`) selects the couples appointment. B cannot select A's personal session, A's `member_records`, `customers` or packages. `app.member_partner()` returns A's id and name for B, and nothing for an unlinked member.
  - A trainer who trains A sees the couples appointment. A receptionist does not.
  - A couples purchase with unequal expiry across its two rows fails at commit, and so does a purchase with one row.
  - A consultant may set `couple_id`; a trainer may not (`FORBIDDEN`).
- [ ] **Step 2: Run, expect FAIL.** Command: `npx supabase db reset >/dev/null 2>&1 && timeout 900 npx -y pnpm@12.4.1 test:db -- couples`.
- [ ] **Step 3: Write the migration.** Raise the bare codes `COUPLE_TRAINER_MISMATCH` and `MEMBER_ALREADY_LINKED` from the triggers; the API's error mapper already passes bare codes through.
- [ ] **Step 4: Run the full db suite.** Existing booking, standing and member-admin tests stay green. A failing existing test means a policy lost a branch: restore it, never weaken the new rule.
- [ ] **Step 5: Gate, commit:** `feat(db): couples, couples packages and couples sessions with their guards`

---

### Task 3: Couple link and unlink API; partner and couples credit on the Member card

**Files:**
- Create: `apps/api/src/couples/link.ts`
- Modify:
  - `apps/api/src/routes/members.ts` (or a new `routes/couples.ts` mounted beside it).
  - `apps/api/src/members/project.ts`.
  - `packages/api-contract/src/members.ts`, plus a new `couples.ts` exported from the index.
- Test: `apps/api/test/couples.test.ts` (new), `apps/api/test/members.test.ts`

**Interfaces:**
- Consumes: Task 2's schema; plan 14's `lockMember`, `loadMemberView`, `runIdempotent`, audit pattern.
- Produces:
  - **Contract.** `Couple = { id, member_a: CouplePartner, member_b: CouplePartner, linked_at, unlinked_at: string | null, version }`, where `CouplePartner = { member_id, display_name }`.
  - **`POST /api/v1/branches/:branch_id/couples`.**
    - Body: `{ member_ids: [uuid, uuid], expected_member_versions: [int, int] }`, in the order given.
    - Response: 201 `{ couple: Couple, members: [Member, Member] }`.
    - Roles: consultant and manager; anyone else gets `FORBIDDEN`.
    - Errors: `MEMBER_ALREADY_LINKED`, `COUPLE_TRAINER_MISMATCH`, `VERSION_CONFLICT`, `NOT_FOUND`, `INVALID_REQUEST` (same id twice, or a member not `registered`).
  - **`POST /api/v1/branches/:branch_id/couples/:couple_id/unlink`.**
    - Body: `{ reason, expected_version }`.
    - Response: 200 `{ couple, members }`.
    - Errors: `COUPLE_HAS_FUTURE_SESSIONS`, plus the existing codes.
  - **`GET /api/v1/branches/:branch_id/couples/:couple_id`.** Staff of the branch and either partner may read it.
  - **`Member`** gains `partner: CouplePartner | null` and `couples_credit: Member['credit']`. A member viewing themselves gets the partner's name through `app.member_partner()`.
  - `linkCouple(tx, actor, body, operationId, today)` and `unlinkCouple(tx, actor, coupleId, body, operationId, today)` in `couples/link.ts`.

- [ ] **Step 1: Write the failing API tests:**
  - A consultant links A and B (same trainer) and gets 201: both `Member.partner` are set and both versions moved. Audit rows `couple.link` exist.
  - A trainer or receptionist gets `FORBIDDEN`. Different trainers give `COUPLE_TRAINER_MISMATCH`. A already linked gives `MEMBER_ALREADY_LINKED`. A stale version gives `VERSION_CONFLICT`.
  - Replaying with the same Idempotency-Key returns the same body, with one couples row.
  - Unlink with a future confirmed couples session gives `COUPLE_HAS_FUTURE_SESSIONS`. Seed that session with the owner fixture, because the booking command arrives in Task 5. With none, it gives 200: both `partner` are null and the couple has `unlinked_at`.
  - Member B reads their own card: `partner.display_name` is A's name and `couples_credit` is B's own count.
  - B reading `GET members/A` gets `NOT_FOUND` (Review Focus 5).
- [ ] **Step 2: Run, expect FAIL.** Command: `timeout 900 npx -y pnpm@12.4.1 --filter @omni/api test -- couples members`.
- [ ] **Step 3: Implement.**
  - Lock both members ascending, then the couple row.
  - Check `registered`, no live link, and the same current trainer before writing, so the trigger is only the final guard.
  - Write the couples row and both `couple_id`, bump both versions, and add the `couple.linked`/`couple.unlinked` outbox events and the audit rows.
  - Unlink also stops the couple's active standing series with `couple_unlinked`.
- [ ] **Step 4: Run, expect PASS; typecheck.**
- [ ] **Step 5: Gate, commit:** `feat(api): couple link and unlink, partner on the member card`

---

### Task 4: Couples packages, shared expiry, credits and reassignment of both partners

**Files:**
- Modify: `apps/api/src/members/packages.ts`, `apps/api/src/members/assignments.ts`, `apps/api/src/booking/load.ts` (`memberPackages(tx, memberId, kind?)` returns `kind`), `packages/api-contract/src/members.ts`
- Test: `apps/api/test/member-packages.test.ts`, `apps/api/test/member-assignments.test.ts`

**Interfaces:**
- Consumes: Task 1 `PackageKind`, `creditSummary(…, kind)`; Task 3 `Member.couples_credit`.
- Produces:
  - `CreatePackageBody` gains `kind?: 'personal' | 'couples'` (default `personal`).
  - `Package` and `CreditEntry` gain `kind` and `couple_purchase_id: string | null`.
  - `createPackage` with `kind: 'couples'` on a linked member returns 201 `{ packages: [Package, Package], member: Member }`. The first package is the requested member's.
  - Personal entry keeps its current response.

- [ ] **Step 1: Write the failing tests:**
  - A consultant enters a couples package (count 10, price 15000, expiry 2027-03-01) on A. B gets an identical row with the same `couple_purchase_id`, and both have opening ledger entries. Both cards show `couples_credit.available = 10`, and `credit` (personal) is unchanged.
  - Couples entry on an unlinked member gives `COUPLE_REQUIRED`. Passing `trainer_staff_id` gives `INVALID_REQUEST`.
  - A manager extending the expiry of B's row moves both rows to the new date. Removing the expiry removes it on both (D218, D222).
  - Review Focus 4, unlink and relink:
    - Unlink A and B, then link A with C: A's leftover couples credit is usable again.
    - A new couples purchase credits A and C, not B.
    - B's `couples_credit.available` is unchanged, and B (unlinked) gets `COUPLE_REQUIRED` from a couples booking (asserted in Task 5's file).
  - Reassigning linked A to trainer T2 reassigns B too: both current assignments are T2, there are two outbox events, and each trainer gets two notices. The version check applies to A only.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement.** Lock order: both members ascending, the couple, then both partners' packages in id order, then the assignments. Personal paths filter `kind = 'personal'` everywhere they sum or fund.
- [ ] **Step 4: Run, expect PASS; typecheck.**
- [ ] **Step 5: Gate, commit:** `feat(api): couples packages with a shared expiry; reassigning a partner moves the couple`

---

### Task 5: Booking couples sessions (staff and either partner) and member availability

**Files:**
- Modify:
  - `apps/api/src/booking/book.ts`, `apps/api/src/booking/load.ts` (`memberOwnConfirmed` and `memberBusy` cover partner rows), `apps/api/src/booking/overlap-token.ts` (the scope gains `partnerId` and the partner's conflicts).
  - `apps/api/src/routes/booking-read.ts` (availability for a couples type), `apps/api/src/booking/project.ts`.
- Test: `apps/api/test/book.test.ts` (or new `book-couples.test.ts`), `apps/api/test/booking-read.test.ts`, `apps/api/test/support/booking.ts` (couples type and couple fixtures)

**Interfaces:**
- Consumes:
  - Task 1 `selectCouplesFunding`, `isWorkoutKind`.
  - Task 2 columns and `app.member_partner()`.
  - Task 4 `memberPackages(tx, id, 'couples')`.
- Produces:
  - `POST /appointments` with a couples type: staff send `member_id` (either partner); a member sends nothing.
    - The server resolves the live couple and stores `member_id = member_a`, `partner_member_id = member_b`.
    - `MAY_BOOK.couples_session = MAY_BOOK.trainer_session`.
    - A trainer must be both partners' current trainer.
  - `AppointmentRow` and the wire projection gain `couple_id`, `partner_member_id` and `partner_display_name`.
  - The outbox payload for `appointment.created` stays v2 and adds `partner_member_id` and `partner_usable_after`, both null for other kinds.

- [ ] **Step 1: Write the failing tests:**
  - A trainer books a couples session for A+B. Each partner's couples package is debited once, with two ledger rows, and personal packages are untouched.
  - A member B self-books a published slot of the couple's trainer and gets 201. The stored `member_id` is A, the partner is B and `created_by_role` is `member`.
  - B inactive, booked by A: A gets `PARTNER_INACTIVE` and staff get `PARTNER_INACTIVE`. A inactive gives `MEMBER_INACTIVE`.
  - Review Focus 2:
    - B has no couples credit: the booking fails `PARTNER_NO_CREDIT`, and A's package `used` is unchanged afterwards.
    - B's only couples package expired before the session date: `PARTNER_PACKAGE_EXPIRED`.
    - A manager books with `credit_override` while B has none: A is debited, B gets an `override_consume`, and only one override row exists.
  - B has a personal session overlapping:
    - A self-booking gets `PARTNER_OVERLAP`.
    - Staff get the D123 confirmation, whose conflicts list B's appointment without its id when the actor cannot read it. Booking with the token succeeds.
  - An unlinked member booking a couples type gets `COUPLE_REQUIRED`.
  - Review Focus 1: run a personal booking for A and a couples booking for A+B concurrently, in both id orders. There is no 40P01; each request ends in 201 or a business error.
  - Availability: `GET availability` with a couples type for a linked member returns the couple trainer's published slots. For an unlinked member it gives `COUPLE_REQUIRED`.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement.**
  - The couples branch in `bookAppointment` locks both partners through `lockScope`, called for each member in ascending id order with the same provider.
  - It checks both active, both members' overlaps, and the funding of both via `selectCouplesFunding`.
  - It debits both packages in id order, or writes the override for the side without credit when a manager sent `credit_override`.
  - It writes the ledger row per partner.
- [ ] **Step 4: Run, expect PASS; typecheck.**
- [ ] **Step 5: Gate, commit:** `feat(api): book couples sessions for staff and either partner`

---

### Task 6: Move, duration, hand-off and cancellation of couples sessions

**Files:**
- Modify: `apps/api/src/booking/move.ts`, `apps/api/src/booking/cancel.ts`
- Test: `apps/api/test/move.test.ts`, `apps/api/test/cancel.test.ts`

**Interfaces:**
- Consumes: Task 5 columns and lock helper.
- Produces: no new endpoints; the existing commands accept couples sessions.

- [ ] **Step 1: Write the failing tests:**
  - A staff move of a couples session checks both partners' overlaps (D123 token covering both) and the provider overlap; one event is written. A member move or cancel gives `FORBIDDEN` (D104).
  - Moving an existing couples session of a now-inactive partner is allowed and keeps both debits (D135/D148).
  - A hand-off to trainer T2 (D136) moves the session; both partners' assignments are untouched.
  - Cancelling with `return_credit: true` returns each partner's workout to its own source package.
  - Review Focus 3: A's debit came from a package that has since expired. A's `used` drops on that package and B's on B's package. With `return_credit: false` neither returns.
  - Cancelling a session where B was override-funded reverses B's override without adding a workout (D142), and A's return follows `return_credit`.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement.** Lock both partners ascending before the row lock. Cancellation reads every consume row of the appointment (one per partner) and returns or reverses each.
- [ ] **Step 4: Run, expect PASS; typecheck.**
- [ ] **Step 5: Gate, commit:** `feat(api): move, hand off and cancel couples sessions for both partners`

---

### Task 7: Notices, reminders and appointment reads for both partners

**Files:**
- Modify:
  - `apps/api/src/worker/handlers.ts` (created, changed, cancelled, `reminder.due`, `couple.*` no-ops).
  - `apps/api/src/worker/recipients.ts` (`staffMayHear` true for the trainer of either partner).
  - `apps/api/src/routes/booking-read.ts` (`GET appointments`, `GET appointments/:id`, `calendar`).
  - `apps/api/src/routes/inbox.ts` and `apps/api/src/worker/push.ts` (subject forms for couples appointments).
- Test: `apps/api/test/worker-events.test.ts`, `apps/api/test/worker-reminders.test.ts`, `apps/api/test/booking-read.test.ts`

**Interfaces:**
- Consumes: Task 1 templates `couples_booked_by_partner`, `couples_workouts_low`; Task 5 payload fields.

- [ ] **Step 1: Write the failing tests:**
  - **Staff books, moves or cancels a couples session.** Both A and B get the usual member notice (`appointment_booked_by_staff`, `appointment_moved`, `appointment_cancelled` with each partner's own `credit_outcome`).
  - **A self-books.** The trainer gets `trainee_self_booked` and B gets `couples_booked_by_partner`; A gets nothing.
  - **Low workouts.** A booking that leaves B with 1 couples workout sends B `couples_workouts_low` (1); leaving 0 sends it with 0. Personal low-workout notices are unchanged.
  - **Reminders.** The 24 h and 2 h reminders reach both partners, and quiet hours apply to each (D127).
  - **Member reads.**
    - B's `GET appointments` lists the couples session with `partner_display_name` = A's name.
    - B does not see A's personal sessions (Review Focus 5).
    - A trainer of A sees the couples session in `calendar`.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement.**
  - Handlers fan out per partner with `resolveRecipient(tx, { memberId }, branch)`.
  - `couple.linked` and `couple.unlinked` are marked handled with no notice (ruling 2).
  - Partner names for member viewers come from `app.member_partner_names`.
- [ ] **Step 4: Run, expect PASS; typecheck.**
- [ ] **Step 5: Gate, commit:** `feat(api): notices, reminders and reads cover both partners of a couples session`

---

### Task 8: Standing couples times

**Files:**
- Modify:
  - `apps/api/src/standing/series.ts`, `apps/api/src/standing/occurrence.ts`.
  - `apps/api/src/routes/standing-series.ts`.
  - Any `app.lock_standing_occurrence` change goes in a new migration `20261025000200_standing_couples.sql`.
- Test: `apps/api/test/standing-series-routes.test.ts`, `apps/api/test/standing-occurrence.test.ts`, `apps/api/test/worker-standing.test.ts`, `tests/integration/db/standing-occurrences.test.ts`

**Interfaces:**
- Consumes: Tasks 2, 5 and 6.
- Produces:
  - The series create body accepts a couples appointment type. With a couples type, `member_id` is either partner and the series stores `member_id = member_a` and `partner_member_id = member_b`.
  - One active couples series per `(couple_id, trainer)`.

- [ ] **Step 1: Write the failing tests:**
  - The couple's trainer saves a couples series. Occurrences in existing weeks are booked as couples sessions, each with a debit for both partners.
  - The worker books the new week's occurrence for both partners.
  - Each of these skips the occurrence, with the trainer notified and no member notice (D190): B has no couples credit (`NO_CREDIT`), B is inactive (`MEMBER_INACTIVE`), B has an overlapping session (`MEMBER_OVERLAP`).
  - Unlinking (after future sessions are cancelled) stops the series with `couple_unlinked`. Reassigning the couple stops it with `trainee_reassigned`.
  - Changing or stopping with `booked_future: cancel` returns both partners' workouts (D191).
  - Saving a couples series for an unlinked member gives `COUPLE_REQUIRED`.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement.** The occurrence booker locks both partners ascending before the packages and funds both, as in Task 5.
- [ ] **Step 4: Run, expect PASS; typecheck.**
- [ ] **Step 5: Gate, commit:** `feat(api): standing weekly times for couples`

---

### Task 9: Docs

**Files:**
- `docs/pilot/DATA_MODEL_AND_API.md`:
  - §2.4: couples table, package kind and purchase, appointment partner columns, ledger FK change.
  - §4.1–§4.3 and §4.7–§4.8: couples variants.
  - §5.5: couple endpoints, package kind, Member fields.
  - §6: the new error codes.
  - §8: the importer still needs couples columns (D227).
- `docs/DECISIONS.md`: implementation notes under D205, D215 and D219.
- `docs/pilot/README.md`, `docs/STATUS.md`, `docs/WORKLOG.md` (COLLABORATION format), `FILE_MANIFEST.json`.

- [ ] **Step 1:** Write the doc changes. Make byte-preserving edits with `python -I` scripts; DECISIONS rows end in CRLF.
- [ ] **Step 2:** `git add` the docs, then `node scripts/update-manifest.mjs`, then `git add FILE_MANIFEST.json`.
- [ ] **Step 3: Gate, commit:** `docs: plan 15 couples workouts built`

## Not in this plan

- Phone and Windows screens for couples (client plans).
- Importer columns for couples, activity, membership expiry and price (D227: one later importer update, before launch).
- Notices to members on link or unlink (ruling 2).
- Profile cards and branch page (D207/D208), account photos (D209), colours (D210/D214), holidays (D212).
