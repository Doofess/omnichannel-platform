# Changes slice 2: UX research per item

This is the research brief for the remaining items of the user's "changes slice 2" file (32 items in 7 groups). It is dated 2026-11-22. Everything here is proposals and evidence, not decisions: every recommendation needs the user's answer before anything is built, and each item's questions are for the user to answer later. It was made by one researcher and one checker per item group; the checker re-read the code, opened the cited sources where it could, and corrected the researcher's mistakes (the corrections are folded into the text below).

> **Status, 2026-11-28.** This is the 2026-11-22 snapshot, committed unchanged below this note. Since then most of its items have been built or settled. Each item's state is in the slice table of `docs/superpowers/plans/2026-11-22-changes-slice-2.md`, and its decision in `docs/DECISIONS.md` (D517 onward). Those two are the authority. For an item that has been built, this file's "Today" findings, cross-item notes, build order, branch names and migration numbers are historical. At this date S24 is in progress, S25 is held, and S31-S33 and S36 are open.

## Cross-item notes

Known meetings between items:

- S17 with S34 and S35: S17 (red unread badge), S34 (notifications into Home, Requests on the bottom bar) and S35 (side menu instead of the bottom bar) all concern the same bottom bar. S17 and S26 and S34 assume the bar stays, and S35 removes it. The user's own screenshot and Wispr Flow's help centre show a bar plus a side menu, not a side menu instead of the bar. NN/g's evidence and D237 favour that hybrid (57% use for hidden navigation against 86% for combo, 15% slower tasks, and 4-5 top-level items shown visibly). Ask S35 first; the other four follow from its answer. Order of work: decide S35, then S34, then S26, then S17. S22 is independent and can go first.
- S26 with S35: S26 orders a bottom bar that S35 would remove. They coexist only in the hybrid answer (a short bar plus a side menu). S26 moves the middle slot; if S35 removes the bar entirely, S26 is dropped.
- S25 held: S25 (round yellow pencil on the branch page) is held by D496's "in this page specifically leave it as it is", which the user said on 2026-11-22 while answering S01, after writing the list. The user must say which stands. If "leave it as it is" wins, S36 still works and the row has only the logo at its end.

Staff accounts and cards (S03-S08):

- Order: S08 (role icons, no data) and S04 (start date: migration and contract) first and independent. Then S05 (compact row with photo, tenure, ribbon slot), which needs S04 and S08. Then S06 (expanded card, edit mode), then S07 (Save/Cancel, number change, code, unverified state), which sits inside S06's edit mode. S03 (branch chooser, per-branch sign-out) is independent of the card work but touches sign-in on both apps, so it should follow or share the D500 plan (phone pools per branch, in progress on feat/phone-pools-per-branch).
- Shared contract: `StaffRow` in packages/api-contract/src/staff.ts gains the start date (S04), the photo with `photo_hidden` (S05), a phone-verified flag (S07) and the person's branches within the viewer's scope (S06). `access` (D499) is its current last field, so new fields go after it, optional. Do one contract change, one `openapi:generate`/`openapi:kotlin` run and one strings batch for S04-S08. Number the new migration after the uncommitted 20261122000400_phone_pools_per_branch.sql.
- Shared components exist: both apps pair `RemoteImage` with the initials `Avatar` (Android branch/TeamList.kt:117-127; Windows branch/TeamList.tsx:45 with D432's keep rule); reuse at two sizes for S05 and S06. Add one role-icon map per app (S08). Reuse the S01 `EditButton` pencil (S06). The EditNamesDialog/EditNamesModel chain (names, then details with the returned version) is the base for S06's Save.
- S05 moves controls that S01 (D496) and D499 just put on the row (pencils, access switch, recover, revoke) into S06's expanded card. Do S05 and S06 together in one change, or S06 first, so the row is never left without a way to change roles.
- Decisions to record when built: D467 revised (managers edit staff email and address, S06); the D499 vice-manager answer (S06); D377 and D384 revised to per-branch sign-out and D408 widened to staff in several branches (S03); D466 revised by a required start date (S04); new decisions for the start date, the code at Save and its pickup by the person's sign-in (S07), and role icons (S08).
- Phone number changes link S03, S06, S07 and D500. The number is the account's identity across branches and a change signs the person out everywhere. Whether a number change onto a same-branch member-pool number triggers D500's move and confirmation is not decided. Keep the ID-checked tick and the reason (D097, D378).
- Windows pairing (D431): Windows has no number change, sign-out or edit mode today, its bridge lacks `recoverAccount` and `revokeStaffSessions`, and its staff list has no photo. These items bring the Windows Staff page up to the Android one. The handoff should say that the number change and sign-out arrive on Windows through S06/S07, that Android Back maps to Escape, and, if dropdowns are deferred, that native selects were not paired.
- D374 (UI/UX as one bundle): S05-S08 are one visual design for the staff card; confirm a sketch with the user before building. The user said "more on that later" about the default weekly availability; a per-provider default week already exists on the server (D106, D139, D185) with no app screen, so S06 leaves that row out unless told otherwise.

Calendar grids and views (S09, S21, S24, S30-S33):

- Build order: S33 first (creates the pill, view icons and CalendarTopBar structure that S31 and S32 plug into). Then S32 (removes the chip row, adds the people menu and "whose calendar" line). Then S31 (the only item needing an API change). Then S21, which uses the room S32 frees and the hour and header decisions of S09 and S30. S09, S30 and S24 are independent and small; S09 and S30 both edit WeekGrid.kt, so do them in one piece of work.
- Shared files: CalendarTopBar.kt is touched by S31, S32 and S33 and the member screen uses it too; keep the member's pill to the view menu (and Today) unless the user wants member search. StaffCalendarScreen.kt: S21, S24, S31, S32. WeekGrid.kt: S09, S21, S30. MonthGrid.kt: only S21.
- Back order on Android: an open view menu (S33) or open search (S31) takes Back first, then S24's "return to the first view", then the tab's normal leave. Each is a BackHandler enabled only while it has something to undo.
- S21 and S09 pull in opposite directions (more on screen vs taller hours). The user accepted more scrolling for S09, so S21's gain comes from chrome: the removed person-chip row (S32), smaller top padding, edge-to-edge width and a tighter header.
- S21's plus button: the recommended rule keeps the floating plus in every view (D420) with the month's last-row corner cell kept clear, so S21 does not depend on the pill for the plus.
- S26 and S35 (bottom bar changes) move the bottom edge that S21 relies on. S21 keeps reading LocalBottomInset, so it follows them.
- S08 (role icons) and S32 interact: the people-menu rows use role icons once they exist.
- D431 and D433 pairing: S09 is paired (Windows PX_PER_HOUR takes Android's value). S21 is not paired (D433 kept the Windows month and calendar top; it already fills the window). S24 is paired only as Alt+Left and the mouse Back button. S30 is already true on Windows. S31 is paired as a search box in the existing header. S32 is not paired (the select stays). S33 is paired only as icons on the segmented buttons. New Phosphor icons (magnifying glass, four view icons) go into both AppIcons.kt and icons.ts, and a test compares them (D445).
- New strings go in packages/strings in both languages, then `npx -y pnpm@12.4.1 strings:kotlin`. Hebrew follows strings.md. Decisions get D-numbers after D500, naming D421, D423 and D433 where they are revised.

Navigation and home (S17, S22, S26, S34, S35):

- Requests has never been an Android tab, neither in the native app nor in the retired Expo app (git history). It sits on Home by Claude's plan 34 ruling 4. Every staff role holds a request permission and no member does (roles_permissions.sql:83-211), so "Requests tab for staff, Branch for members" needs no role literals; RequestPowers.sees already decides it.
- Shared pieces: one shell-level unread model per acting role (D380) feeds the bell, the Home-tab badge and, only if the bar is dropped, a dot on the menu button. The open-requests count moves from the Home section header onto the Requests tab. GlassTopBar's unused navigationIcon and actions slots, plus CalendarTopBar, are where the menu button and bell go, which meets S31-S33 and S21's header redesign. S22's card, S14's request cards and S34's removal of the requests section all reshape Home; build them in one piece of work.
- D374: show the user one picture of the combined result before building.
- Windows (D431): it already has the permanent side menu with Notifications and Requests badges (Sidebar.tsx:42-63). S26, S34 and S35 are phone navigation and not paired. Two items pair: S17 (both Windows badges turn red) and S22 (the desk page's two buttons merge into one "New appointment").
- Decisions and strings to record: a new D-number for the shell (bar plus side menu, a Requests tab for staff, notifications as a page over Home), revising D426's "Settings is the last tab", D414's push-tap ruling and plan 34 ruling 4; a note revising D450's and D404's "New tour" entries and D238's desk label. Only shell.menu.open and shell.menu.close are new strings; the rest reuse calendar.newAppointment, shell.unread and requests.openCount.

Forms, inputs and photos (S10, S15, S16, S28, S29):

- S15, S28 and S29 all edit the Edit branch screen (BranchInfoEditScreen.kt, Windows BranchInfoDialog.tsx). Do S29 first (lifts Save out of Form into a pinned slot and adds FloppyDisk), then S28 (PictureSlotEditor, the pop-out, and the gallery and location buttons D496 deferred), then S15 (an AppRoot navigation test, probably no code).
- S28 and S29 add Phosphor icons (Trash, Camera, FloppyDisk) to AppIcons.kt and icons.ts; titleIcon.test.tsx:69 requires identical sets, so Windows gets Camera too although it has no camera. Add them in one commit. Per D445 the new icons are Claude's pick for the user's check.
- PictureSlotEditor (S28) is also used by the staff card editor, and PictureButtons by five other screens; the S28 scope question decides whether those change. The Windows FileDrop is shared too, so the Windows change stays inside BranchInfoDialog.
- S16 touches the two phone fields on the same Edit branch screen; ship it on its own (the shared reader is the common piece).
- S10 is the only item here that needs an API and contract change (a day-based monthly report). Regenerate OpenAPI and Kotlin models before the UI. Its date field is the first Material DatePicker in the app and must get the app's language and colours (primary maps to yellow, D143).
- D431: S10 and S16 apply fully to Windows; S29 as an icon only; S28 without camera, crop and pop-out; S15 is already satisfied on Windows.
- Decisions to record: a new D-number revising D330 (S10); one for S28 overriding D496's yellow look on the photo controls; one for the reusable pinned Save bar (S29), which S07 will reuse; and, if the user changes it, the sign-in "+972" prefill and length rule (S16) and a D439 revision.

Language and copy (S11-S13):

- S12 and S13 rewrite the same English lines in catalog.en.ts and the English notice templates in messages.ts. Do them in one catalog pass, with one regeneration of Generated.kt (`strings:kotlin`, never edited by hand) and one test update. S12's word swap goes first so the case rule applies to the new words.
- S12 comes before S19 ("session 7 of 48") and any later item adding English strings (S14, S17, S22, S27).
- S11 is separate in code: the Hebrew in the screenshot is data (free-text reason and note, Hebrew-only seed names) plus one seed line with the old word חינם. The "חינם to מתנה" sentence in S12 is the same seed line (local-seed/notices.ts:219); fix both in one seed edit. Existing local rows need a one-line update or a reseed (the seed inserts "on conflict do nothing").
- Hebrew needs no catalog change for S12 and S13. Keep en/he key parity.
- Windows gets the catalog and notice text by itself; the D431 pairing work is the test assertions (about 150-170 lines in about 70 test files). S11 adds the one Windows-only code change (dir='auto').
- Docs in the same PR: .claude/rules/strings.md (glossary and case rule), docs/DECISIONS.md (new rows from D501), docs/STATUS.md, FILE_MANIFEST.json and the WORKLOG handoff.

Manager home, requests and appointment detail (S14, S19, S27):

- S14 and S27 change the same RequestCard header row in both apps (Android RequestViews.kt, Windows RequestCard.tsx, which the Windows inbox RequestWindow also renders). Build them as one change. Build the Windows round icon button once for both.
- Both depend on the S01 round-button look (D496) and D445 icons. Only Phosphor hourglass-medium is new; add it to AppIcons.kt and icons.ts together.
- S12 renames strings that S14, S27 and S19 touch (requests.kindFree, appointments.credit.*). Do S12 first or write new keys in S12's wording.
- S19's colour question is the only real decision conflict in this group (D210/D246/D281 apply to every role, members included). Ask it before building.
- S19 is the only item with an API change (a staff-only `credit.package` on the single-appointment read). The number must come from the rank of unreturned consumes plus the import offset; a running-balance sum repeats numbers after a return. It must follow D133 and the existing RLS. Put it on its own branch with API tests first.
- S34 and S17 change where the requests list lives, not the card, so the compact card is safe to build first.
- Windows has no Home with a Requests section. Name this in the D431 handoff.
- Research caveats: Material 3 spec pages, Apple's SF Symbols page and the Square Community thread body did not load; the Square entry relies on a search summary. No source shows a mainstream product with "session N of M" on an appointment.

Branch page and contact (S18, S25, S36):

- S25 and S36 both change the branch screen's title row; build them together. GlassTopBar has an unused actions slot, but Screen and ScreenFrame pass neither actions nor a subtitle, and the content's top padding is the fixed TopBarHeight (Screen.kt:140). Make one shared change: a subtitle, an end slot, and the bar's measured height for the padding. Then S36, then S25 (only if the user confirms it over D496).
- The end of the title row is contested: in Hebrew both the logo (S36) and the pencil (S25) want the left end. Recommendation: pencil in the corner, logo just inside it. Members have no pencil, so for them the logo is in the corner.
- S18 is independent of S25 and S36. Its contract change (`BranchPhone.whatsapp_url`) needs `openapi:generate` and `openapi:kotlin`, and updates to fixtures (Android BranchFixtures.kt, edit/BranchEditFixtures.kt; Windows branch.test.tsx, keepPictures.test.tsx; API branch-info.test.ts). Do the contract first.
- Other items meeting this group: S15 (the pencil's route must still return to the branch page), S28/S29 (S28 does not cover the Windows page's "גלריה" and "מיקום במפה" buttons, which no slice item covers), S13, S03 (S36's title then shows the acting branch, per D408).

## Staff accounts and cards

### S03: Staff in several branches, branch chooser, per-branch sign-out

**Asked:** A staff member can be assigned to several branches and, like area managers and the CEO, picks the branch at sign-in when they have more than one. Branch data stays isolated on the backend, and sign-ins are kept per branch, so a branch manager who signs a person out of all devices ends only that branch's login.

**Today:**
- No role has a branch chooser, area manager and CEO included; both apps are built for one fixed branch. Android reads `BuildInfo.pilotBranchId` from `BuildConfig.PILOT_BRANCH_ID` (apps/android/app/src/main/kotlin/dev/omni/pilot/BuildInfo.kt:14), passed to the gate, remembered-account keeper and services (AppGraph.kt:170-188), the gate's access-off check (gate/GateViewModel.kt:28, :93, :99) and desk sign-in (onboarding/DeskSignInModel.kt:52, :71). Windows uses `config.pilotBranchId` the same way (apps/desktop/src/main/auth.ts:57, :198, :348, :359, :617).
- The data a chooser needs exists. `/me` returns `branches[]` with `member_id`, `staff_roles`, `staff_id`, `role_permissions` and `staff_access_off` per branch (packages/api-contract/src/responses.ts:21-38, :80); appointments/ActingContext.kt:29-37 reads them for the fixed branch. `GET /branches` lists the account's branches (apps/api/src/routes/booking-read.ts:152-162).
- The backend already isolates every request: each `/branches/{id}/...` call takes its branch from the path and checks the acting role against the grants in that branch (apps/api/src/auth/actor.ts:31-36, apps/api/src/auth/session.ts:117-133). Roles are granted per branch (`app.staff_role_grants`, supabase/migrations/20261019000300_staff_catalog_hours.sql:44). D499 turns access off per branch (`app.staff_branch_access_off`, 20261122000100_staff_branch_access.sql:17); the client signs the person out at the next `/me` that shows it (GateViewModel.kt:93, auth.ts:198).
- Sessions are account-wide. `app.account_revoke_sessions` bumps `security_epoch`, deletes every `auth.sessions` row and revokes every `session_access`, Windows device and push token of the account; none has a branch column (current definition 20261108000100_pin_lock_order.sql:270-296). The only branch on a revoke is in the audit row written by `app.staff_sessions_revoke` (20261107000300_sliding_sessions.sql:168-211, row at :203-205).
- Android remembers one account with one branch name (auth/RememberedAccount.kt:24-30, :62-63). Windows remembers several people per PC, each with one branch name (apps/desktop/src/main/auth.ts:295-306; renderer/auth/Remembered.tsx:70-78). The staff list covers only the path branch (packages/api-contract/src/staff.ts:18-22).

**Windows:** Yes. Windows uses the same fixed `pilotBranchId`; staff sign in with a PIN after one WhatsApp code per PC (D379). The chooser appears after the PIN or code step. Because closing or idling signs out (D252), a person with several branches meets the chooser at every Windows sign-in, so the last-used branch is preselected per person on that PC. Each remembered person keeps a list of their branches; a per-branch revoke removes only that branch from the list and, like D499's access-off, keeps the PC's PIN and device. One PIN per person per PC stays.

**Conflicts:**
- D408: branches are isolated and only area managers and above work for several branches. S03 extends the pattern to any staff member with grants in several branches, widening D408; record a revision. Server-side isolation already holds per request.
- D377 / D384: D377 asks for a new WhatsApp code after "a manager revokes the sessions"; D384 gives members the same account-wide revoke. S03 narrows a staff revoke to one branch, so both need revision saying per branch. The account-wide revoke stays for a lost phone.
- D499: per-branch sign-out already exists for access-off; a manual revoke of one branch should share that mechanism and banner style, with its own reason.
- D380 / D335: visibility and controls follow the acting role, never a union. After the choice, roles, permissions and visibility come from that branch's `/me` entry only.
- D500: phone pools are per branch, and the phone is the account's identity across branches. A staff record in A and a client record in B can coexist, so the chooser lists each branch with the role held there.
- D379: per-branch logins must not turn one PIN per person per PC into one PIN per branch.
- D370 / D371 / D432: if a person's branches belong to different organizations, choosing a branch switches the theme; on Windows D432 erases the PC's picture cache whenever the PC switches company.
- AGENTS.md provider guard (D408): provider overlaps stay blocked across branches as a backstop.

**Examples:**
- Square Help: Create and manage multiple locations. Square's POS app switches location inside the app ("More > Switch location"); not possible when Register is signed in with a device code. Supports a Switch row in the app as well as the choice at sign-in. https://squareup.com/help/us/en/article/5580-manage-multiple-locations-with-square
- Slack Help: Sign out of Slack. Per-workspace sign-out and a separate "Sign out all other sessions" are separate actions; in an Enterprise org "It's not possible to sign out of individual workspaces", showing per-scope sign-out is extra product work. https://slack.com/help/articles/214613347-Sign-out-of-Slack
- Android developers: Predictive back gesture. Back callbacks are switched on and off from observable UI state; at the root the system handles Back, so a chooser shown first after sign-in should not intercept Back. https://developer.android.com/guide/navigation/custom-back/predictive-back-gesture

**Options:**
1. (recommended) Branch chooser after sign-in, a "Switch branch" row in Settings, and a sign-out marker per account and branch. After the code or PIN step, an account with two or more usable branches sees a chooser listing each branch with the role(s) held there; a branch with access off is greyed with the D499 line; one branch skips the chooser. Last choice remembered per device (per person on Windows). A revocation marker per (account, branch) sits beside the account-wide revoke; a branch manager's revoke writes the marker for that branch only, and `resolveRequest` refuses that branch's requests from sessions issued before the marker. The app drops that branch's login and returns to the chooser or code step; Windows keeps PIN and device.
2. Chooser at sign-in only (no Settings switch): changing branch means signing out and in again; on Android a sign-out needs a fresh WhatsApp code (D377), so a manager in two branches pays for a code at each change.
3. Keep the account-wide revoke and add only the chooser: smallest, but does not do what the user asked for revokes.

**Questions for the user:**
- S03 (staff in several branches): a branch manager signs a person out of that one branch. What does the person need to get back into that branch on a phone or PC still signed in to another of their branches?
  - A fresh WhatsApp code (Recommended): the revoke means something, as D377 asks.
  - Just pick the branch again: device stays trusted, only access to that branch's data is cut until chosen again; weaker for a lost phone.
- S03 (branch chooser): today nobody has a chooser, not even the area manager or the CEO. Should this item build one chooser for every account with two or more branches?
  - Yes, one chooser for every account with 2+ branches (Recommended): area managers, the CEO, multi-branch staff and a person who is staff in one branch and client in another all use the same screen.
  - Staff first, area manager and CEO later: higher roles keep the fixed build branch for now.
- S03 (branch chooser): besides at sign-in, may a person switch branch later from Settings?
  - Yes, a "Switch branch" row in Settings as well (Recommended): switching keeps the sign-ins to other branches, so no new code.
  - Only at sign-in: to change branch, sign out and in again with a code (PIN on Windows).

**Claude's rulings:**
- Branch-scoped sign-out is a marker per (account, branch) on top of the account-wide revoke, not a split of `auth.sessions`. The account-wide revoke stays for a lost phone. Cost if wrong: if one session per branch is wanted, `session_access`, `desktop_devices` and `device_push_tokens` each need a branch column, a much larger migration.
- Push tokens stay account-level; each notification carries its branch and is suppressed for a branch whose marker is set. Cost if wrong: a signed-out branch could ping the device until next app open.
- Windows keeps one PIN per person per PC (D379); the remembered entry lists the person's branches and a per-branch revoke removes only that branch.
- After a choice, roles, permissions and visibility come from that branch's `/me` entry only (D380, D335).
- A member's "sign out of all devices" (D384) gets the same per-branch marker. Cost if wrong: a client of two branches is signed out of both, as today.
- A phone-number change (S07) stays account-wide and signs the person out of every branch. Today recovery allows a manager to change the number of a staff member who also works in a branch the manager does not manage (supabase/migrations/20261108000300_recovery_both_records.sql:84, :218-220). Proposal: add that refusal, as D389 already does for a client record in another branch. Cost if wrong: a manager of one branch can sign a person out of another.
- The chooser shows a branch with access off greyed and not selectable, with the D499 "contact the branch manager" line.
- The last-used branch is stored per device (per person on Windows) and preselected.
- When the chosen branch belongs to another organization the theme switches (D370); on Windows this triggers D432's cache erase. Cost if wrong: only people staff in two companies, which no pilot account is.

**Size:** L

**Depends on:** D500 plan (phone pools per branch, in progress on feat/phone-pools-per-branch; avoid designing the chooser twice); S02/D499 (built).

### S04: Staff start date in the chain

**Asked:** Add a staff-only field: the date the person started working in the chain.

**Today:**
- No such field exists. `app.staff_members` belongs to the organization (supabase/migrations/20261019000300_staff_catalog_hours.sql:6-22); 20261120000200_first_sign_in_details.sql:29-41 adds gender, birth_date, email and home_address (D464). `created_at` is registration time, not employment start.
- `StaffRow` (packages/api-contract/src/staff.ts:23-53) carries gender, birth_date, email, home_address as optional nullable fields; D499's `access` is its last field, so new fields go after it (keeps generated Kotlin constructor order). `CreateStaffBody` takes the phone, roles and optional names (staff.ts:63-77; D466).
- Staff with `staff.admin` change names, gender and birth date in one window from the row's details pencil: names first, then `PATCH .../staff/{id}/details` with the returned version (Android members/EditNamesModel.kt:86-99; Windows renderer/members/EditNamesDialog.tsx:44-51; contract staff.ts:108-119). Neither Android staff/StaffViews.kt:200-268 nor Windows renderer/staff/StaffPage.tsx:116-163 shows a start date.
- Migration `20261122000400_phone_pools_per_branch.sql` (D500) is uncommitted on the current branch; a new migration is numbered after it.

**Windows:** Yes. The Windows Staff section reads the same `StaffRow` and uses the same Add and details windows (StaffWindow.tsx, EditNamesDialog.tsx), so the field goes into both apps through the shared contract.

**Conflicts:**
- D464: the user's rule "if i didn't say otherwise, a field of data is required" applies, so it is required when adding staff unless the user says otherwise. Existing rows have no value.
- D466: Claude's ruling that registering staff needs only phone and roles. A required start date adds a field the person cannot supply (only a manager knows it); record a revision.
- D467: only `staff.admin` sees birth date, email and home address. A start date is similar personnel data; same audience is the safe default.
- D287 (staff number per organization): the date sits on the organization's staff record and follows the person into every branch, matching "in the chain".

**Examples:**
- Mindbody: Staff management. A staff profile can hold "login credentials and role permissions, employment dates, staff photos, and professional information"; employment dates are a standard competitor field. https://www.mindbodyonline.com/business/staff-management
- Fresha Help: Update team member account details. "Under Work details, add the team member's job title and employment information." No start date is named. https://www.fresha.com/help-center/knowledge-base/team/583-update-team-member-account-details
- Square Help: Square Team app for employers. Profile covers personal info, permissions and job and compensation; no hire or start date, so Square is not a model here. https://squareup.com/help/article/7059-square-team-app-for-employers

**Options:**
1. (recommended) One nullable date on the organization's staff record, edited by staff.admin. New column `started_on date` on `app.staff_members`, added last to `StaffRow` and `CreateStaffBody` (optional in the contract, required in the Add form under D464). Edited in the same details write as gender and birth date (extend `UpdateStaffDetailsBody`). Existing staff stay blank until a manager fills it in; blank shows no tenure.
2. A date per branch grant: contradicts "in the chain" and adds a join to every list.
3. Use the registration date automatically: wrong for anyone registered after they started, and the user asked for a field.

**Questions for the user:**
- S04 (staff start date in the chain): must a manager fill in the start date when adding a new staff member? Your D464 rule is that a field you did not call optional is required.
  - Required when adding; existing staff stay blank until filled in (Recommended): the Add window asks for it; a manager fills in existing people from edit mode (S06).
  - Optional everywhere.

**Claude's rulings:**
- Date only, stored as `date`, shown in the viewer's locale (dd.MM.yyyy in Hebrew). Tenure is computed on read in Asia/Jerusalem and never stored, like age (D464).
- A future date is allowed (new hire before first day); tenure shows nothing until it arrives. Dates before 1980-01-01 are refused as typos. Cost if wrong: a one-line change.
- Visible and editable only to `staff.admin` (branch manager, vice manager, area manager, CEO), like D467. The person sees nothing new in Settings. Cost if wrong: add it to the `/me` details.
- Audited like other staff edits, using the staff row's `expected_version` in the existing details write.
- One new migration numbered after the D500 one, then contract change, `openapi:generate` and `openapi:kotlin`. Strings written with the Edit tool following strings.md: label "תאריך תחילת עבודה", tenure "ותק {years}". Final wording waits for the user's Hebrew check (D319).

**Size:** M

**Depends on:** D500 migration (numbering after 20261122000400).

### S05: Staff list card with photo and tenure, no buttons

**Asked:** Replace the four buttons on the staff list card with a round profile photo on the opposite side of the card, and add tenure after the role.

**Today:**
- The screenshot (C:/Users/HighL/OneDrive/Projects/omnichannel-platform/screenshots/Screenshot 2026-11-11 154059.png, before D499) shows "#2 אלון כהן", the role "מאמן/ת" and the phone, right-aligned, with two outlined pills ("שינוי תפקידים", "שינוי מספר טלפון") and two text buttons ("הסרה מהסניף", "ניתוק מכל המכשירים").
- Code has moved on. `StaffRowCard` (apps/android/app/src/main/kotlin/dev/omni/pilot/staff/StaffViews.kt:200-268) has a name line with the D499 "לא פעיל" tag and details pencil (:222-232; opens `EditNamesDialog`: names, gender, birth date), a role line with roles pencil (:233-236), the "טרם בוצעה כניסה ראשונה" line (:237), the phone (:238), the D499 access switch (:239-258), and a row with the number change (`staff-recover`, :262) and sign-out (`staff-revoke-sessions`, :263). The D499 switch replaced Remove from branch.
- The row has no photo and `StaffRow` has no photo field (packages/api-contract/src/staff.ts:23-53). Staff photos live on the per-branch staff card (`StaffCard.photo` with `hidden`/`photo_hidden`, packages/api-contract/src/profiles.ts:96-113; `app.staff_cards.photo_media_id`, supabase/migrations/20261025000300_media_cards_branch_info.sql:68-74). `TeamMember` carries the photo for the team list (profiles.ts:171-178).
- Both apps already draw a round photo with initials fallback: Android branch/TeamList.kt:117-127 (44 dp; `Avatar` at :59 is `internal`), Windows renderer/branch/TeamList.tsx:45 (44 px, cached unless hidden, D432).
- Windows row (apps/desktop/src/renderer/staff/StaffPage.tsx:121-162) has the details and roles pencils, role line, phone and access switch; no number-change or sign-out buttons, and the bridge has no call for them (renderer/staff/api.ts:12-18).

**Windows:** Yes, within the existing layout. The Windows row gets the photo on the end side (`RemoteImage` + initials `Avatar` as in TeamList.tsx:45) and tenure after the roles. Windows lacks number-change and sign-out buttons, so S05 there only moves the two pencils and the switch into S06's expanded card. Recover and revoke reach Windows with S06/S07, closing a D431 gap the handoff must name.

**Conflicts:**
- D499: the user answered "Staff card, with confirm" for the access switch, placed "on the staff card on Android and in the staff window on Windows". S05 asks for a row without buttons, so the switch stays on the small card or moves into the expanded card (S06 lists "active or disabled" as a field). Needs the user's choice.
- D496 (S01): round pencils for details and roles were just put on the row and confirmed on 2026-11-22. S05/S06 move them into the expanded card's edit mode, undoing that row placement; the `EditButton` component is reused.
- D464: the round photo is optional at first sign-in, so staff who skipped it show initials.
- D432: Windows does not keep a picture marked hidden on the PC; same `keep` rule here.

**Examples:**
- Square Help: Square Team app for employers. To edit a team member you select them and then "click Edit next to the section you want to edit", then Save; actions live inside the profile, not as buttons on each list row. https://squareup.com/help/article/7059-square-team-app-for-employers
- Android developers: Compose Material 3 ListItem. Leading content is "such as an icon or avatar", trailing "such as a checkbox, switch, or icon". The user's end-side photo departs from the default on purpose, and takes the trailing slot where a switch normally sits, supporting moving the access switch off the row. https://developer.android.com/reference/kotlin/androidx/compose/material3/ListItem.composable
- Fresha Help: Update team member account details. Managers edit inside the profile through Actions, then Edit, including "the Edit icon on the profile photo"; not from buttons in the list row. https://www.fresha.com/help-center/knowledge-base/team/583-update-team-member-account-details

**Options:**
1. (recommended) Compact row: photo at the end side, name line, "role icon + role · tenure" line, phone; no buttons; the access switch moves into the expanded card. Row shows "#2 name" with the "לא פעיל" tag when access is off, a second line with role icon, role words and tenure, and the phone. Round photo 48 dp on Android, 40 px on Windows, at the end side (left in Hebrew), initials fallback. Row is tappable (S06). Pencils, switch, number change and sign-out move into the expanded card.
2. The same, but the access switch stays on the compact row: quick toggle, but the photo shares the end side with a switch that signs someone out, inviting mis-taps.
3. The same, with a kebab menu for number change and sign-out: adds a menu the user did not ask for.

**Questions for the user:**
- S05 (staff list row without buttons): where should the D499 on/off access switch go once the buttons leave the row?
  - Only inside the expanded card (Recommended): the row shows just the greyed look and the "לא פעיל" tag; the switch keeps its confirmation.
  - Also on the small row.
- S05 (staff list row without buttons): where should "change phone number" and "sign out of all devices" go?
  - Inside the expanded card (Recommended): phone change becomes the phone field's edit (S07); sign-out a button at the bottom of the card for those allowed.
  - A three-dot menu on the small row.

**Claude's rulings:**
- The photo comes from the person's staff card in the branch of the path (per-branch), added last to `StaffRow` as optional `photo: MediaRef` with `photo_hidden`, like `TeamMember`. No photo shows initials. Cost if wrong: a person in two branches may show a different photo in each.
- Reuse each app's RemoteImage-plus-Avatar pairing (Android TeamList.kt:117-127, Windows TeamList.tsx:45); do not build a new avatar. Windows keeps the D432 `keep` rule.
- Photo size 48 dp Android, 40 px Windows; the expanded card uses a larger size (S06).
- Tenure phrase: years and months in the viewer's language, rounded down to whole months, "less than a month" under one month, nothing when there is no start date or it is in the future. Proposal: "ותק: 2 שנים ו-3 חודשים". Final wording waits for the user's Hebrew check (D319).
- The role line keeps all roles joined with " · " and S08's role icons; tenure follows the last role.
- Greying of staff with access off and the `staff.access.offTag` tag stay (D499).
- The "טרם בוצעה כניסה ראשונה" line and S07's unverified ribbon stay on the small row: status, not actions.

**Size:** M

**Depends on:** S04, S08, S07 (ribbon), S06 (where the moved controls land).

### S06: Expanding staff card with edit mode

**Asked:** Staff cards expand on tap: a bigger round photo at the top middle, a pencil edit button in a top corner (by language), then the small card's info without the phone, then every detail in fields that stay read-only until the pencil turns on edit mode. Only the vice manager and above may edit. Fields: active or disabled, role, phone, gender, date of birth, home address, email, the branches (never editable), and the default weekly availability ("more on that later").

**Today:**
- Staff list rows are not tappable: `OmniCard(onClick = null, ...)` (apps/android/app/src/main/kotlin/dev/omni/pilot/staff/StaffViews.kt:220). Editing is split across windows. The details pencil opens `EditNamesDialog` (:185-191): names, gender and birth date in one confirm (names first, then `PATCH .../staff/{id}/details` with the returned version; members/EditNamesModel.kt:86-99; Windows renderer/members/EditNamesDialog.tsx:44-51; client packages/api-client/src/client.ts:690-693). The roles pencil and Add open `StaffDialog` (:299-351) with a required reason and confirmation. The D499 switch is at :239-258 (`AccessConfirmDialog` :276). Number change is `RecoveryDialog` (ID-checked tick and reason; accounts/RecoveryModel.kt:36-56; `recoverAccount`, client.ts:424-425). Sign-out is `SessionsRevokeDialog` (`revokeStaffSessions`, client.ts:420).
- `StaffRow` returns gender, birth_date, email, home_address to `staff.admin` only (packages/api-contract/src/staff.ts:38-46). There is no manager route for email or home address: the strict details body refuses those keys (staff.ts:108-119; D467).
- Permissions (packages/booking-domain/src/roles.ts:94-99): `staff.admin` is held by branch manager, vice manager, area manager and CEO ("vice manager and above"). `staff.access` (D499 switch) is held by branch manager, area manager and CEO only. `staff.sessions_revoke` and `accounts.recover` follow `staff.admin`. Android mirrors in staff/StaffRules.kt:115-129 and StaffListModel.kt:89-155; the names pencil shows on the actor's own row, while access, recover and revoke never do.
- The person's other branches are not in the contract (list returns `roles` for the path branch only, staff.ts:18-22).
- A default week per provider exists on the server: `app.availability_templates` per provider profile and branch (supabase/migrations/20261019000400_availability.sql:7-24) with `GET/PUT /branches/{id}/providers/{profile_id}/availability-template` (apps/api/src/routes/provider-availability.ts:168-231); D185 lets a branch manager edit any provider's default week with a reason. Neither app has a screen for it.
- Windows page mirrors Android (apps/desktop/src/renderer/staff/StaffPage.tsx:116-163, StaffWindow.tsx, RoleChips.tsx) without recover or revoke; its bridge has no call (renderer/staff/api.ts:12-18).

**Windows:** Yes. The Windows row expands inline: pencil in the top corner by direction, photo top middle, same fields, Save and Cancel at the bottom, Escape as Cancel. Windows gains number change and sign-out (D431); the desktop bridge needs `recoverAccount` and `revokeStaffSessions` added.

**Conflicts:**
- D467: a manager may not edit a staff member's email or home address today; S06 makes both editable by vice manager and above. This newer explicit wish overrides D467 for staff; record a revision and keep the person's own edit in Settings.
- D499: the "active or disabled" field is the per-branch access switch, given to branch manager and above; the vice manager cannot use it. In edit mode the vice manager should see it read-only unless the user changes D499.
- D157: multi-step writes run in one server transaction. One Save over separate calls is atomic per call, not per card. The recommended option keeps each guarded write and stops at the first refusal; a fully atomic Save needs a new route (option 2).
- D097 / D378 / accounts.recover: a phone change needs the in-person ID check and a reason and signs the person out everywhere; Save must keep that (see S07).
- D137 / D297 / D298: role edits need a reason and confirmation and obey the grant rule (area manager and CEO roles are operator-only; granting branch manager needs `staff.grant_branch_manager`).
- D335: gates follow permissions (`staff.admin`, `staff.access`, `accounts.recover`, `staff.sessions_revoke`), never role names; a guard test fails on a new role-name comparison.
- D408: a manager sees only their own branch. Listing the person's other branches must not reveal branches the viewer does not manage.
- D106 / D139 / D185: the "default weekly availability" matches the existing per-provider, per-branch default week; only trainers and consultants have one.
- D496: edit-mode pencil is round, on the theme's accent fill, at the end of the heading row (left in Hebrew), no visible words, old words as screen-reader label.
- D374: the expanded card is part of the one UI/UX bundle (D143/D144/D424; yellow never text on white).

**Examples:**
- Material Design (M1, archived): Expansion panels. A panel is "a lightweight container" with summary information when collapsed; "Upon selection, a collapsed panel expands, allowing users to add or edit information." Arrow points down collapsed and up expanded. Does not say whether several may be open; M3 has no equivalent. https://m1.material.io/components/expansion-panels.html
- Android developers (Wear OS): Expandable items. Expansion animates "in one smooth motion", and the expand icon is right-aligned for LTR and left-aligned for RTL; matches placing controls by direction. https://developer.android.com/design/ui/wear/guides/components/expandable-item
- Apple HIG: Sheets. "If you provide a Done button, always pair it with a Cancel button..."; with unsaved changes on swipe-dismiss "use an action sheet to let them confirm their action." https://developer.apple.com/design/human-interface-guidelines/sheets.md
- Apple developer documentation: SwiftUI EditButton. "A button that toggles the edit mode environment value"; shows "Done" while active; the standard read-only/edit toggle. https://developer.apple.com/documentation/swiftui/editbutton.md
- Fresha Help: Update team member account details. Manager opens a member, Actions, Edit, saves "in the top right" on desktop or "at the bottom" on mobile. "It is not possible to change a team member's email address on their behalf"; for members with their own profile, details are editable "except their email address and mobile number". S06 departs by letting managers edit both. https://www.fresha.com/help-center/knowledge-base/team/583-update-team-member-account-details
- Google Contacts Help: Edit or delete contacts. "You can't change details that automatically come from" the contact's own profile; fields owned by the person stay locked for others, a precedent for D467. https://support.google.com/contacts/answer/7280886?hl=en
- Android developers: Predictive back gesture. The "Are you sure..." handler is "enabled when the user enters data into a form, and disabled otherwise"; fits Back as Cancel only in edit mode. https://developer.android.com/guide/navigation/custom-back/predictive-back-gesture
- Square Help: Create and manage multiple locations. Each location gets its own business profile including "specific business hours"; matches the per-branch default week. https://squareup.com/help/article/5834

**Options:**
1. (recommended) Expand in place, one card open at a time, edit mode inside the card; Save chains the existing guarded writes. A tap expands the row: 96 dp photo top middle, D496 pencil at the end of the header row, the small card's info without the phone, then labelled read-only fields. For `staff.admin` the pencil turns on edit mode (inputs; Save and Cancel at the bottom). Save extends the EditNamesDialog pattern: names, then one details write now also carrying email, home address and start date, each with the version the previous call answered; then, only if changed, roles (reason), access (D499 confirmation) and phone (ID tick and reason, S07). One review step lists every change. The first refusal stops the chain and the card stays in edit mode showing what was saved.
2. New atomic PATCH for the whole card: one transaction (D157 to the letter), but must reproduce lock order and permission checks of roles, access and recovery (recovery takes the "phone:" advisory lock first and signs the person out); large and risky for a pilot.
3. Full-screen staff page instead of an expanding card: easier for focus, long forms and Back, but the user asked for an expanding card.

**Questions for the user:**
- S06 (expanded staff card): D499 lets only the branch manager and above turn access on and off. In edit mode, who may change the "active or disabled" field?
  - Branch manager and above; the vice manager sees it read-only (Recommended): keeps D499.
  - The vice manager too: revise D499.
- S06 (expanded staff card): the read-only "branches" field lists the person's branches. Which ones may it show?
  - Only branches the viewer manages (Recommended): keeps D408 isolation.
  - Every branch the person is assigned to: shows the whole chain footprint to any editor.
- S06 (expanded staff card): you said "more on that later" about the default weekly availability. The server already keeps a default week per trainer and consultant per branch (D106, D139, D185), but neither app has a screen. What should the card show now?
  - Leave it out until you describe it (Recommended).
  - A read-only summary of the default week: days and hours in this branch, trainers and consultants only, no editing.
- S06 (expanded staff card): managers will now be able to change a staff member's email and home address, which until now only the person could (D467). Should the person be told?
  - Yes, an inbox notice to the person (Recommended): adds one notice type.
  - No notice: only the audit row records it.

**Claude's rulings:**
- Edit-mode fields: Hebrew and English names are editable too, as for `staff.admin` (D442), though the user's list leaves them out; phone, gender, birth date, address, email, start date (S04), roles and access as listed. Branches read-only in every mode. Cost if wrong: names could stay behind their own pencil.
- Read-only fields look like text with a muted label, not greyed inputs; empty shows a dash. In edit mode fields take the existing `OmniTextField` look; gender uses the existing choice control and birth date `BirthDateField` (Windows `GenderBirthFields`).
- Managers' email and home-address edits extend `UpdateStaffDetailsBody` under `staff.admin` within the rank rule (`outranks`), audited with actor and expected version. The person's own `PATCH /me/details` stays. Revises D467; needs a new decision row.
- The own row keeps the pencil for what the actor may already change about themselves (names, gender, birth date, start date; StaffListModel.kt:92). Access, phone change and sign-out stay hidden on the own row (StaffListModel.kt:110, :150-155). Own email, address and photo stay in Settings.
- A person who outranks the actor shows no pencil (the `outranks` rule as roles today, `mayChange`).
- Only one card is expanded at a time; expanding another closes the first and asks to discard unsaved edits. Expanded state is held by the screen, not inside the lazy item (as the existing windows, StaffViews.kt:90).
- Tapping the photo opens the larger picture viewer; no upload from here.
- "Sign out of all devices" sits at the bottom of the expanded card, only for `staff.sessions_revoke` holders, hidden in edit mode so it cannot be mistaken for Save.
- If the default week is shown later it belongs to the branch of the path.
- The phone is a field below the header, not part of it: the header repeats name, staff number, role and tenure only.

**Size:** L

**Depends on:** S05, S04, S08, S07, D500 plan (phone pool rules touch the phone field).

### S07: Edit mode Save/Cancel, new-number code, unverified marker

**Asked:** Edit mode has Save and Cancel at the bottom, and Android Back does the same as Cancel. When a manager saves a new phone number, a WhatsApp code goes to the new number at once. Until the staff member verifies it, the small card shows an "unverified" ribbon and the expanded card shows an "unverified" tag by the phone field.

**Today:**
- Number changes go through `accounts.recover` (`POST /branches/{id}/recoveries`, packages/api-client/src/client.ts:424-425): the manager ticks that ID was checked in person and writes a reason (accounts/RecoveryModel.kt:36-56, RecoveryDialog). The server changes the phone row at once and drops the account's verified phone, every session, every push token and the Windows PIN. It sends no code. The person's next code or desk sign-in for that number completes the recovery (supabase/migrations/20261107000600_account_recovery.sql:1-12). State lives in `recovery_requests` (`pending_revocation`, `awaiting_verification`; one unfinished row per staff member and per new number, :21-27).
- A staff row's `state` is `invited | active | disabled` (packages/api-contract/src/staff.ts:13); `invited` means no account has verified the phone yet (D306), shown as "טרם בוצעה כניסה ראשונה" / "Not signed in yet" (`staff.invited`, StaffViews.kt:237). `StaffRow` has no "unverified" field, no ribbon, and nothing sends a code on save.
- Every code challenge belongs to the requesting app install: `sign_in_code_start` takes the client, `install_id` and key (apps/api/src/routes/sign-in.ts:89-94). A code sent at Save could not be typed into the person's app today. Limits (apps/api/src/verification/limits.ts:8-19): code lives 5 minutes, resend waits 60 seconds, 5 sends an hour per number. Template is copy-code with "For your security, do not share this code" and 5-minute expiry (docs/pilot/WHATSAPP_SETUP.md:48-51).
- Android edit screens already intercept Back (`BackHandler` in branch/edit/BranchInfoEditScreen.kt and CardEditScreen.kt; `BlockLeaving` in ui/LeaveGuard.kt:22-23). Windows has no recovery UI and its bridge has no recover call (renderer/staff/api.ts:12-18).

**Windows:** Yes: same ribbon and tag, Save and Cancel at the bottom, Escape for Cancel. The Windows staff section gains the number change it lacks (bridge call added), and unverified staff show the ribbon there too. Back is the only Android-specific part.

**Conflicts:**
- D097 / D378: a number change needs the manager's in-person ID check and the person's next sign-in proves the new phone. A code at Save fits the desk flow but is not what the pipeline does today; a person without WhatsApp finishes by desk sign-in.
- D200 / WHATSAPP_SETUP: codes go only through the WhatsApp authentication template, "used for codes only" and requested by the person. A send at the manager's Save is a new kind of trigger. Meta advises "Confirm the user's WhatsApp phone number before sending". Nothing goes out live without the user's go-ahead (environment.md).
- Install-bound challenges (sign-in.ts:89-94): a Save code has no install, so the person's app cannot use it. The server must keep the challenge unbound and hand it to the first sign-in for that number within five minutes instead of sending a second message (like D498's "I got the code").
- D461 / D497 / D498: send limits and the five-minute code; a Save code expires if the person is not at their phone, and they then ask for a fresh one. The manager's Save and "send again" count against the number's sends.
- D500: D500's confirmation covers a new staff card or access turned back on. Whether a number change onto a number in the same branch's member pool moves it to the staff pool is not decided and the D500 plan does not cover recovery. Settle it before S07.
- S03 (D377, D389): the change signs the person out of every branch. Refusing a manager who does not manage all of the person's branches is a new rule; today's recovery allows it.
- S06 / D467: Save and its review step must keep the ID-checked tick and the reason.

**Examples:**
- Meta for Developers: WhatsApp authentication templates. An app that lets people get codes through WhatsApp "must use an authentication template"; disclaimer "For your security, do not share this code"; expiry 1 to 90 minutes. Advises "Confirm the user's WhatsApp phone number before sending the one-time password or code." Does not forbid a send the person did not request. https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/authentication-templates/authentication-templates/
- Meta for Developers: Autofill button authentication templates. The documented one-tap flow starts "When a user in your app requests a one-time password or verification code", with a handshake. The project uses copy-code, so a send at Save is technically possible; the documented flow is still user-initiated. https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/authentication-templates/autofill-button-authentication-templates/
- Microsoft Learn: Manage authentication methods for Microsoft Entra MFA. An admin adds or changes a phone method by typing the number; "Require re-register MFA" deletes phone methods and the user sets up a new one "the next time they sign in". Verification stays with the user. https://learn.microsoft.com/en-ie/Entra/Identity/Authentication/howto-mfa-userdevicesettings
- Fresha Help: Update team member account details. "It is not possible to change a team member's email address on their behalf"; details editable "except their email address and mobile number". Contact identifiers belong to the person. https://www.fresha.com/help-center/knowledge-base/team/583-update-team-member-account-details
- Android developers: Predictive back gesture. Enable a back callback from observable UI state; the "Are you sure..." handler is enabled when data is entered. So Back is Cancel in edit mode only. https://developer.android.com/guide/navigation/custom-back/predictive-back-gesture
- Apple HIG: Sheets. Pair Done with Cancel; with unsaved changes "use an action sheet to let them confirm their action". https://developer.apple.com/design/human-interface-guidelines/sheets.md

**Options:**
1. (recommended) Send the code at Save; the person's sign-in on that number picks it up; a manager "send again" on the card; ribbon until the sign-in. Matches the user's wording and the desk flow (D097, D378). The review step shows the new number large for confirmation. On Save the server starts the recovery and a code challenge for the new number that no install owns yet; the first sign-in for that number within five minutes goes straight to the code step with it instead of sending a second message. Same per-number limits and template. A mistyped number or one without WhatsApp shows up while the person is still at the desk. Ribbon shows while the recovery is `awaiting_verification`; the phone field carries a "לא מאומת" tag and a "send again" button; both clear when the person signs in with the new number by code or at the desk.
2. Send nothing at Save; the ribbon shows until the person signs in: today's pipeline, no new kind of send; closer to Meta's and Entra's flows, but not what the user asked for.
3. Send the code at Save with no manager resend: smaller, but an expired code leaves the manager nothing to press.

**Questions for the user:**
- S07 (staff phone number change): should a WhatsApp code go to the new number as soon as the manager saves, as you wrote? The code lives five minutes, so it helps only if the person signs in on their phone then, usually at the desk during the ID check.
  - Yes, send at Save, used by the person's sign-in, with "send again" on the card (Recommended).
  - No, the person asks for the code on the sign-in screen.
- S07 ("unverified" ribbon): staff added but never signed in show "טרם בוצעה כניסה ראשונה" today. Should they show the same "לא מאומת" ribbon instead?
  - Yes, the same ribbon (Recommended).
  - Only after a number change: new staff keep today's line.

**Claude's rulings:**
- Back and Escape act as Cancel only while edit mode is on (`BackHandler(enabled = editing)`). In read mode, Back first collapses the card, then leaves the screen.
- Cancel or Back discards at once when nothing changed; otherwise asks "לבטל את השינויים?" with "המשך עריכה" and "ביטול השינויים". Cost if wrong: one extra tap.
- The server is the source of the unverified state: a new optional `phone_verified` on `StaffRow` (after `access`), derived from `invited` or an unfinished `recovery_requests` row. Cost if wrong: the ribbon could lag by one list reload.
- The ribbon is a corner band or tag with the word, never colour alone; neutral border colour with text, never yellow text on white.
- Manager's "send again" reuses `phone.resend` ("שליחה חוזרת" / "Resend code") with D495's one-colour WhatsApp mark, not WhatsApp green (D460 is for buttons that open WhatsApp). Tag "לא מאומת"; line under the phone "הקוד תקף לחמש דקות.". Final wording waits for the user's Hebrew check (D319).
- The code is never read out to the manager or typed on the manager's device.
- A live code is sent only after the user's explicit go-ahead; local and staging runs use the fake or dev verify mode.
- Windows reads the same `StaffRow` state; no desktop-only logic beyond the bridge call.

**Size:** L

**Depends on:** S06, D500 plan (whether a number change moves a member-pool number), S03 (account-wide sign-out semantics), W2/W3 (D497, D498: the sign-in step that picks up an existing code).

### S08: An icon per role

**Asked:** Give each role an icon that shows in staff lists and dropdown menus.

**Today:**
- Roles appear as words only. The staff list joins role words with " · " (apps/android/app/src/main/kotlin/dev/omni/pilot/staff/StaffViews.kt:83-88; apps/desktop/src/renderer/staff/StaffPage.tsx:137-139; StaffWindow.tsx:80). Role chips use `ChoiceChip(roleLabel(r))` (StaffViews.kt:333; renderer/staff/RoleChips.tsx:41). Settings shows the acting role as text with a role switcher built from `account.role.*` keys (account/SettingsScreen.kt:141, :150-154, `roleKey` :221-231; apps/desktop/src/renderer/account/AccountPage.tsx:175-177, :191-198). The remembered-account card and Windows tiles show role words (onboarding/RememberedCard.kt:126; renderer/auth/Remembered.tsx:77). Branch team lists show trainer and consultant words (branch/TeamList.kt:47-55; renderer/branch/TeamList.tsx:24-28).
- Dropdowns listing staff: booking form's staff field (`book-staff`, appointments/staff/BookingScreen.kt:134-141) and tour giver (`tour-giver`, tours/TourBookScreen.kt:79-86). `DropdownOption` has no icon slot (ui/OmniDropdown.kt:46). On Windows these are native `<select>` controls that cannot draw an icon (renderer/appointments/ChoiceSelect.tsx:30, used by BookDialog.tsx and TourDialog.tsx; renderer/calendar/ProviderFilter.tsx:25).
- Every icon is Phosphor duotone (MIT) in two mirrored files a test keeps identical: apps/android/app/src/main/kotlin/dev/omni/pilot/ui/AppIcons.kt (licence note :10-16) and apps/desktop/src/renderer/ui/icons.ts. The set already has User, Users, UserCheck, UserCircleGear, IdentificationCard, Buildings and MapTrifold. UserCheck is the desk approvals title icon (desk/DeskApprovalsScreen.kt:70) and MapTrifold the location editor's (branch/edit/LocationEditScreen.kt:78). No role-to-icon mapping exists. Roles: trainer, consultant, receptionist, manager (branch manager), vice_manager, fitness_manager, area_manager, chain_admin (shown "CEO" in English; packages/strings/src/catalog.en.ts:107-108; Hebrew catalog.he.ts:141-149).

**Windows:** Yes, in lists, role chips, Settings and remembered tiles, using the same Phosphor set: add the same shapes to `icons.ts`. Windows' staff dropdowns are native `<select>` controls and cannot show icons; icons there mean a custom listbox with keyboard and screen-reader work, otherwise the handoff records them as not paired (D431).

**Conflicts:**
- D445: every icon is Phosphor duotone with the licence in THIRD_PARTY_NOTICES.md; role icons come from the same set and weight. For D445 the user chose each icon row by row from a sheet, the precedent for choosing role icons.
- D143 / D144 / D424: icons take the text colour with the duotone tone at 20%; yellow never text on white.
- S32 / S33 (open): the views menu and group pill list staff and views and rework the staff pickers, so the role-icon mapping should be one shared function per app.
- S25 (held): of the branch page the user said "in this page specifcally leave it as it is" (about its edit button). Icons beside the team list's role words do not touch that button, but change nothing else on the page.
- D431: icons in Windows dropdowns need a custom listbox; defer dropdowns on both apps together or record the gap.

**Examples:**
- Nielsen Norman Group: Icon usability. "A text label must be present alongside an icon to clarify its meaning", "most icons continue to be ambiguous to users"; each role icon sits beside the role word, never alone; reusing a shape that means something else adds ambiguity. https://www.nngroup.com/articles/icon-usability/
- Composables Icons: Phosphor handshake. Duotone Handshake exists; related list shows Headset and Heartbeat. https://composables.com/icons/icon-libraries/phosphor/handshake
- Composables Icons: Phosphor barbell. Barbell exists with duotone style; related list shows Briefcase. https://composables.com/icons/icon-libraries/phosphor/barbell
- Composables Icons: Phosphor crown. Crown page with a duotone variant, so the proposed CEO shape exists. https://composables.com/icons/icon-libraries/phosphor/crown
- Square Help: Square Team app for employers. Team profiles list the permission set and job by name, with no role icons, so role icons are an addition rather than a copied pattern. https://squareup.com/help/article/7059-square-team-app-for-employers

**Options:**
1. (recommended) One Phosphor duotone icon per role beside the word, chosen by the user from a candidate sheet, in one shared role-icon map per app. Candidates: trainer Barbell, consultant Handshake, receptionist Headset, branch manager Briefcase, fitness manager Heartbeat, CEO Crown. Vice manager and area manager need shapes not already used as page icons (UserCheck, MapTrifold are taken); the user picks from two or three candidates per role, as for D445. Icon 20 dp before the role word in staff rows, role chips, Settings role line and switcher, remembered card and team list; people with several roles show each icon before its word.
2. An icon only for the highest role in rows: shorter rows, but other roles lose their icons.
3. Coloured role badges: competes with appointment-type colours and breaks the white, grey, black, yellow look.

**Questions for the user:**
- S08 (role icons): how should the eight role icons be chosen?
  - Pick from a sheet of 2-3 Phosphor candidates per role (Recommended).
  - Use the proposed set as is: trainer barbell, consultant handshake, receptionist headset, branch manager briefcase, vice manager person with a check, fitness manager heartbeat, area manager map, CEO crown. Two already mean desk approvals and location in the app.
- S08 (role icons): which "dropdown menus" should get the role icons now?
  - Role pickers now; staff dropdowns with S32/S33 (Recommended): now the role chips, Settings role switcher and lists; the booking staff field and tour giver get icons when S32/S33 rework the pickers.
  - Every staff dropdown now as well: Android adds an icon slot; Windows replaces native selects in booking, tours and calendar filter with a custom list (larger).

**Claude's rulings:**
- The icon is decorative where the role word sits beside it and hidden from screen readers. Only a role shown without text would get the word as content description. Cost if wrong: screen readers announce the role twice.
- Size 20 dp/px inline and 24 in chips, never below 16.
- One shared role-to-icon function per app (Kotlin, and TypeScript in `packages/client-core/src/roles.ts` or desktop `ui/`). A test asserts each of the eight roles has an icon. It is a display mapping, not a gate, so D335's role-name guard test needs a matching allowance.
- Each new shape is copied into both `AppIcons.kt` and `icons.ts` from the same Phosphor SVG with the licence unchanged; `titleIcon.test.tsx` keeps the files identical.
- On the branch page, icons go only beside the team list's existing role words; the edit button and layout stay (S25 held).

**Size:** S

**Depends on:** None.

## Calendar grids and views

### S09: Taller hour rows in the weekly grid

**Asked:** In the weekly grid, tours are only 10 minutes, so their blocks are thin lines; make every hour row taller, even if the user must scroll more.

**Today:**
- Android: WeekGrid draws an hour at 72 dp (apps/android/app/src/main/kotlin/dev/omni/pilot/calendar/WeekGrid.kt:79; D421 raised it from 48), so a 10-minute tour is 12 dp. The tour block gets exactly that height with no floor (WeekGrid.kt:195-199); appointments get MIN_BLOCK 32 (:63, :206). Lanes follow the same rule on purpose: lanesOf draws a tour at its true height so back-to-back tours share one lane (calendar/Lanes.kt:10-16). TourBlock's single line is "◆ סיור · <guest first name>" at 10 sp, clipped not wrapped (tours/TourBlock.kt:71, 83-88). A week column is about 50 dp wide, so the line is cut after the word "סיור" at any height. The Day view uses 64 dp per hour (calendar/DayTimeline.kt:77) and draws tours at true height on purpose (:124-125), about 11 dp. The axis runs 06:00-23:00 (1224 dp at 72, 2448 dp at 144). gridScrollTarget scales with pxPerHour (calendar/GridScroll.kt:11-15).
- Windows: apps/desktop/src/renderer/calendar/TimeGrid.tsx:14 sets PX_PER_HOUR = 72, shared by Day and Week. Appointment blocks have a 24 px floor (AppointmentBlock.tsx:9, 44); the Windows TourBlock has no floor and is drawn at true height (AppointmentBlock.tsx:86-96; tours.css:1-4), a 12 px strip with 11 px text. A Windows test pins the hour to Android's: "the hour is 72 px tall, as on Android (D421, D433)" (apps/desktop/test/renderer/calendar/calendar.test.tsx:31-32).

**Windows:** Yes. Tours are just as thin on Windows (12 px, no floor). D433 matched the Windows hour to Android's 72 px, so Windows takes the value chosen for Android: PX_PER_HOUR (TimeGrid.tsx:14) plus the pinned test. Quarter-hour lines and the slot layer derive from --px-hour (calendar.css:299-327, 525-537), and drag and click-to-book read the same constant (TimeGrid.tsx:84, 103).

**Conflicts:**
- D421: chose "Taller hour rows" 48 to 72 dp and left Day at 64 dp and Windows unchanged. S09 revises the 72, and the 64 if Day is included.
- D433: the user's answer "Taller hours only" made the Windows hour 72 px "as on Android"; pairing keeps the apps equal.
- D420: tap-to-book divides by pxPerHour (WeekGrid.kt:174-180), so it follows the new value with no logic change.
- TourBlock design (TourBlock.kt:61-64): the block deliberately shows the diamond and the word "Tour" so colour is never the only cue; in a 50 dp column the word leaves no room for the guest's name, so a taller hour alone does not make the name readable.
- S21: S21 wants more on each screen and taller hours show fewer hours. The user accepted more scrolling for S09; S09 sets the hour height and S21 gets room from the chrome.

**Examples:**
- VentureBeat: Google Calendar for Android gets 7-day week view, pinch-to-zoom (2015). Google added pinch-to-zoom with the 7-day view; the article does not say what the zoom adjusts, so it shows only that Google offered a zoom rather than one fixed density. https://venturebeat.com/ai/google-calendar-for-android-gets-7-day-week-view-pinch-to-zoom-drive-integration-for-events-and-more
- PhoneArena: Google Calendar's Material 3 Expressive makeover. Day view time slots go into containers with lines easier to see. (WebFetch returned 403; from the search summary.) https://www.phonearena.com/news/calendar-app-to-get-material-3-redesign_id173057
- Lukas Mathis, "Information Density and Android's Calendar" (2014). Criticises a week view showing only "seven hours of each day", and says hiding information is never an acceptable simplification. A caution: at 144 dp about 4 to 4.5 hours fit on a phone at once (8 to 9 today). https://ignorethecode.net/blog/2014/11/23/info_density_android_cal/
- NN/g: Touch Targets on Touchscreens. Targets of at least 1 cm by 1 cm; a 12 dp tour block is far below, supporting a taller block. https://www.nngroup.com/articles/touch-target-size/

**Options:**
1. (recommended) Hour 144 dp in Week and Day; tours keep their true height (24 dp) and show the guest's first name at 12 sp. Week doubles and Day goes from 64 to 144 dp. A 10-minute tour becomes 24 dp (one 12 sp line), a 60-minute block 144 dp. About 4 to 4.5 hours fit on a typical 915 dp phone (8 to 9 today), over 2448 dp of scroll. Tours get no floor: at 144 dp their true height is already 24 dp, and a floor would overlap back-to-back tours (lanes use true height). One constant per grid; the opening scroll still targets now minus one hour.
2. Hour 120 dp: a tour becomes 20 dp, one line at 11 sp; about 5 to 5.5 hours on screen; grid 2040 dp.
3. Hour 180 dp: a tour becomes 30 dp (two short lines); about 3.5 hours on screen; grid 3060 dp; 60-minute sessions look very large.
4. Pinch to zoom, remembered per device: starts at 96 dp and pinches between 72 and 216 dp; most flexible, but competes with the sideways week swipe (D422) and vertical scroll and needs a stored value.

**Questions for the user:**
- S09, week grid hour height: today one hour is 72 dp, so a 10-minute tour is a 12 dp sliver. How tall should one hour be?
  - 144 dp (Recommended): a tour becomes 24 dp, one readable line with the guest's first name; about 4 to 4.5 hours on screen (8 to 9 today).
  - 120 dp: a tour becomes 20 dp; about 5 to 5.5 hours.
  - 180 dp: a tour becomes 30 dp, can show two lines; about 3.5 hours.
  - Pinch to zoom: starts at 96 dp, 72 to 216 dp, remembered; can clash with the week swipe.
- S09, Day view: tours are just as thin there (64 dp an hour, about 11 dp). Should Day get the same taller hour?
  - Yes, same hour as the week (Recommended).
  - Week only.

**Claude's rulings:**
- Tours get no minimum height; at 144 dp the true height is already 24 dp. Cost if wrong: if a smaller hour is chosen later, tours get thin again, and a floor added then must also change lanesOf for tours in both apps (Lanes.kt and the client-core copy) or back-to-back tours overlap.
- In the Week grid only, the tour block reads "◆ <guest first name>" without the word "סיור" (a 50 dp column cuts the line right after it). Diamond and violet tint (hatch on Windows) stay the non-colour cue and the accessible name keeps "סיור". Day view and lists keep the word.
- TourBlock text goes from 10 sp to 12 sp once a tour is 24 dp.
- Keep the 06:00-23:00 span and gridScrollTarget (now minus one hour, or half an hour above the first block).
- Windows uses the same number as Android in px (D433). Update the "hour is 72 px" test and tests that compute tops from PX_PER_HOUR. The Windows tour text stays (wider columns).

**Size:** S

**Depends on:** None.

### S21: Week and month grids with as much screen as possible

**Asked:** Give the week and month grids (all roles) as much of the screen as possible: tall vertical cells with more information and bigger text, the grid stretched to the bottom, the plus button floating over the grid (moved elsewhere only if it hides a day), and the month view revamped completely.

**Today:**
- Android staff calendar (apps/android/app/src/main/kotlin/dev/omni/pilot/appointments/staff/StaffCalendarScreen.kt): a Column with 16 dp side padding and 12 dp gaps (:121) holds CalendarTopBar with 24 dp top padding (:124-130); the ProviderPicker chip row, 48 dp (:131-139; ProviderPicker.kt:90-148); an error banner; then the body, weighted to fill, with bottom padding contentBottomPadding(8.dp) so it ends above the glass tab bar (:143-150; ui/Screen.kt:56). The plus is a GlassFab at BottomEnd, 16 dp from edges, in every view including Month (:158-169); in Hebrew it sits at the lower left over the Saturday column.
- WeekGrid has a heading row of at least 56 dp (WeekGrid.kt:120-146) and 7 dp padding above and below the hours (:154). MonthGrid (calendar/MonthGrid.kt:122-208) is already the D421/D423 Outlook-style grid; weeks share the height with a 64 dp minimum (:102, :143); weekday row 24 dp with 13 sp letters (:101, :147-156); 0.5 dp lines; day number 12 sp (:88). Chips are 16 dp showing only the start time at 11 sp (:141, :237-243), last line "+N" (:187-198). The member screen has the same shell (appointments/member/MemberAppointmentsScreen.kt:110-137) with MemberTop between bar and body and no floating plus.
- The user's reference (IMG_1775.PNG, Outlook for iOS Month) shows a full-width grid ending at the top of the floating tab bar, title-only chips cut with an ellipsis, and the add button over the blank cells after the month's last day.
- Windows: the calendar section fills the window (calendar.css:4-13, 199-211) and weeks share the height with a 104 px minimum (calendar.css:637-642). Month chips show time and member name at 12 px with a fixed MAX_CHIPS = 3 ("a fixed count, so the cell reads the same at any window size", MonthView.tsx:11-12, :19, :115-132; calendar.css:729-737). The plus is a "New appointment" header button (CalendarPage.tsx:278-280); no floating plus.

**Windows:** Mostly already true, and D433 settled the rest. The Windows calendar fills the window, weeks share the height, chips carry time and name. The user answered "The month stays: its wide cells already fit time and name" and kept the Windows calendar top with header buttons (D433). So S21 is not paired on Windows: no floating plus, no edge-to-edge change, MAX_CHIPS = 3 stays unless D433 is reopened. The handoff says this.

**Conflicts:**
- D421: built today's month: chips with start time only at 16 dp at the user's answer "Start time (Recommended)", weeks at least 64 dp. Its ruling "the + button keeps its corner and may cover part of the last week's corner cell" is revised by "moved elsewhere only if it hides a day". "Revamped completely" replaces chip content and sizes.
- D420: the user answered "Yes, keep it (Recommended)" to the yellow + at the bottom corner as the add button, supporting a floating plus in every view.
- D433: on Windows the user kept the month (up to three chips then "+N more") and the calendar top; dropping MAX_CHIPS or moving the plus would revise those answers.
- D423: chose the Outlook top row and weekday row as part of the grid; S21 keeps both and tightens them.
- D419: no count line above calendars; stays removed.
- D422: Month pages up and down one month per swipe.
- D437: the title icon takes width in the top row; CalendarTopBar already drops it when the title needs room.
- S32: moving the person picker into the pill removes the chip row (48 dp plus a 12 dp gap), the largest piece of vertical chrome; most of S21's gain depends on it.
- S35 / S26: if the bottom bar changes, the grid's bottom edge changes; reading LocalBottomInset follows automatically.
- D374: UI/UX is one bundle; S21, S30 and S33 are judged together.
- D380 / D381: the dense multi-provider view will need even more screen, so the month cell must be able to hold several providers' chips later.

**Examples:**
- Outlook for iOS Month view (the user's screenshot IMG_1775.PNG, kept outside the repository) and Microsoft support "How do I switch to Month view?". Month grid edge to edge with no side margin, ending at the top of the floating tab bar; chips show title only, cut with an ellipsis; the floating add button sits over blank cells after the month's last day; title shares one top row with a two-icon pill. https://support.microsoft.com/en-US/Outlook/how-do-i-switch-to-month-view
- PhoneArena: Google Calendar's Material 3 Expressive makeover. Month days separated by rounded corners instead of straight lines (WebFetch 403; search summary). https://www.phonearena.com/news/calendar-app-to-get-material-3-redesign_id173057
- Android Developers: FAB menu (Material 3). Official sample places the FAB at BottomEnd over the content and hides it on scroll with animateFloatingActionButton; a floating button over scrolling content is the platform pattern. https://developer.android.com/develop/ui/compose/components/fab-menu
- NN/g: Touch Targets on Touchscreens. Minimum about 1 cm by 1 cm; a day cell about 55 x 110 dp is comfortable; chips inside are not separate targets since the cell opens the day as one stop (D421). https://www.nngroup.com/articles/touch-target-size/
- Lukas Mathis, "Information Density and Android's Calendar" (2014). Hiding information is never an acceptable simplification; month view showed too little; supports putting "who" in a month cell. https://ignorethecode.net/blog/2014/11/23/info_density_android_cal/

**Options:**
1. (recommended) Edge-to-edge grids; month chips show a name, bigger; the plus stays floating and the last row's corner is kept clear. Grids lose their 16 dp side margins (about 32 dp or 8% more width); the title row keeps its margins. Top row's 24 dp top padding shrinks and the person chips leave for the pill (S32), freeing about 60 dp. Weekday row about 28 dp with 14 sp letters, day number 14 sp. Month chips 18 dp at 12 sp showing the first name (a tour shows "◆" and the guest's first name), about 4 per 110 dp cell, then "+N". The yellow plus stays floating in every view (D420). In Month, when the last row's end cell (Saturday, bottom left in Hebrew) is a day of the month, that cell stops its chips above the button and shows "+N" sooner; when it is a neighbouring month's day, nothing changes.
2. Same layout, but in Month the plus moves into the top pill: no cell ever covered, but the button changes place between views, needs a reach to the top, and revises D420 for Month (the researcher's original recommendation).
3. Month shows a coloured dot or count per day and a list of the selected day below: contradicts "stretch all the way to the bottom" and "tall cells with more information".

**Questions for the user:**
- S21, month view on the phone: what should each line in a day cell show? Today it is the start time only at 11 sp (your D421 choice).
  - First name, bigger (Recommended): like Outlook's titles, "דנה" at 12 sp on the type colour's tint; a tour shows ◆ and the guest's first name; about 6 letters fit; time one tap away in the day.
  - Time over name, two lines: each item twice the height, 2 to 3 items before "+N".
  - Start time, bigger: 13 sp, never cut, but you must open the day to see who.
- S21, month view: once the month fills the screen, where should the yellow plus button sit?
  - Floating, with the corner cell kept clear (Recommended).
  - In the top pill, in Month only.
  - Always in the pill, never floating.
- S21, phone grids: should the week and month grids use the full width, and where should they end at the bottom?
  - Full width, ending at the bottom bar (Recommended): the grid ends at the top of the glass bar as in your Outlook picture.
  - Full width, continuing under the translucent bar: the bar covers part of the last row, so the month scrolls a little.

**Claude's rulings:**
- Weekday row stays a grid row at about 28 dp with 14 sp letters (from 24 dp and 13 sp), day number 12 to 14 sp.
- On a member's own calendar the month chip keeps the start time, not a name (a member's sessions are with their own trainer). MemberTop stays above the grid.
- A couples session's chip shows the first member's first name followed by "+".
- A cell stays one screen-reader stop saying the day and its count (D421); neighbouring months' days stay dimmed and not tappable.
- Windows is not paired (D433); the handoff names the floating plus, edge-to-edge and chip changes as not paired, with D433 as the reason.

**Size:** L

**Depends on:** S32, S09, S30.

### S24: Android Back returns to the first calendar view

**Asked:** After opening the month view and then moving to other views, the Android back button should return to the view the person was on first.

**Today:**
- Android: views are plain state, not navigation entries. The staff view model keeps `state.view` and the remembered view (appointments/staff/StaffCalendarViewModel.kt:113, 122); setView stores the new view in Prefs (:158-163); openDay(day) switches to Day without touching the remembered view (:171-175). The view model is held by services.retained per role (shell/Tabs.kt:412, 741). The member screen does the same with a rememberSaveable "drilled" variable (appointments/member/MemberAppointmentsScreen.kt:101-108, 119-122). Neither screen has a BackHandler; the shell's only one covers a page transition (shell/Tabs.kt:992). Back on the Appointments tab follows tab navigation (openTab pops to the start destination, Tabs.kt:311-315) and leaves whatever view is shown. Example: Month, tap a day (Day), Back leaves the tab instead of returning to Month.
- Windows: remembered view is useCalendarView in localStorage (calendar/viewPref.ts:33-47); the drilled day is a flag that "choose" resets (CalendarPage.tsx:91-99, 137-142). Arrow keys move the period, T jumps to today, Esc closes the details pane (CalendarPage.tsx:143-166, Esc at :157-160); the handler ignores Alt, Ctrl and Meta (:148). No Back or mouse-back handling.

**Windows:** Not as Android system Back (D431 lists Android system behaviour as not applicable). A light counterpart: Alt+Left and the mouse's Back button return to the first view after a day drill-down or view change. The period keys ignore Alt (CalendarPage.tsx:148), so Alt+Left is free.

**Conflicts:**
- D239: the tab remembers the last chosen view on the device and tapping a day opens Day. The Back rule must not break what the next launch opens.
- D422: a swipe changes the period, not the view, so swipes never count as a view change for Back.
- D431: Android system Back is phone-only; the handoff names it as not paired and describes the Windows keyboard and mouse counterpart.

**Examples:**
- Android Developers: Principles of navigation. Every app has a fixed start destination; Back goes in reverse-chronological order through the back stack. Calendar views are not destinations. The app's tab rule (openTab pops to the start destination) sends Back from any tab straight to Home, the same shape as "back to the first view". https://developer.android.com/guide/navigation/principles
- Android Developers: Add support for the predictive back gesture. Enable a BackHandler from observable UI state; callbacks form a stack evaluated from the innermost composable; an enabled callback stops the system's back-to-home animation, so enable only while there is something to undo. https://developer.android.com/guide/navigation/custom-back/predictive-back-gesture
- Microsoft support: Outlook mobile view switcher. Agenda, Day, 3-Day and Month are views of one Calendar chosen from a switcher; alternatives, not a hierarchy. https://support.microsoft.com/en-US/Outlook/how-do-i-switch-to-month-view

**Options:**
1. (recommended) Back returns straight to the first view. The first view is the one on show when the Appointments tab opened. From any other view (chosen from the menu or a day opened from week or month), Back returns to it with the same selected day, and the next Back leaves. Matches the request's wording and the app's tab rule; at most two presses to leave.
2. Step back one view at a time: a short list of views visited since the tab opened (repeats collapsed, capped at about 8); Back pops one. Reverse-chronological, but views are not screens and several presses are needed to leave.
3. Only a day opened from the week or month goes back to it: the smallest change, but views chosen from the menu are not a step.

**Questions for the user:**
- S24, Android Back in the calendar: if you open Month, switch to Week from the menu, then tap a day, where should Back go?
  - Straight to the first view (Recommended): back to Month with the same day selected; the next Back leaves the tab.
  - One view at a time: day to Week, then Month, then leaves.
  - Only from an opened day: from Week, Back leaves.

**Claude's rulings:**
- Back also restores the selected day and the period on show. Cost if wrong: the person returns to the same day rather than today.
- After Back, the remembered view (D239) becomes the view on show, so the next launch opens the view returned to. Cost if wrong: an easy flip.
- A BackHandler enabled only while the view differs from the first view. An open view menu or search (S33, S31) sits innermost and takes Back first.
- Staff keep the first view in the screen's rememberSaveable, not the retained view model (which outlives the visit, Tabs.kt:412, 741); members keep it next to "drilled". Cost if wrong: after process death Back simply leaves.
- Windows: Alt+Left and mouse button 3 return to the first view after a drill-down or view change, no new control and no new string. Cost if wrong: the user wants a visible back control.

**Size:** S

**Depends on:** None.

### S30: Weekday names and numbers in a grid in the week view

**Asked:** In the weekly view show the weekday names and day numbers in a grid (cells with lines) like the grid below them.

**Today:**
- Android WeekGrid heading row (calendar/WeekGrid.kt:120-146): a Row with a 32 dp spacer and seven clickable columns, at least 56 dp tall, showing the weekday letter (13 sp, muted) over a 28 dp number circle (accent when today). Heading cells have no lines, while body columns have 0.5 dp borders (:168) and hour lines (:190), so the header floats unseparated. Between heading and grid a "hidden before" line appears when appointments start before 06:00 (:147-152). MonthGrid's weekday row already has 0.5 dp cell borders (MonthGrid.kt:147-156).
- Windows: TimeGrid.tsx:118-159 renders .tg-head with a .tg-corner and one .tg-headcell per day; calendar.css:217-237 gives the head a sticky position and bottom border and each cell a 1 px start border on the body's column template. Per-day ↑N / ↓N counts inside head cells (TimeGrid.tsx:146-155).

**Windows:** Already done on Windows: each day heading is a bordered cell on the body's column template, sticky above the scroll. No code change; the handoff says "already the case on Windows".

**Conflicts:**
- D423: made the month's weekday letters a row of the grid with thin lines; S30 does the same for the week header so Week and Month agree.
- D143/D144: today's number stays on a yellow fill under dark onAccent text; yellow never text on white.
- S21: the header row height is part of S21's chrome budget; keep at least 48 dp for touch (it opens that day).

**Examples:**
- Outlook for iOS Month view (the user's screenshot IMG_1775.PNG) and Microsoft support page. Weekday letters sit in cells with the same thin lines as the day cells, one continuous table; the user wants the same for the week header. https://support.microsoft.com/en-US/Outlook/how-do-i-switch-to-month-view
- PhoneArena: Google Calendar's Material 3 Expressive makeover. Makes slot structure more visible but separates month days with rounded corners rather than straight lines; S30 follows the user's reference and D423's thin lines. (WebFetch 403; search summary.) https://www.phonearena.com/news/calendar-app-to-get-material-3-redesign_id173057

**Options:**
1. (recommended) Header cells with the same 0.5 dp border as the body columns, aligned to them. Each day heading becomes a bordered cell and the 32 dp hour gutter gets an empty bordered corner cell, so header lines continue into the column lines below. Today's number stays on the accent circle. Smallest change; matches Windows and Month.
2. Header cells plus a light tint down today's whole column: more visual change, a separate look decision in the D374 bundle.

**Questions for the user:** None.

**Claude's rulings:**
- Header cells share the body's border colour (c.border, 0.5 dp), no padding between header and grid.
- The "hidden before" line (WeekGrid.kt:147-152) moves above the header row so header and grid join into one table.
- The corner cell above the hour gutter is bordered and empty.
- The heading stays pinned above the scrolling hours, and each day keeps its screen-reader label (weekday, date and "today").

**Size:** S

**Depends on:** None.

### S31: Appointment search in the pill

**Asked:** Add a search function for appointments, placed next to the views menu in the same pill, as in Outlook for iOS.

**Today:**
- Android: the top row (calendar/CalendarTopBar.kt:91-168) holds the title, a round 48 dp Today button when today is not on screen (:128-138), and a round 48 dp neutral view-menu button (:139-166). No pill, no search. D423 explicitly decided "There is no search: finding appointments is a new feature for later". The API's appointment list query has only view, status, provider_staff_id, member_id, from, to, limit and cursor (packages/api-contract/src/appointments.ts:187-196). The members list has a `search` parameter matching the name anywhere and the phone by prefix in local or +972 form (packages/api-contract/src/members.ts:173-174). The staff List view reads appointments through AppointmentQuery(view = 'upcoming', providerStaffId, limit, cursor) (appointments/staff/StaffCalendarViewModel.kt:441). The member screen has no search.
- Windows: calendar header (CalendarPage.tsx:259-296) has "New appointment" and "New tour", the type filter, provider select and a segmented Day/Week/Month/List control (:288-294); no search. ListView.tsx reads pages for the provider.

**Windows:** Yes, the behaviour applies: staff search. D433 kept the Windows calendar top, so a search field goes in .cal-tools beside the segmented control. Results replace the grid in the existing ListView style and open the same DetailPane. Visibility follows the acting role on the server (D380).

**Conflicts:**
- D423: chose "Today icon, no search ... later"; S31 is that later feature. The user's D423 words already said "the buttons are obviously search and the other one is a popout menu".
- D380: results follow the acting role on the server: a trainer finds only their own; a consultant all consultants' and trainers'; a receptionist all consultant meetings and tours; managers everything. Hidden appointments never appear.
- D398: a tour guest's name and phone are erased 90 days after the tour; an erased tour never matches.
- D408: search stays within the acting branch.
- D441-D444: members have Hebrew and English names; search matches both and shows each reader their own saved language.
- D433: on Windows the search sits in the existing header rather than a pill.
- S33: the search icon lives in the pill S33 creates.

**Examples:**
- Microsoft support: Outlook Calendar search in Outlook mobile. Search finds events by title or subject, email address, description or location; a person's events are listed under Events. In that page search opens from an icon at the bottom of the app; in the user's screenshot the search icon sits in the top pill beside the view switcher. https://support.microsoft.com/en-US/Outlook/training/outlook-calendar-search-in-outlook-mobile
- SAP Fiori for Android: Material 3 Search usage. A search icon suits apps where search is not the main focus; in compact windows the search view opens as a full-screen modal closed with its Back icon or predictive back. (WebFetch 403; search summary.) https://www.sap.com/design-system/fiori-design-android/v26-4/components/m3-standard-components/search/usage
- Android Developers: Predictive back design. Material's Search has built-in predictive back animations, so Back closes an open search. https://developer.android.com/design/ui/mobile/guides/patterns/predictive-back

**Options:**
1. (recommended) Search icon in the pill opens a full-screen search; results grouped by day; the server gets a search parameter. Add a search parameter (member name in Hebrew or English, phone by the members-search rules, provider, type) to the appointment list query and to the tours list for roles that see tours. Scoped by role on the server and paged with the existing cursor. Results grouped by date like the List view; a tap opens the same details page. Covers every date, but needs contract, server, OpenAPI and Kotlin regeneration and tests.
2. Search only what is already loaded: no API change, but misses everything outside the loaded range, which makes search look broken.
3. Search by member first, then show that member's appointments: uses the existing member search and `member_id` filter (role scoping already applies); cannot find by provider or type, and takes two steps.

**Questions for the user:**
- S31, appointment search: what should staff be able to type in the search?
  - Member name or phone, the staff member, and the type (Recommended): name in Hebrew or English, a phone in any form, the trainer or consultant, the appointment type; for tours, the guest's name or phone while kept (90 days).
  - Member name or phone only: smallest server change.
- S31, appointment search: how far back and forward should it look?
  - All dates, upcoming first, then past (Recommended): in pages with "Load more".
  - Upcoming only.
- S31, appointment search: should members get search in their own appointments screen too?
  - No, staff only (Recommended): a member has few appointments and the List view already shows them.
  - Yes, the same icon: needs the same server parameter scoped to the member.

**Claude's rulings:**
- Search opens as a full-screen results page with the field focused and keyboard up; Back closes it (BackHandler innermost, before S24's view rule), like Material's SearchBar. Cost if wrong: the field expands in place instead.
- A result row reuses AppointmentRow and TourRow, with day headers as in ListBody.
- The first request waits for at least 2 characters and a 300 ms pause in typing.
- Phone matching reuses the members-search rules (local 05X form, +972, spaces and hyphens; members.ts:173-174).
- Hebrew copy (strings.md): field label "חיפוש תורים", clear button "ניקוי", empty result "לא נמצאו תורים."; English "Search appointments", "Clear", "No appointments found.". The icon's screen-reader word is "חיפוש".
- A Phosphor MagnifyingGlass icon is added to AppIcons.kt and icons.ts in both apps (D445).
- Windows: a search box in .cal-tools whose result list replaces the grid in the ListView style, with no new layout (D433).

**Size:** L

**Depends on:** S33.

### S32: People menu in the pill replaces the provider chips

**Asked:** In the same pill add a two-people icon that opens a scrollable menu of the staff members the viewer may see, replacing today's way of choosing a staff member.

**Today:**
- Android: ProviderPicker chooses whose calendar is shown: a horizontally scrolling row of 48 dp pill chips under the top row (appointments/staff/ProviderPicker.kt:90-148; StaffCalendarScreen.kt:131-139). It shows the tour entries first (My tours, then other receptionists, with a diamond; :109-129), then provider chips with a check on the selected one, and draws nothing for a locked role such as a trainer (:101). Choices follow the role through providerChoices (ProviderPicker.kt:40-45): a trainer gets only themselves; a consultant gets themselves plus the trainers; roles that see all providers get every provider with an enabled profile at the branch. A meetings-only role (receptionist) gets only consultants from the server (StaffCalendarViewModel.kt:258 passes kind=consultant). The selection runs through setProvider/setTours and is remembered per role in Prefs (StaffCalendarViewModel.kt:177-202). Tests find chips by tags provider-<id> and tours-<key> (test/.../appointments/staff/ProviderPickerTest.kt). The Users icon exists (ui/AppIcons.kt:59).
- Windows: a native select "נותן שירות" with "כל נותני השירות" plus providers and tour givers (calendar/ProviderFilter.tsx:1-45), rendered only for roles that are not scoped (CalendarPage.tsx:287). Trainers and consultants are scoped on Windows (useCalendar.ts:12), so a Windows consultant has no picker, while an Android consultant can pick a trainer.

**Windows:** Partly. Windows already has a scrollable choice of the same people (the native select with "All providers", D381 groundwork) and D433 kept the Windows calendar top, so the pill and icon are phone layout and not paired; the handoff says why. The gap that a Windows consultant has no picker while D381 says consultants get the All providers view belongs to D381's design, not S32.

**Conflicts:**
- D380: the menu lists exactly the people the acting role may see. A trainer gets none (icon hidden when locked); a consultant themselves and the trainers; a receptionist the consultants and tour entries; the manager family every provider at the branch plus tour entries for roles that read tours. Never a union.
- D381: already decided at the user's request: managers and consultants get a dense multi-provider view on Android and Windows, revising D234's one-at-a-time view; its design waits for the D374 bundle. A single-choice menu must be able to gain an "All" or multi-select entry later.
- D234 / D335: D234's one provider at a time and D335's role-keyed choices are the logic behind the menu; keep their rules and tests.
- D408: the menu lists staff of the acting branch only (atBranch).
- D433: the Windows calendar top stays, so Windows keeps its select.
- S08: S08 wants an icon per role in staff lists and menus; these rows use role icons once built.
- S21: removing the chip row (48 dp plus 12 dp gap) gives S21 about 60 dp.

**Examples:**
- Square Appointments: set up calendar view filters. Filters are Only me, Combined and Side-by-side; in the POS app, staff to show are chosen under Employees in the calendar settings (from the ••• icon), several only in Day view. The staff choice lives in the calendar's own menu, not chips on the page. https://squareup.com/help/us/en/article/8442-set-up-calendar-view-filters-for-appointments
- 9to5Google: Material 3 Expressive menus. Expressive vertical menus add shapes, colour styles and selection states; gaps should not be used in menus that scroll. https://9to5google.com/2025/11/22/material-3-expressive-menus/
- Android Developers: FAB menu. Shows two to six related actions, so it does not fit a possibly longer staff list; use a scrollable popup or sheet. https://developer.android.com/develop/ui/compose/components/fab-menu
- Apple HIG: Menus. A long menu is fine and scrolling acceptable for dynamically generated content; a checkmark shows the item in effect; give all items in a group an icon or none. https://developer.apple.com/design/human-interface-guidelines/menus.md

**Options:**
1. (recommended) Users icon in the pill opens a scrollable popup with a check on the selected person; the chosen name shows as a small line under the title. Replaces ProviderPicker. The list shows the tour entries first (My tours, then receptionists, with a diamond), then the providers. Each person is one 48 dp row with the name, plus the role icon after S08. The icon is hidden for a locked trainer. With the chips gone, the name of the calendar on show sits as a small muted line under the month title.
2. As above, and the list allows ticking several people: builds toward D381's dense multi-provider view, but much larger (week grid, month cells, booking and plus rules all become multi-provider) and D381's design waits for the D374 bundle.
3. Bottom sheet with a search field and the list: best for a long staff list, but takes over the screen instead of being "a menu".

**Questions for the user:**
- S32, the people menu in the calendar's pill: one person at a time, or several at once?
  - One person at a time (Recommended): same behaviour as today's chips, in a menu; the dense multi-provider view (D381) is designed separately with the UI/UX bundle.
  - Tick several people: starts D381's view now; much larger.
- S32, the people menu: with the chips gone, how should the screen show whose calendar is on show?
  - Name as a small line under the title (Recommended): about 20 dp of height.
  - Name on the pill itself: the icon becomes the person's initials; no extra line, less obvious.
  - No indicator: a manager may book on the wrong person's calendar without noticing.

**Claude's rulings:**
- The list is a popup anchored under the pill, at most 60% of the screen tall and scrolling, with a check mark and bold text on the selected row. Tags provider-<id> and tours-<key> are kept so tests still find them.
- Tour entries stay first with the diamond, then the providers in server order, as today.
- For a role with no choices (a locked trainer) the people icon is not drawn at all.
- The Users icon already exists (AppIcons.kt:59); no new icon asset.
- The screen-reader label reuses K.APPOINTMENTS_PROVIDER_PICKER, "בחירת נותן שירות".
- Windows keeps the select (D433); the handoff says "not paired: the pill icon", with the reason.

**Size:** M

**Depends on:** S33.

### S33: Pill that turns into a menu, icon per view

**Asked:** Change the views menu's opening so the pill turns into the menu instead of a dropdown, and give each view its own icon (week, month and so on), like the user's iOS example.

**Today:**
- Android: the view button is a round 48 dp neutral Surface with a six-dot mark (calendar/CalendarTopBar.kt:139-149; ViewMark :189-199). It opens a stock Material DropdownMenu with four text items; the current view has a trailing check and "selected" semantics; items carry tags calendar-view-<view> (:150-165). There is no pill: Today and the view button are separate circles (:128-149); views have no icons. Today uses a Canvas calendar mark (:170-187). Icons are Phosphor duotone paths in AppIcons.kt mirrored in icons.ts (D445). Motion respects the OS animations setting through motionEnabled (ui/glass/GlassMode.kt:29, used at WeekGrid.kt:102).
- The user's reference (20261116_153139235_iOS.png, Outlook for iOS) shows the pill turned into a rounded translucent panel whose top-end corner sits where the pill was, one row per view (Agenda, Day, 3-Day, Month), each with a check column on the leading side (current view only), then a monochrome icon, then the word.
- Windows: a segmented control of four text buttons (CalendarPage.tsx:288-294) with no icons and no menu.

**Windows:** The per-view icons apply: add the same four icons before each label of the segmented control within its layout. D433 kept the always-visible switch ("The menu on Android exists to save phone width"), so there is no Windows menu to animate. The pill-to-menu animation is phone-only and not paired.

**Conflicts:**
- D423: chose "a round view-menu button that opens Day/Week/Month/List and replaces the switch" with a neutral look and tag calendar-view-menu. S33 revises look and animation; keep tags (calendar-view-menu, calendar-view-<view>).
- D433: the user kept the Windows segmented switch, so Windows gets icons only.
- D445: icons are Phosphor duotone with equal paths in both apps (a test fails if they differ).
- D143/D144/D424: the panel is neutral (surface with thin border, charcoal in dark mode), not yellow; any accent is a fill under onAccent content.
- D374: part of the one UI/UX bundle.
- S31 / S32: the morphing pill also holds search and people icons, so the pill is built here first.

**Examples:**
- Android Developers: FAB menu (Material 3 Expressive). FloatingActionButtonMenu with ToggleFloatingActionButton is the platform's own "button becomes a menu": the toggle expands a list of items each with icon and text, the icon morphing via Modifier.animateIcon. Suits a bottom FAB, not a top pill. https://developer.android.com/develop/ui/compose/components/fab-menu
- Material Design (M2): The motion system, container transform. Container transform is the pattern for transitions with a persistent container; a FAB turning into a menu is an example. (Redirects to m2.material.io; confirmed from a search summary.) https://material.io/design/motion/the-motion-system.html
- 9to5Google: Material 3 Expressive menus. Rounded corners, selection states and refined submenu motion. https://9to5google.com/2025/11/22/material-3-expressive-menus/
- Apple HIG: Menus. A menu item may include a symbol when it clarifies meaning; all items in a group get an icon or none; the checkmark sits on the leading edge in Apple's illustration, as in the user's reference. https://developer.apple.com/design/human-interface-guidelines/menus.md
- Microsoft support: Outlook mobile view switcher. Outlook for iOS and Android has Agenda, Day, 3-Day and Month in a view switcher at the top right. https://support.microsoft.com/en-US/Outlook/how-do-i-switch-to-month-view

**Options:**
1. (recommended) Pill morphs into a rounded menu panel anchored at its corner (a custom container transform), with an icon per view. Compose has no stock "pill into panel" component, so it is built: a popup whose container animates from the pill's bounds to a panel of about 200 by 232 dp with a 28 dp radius (size and corner animated, content fading in). Anchored at the pill's end corner (left in Hebrew). The pill's other icons fade while it opens; tapping outside or Back reverses it. With OS animations off (motionEnabled) the panel appears at once. Rows are a check column, the icon and the word.
2. Keep the DropdownMenu, add icons and a scale-from-the-pill animation: cheapest and looks close, but the pill does not really become the menu.
3. Use the Material 3 Expressive FAB menu: a stack of floating buttons opening upward from a bottom FAB, not a panel from a top pill; listed for completeness.

**Questions for the user:**
- S33, the calendar's view menu: when the menu is closed, what should the pill's view icon show?
  - The view on show (Recommended): in Week the week icon, in Month the month grid.
  - Always the same view-menu mark: one fixed mark, as the six-dot mark today.

**Claude's rulings:**
- View icons from Phosphor via AppIcons and icons.ts in both apps: Day a single framed column, Week seven columns, Month a grid of dots, List lines (for example CalendarDots for Month and ListBullets for List). Outlook's three-column icon is not copied because the week has seven days.
- The check sits in a leading column before the icon, as in the user's reference and Apple's illustration (today trailing, CalendarTopBar.kt:161).
- Keep the calendar-view-menu tag on the pill's view button and calendar-view-<view> on the rows, with "selected" semantics, so Robolectric tests keep their handles.
- The animation is about 250 ms with standard easing, none when OS animations are off.
- Tapping outside dismisses with no scrim, and Back closes it first, before S24's view rule.
- Rows are 48 dp tall with 16 sp text and 24 dp icons.
- The Today button stays a separate round accent button beside the neutral pill, shown only when today is not on screen (D418).
- Windows: the same icons before the labels of the four segmented buttons; the switch stays (D433); the animation is named as not paired.

**Size:** M

**Depends on:** None.

## Navigation and home

### S17: Red unread-notification badge

**Asked:** Show the unread-notification count as a red round badge, like the red counter on a phone's home-screen app icons.

**Today:**
- Android has no badge anywhere. The bottom bar is built in apps/android/app/src/main/kotlin/dev/omni/pilot/shell/Tabs.kt:527-551 (GlassNavigationBar, one NavigationBarItem per Tab, icon at :537). Tab.Inbox is "tabs.inbox" = Notifications / התראות (Tabs.kt:124; packages/strings/src/catalog.en.ts:70, catalog.he.ts:111). No BadgedBox or Badge composable exists in apps/android. The only unread logic is `InboxState.unreadCount` in inbox/InboxViewModel.kt:28, counting the loaded page only, read only by InboxViewModelTest.kt:60; the model is built only when the Inbox tab is composed (Tabs.kt:583-586), so nothing knows the count while another tab is shown. Unread rows get a bold title, darker border and accent "Unread" chip (inbox/InboxScreen.kt:123-150). The API client already takes unreadOnly (api/Endpoints.kt:128-134). Key `shell.unread` exists: "{n} unread" / "{n} שלא נקראו" (catalog.en.ts:679, catalog.he.ts:825). Colour tokens: danger #B42318 light and #FF7A8A dark; onError white in light and #0B0B0B in dark (ui/theme/Tokens.kt:33, 41, 66).
- Windows already has badges: apps/desktop/src/renderer/app/Sidebar.tsx:52-61 draws one on Notifications and one on Requests, capped at 99+ (MAX_BADGE, Sidebar.tsx:6). App.tsx:128-141 re-reads the count every 60 s (UNREAD_REFRESH_MS, App.tsx:60) and after a notification click. Main reads it as unread_only=true with limit 100 for the acting role (src/main/notify.ts:160, 192-203). The badge has accent fill and on-accent text (app/shell.css:116-127), so it is yellow, not red. Windows' danger buttons use var(--bg) text on var(--danger) (ui/ui.css:200-203).

**Windows:** Yes, the colour only. The sidebar already has count badges (inbox and requests, 99+) and keeps them where they are. To pair with the red phone badge (D431), the .badge rule changes from the accent fill to the danger fill with var(--bg) text, as .btn-danger does. Notifications stays in the sidebar; S34 and S35 are phone navigation and not paired.

**Conflicts:**
- S34: moves notifications into Home, so the badge goes on the bell that opens the list and on the Home tab, not on a Notifications tab that no longer exists.
- S35: with the hybrid bar plus menu, the Home tab stays visible on every screen and can carry the count. If the user picks the menu with no bar, the menu button must carry a dot, because a badge in a closed menu cannot be seen.
- D143/D144/D424: red exists only as the danger colour. The user asked for red explicitly, so the badge uses the existing danger token. In dark mode danger is the light #FF7A8A and white text on it fails contrast; badge text must be onError (white light, near-black dark; Tokens.kt:66). On Windows that is var(--bg).
- D380: the count must be read for the acting role and read again when the role changes, as InboxViewModel already is (Tabs.kt:584) and as on Windows (notify.ts:198).
- D445: bell and tab icons stay Phosphor duotone; the badge sits on the icon.

**Examples:**
- Apple HIG, Tab bars. "You can display a badge — a red oval containing white text and either a number or an exclamation point — on a tab to indicate that there's new or updated information in the section that warrants a person's attention. Reserve badges for critical information so you don't dilute their impact and meaning." Supports a red count on the tab of the section holding the new item: Home, once notifications live there. https://developer.apple.com/design/human-interface-guidelines/tab-bars.md
- Android Developers, Compose badges. Lists "Display the number of unread notifications on an app icon or notification bell"; a plain Badge() in BadgedBox draws the default small red circle; Badge { Text(count) } with containerColor and contentColor shows a number, only while the count is over 0. https://developer.android.com/develop/ui/compose/components/badges
- Smashing Magazine, Basic patterns for mobile navigation. Hamburger menu has "low discoverability": "What's out of sight is out of mind." A count inside a closed menu is unseen, so it must sit on something always visible. https://www.smashingmagazine.com/2017/05/basic-patterns-mobile-navigation/

**Options:**
1. (recommended) Red count on Home's bell and on the Home tab of the bar. The number goes on the bell in Home's title bar and on the Home tab, visible from every screen. HIG puts the badge on the tab whose section holds the new item. The Requests tab carries the open-requests count, as Windows already does. If S35 ends with no bar, the menu button carries a red dot and the Home entry in the menu shows the number. Numbers run 1-99, then "99+".
2. Red count on Home's bell only: simplest; on other screens nothing shows a notice is waiting.
3. Red count on Home's bell plus a dot on the menu button: the researcher's pick; but in the hybrid the menu holds no notifications, so the dot sends people to the wrong place.
4. Red count on the Notifications bottom tab (literal S17): works only if S34 and S35 are both declined.

**Questions for the user:**
- S17, the red unread badge: once notifications move into Home (S34), where should the red unread count show on the phone?
  - On Home's bell and on the Home tab (Recommended): if you choose no bottom bar in S35, the menu button shows a red dot instead.
  - On Home's bell only.
  - On Home's bell and as a dot on the menu button.

**Claude's rulings:**
- The badge is the danger fill with onError text (white in light, near-black in dark). On Windows var(--danger) with var(--bg) text. Cost if wrong: one token swap in each app.
- The count is capped at 99+, read with unread_only=true and limit=100, as Windows main does.
- The count comes from one shell-level model kept per acting role (D380), not the Inbox screen's loaded page; it is read again on app resume, when a push arrives, after a notice is opened and when the role changes. No API change.
- Windows pairs the colour: both sidebar badges turn red (D431). Cost if the user wants yellow kept: revert one CSS rule.
- The badge's spoken label reuses shell.unread; the Requests tab's badge reuses requests.openCount. No new keys.
- The Requests tab's badge is the open-requests count that Home's section header shows today (docs/FRONTEND_PLAN.md:216), in the same red.

**Size:** M

**Depends on:** S34, S35.

### S22: "New appointment" button on Home

**Asked:** On Home, turn the "New tour" button into "New appointment", so users can book any appointment from there, not only tours.

**Today:**
- Android: apps/android/app/src/main/kotlin/dev/omni/pilot/home/HomeScreen.kt:118 draws a link card "◆ New tour" (tag home-new-tour, key tours.new), shown only when vm.booksTours is true (home/HomeViewModel.kt:51-52: tours.manage_own or tours.manage_any, i.e. receptionist and manager family). It calls nav.newTour() (shell/Tabs.kt:351-354, wired :581), opening the tour form on top of Home. The booking form is its own route (BOOK, Tabs.kt:174; bookRoute :427-435). Staff reach it from the calendar's floating plus (appointments/staff/StaffCalendarScreen.kt:164-170, tag add-booking, when state.canBook), members from the Appointments screen's "Book with {trainer}" button (appointments/member/MemberAppointmentsScreen.kt:141-161, route BOOK_SELF, Tabs.kt:175, 408), shown only while the member is bookable with an assigned trainer. D449 and D450 already start the booking form with a type dropdown ending with Tour for roles that book tours (appointments/staff/BookingChoices.kt:9-13; BookingScreen.kt:114-132). Trainers and consultants have no booking card on Home today.
- Windows: the desk page shows for roles holding members.desk_verify (receptionist and manager family; app/routes.ts:40, App.tsx:98-105), and only the receptionist lands on it first (App.tsx:98). It has two buttons, "Book an appointment" (appointments.bookTitle, D238's קביעת תור) and "New tour" (desk/DeskPage.tsx:67-76); both open NewAppointmentDialog whose type field swaps between the two forms (appointments/NewAppointmentDialog.tsx:30-80, D450). The Windows calendar already has "New appointment" (calendar.newAppointment = "New appointment" / "תור חדש") beside "New tour" (calendar/CalendarPage.tsx:277-284). Trainers and consultants have no Home on Windows (D435).

**Windows:** Yes, on the desk page only. Its two buttons (DeskPage.tsx:67-76) become one "New appointment" button opening NewAppointmentDialog with start='book'; the type field already offers Tour (D450). Trainers and consultants have no Windows Home (D435), so their Home card is Android-only, and members have no Windows app. The calendar's own buttons are not part of S22 and stay.

**Conflicts:**
- D404: describes the receptionist's desk page as having "New tour"; merging keeps the tour one dropdown pick away but removes the dedicated button, so the decision text needs updating.
- D238: the user-approved desk shortcut is "קביעת תור"; merging to one "New appointment" (תור חדש) button to match Android revises the label.
- D450: says "the calendar's tours entry and Home's New tour card still open the tour form directly"; S22 revises that for Home; the calendar keeps its tour entry.
- D417: the Members card sits "right after the next-appointment card or the New tour card"; keeps its place under the new name.
- D102/D104/D098: a member books only their assigned trainer's open published slots and only while bookable; an inactive member cannot book. A member's Home card must open BOOK_SELF under the same condition as the Appointments screen, never the staff form.
- D414: the form opens on top of Home and Back returns to Home; a tour booked from outside the Appointments tab ends in that tab with the booked item open; a booking from Home follows the same rule.
- D415/D445: add and new buttons show a plus (D415), drawn as an outline on an accent fill (D445), replacing the "◆ " glyph.
- S14/S34: also reshape Home; build in one piece of work (D374).

**Examples:**
- Android Developers, Layouts and navigation patterns. "For actions of the highest importance, a FAB provides a large and prominent button... Provide only one action at a time at this level." One prominent create action fits Home better than two competing ones. https://developer.android.com/design/ui/mobile/guides/layout-and-content/layout-and-nav-patterns
- 9to5Google, Google Calendar's create screen gains an event type picker. The creation UI "shows an Event, Task, and Out of office picker just below the title field"; "There's no change to the FAB today." Same shape as D449/D450: type chosen inside one form. https://9to5google.com/2024/03/12/google-calendar-event-task/
- Square Support, Create and schedule appointments. "Tap + or tap a time slot from your calendar and select Create Appointment"; on the Dashboard "Choose the appointment Event type." One create entry, kind chosen inside the flow. https://squareup.com/help/us/en/article/5349-create-and-schedule-appointments

**Options:**
1. (recommended) One "New appointment" card on Home for every role that can book. Staff open the booking form whose type dropdown ends with Tour for roles that book tours (D450). A member opens self-booking with their assigned trainer; the card shows only while the Appointments screen would show its Book button. Android renames tag home-new-tour to home-new-appointment. Windows merges the two desk buttons into one.
2. Staff roles only; members keep booking from the Appointments screen: smaller, but the user wrote "let users set appointments from there also".
3. Keep both cards, "New appointment" and "New tour": receptionists keep a one-tap tour, but the user asked to turn the button into "New appointment", not add a second.

**Questions for the user:**
- S22, Home's "New appointment" button: who should get it?
  - Everyone who can book, members included (Recommended): staff open the booking form (Tour is one of the types for reception and managers); a member opens booking with their assigned trainer while able to book.
  - Staff who can book: trainers, consultants, reception and managers.
  - Only reception and managers, the roles that had New tour: a literal swap.

**Claude's rulings:**
- The staff label reuses the existing key calendar.newAppointment ("New appointment" / "תור חדש"), already labelling the Windows calendar's button. No new key (the researcher's appointments.new would duplicate it).
- A member's card uses the existing appointments.bookWith label ("Book with {trainer}"), because a member books only one kind.
- On Windows the desk keeps a single primary button labelled calendar.newAppointment, opening NewAppointmentDialog with start='book'. Revises D238's "קביעת תור" label to match Android (D431). Cost if the user wants D238's words kept: a key swap.
- The tour moves behind the type dropdown's Tour entry (D450) on both apps. Cost if receptionists miss the one-tap tour: bring back one card or button.
- The card shows a plus and drops the "◆ " glyph (D415; outline on accent fill per D445).
- Trainers and consultants get the card on Android, gated by the same bookable-types check as the calendar's plus (StaffCalendarViewModel.kt:96, canBook), never by role name.
- The form opens on top of Home and Back returns there (D414). After a save the app ends in the Appointments tab with the new appointment open, as D414 does for a tour booked from Home.
- Tests to update: Android HomeScreenTest.kt and shell/TabStackNavigationTest.kt (tag home-new-tour); Windows test/renderer/appointments/newAppointment.test.tsx and test/renderer/tours/tours.test.tsx.

**Size:** M

**Depends on:** None.

### S26: Appointments in the middle of the bottom bar

**Asked:** Put Appointments in the middle of the bottom bar.

**Today:**
- Android: the tab order is the Tab enum, Home, Appointments, Branch, Inbox, Settings (apps/android/app/src/main/kotlin/dev/omni/pilot/shell/Tabs.kt:120-126), drawn in that order by the loop at Tabs.kt:529-549, so Appointments is second of five. Every role gets the same five tabs; only content differs (Tabs.kt:561-607). Tapping the tab already shown pops it to its root (D283, Tabs.kt:533-534). No tab position is persisted: openTab saves each tab's stack by route key (Tabs.kt:311-315).
- Windows has no bottom bar. Its side menu order is desk, requests, calendar, members, sales, staff, branch, inbox, account (apps/desktop/src/renderer/app/routes.ts:5), filtered per role by sectionsFor (routes.ts:34-44). Only the receptionist opens on the desk page first (App.tsx:98).

**Windows:** No. D431 names phone-only navigation such as the bottom bar as not paired. The Windows side menu does not change for S26.

**Conflicts:**
- S35: S26 orders a bottom bar that S35 would remove. They coexist only in the hybrid answer: a short bar for the main destinations plus a side menu.
- S34: swaps Notifications for Requests on the bar. Every staff role holds at least one request permission (supabase/migrations/20261101000100_roles_permissions.sql:83-211) and members none (requests/RequestRules.kt:25). With five tabs staff would have five items and members four, and four items have no true middle.
- D283/D437/D440: tab behaviour and icons stay; only order changes. Appointments keeps today's-date calendar icon (Tabs.kt:537), Home keeps the house (D440).
- D426: made Settings the last tab. Moving Settings into the side menu in the hybrid revises that.

**Examples:**
- Apple HIG, Tab bars. "Use the appropriate number of tabs required to help people navigate your app… it's generally easier to navigate among fewer tabs", and "Don't disable or hide tab bar buttons, even when their content is unavailable." No order prescribed; a true middle slot needs an odd count (Claude's arithmetic, not Apple's). https://developer.apple.com/design/human-interface-guidelines/tab-bars.md
- Android Developers, Layouts and navigation patterns. "The navigation bar can hold three to five navigation destinations across the same hierarchy level." Nothing about which slot is easiest to reach. https://developer.android.com/design/ui/mobile/guides/layout-and-content/layout-and-nav-patterns
- Smashing Magazine, Basic patterns for mobile navigation. Tab bars suit "relatively few top-level navigation options (up to five)"; "Don't use more than five options in a tab bar." Nothing on centre placement. https://www.smashingmagazine.com/2017/05/basic-patterns-mobile-navigation/
- UX Movement, thumb reach and menu placement. "The sweet spot to place your menu is the bottom center of the phone", easiest for both thumbs. Supports putting the most-used destination in the centre. https://uxmovement.com/?p=10349

**Options:**
1. (recommended) In the hybrid answer to S35: a three-item bar of Home, Appointments, then Requests (staff) or Branch (members). Appointments is always second of three, exactly the middle, for every role. Staff find Branch and Settings in the side menu; members find Settings there. In Hebrew the bar mirrors (Home on the right) and the middle stays the middle.
2. If S35 is declined: a five-item bar of Home, Branch, Appointments, Requests, Settings. Middle for staff; members' four items put Appointments just off-centre. An empty slot is not an option (HIG: never hide or disable a tab).
3. If S35 removes the bar entirely: drop S26; Appointments then leads the side menu's list.

**Questions for the user:** None.

**Claude's rulings:**
- In RTL the bar mirrors and the middle stays the middle; nothing needs special handling.
- Tab tags tab-<key> and tab keys do not change, so tests selecting by tag keep passing; only tests asserting order or position change.
- No tab position is persisted (Tabs.kt:311-315); reordering needs no migration.

**Size:** S

**Depends on:** S35, S34.

### S34: Notifications into Home, Requests onto the bottom bar

**Asked:** Fold the notifications screen into Home, and put the Requests screen on the bottom bar in the place Notifications leaves.

**Today:**
- Android: Notifications is a full tab (Tab.Inbox, apps/android/app/src/main/kotlin/dev/omni/pilot/shell/Tabs.kt:124) with its own list screen (inbox/InboxScreen.kt:62) and a detail route "inbox/{id}" (Tabs.kt:140, 585). A tapped push runs openTab(Tab.Inbox) and then navigates to the item (Tabs.kt:513-516). Requests has never been a tab on Android: git history has no Tab.Requests, and the retired Expo app's tabs were home, appointments, branch, inbox and account (git show 0f47e188^:apps/mobile/src/app/(tabs)/_layout.tsx:66-70). Requests is a section inside Home (home/HomeScreen.kt:120, RequestsSection(requests, scope), shown when requests.sees) with its own model (Tabs.kt:580); its detail route REQUEST_DETAIL belongs to the Home tab (Tabs.kt:142-143). Plan 34 ruling 4, Claude's and not user-confirmed, put it there (docs/DECISIONS.md, implementation notes). Home's other cards are Members (HomeScreen.kt:119), Sales (:121), Staff (:122), Desk approvals (:123). Tests referencing the Inbox tab: shell/AppRootTest.kt, shell/TabStackNavigationTest.kt.
- Windows: Requests and Notifications are both side-menu sections (app/routes.ts:5-18; Sidebar.tsx:52-61). The desk page shows today's branch appointments and tours (DeskToday) and desk approvals, but no notices (desk/DeskPage.tsx:66-78).

**Windows:** Partly. Requests is already its own Windows side-menu section for roles with a request permission (D327, plan 34 ruling 4), so nothing moves. Notifications keep their side-menu item and badge: a wide window has room and NN/g advises against hidden navigation on desktop. Nothing to fold; the desk page gets no notification strip. The handoff says so (D431).

**Conflicts:**
- S35: S34 puts Requests on the bottom bar, and S35 removes the bar. The coherent reading is the hybrid: a short bar plus a side menu.
- S17: the unread badge follows notifications into Home: on the bell and on the Home tab.
- Plan 34 ruling 4 / D327: Requests sit on Home on Android by Claude's ruling, not a user answer, so moving them to a tab revises a ruling. The user's word "return" does not match the code's history; asked below.
- D414: Back from the inbox list opened from Home's bell returns to Home. D414's Claude ruling that "a tapped phone notification still opens in the Inbox tab" must be revised: a push then opens the item on top of Home with the list beneath.
- D417/D328: Home keeps the Members, Sales, Staff and Desk approvals cards; only the requests section leaves.
- S14: if Requests becomes a tab, S14's request cards become that tab's content; build S14 with or after S34.
- D374: show S34, S35, S26, S17 and S22 to the user together as one picture.

**Examples:**
- Android Developers, Compose badges. Lists "Display the number of unread notifications on an app icon or notification bell" as a standard badge use; a bell with a count is how notifications would sit in Home. https://developer.android.com/develop/ui/compose/components/badges
- NN/g, Mobile navigation patterns. Tab and navigation bars "are well suited for sites with relatively few navigation options"; with more than five "it's hard to fit them". A bar slot should go to a destination used often. https://www.nngroup.com/articles/mobile-navigation-patterns/
- Apple HIG, Tab bars. "Use a tab bar to support navigation, not to provide actions" and "Don't disable or hide tab bar buttons, even when their content is unavailable." A role without Requests should get a different, useful slot, not an empty or disabled tab. https://developer.apple.com/design/human-interface-guidelines/tab-bars.md
- Wispr Flow help centre, navigating the app. The user's own example keeps main destinations in a bottom bar (iOS: Home, Dictionary, Snippets, Style; Android: Home, Dictionary, Snippets) and puts profile, Settings and help (iOS) or Report an issue, Share feedback, Settings and Account (Android) in the side menu. https://docs.wisprflow.ai/articles/5096240724-navigating-the-wispr-flow-app-desktop-ios-and-android

**Options:**
1. (recommended) A bell in Home's title bar opens the notification list on top of Home, and Requests becomes a bar tab for staff. The inbox keeps its list screen and detail route but is no longer a tab; it is a page pushed over Home, as the request detail is. Push taps open the item on top of Home. The existing RequestsSection becomes the Requests tab's content. The bell sits at the end corner of Home's title bar, opposite the menu button.
2. Show the latest few notifications as a section on Home, with a "See all" link: a more literal "integrate into Home", but notices compete with the next-appointment card and Home cards, and the section still needs its own unread marker.
3. Move both Notifications and Requests into the side menu and drop the bar: fits only the menu-with-no-bar answer to S35 and contradicts "put the Requests screen on the bottom bar".

**Questions for the user:**
- S34, Requests on the bottom bar: on Android, Requests has never been a bottom-bar tab. It has always been a section on Home (in the Windows app it is a side-menu item). Should it become its own bottom-bar tab, in the place Notifications leaves?
  - Yes, its own tab for staff; Home keeps its other cards (Recommended): every staff role can file or decide requests; members never have requests and get Branch in that slot.
  - No, keep Requests as a section on Home: the bar keeps Branch in that slot for everyone.
- S34, the notifications bell: where should the bell that opens the notification list sit?
  - In Home's title bar only (Recommended): literally puts notifications in Home; from other screens the red count on the Home tab (S17) shows something is waiting.
  - In the title bar of every main screen: visible everywhere, but must be added to Branch and Settings headers and the calendar's own header, beside S31-S33's views pill.

**Claude's rulings:**
- The Requests tab shows by permission (RequestPowers.sees), never by role name. Every current staff role holds one and members none, so members see Branch in that slot, never an empty or disabled tab.
- The list route becomes a page "inbox" pushed over the current screen; the detail stays "inbox/{id}". Back follows D414. Cost: route wiring in Tabs.kt plus updates to AppRootTest and TabStackNavigationTest.
- A tapped push opens the item on top of Home with the list beneath it (revises D414's push ruling).
- Android Back closes an open side menu first, then pops the page.
- Windows keeps Notifications and Requests in the side menu and the desk page gets no notices.

**Size:** L

**Depends on:** S35.

### S35: Side menu from a round hamburger button

**Asked:** Replace the always-visible bottom bar with a side menu that slides in from a round hamburger button in the top corner, like Claude and Wispr Flow (screenshot IMG_1782.PNG: Wispr Flow's side menu).

**Today:**
- Android: the signed-in shell is a Material 3 Scaffold whose bottomBar is a floating glass bar (apps/android/app/src/main/kotlin/dev/omni/pilot/shell/Tabs.kt:523-551; ui/glass/GlassNavigationBar.kt:17-26) with five tabs for every role (Tabs.kt:120-126). The NavHost keeps a back stack per tab (Tabs.kt:311-315, D283). No ModalNavigationDrawer and no top-corner menu button anywhere; AppIcons has no Phosphor "List" icon. ScreenFrame adds a GlassTopBar with title and icon only (ui/Screen.kt:130-146, call at :144), passing no navigation icon or actions. GlassTopBar has a navigationIcon slot (ui/glass/GlassTopBar.kt:39, drawn :48) and an actions slot (:40, :66), no caller uses either. Calendars use their own CalendarTopBar (calendar/CalendarTopBar.kt:91), called by the member calendar (appointments/member/MemberAppointmentsScreen.kt:116-125) and staff calendar (appointments/staff/StaffCalendarScreen.kt:124); a menu button needs a place there too, beside S31-S33's views pill. Content pads for the bar through LocalBottomInset (Tabs.kt:554).
- Windows already has a permanent side menu: app/Sidebar.tsx:38-66 with per-role sections (app/routes.ts:34-44), on the start edge (right in Hebrew, left in English; app/shell.css:1-35), with icons (D437) and badges.
- The screenshot (Wispr Flow, iPhone, English) shows a light side menu from the left holding a round photo, name, plan chip and email, a usage bar and upgrade button, then Refer a friend, Help center, Talk to Support, Settings and Account. The page beside it is pushed aside and dimmed, with the round grey glass hamburger at its top corner and Wispr's bottom-bar pill still visible: a bottom bar plus a side menu, and the menu button is glass, not coloured.

**Windows:** No change. D431 names phone-only navigation as not paired, and Windows already has a permanent start-edge side menu, which fits NN/g's "Do not use hidden navigation (such as hamburger icons) in desktop user interfaces." The handoff must say so. The only Windows follow-ups from this group are S17's badge colour and S22's desk button.

**Conflicts:**
- S26: orders a bottom bar that S35 removes, unless the hybrid keeps a short bar.
- S34: puts Requests on the bottom bar.
- S17: the unread count needs a visible place: the Home tab in the hybrid, or the menu button if there is no bar.
- D237: the audience is technophobic: "Every screen favours plain words over icons alone, large tap targets, few steps." A menu behind an icon alone is the weakest fit; NN/g measured lower use for hidden menus.
- S01 answer (slice plan): NN/g advises labelling a hamburger with visible text such as "Menu". For S01's icon buttons the user rejected visible labels ("apps like whatsapp don't do that"). The ruling keeps the button icon-only with a screen-reader label, in line with that answer; D237 argues the other way.
- D283/D414/D437/D440: tap-to-root, back-to-origin, title icons and the Home house all hold. The side menu closes on Back before any page pops; tapping the current destination in the menu pops it to its root.
- D426: made Settings the last tab; in the hybrid Settings moves into the side menu, revising that.
- D445: the menu icon must be a Phosphor duotone "List" icon added to AppIcons; on an accent fill it would draw only its outline.
- D431: phone-only; Windows keeps its side menu.
- S31/S32/S33/S21: the calendar header is being redesigned; the menu button must fit at the start corner of that header, designed together (D374).
- S25 (held): the user said to leave the branch page as it is. The hybrid moves only staff's way into the branch page, not the page itself.
- S18: the side menu is a natural home for the customer-service WhatsApp link, as Wispr puts "Talk to Support" in its menu.

**Examples:**
- NN/g, Hamburger menus and hidden navigation hurt UX metrics. "On mobile people used the hidden navigation in 57% of the cases, and the combo navigation in 86% of the cases", and "people were 15% slower when the navigation was hidden". Difficulty on a 1-7 scale 2.6 hidden, 2.3 combo, 2.1 visible, 21% higher hidden than visible. "If your site has 4 or fewer top-level navigation links, display them as visible links." "Do not use hidden navigation (such as hamburger icons) in desktop user interfaces." https://www.nngroup.com/articles/hamburger-menus/
- NN/g, Find navigation on mobile (even with a hamburger). A tiny menu icon beside the logo got 44% use; a large centred "Browse" button 89%; a visible bar plus a "More" menu (BBC) was first used fastest, at 21 seconds. "Use visible navigation options (if you have only 4-5 top-level choices)." https://www.nngroup.com/articles/find-navigation-mobile-even-hamburger/
- NN/g, Mobile navigation patterns. "The navigation menu makes the navigation options least discoverable" ("out of sight is out of mind"). https://www.nngroup.com/articles/mobile-navigation-patterns/
- Wispr Flow help centre, navigating the app. iOS keeps four bottom tabs and a menu icon opening a side menu with profile, Settings and help; closes by tapping the dimmed area, dragging, or tapping the icon again. Android keeps three bottom tabs and opens "the left-hand drawer" with Report an issue, Share feedback, Settings and Account. Both bar and side menu, with the side menu for secondary items. https://docs.wisprflow.ai/articles/5096240724-navigating-the-wispr-flow-app-desktop-ios-and-android
- TechPP, Claude icons and symbols explained (search result; the page returned 403). Per the search summary, Claude's menu button opens the main sidebar. Secondary evidence only. https://techpp.com/2026/05/12/claude-icons-symbols-meaning/
- Android Developers, Layouts and navigation patterns. "The navigation bar can hold three to five navigation destinations"; "Although the navigation drawer can hold more than five navigation destinations, the pattern isn't as ideal as the navigation bar. This is because users must reach for the top bar on compact sizes." https://developer.android.com/design/ui/mobile/guides/layout-and-content/layout-and-nav-patterns
- 9to5Google, Material 3 Expressive navigation. The "navigation drawer is being deprecated in the Material 3 expressive update" in favour of an expanded navigation rail for medium and larger windows; "no navigation drawer replacement on smaller screens." ModalNavigationDrawer is still in material3 but off Material's main path; check against the pinned BOM 2026.09.00 (apps/android/gradle/libs.versions.toml:4). https://9to5google.com/2025/05/14/material-3-expressive-navigation/
- Apple HIG, Tab bars. "Make sure the tab bar is visible when people navigate to different sections of your app. If you hide the tab bar, people can forget which area of the app they're in." https://developer.apple.com/design/human-interface-guidelines/tab-bars.md
- Apple HIG, Right to left. "Support right-to-left languages like Arabic and Hebrew by reversing your interface as needed"; system components flip automatically. Favours a side menu that opens from the right in Hebrew. https://developer.apple.com/design/human-interface-guidelines/right-to-left.md
- Microsoft Tech Community, Navigating Outlook for Android and iOS (October 2022). Outlook's bar holds Mail, Calendar and Search plus a "More" button; "From More you can access Contacts, Files, and all your apps." A leading calendar app keeps main destinations visible and the rest one tap away (2022; may have changed). https://techcommunity.microsoft.com/blog/outlook/navigating-outlook-for-android-and-ios/3651696
- Pratt Institute IXD, Design critique of the Mindbody iPhone app. The fitness-booking member app's bottom bar holds "Home, Search, Favorites, Deals, and Profile"; visible bottom tabs are the norm in this category. https://ixd.prattsi.org/2022/09/design-critique-mindbody-iphone-app/
- Square Support, Manage your calendar from the Square Appointments app for Android. Sellers "tap Calendar" directly while secondary items sit behind a menu ("Tap ≡ More > Messages"). https://squareup.com/help/us/en/article/6615-manage-your-calendar-from-the-square-appointments-app-for-android

**Options:**
1. (recommended) Hybrid: a three-item bottom bar (Home, Appointments in the middle, Requests for staff or Branch for members) plus the hamburger side menu for the rest. This is what the user's own example does. The side menu holds a round photo, name and role line, then Branch (staff) and Settings, plus later the customer-service link (S18). Home keeps its Members, Sales, Staff and Desk cards. The Home tab carries the unread count (S17). NN/g's best-performing arrangement. Satisfies S26 and S34 as well.
2. Side menu only, as literally asked: remove the bottom bar and put every destination in the menu. A round 48 dp glass button at the start corner of every main screen's header opens a menu with Home, Appointments, Requests (staff), Branch, Settings and the unread count; a bell on Home and a red dot on the menu button. S26 loses its meaning. Cost: NN/g measured 57% use for hidden navigation against 86% for combo, and the audience is technophobic (D237).
3. Keep the bottom bar and add no side menu: apply S26 and S34 only (Home, Branch, Appointments, Requests, Settings; bell on Home; badges on Home and Requests tabs). Safest by the research, but declines the explicit request.

**Questions for the user:**
- S35, the side menu: your example (Wispr Flow) keeps a bottom bar and adds the side menu for Settings, Account and help. NN/g found that hiding all navigation cuts its use. Which structure do you want on the phone?
  - A bottom bar of three plus a side menu (Recommended): Home, Appointments in the middle and Requests (staff) or Branch (members) on the bar; Settings, and Branch for staff, in the menu.
  - Side menu only, no bottom bar: everything behind the menu button; Appointments has no "middle".
  - Keep the bottom bar, no side menu: Home, Branch, Appointments (middle), Requests and Settings, all visible.
- S35, which side the menu opens from: you wrote "left side menu", and your example is in English. In Hebrew the reading start is the right edge. Which side should it open from?
  - Follow the language: right in Hebrew, left in English (Recommended): the Windows app's side menu already works this way.
  - Always the left edge: as in your screenshot, but opposite the reading start in Hebrew.

**Claude's rulings:**
- The menu button is a round 48 dp glass button like the screenshot, with the text-coloured Phosphor "List" icon (added to AppIcons, D445). Not yellow: yellow stays on actions. Cost if wrong: switch to the accent fill, one modifier.
- The button has no visible label and no tooltip, following the user's S01 answer. Screen-reader labels are new keys shell.menu.open "Open menu" / "פתיחת תפריט" and shell.menu.close "Close menu" / "סגירת תפריט" (gerund buttons per strings.md). Cost if wrong: one visible label.
- It sits in GlassTopBar's unused navigationIcon slot (which ScreenFrame must start passing through) and at the start of CalendarTopBar for both calendars. S31-S33 then design the views pill beside it.
- Use Compose Material 3 ModalNavigationDrawer with its state held in the shell and closed on Back first. Check the API with context7 for the pinned BOM 2026.09.00 before building.
- System gestures apply: a swipe from the start edge opens the menu; tapping the dimmed page or swiping back closes it. No first-use hint unless asked.
- The top of the menu matches the screenshot: round photo (member photo or staff card photo), name, and the acting role line of D425. The role switch stays in Settings (D426).
- Hebrew labels reuse existing keys: tabs.home, tabs.branch, tabs.settings, requests.title. The menu needs no title.
- Windows does not change (D431); the handoff says so.

**Size:** L

**Depends on:** None.

## Forms, inputs and photos

### S10: Sales From/To date fields instead of month steppers

**Asked:** On the Sales screen, replace the From/To "Previous month / Next month" button pairs with a From field and a To field side by side on one row, each opening a date picker, so people can filter by day and not only by month.

**Today:**
- Android: apps/android/app/src/main/kotlin/dev/omni/pilot/sales/MonthlyView.kt:53-54 renders two stacked MonthStepper items (From, To). MonthStepper (:73-85) shows the label, the month name and two full-width Secondary buttons "Previous month"/"Next month" (K.PACKAGES_MONTH_BACK/FWD, :81-82). MonthlyModel.kt:19-55 keeps from/to as "YYYY-MM" strings and steps by months (stepFrom/stepTo :45-55). The opening range is the current month and the 11 before it (packages/client-core/src/sales.ts:63-66 defaultRange, D330).
- Windows: apps/desktop/src/renderer/sales/MonthStepper.tsx:7-25 (quiet caret buttons around the month name, words only as aria-labels), used twice in MonthlyTotals.tsx:42-44 inside .sl-range (sales.css:40-44, a wrapping flex row).
- Contract and API are month-only: packages/api-contract/src/sales.ts:62-68 MonthlyQuery {from, to} YYYY-MM; apps/api/src/sales/history.ts:118-157 (monthSpan, monthlyTotals) groups app.package_sales by month with generate_series and refuses more than 24 months (MAX_MONTHS at history.ts:13 and packages/client-core/src/sales.ts:9); the route is apps/api/src/routes/reports.ts:16-20. `package_sales.sold_on` is already a date column with index (organization_id, branch_id, sold_on, id) (supabase/migrations/20261102000300_package_sales.sql:20, 60), so day filtering needs no migration but needs a contract and API change.
- Strings: "sales.from" From/מחודש, "sales.to" To/עד חודש, "sales.rangeOrder", "sales.rangeTooLong" (catalog.en.ts:800-812, catalog.he.ts:970-982). "packages.monthBack/monthFwd" (catalog.en.ts:435-436) are shared with the package expiry field (members/ExpiryField.kt:51-52) and must stay.
- Android has no Material DatePicker anywhere: birth dates are typed (ui/BirthDateField.kt) and the expiry field steps by week and month (members/ExpiryField.kt:28, "no calendar widget"). Windows already uses the native date input in five places (members/ExpiryInput.tsx:24, tours/TourDialog.tsx:348, members/ExtendExpiryDialog.tsx:104, auth/DetailsForm.tsx:319, ui/GenderBirthFields.tsx:66). Android's language follows the account, not the device (shell/AppRoot.kt:300-313). MaterialTheme maps primary to the yellow accent (ui/theme/Tokens.kt:54-67), so an M3 DatePicker at default colours would draw today's date, the current year and its OK/Cancel text buttons in yellow on white.

**Windows:** Yes (D431). Windows has the same screen. Pair it with two native date inputs side by side in .sl-range, with min and max set from the 24-month limit. The native input shows its date in the Windows display language, not the app's (MDN), as the five existing Windows date fields do. Windows steppers stay month-only until the API change lands, so both apps ship with the API change.

**Conflicts:**
- D330: user answer 2026-11-03 defines the Monthly totals range as a from/to MONTH picker, max 24 months, built in plan 35. S10 changes it to a day picker; record a new D-number revising D330, keeping the 24-month cap and the opening 12-month range unless the user answers otherwise.
- D143/D144: M3's DatePicker draws today, the current year and the dialog's TextButtons in colorScheme.primary (yellow here, Tokens.kt:57): yellow text on white. Override DatePickerDefaults.colors and use the app's own buttons.
- D236: pop-ups are centred windows, never bottom panes. The M3 modal DatePickerDialog is a centred dialog and fits; the docked picker does not and is not proposed.
- D415 / D418: made the calendar steppers arrow-only and yellow. The Sales month steppers still show words, so no conflict; this item removes them altogether.
- Slice plan S21/S24/S33: no overlap. The new date field could later become the shared date field, but only S10 is in scope.

**Examples:**
- Android Developers: Compose date pickers. Material 3 offers docked, modal (DatePickerDialog) and modal input (DisplayMode.Input) pickers plus DateRangePicker. A read-only text field with a calendar icon opening the modal picker is a documented sample. Samples format with Locale.getDefault(), the device locale, so an app that picks its own language must pass its own. https://developer.android.com/develop/ui/compose/components/datepickers
- Android Developers: androidx.compose.material3 package summary. DatePickerState and DateRangePickerState take a locale: CalendarLocale plus yearRange, initialDisplayMode, selectableDates. Dates are UTC milliseconds, selected value is the start of that day; the app must convert explicitly to the Israel date. https://developer.android.com/reference/kotlin/androidx/compose/material3/package-summary
- Nielsen Norman Group: Date-input form fields. Calendar pickers suit dates within about a year of today and work well for ranges. Allow typing too, grey out illogical options such as an end before the start. A 24-month window fits a picker. https://www.nngroup.com/articles/date-input/
- PatternFly v4 date picker design guidelines. Two pickers can be used together for a range, first start then end; side by side they read start then end. https://v4-archive.patternfly.org/v4/components/date-picker/design-guidelines
- Square Support: summaries and reports from the online dashboard. Reports tab lets the user "override your default reporting period by using the date filter at the top of the page"; implementation not described. https://squareup.com/help/us/en/article/5072-summaries-and-reports-from-the-online-dashboard
- MDN: input type=date. The shown date is formatted "based on the locale of the user's browser" while the value is always yyyy-mm-dd; min and max stop out-of-range days. Supports the Windows pairing, with the caveat that display follows Windows, not the app language. https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements/input/date

**Options:**
1. (recommended) Two read-only fields (From, To) in one row, each opening the M3 modal date picker in the app's language and colours. Each field shows the date (e.g. 22.11.2026 in Hebrew) with the CalendarBlank icon, and a tap opens a centred modal single-date picker with the keyboard-input toggle. Days outside the 24-month window or before From are greyed out (SelectableDates). The cards below stay: a Total card and one card per calendar month, clipped to the range. The monthly report gets an optional day pair (e.g. from_date/to_date, YYYY-MM-DD; exactly one of the month pair or the day pair), the API filters sold_on by date, and the 24-month cap stays. Windows: two native date inputs in one row with min and max.
2. One tappable range field opening M3's DateRangePicker: faster for "the last two weeks", but does not match the two-field wording and Windows has no native range input.
3. Same two fields, but results become a total plus one row per day: a 24-month range can mean 730 rows and the user did not ask to drop the month cards.

**Questions for the user:**
- S10 (Sales, Monthly totals with From and To dates): when the chosen dates start or end in the middle of a month, how should the results show?
  - Month cards clipped to the dates (Recommended): a Total card, then one card per month; first and last cards count only the chosen days and show which days they cover.
  - Total card only.
  - Month cards for long ranges, day cards for 31 days or less: two layouts to build and test.
- S10 (Sales, Monthly totals): what should the From and To fields show when the Sales screen opens?
  - The 1st of the month 11 months ago, to today (Recommended).
  - The 1st of the month 11 months ago, to the last day of this month (exactly today's range).
  - This month only.

**Claude's rulings:**
- Labels: Hebrew "מתאריך" / "עד תאריך", English "From" / "To". "sales.rangeOrder" becomes "תאריך ההתחלה מאוחר מתאריך הסיום." / "The start date is after the end date.", and "עד 24 חודשים." stays. These change existing copy only because the feature changes; list them in the WORKLOG for the user's review (D319).
- Picker colours (D143/D144): DatePickerDefaults.colors with the selected day on the accent fill with onAccent text, today's date and the current year in the text colour with an accent or text ring (never yellow text), and the app's own buttons for confirm and dismiss.
- Language: build the picker state with the app's CalendarLocale (Hebrew or English from LocalStrings) and give the dialog a configuration/context in the app's locale so M3's own words follow the app, not the device. Week starts on Sunday.
- Convert picker millis to LocalDate with ZoneOffset.UTC and keep ISO date strings in the model.
- Both fields sit in one Row with weight(1f); in Hebrew From is at the start (right). Each is a 48 dp read-only OmniTextField with the CalendarBlank icon; a tap anywhere opens the picker. New tags sales-from-field and sales-to-field replace sales-from-back/-fwd.
- Grey out days that would put To before From or the range past 24 months (SelectableDates on Android, min/max on Windows). The banners stay as the guard for typed or restored values.
- A clipped month card names its days in its heading (e.g. "1-15 בנובמבר 2026").
- Windows keeps the native date input, consistent with its five existing date fields. Cost if wrong: a PC in English (US) shows month/day order.
- Quick presets (This month, Last month, Last 12 months) are left out.
- Contract: add the optional day pair to MonthlyQuery (not a new route), keep the month pair for older Windows builds, regenerate OpenAPI and Kotlin models (pnpm openapi:generate, openapi:kotlin, strings:kotlin), and add API tests for a mid-month range, a one-day range and a range over 24 months.

**Size:** L

**Depends on:** None.

### S15: Save on Edit branch returns to the branch page

**Asked:** Saving on the Edit branch screen should take the user out of it, back to the regular branch screen.

**Today:**
- Android already does this for the info editor's own Save. BranchInfoEditModel.saved() sets done=true and shows K.BRANCH_EDIT_SAVED (branch/edit/BranchInfoEditModel.kt:347-353). BranchInfoEditScreen.kt:66 runs onDone once on state.done, and Tabs.kt:812-833 (the BRANCH_EDIT route) wires onDone = { nav.popEntry(backStack) } at :828. popEntry (Tabs.kt:296) pops only while this entry is current. A unit test "a saved branch calls onDone once" (BranchEditScreensTest.kt:216-222) checks the callback, but no AppRoot test checks where Save lands (AppRootTest.kt:474-500 covers only Back). Save-and-leave has been in the code since 2026-11-04 (commit 710d8691).
- Gallery and Location are separate routes opened from the edit screen (Tabs.kt:835-870, BRANCH_GALLERY/BRANCH_LOCATION, D413). Their Save pops back to the edit screen (GalleryEditScreen onDone at Tabs.kt:844, LocationEditScreen :864), which stays open under them with its typed text. Tapping the already active Branch tab pops to the branch page (D283).
- Windows: info, gallery and location editors are separate dialogs from the branch page (BranchDialogs.tsx:61-66); a finished write closes the dialog, reloads the branch and shows "feedback.saved" (BranchDialogs.tsx:49-55). The emulator was not run, so a case where the info Save stays open was not reproduced.

**Windows:** Already satisfied: every branch editor is a dialog opened from the branch page and closes on Save (BranchDialogs.tsx:49-55). Nothing to pair unless the user picks a different flow.

**Conflicts:**
- D413: (user, 2026-11-11) made Gallery and Location separate screens opened from the edit screen, with typed text kept in the model while they are open. If their Save jumps past the edit screen to the branch page, that kept draft is discarded; a conscious choice.
- S29 / S07: S29 pins Save at the bottom and S07 gives staff edit mode Save and Cancel at the bottom. "Save returns to the previous page" must be the same in all of them.

**Examples:**
- Android Developers: Principles of navigation. Navigation state is a stack: leaving a destination pops it and shows the previous one. A finished sub-editor returning to the screen that opened it is the platform default. https://developer.android.com/guide/navigation/principles
- Android Developers: Snackbar in Compose. Snackbars give brief feedback without interrupting; a listed use is confirming that a submitted form or updated setting was saved. https://developer.android.com/develop/ui/compose/components/snackbar
- Material Design 2: Confirmation & acknowledgement (search result). Confirmation is not needed when an action can be reversed; a completed action is acknowledged briefly (a snackbar), not with a dialog. https://m2.material.io/design/communication/confirmation-acknowledgement.html

**Options:**
1. (recommended) Keep the flow, add an AppRoot navigation test that pins "Save on the Edit branch page lands on the branch page", and ask the user which Save stayed open. The code already pops after the info Save. If the user's build was older or a real nav-stack bug exists (e.g. popEntry doing nothing because another entry is current), an AppRootTest case reproduces it before any change.
2. Make the Gallery and Location Save also return to the branch page: after a sub-editor Save, return to the branch tab's root; drops anything typed and not yet saved on the Edit branch page.
3. Return to the branch page after a sub-editor Save only when the Edit branch page has nothing unsaved: saves a step when nothing would be lost, but the same button leads to two places.

**Questions for the user:**
- S15 (Edit branch page, where Save leads): in today's Android code the Edit branch page's own Save already returns to the branch page; only the Save inside Gallery and inside Edit branch location returns to the Edit branch page. What should change?
  - Keep the flow; I pin it with a test and we check the main Save on the emulator together (Recommended).
  - Gallery and location Save go straight to the branch page: anything typed but unsaved on the Edit branch page is lost.
  - Straight to the branch page only when nothing else is unsaved.

**Claude's rulings:**
- Keep the saved toast (K.BRANCH_EDIT_SAVED on Android, "feedback.saved" on Windows); the toast, not a dialog, is the acknowledgement.
- If a sub-editor Save also goes to the branch page, pop back to the branch tab's root by route rather than calling popEntry twice, so a missing entry cannot strand the user.
- The new AppRoot test presses the Save tagged branch-edit-save, which S29 keeps when it moves Save into the pinned bar.
- No Windows change; the handoff notes "already satisfied".

**Size:** S

**Depends on:** None.

### S16: Israeli local phone format 05X-XXX-XXXX

**Asked:** The app does not recognise the Israeli local phone format 05X-XXX-XXXX. It should accept that format and the +972 format.

**Today:**
- Every phone input already goes through a normaliser that accepts 05X-XXX-XXXX. Android: onboarding/Phone.kt:11-28 normalizePhone removes white space, hyphens, brackets and dots (SEPARATORS :12); then +972 (dropping a stray trunk 0), any other +, 972 or a leading 0 becomes +972, and the result must match the E.164 pattern (:11). Callers: sign-in (PhoneViewModel.kt:187,197; PhoneScreen.kt:82), branch edit phones (branch/edit/BranchInfoEditModel.kt:76-84), staff add (staff/StaffWindowModel.kt:188,218), member register (members/RegisterMemberModel.kt:210,253,317), recovery (accounts/RecoveryModel.kt:67), tour book and detail (tours/TourBookViewModel.kt:193, TourDetailViewModel.kt:315). Windows: renderer/auth/support.ts:52-62 has the same rules with PHONE_E164 from @omni/api-contract, used by PhoneSignIn.tsx:54,81, BranchInfoDialog.tsx:69-73, RegisterMemberDialog.tsx:104, StaffWindow.tsx:75, GuestFields.tsx:55 and TourDialog.tsx:172,230. The API accepts only E.164 (packages/api-contract/src/requests.ts:16).
- Accepted today on both clients: 0501234567, 050-123-4567, 050 123 4567, (050) 123.4567, +972501234567, +972 50-123-4567, +972 050..., 972501234567, other-country + numbers and landlines such as 03-5551234.
- Rejected today: text pasted with invisible direction marks (U+200E/200F/202A-202C/2066-2069), which neither client strips although the API search does (apps/api/src/members/search.ts:1-15, D490); a no-break space on Android (Java's default white-space class is ASCII-only, JS matches it); the Hebrew maqaf and Unicode dashes (U+05BE, U+2010-2015, U+2212); 00972... and other 00 prefixes (search reads them, forms do not); a customer-service number written nationally as 1-700/1-80X or as a *XXXX star number.
- Too lenient: anything starting with 0 and 7-14 more digits passes, e.g. 0123456789 becomes +972123456789, and +97250123 passes. The member import accepts only Israeli mobiles plus a numeric cell 5XXXXXXXX that lost its zero (packages/member-import/src/normalise.ts:66-79).
- Both apps open sign-in with "+972" already in the field (Android PhoneScreen.kt:73, Windows PhoneSignIn.tsx:39), so a person typing 050... sees "+972050...", accepted but wrong-looking. Android shows the error only after Save or Send (BranchInfoEditScreen.kt:177-188 from invalidPhones); the Windows branch dialog shows it when the field loses focus (BranchInfoDialog.tsx:143-145).
- Text: "branchEdit.phoneInvalid" (catalog.en.ts:584, example 050-1234567), "tours.phoneInvalid" (catalog.en.ts:908) and PHONE_INVALID (packages/strings/src/errors.ts:13,155). Stored numbers are shown as 050-970-0001 by formatPhone (Android ui/PhoneFormat.kt:4-16, packages/client-core/src/phone.ts:2; D439). Four independent readers (Android, Windows, API search, member import), with tests for Android (onboarding/PhoneTest.kt) and Windows (test/renderer/auth/phone.test.tsx).

**Windows:** Yes. One normalizePhone serves every Windows phone input (seven call sites), so one fix covers Windows, ideally moved into packages/client-core next to formatPhone (packages/client-core/src/phone.ts). Android needs the Kotlin port with the same test vectors. The Windows sign-in also pre-fills "+972" (PhoneSignIn.tsx:39), so the prefill question applies to both apps.

**Conflicts:**
- D439: (user answer 2026-11-16) shows stored numbers as 050-970-0001, and its chosen option kept "the fields a number is typed into" unchanged. Rewriting what was typed into 050-123-4567 on blur would revise D439, so it can only be a question.
- D376 / D092-D095: sign-in is phone plus WhatsApp code, admitted only for numbers staff pre-registered in E.164, one member per phone. A looser reader must still produce exactly one canonical E.164 per person.
- D480 / D490 (search): member search already reads 00972, invisible marks and Unicode separators. Form readers should drop the same marks (search.ts INVISIBLE_MARKS) so a number that finds a member can also be typed into a form. D490 reads the maqaf as a separator only between a phone's digits.
- D411: removed the separate reception phone. Branch edit has WhatsApp (required) and customer-service phones; a length rule must not newly block a 1-700 or 1-80X customer-service number entered today in +972 form.

**Examples:**
- Baymard Institute: input masking for form fields. 89% of test subjects typed phone numbers in another format than the example shown; fields should accept what people type; default to a plain field accepting any format, masks only where the country's format is verified. https://baymard.com/blog/input-masking-form-field
- UX Movement: bad practices on phone number fields. Format validation errors and "type it like this" examples raise abandonment; recommends auto-formatting as the user types and showing the country code; commenters note masks handle some countries poorly. https://uxmovement.com/forms/bad-practices-on-phone-number-form-fields/
- Wikipedia: Telephone numbers in Israel. Trunk prefix 0, country code +972; mobiles 05N-XXX-XXXX and 07N are 10 digits nationally; landlines in areas 02/03/04/08/09 have 8 digits after the 0; 1-700/1-80X/1-599 are 10 digits starting with 1; star numbers *XXXX. A length check must allow 8, 9 and 10 digits after +972 by first digit. https://en.wikipedia.org/wiki/Telephone_numbers_in_Israel
- libphonenumber-discuss: Israeli numbers starting +972 50 0. The government numbering plan did not list the 050-0 range although an operator's document did; published prefix lists lag real ranges, arguing for a length rule rather than a carrier prefix list. https://groups.google.com/g/libphonenumber-discuss/c/CyteICuln1E
- Google libphonenumber on GitHub. parse(number, defaultRegion) reads national forms; isPossibleNumber checks length only, isValidNumber also prefixes; the industry reference, but a dependency in both apps (libphonenumber-js is about 110 KB). https://github.com/google/libphonenumber

**Options:**
1. (recommended) One shared reader with a shared test table: drop invisible marks and Unicode separators, read 00972, 05X, 972 and +972 with or without the trunk 0, and check length by the first digit; the typed text stays as typed. Fixes the real failures (pasted numbers, no-break space, maqaf, 00972) on both apps with identical vectors. Length after +972: 8 digits for 2/3/4/8/9, 9 for 5/7, 10 for 1 (1-700/1-80X). No carrier prefix list, so 0123456789 and +97250123 are caught and new ranges are never blocked. The API stays strict E.164 and the field text is not rewritten (D439).
2. Same reader, and the field rewrites the number as 050-123-4567 when it loses focus: confirms what was understood but revises D439, so the user must choose it.
3. Use Google's libphonenumber (framework copy or a port, and libphonenumber-js on Windows) with region IL: industry reference, but adds a library to each app, the two can disagree between versions, and it does not drop the direction marks the search reader drops, so the shared test table is still needed.
4. Only add the missing separators and 00972, with no length check: smallest change, but 0123456789 still passes.

**Questions for the user:**
- S16 (phone fields): where did the app not recognise 05X-XXX-XXXX, and how was the number entered?
  - I pasted it from WhatsApp or Contacts (Recommended): likeliest cause: invisible direction marks or a no-break space.
  - On the sign-in screen, where +972 is already in the field: the app accepts 050... after +972, but the prefill makes it look as if only the +972 form works.
  - I typed it by hand in another screen: the code accepts a typed 050-123-4567 in all eight phone fields found; please name the screen.
- S16 (sign-in screen on Android and Windows): both apps open the phone field with "+972" already typed in. Keep it?
  - Start empty, with 050-123-4567 shown in grey as an example (Recommended): +972 numbers still work when typed.
  - Keep +972 in the field, as today.
- S16 (phone fields): should the apps refuse an Israeli number whose length cannot be right, such as 0123456789 or +972 50123?
  - Yes, check the length by the first digit (Recommended): no list of carrier prefixes, so new ranges are never blocked.
  - No, keep accepting any 8-15 digits: a typo can register a number that never gets the WhatsApp code.
  - Yes, and also allow only known mobile prefixes: strictest; risks refusing real numbers when carriers open new ranges.
- S16 (phone fields): after a number is typed, should the field rewrite it as 050-123-4567 when you leave it? Your earlier answer (D439) kept typing fields as typed.
  - No, keep the text as typed, as D439 says (Recommended).
  - Yes, rewrite it when the field loses focus: revises D439.

**Claude's rulings:**
- Put the reader in packages/client-core (TypeScript, one source for Windows) and port it case for case to Kotlin, with one vector table in both test suites, as sales.ts/SalesRules.kt do. The API stays strict E.164; its search reader and the member import are left as they are. Cost if wrong: one more place to keep in sync.
- Drop the same marks as the search (apps/api/src/members/search.ts INVISIBLE_MARKS: U+00AD, U+061C, U+200B, U+200E-200F, U+202A-202E, U+2060, U+2066-2069, U+FEFF). Treat as separators Unicode white space (U+00A0, U+2000-200A, U+202F), hyphens and dashes (U+05BE, U+2010-2015, U+2212), dots and brackets, listed by code point because Java's default white-space class is ASCII-only.
- Convert Arabic-Indic digits only if trivial; otherwise leave them rejected.
- Bare 1-700/1-80X and *XXXX customer-service numbers stay out of S16. A star number is not E.164, so it needs an API decision; note it for later.
- Keep the current error texts, including the example in "branchEdit.phoneInvalid". The sign-in example, if chosen, is digits only and needs no new Hebrew.
- Show the field error when the field loses focus on Android too, as the Windows branch dialog does, so both apps behave alike.

**Size:** M

**Depends on:** None.

### S28: Trash and pencil over the branch background photo

**Asked:** On the Edit branch page, replace the "Remove" button under the background photo with a clean, background-less trash-icon button at the top-left (in English) of the photo, and a same-style pencil button on the other side. The pencil opens a pop-out window for changing the photo and editing the crop; "Take photo" moves into that window with a camera icon.

**Today:**
- Android: the background is a PictureSlotEditor (branch/edit/PictureSlot.kt:40-89) used at BranchInfoEditScreen.kt:131-144 (wide=true, 12:5 preview, tags branch-edit-background and branch-edit-background-preview). Below the preview PictureButtons (upload/Sources.kt:133-142) draws "Choose photo" and "Take photo" (full-width Secondary, no icons) and a Quiet "Remove" when a picture exists. Remove only changes the draft: model::removeBackground sets PictureSlot.Remove (BranchInfoEditModel.kt:284-298); nothing is sent until Save (prepareSave :309-331). The edit screen has no unsaved-changes guard; Back discards the draft.
- A picked or taken photo goes straight to the app's CropScreen (upload/CropScreen.kt:62-68, D342: pan, pinch, zoom 1x-8x, Apply or "use the whole picture"). The stored photo is the cropped, prepared JPEG, at most 2000 px on its long edge (upload/MediaPrep.kt:40 PHOTO_EDGE); the original is not kept and MediaPrep reads only a local Uri (MediaPrep.kt:74), so there is no "re-crop the saved photo" flow. Sources: rememberPhotoSource (upload/Sources.kt:55-103) gives pick() and capture().
- PictureSlotEditor is shared with CardEditScreen.kt:116 and :132; PictureButtons is also used by account/MyDetailsSection.kt:167, onboarding/DetailsFormScreen.kt:208,236, branch/edit/GalleryEditScreen.kt:151 and CertificateAddScreen.kt:74.
- Icons: ui/AppIcons.kt has PencilSimple (:235) and Images (:187) but no Trash, Camera or FloppyDisk; Windows icons.ts has the same set; apps/desktop/test/renderer/ui/titleIcon.test.tsx:69 requires both apps to hold identical icon sets. Pop-ups use ui/glass/OmniDialog.kt:66-72 (centred, D236). Round buttons: OmniIconButton and EditButton (ui/Button.kt:141-164, 48 dp; EditButton is the yellow pencil of D496).
- Under the photo the screen also has "Gallery" and "Edit branch location" Secondary buttons with a pencil icon (BranchInfoEditScreen.kt:155-173), which D496 left for S28. Strings: "media.pick", "media.takePhoto", "media.remove", "media.replace" (unused), "crop.title" (catalog.en.ts:118-128, catalog.he.ts:164-185), "branchEdit.background".
- Windows: BranchInfoDialog.tsx:174-192 uses FileDrop (ui/FileDrop.tsx:17-30: "Choose file" plus a drag-and-drop area, thumbnail above, class be-thumb in branchEdit.css:28) and a separate Secondary "Remove" (be-inline) when a background exists. Windows has no crop (D262, D342) and no camera.

**Windows:** Partly (D431). Windows has the same branch background control, so pair it: trash and pencil icon buttons over the thumbnail in BranchInfoDialog. Not paired: Windows has no camera and no crop step (D262, D342), so its pop-out would hold only "Choose file". Instead the Windows pencil opens the file window directly, dropping a file on the thumbnail still replaces it, and with no background today's FileDrop stays. Add 'trash', 'camera' and 'floppy-disk' to apps/desktop/src/renderer/ui/icons.ts because titleIcon.test.tsx:69 requires the same icon set.

**Conflicts:**
- D496 (S01): makes every edit pencil a round YELLOW button, and left "replacing a photo" and the branch edit screen's gallery and location buttons unchanged until S28. The user now wants a clean, background-less trash and pencil over the photo, so this spot overrides D496's yellow look; record it. The pencil keeps PencilSimple and a screen-reader label.
- D496 deferral of gallery and location buttons: D496 says the branch edit screen's "Gallery" and "Edit branch location" buttons wait for slice 2 item 28, so S28 must decide them (keep worded buttons with a pencil icon, or round pencils), though the user's S28 text speaks only of the photo.
- D445: the user chose every Phosphor icon row by row. Trash, Camera and FloppyDisk (S29) are new, so Claude's pick for the user's check; both apps must hold identical sets.
- D415: a button that adds something shows a plus; with no background photo the corner pencil would really be an "add", so the empty state should use a plus.
- D342 / D340: camera and gallery sources, the optional crop step (square for card and gallery photos, 12:5 for backgrounds) and "use the whole picture" are user-approved and must be kept. Editing the crop of an existing photo is new.
- D236: pop-ups are centred windows, not bottom sheets, even though WhatsApp, Google and Instagram use menus or bottom sheets.
- D237 / D415: D237 favoured words over icon-only buttons; D415 and D496 allow icon-only round buttons with screen-reader labels. Trash and pencil are icon-only at the user's explicit request.
- S25 (held): the user said of the branch PAGE "leave it as it is". This item changes only the branch EDIT screen.
- S07 / card editor: PictureSlotEditor is shared with the staff card editor; if S28 changes it, the card editor changes too, unless the new look is opt-in.

**Examples:**
- LinkedIn Help: change or edit a cover image. One Edit icon in the upper-right corner of the cover image; its pop-up offers editing (crop, filters, adjust, position, rotate), changing the photo and deleting; deleting the whole slideshow asks for confirmation. Supports corner icons over the image and one pop-out for change plus crop. https://www.linkedin.com/help/linkedin/answer/a7145577
- WhatsApp Help Center: how to edit your profile. Clicking the existing photo offers View photo, Take photo, Upload photo and Remove photo in one place, with Remove confirmed. https://faq.whatsapp.com/en/android/23741812
- Android Developers: IconButton reference. Minimum touch target 48 x 48 dp with a typical 24 dp icon; the Icon carries the contentDescription. https://developer.android.com/reference/kotlin/androidx/compose/material3/IconButton.composable
- Android Developers: Icon buttons in Compose. "Icon buttons must use an icon with a clear meaning"; trash for delete and pencil for edit meet that. https://developer.android.com/develop/ui/compose/components/icon-button
- W3C: Understanding WCAG 2.2 Non-text Contrast. Visual information needed to identify a control needs 3:1 contrast with adjacent colours; a white icon on a photo can fail on a bright picture, arguing for a scrim or a circle. https://www.w3.org/WAI/WCAG22/Understanding/non-text-contrast.html
- Material Design (2014): Imagery, scrims (search result). On larger images protect text and icons with a scrim aimed at the specific area. https://m1.material.io/style/imagery.html
- NN/g: Confirmation dialogs. Prefer undo to confirmation for recoverable actions; keep confirmations for serious results. The trash only clears the draft until Save, so no dialog. https://www.nngroup.com/articles/confirmation-dialog/
- Material Design 2: Confirmation & acknowledgement (search result). Confirmation is not needed when an action can be reversed. https://m2.material.io/design/communication/confirmation-acknowledgement.html

**Options:**
1. (recommended) Bare white trash and pencil icons in the photo's top corners over a faint dark gradient along its top edge; the pencil opens a centred pop-out with "Choose photo" (Images icon), "Take photo" (Camera icon) and "Crop the picture" for the current photo. Matches "clean, no background" and keeps 3:1 contrast on bright photos. The trash sits on the start side (top-left in English, top-right in Hebrew) and clears the background in the draft with no dialog; Save commits it. The pencil sits on the end side. Both are 48 dp targets with 24 dp outline-only icons and screen-reader labels. "Crop the picture" reopens CropScreen on the photo shown: on a just-picked photo from its prepared copy; on the saved photo after downloading it, within what is stored.
2. Same layout, each icon on a small translucent dark circle: always readable but departs from "no background"; fallback if the gradient looks heavy.
3. Pop-out without crop (only Choose photo and Take photo; the crop screen still follows each pick): smaller, no download of the saved photo, but does not meet "edit the crop".

**Questions for the user:**
- S28 (branch background photo, pencil pop-out): should "Crop the picture" in the pop-out also re-crop the photo that is already saved?
  - Yes, re-crop inside the saved photo (Recommended): zoom and move within the saved picture; cannot bring back parts cut earlier, and zooming in uploads a softer copy (saved photos are at most 2000 px wide).
  - Only right after a photo is picked or taken: as today.
  - Keep the original so the crop can always be redone: needs the uncropped original stored (API, storage, privacy changes); largest; not recommended now.
- S28 (branch edit photo controls): should the trash and pencil look also apply to other photos in the app?
  - Branch background only, now (Recommended).
  - Branch background and the staff card's background and photo: the round 96 dp card photo needs smaller icon placement.
  - Every photo in the app: includes your own photo in Settings and sign-up; much bigger.
- S28 (icons over the branch background photo): white icons straight on a photo can vanish on a bright picture. Which look?
  - Bare icons over a faint dark fade along the photo's top edge (Recommended).
  - Bare icons with only a soft shadow: cleanest, may be hard to see on a white or yellow photo.
  - A small dark see-through circle behind each icon: always readable, not background-less.
- S28 (Edit branch page, the "Gallery" and "Edit branch location" buttons below the photo): your S01 answer left these for this item. What should they be?
  - Keep them as worded buttons with a pencil icon (Recommended): each opens its own editor and has no heading to sit beside, so words tell the two apart.
  - Round yellow pencils with no words, as in S01: a reader relies on the screen-reader label to tell gallery from location.

**Claude's rulings:**
- The trash has no confirmation: it clears only the draft, Save commits it (as today's Remove does), and leaving without saving or choosing a photo again restores. Cost if wrong: a missed tap needs a re-pick or leaving the page.
- Logical sides: trash at the start edge and pencil at the end edge, so in Hebrew they swap (trash right, pencil left). Matches D496's end-side pencil.
- With no background, hide the trash and show a plus (D415) in the empty 12:5 frame that opens the same pop-out.
- Copy: one new key used as both the pencil's screen-reader label and the pop-out title, "עריכת תמונת הרקע" / "Edit background photo". The crop button reuses "crop.title" (חיתוך התמונה / Crop the picture), and the other buttons reuse "media.pick", "media.takePhoto" and "media.remove". List them in the WORKLOG for the user's review (D319).
- Icons: add Phosphor duotone Trash, Camera and FloppyDisk (for S29) to AppIcons.kt and icons.ts together (parity test). Reuse the existing Images icon on "Choose photo". Over the photo draw the outline only (as on accent fills, D445).
- Tags: branch-edit-background and branch-edit-background-preview stay. Add branch-edit-background-remove and -change, and the pop-out's -pick, -take and -crop.
- The pop-out closes as soon as a choice is made, and after Choose or Take the existing crop screen takes over unchanged. "Crop the picture" on the saved photo needs it downloaded to a prepared file first; if fragile, ship the pop-out with crop only for a newly picked photo and say so.
- Windows: the pencil opens the Windows file window directly (FileDrop's choose, exposed for this), the trash replaces the be-inline Remove button, and the drop area stays on the thumbnail.
- Order: build after S29 (same screen), so the pinned Save bar is in place first.

**Size:** L

**Depends on:** S29.

### S29: Pinned Save button with a save icon

**Asked:** On the Edit branch page the Save button should always sit at the bottom of the page and include a save icon, but stay as big as it is today.

**Today:**
- Android: Save is an ordinary OmniButton in the scrolling Form, between the photo controls and the Gallery and Edit branch location buttons (BranchInfoEditScreen.kt:147-153, tag branch-edit-save). Enabled only when something changed, addresses are valid and no picture is being prepared; shows a spinner while saving. Full-width Primary button with a 48 dp minimum height (ui/Button.kt:49-64), yellow accent fill with onAccent text. Screen() (ui/Screen.kt:62-101) has a "bottom" slot, but its doc says it sits at the bottom of a tall screen and scrolls on a short one, "never pinned over the content"; there is no pinned-bar helper. The edit page is a nested route inside the Branch tab, and the floating glass tab bar is always drawn by the Scaffold (shell/Tabs.kt:523-550), with LocalBottomInset padding (Screen.kt:48-60, Tabs.kt:554). The Feedback snackbar host also sits in that Scaffold (Tabs.kt:526). Tapping the active tab pops to the branch page (D283). OmniButton takes an icon (20 dp before the text, outline on filled buttons; ui/Button.kt:78-86), but AppIcons.kt has no save icon.
- Windows: BranchInfoDialog.tsx:157-167 puts Cancel and Save in the Dialog "actions" footer, always at the bottom of the dialog (ui/Dialog.tsx:78, .dialog-actions in ui.css:172). Save has no icon: Button.tsx:18,27 accepts icon?: ButtonIconName, but ButtonIcon.tsx supports only "add" and "edit", and icons.ts has no floppy-disk.

**Windows:** Yes, in a smaller way. The Windows footer already pins Save at the bottom of the dialog, so only the save icon is needed: add "floppy-disk" to icons.ts and a "save" name to ButtonIcon. Same button size.

**Conflicts:**
- S07 (plan): S07 puts Save and Cancel at the bottom of staff edit mode, with Android back as Cancel. Build one reusable pinned action bar here so S07 and other edit screens (card editor, gallery, location, register member) can adopt it, but apply it only to the branch edit page now. This bar holds Save only; Back stays as it is.
- S26 / S35: the pinned bar must read the bottom inset from LocalBottomInset instead of assuming a tab bar exists.
- D283: with the tab bar visible on the edit page, tapping the active Branch tab pops to the branch page and drops the unsaved draft; weighs on whether the tab bar stays on this page (question 2).
- D445: FloppyDisk is a new Phosphor icon, Claude's pick for the user's check; must be added to both apps (titleIcon.test.tsx:69).
- D415 / D237: D415 lets worded buttons carry a plus or a pencil; a save icon follows the same rule (icon plus word, size unchanged); Save stays a worded button.
- D143/D144: yellow is a fill under black text; the pinned Save keeps the primary fill with onAccent text.

**Examples:**
- 9to5Google: Material 3 Expressive toolbars. Google's guidance: the bottom app bar is deprecated in favour of the docked toolbar, and the rule is "Show the navigation bar on primary pages, and toolbars on subsequent pages with actions". Advises against stacking an action bar over the tab bar on a sub-page, hence the tab bar question. https://9to5google.com/2025/05/18/material-3-expressive-toolbars/
- NN/g: The floppy disk icon. 83% of participants associated the floppy disk icon with saving; pair icons with text labels. https://www.nngroup.com/articles/floppy-disk-icon-understandability/
- SaaSFrame: Sticky call to action. When a form opens the keyboard, reconsider whether the sticky bar should stay, because it can hide the field being edited; a fixed surface must not hide the final lines of a section. https://www.saasframe.io/patterns/sticky-call-to-action
- GoodUI: Sticky call to action, pattern 41. A catalogued pattern backed by 29 A/B tests; results are paywalled, so it shows only that the pattern is widely tested. https://goodui.org/patterns/41
- Conversion Rate Experts: sticky CTA win report. A sticky mobile button on a long product sales page raised sales by 25% and revenue per visitor by 22%; commercial evidence, only a hint. https://conversion-rate-experts.com/sticky-cta-win-report/
- Android Developers: Floating action button. Material's floating primary action is the FAB, anchored bottom right; the extended FAB holds icon and text. A FAB is smaller than today's full-width Save, so a full-width bar button better meets "keep it as big as it is". https://developer.android.com/develop/ui/compose/components/fab

**Options:**
1. (recommended) A pinned bottom bar on the Edit branch page: the same full-width 48 dp yellow Save with a FloppyDisk icon, just above the tab bar and above the keyboard, with the form scrolling behind it. Add an optional pinned bottom slot to Screen/ScreenFrame: a bar aligned to the bottom, offset by LocalBottomInset and the keyboard, on the page colour with a thin top divider. Pad the scroll content by the bar's height so the last field is never covered. Gallery and Edit branch location buttons stay in the scroll area. Windows: icon only.
2. Same pinned Save, but the tab bar hides on the Edit branch page and Save takes its place: follows Material 3's rule (navigation bar on main pages, toolbar on sub-pages); frees about 80 dp and stops a tab tap from dropping the draft, but no other nested page hides the bar today.
3. Keep Save in the scroll flow but move it to the very end of the form, with the icon: trivial, but not "always at the bottom" on a long page.
4. Round extended floating Save button over the content: Material's FAB form, but smaller and floating over fields; the user said keep it as big as it is.

**Questions for the user:**
- S29 (pinned Save bar): should the pinned Save bar also go on the other edit screens now?
  - Edit branch page only for now (Recommended): the bar is built to be reused, so staff edit screens in S07 can take it next.
  - All edit screens at once (card editor, gallery, location, register member): a larger change you have not checked screen by screen.
- S29 (Edit branch page, the bottom tab bar): should the bottom tab bar stay visible under the pinned Save button on the Edit branch page?
  - Keep the tab bar; Save sits just above it (Recommended): same as every other inner page; S35 may change the bar anyway; costs some screen height, more with the keyboard up.
  - Hide the tab bar on this page; Save takes its place: Material 3's rule for sub-pages with actions; more room and no tab tap can drop your typing, but the tabs disappear on this one page.

**Claude's rulings:**
- Icon: Phosphor FloppyDisk (AppIcons.FloppyDisk, outline on the filled button; Windows "floppy-disk"), 20 dp before the word, decoration only. Button width and minimum height unchanged. Cost if wrong: swap one vector (AppIcons.Check exists as a fallback).
- While the keyboard is open the bar rides above it and the content gets bottom padding equal to the bar's height, so no field hides behind it. Cost if wrong: less visible form on a short phone with the keyboard up.
- A Feedback note (e.g. "no camera app") appears above the pinned bar, not over it, so Save is never covered.
- Save stays visible but disabled until something changes, with the busy spinner, exactly as today (BranchInfoEditScreen.kt:147-153); tag branch-edit-save unchanged.
- Screen-reader order: the bar comes last, after the Gallery and Location buttons.
- Add a screen test that Save is displayed with the scroll at the top of a tall form, and one that it does not cover the last field.

**Size:** M

**Depends on:** None.

## Language and copy

### S11: Hebrew showing in English mode

**Asked:** With the app set to English, some things that are not people's names still show in Hebrew. The user's screenshot is a requests list in English with Hebrew on the reason line and the decision-note line.

**Today:**
- The screenshot is the Requests list (a rejected card). The English parts ("Free workout", "Rejected", "Requested by", "Decided by") come from the catalog. The Hebrew parts are data, not hard-coded copy: (1) the request reason "חידוש מנוי - אימון חינם מוצע" and (2) the decision note "לא בתקופה זו" are free text stored on the request and printed as stored. Android apps/android/app/src/main/kotlin/dev/omni/pilot/requests/RequestViews.kt:141 (request.reason) and :144 (request.decision_note); Windows apps/desktop/src/renderer/requests/RequestCard.tsx:56 (`<p className='rq-reason'>`) and :59 (`<p className='rq-note'>`). Neither Windows line sets dir='auto', so a Hebrew note in the English (LTR) page lays out left to right; tours already set it (apps/desktop/src/renderer/tours/TourDetail.tsx:203). Compose Text works out direction from content by default (not checked on a device).
- Both strings come from the local seed, apps/api/src/local-seed/notices.ts:219 (reason; the free-workout one says אימון חינם) and :221 (note), inserted "on conflict (id) do nothing". The same note goes into a credit_request_rejected notice at notices.ts:429, whose English template adds it as " Note: ..." (packages/booking-domain/src/messages.ts:358 and :831). Credit-request reasons are free text with no presets (packages/api-contract/src/credit-requests.ts:19). (3) The names (יוסי אזולאי, אלון כהן, מנהל בדיקה) are Hebrew-only seed names (apps/api/src/local-seed/roster.ts:75-97); D441 shows the other language when a person has only one name, and the user excludes names.
- Code sweep: no hard-coded Hebrew copy in Android or Windows sources outside comments, except Strings.kt:26-27 (Hebrew prefix-letter logic). In apps/api the only Hebrew copy is the prepared WhatsApp text in routes/booking-contact.ts:48-51 and routes/tours.ts:56-60, each picking he or en from a language parameter. Demo type names in local-seed/write.ts:63-67 have English names. Type names fall back to Hebrew only when name_en is null (apps/android/.../appointments/AppointmentBlock.kt:79; desktop calendar/ListView.tsx:224). Branch names fall back to Hebrew when no English one is saved (apps/api/src/branch-info/load.ts:35, :205). The map label name_he (load.ts:209) goes only into the Apple Maps link (packages/booking-domain/src/profile.ts:182), so the app never shows it. Dates and numbers follow the in-app language (inbox/FormatWhen.kt:20, members/AddPackageDialog.kt:213, desktop inbox/api.ts:20).
- Parts that follow the device, not the in-app language (none checked on a device): (a) Android system UI (photo picker, permission and share dialogs, keyboard); no setApplicationLocales call, though MainActivity is already an AppCompatActivity (MainActivity.kt:11, appcompat 1.8.0). (b) The Android notification channel name, device language by design (push/Notifier.kt:29-31, :67). (c) The native Windows date and time fields, which Chromium formats in the browser locale, not the page's lang: auth/DetailsForm.tsx:319, members/ExpiryInput.tsx:24, members/ExtendExpiryDialog.tsx:104, tours/TourDialog.tsx:348 and :360, ui/GenderBirthFields.tsx:66.
- The appointment WhatsApp reminder follows the staff member's own app language on both apps (AppointmentDetailScreen.kt:118 and :242; desktop calendar/DetailPane.tsx:130), so in English mode staff send an English reminder: not a Hebrew leak. Tours let staff choose Hebrew or English (TourDetail.tsx:113).

**Windows:** Yes. Windows has the same Requests card (RequestCard.tsx:56, :59) and cancel-reason line (calendar/DetailPane.tsx:215; Android AppointmentDetailScreen.kt:226). It shares the catalogs and the names rule and gets the same seed data. It also has its own device-language piece, the native date and time fields. Any change to how reasons are entered or shown is paired (D431).

**Conflicts:**
- D441-D444: a reader sees a name in their own language when it exists, otherwise the other one. Hebrew-only names in English mode are by design, and the user excludes names.
- D319 / .claude/rules/strings.md: short, simple copy; existing copy is not reworded without the user. Free text is typed by people, so the catalog rules do not cover it. Seed text is synthetic data, not copy.
- D431: any change to how reasons are entered or shown (dir='auto', preset reasons) is made in both apps.
- D237: technophobic audience; preset reasons, if chosen, follow the plain-words rule better than empty text boxes.
- D293 / D295: a free workout is given "with a reason" and the purchase history shows "why". Preset reasons must still show a readable reason in the history, in both languages.
- S25 held answer (2026-11-22, branch page "leave it as it is"): S11 changes nothing on the branch page. A branch with no English name or address shows Hebrew there by design (load.ts:35, :205); the fix is to fill in the English fields on the branch edit screen.

**Examples:**
- WhatsApp blog: Introducing message translations (September 23, 2025). WhatsApp leaves messages in the language written; a person translates one by long-pressing and tapping "Translate" (on-device); on Android automatic translation of a whole chat can be turned on, off until then. Supports keeping typed text as written with an optional Translate action later. https://blog.whatsapp.com/introducing-message-translations
- Apple HIG: Writing. "Write with accessibility and localization in mind" and "Create a list of common terms, and reference that list to keep your language consistent." Covers the copy the app writes, no rule for typed text. https://developer.apple.com/design/human-interface-guidelines/writing.md
- MDN: input type=date. "The displayed date is formatted based on the locale of the user's browser"; in Electron that is the Chromium locale, not the page's lang. https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements/input/date
- Electron API: app.getLocale. The application locale is "fetched using Chromium's l10n_util library"; to set it use a command-line switch at startup, so a new language reaches native fields only after restart. https://www.electronjs.org/docs/latest/api/app
- Android Developers: Per-app language preferences. AppCompatDelegate.setApplicationLocales sets an app language apart from the system language; Compose apps must use AppCompatActivity (this app already does). https://developer.android.com/guide/topics/resources/app-languages

**Options:**
1. (recommended) Keep typed text as written; fix the seed; Windows lays it out by its own script. Reasons and notes stay in the language the staff member wrote, as WhatsApp does. Windows adds dir='auto' to the reason and note lines (RequestCard.tsx:56, :59) as TourDetail.tsx:203 already does; Android's Text already follows the content's direction. The seed (notices.ts:219, :221, :429) gets mixed English and Hebrew demo text and says אימון מתנה, not אימון חינם. Existing local rows keep the old text ("on conflict do nothing"), so the hand check needs a one-line update or a reseed.
2. Preset reasons plus an Other free-text box: credit requests get a short list of coded reasons (e.g. renewal offer, short-notice cancel, other) shown from the catalog in each reader's language, as tour cancel reasons already are (catalog.en.ts:914-916, TourDetail.tsx:202). Touches the API contract, a migration, both apps, notice templates and the purchase history's "why" (D295). Largest.
3. Keep typed text as written, with an opt-in Translate action later: as option 1 plus a follow-up per-message Translate action on the WhatsApp model; needs on-device translation on Android and Windows.

**Questions for the user:**
- S11 (Hebrew left in English mode): staff type a request's reason and the manager's decision note themselves, so these show in whatever language the staff member wrote. What should English mode do with them?
  - Keep as typed (Recommended): typed notes stay exactly as written; I fix the demo data so it is not all Hebrew; Windows lays a Hebrew note out right to left; forms do not change.
  - Preset reasons: the typed reason becomes a short list of reasons that show in each reader's language, plus Other for free text; a bigger change to the API and both apps.
  - Keep as typed, add Translate later.

**Claude's rulings:**
- Names that exist only in Hebrew stay in Hebrew in English mode (D441).
- Seed text: replace אימון חינם with אימון מתנה at local-seed/notices.ts:219, and mix English and Hebrew notes at :219, :221 and :429 so a hand check shows both. Give a one-line SQL update for the user's existing rows (full CI resets wipe the hand-check seed).
- Windows: dir='auto' on .rq-reason and .rq-note (RequestCard.tsx:56, :59), matching TourDetail.tsx:203, with a test for the attribute. Android is unchanged because Compose resolves direction from content.
- The appointment WhatsApp reminder keeps following the staff member's own app language (AppointmentDetailScreen.kt:118, :242; DetailPane.tsx:130); S11 leaves it alone. Cost if wrong: an English-mode staff member sends an English reminder to a member who reads Hebrew; a later item could use the member's saved language.
- Device-language parts (Android system dialogs and keyboard, the notification channel name at Notifier.kt:29-31, Windows native date and time fields): hand-check in English mode on a Hebrew phone and Hebrew Windows; change only if Hebrew shows. On Android the fix is AppCompatDelegate.setApplicationLocales (LocaleState.kt:13-16 then reads the app language instead of the device language before sign-in); on Windows it is Chromium's lang switch at startup, applying after a restart.
- The map label (load.ts:209) is not changed: it goes only into the Apple Maps link and is never shown in the app.
- Before calling S11 done, check every surface in English mode on the emulator and on Windows: requests, notices with a note, tours, the team list, the member page and package dialogs.

**Size:** S

**Depends on:** None.

### S12: "Workout" becomes "Session" in English

**Asked:** Replace the English word "Workout" with "Session" everywhere in the app. The user adds that they asked before for חינם to be replaced with מתנה; it shows in the same screenshot.

**Today:**
- English text with workout or Workout: packages/strings/src/catalog.en.ts has 35 lines with the word, 34 of them strings (line 747 is a comment): "appointments.workoutsLeft" (:244), "appointments.returnCredit" "Return the workout" (:263), "package.kind.personal/couples" (:417-418), "packages.countPersonal" (:430), "packages.priceOption" (:442), the requests and free-workout block (:752-795), "sales.freeWorkouts" (:810), "purchases.*" (:877-881). packages/strings/src/errors.ts has 7 English messages (:221-258, e.g. NO_CREDIT "No workouts left. Please contact reception."). The notice templates in packages/booking-domain/src/messages.ts have 31 user-visible English lines at :257-805: helpers workoutsEn (:257) and nounEn/capEn (:266-267), return lines (:282-285), REQUEST_KIND_EN (:355) and titles and bodies up to :790-805; they render in each reader's language when read. The 4 English validation messages in apps/api (booking/cancel.ts:120 and :141, standing/series.ts:109, credit-requests/decide.ts:224) are never shown on screen (InvalidRequestError keeps them as fieldErrors, http/problem.ts:133; apps read only field names). About 72 user-visible English lines in total. 102 test files mention workout in some form (643 lines, mostly identifiers like free_workout); about 150-170 lines in about 70 files hold English text with the word.
- Android reads the catalog through the generated apps/android/app/src/main/kotlin/dev/omni/pilot/strings/Generated.kt (line 1681 "requests.kindFree" to "Free workout"), regenerated with `strings:kotlin` and never edited; Windows imports the same package.
- "Session" is already used for appointments and counselling credits ("feedback.handedOff" :169, "booking.noCounselling" :222, "appointments.returnCounselling" :264, "packages.countCounselling" "Number of sessions" :431, "standing.*" :499-522, "requests.session" :760) and for sign-in (errors.ts:174 SESSION_REVOKED "Your session ended. Please sign in again."; the "sessions.*" keys at :863-865 already say "devices"). The English notices also say "front desk" at messages.ts:248, :484 and :663 though strings.md says English uses "reception" everywhere.
- חינם: none in packages/strings or the clients; fixed on 2026-11-03 (D319; WORKLOG.md:1386), and "אימון מתנה, never אימון חינם" is a fixed term (.claude/rules/strings.md). The only one left is the seed text at apps/api/src/local-seed/notices.ts:219, which the screenshot shows. The slice plan's "#48 copy question" is the "copy seen, not changed" list in the November 22 handoff that closed issue #48 (WORKLOG.md:6905): three points (seeded אימון חינם, "הוחלף" shown for a first assignment, a notice template writing "ל-" before Hebrew names); only the first belongs to S12.
- Hebrew: אימון is the fixed term for both a trainer session and its credit, so no Hebrew change. Keys and internal names (free_workout, workout_packages, /free-workouts) are never shown to users.

**Windows:** Yes, and the text changes reach Windows by themselves (shared packages/strings and booking-domain). The D431 pairing work is the tests: the Windows assertions (e.g. members/freeWorkout.test.tsx, requests.test.tsx, purchases.test.tsx) and the Android Robolectric assertions change in the same PR.

**Conflicts:**
- D319 / strings.md fixed terms: Hebrew already says אימון מתנה; only the seed line is left. The user's second sentence is already met in the app copy.
- strings.md: אימון stays the Hebrew term. The English glossary needs a new line (a trainer appointment and its credit are a "session") plus a new D-row (D500 is the last, so D501 or later). strings.md also says English uses "reception" everywhere; three notice lines still say "front desk".
- D101/D142/D205 and others: the decision rows keep "workout" as the internal and documentation term. Only the text users see changes.
- S19: the manager's detail screen line "session 7 of 48" uses this term, so S12 comes first.
- S13: both items rewrite the same English lines; do them in one pass so tests change once.

**Examples:**
- Square Support: Create and manage packages with Square Appointments. A package is "a prepaid series of services or classes"; the profile shows "credits remaining" and staff adjust "the quantity remaining". The benchmark names the unit after the service and the balance as credits, not "workouts". https://squareup.com/help/us/en/article/8268-create-and-manage-packages-with-square-appointments
- Weber State University: personal training prices and packages. The price table's first column is headed "Number of Sessions" (1, 3, 6, 10); "workout" appears only in marketing text. https://www.weber.edu/fitness/personal-training.html
- Life Time: Dynamic Personal Training, Complimentary Session. A large US gym chain calls the free starter session a "Complimentary Session", never "free session"; close in tone to מתנה. https://www.lifetime.life/locations/base-club-template/training/dynamic-personal-training.html
- Apple HIG: Writing. "Create a list of common terms, and reference that list to keep your language consistent." Backs a glossary line for "session" and a test that stops "workout" from coming back. https://developer.apple.com/design/human-interface-guidelines/writing.md

**Options:**
1. (recommended) Replace every English word users see; keep internal names. Swap Workout(s) for Session(s) in catalog.en.ts (34 strings), errors.ts (7) and the English notice templates in messages.ts (31 lines). Regenerate Generated.kt with strings:kotlin and update the tests. In the same pass the three "front desk" notice lines say "reception". Add an English vocabulary test like the D200 "never says SMS" test (packages/strings/test/strings.test.ts:54) so "workout" cannot come back. The 4 API validation messages change only so logs match. Code names, routes, DB names and docs keep "workout". Hebrew does not change. Add the glossary line to strings.md and a D-row.
2. Replace in the catalog and errors only, notices later: a smaller first PR, but members would read "workouts" in notices and "sessions" on screens.
3. Also rename the internal vocabulary (free_workout, workout_packages, routes, contract fields): one word everywhere, but touches migrations, the API contract and both generated clients, and users see no difference.

**Questions for the user:**
- S12 (Workout becomes Session): what should the free one be called in English on cards, buttons and notices? The Hebrew stays אימון מתנה, as you decided on 2026-11-03.
  - Free session (Recommended): a direct swap of the one word and the plainest English (D237).
  - Complimentary session: the gym-industry wording (Life Time) and closest in tone to מתנה, but longer.
  - Gift session: mirrors מתנה word for word, but unusual in English.

**Claude's rulings:**
- Hebrew stays אימון (and אימון מתנה). Cost if wrong: a Hebrew rewording pass of about 98 places, which strings.md and D204 say not to do alone.
- Verb phrases that could read as undoing the booking say "session credit": "Return the session credit" (appointments.returnCredit :263), "Ask to return the session credit" (askNoCharge :789), and "Session credit return" (requests.kindNoCharge :754).
- "Number of workouts" (packages.countPersonal :430) becomes "Number of sessions", the same words as the counselling string at :431; the package-type label tells them apart.
- "session" should not also mean a sign-in: SESSION_REVOKED (errors.ts:174) becomes "You were signed out. Please sign in again.", in line with auth.sessionEnded.revoked (:693).
- Notices are included in "everywhere": members see them most. API validation messages are changed too, for logs only.
- Docs, decision rows, code names and DB names keep "workout". One DECISIONS row states the English term.
- Seed: אימון חינם becomes אימון מתנה at local-seed/notices.ts:219. Existing rows are not updated by a reseed (insert ... on conflict do nothing), so give a one-line SQL update for the hand check.
- The other two #48 copy points (הוחלף for a first assignment; "ל-" before Hebrew names in a notice template) stay out of S12: they are Hebrew rewording and wait for the user.

**Size:** M

**Depends on:** None.

### S13: Title Case for titles

**Asked:** Titles everywhere in the app should start every word with a capital letter (English Title Case).

**Today:**
- All English copy is in packages/strings/src/catalog.en.ts (916 keys), in sentence case today. 62 keys end in Title or title; one of them ("details.subtitle") is a sentence, so 61 are titles, e.g. "signIn.title" "Sign in", "appointments.bookTitle" "Book an appointment", "memberAdmin.activateTitle" "Activate the membership of {name}", "requests.rejectTitle" "Reject the request". "certificate.titleLabel" is a field label. Some titles are whole sentences or questions: "appointments.overlapTitle" "There is already an appointment at this time", "pending.title" "Your account is awaiting approval", "auth.staffOnly.title" "This app is for staff", "idle.title" "Still there?", "staff.access.confirmTitle" "Turn off {name}'s access?", "auth.remembered.forgetTitle" "Remove {name} from this computer?". Other titles are not named "title": card headings such as request kinds ("requests.kindFree" "Free workout", the h3 at RequestCard.tsx:51), screen titles and tab names.
- Android passes 47 distinct title keys as title = str(K...), and screen titles go into one shared bar: apps/android/app/src/main/kotlin/dev/omni/pilot/ui/Screen.kt:143-144 calls GlassTopBar (ui/glass/GlassTopBar.kt:35). Windows dialogs use one component, apps/desktop/src/renderer/ui/Dialog.tsx:70 (`<h2>{title}</h2>`), and apps/desktop/src/renderer has 37 h1-h3 headings. No code changes letter case anywhere (no text-transform, textTransform, capitalize or replaceFirstChar), so case lives in the strings. Hebrew has no capitals and is untouched. English notice titles (messages.ts, e.g. "New workout booked", "Request rejected") are titles too. Data titles (type names "Personal training" and "Fitness counselling" in apps/api/src/local-seed/write.ts:64-66, staff role labels) come from operator data or role labels. packages/strings/test/strings.test.ts checks key parity, gendered forms and the D200 "never says SMS" rule (:54), nothing about case. Many tests assert English text, so every changed title needs its assertion updated in both apps.

**Windows:** Yes. Windows reads the same catalog, so it gets the same titles; Dialog.tsx and its headings need no code change. Its tests need the new text (D431).

**Conflicts:**
- Slice plan S13 note / Material, Microsoft: Material and Microsoft use sentence case for titles, headings and labels. Apple uses title style for button labels and for alert titles that are fragments, and sentence case for alert titles that are complete sentences. Title Case is a house style the user asked for, so ask only how far it goes.
- strings.md: titles take no period. Apple gives complete-sentence alert titles ending punctuation; the project rule wins, and question titles keep their "?". Add a casing line to strings.md and a D-row (D501 or later).
- D374: UI/UX is one bundle; letter case is one rule for the whole app, decided once for both apps and the notices.
- S12: apply the case rule to the new words ("Free Session", "Sessions Left"), so S12's swap comes first in the same pass.

**Examples:**
- Apple HIG: Writing. "Adopt capitalization rules that align with your app's style, then apply them consistently... Title case is generally considered formal, while sentence case is more casual. Choose a style for each UI element type and use it consistently throughout your app." https://developer.apple.com/design/human-interface-guidelines/writing.md
- Apple HIG: Alerts. "If the title is a complete sentence, use sentence-style capitalization and appropriate ending punctuation. If the title is a sentence fragment, use title-style capitalization, and don't add ending punctuation." Button titles use title-style capitalization. https://developer.apple.com/design/human-interface-guidelines/alerts.md
- Apple HIG: Buttons. Text button labels use title-style capitalization and start with a verb, e.g. "Add to Cart". https://developer.apple.com/design/human-interface-guidelines/buttons.md
- Apple Style Guide: title-style capitalization. Capitalize the first and last word, nouns, pronouns, verbs, adjectives and adverbs, prepositions of five letters or more, any preposition that is part of a phrasal verb ("Turn On Apple Watch", "Log In to the Server"), and the second part of a hyphenated compound. Lowercase articles, coordinating conjunctions, "to" in infinitives, "as", and prepositions of four letters or fewer. https://support.apple.com/guide/applestyleguide/c-apsgb744e4a3/web
- Material Design 1: Writing. "Titles, headings, labels, and menu items should use sentence-style capitalization." (The Material 3 page could not be read.) https://m1.material.io/style/writing.html
- Microsoft Writing Style Guide: Capitalization. Sentence style for titles, headings and UI labels, title style for product names; when title style is used it lowercases articles, conjunctions and prepositions of four letters or fewer unless first or last. https://learn.microsoft.com/en-us/style-guide/capitalization
- OpenStack: UI text capitalization guidelines. A mixed model: headline style for dialog, page, window, tab and table titles, section headings, button labels, menu items and column headers; sentence style for field labels, check box and radio labels, messages, hints and instructions. https://docs.openstack.org/contributor-guide/ux-ui-guidelines/ui-text-guidelines/ui-text-capitalization.html
- Square Appointments product page. The benchmark mixes the two ("Appointment reminders", "Booking website" beside "Recurring Appointments", "Class Booking"): the inconsistency to avoid. https://squareup.com/us/en/appointments/app
- Calendly Help Center: Embed options overview. Mixes them too ("Start embedding Calendly" beside "Select Your Embed Style", "Log In" beside "Get started for free"). A stated rule with a test sets this app apart. https://calendly.com/help/embed-options-overview
- Daring Fireball: Title case vs. sentence case. Quoting John Saito: Apple's guidelines recommend title case for alert titles, menu items and buttons, while Google's recommend sentence case for almost everything. https://daringfireball.net/linked/2016/08/05/title-case-vs-sentence-case

**Options:**
1. (recommended) Title Case for titles and headings by the Apple Style Guide rule, in the catalog. Write the rule down and rewrite the title strings in catalog.en.ts and the English notice titles in messages.ts. The titles are a listed TITLE_KEYS set: the *Title keys except details.subtitle and certificate.titleLabel, plus screen, dialog, card-heading and tab keys such as requests.kindFree. Add a vitest test that checks that set against the rule (small words lowercase unless first or last, an explicit phrasal-verb list such as Sign In, Turn Off, Hand Off, and an allow-list). Buttons, field labels, messages and hints stay sentence case (the OpenStack mixed model limited to what the user named). Regenerate Generated.kt. No UI code changes; both apps follow.
2. Titles, buttons and menu items: the same plus every button label, tab and menu item, as Apple's HIG and OpenStack do; changes 200+ strings, and the user asked about titles.
3. Change letter case when drawing the title: one function in GlassTopBar and Dialog capitalizes whatever title it gets; but it capitalizes words that must stay lowercase ("Edit The Name Of Dana", "Still There?", brand names such as WhatsApp) and the Kotlin and TypeScript copies can drift. Not recommended.

**Questions for the user:**
- S13 (Title Case in titles): which words in a title get a capital letter?
  - Standard Title Case (Recommended): every main word gets a capital; small words stay lowercase (a, an, the, and, or, of, to, in, for, with, from) unless first or last or part of a verb such as "Sign In". Examples: "Book an Appointment", "Sign In", "Edit the Name of Dana". This is Apple's rule.
  - Every single word capital: exactly what you wrote: "Book An Appointment", "Edit The Name Of Dana"; simpler, but style guides avoid it for small words.
- S13 (Title Case in titles): which parts of the app count as titles?
  - Titles and headings only (Recommended): screen titles, window and dialog titles, card and section headings, tab names and notification titles; buttons, field labels, messages and hints stay.
  - Titles plus buttons and menu items: as Apple and OpenStack do ("Add Appointment", "Send Again"); changes more than 200 strings.
- S13 (Title Case in titles): some titles are whole sentences or questions, such as "Still there?", "Turn off {name}'s access?" and "There is already an appointment at this time". How should they look?
  - Keep them as sentences (Recommended): Apple's rule for alert titles; about 8 titles stay as they are.
  - Title Case them too: "Still There?", "Turn Off {name}'s Access?", "There Is Already an Appointment at This Time"; every title looks the same, but long ones read heavier.

**Claude's rulings:**
- Placeholders keep their values as they are; only the words around {name} change ("Edit the Name of {name}"). A Hebrew name inside an English title is already a known D441 case.
- Hyphenated words follow the Apple rule and capitalize the second part ("Follow-Up"). Brand and product names keep their own case (WhatsApp, GymBro, Gold's).
- Operator data (type names such as "Personal training", role labels) is not changed by code. The demo seed type names become "Personal Training" and "Fitness Counselling" so the hand check looks consistent; real names are the operator's to set.
- The test in packages/strings/test checks the listed TITLE_KEYS set against the rule, with a phrasal-verb list and an allow-list, so new titles cannot drift.
- Add the casing line to .claude/rules/strings.md and a DECISIONS row in the same PR as S12, so the rules file changes once.
- Hebrew copy and the Hebrew half of the notices do not change. English notice titles (messages.ts) follow the rule. Cost if wrong: push notices look different from in-app text.

**Size:** M

**Depends on:** S12.

## Manager home, requests and appointment detail

### S14: Shorter request cards with round check and X

**Asked:** On the manager's Home screen, make the request cards shorter: turn Approve and Reject into small round buttons with a check mark and an X, and remove anything else that isn't needed.

**Today:**
- Android: apps/android/app/src/main/kotlin/dev/omni/pilot/requests/RequestViews.kt `RequestCard` (:96-155) stacks up to 9 rows in a Column with 4 dp gaps: kind + age (:129-136), member name (:137), cancelled-session time (:138-140, no-charge cancel only), reason (:141), "Requested by" (:142), decided-by (:143), note (:144), "Your request" (:145), then two full-width OmniButtons, Approve primary and Reject secondary (:146-149), and a quiet Withdraw (:150-152). The user's screenshot (Screenshot 2026-11-16 161523.png, dark theme, English UI) shows a typical open free-workout card: kind and "Open 5 days", member name, reason, "Requested by", then the two full-width buttons taking nearly half the card's height.
- The same RequestCard is used for every open row and every "recent decision" row (RequestsSection :74-83), inline on Home (home/HomeScreen.kt:120, shown when `requests?.sees` is true, :83) and alone on RequestScreen.kt:56 (opened from a notice). Approve and Reject only open DecideDialog (:164-214) with an optional note and, for a free workout, an expiry; the button decides nothing (D278, D327).
- Windows: apps/desktop/src/renderer/requests/RequestCard.tsx (:20-82) is the same stack, with `Button` primary/secondary/quiet in a `.rq-actions` footer (requests.css), shown on the sidebar Requests page (RequestsPage.tsx:51-62) and in the inbox's RequestWindow (RequestWindow.tsx:79). Windows starts on the calendar or the desk page (app/App.tsx:98) and has no Home with a Requests section.
- Round-button building blocks exist: Android `OmniIconButton` (ui/Button.kt:145-159; RoundButton :178-217 is 48 dp, accent fill and onAccent icon for Primary, text-colour outline for Secondary) and icons `AppIcons.Check` / `AppIcons.X` (ui/AppIcons.kt:251, 259); Windows `Icon` names "check" and "x" (ui/icons.ts:164, 168), `.btn.btn-round` 40 px (ui/ui.css:434-439) used only by EditButton.tsx (pencil fixed), and an unused square `.btn.btn-icon` (ui.css:428). Tests: Android requests/RequestViewsTest.kt, Windows test/renderer/requests.test.tsx. Tags to keep: request-card, request-approve, request-reject, request-withdraw.

**Windows:** Yes (D431). The Windows Requests page and the inbox's request window both render RequestCard.tsx, so the same shorter card and round check/X apply there at the Windows 40 px round size, within the existing page layout. Only the "Home" placement is Android-only; Windows has no Home with a Requests section. The handoff says so.

**Conflicts:**
- D327 / D278: a request is decided in a centred confirmation window with an optional note and, for free workouts, an expiry. The round check and X must still open DecideDialog and not decide at once; one deliberate step between a mis-tap and a free workout or returned workout is what makes icon-only buttons safe.
- D313 / D314: Approve and Reject never show on the viewer's own request, and Withdraw only on their own open request; check/X and Withdraw never share a card. Withdraw can stay a quiet text button.
- S27: same card header (the age at the top corner). Do both in one change.
- S34 / S17: S34 moves requests from Home to the bottom bar and S17 adds a badge; both change where the list lives, not the card. Build the compact card once as the shared RequestCard.
- S12: the card title "Free workout" (requests.kindFree, Hebrew "אימון מתנה") may be renamed; keep string keys in the new layout.
- D143/D144, D445, D496: yellow is a fill under onAccent content, never text on white. Use the S01 round-button look: a filled accent circle for the main action with the icon's outline only (D445), and a bordered circle for the other. No green or red fill (Android's accessibility guide: don't rely on colour alone).
- S01 answer (slice plan, 2026-11-22): the user said a visible label or tooltip is "not needed. apps like whatsapp don't do that". Check and X get no visible words and no tooltip, only a screen-reader name.

**Examples:**
- Android Developers: Principles for improving app accessibility. Figure 1 contrasts two round buttons told apart only by green and red with the same buttons given meaningful icons and text; use cues other than colour, and labels of elements in a collection must be unique. https://developer.android.com/guide/topics/ui/accessibility/principles
- Android Developers: Compose FilledIconButton reference. Typical icon 24 x 24 dp, minimum touch target 48 x 48 dp; two round buttons side by side need about 104 dp including the gap. https://developer.android.com/reference/kotlin/androidx/compose/material3/FilledIconButton.composable
- Nielsen Norman Group: Icon Usability. A text label must be present alongside an icon; only a few icons are universally recognised, and check and X are not on that list. Reduced because the check and X open a confirmation window whose title and button carry the words. https://www.nngroup.com/articles/icon-usability/
- Microsoft Learn: Respond to an approval in Microsoft Teams. A card with the approval; "View details" opens the form where the user approves or rejects with comments; same shape as ours: short card, decision and optional note in a second step. https://learn.microsoft.com/power-automate/teams/respond-to-approvals-in-teams
- Microsoft Learn: Teams Adaptive Cards, up-to-date views. The sample approval card is three short text lines plus Approve and Reject as the only actions; approvers see the buttons, everyone else sees the card without them; after a decision the card refreshes to show who approved. https://learn.microsoft.com/en-us/microsoftteams/platform/task-modules-and-cards/cards/universal-actions-for-adaptive-cards/up-to-date-views

**Options:**
1. (recommended) Compact card: round check and X beside the name, merged meta line. Row 1: kind (bold) at the start, the hourglass age at the end (S27). Row 2: member name (bold), with two 48 dp round buttons at the row's end (left in Hebrew): a filled accent check (approve) and a bordered X (reject). Row 3: the reason. Row 4 (muted, one line): "Requested by X" and, for a no-charge cancel, the cancelled session's time after a dot. Decided-by, note and "Your request" get their own rows only when present. About half its current height. The buttons open the same decision window. Withdraw stays a quiet text button on the requester's own card. Windows: same layout with 40 px round buttons.
2. One-line collapsed rows that expand on tap: densest (about 56 dp per request), but hides the reason the approver decides on; an approver could tap the check without reading it.
3. Swipe right to approve, left to reject: hidden gestures are hard to discover, need a custom TalkBack action, flip under RTL, and go against the user's request for round check and X buttons.

**Questions for the user:**
- S14, request cards (manager's Home on Android, Requests page on Windows): besides turning Approve and Reject into a round check and X, what else should the card drop?
  - Merge "Requested by" and the session time into one muted line, keep the reason (Recommended): an open card drops to about 4 rows.
  - Remove "Requested by" from the card: shortest, but the same card is used on the request screen a notice opens, so nobody would see who asked anywhere.
  - Keep every row, only change the buttons: the card still has about 5 rows.
- S14, request cards: how should a request that was already decided look in the "Recent decisions" list under the open ones?
  - One tight row: kind, member name and an Approved/Rejected word (Recommended): to see the reason, who decided and the note you tap the row, which opens the same read-only request screen a notice opens (a new tap on both apps).
  - The same compact card as an open request, without buttons: reason and note stay visible, but each decided request still takes about 4 rows.

**Claude's rulings:**
- The check and X open DecideDialog exactly as Approve and Reject do now; nothing is decided by the tap itself (D327).
- Screen-reader names are unique per card: new keys requests.approveFor "אישור הבקשה עבור {name}" / "Approve the request for {name}" and requests.rejectFor "דחיית הבקשה עבור {name}" / "Reject the request for {name}" ({name} is the member, or both partners joined with "+" for couples). No visible text, no tooltip (S01 answer). The decision window keeps requests.approve / requests.reject on its button. Tags request-approve and request-reject stay. Cost if wrong: drop the two keys and reuse requests.approve / requests.reject as S01 did for single pencils.
- The check is the filled accent circle (outline icon on accent, D445, like the S01 pencil); the X is the bordered round button (OmniIconButton Secondary). No green or red.
- The two buttons sit at the end of the name row (left in Hebrew), using Row's end and CSS inline-end, never a hard-coded side, and never wrap. A long name wraps in its own column and does not squeeze the 48 dp buttons. Reading order is approve then reject.
- Withdraw stays a quiet text button on the requester's own card; an X there would read as Reject.
- Windows: same layout in RequestCard.tsx and requests.css, using the 40 px round button. Keep the data-request and data-state attributes and the button order. The inbox RequestWindow gets it for free.
- Add a small round icon-button component on Windows (e.g. ui/IconButton.tsx: icon name, aria-label, primary or secondary) built on `.btn.btn-round`, instead of reusing EditButton, whose icon is fixed to the pencil.

**Size:** M

**Depends on:** S27.

### S19: Manager's appointment detail screen rework

**Asked:** The manager's appointment detail screen needs real UX/UI work: remove the unneeded line the user circled, and instead of "from a package" say which session it is, for example "session 7 of a 48-session package".

**Today:**
- Android: apps/android/app/src/main/kotlin/dev/omni/pilot/appointments/detail/AppointmentDetailScreen.kt `Body` (:167-264) is the same screen for every role, members included. Order today: colour bar with the type title, the date and a time row ending in the duration pencil (:180-197); the provider-access-off note (:199-201); the personal-colour row `ColourOpenRow` (:202, defined :146-163, tag colour-open, shown to every viewer while not cancelled). That row is the line the user circled in Screenshot 2026-11-14 212522.png ("צבע / כחול" with a blue dot). Then cancelled and history lines (:203-204) and "with <provider>" (:205). For staff only (:207-229): member and partner name links (:207-214), the credit line (:215-224) reading "מתוך חבילה" (K.APPOINTMENTS_CREDIT_PACKAGE; catalog.he.ts:351, en "From a package" catalog.en.ts:265) or the override or returned text, plus "חבילה פגה", outside-hours and cancel reason as plain lines (:223-228). Then action buttons (:234-263), in the fixed order Contact, Reminder (both WhatsApp), Move, Hand off, Cancel, showing only actions the server lists in allowed_actions (AppointmentDetailViewModel.kt:55-76); Duration is the pencil on the time row. The screenshot predates S01 (shows a four-button stack).
- Windows: apps/desktop/src/renderer/calendar/DetailPane.tsx (:167-265) is a side pane with a labelled `dl` of member, partner, type, time (with the duration EditButton), provider and status (:183-210); a notes list (:211-217) with the same creditLine (:156-162), expired and outside-hours lines (class detail-note-warn, calendar.css:481-485), reason and history; the colour button (:219-225, testid colour-open); and a button stack (:226-241).
- Credit data: packages/api-contract/src/appointments.ts:13-18 defines `Credit = { source: 'package'|'manager_override', package_id?, package_expired_now?, returned }`; `Appointment.credit` / `partner_credit` at :41-42. The server builds it in apps/api/src/booking/project.ts (creditOf :116-123; couples and member-side rules :72-102), from appointmentSelect in apps/api/src/booking/load.ts:618-684, which joins only the latest consume ledger row (`cons`, `pcons`, :670-681). A history read (D133) strips package_id. appointmentSelect is shared by the list read (selectAppointments, :686) and the single read (getAppointment, :703). So the API returns neither package size, used count, session number nor expiry.
- Ledger facts: entry kinds opening (+count), consume (-1), return (+1), override_consume/override_return and import_used (supabase/migrations/20261105000100_import_staging.sql:243-265). Invariant used = consumes - returns + import_used (:312-319). RLS limits who can read packages and ledger rows: trainers only current trainees', receptionists only counselling ones (20261119000100_member_visibility_once.sql:64-77). package_sales (source 'sale' | 'import' | 'free_workout') needs history.read_counts (20261102000300_package_sales.sql:42, 254-258). A couples appointment has `credit` and `partner_credit`; both apps show only `credit`.

**Windows:** Yes (D431). DetailPane.tsx is the Windows detail for the same appointment and has the same problems: the "מתוך חבילה" credit line, the colour button as a full row, and a flat notes list. Keep its side-pane layout and labelled rows and give it the same package line, warnings, colour control and action order. The Android screen is a full page and the Windows one a pane, so layout differs, but facts, order, warnings and credit wording are identical.

**Conflicts:**
- D210 / D246 / D281 (personal appointment colour): the circled line is the per-appointment colour row, from the user's own D210 request ("every type of user can change an appointment's colour and only he can see it"), D246 ("a single appointment's colour is changed from its details") and D281 ("a colour row in the detail below the colour bar opens a centred window"). Deleting it removes the only place to set a per-appointment colour, for every role including members. Per-type colours (Account) and a trainer's per-trainee and per-couple colours (D469) live elsewhere. The user must answer: remove the feature, or keep it as a smaller control.
- D133: after a reassignment, package details belong to the new trainer. A history read keeps only where the credit came from and whether it came back (creditOf already drops package_id). The new session number, size and expiry must be left out of history reads too.
- D380 / D381 and RLS: the screen serves every role. Package facts follow the existing reading rules: a trainer reads only current trainees' packages, a receptionist only counselling packages. Where the package row isn't readable, the server leaves the new field out and the app keeps the old "from a package" text. No SECURITY DEFINER shortcut.
- D128 / D138 / D142 / D148: the credit states must stay distinct and visible: package-funded, manager override (no workout), returned, and package expired now. "Session N of M" applies only to the package-funded, not-returned case.
- D225 (couples funding privacy): a member sees only their own side of a couples credit. The new number stays staff-only, like today's credit line.
- S12: in English "Workout" becomes "Session"; Hebrew keeps אימון, counselling keeps ייעוץ. Write the new credit strings with S12's names in mind ("Session 7 of 48"), and do S12 first or together.
- S01 / D496, S13: the duration pencil on the time row stays (D496). S13 may later change English titles.
- D374: UI/UX is meant to be one bundle; this screen is a standalone rework requested now. Keep it within existing tokens (D143/D144/D424).
- D460: Contact and Reminder buttons stay WhatsApp green with the logo, whatever the new order or grouping.

**Examples:**
- Android open-source Calendar: event_info layout. One headline block (title, date and time, recurrence, location, Edit and Delete beside the title), then organiser and description, then responses, attendees and reminders: headline, secondary information, then actions. https://android.googlesource.com/platform/packages/apps/Calendar/+/e10180f/res/layout/event_info.xml
- Guiding Tech: change colours on Google Calendar. In the Google Calendar apps a single event's colour is changed by opening the event, tapping the Pencil (Edit) icon, then the current colour; not a row of the read-only detail. https://www.guidingtech.com/change-colors-on-google-calendar/
- MyTime help: visit count on appointment tiles. Shows a per-client count on the tile, counting completed services per category, leaving out cancelled appointments; an ordinal on the appointment itself that raises whether cancelled sessions count. https://help.mytime.com/support/solutions/articles/31000175195
- Square Community: How to handle package purchase in appointments. (Returned by search; the page body did not load.) A reply says Square's packages track remaining sessions on the client's profile; the balance lives on the profile, not the appointment. https://community.squareup.com/t5/Appointments-Bookings/How-to-handle-package-purchase-in-appointments/m-p/789916
- Square Support: Sell and redeem packages. A package is applied automatically at checkout and a completed appointment shows the credit as applied; it does not describe showing which session an appointment is, so "session 7 of 48" would go beyond Square. https://squareup.com/help/us/en/article/8440-sell-and-redeem-packages
- Android Developers: Principles for improving app accessibility. Group related facts in one container with merged semantics, use cues other than colour, label every interactive element. https://developer.android.com/guide/topics/ui/accessibility/principles
- Nielsen Norman Group: Icon Usability. Icons need visible labels unless universal; row icons (person, package, clock) are decorative leaders beside text; a colour dot used as a control needs a screen-reader name. https://www.nngroup.com/articles/icon-usability/

**Options:**
1. (recommended) Grouped detail: headline, people, package, warnings, then actions. Headline block: colour bar, type, date, the time range with the duration pencil, and a state tag only when the appointment isn't simply confirmed (Cancelled, History). Then a people group: the member (tappable with a chevron, mirrored in RTL) and the provider labelled by role, with the partner on a second row for couples. Then a package row with its own icon: "אימון 7 מתוך 48 בחבילה" ("Session 7 of 48 in the package"), and below it, per the user's answer, the member page's own wording "20 מתוך 48 נוצלו · בתוקף עד ...". The override, returned, free-workout and counselling texts are alternate texts of the same row; couples get one row per partner, labelled with the name. Warnings (package expired, outside hours, provider access off) become lines with an icon and text. Actions below: Move and Hand off stay full-width secondary buttons, Cancel comes last, set apart, as the only danger button; Reminder and Contact stay WhatsApp green. The colour control moves out of the body. Windows keeps its labelled pane rows with the same content. No API field is removed.
2. Minimal clean-up: move or remove the colour row and change only the credit line: replace "מתוך חבילה" with "אימון N מתוך M", keep the rest. Fastest, fixes the two named points, leaves the flat layout.
3. Card sections like Home (a card per section): clear, but adds borders and height on a screen with many rows, and less like the single-sheet detail views of calendar apps.

**Questions for the user:**
- S19, appointment detail screen: the line you circled ("צבע · כחול") is this appointment's personal colour. Only the viewer sees it, and every role, members included, can change it there (D210, D246, D281). What should happen to it?
  - Turn it into a small round colour dot at the end of the title row (Recommended): same feature and colour window, no longer a full line; tapping the dot (48 dp, read aloud as "צבע: כחול") opens it.
  - Remove per-appointment colour completely: reverses part of D210, D246 and D281 for every role; needs a new decision; the single-appointment colour window and its API go unused.
  - Keep it only in a ⋮ menu at the top of the screen: the feature is hidden one level deeper.
- S19, appointment detail: besides "אימון 7 מתוך 48 בחבילה", what else should the package line show?
  - A second muted line with the package's usage and expiry (Recommended): "20 מתוך 48 נוצלו · בתוקף עד 12.1.2027" (or "ללא תוקף"); the API must return the package's used count and expiry with the appointment.
  - Only "אימון N מתוך M": usage and expiry stay on the member page.
- S19, appointment detail: how should the session number in "אימון 7 מתוך 48" be counted?
  - In the order sessions were booked from the package (Recommended): counts sessions used before the import too; moving a session never changes its number; when a session is cancelled and its workout returned, later sessions move down by one, so numbers never repeat and the last one equals the used count.
  - By session date within the package: matches how a trainer thinks, but booking an earlier date later, a move or a cancel can renumber other sessions, including past ones.

**Claude's rulings:**
- API: add a staff-only `credit.package` (and `partner_credit.package`) = `{ number, count, used, expires_on, free }`, filled only by the single-appointment read (getAppointment, load.ts:703) with one extra query. Computed number = the package's import_used amount (0 if none) + the rank of this consume among the package's consume entries that have no return entry, ordered by (created_at, id). This never repeats a number and never exceeds `used`. Today's latest-consume join with a "balance up to this entry" sum would repeat a number after a return, so don't use it. A returned credit gets no number. No migration. Regenerate openapi.json and the Kotlin model (openapi:generate, openapi:kotlin). The calendar list read (selectAppointments) stays as it is to keep calendar loads cheap.
- The query runs in the same RLS transaction as the read. If the package row isn't readable (an old trainer after reassignment, a receptionist for a trainer package), or the read is a history read (D133), or the viewer is a member, `package` is left out and the apps fall back to the existing appointments.credit.package text. `free` is true only when the package's sale is readable and its source is "free_workout" (package_sales needs history.read_counts); otherwise a 1-session package reads as a single session.
- Wording: "appointments.credit.packageNumber" "אימון {n} מתוך {count} בחבילה" / "Session {n} of {count} in the package"; "appointments.credit.packageNumberCounselling" "ייעוץ {n} מתוך {count} בחבילה" / "Counselling session {n} of {count} in the package"; "appointments.credit.single" "אימון בודד" / "Single session"; "appointments.credit.free" "אימון מתנה" / "Free session" (a fixed term in strings.md). The second line reuses the existing packages.row / packages.rowNoExpiry ("{used} מתוך {count} נוצלו · בתוקף עד {date}"). Keep appointments.credit.package as the fallback.
- Couples: one package row per partner, labelled with the member's name, from `credit` and `partner_credit` (both apps show only `credit` today, a gap). Members never see another member's package (D225).
- Warnings get an icon plus text: on Android a line with a leading Phosphor icon in the danger colour, on Windows the existing detail-note-warn style plus the icon. Never colour alone, never yellow text. The provider line gets its role ("מאמן" / "יועץ"). The member link keeps its 48 dp target and underline, and gains a chevron that mirrors in RTL.
- Actions: the order stays Contact, Reminder, Move, Hand off, Cancel, and only the server's allowed_actions decide which appear. Move and Hand off stay full width; Cancel last with extra space above it.
- State tag: the headline shows a tag only for Cancelled or History; Windows keeps its Status row.
- The member's view of the same screen gets the new headline, people and action layout but no staff rows (no credit, cancel reason or outside hours), and keeps its Contact button.
- Windows keeps its pane structure and gets the same package row, warnings and action order. Its colour control changes the same way as Android's. Test ids: keep detail-credit, colour-open (or its replacement, or none if the feature is removed) and duration-open.
- Tests to update: AppointmentDetailScreenTest.kt (credit assertion at :188), the Windows detail tests that use detail-credit and colour-open (test/renderer/appointments/actions.test.tsx, feedback.test.tsx, finalFixes.test.tsx), and the API booking-read, cancel and couples tests that read `credit`. Add API tests for the number across returns, the import offset, a free session, couples, a history read and RLS (trainer of another member, receptionist).

**Size:** L

**Depends on:** S12.

### S27: Hourglass icon instead of "Open" on request cards

**Asked:** On the request cards, replace the word "Open" (as in "Open 5 days") with an hourglass icon.

**Today:**
- The age text sits at the top end of every open card. Android: RequestViews.kt:119-123 builds it from requestAge and shows it with `MutedText(ageText, Modifier.testTag("request-age"))` at :132. Windows: RequestCard.tsx:40-42 builds it and :52 shows it with class rq-age. The words come from packages/strings catalog.en.ts:757-759 ("Opened today", "Opened yesterday", "Open {n} days") and catalog.he.ts:927-929 ("נפתחה היום", "נפתחה אתמול", "פתוחה {n} ימים"). The screenshot (Screenshot 2026-11-16 161523.png) shows "Open 5 days" in grey at the top corner opposite "Free workout". requestAge is in packages/client-core/src/requests.ts:67-75 (today, yesterday, or n >= 2 days in Asia/Jerusalem) and RequestRules.kt:69.
- Neither icon set has an hourglass. AppIcons.kt and apps/desktop/src/renderer/ui/icons.ts hold the same Phosphor duotone path strings, and apps/desktop/test/renderer/ui/titleIcon.test.tsx fails when they differ (it reads AppIcons.kt raw and compares each `val <PascalName>: ImageVector by lazy` block; D445).

**Windows:** Yes (D431). RequestCard.tsx shows the same rq-age text on the Requests page and in the inbox's RequestWindow. Give it the same hourglass and short text. The icon must be added to both icon files together.

**Conflicts:**
- D445: every icon is a Phosphor duotone icon with identical path strings in both apps. Add Phosphor `hourglass-medium` (exists in phosphor-icons/core assets/duotone) to AppIcons.kt as `HourglassMedium` and to icons.ts as "hourglass-medium", keeping the parity test green. On a card background it keeps both tones.
- S14: same row. Build S14 and S27 together.
- strings.md: the new texts are only "היום", "אתמול" and "{n} ימים", with no verbs and no period. The word "Open" disappears from the visible text but stays in the screen-reader label. Existing copy is not reworded.
- D327: each open request shows its age. Keeping the count next to the hourglass meets that; an icon alone would not.

**Examples:**
- Nielsen Norman Group: Icon Usability. A text label must be present alongside an icon unless the icon is universal; a clock icon was recognised as a clock but its meaning was unclear and no participant clicked it. This is why the day count stays next to the hourglass. https://www.nngroup.com/articles/icon-usability/
- Phosphor Icons core repository: hourglass-medium duotone SVG. The icon exists in Phosphor's core assets: a 256 x 256 viewBox with a 0.2-opacity tone path and an outline path, the same two-path shape both apps already store (D445). https://raw.githubusercontent.com/phosphor-icons/core/main/assets/duotone/hourglass-medium-duotone.svg
- MyTime help: visit count on appointment tiles. An example of a short number shown on a schedule tile instead of a sentence. https://help.mytime.com/support/solutions/articles/31000175195
- Android Developers: Principles for improving app accessibility. Decorative Icon and Image composables get contentDescription = null, and related elements are grouped in a parent with merged semantics, so the hourglass is decorative and the row carries the spoken text. https://developer.android.com/guide/topics/ui/accessibility/principles

**Options:**
1. (recommended) Hourglass icon plus a short count ("5 days", "today", "yesterday"). The word "Open" becomes a small duotone hourglass before the muted age text: Hebrew "5 ימים", "היום", "אתמול". A screen reader still hears the full old phrase. Needs three new short string keys in both catalogs and one icon added to both apps.
2. Hourglass icon alone, age spoken only: smallest, but the age is no longer visible, which D327 requires.
3. Hourglass plus a number only, no unit ("5"): shortest, but ambiguous (days? hours?).

**Questions for the user:** None.

**Claude's rulings:**
- The visible text uses new keys requests.ageTodayShort ("היום" / "Today"), requests.ageYesterdayShort ("אתמול" / "Yesterday") and requests.ageDaysShort ("{n} ימים" / "{n} days"). The old requests.age* keys stay as the spoken label (Android clearAndSetSemantics on the row, Windows aria-label on the span with the icon aria-hidden).
- n = 2 reads "2 ימים", as the existing "פתוחה {n} ימים" does; no special "יומיים" form (the catalog has no plural rules; strings.md says not to reword existing copy unasked). Cost if wrong: one extra key for n = 2.
- The icon is Phosphor "hourglass-medium" duotone, in the muted text colour, 16 dp on Android and 16 px on Windows, before the text in a Row or inline-flex span. Never yellow. The user chose every icon in D445; this variant is Claude's choice, for the user to overrule.
- Only open requests show the hourglass. Decided rows keep the state word they show today (or the form S14's second question picks).
- Keep tag request-age on the row (Android) and class rq-age (Windows). Add testTag/data-testid "request-age-icon" so tests can check the icon is there.
- No API or contract change.

**Size:** S

**Depends on:** None.

## Branch page and contact

### S18: Customer-service number opens a WhatsApp chat

**Asked:** The customer-service phone number on the branch page should open a WhatsApp chat with that number, because customer service works through a bot that takes customers' requests on WhatsApp.

**Today:**
- Android: apps/android/app/src/main/kotlin/dev/omni/pilot/branch/ContactButtons.kt:57-65 shows the customer-service number as a Secondary OmniButton with the words "שירות לקוחות" plus the isolated number (branch.customerService + isolate(formatPhone(e164))), a PhoneCall icon, opening the dialler (links.dialOrNote(p.tel_url), tag branch-call-customer-service). Above it (:54-56) is the green WhatsAppButton for the branch's own reception number (info.whatsapp_url, words branch.contactWhatsApp "שליחת הודעה בוואטסאפ", tag branch-whatsapp, D411/D460). WhatsAppButton (ui/Button.kt:233-262) takes any text, so the same words and number can go on a green button.
- Neither branch-page screenshot (Screenshot 2026-11-16 153427.png, Screenshot 2026-11-19 221548.png) shows the customer-service button, because no seed sets the number: packages/branch-setup/src/staging.ts:251 writes null, and docs/BRANCH_INFORMATION.md:11 says it "is not in any seed or fixture".
- Windows: apps/desktop/src/renderer/branch/ContactActions.tsx:39 shows customer service as a PhoneRow (:7-17: the label, the number in an LTR bdi and a Copy button), no tel: link because a PC has no dialler (:19-23). The branch WhatsApp is a WhatsAppLink at :40-44.
- API/contract: apps/api/src/branch-info/load.ts:157-158 builds each phone as {e164, tel_url}; :210-214 fill phones.customer_service and phones.whatsapp, and set whatsapp_url only for the branch's own number, through whatsappUrl() (packages/booking-domain/src/profile.ts:186-189, https://wa.me/<digits>, no prefilled text). packages/api-contract/src/profiles.ts:182 defines BranchPhone = {e164, tel_url}, used for both phones at :204-208.
- Strings: packages/strings/src/catalog.he.ts:187-188 hold branch.customerService "שירות לקוחות" and branch.contactWhatsApp "שליחת הודעה בוואטסאפ". appointments.messageBranch "שליחת הודעה לסניף" / "Message the branch" (catalog.he.ts:325, catalog.en.ts:247) is already the words on the member appointment page's WhatsApp button. The number is the chain's +972 53-395-8019 (docs/BRANCH_INFORMATION.md:11, "Not called or tested"). A manager types it into the branch info editor (Windows BranchInfoDialog.tsx:54, 99). D411 (docs/DECISIONS.md:570) says "calls go to customer service only" and that the page shows "the customer-service call button"; this item revises that.

**Windows:** Yes (D431; D460 already lists the Windows branch page's WhatsApp button). The customer-service PhoneRow becomes a green WhatsAppLink with the same words and number. It opens in the browser or WhatsApp Desktop through main's window-open handler, as the branch link does. Copy stays beside it, because a manager may want the digits. If the user chooses "Name the branch", the Windows branch link takes the same words as Android.

**Conflicts:**
- D411: says calls go to customer service only and the page shows "the customer-service call button". Now that customer service works through a WhatsApp bot, the call button is replaced (or joined) by a WhatsApp chat; record a revision of D411.
- D460: every button that opens WhatsApp is WhatsApp green with the official logo and dark words on both apps, words unchanged. So the customer-service action must be a WhatsApp button, not a text link, and the branch page then has two green WhatsApp buttons.
- D476: precedent: once the logo was on the tour buttons, the user preferred "Message in Hebrew/English" to repeating "WhatsApp". Supports labelling each green button by its destination; asked rather than ruled, because strings.md says not to reword existing copy on our own.
- docs/BRANCH_INFORMATION.md:47: the branch contact opens a chat the user sends voluntarily. No member IDs, appointment details or personal data may be prefilled; any start word for the bot must be a fixed generic text.
- .claude/rules/strings.md: new buttons use a gerund and existing copy is not reworded on our own. The researcher's new label "שירות לקוחות בוואטסאפ" is neither the approved words nor a gerund, so the recommendation keeps the approved words.

**Examples:**
- WhatsApp Help Center: How to use click to chat. The link is https://wa.me/<number> with a full phone number in international format, omitting zeroes, brackets or dashes. ?text= puts URL-encoded text in the chat's text field without sending. Works only if the number has an active WhatsApp account. The official "Chat on WhatsApp" button is currently only available in English. The repo's whatsappUrl() already strips everything but digits. https://faq.whatsapp.com/en/general/26000030
- ManyChat Help Center: WhatsApp Ref URL Trigger. (Search result; page returned 403.) In ManyChat's WhatsApp link trigger the link alone does not start a flow; the prefilled text must carry a keyword. The chain's bot vendor is unknown, so whether a start word is needed is asked. https://help.manychat.com/hc/en-us/articles/20083006204444-WhatsApp-Ref-URL-Trigger
- Meta: WhatsApp brand resources. "You may not modify the WhatsApp Brand Resources in any way"; do not use any logos to replace the word WhatsApp in a sentence; do not imply partnership. The existing WhatsAppButton uses the official file unchanged (D460). https://www.meta.com/brand/resources/whatsapp/whatsapp-brand/
- Nielsen Norman Group: UI copy. "Lead with verbs or verb phrases that clearly outline what will happen after the command is selected"; two green WhatsApp buttons next to each other should each name their destination. https://www.nngroup.com/articles/ui-copy/

**Options:**
1. (recommended) The customer-service button becomes a green WhatsApp button with the same words and number. "שירות לקוחות" and the isolated number stay, now on WhatsApp's green with its logo (D460), opening https://wa.me/972533958019. No call. The server adds whatsapp_url to BranchPhone so neither client builds links. No new string. Windows: the phone row becomes the same green link and Copy stays.
2. Keep both: a WhatsApp chat and a call: a green WhatsApp button plus the existing call button for the same number. Adds a fifth full-width button to the contact block (with the two map buttons) and goes against the statement that customer service works through a bot.
3. A green WhatsApp button with a new action label and no number: a new gerund label "שליחת הודעה לשירות הלקוחות" / "Message customer service", matching "שליחת הודעה לסניף"; follows the button rule but hides the number and adds a new string pair.

**Questions for the user:**
- S18 (customer-service number on the branch page): what should tapping it do, now that customer service works through a WhatsApp bot?
  - WhatsApp chat only (Recommended): the button turns WhatsApp green with WhatsApp's logo and opens a chat with the customer-service number; words and number stay; no call button.
  - WhatsApp chat and a call: a green WhatsApp button plus the existing call button for the same number.
- S18 (customer-service WhatsApp): does the chain's customer-service bot need a start word in the first message before it answers?
  - No, open an empty chat (Recommended): the customer types their own request; nothing is prefilled.
  - Yes, I will give the word: the chat opens with a fixed text already in the box; the customer still presses send.
- S18 (branch page labels): after this change the branch page has two green WhatsApp buttons. The branch's own button reads "שליחת הודעה בוואטסאפ" ("Message us on WhatsApp") and does not say it goes to the branch. Should it name the branch?
  - Name the branch (Recommended): it reads "שליחת הודעה לסניף" / "Message the branch", the words the member's appointment page already uses; the other button reads "שירות לקוחות" and the number.
  - Keep the words: "שליחת הודעה בוואטסאפ" stays.

**Claude's rulings:**
- The link is built on the server: whatsapp_url goes into BranchPhone next to tel_url, using the existing whatsappUrl(). Both phones get one; the top-level whatsapp_url stays for the member screens that read it. Then openapi:generate and openapi:kotlin; the generated Kotlin model files are regenerated, never edited. Cost if wrong: one duplicated field, reversible.
- No new string. The customer-service button keeps the approved "שירות לקוחות" and isolated number on the green WhatsAppButton, as D460 kept every button's words. If "Name the branch" is approved, the branch button reuses the existing key appointments.messageBranch, so no catalog change either.
- A new Android tag, branch-whatsapp-customer-service, replaces branch-call-customer-service. Tests in BranchPageTest.kt:78-88 and ContactButtonsTest.kt:80 move with it. dialOrNote stays, because the staff card still dials (StaffCardScreen.kt:233).
- Each app keeps its existing order: on Android the branch WhatsApp, then customer service, then maps; on Windows maps, then customer service, then the branch WhatsApp.
- Hide the button when there is no customer-service number or the URL is not https, as the other buttons do.
- Opening wa.me/972533958019 from a session is an external action, so it was not tried. The owner should confirm once that the number has an active WhatsApp account, because a link to a number without one shows customers an error.
- Record the outcome as a new D-number that revises D411's call-button sentence.

**Size:** M

**Depends on:** None.

### S25: Round yellow pencil for the branch page's edit button

**Asked:** Turn the branch page's edit button into a round yellow button with no text, only the pencil icon, placed at the top left of the app (the top corner of the screen, as in the user's screenshot of the branch page).

**Today:**
- The screenshot (Screenshot 2026-11-16 153427.png) is the Android Branch tab in dark mode, taken before D437's title icons and D460's green WhatsApp button. It shows the title "הסניף" at the right of the glass title bar, an empty top-left corner, a yellow WhatsApp button, the Google Maps and Waze buttons, and the wide outlined "עריכת דף הסניף" with a pencil. On 2026-11-22, answering S01's questions after writing the list, the user said of this exact button "in this page specifcally leave it as it is. make sure that roles that aren't allowed to edit this wont see the button at all" (D496, docs/DECISIONS.md:655; docs/superpowers/plans/2026-11-22-changes-slice-2.md:55,81).
- Android code: apps/android/app/src/main/kotlin/dev/omni/pilot/branch/BranchPage.kt:115 shows EditButtons(edit) only inside Ready (:78), hidden while loading or after a failure. :155-159 draw it as a Secondary OmniButton with K.BRANCH_EDIT_TITLE ("branchEdit.title", "עריכת דף הסניף"), the PencilSimple icon and tag branch-edit-open-info. Visibility: shell/Tabs.kt:599-603 passes BranchEditActions only when branchEditOffered(acting) is true; BranchEdit.kt:7 defines it as acting.role.isStaff() && acting.staff.editBranchInfo, which staff/StaffRules.kt:64 sets from branch.hours_and_info. Roles without that permission get no button at all, and BranchTabScreenTest.kt:131-140 already tests it per role.
- The round yellow pencil exists: EditButton in ui/Button.kt:161-164 (48 dp, Primary) and Windows ui/EditButton.tsx (40 px). The title bar is GlassTopBar (ui/glass/GlassTopBar.kt:34-68) whose actions slot (:40, :66) has no caller: Screen.kt:144 is the only call and passes title, modifier and icon. ScreenFrame pads content by the fixed TopBarHeight + status bar + 8 dp (Screen.kt:140). BranchTabScreen.kt:49 uses Screen(title, icon = MapPin).
- Windows: apps/desktop/src/renderer/branch/BranchPage.tsx:100-108 shows, only when staff.editBranchInfo (:42), three buttons beside the name in the pane header: a primary "עריכת דף הסניף" (branch.edit), then "גלריה" (branchEdit.gallery) and "מיקום במפה" (branchEdit.location), each with the edit icon. The page title (:130-134) is an h1 holding a map-pin TitleIcon and t("tabs.branch"), with no actions. The Windows test table at test/renderer/branch/branch.test.tsx:211-219 already has trainer and consultant rows set to false.

**Windows:** Yes (D431). If S25 is confirmed, the same round yellow pencil (EditButton, label branch.edit) goes at the end of the page's title row under staff.editBranchInfo, in a header row beside the h1 rather than inside it. The pane's two other buttons, "גלריה" and "מיקום במפה", are not part of S25 and no slice item covers them (S28 is the Android edit screen's photo). They stay as text buttons at the top of the pane, and the handoff lists them as not paired.

**Conflicts:**
- D496: its "in this page specifically leave it as it is" is the newer statement. It was given during S01's questions on 2026-11-22, after the user wrote the list containing S25, and the plan holds S25 for confirmation (changes-slice-2.md:55). It may only have meant "not in the S01 sweep, S25 handles it", but the user must say which stands before anything is built.
- D496 placement: D496 puts pencils at the end of a page's heading row inside the page body. S25 asks for the screen's top corner, which on Android is the glass title bar. With S36 the bar becomes the branch page's heading row (name and address), so a pencil at its end fits D496; without S36 it would be the only pencil in a title bar.
- S36: puts the chain logo at the same end of the same row (the left in Hebrew).
- D413: one edit button on the branch page, with gallery and location editors opened from inside the edit screen (Android). Not affected: the pencil still opens BRANCH_EDIT.
- D335/D380: the gate is a permission (branch.hours_and_info), never a role name. Keep branchEditOffered and staff.editBranchInfo exactly as they are.

**Examples:**
- Android Developers: App bars (Compose). `actions` are "Icons that provide the user access to key actions. They appear on the right of the app bar"; Compose's Row mirrors in RTL, so in Hebrew they sit at the left. TopAppBar now also takes a `subtitle`. A pencil in the bar's actions slot is the stock Material placement for S25's "top left". https://developer.android.com/develop/ui/compose/components/app-bars
- Material Design 2: Bidirectionality (search result). In an RTL layout, navigation, the overflow menu and icons switch sides of the app bar; supports putting the action at the left in Hebrew and the right in English. https://m2.material.io/go/design-bidirectionality
- Apple HIG: Toolbars. "Prefer simple, recognizable symbols for items instead of text, except for actions like edit that aren't well-represented by symbols." The trailing edge holds important items and the one primary action. "Borders (like outlined circle symbols) aren't necessary." So an icon-only pencil needs its spoken label (D496 keeps it); the round filled look is the user's own choice. https://developer.apple.com/design/human-interface-guidelines/toolbars.md
- Android Developers: FilledIconButton. A filled icon button has "an overall minimum touch target size of 48 x 48dp"; Google's sample adds a tooltip, which D496 declined, so the content description is the only label. The repo's EditButton is 48 dp and has one. https://developer.android.com/reference/kotlin/androidx/compose/material3/FilledIconButton.composable

**Options:**
1. (recommended, only if the user confirms S25) The round yellow pencil at the far end of the title bar. Screen passes an end slot into GlassTopBar's existing actions, and EditButton (48 dp, label "עריכת דף הסניף", tag branch-edit-open-info) goes there under the same gate, shown only once the page has loaded. The wide button leaves the page body. Windows: EditButton at the end of a header row around the h1.
2. Keep the wide button as D496 left it: no change; S25 closed; the user's own S25 request and screenshot are not met.
3. Round pencil over the hero photo's corner: leaves the bar's end to the logo (S36) and follows the "edit cover" pattern, but not the top corner the user asked for, and has nowhere to go when the branch has no background photo.

**Questions for the user:**
- S25 (the branch page's edit button): on 2026-11-22, while answering S01, you said of the branch page "in this page specifically leave it as it is". That came after you wrote S25, which asks to turn the same "עריכת דף הסניף" button into a round yellow pencil at the top left. Which stands?
  - Build S25 (Recommended): the wide button becomes the round yellow pencil in the title bar's corner (top left in Hebrew, top right in English); only roles that may edit the branch page see it, as today.
  - Leave it as it is: the wide button stays under the map buttons and S25 is closed.
- S25 and S36 (the branch page's title row): in Hebrew both the edit pencil and the chain logo want the left end of the row. Which goes in the corner?
  - Pencil in the corner, logo beside it (Recommended): the pencil is exactly where S25 asks and where Android and Apple put bar actions; members and staff without edit rights have no pencil, so for them the logo is in the corner.
  - Logo in the corner, pencil beside it: the logo is in the same place for everyone; editors get the pencil between the logo and the name.
  - Pencil on the photo: the bar holds only name, address and logo; the pencil sits on the hero photo's corner and has no place when the branch has no photo.

**Claude's rulings:**
- Keep the permission gate exactly as it is: branchEditOffered on Android, staff.editBranchInfo on Windows. Per-role tests already exist (BranchTabScreenTest.kt:131-140; branch.test.tsx:211-219). Only layout assertions change: the "edit above gallery" check at BranchPageTest.kt:141-142 and the performScrollTo() calls on branch-edit-open-info at BranchPageTest.kt:188 and BranchTabScreenTest.kt:124 must change, because the bar does not scroll.
- Show the pencil only when the branch has loaded, as today (drawn inside Ready, BranchPage.kt:78,115).
- The content's top padding must follow the bar's measured height, not the fixed TopBarHeight at Screen.kt:140, because S36 makes the bar taller. Build it once for S25 and S36 together.
- The screen-reader label stays the old words: K.BRANCH_EDIT_TITLE on Android and branch.edit on Windows, both "עריכת דף הסניף" / "Edit branch page". The test tag stays. No new string.
- On Windows the pencil sits beside the h1 in a header row, not inside it, so the heading's name stays the title.
- Record the outcome as a new D-number that revises D496's "branch page stays" clause.

**Size:** M

**Depends on:** S36.

### S36: Branch name and address as the title, chain logo at the end

**Asked:** On the branch screen, replace the plain title "the branch" with the branch name and address together as the title, and put the chain's logo at the opposite end of the same row.

**Today:**
- Android: the Branch tab (shell/Tabs.kt:588-604, then branch/BranchTabScreen.kt:49) renders Screen(title = str(K.BRANCH_TITLE) "הסניף", icon = AppIcons.MapPin) from ui/Screen.kt:71-80 and ScreenFrame (:128-147). ScreenFrame draws GlassTopBar (ui/glass/GlassTopBar.kt:34-68): one title line (maxLines = 1 with an ellipsis, :62-63) after a 24 dp decorative icon (D437), at least 56 dp tall, with an actions slot nothing fills. The name (headlineSmall, tag branch-name) and the muted address are in the page body under the hero photo (branch/BranchPage.kt:110-113). The hero is at :98-109 and shows only when the branch has a background picture. The user's screenshot (Screenshot 2026-11-19 221548.png, dark mode) shows this: title "הסניף" with a pin at the right, the seeded background picture (a yellow gradient), name and address, green WhatsApp button, map buttons, wide edit button, a gallery row of seeded coloured squares and the hours card.
- The Android app has no chain logo. Its only logo is brand_gymbro_logo.png, used by Wordmark (ui/Wordmark.kt:15-28) on the sign-in screen only (onboarding/PhoneScreen.kt:108). No Gold's drawable exists. The only Gold's file is docs/assets/golds-gym-logo-user-supplied.png: a 415x415 RGB PNG with no alpha, a round black-and-yellow badge with white corners. D375 says a transparent version is still needed. The per-organization theme setting (D370) is not built: Brand is an enum (gymbro, golds) chosen by whether the account has a role at the pilot branch (ui/theme/Brand.kt:8-12). BranchPage.kt:49's KDoc still says a signed-out screen hosts the page, but D456 removed the public page, and BranchTabScreen is the only caller; so the page and logo appear only to accounts with a role at the branch, always under Gold's theme.
- Windows: BranchPage.tsx:130-134 is an h1 with a map-pin TitleIcon and t("tabs.branch"), above both the team column and the pane. The name and address are in the pane's header (:95-109) beside the edit buttons, styled by branch.css:11-15 (.branch-title) and :149-169 (.bp-head, .bp-name, .bp-address, .bp-edit). ui.css:330-340 styles .page-title. Windows' ui/brand folder holds gymbro-logo.svg and whatsapp.svg, no Gold's logo. Windows shows no hours (D257).

**Windows:** Yes (D431). The Windows branch page has the same name and address block and a page title. The title row becomes a header row: the h1 holds the name with the address under it, the Gold's logo sits at the end, and S25's pencil goes there too if confirmed. The pane's duplicate name and address go. The "גלריה" and "מיקום במפה" buttons stay as text buttons at the top of the pane. Hours stay out (D257). The team column and the staff card view are untouched.

**Conflicts:**
- D370, D373, D375: D373: under a company theme the company's own logo replaces GymBro's, supporting a Gold's logo here. The operator's theme setting (D370) is not built, so the logo can only be a bundled asset keyed by Brand.golds. D375 gives written permission but says the current file has no transparency and a transparent version is needed.
- docs/FRONTEND_PLAN.md:11: "Use the supplied logo unchanged." Clipping the square file to the badge's circle removes only the white corners outside the badge; the user is asked to confirm that this counts as unchanged.
- D349 / README.md:162: the README says the Gold's logo is in the repository "for planning only" and outside the MIT licence. Putting it into apps/android res and apps/desktop ui/brand is allowed by D375, but that README line must be updated: the logo stays excluded from the licence and is now used in the app under the owner's permission.
- D437/D445: every titled screen shows its icon at the start of the title ("Every titled screen"). Keeping the map pin before the name follows D437; dropping it would be an exception the user must approve.
- D456: the pre-sign-in branch page was removed. The page needs a role at the branch, so it appears under Gold's theme and the GymBro logo never shows here. BranchPage.kt:49's KDoc is stale and should be corrected in passing.
- D374: UI and UX are designed as one bundle. Keep this change to the title bar and the logo.

**Examples:**
- Apple HIG: Branding. "Resist the temptation to display your logo throughout your app or game unless it's essential for providing context" and "Ensure branding always defers to content". A logo on the one screen about the branch is consistent; repeating it on every screen is not. Keep it small. https://developer.apple.com/design/human-interface-guidelines/branding.md
- Apple HIG: Toolbars. "Write a concise title… keep the title under 15 characters". "גולד'ס ג'ים לנדמרק" is 18 characters, so the address belongs on a second, smaller line, not in the title. https://developer.apple.com/design/human-interface-guidelines/toolbars.md
- Android Developers: App bars (Compose). TopAppBar takes a `subtitle`, and medium and large flexible bars bring "flexible heights, multi-line support" and "can also contain a wider variety of elements, such as images". A name over address with a trailing image is a supported pattern; the app uses its own GlassTopBar, so the subtitle and end slot are added by hand. https://developer.android.com/develop/ui/compose/components/app-bars
- SAP Fiori for Android: Top app bar (Material 3). (Search result; page returned 403.) In this third-party Material system the app logo is the leading element at the start before the title, at most 24 dp high and 112 dp wide, suggested only on the home screen; the user's end-side logo is not the Fiori pattern. A 24 dp round badge would make "GOLD'S GYM" unreadable, so about 36-40 dp is a deliberate exception. https://www.sap.com/design-system/fiori-design-android/v26-4/components/m3-standard-components/top-app-bar/usage
- Material Design 2: Top app bar (legacy; material.io redirects to m2.material.io). (Search result.) Older Material guidance warns against truncating a top app bar title and lets a prominent bar wrap the title to two lines; the name should wrap rather than end in an ellipsis. https://material.io/components/app-bars-top
- Nielsen Norman Group: Logo placement and brand recall. On LTR websites (128 users) recall was 39% for left logos against 21% for right ones; NN/g adds that many guidelines mirror in RTL so the best spot "might" be the right, but "we have not done that study". Mildly favours the start side, which the user's request gives to the title; the request stands, and the logo is not a home link here. https://nngroup.com/articles/logo-placement-brand-recall/

**Options:**
1. (recommended) Two-line title: name over address at the start, the round Gold's logo at the end. Screen and GlassTopBar get a subtitle and an end slot. The name and address move out of the page body, and the map pin stays before the name (D437). The logo is the existing file clipped to its badge circle, about 36-40 dp, so the white corners never show on charcoal dark mode. The content's top padding follows the bar's measured height. Shown for every role. Windows: the same in a header row around the h1.
2. Same title now; logo only once a transparent file arrives: build the title and slots now, show the logo when the owner supplies the transparent file D375 asks for; no clipping question, but incomplete until then.
3. Logo on a white rounded tile: use the file whole on a small white tile with rounded corners; no clipping, but a white square looks heavy on the charcoal dark mode.
4. Keep name and address in the body; only the logo in the bar: smaller change, the bar keeps one line, but does not do what the user asked.

**Questions for the user:**
- S36 (the chain logo in the branch page's title row): the only Gold's logo file is a square with white corners around the round badge. How should it be shown?
  - Clip to the badge's circle now (Recommended): only the badge shows, with no white corners, in light and dark mode; nothing inside the badge changes, and a transparent file can replace it later without code changes.
  - Wait for a transparent logo: the title is built now, the logo appears once you supply the transparent file.
  - White rounded tile: the file is shown whole on a small white tile.
- S36 (the branch page's title): when the title becomes the branch's name and address, should the map-pin icon stay before it?
  - Keep the pin (Recommended): every titled screen keeps its icon, as you chose for D437, and a pin before an address reads as "location"; the pilot branch's name still fits on a phone beside the logo and pencil.
  - Drop it on this screen: more room for a long name; this becomes the one titled screen without an icon.

**Claude's rulings:**
- The logo is the branch organization's (Gold's), not the app's. Bundle it as a drawable and a Windows asset keyed by Brand.golds, decorative (no content description, alt=""), because the name sits beside it. Cost if wrong: switching to the operator-set theme logo once D370's setting is built; the call site stays.
- While the branch is loading or failed to load, the bar shows "הסניף" (branch.title) as today, so it is never empty.
- The name may wrap to a second line rather than end in an ellipsis, as Material discourages truncated titles. The address takes one line with an ellipsis. The bar stays pinned like every other screen's. In English, name_en and address_en are used as the page already does (BranchPage.kt:96-97).
- Remove the name and address from the page body so they are not shown twice. Keep the branch-name tag on the title text, and update the Android tests that read it from the body.
- Make the bar change once in Screen and GlassTopBar: a subtitle, an end slot holding the logo, then the S25 pencil at the far edge, and the measured bar height for the content padding. Other screens keep their one-line title.
- Clip to the badge's measured circle, not the square's inscribed circle, so there is no white rim and the black ring is not cut. Check it in light and dark mode on the emulator and on Windows.
- On Windows the h1 holds the name and the address goes in a line under it. The logo and the pencil sit beside the h1 in a header row, never inside the heading.
- Hebrew: no new visible copy, since the title is data. If the logo ever needs a spoken name, it is a constant like WORDMARK (Wordmark.kt:15), not a catalog string.
- Update README.md:162 when the logo file enters the apps; the logo stays excluded from the MIT licence.

**Size:** L

**Depends on:** None.
