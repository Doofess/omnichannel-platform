# Phone pools per branch (D500) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Within a branch, a phone number is in the member pool or the staff pool, never both. A client's number that is given to staff moves to the staff pool: the client card is hidden and turned inactive, its workouts are frozen and its package expiry pauses. The card comes back when the number returns.

**Architecture:**
- The organization-wide D473 trigger becomes a per-branch guard. It fires on member rows, staff grants and the D499 access rows, and it is the final word (D157).
- Hiding and restoring a card are two SECURITY DEFINER functions. The API calls them inside the staff-admin and registration transactions.
- A hidden card is left out of the member's own access (`actor_member_id`), sign-in, `/me`, notices, member lists, search and cards. Its kept appointments still show and can be moved or cancelled.
- The apps add a confirmation before the move, a sign-out reason, and a notice when a card comes back.

**Tech Stack:**
- Supabase PostgreSQL migrations, Hono and Drizzle API, Zod/OpenAPI (`packages/api-contract`).
- `packages/strings`, Kotlin/Compose Android, Electron/React Windows. Vitest and the Android gate.

**Spec:** `docs/DECISIONS.md` D500, including its "Planning answers" and Claude's rulings. Background: D473 (now revised from per organization to per branch), D499 (access per branch) and D098 (inactive members).

## Global Constraints

- Lock order on phone paths (`.claude/rules/migrations.md`):
  1. the advisory lock `pg_advisory_xact_lock(hashtextextended('phone:' || phone, 0))`;
  2. then account rows;
  3. then registry, member and staff rows.

  Re-check every precondition after the lock.
- Never edit a migration already on `main`; new files are numbered after `20261122000300`. SECURITY DEFINER functions use `SET search_path = ''` and schema-qualify everything. New error codes go in `packages/booking-domain/src/errors.ts` and both halves of `packages/strings/src/errors.ts`.
- **Live member** in branch B: a `member_records` row of B with `admission_state <> 'revoked' AND hidden_at IS NULL`.
- **In B's staff pool:** a `staff_members` row with `state <> 'disabled'` and that phone, holding a live grant in B (`revoked_at IS NULL`), with no `staff_branch_access_off` row for (staff, B). Other branches never count: staff in one branch may be a client in another.
- Hiding a card:
  - sets `hidden_at`, `hidden_staff_id` and `active = false` (D098);
  - leaves `membership_expires_on` unchanged;
  - leaves appointments, packages, history and the couple link unchanged;
  - writes an `app.audit_log` row (action `member.hidden_for_staff`), as `apps/api/src/members/status.ts` does for the activity switch.
- Restoring a card:
  - clears `hidden_at` and `hidden_staff_id` and keeps `active = false`;
  - shifts every package with `expires_on >= hidden_local_date` by `(today_local - hidden_local_date)` days, where both are Asia/Jerusalem dates;
  - writes an audit row with action `member.restored`;
  - the card comes back as it was: the names typed on the new card are ignored.
- **Copy, exact.** English and Hebrew go in the two catalogs.
  - The confirmation title is `staff.clientMove.title`:
    - en "Move {name} to staff?"
    - he "להעביר את {name} לצוות?"
  - The confirmation body is `staff.clientMove.body`:
    - en "This number belongs to a client of this branch. Their client card is hidden and their membership ends. {count} workouts are frozen and the package expiry pauses."
    - he "המספר שייך למתאמן של הסניף. כרטיס המתאמן יוסתר והמנוי יבוטל. {count} אימונים יוקפאו ותוקף החבילות ייעצר."
    - `staff.clientMove.bodyOne` is the singular line, used when exactly one workout freezes: he "המספר שייך למתאמן של הסניף. כרטיס המתאמן יוסתר והמנוי יבוטל. אימון אחד יוקפא ותוקף החבילות ייעצר."
  - The confirmation button is `staff.clientMove.confirm`:
    - en "Move to staff"
    - he "העברה לצוות"
  - The sign-out line is `auth.sessionEnded.nowStaff`:
    - en "Your number is now registered as staff of this branch. Sign in again."
    - he g('המספר שלך רשום עכשיו בצוות הסניף. התחבר שוב.', 'המספר שלך רשום עכשיו בצוות הסניף. התחברי שוב.', 'המספר שלך רשום עכשיו בצוות הסניף. התחבר/י שוב.')
  - The restored notice is `members.restored`:
    - en "This number's earlier client card is back. It stays inactive until a manager turns it on."
    - he "כרטיס המתאמן הקודם של המספר חזר. הוא לא פעיל עד שמנהל יפעיל אותו."
  - The error `CLIENT_MOVE_CONFIRMATION_REQUIRED` (409):
    - en "This number belongs to a client of this branch. Confirm to move it to staff."
    - he "המספר שייך למתאמן של הסניף. צריך לאשר את ההעברה לצוות."
  - The error `MEMBER_NOW_STAFF` (403):
    - en "Your number is now registered as staff of this branch."
    - he "המספר שלך רשום עכשיו בצוות הסניף."
- D431: each Android change gets its Windows counterpart. The exception is the member sign-out reason, because members do not use Windows; name that in the handoff.
- Synthetic data only. No live WhatsApp or SMS.

## Review Focus

1. Two transactions race on the same phone: a member registration and a staff create, or a registration and turning access on. One must win, and the other must be refused or confirmed, never both live. Add a parked-lock DB test.
2. A card hidden and restored twice. The second pause must count only its own days, and an already expired package must not move. Add a test.
3. A hidden member's kept appointment:
   - It is moved or cancelled by staff. A cancel returns the workout to the frozen package, with no notice to the member.
   - A new booking for the member is refused.
   - The 24 h and 2 h reminders do not go out.
4. A client of branch A becomes staff of branch B. Nothing is hidden, and both sides sign in.
5. Turning access on (D499) for a staff member whose number is a live client again, sent without `move_client`. The answer must be 409 `CLIENT_MOVE_CONFIRMATION_REQUIRED` with the client details, and nothing is written.

---

### Task 1: Database: the per-branch guard, hide and restore

**Files:**
- Create: `supabase/migrations/20261122000400_phone_pools_per_branch.sql` (split into `...0500` if it grows past one concern)
- Test: `tests/integration/db/phone-pools.test.ts`

**Interfaces:**
- Produces:
  - Columns `app.member_records.hidden_at timestamptz NULL` and `hidden_staff_id uuid NULL`, with the check `(hidden_at IS NULL) = (hidden_staff_id IS NULL)` and an organization-scoped FK to `staff_members`.
  - `app.member_hide_for_staff(p_member uuid, p_staff uuid) RETURNS void`: SECURITY DEFINER. It requires `app.actor_can('staff.admin')` or `staff.access` in `ctx_branch` and the member in `ctx_branch`; otherwise it raises FORBIDDEN or NOT_FOUND. It is a no-op if the card is already hidden.
  - `app.member_restore(p_member uuid) RETURNS integer`: SECURITY DEFINER. It requires `app.actor_can('members.register')` and returns the number of days added.
  - The guard triggers raise the bare codes `PHONE_IS_STAFF` (a live member in a branch whose staff pool holds the phone) and `PHONE_IS_CLIENT` (the staff pool gaining a phone with a live member in that branch).
  - `app.actor_member_id()`, `app.sign_in_code_eligible(...)` and `app.me_branches(...)` leave hidden cards out. Copy each latest body, from `20261019001300` and `20261122000100`, and change only that.
  - In `app.import_collisions`, the `staff_phone` arm counts only the staff pool of `ctx_branch()`.

- [ ] **Step 1: Write the failing DB tests** in `tests/integration/db/phone-pools.test.ts`. Use the existing helpers in `tests/integration/db` and the test names below.
  - `a client of one branch may be staff of another`
  - `a new grant in the branch of a live client is refused with PHONE_IS_CLIENT`
  - `after member_hide_for_staff the same grant goes in, the card is inactive, hidden and its membership date unchanged`
  - `a live member insert whose phone is in the branch staff pool is refused with PHONE_IS_STAFF; with access off it goes in`
  - `turning access on (deleting the access-off row) while the phone is a live client is refused with PHONE_IS_CLIENT`
  - `member_restore shifts unexpired package expiry by the hidden days and leaves expired packages` (set `hidden_at` 10 days back; a package expiring in 5 days gains 10, and one that expired before `hidden_at` does not move)
  - `hide, restore, hide, restore counts each pause once`
  - `a hidden card is not actor_member_id, not sign-in eligible as a member, and absent from me_branches`
  - `a registration and a staff create of the same phone serialise` (parked-lock helper: one waits on the phone lock and then gets its refusal)
- [ ] **Step 2: Run them.** Command: `npx -y pnpm@12.4.1 exec vitest run --project db tests/integration/db/phone-pools.test.ts`. Expected: FAIL, because the columns and functions do not exist yet.
- [ ] **Step 3: Write the migration.**
  - Write the data check first, per branch; raise with a count and never with a phone.
  - Then the columns, then `CREATE OR REPLACE FUNCTION app.guard_phone_one_kind()` with the per-branch rule.
  - Then the new triggers. Keep `member_records_phone_one_kind`, adding `hidden_at` to its `UPDATE OF` list. Add `staff_role_grants_phone_one_kind` (INSERT, and UPDATE OF `revoked_at` when it becomes NULL) and `staff_branch_access_off_phone_one_kind` (BEFORE DELETE). These two read the staff phone and take the phone lock.
  - Then the two functions, the three redefinitions and `import_collisions`.
  - Grants follow the existing guard functions: REVOKE PUBLIC, and EXECUTE for app_api (`rls.test.ts` checks this).
- [ ] **Step 4: Apply and run.** Command: `npx supabase migration up --local`, then the Step 2 command. Expected: PASS.
- [ ] **Step 5: Run the whole DB suite.** Command: `npx -y pnpm@12.4.1 test:db`. Expected: all pass. The D473 tests in the existing suite change from organization to branch scope; update only their scope and expected codes, never their intent, and list each changed test in the report.
- [ ] **Step 6: Commit.** Message: `feat: phone pools per branch in the database (D500)`.

### Task 2: API, contract and strings

**Files:**
- Modify:
  - `apps/api/src/staff/admin.ts` (`createStaff`, `changeStaffRoles`, `setStaffAccess`)
  - `apps/api/src/routes/staff-admin.ts`
  - `apps/api/src/members/register.ts` and `apps/api/src/routes/members.ts`
  - `apps/api/src/auth/session.ts` (`roleRefusal`)
  - `apps/api/src/worker/recipients.ts`
  - The member read and write paths that must not see a hidden card: `routes/members.ts` list and search, `members/project.ts`, `members/status.ts`, `members/client-number.ts`, `members/photo.ts`, `members/packages.ts`, `couples/link.ts`, `credit-requests/create.ts`
  - `apps/api/src/http/problem.ts`
  - `packages/booking-domain/src/errors.ts`
  - `packages/api-contract` (the staff create and access bodies, the register response and the problem extension)
  - `packages/strings/src/catalog.en.ts`, `catalog.he.ts` and `errors.ts`
- Test: `apps/api/test/phone-pools.test.ts`

**Interfaces:**
- Consumes: Task 1's functions, columns and codes.
- Produces:
  - `POST /branches/{branch_id}/staff` and `PUT /branches/{branch_id}/staff/{id}/access` accept an optional `move_client: boolean`. Without it, a live client of the branch with that phone gives 409 `CLIENT_MOVE_CONFIRMATION_REQUIRED`, with the problem extension `client: { member_id: uuid, name: string, workouts_left: integer }`. `name` is the shown name in the actor's language, and `workouts_left` is the sum of `count - used` over unexpired packages. Nothing is written. With `move_client: true`, `app.member_hide_for_staff` runs before the grant or the access change.
  - `changeStaffRoles` uses the same rule when it adds the first live grant in the branch.
  - `POST /branches/{branch_id}/members`:
    - A phone with a hidden card in this branch, and not in the branch's staff pool, calls `app.member_restore` and answers 200 with the member and `restored: true`.
    - A new card answers 201 with `restored: false`.
    - A phone in the staff pool answers 409 `PHONE_IS_STAFF`, as before.
  - Member-role requests whose bound card in `ctx_branch` is hidden answer 403 `MEMBER_NOW_STAFF`. Otherwise `ADMISSION_REQUIRED` stays as before.
  - The strings keys and exact copy are in Global Constraints.
- [ ] **Step 1: Write the failing API tests** in `apps/api/test/phone-pools.test.ts`.
  - `staff create with a live client's phone answers CLIENT_MOVE_CONFIRMATION_REQUIRED with the client and writes nothing`
  - `with move_client the staff member is created and the client card is hidden, inactive and missing from member search`
  - `access on for a staff member whose phone is a live client again needs move_client, then hides the card`
  - `registering a staff member's phone while access is on answers PHONE_IS_STAFF; after access off it restores the hidden card with restored true and shifted expiry`
  - `a hidden client's own request answers MEMBER_NOW_STAFF`
  - `a hidden card's kept appointment can be cancelled by staff, the workout returns to its package and no member notice is queued`
  - `a new booking for a hidden member is refused`
  - `GET member, packages, photo and status for a hidden card answer NOT_FOUND`
  - `a client of another branch keeps their card when made staff here`
- [ ] **Step 2: Run them.** Command: `npx -y pnpm@12.4.1 exec vitest run --project api apps/api/test/phone-pools.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - The errors and strings come first. Use the existing `ConsultantConfirmationRequiredError` and `problem.ts` pattern for the extension.
  - Then the contract.
  - Then `createStaff`, `changeStaffRoles` and `setStaffAccess`, then `registerMember`, `roleRefusal`, `recipients.ts` and the hidden filters.
  - Then run `npx -y pnpm@12.4.1 openapi:generate`, `openapi:kotlin` and `strings:kotlin`.
- [ ] **Step 4: Run them.** Run the Step 2 command, then `npx -y pnpm@12.4.1 typecheck`, `npx -y pnpm@12.4.1 test` and `npx -y pnpm@12.4.1 test:api`. Expected: all pass, and `openapi:check` is current.
- [ ] **Step 5: Commit.** Message: `feat: the API moves a client's number to staff and back (D500)`.

### Task 3: Android

**Files:**
- Modify:
  - The staff create screen and view model (find them from `Endpoints.kt` createStaff), and the D499 access switch in `StaffViews.kt` and `StaffListModel.kt`.
  - `auth/SessionEnd.kt`, `AuthRepository.kt`, `GateViewModel.kt` and `PhoneScreen.kt` (the end reason).
  - The member registration screen and view model.
- Test: the existing test files beside each screen, plus new cases.

**Interfaces:**
- Consumes: Task 2's bodies, responses, codes and generated `K` keys.
- [ ] **Step 1: Write the failing tests.**
  - `a staff create answered CLIENT_MOVE_CONFIRMATION_REQUIRED shows the move confirmation with the client name and count, and Move to staff resends with move_client true`
  - `cancelling the move confirmation leaves the form as typed`
  - `turning access on answered CLIENT_MOVE_CONFIRMATION_REQUIRED shows the same confirmation`
  - `MEMBER_NOW_STAFF ends the session with the nowStaff line on the phone screen`
  - `a registration answered restored true opens the card with the members.restored notice`
- [ ] **Step 2: Run them.** Command: `bash scripts/android-gate.sh`, or the Gradle unit-test task for the module. Expected: the new cases FAIL.
- [ ] **Step 3: Implement.** Load the frontend-design skill first. The confirmation uses the app's existing confirmation dialog, as the D499 access-off dialog does.
- [ ] **Step 4: Run the gate.** Command: `bash scripts/android-gate.sh`. Expected: exit 0.
- [ ] **Step 5: Commit.** Message: `feat: Android confirms moving a client's number to staff and shows a returned card (D500)`.

### Task 4: Windows

**Files:**
- Modify:
  - The staff create form in `apps/desktop/src/renderer/staff/` and the D499 access switch, `StaffPage.tsx` and `AccessOffDialog.tsx`, or a sibling dialog.
  - The member registration form in `apps/desktop/src/renderer/`.
- Test: `apps/desktop/test/renderer/...` beside them.

**Interfaces:**
- Consumes: Task 2. Windows is staff-only, so `MEMBER_NOW_STAFF` is not handled here.
- [ ] **Step 1: Write the failing tests.** They are the same as Task 3's first, second, third and fifth cases, for Windows.
- [ ] **Step 2: Run them.** Command: `npx -y pnpm@12.4.1 --filter ./apps/desktop exec vitest run <files>`. Expected: FAIL.
- [ ] **Step 3: Implement.** Load the frontend-design skill first.
- [ ] **Step 4: Run the full desktop suite.** Command: `npx -y pnpm@12.4.1 --filter ./apps/desktop exec vitest run`. Expected: all pass.
- [ ] **Step 5: Commit.** Message: `feat: Windows confirms moving a client's number to staff and shows a returned card (D500)`.

### Task 5: Docs

- [ ] **Step 1: Update the docs.**
  - `docs/API.md`: the two bodies, the register response, and the two codes.
  - `docs/DATABASE.md`: the columns, the guard, the functions and the triggers.
  - `docs/PERMISSIONS.md`: who may move or restore.
  - `docs/FRONTEND_PLAN.md`: the confirmation and the notice.
  - `docs/STATUS.md`.
  - The slice plan's S02 row.
  - Mark D473 as revised by D500.
  - Update `FILE_MANIFEST.json`.
- [ ] **Step 2: Commit.** Message: `docs: phone pools per branch (D500)`.
