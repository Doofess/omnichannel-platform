# Member administration screens Implementation Plan (plan 38)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** staff on Android and Windows run the member administration the server already has:
- register a member's phone with the client number (D094, D286), and a manager can activate the member in the same form (D345);
- switch a member active or inactive, set or remove the membership expiry, and correct the client number (D098, D213, D221, D305);
- managers filter the Members list to inactive members (D345).

Revoke admission stays out (D346).

**Architecture:**
- **Server:** the five routes exist (`apps/api/src/routes/members.ts:94-269`); none changes. Their four write operations are added to the OpenAPI manifest, so Kotlin models are generated and both clients call them through the shared contract. One API test pins that the `version` register answers is the one activity accepts.
- **Shared TypeScript:** `packages/api-client` gains the four writes plus `phone_e164` on the members query. `packages/client-core/src/staff.ts` gains two permission flags. The catalog keys go into `packages/strings`.
- **Android:**
  - a register window on the Members list, two steps, following `staff/StaffWindowModel.kt`;
  - three one-step windows on the member page, following `members/ExtendExpiryModel.kt`;
  - every write goes through `ui/ConfirmedWrite.kt`.
- **Windows:** the same windows as `<Dialog>`s built on `app/useSubmit.ts`, following `members/ExtendExpiryDialog.tsx` and `staff/StaffWindow.tsx`.

**Tech Stack:** Kotlin, Jetpack Compose, Material 3 and Robolectric; TypeScript, React DOM, Zod and Vitest; `npx -y pnpm@12.4.1`.

**Spec:**
- `docs/STAFF_MEMBER_FLOWS.md`: R-02, the registration form with a duplicate phone (`:124`); G-03, activity with a reason (`:139`).
- `docs/superpowers/specs/2026-11-01-roles-packages-numbers-design.md` `:67`, `:78`, `:113-114`.
- `docs/PERMISSIONS.md:162-168`.
- D094, D098, D213, D220, D221, D286, D305, D335, plus D345 and D346, inserted in Task 1.

**Decisions to insert (Task 1), the user's answers of 2026-11-05:**

| # | Title | Source | Rule |
|---|---|---|---|
| D345 | Activate in the registration form (plan 38) | Explicit user answer, 2026-11-05, asked while planning plan 38 ("Manager can activate in the form (Recommended)"); refines D220 | Every staff role registers a member's phone with the client number (D094, D286). A role holding `members.activity` also sees an "activate now" switch in the same form. It is sent as a second write after registration, with a fixed reason. Other roles see that the membership starts inactive and that a manager activates it. Roles holding `members.activity` get an "inactive only" filter in the Members list. Built in plan 38. |
| D346 | Revoke admission stays out of plan 38 | Explicit user answer, 2026-11-05 ("Leave revoke out for now (Recommended)") | Neither client offers revoke admission yet. It comes with in-person restore once Q03 is settled (D097). The server route stays as it is. |

**Rulings this plan makes** (Claude, not user-confirmed; Task 1 records them under "Plan 38 rulings", each with its cost if wrong):

1. **Gates read permissions only (D335).**
   - New flags: `setsActivity` = `members.activity` and `editsClientNumber` = `members.edit_client_number`.
   - Membership expiry uses `setsActivity`, because the route checks `members.activity` (`routes/members.ts:263`).
   - Register shows for every staff role, a trainer included (`isStaff`), even when the trainer's list is hidden (`listed = false`).
   - The "starts inactive" note and the filter read `!setsActivity` / `setsActivity`, never a role name (`RoleNamesTest`).
2. **Activate now starts off.** A manager turns it on for each registration. Cost if wrong: one default.
3. **The fixed reason is the catalog text `memberAdmin.activatedOnRegister` in the manager's current UI language**, as a reason they typed would be. Tests pin the sent string. Cost if wrong: one constant.
4. **Register and activate are two intents** (two `ConfirmedWrite`s on Android, two `useSubmit`s on Windows).
   - Once register succeeds, the window keeps the answered `Member` (id and version) and never sends register again.
   - Activation then follows its own key rule. A conflict re-reads the member (`GET member`) and the retry sends the new version under a new key.
   - A refused activation shows `memberAdmin.activationFailed` with `memberAdmin.activateRetry` and `memberAdmin.openMember`.
   - Closing the window after that leaves the member registered and inactive, and the list shows them.
   - An activation answered as a no-op (already active) counts as success.
5. **Register has two steps**, a form and then a confirmation, as the staff window does. The three member-page windows have one step: their title, text and required reason are the confirmation, as in the extend-expiry window.
6. **Register errors.**
   - `PHONE_INVALID` returns to the form and marks the phone.
   - `CLIENT_NUMBER_INVALID` and `CLIENT_NUMBER_TAKEN` return to the form and mark the client number.
   - `PHONE_ALREADY_REGISTERED` returns to the form with the error and `memberAdmin.openExisting`. That button lists this branch's members with `phone_e164` = the normalised phone and opens the first hit. The registry is unique per branch (`phone_registry_org_branch_phone_key`), so a hit is expected.
   - With no hit, the window shows `memberAdmin.existingNotFound`. A revoked member is still listed to staff (`routes/members.ts:70-80` has no admission filter). The no-hit case is a trainer, who cannot see a member they do not train.
7. **Membership expiry.**
   - Dates run from today (Asia/Jerusalem) onward, and the day is inclusive (D213). The server sets no limit.
   - The window opens on the current expiry, or on today plus one month when there is none.
   - The `packages.noExpiry` switch sends `expires_on: null`. Android writes that null explicitly (`api/WireNulls.kt`).
   - Cost if wrong: one constant.
8. **Client-number correction.** It takes 4 or 5 digits (`^[0-9]{4,5}$`); other characters are dropped as typed. Entering the current number shows `memberAdmin.sameClientNumber` and sends nothing.
9. **Member page: a new "Membership" section, shown to staff, under the state section.**
   - It shows `memberAdmin.clientNumberLine` when the read carries `client_number`, plus the buttons the gates allow: activate or deactivate (by the current `active`), expiry, and correct client number.
   - The state section keeps its inactive and expiry lines and their tags.
10. **Inactive filter.** A switch, `members.inactiveOnly`, for `setsActivity`. It sends `active=false` together with the search text and the trainer narrowing. Off sends no `active`.
11. **After a write, the page and the list re-read.**
    - Android uses `MemberChanges.changed(id)`, which the Members list already watches.
    - Windows `MemberList` only patches rows it already holds (`MemberList.tsx:77-81`). It therefore gains a `refreshKey` prop in its fetch effect, and `MembersPage` bumps it after a registration and after an activity, expiry or client-number write.
    - After a registration, the window reads the new member (`GET member`). When that works, the member's page opens: Android navigates through `onOpen`, and Windows sets `picked`.
    - When the read fails, the window closes with the feedback and opens nothing. This happens for a trainer: their row policy shows only trainees and members with an appointment with them (`register.ts:22-25`, `staff_sees_member`).
12. **Key rules stay as they are.** Android writes use `ConfirmedWrite` (`answerMayBeLost`). Windows `useSubmit` keeps its network-only rule (issue #71).
13. **Order.** Task 2 comes first. After it, the Android tasks 3 → 4 → 5 run one after another (no parallel Gradle runs). The Windows tasks 6 → 7 may run beside them.

## Global Constraints

- **Routes** (`B` = `/branches/{branch_id}`). Every write needs a bearer, `x-acting-role` and an `idempotency-key`, and has a strict zod body (`packages/api-contract/src/members.ts`). Answers are `{data: Member}`.

  | operationId | Method and path | Body | Answer |
  |---|---|---|---|
  | `registerMember` | `POST B/members` | `RegisterMemberBody` `{display_name 1-120 trimmed, phone_e164, client_number ^[0-9]{4,5}$, form_of_address?}` | 201 |
  | `updateClientNumber` | `PATCH B/members/{id}/client-number` | `UpdateClientNumberBody` `{client_number, reason 1-500 trimmed, expected_member_version}` | 200 |
  | `setMemberActivity` | `POST B/members/{id}/activity` | `ActivityBody` `{active, expected_version, reason}` | 200 |
  | `setMembershipExpiry` | `POST B/members/{id}/membership-expiry` | `MembershipExpiryBody` `{expires_on YYYY-MM-DD or null, expected_version, reason}` | 200 |

  The field is `expected_member_version` on client-number and `expected_version` on the other two. A write that repeats the current value answers the current Member without checking the version. No write sends a notification.
- **Errors to show** (`errorRef(e)` / `resolveError` on Android, `useFailureText` on Windows; every code already has text in `packages/strings/src/errors.ts`): `PHONE_INVALID`, `CLIENT_NUMBER_INVALID`, `CLIENT_NUMBER_TAKEN`, `PHONE_ALREADY_REGISTERED`, `VERSION_CONFLICT`, `NOT_FOUND`, `FORBIDDEN`, `STAFF_GRANT_REQUIRED`.
- **Who** (`packages/booking-domain/src/roles.ts:76-81`):
  - `members.register` belongs to every staff role;
  - `members.activity` and `members.edit_client_number` belong to `manager`, `vice_manager`, `area_manager` and `chain_admin`, not to `fitness_manager`.
- **Strings.** New keys go into both catalogs, then `npx -y pnpm@12.4.1 run strings:kotlin`; commit `Generated.kt`.
  - Write the Hebrew with the Edit tool, never through Bash, and follow `.claude/rules/strings.md`. A member is "מתאמן". The copy avoids the member's gender by naming the membership ("המנוי").
  - Existing keys to reuse: `staff.name`, `staff.phone`, `staff.reason`, `staff.confirm`, `common.continue`, `common.back`, `common.reasonRequired`, `account.form.*`, `packages.noExpiry`.
  - List the new keys in the PR for the user's review (D319).

  | Key | English | Hebrew |
  |---|---|---|
  | `memberAdmin.register` | Register member | רישום מתאמן |
  | `memberAdmin.registerTitle` | Register a member | רישום מתאמן חדש |
  | `memberAdmin.clientNumber` | Client number | מספר לקוח |
  | `memberAdmin.clientNumberHint` | 4 or 5 digits | 4 או 5 ספרות |
  | `memberAdmin.activateNow` | Activate now | הפעלה מיידית |
  | `memberAdmin.startsInactive` | The membership starts inactive. A manager activates it. | המנוי יתחיל כלא פעיל. ההפעלה נעשית על ידי מנהל. |
  | `memberAdmin.confirmRegister` | {name} ({phone}), client number {number}. The membership starts inactive. | {name} ({phone}), מספר לקוח {number}. המנוי יתחיל כלא פעיל. |
  | `memberAdmin.confirmRegisterActive` | {name} ({phone}), client number {number}. The membership is activated at once. | {name} ({phone}), מספר לקוח {number}. המנוי יופעל מיד. |
  | `memberAdmin.openExisting` | Open the registered member | פתיחת המתאמן הרשום |
  | `memberAdmin.existingNotFound` | We could not find that member in this branch. | לא הצלחנו למצוא את המתאמן בסניף הזה. |
  | `memberAdmin.activationFailed` | The registration is saved, but the membership is not active. | הרישום נשמר, אבל המנוי לא הופעל. |
  | `memberAdmin.activateRetry` | Activation retry | ניסיון הפעלה חוזר |
  | `memberAdmin.openMember` | Open member page | פתיחת דף המתאמן |
  | `memberAdmin.activatedOnRegister` | Activated at registration | הופעל בעת הרישום |
  | `memberAdmin.section` | Membership | מנוי |
  | `memberAdmin.clientNumberLine` | Client number {number} | מספר לקוח {number} |
  | `memberAdmin.activate` | Activate membership | הפעלת המנוי |
  | `memberAdmin.deactivate` | Deactivate membership | השבתת המנוי |
  | `memberAdmin.activateTitle` | Activate the membership of {name} | הפעלת המנוי של {name} |
  | `memberAdmin.deactivateTitle` | Deactivate the membership of {name} | השבתת המנוי של {name} |
  | `memberAdmin.activateBody` | New appointments can be booked again. | ניתן יהיה לקבוע תורים חדשים. |
  | `memberAdmin.deactivateBody` | Existing appointments stay booked. No new appointments can be booked until it is activated again. | התורים הקיימים נשמרים. לא ניתן לקבוע תורים חדשים עד להפעלה מחדש. |
  | `memberAdmin.expiry` | Membership expiry | תוקף המנוי |
  | `memberAdmin.expiryTitle` | Membership expiry of {name} | תוקף המנוי של {name} |
  | `memberAdmin.expiryHint` | The membership is valid through the end of this day. | המנוי בתוקף עד סוף היום הזה. |
  | `memberAdmin.expiryPast` | Choose today or a later date. | צריך לבחור את היום או תאריך מאוחר יותר. |
  | `memberAdmin.fixClientNumber` | Correct client number | תיקון מספר לקוח |
  | `memberAdmin.fixClientNumberTitle` | Correct the client number of {name} | תיקון מספר הלקוח של {name} |
  | `memberAdmin.newClientNumber` | New client number | מספר לקוח חדש |
  | `memberAdmin.sameClientNumber` | This is the current number. | זה המספר הנוכחי. |
  | `members.inactiveOnly` | Inactive only | רק לא פעילים |
  | `feedback.memberRegistered` | Registration saved | הרישום נשמר |
  | `feedback.memberRegisteredActive` | Registered and activated | הרישום נשמר והמנוי הופעל |
  | `feedback.membershipActivated` | Membership activated | המנוי הופעל |
  | `feedback.membershipDeactivated` | Membership deactivated | המנוי הושבת |
  | `feedback.membershipExpiry` | Membership expiry updated | תוקף המנוי עודכן |
  | `feedback.clientNumber` | Client number updated | מספר הלקוח עודכן |

- **Contract.** After a manifest change, run `npx -y pnpm@12.4.1 run openapi:generate` and `npx -y pnpm@12.4.1 run openapi:kotlin`. Never hand-edit `openapi.json`, `api/model/**` or `strings/Generated.kt`.
- **Phones** go through `normalizePhone`: `onboarding/Phone.kt` on Android, `auth/support.ts` on Windows. Phone text is shown LTR (`isolate(...)` on Android, `<bdi dir="ltr">` on Windows).
- **Paths:**
  - `A` = `apps/android/app/src/main/kotlin/dev/omni/pilot`;
  - `T` = `apps/android/app/src/test/kotlin/dev/omni/pilot`;
  - `W` = `apps/desktop/src/renderer`;
  - `WT` = `apps/desktop/test/renderer`.
- **Styling.** Load the `frontend-design` skill before the layout in Tasks 4, 5, 6 and 7 (D143/D144: yellow is never text on white).
- **Commits:**
  - after `git add` of docs, run `node scripts/update-manifest.mjs`, then `git add FILE_MANIFEST.json`;
  - commit in a separate call;
  - trailer `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`, or `Claude Sonnet 5.5` for a Sonnet worker;
  - synthetic data only.
- **Green between tasks:**
  - Android tasks pass `bash scripts/android-gate.sh`;
  - Windows tasks pass `npx -y pnpm@12.4.1 run test:desktop` and `npx -y pnpm@12.4.1 run typecheck`;
  - Task 2 also passes `npx -y pnpm@12.4.1 test`, `openapi:check` and `test:api` (local Supabase up: check `npx supabase status` first, and never stop a stack another worktree uses).

## Review Focus

1. **Registration succeeds and activation then fails, is lost or conflicts.** Register is never sent twice. A lost activation answer retries under the same key. A conflict re-reads and sends the new version. A refusal leaves a clear "registration saved, membership not active" state that can open the member. Tests: Task 4 and Task 6.
2. **Duplicate phone.** `PHONE_ALREADY_REGISTERED` offers the existing member. The lookup sends the normalised `phone_e164`. With no hit, the window shows `memberAdmin.existingNotFound` instead of an empty or stuck window. Tests: Task 4 and Task 6.
3. **"No expiry" on the Android wire.** The literal request JSON carries `"expires_on":null`; Android JSON drops nulls by default. Tests: Task 3; Windows' `JSON.stringify` keeps it (Task 7).
4. **Another manager changes the member while a window is open.** `VERSION_CONFLICT` on activity, expiry and client number keeps the input, re-reads the member and sends the new version under a new key. Tests: Task 5 and Task 7.
5. **Roles without the permissions.** A receptionist, trainer or fitness manager sees Register with the "starts inactive" note and no activate switch. They see no filter, and no activity, expiry or correction buttons; the client number line still shows. Tests: Task 4, Task 5, Task 6 and Task 7.

---

### Task 1: Decisions, rulings and plan

**Files:**
- `docs/DECISIONS.md`:
  - D345 and D346 after D344;
  - a "Plan 38 rulings" bullet under "Implementation notes (not new rules)", after the plan 37b bullet, with rulings 1-13 and their costs.
- `docs/STATUS.md`: one line, "Plan 38 (member administration screens) in progress".
- `docs/superpowers/specs/2026-11-01-roles-packages-numbers-design.md`: after the `37b` row of the plan table (`:18`), add `| 38 | Member administration screens: register with client number and activate now, activity, membership expiry, client-number correction, inactive filter; revoke left out (D345, D346) | apps/android, apps/desktop, contract |`.
- this plan;
- `FILE_MANIFEST.json`.

- [ ] **Step 1:** `git fetch origin && git rebase origin/main`. Expected: clean.
- [ ] **Step 2:** Insert the rows and the bullet with a byte-preserving Python script saved with the Write tool. `DECISIONS.md`, `STATUS.md` and `WORKLOG.md` mix CRLF and LF, so each edited line keeps its own ending.
- [ ] **Step 3:** Commit `docs: plan 38 member administration screens, decisions D345-D346`.

### Task 2: Contract, client, powers, bridge and strings

**Files:**
- Modify:
  - `packages/api-contract/src/openapi/manifest.ts`: the four operations of the Routes table, after `getMember` (`:683`), using `...branchMutate`; `registerMember` with `status: 201`. Import the four bodies from `members.ts`.
  - `packages/api-contract/test/openapi.test.ts:119`: add the four rows to "the member routes are in the document".
  - `packages/api-client/src/client.ts`: the four writes beside `extendPackageExpiry` (`:520`), and `phone_e164?: string` on the `members` query (`:491`).
  - `packages/client-core/src/staff.ts`: `setsActivity: has('members.activity')` and `editsClientNumber: has('members.edit_client_number')`.
  - `apps/desktop/src/shared/bridge.ts`: the four method names after `'extendPackageExpiry'` (`:88`).
  - `packages/strings/src/catalog.en.ts`, `catalog.he.ts`: every key of the strings table.
  - Generated: `openapi.json`, `A/api/model/**`, `A/strings/Generated.kt`.
- Test:
  - `packages/api-contract/test/openapi.test.ts`;
  - `packages/api-client/test/client.test.ts`;
  - `packages/client-core/test/staff.test.ts`;
  - `apps/desktop/test/main/api-bridge.test.ts`;
  - the API test file that covers `POST …/activity` (find it with `grep -ln "/activity" apps/api/test`).

**Interfaces:**
- Produces (TypeScript, `ApiClient`):
  - `registerMember(branchId: string, b: RegisterMemberBody, role: ActingRole, m?: Mutation): Promise<Member>`;
  - `updateClientNumber(branchId: string, memberId: string, b: UpdateClientNumberBody, role: ActingRole, m?: Mutation): Promise<Member>`;
  - `setMemberActivity(branchId: string, memberId: string, b: ActivityBody, role: ActingRole, m?: Mutation): Promise<Member>`;
  - `setMembershipExpiry(branchId: string, memberId: string, b: MembershipExpiryBody, role: ActingRole, m?: Mutation): Promise<Member>`.
- Produces (`StaffPowers`): `setsActivity: boolean`, `editsClientNumber: boolean`.
- Produces: the Kotlin models that `kotlin.mjs` emits for the four bodies. The report lists their exact names and the type of `form_of_address`.
- Produces: the catalog keys of the strings table.

- [ ] **Step 1: Write the failing tests:**
  - **openapi:** `['registerMember','post',\`${B}/members\`,'201']`, `['updateClientNumber','patch',\`${B}/members/{id}/client-number\`,'200']`, `['setMemberActivity','post',\`${B}/members/{id}/activity\`,'200']`, `['setMembershipExpiry','post',\`${B}/members/{id}/membership-expiry\`,'200']`.
  - **client:** for each write, the method, the path, the JSON body and the `idempotency-key` header at the fake fetch. `setMembershipExpiry` with `expires_on: null` sends `"expires_on":null`. `members(b, role, {phone_e164: '+972521234567', active: false})` sends `phone_e164=%2B972521234567&active=false`.
  - **staff:** in the per-role literal answers, `manager`, `vice_manager`, `area_manager` and `chain_admin` have `setsActivity` and `editsClientNumber` true; `fitness_manager`, `receptionist`, `trainer` and `consultant` false. Add both flags to the "every other boolean equals can()" mapping.
  - **bridge:** "the plan 38 member methods are allowlisted" (the four names).
  - **api:** "the version register answers is the one activity accepts". A manager registers a member, then posts `{active: true, expected_version: <register's version>, reason: 'Activated at registration'}`; the answer is 200 with `active: true` and a version above register's.
- [ ] **Step 2:** Run `npx -y pnpm@12.4.1 test`, `npx -y pnpm@12.4.1 run test:desktop` and `npx -y pnpm@12.4.1 run test:api`. Expected: the new cases FAIL. The api case may already pass, which confirms the server; say so in the report.
- [ ] **Step 3:** Implement. Add the strings in both catalogs with the Edit tool. Run `openapi:generate`, `openapi:kotlin` and `strings:kotlin`.
- [ ] **Step 4:** Run `npx -y pnpm@12.4.1 run typecheck`, `npx -y pnpm@12.4.1 test`, `npx -y pnpm@12.4.1 run openapi:check`, `npx -y pnpm@12.4.1 run test:desktop`, `npx -y pnpm@12.4.1 run test:api` and `bash scripts/android-gate.sh`. Expected: pass, with the drift, models and strings checks green.
- [ ] **Step 5:** Commit `feat(contract,client): member administration operations, powers and copy (D345)`.

### Task 3: Android endpoints and flags

**Files:**
- Modify:
  - `A/api/Endpoints.kt`: `members` (`:335`) and the four writes after `extendPackageExpiry`;
  - `A/staff/StaffRules.kt`: the two flags;
  - the callers of `members(...)` (find them with `grep -rn "\.members(" A`).
- Test: `T/api/MemberEndpointsTest.kt`, `T/staff/StaffRulesTest.kt`. In the `T/staff/RolePowers.kt` fixture, add `members.activity` and `members.edit_client_number` to the no-fitness manager roles in `rolePermissions()` (`:18-45`); otherwise the manager fixtures of Tasks 4 and 5 lack them.

**Interfaces:**
- Consumes: the generated models from Task 2.
- Produces (all `suspend`):
  - `ApiClient.members(branchId: String, role: ActingRole, search: String?, assignedTrainerId: String?, cursor: String?, phoneE164: String? = null, active: Boolean? = null): Paged<Member>`;
  - `ApiClient.registerMember(branchId: String, role: ActingRole, body: RegisterMemberBody, m: Mutation): Member`;
  - `ApiClient.updateClientNumber(branchId: String, role: ActingRole, memberId: String, body: UpdateClientNumberBody, m: Mutation): Member`;
  - `ApiClient.setMemberActivity(branchId: String, role: ActingRole, memberId: String, body: ActivityBody, m: Mutation): Member`;
  - `ApiClient.setMembershipExpiry(branchId: String, role: ActingRole, memberId: String, body: MembershipExpiryBody, m: Mutation): Member`. It sends the body through `withNulls(body, MembershipExpiryBody.serializer(), if (body.expires_on == null) setOf("expires_on") else emptySet())` with `JsonObject.serializer()`.
  - `StaffPowers.setsActivity: Boolean`, `StaffPowers.editsClientNumber: Boolean`.

- [ ] **Step 1: Write the failing tests:**
  - For each write at the fake transport: the method, path, `x-acting-role`, `idempotency-key` and literal JSON. `registerMember` without a form sends no `form_of_address` key and parses the 201.
  - `setMembershipExpiry` with null sends `{"expires_on":null,"expected_version":3,"reason":"r"}`, and with `"2026-12-31"` sends the string.
  - `members(…, phoneE164 = "+972521234567", active = false)` sends `phone_e164=%2B972521234567` and `active=false`. The defaults send neither.
  - `StaffRulesTest`: both flags per role, as in Task 2.
- [ ] **Step 2:** `bash scripts/android-gate.sh`. Expected: FAIL on the new tests.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** `bash scripts/android-gate.sh`. Expected: pass.
- [ ] **Step 5:** Commit `feat(android): member administration endpoints and powers`.

### Task 4: Android register window and inactive filter

**Files:**
- Create: `A/members/RegisterMemberModel.kt`, `A/members/RegisterMemberDialog.kt`.
- Modify:
  - `A/members/MembersViewModel.kt`;
  - `A/members/MembersScreen.kt`;
  - `A/shell/AppRoot.kt:153` (pass the app `scope`).
- Test: `T/members/RegisterMemberModelTest.kt` (new), `T/members/MembersViewModelTest.kt`, `T/members/MembersScreenTest.kt`.

**Interfaces:**
- Consumes: Task 3's endpoints and `StaffPowers.setsActivity` (through `acting`, as `MemberGates` reads `StaffPowers`).
- Produces:
  - `data class RegisterMemberState(name, phone, clientNumber, form: String?, activateNow: Boolean, nameError, phoneError, clientNumberError: String?, confirming, busy, error: String?, registered: Member?, activationFailed: Boolean, existing: Boolean, existingNotFound: Boolean)`. `clientNumberError` is the errorRef code shown under the field.
  - `class RegisterMemberModel(api: ApiClient, acting: ActingContext, scope: CoroutineScope, val mayActivate: Boolean, activationReason: () -> String, newKey: () -> String = ::newIdempotencyKey)`. Its members:
    - `state: StateFlow<RegisterMemberState>`, `open: StateFlow<Member?>` (the page to open) and `closed: StateFlow<Boolean>` (done, but the new member cannot be read);
    - `setName`, `setPhone`, `setClientNumber` (digits only, at most 5), `setForm` (picking the chosen form again clears it), `setActivateNow` (ignored unless `mayActivate`);
    - `next()`, `back()`, `confirm()`, `retryActivation()`, `openRegistered()`;
    - `suspend fun openExisting()`.
  - `MembersState` gains `inactiveOnly: Boolean = false`.
  - `MembersViewModel(api, acting, scope: CoroutineScope, debounceMs: Long = 300)`. The two test files that build it (`MembersScreenTest.kt:35`, `MembersViewModelTest.kt:31`) pass a test scope. It gains:
    - `register: StateFlow<RegisterMemberModel?>`;
    - `openRegister(activationReason: () -> String)` and `closeRegister()`;
    - `suspend fun setInactiveOnly(on: Boolean)`;
    - `val mayFilterInactive: Boolean`.
  - Tags: `members-register`, `members-inactive`, `register-dialog`, `register-name`, `register-phone`, `register-client`, `register-activate`, `register-starts-inactive`, `register-continue`, `register-confirm`, `register-open-existing`, `register-activation-failed`, `register-retry`, `register-open-member`.

- [ ] **Step 1: Write the failing tests** (`RegisterMemberModelTest`, with a fake API that records each call and its key):
  - `next with a blank name, an unreadable phone or a three-digit client number marks those fields and stays on the form`
  - `confirm sends the trimmed name, the E164 phone, the client number and the chosen form`: the body equals `RegisterMemberBody("Dana Levi", "+972521234567", "12345", <feminine>)`. Without a form, the field is null.
  - `without activate now one write goes and the new member opens`: one register call; `open.value == member`; feedback `K.FEEDBACK_MEMBER_REGISTERED`.
  - `activate now sends register, then activity with the answered version and the fixed reason`: the activity body is `ActivityBody(active = true, expected_version = 1, reason = "Activated at registration")`; feedback `K.FEEDBACK_MEMBER_REGISTERED_ACTIVE`; the member opens.
  - `a lost activation answer retries activation only, under the same key`: register is called once; activity twice with an equal key.
  - `a refused activation shows activationFailed and keeps the member; openRegistered opens it`
  - `a VERSION_CONFLICT on activation re-reads the member and the retry sends its new version under a new key`
  - `activate now cannot be turned on without the permission`: with `mayActivate = false`, `setActivateNow(true)` leaves it false and no activity call is made.
  - `CLIENT_NUMBER_TAKEN and CLIENT_NUMBER_INVALID go back to the form and mark the client number`
  - `PHONE_INVALID goes back to the form and marks the phone`
  - `PHONE_ALREADY_REGISTERED goes back with the error; openExisting lists by the normalised phone and opens the hit`: the list call carries `phoneE164 = "+972521234567"`.
  - `openExisting with no hit shows existingNotFound`
  - `a lost register answer resends the same body under the same key`
  - `when the new member cannot be read (a trainer), the window closes with the feedback and opens no page`
- [ ] **Step 2: Write the failing tests** (`MembersViewModelTest`, `MembersScreenTest`):
  - `the inactive filter sends active=false with the search text, and off sends no active`
  - `register shows for a receptionist and for a trainer with no own card`
  - `the inactive switch shows only with members.activity`
  - `a receptionist's form shows the starts-inactive note and no activate switch`
  - `a manager's form has the activate switch, off`
  - `after a registration the new member's page opens and the window closes`
- [ ] **Step 3:** `bash scripts/android-gate.sh`. Expected: FAIL on the new tests.
- [ ] **Step 4:** Implement.
  - Two `ConfirmedWrite`s. Register uses `allowHeld = { state.value.confirming }`. `ConfirmedWrite.send` returns `Unit`, and `onSuccess` gets only the body (`ConfirmedWrite.kt:50-51`), so each `send` stores the answered `Member` in the model before returning. Activation's `reload` reads `api.member(...)`, keeps it as `registered` and returns true.
  - After the writes, the model reads `api.member(...)` (ruling 11). On success it sets `open`; on failure it sets the new `closed: StateFlow<Boolean>` instead, and the screen closes the window.
  - The dialog is an `OmniDialog` with `dismissEnabled = !busy`. The confirmation shows `memberAdmin.confirmRegister` or `memberAdmin.confirmRegisterActive`, with the phone isolated LTR.
  - `str` is `@Composable` (`strings/StringContext.kt:23`). The screen therefore resolves `val reason = str(K.MEMBER_ADMIN_ACTIVATED_ON_REGISTER)` during composition and passes `{ reason }` as `activationReason`; use the generated constant names. A `LaunchedEffect` on `open` calls `onOpen` and closes the window.
- [ ] **Step 5:** `bash scripts/android-gate.sh`. Expected: pass.
- [ ] **Step 6:** Commit `feat(android): register a member with activate now, inactive filter (D345)`.

### Task 5: Android membership section and its three windows

**Files:**
- Create in `A/members/`:
  - `ActivityModel.kt`, `ActivityDialog.kt`;
  - `MembershipExpiryModel.kt`, `MembershipExpiryDialog.kt`;
  - `ClientNumberModel.kt`, `ClientNumberDialog.kt`;
  - `MembershipSection.kt`.
- Modify:
  - `A/members/MemberGates.kt`: `canSetActivity: Boolean = false`, `canEditClientNumber: Boolean = false`;
  - `A/members/MemberPageViewModel.kt`: new `PackageWindow` cases `Activity`, `MembershipExpiry`, `ClientNumber`; `openActivity()`, `openMembershipExpiry()`, `openClientNumber()`;
  - `A/members/PackageWindows.kt`;
  - `A/members/MemberPageScreen.kt`: `MembershipSection` after `StateSection`.
- Test in `T/members/`:
  - `ActivityModelTest.kt`, `MembershipExpiryModelTest.kt`, `ClientNumberModelTest.kt` (new);
  - `MemberGatesTest.kt`, `MemberPageScreenTest.kt`.

**Interfaces:**
- Consumes: Task 3's endpoints and flags. Member fixtures come from `MemberPageFixtures` (`T/members/MemberFixtures.kt:7`). Its `member()` (`:53-66`) gains `clientNumber: String? = null` and `membershipExpiresOn: String? = null` inputs, because the fixture JSON (`:40-51`) has no `client_number`.
- Produces: each model has the shape `(api: ApiClient, acting: ActingContext, scope: CoroutineScope, member: () -> Member?, onConflict: suspend () -> Boolean, newKey: () -> String = ::newIdempotencyKey)`, plus:
  - `ActivityModel`: `setReason`, `submit()`, `suspend confirm(): Boolean`, `done`, `gone`, `val activating: Boolean`. It sends `!member.active`.
  - `MembershipExpiryModel(…, today: () -> LocalDate = { JerusalemTime.today() })`: `step(weeks: Long, months: Long)` (not below today), `setNone(on: Boolean)`, `setReason`, `submit`, `confirm`, `done`, `gone`.
  - `ClientNumberModel`: `setNumber` (digits only, at most 5), `setReason`, `submit`, `confirm`, `done`, `gone`.
  - Tags: `section-membership`, `member-client-number`, `membership-activate`, `membership-deactivate`, `membership-expiry`, `membership-client-number`, `activity-dialog`, `expiry-dialog`, `client-number-dialog`.

- [ ] **Step 1: Write the failing tests:**
  - `ActivityModel`:
    - `it sends the opposite of the current state with the member's version and the trimmed reason`
    - `a blank reason sends nothing and marks the field`
    - `a VERSION_CONFLICT keeps the reason, reloads, and the next press sends the reloaded version under a new key`
    - feedback `K.FEEDBACK_MEMBERSHIP_ACTIVATED` or `K.FEEDBACK_MEMBERSHIP_DEACTIVATED`, by direction.
  - `MembershipExpiryModel`:
    - `no expiry sends expires_on null`
    - `it opens on the current expiry, or on today plus one month`
    - `stepping never goes below today` (today = 2026-11-05 in the fake clock)
    - `a VERSION_CONFLICT reloads and resends`
  - `ClientNumberModel`:
    - `it sends client_number, the trimmed reason and expected_member_version`
    - `the current number shows sameClientNumber and sends nothing`
    - `three digits marks the field and sends nothing`
    - `CLIENT_NUMBER_TAKEN marks the field and keeps the reason`
  - `MemberGatesTest`: `canSetActivity` follows `setsActivity`, and `canEditClientNumber` follows `editsClientNumber`; both are false for the member role.
  - `MemberPageScreenTest`:
    - `a receptionist sees the client number and no membership buttons`
    - `a manager sees activate on an inactive member, deactivate on an active one, expiry and correct client number`
    - `a fitness manager sees none of the three`
- [ ] **Step 2:** `bash scripts/android-gate.sh`. Expected: FAIL.
- [ ] **Step 3:** Implement. Follow `ExtendExpiryModel` for the shape: the reason is required (500 at most), with `MemberChanges.changed(memberId)` and `Feedback.show` on success. The expiry dialog reuses `ExpiryField.kt` and the `packages.noExpiry` switch from `ExtendExpiryDialog.kt`. Each window renders inside `ClosesWhenGone`.
- [ ] **Step 4:** `bash scripts/android-gate.sh`. Expected: pass.
- [ ] **Step 5:** Commit `feat(android): membership section, activity, expiry and client-number windows`.

### Task 6: Windows register dialog and inactive filter

**Files:**
- Create: `W/members/RegisterMemberDialog.tsx`.
- Modify:
  - `W/members/api.ts`: `registerMember`, `updateClientNumber`, `setMemberActivity`, `setMembershipExpiry`;
  - `W/members/MembersPage.tsx`: the Register button in the header, for every staff role; on success, `setPicked(member.id)`;
  - `W/members/MemberList.tsx`: an `inactiveFilter?: boolean` prop that shows the `members.inactiveOnly` switch; `active: false` joins the query when it is on. A `refreshKey?: number` prop joins the fetch effect's dependencies (ruling 11). `MembersPage` bumps it after a registration, and through a new `MemberPane` prop `onWrite?: () => void` that Task 7 calls after the three membership writes;
  - `W/members/members.css`.
- Test: `WT/members/register.test.tsx` (new), `WT/members/members.test.tsx`.

**Interfaces:**
- Consumes: Task 2's client methods and `StaffPowers`, and `normalizePhone` from `W/auth/support.ts`.
- Produces: `RegisterMemberDialog({open, branchId, role, mayActivate, onRegistered: (m: Member) => void, onClose})`. Test ids follow the Android tags of Task 4.

- [ ] **Step 1: Write the failing tests** (`register.test.tsx`, with `window.desktop.api.call` mocked). They are the Task 4 model and screen cases, as rendered behaviour:
  - the field errors;
  - the exact `registerMember` argument;
  - one call without activate now;
  - `setMemberActivity` with `{active: true, expected_version: 1, reason: 'Activated at registration'}` after register;
  - a refused activation shows `memberAdmin.activationFailed`, and `memberAdmin.openMember` calls `onRegistered`;
  - a conflict on activation re-reads (`member`) and resends the new version;
  - `PHONE_ALREADY_REGISTERED` then open existing calls `members` with `{phone_e164: '+972521234567'}`, and no hit shows `memberAdmin.existingNotFound`;
  - "two presses send one call";
  - a receptionist sees the note and no switch;
  - when `member` fails after a registration (a trainer), the dialog closes with the feedback and `onRegistered` is not called.

  In `members.test.tsx`:
  - `the inactive switch shows only with setsActivity and sends active: false`;
  - `the list reads again after a registration`.
- [ ] **Step 2:** `npx -y pnpm@12.4.1 run test:desktop`. Expected: FAIL.
- [ ] **Step 3:** Implement. There are two `useSubmit`s; register keeps the answered member in state and never runs again in that dialog. Follow `StaffWindow.tsx` for the two steps and the phone field.
- [ ] **Step 4:** `npx -y pnpm@12.4.1 run test:desktop` and `npx -y pnpm@12.4.1 run typecheck`. Expected: pass.
- [ ] **Step 5:** Commit `feat(desktop): register a member with activate now, inactive filter (D345)`.

### Task 7: Windows membership section and its three dialogs

**Files:**
- Create: `W/members/ActivityDialog.tsx`, `W/members/MembershipExpiryDialog.tsx`, `W/members/ClientNumberDialog.tsx`.
- Modify:
  - `W/members/MemberDialogs.tsx`: `MemberAction` cases `activity`, `membershipExpiry`, `clientNumber`, gated by `staff.setsActivity` and `staff.editsClientNumber`;
  - `W/members/MemberPane.tsx`: `section-membership` after `section-state`; the three writes' `onDone` also calls Task 6's `onWrite`;
  - `W/members/members.css`.
- Test: `WT/members/membership.test.tsx` (new), `WT/members/staffGates.test.tsx`. Add `the list reads again after an activity write` to `WT/members/members.test.tsx`.

**Interfaces:**
- Consumes: Task 6's `W/members/api.ts` wrappers, and the `ExpiryInput.tsx` date field.
- Produces: the three dialogs, with props `{open, branchId, role, member: Member, onConflict, onDone, onClose}`, as in `ExtendExpiryDialog`.

- [ ] **Step 1: Write the failing tests:**
  - the Task 5 model cases as rendered behaviour, including `setMembershipExpiry` called with `{expires_on: null, expected_version, reason}` when no expiry is chosen;
  - "two presses send one call" for each dialog;
  - in `staffGates.test.tsx`: the receptionist, fitness manager and manager rows of Task 5's screen tests.
- [ ] **Step 2:** `npx -y pnpm@12.4.1 run test:desktop`. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** `npx -y pnpm@12.4.1 run test:desktop` and `npx -y pnpm@12.4.1 run typecheck`. Expected: pass.
- [ ] **Step 5:** Commit `feat(desktop): membership section, activity, expiry and client-number dialogs`.

### Task 8: Verification, review and handoff

**Files:** `docs/WORKLOG.md` (append), `docs/STATUS.md`, `FILE_MANIFEST.json`, and the fixes that reviews call for.

- [ ] **Step 1:** Run the CI set: `typecheck`, `test:hooks`, `test`, `test:desktop`, `test:db`, `test:api` (local stack), and `bash scripts/android-gate.sh`. Expected: all pass; quote the counts.
- [ ] **Step 2: Emulator walkthrough** against the local stack (`10.0.2.2:8787`), with synthetic data:
  - as a receptionist, register a member, see the note, and open the inactive member;
  - as a manager, register with activate now and see the member active;
  - register the same phone again, and "open the registered member" opens them;
  - deactivate with a reason;
  - set the expiry to today, then to no expiry;
  - correct the client number, then try a number another member holds and see `CLIENT_NUMBER_TAKEN`;
  - the inactive filter lists the deactivated member;
  - all of it once in Hebrew (RTL) and once in English.

  Read the screen state with small `adb shell uiautomator dump` extracts; take screenshots only to judge the look.
- [ ] **Step 3: Windows check.** `apps/desktop/e2e/launch.spec.ts` covers only the launch, so the members dialogs rest on the renderer tests. Run `npx -y pnpm@12.4.1 --filter @omni/desktop run build:test` and `npx -y pnpm@12.4.1 --filter @omni/desktop run test:e2e` to confirm the app still starts, and say that in the WORKLOG.
- [ ] **Step 4: Reviews.** A whole-branch review workflow with per-finding verification, and a Codex read-only second opinion. Fix what holds up; record what is deferred.
- [ ] **Step 5:** Append the WORKLOG handoff in the `docs/COLLABORATION.md` format and update the STATUS line to built. Open the PR with the new Hebrew keys listed for the user's review (D319), and merge with `gh pr merge --auto --merge`.
