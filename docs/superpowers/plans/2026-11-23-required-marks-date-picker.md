# Required Marks and Birth Date Picker Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every required field in both apps carries a red star, the phone app's birth date field gains a three-wheel picker, and two display errors found on the way are fixed.

**Architecture:** Client-only. Each app gets one small "required mark" primitive that its shared field components draw; forms only pass `required`. The picker is a new centred window owned by the birth date field, so the three screens that use the field get it without changes. No API, contract, database or rule changes: the D505 rule changes and the D506 barrier are separate plans.

**Tech Stack:** Kotlin, Jetpack Compose, Material 3, Robolectric (`apps/android`); React DOM, Vitest, Testing Library (`apps/desktop`); `packages/strings`.

**Spec:** `docs/superpowers/specs/2026-11-23-required-marks-date-picker-design.md`, sections 1 and 2 (D503, D504). The star map in section 1 is the list of fields; this plan does not repeat it.

## Global Constraints

- New texts are exactly two, approved as written: `common.requiredField` he `שדה חובה`, en `Required field`; `common.chooseDate` he `בחירת תאריך`, en `Choose a date`. One changed text: `branchEdit.whatsappPhone` he `מספר וואטסאפ`, en `WhatsApp number`. No other new or changed user-facing text. Month names come from the existing `calendar.month.1` to `calendar.month.12`.
- Hebrew is written with the Edit or Write tool, never a shell heredoc.
- Never edit generated files (`apps/android/.../strings/`, `.../api/model/`); regenerate with `npx -y pnpm@12.4.1 strings:kotlin`.
- pnpm runs as `npx -y pnpm@12.4.1`. Gradle runs only through `apps/android/gradlew`. One Gradle run at a time.
- No `supabase db reset`, no `scripts/gate.sh` and no database tests: the local database holds the user's hand-check data.
- Load the `frontend-design` skill before a styling or layout change. Look stays within D143/D144: the star uses the theme's danger colour (`LocalOmniColors.current.danger`; on Windows the token `.field-error` uses); yellow is never text on white.
- A star is drawn only for a field that can be left empty and blocks the send when empty. `required` always comes from the same condition the form already uses to refuse the send, never a second copy of the rule. A disabled, locked or read-only field draws no star.
- Windows keeps its built-in date field; nothing of the picker is paired there (D504).
- Commits: `git add` by path, never `-A`; message from a file with `git commit -F`; never add `docs/research/SLICE_2_UX_RESEARCH.md`.

## Review Focus

1. A long label in a narrow field (English, large font): the star never wraps onto a line of its own. Test in Task 2 (`requiredLabel` joins with a no-break space).
2. A locked name or birth date on the first-sign-in form (D467) shows no star. Tests in Task 2 (disabled field) and Task 5 (the form).
3. The picker on 29 February 2024, year moved to 2023: the day becomes 28. In the current year, months and days after today are not offered. Tests in Task 3.
4. A field holding `31/02/1990`, `12/0` or nothing opens the picker on 1 January 2000 without a crash. Test in Task 3.
5. The picker opened from a window that is already a dialog (register a member): Cancel and system Back close only the picker; the form keeps what was typed. Test in Task 3.
6. One-of-two names: typing in one field removes the other's star; clearing it brings the star back. Tests in Tasks 2 and 6.

---

### Task 1: Texts

**Files:**
- Modify: `packages/strings/src/catalog.he.ts`, `packages/strings/src/catalog.en.ts`
- Regenerate: the Kotlin lookup (`npx -y pnpm@12.4.1 strings:kotlin`)
- Test: `packages/strings/test/strings.test.ts` (existing parity tests)

**Interfaces:**
- Produces: keys `common.requiredField`, `common.chooseDate` (Kotlin `K.COMMON_REQUIRED_FIELD`, `K.COMMON_CHOOSE_DATE`); the new value of `branchEdit.whatsappPhone`.

- [ ] Add the two keys beside `common.choose` in both catalogs and change `branchEdit.whatsappPhone` in both, with the exact values of Global Constraints.
- [ ] Run `npx -y pnpm@12.4.1 strings:kotlin`, then `npx vitest run packages/strings`. Expected: all pass.
- [ ] Find tests in both apps that assert the old WhatsApp label (`(חובה)`, `(required)`) and update them.
- [ ] Commit: `feat: texts for the required mark and the date picker (D503, D504)`.

### Task 2: Android required-mark primitives

**Files:**
- Create: `apps/android/app/src/main/kotlin/dev/omni/pilot/ui/RequiredMark.kt`
- Modify: `ui/TextField.kt`, `ui/OmniDropdown.kt`, `ui/NameFields.kt`, `ui/BirthDateField.kt`, `members/GenderBirthFields.kt`
- Test: `apps/android/app/src/test/kotlin/dev/omni/pilot/ui/RequiredMarkTest.kt` (new), `ui/TextFieldTest.kt`, `ui/OmniDropdownTest.kt`; a test helper in `.../testing/`

**Interfaces:**
- Produces:
  - `fun requiredLabel(label: String, required: Boolean, star: Color, spoken: String): AnnotatedString`: `label` alone when not required; otherwise `label + " *"`, the `*` in `star` and wrapped in a `VerbatimTtsAnnotation(spoken)`.
  - `@Composable fun RequiredLabel(text: String, required: Boolean, modifier: Modifier = Modifier, style: TextStyle = MaterialTheme.typography.titleMedium, color: Color = LocalOmniColors.current.text)`: a heading for a group of chips or a picker row.
  - `enum class NameRule { None, OneOf, Both }`.
  - `OmniTextField(..., required: Boolean = false, trailing: (@Composable () -> Unit)? = null)`: the star when `required && enabled`; `trailing` is the field's trailing icon (Task 3 uses it).
  - `OmniDropdown(..., required: Boolean = false)`: the star when `required && enabled`.
  - `BirthDateField(..., required: Boolean = false)`.
  - `NameFields(..., rule: NameRule = NameRule.None)`: `Both` stars each enabled field; `OneOf` stars an enabled field only while the other field is blank.
  - `GenderBirthFields(..., required: Boolean = false)`: stars the gender heading and the birth date.
  - Test helpers `fun SemanticsNodeInteraction.assertStarred()` and `assertNotStarred()` (the node's text or label ends with `" *"`).

- [ ] Write failing tests: `requiredLabel("שם", true, Color.Red, "שדה חובה")` has text `"שם *"`, one colour span and one `VerbatimTtsAnnotation("שדה חובה")`, both over the `*` only; `required = false` returns `"שם"` with no spans. `OmniTextField(required = true)` is starred; with `enabled = false` it is not. `OmniDropdown(required = true)` is starred. `NameFields(rule = OneOf)`: both starred when both blank; Hebrew holds text: the English field is not starred and the Hebrew one is; `rule = Both`: both starred with both filled; a disabled field never.
- [ ] Run `(cd apps/android && ./gradlew --no-daemon -q testDebugUnitTest --tests 'dev.omni.pilot.ui.*')`. Expected: the new tests fail to compile or fail.
- [ ] Implement. The spoken text is `str(K.COMMON_REQUIRED_FIELD)`. The label keeps the screen's direction as today.
- [ ] Run the same command. Expected: pass.
- [ ] Commit: `feat(android): the required mark on the shared fields (D503)`.

### Task 3: Android birth date picker, and the certificate row

**Files:**
- Create: `apps/android/app/src/main/kotlin/dev/omni/pilot/ui/BirthDatePicker.kt`
- Modify: `ui/BirthDateField.kt`; `onboarding/DetailsFormScreen.kt:221-231` (certificate rows)
- Test: `ui/BirthDatePickerTest.kt` (new, pure), `ui/BirthDatePickerComposeTest.kt` (new), `ui/BirthDateFieldComposeTest.kt`, the existing tests of `members/RegisterMemberDialog` and of `onboarding/DetailsFormScreen`

**Interfaces:**
- Consumes: `OmniTextField(trailing = ...)` from Task 2; `OmniDialog`; `AppIcons.CalendarBlank`; `JerusalemTime.today()`; `birthDateToIso` and the field's own input path.
- Produces:
  - `const val BIRTH_MIN_YEAR = 1900`; `val BIRTH_PICKER_START: LocalDate = LocalDate.of(2000, 1, 1)`.
  - `fun pickerStart(fieldValue: String, today: LocalDate): LocalDate`: the field's date when it is a real date from 1900-01-01 to `today`, else `BIRTH_PICKER_START`.
  - `fun pickerMonths(year: Int, today: LocalDate): IntRange` and `fun pickerDays(year: Int, month: Int, today: LocalDate): IntRange`: what the wheels offer; nothing after `today`.
  - `fun pickerMove(current: LocalDate, year: Int, month: Int, day: Int, today: LocalDate): LocalDate`: the nearest offered date (a month or day out of range becomes the last one offered).
  - `@Composable fun BirthDatePickerDialog(start: LocalDate, today: LocalDate, onChoose: (LocalDate) -> Unit, onDismiss: () -> Unit)`.
  - Tags: `birth-date-pick` (the calendar button), `birth-picker` (the window), `birth-wheel-day`, `birth-wheel-month`, `birth-wheel-year`, `birth-picker-choose`, `birth-picker-cancel`, `details-certificate-title-<i>`.

- [ ] Write failing pure tests: `pickerStart("17/05/1990", today)` is 1990-05-17; `pickerStart("31/02/1990", today)`, `pickerStart("12/0", today)`, `pickerStart("", today)` and a date after `today` give 2000-01-01; `pickerDays(2024, 2, today)` is `1..29` and `pickerDays(2023, 2, today)` is `1..28`; with `today` 2026-11-23, `pickerMonths(2026, today)` is `1..11` and `pickerDays(2026, 11, today)` is `1..23`; `pickerMove(2024-02-29, 2023, 2, 29, today)` is 2023-02-28; `pickerMove(2000-12-31, 2026, 12, 31, today)` is 2026-11-23.
- [ ] Write failing Compose tests: the field shows the calendar button with content description `str(K.COMMON_CHOOSE_DATE)`; pressing it opens `birth-picker` titled `details.birthDate`; scrolling the wheels to 17, May, 1990 and pressing `birth-picker-choose` gives the field `17/05/1990` through `onValueChange` exactly as typing `17051990` does, and the window closes; `birth-picker-cancel` and system Back close it with the field unchanged; a disabled field's button does nothing; typing still works with the button present. In the register-member dialog: open the picker, press Back: the picker closes, the dialog and its typed phone stay.
- [ ] Write the failing layout test for the certificate row: with one certificate titled `כושר` on the first-sign-in form, the node `details-certificate-title-0` is wider than it is tall.
- [ ] Run `(cd apps/android && ./gradlew --no-daemon -q testDebugUnitTest --tests 'dev.omni.pilot.ui.*' --tests 'dev.omni.pilot.onboarding.*' --tests 'dev.omni.pilot.members.*')`. Expected: the new tests fail.
- [ ] Implement the picker. Three wheels in the order day, month, year, following the screen's direction; each is a snapping list showing the selected row centred between dimmed neighbours; tapping a row selects it; each wheel states its selected value to a screen reader. Month rows read `str("calendar.month.$n")`; days and years are digits (isolated in a right-to-left screen). Buttons: `common.cancel` (quiet) and `common.choose`. The field owns the open state and `today = JerusalemTime.today()`.
- [ ] Fix the certificate row: the thumbnail and the title share a row (the title `weight(1f)`), and the Remove button sits in its own row under them, as `branch/edit/CertificateList.kt:112-135` does. Check `upload/Sources.kt:138` and `branch/edit/GalleryEditScreen.kt:128-140` for the same squeeze and report what you find without changing them unless a test shows the fault.
- [ ] Run the same command. Expected: pass.
- [ ] Commit: `feat(android): a wheel picker for the birth date (D504); the certificate name keeps its row`.

### Task 4: Android stars on every form, and the tour name error

**Files:**
- Modify (the forms of the star map): `onboarding/DetailsFormScreen.kt`, `members/RegisterMemberDialog.kt`, `members/EditNamesDialog.kt`, `members/ClientNumberDialog.kt`, `members/ActivityDialog.kt`, `members/MembershipExpiryDialog.kt`, `members/ExtendExpiryDialog.kt`, `members/AssignDialog.kt`, `members/ProviderChips.kt`, `members/UnlinkDialog.kt`, `members/AddPackageDialog.kt`, `members/FreeWorkoutDialog.kt`, `members/SeriesFormScreen.kt`, `members/StopSeriesDialog.kt`, `staff/StaffViews.kt`, `accounts/RecoveryDialog.kt`, `accounts/SessionsRevokeDialog.kt`, `sales/PriceViews.kt`, `appointments/staff/BookingScreen.kt`, `appointments/staff/MemberSearch.kt`, `appointments/detail/MoveScreen.kt`, `appointments/detail/CancelDialog.kt`, `appointments/detail/DurationDialog.kt`, `tours/TourBookScreen.kt`, `tours/TourDetailScreen.kt`, `branch/edit/BranchInfoEditScreen.kt`, `branch/edit/LocationEditScreen.kt`, `branch/edit/CardEditScreen.kt`, `branch/edit/CertificateAddScreen.kt`, `branch/edit/CertificateList.kt`, `branch/edit/VisibilityScreen.kt`, and the partner-link picker
- Not changed (no star): `onboarding/PhoneScreen.kt`, the code screen, `desk/DeskApprovalsScreen.kt`, `requests/RequestViews.kt`, `account/MyDetailsSection.kt`, `branch/edit/SocialLinksEditor.kt`
- Test: each form's existing test file under `apps/android/app/src/test/kotlin/dev/omni/pilot/`

**Interfaces:**
- Consumes: everything Task 2 produces.

- [ ] For each row of the spec's star map, add to that form's existing test: every listed field `assertStarred()` under the row's condition, and one unlisted field of the same form `assertNotStarred()`. For conditional rows test both sides (series reason for a manager and for a trainer; add package with and without a trainer; a locked name on the first-sign-in form). First-sign-in form: member `NameRule.OneOf`, staff `NameRule.Both`; staff email and home address starred, member email not.
- [ ] Change the two tour tests of an empty guest name to expect `str(K.DETAILS_REQUIRED)`.
- [ ] Run `(cd apps/android && ./gradlew --no-daemon -q testDebugUnitTest)`. Expected: the new assertions fail.
- [ ] Pass `required` (or `rule`, or use `RequiredLabel` for chip groups and picker rows) in each form. In `tours/TourBookScreen.kt:92` and `tours/TourDetailScreen.kt:205` the empty-name error becomes `K.DETAILS_REQUIRED`; the cancel reason line (`TourDetailScreen.kt:182`) keeps its text.
- [ ] Run `bash scripts/android-gate.sh`. Expected: `android: <n> tests passed`, lint and the drift checks ok.
- [ ] Commit: `feat(android): a red star on required fields in every form (D503)`.

### Task 5: Windows required-mark primitives

**Files:**
- Create: `apps/desktop/src/renderer/ui/RequiredMark.tsx`
- Modify: `ui/TextField.tsx`, `ui/TextArea.tsx`, `ui/NameFields.tsx`, `ui/GenderBirthFields.tsx`, `ui/ui.css`
- Test: `apps/desktop/test/renderer/ui/requiredMark.test.tsx` (new); a helper in `apps/desktop/test/renderer/helpers.tsx`

**Interfaces:**
- Produces:
  - `export function RequiredMark()`: `<span class="field-required" aria-hidden="true">*</span>` followed by a visually hidden span holding `t('common.requiredField')`.
  - `TextField` takes `required?: boolean`: draws `<RequiredMark />` inside its label when `required` and the input is neither `disabled` nor `readOnly`. It does not put the HTML `required` attribute on the input (no browser validation bubble).
  - `TextArea`: the same mark when `required` and not disabled; its `required` and `aria-required` attributes stay as they are.
  - `NameFields` takes `rule?: 'none' | 'oneOf' | 'both'` (default `'none'`), with the Task 2 meaning.
  - `GenderBirthFields` takes `required?: boolean`: marks the gender group's label and the birth date label.
  - Test helpers `expectStarred(control: HTMLElement)` and `expectNotStarred(control: HTMLElement)`: the control's label holds a `.field-required` element.

- [ ] Write failing tests: a required `TextField` label holds one `*` with `aria-hidden="true"` and the hidden text `שדה חובה`, and the input has no `required` attribute; a disabled or read-only one holds no mark; a required `TextArea` holds the mark; `NameFields rule="oneOf"`: both marked when empty, only the Hebrew one after typing in Hebrew, both again after clearing; `rule="both"` marks both when filled.
- [ ] Run `npx -y pnpm@12.4.1 --filter @omni/desktop test -- test/renderer/ui`. Expected: fail.
- [ ] Implement. `.field-required` takes the colour `.field-error` uses and a small inline-start margin; add a `.visually-hidden` rule if the stylesheets have none.
- [ ] Run the same command. Expected: pass.
- [ ] Commit: `feat(desktop): the required mark on the shared fields (D503)`.

### Task 6: Windows stars on every form

**Files:**
- Modify (the forms of the star map): `auth/DetailsForm.tsx`, `members/RegisterMemberDialog.tsx`, `members/EditNamesDialog.tsx`, `members/ClientNumberDialog.tsx`, `members/ActivityDialog.tsx`, `members/MembershipExpiryDialog.tsx`, `members/ExtendExpiryDialog.tsx`, `members/ReassignDialog.tsx`, `members/UnlinkDialog.tsx`, `members/AddPackageDialog.tsx`, `members/FreeWorkoutDialog.tsx`, `members/SeriesDialog.tsx`, `staff/StaffWindow.tsx`, `sales/PriceWindow.tsx`, `appointments/ChoiceSelect.tsx` and the booking form that uses it, `appointments/RescheduleDialog.tsx`, `appointments/ConsultantDialog.tsx`, `appointments/CancelDialog.tsx`, `appointments/DurationDialog.tsx`, `tours/GuestFields.tsx` and the tour dialogs, `tours/CancelTourDialog.tsx`, `branch/BranchInfoDialog.tsx`, `branch/LocationDialog.tsx`, `branch/CardEditorDialog.tsx`, `branch/CertificateEditor.tsx`, `branch/VisibilityDialog.tsx`, and the partner-link and stop-series dialogs
- Not changed (no star): `auth/PhoneSignIn.tsx`, the code, PIN and reference screens, `desk/DeskApprovals.tsx`, `requests/DecideDialog.tsx`, `account/MyDetails.tsx`, `branch/SocialLinksField.tsx`, `branch/GalleryDialog.tsx`, `calendar/ProviderFilter.tsx`
- Test: each form's existing test file under `apps/desktop/test/renderer/`

**Interfaces:**
- Consumes: everything Task 5 produces.

- [ ] For each row of the spec's star map, add to that form's existing test: every listed field `expectStarred`, one unlisted field `expectNotStarred`, and both sides of each conditional row, as in Task 4. The phone-app-only rows (change phone, sign out of all devices) have no Windows form.
- [ ] Run `npx -y pnpm@12.4.1 test:desktop`. Expected: the new assertions fail.
- [ ] Pass `required` or `rule`, or place `<RequiredMark />` after the label text of a `select`, a chip group or a file field. Where a `TextArea` already has `required`, check the mark's condition equals the form's own rule.
- [ ] Read the certificate rows of `auth/DetailsForm.tsx` and their CSS: if a long remove button can squeeze the name, give the name the row's free width; report either way.
- [ ] Run `npx -y pnpm@12.4.1 typecheck` and `npx -y pnpm@12.4.1 test:desktop`. Expected: `typecheck` exits 0; all desktop tests pass.
- [ ] Commit: `feat(desktop): a red star on required fields in every form (D503)`.

### Task 7: Records and checks

**Files:**
- Modify: `docs/WORKLOG.md` (append, `docs/COLLABORATION.md` format), `docs/STATUS.md` (one line), `FILE_MANIFEST.json` (through `node scripts/update-manifest.mjs`)

- [ ] Run `bash "$TEMP/omni-meta/hc/ci-nodb.sh"` and `bash scripts/android-gate.sh`; quote the result lines in the handoff.
- [ ] Append the handoff with a byte-preserving script: changed files, D503/D504 as user decisions, the checks actually run, what was not paired (the picker, by D504; the two phone-app-only dialogs have no Windows form), next action (the D505 rules plan, then the D506 barrier).
- [ ] Commit: `docs: D503-D504 handoff`.
