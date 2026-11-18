# Android change list, part 6 (L19) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The phone's sign-in screen remembers the last account that signed in: it opens on a card with that person's name, number and (staff) photo, and a tap sends the WhatsApp code to that number (L19).

**Architecture:** Android only; no server, contract or database change. A sealed one-entry store (`RememberedAccountStore`) is kept current from `/me` by a keeper that the app graph starts once; the keeper also keeps a small copy of the staff card photo. `PhoneScreen` shows a card view in place of the number field when an entry exists. Windows already remembers up to four people with a PIN (D379), so nothing is paired (D431).

**Tech Stack:** Kotlin, Jetpack Compose Material 3, supabase-kt session plumbing, OkHttp, Robolectric; `packages/strings`.

**Spec:** row L19 of [2026-11-11-android-change-list.md](2026-11-11-android-change-list.md) and the user's answers of 2026-11-18 (AskUserQuestion), recorded as D455 in `docs/DECISIONS.md`. D377 (a new WhatsApp code after every sign-out), D379, D412 (Android's back does the job), D439 (numbers shown as 050-970-0001), D441-D444 (names), D452 and D453 (the signed-out look and legal line) are the earlier rules this builds on.

## Global Constraints

- The user's answers, 2026-11-18: "Name card, tap sends code (Recommended)"; "Only the last one (Recommended)"; "An × on the card (Recommended)"; the three new strings "Approve as written (Recommended)".
- A WhatsApp code is still needed for every sign-in (D377 stays). No PIN on the phone, and no new request: the card's tap calls the existing `PhoneViewModel.send` with the stored number.
- One account per phone. Signing out keeps the entry. A session the server ends (`SESSION_REVOKED`, `UNAUTHENTICATED`, a refused refresh: a manager's revoke or 90 days unused) forgets it (changed after the PR 137 review, user 2026-11-18). Otherwise only the card's × forgets it, after a confirmation. Another account that signs in replaces it.
- Copy, approved by the user 2026-11-18. New keys: `auth.remembered.forgetPhone`: "הסרת {name} מהטלפון הזה" / "Remove {name} from this phone"; `auth.remembered.forgetPhoneTitle`: "להסיר את {name} מהטלפון הזה?" / "Remove {name} from this phone?"; `auth.remembered.forgetPhoneBody`: "השם והמספר יוסרו מהטלפון הזה. בכניסה הבאה יהיה צורך להקליד את מספר הטלפון." / "The name and number are removed from this phone. The next sign-in will need the phone number typed in." Reused: `auth.remembered.heading` ("כניסה מהירה"), `auth.remembered.pick` ("כניסה כ-{name}", the card's label for a screen reader), `signIn.phoneInstead`, `auth.remembered.forgetConfirm`, `common.cancel`. No other new copy.
- `{name}` is the remembered name, or the formatted number (`formatPhone`, D439) when there is none.
- The entry is sealed with `KeystoreSecretBox` in its own preferences file; nothing about it is logged.
- `frontend-design` skill before the card's styling; GymBro default colours (D452) apply because this is a signed-out screen; Hebrew RTL and English LTR; dark mode charcoal (D424); a 1.3 font scale on a 360 dp wide screen must not clip the name or push the × off the card; touch targets at least 48 dp.
- Generated files are never edited by hand: `npx -y pnpm@12.4.1 strings:kotlin` after a catalog change.
- Workers do not commit, push or touch `docs/`; the session owner commits after running the checks.
- Docs keep their line endings (byte-preserving script); after `git add`, `node scripts/update-manifest.mjs`, then `git add FILE_MANIFEST.json`.

## Behaviour

**What is kept:** `accountId`, `phoneE164` (`/me`'s `verified_phone_e164`), `name` (the name Settings shows: `displayNameFor(me, pilotBranchId, resolveActingRole(rolesAt(me, pilotBranchId), storedRole))`, null when blank or unknown) and `photo` (JPEG bytes, longest side at most 256 px, or null). Every `/me` answer with a verified number updates it: another account replaces the entry and its photo; the same account updates number and name and keeps its photo. An answer without a verified number changes nothing.

**Photo:** only for an account with a `staff_id` at the pilot branch. Once per app process per account, after the first `/me` answer for it, the keeper reads `/me/card` (acting as the first staff role in `rolesAt`), downloads `photo.small_url ?: photo.url` with the credential-free storage client, and stores a JPEG (quality 85, longest side at most 256 px). A card without a photo removes the stored one; a failure keeps it and the next `/me` answer reads again; a `/me` answer without a staff role there removes it (PR 137 review). A photo answer for an account that is no longer the remembered one is dropped.

**Card view** (the number step when an entry exists and the person has not chosen the number field), top to bottom: the name `GymBro`; the heading `auth.remembered.heading` (a heading for screen readers); the session-ended and desk notices when present; the card; the error banner (`phoneError` or `error`) and the wait countdown when present; a quiet button `signIn.phoneInstead` that shows the number view; the legal line (D453). The help group stays at the bottom as today.

**The card:** one full-width surface. At the start, the photo in a 56 dp circle, or the initials avatar of the name, or a person icon when there is no name. Then the name on the first line and the formatted number on the second; without a name, the number is the only line. The name ends with an ellipsis when too long. At the end, an × (48 dp target, label `auth.remembered.forgetPhone`). A tap anywhere else sends the code to `phoneE164`, exactly as "Send code" would (`onNoticeSeen`, `desk.consumeNotice`, `send`). The card is disabled while a request runs or the wait counts down; the × is disabled while a request runs.

**Forget:** the × opens a dialog: title `auth.remembered.forgetPhoneTitle`, text `auth.remembered.forgetPhoneBody`, confirm `auth.remembered.forgetConfirm`, dismiss `common.cancel`. Confirm forgets the entry and the number view shows; cancel leaves the card.

**Number view and back:** "כניסה עם מספר טלפון" shows today's number step with the field at "+972". With an entry, Android's back on the number view returns to the card; without one, back leaves the app as today. On the code step back returns to the view it came from. The screen starts in the number view instead of the card when the desk model has a `lastPhone` that differs from the remembered number (a closed reception request for another number).

## Review Focus

- A remembered entry that cannot be opened (the Keystore key gone after a restore, a changed blob): the number view, no crash; the blob stays until the next sign-in replaces it (PR 137 review: a passing Keystore failure must not lose it).
- Another number signs in on a phone that remembers someone: the card never shows the new name with the old photo, and a slow photo download for the old account cannot land on the new entry.
- Android's back: from the number view to the card; from the code step to the view it came from; with no entry the number step still leaves the app; back while a code is checked still waits (D412).
- A tap on the card during the resend wait or while a send runs sends nothing; a rate-limit answer shows the countdown under the card.
- A long Hebrew name, an English name in Hebrew mode, no name, a 1.3 font scale at 360 dp: the name ellipsizes, the number reads left to right, the × stays inside the card and reachable.

---

### Task 1: decision and strings (session owner)

**Files:**
- Modify: `docs/DECISIONS.md` (row D455, an implementation-notes bullet), `packages/strings/src/catalog.he.ts`, `packages/strings/src/catalog.en.ts`, `apps/android/app/src/main/kotlin/dev/omni/pilot/strings/Generated.kt` (generated)

- [ ] **Step 1:** Add the three keys after `auth.remembered.forgetConfirm` in both catalogs, text as in Global Constraints.
- [ ] **Step 2:** Run `npx -y pnpm@12.4.1 strings:kotlin` and `npx -y pnpm@12.4.1 --filter @omni/strings test`. Expected: the generator writes `AUTH_REMEMBERED_FORGET_PHONE`, `AUTH_REMEMBERED_FORGET_PHONE_TITLE`, `AUTH_REMEMBERED_FORGET_PHONE_BODY`; tests pass.
- [ ] **Step 3:** D455 in `docs/DECISIONS.md` (byte-preserving), then commit.

### Task 2 (Android, worker): the remembered-account store and keeper

**Files:**
- Create: `apps/android/app/src/main/kotlin/dev/omni/pilot/auth/RememberedAccount.kt`
- Create: `apps/android/app/src/main/kotlin/dev/omni/pilot/onboarding/RememberedAccountKeeper.kt`
- Create: `apps/android/app/src/main/kotlin/dev/omni/pilot/onboarding/RememberedPhoto.kt`
- Modify: `apps/android/app/src/main/kotlin/dev/omni/pilot/AppGraph.kt`, `apps/android/app/src/main/kotlin/dev/omni/pilot/shell/AppRoot.kt` (`AppServices`)
- Test: `apps/android/app/src/test/kotlin/dev/omni/pilot/auth/RememberedAccountStoreTest.kt`, `apps/android/app/src/test/kotlin/dev/omni/pilot/onboarding/RememberedAccountKeeperTest.kt`

**Interfaces (produces):**
```kotlin
// auth/RememberedAccount.kt
class RememberedAccount(val accountId: String, val phoneE164: String, val name: String?, val photo: ByteArray?) // equals/hashCode compare photo by content
interface RememberedAccountStore {
    val account: StateFlow<RememberedAccount?>
    suspend fun remember(accountId: String, phoneE164: String, name: String?) // another account replaces (photo dropped); same account keeps photo
    suspend fun setPhoto(accountId: String, jpeg: ByteArray?) // ignored unless accountId is remembered; null removes the photo
    suspend fun forget()
}
class SealedRememberedAccountStore(prefs: SharedPreferences, box: SecretBox) : RememberedAccountStore // key "remembered.sealed.v1"; reads once, synchronously, in the constructor (the screen must not flash the number view); an unopenable blob reads as null and is removed
class InMemoryRememberedAccountStore(initial: RememberedAccount? = null) : RememberedAccountStore

// onboarding/RememberedPhoto.kt
sealed interface PhotoAnswer { class Found(val jpeg: ByteArray) : PhotoAnswer; data object None : PhotoAnswer; data object Failed : PhotoAnswer }
fun interface RememberedPhotoSource { suspend fun fetch(branchId: String, role: ActingRole): PhotoAnswer }
class ApiRememberedPhotoSource(api: ApiClient, http: OkHttpClient) : RememberedPhotoSource // myCard; download limit as RemoteImages; decode sampled, scale to <= 256 px, JPEG 85; any exception (not cancellation) is Failed

// onboarding/RememberedAccountKeeper.kt
class RememberedAccountKeeper(
    gate: StateFlow<GateState>, store: RememberedAccountStore, photos: RememberedPhotoSource,
    storedRole: suspend () -> ActingRole?, pilotBranchId: String, scope: CoroutineScope,
) { fun start() } // idempotent
```
`AppServices` gets `val remembered: RememberedAccountStore = InMemoryRememberedAccountStore()`. `AppGraph` builds `SealedRememberedAccountStore(app.getSharedPreferences("omni.remembered", MODE_PRIVATE), KeystoreSecretBox())`, passes it to `AppServices`, and starts one keeper (with `ApiRememberedPhotoSource(api, <the storage OkHttpClient>)` and the stored acting role from `Prefs`) where the graph is first used, not from a screen.

- [ ] **Step 1: Store tests** (`RememberedAccountStoreTest`, Robolectric, `FakeSecretBox`): `rememberedEntrySurvivesANewStore`; `anotherAccountReplacesAndDropsThePhoto`; `sameAccountKeepsPhotoAndUpdatesNameAndNumber`; `photoForAnotherAccountIsIgnored`; `forgetRemovesTheEntryForANewStoreToo`; `unopenableBlobReadsAsNothingAndIsRemoved` (a box that throws on open; afterwards `prefs.contains("remembered.sealed.v1")` is false); `equalityComparesPhotoBytes`.
- [ ] **Step 2: Keeper tests** (`RememberedAccountKeeperTest`, a `MutableStateFlow<GateState>`, `InMemoryRememberedAccountStore`, a counting fake `RememberedPhotoSource`): `meWithVerifiedPhoneIsRemembered` (account id, phone, the Settings name); `meWithoutVerifiedPhoneChangesNothing`; `signedOutStateKeepsTheEntry` (me becomes null); `staffPhotoFetchedOncePerAccount` (two `/me` answers, one fetch); `memberGetsNoFetch`; `noneRemovesTheStoredPhoto`; `failedKeepsTheStoredPhoto`; `lateAnswerForPreviousAccountIsDropped` (the fake suspends for account A, account B signs in, A's answer is Found: B has no photo).
- [ ] **Step 3:** Run them; expected FAIL (types missing).
- [ ] **Step 4:** Implement the interfaces above and the wiring.
- [ ] **Step 5:** `bash "$TEMP/omni-meta/atest.sh" <worktree> 'dev.omni.pilot.auth.RememberedAccountStoreTest' 'dev.omni.pilot.onboarding.RememberedAccountKeeperTest'`; expected all pass, gradle exit 0.

### Task 3 (Android, worker): the card on the sign-in screen

**Files:**
- Create: `apps/android/app/src/main/kotlin/dev/omni/pilot/onboarding/RememberedCard.kt`
- Modify: `apps/android/app/src/main/kotlin/dev/omni/pilot/onboarding/PhoneScreen.kt`, `apps/android/app/src/main/kotlin/dev/omni/pilot/shell/AppRoot.kt` (the `GateRoute.PhoneSignIn` branch)
- Test: `apps/android/app/src/test/kotlin/dev/omni/pilot/onboarding/PhoneScreenTest.kt`

**Interfaces:**
- Consumes: `RememberedAccount`, `RememberedAccountStore.account`, `RememberedAccountStore.forget()` (Task 2); `Avatar(name, size)` (`branch/TeamList.kt`); `OmniDialog`; `formatPhone`; `LegalLine`.
- Produces: `PhoneScreen(vm, sessionEnded, onNoticeSeen, onOpenBranch, modifier, remembered: RememberedAccount? = null, onForgetRemembered: suspend () -> Unit = {})`; `RememberedCard(account: RememberedAccount, enabled: Boolean, forgetEnabled: Boolean, onPick: () -> Unit, onForget: () -> Unit, modifier: Modifier = Modifier)`. Test tags: `remembered-card`, `remembered-forget`, `use-number`; the dialog's buttons `forget-confirm` and `forget-cancel`.

- [ ] **Step 1: Tests** in `PhoneScreenTest` (Hebrew unless named): `rememberedShowsTheCardAndNoField` (heading "כניסה מהירה", the name, "050-970-0001", no `phone-input`, the legal line); `cardTapSendsTheCodeToTheRememberedNumber` (the fake API receives `phone_e164` `+972509700001`, then `code-sent-to` shows); `backFromCodeReturnsToTheCard`; `useNumberShowsTheFieldAndBackReturnsToTheCard` (field text "+972"); `backFromCodeAfterUseNumberReturnsToTheField`; `forgetConfirmClearsAndShowsTheField`; `forgetCancelKeepsTheCard`; `noNameShowsTheNumberOnce`; `sessionEndedNoticeShowsAboveTheCard`; `cardIsDisabledDuringTheWait`; `deskLastPhoneForAnotherNumberStartsInTheField`; `englishCardIsLeftToRight` (English: "Quick sign-in", label "Sign in as {name}").
- [ ] **Step 2:** Run; expected FAIL.
- [ ] **Step 3:** Load `frontend-design`; build `RememberedCard` and the card view in `PhoneScreen` as in Behaviour (a `rememberSaveable` flag for "number view chosen", the back handler covering the number view when an entry exists). `AppRoot` collects `services.remembered.account` and passes it with `onForgetRemembered = services.remembered::forget`.
- [ ] **Step 4:** `bash "$TEMP/omni-meta/atest.sh" <worktree> 'dev.omni.pilot.onboarding.*'`; expected all pass.

### Task 4: checks, a look by hand, documents (session owner)

- [ ] **Step 1:** `bash scripts/android-gate.sh`; expected "android: tests ok" and lint clean.
- [ ] **Step 2:** On the emulator `omni_pixel` with the dev build: sign in as the manager (050-970-0001), sign out, see the card with the staff photo; tap it and sign in with the code; × then cancel and confirm; Hebrew and English, light and dark; screenshots for the user.
- [ ] **Step 3:** L19 row in the change-list plan, `docs/STATUS.md` line, `docs/WORKLOG.md` entry (Windows not paired: it already remembers people, D379); commit; PR with the pre-merge review.
