# Issue #213: the register window brings the first field in error into view

> **Status, 2026-11-30: done** (PR #234). The review fix pass moved `FieldTarget` to `ui/` and made a duplicate phone focus "Open existing" on both apps.

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** When Continue (or a refused registration) finds a field in error in the register member window, the window scrolls to the first such field in the order the fields show and focuses it when it is an input, on the phone and, where the same gap exists, on Windows.

**Architecture:** Android reuses constraint 18's `FieldTarget` (`apps/android/app/src/main/kotlin/dev/omni/pilot/members/FieldTarget.kt`, moved to `ui/FieldTarget.kt` by the review fix pass), as `ActivityDialog`, `AddPackageDialog`, `SeriesFormScreen`, `CardEditScreen` and `BranchInfoEditScreen` do: a `focusTick` in the state that grows on each press that finds an error, a target on each field, and a `LaunchedEffect(focusTick)` that reveals the first field in error. The shared `NameFields` gains optional targets for its four parts. Windows follows the same rule in its own register window only if that window can hide a field in error.

**Tech Stack:** Kotlin, Jetpack Compose, Robolectric (`apps/android`); React DOM, Vitest (`apps/desktop`).

**Spec:** issue #213 (found in the pre-merge review of #212, S29), constraint 18, D431.

## Global Constraints

- No string, contract, API or migration change.
- The order of reveal is the order on screen: Hebrew first name, Hebrew last name, English first name, English last name, phone, client number, birth date, email.
- Reveal and focus happen only on a press that found an error, never while typing and never on open: a Continue with an error; a refused registration, whether it returns to the form with a field error (`PHONE_INVALID`, `CLIENT_NUMBER_INVALID`, `CLIENT_NUMBER_TAKEN`) or stays on the confirmation with its banner; and, on Android, a failed activation after a saved registration.
- As built after the reviews: a duplicate phone (`PHONE_ALREADY_REGISTERED`) brings "Open existing" into view on both apps and focuses it (on Android only while a keyboard is in use, since Compose gives a button the focus only then), because that button is the way on and its words say why. Other banner-only errors (`PHONE_IS_STAFF` on Android, any other `error`) reveal the banner at the top, as `CardEditScreen` does with `bannerAt`, and focus no field, because the banner is the only line that explains them.
- `NameFields`' other callers keep working unchanged: the new parameter is optional.

## Review Focus

1. The error is in a top field (Hebrew first name) while the window is scrolled to the bottom: the window scrolls up to it and the keyboard focuses it.
2. Two fields are in error (a name part and the email): the first on screen wins.
3. A second Continue with the same error reveals again (the tick grows; it is not a one-shot).
4. The server refuses with `CLIENT_NUMBER_TAKEN` after Confirm: the form returns and the client number is revealed.
5. Opening the window, typing, and Back from the confirmation reveal nothing.

---

### Task 1: Android

**Files:**
- Modify: `apps/android/app/src/main/kotlin/dev/omni/pilot/members/RegisterMemberModel.kt` (`focusTick` in `RegisterMemberState`; `next()` and `registerFailed()` grow it when they set a field error or a banner error)
- Modify: `apps/android/app/src/main/kotlin/dev/omni/pilot/members/RegisterMemberDialog.kt` (targets and the `LaunchedEffect`)
- Modify: `apps/android/app/src/main/kotlin/dev/omni/pilot/ui/NameFields.kt` (an optional `targets: ((NamePart) -> FieldTarget)? = null`, applied with `Modifier.fieldTarget(target, focusable = true)` on each part's field)
- Modify, if the birth field's target needs it: `apps/android/app/src/main/kotlin/dev/omni/pilot/members/GenderBirthFields.kt`
- Test: `apps/android/app/src/test/kotlin/dev/omni/pilot/members/RegisterMemberModelTest.kt`, `RegisterMemberDialogTest.kt`

- [x] **Step 1: Failing model tests:** `focusTick` grows on a Continue with an error and again on a second one; stays on a clean Continue (which opens the confirmation), on typing and on `back()`; grows on `registerFailed` with `CLIENT_NUMBER_TAKEN` and with `PHONE_IS_STAFF`.
- [x] **Step 2: Failing window tests at 360 x 640 dp** (as the other constraint-18 tests size their window): for each field kind (a name part, the phone, the client number, the birth date, the email), scroll to the bottom, press Continue with only that field wrong, and assert the field is displayed and, for an input, focused. Plus Review Focus 2 (first on screen wins).
- [x] **Step 3: Implement**, then run the two test classes, then the Android gate `bash scripts/android-gate.sh` (from the repo root). Report the exact counts.

### Task 2: Windows (D431)

**Files:** `apps/desktop/src/renderer/members/RegisterMemberDialog.tsx` and its test, only if needed.

- [x] **Step 1: Check** whether the Windows register window can hide a field in error when Continue (or a refused registration) finds one: does its body scroll at the app's smallest window size, and does Continue already focus the first field in error?
- [x] **Step 2: If it can hide one,** focus the first field in error in screen order (focus scrolls it into view) on each such press, with Vitest tests for Review Focus 1-5. If it cannot, change nothing and say why.
- [x] **Step 3: Run** `npx -y pnpm@12.4.1 --filter @omni/desktop test` and the desktop typecheck; report the exact counts.
