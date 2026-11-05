# Roles, approvals, numbers and package sales: design

Date: 2026-11-01. Status: design for plans 29-35. Decisions: D286-D304 (`docs/DECISIONS.md`), all from the user's answers of 2026-11-01. Lines marked **Ruling** are Claude's technical or gap-filling choices, listed again at the end for the user's review.

## 1. Scope and plan split

| Plan | Content | Where |
|---|---|---|
| 29 | Retire the Expo app (D296) | repo, CI, gate, docs |
| 30 | Roles and permissions (D288-D290, D297, D304), staff serial numbers (D287), staff administration API (D137, D298), client ID numbers (D286) | db, api, contract, domain; Android and desktop keep working |
| 31 | Price list (D294), sales (D300, D302), free-workout grants (D303), purchase history and monthly totals (D295) | db, api, contract |
| 32 | Credit requests and approvals (D291, D292, D299, D301, D303); the zero-credit override is removed | db, api, contract, worker |
| 33 | Couples direct link (D315-D324); the member importer (D121, D140, D227, D302) has no plan number until it is scheduled (D325) | db, api, contract, worker, apps/android, apps/desktop |
| 34 | Credit requests and free workouts on both apps (D325-D327) | api, apps/android, apps/desktop |
| 35 | Purchase history, monthly totals and price-list editing on both apps (D325, D328-D331) | apps/android, apps/desktop |
| 36 | Staff management and the remaining role-literal gates on both apps (D325, D332-D336) | apps/android, apps/desktop |
| 37 | The native Android branch tab, read-only (D325, D338) | apps/android |
| 37b | Android Branch editors and uploads (D338-D340, D342-D344) | apps/android |
| 38 | Member administration screens: register with client number and activate now, activity, membership expiry, client-number correction, inactive filter; revoke left out (D345, D346) | apps/android, apps/desktop, contract |

The native Android branch tab, which was going to be plan 29, becomes plan 37 (D325). Every server plan must leave the Android and desktop apps building and passing their tests on `main`. When a contract field goes away (`credit_override`, `count` for priced packages), that plan updates their call sites in the same plan. The screens themselves come in plans 34-36, split by feature across both apps (D325).

## 2. Roles

Stored values in `app.staff_role_grants.role` and acting-role values on the wire (`X-Acting-Role`):

| Value | Display | Scope | Notes |
|---|---|---|---|
| `trainer` | Trainer | branch | unchanged |
| `consultant` | Consultant | branch | unchanged |
| `receptionist` | Receptionist | branch | unchanged |
| `manager` | Branch manager | branch | **Ruling:** the existing value now means branch manager. Every existing grant keeps its meaning, so no data migration is needed, and the about 600 call sites stay valid where they mean "branch manager". |
| `vice_manager` | Vice manager | branch | new |
| `fitness_manager` | Fitness manager | branch | new |
| `area_manager` | Area manager | per branch grant | new; one grant per assigned branch; no screens yet (D289) |
| `chain_admin` | Chain admin | per branch grant | new; **Ruling:** stored as one grant per branch of the chain, like every other role, so branch-scoped RLS stays as it is. Adding a branch to a chain must copy the chain admins' grants; that rule waits for multi-branch work. No screens yet. |

The platform operator is the existing operator mechanism (`app.ctx_operator()`, `app.actor_is_operator()`), not a staff role (D289).

The manager family is `manager`, `vice_manager`, `fitness_manager`, `area_manager` and `chain_admin`. `STAFF_ROLES` in the contract stays open (`open(...)`), so an older app parses the new values.

## 3. Permissions (D290)

The source of truth is one TypeScript map, `ROLE_PERMISSIONS: Record<StaffRole, readonly Permission[]>`, in `packages/booking-domain/src/roles.ts`. Permission names are dotted strings. The matrix (✓ means granted):

| Permission | trainer | consultant | receptionist | manager (branch) | vice | fitness | area | chain |
|---|---|---|---|---|---|---|---|---|
| `appointments.manage_workouts` (book, move, length change, cancel any trainer or couples session in the branch) | own trainees (relational rule) | book only (D103) | | ✓ | ✓ | ✓ | ✓ | ✓ |
| `appointments.manage_consultant_meetings` | | own (relational) | ✓ (D100, D122) | ✓ | ✓ | ✓ | ✓ | ✓ |
| `appointments.correct_after_start` (D141) | | | | ✓ | ✓ | ✓ | ✓ | ✓ |
| `credits.cancel_no_charge` (cancel and return the workout directly) | | | | ✓ | | | ✓ | ✓ |
| `credits.request_no_charge` | ✓ | ✓ | | | ✓ | ✓ | | |
| `credits.grant_free_workout` | | | | ✓ | ✓ | ✓ | ✓ | ✓ |
| `credits.request_free_workout` | ✓ | ✓ | ✓ | | | | | |
| `requests.decide_free_workout` | | | | ✓ | ✓ | ✓ | ✓ | ✓ |
| `requests.decide_no_charge` | | | | ✓ | | | ✓ | ✓ |
| `packages.sell` (record a sale; receptionist: counselling only, as today) | | ✓ | counselling | ✓ | ✓ | ✓ | ✓ | ✓ |
| `packages.extend_expiry` | | | | ✓ | ✓ | ✓ | ✓ | ✓ |
| `price_list.read` | | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `price_list.edit` (D310: chain admin and the operator; the branch manager reads only) | | | | | | | | ✓ |
| `history.read_amounts` (NIS in purchase history) | | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `history.read_counts` (packages, workout counts, free workouts) | own trainees | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `reports.branch_totals` | | | | ✓ | ✓ | ✓ | ✓ | ✓ |
| `members.register` (D094) | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `members.edit_client_number` (after registration) | | | | ✓ | ✓ | | ✓ | ✓ |
| `members.reassign_trainer` (D124) | | ✓ | | ✓ | ✓ | ✓ | ✓ | ✓ |
| `members.couples` (link, unlink, couple requests; D205) | | ✓ | | ✓ | ✓ | ✓ | ✓ | ✓ |
| `members.activity` (active or inactive, membership expiry; D098, D213) | | | | ✓ | ✓ | | ✓ | ✓ |
| `members.admission` (revoke, in-person recovery; D094, D097) | | | | ✓ | ✓ | | ✓ | ✓ |
| `members.desk_verify` (D201, D203) | | | ✓ | ✓ | ✓ | | ✓ | ✓ |
| `availability.manage_any` (D185) and `standing.manage_any` (D188) | | | | ✓ | ✓ | ✓ | ✓ | ✓ |
| `branch.hours_and_info` (D150, branch info and logo) | | | | ✓ | ✓ | | ✓ | ✓ |
| `catalog.manage` (D099) | | | | ✓ | ✓ | | ✓ | ✓ |
| `import.approve` (D140) | | | | ✓ | ✓ | | ✓ | ✓ |
| `staff.admin` (add, deactivate, grant roles below the branch manager; D297) | | | | ✓ | ✓ | | ✓ | ✓ |
| `staff.grant_branch_manager` | | | | | | | ✓ | ✓ |

**Rulings** in the matrix, beyond the user's answers:
- `members.edit_client_number`: whoever registers a member enters the number. Changing it later needs this permission (branch manager, vice manager, area manager, chain admin), with a reason, audited.
- The fitness manager gets `members.couples`, because couples are a package matter (D304 gives packages), but not `members.desk_verify`, because that is admission.
- The receptionist's counselling-only sale is its own permission, `packages.sell_counselling`. Every role with `packages.sell` also has it.
- `credits.request_free_workout` goes to the roles that may not grant. A manager-family role grants directly, so it never requests.

The relational rules stay in `entitled()` (`packages/booking-domain/src/permissions.ts`): a trainer acts on their own current trainees, a consultant on their own meetings. The manager branch of that switch becomes a permission lookup, so `Actor.role` widens to `StaffRole | 'member'`. The checks `actor.role !== 'manager'` (D141) become `!can(actor.role, 'appointments.correct_after_start')`.

`GET /me` returns `MeBranch.role_permissions: { role: string, permissions: string[] }[]`, one entry per live grant in that branch. Clients gate a control by the permissions of the role the user is acting as (`X-Acting-Role`), never by a union, so a trainer who is also a manager switches role before using manager powers. The server checks the acting role's permissions only.

### Enforcement in the API

Every role literal in `apps/api/src` becomes a permission check through one helper, `can(role, permission)` from `roles.ts`. That covers 57 occurrences in 28 files (counted on 2026-11-01): the `MAY_BOOK` lists in `booking/book.ts` (lines 64, 112, 153), the `STAFF` sets in `routes/members.ts` (line 40), and the checks in `members/packages.ts`, `standing/series.ts`, `couples/*`, `cards/load.ts` and `routes/branch-info.ts`. `BRANCH_ROLES` in `auth/actor.ts` lists the new values. A grep test fails if `'manager'` appears in `apps/api/src` outside `roles.ts`, `auth/actor.ts` and the db client type.

### Enforcement in the database

- The SQL mirror is `app.role_permissions(role text, permission text, PRIMARY KEY (role, permission))`, seeded by the migration. A db test reads the table and compares it to `ROLE_PERMISSIONS`. It fails on any difference, the same pattern as the Kotlin and strings drift checks.
- `app.actor_can(p_permission text) RETURNS boolean`: true when the acting role has a live writable grant in `ctx_branch()` (with the D202 phone check, as `actor_has_role` does) and `(ctx_role(), p_permission)` is in `app.role_permissions`.
- Redefining `actor_has_role` is not enough on its own. Every role literal in SQL is inventoried and rewritten in one migration:
  - Policies that call `actor_has_role('manager', true)`: about 85, across 15 migrations. **Ruling:** most of them keep a coarse manager-family check. `app.actor_has_role` is redefined so that the argument `'manager'` matches any manager-family acting role (`manager`, `vice_manager`, `fitness_manager`, `area_manager`, `chain_admin`) with its live grant. That is one function change, and the policy texts stay as they are. Every other argument still matches exactly. Where manager-family roles differ, the policy moves to `actor_can(...)`: staff grants and `staff_members` writes (`staff.admin`), branch hours and info, catalog, price list, import batches, member activity and admission, desk verification decisions, client numbers, credit requests, `credit_ledger` inserts, and `credit_overrides`. The coarse checks elsewhere are a stated defense-in-depth limit, backed by the API's fine-grained check.
  - Functions that branch on `CASE app.ctx_role()`. The main one is `app.actor_may_write_appointment` (last redefined in `20261027000100_counselling.sql:276`). A `WHEN` arm is added for each new role, using the permissions `appointments.manage_workouts` and `appointments.manage_consultant_meetings`.
  - Policies with literal role lists: packages (`20261027000100_counselling.sql:182`), couples (`20261025000100_couples.sql:190`), couple requests (`20261027000300_couple_requests.sql:173`), and any others the inventory finds.
  - CHECK constraints on persisted actor-role columns, which would refuse a write by a new role. They are widened to the new values: `appointments.created_by_role` and others in `20261019000500_appointments_credits.sql` (168, 293, 524), `audit_log.actor_role` (`20261019000700_ops_notifications_import.sql:252`), and `standing_series` (`20261021000100_standing_series.sql:47`). The db test for this asserts that every role in `ROLE_PERMISSIONS` can be written to each such column.
  - `credit_ledger` inserts: `return` needs `credits.cancel_no_charge` on the cancel itself, or a link to an approved no-charge request (§7). `override_consume` is no longer insertable. `override_return` stays for reversing existing overrides. `credit_overrides` gets no new inserts.
- `app.actor_is_staff` lists the four staff roles in its body (`20261019001300_api_actor_context.sql:112`). It is redefined to accept every role in the staff CHECK.

## 4. Numbers

### Client ID (D286)

- **Table.** `app.customer_numbers(organization_id, customer_id PRIMARY KEY, client_number text NOT NULL CHECK (client_number ~ '^[0-9]{4,5}$'), created_at, updated_at, version)` with `UNIQUE (organization_id, client_number)`. It lives with the customer because customer identity is organization-wide, so a member in two branches has one number.
- **Why a separate table:** members may SELECT their own `customers` row (`20261019001400_actor_rls.sql:168`), so a column there would reach them. The new table's RLS allows SELECT only when the acting role is a staff role with a live grant in a branch where that customer has a member record. Writes need `members.register` (insert) or `members.edit_client_number` (update).
- **Format (D305).** 4 or 5 digits, stored as text so leading zeros survive.
- **Required.** Every member must have a number. The migration backfills existing customers, which are synthetic local and staging data, with `'9' || lpad(n, 4, '0')` (90001, 90002, …) in `created_at, id` order per organization. No real member exists yet, so a placeholder backfill is safe (D305); the import (plan 33) brings the real numbers.
- **Enforcement.** Registration inserts the number in the same transaction as the customer row. A deferred constraint trigger on `customers` refuses a commit that leaves a customer without a number.
- **Existing insert sites.** These five sites insert customers, and each must supply an organization-unique number: `members/register.ts:38`, `tests/integration/db/support/fixtures.ts:72` (`seedMember`, also used by `seedMemberActor`), `member-admin.test.ts:172`, and `rls.test.ts:423` and `:456`. The negative authorization tests must still fail for their intended reason.
- **API.** `RegisterMemberBody.client_number` is a required string. A duplicate answers `CLIENT_NUMBER_TAKEN` (409), mapped from the named unique constraint. Today's savepoint maps unique violations to `PHONE_ALREADY_REGISTERED` (`register.ts:42-56`), and it must keep doing so for phone conflicts. `PATCH .../members/{id}/client-number` takes `{ client_number, reason, expected_member_version }` (`members.edit_client_number`) and is audited.
- **Search.** `MemberListQuery.search` also matches `client_number` by prefix when the term is all digits.
- **Visibility.** The Member projection (`members/project.ts`) becomes actor-aware: `client_number` is filled only when the acting role is staff. The member-detail route (`routes/members.ts:76`) shares that projection. Member-facing responses never carry the number: `/me`, the member's own appointments, cards, `/team`, couples requests on the member side, and member detail. Responses go out through `ok()` without schema validation (`http/respond.ts:11`), so a test walks the raw HTTP JSON recursively for those routes, including an account that is both member and staff acting as member, and fails on any `client_number` or `staff_number` key.

### Staff serial (D287)

- `app.staff_members.staff_number integer NOT NULL`, `UNIQUE (organization_id, staff_number)`, `CHECK (staff_number >= 1)`.
- Counter `app.org_counters(organization_id uuid, counter text, last_value integer NOT NULL DEFAULT 0, PRIMARY KEY (organization_id, counter))`. A `BEFORE INSERT` trigger on `staff_members` (SECURITY DEFINER, so the API role and the owner both get numbers) does `INSERT ... ON CONFLICT DO UPDATE SET last_value = last_value + 1 RETURNING last_value`, which locks the counter row until commit. A rolled-back insert also rolls back its counter step, so committed numbers have no gaps. The counter never goes down, so disabled staff keep their numbers and no committed number is reused. A `BEFORE UPDATE` guard refuses any change to `staff_number`. Callers never supply the number. The eight existing insert sites need no change: `fixtures.ts:106`, `:597`, `staff-phone.test.ts:28`, `:30`, `:81`, `:96`, `colours.test.ts:199` and `me.test.ts:204`.
- Backfill: existing staff are numbered per organization in `created_at, id` order, and the counter is set to the maximum.
- Test: two concurrent staff inserts in one organization get distinct consecutive numbers.
- `staff_number` appears in staff-admin responses and on staff cards for staff viewers only. It is never in member-visible responses (`routes/cards.ts` `/team` and the card read by members).

## 5. Staff administration API (D137, D297, D298)

All under `/branches/{branch_id}/staff`, with permission `staff.admin` unless noted:

- `GET /staff`: staff with a live grant in the branch: `staff_id`, `staff_number`, `display_name`, `phone_e164`, `state`, `roles[]`.
- `POST /staff`: `{ display_name, phone_e164, form_of_address?, roles: StaffRole[] }`. Creates `staff_members` (state `invited`, the recorded phone per D167) and the grants. An idempotency key is required. If the organization already has a staff member with that phone, the call adds grants in this branch instead of creating a duplicate.
  - The guard `app.guard_staff_phone` (`20261019002500_staff_phone.sql:28`) refuses any phone written by `app_api`. It was written before staff admin existed. It becomes permission-aware: an insert or phone change needs `staff.admin`, and the account itself still never sets its own staff phone (D167).
- **Linking the account (new).** Today nothing links a staff row to an account except operator SQL. When an account's phone is verified (the WhatsApp code or desk approval), every `invited` staff row in any organization whose phone matches gets `account_id` set and turns `active`, in the same transaction. This is the staff counterpart of member admission (D092, D167). An account that is already verified gets linked when a staff row with its phone is created. A phone already linked to a different account is refused (`STAFF_PHONE_TAKEN`).
- `POST /staff/{id}/roles`: `{ add: StaffRole[], remove: StaffRole[], reason, expected_version }`.
- `POST /staff/{id}/deactivate`: `{ reason, expected_version }`. Revokes every live grant the staff member holds in this branch. `staff_members.state` belongs to the organization: it becomes `disabled` only when no live grant remains in any branch. **Ruling:** future appointments stay, as in D124.
- Granting rule (D297): `manager` (branch manager) needs `staff.grant_branch_manager`. `area_manager` and `chain_admin` grants are operator-only for now. The others need `staff.admin`. Nobody grants a role higher than their own: the order is chain admin > area manager > branch manager > vice manager > the rest. A vice manager may grant vice manager (D297). Nobody removes their own last manager-family grant (`LAST_OWN_MANAGER_ROLE`).
- Every write goes to `app.audit_log` (`subject_kind 'staff'`).

## 6. Price list and sales (D294, D295, D300, D302, D303)

- `app.package_prices(id, organization_id, branch_id, kind text CHECK IN ('personal','couples'), size smallint CHECK IN (1,6,12,24,48), level smallint CHECK (level BETWEEN 1 AND 9), price_minor bigint CHECK (price_minor > 0), retired_at timestamptz, created_at, updated_at, version)`, with a unique live index on `(branch_id, kind, size, level) WHERE retired_at IS NULL`. `app.seed_default_prices(p_branch uuid)` (owner-only) inserts Landmark TLV's 15 rows (D294) if the branch has no prices. The migration runs it for every existing branch. The operator's branch provisioning calls it, and so does the db test fixture `seedBranch` (`fixtures.ts:24`), with an opt-out for tests that need an empty list. **Ruling:** prices are edited in place (audited, version-checked). Retiring hides an entry from new sales. Sales keep their own copy of the price.
- `app.package_sales(id, organization_id, branch_id, source text CHECK IN ('sale','import','free_workout'), kind, size, level (null for free_workout), price_minor (0 for free_workout), price_id (null for import and free), sold_on date NOT NULL, member_id, couple_id (couples only), sold_by_staff_id, reason (required for free_workout), import_row_id, created_at)`. Rows are immutable (trigger). One row per sale. A couples sale is one row with `couple_id`. `workout_packages.sale_id` links the one row (personal) or two rows (couples) it credited.
- `sold_on` is the Asia/Jerusalem date of the sale. The import supplies the original date (D302). Monthly totals group by `sold_on`.
- `POST .../members/{id}/packages` for personal and couples takes `{ price_id, expires_on?, first_trainer_staff_id?, expected_member_version, reason? }`. Kind, count and price come from the price entry. `count` and `price_per_workout_minor` are refused for these kinds (`PACKAGE_INVALID`). Counselling packages keep today's body (count, no price; they aren't in the price list). `price_per_workout_minor` stays in the database for existing rows and is no longer written.
- Free workout: `POST .../members/{id}/free-workouts` takes `{ kind: 'personal'|'couples', reason, expected_member_version }` (`credits.grant_free_workout`). It creates a sale with `source 'free_workout'`, size 1, price 0, and one workout package per member: one for personal, one for each partner for couples (D300).
- History: `GET .../members/{id}/purchases` lists sales newest first plus totals: for personal and couples apart, packages bought, workouts bought, NIS, and free workouts given. NIS fields are present only with `history.read_amounts`, and the server leaves them out for trainers. A test asserts a trainer's response has no `price_minor` or `total_minor` keys. A couples sale appears under each partner and is counted once in each partner's totals. The branch totals count it once.
- `GET .../reports/monthly?from=YYYY-MM&to=YYYY-MM` (`reports.branch_totals`) returns per month: packages sold and NIS (personal and couples apart, `source IN ('sale','import')`) and free workouts given.

## 7. Credit requests (D291, D292, D299, D301, D303)

- `app.credit_requests(id, organization_id, branch_id, kind text CHECK IN ('free_workout','no_charge_cancel'), member_id, couple_id, workout_kind ('personal'|'couples', for free workouts), appointment_id (no_charge_cancel), requested_by_staff_id, requested_role, reason NOT NULL, state CHECK IN ('open','approved','rejected','withdrawn'), decided_by_staff_id, decided_role, decision_note, decided_at, sale_id (set when an approved free workout is granted), created_at, updated_at, version)`, plus a unique open index on `(appointment_id) WHERE kind = 'no_charge_cancel' AND state = 'open'`.
- No-charge cancel: a caller with `credits.request_no_charge` cancels with `CancelBody.no_charge_request: { reason }`. The cancel happens at once, the workout stays used (`return_credit` is false), and an open request is created in the same transaction. A caller with `credits.cancel_no_charge` uses `return_credit` as today (D131). For a couples session, one request covers both partners' workouts. Rejection writes nothing.
  - Approval writes `return` ledger rows to the source packages (D148) through a path tied to the request: `credit_ledger.credit_request_id uuid` references the approved request. The `return` guards that today demand `appointments.cancel_return_credit = true` (`20261025000170_couples_cancel.sql:18`, `20261019002600_booking_helpers.sql:205`) also accept a row linked to an approved `no_charge_cancel` request for that appointment. The cancelled appointment itself is not updated, so cancelled appointments don't become generally editable. A unique index on `(credit_request_id, member_id)` keeps each partner to one return per request.
  - **D312** (user, 2026-11-02): the no-charge rule covers workouts (personal and couples sessions) only, the user's "cancelling workouts". Counselling and consultant meetings keep today's cancel and return choice (D131) for the roles that may cancel them, receptionists included.
  - **D311** (user, 2026-11-02): D191 (stopping a series and cancelling its future booked occurrences with credits returned) follows the same rule. A requester's stop creates one no-charge request per cancelled occurrence. An approver's stop returns the workouts directly.
- Free-workout request: `POST .../members/{id}/free-workout-requests` with `{ kind, reason }` (`credits.request_free_workout`). Approval runs the same grant as §6 and records `sale_id`. There is no pending booking (D303).
- `GET .../credit-requests?state=open` returns the requests the caller may decide or made, with age. `POST .../credit-requests/{id}/approve|reject` takes `{ note?, expected_version }`, needs the matching `requests.decide_*`, and is idempotent. A second decision answers `REQUEST_CLOSED` (409). `POST .../{id}/withdraw` is for the requester while the request is open.
  - **D314** (user, 2026-11-02): a requester whose role was removed keeps their open requests. They still get the decision notice, but can no longer withdraw.
  - **D313** (user, 2026-11-02): nobody decides their own request. A vice or fitness manager requests no-charge cancellations but decides other people's free-workout requests. If a requester later gains the power to decide, they still can't decide their own open requests.
- Notices (D299): `credit_request.created` goes to the outbox, and the worker turns it into a push and inbox notice to every staff member with a live grant whose role has the matching `requests.decide_*` in that branch. `credit_request.decided` sends one notice to the requester. Delivery never affects the decision (D127).
- The zero-credit override is removed (D303): `BookBody.credit_override` is dropped from the contract. `credit_overrides` and the `override_*` ledger kinds stay for existing rows, and cancelling an override-funded session still reverses it (D142). Android's `BookBody`/`BookingViewModel` and the desktop `BookDialog`/`OverrideDialog` stop offering it in plan 32.

## 8. Expo retirement (D296)

The plan 29 inventory lists every touch point. The CI job keeps the name `check`, which the ruleset requires.

## 9. Rulings for the user's review

1. `manager` stays the stored and wire value and means branch manager.
2. Area manager and chain admin are per-branch grants; operator-only to grant for now.
3. Matrix gaps: who edits a client number later; the fitness manager gets couples but not desk verification.
4. Coarse RLS for the manager family except the listed tables.
5. Client number: settled by D305 (4-5 digits, placeholder backfill 90001…).
6. A staff account is linked when its verified phone matches the phone a manager recorded.
7. Price edits in place; sales keep their own copy of the price.
8. A requester's series stop creates per-occurrence no-charge requests. Settled by D311.
9. A requester who lost their role keeps their open requests; nobody decides their own request. Settled by D313 and D314.
10. Deactivating staff in a branch revokes that branch's grants; future appointments stay.
11. The no-charge rule covers workouts only; counselling and consultant meetings keep today's return choice. Settled by D312.

Plan 29 (Expo) found that CI and `scripts/gate.sh` never run the desktop's own vitest suite (53 files) or the Android tests. The gate does run Android with `GATE_ANDROID=1`. Adding the desktop suite to the gate and CI is part of plan 29.
