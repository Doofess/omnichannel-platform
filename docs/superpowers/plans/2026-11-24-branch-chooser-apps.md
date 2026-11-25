# Branch chooser in both apps (S03 part 2, PR 2) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans (or superpowers:subagent-driven-development). Steps use checkboxes. Paths are relative to `C:\dev\omnichannel-platform`.

**Goal:** Build the branch chooser in the phone app and the Windows app on top of PR 1's API:
- the chooser after sign-in, last-used branch remembered per device;
- a Switch branch row in Settings;
- a return to the chooser when one branch ends;
- per-branch acting role, plus Windows' per-branch "code required" mark;
- the phone switching branch on a push tap, and the phone re-registering its push token after each new code proof;
- a second branch in the local seed.

**Architecture:**
- **Shared rules (TypeScript and Kotlin):** `rolesAt` drops the staff roles of a wrong staff phone. A new pure `branchEntry` decides "enter this branch", "show the chooser" or "none". Both are pinned by shared JSON vectors.
- **Windows main process:** owns the session's chosen branch, the remembered `lastBranchId`, the poller's branch and a `branchEnded` event.
- **Windows renderer:** a `choose-branch` gate route and the chooser screen. A switch clears the query cache and remounts the sections.
- **Android:** the `GateViewModel` owns the chosen branch, a `Chooser` route, per-(account, branch) prefs and the push re-registration. The Tabs shell is remounted per branch.

**Tech Stack:** Electron + React + TanStack Query (Vitest), Kotlin + Compose (JUnit/Robolectric through `scripts/android-gate.sh`), TypeScript client-core, the local seed in `apps/api`.

**Spec:**
- `docs/research/SLICE_2_UX_RESEARCH.md` S03 (lines 83-141);
- D509 (the user's seven answers and the rulings);
- the coordinator's requirements 1-17 for PR 2.

## Coordinator rulings and corrections (binding; made by Claude on 2026-11-24; they win over any task text below)

1. `MEMBER_NOW_STAFF` on the phone when another usable branch exists: the app returns to the chooser without a banner, because the only existing text says "Sign in again" and no new text is approved. That branch's row shows in its new state. The missing text is put to the user later. Cost if wrong: a person returns to the chooser without being told why.
2. Windows needs no admission check after sign-in: it lists staff branches only. The existing call in `Pending.tsx` stays.
3. Windows shows the chooser after every PIN sign-in of a person with two or more usable branches, with the last-used branch preselected (the PC signs out on close, so there is no "open app" case).
4. The phone keeps the last-used branch in Prefs per account (not on the remembered card), so it survives sign-out. Windows keeps `lastBranchId` on the remembered entry and reads branch names from `/me`.
5. Gold's look applies when the person holds a role at any listed branch (the D452 and D459 wording), and on the chooser itself.
6. Correction, Task 7 (`read()` with no current branch): when no usable branch is left and a listed branch is signed out or has access off, end the session as today (`endForBranchSignedOut` / `endForAccessOff`), the same rule as Task 3. Add the `GateViewModelTest` case `single branch signed out at cold start ends as before`.
7. Correction, Task 6 (the old phone role key): read the old global `acting-role` key as a fallback for the build branch only, and delete it after the first per-branch write. Add the `PrefsTest` case `the old role key is read for the build branch only`. `clearActingRole` on sign-out is removed on purpose, so the card can show the role last used.
8. Correction, Task 3: if the error code `STAFF_GRANT_REQUIRED` does not exist, do not add one; return a failure with no code, which shows `auth.loadFailed`.
9. Correction, Task 2 (seed test): also run `app.admit_staff_client_branches()` as the seeded person who is staff in one branch and a client in the other, and assert that the second branch's card binds. One printed line for the second branch in the seed's sign-in list is developer output, not app text.
10. Correction, Task 8: also revise the D502 paragraph of `docs/API.md` (signing a person out of a branch) with the D502 sentence.
11. Commands not verified by the planner: the vitest project names are `domain` (client-core, strings) and `api`; both exist. For loading the shared vectors in Kotlin copy `apps/android/app/src/test/kotlin/dev/omni/pilot/gate/BranchOptionsTest.kt`.
12. Between Tasks 3 and 5 the Windows app shows no toasts; the tasks are not released separately.
13. Every task runs the checks it names; the coordinator commits. A worker never commits, never resets the database, never runs two Gradle runs at once, and never adds a user-facing text or an error code: if one seems needed it stops that part and reports.

## Global Constraints

- **Branch and scope:** branch `feat/branch-chooser-apps` from main `1830dc98`. No migration, no API or contract change, no new string key, no new error code.
  - Reused texts: `branch.choose.title`, `settings.switchBranch`, `branch.title`, `account.role.*`, `BRANCH_SIGNED_OUT`, `phone.send`, `auth.sessionEnded.accessOff`, `common.loading`, `auth.loadFailed`, `common.retry`, `common.continue`, `account.signOut`.
- **Pairing (D431):** both apps change in this PR. A Windows task and an Android task never edit the same file. Shared files (`packages/client-core/**` and the vectors) are edited only in Task 1.
- **Build branch:** it stays for reception sign-in (Android `DeskSignInModel`, Windows `auth.deskOpen`), the admission check (Android `AdmissionChecker`, Windows `Pending.tsx`), the Windows first preselection, and the Android details form (`DetailsFormModel`).
- **Styling:**
  - Every task that touches styling starts with "load the frontend-design skill".
  - Use theme tokens only: Windows `apps/desktop/src/renderer/ui/tokens.css.ts`, Android `LocalOmniColors`. No new colours.
  - Yellow is never text on white; dark mode is charcoal.
  - Reuse existing components (each task names them).
- **Generated files:** never hand-edit `api/model/**`, `strings/Generated.kt` or `openapi.json`.
- **Commands:**
  - pnpm is `npx -y pnpm@12.4.1`.
  - Desktop tests: `cd apps/desktop && npx vitest run <files>`, or `npx -y pnpm@12.4.1 test:desktop`.
  - Typecheck: `npx -y pnpm@12.4.1 typecheck`.
  - Android: only `bash scripts/android-gate.sh`, one Gradle run at a time.
  - Never `supabase db reset`.
- **Docs:** byte-exact line endings; `node scripts/update-manifest.mjs` after `git add`. DECISIONS, WORKLOG and STATUS are the coordinator's; never add the `SLICE_2` file.
- **Not paired, by design:**
  - push re-registration and the tap switch: Android only, because Windows has no push tokens and toasts only the chosen branch;
  - Back handling: Android only;
  - `MEMBER_NOW_STAFF`: Android only, because Windows has no member side;
  - the details step: before the chooser on Android, after it on Windows (see Findings).

## Review Focus

1. **A late answer about the branch just left.** A 403 or a `/me` read for the branch the person just left (a request in flight during a switch) must not bounce the new branch or end the session. Pinned by:
   - Task 3: `a late BRANCH_SIGNED_OUT about the branch left before keeps the chosen branch`;
   - Task 7: `a late BRANCH_SIGNED_OUT of the branch left before does not leave the current branch`.
2. **A new code proof inside a signed-in session.** This is the chooser's Send code: the auth status stays `Authenticated` for the same user, so nothing re-registers today. The token must be registered again under a new key. Pinned by Task 6: `a new session of the same account registers again under a new idempotency key`.
3. **A stored last-used branch that no longer works:** gone, signed out or greyed. Also a Windows preselection where neither the last-used nor the build branch is usable. Pinned by Task 1's vectors: `last branch not listed`, `last branch signed out`, `no last branch and build branch not usable: first usable preselected`.
4. **Branch A's state visible in branch B after a switch:** retained models, the Members cache, the query cache, the poller. Pinned by:
   - Task 3: `branchChosen restarts the poller from now`;
   - Task 5: `switching branch removes every query but me and remounts the sections`;
   - Task 7: `switching branch drops every Home model and the members cache`.
5. **A push tap for a branch this phone cannot use** (signed out, greyed, not listed): no switch loop, and the tap is used once. Pinned by Task 7: `a tap for a signed-out branch opens here and is consumed once`.

---

### Task 1: Shared rules (client-core and the Kotlin mirror)

**Files:**
- Modify `packages/client-core/src/roles.ts`: `rolesAt`, `branchOptions` (drop its now-duplicate phone filter), new `branchEntry` and `showsSwitchRow`.
- Modify `packages/client-core/src/staff.ts`: `holdsManagerFamily`.
- Create `packages/client-core/test/branch-entry-vectors.json`, `packages/client-core/test/branchEntry.test.ts`, `packages/client-core/test/roles.test.ts`.
- Modify `packages/client-core/test/staff.test.ts`.
- Modify `apps/android/app/src/main/kotlin/dev/omni/pilot/gate/Gate.kt` (`rolesAt`) and `apps/android/app/src/main/kotlin/dev/omni/pilot/gate/BranchOptions.kt`.
- Create `apps/android/app/src/test/kotlin/dev/omni/pilot/gate/BranchEntryTest.kt`.
- Modify `apps/android/app/src/test/kotlin/dev/omni/pilot/gate/GateTest.kt`.

**Interfaces (Produces):**

```ts
export type BranchEntry = { kind: 'enter'; branchId: string } | { kind: 'choose'; preselect: string | null } | { kind: 'none' };
export function branchEntry(options: readonly BranchOption[], s: { lastBranchId: string | null; fallbackBranchId: string; fresh: boolean }): BranchEntry;
export function showsSwitchRow(options: readonly BranchOption[]): boolean; // options.length >= 2
```

```kotlin
sealed interface BranchEntry { data class Enter(val branchId: String) : BranchEntry; data class Choose(val preselect: String?) : BranchEntry; data object None : BranchEntry }
fun branchEntry(options: List<BranchOption>, lastBranchId: String?, fallbackBranchId: String, fresh: Boolean): BranchEntry
fun showsSwitchRow(options: List<BranchOption>): Boolean
```

**The `branchEntry` rule.** Let U be the options whose state is `usable`.
- U is empty: `none`.
- U has one branch: `enter` it.
- U has two or more:
  - not `fresh`, and the last-used branch is in U: `enter` the last-used branch;
  - otherwise `choose`, with `preselect` being the last-used branch if it is in U, else `fallbackBranchId` if it is in U, else the first branch of U.

**`rolesAt` and `holdsManagerFamily`.** `rolesAt` keeps `member` but drops the staff roles of an entry whose `staff_phone_ok === false`; absent reads as ok. `holdsManagerFamily` skips such entries.

**Steps:**
- [ ] **RED, TypeScript.**
  - Write `branch-entry-vectors.json`, as `[{name, options:[{branchId, state}], lastBranchId, fallbackBranchId, fresh, expected}]`. Cases:
    - none usable;
    - one usable plus one signed out;
    - one usable plus one greyed;
    - two usable after a fresh sign-in;
    - two usable at a cold start with a usable last branch;
    - last branch not listed;
    - last branch signed out;
    - no last branch, build branch usable;
    - no last branch and build branch not usable: first usable preselected.
  - `branchEntry.test.ts`: runs every vector. `showsSwitchRow is true for 2 listed rows of any state and false for 1`.
  - `roles.test.ts`:
    - `rolesAt drops staff roles where staff_phone_ok is false and keeps member`;
    - `absent staff_phone_ok keeps them`.
  - `staff.test.ts`: `holdsManagerFamily ignores a branch whose staff phone does not match`.
- [ ] Run `npx vitest run --project domain packages/client-core`. Expected: FAIL (`branchEntry` not exported; the `rolesAt` case).
- [ ] **GREEN, TypeScript.** Implement. Run the same command, expecting all pass, including the unchanged `branchOptions.test.ts` vectors.
- [ ] **Check every caller of the phone rule.**
  - `grep -rn "staff_roles" apps/desktop/src packages/client-core/src apps/android/app/src/main --include=*.ts --include=*.tsx --include=*.kt` must show only `rolesAt` (both languages) and `holdsManagerFamily`.
  - Every other caller goes through `rolesAt`. TypeScript: `apps/desktop/src/main/auth.ts` (`profileOf`), `apps/desktop/src/main/notify.ts` (`context`), `renderer/app/App.tsx`, `renderer/app/brand.ts`, `renderer/auth/DetailsForm.tsx`, `renderer/auth/gate.ts`. Kotlin: `Gate.kt` `nextRoute`, `DetailsFormModel` (two), `RememberedAccountKeeper` (two), `AppRoot` (Tabs roles), `ui/theme/Brand.kt`.
- [ ] **RED, Kotlin.**
  - `BranchEntryTest.kt` finds the vectors the way `PersonNamesTest.kt` does (walking up to `packages/client-core/test/`).
  - `GateTest`: `rolesAt drops staff roles where staff_phone_ok is false`.
  - Run `bash scripts/android-gate.sh`. Expected: compile failure, `branchEntry` unresolved.
- [ ] **GREEN, Kotlin.** Implement in `BranchOptions.kt` and `Gate.kt`. Run `bash scripts/android-gate.sh`. Expected: tests and lint pass, the APK builds, and the gate prints "android: drift ok", "android: kotlin models ok" and "android: strings ok".
- [ ] **Commit.** Paths: the files above. Message: "S03 part 2: rolesAt honours the staff phone; shared branchEntry rule with vectors".

---

### Task 2: Local seed, second branch

**Files:**
- Create `apps/api/src/local-seed/second-branch.ts`.
- Modify `apps/api/src/local-seed/cli.ts` (`localSeedMain`, after `seedPeopleAndAvailability`).
- Create `apps/api/test/local-seed/second-branch.test.ts`.

**Interfaces (Produces):**
`export async function seedSecondBranch(owner: postgres.Sql, target: SeedTarget, phones: RosterPhones): Promise<{ branchId: string }>`. Idempotent; synthetic data only. It writes:
- An `app.branches` row, `id = scopedId(target, 'second-branch')`, in `target.orgId`, with `name_en 'Landmark North'`, `name_he 'לנדמרק צפון'` (written with the Edit tool), `timezone 'Asia/Jerusalem'` and a synthetic `whatsapp_phone_e164`. Plus its `app.branch_pilot_settings` row, as `seedBranchIn` (`tests/integration/db/support/fixtures.ts`) writes them.
- The manager (`phones.manager`, 050-970-0001): a live `manager` grant (`can_read`, `can_write`) at the second branch on the same `staff_members` row. They are now staff in both branches.
- The receptionist (`phones.receptionist`, 050-970-0004): a customer, a `member_records` row with `admission_state 'registered'`, and an `app.phone_registry` row for the number at the second branch only, written the way `seedPeopleAndAvailability`'s member part writes them (`write.ts`). No staff grant there. Their next sign-in finds it through `app.admit_staff_client_branches()`.

**Steps:**
- [ ] **RED.** `second-branch.test.ts`, `seeds a second branch where the manager is staff and the receptionist is a client`:
  - the branch is in the same organization;
  - the manager has live grants in both branches;
  - the receptionist has a registered card and a registry row at branch 2 and no grant there;
  - a second run leaves every count unchanged.

  Run `npx vitest run --project api apps/api/test/local-seed`. Expected: FAIL (module missing).
- [ ] **GREEN.** Implement and call it from `localSeedMain` with the same `target` and `phones`. Run the same command. Expected: all `local-seed` tests pass.
- [ ] **Commit.** Paths: the three files. Message: "local seed: a second branch (manager staff in both, receptionist a client there)". The coordinator reseeds the local database the usual way, never by a reset.

---

### Task 3: Windows main process: the chosen branch

**Files:**
- Modify `apps/desktop/src/shared/bridge.ts`: `RememberedUser`, the `branch` API, `CHANNELS`.
- Modify `apps/desktop/src/preload/index.ts`.
- Modify `apps/desktop/src/main/ipc.ts`, `remembered.ts`, `auth.ts`, `notify.ts`, `media-upload.ts` and `index.ts` (wiring at `createInboxService` and `createMediaUpload`).
- Tests: `apps/desktop/test/main/{remembered,auth,notify,ipc,media-upload}.test.ts`.

**Interfaces (Produces):**
- **Bridge types:**
  - `RememberedUser.lastBranchId: string | null`. Old records and non-strings read as null.
  - `export type BranchEndReason = 'access_off' | 'branch_signed_out'`.
  - `bridge.branch: { pilotBranchId: string; choose(branchId: string): Promise<BridgeResult<null>>; onEnded(cb: (reason: BranchEndReason) => void): () => void }`, on the channels `branchChoose` and `branchEnded`.
- **Remembered store:**
  - `RememberedStore.setBranch(accountId: string, b: { lastBranchId: string; branchNameHe?: string | null; branchNameEn?: string | null; staffRoles?: string[] }): Promise<void>`. It keeps the token, the expiry and the list order.
  - `RememberedProfile.lastBranchId?: string | null | undefined`, where `undefined` keeps the stored value.
- **`AuthService` additions:**
  - `chooseBranch(branchId: string): Promise<BridgeResult<null>>`. It reads `/me`. It refuses a branch that is not usable in `branchOptions(me, { staffOnly: true })`, with the existing code for that branch's state: `signed_out` gives 403 `BRANCH_SIGNED_OUT`, `access_off` gives 403 `STAFF_ACCESS_OFF`, a branch that is not listed gives 403 `STAFF_GRANT_REQUIRED`. On success it sets the session's branch, calls `remembered.setBranch` from the profile at that branch, then `deps.onBranchChosen?.(branchId)`.
  - `branch(): string | null`.
- **`AuthDeps` additions:** `emitBranchEnded(reason: BranchEndReason): void`, `onBranchChosen?(branchId: string): void`, `onBranchLeft?(): void`.
- **`Session.branchId: string | null`:** null after every sign-in until chosen.
- **`branchGone(s, reason)`**, run on `STAFF_ACCESS_OFF` or `BRANCH_SIGNED_OUT` answers (`onProblem`) and on the `me` wrapper's flags.
  - It first re-reads `/me`. When the session's branch is usable in it, it does nothing (Review Focus 1).
  - When another usable staff branch exists: `s.branchId = null`, `onBranchLeft()`, `emitBranchEnded(reason)`, and the session is kept.
  - Otherwise, or if the read fails, it ends the session as today.
  - With `s.branchId === null`, the `me` wrapper ends the session only when no usable staff branch is left and a listed branch is off or signed out. A one-branch person keeps today's outcome.
- **The "code required" mark** becomes a `Set` of `` `${accountId}|${branchId}` `` entries.
  - `endSession(…, 'branch_signed_out')` marks `(account, s.branchId ?? lastBranchId ?? pilotBranchId)`.
  - `pinSignIn` refuses only when the tile's `lastBranchId ?? pilotBranchId` is marked.
  - Marks are cleared only by a code, reception or quick-code proof (`finishSignIn`, `quickVerify`), no longer by a PIN `establish`. `establish` gains an `opts: { proved: boolean }` parameter.
- **`profileOf(s, branchId)` and `branchNamesOf(s, branchId)`:** the tile's names and roles at `branchId`. `renameTile` passes `s.branchId ?? stored lastBranchId ?? config.pilotBranchId`.
- **Inbox service:** `InboxServiceDeps.branchId: () => string | null`. `InboxService.branchChosen(): void` restarts the poller from now. With no branch chosen, nothing is polled and the unread count is 0. `index.ts` wires `branchId: () => service.branch()`, `onBranchChosen: () => inbox.branchChosen()` and `onBranchLeft: () => inbox.signedOut()`.
- **Media upload:** `createMediaUpload({ branchId: () => service.branch() ?? config.pilotBranchId })`.
- Between this task and Task 5 the Windows app shows no toasts. The PR is merged whole.

**Steps:**
- [ ] **RED.**
  - `remembered.test.ts`:
    - `an entry without lastBranchId loads with null`;
    - `setBranch writes the branch, names and roles and keeps token, expiry and order`;
    - `upsert keeps lastBranchId when undefined`.
  - `auth.test.ts`:
    - `chooseBranch sets the session branch and writes lastBranchId and that branch's names and roles to the tile`;
    - `chooseBranch refuses a signed-out branch with BRANCH_SIGNED_OUT and keeps the session`;
    - `STAFF_ACCESS_OFF with another usable staff branch emits branchEnded and keeps the session`: `emitSessionEnded` is not called, `client()` is non-null, `branch()` is null;
    - `BRANCH_SIGNED_OUT at the last usable branch ends the session and marks that branch only`;
    - `a late BRANCH_SIGNED_OUT about the branch left before keeps the chosen branch`;
    - `a mark for branch A does not stop the PIN when the tile's last branch is B`;
    - `a mark for the tile's last branch stops the PIN with BRANCH_SIGNED_OUT`;
    - `a PIN sign-in keeps the marks; a code or quick-code sign-in clears the account's marks`;
    - `the tile after a PIN sign-in names the last-used branch`.
  - `notify.test.ts`:
    - `nothing is polled before a branch is chosen`;
    - `polls only the chosen branch`;
    - `branchChosen restarts the poller from now: earlier items of the new branch are not toasted`.
  - `ipc.test.ts`: `branch.choose reaches auth.chooseBranch`; `branchEnded is forwarded to the window`.
  - `media-upload.test.ts`: `reserves at the chosen branch`.

  Run `cd apps/desktop && npx vitest run test/main`. Expected: the new cases fail.
- [ ] **GREEN.** Implement. Run the same command, then `npx -y pnpm@12.4.1 typecheck`. Expected: all pass. The renderer still compiles, since the bridge additions are additive.
- [ ] **Commit.** Paths: the files above. Message: "desktop main: the session's chosen branch, lastBranchId, per-branch code mark, branch-ended event".

---

### Task 4: Windows renderer: per-branch role, tiles, Settings row, look

Load the frontend-design skill first. Reuse:
- the Account page's `account-group`, `account-label` and `account-name` classes (`renderer/account/AccountPage.tsx`, `account.css`);
- `Button` (`renderer/ui/Button.tsx`);
- the remembered tiles (`renderer/auth/Remembered.tsx`).

No new colours.

**Files:**
- Modify `apps/desktop/src/renderer/app/actingRole.ts`, `apps/desktop/src/renderer/auth/Remembered.tsx`, `apps/desktop/src/renderer/account/AccountPage.tsx` and `apps/desktop/src/renderer/app/brand.ts`.
- Modify `apps/desktop/src/renderer/app/App.tsx`: only the `useActingRole` and `brandOf` call sites.
- Tests:
  - create `apps/desktop/test/renderer/actingRole.test.ts`;
  - modify `apps/desktop/test/renderer/account.test.tsx`, `apps/desktop/test/renderer/auth/signin.test.tsx` and `apps/desktop/test/renderer/brand.test.ts`.

**Interfaces (Produces):**
- `storedActingRole(accountId: string, branchId: string, staffRoles: readonly string[], pilotBranchId: string): StaffRole | null`.
- `useActingRole(roles: readonly ActingRole[], accountId: string, branchId: string, pilotBranchId: string)`, with the same return shape as today.
  - Storage key `omni.actingRole.<account>.<branch>`.
  - The old key `omni.actingRole.<account>` is read as the fallback only when `branchId === pilotBranchId`.
- **Tiles:** `Remembered.tsx` shows the branch names already stored (now of the last-used branch), and the role from `storedActingRole(u.accountId, u.lastBranchId ?? pilot, u.staffRoles, pilot)`.
- **Settings row:** `AccountPage` gains the prop `branch?: { name: string | null; onSwitch: () => void }`. It renders an `account-group` with the `account-label` `t('branch.title')`, the name, and `<Button>` `t('settings.switchBranch')` (`data-testid="switch-branch"`). With the prop absent there is no row.
- **Look:** `brandOf({ me, pilotBranchId })` returns Gold's when `branchOptions(me, { staffOnly: false }).length > 0`, so a role at any listed branch counts (D452/D459 revision).

**Steps:**
- [ ] **RED.**
  - `actingRole.test.ts`:
    - `the role is stored per account and branch`;
    - `the old per-account key is read for the build branch only`.
  - `account.test.tsx`: `the Branch row shows the current branch and Switch branch when given`; `no row without it`.
  - `signin.test.tsx`: `a tile shows the role last used at its last-used branch`.
  - `brand.test.ts`: `staff of a non-build branch only gets Gold's`.

  Run `cd apps/desktop && npx vitest run test/renderer/actingRole.test.ts test/renderer/account.test.tsx test/renderer/auth/signin.test.tsx test/renderer/brand.test.ts`. Expected: FAIL.
- [ ] **GREEN.** Implement. Run the same command, then `npx -y pnpm@12.4.1 test:desktop` and `npx -y pnpm@12.4.1 typecheck`. Expected: all pass.
- [ ] **Commit.** Paths: the files above. Message: "desktop: acting role per branch, tiles show the last-used branch, Settings branch row".

---

### Task 5: Windows renderer: the chooser, the gate and switching

Load the frontend-design skill first. Reuse:
- `AuthCard` (`renderer/auth/AuthCard.tsx`);
- `Button`, with `aria-pressed` for the preselected row, as the Account page's role chips do;
- `Banner`, `Spinner`, `CodeEntry` (`renderer/auth/CodeEntry.tsx`, as `SignIn.tsx` uses it for the quick code);
- the `auth-text` and `auth-actions` classes (`auth.css`).

A new class goes in `auth.css` only if needed, using only `tokens.css.ts` values.

**Files:**
- Modify `apps/desktop/src/renderer/auth/gate.ts`.
- Create `apps/desktop/src/renderer/auth/BranchChooser.tsx`.
- Modify `apps/desktop/src/renderer/auth/auth.css` (only if needed), `apps/desktop/src/renderer/app/App.tsx`, `apps/desktop/src/renderer/app/sessionEnd.ts` and `apps/desktop/src/renderer/auth/DetailsForm.tsx`.
- Tests:
  - modify `apps/desktop/test/renderer/gate.test.ts`, `apps/desktop/test/renderer/app.test.tsx` and `apps/desktop/test/renderer/auth/DetailsForm.test.tsx`;
  - create `apps/desktop/test/renderer/auth/branchChooser.test.tsx`.

**Interfaces (Produces):**
- `DesktopRoute` gains `'choose-branch'`.
- `desktopRoute(s: { session: boolean; me: Me | undefined; pinReset: boolean; pilotBranchId: string; branchId: string | null; lastBranchId: string | null; asked: boolean })`. Order:
  1. sign-in, then loading;
  2. no usable staff branch: `staff-only` when `rolesAt(me, pilot)` is not empty, else `pending`;
  3. set-pin;
  4. no usable chosen branch: `choose-branch` when `asked`, or when `branchEntry(options, { lastBranchId, fallbackBranchId: pilot, fresh: true })` is `choose`; otherwise `loading` while the automatic choice runs;
  5. details;
  6. app.
- `BranchChooser` props: `{ options: BranchOption[]; preselect: string | null; accountId: string; onChosen: (branchId: string) => void; onSignOut: () => void }`. Rows:
  - **Usable:** selectable, with the name in the screen language (falling back to the other language) and the roles via `tAbout(form, 'account.role.<r>')` joined with `' • '`.
  - **Signed out:** `errorMessage('BRANCH_SIGNED_OUT')`, plus a `Button` `phone.send` that opens `CodeEntry` with `start = bridge.auth.quickStart(accountId, lang)` and `verify = bridge.auth.quickVerify(...)`, without the reception path. On success it calls `bridge.branch.choose(id)` and then `onChosen`. `onUnknownDevice` signs out.
  - **Access off:** disabled, with `auth.sessionEnded.accessOff`.
  - **Footer:** primary `common.continue` chooses the selected row; quiet `account.signOut`.
  - **While choosing:** a `Spinner`.
  - **A refused choice:** a `Banner` with `errorMessage(code)`, or `auth.loadFailed` with no code, and `common.retry`.
- **Root state** (`App.tsx`): `branchId: string | null`, `lastBranchId` (read from `bridge.auth.remembered()` at sign-in) and `asked: boolean`.
  - An effect calls `bridge.branch.choose` when `branchEntry` is `enter`.
  - `bridge.branch.onEnded` sets `branchId` to null and clears the branch queries.
  - A session end resets all three.
  - `<AppSections key={branchId} branchId={branchId} …/>`.
  - The Settings row is passed when `showsSwitchRow(branchOptions(me, { staffOnly: true }))`. `onSwitch` sets `asked = true` with the current branch preselected; Continue on the same branch keeps it.
- `export function clearBranchQueries(queryClient: QueryClient): void` in `sessionEnd.ts` removes every query whose `queryKey[0] !== 'me'`.
- `DetailsForm` gets a `branchId` prop, replacing `bridge.branch.pilotBranchId`. `Pending.tsx` keeps the build branch.

**Steps:**
- [ ] **RED.**
  - `gate.test.ts`:
    - `two usable staff branches and none chosen: choose-branch`;
    - `one usable and one greyed: loading until the automatic choice`;
    - `asked from Settings with one usable and one greyed: choose-branch`;
    - `a chosen branch that is no longer usable routes as none chosen`;
    - `no usable staff branch: staff-only with a role at the build branch, else pending`;
    - `set-pin comes before choose-branch and details after it`.
  - `branchChooser.test.tsx`:
    - `usable rows show name and roles joined; signed-out rows the BRANCH_SIGNED_OUT text and Send code; access-off rows disabled with the access-off text`;
    - `the last-used branch is preselected, else the build branch, else the first usable; Continue chooses it`;
    - `Send code runs the quick code and then enters that branch`;
    - `a refused choice shows its error and Try again`;
    - `Sign out signs out`.
  - `app.test.tsx`:
    - `switching branch removes every query but me and remounts the sections`;
    - `branchEnded returns to the chooser and keeps the session`;
    - `Switch branch opens the chooser with the current branch preselected; Continue keeps it`.
  - `DetailsForm.test.tsx`: `uploads at the chosen branch`.

  Run `cd apps/desktop && npx vitest run test/renderer/gate.test.ts test/renderer/auth/branchChooser.test.tsx test/renderer/app.test.tsx test/renderer/auth/DetailsForm.test.tsx`. Expected: FAIL.
- [ ] **GREEN.** Implement. Run the same command, then `npx -y pnpm@12.4.1 test:desktop` and `npx -y pnpm@12.4.1 typecheck`. Expected: all pass.
- [ ] **Commit.** Paths: the files above. Message: "desktop: branch chooser after sign-in, Switch branch, return to the chooser when a branch ends".

---

### Task 6: Android data layer: prefs, push, session hooks, card

**Files:**
- Modify `apps/android/app/src/main/kotlin/dev/omni/pilot/shell/Prefs.kt`, `account/AccountViewModel.kt`, `push/PushRegistrar.kt` and `auth/AuthRepository.kt`.
- Modify `gate/GateViewModel.kt` (only `GateState.branchId` and `BranchMemory`), `onboarding/RememberedAccountKeeper.kt` and `AppGraph.kt`.
- Tests: `shell/PrefsTest.kt`, `push/PushRegistrarTest.kt`, `auth/AuthRepositoryTest.kt`, `onboarding/RememberedAccountKeeperTest.kt`, and `account/AccountViewModelTest.kt` (create it if absent).

**Interfaces (Produces):**
- **Prefs:**
  - `fun actingRole(accountId: String, branchId: String): Flow<ActingRole?>`;
  - `suspend fun setActingRole(accountId: String, branchId: String, role: ActingRole)`;
  - `fun lastBranch(accountId: String): Flow<String?>`;
  - `suspend fun setLastBranch(accountId: String, branchId: String)`.
  - Keys: `acting-role-<account>-<branch>` and `last-branch-<account>`.
  - `clearActingRole()` and its `AppGraph` sign-out hook go: per-account keys need no clearing. The old global `acting-role` key is removed on the first write.
- `interface BranchMemory { suspend fun lastBranch(accountId: String): String?; suspend fun setLastBranch(accountId: String, branchId: String) }`, implemented by `Prefs`.
- `GateState(route, me, loading, branchId: String? = null)`. In this task Home sets `branchId = pilotBranchId`, so nothing changes yet.
- `AccountViewModel.role: Flow<ActingRole?>` becomes the flow for the gate's current account and `branchId ?: pilotBranchId`. `setRole(role)` writes for that pair. Its callers (`Tabs`, `SettingsScreen`) are unchanged.
- **AuthRepository:**
  - `fun setBranchEnded(handler: suspend (code: String, stamp: Long) -> Boolean)`. `onProblem` gives `STAFF_ACCESS_OFF`, `MEMBER_NOW_STAFF` and `BRANCH_SIGNED_OUT` to the handler first. `true` means the session is kept and nothing else runs; `false` or no handler means today's path.
  - `fun addOnSessionAdopted(callback: suspend () -> Unit)`, run at the end of `adoptVerified`.
- **PushRegistrar:**
  - `fun newSession()`: `forget()`, a new `IdempotentCall`, then `recheck++`.
  - `onSignedOut()` also replaces the call.
  - The constructor gains `newCall: () -> IdempotentCall = ::IdempotentCall`, and `calls` becomes a `var` under `lock`.
  - `AppGraph` wires `repo.addOnSessionAdopted { push.newSession() }`.
- **RememberedAccountKeeper:**
  - `pilotBranchId` is replaced by `branchOf: (GateState) -> String` (`{ it.branchId ?: pilotBranchId }`).
  - `storedRole: suspend (accountId: String, branchId: String) -> ActingRole?`.
  - The branch-name and photo marks are keyed `"$accountId|$branchId"`, so a switch reads the new branch's name and photo.

**Steps:**
- [ ] **RED.**
  - `PrefsTest`:
    - `the acting role is kept per account and branch`;
    - `the last branch is kept per account`;
    - `another account does not inherit a role`.
  - `PushRegistrarTest`:
    - `a new session of the same account registers again under a new idempotency key`: two PUTs, the keys differ, `session` stays `Authenticated` for the same user;
    - `a sign-out resets the idempotent call: a key whose answer was lost is not reused after it`.
  - `AuthRepositoryTest`:
    - `a branch-ended handler returning true keeps the session for STAFF_ACCESS_OFF, MEMBER_NOW_STAFF and BRANCH_SIGNED_OUT`;
    - `false ends it as before`;
    - `adoptVerified runs the session-adopted callbacks`.
  - `RememberedAccountKeeperTest`:
    - `the card shows the gate's branch name, photo and the role last used there`;
    - `a switch reads the new branch's name`.
  - `AccountViewModelTest`: `role and setRole follow the current account and branch`.

  Run `bash scripts/android-gate.sh`. Expected: the new tests fail.
- [ ] **GREEN.** Implement. Run `bash scripts/android-gate.sh`. Expected: all pass, drift and lint clean.
- [ ] **Commit.** Paths: the files above. Message: "android: per-branch role and last branch, push re-registers after each new session, branch-ended hook".

---

### Task 7: Android gate, chooser, Settings row, tap switch

Load the frontend-design skill first. Reuse `Screen`, `OmniCard` (with `onClick = null` for greyed rows), `MutedText`, `Banner`, `OmniButton` (`ButtonVariant.Secondary` and `ButtonVariant.Quiet`) and `roleKey` (from `account/SettingsScreen.kt`). Colours only from `LocalOmniColors` (`text`, `muted`). The signed-out row's code step reuses `PhoneScreen` and `PhoneViewModel`.

**Files:**
- Modify `apps/android/app/src/main/kotlin/dev/omni/pilot/gate/Gate.kt` and `gate/GateViewModel.kt`.
- Modify `onboarding/SignInFinisher.kt` and `onboarding/PhoneViewModel.kt`.
- Create `onboarding/BranchChooserScreen.kt`.
- Modify `shell/AppRoot.kt`, `shell/Tabs.kt`, `account/SettingsScreen.kt`, `inbox/NotificationTap.kt`, `ui/theme/Brand.kt` and `AppGraph.kt`.
- Tests:
  - modify `gate/GateTest.kt`, `gate/GateViewModelTest.kt`, `onboarding/SignInFinisherTest.kt`, `shell/AppRootTest.kt`, `account/SettingsScreenTest.kt` and `inbox/NotificationTapTest.kt`;
  - create `onboarding/BranchChooserScreenTest.kt`.

**Interfaces (Produces):**
- **Gate model:**
  - `enum class GateRoute { PhoneSignIn, Details, Pending, Chooser, Home, Retry }`.
  - `GateInput.Loaded(me, pilotBranchId, current: String? = null, lastBranchId: String? = null, fresh: Boolean = false, target: String? = null)`.
  - `data class GateDecision(val route: GateRoute, val branchId: String?)`.
  - `fun nextGate(input: GateInput): GateDecision`. `nextRoute(input)` stays as `nextGate(input).route`.
- **`nextGate` rules:**
  1. Details first.
  2. `target` usable: Home there.
  3. `current` usable and not `fresh`: Home there.
  4. Otherwise `branchEntry(branchOptions(me, false), lastBranchId, pilotBranchId, fresh)`: `Enter` gives Home there, `Choose` gives Chooser, `None` gives Pending (branch = pilot).
- **GateViewModel** (constructor gains `memory: BranchMemory`):
  - `fun freshSignIn(target: String? = null)`: set inside `holdRouting`.
  - `suspend fun choose(branchId: String)`: writes `memory.setLastBranch`, then Home there, or a re-read when that branch is not usable in the last `/me`.
  - `suspend fun branchEnded(code: String, stamp: Long): Boolean`, installed with `auth.setBranchEnded`. It re-reads `/me`:
    - the current branch is usable: `true`, nothing changes (Review Focus 1);
    - another usable branch exists: Chooser with `branchId = null`, `true`;
    - otherwise `false`.
  - In `read()`, the current branch's checks replace today's pilot-branch checks (access off with no member part; `signed_out`). They go to the Chooser when another usable branch exists, otherwise they call `endForAccessOff` or `endForBranchSignedOut` as today.
  - Home writes the last branch when it differs from the stored one.
- `SignInFinisher.finish(session: SessionTokens, target: String? = null)`: `adoptVerified`, `gate.freshSignIn(target)`, `checkQuietly()`, all inside `holdRouting`.
- `PhoneViewModel` gains `target: String? = null` and passes it to `finish`. `AppServices.phone(desk, target)`.
- **The chooser screen:** `@Composable fun BranchChooserScreen(options: List<BranchOption>, loading: Boolean, failed: Boolean, onChoose: (String) -> Unit, onSendCode: (String) -> Unit, onRetry: () -> Unit, onSignOut: (() -> Unit)?)`.
  - Title `K.BRANCH_CHOOSE_TITLE`.
  - **Usable row:** an `OmniCard` with the name and `MutedText` of the roles via `str(roleKey(r))`, joined `" • "`.
  - **Signed-out row:** the `BRANCH_SIGNED_OUT` text plus `OmniButton(K.PHONE_SEND)`.
  - **Access-off row:** `onClick = null`, with `K.AUTH_SESSION_ENDED_ACCESS_OFF`.
  - **Loading and failure:** `K.COMMON_LOADING`; on failure `Banner(K.AUTH_LOAD_FAILED)` and `OmniButton(K.COMMON_RETRY)`.
  - **Sign out:** `OmniButton(K.ACCOUNT_SIGN_OUT, Quiet)` only when `onSignOut` is given.
  - Tags: `chooser-row-<id>`, `chooser-send-<id>`, `chooser-sign-out`.
- **AppRoot:**
  - **AppServices:** `val branchId: String get() = gate.state.value.branchId ?: pilotBranchId`.
    - `acting`, `myPhoto`, `branch`, `inbox`, `inboxDetail`, `cardEdit`, `branchEdit` and `galleryEdit` use `branchId`.
    - `desk`, `checker` and `details` keep `pilotBranchId`.
    - `fun clearBranchState()` drops the `"Home"` and `"Home:*"` retained models and calls `memberLists.clear()`. `Routed` calls it when `gate.branchId` changes.
  - **The Chooser route** (`GateRoute.Chooser`): no BackHandler, so the system Back leaves the app.
    - Send code retains `"Chooser:phone"` as `services.phone(target = id)`, calls `send(me.verified_phone_e164, locale)`, and shows `PhoneScreen` while its step is `Code`.
  - Home renders `key(gate.branchId) { Tabs(me, branchId, rolesAt(me, branchId), account, services) }`.
- **Tabs:**
  - `services.pilotBranchId` becomes `branchId` (Settings `memberId`, `markRead`, `displayNameFor`).
  - **The `settings/branches` nav route:** the chooser over `branchOptions(me, false)`. On open it runs `gate.refreshMe()`, whose state drives loading or failure. Back pops it and keeps the branch. Choosing the current branch pops it; choosing another calls `gate.choose(id)`.
  - **The tap:** `tapBranchAction` returns `SwitchTo(id)`, which calls `gate.choose(id)` without taking the tap, so the remounted Tabs opens it; `Here` keeps today's routing.
- `SettingsScreen` gains `branch: SettingsBranch? = null`, with `data class SettingsBranch(val name: String?, val onSwitch: () -> Unit)`. It renders an `OmniCard` with `MutedText(K.BRANCH_TITLE)`, the name and `OmniButton(K.SETTINGS_SWITCH_BRANCH, Secondary)` (tag `settings-switch-branch`). Tabs passes it when `showsSwitchRow(branchOptions(me, false))`.
- `NotificationTap.kt` gains `sealed interface TapBranch { data object Here : TapBranch; data class SwitchTo(val branchId: String) : TapBranch }` and `fun tapBranchAction(tap: NotificationTap, currentBranchId: String, options: List<BranchOption>): TapBranch`. The result is `SwitchTo` only when the tap names another branch that is `Usable`.
- `brandFor(me, pilotBranchId)` returns Gold's when `branchOptions(me, false).isNotEmpty()`.

**Steps:**
- [ ] **RED.**
  - `GateTest`:
    - `fresh sign-in with two usable branches: Chooser`;
    - `cold start with a usable last branch: Home there`;
    - `last branch signed out, two usable: Chooser`;
    - `one usable plus one signed out: Home there`;
    - `a target after a reopen code: Home there`;
    - `a refresh keeps the current branch`;
    - `no usable branch: Pending`.
  - `GateViewModelTest`:
    - `choose writes the last branch and routes Home there`;
    - `a late BRANCH_SIGNED_OUT of the branch left before does not leave the current branch`;
    - `current branch signed out with another usable: Chooser, session kept`;
    - `current branch signed out with nothing else: endForBranchSignedOut as before`;
    - `access off with another usable: Chooser`.
  - `SignInFinisherTest`: `finish marks a fresh sign-in with its target before routing`.
  - `BranchChooserScreenTest`:
    - `rows show their texts; access-off rows do not click`;
    - `Send code calls back with the branch`;
    - `loading, failure and Try again`;
    - `Sign out only when offered`.
  - `AppRootTest`:
    - `switching branch drops every Home model and the members cache`;
    - `a code sign-in with two usable branches shows the chooser`;
    - `a tap for another usable branch switches and opens once`.
  - `SettingsScreenTest`: `the Branch row shows with two listed branches and opens the chooser`; `no row with one`.
  - `NotificationTapTest`:
    - `a tap for another usable branch switches first`;
    - `a tap for a signed-out branch opens here and is consumed once`;
    - `a tap without a branch opens here`.

  Run `bash scripts/android-gate.sh`. Expected: FAIL.
- [ ] **GREEN.** Implement. Run `bash scripts/android-gate.sh`. Expected: tests and lint pass, the APK builds, drift is clean.
- [ ] **Commit.** Paths: the files above. Message: "android: branch chooser after sign-in, Switch branch, tap switches branch, return to the chooser when a branch ends".

---

### Task 8: Docs

**Files:**
- `docs/FRONTEND_PLAN.md`: a new section "Branch chooser (S03 part 2) — D509", placed before "Review outcome and readiness". It covers both apps' gate order, the rows and texts, the Settings row, last-used storage, the per-branch role and "code required" mark, the return to the chooser, the tap switch, push re-registration, Back, and the build branch's remaining uses.
- `docs/pilot/AUTHENTICATION.md`: the section "Android/iOS and staff Windows Electron flow".
- `docs/pilot/SCREEN_JOURNEYS.md`: section 5, Shared (the chooser and the Settings row).
- `docs/API.md`, the D499 paragraph (around :202): "so the apps end the session at the next request" becomes "so at the next request the apps return to the branch chooser when the person has another usable branch, and otherwise end the session".

**The revision sentences, appended by the coordinator:**
- **D408:** "Revision 2026-11-24 (D509, S03 part 2): the branch is chosen in the apps. On the phone, a person with two or more usable branches picks one after each WhatsApp code or reception sign-in and when the last-used branch stops being usable. On Windows the person picks after every PIN or code sign-in, from staff branches only, with the last-used branch preselected. Settings offers Switch branch whenever two or more branches are listed."
- **D499:** "Revision 2026-11-24 (D509): when access to the branch in use is turned off and the person has another usable branch, the apps return to the branch chooser instead of ending the session; the branch shows greyed with the access-off line, and the session ends as before only when no usable branch is left."
- **D500:** "Revision 2026-11-24 (D509): when a member request is refused because the number moved to the staff pool and the person has another usable branch, the phone app returns to the branch chooser instead of ending the session; the session ends with the now-staff line only when no usable branch is left."
- **D502:** "Revision 2026-11-24 (D509): when a manager signs a person out of the branch in use and another usable branch is left, the apps return to the branch chooser. The signed-out branch shows the BRANCH_SIGNED_OUT line and Send code by WhatsApp, which proves a new code and enters it (on Windows, the PC's quick code). Windows' code-required mark is per person and branch."
- **D452:** "Revision 2026-11-24 (D509): a role at the branch now means a role at any branch the account lists in the chooser, so the chooser and every listed branch use Gold's theme."
- **D456:** "Revision 2026-11-24 (D509): the remembered card and tile show the branch the person last used on that device (the build branch until one is chosen)."
- **D457:** "Revision 2026-11-24 (D509): the role shown is the one last used at that last-used branch; each device stores the acting role per person and branch."
- **D459:** "Revision 2026-11-24 (D509): on Windows the Gold's look follows the phone's rule: a role at any branch the chooser lists."

**Steps:**
- [ ] Edit the four docs, keeping line endings byte-exact.
- [ ] Run `git add` on them, then `node scripts/update-manifest.mjs`. Expected: the manifest is updated with no other change.
- [ ] **Commit.** Paths: the four docs and the manifest. Message: "docs: branch chooser in both apps (S03 part 2)".
