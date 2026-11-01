# Roles, permissions, staff numbers and client IDs Implementation Plan (plan 30)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** add the branch and chain roles (vice, fitness and area manager, chain admin) and fixed permission lists checked on the server, then staff serial numbers, client ID numbers, and the staff administration API.

**Architecture:** one TypeScript map (`ROLE_PERMISSIONS`) in the booking domain is the source of truth. The API checks it through `can()`. PostgreSQL mirrors it in `app.role_permissions`, and a drift test keeps the two equal. RLS keeps a coarse manager-family check through a redefined `app.actor_has_role('manager')`, and moves to `app.actor_can(permission)` wherever manager-family roles differ. Client numbers live in a staff-only table, so member-readable `customers` rows never carry them. Staff numbers come from a per-organization counter allocated by a trigger.

**Tech Stack:** TypeScript, pnpm (`npx -y pnpm@12.4.1`), Zod, Next.js API host, Drizzle SQL migrations on Supabase PostgreSQL, Vitest (projects `domain`, `db`, `api`), Kotlin (Android), Electron + React DOM (desktop).

**Spec:** `docs/superpowers/specs/2026-11-01-roles-packages-numbers-design.md` §2-§5 and §9. Decisions D286-D307 in `docs/DECISIONS.md`; D305-D307 settle spec rulings 3, 5, 6 and 10.

## Global Constraints

- `manager` stays the stored and wire value and means branch manager. New values: `vice_manager`, `fitness_manager`, `area_manager`, `chain_admin`. The manager family is `manager`, `vice_manager`, `fitness_manager`, `area_manager`, `chain_admin`.
- Area manager and chain admin are per-branch grants. Only the operator can grant them in this plan. The operator is the existing `app.ctx_operator()` / `app.actor_is_operator()`, not a role.
- The permission matrix is spec §3, copied exactly, including the rows that plans 31-32 will use. The receptionist's counselling-only sale is the separate permission `packages.sell_counselling`. Every role that has `packages.sell` also has `packages.sell_counselling`.
- Gate controls by the acting role's permissions, never a union across roles.
- Client numbers (D305): `^[0-9]{4,5}$`, stored as text so leading zeros survive, unique per organization, required for every customer. Members never see them; staff numbers are never in a member-visible response either (D286, D287).
- Staff numbers: per organization, start at 1, never reused, immutable, and callers never supply them.
- New migrations are named `supabase/migrations/20261101000100_*.sql` onward, one number per task.
- New error codes go into `packages/booking-domain/src/errors.ts` (status map) and `packages/strings/src/errors.ts` (en + he).
- After `git add` of docs, run `node scripts/update-manifest.mjs`, then `git add FILE_MANIFEST.json`. Commit with the trailer `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Synthetic data only. No live WhatsApp messages.
- Android and desktop must keep building and passing their tests after every task that changes the contract.

## Review Focus

1. **A dual-role account acting as member** (member + trainer, or member + manager) must never receive `client_number` or `staff_number` in any member route, and must never get staff permissions from the database while its acting role is `member`. Test: Task 6, step 1, the leak test's dual-role case.
2. **A vice manager or fitness manager cancelling a workout with `return_credit: true`** must be refused, both by the API (`FORBIDDEN`) and by `credit_ledger` RLS. Today's coarse manager check would allow it. Test: Task 3, step 1, and Task 4, step 1.
3. **Two staff created at once in one organization** get distinct consecutive numbers. A rolled-back insert leaves no committed gap. Test: Task 5, step 1.
4. **A registration whose client number is taken and whose phone is also taken** answers the error for the constraint that actually failed. A phone conflict alone still answers `PHONE_ALREADY_REGISTERED`. Test: Task 6, step 1.
5. **A manager removing their own last manager-family grant**, or granting a role above their own, is refused. So is a vice manager granting `manager`. Test: Task 7, step 1.

---

### Task 1: Roles and the permission map in the booking domain

**Files:**
- Create: `packages/booking-domain/src/roles.ts`
- Modify: `packages/booking-domain/src/permissions.ts:5-60` (`Actor.role`, `entitled()`)
- Modify: `packages/booking-domain/src/index.ts` (export)
- Modify: `packages/api-contract/src/responses.ts:8` (`STAFF_ROLES` re-exported from the domain)
- Test: `packages/booking-domain/test/roles.test.ts`, `packages/booking-domain/test/permissions.test.ts`

**Interfaces:**
- Produces:
  - `STAFF_ROLES: readonly ['trainer','consultant','receptionist','manager','vice_manager','fitness_manager','area_manager','chain_admin']` and `type StaffRole`
  - `MANAGER_FAMILY: readonly StaffRole[]` (the five manager roles)
  - `PERMISSIONS: readonly string[]` (every name in spec §3, plus `packages.sell_counselling`) and `type Permission`
  - `ROLE_PERMISSIONS: Readonly<Record<StaffRole, readonly Permission[]>>`
  - `can(role: StaffRole | 'member', p: Permission): boolean` (`member` is always false)
  - `isManagerFamily(role: string): boolean`
  - `ROLE_RANK: Readonly<Record<StaffRole, number>>`, where chain_admin 5 > area_manager 4 > manager 3 > vice_manager 2 > the rest 1
  - `mayGrant(granter: StaffRole, role: StaffRole): boolean`. It encodes D297: `manager` needs `staff.grant_branch_manager`; `area_manager` and `chain_admin` are always false (operator only); every other role needs `staff.admin` and `ROLE_RANK[role] <= ROLE_RANK[granter]`. A vice manager may grant vice manager.
  - `Actor.role: StaffRole | 'member'`

- [ ] **Step 1: Write the failing tests.** Add these to `roles.test.ts`:
  - `matrix rows`: one `it.each` per spec §3 row, asserting the exact set of roles for which `can()` is true. For example, `credits.cancel_no_charge` → `['manager','area_manager','chain_admin']`; `credits.request_no_charge` → `['trainer','consultant','vice_manager','fitness_manager']`; `members.desk_verify` → `['receptionist','manager','vice_manager','area_manager','chain_admin']`; `packages.sell_counselling` adds `receptionist` to `packages.sell`'s roles.
  - `member has no permission`: `PERMISSIONS.every(p => !can('member', p))`.
  - `mayGrant`:
    - `mayGrant('vice_manager','vice_manager')` is true;
    - `mayGrant('vice_manager','manager')` is false;
    - `mayGrant('manager','manager')` is false;
    - `mayGrant('area_manager','manager')` is true;
    - `mayGrant('fitness_manager','trainer')` is false (no `staff.admin`);
    - `mayGrant(x,'chain_admin')` and `mayGrant(x,'area_manager')` are false for every x.

  In `permissions.test.ts`, add cases showing that `vice_manager` and `fitness_manager` get the same `entitled()` actions as `manager` on a workout and on a consultant meeting, and that `receptionist` behaves as it does today.
- [ ] **Step 2: Run** `npx -y pnpm@12.4.1 exec vitest run --project domain roles permissions`. Expected: FAIL, because `roles.js` does not exist.
- [ ] **Step 3: Implement `roles.ts`.** Make `entitled()`'s `case 'manager'` a default branch for the manager family that keys on `can(actor.role, 'appointments.manage_workouts')` and `'appointments.manage_consultant_meetings'`. Leave the trainer and consultant relational branches as they are. Replace `actor.role !== 'manager'` (D141) with `!can(actor.role, 'appointments.correct_after_start')`. The contract's `STAFF_ROLES` imports the domain's list.
- [ ] **Step 4: Run the domain suite, then `npx -y pnpm@12.4.1 typecheck`.** Expected: PASS, and typecheck exit 0. A typecheck error in `apps/api` from the widened role is fixed in Task 4. If it blocks here, cast at that call site with a `// Task 4` comment.
- [ ] **Step 5: Commit** `feat(domain): staff roles and permission map (D288-D290, D304)`.

### Task 2: SQL roles, the permission mirror, and the role-literal inventory test

**Files:**
- Create: `supabase/migrations/20261101000100_roles_permissions.sql`
- Create: `tests/integration/db/roles-permissions.test.ts`
- Modify: `packages/booking-domain` is not touched. The test imports `ROLE_PERMISSIONS` from `@omni/booking-domain`.

**Interfaces:**
- Consumes: `ROLE_PERMISSIONS`, `STAFF_ROLES` (Task 1).
- Produces:
  - table `app.role_permissions(role text, permission text, PRIMARY KEY (role, permission))`. It is readable by `app_api`, and nobody has write grants.
  - `app.actor_can(p_permission text) RETURNS boolean`, STABLE SECURITY DEFINER with `search_path` pinned like `app.actor_has_role`. It is true when `app.actor_has_role(app.ctx_role(), true)` and `(ctx_role(), p_permission)` is in `app.role_permissions`.
  - `app.actor_has_role('manager', …)` matches any manager-family acting role with its live grant. Every other argument matches exactly.
  - `app.actor_is_staff()` accepts every staff role.
  - `app.me_branches()` adds `role_permissions: [{role, permissions[]}]` per live grant. This redefines the latest version, in `20261028000200_me_branch_staff.sql:64`.

- [ ] **Step 1: Write the failing db tests** in `roles-permissions.test.ts`:
  - `role_permissions equals ROLE_PERMISSIONS`: read the table and compare it, as sorted pairs, to the TS map.
  - `every role can be granted`: insert a grant for each of the 8 roles.
  - `every persisted actor-role column accepts every role`: query `pg_constraint` for CHECK constraints on columns named `%role` in schema `app`. For each one, assert that each `STAFF_ROLES` value satisfies it. Evaluate the constraint expression with the value substituted, or insert and roll back inside a savepoint. Expected columns include `appointments.created_by_role` and the others at `20261019000500_appointments_credits.sql:168,293,524`, `audit_log.actor_role` (`20261019000700_ops_notifications_import.sql:252`), and `standing_series` (`20261021000100_standing_series.sql:47`). The query finds the full list; the test doesn't hard-code it.
  - `no stray role literals`: select from `pg_policies` (`qual`, `with_check`) and from `pg_proc.prosrc` in schema `app` every text that matches `'(trainer|consultant|receptionist|manager)'`. Assert that the set of `(object name)` is a subset of an allowlist in the test file. Start the allowlist empty, run the test, and copy the failures into the test file as `TODO_TASK3`. Task 3 must empty that list except for objects whose literal is still correct (the relational trainer/consultant arms), each listed with a one-line reason.
  - `actor_can`: a vice manager acting as `vice_manager` gets true for `staff.admin`, false for `credits.cancel_no_charge` and false for `price_list.edit`. A trainer also holding `manager`, acting as `trainer`, gets false for `staff.admin`.
  - `me_branches role_permissions`: a member + fitness manager account gets one `role_permissions` entry, for `fitness_manager`, with the map's list.
- [ ] **Step 2: Run** `npx -y pnpm@12.4.1 exec vitest run --project db roles-permissions`. Expected: FAIL, because the table is missing.
- [ ] **Step 3: Write the migration.**
  - Widen `staff_role_grants_role_check` (`20261019000300_staff_catalog_hours.sql:64`) and every actor-role CHECK the test finds to the 8 roles.
  - Create and seed `app.role_permissions` from the matrix.
  - Redefine `actor_has_role`, `actor_is_staff` (`20261019001300_api_actor_context.sql:112`) and `me_branches`.
  - Add `actor_can`, with `REVOKE ALL … FROM PUBLIC` and `GRANT EXECUTE … TO app_api`, as the neighbours do.
- [ ] **Step 4: Run** the test file, then the full `--project db` suite. Expected: PASS, except that `no stray role literals` fails with its `TODO_TASK3` list. Mark that test `it.fails` until Task 3, so the suite is green.
- [ ] **Step 5: Commit** `feat(db): role permissions mirror and manager-family role checks`.

### Task 3: SQL function and policy rewrites

**Files:**
- Create: `supabase/migrations/20261101000200_permission_policies.sql`
- Modify: `tests/integration/db/roles-permissions.test.ts` (drop `it.fails`, shrink the allowlist)
- Create: `tests/integration/db/manager-family-rls.test.ts`

**Interfaces:**
- Consumes: `app.actor_can`, `app.role_permissions` (Task 2).
- Produces: RLS where manager-family roles differ:

  | Area | Permission |
  |---|---|
  | `staff_role_grants` and `staff_members` writes | `staff.admin` |
  | branch hours, special dates and branch info | `branch.hours_and_info` |
  | catalog | `catalog.manage` |
  | import batch approval | `import.approve` |
  | member activity and expiry | `members.activity` |
  | admission revoke and recovery | `members.admission` |
  | desk verification decisions | `members.desk_verify` |
  | `credit_ledger` `return` inserts | `credits.cancel_no_charge` for workout appointments. The existing appointment-authorized branch for counselling and consultant meetings stays (spec ruling 11). |
  | `credit_overrides` inserts and updates | the manager family has today's rights, unchanged. Plan 32 removes them. |

- [ ] **Step 1: Write the failing tests** in `manager-family-rls.test.ts`, one `it` per row of the table above. Use `seedStaffActor` with each role and assert who may and may not write. Each row needs at least:
  - one allowed write by a role that has the permission;
  - one refused write by a manager-family role that lacks it (for example `fitness_manager` writing branch hours, `vice_manager` inserting a workout `return`).

  Also: `vice_manager` and `fitness_manager` may book, move and cancel a workout through `app.actor_may_write_appointment`. A `receptionist` may not, as today. `fitness_manager` may write a consultant meeting.
- [ ] **Step 2: Run** `npx -y pnpm@12.4.1 exec vitest run --project db manager-family-rls roles-permissions`. Expected: FAIL.
- [ ] **Step 3: Write the migration.**
  - Add a `WHEN` arm for each new role to `app.actor_may_write_appointment` (latest: `20261027000100_counselling.sql:276`), using `app.actor_can('appointments.manage_workouts')` and `'appointments.manage_consultant_meetings'`.
  - Rewrite the literal role-list policies: packages at `20261027000100_counselling.sql:182`, couples at `20261025000100_couples.sql:190`, couple requests at `20261027000300_couple_requests.sql:173`, plus every other object on the `TODO_TASK3` list.
  - Re-create the policies in the table above with `actor_can(...)`. Each policy is `DROP POLICY IF EXISTS` and then `CREATE POLICY`, with the same name.
- [ ] **Step 4: Run** the two files, then the full db suite. Expected: PASS. The `TODO_TASK3` list is gone; only the reasoned allowlist entries remain.
- [ ] **Step 5: Commit** `feat(db): permission-specific policies for the manager family`.

### Task 4: API permission checks and `/me` role permissions

**Files:**
- Modify: `apps/api/src/auth/actor.ts` (`BRANCH_ROLES` from `STAFF_ROLES`)
- Modify: the 28 files under `apps/api/src` that contain the literal `'manager'` (57 occurrences, found with `grep -rn "'manager'" apps/api/src`), including:
  - `booking/book.ts` (`MAY_BOOK` at 64, 112 and 153)
  - `routes/members.ts:40` (`STAFF`)
  - `members/packages.ts`, `standing/series.ts`, `couples/*`, `cards/load.ts`, `routes/branch-info.ts`
- Modify: `packages/api-contract/src/responses.ts:21-32` (`MeBranch.role_permissions`), then regenerate `packages/api-contract/openapi.json` and the Kotlin models (`node scripts/openapi/kotlin.mjs`)
- Create: `apps/api/test/role-literals.test.ts`, `apps/api/test/manager-family.test.ts`
- Modify: `apps/api/test/me.test.ts`

**Interfaces:**
- Consumes: `can`, `isManagerFamily`, `STAFF_ROLES` (Task 1); the SQL from Tasks 2-3.
- Produces: `MeBranch.role_permissions: { role: string; permissions: string[] }[]`. It is optional in the schema, so an older server still parses.

- [ ] **Step 1: Write the failing tests.**
  - `role-literals.test.ts`: read every `.ts` file under `apps/api/src` and fail on any `'trainer'|'consultant'|'receptionist'|'manager'|'vice_manager'|'fitness_manager'|'area_manager'|'chain_admin'` string literal outside `auth/actor.ts` and the db client types. If a relational check genuinely needs `'trainer'` or `'consultant'` (own trainees, own meetings), it compares `actor.role` against a named constant exported from `roles.ts`, never a literal.
  - `manager-family.test.ts`, over HTTP with `testApp()` and `tokenFor()`:
    - a `vice_manager` books and cancels a workout;
    - a `vice_manager` cancel with `return_credit: true` answers 403 `FORBIDDEN`;
    - a `fitness_manager` moves a session after it starts (D141, D304);
    - a `fitness_manager` `PATCH`ing member activity answers 403;
    - a `receptionist` cancelling a counselling meeting with `return_credit: true` still works.
  - In `me.test.ts`: `role_permissions` lists one entry per live grant and equals `ROLE_PERMISSIONS[role]`.
- [ ] **Step 2: Run** `npx -y pnpm@12.4.1 exec vitest run --project api role-literals manager-family me`. Expected: FAIL.
- [ ] **Step 3: Implement.** Replace each literal check with `can(actor.role, '<permission>')`, using the permission that spec §3 names for that action. `return_credit: true` on a workout needs `credits.cancel_no_charge`. On counselling and consultant meetings it keeps today's check.
- [ ] **Step 4: Run** the `api` and `domain` suites, `npx -y pnpm@12.4.1 typecheck` and the OpenAPI check (`npx -y pnpm@12.4.1 openapi:check`, or the script that CI runs). Expected: all pass, and the Kotlin drift check is clean.
- [ ] **Step 5: Commit** `feat(api): permission checks through can() and /me role permissions`.

### Task 5: Staff serial numbers

**Files:**
- Create: `supabase/migrations/20261101000300_staff_numbers.sql`
- Create: `tests/integration/db/staff-numbers.test.ts`

**Interfaces:**
- Produces:
  - `app.staff_members.staff_number integer NOT NULL`, with `UNIQUE (organization_id, staff_number)` and `CHECK (staff_number >= 1)`;
  - table `app.org_counters(organization_id uuid, counter text, last_value integer NOT NULL DEFAULT 0, PRIMARY KEY (organization_id, counter))`, which has no grants to `app_api`;
  - trigger function `app.assign_staff_number()`, SECURITY DEFINER BEFORE INSERT;
  - guard `app.guard_staff_number()`, BEFORE UPDATE, which raises when `staff_number` changes.

- [ ] **Step 1: Write the failing tests:**
  - `first staff member in a new org is 1, then 2, 3`.
  - `numbers are per organization`: a second org starts again at 1.
  - `concurrent inserts get distinct consecutive numbers`: open two connections, insert in both before either commits, commit both, and expect `{n, n+1}`.
  - `rolled-back insert leaves no committed gap`: insert, roll back, insert, and expect consecutive numbers among the committed rows.
  - `a disabled member keeps the number, and it is never reused`.
  - `update of staff_number is refused` for `app_api` and for the owner.
  - `supplied staff_number on insert is overwritten`.
  - `backfill`: existing rows are numbered by `created_at, id`, and the counter equals the max. Test this through the migration's backfill function on a seeded org, or assert the invariant across the whole local db.
- [ ] **Step 2: Run** `npx -y pnpm@12.4.1 exec vitest run --project db staff-numbers`. Expected: FAIL.
- [ ] **Step 3: Write the migration.** Add the column as nullable, backfill it, set the counters, then `SET NOT NULL` and add the constraints. The trigger does `INSERT INTO app.org_counters … ON CONFLICT (organization_id, counter) DO UPDATE SET last_value = org_counters.last_value + 1 RETURNING last_value`, with counter `'staff_number'`. The eight existing insert sites stay unchanged.
- [ ] **Step 4: Run** the file, then the full db and api suites. Expected: PASS.
- [ ] **Step 5: Commit** `feat(db): per-organization staff serial numbers (D287)`.

### Task 6: Client ID numbers

**Files:**
- Create: `supabase/migrations/20261101000400_customer_numbers.sql`
- Modify:
  - `apps/api/src/members/register.ts:18-56`
  - `apps/api/src/members/project.ts:59` (`projectMember` gains `viewer: 'staff' | 'member'`)
  - `apps/api/src/members/project.ts:122,295` (the loaders pass it, from `actor.role`)
  - `apps/api/src/routes/members.ts:42,76,84`, plus a new `PATCH /branches/:branch_id/members/:id/client-number`
  - `packages/api-contract/src/members.ts:77`: `RegisterMemberBody.client_number`; `Member.client_number` optional; `MemberListQuery.search` doc; `UpdateClientNumberBody`
  - `packages/booking-domain/src/errors.ts`, `packages/strings/src/errors.ts`: `CLIENT_NUMBER_TAKEN` (409), `CLIENT_NUMBER_INVALID` (400)
  - Insert sites: `tests/integration/db/support/fixtures.ts:72` (`seedMember`; add an optional `clientNumber`, defaulting to the next value of a module counter, `String(10000 + (n++ % 90000))`, so numbers never collide within an organization), `tests/integration/db/member-admin.test.ts:172`, `tests/integration/db/rls.test.ts:423,456`
- Create: `tests/integration/db/customer-numbers.test.ts`, `apps/api/test/client-number.test.ts`, `apps/api/test/number-leak.test.ts`

**Interfaces:**
- Consumes: `actor_can` (Task 2), `can` (Task 1), `staff_number` (Task 5, for the leak test).
- Produces:
  - table `app.customer_numbers(organization_id, customer_id PRIMARY KEY REFERENCES app.customers, client_number text NOT NULL CHECK (client_number ~ '^[0-9]{4,5}$'), created_at, updated_at, version)`, with constraint `customer_numbers_org_number_key UNIQUE (organization_id, client_number)`;
  - a deferred constraint trigger `customers_require_number` on `app.customers`;
  - `registerMember(tx, actor, body: RegisterMemberBody, today)`, the same signature, with the body now carrying `client_number`;
  - `updateClientNumber(tx: Tx, actor: ActorContext, memberId: string, body: UpdateClientNumberBody): Promise<Member>`, where `UpdateClientNumberBody = { client_number: string; reason: string; expected_member_version: number }`.

- [ ] **Step 1: Write the failing tests.**
  - db, `customer-numbers.test.ts`:
    - a customer without a number fails at commit;
    - a duplicate number in one org is refused, but the same number in another org is allowed;
    - `'01234'` is kept as is;
    - `'123'`, `'123456'` and `'12a4'` are refused;
    - a member actor's `SELECT` on `app.customer_numbers` returns 0 rows;
    - a trainer at the member's branch sees the row;
    - staff at another org's branch see nothing;
    - a member + trainer account acting as `member` sees 0 rows;
    - an update by `fitness_manager` is refused, and an update by `vice_manager` is allowed.
  - api, `client-number.test.ts`:
    - registering with a number returns `client_number` to staff;
    - a duplicate number answers 409 `CLIENT_NUMBER_TAKEN`;
    - a duplicate phone with a fresh number still answers `PHONE_ALREADY_REGISTERED`;
    - a duplicate of both answers whichever constraint the database raises first; assert it is one of the two codes and that nothing was written;
    - a missing number answers 400;
    - `search=0123` finds the member whose number is `01234` (digit prefix);
    - `PATCH client-number` as `vice_manager` works and writes an `audit_log` row with the reason;
    - `PATCH client-number` as `trainer` answers 403;
    - a stale `expected_member_version` answers 409.
  - api, `number-leak.test.ts`: walk the raw JSON recursively and fail on any key `client_number` or `staff_number`, for each of these responses to a member token, and to a member + manager token acting as `member`:
    - `GET /me`
    - member detail
    - the member's own appointments list
    - the cards and `/team` reads (`routes/cards.ts`)
    - member-side couple requests
- [ ] **Step 2: Run** `npx -y pnpm@12.4.1 exec vitest run --project db customer-numbers` and `npx -y pnpm@12.4.1 exec vitest run --project api client-number number-leak`. Expected: FAIL.
- [ ] **Step 3: Write the migration.**
  - Backfill existing customers with `'9' || lpad(n::text, 4, '0')` (90001, 90002, …; D305), in `created_at, id` order per organization. The migration raises if an organization has more than 9999 customers.
  - RLS: SELECT when `app.actor_is_staff()` and the customer has a member record in a branch where the actor holds a live grant. INSERT needs `actor_can('members.register')`. UPDATE needs `actor_can('members.edit_client_number')`.
  - In `register.ts`, insert the number inside its own savepoint after the customer row. Map 23505 on `customer_numbers_org_number_key` to `CLIENT_NUMBER_TAKEN`, by checking the constraint name (`err.constraint`), and keep the existing phone mapping for the phone savepoint.
  - The member projection fills `client_number` only when `viewer === 'staff'`.
  - Update the five insert sites. The negative authorization tests in `rls.test.ts` must still fail for their original reason, so give them valid numbers.
- [ ] **Step 4: Run** the db, api and domain suites, typecheck and the OpenAPI check. Expected: PASS.
- [ ] **Step 5: Commit** `feat: required client ID numbers, staff-only (D286)`.

### Task 7: Staff administration API

**Files:**
- Create: `supabase/migrations/20261101000500_staff_admin.sql` (rewrite `app.guard_staff_phone`, `20261019002500_staff_phone.sql:28`)
- Create: `apps/api/src/staff/admin.ts`, `apps/api/src/routes/staff-admin.ts`
- Modify: the route registry that mounts branch routes (the same file that mounts `routes/members.ts`)
- Create: `packages/api-contract/src/staff.ts`
- Modify: `packages/api-contract/src/index.ts`, `openapi.json`, Kotlin models
- Modify: `packages/booking-domain/src/errors.ts`, `packages/strings/src/errors.ts`
- Create: `apps/api/test/staff-admin.test.ts`, `tests/integration/db/staff-admin.test.ts`

**Interfaces:**
- Consumes: `mayGrant`, `ROLE_RANK`, `can` (Task 1); `actor_can` (Task 2); `staff_number` (Task 5).
- Produces:
  - `StaffRow = { staff_id, staff_number, display_name, phone_e164, state: 'invited'|'active'|'disabled', roles: StaffRole[], version }`
  - `GET /branches/{branch_id}/staff` → `{ staff: StaffRow[] }`
  - `POST /branches/{branch_id}/staff`, with an `Idempotency-Key` header, body `{ display_name, phone_e164, form_of_address?, roles: StaffRole[] }`, returning 201 `StaffRow`. If the org already has a staff row with that phone, the call adds grants in this branch and returns 200.
  - `POST /branches/{branch_id}/staff/{id}/roles` with `{ add: StaffRole[], remove: StaffRole[], reason, expected_version }` → `StaffRow`
  - `POST /branches/{branch_id}/staff/{id}/deactivate` with `{ reason, expected_version }` → `StaffRow`
  - Errors: `ROLE_GRANT_FORBIDDEN` (403), `LAST_OWN_MANAGER_ROLE` (409), `STAFF_PHONE_TAKEN` (409). The existing version-conflict code applies to `expected_version`.

- [ ] **Step 1: Write the failing tests.**
  - api:
    - a `manager` lists staff with `staff_number`;
    - a `fitness_manager` lists and gets 403;
    - a `manager` creates a trainer, and the response has the `invited` state and the next `staff_number`;
    - the same phone in another branch of the same org adds grants and no new row;
    - a `vice_manager` grants `vice_manager` (allowed) and `manager` (`ROLE_GRANT_FORBIDDEN`);
    - a `manager` grants `manager` (`ROLE_GRANT_FORBIDDEN`) and `area_manager` (`ROLE_GRANT_FORBIDDEN`);
    - a manager removing their own only manager-family role gets `LAST_OWN_MANAGER_ROLE`;
    - deactivate revokes this branch's grants only, and `state` becomes `disabled` only when no grant remains in any branch;
    - future appointments of a deactivated trainer stay;
    - each write leaves an `audit_log` row with `subject_kind 'staff'`;
    - replaying the same idempotency key returns the first result.
  - db: `app_api` with `staff.admin` may set a staff phone on insert, while an account setting its own staff phone is still refused (D167). Without `staff.admin`, a phone insert is refused.
- [ ] **Step 2: Run** `npx -y pnpm@12.4.1 exec vitest run --project api staff-admin` and `--project db staff-admin`. Expected: FAIL.
- [ ] **Step 3: Implement** the migration, the domain calls in `staff/admin.ts`, and the routes. Follow the error and idempotency pattern of `routes/members.ts`.
- [ ] **Step 4: Run** the api, db and domain suites, typecheck and the OpenAPI check. Expected: PASS.
- [ ] **Step 5: Commit** `feat(api): staff administration (D137, D297, D298)`.

### Task 8: Link a staff row to its account by verified phone

**Files:**
- Create: `supabase/migrations/20261101000600_staff_account_link.sql`. It redefines `app.complete_phone_attach` (latest: `20261028000100_desktop_devices.sql:277`) and `app.desk_request_approve` (latest: `20261024000300_desk_minors.sql:165`), and adds `app.link_staff_by_phone(p_account uuid, p_phone text)`.
- Modify: `apps/api/src/staff/admin.ts` (call the link after create when an account with that verified phone exists)
- Create: `tests/integration/db/staff-account-link.test.ts`; extend `apps/api/test/staff-admin.test.ts`

**Interfaces:**
- Consumes: the staff create path (Task 7).
- Produces: `app.link_staff_by_phone(p_account uuid, p_phone text) RETURNS integer`, the number of rows linked. It is SECURITY DEFINER and owner-only, called from the two functions above and from staff create. It sets `account_id` and `state = 'active'` on every `invited` staff row with that phone, in any organization. It raises `STAFF_PHONE_TAKEN` when a matching row is already linked to a different account.

- [ ] **Step 1: Write the failing tests:**
  - an `invited` staff row becomes `active` and linked when its account completes the WhatsApp phone attach;
  - the same happens on desk approval;
  - a staff row created after the account is already verified is linked at create;
  - a row already linked to account A is refused for account B with `STAFF_PHONE_TAKEN`, and the phone attach rolls back;
  - a `disabled` row is not reactivated;
  - after linking, `/me` lists the new staff role and its `role_permissions`.
- [ ] **Step 2: Run** `npx -y pnpm@12.4.1 exec vitest run --project db staff-account-link` and `--project api staff-admin`. Expected: FAIL.
- [ ] **Step 3: Implement.** Copy each redefined function's latest body exactly, and add only the `link_staff_by_phone` call after the phone is set.
- [ ] **Step 4: Run** the db and api suites. Expected: PASS, including the existing `phone-challenges`, `desk-verification` and `desktop-devices` tests.
- [ ] **Step 5: Commit** `feat(db): link invited staff to their account by verified phone`.

### Task 9: Clients recognize the new roles

**Files:**
- Modify:
  - `apps/android/app/src/main/kotlin/dev/omni/pilot/api/ActingRole.kt:4-10` (four values)
  - `apps/android/app/src/main/kotlin/dev/omni/pilot/gate/Gate.kt:36` (`STAFF_ORDER`: chain_admin, area_manager, manager, vice_manager, fitness_manager, receptionist, consultant, trainer)
  - `packages/strings/src/catalog.en.ts:107-111` and `catalog.he.ts:142-146` (`account.role.vice_manager|fitness_manager|area_manager|chain_admin`; Hebrew through `g(masc, fem, slash)`, marked for the pending Hebrew review); `account.role.manager` now reads "Branch manager"
  - the Android strings generated from `packages/strings`, if the drift check needs it
- Test: the Android Gate unit test (next to `Gate.kt`'s existing tests), `packages/strings` parity test, desktop `AccountPage` test

**Interfaces:**
- Consumes: `STAFF_ROLES` (Task 1), the regenerated Kotlin `StaffRole` (Task 4).

- [ ] **Step 1: Write the failing tests:**
  - Android: `rolesAt` for an account holding only `vice_manager` returns `[vice_manager]`, and `defaultRole` picks `manager` over `vice_manager`.
  - strings: every `STAFF_ROLES` value has an `account.role.*` key in en and he.
  - desktop: `AccountPage` renders the label for `fitness_manager`.
- [ ] **Step 2: Run** `npx -y pnpm@12.4.1 test:desktop`, the strings test, and `apps/android/gradlew -p apps/android testDebugUnitTest` (or `GATE_ANDROID=1 bash scripts/gate.sh`). Expected: FAIL.
- [ ] **Step 3: Implement.** No UI gating changes here. The existing `== ActingRole.manager` and `role === 'manager'` checks stay; spec §1 gives them to plans 34 (17 Android hits) and 35 (desktop hits). In both apps, a new role sees what a non-manager staff role sees until then.
- [ ] **Step 4: Run** the same commands. Expected: PASS.
- [ ] **Step 5: Commit** `feat(clients): recognize the new staff roles`.

### Task 10: Docs, the gate, and handoff

**Files:**
- Modify:
  - `docs/PERMISSIONS.md` (the spec §3 matrix as the maintained table)
  - `docs/pilot/DATA_MODEL_AND_API.md` (roles, `customer_numbers`, `staff_number`, the staff admin endpoints)
  - `docs/API.md` (new endpoints and error codes)
  - `docs/DATABASE.md`
  - `docs/STATUS.md`
  - `docs/WORKLOG.md` (append, in the `docs/COLLABORATION.md` format)
- Already on this branch: `docs/superpowers/specs/2026-11-01-roles-packages-numbers-design.md`

- [ ] **Step 1: Update the docs.** Where `manager` is stored, the docs say it means branch manager.
- [ ] **Step 2: Run** `bash scripts/gate.sh`. Expected: every stage passes. Quote the summary lines in the WORKLOG entry.
- [ ] **Step 3: Commit** `docs: plan 30 roles, permissions and numbers`. Run the manifest steps first.
