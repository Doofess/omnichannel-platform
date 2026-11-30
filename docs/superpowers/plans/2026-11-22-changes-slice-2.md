# Changes slice 2 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the user's second batch of changes (36 items, November 22, 2026) one item at a time on Android and Windows. This revision of the plan covers W1 (the WhatsApp logo on the send-code buttons) and S01 (round pencil edit buttons, which also covers S23).

**Architecture:** UI only for W1 and S01: no API, contract, migration or string change. Android adds one shared `EditButton` on top of the existing `OmniIconButton`, and gives `OmniButton` a one-colour mark. Windows adds the same `EditButton` and gives `Button` the same mark. Each screen then swaps its edit button for the pencil, under the same permission check and with the same test tag.

**Tech Stack:** Kotlin, Jetpack Compose, Robolectric (`apps/android`); React DOM, electron-vite, Vitest (`apps/desktop`).

**Spec:** the user's file `changes slice 2.md` (OneDrive, read only because the user named it) and the user's answers recorded below. The decisions go in `docs/DECISIONS.md` as D495 (W1) and D496 (S01).

## How slice 2 is worked

The user's words: "you must make sure to work on this file task by task and to grill me in order to get more accurate results", and "YOU MUST TAKE EVERY UX/UI AND FRONTEND TASKS VERY SERIOUSLY AND RESEARCH EXAMPLES FROM WORLD LEADING COMPANIES IN THE FEILD".

For each item, in the file's order:
1. Read the screens and code involved.
2. Ask the open questions through AskUserQuestion. Put the recommended option first and back it with research where the item is UX.
3. Record the answers as a D-number.
4. Build it on Android and on Windows (D431).
5. The user checks it on the emulator and on Windows before the next item.

A PR goes up every few items. Later items get their tasks added here when they are reached.

| # | Item (short) | State |
|---|---|---|
| W1 | WhatsApp logo on "Send code" / "Send again", button colour unchanged (user's message, 2026-11-22) | built (D495), confirmed by the user on the emulator and Windows, 2026-11-22 |
| W2 | A refused code send explains the wait: the same number again within its minute, and Android's other waits (user's hand check, 2026-11-22) | built (D497), confirmed by the user on the emulator and Windows, 2026-11-22 |
| W3 | "I got the code" on the already-sent number step returns to the code already sent, while it is valid (user's hand check, 2026-11-22) | built (D498), confirmed by the user on the emulator and Windows, 2026-11-22 |
| S01 | Edit buttons become a round yellow pencil | built (D496), confirmed by the user on the emulator and Windows, 2026-11-22 |
| S02 | Branch manager and above disable or re-enable a staff account (disabled: no sign-in at all); new accounts start enabled | D499 built on `feat/staff-branch-access` (plan `2026-11-22-staff-branch-access.md`), waiting for the user's check; the per-branch number pools of D500 get their own plan after it; D500 built on `feat/phone-pools-per-branch` (plan `2026-11-22-phone-pools-per-branch.md`), waiting for the user's check |
| S03 | Staff in several branches: choose the branch at sign-in; sign-ins and revocations kept per branch | built (D502 for the per-branch sign-out, D509 for the chooser, server and apps); the hand check waits for the end of the file |
| S04 | Staff: date they started working in the chain | built (D510); the hand check waits for the end of the file |
| S05 | Staff card: round photo on the other side, tenure after the role, instead of the four buttons | built (D511); the hand check waits for the end of the file |
| S06 | Expandable staff card: photo, edit pencil, read-only fields; vice manager and above edit | built (D512, PR #201); the hand check waits for the end of the file |
| S07 | Edit mode: Save and Cancel at the bottom (Android back = Cancel); a new phone gets a WhatsApp code, "unverified" until confirmed | built (D513, with D516, PR #204); the hand check waits for the end of the file |
| S08 | An icon per role in staff lists and menus | built (D514); the hand check waits for the end of the file |
| S09 | Weekly grid: taller hours so tours are not thin lines | built (D517, plan `2026-11-26-taller-hours.md`): 144 dp an hour in Week and Day in both apps, no icon on tours; the hand check waits for the end of the file |
| S10 | Sales: "from" and "to" date pickers on one row instead of previous/next month | built (D518, plan `2026-11-26-sales-date-range.md`): From and To date fields on one row in both apps, a calendar window in the phone app, a month cut by the range says its days; the hand check waits for the end of the file |
| S11 | English mode: Hebrew left in elements that are not names | built (D519): typed reasons and notes stay as written and take their own direction in both apps; the demo data is in both languages; the device-language parts (Android system windows, Windows date calendars) are decided at the hand check, which waits for the end of the file |
| S12 | "Workout" becomes "Session" everywhere; "חינם" becomes "מתנה" (the #48 copy question) | built (D520): English copy says "session" in the catalog, the errors and the notices ("Free session"; "session credit" where one is returned); Hebrew already said "אימון מתנה" |
| S13 | Title Case in every title | built (D521): titles and headings in Title Case by Apple's rule in both apps and the notices; buttons, labels and messages stay; sentence and question titles stay as written |
| S14 | Manager home: shorter request cards, round ✓ / ✗ | built (D522): round ✓ and ✗ beside the name, one grey line for who asked and the session, decided requests as one row that opens the request; both apps |
| S15 | Saving the branch edit screen returns to the branch page | done (D524): the flow already did this and stays; a navigation test pins it; the emulator check is part of the hand check |
| S16 | Phone fields accept 05X-XXX-XXXX as well as +972 | built (D527): every phone field in both apps shows the dashes as you type, the reader checks the length by the first digit and takes pasted numbers, and sign-in starts empty with a grey example; the emulator and Windows check is part of the hand check |
| S17 | Unread count badge on the notifications tab | built (D529, plan `2026-11-27-activity-and-side-menu.md`): a red count on the Activity tab, where notifications and requests are one list; Windows' badge turns red too; the hand check waits for the end of the file |
| S18 | Customer-service number opens a WhatsApp chat | built (D531, plan `2026-11-27-customer-service-whatsapp.md`): a green WhatsApp button with the same words and number on both apps' branch page, the branch's own button says "Message the branch", and a member's side menu opens the same chat; the hand check waits for the end of the file |
| S19 | Manager's appointment detail screen: rework; "session 7 of 48" instead of "from a package" | built (D532): the detail in grouped sections in both apps, the colour as a dot on the title row, staff see "אימון 7 מתוך 48 בחבילה" with the package's usage and expiry, numbered in booking order |
| S20 | Research world-leading examples for every UX item; is Figma worth it | standing rule; Figma: not now (see the answer below) |
| S21 | Weekly and monthly grids fill the screen down to the bottom, plus button over the grid; monthly view revamped | built (D533) |
| S22 | Home: "new tour" becomes "new appointment" | built (D530, part B of `2026-11-27-activity-and-side-menu.md`): one New appointment card on Home for everyone who can book ("Book with {trainer}" for a member), one desk button on Windows, Tour last in the type list; the hand check waits for the end of the file |
| S23 | Booking screen's "החלפה" becomes a round yellow pencil | built with S01 (D496) |
| S24 | Monthly view, other views, then Android back returns to the first view | built (D535) |
| S25 | Branch page edit button as a round yellow icon in the corner | built (D541, plan `2026-11-29-branch-page-title.md`): the user chose S25 over D496's "leave it as it is"; the pencil in the title bar's corner, the logo just inside it; the hand check waits for the end of the file |
| S26 | Bottom bar: appointments in the middle | built (D528): the bar is Home, Appointments, Activity |
| S27 | Request cards: hourglass icon instead of "open" | built with S14 (D523): an hourglass and "Today", "Yesterday" or "{n} days" |
| S28 | Branch edit photo: trash and pencil icons over the photo; a pop-up for change and crop with "Take picture" and a camera icon | built (D526): a trash and a pencil over the branch background photo on a faint fade in both apps; on the phone the pencil's window chooses, takes or crops the photo (the saved one too), on Windows it opens the file window; the emulator and Windows check is part of the hand check |
| S29 | Branch edit Save stays at the bottom, with a save icon, same size | built (D525): a pinned Save bar above the tab bar on every edit page of the phone, a floppy-disk icon on Save in both apps |
| S30 | Weekly view: day names and numbers in a grid | built with S09 (D517); Windows already had it; the hand check waits for the end of the file |
| S31 | Appointment search in the views pill (Outlook iOS) | built (D538, D539): member, staff and type, all dates with upcoming first, for staff (also by phone and gym number) and for members; confirmed only; the title on its own line beside three buttons, always with the year |
| S32 | "Group" icon in the pill: scrollable list of the staff the viewer may see | built (D537): one person at a time, the name under the title |
| S33 | Views menu: the pill turns into the menu; an icon per view | built (D536): the pill grows into a panel with Material 3's look (an icon per view, the view on show in a filled row) and shows the icon of the view on show; Windows gets the icons on its switch |
| S34 | Notifications move into home; requests return to the bottom bar | built (D529): requests and notifications merge into one Activity tab (the user's answer) in both apps; Home has no bell and no requests section |
| S35 | Hamburger side menu instead of the bottom bar | built (D528): a bar of three plus a side menu from the start edge with Branch and Settings, opened by a menu button on each tab root |
| S36 | Branch page title: name and address, chain logo on the other side | built (D540, plan `2026-11-29-branch-page-title.md`): name over address in the title bar, the Gold's badge clipped to its circle at the end, the pin kept; the hand check waits for the end of the file |
| Q1 | D508: first and last name as separate fields, in both languages (user, 2026-11-24) | built (D542-D544, plan `2026-11-29-first-last-names.md`): four name fields per person in both apps, the greeting and the staff month by the saved first name, import template v4; the hand check waits for the end of the file |
| Q2 | Research: the style and design of today's Android flagship apps for the Kotlin app, with the user's reference pictures (D534; user's message, 2026-11-27) | done (D545-D556, plan `2026-11-29-android-flagship-research.md`): `docs/research/2026-11-29-android-flagship-apps.md`, 30 items; the user's picks are queued as Q3-Q12, built before the one hand check (D556) |
| Q3 | D555: material3 1.5.0 (A27) | built (D555, plan `2026-11-30-material3-1-5.md`): material3 pinned at 1.5.0 on the current BOM, no look change; the BOM move waits for `compileSdk` 37.1 |
| Q4 | D546: solid surfaces: colour roles, no glass, short bottom bar, flat title bar, Material window look, drawer rows (A25, A01, A06, A07, A14, A28) | queued |
| Q5 | D547: ripple, flat buttons and cards, switches with a check and an X (A04, A29, A05) | queued |
| Q6 | D548: the success note as Android's snackbar (A03) | queued |
| Q7 | D550: rounded list groups and pill search fields (A09, A10, A13) | queued |
| Q8 | D549: words on the add button, Register member and Add staff as full pages (A02, A08) | queued |
| Q9 | D551: the Month view swipes sideways (A16) | queued |
| Q10 | D553: the birth date in Material's date picker (A21) | queued |
| Q11 | D552: page motion, tried on one screen with the user first (A20) | queued |
| Q12 | D554: Google Sans with Hebrew (A23) | queued |

Figma (S20): not worth it now. Its MCP produces React and Tailwind rather than Compose, the look is already kept as tokens in code on both apps, and the Gold and GymBro themes live there. The free Starter plan with Google's Material 3 kit is enough for sketching a screen. Revisit when a designer joins.

## The user's answers (2026-11-22)

- W1:
  - "in the login screen, add a whatsapp icon the send otp button but don't change button to whatsapp's green".
  - Logo colour: "Same colour as the words (Recommended)".
  - "Send again": "Yes, both buttons (Recommended)".
- S01, which buttons change: "Edit a page or card" (edit details, edit card, edit tour, edit standing time) and "Change one value" (change trainer, change consultant, change duration, change price, change roles, "החלפה" on the booking screen).
- S01, unchanged: renaming a certificate, replacing a photo, changing a phone number and changing the Windows PIN.
- S01, placement: "Page top corner + beside values (Recommended)".
- S01, look: "Yellow everywhere (Recommended)".
- S01, label: "not needed. apps like whatsapp don't do that". No tooltip and no visible label. The screen-reader label stays: it is invisible, and TalkBack and Narrator need it.
- Branch page: "in this page specifcally leave it as it is. make sure that roles that aren't allowed to edit this wont see the button at all."

## Global Constraints

- Every change is made in both apps (D431). The handoff names anything that is not paired and why.
- Load the `frontend-design` skill before any styling or layout change. Yellow is never text on white: yellow is only a fill under `onAccent` / `--on-accent` content (D143/D144).
- "The corner opposite the title" and "beside the value" mean the end side: left in Hebrew, right in English. Use layout-direction-aware placement (`Row` end, `inline-end`), never a hard-coded left or right.
- The pencil has no visible text and no tooltip (no `title` attribute). Its screen-reader label is the words of the button it replaces, through the existing string key.
- Each pencil appears under exactly the permission check and enabled state of the button it replaces, and keeps that button's test tag or `data-testid`.
- No string key is added or removed, and no API, contract or migration changes.
- Android buttons are 48 dp round. Windows buttons stand at the 40 px of the other Windows buttons, round.
- The accent fill follows the acting theme: Gold's yellow under Gold, the GymBro default accent before a branch is linked. Dark mode keeps the yellow (D424).

## Review Focus

1. English (LTR): the pencil sits on the right of the heading or value, the mirror of Hebrew. Task 3 pins it with an LTR position test on the member page in each app.
2. A long name or value must not push the pencil off the row or squeeze it. The text wraps and the pencil stays 48 dp. Task 3 has a 60-character-name test.
3. The pencil keeps its button's disabled state: the tour pencil is still disabled while a save runs. Task 4's tour test checks it.
4. A screen with several pencils (the member page has details, trainer and consultant) gives each its own label. Task 4 asserts the three labels on one page.
5. Tests that used to find these buttons by their visible words (Android `onNodeWithText`, Windows `buttonByText`) now look them up by accessible name. A test that still searches by text would pass only because the button is missing. Each task updates such tests to look up the label and assert that the button exists.

---

### Task 1 (W1): the WhatsApp logo on the send-code buttons (D495)

**Files:**
- Modify: `apps/android/app/src/main/kotlin/dev/omni/pilot/ui/Button.kt` (`OmniButton` gains `mark`)
- Modify: `apps/android/app/src/main/kotlin/dev/omni/pilot/onboarding/PhoneScreen.kt` (`send-code`, `resend`)
- Modify: `apps/desktop/src/renderer/ui/Button.tsx`, `apps/desktop/src/renderer/ui/ui.css` (the mark)
- Modify: `apps/desktop/src/renderer/auth/PhoneSignIn.tsx`, `auth/CodeEntry.tsx`, `auth/PinEntry.tsx`, `auth/SetPin.tsx` (every `phone.send` / `phone.resend` button)
- Test: `apps/android/app/src/test/kotlin/dev/omni/pilot/onboarding/PhoneScreenTest.kt`, the matching Windows tests under `apps/desktop/test/renderer/auth/`
- Docs: `docs/DECISIONS.md` (D495), `docs/FRONTEND_PLAN.md` (one line beside D460)

**Interfaces:**
- Produces, Android: `OmniButton(..., mark: Painter? = null)`. The mark is drawn with `Icon(mark, null, tint = <the button's content colour>)` at 20 dp before the words, tagged `button-mark`. It is not drawn while `busy`, and it is never combined with `icon`.
- Produces, Windows: `<Button mark="whatsapp">`. It renders `<span className="btn-mark btn-mark-whatsapp" aria-hidden="true" data-mark="whatsapp" />` before the words. The CSS paints `ui/brand/whatsapp.svg` as a `mask-image` over `background-color: currentColor`, 16 px. It is not drawn while `busy`.

- [ ] **Step 1: Write the failing tests.**
  - Android `the send-code and send-again buttons carry the WhatsApp mark (D495)`: `send-code` has a descendant tagged `button-mark`. After a code is sent and `resend` is offered, `resend` has one too. `verify` and `change-number` have none.
  - Windows, the same per screen: the send button holds `[data-mark="whatsapp"]` and keeps its `btn-primary` class (not `btn-whatsapp`). The resend button holds the mark too. PIN and set-PIN "Send code" hold it.
- [ ] **Step 2: Run the tests to make sure they fail.** Android: `apps/android/gradlew -p apps/android :app:testDebugUnitTest --tests "dev.omni.pilot.onboarding.PhoneScreenTest"`. Windows: `npx -y pnpm@12.4.1 --filter @omni/desktop exec vitest run test/renderer/auth`. Expected: they fail on the missing mark.
- [ ] **Step 3: Implement.** On Android use `painterResource(R.drawable.brand_whatsapp)`, the existing one-colour logo. On Windows use the existing `ui/brand/whatsapp.svg`. The words, variants, colours and accessible names do not change.
- [ ] **Step 4: Run the tests to make sure they pass.** Same commands, expected PASS.
- [ ] **Step 5: Write D495 and the FRONTEND_PLAN line. Commit** `feat: the WhatsApp logo on the send-code buttons, in the button's own colour (D495)`.

### Task 2 (S01): the round pencil `EditButton` in both apps

**Files:**
- Modify: `apps/android/app/src/main/kotlin/dev/omni/pilot/ui/Button.kt`
- Create: `apps/desktop/src/renderer/ui/EditButton.tsx`; Modify: `apps/desktop/src/renderer/ui/ui.css`
- Test: `apps/android/app/src/test/kotlin/dev/omni/pilot/ui/` (the existing button test file), `apps/desktop/test/renderer/ui/editButton.test.tsx`

**Interfaces:**
- Produces, Android: `@Composable fun EditButton(contentDescription: String, onClick: () -> Unit, modifier: Modifier = Modifier, enabled: Boolean = true)`. It is `OmniIconButton(AppIcons.PencilSimple, contentDescription, onClick, modifier, enabled, variant = ButtonVariant.Primary)`.
- Produces, Windows: `export function EditButton({ label, onClick, disabled, ...rest }: { label: string; onClick: () => void; disabled?: boolean } & Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children' | 'title'>)`. It renders `<button type="button" className="btn btn-primary btn-round" aria-label={label}>` around `<Icon name="pencil-simple" size={20} tone={false} />`. `.btn.btn-round` is 40 px by 40 px with `border-radius: 50%` and no inline padding.

- [ ] **Step 1: Write the failing tests.**
  - Android `EditButton is a 48 dp round accent button with a pencil and only a screen-reader label`: `assertContentDescriptionEquals("Edit details")`, no text node, `assertWidthIsEqualTo(48.dp)` and `assertHeightIsEqualTo(48.dp)`, the `button-icon` child is `PencilSimpleOutline`, and a click calls `onClick` once.
  - Windows `EditButton has its label only as aria-label`: `getByRole('button', { name: 'Edit details' })`, `textContent === ''`, `hasAttribute('title') === false`, and the classes include `btn-primary` and `btn-round`. It is disabled when `disabled`.
- [ ] **Step 2: Run them to make sure they fail.** Expected: unresolved `EditButton`.
- [ ] **Step 3: Implement both, after loading `frontend-design`.** Use the `--accent` fill and the `--on-accent` icon, the focus ring of `.btn-primary`, and its hover.
- [ ] **Step 4: Run them to make sure they pass.**
- [ ] **Step 5: Commit** `feat: a round pencil EditButton on Android and Windows (D496)`.

### Task 3 (S01): page and card edits move to the corner opposite their heading

Each site keeps its permission check and its tag. The pencil sits at the end of the heading row of that page or card. The heading takes `weight(1f)` / `flex: 1` and wraps.

**Files and sites (Android under `apps/android/app/src/main/kotlin/dev/omni/pilot/`, Windows under `apps/desktop/src/renderer/`):**
- Member page, `details.edit`, tag `member-edit-names`. Android: `members/MemberPageScreen.kt` `StateSection`, on the name heading's row. Windows: `members/MemberPane.tsx`, on the pane's name heading row.
- Staff list row, `details.edit`, tag `staff-names`. Android: `staff/StaffViews.kt`, the row's name `Row`. Windows: `staff/StaffPage.tsx`, the row's name line.
- Staff card, `card.edit`, tag `card-edit`. Android: `branch/StaffCardScreen.kt`, the end of the card body's name heading row (`card.manage` stays a text button where it is). Windows: `branch/StaffCard.tsx`, the end of `sc-head` (`card.manage` stays).
- Tour detail, `tours.edit`, tag `tour-edit-open`. Android: `tours/TourDetailScreen.kt`, already in its title row: swap `OmniIconButton` for `EditButton`. Windows: `tours/TourDetail.tsx`, swap the `btn-icon` secondary for `EditButton`.
- Standing series card, `standing.edit`, tag `series-edit-<id>`. Android: `members/StandingSection.kt`, the end of the card's first line ("stop" stays a danger button). Windows: `members/StandingSection.tsx`, the same.
- Test files: the screen tests of each site, `apps/android/app/src/test/kotlin/dev/omni/pilot/branch/BranchTabScreenTest.kt` (unchanged, run), `apps/desktop/test/renderer/branch/branch.test.tsx`.

**Interfaces:** Consumes `EditButton` from Task 2.

- [ ] **Step 1: Write the failing tests.**
  - For each site, its existing open-the-editor test looks the button up by its tag or accessible name and asserts the content description or `aria-label` equals the old words, with no text.
  - Android member page `in English the edit pencil sits right of the member's name`: under `LayoutDirection.Ltr`, the pencil's left is at or after the heading's right.
  - Android member page `in Hebrew the edit pencil sits left of the name`.
  - Windows member pane `the pencil follows the heading in the inline direction`: the DOM order and the `dir` of the row.
  - Android member page `a 60-character name wraps and keeps the pencil 48 dp and displayed`.
  - Windows `branch.test.tsx`: add `['trainer', false]` and `['consultant', false]` to the "edit buttons follow branch.hours_and_info" table. The branch page's own "Edit branch page" button stays as it is.
- [ ] **Step 2: Run them to make sure they fail.**
- [ ] **Step 3: Replace each button with `EditButton` at the heading row's end.**
- [ ] **Step 4: Run each app's tests.** Android: `bash scripts/android-gate.sh`, gate exit 0. Windows: `npx -y pnpm@12.4.1 test:desktop`, all passing.
- [ ] **Step 5: Commit** `feat: page and card edits are a round pencil in the heading's corner (D496)`.

### Task 4 (S01, S23): single-value changes get a pencil beside the value

**Sites (same roots as Task 3):**
- Trainer, `reassign.action`, tag `reassign-open`. Android: `members/MemberPageScreen.kt` `TrainerSection`, on the `member-trainer` line's row. Windows: `members/MemberPane.tsx` `section-trainer`.
- Consultant, `consultant.action`, tag `consultant-open`. The same files, on the `member-consultant` line.
- Duration, `duration.action`, tag `duration-open`. Android: `appointments/detail/AppointmentDetailScreen.kt`: the pencil leaves the action list and sits on the row that shows the appointment's time and length. Windows: `calendar/DetailPane.tsx`, the same row.
- Price, `prices.change`, tag `price-change`. Android: `sales/PriceViews.kt` `PriceRow`, after the amount ("retire" stays a quiet text button). Windows: `sales/PriceListTab.tsx`, the same.
- Roles, `staff.changeRoles`, tag `staff-roles`. Android: `staff/StaffViews.kt`, on the roles line ("remove" stays). Windows: `staff/StaffPage.tsx`, the same.
- Booking member (S23), `appointments.memberChange`, tag `member-change`. Android: `appointments/staff/BookingScreen.kt` `MemberPart`, in place of the 112 dp button. Windows: not paired; its booking dialog has no "change member" button.

**Interfaces:** Consumes `EditButton` from Task 2.

- [ ] **Step 1: Write the failing tests.**
  - Each site's existing open test asserts the label as in Task 3.
  - Android member page `the three pencils carry their own labels`: `details.edit`, `reassign.action` and `consultant.action`, each found once by content description.
  - Android tour detail `the tour pencil is disabled while a save runs`, with a held save.
  - Windows: the same two.
- [ ] **Step 2: Run them to make sure they fail.**
- [ ] **Step 3: Replace each button with `EditButton` at the end of the value's row.**
- [ ] **Step 4: Run** `bash scripts/android-gate.sh` (exit 0) and `npx -y pnpm@12.4.1 test:desktop` (all passing). Build the copy APK and the Windows app for the user's check.
- [ ] **Step 5: Docs and commit.**
  - D496 in `docs/DECISIONS.md`: the user's answers above, the list of sites, what is unchanged and why (the branch page stays; certificate rename, photo replace, phone and PIN changes stay; the branch edit screen's gallery and location openers wait for S28).
  - `docs/FRONTEND_PLAN.md`: one line.
  - This plan's table.
  - `docs/STATUS.md`.
  - `docs/WORKLOG.md`.
  - `FILE_MANIFEST.json`.
  - Commit `feat: single-value changes are a round pencil beside the value (D496)`.
