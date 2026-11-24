# Branch chooser, server side (S03 part 2, PR 1) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans (or superpowers:subagent-driven-development). Steps use checkboxes.

**Goal:** Tie each push token to its session (closes #186), and report the staff phone check per branch in `/me`. Find staff members' client branches at sign-in, and put the branch name in push titles for people with two or more usable branches. Add the three approved texts and a shared `branchOptions` helper. No screen changes.

**Architecture:**
- One migration: a new column, three definer functions, and `app.me_branches()` redefined.
- API: registration records the session; the worker checks each token and adds the prefix; the admission route calls the lookup.
- Contract: one optional field.
- Clients: a pure helper in TypeScript and Kotlin, both pinned by shared vectors.

**Tech Stack:** Supabase Postgres (PL/pgSQL), Hono + Drizzle, Zod, Vitest, Kotlin/JUnit.

**Spec:** `docs/research/SLICE_2_UX_RESEARCH.md` section S03 (lines 83-141), the user's answers 1-7 of 2026-11-24, and the coordinator's rulings.

## Coordinator rulings (binding; made by Claude on 2026-11-24, each to be reported to the user)

1. Planner findings 2, 3, 4, 5, 9 and 10 are accepted as taken: the lookup is its own definer function called by the admission route; "holds a live staff role" is the staff test of `app.account_has_other_branch`; the title prefix is decided per account; the prefix is a literal in the worker, in the format the user approved; a branch whose staff phone does not match is left out of the chooser's staff roles (no text is approved for such a row); rows are ordered usable, signed out, access off.
2. Finding 6 stands as a consequence of D502: a staff member who gains a client branch has another usable branch, so a manager's sign-out of them is the per-branch one. Cost if wrong: such a person keeps their client side signed in after a staff sign-out.
3. Finding 7 stands: a notice is pushed to the devices signed in to its branch when it is planned; a device that signs in to the branch later does not get that notice as a push. It is in the in-app inbox. Cost if wrong: one missed push after a new sign-in.
4. Finding 8 stands: a replayed device registration keeps the old session until the app's next start. PR 2 resets the call on sign-out.
5. Client branches are looked for only in organizations where the person holds a live staff role. Cost if wrong: a staff member who is a client of another company does not see that branch (no pilot account is).
6. Old phone apps (finding 11) open a tapped notice of another branch in the build branch and fail to load it, as a second staff branch's notice already does today. Accepted until PR 2's build is installed; the public release has not happened.
7. Every task runs the checks it names itself; the coordinator commits. A worker never commits, never resets the database and never runs two Gradle runs at once.

## Planner findings (the code against the answers)

1. **Windows never starts the client-branch lookup.** It calls the admission check only from `Pending.tsx:24-26`, so PR 2 must call `POST /admission/check` with the build branch after each Windows sign-in. Old Android already calls it after every sign-in (`SignInFinisher.kt:24-28`), so old phones start finding client branches as soon as the API deploys.
2. **Where the lookup runs.** Two options:
   - (a) a separate definer function that the admission route calls after `app.admit_account`, in the same transaction;
   - (b) inside `admit_account` or the sign-in functions.

   Taken: (a). It leaves the phone sign-in lock paths and `admit_account`'s answer unchanged.
3. **What "holds a live staff role" means.** Two options: the staff test of `app.account_has_other_branch` (`20261123000200:122`: an active row, a live `can_read` grant, access on, the staff phone equal to the verified phone), or any live grant. Taken: the first, so there is one definition of a usable staff role.
4. **Which count decides the title prefix.** Two options: per account, through `account_has_other_branch(account, branch)`, or per token's session. Taken: per account.
   - The revoke already uses this definition. Inactive members count (D098); branches with access off, a wrong staff phone or a pending admission do not.
   - Cost: a phone signed out of branch A, while another phone still holds A, prefixes its branch B titles.
5. **The prefix is a literal.** `{branch}: {title}` is written in the worker, not added as a strings key, because of the no-new-text ruling. In-app inbox titles do not change.
6. **The revoke changes for more people.** A staff member who gains a client binding now has "another usable branch", so a manager's revoke becomes the per-branch one for them. This follows D502's rules but reaches more people.
7. **Push is now per device.** Once any token of the account has an attempt for a notice, a token that signs in to that branch later does not get it. `API.md:310` ("pushed after a new code sign-in") must be rewritten to say this.
8. **A replayed registration keeps the old session, and the plan leaves it that way.**
   - The server stores idempotency rows by account, kind and key, and the hash covers `[role, orgId, branchId]`, not the session (`idempotency.ts:141-200`). So a PUT replayed after a lost answer and a new sign-in returns the stored result and keeps the old `session_id`.
   - Putting the session into the hash would answer `IDEMPOTENCY_CONFLICT`, and `PushRegistrar.kt:150` would drop the registration.
   - The old value heals on the next app start, because `registered` lives in memory only. PR 2 can reset the `IdempotentCall` in `forget()`.
9. **A branch with a wrong staff phone in `branchOptions`.** Two options: (a) drop the staff roles where `staff_phone_ok === false`; (b) show a separate greyed kind. Taken: (a), because no text is approved for such a row. Showing it would need a new text; I have listed it here, not added it. An absent `staff_phone_ok` (from an older server) reads as ok.
10. **Order of the `branchOptions` rows.** Usable first, then signed out, then access off. Inside each group the server's order (by branch id) is kept. Sorting by name needs the viewer's language, so PR 2's screen does it.
11. **A tapped notice on an old phone.** An old phone opens every tapped notice in the build branch (`AppRoot.kt:224` passes `pilotBranchId`). So a notice of the newly found client branch fails to load there, as a second staff branch's notice already does today.
12. **The local seed needs no change.** Its only token join (`notices.ts:543-563`) writes suppressed attempts. A second seeded branch for hand checks belongs with PR 2.

## Global Constraints

- **Branch and migration.** Branch `feat/branch-chooser-server`, based on `90ddc8b9`. One new migration, `supabase/migrations/20261124000300_branch_chooser.sql`; never edit an older one.
- **Definer functions.** `search_path = ''` and schema-qualified built-ins, then `REVOKE ALL ... FROM PUBLIC` followed by an explicit `GRANT EXECUTE`.
- **`me_branches`.** CREATE OR REPLACE `app.me_branches()` from its latest body (`20261123000200:566-689`; no later migration redefines it), keeping the same signature.
- **Lock order (D502).** Account row, marker, registry, member and staff rows, then session and device rows. The lookup takes the account row `FOR UPDATE`, then registry and member rows in `branch_id` order.
- **No new texts or codes.** No new error code and no user text beyond the three keys. Hebrew goes in through the Edit tool only.
- **Generated files.** Never hand-edit `openapi.json`, `api/model/**` or `strings/Generated.kt`.
- **Local database.** Never reset it; apply with `npx supabase migration up --local`. Only one Gradle run at a time.
- **Docs.**
  - Change only `docs/DATABASE.md`, `docs/API.md` and `docs/pilot/DATA_MODEL_AND_API.md`, keeping line endings byte-exact.
  - Leave out DECISIONS, WORKLOG and STATUS, and never add the `SLICE_2` file.
  - Run `node scripts/update-manifest.mjs` after `git add`.
- **What an old client sees against the new API:**
  - `staff_phone_ok` is invisible: Android ignores unknown keys (`Json.kt:13`) and Windows' zod parsing strips them.
  - Tokens registered before the deploy have `session_id` NULL. At a branch with a marker they get no pushes until the app's next PUT, which happens at every app start and sign-in (`PushRegistrar.kt:72-73,84-90`). With no marker nothing changes.
  - Old phones run the lookup through their admission check after sign-in. The new branch then appears in `/me`, but old gates read only the build branch. That branch's member notices reach the phone, with the prefix (taps: Finding 11).
  - Prefixed titles reach every app version.
  - New texts reach the apps only with new builds.

## Review Focus

1. **A token with a NULL `session_id`** at a marked branch, while another session of the account has a newer code. Pinned by Task 1 `null session at a marked branch is signed out` and Task 2 `a token without a session is not pushed at a marked branch`.
2. **A notice that no token may get, taking a slot under `limit`** and starving later notices. Pinned by Task 2 `a notice no token may get does not take a plan slot`.
3. **The lookup misbehaving:** writing any event other than `bind`, binding a hidden, revoked, non-registered or other account's card, reaching outside staff organizations, or raising an error. Pinned by Task 1 `lookup binds only registered visible free cards in staff orgs` and `lookup never raises and never writes pending_check`.
4. **The `me_branches` rewrite dropping an existing key.** Pinned by Task 1 `me_branches keeps every existing key and adds staff_phone_ok`.
5. **The prefix:** absent for a person with one branch; present when the second branch is an inactive member's; a Hebrew recipient of a branch with only `name_en`. Pinned by Task 1 `push_branch_label …` and Task 2 `title prefix …`.

---

### Task 1: Migration

**Files:**
- Create `supabase/migrations/20261124000300_branch_chooser.sql`.
- Create `tests/integration/db/branch-chooser.test.ts`.
- Modify `docs/DATABASE.md`: a new S03 part 2 block after the D502 block (:287-294).
- Modify `docs/pilot/DATA_MODEL_AND_API.md` (issue #186's docs bullet): add `code_proved_at` and `desk_branch_id` to the `session_access` row (:38) and the `desktop_devices` row; add `session_id` to the `device_push_tokens` row (:185); add an `account_branch_signouts` row.

**Interfaces (Produces):**

- **New column.** `ALTER TABLE app.device_push_tokens ADD COLUMN session_id uuid`. Nullable, no backfill and no foreign key; the functions join on it and check the account.

- **`app.push_token_branch_signed_in(p_device uuid, p_branch uuid) RETURNS boolean`.** STABLE SECURITY DEFINER, EXECUTE to `app_worker`. True only when the token row `d` exists and one of these holds:
  - no marker exists for `(d.account_id, p_branch)`; or
  - `d.session_id IS NOT NULL` and `session_access s` has `s.id = d.session_id`, `s.account_id = d.account_id`, `s.state = 'valid'`, `s.expires_at > pg_catalog.now()`, `s.security_epoch` equal to the account's, and `NOT app.session_branch_signed_out(s.id, p_branch)`.

- **`app.push_branch_label(p_account uuid, p_branch uuid, p_lang text) RETURNS text`.** STABLE SECURITY DEFINER, EXECUTE to `app_worker`. It returns `app.name_in(br.name_he, br.name_en, p_lang)` when `app.account_has_other_branch(p_account, p_branch)` is true, else NULL.

- **`app.admit_staff_client_branches() RETURNS integer`.** VOLATILE SECURITY DEFINER, EXECUTE to `app_api`.
  - **When it returns 0 without raising:** unless all of these hold: `app.ctx_account()` is set; `app.actor_session_ok()` is true; the account row is taken `FOR UPDATE` and is not recovery-locked; `verified_phone_e164` is set; `app.account_phone_proven()` is true.
  - **Candidates:** rows of `app.phone_registry r` with:
    - `r.phone_e164` equal to the verified phone;
    - `r.organization_id` among the organizations where the account passes the staff test of `account_has_other_branch`;
    - no live staff grant and no live binding of the account at `r.branch_id`.

    They are taken `ORDER BY r.branch_id FOR UPDATE OF r`.
  - **For each candidate:** take the member row `FOR UPDATE`. Skip it when any of these holds: `hidden_at IS NOT NULL`, `admission_state <> 'registered'`, or a revoked binding of this account to that member exists. Otherwise:
    - insert into `member_auth_bindings`, with the columns `admit_account` uses (`20261122000400:723-727`);
    - insert one `admission_events` row with `event_kind 'bind'` and `actor_role 'member'`.

    A `unique_violation` skips that branch only, in its own `BEGIN … EXCEPTION` block.
  - **Returns** the number of bindings made.

- **`app.me_branches()` replaced.** Each entry that has a `staff_id` gains `staff_phone_ok`. It is true when `staff_members.phone_e164` is set and equals `app_accounts.verified_phone_e164`; a NULL on either side gives false. Other entries leave the key out.

**Steps:**

- [ ] **RED.** Write `branch-chooser.test.ts`:
  - `push_token_branch_signed_in: no marker → true for a token without a session`.
  - `null session at a marked branch is signed out`: a marker and a second session with a newer `code_proved_at`. A token with a NULL session gives false; a token on the second session gives true.
  - `a revoked, expired or old-epoch session is signed out at a marked branch`.
  - `a session of another account, or an unknown device → false`.
  - `push_branch_label`:
    - NULL for a person with one branch;
    - the name for staff at A plus a client card at B;
    - an inactive member's branch counts;
    - branches with access off or a wrong staff phone do not count;
    - `'he'` for a branch with only `name_en` returns `name_en`.
  - `lookup binds only registered visible free cards in staff orgs`:
    - staff in organization O, branch A, with a registered card in O's branch B: returns 1, a binding exists and exactly one `bind` event is written;
    - a card in another organization P is not bound;
    - an account with no live staff role gets 0.
  - `lookup never raises and never writes pending_check`. Cases:
    - a hidden card;
    - `admission_state 'revoked'`;
    - a revoked binding of this account;
    - a card bound to another account;
    - no registry row;
    - a session with no current proof.

    Each case returns 0 without an error, and the count of `admission_events` rows for the account with `event_kind <> 'bind'` stays the same.
  - `me_branches keeps every existing key and adds staff_phone_ok`:
    - a staff entry keeps `signed_out`, `branch_name_he`, `branch_name_en`, `staff_access_off` and `role_permissions`, and has `staff_phone_ok: true`;
    - a phone mismatch gives `false`;
    - a member-only entry has no `staff_phone_ok` key.
  - `grants`: `has_function_privilege('app_worker', …)` is true for both push functions.
- [ ] Run `npx vitest run --project db branch-chooser`. Expected: FAIL with "function app.push_token_branch_signed_in(uuid, uuid) does not exist" or "column session_id does not exist".
- [ ] **GREEN.** Write the migration and run `npx supabase migration up --local`, then the same test again. Expected: all pass.
- [ ] Regression check: `npx vitest run --project db branch-sign-out admission me-branch-staff push-token-transfer phone-pools`. Expected: all pass.
- [ ] Update the docs. DATABASE.md also says that `app.account_branch_signed_in` stays, but the worker no longer calls it.
- [ ] **Commit** these paths: the migration, `tests/integration/db/branch-chooser.test.ts`, `docs/DATABASE.md`, `docs/pilot/DATA_MODEL_AND_API.md`, and the manifest. Message: "S03 part 2: push token tied to its session, staff phone flag, client branches of staff (migration)".

---

### Task 2: API, contract, generated models

**Files:**
- Modify `apps/api/src/routes/devices.ts`: `registerDevice` at :43-92.
- Modify `apps/api/src/routes/admission.ts`: after :63.
- Modify `apps/api/src/worker/push.ts`: remove `branchSignedIn` (:49-53); change :68-85, :95-102, :292 and :347-370.
- Modify `packages/api-contract/src/responses.ts`: `MeBranch`, :22-45.
- Generate `packages/api-contract/openapi.json` and `apps/android/app/src/main/kotlin/dev/omni/pilot/api/model/MeBranch.kt`.
- Tests: `apps/api/test/worker-push.test.ts`, `devices.test.ts`, `admission.test.ts`, `contract-responses.test.ts`, `me.test.ts`.
- Docs: `docs/API.md` :308-310, and the `/me/devices` rows of `docs/pilot/DATA_MODEL_AND_API.md` (:674-675).

**Interfaces:**
- **Consumes:** Task 1's functions and column.
- **Contract:** `MeBranch.staff_phone_ok: z.boolean().optional()`.
- **`registerDevice`:** sets `session_id = app.ctx_session()` on both INSERT and UPDATE. `GET /me/devices` keeps its explicit column list, without `session_id`.
- **`plan()`:**
  - both EXISTS device joins gain `and app.push_token_branch_signed_in(d.id, n.branch_id)` and lose the `account_branch_signed_in` lines (:74, :80);
  - the guard at :95 goes;
  - the INSERT's WHERE gains `and app.push_token_branch_signed_in(d.id, ${row.branch_id}::uuid)`.
- **`recheck()`:**
  - at :292: `select app.push_token_branch_signed_in(${row.device_id}::uuid, ${row.branch_id}::uuid)`; false → `suppress('branch_signed_out')`;
  - after `render`: `select app.push_branch_label(${row.account_id}::uuid, ${row.branch_id}::uuid, ${recipient.language})`;
  - `title = label === null ? copy.title : \`${label}: ${copy.title}\``;
  - body and `data` are unchanged.
- **Admission route:** once `admission` is set, run `select app.admit_staff_client_branches()` in a savepoint (`tx.transaction`). Its result is not returned, and the answer keeps its shape.

**Steps:**

- [ ] **RED.**
  - **`worker-push.test.ts`, existing helpers:** `device(accountId, o)` gains `sessionId?: string`, written to `session_id`. `twoBranchReceptionist` passes `rec.sessionId`, so the existing test at :688 keeps its meaning.
  - **`worker-push.test.ts`, new tests:**
    - `a token without a session is not pushed at a marked branch`: a marker, a fresh code on `rec`'s session, a device with no session → `planned: 0`.
    - `only the token whose own session is signed in gets the notice` (#186): two sessions and two tokens, a marker, a newer code on session 2 → `t.sent` holds only token 2.
    - `a notice no token may get does not take a plan slot`: `limit: 1`; an older notice whose only token is signed out and a newer eligible notice → `planned: 1`, sent to the newer notice's token.
    - `title prefix: one-branch staff unchanged; two-branch receptionist gets "{name}: " in the recipient's language; body and data unchanged`.
  - **`devices.test.ts`:**
    - `registration records the session`: the row's `session_id` is the minted session;
    - `re-registration from a new session moves session_id`;
    - `GET /me/devices has no session_id`.
  - **`admission.test.ts`:**
    - `a staff member's client card in another branch is bound at the check`: the build-branch answer is unchanged, and `/me` then lists the other branch as `admitted`;
    - `a member with no staff role: no other branch is bound`.
  - **`contract-responses.test.ts`:** `MeBranch parses with and without staff_phone_ok`.
  - **`me.test.ts`:** `a staff entry carries staff_phone_ok`.
- [ ] Run `npx vitest run --project api apps/api/test/worker-push.test.ts apps/api/test/devices.test.ts apps/api/test/admission.test.ts apps/api/test/contract-responses.test.ts apps/api/test/me.test.ts`. Expected: the new tests fail.
- [ ] **GREEN.**
  - Implement.
  - Run `npx -y pnpm@12.4.1 openapi:generate`, then `npx -y pnpm@12.4.1 openapi:kotlin`.
  - Run the same tests again. Expected: all pass.
  - Run `npx -y pnpm@12.4.1 typecheck` and `node scripts/openapi/check.mjs`. Expected: clean.
- [ ] Update the docs. API.md: `staff_phone_ok`; per-device push (Finding 7); the prefix rule; the lookup at the admission check.
- [ ] **Commit** these paths: the 5 source files, the 2 generated files, the 5 test files, the 2 docs and the manifest. Message: "S03 part 2: push per device session, branch name in titles, client branches of staff at the admission check".

---

### Task 3: Strings

**Files:**
- Modify `packages/strings/src/catalog.en.ts` (near :134 and :84; `staff.access.confirmBody` at :870).
- Modify `packages/strings/src/catalog.he.ts` (:1044).
- Modify `packages/strings/test/strings.test.ts`.
- Generate `apps/android/app/src/main/kotlin/dev/omni/pilot/strings/Generated.kt`.

**Interfaces (Produces):**
- `branch.choose.title`: en "Choose a branch", he "בחירת סניף".
- `settings.switchBranch`: en "Switch branch", he "החלפת סניף".
- `staff.access.confirmBody`: the user's answer 7, word for word.
- No `g()`: the two new keys are action-noun titles and the body is impersonal. Windows' `AccessOffDialog.tsx:48` shows the new body with no code change.

**Steps:**
- [ ] **RED.** Add the test `S03 part 2 texts`: `t()` of each key equals the approved text in he and en, and the masculine and feminine forms are equal. Run `npx vitest run --project domain packages/strings`. Expected: FAIL (a missing key or the old body).
- [ ] **GREEN.**
  - Make the edits with the Edit tool.
  - Run `npx -y pnpm@12.4.1 strings:kotlin`, then the same test again. Expected: all pass, including the he/en key parity check (:18).
  - Run `npx tsx packages/strings/scripts/generate-kotlin.ts --check`. Expected: clean.
- [ ] **Commit** these paths: the two catalogs, `strings.test.ts` and `Generated.kt`. Message: "S03 part 2: branch chooser and switch texts; access-off confirm names the branch".

---

### Task 4: `branchOptions` and its Kotlin mirror

**Files:**
- Modify `packages/client-core/src/roles.ts`.
- Create `packages/client-core/test/branch-option-vectors.json` and `packages/client-core/test/branchOptions.test.ts`.
- Create `apps/android/app/src/main/kotlin/dev/omni/pilot/gate/BranchOptions.kt` and `apps/android/app/src/test/kotlin/dev/omni/pilot/gate/BranchOptionsTest.kt`.

**Interfaces (Produces):**

```ts
export type BranchOptionState = 'usable' | 'signed_out' | 'access_off';
export interface BranchOption { branchId: string; nameHe: string | null; nameEn: string | null; roles: ActingRole[]; state: BranchOptionState }
export function branchOptions(me: Me, opts: { staffOnly: boolean }): BranchOption[];
```

```kotlin
enum class BranchOptionState { Usable, SignedOut, AccessOff }
data class BranchOption(val branchId: String, val nameHe: String?, val nameEn: String?, val roles: List<ActingRole>, val state: BranchOptionState)
fun branchOptions(me: Me, staffOnly: Boolean): List<BranchOption>
```

**Algorithm** (the signatures do not fix it):
- **Roles:** `roles = rolesAt(me, id)`, minus the staff roles when `staff_phone_ok === false`, minus `member` when `staffOnly` is true.
- **Roles left:** the row is `signed_out` when `signed_out === true`, else `usable`.
- **No roles left:** the row is `access_off` when `staff_access_off === true`, else not listed.
- **Order:** `usable`, then `signed_out`, then `access_off`; within each group, the order of `me.branches`.

**Steps:**
- [ ] **RED, vectors.** Write the vectors file as `[{name, staffOnly, me, expected: [{branchId, roles, state}]}]`. Each `me` must pass `Me.parse`. Cases:
  - `staff_phone_ok` absent (reads as ok);
  - `staff_phone_ok` false (staff roles dropped);
  - access off with an admitted member part (`usable` as member when `staffOnly` is false, `access_off` when it is true);
  - a pending-only entry (not listed);
  - a signed-out entry;
  - an inactive member (usable);
  - `staffOnly` dropping member-only rows;
  - the order of mixed states.
- [ ] **RED, TypeScript.** `branchOptions.test.ts` runs every vector; its header comment names the Kotlin reader, as `names.test.ts:6` does. Run `npx vitest run --project domain branchOptions`. Expected: FAIL (no export).
- [ ] **GREEN, TypeScript.** Implement in `roles.ts` and run the same test again. Expected: all pass.
- [ ] **RED, Kotlin.** `BranchOptionsTest.kt` finds the vectors file the same way `PersonNamesTest.kt:34-36` does, decodes `me` with the app's `Json`, and compares with `expected`. Run `bash scripts/android-gate.sh`. Expected: the test fails to compile (`branchOptions` is unresolved).
- [ ] **GREEN, Kotlin.** Implement `BranchOptions.kt`, using `rolesAt` and `STAFF_ORDER` from `Gate.kt`. Run `bash scripts/android-gate.sh`. Expected: the tests and lint pass, the APK builds, and the gate prints "android: drift ok", "android: kotlin models ok" and "android: strings ok".
- [ ] **Commit** these paths: `roles.ts`, the vectors file, `branchOptions.test.ts`, `BranchOptions.kt` and `BranchOptionsTest.kt`. Message: "S03 part 2: shared branchOptions helper (client-core and Android) pinned by shared vectors".

### Critical Files for Implementation
- C:\dev\omnichannel-platform\supabase\migrations\20261123000200_branch_sign_out.sql (latest `me_branches` and `account_has_other_branch`; template for the new migration)
- C:\dev\omnichannel-platform\apps\api\src\worker\push.ts
- C:\dev\omnichannel-platform\apps\api\src\routes\devices.ts
- C:\dev\omnichannel-platform\apps\api\src\routes\admission.ts
- C:\dev\omnichannel-platform\packages\client-core\src\roles.ts
