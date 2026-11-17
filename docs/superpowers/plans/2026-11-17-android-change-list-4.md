# Android change list, part 4 (L17) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The new-appointment form starts with an "appointment type" dropdown that includes Tour, and a staff dropdown under it that lists only the staff who give the chosen type (L17), in the Android app and the Windows app.

**Architecture:** No server change. The type comes first and decides the staff list; today the staff member comes first and decides the types. Each app keeps its two existing forms (the booking form and the new-tour form) and their view models; both forms show the same type field at the top, and choosing Tour in the booking form (or another type in the tour form) swaps one form for the other: by replacing the route on Android, by a small wrapper that mounts one dialog or the other on Windows. One reusable dropdown per app.

**Tech Stack:** Kotlin, Jetpack Compose Material 3 (BOM 2026.09.00), Robolectric; TypeScript, React DOM, Vitest; `packages/strings`.

**Spec:** row L17 of [2026-11-11-android-change-list.md](2026-11-11-android-change-list.md) and the user's answers of 2026-11-17 (AskUserQuestion), recorded as D449 and D450 in `docs/DECISIONS.md`.

## Global Constraints

- Every staff role gets the two dropdowns (D449). Tour is a type for a role that may book tours: `tours.manage_own` or `tours.manage` (D450). A role that only sees tours gets no Tour entry, and neither does a form opened for a member (review of PR 133).
- Field labels, approved by the user 2026-11-17: `appointments.typeLabel` "סוג התור" / "Appointment type"; `appointments.staffLabel` "איש צוות" / "Staff member"; `common.choose` "בחירה" / "Choose" (shown in a dropdown with nothing chosen). The Tour entry reads `tours.label` ("סיור" / "Tour"). No other new copy; an existing key is reused or the element has no text.
- No change to who may book what, to the API, the contract or the database. Each app keeps the rule it has today for which staff a role may book on; only the order of choosing changes.
- The calendar's own provider row (Android chips, Windows select) does not change.
- `frontend-design` skill before styling; D143/D144 colours (yellow is never text on white), dark mode charcoal (D424), Hebrew RTL and English LTR.
- Generated files are never edited by hand: `npx -y pnpm@12.4.1 strings:kotlin` after a catalog change.
- Workers do not commit, push or touch `docs/`; the session owner commits after running the checks.
- Docs keep their line endings (byte-preserving script); after `git add`, `node scripts/update-manifest.mjs`, then `git add FILE_MANIFEST.json`.

## Behaviour (both apps)

**Types listed**, in this order: trainer sessions, couples sessions, consultant meetings (inside a kind by Hebrew name, then id), then Tour. Only enabled types of the kinds the role may book: a trainer the two workout kinds; a consultant all three; a role with the workouts permission the two workout kinds; a role with the consultant-meetings permission that kind.

**Staff listed** for the chosen type: for a workout kind the staff with an enabled trainer profile at the branch, for a consultant meeting those with an enabled consultant profile, cut down by the app's existing per-role rule (on Android a consultant's meetings are only on their own calendar). For Tour, the branch's tour givers, for a role that books any tour. A person with both profiles is listed under both kinds.

**Start state** (D449):

1. Opened with a staff member (a tap on an empty calendar time): that staff member, and the type the app gives that calendar today (a consultant-only provider, or on Android a consultant's own calendar: the first consultant meeting; otherwise the first trainer session, never couples).
2. Opened with a member (the member page's Book button): the member's assigned trainer with the first trainer session when this role may book that; otherwise the member's assigned consultant with the first consultant meeting when this role may book that; otherwise both empty. The member stays chosen and is applied as soon as the type and staff fit them.
3. Opened for a tour (the calendar's tours entry, Home's New tour card, the desk's tour button): type Tour, and the receptionist of that entry when there is one.
4. Otherwise (the + or "New appointment" button): both empty. The staff dropdown is disabled until a type is chosen. The member search, the credit line and the times appear once both are chosen.

**Fixed values:** a field whose list has exactly one entry shows that entry as chosen and fixed (no menu). A trainer has no staff field (always themselves); a receptionist has none on Tour (always themselves).

**Changing the type:** the staff member stays when they also give the new type; otherwise the staff field becomes the only candidate, or empty. The chosen time is dropped and the member is dropped or put back as today.

**Tour and back:** choosing Tour replaces the booking form with the new-tour form on the same day; choosing another type in the tour form replaces it with the booking form on that type and day. Back (or closing) leaves the form in one step from either. Text typed in the form that was left is not kept.

**The tour form:** type field first, then the staff field (the giver, with the busy mark it has today; label `appointments.staffLabel`), then name, phone, day and time. For a role that picks the giver, Book is disabled until one is chosen.

## Review Focus

- A person with a trainer profile and a consultant profile: listed under both kinds, kept when the type changes between them, and the booking sends the chosen type (today a manager cannot book a meeting on such a person from the phone).
- Tour, then a session type, then Tour again, then Back: one step returns to where the form was opened; no second copy of either form is left under it.
- A second `load()` (rotation, coming back to the screen) with nothing chosen yet must not fill, wipe or re-read anything; with choices made it keeps them.
- The type changed after a member and a time were chosen: no booking can be sent with the old staff member or the old time.
- A type nobody gives at this branch: the staff field is disabled and empty, nothing below it shows, nothing crashes.
- A long staff or type name (80 characters), a large font, Hebrew and English: the field keeps one line with an ellipsis and the menu stays inside the screen.
- A screen reader hears the label, the chosen value and that it is a dropdown; the disabled staff field says it is disabled.
- The appointment types cannot be read while the tour form is open (offline): the tour form still works, with Tour as a fixed type.

---

### Task 1: decisions and strings

**Files:** `docs/DECISIONS.md` (rows D449, D450), `packages/strings/src/catalog.he.ts`, `packages/strings/src/catalog.en.ts`, generated `apps/android/app/src/main/kotlin/dev/omni/pilot/strings/Generated.kt`.

**Interfaces:** produces the keys `appointments.typeLabel`, `appointments.staffLabel`, `common.choose` (Kotlin `K.APPOINTMENTS_TYPE_LABEL`, `K.APPOINTMENTS_STAFF_LABEL`, `K.COMMON_CHOOSE`).

- [ ] Add rows D449 and D450 with the user's answers as the source.
- [ ] Add the three keys to both catalogs with the values of Global Constraints; run `npx -y pnpm@12.4.1 strings:kotlin`.
- [ ] Run `npx -y pnpm@12.4.1 --filter @omni/strings test`; expected: all pass.
- [ ] Commit `feat(strings): labels for the type and staff dropdowns (D449)`.

### Task 2 (Android): the dropdowns in the booking form and the tour form

**Files:**
- Create `apps/android/app/src/main/kotlin/dev/omni/pilot/ui/OmniDropdown.kt`, test `apps/android/app/src/test/kotlin/dev/omni/pilot/ui/OmniDropdownTest.kt`.
- Create `.../appointments/staff/BookingChoices.kt`, test `.../appointments/staff/BookingChoicesTest.kt`.
- Modify `.../appointments/staff/BookingViewModel.kt`, `BookingScreen.kt`, `StaffCalendarScreen.kt` (the + button), `.../tours/TourBookViewModel.kt`, `TourBookScreen.kt`, `.../shell/Tabs.kt`, `AppRoot.kt` if the factories need it; their tests (`BookingViewModelTest`, `BookingScreenTest`, `TourBookTest`, `StaffCalendarToursTest`, `TabStackNavigationTest`, `testing/ComposeHelpers.kt`).
- `ProviderPicker.kt` keeps `ProviderPicker` for the calendar; the booking form stops calling it.

**Interfaces:**
- `data class DropdownOption(val id: String, val text: String, val note: String? = null)`
- `@Composable fun OmniDropdown(label: String, options: List<DropdownOption>, selected: String?, onPick: (String) -> Unit, tag: String, modifier: Modifier = Modifier, enabled: Boolean = true)`. The field has test tag `tag`, each menu entry `"$tag-$id"`. Nothing chosen shows `K.COMMON_CHOOSE`. One option that is the chosen one: fixed, no menu. `note` is shown after the text of a menu entry (the busy mark). Built on Material 3's exposed dropdown menu with a read-only field that matches `OmniTextField`; check the installed API with context7 before using it.
- `const val TOUR_TYPE_ID = "tour"`
- `fun bookableTypes(types: List<AppointmentType>, role: ActingRole, powers: StaffPowers): List<AppointmentType>`: the "Types listed" rule without Tour.
- `fun offersTour(powers: StaffPowers): Boolean = powers.booksOwnTours || powers.booksAnyTour`
- `fun providersForType(type: AppointmentType?, role: ActingRole, choices: List<Provider>, ownStaffId: String?, branchId: String): List<Provider>`: `choices` is the result of today's `providerChoices`; null type gives an empty list.
- `BookArgs` gains `type: String? = null` (a type id to start on); `provider` stays nullable. `BookingState.types` is every bookable type, `BookingState.providers` the staff for the chosen type; `type` and `provider` may both be null after a successful load.
- `BookingScreen(vm, onDone, onTour: (LocalDate?) -> Unit, modifier)`; tags `book-type`, `book-type-<id>`, `book-type-tour`, `book-staff`, `book-staff-<id>`.
- `TourBookViewModel` reads the appointment types beside the givers (a failed read leaves Tour alone and shows no error); `TourBookState` gains `types: List<AppointmentType>`. `TourBookScreen(vm, onDone, onType: (typeId: String, day: LocalDate) -> Unit, modifier)`; tags `book-type` and `tour-giver`, `tour-giver-<id>`.
- Routes: `BOOK` gains `&type={type}`; `bookRoute(day: LocalDate?, start: String?, provider: String?, type: String? = null)`. The form swap navigates with `popUpTo` the form being left, inclusive, and ignores a second press while the first is settling.
- The calendar's + button in provider mode opens the form with the day only; a tap on an empty time keeps passing the provider.

**Steps:**

- [ ] `OmniDropdownTest`: `nothing_chosen_shows_choose`; `a_pick_calls_back_with_the_id_and_closes`; `one_option_is_fixed_and_opens_no_menu`; `disabled_opens_no_menu`; `a_note_is_shown_on_its_entry`; `the_field_says_its_label_and_value` (semantics). Run `bash "$TEMP/omni-meta/atest.sh" <repo> OmniDropdownTest`: fails to compile, then passes after `OmniDropdown.kt`.
- [ ] `BookingChoicesTest`: `a_manager_gets_sessions_couples_then_meetings`; `a_meetings_only_role_gets_meetings`; `a_trainer_gets_no_meetings`; `disabled_types_are_left_out`; `a_person_with_both_profiles_is_under_both_kinds`; `a_consultant_books_meetings_only_on_themselves`; `no_type_gives_no_staff`; `tour_is_offered_only_with_a_tour_booking_power`. Then `BookingChoices.kt`.
- [ ] `BookingViewModelTest`, new cases: `opened_blank_leaves_type_and_staff_empty_and_reads_no_times`; `a_single_type_is_chosen_alone`; `choosing_a_type_lists_only_its_staff`; `a_single_candidate_is_chosen_alone`; `a_type_change_keeps_staff_who_give_both_and_clears_the_rest`; `a_type_change_drops_the_chosen_time`; `opened_on_a_consultant_only_provider_starts_on_a_meeting`; `opened_on_a_trainer_starts_on_a_session_not_couples`; `a_member_with_a_trainer_fills_both`; `a_member_nobody_fits_stays_and_is_applied_after_the_choices`; `the_type_argument_starts_on_that_type`; `a_second_load_with_nothing_chosen_changes_nothing`. Existing cases follow the new start state (name each one whose expectation changed in the report). Then the view model.
- [ ] `BookingScreenTest`: `staff_is_disabled_until_a_type_is_chosen`; `a_trainer_sees_no_staff_field`; `tour_is_listed_for_a_receptionist_and_not_for_a_consultant`; `choosing_tour_calls_onTour_with_the_day`; `nothing_below_the_dropdowns_before_both_are_chosen`. Then the screen.
- [ ] `TourBookTest`: `the_type_field_shows_tour`; `choosing_another_type_calls_onType`; `types_that_cannot_be_read_leave_tour_fixed`; `a_manager_picks_the_giver_from_the_dropdown_with_the_busy_mark`; `book_is_disabled_until_a_giver_is_chosen`; `a_receptionist_sees_no_staff_field`. Then the tour form.
- [ ] Navigation: `the_plus_button_opens_a_blank_form`; `an_empty_time_opens_the_form_on_that_provider`; `tour_and_back_and_tour_then_back_leaves_the_form_in_one_step`. Then `Tabs.kt` and `StaffCalendarScreen.kt`.
- [ ] `bash scripts/android-gate.sh`; expected: BUILD SUCCESSFUL and the three drift checks clean.

### Task 3 (Windows): the same in the booking dialog and the tour dialog

**Files:**
- Create `apps/desktop/src/renderer/appointments/NewAppointmentDialog.tsx` and `apps/desktop/src/renderer/appointments/choices.ts`; tests `apps/desktop/test/renderer/appointments/newAppointment.test.tsx`, `choices.test.ts`.
- Modify `appointments/BookDialog.tsx`, `tours/TourDialog.tsx`, `appointments/appointments.css`, and the three places that open them: `calendar/CalendarPage.tsx`, `desk/DeskPage.tsx`, `members/MemberPane.tsx`; their tests (`book.test.tsx`, `bookFixtures.tsx`, `finalFixes.test.tsx`, `gates.test.tsx`, `consultantReread.test.tsx`, `slot.tz.test.tsx`, `tours/tours.test.tsx`).

**Interfaces:**
- `choices.ts`: `sortTypes(types: readonly AppointmentType[]): AppointmentType[]` (the listed order); `staffForType(type: AppointmentType | null, providers: readonly Provider[]): Provider[]`; `offersTour(staff: StaffPowers): boolean`; `startChoice(input: { types; providers; role; ownStaffId; initialProviderId?; member?; typeId? }): { typeId: string | null; providerId: string | null }` (the Start state rule).
- `NewAppointmentDialog(props)`: the props of `BookDialog` plus `start?: 'book' | 'tour'`, `tourGiverId?: string`, `onTourDone`, `onTourConflict` as `TourDialog` takes them. It mounts `BookDialog` or the new-tour `TourDialog` and swaps them. The three pages open this instead of the two dialogs for a new appointment or a new tour; moving a tour still opens `TourDialog` directly.
- `BookDialog` gains `initialTypeId?: string`, `tourOffered: boolean`, `onTour: (date: PlainDate | undefined) => void`. The type field is a labelled `<select data-testid="book-type">` whose first entry is the disabled placeholder `common.choose` and whose last is Tour (`value="tour"`) when offered; the staff field `<select data-testid="book-staff">`, disabled until a type is chosen. A single entry renders as text, as the dialog does today for one type.
- `TourDialog` in new-tour mode gains `types?: AppointmentType[]` and `onType?: (typeId: string) => void`: the same type field on top showing Tour, and the giver select directly under it with the label `appointments.staffLabel`; Book stays disabled until a giver is chosen for a role that picks one. Move mode is unchanged.
- The selects reuse the dialog's existing field look (the giver select of `TourDialog`).

**Steps:**

- [ ] `choices.test.ts`: `sessions_couples_then_meetings_by_hebrew_name`; `a_person_with_both_profiles_is_under_both_kinds`; `no_type_gives_no_staff`; `an_empty_time_of_a_consultant_only_column_starts_a_meeting`; `a_member_with_a_trainer_starts_on_a_session_with_them`; `a_member_with_only_a_consultant_starts_on_a_meeting_with_them`; `nothing_known_starts_empty`; `a_single_type_is_chosen_alone`. Then `choices.ts`.
- [ ] `book.test.tsx`, new cases: `the_new_appointment_button_opens_with_both_selects_empty`; `staff_is_disabled_until_a_type_is_chosen`; `choosing_a_type_lists_only_its_staff`; `a_type_change_keeps_staff_who_give_both_and_clears_the_rest`; `a_type_change_drops_the_chosen_time`; `member_search_and_times_appear_after_both_are_chosen`; `a_preset_member_name_is_shown_before_the_choices`; `a_trainer_sees_no_staff_select`. Existing cases follow the new start state (name each one whose expectation changed in the report). Then `BookDialog.tsx`.
- [ ] `newAppointment.test.tsx`: `tour_is_listed_for_a_receptionist_and_not_for_a_consultant`; `choosing_tour_shows_the_tour_form_on_the_same_day`; `choosing_a_session_in_the_tour_form_shows_the_booking_form_on_it`; `closing_from_either_closes_the_dialog_once`; `a_tour_start_opens_on_tour_with_the_named_giver`. `tours.test.tsx`: `book_is_disabled_until_a_giver_is_chosen`; `the_giver_select_is_under_the_type_field`. Then the wrapper, `TourDialog.tsx` and the three pages.
- [ ] `npx -y pnpm@12.4.1 --filter @omni/desktop test` and `npx -y pnpm@12.4.1 --filter @omni/desktop typecheck` (use the package's own script names); expected: all pass, no type errors.

### Task 4: checks, leftovers, documents

- [ ] Remove `appointments.chooseType` from both catalogs if neither app reads it any more; `strings:kotlin`; strings tests.
- [ ] `bash "$TEMP/omni-meta/checks3.sh" <repo>` (the TypeScript checks), `bash scripts/android-gate.sh`, the desktop end-to-end tests if they open the booking dialog.
- [ ] Look at both forms on the emulator and in the Windows app (light, dark, Hebrew, English) and fix what is off.
- [ ] Row L17 of the list, `docs/STATUS.md`, `docs/WORKLOG.md`; commit; PR.
