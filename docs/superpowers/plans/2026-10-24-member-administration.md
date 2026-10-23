# Member administration API: registration, packages, trainer assignment, activity and membership expiry — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Staff can run member administration through `/api/v1`: register a member's phone, list and read members, enter packages (with the first trainer), extend or remove package expiry, reassign trainers (both trainers notified), switch activity, set the membership expiry and revoke admission. Booking honours the membership expiry.

**Architecture:**
- New `apps/api/src/members/` module (one file per command family) behind one route file, `apps/api/src/routes/members.ts`. Every write goes through `runIdempotent`, locks the member row first, checks `expected_version`, and writes an `audit_log` row (plus `admission_events` where the kind exists).
- One migration adds the columns (membership expiry, package price), makes the member-active trigger and `/me` honour the membership expiry, and tightens RLS and column guards to the decided roles (defense in depth, D157).
- Domain rules (`memberActiveOn`, `isExpiryExtension`, `creditSummary`) live in `packages/booking-domain` and are used by booking, availability, standing occurrences and the member projections.
- Request and response schemas go in `packages/api-contract` (D195) because the staff screens will consume them.

**Tech Stack:** PostgreSQL 17 (Supabase CLI local stack), Hono API (TypeScript), Drizzle `sql`, Zod, Temporal, Vitest.

**Spec:**
- `docs/pilot/DATA_MODEL_AND_API.md` §5.5 (endpoints), §4.7 (package entry and reassignment), `Member`/`Package`/`CreditEntry`/`Assignment` shapes in §3.
- `docs/DECISIONS.md`:
  - D094 any staff registers phones; managers revoke admission and set activity.
  - D098 inactive members keep appointments, history and notices; nobody books new ones.
  - D101 consultant enters packages and assigns the first trainer.
  - D115 and D222 manager extends a package's expiry or removes it; never earlier.
  - D124 consultants and managers reassign; both trainers notified. D133 package details belong to the current trainer.
  - D213 and D221 membership expiry: managers only, inclusive (Asia/Jerusalem); active = switch on and date not passed; no date = switch decides.
  - D217 optional informational per-workout price in agorot on every package.
  - D220 new registrations start inactive.

## Global Constraints

- New migration `supabase/migrations/20261024000500_member_admin.sql`; never edit an existing migration. Rules in `.claude/rules/migrations.md` apply (search_path, REVOKE/GRANT, bare error codes).
- No new error codes. Use the existing ones named per task: `INVALID_REQUEST`, `PHONE_INVALID`, `PHONE_ALREADY_REGISTERED`, `PACKAGE_INVALID`, `EXPIRY_NOT_EXTENDED`, `TRAINER_NOT_ASSIGNED`, `PROVIDER_UNAVAILABLE`, `VERSION_CONFLICT`, `FORBIDDEN`, `NOT_FOUND`, `MEMBER_INACTIVE`.
- Lock order in every member-admin write: member row `FOR UPDATE`, then that member's packages `FOR UPDATE` in id order, then the current trainer assignment `FOR UPDATE`. Booking takes the member row first too (`app.lock_booking_scope_core`), so no cycle. Registration takes the per-phone advisory lock first, exactly as the phone functions do (`hashtextextended('phone:' || phone, 0)`), then registry, then member.
- Reasons: trimmed, 1–500 characters, where a task says required.
- Dates on the wire are `YYYY-MM-DD` local dates (Asia/Jerusalem); "today" is the database clock's local date.
- Money: `price_per_workout_minor` integer agorot, 0–10,000,000, nullable; never summed or charged.
- Synthetic data only. Run pnpm as `npx -y pnpm@12.4.1 …`.
- Gate after every task: `npx supabase db reset >/dev/null 2>&1 && bash scripts/gate.sh` exits 0.

## Review Focus

1. **Package entry racing a booking for the same member.** Both must finish (or one waits); never a 40P01 deadlock or a 503. Test in Task 5.
2. **Membership expiry at the local-date boundary.** A session at 23:30 local on the expiry date is bookable; 00:15 the next local day is not, although both are the same UTC date. Test in Task 3.
3. **Two staff registering the same phone at once.** One 201, the other `PHONE_ALREADY_REGISTERED`, never a 500. Test in Task 4.
4. **Replaying a reassignment with the same Idempotency-Key.** Same result, one assignment row, one notice per trainer. Test in Task 6.
5. **A trainer's view.** `GET members` returns only members the trainer may see (`app.staff_sees_member`). Package and credit reads are refused to anyone but the current trainer among trainers (D133). Tests in Tasks 4 and 5.

---

### Task 1: Domain rules for membership, expiry extension and credit summary

**Files:**
- Create: `packages/booking-domain/src/membership.ts`
- Modify: `packages/booking-domain/src/package-expiry.ts`, `packages/booking-domain/src/funding.ts`, `packages/booking-domain/src/index.ts`
- Test: `packages/booking-domain/test/membership.test.ts`, `packages/booking-domain/test/package-expiry.test.ts`, `packages/booking-domain/test/funding.test.ts`

**Interfaces:**
- Produces (dates are `Temporal.PlainDate`, like the rest of the package; tests below write them as strings for brevity and wrap them in `Temporal.PlainDate.from`):
  - `memberActiveOn(m: { active: boolean; membershipExpiresOn: Temporal.PlainDate | null }, localDate: Temporal.PlainDate): boolean`
  - `isExpiryExtension(current: Temporal.PlainDate | null, next: Temporal.PlainDate | null): boolean`
  - `creditSummary(packages: readonly FundingPackage[], today: Temporal.PlainDate): { available: number; expiredUnused: number }` (`FundingPackage` from `funding.ts`)

- [ ] **Step 1: Write the failing tests**

```ts
// membership.test.ts
expect(memberActiveOn({ active: true, membershipExpiresOn: null }, '2027-01-10')).toBe(true);          // D221
expect(memberActiveOn({ active: true, membershipExpiresOn: '2027-01-10' }, '2027-01-10')).toBe(true);  // inclusive, D213
expect(memberActiveOn({ active: true, membershipExpiresOn: '2027-01-10' }, '2027-01-11')).toBe(false);
expect(memberActiveOn({ active: false, membershipExpiresOn: null }, '2027-01-10')).toBe(false);
// package-expiry.test.ts
expect(isExpiryExtension('2027-01-10', '2027-01-11')).toBe(true);
expect(isExpiryExtension('2027-01-10', null)).toBe(true);      // removal counts as extension, D222
expect(isExpiryExtension('2027-01-10', '2027-01-10')).toBe(false);
expect(isExpiryExtension('2027-01-10', '2027-01-09')).toBe(false);
expect(isExpiryExtension(null, '2027-01-10')).toBe(false);     // no expiry already
expect(isExpiryExtension(null, null)).toBe(false);
// funding.test.ts — creditSummary, today 2027-01-10
// packages: {count 5, used 2, expires 2027-01-10}, {count 3, used 0, expires 2027-01-09}, {count 4, used 4, null}
expect(creditSummary(pkgs, '2027-01-10')).toEqual({ available: 3, expiredUnused: 3 });
```

- [ ] **Step 2: Run them, expect FAIL** — `npx -y pnpm@12.4.1 test` (functions not exported).
- [ ] **Step 3: Implement** the three functions with `Temporal.PlainDate.compare`. `creditSummary` uses the same inclusive expiry rule (D135) as `selectFundingPackage`. `isExpiryExtension` goes in `package-expiry.ts` beside `defaultPackageExpiry` (D161). Clients prefill `expires_on` with that default; the API stores what it is sent.
- [ ] **Step 4: Run, expect PASS.**
- [ ] **Step 5: Commit** — `feat(domain): membership activity, expiry extension and credit summary rules`

---

### Task 2: Migration — columns, membership-aware guards, tightened roles

**Files:**
- Create: `supabase/migrations/20261024000500_member_admin.sql`
- Test: `tests/integration/db/member-admin.test.ts` (new); run the whole db suite

**Interfaces:**
- Produces (schema):
  - `app.member_records.membership_expires_on date NULL`
  - `app.workout_packages.price_per_workout_minor integer NULL`, CHECK 0–10000000
  - `app.member_active_on(p_member uuid, p_local_date date) RETURNS boolean` (STABLE, SECURITY INVOKER, `search_path = ''`): switch on and (`membership_expires_on` null or ≥ the date)
  - `GRANT SELECT (membership_expires_on) ON app.member_records TO app_worker`

- [ ] **Step 1: Write the failing DB tests** (owner-seeded fixtures from `tests/integration/db/support`, actor sessions as the existing RLS tests do):
  - `check_member_active` refuses `MEMBER_INACTIVE` for an insert whose `starts_at` local date (branch timezone) is after `membership_expires_on`. It accepts 23:30 local on the expiry date (`2027-01-10T21:30:00Z`) and refuses 00:15 local the next day (`2027-01-10T22:15:00Z`).
  - `app.me_branches()` reports `member_active = false` for a switched-on member whose expiry is yesterday, and `true` for no expiry.
  - The new `guard_member_admin_update` trigger refuses (`FORBIDDEN`) a change to `active`, `membership_expires_on` or `admission_state` by any role but `manager` (and `operator`); it allows other column changes by a consultant.
  - Insert of `member_records` with `active = true` by a staff actor fails; with `active = false` by a **trainer** succeeds (D094, D220). The same trainer may insert `customers` and `phone_registry`.
  - `workout_packages` insert: consultant and manager succeed; receptionist and trainer fail RLS. `credit_ledger` `opening` insert: consultant and manager only.
  - `workout_packages.expires_on` update: manager may set a later date or null; an earlier date, or any change by a consultant, raises `FORBIDDEN`.
  - `trainer_assignments` insert/update: consultant and manager succeed; receptionist fails.
- [ ] **Step 2: Run, expect FAIL** — `npx supabase db reset >/dev/null 2>&1 && npx -y pnpm@12.4.1 test:db -- member-admin`.
- [ ] **Step 3: Write the migration:**
  - The columns, the CHECK and `app.member_active_on`.
  - `CREATE OR REPLACE app.check_member_active()` to call `app.member_active_on(NEW.member_id, (NEW.starts_at AT TIME ZONE b.timezone)::date)` with the branch's timezone.
  - `CREATE OR REPLACE` the latest `app.me_branches()` (find the newest migration defining it), changing only the `member_active` expression to `app.member_active_on(…, (pg_catalog.now() AT TIME ZONE <branch timezone>)::date)`.
  - RLS: start each policy from its latest definition (`grep -n "POLICY <name>" supabase/migrations/*.sql | tail -1`; `credit_ledger_insert` was last redefined in `20261019002400_booking_rls.sql:244`). `member_records_insert`, `customers_insert` and `phone_registry_insert` allow any staff with a write grant (drop `ctx_role() <> 'trainer'`). `member_records_insert` adds `AND (NOT active OR app.ctx_role() = 'operator')`.
  - `workout_packages_insert` and `trainer_assignments_insert/update` become `ctx_role() IN ('consultant','manager')` with `actor_is_staff(true)`. The `credit_ledger_insert` `opening` branch becomes consultant/manager.
  - Triggers: `guard_member_admin_update` on `member_records`, and a package-expiry rule added to a new BEFORE UPDATE trigger on `workout_packages`. Expiry may change only by a manager, only to null or a later date. Nobody but the operator changes `count`, `price_per_workout_minor`, `source`, `purchased_at` or `member_id`.
  - `outbox_events_insert` (latest definition `20261019002400_booking_rls.sql:367`) admits only appointment events from `app_api`. Re-create it keeping every existing branch. Add one branch: `aggregate_kind = 'member' AND event_kind = 'member.trainer_reassigned'`, the same pending/unleased column conditions, `ctx_role() IN ('consultant','manager')` and `actor_is_staff(true)`. Neither `aggregate_kind` nor `notification_inbox.target_kind` has a CHECK, so nothing else changes.
  - DB test for it: a consultant may insert that event; a receptionist may not, and neither may anyone inserting a `member` aggregate with another event kind.
- [ ] **Step 4: Run the full db suite** (`npx supabase db reset >/dev/null 2>&1 && npx -y pnpm@12.4.1 test:db`). Existing desk/admission/booking tests must stay green. If one fails because a SECURITY DEFINER path updates a guarded column as a non-manager, narrow the guard to the three columns; never widen it to that role.
- [ ] **Step 5: Gate, commit** — `feat(db): membership expiry, package price, member-admin role guards`

---

### Task 3: Booking, availability and standing occurrences honour the membership expiry

**Files:**
- Modify: `apps/api/src/booking/load.ts` (`MemberRow` gains `membership_expires_on: string | null`; `loadMember` selects it), `apps/api/src/booking/book.ts:98`, `apps/api/src/routes/booking-read.ts:318`, `apps/api/src/standing/occurrence.ts:88`
- Test: `apps/api/test/book.test.ts`, `apps/api/test/booking-read.test.ts`, `apps/api/test/standing-occurrence.test.ts`

**Interfaces:**
- Consumes: `memberActiveOn` (Task 1), `localDateOf(instant, PILOT_TIME_ZONE)` from `time.ts` (returns `Temporal.PlainDate`). `loadMember` parses `membership_expires_on` with `Temporal.PlainDate.from`.

- [ ] **Step 1: Write the failing tests:**
  - `book: a member whose membership expires on the session's local date is booked; the next local day is MEMBER_INACTIVE`. Use 23:30 and 00:15 local around the expiry date, as in Task 2.
  - `availability: windows on local dates after the membership expiry are omitted for that member; eligibility.reason_codes contains MEMBER_INACTIVE when the membership expired before today`.
  - `standing occurrence: an occurrence after the membership expiry is skipped with MEMBER_INACTIVE`.
- [ ] **Step 2: Run, expect FAIL** — `npx -y pnpm@12.4.1 test:api -- book booking-read standing-occurrence`.
- [ ] **Step 3: Replace each `member.active` check** with `memberActiveOn({ active, membershipExpiresOn }, localDateOf(startsAt, PILOT_TIME_ZONE))`. Availability uses today for the eligibility reason and drops free windows whose local start date is after the expiry.
- [ ] **Step 4: Run, expect PASS.**
- [ ] **Step 5: Gate, commit** — `feat(api): booking honours membership expiry (D213, D221)`

---

### Task 4: Member list, read and phone registration

**Files:**
- Create: `packages/api-contract/src/members.ts` (export from `index.ts`), `apps/api/src/members/project.ts`, `apps/api/src/members/register.ts`, `apps/api/src/routes/members.ts`
- Modify: `apps/api/src/app.ts` (mount `memberRoutes(deps)` under `/api/v1`)
- Test: `apps/api/test/members.test.ts`, `apps/api/test/contract-responses.test.ts`

**Interfaces:**
- Produces:
  - Contract: `Member`, `MemberList = OkList(Member)`, `RegisterMemberBody = { display_name: string(1..120 trimmed), phone_e164: PHONE_E164, form_of_address?: 'masculine'|'feminine'|'prefer_not_to_say' }`.
  - `Member = { id, branch_id, display_name, form_of_address: string|null, phone_e164, active, membership_expires_on: string|null, membership_current: boolean, bookable: boolean, admission_state: 'registered'|'revoked', assigned_trainer: {staff_id, display_name}|null, credit: {available, expired_unused, override_consumptions}, version }`.
    - `bookable = memberActiveOn(...today)`; `membership_current` = expiry null or ≥ today.
    - `credit` is `null` for a receptionist, and for a trainer who is not the current trainer (D133).
  - `loadMemberView(tx, actor, memberId, today): Promise<Member>` in `members/project.ts`; later tasks return it.
  - Routes:
    - `GET /branches/:branch_id/members?search&phone_e164&assigned_trainer_id&active&cursor&limit` (limit 1–100, default 50; cursor encoded the way `routes/inbox.ts` does).
    - `GET /branches/:branch_id/members/:id`.
    - `POST /branches/:branch_id/members` (operation kind `member.register`, 201).

- [ ] **Step 1: Write the failing tests** (`seedBookingWorld`, `send` helper as in `provider-settings-write.test.ts`):
  - `register: each staff role (trainer, consultant, receptionist, manager) registers a phone; 201 with active false, bookable false, admission_state registered` (D094, D220). The row, its `phone_registry` (`registered_by_staff_id` = actor) and an `admission_events` `register` row exist.
  - `register: a member acting role gets STAFF_GRANT_REQUIRED or FORBIDDEN`. `register: a malformed phone is PHONE_INVALID`.
  - `register: the same phone twice is PHONE_ALREADY_REGISTERED`. `register: two concurrent registrations of one phone give one 201 and one PHONE_ALREADY_REGISTERED` (Promise.all of two requests).
  - `list: a trainer sees only trainees and members with appointments with them; a receptionist sees all; search matches name substring and phone prefix; % and _ in search are literal`.
  - `read: a member reads their own Member; another member's id is NOT_FOUND; a receptionist's view has credit null`.
  - Contract test: list and read responses parse with `OkList(Member)` / `Ok(Member)`.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement:**
  - Registration generates ids with `randomUUID()` and inserts without `RETURNING`: a trainer's RLS SELECT will not see the new member, so the 201 body is built from the inserted values.
  - Lock order: per-phone advisory lock, then the registry and member checks, then the inserts (`customers`, `member_records` with `workout_history_state 'none'`, `phone_registry`, `admission_events 'register'`).
  - Map unique violations to `PHONE_ALREADY_REGISTERED`.
- [ ] **Step 4: Run, expect PASS.**
- [ ] **Step 5: Gate, commit** — `feat(api): member list, read and phone registration`

---

### Task 5: Packages, credits, package entry and expiry extension

**Files:**
- Create: `apps/api/src/members/packages.ts`
- Modify: `packages/api-contract/src/members.ts`, `apps/api/src/routes/members.ts`
- Test: `apps/api/test/member-packages.test.ts`, `apps/api/test/contract-responses.test.ts`

**Interfaces:**
- Consumes: `loadMemberView` (Task 4), `isExpiryExtension`, `creditSummary` (Task 1).
- Produces:
  - Contract: `Package = { id, member_id, count, used, remaining, expires_on: string|null, expired_now, price_per_workout_minor: number|null, purchased_at, version }`, `CreditEntry = { id, package_id|null, appointment_id|null, kind, delta, reason?: string, actor?: {id, role}, created_at }`.
  - `CreatePackageBody = { count: int 1..500, expires_on?: date, price_per_workout_minor?: int 0..10000000, first_trainer_staff_id?: uuid, expected_member_version: int≥1, reason?: string }`.
  - `ExtendExpiryBody = { expires_on: date|null, expected_version: int≥1, reason: string }`.
  - Routes:
    - `GET …/members/:id/packages` and `GET …/members/:id/credits` (cursor pages).
    - `POST …/members/:id/packages` (kind `package.create`, 201 `{ package, member }`).
    - `POST …/members/:id/packages/:package_id/extend-expiry` (kind `package.extend_expiry`, 200 `Package`).

- [ ] **Step 1: Write the failing tests:**
  - `create: a consultant enters 10 workouts at 15000 agorot with first_trainer for a member with no trainer`. Response `package.remaining` is 10; `member.assigned_trainer` is the trainer. The DB has an `opening` ledger row of +10, an assignment row and `workout_history_state = 'has_purchase'`.
  - `create: no current trainer and no first_trainer_staff_id is TRAINER_NOT_ASSIGNED`. `create: first_trainer_staff_id while a trainer is assigned is INVALID_REQUEST` (field `first_trainer_staff_id`).
  - `create: a trainer without an enabled trainer profile in the branch is PROVIDER_UNAVAILABLE`. `create: expires_on before today is PACKAGE_INVALID`.
  - `create: a stale expected_member_version is VERSION_CONFLICT`. `create: a receptionist is FORBIDDEN; a manager succeeds; an inactive member may receive a package`.
  - `create races a booking for the same member` (Promise.all of the package POST and an appointment POST): both 2xx, no 503 (Review Focus 1).
  - `extend: manager moves 2027-01-10 → 2027-02-10, and → null` (D222). `extend: an earlier or equal date is EXPIRY_NOT_EXTENDED; from no expiry is EXPIRY_NOT_EXTENDED; a consultant is FORBIDDEN; a missing reason is INVALID_REQUEST`. Each success writes `audit_log` `package.extend_expiry` with before and after.
  - `reads: a member reads own packages and credits without staff reasons; the current trainer reads them; a former trainer and a receptionist get FORBIDDEN` (D133).
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement** in the Global lock order, with the authority checks before any write (consultant/manager for create; manager for extend). Write `audit_log` `package.create` with the price and expiry in `after_redacted`.
- [ ] **Step 4: Run, expect PASS.**
- [ ] **Step 5: Gate, commit** — `feat(api): package entry, expiry extension, package and credit reads`

---

### Task 6: Trainer assignments and the reassignment notice

**Files:**
- Create: `apps/api/src/members/assignments.ts`
- Modify: `packages/api-contract/src/members.ts`, `apps/api/src/routes/members.ts`, `apps/api/src/worker/handlers.ts` (handler `'member.trainer_reassigned'`, `Target` kind `'member'`), `packages/booking-domain/src/messages.ts`
- Test: `apps/api/test/member-assignments.test.ts`, `apps/api/test/worker-events.test.ts`, `packages/booking-domain/test/messages.test.ts`

**Interfaces:**
- Produces:
  - Contract: `Assignment = { id, member_id, trainer_staff_id, trainer_display_name, valid_from, valid_until: string|null, reason: string|null }`.
  - `ReassignBody = { trainer_staff_id: uuid, expected_member_version: int≥1, reason: string }`.
  - Routes:
    - `GET …/members/:id/trainer-assignments`. A member sees only the current row; a trainer sees only rows naming them; consultants, receptionists and managers see all.
    - `POST …/members/:id/trainer-assignments` (kind `member.reassign_trainer`, 200 `{ assignment, member }`).
  - Outbox `event_type 'member.trainer_reassigned'`, `aggregate_kind 'member'`, payload `{ member_id, from_trainer_staff_id: uuid|null, to_trainer_staff_id }`, dedup key `member.trainer_reassigned:<assignment id>`.
  - Templates `trainee_assigned_to_you { member_name }` and `trainee_reassigned_from_you { member_name, new_trainer_name }`. Add category `'assignment'` to `put` and kind `'member'` to `Target` in `handlers.ts:110`. Hebrew agrees with the member's form, as other member-subject templates do.

| key | he (masculine / feminine / slash) | en |
|---|---|---|
| `trainee_assigned_to_you` title | מתאמן חדש / מתאמנת חדשה / מתאמן/ת חדש/ה | New trainee |
| body | `{member_name} שובץ אליך לאימונים אישיים.` / `שובצה` / `שובץ/ה` | `{member_name} is now assigned to you for personal training.` |
| `trainee_reassigned_from_you` title | שינוי מאמן | Trainee reassigned |
| body | `{member_name} עבר להתאמן אצל {new_trainer_name}. אימונים שכבר נקבעו איתך נשארים עד שישונו.` / `עברה` / `עבר/ה` | `{member_name} now trains with {new_trainer_name}. Sessions already booked with you stay until changed.` |

- [ ] **Step 1: Write the failing tests:**
  - `reassign: a consultant moves a member from trainer A to trainer B`. The old row gets `valid_until`, the new row starts now, and the member version bumps. One outbox event; the future session with A stays booked with A (D124).
  - `reassign: to the current trainer is INVALID_REQUEST; to a staff member without an enabled trainer profile is PROVIDER_UNAVAILABLE; a receptionist or trainer is FORBIDDEN; stale version is VERSION_CONFLICT; a member with no trainer gets a first assignment`.
  - `reassign replayed with the same Idempotency-Key returns the same body and writes one assignment row and one outbox event` (Review Focus 4).
  - `history: member sees current only; trainer A sees only rows naming A; manager sees both rows`.
  - Worker: `member.trainer_reassigned puts trainee_assigned_to_you for B and trainee_reassigned_from_you for A, once each on replay; no notice to A when from is null`.
  - Messages: both templates render in he (three forms) and en with the copy above.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement.** Lock the member, then the current assignment `FOR UPDATE`. Close it, insert the new row, then `update app.member_records set updated_at = now()` to bump the version. Write the outbox row and `audit_log` `member.reassign_trainer`. The worker handler resolves names with the existing recipient helpers and skips recipients who may not receive (existing `put`).
- [ ] **Step 4: Run, expect PASS.**
- [ ] **Step 5: Gate, commit** — `feat(api): trainer reassignment with notices to both trainers (D124)`

---

### Task 7: Activity, membership expiry and admission revocation

**Files:**
- Create: `apps/api/src/members/status.ts`
- Modify: `packages/api-contract/src/members.ts`, `apps/api/src/routes/members.ts`
- Test: `apps/api/test/member-status.test.ts`

**Interfaces:**
- Produces:
  - `ActivityBody = { active: boolean, expected_version, reason }`, `MembershipExpiryBody = { expires_on: date|null, expected_version, reason }`, `RevokeBody = { expected_version, reason }`.
  - Routes, all manager only, all returning 200 `Member`:
    - `POST …/members/:id/activity` (kind `member.activity`).
    - `POST …/members/:id/membership-expiry` (kind `member.membership_expiry`).
    - `POST …/members/:id/revoke-admission` (kind `member.revoke_admission`).

- [ ] **Step 1: Write the failing tests:**
  - `activity: manager switches a new member on`. `bookable` becomes true, `activity_changed_at` moves, and `admission_events` `reactivate` and `audit_log` rows exist. Switching off writes `set_inactive` and leaves the member's future appointments confirmed (D098).
  - `activity: the same value again returns the Member unchanged with no new event rows`. `activity: consultant and receptionist get FORBIDDEN`.
  - `membership-expiry: manager sets 2027-01-10`. The member is bookable for a session on 2027-01-10 and not on 2027-01-11 (through `POST appointments`). Setting `null` restores bookable (D221). An earlier date is allowed. A consultant gets FORBIDDEN. A missing reason is INVALID_REQUEST.
  - `revoke: manager revokes`. `admission_state` becomes `revoked` and an `admission_events` `revoke` row exists. The member's own session then gets `ADMISSION_REQUIRED` or `ADMISSION_REVOKED` (whichever `assertRole` raises today) on `GET members/:id`. Existing appointments stay confirmed. Revoking again returns the Member unchanged.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement** with the member lock, version check and audit row per command.
- [ ] **Step 4: Run, expect PASS.**
- [ ] **Step 5: Gate, commit** — `feat(api): member activity, membership expiry and admission revocation`

---

### Task 8: Docs

**Files:**
- Modify: `docs/pilot/DATA_MODEL_AND_API.md` (§5.5 rows as built, `membership-expiry` row, `Member`/`Package`/`Assignment` shapes, `restore-admission` still not built: Q03), `docs/DECISIONS.md` (implementation notes for D213, D217, D220–D222), `docs/pilot/README.md` (one line: plan 14 built), `docs/STATUS.md`, `docs/WORKLOG.md`, `FILE_MANIFEST.json`

- [ ] **Step 1:** Update the docs with the byte-preserving method in `.claude/rules/docs.md`.
- [ ] **Step 2:** `git add` then `node scripts/update-manifest.mjs`, `git add FILE_MANIFEST.json`.
- [ ] **Step 3:** Gate, commit — `docs: plan 14 member administration`

## Not in this plan

- `restore-admission` (Q03 open), member phone change and recovery (D097).
- Import template columns for membership expiry and price: they go into the importer plan.
- Phone and desktop screens (client plans). Couples workouts: plan 15 (D216).
