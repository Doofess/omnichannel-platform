# Sign-in minors (before P3) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix the deferred minors of the phone sign-in work (P1 server, P2 Android), the app-wide fast-typing character drop and the two open items of issue #83, before the P3 (Windows) plan.

**Architecture:** Android fixes stay inside the existing models and screens (`onboarding/`, `gate/`, `accounts/`, `members/`, `shell/Tabs.kt`, `ui/TextField.kt`). Server fixes are new migrations that `CREATE OR REPLACE` the latest definition of each function, plus small route changes in `apps/api/src/routes/desktop-auth.ts`. One owner decision changes behaviour: a number change moves both of a person's records (D389).

**Tech Stack:** Kotlin, Jetpack Compose (BOM 2026.09.00), Robolectric with `testing/FakeApi.kt`; PostgreSQL migrations (Supabase CLI local stack), Vitest DB tests in `tests/integration/db` and API tests in `apps/api/test`; Hono API.

**Sources:** the minors are listed in `docs/WORKLOG.md` ("phone sign-in server (P1)" and "phone sign-in on Android (P2)" entries) and in issue #83. D389 is the owner's answer of 2026-11-08: "Change both records (Recommended)". Issue #85 waits for staging (owner, 2026-11-08) and is not in this plan. The Windows `STAFF_GRANT_REQUIRED` wording belongs to P3.

## Global Constraints

- Never edit a migration that is on `main`. New migrations, in task order: T5 `20261108000100_pin_lock_order.sql`, T6 `20261108000200_desk_staff_branch.sql`, T7 `20261108000300_recovery_both_records.sql`, T8 `20261108000400_import_recheck_grants.sql`, T9 `20261108000500_sign_in_nits.sql`. Each `CREATE OR REPLACE`s the latest definition of a function (copy it whole, then change it).
- `SECURITY DEFINER` functions keep `SET search_path = ''` and schema-qualify everything, built-ins included (`pg_catalog.now()`).
- Lock order (`.claude/rules/migrations.md`): the per-phone advisory lock, then the account's request rows, then the account row, then registry, member, then staff rows. Re-check every precondition after a lock is taken.
- No new error code, no new string and no contract change. If a task needs one, stop and report.
- Tests first: every fix has a test seen failing for the expected reason before the fix. Synthetic data only.
- Android gate after an Android task: `bash scripts/android-gate.sh`. Server gate after a server task: `npx supabase db reset >/dev/null 2>&1 && bash /c/Users/HighL/AppData/Local/Temp/omni-p2/with-local-keys.sh bash scripts/gate.sh` (exports the local Supabase keys as CI does; only one job resets the shared local database at a time). Known failure, not this branch: `packages/member-import/test/paths.test.ts > a_sibling_folder_with_the_same_prefix_is_outside` fails only in nested worktrees.
- Before any Compose layout or styling change, load the `frontend-design` skill. Use context7 for a Compose or Postgres API you are unsure of.

## Review Focus

1. **A PIN sign-in races a manager's revoke or number change on the same account.** One waits for the other; neither aborts with a deadlock. Today `desktop_pin_complete` holds the device row while it waits for the account, and a revoke or recovery holds the account while it waits for the device (T5: `pin_complete_waits_for_the_account_before_the_device`, `revoke_waits_for_the_account_before_the_sessions`).
2. **A number change for a person who is both member and staff, whose staff record outranks the manager or sits in another branch.** Refused; neither record changes (T7: `both_records_refused_when_staff_outranks`, `both_records_refused_when_the_other_record_is_in_another_branch`).
3. **Fast typing, then the model resets the field (a dialog closes, a form submits).** The field shows the reset value, not the stale local text (T4: `model_reset_replaces_local_text`).
4. **A reception sign-in whose finish fails, then the person asks for a code again.** The error shows once on the phone screen and clears on the next action (T1: `desk_finish_error_shows_on_the_phone_screen_and_clears_on_send`).
5. **A Windows claim polled for staff whose grant was revoked after approval.** No session is minted on any poll (T6: `windows_claim_without_a_live_grant_mints_nothing`).

---

### Task 1: Phone sign-in screen answers (Android, worker, Sonnet, effort high)

**Files:**
- Modify: `apps/android/app/src/main/kotlin/dev/omni/pilot/onboarding/PhoneViewModel.kt`, `PhoneScreen.kt`, `DeskSignInModel.kt`, `DeskTicketStore.kt`, `shell/AppRoot.kt` (the `desk()` factory)
- Test: `apps/android/app/src/test/kotlin/dev/omni/pilot/onboarding/PhoneViewModelTest.kt`, `PhoneScreenTest.kt`, `DeskSignInModelTest.kt`, `DeskTicketStoreTest.kt`

**Interfaces:**
- Produces: `DeskSignInModel.consumeError()`; `DeskSignInModel(..., io: CoroutineDispatcher)` as the last constructor parameter (production `Dispatchers.IO`, tests pass a test dispatcher).

- [ ] **Step 1: Failing tests.**
  - `PhoneScreenTest.desk_finish_error_shows_on_the_phone_screen_and_clears_on_send`: a desk model whose last state is `ticket = null, error = "SESSION_REVOKED"` shows that error's text in the `error` banner. After a code is sent, the banner is gone.
  - `PhoneViewModelTest.account_disabled_on_verify_then_challenge_invalid_reads_as_check_failed`: verify answers `ACCOUNT_DISABLED` and the state error is `ACCOUNT_DISABLED`. A second verify answers `CHALLENGE_INVALID` and reads `K.PHONE_CHECK_FAILED`. Add the same test for `RECOVERY_IN_PROGRESS`.
  - `PhoneScreenTest.change_number_is_disabled_while_busy`: `change-number` is not enabled while a send is held in flight.
  - `DeskSignInModelTest.ticket_writes_run_on_the_io_dispatcher`: with a counting `CoroutineDispatcher` passed as `io`, `open` and `useCode` dispatch the store's save and clear through it, at least once each.
- [ ] **Step 2: Run the tests.** Run `apps/android/gradlew -p apps/android testDebugUnitTest --tests "*PhoneViewModelTest*" --tests "*PhoneScreenTest*" --tests "*DeskSignInModelTest*"`. Expect the four tests to fail on their assertions.
- [ ] **Step 3: Implement.**
  - `PhoneScreen` shows `state.error ?: deskState.error` in its one error banner.
  - `PhoneViewModel.send`, `verify` and `deskInstead` call `desk.consumeError()` first.
  - `verify` marks the challenge spent (`answerLost = true`) on `ACCOUNT_DISABLED` and `RECOVERY_IN_PROGRESS`. The server spends it for both (`apps/api/src/routes/sign-in.ts`, `REFUSALS`).
  - Remove the `DESK_SIGN_IN_REQUIRED` branch from `send` and its test `desk_sign_in_required_opens_the_desk_with_its_reason`. `/auth/sign-in/codes` never answers that code; only verify does.
  - `change-number` gets `enabled = !state.busy`.
  - `DeskSignInModel` runs `store.save` and `store.clear` inside `withContext(io)`. `store.load()` stays synchronous at construction, because the route needs the ticket before the first frame.
- [ ] **Step 4: Run the same tests, then `bash scripts/android-gate.sh`.** Expect all to pass.
- [ ] **Step 5: Commit** `fix(android): phone sign-in errors, spent challenges and ticket writes off the main thread`.

### Task 2: One `/me` read per sign-in (Android, controller inline)

**Files:**
- Modify: `apps/android/app/src/main/kotlin/dev/omni/pilot/gate/GateViewModel.kt`
- Test: `apps/android/app/src/test/kotlin/dev/omni/pilot/gate/GateViewModelTest.kt`

- [ ] **Step 1: Failing test.** `one_me_read_when_a_session_arrives_inside_hold_routing`: inside `holdRouting`, the block makes the fake auth status `Authenticated`. After `holdRouting` returns and the scope is idle, the fake API counts exactly one `me()` call. Today it counts two.
- [ ] **Step 2: Run the test.** `--tests "*GateViewModelTest*"`. Expect it to fail with 2 calls.
- [ ] **Step 3: Coalesce in `refreshMe()`.** Each call takes a ticket, the current `readsStarted` counter, before waiting for `readLock`. Inside the lock, skip the read if `readsStarted` is greater than the ticket, because a read started after the request already answers it. Otherwise increment `readsStarted` and read.
- [ ] **Step 4: Run the gate test class, then `bash scripts/android-gate.sh`.** Expect a pass.
- [ ] **Step 5: Commit** `fix(android): one /me read per sign-in`.

### Task 3: Staff account actions (Android, worker, Sonnet, effort medium)

**Files:**
- Modify: `accounts/SessionsRevokeModel.kt`, `SessionsRevokeDialog.kt`, `RecoveryModel.kt`, `RecoveryDialog.kt`, `members/MemberGates.kt`, `members/MemberPageScreen.kt` (if the gate input changes), `shell/Tabs.kt` (DESK route), `desk/DeskApprovalsScreen.kt`, and every reason or note limit that differs from the contract (step 3).
- Test: `accounts/SessionsRevokeModelTest.kt`, `RecoveryModelTest.kt`, `members/MemberGatesTest.kt`, new `shell/DeskRouteTest.kt` (host it as `shell/PopEntryTest.kt` does)

- [ ] **Step 1: Failing tests.**
  - `SessionsRevokeModelTest.reason_stops_at_200_characters` and `RecoveryModelTest.reason_stops_at_200_characters`: a 250-character reason is kept as its first 200 characters. The contract is `RevokeSessionsBody.reason` and the recovery `reason`, both `.max(200)` in `packages/api-contract/src/requests.ts`.
  - `MemberGatesTest.no_revoke_or_number_change_on_the_actors_own_member_record`: when the page's member id equals the acting branch's `MeBranch.member_id`, `canRevokeSessions` and `canRecover` are false even with both permissions.
  - `DeskRouteTest.desk_route_pops_when_desk_verify_is_lost`: with the DESK entry open, the acting role loses `members.desk_verify` and the route pops, like STAFF (`nav.popLost`). It must not render a blank page.
- [ ] **Step 2: Run the tests.** Expect them to fail.
- [ ] **Step 3: Implement.**
  - Set `REASON_CHARS = 200` in both models and `maxLength = 200` in both dialogs.
  - Check every other reason or note limit in the app against its endpoint's `.max(...)` in `packages/api-contract/src`. The explorer's list: `AssignModel`, `SeriesFormViewModel`, `StopSeriesModel`, `UnlinkModel`, `DecideModel`, `ActivityModel`, `FreeWorkoutModel`, `ExtendExpiryModel`, `StaffWindowModel`, `CardRules`, `PriceWindowModel`, `MoveViewModel`, `DurationModel`. Align any mismatch, each with a one-line test, and list them in the report.
  - `memberGates` takes the actor's own member id (`acting` branch `member_id`) and leaves both buttons off on that record.
  - The DESK route gets `allowed = acting.staff.deskVerify` and `onLost = { nav.popLost(DESK) }`, as STAFF has.
- [ ] **Step 4: Run the tests, then `bash scripts/android-gate.sh`.** Expect a pass.
- [ ] **Step 5: Commit** `fix(android): reason limits, own record and the reception route`.

### Task 4: Text fields keep fast typing (Android, worker, Sonnet, effort high)

**Files:**
- Modify: `apps/android/app/src/main/kotlin/dev/omni/pilot/ui/TextField.kt`
- Test: `apps/android/app/src/test/kotlin/dev/omni/pilot/ui/TextFieldTest.kt`

**Interfaces:** `OmniTextField`'s signature does not change. Every field that binds `value = state.x` / `onValueChange = model::setX` (about 40, listed in the explorer report: `DeskApprovalsScreen`, `SessionsRevokeDialog`, `RecoveryDialog`, `RegisterMemberDialog`, `BranchInfoEditScreen`, ...) gets the fix through the component.

- [ ] **Step 1: Failing tests** in `TextFieldTest`. The test host stands in for a model whose `StateFlow` answers a frame or more later. It receives `onValueChange`, optionally filters the text, and sets `value` after a delay the test controls (`mainClock`). Type one key at a time.
  - `lagging_echo_keeps_the_typed_text`: type `a`, then `b`, before any echo arrives. The host delivers `a`, and the field still shows `ab`. It then delivers `ab`, and the field shows `ab`.
  - `model_reset_replaces_local_text`: type `ab` and let the echoes settle. The host then sets `value = ""`, and the field is empty at once.
  - `filtering_model_converges`: the host keeps digits only. Type `1`, `2`, `x` key by key, with each echo one frame late. After the settle window the field shows `12`, as the model holds.
  - `filtered_key_then_more_typing_adopts_the_rewrite`: the same host. Type `1`, `2`, `x`, `3`. The host's `123` is not a text the field sent, so the field shows `123` as soon as it arrives.
  - `max_length_still_applies`: with `maxLength = 3`, typing `abcd` sends and shows `abc`.
- [ ] **Step 2: Run the tests.** `--tests "*TextFieldTest*"`. Expect `lagging_echo_keeps_the_typed_text` to fail on `ab`.
- [ ] **Step 3: Implement local state with echo reconciliation in `OmniTextField`.**
  - The field shows a remembered `TextFieldValue`, which keeps the cursor and selection.
  - Each change applies `maxLength` and updates the local value. If the text changed, it is appended to a remembered queue of sent texts and passed to `onValueChange`.
  - When the incoming `value` equals the local text, clear the queue.
  - When it differs:
    - If `value` is not in the queue, the model changed the text itself (a reset, a filter or a load). Adopt `value` at once, with the cursor at its end, and clear the queue.
    - If `value` is in the queue, it is a stale echo. Drop the queue up to and including it, and keep the local text, for now.
  - Convergence: when a stale echo leaves the field and `value` apart, wait a settle window of 300 ms (a keyed `LaunchedEffect` with `delay`). If no key and no new `value` arrive in that time, adopt `value`. That is how a model that filters converges.
  - Known limit: an echo slower than the window drops the keys typed meanwhile, as today. Use context7 for the Compose test clock (`mainClock.advanceTimeBy`) if unsure.
  - Report every setter behind an `OmniTextField` that filters, trims or rewrites its text (a `grep` of the roughly 40 `onValueChange = model::set...` bindings and their setters).
- [ ] **Step 4: Run `TextFieldTest`, then `bash scripts/android-gate.sh`.** The whole app's screen tests run through the component. Expect a pass.
- [ ] **Step 5: Commit** `fix(android): text fields keep fast typing`.

### Task 5: PIN lock order and the lockout audit (server, worker, Sonnet, effort high)

**Files:**
- Create: `supabase/migrations/20261108000100_pin_lock_order.sql`
- Modify: `apps/api/src/routes/desktop-auth.ts` (`/pin-sessions`)
- Test: `tests/integration/db/desktop-pins.test.ts`, `apps/api/test/desktop-pin.test.ts`

- [ ] **Step 1: Failing tests.** A real deadlock cannot be forced reliably with row locks (the lock queue lets the first waiter through), so the DB tests check the order itself. Connection C holds the account row `FOR UPDATE`. The function under test runs on connection A and parks behind C (`waitUntilBlocked`, as in `import-apply-concurrency.test.ts`). While A waits, connection D probes the rows A must not hold yet, with `NOWAIT`.
  - `pin_complete_waits_for_the_account_before_the_device`: A runs `desktop_pin_complete` (seed the device, PIN and live auth session as the existing tests in `desktop-pins.test.ts` do). D's `SELECT 1 FROM app.desktop_devices WHERE id = $device FOR UPDATE NOWAIT` succeeds. Today it fails with `55P03`. After C commits, A completes.
  - `revoke_waits_for_the_account_before_the_sessions`: seed a live `auth.sessions` row for the account first, because with no rows the delete locks nothing and the probe passes today. A runs `app.account_revoke_sessions(account, 'test')`. D's `SELECT 1 FROM auth.sessions WHERE user_id = $account FOR UPDATE NOWAIT` succeeds. Today it fails, because the delete comes first. After C commits, A completes.
  - Before writing SQL, list every function, in its latest migration, that locks or writes `app_accounts` together with `desktop_devices`, `desktop_pins`, `session_access` or `auth.sessions`. Include at least `session_touch`, `session_register_for`, `desktop_device_issue_for`, `desktop_device_revoke`, `account_recover`, `sign_in_bind` and `desk_sign_in_bind`. Confirm that each takes the account first, and state the full order in the new migration's header. If one does not, fix it in this migration with a probe test of the same kind, and name it in the report.
  - `a_correct_fifth_try_writes_no_lockout_audit` (API test): four wrong PINs, then the right one. The sign-in succeeds and no `desktop.pin_locked` audit row exists.
  - `a_wrong_fifth_try_writes_the_lockout_audit`: one row per branch with a live grant, as today.
- [ ] **Step 2: Run the tests.** Expect both `NOWAIT` probes to fail with `55P03`, and the audit row on the correct fifth try.
- [ ] **Step 3: Implement.**
  - `desktop_pin_complete` takes the account row `FOR SHARE` before the device row. The order becomes account, device, PIN, matching the header of `20261107000500_desktop_pins.sql`. Fix its inline comment ("Device row first").
  - `account_revoke_sessions` moves its `security_epoch` update first, before deleting `auth.sessions`, as the header of `20261107000300_sliding_sessions.sql` already says. It stays a plain function; keep its grants.
  - `desktop_pin_attempt` no longer writes the audit.
  - New `app.desktop_pin_locked_audit(p_device_digest bytea) RETURNS void`, `SECURITY DEFINER`, granted to `app_api` only. When the device's account PIN is locked (`locked_at IS NOT NULL`), it writes the `desktop.pin_locked` rows with the existing insert.
  - The route calls it in a transaction of its own when `attempts_left` is 0 and the PIN did not match. It also calls it when the PIN matched on that try but `mintAndRegister` threw, because the lock then stands. In that case it rethrows the original error.
- [ ] **Step 4: Run the tests, then the server gate.** Expect a pass.
- [ ] **Step 5: Commit** `fix(db): PIN sign-in locks the account first; the lockout audit only on a wrong fifth try`.

### Task 6: Reception approval branch and the Windows claim (server, worker, Sonnet, effort high)

**Files:**
- Create: `supabase/migrations/20261108000200_desk_staff_branch.sql` (`desk_sign_in_approve` from `20261107000400_desk_sign_in.sql`, `desk_sign_in_bind` from `20261107000600_account_recovery.sql`)
- Test: `tests/integration/db/desk-sign-in.test.ts`, `apps/api/test/desk-sign-in.test.ts`

- [ ] **Step 1: Failing tests.**
  - `staff_subject_outside_the_approvers_branch_is_refused`: the staff member has live grants only in another branch of the same organization. Approval with `p_staff` raises `PHONE_NOT_REGISTERED` and the request stays open. Staff with no live grant anywhere (invited) still pass, as `staff_in_actor_branch` allows.
  - `windows_claim_without_a_live_grant_mints_nothing` (API test): approve a Windows request, revoke the subject's grants, then poll twice. Each poll answers `STAFF_GRANT_REQUIRED`. The session minter's `mint` is never called, no `session_access` row is added, no auth user is left behind and the request stays `approved`.
- [ ] **Step 2: Run the tests.** Expect the approval to succeed, and a mint followed by a revoke on each poll.
- [ ] **Step 3: Implement.**
  - The staff subject query in `desk_sign_in_approve` step 6 adds `AND app.staff_in_actor_branch(p_staff)`, as `account_recover` has.
  - `desk_sign_in_bind` also reads `r.client` into `v_req`. After step 5 (where `link_staff_rows` links the staff row to the account), a `windows` request whose account fails `app.account_has_staff_grant(v_account)` raises `STAFF_GRANT_REQUIRED`. The bind runs inside `findOrCreateAccount` (`apps/api/src/auth/sign-in-flow.ts`), so the error rolls the bind back, and that function deletes an auth user it created. The minting comes after, so nothing is minted.
  - Ruling: the request stays `approved` until its 30 minutes end; P3 treats the answer as final. A person with no account yet still costs one `createUser` and its delete per poll. The poll limit bounds that, and it is recorded in the rulings note.
- [ ] **Step 4: Run the tests, then the server gate.** Expect a pass.
- [ ] **Step 5: Commit** `fix(db): reception approval stays in the approver's branch; a Windows claim needs a live grant before the mint`.

### Task 7: A number change moves both records (D389; server, worker, Sonnet, effort high)

**Files:**
- Create: `supabase/migrations/20261108000300_recovery_both_records.sql`. It drops `recovery_requests_one_subject` and adds `recovery_requests_a_subject CHECK (num_nonnulls(member_id, staff_id) >= 1)`, then `CREATE OR REPLACE`s `account_recover` (from `20261107000600_account_recovery.sql`).
- Modify: `docs/API.md` (the `POST /branches/{branch_id}/recoveries` row)
- Test: `tests/integration/db/account-recovery.test.ts`, `apps/api/test/recoveries.test.ts`

No change to the completion path. `app.recovery_complete` already rebinds `member_id` when it is set. A staff row stays linked through `staff_members.account_id`, and staff access follows once the account holds the new number (`sm.phone_e164 = a.verified_phone_e164`). `sign_in_bind` and `desk_sign_in_bind` stay as they are. The completion audit names the member as its subject.

- [ ] **Step 1: Failing tests.**
  - `member_change_also_moves_the_staff_record`: a person is a member of this branch and staff here with the same number, and the staff row's `account_id` is the member's bound account. A member-path recovery moves `member_records`, `phone_registry` and `staff_members` to the new number, and the request row holds both ids. After `sign_in_bind` with the new number, the member binding is back and the staff row is still linked to the account.
  - `staff_change_also_moves_the_member_record`: the mirror, through the staff path.
  - `other_record_with_no_account_moves_too`: the person has no account (invited staff row and member, same number). Both move and the request is `completed` at once.
  - `unbound_member_with_linked_staff_waits_for_the_account`: the member record is not bound, but the staff row with the same number is linked to account A. A member-path recovery takes A from the staff row: its phone is cleared and its sessions revoked, and the request is `awaiting_verification` with `old_account_id` = A. After `sign_in_bind` with the new number, A holds the new number and the staff row is still linked to A.
  - `manager_cannot_change_their_own_member_number`: the acting manager is also an unbound member of the branch, with the same number. A member-path recovery of that member raises `FORBIDDEN`, and nothing changes.
  - `records_on_two_accounts_are_refused`: the member is bound to account A and the staff row with the same number is linked to account B. Raise `FORBIDDEN`, and nothing changes.
  - `both_records_refused_when_staff_outranks`: the other record is a staff row that outranks the manager. Raise `ROLE_GRANT_FORBIDDEN`, and nothing changes. Today's `account_outranks` already refuses this, so the test guards that.
  - `both_records_refused_when_the_other_record_is_in_another_branch`: raise `FORBIDDEN`, and nothing changes. Two cases: a staff row that fails `staff_in_actor_branch`, and, through the staff path, a member of another branch of the organization.
  - `two_record_move_refused_when_either_kind_holds_the_new_number`: the new number is held by a member record or registry row, then by a staff row. Each raises `PHONE_ALREADY_REGISTERED`.
- [ ] **Step 2: Run the tests.** Expect only the opened record to move, and no refusal for the other branch.
- [ ] **Step 3: Implement in `account_recover`.**
  - Step 2 also finds the other record in the organization, without a lock:
    - Member path: the staff row with `account_id` = the member's bound account, or with `phone_e164` = the old number.
    - Staff path: the member record bound live to the staff row's account, or with `phone_e164` = the old number.
    - Each is at most one row: member phones are unique per organization, and so are staff phones. If the lookup by account and the lookup by old number find different rows, raise `FORBIDDEN` rather than pick one.
  - Step 3 locks the other record's number too, if it differs, in the same ascending loop. It then re-reads the other record. If it changed, raise `VERSION_CONFLICT`.
  - Step 4's unfinished-request query also matches the other record's id. Step 4 then takes `v_account` from either record: the member's live binding or the staff row's `account_id`. If both records have an account and the accounts differ, raise `FORBIDDEN`.
  - Step 5 adds these refusals, in this order:
    - Self, extended: the other staff row is `v_actor`, or the account from either record is `app.ctx_account()`. Raise `FORBIDDEN`. The Android app hides the actions only on a bound own member record, so this is the guard for an unbound one.
    - The other record outside the actor's branch: a member with `branch_id <> v_branch`, or staff failing `app.staff_in_actor_branch`. Raise `FORBIDDEN`.
    - Other staff for which `app.staff_outranks_actor` holds. Raise `ROLE_GRANT_FORBIDDEN`.
    - When two records move, the uniqueness checks of both kinds. A single-record move keeps today's check for its own kind.
  - Step 6 takes the account first, then the registry, member and staff rows, and moves both records. The member move also revokes the member's live binding. The request row records both ids, and the start event in `admission_events` is written whenever a member moves.
  - The audit subject and the answer stay as today.
  - Update the API.md row: the body still names exactly one of `member_id` and `staff_id`, and the person's other record in the organization moves too (D389).
- [ ] **Step 4: Run the tests, then the server gate.** Expect a pass.
- [ ] **Step 5: Commit** `feat(db): a number change moves both of a person's records (D389)`.

### Task 8: Importer recheck locks the grants; the staging constraint is validated (issue #83; server, worker, Sonnet, effort high)

**Files:**
- Create: `supabase/migrations/20261108000400_import_recheck_grants.sql`
- Test: `tests/integration/db/import-apply-concurrency.test.ts`, `import-staging.test.ts`

- [ ] **Step 1: Failing tests.**
  - `apply_waits_for_an_uncommitted_grant_revoke_and_sees_it`: connection R opens a transaction and repeats the staff admin's removal without committing. The sequence in `apps/api/src/staff/admin.ts` is `lockStaff` (the staff row `FOR UPDATE`), then `revokeGrants` (`revoked_at` on the mapped trainer's grant), then `bumpAndRevive` (an update of the staff row). The apply runs in READ COMMITTED (`withOperator` in `packages/member-import/src/db.ts` is a plain `sql.begin`), so the recheck's statements after the lock see R's commit. The apply runs on another connection and parks (`waitUntilBlocked`). R commits, and the apply raises `IMPORT_STALE`. Today the apply does not wait; it reads the committed live grant and succeeds.
  - The same for the approver's `import.approve` grant.
- [ ] **Step 2: Run the tests.** Expect the apply to succeed.
- [ ] **Step 3: Implement.**
  - The lock order, stated in the migration comment:
    - The staff admin takes the staff row `FOR UPDATE` (`lockStaff`), then updates grants (`revokeGrants`), and never touches a provider profile.
    - Availability edits lock a provider profile and never a staff row or grant.
    - The apply's later inserts take foreign-key locks on staff rows.
  - `import_recheck` keeps its provider-profile lock first. Then it locks the approver's and the mapped staff's `staff_members` rows `FOR SHARE`, in id order. Then it locks those people's live grants in this branch `FOR SHARE`, in id order. Only then does it run both grant checks: the approver check moves below the locks.
  - Add `ALTER TABLE app.import_rows VALIDATE CONSTRAINT import_rows_state_data_check;`. A fresh reset holds no old rows. If the staging deploy fails on it, old rows violate the check; name that in the report.
- [ ] **Step 4: Run the tests, then the server gate.** Expect a pass.
- [ ] **Step 5: Commit** `fix(db): the import recheck locks staff grants; validate the import rows check (#83)`.

### Task 9: Test phones and style nits (server, worker, Sonnet, effort medium)

**Files:**
- Create: `supabase/migrations/20261108000500_sign_in_nits.sql` (`desk_requests_open` from `20261107000400_desk_sign_in.sql`, with `pg_catalog.upper`, `pg_catalog.substr` and `pg_catalog.replace`)
- Modify: `tests/integration/db/support/fixtures.ts` (`randomPhone`), `tests/integration/db/support/global-setup.ts`, `apps/api/src/auth/session-minter.ts:30` (`OPTIONS ={`)

The collisions are between test files, because Vitest isolates each file's module state, so `issuedPhones` starts empty in every file. They are also with numbers left in the local database by earlier runs (52,350 bound phones at one count). A random draw cannot avoid either, so each file takes a block of numbers from the database.

- [ ] **Step 1: Test** in `tests/integration/db/fixtures.test.ts`.
  - `randomPhone_draws_from_a_block_of_its_own`: two draws in one module share the 5-digit block and differ.
  - After `vi.resetModules()` and a fresh dynamic import of `support/fixtures.js`, the next draw has a different block.
  - Every number matches `^\+972500\d{9}$`.
- [ ] **Step 2: Implement.**
  - `global-setup.ts` runs `CREATE SEQUENCE IF NOT EXISTS public.test_phone_block` as the owner. A reset drops it together with the numbers it guarded.
  - `fixtures.ts` takes `nextval` once at module load, with a top-level `await` on `owner`. Each number is `+972500` + the block mod 100,000 (5 digits, zero-padded) + a per-module counter (4 digits). Throw on the 10,000th draw in one module. `seedStaff`, `seedMember` and `seedVerifiedActor` draw through it too, so a file can use hundreds.
  - The blocks wrap after 100,000 files, roughly 500 gate runs without a reset.
  - `phone-challenge.test.ts` wraps the same function and needs no change.
  - Then run the server gate. Expect a pass, including any schema or RLS test that lists objects in `public`. If one fails on the sequence, report it rather than changing that test.
- [ ] **Step 3: Commit** `test(db): test phones never collide across processes; qualify desk_requests_open`.

### Task 10: Docs, review and PR (controller)

- [ ] Write the docs with byte-preserving Python edits:
  - `docs/DECISIONS.md`: D389, the owner's answer of 2026-11-08, and an implementation note "Sign-in minors rulings" (T1's synchronous load, T4's known limit, T6's `approved` request until expiry, T8's lock order).
  - `docs/STATUS.md`: one line.
  - `docs/WORKLOG.md`: the handoff.
  - Then `node scripts/update-manifest.mjs`.
- [ ] Tick the two #83 items and close the issue. Leave #85 open with a comment that it waits for staging.
- [ ] Run both gates once more, then an Opus whole-branch review (fresh context) over `main..HEAD`. Fix Critical and Important findings test-first.
- [ ] Emulator check: fast typing in the reception reference field (`adb shell input text 3b40ef`), and a reception sign-in.
- [ ] Push, open the PR and run `gh pr merge --auto --merge`.
