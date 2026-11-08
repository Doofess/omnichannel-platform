# Phone sign-in on Android (P2) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Android app signs everyone in with a phone number and a WhatsApp code, or by desk approval, against the P1 public routes. It also gives staff the desk-approval list, "sign out of all devices" and the number-change form, and drops email, Google and deep-link sign-in.

**Architecture:** The gate sends a signed-out person to one route, `PhoneSignIn`. That route shows the phone and code screen, or the desk sign-in screen while a sealed desk ticket exists. Both end in `SignInFinisher`, which imports the minted session, runs the admission check and lets the gate route once. Staff screens follow the existing patterns: a Home card opening a list, and confirm dialogs with a required reason, all gated by `/me` permissions through `StaffPowers`.

**Tech Stack:** Kotlin, Jetpack Compose, supabase-kt `auth-kt` 3.8.0 (session import and refresh only), OkHttp `ApiClient` over the generated models in `api/model`, Robolectric with `testing/FakeApi.kt`, `packages/strings` (TypeScript catalog, generated `Generated.kt`).

**Spec:** `docs/superpowers/specs/2026-11-07-phone-sign-in-design.md`, sections 2, 4 (Android, Strings), 5 and 8. The routes are in `docs/API.md` "Phone sign-in (P1, beside the old routes)", and the server rulings are the DECISIONS implementation note "Phone sign-in server rulings".

## Global Constraints

- Scope is `apps/android`, plus the new keys in `packages/strings` (Task 1) and the docs (Task 7). Change no server, contract, migration or generated model. If a route or model is missing, stop and report.
- `SessionStore`, `KeystoreSecretBox` and `alwaysAutoRefresh` stay as they are (spec §4).
- Public routes are called with `bearer = false` and no acting role. The code request carries a `Mutation` whose key `IdempotentCall` reuses after a lost answer (the server's replay key is `(install_id, Idempotency-Key)`).
- `install_id` is `InstallationId.get()` (a UUID kept across sign-outs). `client` is `Client.android`. `locale` is `Locale.he` or `Locale.en` from the language the screen shows (`LocalStrings.current.lang`).
- The generated `dev.omni.pilot.api.model.Locale` shares its name with `java.util.Locale`. Import it explicitly, with an alias where a file also needs `java.util.Locale`.
- Codes, session tokens and pickup tokens never reach a log, a `toString`, an error text or a test failure message.
- Desk polling: one `POST /auth/desk-sign-in/status` every 5 s while the desk screen is at least STARTED. It stops on a final state and is never faster than the server's one call per 3 s.
- New Hebrew copy is only the 14 keys in Task 1, drafted per `.claude/rules/strings.md`. Everything else reuses existing keys. Write Hebrew only with the Edit tool or a Python script, then regenerate `Generated.kt`. The owner approves every new string before merge. P2 removes no catalog key, because Windows still uses the email keys; plan R removes them.
- Before any Compose styling, load the `frontend-design` skill. Use today's look and the existing `ui` components (`Screen`, `Banner`, `OmniButton`, `OmniTextField`, `CodeField`, `MutedText`, `OmniDialog`). Add no colours, and yellow is never text on white (D143). The D374 UI/UX bundle comes later.
- Permissions come only from the acting role's `/me` permission list (`staffPowers`), never from a role name.
- Synthetic data only, for example `+972509700001`. No live WhatsApp sends.
- Gate after every task: `bash scripts/android-gate.sh`. When `packages/strings` or `docs/` change, also run `bash scripts/gate.sh`. Use context7 before relying on an API you are unsure of (supabase-kt, Compose lifecycle effects) and check it against `apps/android/gradle/libs.versions.toml`.

**Plan-time rulings** (Claude's unless marked; Task 7 records them):
1. The form of address is asked once, right after the first sign-in, as today (spec Q2 (a); the user's answer, 2026-11-07).
2. "Sign in at reception" is offered on the code step once the resend wait is over (D201). A `DESK_SIGN_IN_REQUIRED` answer (D386) opens the desk sign-in at once (the user's answer, 2026-11-07).
3. The server gives one code, `SESSION_REVOKED`, for a manager revoke and for the 90-day expiry. So there is one "signed out" notice, reusing `auth.sessionEnded.revoked`.
4. The desk-approval list is a Home card for `members.desk_verify` holders. A sign-in request's row hides its reference, and the approver types it from the person's screen (critique C10). An attach request keeps the old confirm with the reference shown. Every row shows its time, and a sign-in row also shows its client.
5. "Sign out of all devices" and the number change are buttons on the member page and on each staff row card. On a staff row they also need the rank rule (`mayChange`), and they are hidden on the actor's own row.
6. After a code or desk sign-in, `POST /me/admission-checks` runs before the gate routes, so the Pending screen never flashes.
7. A verify answer may be lost to the network. If the next answer for that challenge is `CHALLENGE_INVALID` or `CHALLENGE_EXPIRED`, it reads as `phone.checkFailed` ("Request a new one"), not as a wrong code.
8. Photos: initials until D209's account photo is built (critique C14). Android shows no account photo today, so nothing changes.

## Review Focus

1. **The app is killed while a desk request is open.** The next start shows the same reference and goes on polling. The ticket lives in sealed prefs (Task 4: `ticket_survives_a_new_model_over_the_same_store`).
2. **Rotation, or leaving the screen, in the middle of verify.** The sign-in still finishes in the app scope, with one admission check and no stuck spinner (Task 2: `verify_finishes_when_the_caller_is_cancelled`).
3. **A lost verify answer, then Verify again.** The person reads "Request a new one", not "wrong code" (Task 2: `lost_answer_then_challenge_invalid_reads_as_check_failed`).
4. **The approver types the reference in lower case or with spaces.** It is normalized to six upper-case hex digits. A mismatch stays in the dialog and does not reload the list (Task 5: `reference_is_normalized`, `mismatch_keeps_the_dialog_open`).
5. **A session the server ended, either a `SESSION_REVOKED` answer or the kit dropping a rejected refresh.** The notice shows once. A manual sign-out never shows it (Task 2: `notice_after_session_revoked`, `notice_when_the_kit_drops_the_session`, `no_notice_after_sign_out`).

---

### Task 1: New strings (controller, inline)

**Files:**
- Modify: `packages/strings/src/catalog.en.ts`, `packages/strings/src/catalog.he.ts` (beside the related blocks: `deskSignIn.*` after `deskPending.*`, `desk.*` after `desk.confirmDecline`, `sessions.*` and `recovery.*` after `staff.*`)
- Regenerate: `apps/android/app/src/main/kotlin/dev/omni/pilot/strings/Generated.kt`

| Key | English | Hebrew draft |
|---|---|---|
| `deskSignIn.expired` | Your reception request expired. You can send a new one. | הבקשה בקבלה פגה. ניתן לשלוח בקשה חדשה. |
| `desk.referenceField` | Reference on their screen | מזהה הבקשה שמופיע על המסך |
| `desk.confirmSignIn` | Approve {name}? Check their ID, then type the reference shown on their screen. | לאשר את {name}? צריך לבדוק תעודה מזהה ולהקליד את מזהה הבקשה שמופיע על המסך. |
| `desk.client.android` | Phone app | אפליקציה בטלפון |
| `desk.client.windows` | Computer | מחשב |
| `sessions.revoke` | Sign out of all devices | ניתוק מכל המכשירים |
| `sessions.revokeConfirm` | Sign {name} out of all devices? They can sign in again with a WhatsApp code or at reception. | לנתק את {name} מכל המכשירים? ניתן להיכנס שוב עם קוד בוואטסאפ או בקבלה. |
| `sessions.revoked` | {name} was signed out of all devices. | החיבור של {name} נותק בכל המכשירים. |
| `recovery.action` | Change phone number | שינוי מספר טלפון |
| `recovery.title` | New phone number for {name} | מספר טלפון חדש עבור {name} |
| `recovery.body` | Only after an ID check in person. All their devices are signed out. They sign in next time with the new number. | רק אחרי בדיקת תעודה מזהה במקום. החיבור בכל המכשירים ינותק. הכניסה הבאה תהיה עם המספר החדש. |
| `recovery.newPhone` | New phone number | מספר טלפון חדש |
| `recovery.idChecked` | I checked their ID in person | בדקתי תעודה מזהה במקום |
| `recovery.done` | The number was changed. {name} signs in next time with the new number. | המספר הוחלף. הכניסה הבאה של {name} תהיה עם המספר החדש. |

Reused keys, no change: `signIn.title`, `phone.*`, `pending.whatsapp`, `branch.open`, `deskPending.title`, `deskPending.reference`, `deskPending.body`, `deskPending.useCode`, `deskPending.declined`, `desk.*` (existing), `auth.sessionEnded.revoked`, `staff.reason`, `common.reasonRequired`, `common.continue`, `phone.changeNumber` (the recovery submit), and the error texts (all P1 codes already have both halves).

- [ ] **Step 1:** Add the English keys with the Edit tool, and the Hebrew keys with a Python script saved with the Write tool. Keep `{name}` identical in both.
- [ ] **Step 2:** `npx tsx packages/strings/scripts/generate-kotlin.ts`. Then `npx -y pnpm@12.4.1 exec vitest run packages/strings`. Expected: parity, placeholder and draft-marker tests pass.
- [ ] **Step 3:** Gates: `bash scripts/android-gate.sh` ("android: strings ok") and `bash scripts/gate.sh`.
- [ ] **Step 4:** Commit `feat(strings): draft copy for Android phone sign-in, desk approvals, revoke and recovery`.

### Task 2: Phone and code sign-in (worker, Sonnet, effort high)

**Files:**
- Modify: `apps/android/app/src/main/kotlin/dev/omni/pilot/api/Endpoints.kt`; `auth/AuthRepository.kt`; `gate/Gate.kt`; `gate/GateViewModel.kt`; `onboarding/PhoneViewModel.kt` (also `AdmissionChecker`); `onboarding/PhoneScreen.kt`; `shell/AppRoot.kt`; `AppGraph.kt`
- Create: `onboarding/SignInFinisher.kt`
- Test: `test/.../onboarding/PhoneViewModelTest.kt`, `PhoneScreenTest.kt`, `SignInFinisherTest.kt` (new), `gate/GateTest.kt`, `gate/GateViewModelTest.kt`, `auth/AuthRepositoryTest.kt`, `shell/AppRootTest.kt`

**Interfaces:**
- Produces:
  - `suspend fun ApiClient.signInStartCode(body: SignInCodeBody, m: Mutation): SignInCodeIssued`: `POST /auth/sign-in/codes`, `bearer = false`.
  - `suspend fun ApiClient.signInVerify(id: String, body: SignInVerifyBody): SignInCompleted`: `POST /auth/sign-in/codes/{id}/verify`, `bearer = false`.
  - `enum class GateRoute { PhoneSignIn, FormOfAddress, Pending, Home, Retry }`. `GateInput.NoSession` gives `PhoneSignIn`. `Loaded` gives FormOfAddress (`profile_completion_required`), then Pending (no roles), then Home. `phone_verification_required` and `desk_verification` are no longer read.
  - `suspend fun <T> GateViewModel.holdRouting(block: suspend () -> T): T`: runs `block` while holding the read lock, so no `/me` read or route change happens inside it, then calls `refreshMe()`.
  - `suspend fun AdmissionChecker.checkQuietly(): Result<AdmissionResult>`: `check()` without the `refreshMe()`. `check()` becomes `checkQuietly()` followed by `refreshMe()`.
  - `class SignInFinisher(auth: AuthRepository, checker: AdmissionChecker, gate: GateViewModel, scope: CoroutineScope)` with `suspend fun finish(session: SessionTokens)`. Inside `gate.holdRouting`, it runs `auth.adoptVerified(session)` and then `checker.checkQuietly()`, whose failure is ignored because the Pending screen re-checks. It runs in `scope` through `scope.async { … }.await()`, so cancelling the caller does not stop it.
  - `AuthRepository.adoptVerified(session: SessionTokens)` (non-null; `gateway.importSession`). `val sessionEnded: StateFlow<Boolean>` and `fun consumeSessionEnded()`.
  - `PhoneViewModel(api: ApiClient, calls: IdempotentCall, clock: () -> Long, installationId: suspend () -> String, pilotBranchId: String, finisher: SignInFinisher, scope: CoroutineScope)` with `suspend fun send(raw: String, locale: Locale)`, `suspend fun resend(locale: Locale)`, `suspend fun verify(code: String)`, `fun changeNumber()`, `suspend fun loadBranchLink()`. `PhoneState` gains `whatsappUrl: String?`. Task 4 adds the desk parameter.
  - `PhoneScreen(vm: PhoneViewModel, sessionEnded: Boolean, onNoticeSeen: () -> Unit, onOpenBranch: () -> Unit, modifier: Modifier = Modifier)`.
  - `AppServices` gains `installationId: suspend () -> String`, `finisher` (lazy) and `fun phone()` with the new parameters.

- [ ] **Step 1: Write the failing tests.**
  - `PhoneViewModelTest`:
    - `send_posts_the_public_code_request`: the body is `{"phone_e164":"+972509700001","install_id":<fake id>,"locale":"he","client":"android"}`, with no `authorization` header and an `idempotency-key` header.
    - `send_retry_after_a_lost_answer_reuses_the_key`.
    - `send_rate_limited_starts_the_countdown`.
    - `verify_posts_code_and_install_id_without_bearer`.
    - `verify_imports_the_session_then_checks_admission`: the fake gateway's `importSession` runs before `POST /me/admission-checks`.
    - `verify_finishes_when_the_caller_is_cancelled`: cancel the job that called `verify` right after the verify answer; admission is still called once.
    - `wrong_code_shows_challenge_invalid`: the error is `"CHALLENGE_INVALID"`.
    - `lost_answer_then_challenge_invalid_reads_as_check_failed`: a network failure, then `CHALLENGE_INVALID`, gives the error `K.PHONE_CHECK_FAILED`.
    - `branch_link_comes_from_the_public_branch`: `GET /public/branches/{id}` gives `whatsapp_url`. A failed read, or a URL that is not https, gives null.
  - `GateViewModelTest`:
    - `routing_waits_for_hold_routing`: a status change inside `holdRouting` does not change the route until the block returns, and then the route goes `PhoneSignIn` to `Home` with no `Pending` in between.
  - `GateTest`:
    - `no_session_routes_to_phone_sign_in`.
    - Remove the phone and desk route cases, and keep the profile, pending and home cases.
  - `AuthRepositoryTest`:
    - `notice_after_session_revoked`: `onProblem(SESSION_REVOKED)` sets `sessionEnded`.
    - `notice_when_the_kit_drops_the_session`: the fake gateway goes Authenticated, then NotAuthenticated, with no local sign-out running.
    - `no_notice_after_sign_out`.
    - `no_notice_at_cold_start_without_session`.
    - `consume_clears_the_notice`.
  - `PhoneScreenTest`:
    - The title is `signIn.title`. The `session-ended` banner shows while `sessionEnded` is true. `branch-open` calls `onOpenBranch`. The `whatsapp` button shows on the code step only when `whatsappUrl` is set. There is no sign-out button.
  - `AppRootTest`:
    - With no session, `phone-input` shows and no email field exists.
- [ ] **Step 2:** `cd apps/android && ./gradlew -q testDebugUnitTest --tests 'dev.omni.pilot.onboarding.*' --tests 'dev.omni.pilot.gate.*' --tests 'dev.omni.pilot.auth.*'`. Expected: the new tests FAIL (unresolved references or assertions).
- [ ] **Step 3: Implement.**
  - The notice: `sessionEnded` is set in `onProblem` when `endsSession(code)` ends a session. It is also set when the gateway status goes from `Authenticated` or `RefreshFailure` to `NotAuthenticated` while `signOut()` is not running (a flag set inside `endMutex`). It is never set at cold start.
  - The code screen is single shot: drop the `Verified` cache. Keep `answerLost` per challenge for ruling 7.
  - `PhoneScreen`:
    - On both steps: `MutedText(K.PHONE_NEUTRAL)`, then the `whatsapp` button (`K.PENDING_WHATSAPP`, opened with `LocalUriHandler` as `PendingScreen` does), which is the D093 information for an unlisted number.
    - At the bottom, a `ButtonVariant.Quiet` button `K.BRANCH_OPEN` (tag `branch-open`).
    - The banner `K.AUTH_SESSION_ENDED_REVOKED` (tag `session-ended`, `BannerTone.Info`). Sending a code calls `onNoticeSeen`.
    - `deskState` and the sign-out button go away.
  - `AppRoot`:
    - `GateRoute.PhoneSignIn` shows `PhoneScreen`, or the public branch page while `showPublicBranch` is set, exactly as `GateRoute.SignIn` did.
    - `LaunchedEffect(Unit) { vm.loadBranchLink() }`.
    - `SignInScreen`, `DeskPendingScreen` and the NewPassword branch stay compiled, but `SignInScreen` and `DeskPendingScreen` are no longer routed. Tasks 3 and 4 delete them.
  - Remove `startPhoneChallenge` and `verifyPhoneChallenge` from `Endpoints.kt`, with their tests.
- [ ] **Step 4:** Run the same command. Expected: PASS. Then `bash scripts/android-gate.sh`. Expected: exit 0 with "android: tests ok".
- [ ] **Step 5:** Commit `feat(android): phone and code sign-in on the public routes`.

### Task 3: Remove email, Google and deep-link sign-in (worker, Sonnet, effort medium)

**Files:**
- Delete:
  - `onboarding/SignInScreen.kt`, `SignInViewModel.kt` and `NewPasswordScreen.kt`;
  - `auth/GoogleSignIn.kt` and `auth/RecoveryLink.kt`;
  - `test/.../onboarding/SignInScreenTest.kt` and `test/.../auth/RecoveryLinkTest.kt`, plus any test of the removed members.
- Modify:
  - `auth/AuthGateway.kt`: drop `signInWithPassword`, `signUp`, `resetPassword`, `signInWithGoogleIdToken`, `updatePassword`, `handleDeepLink`, `SignUpOutcome` and `Authenticated.fromDeepLink`.
  - `auth/SupabaseAuthGateway.kt` and `auth/AuthRepository.kt`: drop the sign-in, sign-up, reset, Google and link members, `recoveryPending`, `lastLinkError` and `justConfirmed`.
  - `auth/SupabaseFactory.kt`: drop `flowType`, `scheme` and `host`.
  - `onboarding/ErrorText.kt`: drop `GetCredentialException`, `AuthFailure`, `authFailureForCode`, `authFailureOf` and `signInErrorRef`. Keep `RestException` mapped to `AUTH_FLOW_FAILED`.
  - `MainActivity.kt`: drop `handleAuthLink`.
  - `AndroidManifest.xml`: drop the `omnipilot` VIEW intent filter.
  - `app/build.gradle.kts`: drop `libs.credentials`, `libs.credentials.play.services.auth`, `libs.googleid` and the `GOOGLE_WEB_CLIENT_ID` field.
  - `gradle/libs.versions.toml`: drop the `credentials` and `googleid` entries.
  - `BuildInfo.kt`: drop `googleWebClientId`.
  - `shell/AppRoot.kt` (`googleClientId`, `signIn()`, `newPassword()`, the NewPassword branch and its retained key) and `AppGraph.kt`.
  - `test/.../auth/FakeAuthGateway.kt` and `AuthRepositoryTest.kt`.
  - `apps/android/README.md`: sign in with the phone 050-970-0001 and the code 123456. Drop `OMNI_GOOGLE_WEB_CLIENT_ID`, the Google OAuth client ids and the Supabase redirect URLs.

**Interfaces:**
- Produces: `AuthGateway` with exactly `sessionStatus`, `importSession(access, refresh)`, `refreshSession()`, `signOutLocal()` and `currentAccessToken()`. `SessionStatus.Authenticated(userId: String)`.

- [ ] **Step 1:** Delete and trim as listed. Also drop `AuthGateway.refreshSession()`: since Task 2, `adoptVerified` always imports. `SupabaseAuthGateway.currentAccessToken` keeps calling the kit's own `refreshCurrentSession()`.
- [ ] **Step 2:** `cd apps/android && ./gradlew -q testDebugUnitTest lintDebug assembleDebug`. Expected: PASS.
- [ ] **Step 3:** `git grep -nE "omnipilot|GoogleSignIn|signInWithPassword|GOOGLE_WEB_CLIENT_ID|googleid|androidx\.credentials|RecoveryLink|NewPassword" -- apps/android`. Expected: no output.
- [ ] **Step 4:** `bash scripts/android-gate.sh`. Expected: exit 0.
- [ ] **Step 5:** Commit `refactor(android): remove email, Google and deep-link sign-in`.

### Task 4: Desk sign-in that polls (worker, Sonnet, effort high)

**Files:**
- Create: `onboarding/DeskTicketStore.kt`, `onboarding/DeskSignInModel.kt`, `onboarding/DeskSignInScreen.kt`, and `onboarding/FormatWhen.kt` (move `formatWhen` there unchanged and make it public)
- Delete: `onboarding/DeskPendingScreen.kt`, `test/.../onboarding/DeskPendingScreenTest.kt`
- Modify: `api/Endpoints.kt`; `onboarding/PhoneViewModel.kt`; `onboarding/PhoneScreen.kt`; `shell/AppRoot.kt`; `AppGraph.kt`
- Test: `DeskTicketStoreTest.kt`, `DeskSignInModelTest.kt`, `DeskSignInScreenTest.kt` (new), `PhoneViewModelTest.kt`, `PhoneScreenTest.kt`, `shell/AppRootTest.kt`

**Interfaces:**
- Consumes: `SignInFinisher.finish` (Task 2), `SecretBox` and `FakeSecretBox`.
- Produces:
  - `suspend fun ApiClient.deskSignInOpen(body: DeskSignInBody): DeskSignInOpened`: `POST /auth/desk-sign-in`.
  - `suspend fun ApiClient.deskSignInStatus(body: PickupBody): DeskSignInStatus`: `POST /auth/desk-sign-in/status`.
  - `suspend fun ApiClient.deskSignInWithdraw(body: PickupBody): DeskRequestWithdrawn`: `POST /auth/desk-sign-in/withdraw`.
  - All three use `bearer = false`. Remove `openDeskRequest` and `withdrawDeskRequest`.
  - `@Serializable data class DeskTicket(val pickupToken: String, val reference: String, val phone: String, val expiresAt: String)`. Its `toString()` prints `pickupToken=<redacted>`.
  - `class DeskTicketStore(prefs: SharedPreferences, box: SecretBox)` with `fun load(): DeskTicket?`, `fun save(ticket: DeskTicket)` and `fun clear()`. It writes sealed base64 under the key `desk.ticket.sealed.v1`, in the prefs file `omni.desk`, with `commit()`. A blob that cannot be opened reads as null and is removed.
  - `data class DeskSignInState(val ticket: DeskTicket? = null, val lastPhone: String? = null, val busy: Boolean = false, val reason: String? = null, val error: String? = null, val notice: String? = null)`. `reason`, `error` and `notice` are `errorRef`s.
  - `class DeskSignInModel(api: ApiClient, store: DeskTicketStore, installationId: suspend () -> String, pilotBranchId: String, finisher: SignInFinisher, scope: CoroutineScope)`, which loads the ticket at construction, with:
    - `suspend fun open(phone: String, reason: String? = null): Boolean`;
    - `suspend fun poll()`;
    - `suspend fun useCode()`, which withdraws (best effort) and clears;
    - `fun consumeNotice()`.
  - `PhoneViewModel` gains `desk: DeskSignInModel` and `suspend fun deskInstead()`, which runs only when `deskOffered`.
  - `DeskSignInScreen(model: DeskSignInModel, modifier: Modifier = Modifier)`, with `const val DESK_POLL_MS = 5_000L`.
  - `AppServices` gains the constructor parameter `deskTickets: DeskTicketStore` and `fun desk()`. Tests pass a store over `FakeSecretBox` and in-memory prefs.

`poll()` outcomes:

| Answer | Effect |
|---|---|
| `open` | nothing |
| `approved` with `session` | `finisher.finish(session)`, then `store.clear()` |
| `approved` without a session, or `claimed` | clear; notice `DESK_REQUEST_CLOSED` |
| `declined` | clear; notice `K.DESK_PENDING_DECLINED` |
| `expired` | clear; notice `K.DESK_SIGN_IN_EXPIRED` |
| `withdrawn` | clear; no notice |
| `RATE_LIMITED`, network error, 5xx | keep the ticket; no change |

- [ ] **Step 1: Write the failing tests.**
  - `DeskTicketStoreTest`:
    - `round_trip`.
    - `unopenable_blob_reads_as_none_and_is_removed`.
    - `to_string_redacts_the_token`.
  - `DeskSignInModelTest`:
    - `open_posts_branch_phone_install_and_client_without_bearer_and_saves_the_ticket`.
    - One test for each row of the table.
    - `approved_imports_before_clearing`.
    - `ticket_survives_a_new_model_over_the_same_store`.
    - `use_code_withdraws_and_clears_even_when_withdraw_fails`.
  - `DeskSignInScreenTest`:
    - It shows `desk-reference` and `desk-phone`.
    - It sends a status call after it starts.
    - `desk-use-code` withdraws.
    - The `reason` banner shows the `DESK_SIGN_IN_REQUIRED` text.
  - `PhoneViewModelTest`:
    - `desk_instead_only_after_the_wait`.
    - `desk_sign_in_required_opens_the_desk_with_its_reason`.
  - `PhoneScreenTest`:
    - The desk notice banner shows `deskSignIn.expired`.
  - `AppRootTest`:
    - A stored ticket with no session shows `desk-reference`, not `phone-input`.
- [ ] **Step 2:** Run the onboarding and shell tests. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - Polling runs in `LaunchedEffect(lifecycleOwner) { lifecycleOwner.repeatOnLifecycle(Lifecycle.State.STARTED) { while (true) { model.poll(); delay(DESK_POLL_MS) } } }`. It stops once `ticket` is null.
  - `finish` runs in the app scope, as in Task 2.
  - `AppRoot`: `PhoneSignIn` shows `DeskSignInScreen` while `desk.state.ticket != null`, and `PhoneScreen` otherwise. The desk model is retained under `"PhoneSignIn:desk"`, so `retainOnly` keeps it.
  - `PhoneScreen`:
    - It pre-fills the number from `lastPhone`.
    - It shows `desk.state.notice` as a `BannerTone.Danger` banner (tag `desk-notice`) and consumes it on the next send.
    - It offers `K.PHONE_DESK_INSTEAD` (tag `desk-instead`) when `deskOffered`.
  - `AppGraph` builds `DeskTicketStore(app.getSharedPreferences("omni.desk", MODE_PRIVATE), KeystoreSecretBox())` lazily.
- [ ] **Step 4:** Run the tests. Expected: PASS. Then `bash scripts/android-gate.sh`. Expected: exit 0.
- [ ] **Step 5:** Commit `feat(android): desk sign-in that polls, with the pickup token sealed`.

### Task 5: Staff desk-approval list with the typed reference (worker, Sonnet, effort high)

**Files:**
- Create: `desk/DeskApprovalsModel.kt`, `desk/DeskDecisionModel.kt`, `desk/DeskApprovalsScreen.kt` (package `dev.omni.pilot.desk`)
- Modify: `api/Endpoints.kt`; `home/HomeScreen.kt`; `home/HomeViewModel.kt`; `shell/Tabs.kt`; `shell/AppRoot.kt`
- Test: `test/.../desk/DeskApprovalsModelTest.kt`, `DeskDecisionModelTest.kt`, `DeskApprovalsScreenTest.kt`, `test/.../home/HomeScreenTest.kt`

**Interfaces:**
- Consumes: `formatWhen` (Task 4), `IdempotentCall`, `ActingContext.staff.deskVerify`.
- Produces:
  - `suspend fun ApiClient.deskRequests(branchId: String, role: ActingRole): DeskRequestList`: `GET /branches/{id}/desk-verifications`.
  - `suspend fun ApiClient.approveDeskRequest(branchId: String, role: ActingRole, id: String, body: DeskApproveBody, m: Mutation): DeskDecision`: `POST …/{id}/approve`.
  - `suspend fun ApiClient.declineDeskRequest(branchId: String, role: ActingRole, id: String, m: Mutation): DeskDecision`: `POST …/{id}/decline` with the body `{}`.
  - `data class DeskApprovalsState(val items: List<DeskRequestItem> = emptyList(), val loaded: Boolean = false, val error: String? = null)`.
  - `class DeskApprovalsModel(api: ApiClient, acting: ActingContext)` with `state`, `suspend fun load()` and `suspend fun reload()`.
  - `fun deskName(item: DeskRequestItem, ctx: StringContext): String`, the desktop's `nameOf` (`DeskApprovals.tsx`): two names joined with " / " when they differ, `desk.noName` for a blank one, and `desk.noMatch` when there is neither.
  - `enum class DeskChoice { Approve, Decline }`.
  - `data class DeskDecisionState(val reference: String = "", val busy: Boolean = false, val error: String? = null, val stale: Boolean = false, val done: Boolean = false)`.
  - `class DeskDecisionModel(api: ApiClient, acting: ActingContext, item: DeskRequestItem, choice: DeskChoice, onChanged: suspend () -> Unit, calls: IdempotentCall = IdempotentCall())` with:
    - `fun setReference(raw: String)`, which keeps only `[0-9A-Fa-f]`, upper-cases it and stops at 6 characters;
    - `val canConfirm: Boolean`: false when stale; for approving a `sign_in` request, the reference must have 6 characters; otherwise true;
    - `suspend fun confirm()`.
  - `const val DESK = "desk"` in `Tabs.kt`, with `NavController.openDesk()`. `HomeViewModel.seesDesk` is `acting.staff.deskVerify`. `HomeScreen` gains `onDesk: () -> Unit`.

- [ ] **Step 1: Write the failing tests.**
  - `DeskApprovalsModelTest`:
    - `load_sends_the_acting_role`.
    - `failure_sets_error`.
  - `DeskDecisionModelTest`:
    - `approve_sign_in_sends_both_ids_and_the_typed_reference`: typing `" ab12cd "` sends `"AB12CD"`.
    - `approve_attach_sends_no_reference`.
    - `reference_is_normalized`.
    - `mismatch_keeps_the_dialog_open`: `DESK_REFERENCE_MISMATCH` sets `error`, `stale` stays false, and `onChanged` is not called.
    - `closed_marks_stale_and_reloads`: the same for `DESK_REQUEST_CLOSED` and `VERSION_CONFLICT`.
    - `decline_posts_to_decline`.
    - `retry_after_a_lost_answer_reuses_the_key`.
  - `DeskApprovalsScreenTest`:
    - A sign-in row does not show its reference, and an attach row does.
    - The client tag shows `desk.client.android`.
    - The staff badge shows.
    - Approve is disabled when there is neither a member nor a staff member.
    - The approve dialog of a sign-in request has `desk-reference-input`, and confirm is enabled only at 6 characters.
  - `HomeScreenTest`:
    - `home-desk` shows only with `members.desk_verify`.
- [ ] **Step 2:** Run the desk and home tests. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - Copy the requests list and `DecideModel` patterns, and the `UnlinkDialog` shape for the dialog.
  - Rows show:
    - `deskName`;
    - the phone (`isolate`);
    - `formatWhen(requested_at)`;
    - `K.DESK_STAFF_BADGE` when `staff != null`;
    - for a sign-in request, `K.DESK_CLIENT_ANDROID` or `K.DESK_CLIENT_WINDOWS`;
    - the reference (`isolate`), for an attach request only.
  - The dialog text:
    - approving a sign-in request: `K.DESK_CONFIRM_SIGN_IN` with the field `K.DESK_REFERENCE_FIELD` (LTR);
    - approving an attach request: `K.DESK_CONFIRM_APPROVE`;
    - declining: `K.DESK_CONFIRM_DECLINE`;
    - the confirm button: `K.COMMON_CONTINUE`.
  - The list reloads on resume (`LifecycleResumeEffect`) and after every decision. An empty list shows `K.DESK_EMPTY`.
  - The Home card's title is `K.DESK_TITLE` (tag `home-desk`).
  - `Tabs.kt` maps `DESK` back to the Home tab.
- [ ] **Step 4:** Run the tests. Expected: PASS. Then `bash scripts/android-gate.sh`. Expected: exit 0.
- [ ] **Step 5:** Commit `feat(android): desk approvals with the typed reference`.

### Task 6: Sign out of all devices and the number change (worker, Sonnet, effort high)

**Files:**
- Create: `accounts/AccountSubject.kt`, `accounts/SessionsRevokeModel.kt`, `accounts/SessionsRevokeDialog.kt`, `accounts/RecoveryModel.kt`, `accounts/RecoveryDialog.kt` (package `dev.omni.pilot.accounts`)
- Modify: `api/Endpoints.kt`; `staff/StaffRules.kt`; `staff/StaffViews.kt`; `staff/StaffListModel.kt`; `staff/StaffScreen.kt`; `members/MemberGates.kt`; `members/MemberPageViewModel.kt`; `members/MemberPageScreen.kt` (and `members/PackageWindows.kt` if the windows live there)
- Test: `test/.../accounts/SessionsRevokeModelTest.kt`, `RecoveryModelTest.kt`, `SessionsRevokeDialogTest.kt`, `RecoveryDialogTest.kt`, `test/.../staff/StaffRulesTest.kt`, `StaffScreenTest.kt`, `test/.../members/MemberGatesTest.kt`, `MemberPageScreenTest.kt`

**Interfaces:**
- Consumes: `normalizePhone` (`onboarding/Phone.kt`), `errorRef`, `Feedback.show`, `mayChange` (`StaffListModel.kt:72`) and `acting.staffId`.
- Produces:
  - `suspend fun ApiClient.revokeMemberSessions(branchId: String, role: ActingRole, memberId: String, body: RevokeSessionsBody, m: Mutation): SessionsRevoked`: `POST /branches/{b}/members/{id}/sessions/revoke`.
  - `suspend fun ApiClient.revokeStaffSessions(branchId: String, role: ActingRole, staffId: String, body: RevokeSessionsBody, m: Mutation): SessionsRevoked`: `POST /branches/{b}/staff/{id}/sessions/revoke`.
  - `suspend fun ApiClient.recoverAccount(branchId: String, role: ActingRole, body: RecoveryBody, m: Mutation): RecoveryStarted`: `POST /branches/{b}/recoveries`.
  - `StaffPowers` gains:
    - `revokesMemberSessions` (`members.sessions_revoke`);
    - `revokesStaffSessions` (`staff.sessions_revoke`);
    - `recoversAccounts` (`accounts.recover`).
  - `sealed interface AccountSubject { val id: String; val name: String; data class Member(...) : AccountSubject; data class Staff(...) : AccountSubject }`.
  - `class SessionsRevokeModel(api, acting, subject: AccountSubject, onDone: suspend () -> Unit, calls: IdempotentCall = IdempotentCall())` with `state(reason, busy, error, done)`, `fun setReason(s: String)` and `suspend fun confirm()`. A blank reason gives `K.COMMON_REASON_REQUIRED` and makes no call.
  - `class RecoveryModel(api, acting, subject: AccountSubject, onDone: suspend () -> Unit, calls: IdempotentCall = IdempotentCall())` with `state(phone, idChecked, reason, busy, phoneError, error, done)`, setters, `val canConfirm` (`idChecked` and a non-blank reason) and `suspend fun confirm()`. A number that `normalizePhone` rejects gives `phoneError = "PHONE_INVALID"`. The body sends exactly one of `member_id` and `staff_id`, with `id_checked = true`.
  - `MemberGates` gains `canRevokeSessions` and `canRecover`.

- [ ] **Step 1: Write the failing tests.**
  - `SessionsRevokeModelTest`:
    - `member_revoke_posts_the_reason_to_the_member_path`.
    - `staff_revoke_uses_the_staff_path`.
    - `blank_reason_makes_no_call`.
    - `server_error_stays_in_the_dialog`.
  - `RecoveryModelTest`:
    - `member_body_names_only_the_member`.
    - `staff_body_names_only_the_staff_member`.
    - `local_number_is_normalized`: `050-970-0002` sends `+972509700002`.
    - `invalid_number_sets_phone_error`.
    - `id_check_is_required`.
    - `phone_already_bound_is_shown`.
    - `success_calls_on_done`.
  - `StaffRulesTest`: the three new powers.
  - `StaffScreenTest`:
    - `staff-revoke-sessions` and `staff-recover` show with the permissions on a row the actor outranks.
    - They are hidden on the actor's own row and on a row the actor does not outrank.
  - `MemberPageScreenTest`:
    - `member-revoke-sessions` and `member-recover` show only with their permissions.
- [ ] **Step 2:** Run the accounts, staff and members tests. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - The dialogs copy `UnlinkDialog`:
    - **Revoke dialog:** body `K.SESSIONS_REVOKE_CONFIRM`, reason field `K.STAFF_REASON` and a Danger confirm button `K.SESSIONS_REVOKE`.
    - **Recovery dialog:** title `K.RECOVERY_TITLE`, body `K.RECOVERY_BODY`, the field `K.RECOVERY_NEW_PHONE` (LTR, phone keyboard, starting with `+972`), a checkbox `K.RECOVERY_ID_CHECKED`, the reason field and the confirm button `K.PHONE_CHANGE_NUMBER`.
  - On success:
    - after a revoke: `Feedback.show(K.SESSIONS_REVOKED, name)`;
    - after a number change: `Feedback.show(K.RECOVERY_DONE, name)`, then the member page or the staff list reloads, so the new phone shows.
- [ ] **Step 4:** Run the tests. Expected: PASS. Then `bash scripts/android-gate.sh`. Expected: exit 0.
- [ ] **Step 5:** Commit `feat(android): sign out of all devices and the number change`.

### Task 7: Docs, live check, review and PR (controller)

**Files:**
- Modify: `docs/DECISIONS.md`, `docs/WORKLOG.md`, `docs/STATUS.md`, `docs/pilot/AUTHENTICATION.md` and `FILE_MANIFEST.json`, all with byte-preserving Python edits per `.claude/rules/docs.md`.
- `DECISIONS.md` gets:
  - D387: the form of address is asked once after the first sign-in (Q2 (a)). The source is the user's answer, 2026-11-07.
  - D388: the desk is offered after the code wait, and opened at once on `DESK_SIGN_IN_REQUIRED`. The source is the user's answer, 2026-11-07.
  - An implementation note, "Android phone sign-in rulings", with plan-time rulings 3-8.

- [ ] **Step 1: Live check on the emulator against the local stack.** Run `bash scripts/android-device.sh`, which uses `VERIFY_MODE=dev`: the code is 123456 and nothing is sent. Then check:
  - Phone sign-in with 050-970-0001 reaches Home.
  - The Home desk card opens the list.
  - A desk request opened by `curl` for a synthetic registered member (`POST /auth/desk-sign-in`) is listed without its reference, and approving it with the typed reference gives `approved` on the next status call.
  - Sign-out leads back to the phone screen.

  Record what ran and what did not.
- [ ] **Step 2:** Write the docs. After `git add`, run `node scripts/update-manifest.mjs`. Then `bash scripts/gate.sh` and `bash scripts/android-gate.sh`.
- [ ] **Step 3:** Run the whole-branch review (Opus, fresh context) over `main..HEAD`. Fix Critical and Important findings test-first.
- [ ] **Step 4:** The owner approves the Task 1 strings; apply any changes and regenerate. Then push, open the PR and run `gh pr merge --auto --merge`.

**Left for plan R or later (not P2):**
- the catalog removals;
- `scripts/android-device.sh --new-account`, which disables the old account; with phone sign-in, a disabled account refuses (C6);
- the old `Me` fields;
- the AGENTS.md and CLAUDE.md rewrites;
- notices to a person's other devices.
