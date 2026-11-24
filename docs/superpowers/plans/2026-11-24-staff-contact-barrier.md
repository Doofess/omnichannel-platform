# Staff contact barrier in the database (D506) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `app_api` can no longer read a staff member's email or home address from `app.staff_members` in any context. The only API read path is a permission-checked definer function, and tests show that a client asking for the staff list, or reading any list it may read, gets no other person's email, address or birth date.

**Architecture:** One new migration revokes `app_api`'s table-level `SELECT` on `app.staff_members` and grants `SELECT` on every column except `email`, `home_country`, `home_city_code`, `home_street` and `home_house_number`. It also adds `app.staff_admin_contacts()`, a `SECURITY DEFINER` function that returns `(staff_id, email, home_address)` for the staff rows the acting `staff.admin` role administers, and no rows for anyone else. `loadRows` in `apps/api/src/staff/admin.ts` LEFT JOINs that function instead of reading the columns. The person's own values keep coming from the existing definer functions. No wire shape changes.

**Tech Stack:** PostgreSQL (Supabase migrations, column privileges), Hono, Drizzle raw SQL, Vitest (`db` and `api` projects).

**Spec:** `docs/DECISIONS.md` rows D506 (the barrier and the client test) and D467 (the audience: only `staff.admin` holders and the person themself see a staff member's email and home address; clients never see another person's email, home address or birth date). The user's words, 2026-11-23: "we must make sure that certian fields like email and addresses are only visible to staff. i don't want other members seeing other users seeing other people's info such as those 2".

## Findings that change a ruling

1. **Ruling 2, the function's reach.** "Exactly the rows the staff list shows" is too narrow, because `loadRows` is not only the list.
   - `loadRow(staffId)` (`admin.ts:110-114`) runs `loadRows` in single mode. That mode uses a `left join` with no branch filter (`admin.ts:76-79`) and builds the `StaffRow` answer of every staff-administration write: create (`:303-314`, `:346`), roles (`:385-400`), names (`:434-439`), details (`:473-484`) and access (`:521-541`).
   - Those writes reach a person through `assertReach(…, true)` (`:153-160`), which is `app.staff_in_actor_branch(id)` (`20261101000220_staff_member_ceiling.sql:29`). That function is true for the actor themself, for a person with a live grant in this branch, and for a person with no live grant anywhere in the organization.
   - With a list-only reach, a POST `…/roles` that removes someone's last role (`staff-admin.test.ts:441`) would answer `email: null`, because that person has no live grant anywhere afterwards.
   - **So the reach is the D297 administration reach:** `sm.organization_id = app.ctx_org() AND app.actor_can('staff.admin') AND app.staff_in_actor_branch(sm.id)`. The list is a subset of it by the function's own second clause, so the list cannot drift from it.
   - **The organization filter is mandatory.** `staff_in_actor_branch`'s `NOT EXISTS` clause filters grants by `ctx_org()`, so a staff row of another organization has no grants there and passes.
   - **One answer changes on the wire.** POST `…/roles` that removes the last role here from a person who keeps a live role in another branch now answers `email: null, home_address: null`. That person is out of this branch's reach (D408), and the list drops them too. Pinned in Task 2.

## Coordinator rulings (binding; they override the task text below)

1. **Finding 1 is accepted**, with its one changed answer: removing the last role here from a person who keeps a role in another branch answers `email: null, home_address: null, birth_date: null`. Reported to the user as a ruling.
2. **The staff birth date joins the barrier; gender does not.** D467 names the audience of a staff member's birth date in the same sentence as the email and the home address ("only managers other than the fitness manager (`staff.admin`) see a staff member's birth date, email and home address"), and today any staff role can read it from the database. This enforces a rule already decided; it is no new product rule. Gender stays readable: D467's sentence does not name it. Reported to the user as a ruling. It changes the tasks so:
   - **Migration:** `birth_date` is left out of the column grant too. The unreadable columns are six: `email`, `home_country`, `home_city_code`, `home_street`, `home_house_number`, `birth_date`. The granted list is `id, organization_id, account_id, display_name, form_of_address, state, created_at, updated_at, version, phone_e164, staff_number, name_he, name_en, gender`.
   - **Function:** `app.staff_admin_contacts() RETURNS TABLE (staff_id uuid, email text, home_address jsonb, birth_date date)`.
   - **API:** `loadRows` (`apps/api/src/staff/admin.ts:72`) reads `birth_date` from the function (`c.birth_date::text as birth_date`), and the before-image read in `updateStaffDetails` (`admin.ts:468-470`) reads `gender` from the table and `birth_date` from the function for that staff id (after `assertReach` the person is in the function's reach; say so in the report if you find a path where they are not). The `UPDATE ... SET birth_date = ...` stays as it is: `UPDATE` remains a table-level privilege.
   - **Tests, Task 1:** every test that lists the five unreadable columns lists six; "the other columns read as before" selects `id, name_he, name_en, state, gender` (no `birth_date`); the function tests assert `birth_date` beside the email and the address; one more test: `PATCH` details by a manager still changes and returns the birth date (API test in Task 2) and `app.me_details()` still returns the person's own birth date.
   - **Tests, Task 2:** a manager's `GET /staff` and the write answers carry the same `birth_date` as before; the client scans already refuse a `birth_date` key of another person.
   - **Docs, Task 3:** the barrier is described with six columns and the function with `birth_date`.
3. Before applying the migration to the local database, the `loadRows` switch must already be in the working tree: the local API on port 8790 runs from this working tree and the user may be using the emulator.

## Decisions on the plan's open points

1. **"No rows", not a raise.** The read functions of this kind filter their rows in `WHERE`: `app.branch_team()` (`20261117000100_names_two_languages.sql:292`) and `app.member_provider_directory()`. The functions that raise `STAFF_GRANT_REQUIRED` (`app.desk_requests_open()`, `app.lock_staff_in_order`) are write or work-queue paths. A raise here would never reach the wire anyway: the API reaches the function only after `requirePermission` (`routes/staff-admin.ts:47`) and `whoIs` (`members/status.ts:28-35`).
2. **Shape:** `app.staff_admin_contacts() RETURNS TABLE (staff_id uuid, email text, home_address jsonb)`, with no arguments.
   - `home_address` is built inside the function by `app.home_address_json(…)` (`20261123000300:1448`), the same call `loadRows` makes today (`admin.ts:73`).
   - So the API never handles the four raw columns, and the JSON comes from the same function as today.
3. **Permission helper:** `app.actor_can('staff.admin')`. It is already used by the definer functions `app.lock_staff_in_order`, `app.link_staff_for_phone` and `app.member_hide_for_staff`, and by the `staff_members_insert`/`staff_members_update` policies.
   - It checks the acting role (D380), a writable live grant in the branch, the session, branch sign-out (D502), the staff phone (D167) and access on (D499).
   - Local `app.role_permissions` holds `staff.admin` for manager, vice_manager, area_manager and chain_admin (not fitness_manager).
   - `staff.access` is manager, area_manager and chain_admin, a subset (`packages/booking-domain/src/roles.ts:94-96`). So `setStaffAccess`'s answers are covered.
   - A read-only manager grant would get no rows. None exists in use: every grant is written with `can_write = true` (`admin.ts:163-169`).
4. **Privileges:** revoke the table-level `SELECT` only.
   - Table-level `INSERT` and `UPDATE` stay, so `update … set email = …` still reaches the trigger `guard_person_contact` and answers `FORBIDDEN`, not 42501 (`person-details.test.ts:1062-1087`).
   - The granted columns, checked in the live local database: `id, organization_id, account_id, display_name, form_of_address, state, created_at, updated_at, version, phone_e164, staff_number, name_he, name_en, gender, birth_date`. The old `home_address` column is dropped.
5. **Task split:** the `loadRows` switch goes into Task 1, in the same commit as the revoke. The revoke alone turns every staff-administration answer into a 500 (42501). Task 2 then holds the API-level leak tests.
6. **Customers need nothing.** The `customers_select` policy already matches D467's reach for a client's email and birth date:
   - a member sees only their own row;
   - a trainer sees only their own trainees;
   - other staff see every row, and every other staff role holds `members.edit_names`.

   So the barrier is staff-only, as D506 says.
7. **Clients and contract:** no response shape changes, so there is no OpenAPI change and nothing to pair in Android or Windows (D431).
8. **Cost:** definer functions are never inlined, so each `loadRow` computes every in-reach row of the organization (tens at pilot size). The permission check is written as a scalar subquery so that it runs once per call.

Checked while writing this plan (local database and repo, 2026-11-24):

- **API statements.** The only `app_api` statement that names the five columns is `loadRows` (`apps/api/src/staff/admin.ts:71-73`).
  - The other API readers of `staff_members` name other columns only: `auth/session.ts:180`, `booking/load.ts:297,334,633`, `cards/load.ts:98`, `credit-requests/list.ts:56-57`, `members/assignments.ts:38`, `members/consultants.ts:35,128`, `members/project.ts:50,52`, `routes/inbox.ts:52`, `sales/history.ts:64`, `tours/load.ts:65,73,138`, and the rest of `admin.ts`: `:144,188,199,240,297,335,431,437,469,482,531,568`.
  - None of the `admin.ts` statements uses `RETURNING`, and none reads the five in `WHERE`.
  - There is no `select *`, `sm.*`, `to_jsonb(sm)` or `RETURNING *` on the table in `apps/api/src`, `packages/*/src` or `scripts/`. `count(*)` (worker `handlers.ts:758`, `rls.test.ts:515`) needs only some column.
  - Checked read-only as `app_worker`, which already holds column-only grants on this table: `to_jsonb(sm)` is refused with "permission denied for table staff_members", and `count(*)` passes.
- **Functions** whose source names the columns (live `pg_proc` query):
  - `app.me_details()`, `app.set_my_details(…)` and `app.set_my_contact(…)` are all `SECURITY DEFINER` with `search_path=""`. Their latest definitions are `20261124000100:168`, `20261124000100:60` and `20261123000300:1638`. Nothing changes in them.
  - `app.orphan_auth_users_sweep` reads `auth.users.email`, not staff.
  - `app.guard_person_contact()` (`20261123000300:1410`) is an invoker trigger function that reads `NEW`/`OLD`. Record fields in a trigger are not subject to column privileges.
  - The invoker helpers `account_acts_as_staff` and `account_has_staff_photo` read only `id`, `account_id`, `state` and `organization_id`.
- **Policies, views and constraints.** No policy and no view references the five. The seven checks and the `home_city_code` foreign key are not privilege-checked.
- **Other roles.**
  - `app_worker` holds column grants on 8 columns (`account_id, display_name, form_of_address, id, name_en, name_he, organization_id, state`); they stay.
  - `app_operator` is `NOINHERIT` with `app_api` granted (`20261019001300:18-26`), so member-import's `SET LOCAL ROLE app_api` (`packages/member-import/src/db.ts:43`) gets the new column set. It reads staff only through the definer import functions.
  - Branch setup reads `id, state, display_name, staff_number` (`packages/branch-setup/src/setup.ts:157,171`).
  - `anon`, `authenticated` and `service_role` hold no privilege on the table.
- **Tests.** No test was found by grep that selects the five as `app_api`.
  - The `app_api` guard tests use `UPDATE` (`person-details.test.ts:1062-1087`, `staff-address.test.ts:215-235`).
  - The `has_table_privilege` tests do not name `staff_members`.
  - The full `test:db` and `test:api` runs in Tasks 1 and 2 confirm this.
- **Schema tooling.** There is no Drizzle table schema (raw SQL only), and no schema snapshot or drift script in `scripts/`.

## Open points for the user

1. **Staff birth date (and gender).** Today any staff role can read every staff member's `birth_date` and `gender` from the database (the `staff_members_select` policy is organization-wide for staff). Only the API keeps them to the `staff.admin` list. PERMISSIONS.md lists gender with them. Adding them to the barrier would take:
   - excluding `birth_date` (and `gender`) from the column grant in this migration;
   - returning them from `app.staff_admin_contacts()`;
   - changing `admin.ts:72` (read them from the function) and `admin.ts:469`, the before-image read in `updateStaffDetails`, which runs as `app_api` and would read them through the function (the person is in reach after `assertReach`).

   No invoker function reads `birth_date`. The size is about one more test block per task, with no client change. If the answer is yes, it fits this branch before Task 2.
2. **The one changed answer** (Finding 1): removing the last role here from a person who keeps a role in another branch answers without their email and address. This is recommended as correct under D408. Confirm it, or ask for that answer to keep them.

## Global Constraints

- Branch `feat/staff-contact-barrier`. Migrations already on `main` are never edited; the new one is `supabase/migrations/20261124000200_staff_contact_barrier.sql`.
- No `supabase db reset` and no full `scripts/gate.sh` while implementing.
  - Apply the migration with `npx supabase migration up --local`, and tell the coordinator before applying it. It takes privileges away on the shared local database, so any checkout without Task 1's `loadRows` switch (`main`, other agents' worktrees) gets 500 on every staff-administration route from then on.
  - On staging, the migration and the API change must land together: the old API breaks after the migration, and the new API breaks before it.
  - To re-apply it after an edit, run the file through `docker exec -i supabase_db_omnichannel-platform psql -U postgres -v ON_ERROR_STOP=1 < supabase/migrations/20261124000200_staff_contact_barrier.sql`; it is safe to run again.
- pnpm runs as `npx -y pnpm@12.4.1`.
- No new user-facing string, no new error code and no OpenAPI change.
- Generated files are never edited by hand: `packages/api-contract/openapi.json`, `apps/android/**/api/model/**`.
- Never read `.env` files. Use synthetic data only (`@example.invalid` emails).
- Workers do not commit. Each task ends by handing its files and the commit message to the coordinator.
- Every DB-test actor is seeded with `{ write: true }`. `app.actor_can` needs a writable grant, and a refused actor's empty answer must come from the missing permission, not from a read-only grant.
- Docs are edited only with a byte-level Python script (Task 3), never with a text editor tool. `docs/DECISIONS.md`, `docs/WORKLOG.md` and `docs/STATUS.md` are the coordinator's.
- Checks: `npx vitest run --project db <names>`, `npx vitest run --project api <names>`, `npx -y pnpm@12.4.1 test:db`, `npx -y pnpm@12.4.1 test:api`, `npx -y pnpm@12.4.1 typecheck`.

## Review Focus

1. **A later column on `app.staff_members`** (the queued first/last-name split will add some): without its own `GRANT SELECT (col) … TO app_api`, every staff read as `app_api` fails with 42501. The privilege test reads every column of the table and expects exactly the five to be unreadable, so a column added without a decision fails loudly. Pinned by Task 1.
2. **Another organization's staff:** a staff row of another organization (no grants in the caller's organization) is never returned by `app.staff_admin_contacts()`, although `staff_in_actor_branch` is true for it. Pinned by Task 1.
3. **The acting role decides, not the account (D380):**
   - an account holding manager and trainer grants in the branch gets no rows acting as trainer and gets them acting as manager;
   - a member account that sends `X-Acting-Role: manager` on `GET /staff` gets 403 `STAFF_GRANT_REQUIRED`.

   Pinned by Tasks 1 and 2.
4. **The write answers keep the values for a person in reach.** The `StaffRow` answers of PATCH names, PATCH details, PUT access and POST roles (including a removal that leaves no grant anywhere) carry the same `email` and `home_address`. The only `null` is Finding 1's case. Pinned by Task 2.
5. **Own values still reach the person:**
   - a staff member's `app.me_details()` returns their own email and address, and `app.set_my_contact` still saves them;
   - a member's `GET /me` and own member detail still carry their own email and birth date.

   Pinned by Tasks 1 and 2.

---

## Tasks

### Task 1: migration, the `loadRows` switch, database tests

**Files:**
- Create: `supabase/migrations/20261124000200_staff_contact_barrier.sql`, `tests/integration/db/staff-contact-barrier.test.ts`
- Modify: `apps/api/src/staff/admin.ts:69-80` (`loadRows` only)
- Regression (run, expected unchanged): `tests/integration/db/person-details.test.ts`, `staff-address.test.ts`, `staff-photo.test.ts`, `rls.test.ts`, `worker-rls.test.ts`, `actor-context.test.ts`; `apps/api/test/staff-admin.test.ts`, `staff-details.test.ts`, `staff-access.test.ts`, `staff-names.test.ts`, `manager-family.test.ts`

**Interfaces:**
- Produces (SQL, in this order in the migration):
  1. `REVOKE SELECT ON app.staff_members FROM app_api;`, then `GRANT SELECT (id, organization_id, account_id, display_name, form_of_address, state, created_at, updated_at, version, phone_e164, staff_number, name_he, name_en, gender, birth_date) ON app.staff_members TO app_api;`. Table-level `INSERT` and `UPDATE` and every `app_worker` grant are not touched.
  2. `app.staff_admin_contacts() RETURNS TABLE (staff_id uuid, email text, home_address jsonb)`:
     - `LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''`.
     - Rows: `FROM app.staff_members sm WHERE sm.organization_id = app.ctx_org() AND (SELECT app.actor_can('staff.admin')) AND app.staff_in_actor_branch(sm.id)`.
     - `home_address` is `app.home_address_json(sm.home_country, sm.home_city_code, sm.home_street, sm.home_house_number)`. No `ORDER BY`.
     - Then `REVOKE ALL ON FUNCTION app.staff_admin_contacts() FROM PUBLIC; GRANT EXECUTE ON FUNCTION app.staff_admin_contacts() TO app_api;`. `app_worker` gets nothing. This satisfies `rls.test.ts:766` and `actor-context.test.ts:58`.
  3. A header comment that:
     - cites D506 and D467;
     - gives the reach and why it is the D297 reach (Finding 1), and why the organization filter is required;
     - says that "no rows" follows `app.branch_team()`;
     - says that trigger functions read `NEW`/`OLD` without column privileges, and that checks and foreign keys are not privilege-checked;
     - says that the own values stay with `app.me_details`/`set_my_details`/`set_my_contact` (definer);
     - says that **a new column on `app.staff_members` needs its own `GRANT SELECT (…) TO app_api`**;
     - lists the readers checked ("Checked while writing this plan" above);
     - ends with "Safe to run again".
- Produces (API): `loadRows` keeps its signature and `RowSet`. It adds `left join app.staff_admin_contacts() sc on sc.staff_id = sm.id` and selects `sc.email, sc.home_address` in place of `sm.email` and the `app.home_address_json(sm.…)` call. The join order, the `where` and the `order by` are unchanged.
- Test helpers, local to the new file: `ctxOf(b, actor)` and `accountCtx(actor)` as `staff-address.test.ts:29-30`, and `setMyContact` as `staff-address.test.ts:44-51`.

- [ ] **Step 1: Write the failing tests in `staff-contact-barrier.test.ts`**

The world (one `beforeAll`, all staff `{ write: true }`):
- `b = seedBranch()`, `b2 = seedBranchIn(b.orgId)` and `other = seedBranch()`.
- In `b`: `manager`, `vice` (vice_manager), `fitness` (fitness_manager), `trainer`, `consultant`, `receptionist`, a `member` (`seedMemberActor`), and `dual`. `dual` is `seedStaffActor(b, 'manager')` plus an owner-inserted live `trainer` grant for the same staff id in `b`, with `can_read true, can_write true`, so that acting as trainer it is a real, authorized trainer.
- `trainer2` in `b2` only, and `manager2` in `b2`.
- `foreign` is a trainer of `other`.
- `retired`: `seedStaff(b.orgId)`, with the owner setting `state = 'disabled'`, and no grant.
- The owner stores an email (`<name>@example.invalid`) and the address city 5000, `'הרצל'`, `'1'` (as `person-details.test.ts:100-102`) on `trainer`, `trainer2`, `foreign`, `retired` and `manager`.

```ts
const FIVE = ['email', 'home_city_code', 'home_country', 'home_house_number', 'home_street'];
const WORKER = ['account_id', 'display_name', 'form_of_address', 'id', 'name_en', 'name_he', 'organization_id', 'state'];
const contacts = (br: Branch, a: Actor) =>
  asApi(ctxOf(br, a), (tx) => tx`select staff_id::text as id, email, home_address from app.staff_admin_contacts()`);
```

- `describe('privileges')`:
  - `'app_api reads every column but the five and keeps INSERT and UPDATE; app_worker is unchanged'`. Over `pg_attribute` (`attrelid = 'app.staff_members'::regclass`, `attnum > 0`, `not attisdropped`), with `has_column_privilege(role, attrelid, attnum, 'SELECT')`:
    - the unreadable columns for `app_api`, sorted, equal `FIVE`;
    - the readable columns for `app_worker`, sorted, equal `WORKER`;
    - `has_table_privilege('app_api', 'app.staff_members', …)` gives `{ sel: false, ins: true, upd: true, del: false }`.
  - `'staff_admin_contacts is a definer function with an empty search_path, executable by app_api only'`, in the style of `booking-helpers.test.ts:184-190`: `{ api: true, worker: false, anon: false, authenticated: false, pub: false, definer: true }`, and `config` contains `search_path=""`.
- `describe('direct reads are refused in every context')`, for the contexts `member`, `trainer`, `manager` and `accountCtx(manager)`. All the refusals use `expectSqlState(…, '42501')`:
  - each of the five through `tx.unsafe(\`select ${col} from app.staff_members limit 1\`)`;
  - `select * from app.staff_members`;
  - `select to_jsonb(sm) from app.staff_members sm`;
  - `select sm from app.staff_members sm`;
  - `select 1 from app.staff_members where email is not null`.

  Positive controls in the same contexts: `select count(*)::int as n from app.staff_members` passes.
- `'the other columns read as before under the row policies'`, selecting `id, name_he, name_en, state, gender, birth_date`:
  - the `trainer` context reads `manager`'s row, and `trainer2`'s row of the same organization (the policy is organization-wide), giving 1 row each;
  - the `member` context reads 0 rows, with no error;
  - `foreign`'s row reads 0 rows from `b`.
- `describe('app.staff_admin_contacts()')`:
  - `'a manager gets the people in reach: the branch staff, themself and a person with no grant left'`:
    - the ids include `trainer`, `manager` and `retired`, and exclude `trainer2` and `foreign`;
    - `trainer`'s row has `email: 'trainer@example.invalid'`, and its `home_address` is deep-equal to the owner's `select app.home_address_json(home_country, home_city_code, home_street, home_house_number) as j from app.staff_members where id = ${trainer.staffId}`;
    - every row with no stored address has `home_address: null`.
  - `'a vice manager gets the same ids as the manager'`.
  - `'a member, a trainer, a consultant, a receptionist and a fitness manager get no rows'`: each `toEqual([])`, and `accountCtx(manager)` gives `[]`.
  - `'the acting role decides: dual gets nothing as trainer and the rows as manager'`.
  - `'the manager of another branch gets that branch's people only'`: `manager2` in `b2` gets `trainer2` and not `trainer`.
  - `'another organization's staff never appear'`: in `other`, a manager of `other` (`seedStaffActor(other, 'manager', { write: true })`) gets `foreign` and none of `b`'s ids. In `b`, no context returns `foreign`.
  - `'no rows once the session is revoked, or with access off here'`: the owner sets `session_access.state = 'revoked'` for one manager, which gives `[]`. For a second manager, the owner inserts `app.staff_branch_access_off (organization_id, branch_id, staff_id, turned_off_by_account_id)`, which gives `[]`.
- `describe('own values')`:
  - `'a staff member reads and saves their own email and address through their own functions'`:
    - `setMyContact(trainer, 'own@example.invalid', {city: 5000, street: 'דיזנגוף', house: '2'}, true, true)` returns a version;
    - `app.me_details()` in `accountCtx(trainer)` then has `email: 'own@example.invalid'` and `home_address.street: 'דיזנגוף'`;
    - the manager's `contacts(b, manager)` row for `trainer` shows the same values.
  - The write guard is not duplicated here: Step 5 reruns `person-details.test.ts:1062` and `staff-address.test.ts:215-235` unchanged.

- [ ] **Step 2: Run them to see them fail**
  Run: `npx vitest run --project db staff-contact-barrier`
  Expected: FAIL. `app.staff_admin_contacts()` does not exist, the unreadable set is `[]`, and the direct selects pass.

- [ ] **Step 3: Write the migration, then apply it**
  Run: `npx supabase migration up --local`
  Expected: `Applying migration 20261124000200_staff_contact_barrier.sql...` and no error.

- [ ] **Step 4: See the one API statement break before the switch**
  Run: `npx vitest run --project api staff-admin`
  Expected: FAIL. `GET /staff` and the write answers are 500 (`permission denied for table staff_members`, 42501). This shows that `loadRows` is the statement that breaks.

- [ ] **Step 5: Switch `loadRows` to the function, then run everything touched**
  Run: `npx vitest run --project db staff-contact-barrier person-details staff-address staff-photo rls worker-rls actor-context && npx vitest run --project api staff-admin staff-details staff-access staff-names manager-family number-leak`
  Expected: PASS
  Run: `npx -y pnpm@12.4.1 test:db && npx -y pnpm@12.4.1 test:api && npx -y pnpm@12.4.1 typecheck`
  Expected: PASS. Report any failing file by name, and do not adapt it without reporting.

- [ ] **Step 6: Hand back for commit:** the migration, `admin.ts` and the new test file, with the message `feat(db): staff email and home address only through app.staff_admin_contacts (D506)`.

### Task 2: API tests, a client asking for the staff list and every client read

**Files:**
- Create: `apps/api/test/contact-leak.test.ts`
- Modify: `apps/api/test/staff-details.test.ts`. Add a describe after `:334`, and widen `send`'s method union (`:37`) to include `'PUT'`.

**Interfaces:**
- Consumes: Task 1's barrier through the HTTP API only, plus the existing helpers `seedBookingWorld`, `assignTrainer` (`./support/booking.js`), `linkDirect` (`./support/couples.js`), `testApp`, `tokenFor` (`./support/harness.js`), `seedBranch`, `seedMember` and `seedMemberActor`.
- Produces: tests only. No source change. If a test shows a leak or a changed answer, stop and report it with the JSON path.

- [ ] **Step 1: Write `contact-leak.test.ts`, modelled on `number-leak.test.ts`**

The world:
- `w = seedBookingWorld()`, with `dual` built as `number-leak.test.ts:47-61` (member `w.mB`, also a manager in another organization).
- The owner stores distinct synthetic values on `w.trainerA`, `w.trainerB`, `w.consultant`, `w.receptionist` and `w.manager`:
  - email `${name}.d506@example.invalid`;
  - birth date `1970-0N-1N`, one per person;
  - home address city 3000, `STREET = 'רחוב בן יהודה'`, house `'77ב'`, as `staff-details.test.ts:23-25,77-79`.
- The partner `w.mOther` gets the customer email `partner.d506@example.invalid` and birth date `1969-02-02`, linked to `w.mA` with `linkDirect` by `w.consultant`.
- `dual` gets its own partner, as `number-leak.test.ts:64-73`: `seedMemberActor(w.b)`, `assignTrainer` to `w.trainerB`, then `linkDirect`. That partner gets the email `partner2.d506@example.invalid` and birth date `1968-03-03`, and both values go into `OTHERS_VALUES`.
- The reader `w.mA` gets the own email `own.d506@example.invalid` and birth date `1991-01-11`.

```ts
const SECRET_KEYS = new Set(['email', 'birth_date', 'home_address', 'home_country', 'home_city_code', 'home_street', 'home_house_number', 'street', 'house_number']);
/** Every path at which a secret key appears anywhere in the JSON (as number-leak.test.ts:30). */
function leaks(value: unknown, path?: string): string[];
/** Every seeded email, birth date, STREET and '77ב' of the five staff and the two partners. */
const OTHERS_VALUES: string[];
```

- `describe('the walker')`: `leaks({ a: [{ b: { email: 'x' } }], home_address: null })` gives `['$.a[0].b.email', '$.home_address']`, and `leaks({ a: 'email' })` gives `[]`.
- `'a member asking for the staff list is refused'`:
  - `w.mA` as `member`: `GET branches/{b}/staff` is 403 `FORBIDDEN`, and `GET branches/{b}/staff/{trainerA}/future-appointments` is 403 `FORBIDDEN`;
  - `w.mA` sending `x-acting-role: manager` on `GET …/staff` is 403 `STAFF_GRANT_REQUIRED`;
  - `dual` as `member` on `GET …/staff` is 403 `FORBIDDEN`;
  - no raw body of these four contains any of `OTHERS_VALUES`.
- `'member reads about other people carry no contact key and no other person's value'`, for `plain = w.mA` and for `dual`, with `m` the reader and `appt` their appointment (`w.appts.aMine` and `w.appts.bOne`). The reads about others:
  - `branches/{b}/appointments`, `…/appointments/{appt}`, `…/appointments/{appt}/contact`;
  - `…/team`;
  - `…/staff/{trainerA}/card`, `…/staff/{trainerB}/card`, `…/staff/{consultant}/card`;
  - `…/providers`;
  - `…/couples/{coupleOf(m)}`;
  - `…/members/{m}/trainer-assignments`, `…/members/{m}/consultant-assignments`, `…/members/{m}/purchases`, `…/members/{w.mOther}`;
  - `…/me/notifications`.

  For each, whatever the status, `leaks(body)` is `[]`, and the raw text contains none of `OTHERS_VALUES`. These must have answered 200: own appointments, the own appointment, team, the trainer A card, the consultant card, the couple and trainer-assignments. If any read carries a secret key at all, stop and report the path; do not move it to the own list.
- `'the member's own reads carry their own values and no other person's'`:
  - for `plain`: `GET me` and `GET branches/{b}/members/{mA}` are 200, and both raw texts contain `own.d506@example.invalid`;
  - the member detail has `data.birth_date === '1991-01-11'`;
  - neither raw text contains any of `OTHERS_VALUES`;
  - for `dual`, the same two reads contain none of `OTHERS_VALUES`.
- `'control: the manager's staff list carries the seeded values'`: `w.manager` on `GET …/staff` is 200, and the row of `w.trainerA` has its seeded email and `home_address.street === STREET`. This proves the value scan looks for real strings.

- [ ] **Step 2: Add the manager-side describe to `staff-details.test.ts`**, `describe('the database barrier keeps the staff.admin view (D506)')`, using the file's `person()`, `send`, `patchDetails`, `b2` and `EMAIL`/`ADDRESS`:
  - `'the list row carries email and home_address exactly as app.home_address_json gives them'`. `row.email === EMAIL`, and `JSON.stringify(row.home_address)` equals `JSON.stringify` of the owner's `select app.home_address_json(home_country, home_city_code, home_street, home_house_number) as j …` for that person. It also equals `ADDRESS`.
  - `'a vice manager's list carries them too'`: a `seedStaffActor(w.b, 'vice_manager', { write: true })`.
  - `'the write answers carry them: names, details, access off and on, a role added'`. Each 200 `data` has `{ email: EMAIL, home_address: ADDRESS }`:
    - PATCH `staff/{id}/names`;
    - `patchDetails`;
    - PUT `staff/{id}/access` with `{access:'off', expected_version}`, then `'on'`;
    - POST `staff/{id}/roles` with `{add:['consultant'], remove:[], reason:'test', expected_version}`.
  - `'removing the last role here keeps them when no grant is left anywhere'`: POST roles `{add:[], remove:['trainer'], …}` is 200, the state is `disabled` (as `staff-admin.test.ts:441`), and the answer has `email: EMAIL, home_address: ADDRESS`.
  - `'removing the last role here from a person who keeps a role in another branch answers without them (Finding 1)'`. The owner inserts a live `receptionist` grant for the person in `b2`. The same POST is 200 with `email: null, home_address: null`. `GET …/staff` as `manager2` in `b2` then lists the person with `email: EMAIL`.

- [ ] **Step 3: Run them**
  Run: `npx vitest run --project api contact-leak staff-details`
  Expected: PASS. They pin what Task 1 delivered and what the API already refused. The walker test and the two controls show that the scans bite.

- [ ] **Step 4: Run the suite and the types**
  Run: `npx -y pnpm@12.4.1 test:api && npx -y pnpm@12.4.1 typecheck`
  Expected: PASS

- [ ] **Step 5: Hand back for commit:** the two test files, with the message `test(api): a client never gets another person's email, address or birth date; the staff.admin view is unchanged (D506)`.

### Task 3: reference docs

**Files:**
- Modify: `docs/DATABASE.md` (after `:257`), `docs/PERMISSIONS.md` (`:190`), `docs/pilot/DATA_MODEL_AND_API.md` (`:66`, `:409`), `docs/API.md` (`:196`)
- Tool: a Python script saved with the Write tool outside the repo, at `$TEMP/d506_docs.py` (in Git Bash; the Write tool needs the absolute path that `echo "$TEMP"` prints), run with `python -I`.

**Interfaces:**
- Consumes: the names from Task 1 (`app.staff_admin_contacts()`, migration `20261124000200_staff_contact_barrier.sql`, the 15 granted columns) and Finding 1's one changed answer.
- Produces: no code.

- [ ] **Step 1: Write the script.** For each file, the script:
  - reads the bytes;
  - for each edit, asserts that the anchor byte string occurs exactly once, then inserts or replaces with `bytes.replace(anchor, new, 1)`;
  - ends an inserted line the way its neighbour ends. Checked: DATABASE.md `:257-258` end in `\r\n`, while API.md `:196`, PERMISSIONS.md `:190` and DATA_MODEL_AND_API.md `:66` and `:409` end in `\n`. Only the DATABASE.md bullet is a new line; every other edit is inside an existing line;
  - then asserts the counts. The `b'\r\n'` counts are DATABASE.md 123 → 124 (the one new line), API.md 131 → 131, PERMISSIONS.md 0 → 0 and DATA_MODEL_AND_API.md 0 → 0. The bare-`\n` count (`count(b'\n') - count(b'\r\n')`) of every file is unchanged.
  - Count again before running, and stop if the counts before differ from these.

  The edits:
  - **DATABASE.md, after the bullet at `:257`, a new bullet** "The staff contact barrier (D506; migration `20261124000200_staff_contact_barrier.sql`)":
    - `app_api` has no table-level `SELECT` on `app.staff_members`, only `SELECT` on every column except `email` and the four home-address columns; `INSERT` and `UPDATE` are unchanged, so the guard still answers `FORBIDDEN`;
    - the only `app_api` read of them is `app.staff_admin_contacts()` (definer): `(staff_id, email, home_address)` for the staff in the acting `staff.admin` role's reach (`app.staff_in_actor_branch`, this organization), and no rows otherwise;
    - the person's own values come from `app.me_details`, `app.set_my_details` and `app.set_my_contact`;
    - `app_worker`'s column grants are unchanged;
    - a new column on `app.staff_members` needs its own `GRANT SELECT (…) TO app_api` (`staff-contact-barrier.test.ts` fails otherwise).
  - **PERMISSIONS.md `:190`**, after "…every card or team read never get them.", the sentence: "Since D506 the database holds this too: `app_api` cannot select a staff member's email or home address, and `app.staff_admin_contacts()` returns them only to an acting `staff.admin` role for the staff in its reach; a client asking for the staff list gets 403."
  - **DATA_MODEL_AND_API.md `:66`** (the `staff_members` row): after `home_house_number text?` (D507; replace the one-line `home_address`), add "; `app_api` cannot select `email` or the four address columns (D506, read through `app.staff_admin_contacts()`)". **At `:409`**, change "only the `staff.admin` staff list, D467" to "only the `staff.admin` staff list and the staff-administration answers about a person in reach, D467, D506".
  - **API.md `:196`** (POST `…/roles`): after "→ `StaffRow` (200)", add "; when the removal leaves the person with live roles only in other branches, the answer's `email` and `home_address` are null (out of reach, D506)".
- [ ] **Step 2: Run it and check the diff**
  Run: `python -I "$TEMP/d506_docs.py" && git diff --stat -- docs`
  Expected: four files changed. The script prints each file's CRLF and bare-LF counts before and after, and they are the expected ones. `git diff` shows only the added text, with no whole-file or line-ending rewrites.
- [ ] **Step 3: Hand back for commit:** the four docs, with the message `docs: the staff contact barrier in the reference docs (D506)`. The coordinator runs `node scripts/update-manifest.mjs` after `git add`.
