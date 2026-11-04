# Staff management and permission gates on both apps Implementation Plan (plan 36)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** on the Windows and Android staff apps:
- a Staff section lists the branch's staff and lets a role with `staff.admin` add a person, change their roles and remove them from the branch (D298, D332-D334);
- every gate that checks a role name moves to the acting role's permissions, so the vice, fitness and area managers and the chain admin get the controls the server already allows them (D325, D335).

**Architecture:** plan 30 built the server: `GET B/staff`, `POST B/staff`, `POST B/staff/{id}/roles` and `POST B/staff/{id}/deactivate`. All four need `staff.admin`, the writes use idempotency, and each write answers a `StaffRow`. The contract and the generated Kotlin models (`StaffList`, `StaffRow`, `CreateStaffBody`, `StaffRolesBody`, `DeactivateStaffBody`) already exist, so this plan has no server, contract or database change.
- The gates, the grantable-role rule and the role diff live in a new `@omni/client-core/staff`. Android ports it case for case in `staff/StaffRules.kt` and exposes it as `acting.staff`.
- Writes go through the existing one-intent-one-key paths: desktop `useSubmit`, Android `ConfirmedWrite`.
- The site-by-site inventory of every role-name gate is in `.superpowers/sdd/2026-11-03-staff-and-gates/gate-inventory.md` (git-ignored; it was produced for this plan). Each migration task names its sites; the inventory has the line numbers and the reasoning.

**Tech Stack:**
- TypeScript, pnpm (`npx -y pnpm@12.4.1`), Zod;
- Electron + React DOM (desktop, its own vitest suite);
- Kotlin + Compose (Android, `scripts/android-gate.sh`);
- Vitest (`packages/client-core`, `packages/api-client`).

**Spec:** `docs/superpowers/specs/2026-11-01-roles-packages-numbers-design.md` §3 (permission matrix) and the staff administration section. Decisions:
- D137, D252, D278 (centred windows), D287 (staff serial), D297 (who grants what), D298, D306, D307 and D325;
- D332-D335, the user's answers of 2026-11-03, already inserted in `docs/DECISIONS.md` on this branch.

**Rulings this plan makes** (Claude, not user-confirmed; Task 1 records them under "Plan 36 rulings"):
1. **Idle sign-out minutes (D252 "only a manager"). The user confirmed this on 2026-11-03 (D336).** The setting is per PC, not per branch. Anyone holding a manager-family role at any branch may change it: `holdsManagerFamily(me)`, used by `AccountPage.tsx` and again in `main/settings.ts`. Cost if wrong: one helper to narrow back to the branch manager.
2. **Staff-card management stays on the manager family.** `BranchPage.tsx:38` uses `isManagerFamily(role)`, because the server (`cards.ts`, `load.ts`) keys cards on the family and no permission exists. The guard test allows it as a mirror of a server rule. Cost if wrong: a new permission later.
3. **Consultant-meeting handling mirrors the server.** `handlesConsultants = role === 'consultant' || has('appointments.manage_consultant_meetings')`, exactly as `mayHandleConsultants` in `apps/api/src/auth/permissions.ts`. No new permission.
4. **No fallback for a missing `role_permissions`.** An older API without the list gives every power false, as in plans 34 and 35. Cost if wrong: a stale API hides controls until it is updated.
5. **The receptionist's meetings-only views** (`TypeFilter.tsx`, Android provider list and booking types) use the derived `meetingsOnly = manageConsultantMeetings && !manageWorkouts`.
6. **The Android standing-series route stays open to any staff**, as today. Gating it on `standing.manage_any || trainer` would blank it for consultants and receptionists, who reach it read-only.
7. **Who may be changed.** A row gets Change roles and Remove from branch only when none of its roles ranks above the acting role (`ROLE_RANK`), mirroring the server's `staff_outranks_actor`. Remove is hidden on the actor's own row, which the server would always refuse (`LAST_OWN_MANAGER_ROLE`). In the roles window, a held role the actor may not grant shows as a locked chip.
8. **Deactivate is worded "Remove from branch"**, because D307 removes the roles in this branch only.
9. **The phone field** reuses the existing `normalizePhone` (desktop `auth/support.ts`, Android `onboarding/Phone.kt`), so `050-1234567` becomes `+972501234567`. Anything it refuses shows `PHONE_INVALID`'s text and sends nothing.

## Global Constraints

- **Permissions** (`packages/booking-domain/src/roles.ts:56-90`; don't change the matrix). "The manager family" is manager, vice manager, fitness manager, area manager and chain admin. "Family without fitness" leaves out the fitness manager.
  - `staff.admin`: the family without fitness. `staff.grant_branch_manager`: area manager and chain admin.
  - `members.desk_verify`: receptionist and the family without fitness. `branch.hours_and_info`: the family without fitness.
  - `appointments.manage_workouts`, `appointments.correct_after_start`, `packages.extend_expiry`, `standing.manage_any`, `availability.manage_any`: the family.
  - `appointments.manage_consultant_meetings`: receptionist and the family. `members.reassign_trainer` and `packages.sell`: consultant and the family. `packages.sell_counselling`: consultant, receptionist and the family.

  The clients read only the acting role's `role_permissions` entry in `/me`, never a union and never a role literal, except where Global Constraint "Role names" allows one.
- **Role names** (D335). After this plan a role-name comparison is allowed only for:
  - the relational trainer and consultant scoping (a trainer's own trainees and own sessions, a consultant's own meetings and own provider column), as the server's `entitled()` does;
  - `isStaff(role)` (`role !== 'member'`), the one place `member` is compared;
  - `isManagerFamily` for staff cards (ruling 2) and `holdsManagerFamily` (ruling 1);
  - display: role labels (`account.role.*`), the acting-role switcher, and passing the role as the `x-acting-role` header.

  A guard test in each app (Task 5, Task 9) fails on any other comparison with `manager`, `receptionist`, `vice_manager`, `fitness_manager`, `area_manager` or `chain_admin`. It matches comparison shapes, not bare names: TypeScript `=== 'x'`, `!== 'x'`, `.includes('x')` and `case 'x':`; Kotlin `== ActingRole.x`, `!= ActingRole.x`, `ActingRole.x ->` and `ActingRole.x` inside `setOf(`/`listOf(`. Generated code (`api/model/**`, `strings/Generated.kt`) is excluded by path.
- **Grantable roles** (D297, D333): `grantableRoles(acting)` = `STAFF_ROLES.filter((r) => mayGrant(acting, r))`, in `STAFF_ORDER`. It never contains `area_manager` or `chain_admin`. It contains `manager` only with `staff.grant_branch_manager`. A branch manager and a vice manager each get vice manager, fitness manager, receptionist, consultant and trainer; an area manager and a chain admin also get manager. The test pins each acting role's list from `mayGrant`, not from this sentence.
- **Staff section:** shows when the acting role holds `staff.admin`.
  - Windows: section key `staff`, placed after `sales` in `SECTIONS`, labelled `staff.title`. A hidden section falls back to `calendar`, as `requests` and `sales` do.
  - Android: a Home card (tag `home-staff`) that opens route `staff`. `staff` joins `STACK_MODELS`; the Staff screen pops itself when the acting role loses `staff.admin`.
- **Staff list** (`GET B/staff`, by staff number as the server sends it). Each row shows:
  - `#{staff_number}` and the name, with `staff.you` on the actor's own row (`staff_id` = own staff id);
  - the role labels, in `STAFF_ORDER`, joined with ` · `;
  - `staff.invited` when `state` is `invited`. No other state text;
  - the phone, when present, LTR-isolated;
  - Change roles (`staff-roles`) and Remove from branch (`staff-remove`) as ruling 7 allows. Add staff member (`staff-add`) is above the list.
- **Windows (centred, D278), each a form, then a confirmation step, then the send:**
  - **Add** (`POST B/staff`): name (trimmed, 1-120), phone (ruling 9), form of address (optional; `account.form.*` labels; nothing chosen sends no field), roles as chips from `grantableRoles` (at least one, `staff.rolesRequired`). The confirmation reads `staff.confirmAdd` with the name, the phone and the roles.
  - **Change roles** (`POST B/staff/{id}/roles`): chips start as the row's roles. Locked chips (held, not grantable) can't be switched. Continue is off until something changed. `roleDiff(before, after)` gives `{ add, remove }`. The confirmation lists `staff.added` and `staff.removed`, each only when non-empty.
  - **Remove from branch** (`POST B/staff/{id}/deactivate`): the confirmation reads `staff.confirmRemove`.
  - Change and Remove carry a required reason (trimmed, 1-500; empty shows `common.reasonRequired`) and `expected_version` = the row's version as last read.
- **Staff write errors** (existing `errors.ts` texts):
  - `PHONE_INVALID`, `STAFF_PHONE_TAKEN` (add): back to the form with the error.
  - `ROLE_GRANT_FORBIDDEN`, `LAST_OWN_MANAGER_ROLE`: the window shows the error and stays open; Confirm turns off; the list reloads.
  - `VERSION_CONFLICT`: the list reloads. If the row is still listed, the window takes its new roles and version, goes back to the form with the error (the chips reset to the new roles), and the next Confirm sends under a new key. If the row is gone, it is handled as `NOT_FOUND`.
  - `NOT_FOUND`: the window shows the error, Confirm turns off, and the list reloads.
  - Any other problem shows in the window, which stays open. A dropped connection retries with the same body and the same key.
  - A create that answers 200 (the phone already belonged to staff elsewhere in the organization) is a success like 201.
- **Strings:** every new key is added in Task 2 to both `packages/strings/src/catalog.{en,he}.ts`; Task 2 then runs `npx -y pnpm@12.4.1 run strings:kotlin` and commits `Generated.kt`. Hebrew follows `.claude/rules/strings.md`. The new Hebrew is listed in the PR for the user's later review (D319), which doesn't block merging. No key is removed.
- **Commits:** after `git add` of docs, run `node scripts/update-manifest.mjs`, then `git add FILE_MANIFEST.json`. Commit trailer `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`, or `Claude Sonnet 5.5` for a Sonnet worker. Synthetic data only.
- **Desktop tests** wait with `vi.waitFor`, never a single `flush()`, and fake only `Date`.
- **Green between tasks:** `npx -y pnpm@12.4.1 run typecheck`, the desktop suite (`npx -y pnpm@12.4.1 --filter desktop test`) and `bash scripts/android-gate.sh` pass after each task.

## Review Focus

1. **The new roles get exactly the server's powers, and the old four keep theirs.** For each of the eight roles, each gate's answer equals the matrix: e.g. a vice manager gets the desk and branch editing, a fitness manager gets hand-off and drag-after-start but not the desk or branch editing, and a receptionist still sees consultant meetings only. Tests: Task 2 (`staffPowers` table over all eight roles), Task 4 and Task 7 (one rendered case per changed site).
2. **The desk sends the acting role.** A vice manager's desk list, approve and decline calls carry `x-acting-role: vice_manager`, not `receptionist` (`DeskApprovals.tsx:23` today coerces). Test: Task 4.
3. **A vice manager opens the branch manager's row.** No Change roles or Remove. A branch manager's chips never include `manager`; an area manager editing a person who holds `manager` sees it as a normal chip. When the server still answers `ROLE_GRANT_FORBIDDEN`, the window shows its text and turns Confirm off. Tests: Task 6 and Task 8.
4. **Two managers change the same person.** The loser gets `VERSION_CONFLICT`; the window returns to the form with the winner's roles and the error, and Confirm sends the new version under a new key. Tests: Task 6 and Task 8.
5. **Add over a dropped connection:** a second press sends the same body with the same Idempotency-Key, and exactly one person results. The phone `050-123 4567` is sent as `+972501234567`; `12345` sends nothing. Tests: Task 6 and Task 8.

---

### Task 1: Decisions, rulings and plan

**Files:** `docs/DECISIONS.md` (D332-D335 are already inserted after D331; add a "Plan 36 rulings" bullet under "Implementation notes (not new rules)" with rulings 1-9 above, each with its cost if wrong), `docs/superpowers/specs/2026-11-01-roles-packages-numbers-design.md` §1 (the plan 36 row cites D332-D335), this plan, `FILE_MANIFEST.json`.

- [ ] **Step 1:** Add the rulings bullet and update §1 with a byte-preserving Python script (CRLF rows stay CRLF).
- [ ] **Step 2:** Commit `docs: plan 36 staff management and permission gates, decisions D332-D335`.

### Task 2: Staff rules, client methods, bridge and strings

**Files:**
- Create: `packages/client-core/src/staff.ts`, `packages/client-core/test/staff.test.ts`
- Modify:
  - `packages/client-core/package.json` (export `./staff`);
  - `packages/api-client/src/client.ts` (four methods after the price-list ones), `packages/api-client/test/client.test.ts`;
  - `apps/desktop/src/shared/bridge.ts` (`ALLOWED_METHODS` gains the four names);
  - `packages/strings/src/catalog.en.ts`, `catalog.he.ts`, and the regenerated `apps/android/app/src/main/kotlin/dev/omni/pilot/strings/Generated.kt`.

**Interfaces (produces):**
- API client:
  - `staffList(branchId: string, role: ActingRole): Promise<StaffList>`: `GET B/staff`;
  - `createStaff(branchId: string, b: CreateStaffBody, role, m?: Mutation): Promise<StaffRow>`: `POST B/staff`;
  - `changeStaffRoles(branchId: string, staffId: string, b: StaffRolesBody, role, m?): Promise<StaffRow>`: `POST B/staff/{id}/roles`;
  - `deactivateStaff(branchId: string, staffId: string, b: DeactivateStaffBody, role, m?): Promise<StaffRow>`: `POST B/staff/{id}/deactivate`.
- `@omni/client-core/staff`:
  - `type StaffPowers` (booleans): `manageWorkouts`, `manageConsultantMeetings`, `meetingsOnly`, `seesAllProviders` (`manageWorkouts || manageConsultantMeetings`), `correctAfterStart`, `editBranchInfo`, `deskVerify`, `reassignsTrainer`, `handlesConsultants`, `sellsPersonal`, `sellsCounselling`, `extendsExpiry`, `managesStanding`, `managesAvailability`, `staffAdmin`, `grantBranchManager`. Each plain one is `has('<permission>')` with the names in Global Constraints; `handlesConsultants` is ruling 3; `meetingsOnly` is ruling 5;
  - `staffPowers(permissions: readonly string[] | undefined, role: string | null | undefined): StaffPowers` (all false for `undefined`);
  - `isStaff(role: string | null | undefined): boolean` (`!= null && !== 'member'`);
  - `mayHandoff(role, p: StaffPowers): boolean` (`role === 'trainer' || p.manageWorkouts`);
  - `mayStandSeries(p: StaffPowers, role, ownStaffId: string | undefined, trainerId: string | null): boolean` (`trainerId !== null && (p.managesStanding || (role === 'trainer' && ownStaffId === trainerId))`);
  - `holdsManagerFamily(me: Me): boolean` (any branch's `staff_roles` has a family role; uses `isManagerFamily` from `@omni/booking-domain`);
  - `grantableRoles(acting: string): StaffRole[]`, `outranks(roles: readonly string[], acting: string): boolean` (some known role's `ROLE_RANK` above the acting role's; unknown names ignored), `roleDiff(before: readonly string[], after: readonly string[]): { add: StaffRole[]; remove: StaffRole[] }` and `sortRoles(roles: readonly string[]): string[]` (`STAFF_ORDER`, unknown names last).
- Strings (English → Hebrew):

| Key | English | Hebrew |
|---|---|---|
| `staff.title` | Staff | צוות |
| `staff.add` | Add staff member | הוספת איש צוות |
| `staff.addTitle` | New staff member | איש צוות חדש |
| `staff.changeRoles` | Change roles | שינוי תפקידים |
| `staff.remove` | Remove from branch | הסרה מהסניף |
| `staff.removeTitle` | Remove from this branch | הסרה מהסניף הזה |
| `staff.number` | #{number} | #{number} |
| `staff.you` | (you) | (החשבון שלך) |
| `staff.invited` | Not signed in yet | טרם בוצעה כניסה ראשונה |
| `staff.empty` | No staff in this branch yet. | אין עדיין אנשי צוות בסניף. |
| `staff.name` | Name | שם |
| `staff.phone` | Phone | טלפון |
| `staff.roles` | Roles | תפקידים |
| `staff.rolesRequired` | Choose at least one role. | צריך לבחור לפחות תפקיד אחד. |
| `staff.roleLocked` | Only a more senior role can change this. | רק תפקיד בכיר יותר יכול לשנות את זה. |
| `staff.reason` | Reason | סיבה |
| `staff.confirm` | Confirm | אישור |
| `staff.confirmAdd` | {name} ({phone}) will be added with: {roles}. | נוסיף את {name} ({phone}) לצוות בתפקידים: {roles}. |
| `staff.added` | Roles added: {roles} | תפקידים שנוספו: {roles} |
| `staff.removed` | Roles removed: {roles} | תפקידים שהוסרו: {roles} |
| `staff.confirmRemove` | Every role {name} holds in this branch will be removed. Their future appointments stay booked. | כל התפקידים של {name} בסניף הזה יוסרו. התורים העתידיים יישארו כמו שהם. |
| `feedback.staffAdded` | Staff member added | איש הצוות נוסף |
| `feedback.staffRolesChanged` | Roles updated | התפקידים עודכנו |
| `feedback.staffRemoved` | Removed from the branch | ההסרה מהסניף בוצעה |

The row carries no form of address, so `staff.confirmAdd` uses the first person plural and `staff.invited` the impersonal form (`.claude/rules/strings.md`, D204).

- [ ] **Step 1: Write the failing tests:**
  - `staff.test.ts`:
    - `staffPowers` with literal expected booleans (not derived from `can`, so a misspelt permission in both files still fails), built from `ROLE_PERMISSIONS[role]`:

      | role | deskVerify | editBranchInfo | manageWorkouts (hand-off) | correctAfterStart | meetingsOnly | handlesConsultants | staffAdmin |
      |---|---|---|---|---|---|---|---|
      | vice_manager | true | true | true | true | false | true | true |
      | fitness_manager | false | false | true | true | false | true | false |
      | receptionist | true | false | false | false | true | true | false |
      | consultant | false | false | false | false | false | true | false |
      | trainer | false | false | false | false | false | false | false |

      Then, for all eight roles, every other boolean equals `can(role, permission)`; `handlesConsultants` is true for consultant (with no permission) and for receptionist and the family, false for trainer; `meetingsOnly` is true only for receptionist; `undefined` gives all false;
    - `grantableRoles`: for each of the eight roles the list equals `STAFF_ROLES.filter((r) => mayGrant(role, r))` in `STAFF_ORDER`; `manager` appears only for area manager and chain admin; neither list ever has `area_manager` or `chain_admin`;
    - `outranks(['manager'], 'vice_manager')` true, `outranks(['trainer', 'vice_manager'], 'vice_manager')` false, `outranks(['coach'], 'trainer')` false;
    - `roleDiff(['trainer'], ['trainer', 'consultant'])` → `{ add: ['consultant'], remove: [] }`, and `roleDiff(['trainer', 'receptionist'], ['receptionist'])` → `{ add: [], remove: ['trainer'] }`;
    - `holdsManagerFamily`: a `/me` with `fitness_manager` at a second branch only → true; trainer and receptionist only → false;
    - `mayHandoff` and `mayStandSeries`: trainer on own trainee true, trainer on another trainer's trainee false, vice manager true.
  - `client.test.ts`: the four methods send the right method, path and body, and each write sends `idempotency-key`.
- [ ] **Step 2:** `npx -y pnpm@12.4.1 --filter @omni/client-core test` and the api-client test. Expected: FAIL (missing exports).
- [ ] **Step 3:** Implement. Add the strings, then run `npx -y pnpm@12.4.1 run strings:kotlin`.
- [ ] **Step 4:** Run the two suites, the strings tests, typecheck, the desktop suite and the android gate. Expected: all pass.
- [ ] **Step 5:** Commit `feat(clients): staff rules, staff client methods, strings (D332-D335)`.

### Task 3: Android staff rules and endpoints

**Files** (under `apps/android/app/src/`):
- Create: `main/kotlin/dev/omni/pilot/staff/StaffRules.kt`, `test/kotlin/dev/omni/pilot/staff/StaffRulesTest.kt`
- Modify: `main/kotlin/dev/omni/pilot/api/Endpoints.kt` (four functions after the plan 35 block), `main/kotlin/dev/omni/pilot/appointments/ActingContext.kt` (`val staff: StaffPowers = staffPowers(permissions, role)`; `noChargeCancel`, `mayCouples` and `maySell` stay as they are)

**Interfaces:**
- Consumes: Task 2's rules, ported case for case.
- Produces:
  - `data class StaffPowers(...)` with the Task 2 field names; `fun staffPowers(permissions: Set<String>, role: ActingRole): StaffPowers`;
  - `fun ActingRole.isStaff(): Boolean`, `fun mayHandoff(role: ActingRole, p: StaffPowers): Boolean`, `fun mayStandSeries(p, role, ownStaffId: String?, trainerId: String?): Boolean`;
  - `fun grantableRoles(acting: ActingRole): List<ActingRole>`, `fun outranks(roles: List<String>, acting: ActingRole): Boolean`, `fun roleDiff(before: List<String>, after: List<String>): Pair<List<String>, List<String>>`, `fun sortRoles(roles: List<String>): List<String>`. The rank table and the grant rule are a port of `roles.ts` `ROLE_RANK` and `mayGrant`;
  - `suspend fun ApiClient.staffList(branchId, role): StaffList`, `createStaff(branchId, role, body: CreateStaffBody, m: Mutation): StaffRow`, `changeStaffRoles(branchId, staffId, role, body: StaffRolesBody, m): StaffRow`, `deactivateStaff(branchId, staffId, role, body: DeactivateStaffBody, m): StaffRow`.

- [ ] **Step 1: Write the failing test:** `StaffRulesTest` repeats Task 2's `staffPowers`, `grantableRoles`, `outranks`, `roleDiff`, `mayHandoff` and `mayStandSeries` cases with the same values. The eight roles' permission sets are copied from `ROLE_PERMISSIONS` into a test fixture; a comment names `roles.ts` as the source.
- [ ] **Step 2:** `bash scripts/android-gate.sh`. Expected: FAIL (unresolved references).
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Android gate. Expected: pass.
- [ ] **Step 5:** Commit `feat(android): staff rules and staff endpoints`.

### Task 4: Windows gates for appointments, desk, branch and account

**Files** (under `apps/desktop/src/`): the sites listed for desktop-appointments in the inventory:
- `renderer/app/routes.ts` (`hasDesk` removed; `sectionsFor(role, { requests, sales, desk, staff })`; `SECTIONS` gains `staff` after `sales`, `SECTION_LABEL.staff = 'staff.title'`), `renderer/app/App.tsx` (build `staffPowers(actingPermissions, role)` once beside `salesPowers` and pass it down);
- `renderer/desk/DeskApprovals.tsx` (send the acting role; widen the `DecisionDialog` role prop);
- `renderer/appointments/BookDialog.tsx` (`typesForRole(types, role, powers)`: trainer and consultant arms stay by role, the rest by powers; line 162 `role === 'consultant' && listed(ownStaffId)`), `CalendarPage.tsx` (canDrag by `correctAfterStart`; `isStaff`), `DetailPane.tsx` (hand-off by `mayHandoff`), `TypeFilter.tsx` (ruling 5);
- `renderer/branch/BranchPage.tsx` and `BranchDialogs.tsx` (edit by `editBranchInfo`; card viewer by `isManagerFamily`, ruling 2);
- `renderer/account/AccountPage.tsx` and `main/settings.ts` (ruling 1); `renderer/auth/gate.ts` (`isStaff`).
- Tests beside the existing ones for each file.

**Interfaces:**
- Consumes: Task 2's `staffPowers`, `isStaff`, `mayHandoff`, `holdsManagerFamily`.
- Produces: `sectionsFor(role, opts: { requests?: boolean; sales?: boolean; desk?: boolean; staff?: boolean })` and the `staff` section key, used by Task 6. App.tsx passes `desk: powers.deskVerify` now; it does not pass `staff` until Task 6, so no empty Staff entry shows in between. App.tsx passes `staffPowers` as a prop where a component needs it.

- [ ] **Step 1: Write the failing tests:**
  - routes: `sectionsFor` shows `desk` only with `desk: true`, `staff` only with `staff: true`.
  - App: a vice manager sees Desk and Branch editing; a fitness manager sees neither, but drags a started appointment and sees Hand-off; a receptionist and a manager see exactly what they saw before.
  - Review Focus 2: a vice manager's desk approve sends `x-acting-role: vice_manager`.
  - BookDialog: an area manager is offered all three kinds; a receptionist only consultant meetings; a trainer only workouts.
  - Account: a fitness manager may change idle minutes; a trainer may not. `settings.test.ts`: `setIdleMinutes` with a `/me` holding only `vice_manager` writes; with only `receptionist` answers 403 `FORBIDDEN`.
- [ ] **Step 2:** Run them. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Desktop suite and typecheck. Expected: pass.
- [ ] **Step 5:** Commit `feat(desktop): appointment, desk, branch and account gates by permission (D335)`.

### Task 5: Windows gates for members, and the role-name guard

**Files** (under `apps/desktop/`): the desktop-members sites in the inventory: `src/renderer/members/MemberPane.tsx`, `MemberDialogs.tsx`, `useMember.ts`, `useStanding.ts`, `SeriesDialog.tsx`; App.tsx's `maySell`, `mayCouples` and `noChargeCancel` stay. Create `test/renderer/roleNames.test.ts`.

**Interfaces:**
- Consumes: Task 2's `staffPowers` (`reassignsTrainer`, `handlesConsultants`, `sellsCounselling`, `extendsExpiry`, `managesStanding`, `managesAvailability`) and `mayStandSeries`; Task 4's `staffPowers` prop.

- [ ] **Step 1: Write the failing tests:**
  - A vice manager's member page offers reassign trainer, assign consultant, counselling sale, expiry extension and the standing series for any trainer; a consultant keeps assign consultant (ruling 3); a trainer still sees standing only for their own trainees.
  - `SeriesDialog`: the reason field shows with `availability.manage_any` (a fitness manager) and not for a trainer on their own series.
  - `roleNames.test.ts` reads every `.ts` and `.tsx` under `src/renderer` and `src/main` and fails on a comparison shape (Global Constraint "Role names") with `manager`, `receptionist`, `vice_manager`, `fitness_manager`, `area_manager` or `chain_admin` outside an allowlist of files that only label or switch roles. Each allowlist entry has a one-line reason. It fails before Step 3 on the member-page sites and passes after it.
- [ ] **Step 2:** Run them. Expected: FAIL.
- [ ] **Step 3:** Implement. Keep the relational sites the inventory marks `relational-keep` (`MemberPane:216`, `MemberList:53`, `MemberList:128`, `mayWithdraw`).
- [ ] **Step 4:** Desktop suite and typecheck. Expected: pass.
- [ ] **Step 5:** Commit `feat(desktop): member page gates by permission and a role-name guard (D335)`.

### Task 6: Windows Staff section and its windows

**Files** (under `apps/desktop/`):
- Create: `src/renderer/staff/api.ts` (bridge wrappers), `src/renderer/staff/StaffPage.tsx` (the list), `src/renderer/staff/StaffWindow.tsx` (one window with three modes: add, roles, remove), `src/renderer/staff/RoleChips.tsx`, `src/renderer/staff/staff.css`; `test/renderer/staff/staff.test.tsx`
- Modify: `src/renderer/app/App.tsx` (page choice), `src/renderer/app/Shell.tsx`, `src/renderer/app/Sidebar.tsx` (as plan 35 did for `sales`)

**Interfaces:**
- Consumes: Task 2's methods, `grantableRoles`, `outranks`, `roleDiff`, `sortRoles`; Task 4's `staff` section.
- Produces: `StaffPage({ branchId, role, ownStaffId })`. The list query key is `['staff', branchId, role]`.

- [ ] **Step 1: Write the failing tests:**
  - A manager sees Staff in the sidebar; a fitness manager and a trainer don't.
  - The list shows `#12`, the name, `(you)` on the own row, the labels in `STAFF_ORDER`, and `Not signed in yet` for an invited row.
  - Review Focus 3: a vice manager's view of a row holding `manager` has no Change roles or Remove; the own row has no Remove.
  - Add: the chips are `grantableRoles('manager')`; no role chosen shows `staff.rolesRequired`; `050-123 4567` is sent as `+972501234567`; `12345` shows the phone error and sends nothing; the confirmation text lists the roles; `STAFF_PHONE_TAKEN` returns to the form with its text.
  - Review Focus 5: a network failure on Confirm, then Confirm again, sends the same body with the same Idempotency-Key.
  - Change roles: a locked chip can't be switched; Continue is off with no change; the confirmation shows added and removed; the body is `{ add, remove, reason, expected_version }`.
  - Review Focus 4: `VERSION_CONFLICT` reloads the list, the window returns to the form with the winner's roles and the error, and the next Confirm sends the new version under a new key.
  - Remove: the reason is required; `LAST_OWN_MANAGER_ROLE` shows its text and turns Confirm off.
- [ ] **Step 2:** Run them. Expected: FAIL.
- [ ] **Step 3:** Implement. Follow `frontend-design`, the plan 35 `PriceWindow.tsx` pattern and the existing tokens.
- [ ] **Step 4:** Desktop suite and typecheck. Expected: pass.
- [ ] **Step 5:** Commit `feat(desktop): Staff section with add, roles and remove windows (D332-D334)`.

### Task 7: Android gates for appointments

**Files:** the android-appointments sites in the inventory: `shell/Tabs.kt` (`isStaff()`; the hand-off route by `mayHandoff`), `appointments/AppointmentDetailScreen.kt`, `AppointmentDetailViewModel.kt` (`detailActions(role, powers)`), `DurationModel.kt`, `MoveViewModel.kt`, `ProviderPicker` (`providerChoices` and `providerKindFor` take `(role, powers)`), `BookingViewModel.kt`, `StaffCalendarViewModel.kt` (`meetingsOnly`), `AppointmentBlock.kt`, `CalendarViewPref.kt`, `inbox/InboxDetailViewModel.kt`, `home/HomeViewModel.kt`, the DayTimeline and WeekGrid defaults. Tests beside the existing ones.

**Interfaces:**
- Consumes: Task 3's `StaffPowers`, `isStaff()`, `mayHandoff`.

- [ ] **Step 1: Write the failing tests:**
  - A fitness manager's appointment detail offers Hand-off; a consultant's does not.
  - An area manager's provider list is all providers and the booking types are all three kinds; a receptionist's is consultants only with meetings only; a consultant keeps own column plus trainers.
  - A member still sees no staff controls (`isStaff`).
- [ ] **Step 2:** Android gate. Expected: FAIL.
- [ ] **Step 3:** Implement. Keep the inventory's `relational-keep` sites by role.
- [ ] **Step 4:** Android gate. Expected: pass.
- [ ] **Step 5:** Commit `feat(android): appointment gates by permission (D335)`.

### Task 8: Android Staff screen and its windows

**Files** (under `apps/android/app/src/`):
- Create: `main/kotlin/dev/omni/pilot/staff/StaffListModel.kt`, `StaffWindowModel.kt` (add, roles, remove), `StaffScreen.kt`, `StaffViews.kt`; tests `test/kotlin/dev/omni/pilot/staff/StaffListModelTest.kt`, `StaffWindowModelTest.kt`, `StaffScreenTest.kt`, `StaffFixtures.kt`
- Modify: `home/HomeScreen.kt` and `HomeViewModel.kt` (the `home-staff` card when `acting.staff.staffAdmin`), `shell/Tabs.kt` (route `staff`, `STACK_MODELS` gains `staff`), `shell/AppRoot.kt` (model factories)

**Interfaces:**
- Consumes: Task 3's rules and endpoints; plan 35's `PriceWindowModel` pattern with `ConfirmedWrite`.

- [ ] **Step 1: Write the failing tests:** the same cases as Task 6 Step 1, on the models and the screen (tags `home-staff`, `staff-add`, `staff-roles`, `staff-remove`, `staff-row-{staff_id}`, `staff-chip-{role}`, `staff-confirm`), plus: the Staff screen pops when the acting role changes to one without `staff.admin`.
- [ ] **Step 2:** Android gate. Expected: FAIL.
- [ ] **Step 3:** Implement with `OmniDialog`, `ChoiceChip` and `normalizePhone`.
- [ ] **Step 4:** Android gate. Expected: pass.
- [ ] **Step 5:** Commit `feat(android): Staff screen with add, roles and remove windows (D332-D334)`.

### Task 9: Android gates for members, and the role-name guard

**Files:** the android-members sites in the inventory (`members/**`: reassign trainer, assign consultant, counselling sale, expiry, standing, availability reason); create `test/kotlin/dev/omni/pilot/RoleNamesTest.kt`.

**Interfaces:**
- Consumes: Task 3's `StaffPowers` and `mayStandSeries`.

- [ ] **Step 1: Write the failing tests:** the Task 5 member cases on the Android models, and `RoleNamesTest`, which reads every `.kt` under `src/main/kotlin` except `api/model/**` and `strings/Generated.kt` and fails on a Kotlin comparison shape (Global Constraint "Role names") with `manager`, `receptionist`, `vice_manager`, `fitness_manager`, `area_manager` or `chain_admin` outside an allowlist (`api/ActingRole.kt`, `staff/StaffRules.kt` and the role-label and switcher files), each with a one-line reason.
- [ ] **Step 2:** Android gate. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Android gate. Expected: pass.
- [ ] **Step 5:** Commit `feat(android): member gates by permission and a role-name guard (D335)`.

### Task 10: Docs, gate and handoff

**Files:** `docs/FRONTEND_PLAN.md` (Staff section, permission gates), `docs/STATUS.md` (one line), `docs/DECISIONS.md` ("Built in plan 36" note for D332-D335 and any execution rulings), `docs/WORKLOG.md` (append-only entry in the `docs/COLLABORATION.md` format with the new Hebrew as a key | English | Hebrew table and the gate results), `FILE_MANIFEST.json`.

- [ ] **Step 1:** `npx -y pnpm@12.4.1 run db:reset`, then `GATE_ANDROID=1 bash scripts/gate.sh`. Expected: exit 0; record each suite's count.
- [ ] **Step 2:** Update the docs with byte-preserving Python scripts.
- [ ] **Step 3:** Commit `docs: plan 36 staff management, rulings, gate results and handoff`.
