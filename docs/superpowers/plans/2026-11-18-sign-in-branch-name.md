# Sign-in screens without branch links, branch name on the remembered card — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The signed-out screens stop pointing at one branch, and the remembered card names the person's branch (D456).

**Architecture:** The phone's sign-in and waiting screens lose the branch details button (and the public branch page behind it) and the branch WhatsApp button; Windows' sign-in and waiting screens lose the WhatsApp button. The line under the number field points to reception instead. The remembered entry on the phone and each remembered tile on Windows also keep the pilot branch's Hebrew and English names, read from the public branch details (`GET /branches/{id}/public`), and show the one in the screen's language under the person's name.

**Tech Stack:** Kotlin, Compose, Robolectric (`apps/android`); Electron, React, Vitest (`apps/desktop`); `packages/strings`.

**Spec:** the user's answers of 2026-11-18, recorded as D456 in `docs/DECISIONS.md` (task 1). Builds on D455 and plan `2026-11-18-android-change-list-6.md`.

## Global Constraints

- Copy comes from `packages/strings` only; after a catalog change run `npx -y pnpm@12.4.1 strings:kotlin` (never edit `Generated.kt`).
- `phone.neutral` becomes, verbatim — he: `אם המספר רשום אצלנו, נשלח אליו קוד. לא קיבלת? ניתן לפנות לקבלה בסניף.`; en: `If the number is registered with us, we'll send it a code. Didn't get one? Ask at reception in your branch.`
- The branch name shows on every remembered card and tile, members and staff, under the name and above the number, in muted text, one line with an ellipsis. The language is the screen's: Hebrew shows `name_he`, English `name_en`; a blank name falls back to the other; both blank shows no line.
- The branch is the pilot branch (`BuildInfo.pilotBranchId` / `config.pilotBranchId`), and only for an account with a role there (`rolesAt` not empty).
- A failed branch read never clears a stored branch name and never touches sign-in; the next `/me` answer (phone) or the next profile read (Windows) tries again.
- Entries and records written before this change (no branch fields) load as before, with no branch line.
- Pairing (D431): every removal and the branch line are done on both apps where the screen exists. The phone's branch details button has no Windows counterpart.
- Yellow is never text on white; reuse the existing muted text colour.

## Review Focus

1. An L19 entry from before this change (sealed blob without branch fields) opens and shows the card without a branch line, then gains it after the next `/me` (task 2, `oldEntryWithoutBranchLoads`).
2. A Windows remembered record without branch fields is not dropped by the record check (task 3, `a record without branch names still loads`).
3. Offline at start: the branch read fails, the stored branch name stays, and the next `/me` reads again (task 2, `aFailedBranchReadKeepsTheStoredNameAndTriesAgain`).
4. A long branch name at a 1.3 font scale stays on one line and the × stays inside the card (task 2, `a long branch name keeps the forget button inside the card`).
5. Another account signing in replaces the entry with no branch until its own read lands (task 2, `anotherAccountStartsWithoutABranch`).

---

### Task 1: Copy, decision and plan (session owner)

**Files:** `packages/strings/src/catalog.he.ts`, `catalog.en.ts` (`phone.neutral`), `apps/android/.../strings/Generated.kt` (regenerated), `docs/DECISIONS.md` (D456 row after D455, implementation notes), this plan.

- [ ] **Step 1:** change `phone.neutral` in both catalogs to the Global Constraints text (keep the he comment, add "reception wording D456").
- [ ] **Step 2:** `npx -y pnpm@12.4.1 strings:kotlin`; `npx -y pnpm@12.4.1 --filter @omni/strings test` passes.
- [ ] **Step 3:** D456 row: source "User, 2026-11-18 (AskUserQuestion)" with the answers verbatim; decision text: both removals on both screens and both apps, the new line, the branch line on every remembered card and tile; supersedes D093's branch WhatsApp link for an unlisted number and extends D455's card.
- [ ] **Step 4:** commit (`git add`, `node scripts/update-manifest.mjs`, `git add FILE_MANIFEST.json`, `git commit -F`).

Tasks 2 and 3 run in parallel, one worker each: they share no file. Neither touches `packages/strings` (task 4 deletes the unused keys) and neither commits (the session owner does).

### Task 2: Android — no branch links, branch on the card (worker)

**Files** (under `apps/android/app/src/main/kotlin/dev/omni/pilot/` and the matching `src/test/...`):
- Remove: `onboarding/PhoneScreen.kt` (the `whatsapp` and `branch-open` buttons, the `onOpenBranch` parameter), `onboarding/PhoneViewModel.kt` (`whatsappUrl`, `loadBranchLink`), `onboarding/PendingScreen.kt` (the `whatsapp` and `branch-open` buttons, `onOpenBranch`; `branch_whatsapp_url` is no longer read), `shell/AppRoot.kt` (`showPublicBranch`, `PublicBranch`, the `loadBranchLink` effect); delete `branch/PublicBranchScreen.kt` and its test if nothing else uses them (keep `services.branch()` if the in-app branch page uses it).
- Card: `auth/RememberedAccount.kt`, `onboarding/RememberedAccountKeeper.kt`, new `onboarding/RememberedBranch.kt`, `onboarding/RememberedCard.kt`, `AppGraph.kt`.
- Tests: `PhoneScreenTest`, `PendingScreenTest`, `PhoneViewModelTest`, `RememberedAccountStoreTest` (wherever the store tests live), `RememberedAccountKeeperTest`, new `RememberedBranchTest`; `MemberFixtures` only if it stops compiling.

**Interfaces:**
- `data class BranchName(val he: String, val en: String)`; `fun BranchName.shownIn(lang: Lang): String?` — the screen's language, a blank one falls back to the other, both blank null.
- `RememberedAccount` gains `val branch: BranchName? = null` (last parameter); equality includes it; `toString` stays redacted. The sealed blob gains optional `branchHe`, `branchEn`; a blob without them opens with `branch == null`.
- `RememberedAccountStore.setBranch(accountId: String, branch: BranchName?)`, in both stores: ignored unless `accountId` is the remembered one (as `setPhoto`). `remember()` for another account drops the branch with the photo; for the same account it keeps it.
- `sealed interface BranchAnswer { data class Found(val name: BranchName) : BranchAnswer; data object Failed : BranchAnswer }`; `fun interface RememberedBranchSource { suspend fun fetch(branchId: String): BranchAnswer }`; `class ApiRememberedBranchSource(private val api: ApiClient)` calls `api.publicBranch(branchId)` and maps `name_he`, `name_en`; any exception except cancellation is `Failed`.
- `RememberedAccountKeeper(gate, store, photos, branches: RememberedBranchSource, storedRole, pilotBranchId, scope, sessionEnded)`: after `remember()` and the `sessionEnded()` check, an answer with any role at the pilot branch (`rolesAt` not empty, members included) reads the branch once per process per account (its own mark set, cleared on `Failed` or an exception, pruned like the photo mark); an answer with no role there calls `setBranch(id, null)`. A `Found` that lands after another account was remembered is ignored by the store and clears the mark.
- `RememberedCard` shows `account.branch?.shownIn(LocalStrings.current.lang)` between the name and the number: tag `remembered-branch`, the card's existing muted text colour, `maxLines = 1`, `TextOverflow.Ellipsis`; no node when null. Load the `frontend-design` skill before the layout change.

- [ ] **Step 1: failing tests.** Screens: `the sign-in screen offers no branch links` (no node tagged `whatsapp` or `branch-open`, with a remembered card and without); `the waiting screen offers no branch links` (an admission answer with an https `branch_whatsapp_url`). Store: `branchSurvivesANewStore`, `oldEntryWithoutBranchLoads`, `anotherAccountStartsWithoutABranch`, `setBranchForAnotherAccountIsIgnored`. Keeper: `aMemberGetsTheBranchName`, `aStaffMemberGetsTheBranchName`, `anAnswerWithoutARoleThereDropsTheBranch`, `aFailedBranchReadKeepsTheStoredNameAndTriesAgain` (Failed then Found over two answers: the stored name stays after the first, the source is called twice), `theBranchIsReadOncePerProcess`, `noBranchReadWhileTheSessionHasEnded`. Source (HTTP setup of `RememberedPhotoTest`): `the public branch gives both names`, `a 500 gives Failed`. Card: `the card shows the branch under the name` (he shows `name_he`, en shows `name_en`, the branch node sits below the name and above the number), `a card without a branch shows no branch line`, `a long branch name keeps the forget button inside the card` (1.3 font scale; the × bounds lie inside the card bounds). Run them and see them fail.
- [ ] **Step 2:** implement; `AppGraph` passes `ApiRememberedBranchSource(api)`; delete the old tests that asserted the removed buttons.
- [ ] **Step 3:** `bash "$TEMP/omni-meta/atest.sh" <worktree> 'dev.omni.pilot.onboarding.*' 'dev.omni.pilot.auth.*' 'dev.omni.pilot.shell.*'` passes, then `bash scripts/android-gate.sh` exits 0.

### Task 3: Windows — no WhatsApp link, branch on the tile (worker)

**Files** (under `apps/desktop/`):
- Remove: the WhatsApp link from `src/renderer/auth/PhoneSignIn.tsx` and `src/renderer/auth/Pending.tsx`; delete `src/renderer/auth/useBranchWhatsApp.ts` and `test/renderer/auth/branchWhatsApp.test.tsx`.
- Tile: `src/shared/bridge.ts`, `src/main/remembered.ts`, `src/main/auth.ts`, `src/renderer/auth/Remembered.tsx` and its stylesheet; tests beside the existing remembered-store, auth and `Remembered` tests.

**Interfaces:**
- `RememberedUser` gains `branchNameHe: string | null; branchNameEn: string | null`. The record check accepts a stored record without them (both null).
- `RememberedProfile` gains optional `branchNameHe?: string | null; branchNameEn?: string | null`. `upsert`: `undefined` keeps what the record holds for that account; a value or `null` replaces it. A new account starts with both null.
- `profileOf(s)` returns the branch names too: with a role at `config.pilotBranchId`, `s.api.publicBranch(config.pilotBranchId)` gives `name_he` / `name_en` (blank becomes null); a read that throws gives `undefined` for both and does not change `complete`; no role gives null for both. `stored()` passes them through.
- `Remembered.tsx`: a `remembered-branch` line under `remembered-name`, in the screen's language (`branchNameHe` for Hebrew, `branchNameEn` for English), a missing one falls back to the other, both missing no element; `dir="auto"`, the muted text colour, one line with an ellipsis inside the tile width. Load the `frontend-design` skill before the CSS.

- [ ] **Step 1: failing tests:** `the sign-in screen has no WhatsApp link` and `the waiting screen has no WhatsApp link` (the public branch read would answer an https link; no `a[href^="https://wa.me"]`, `a[href*="whatsapp"]`); `a record without branch names still loads`; `upsert without branch names keeps the stored ones`; `the profile carries both branch names`; `a failed branch read keeps the tile's branch`; `no role at the branch clears the branch`; `the tile shows the branch in the screen's language`; `a tile without a branch shows no branch line`. Run them and see them fail.
- [ ] **Step 2:** implement; delete the old tests that asserted the link.
- [ ] **Step 3:** `npx -y pnpm@12.4.1 test:desktop` and `npx -y pnpm@12.4.1 typecheck` pass (if Electron fails to load: `node node_modules/.pnpm/electron@45.1.0_supports-color@8.1.1/node_modules/electron/install.js`).

### Task 4: Unused keys, checks, hand look, documents (session owner)

- [ ] Delete `branch.open` and `pending.whatsapp` from both catalogs once `grep -rn` over `apps/` and `packages/` finds no use, run `strings:kotlin`.
- [ ] `bash scripts/android-gate.sh` exit 0; `test:desktop`, `typecheck`, strings tests pass.
- [ ] Emulator: signed out with a remembered staff and a member account (card with the branch line, no branch buttons, the new line); the waiting screen without buttons. Windows: a remembered tile with the branch line, sign-in without the WhatsApp button.
- [ ] Documents: AGENTS.md (the D093 line about the branch WhatsApp link), D456 notes, STATUS line, WORKLOG entry, docs that describe the signed-out branch link (`docs/pilot/AUTHENTICATION.md`, `docs/AUTH_AND_PILOT.md`, screen journey docs: grep `WhatsApp` near sign-in/pending) updated to D456.
- [ ] Commit, PR, pre-merge review, local CI comment, ask the user how it merges.
