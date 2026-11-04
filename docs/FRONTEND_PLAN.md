# Windows Electron and phone frontends — current planning baseline

October 11, 2026, Asia/Jerusalem. **Pilot building is authorized under subsystem plans (D155); no UI or product code has been built.** This document consolidates the broader gym-product role/channel design and supersedes earlier customer-only or staff-web-only sketches. **Latest pilot boundary: [individual appointments and notifications only](pilot/README.md)**; classes/shifts/member hours display/broadcast UI and gate do not enter the first pilot; D150/D151 manager booking-hours maintenance does. D145 confirms complete iOS/Android workflows for every role and Windows-only Electron for all four staff roles; earlier desktop/member web targets are revised by D146. Larger future channels platform remains undecided. Layouts/navigation below are proposals for review, not finalized visual designs.

## Shared experience and channel boundaries — D143–D146

Every role completes all authorized pilot workflows in the iOS/Android app. Trainers, consultants, receptionists and managers also use a Windows-only Electron desktop app (D145). Electron is pilot-only, in its own monorepo folder such as `apps/desktop`, sharing the booking domain, API client and Hebrew strings. Members use store apps only; the API host stays without a member UI. Earlier public/member web and responsive phone web promises are **revised by D146**. The future main application's platform remains undecided.

One role-aware phone app remains the navigation proposal. Member/staff workspace switching does not change backend permissions. Staff sign-in follows D096; admission follows D092–D095. No desktop member workspace is planned. Classes, employee shifts, member-facing hours and announcements below remain broader roadmap sketches, outside the pilot; manager regular/special-hours maintenance supports pilot booking (D150/D151); their future channels need a separate decision and are not Electron commitments.

Hebrew/RTL is default, English/LTR secondary; schedules remain Asia/Jerusalem. Use the supplied logo unchanged. D143 confirms mostly white with black and yellow accents, replacing the older proposed black/yellow direction. Yellow is never text on white. D144 dark mode swaps white and black, retains yellow and follows the device; Account provides light/dark/system selection. Exact tokens await contrast checks in both modes. Appointment types keep distinct colors and text labels.

| Pilot role / workflow | Windows-only Electron | iOS / Android app |
|---|---|---|
| Member: own appointments | No member UI (D146) | Upcoming/history, assigned-trainer booking/credit, detail/contact, account and inbox |
| Trainer | All authorized own-session, trainee, availability and manual WhatsApp actions | Same complete workflows via day agenda/forms |
| Consultant | All authorized meeting/session, availability, package/count and assignment actions | Same complete workflows |
| Receptionist | All authorized consultant meeting, member lookup and phone registration actions | Same complete workflows |
| Manager | All authorized appointment, package, type, admission/recovery and multi-role staff administration | Same complete workflows; operator import has no app screen |
| Notifications | Inbox/current data available; desktop delivery transport remains open | Required push plus inbox; denied push never hides current records |
| Account appearance | Light/dark/system | Light/dark/system, device-following default |

QR stays native-phone-only and later. D145 changes devices, not permissions: “everything” means each role's authorized operations. No payment, billing, shifts, class or broadcast screens enter the pilot.

## Broader roadmap navigation proposals — earlier web channels revised by D146

| Workspace | Earlier desktop sketch (web revised by D146) | Phone app sketch (broader roadmap) |
|---|---|---|
| Member | Sidebar: Home, My appointments, Classes, Hours & notices, Account | Bottom navigation: Home, My appointments, Classes, More; hours/notices accessible from Home and More |
| Staff / teacher | Sidebar: Today, Appointments, My classes if assigned, Work schedule, Account | Bottom navigation: Today, Appointments, Work, More; assigned classes/rosters reachable from Today and More |
| Manager | Staff navigation plus Team scheduling, Class management, Gym hours, Announcements | Same staff tabs; management hub under More with direct shortcuts on Today |

Branch/organization context stays visible. Hide irrelevant capabilities rather than showing every employee manager controls. Team scheduling, provider appointments and gym opening hours have distinct labels; “calendar” must not ambiguously refer to all three. One notification destination may route to different authorized workspaces, but cannot reveal private data while switching accounts/roles.

## Representative layouts — broader roadmap context, not pilot scope

```text
EARLIER DESKTOP MEMBER — revised by D146; no pilot member desktop UI
Main area                                      | Right sidebar
Branch / dated week / language                 | Home
Next appointment | Enrolled upcoming class     | My appointments
Weekly classes + capacity                      | Classes
Published hours / active announcements         | Hours & notices
                                               | Account

PHONE MEMBER
Branch + account context
Next appointment card
Next enrolled class card
Opening hours / current notices
Home | My appointments | Classes | More

DESKTOP STAFF
Date / branch / provider filters / Create
Day or week calendar + type legend | selected appointment detail

PHONE STAFF
Date + branch + provider filter
Day agenda / optional day timeline
Create appointment -> full-screen staged form
Appointment detail -> Move / Cancel / WhatsApp reminder

DESKTOP MANAGER — TEAM SCHEDULING
Week + department filters + deadline + draft/published status
Availability review | employee/day roster grid
Validation/conflicts -> preview -> Publish

PHONE MANAGER — SAME WORKFLOW
Week / department -> submission summary -> employee shifts
Add/edit shift -> validation/conflicts -> weekly preview -> Publish
```

These are information-layout sketches, not rendered mockups. Phone users can complete every required operation without dragging tiny calendar cells or opening a desktop screen.

## Essential journeys and screen states — classes/shifts/hours/notices deferred

Pilot screens are now specified per screen ID in [pilot/SCREEN_JOURNEYS.md](pilot/SCREEN_JOURNEYS.md), with a clickable mockup at [pilot/mockups/screen-journeys.html](pilot/mockups/screen-journeys.html). Where the pilot is concerned, those supersede the sketches below.

1. **Pilot login:** Google/email-password signup with verification/reset email, Apple after SDK setup -> ask profile form of address (D149/D152; prefer-not-to-say uses slash forms, editable in Account) -> bound one-time six-digit phone verification -> registered-phone admission or pending with branch WhatsApp/re-check (D091–D095). Staff repeat SMS every sign-in unless a registered passkey replaces it (D096). Optional passkey enrollment; in-person manager recovery with audited session/passkey revocation (D097). Show wrong account/code, expiry/resend, revoked admission and verification-unavailable states; no magic-link route.
2. **Member appointment booking/viewing:** upcoming/history -> detail -> provider/type/time/status and WhatsApp contact. Book trainer screen shows assigned trainer, remaining workouts, published open slots and trainer-set 6–36 h minimum notice (D101–D102/D114). Zero credit/expired package/inactive/no assignment/unpublished period/unavailable slot get explicit states and backend denial; members cannot move/cancel (D098/D104). Trainer WhatsApp requires opt-in, else branch fallback; consultant meetings use branch WhatsApp. Past/cancelled records remain; no attendance/no-show controls (D107).
3. **Member class signup:** week/day -> class/teacher/time/enrolled-capacity -> session detail -> signup -> authoritative enrolled state. Show full, already enrolled, eligibility unavailable/denied, cancelled/changed and a seat taken by another member before confirmation. Do not expose participant names to members. Unenrollment/cutoffs remain policy choices.
4. **Staff appointment creation:** authorized member lookup -> type/title -> provider -> date/time -> review -> save -> success with current detail. Availability is a preview; handle last-moment conflicts, revoked scope and repeated taps without duplicate appointments. Moving preserves the original appointment if it fails. Trainers handle own trainees, consultants may book trainer sessions, receptionists/managers book consultants; receptionists do not handle trainer sessions (D100/D103). Trainer delete confirmation asks whether to return the workout, default yes, with audited choice (D105); retain cancelled history (D107). After an appointment's start time has passed, only a manager within authorized scope may move/cancel it, with the correction audited (D141); other otherwise-authorized staff receive `APPOINTMENT_IN_PAST`. D142 resolves override-funded cancellation: reverse the zero-credit manager override, adding no workout to any package. For package-funded cancellations, D138 returns to the original package only when the D105/D131 return choice is yes; no-return leaves the debit intact and is audited. Trainers have a per-appointment prepared WhatsApp reminder action in the pilot (D116); opening never claims sending/delivery, and there is no pilot Business API.
5. **Teacher roster:** upcoming assigned session -> participant full-name rows -> individual WhatsApp action if contact use is permitted. Missing number or unavailable WhatsApp gets a clear state. Reassignment/access revocation refreshes the screen and prevents contact actions; no general member directory is inferred.
6. **Employee availability:** dated target week + deadline -> own intervals -> save/update -> submission state. Show deadline passed, no submission, unpublished roster and published my/team shifts distinctly. Colleagues' private availability and other departments stay hidden.
7. **Manager roster publication:** week/department -> availability review -> draft shifts -> conflicts/validation -> preview -> publish -> published revision. Concurrent edit/publish returns a refresh/review path. Draft errors do not appear as published shifts. Publication failure preserves the draft; success remains success even if notification delivery is delayed. Multi-team scope and corrections/removal notices need policy.
8. **Manager gym hours:** regular hours/date exception -> resolved-week preview -> affected appointment/class list -> publish/change handling. For pilot appointments, D154 retains and flags affected bookings for the provider and scoped managers to move/cancel without automatic cancellation/refund; current hours apply to new booking immediately (D153). Separate future class/publication behavior remains open.
9. **Manager announcement:** audience/context -> localized content -> member/staff preview -> publish -> active item. Scope/lifecycle/expiry and optional push remain open. Hours notices link to structured published hours rather than maintaining a second schedule in free text.
10. **Notification entry:** tap -> authenticate if needed -> resolve account/workspace/branch -> fetch current authorized record. Handle cancelled/deleted/reassigned/expired targets without exposing another member's data. Future gate notification/link behavior is not planned as current scope.

## Pilot availability, counts and management screens — D099–D116

On desktop and phone, providers edit default availability and dated periods: trainer or consultant week (a consultant edits the week two weeks ahead, D183). Show exact dates, publication state and open intervals. Weekly trainer and weekly-ahead consultant periods start Sunday in Asia/Jerusalem; availability locks and automatically publishes Friday 12:00 before that Sunday (D106/D112–D113/D125). Staff may enter future availability ahead of time. D183 replaces the consultant two-week cycle: each consultant week (Sunday to Saturday) locks and publishes nine days before it starts, so members see about two weeks of consultant times. Phone interval forms provide the complete editor without dragging. Locked/error/conflicting edits retain input without claiming success. This editor is separate from deferred employee shift availability/rosters.

Consultants open a scoped member record to enter purchased workout count and assign a trainer on the first-ever package/single workout (D101). Show remaining count and current trainer; zero-credit booking denial is an explicit state (the manager override was removed by D303). Consultants may set optional package expiry; show expired-workout booking denial and manager expiry extension (D115). Consultants/managers may reassign trainers; keep future old-trainer sessions until changed and notify both trainers (D124). Expiry blocks new bookings only; retain booked sessions after expiry and show the trainer the expired-package state (D128). Expiry is inclusive for the session start date in Asia/Jerusalem (D135); existing inactive/expired-funded sessions may move retaining original credit (D138). No billing/POS or exercise-prescription screens are implied.

Only trainers edit their own 6–36 h member self-booking notice (D114), on desktop and phone. Managers maintain Hebrew/English type names and colors/default durations (D099), register/revoke admission, set activity and perform in-person recovery (D094/D097). All staff can register member phones. Staff forms allow authorized appointment duration changes (D099). Manager credit override cannot bypass inactive booking denial (D098).

Pilot notifications: Members receive reminders 24 h and 2 h before an appointment; offsets already passed at booking are skipped (D108). Reminders due 22:00–07:00 Asia/Jerusalem wait until 07:00; drop a held reminder if it would arrive at or after the appointment start (D109/D127). Staff-caused change notices are immediate. Use push plus an in-app notification inbox; SMS is only for sign-in codes (D110). Notify members when staff book/move/delete and at 1 workout left and 0; notify trainers when trainees self-book, and trainers/consultants before their availability lock (D111). On automatic publication, notify assigned trainees of trainer slots and receptionists of consultant availability (D112). Trainers and consultants receive the pre-lock reminder Wednesday 18:00 Asia/Jerusalem (D126). Notification privacy and remaining expiry/retry behavior still need specification. Expose the inbox on the phone app and staff Windows Electron; desktop notification delivery remains open (D145); earlier web inbox revised by D146. In the pilot, trainers have a per-appointment action opening WhatsApp with a prepared reminder to the trainee (D116). Opening is not sending or delivery; no WhatsApp Business API in the pilot.

Pilot navigation adds Book trainer to member appointments, My availability for trainers/consultants, and member count/assignment forms for consultants/managers. Broader navigation/layout sketches above include deferred features and are not pilot tabs. Member detail uses “Message your trainer”/branch contact; the common branch map placement remains open separately.

## Phone card and branch screens (plan 17) — D207, D208, D211, D232, D233

Draft: layout, navigation and wording are proposals. Built in `apps/mobile`, the Expo app, for iOS/Android only (D146); retired and deleted by D296; iOS has not been run on a device yet.

- **Tabs:** home, branch, inbox, account. The glass tab bar and stack headers are floating parts; lists and cards stay solid.
- **Public branch page:** `/branch-public`, reachable from the sign-in and pending screens before sign-in. The gate never redirects away from it, even for a signed-in user.
- **Branch tab:** branch page with background and address; the Sunday-to-Saturday hours week with today marked ("היום"), closed days ("סגור") and special dates (icon and "שעות מיוחדות"); call, WhatsApp and map buttons (Google Maps and Waze on both platforms, Apple Maps on iOS only, shown only when map links exist); a gallery with a zoom viewer; a team list that uses impersonal role words.
- **Staff card view:** hero, photo and background, bio, call and WhatsApp buttons only when the owner shows the phone, social links as brand logos (a logo is drawn in its brand colour only at 3:1 contrast or more, else in text colour; LinkedIn shows a generic link icon until its official mark is obtained), certificate tiles, and an in-app PDF viewer built on pdf.js in a web view (D233). The owner and managers see hidden items with an eye-off icon and the word "מוסתר".
- **Card editor:** trainers and consultants edit their own card (owner mode); managers edit any card (manager mode) and give a reason of 1–500 characters. The phone switch is owner-only; a manager sees it only while it is on and can only turn it off. Photos are resized on the device. Certificates move with up and down buttons, and removal asks for confirmation.
- **Manager visibility sheet:** hide or show the card, photo, background and each certificate, with a reason.
- **Branch editor (managers):** addresses, phones, background, gallery of up to 8 photos, and the map pin. The pin picker is a draggable marker on Google Maps on Android when the key is built in, and on Apple Maps on iOS. Without the key, a manager pastes a maps link or types latitude and longitude.
- **Glass and depth (D211):** shared UI components (`GlassSurface`, `GlassHeader`, `Pressable3D`). "Reduce transparency" swaps glass for a solid surface; "reduce motion" turns off press and transition animation. State never relies on colour alone.
- **Writes:** every save sends the last read `expected_version`; a conflict refetches and keeps the user's unsaved input. Editors disable photo controls while storage is unavailable (`media_complete` false).

## Phone appointment screens (plan 18) — D234, D098–D105, D116, D122–D123, D141

Draft: layout, navigation and wording are proposals. Built in `apps/mobile`, the Expo app, for iOS/Android only (D146); retired and deleted by D296; iOS has not been run on a device yet. D234 records the user's answers (two plans, staff day timeline, "+" and free-gap booking, the tab name תורים, one provider at a time with a picker). Everything else below is a Claude ruling from [plan 18](superpowers/plans/2026-10-25-appointment-screens.md), not user-confirmed:

- **Tabs (ruling 1):** בית, תורים, הסניף, התראות, חשבון. The תורים tab shows the member screen for the member role and the staff timeline for every staff role.
- **Member list (ruling 2):** קרובים / היסטוריה segments, "אימונים שנותרו: N", a "קביעת תור" button with the assigned trainer when bookable, a no-trainer note with the branch WhatsApp link, and the rejoin banner for inactive members (D098).
- **Member self-booking (ruling 3):** today plus 13 days; a week strip where days without starts say "אין זמנים"; time chips on the 30-minute grid; the type default duration. Start times are computed on the device with the booking domain's `offeredStarts` in Asia/Jerusalem; the server stays the judge and a taken slot refetches and clears the chosen time.
- **Staff timeline (rulings 4–5):** one day, 06:00–23:00, blocks with time, member and type; free time from availability, "פנוי" or "פנוי · טיוטה". A provider picker by role (trainers none; consultants themselves plus trainers; receptionists consultants; managers everyone), remembered per role.
- **Staff booking (rulings 6–8):** one staged screen (type by role, provider, member search limited to the trainer's trainees for trainer sessions, day and time, confirm), opened from "+" or prefilled from a free gap; couples types wait for plan 19. A member overlap with another provider opens a confirmation sheet ("לקבוע בכל זאת", D123). A manager blocked by no credit or an expired package could book "בלי אימון מהחבילה" with a reason until D303 removed the override (plan 32). After booking, the timeline shows the booked day.
- **Move and cancel (rulings 9–10):** same provider and type, reason required, confirmed. A move that overlaps the appointment's own current time is not offered (availability still counts it busy). Cancel asks for a reason and, for workouts, "להחזיר את האימון" (default on, D105/D131).
- **Detail (ruling 11):** actions come only from the server's `allowed_actions`: the member's message to trainer or branch, the trainer's WhatsApp reminder with "וואטסאפ נפתח. השליחה עצמה לא נבדקת." (D116), move and cancel. Members never move or cancel (D104); after start only a manager (D141).
- **Inbox and Home (rulings 12–13):** an appointment notification opens the appointment; Home shows the next appointment for members (with workouts left), trainers and consultants.
- **Writes:** one idempotency key per confirm press, reused on a network retry and replaced when the body changes (overlap confirmation; the override until D303); move and cancel send `expected_version`, and a conflict refetches and keeps the typed reason.

## Phone appointment actions and the member page (plan 19) — D235, D236, D237, D124, D136, D168, D188–D191, D205, D215, D224

Draft: layout, navigation and wording are proposals. Built in `apps/mobile`, the Expo app, for iOS/Android only (D146); retired and deleted by D296; iOS has not been run on a device yet. D235 records the user's answers (plan 19 = existing-API screens, plan 20 = colours and holidays, a staff member page, standing times on that page). The 12 numbered rulings in the plan are Claude rulings, not user-confirmed.

- **Members screen (ruling 1):** "מתאמנים" from the תורים tab header (staff only) and from the member's name on an appointment detail; a trainer's list opens narrowed to their trainees with a switch for everyone.
- **Member page (ruling 2):** name and state, workouts left (personal and couples), assigned trainer, partner, standing weekly times (that member's trainer and managers), upcoming appointments.
- **Change trainer (ruling 3):** a sheet with a trainer list and a required reason, with notes that future sessions with the old trainer stay and standing times stop; a linked member moves with the partner.
- **Link and unlink partner (rulings 4–5):** link from a search narrowed to the member's trainer, with a confirm naming both. Since plan 33 (D315) that confirm window is the whole step: staff link at once, members confirm nothing and have no request card, answer screen or desk-answer window (D321; the plan 21 request screens are removed). The button shows for roles holding `members.couples` (D323) and an inactive or other-trainer partner is refused (D322, D324). A couples sale to a member with no partner asks for the partner in the same window and links inside the sale (D316). The confirm button of the link window says "קישור" (user approved 2026-11-03). Unlink with a required reason, refused while future couples sessions exist.
- **Standing weekly times (rulings 6–7):** list on the member page (active first, stopped ones labelled "נעצר"); one form to add or edit slots; stop asks to keep or cancel booked future occurrences, with a reason for managers.
- **Couples booking (rulings 8–9):** couples types for staff and for a linked member; partner refusals use the `PARTNER_*` copy; the manager override was per partner and offered only for no credit (an expired package is refused, D115/D138) until D303 removed it.
- **Hand-off, duration change, move over own time (rulings 10–12):** hand-off to another trainer from the trainer's availability, minutes −/+ in steps of 15 with a required reason, and a move that may overlap the appointment's own current time (`exclude_appointment_id`).
- **Pop-ups as centred windows (D236):** the shared `Sheet` opens as a window in the middle of the screen, not a bottom pane; opaque on Android. The plan 17 branch visibility screen is a native form sheet and is listed to change.
- **Hebrew copy:** copy about a member uses that member's form of address (D149/D152) through `tAbout`. In new copy a free workout is "אימון מתנה" and "ניתן" is preferred over "אפשר" (user, 2026-11-03). The user decided on 2026-11-03 that all existing Hebrew texts use "ניתן" instead of "אפשר" (59 lines; branch `chore/hebrew-nitan`). The one adjective "אפשרי" in `COUPLE_REQUIRED` stays.

## Usability pass and calendar views (plan 20) — D237, D238, D239, D236

Draft: layout, navigation and wording are proposals. Built in `apps/mobile`, the Expo app, for iOS/Android only (D146); retired and deleted by D296. It was walked through on the Android emulator; iOS has not been run on a device yet. D238 records the user's answers to the usability questions and the renumbering, and D239 records the calendar views. The 13 numbered rulings in the plan are Claude rulings, not user-confirmed.

- **A confirmation after every action (rulings 2–3):** a feedback window, mounted once at the app root, confirms each booking, move, cancel, hand-off, reassignment and link with the day and time in words. A refused write shows the error and never the confirmation. Reason and pick buttons stay active: tapping one with the field empty shows a red line, and focus moves to the field.
- **Booking opens on the first free week (rulings 4–5, 10):** booking, move and hand-off jump to the first week with open times within 30 days and say so. The week header names the month, and the week buttons are words. After a type or provider switch, a still-valid member stays picked; otherwise the member is dropped with an explanation.
- **Calendar views for every role (D239, rulings 6–10):** Day, Week, Month and List, staff starting on Day and members on List. The chosen view and provider are remembered on the device; an unknown stored value falls back to the role default. The week grid shows appointments only, with Sunday on the start edge (the right in Hebrew). Free time and tap-to-book stay in the Day view. Months are worded from catalog keys, and switching view keeps the selected date, with a "היום" button.
- **Desk Home (ruling 13):** receptionists and managers see "היום בסניף" with today's branch appointments, then large buttons for booking, members and desk approvals.
- **Visibility and avatars (rulings 11–12):** the branch visibility form is a centred window on the team member page, and each switch is labelled "מוצג" / "מוסתר". Missing photos show the person's initials.
- **Dates as words (D237):** every date on these screens reads like "יום שני, 26 באוקטובר", never numeric. Time ranges stay left to right inside Hebrew text.

## Windows staff desktop app, plan 1 (plan 23) — D248–D255

Draft: layout and wording are proposals. Built in `apps/desktop` (Electron 45, React DOM renderer sharing `@omni/strings`, `@omni/client-core`, the API contract and client), to the [desktop plan 1](superpowers/plans/2026-10-28-desktop-shell.md). Walked through on Windows 11 against the local stack with synthetic users, in Hebrew and English, light and dark. Not built yet: booking, moving and cancelling, and member administration (plan 2); installer, signing and updates (plan 3).

- **Layout (D249):** a Slack-style window with the sidebar on the right in Hebrew and on the left in English (calendar, inbox with an unread count, Account); Windows draws the caption buttons on the right in both languages.
- **Sign-in (D250, D255):** email and password, then a WhatsApp code; full sign-up with the form-of-address step; first-time staff do the phone step, which counts as that session's code, and see the pending screen until their phone is registered. Members see a staff-only screen and no code is sent. Up to 4 remembered users show as round photos (initials without a photo); a photo asks only for a WhatsApp code; × with a confirmation removes it from the PC.
- **Session end (D252):** closing the app, signing out and the idle sign-out end only this PC's session. A manager sets the idle time in Account (5 to 120 minutes); a warning shows a minute before.
- **Calendar:** staff day and week views (Sunday to Saturday) on Asia/Jerusalem wall-clock time, correct on the 23- and 25-hour DST days, with appointment details in a side pane. Trainers and consultants see their own appointments; receptionists and managers see everyone's and can filter by provider.
- **Inbox:** the D177 inbox list and reading pane; new items raise Windows notifications by 60-second polling while signed in, and are closed at sign-out.

## Windows staff desktop app, plan 2a (plan 24) — D257–D260

Draft: layout and wording are proposals. Built to the [desktop plan 2a](superpowers/plans/2026-10-28-desktop-actions.md); the phone's staff actions with the same rules and strings.

- **Booking:** a "New appointment" button and a click on an empty calendar time (provider and time filled in; arrows and Enter on the time layer do the same from the keyboard). Member search, the overlap confirmation, booking with another consultant works as on the phone (the manager's override was removed by D303).
- **Changes:** drag a block to move it (managers also after it started; Esc cancels the drag), or use the move form; hand-off, length, cancel with the required reason, personal colours, and the trainer's WhatsApp reminder, which opens `wa.me` in the browser and sends nothing. Every change ends with the D238 summary window, closed by its button; it also closes when the session ends.
- **Roles and desk:** staff with several roles switch the acting role in Account; receptionists and managers get the desk (Home) with today's meetings and the desk approvals.
- **Views (D259):** day, week, month (Google-style chips, three a day then "+N more", click only, no drag) and list (upcoming by day, Load more), remembered per account on the PC.
- **Type filter (D260):** roles that see two or more appointment types get one chip per type in its colour; the last one stays on; the choice is remembered per account on the PC. The phone gets it in the next phone plan.
- **Later (plan 25):** members section with standing times; Branch section with uploads and remote images.

## Windows staff desktop app, plan 2b (plan 25) — D261–D266

Draft: layout and wording are proposals. Built to the [desktop plan 2b](superpowers/plans/2026-10-28-desktop-members-branch.md); the phone's member page and Branch section with the same rules and strings.

- **Members (D261):** search and the member list (Load more for further pages) beside the selected member's page: profile, packages, trainer, consultant, partner and standing weekly times. Add package, extend expiry, reassign trainer or consultant, link, answer or unlink a partner and the standing-time forms open as modal windows with the phone's rules (one write per press, a version conflict re-reads and keeps the typed input). The calendar's details pane links the member's name to the page. Standing times are sent as Asia/Jerusalem wall time whatever the PC's zone.
- **Files (D262):** "Choose file" (the Windows file window) or drag a file onto the area; the main process reads, sniffs and shrinks it (photos 2000 px, image certificates 3000 px, PDF previews 800 px) and keeps the bytes behind a token until Save. A retry after a lost answer reuses the uploaded file. Portrait phone photos keep their orientation.
- **Branch section:** branch page with background, gallery, contact actions and the location; team list with staff cards (photo, bio, social links, certificates); the own card editor and the manager's editor with a reason; visibility of card, photo, background and certificates.
- **Certificates (D263):** images zoom; PDFs open in an in-app pdf.js viewer (page back and forward, zoom, fit to width) and nothing is saved to the PC.
- **Location (D264):** a manager pastes a Google Maps link or coordinates or clicks an OpenStreetMap map inside the app (tiles fetched by the main process, "© OpenStreetMap contributors" credit, "Check in Maps" link); short share links are refused with a hint. A pasted place link keeps its place reference, so the branch page's Google Maps button opens the gym's place rather than a bare pin (D266); a map click or typed coordinates clear it.
- **Remote images (D265):** staff photos, backgrounds, gallery pictures and certificate files reach the renderer through the main process as data URLs or bytes; an expired signed link re-reads its card or branch once per minute, never in a loop.

## Native Android plan 1 (plan 26) — D253, D267–D272

Draft: layout and wording are proposals. Built in `apps/android` (Kotlin, Jetpack Compose, Material 3 with the D143/D144 tokens; package `dev.omni.pilot`, `.dev` on debug), to the [Android foundation plan](superpowers/plans/2026-10-29-android-foundation.md). Foundation only; the Expo app was the fallback until D296 retired it.

- **Layers:** `api` (OkHttp client with idempotency keys and expected versions, hand-written `Endpoints`, generated `api/model`), `auth` (supabase-kt behind `AuthGateway`, PKCE, encrypted session store, Credential Manager Google sign-in), `gate` (sign-in, phone, pending, desk and form-of-address routing from `GET /me`), `onboarding`, `shell` (five tabs, theme and language prefs), `account`, `strings`, `push` and `inbox`.
- **Sign-in (D269, D272):** email and password or Google; a recovery or confirmation link returns through `omnipilot://reset-password` and `omnipilot://confirm`. Links are PKCE only: the app exchanges `?code=` and never adopts tokens carried in a link (session fixation); a failed recovery link keeps the new-password screen with `resetPassword.linkInvalid`. Then the WhatsApp phone step, pending, desk and form-of-address screens as in the retired Expo app (D296). `/me/preferences` is `PATCH` (`patchPreferences`).
- **Shell:** five tabs; Appointments and Branch show `tabs.comingSoon`. Account has theme (light, dark, system), live Hebrew/English with the RTL/LTR flip, role chips and sign-out.
- **Push and inbox (D268):** the app registers an FCM registration token (transport `fcm`); messages are data-only and the app builds the notification on the `notices` channel with private lock-screen visibility. The inbox tab pages 30 at a time with mark-read; the detail view has no target buttons yet.
- **Generated files (never edit; the Android gate checks all three):** `packages/api-contract/openapi.json` from the Zod contract (`npx -y pnpm@12.4.1 openapi:generate`; routes come from `packages/api-contract/src/openapi/manifest.ts`); Kotlin models in `api/model/` (`npx -y pnpm@12.4.1 openapi:kotlin`, the custom emitter `scripts/openapi/kotlin.mjs`; openapi-generator was rejected because its Kotlin target emits an empty class for enum-or-string unions); Kotlin strings (`npx -y pnpm@12.4.1 strings:kotlin`). The Android gate is `bash scripts/android-gate.sh` (unit tests, lint, debug APK, three drift checks); `GATE_ANDROID=1 bash scripts/gate.sh` adds it to the full gate.
- **Placeholders:** the Appointments and Branch tabs and the inbox target buttons; no release build, signing or store listing.
- **Open with the user:** Firebase values for the build (`OMNI_FIREBASE_PROJECT_ID`, `OMNI_FIREBASE_APP_ID`, `OMNI_FIREBASE_API_KEY`, `OMNI_FIREBASE_SENDER_ID`) and the worker (`FCM_PROJECT_ID`, `FCM_SERVICE_ACCOUNT_JSON_B64`); Google OAuth client ids (`OMNI_GOOGLE_WEB_CLIENT_ID`, plus an Android client per package and SHA-1); Supabase staging and production redirect URLs (LAUNCH_READINESS O21); Hebrew review of the eight new keys (`resetPassword.title/field/submit/done/linkInvalid`, `signIn.confirmed`, `tabs.comingSoon`, `inbox.notificationsOff`).
- **Next:** native Android plan 2: appointments tab (calendar, booking, appointment detail) and branch tab.

## Requests and free workouts, plan 34 — D325-D327, D278, D292, D301, D308, D311-D314

Draft: layout and wording are proposals. Built on both clients over the same `/api/v1` credit-request routes; the clients read only the acting role's `role_permissions` entry from `/me` (a missing list means no permission).

- **Where:** on Windows, Requests is its own sidebar section shown by permission, with a badge counting the open requests the acting role may decide (the desk stays Home-only for receptionists and managers until plan 36). On Android it is a section on Home with the same count in its header. A role holding none of the four request permissions sees no section and makes no call.
- **List:** open requests oldest first, each with its age in whole Asia/Jerusalem days (today, yesterday, {n} days), then "Recent decisions" (approved and rejected, newest decision first, at most 20, read-only). Withdrawn requests are not listed.
- **Decision window (D278):** centred. Approve and reject take an optional note of at most 500 characters; approving a free workout also takes an optional expiry ("no expiry" checked by default, a past date refused on the client). Approve and reject never show on the viewer's own request (D313); Withdraw shows only on their own open request, in the role it was filed in (D314). `REQUEST_CLOSED` turns Confirm off and reloads the list; `VERSION_CONFLICT` reloads and takes the new version.
- **Notice (D327):** the inbox detail of a `credit_request` notice has an "open request" action that reads `GET B/credit-requests/{id}`; a decided request is read-only, and one hidden from the acting role or in another branch shows "not available". On Android a push about a credit request opens the request directly, as an appointment push opens the appointment.
- **Free workout on the member page (D308):** a role with `credits.grant_free_workout` gives one (kind, required reason, optional expiry), then a centred confirmation window names the member, or both partners for couples, before anything is sent. A role with only `credits.request_free_workout` asks: the same form without expiry, sent by its own button with no second window. Couples is offered only while the member has a live partner; neither action needs the member to be active or to have a trainer.
- **Cancel (D292, D301, D311, D312):** for a trainer-provider session funded by a package, a role without `credits.cancel_no_charge` but holding `credits.request_no_charge` sees an "ask to return the workout" switch, off by default; on, the cancel's own required reason becomes the request's reason and the session is cancelled with the workout kept until a decider approves. Every other cancel is unchanged.
- **Rulings and Hebrew:** Claude's rulings are in DECISIONS.md "Plan 34 rulings". New Hebrew is listed in the WORKLOG for the user's later review (D319).

## Sales and purchase history, plan 35 — D328-D331, D278, D294, D295, D300, D302, D310

Draft: layout and wording are proposals. Built on both clients over the plan 31 routes (`GET/POST B/price-list`, `PATCH B/price-list/{id}`, `POST B/price-list/{id}/retire`, `GET B/members/{id}/purchases`, `GET B/reports/monthly`); the clients read only the acting role's `role_permissions` entry from `/me` (a missing list means no permission), and the gates live in `@omni/client-core/sales` with an Android port.

- **Where (D328):** on Windows, Sales is its own sidebar section; on Android it is a card on Home. It shows to a role holding `price_list.read` (or `edit`) or `reports.branch_totals`, so consultants and receptionists see the price list only. It has two tabs, Monthly totals (manager family) and Price list; each tab shows only to a role that may see it, and a role with neither sees no section and makes no call.
- **Monthly totals (D330):** the last 12 months, newest first, with a total row. Columns: month, personal packages and amount, couples packages and amount, free workouts (personal plus couples as one number). A from/to month stepper changes the range up to 24 months (the server's limit); a start after the end or a range over 24 months is refused with a message before sending. On Android a range change drops the old range's rows while the new range loads, so a failed read never shows another range's months.
- **Price list:** read-only unless `price_list.edit`. Entries show kind, pack size, level and the NIS price. Holders of `price_list.edit` see Add entry, and Change price and Remove on each row.
- **Price windows (D331, D278):** centred windows on both apps. Add takes kind, pack size, level and price; Change takes the new price (the field starts blank); Remove takes only the reason. Each takes a required reason. Continue opens a confirmation step that shows the change before anything is sent: "{item} will be added at {price}", "the price changes from {old} to {new}; sales already made keep their price", or "{item} will no longer be sold". The price must be above 0 and up to 1,000,000 ₪, with its own message, not the add-package one. Add refuses a live combination in the form before sending ("Already on the list"); the server's `PRICE_TAKEN` stays the final guard and returns the window to the form. On `VERSION_CONFLICT` (a change or removal) the window reads the list again, shows the other person's new price and asks again; it never re-sends silently. A retired or missing entry (`PRICE_RETIRED`, `NOT_FOUND`) reads the list again and tells the person the entry is no longer on it.
- **Member page purchases (D329):** a Purchases section with the totals (packages and workouts, personal and couples apart, and the NIS amount) and a free-workout line, then a Purchase history button: a centred window on Windows and its own screen on Android, newest first, each row with kind, who sold or gave it, the reason of a free workout, the couple partner and an "imported" tag for rows that came from the previous system. Without `history.read_amounts` no amount appears anywhere. A `FORBIDDEN` answer (a trainer opening a member who is not their trainee) shows nothing: no section, no button, no banner. The desktop cache is keyed per acting role, so a role switch never shows what the previous role read.
- **Amounts:** shown as ILS currency in the app's language (`he-IL`, `en-IL`) with agorot only when a price has them (₪1,080 and ₪1,080.50), each app formatting with its own platform library.
- **Rulings and Hebrew:** Claude's rulings are in DECISIONS.md "Plan 35 rulings". New Hebrew is listed in the WORKLOG for the user's later review (D319).

## Responsive, RTL and accessibility design requirements proposed for review

- Use desktop space for multi-column calendars/tables and split detail views. On phones, default to single-column lists/day views, full-screen forms and explicit week/day controls. Large roster grids may offer scrolling as an alternate view, but basic editing must not require it.
- Keep explicit create/edit/move controls alongside any optional drag/drop. Destructive actions need clear record context and confirmation; exact copy is a design choice. Avoid mixing “published” and “saved draft” success states.
- D149: sign-up asks members and staff their preferred Hebrew form of address; strings need masculine and feminine variants selected from the profile. Staff-facing text about a member uses the member’s setting, while direct address to the viewer uses the viewer’s. Do not infer the setting from a name or role. D152 confirms prefer-not-to-say with slash forms (`פנה/י`) and self-service Account editing for members and staff; unknown imported profiles need a confirmed fallback. Cover forms, errors, inbox/push and prepared WhatsApp copy without sharing one rendered recipient’s text with another.
- D150/D151: managers maintain regular branch hours and per-date special hours/closures on phone and Windows Electron. Preserve Saturday’s split windows and Asia/Jerusalem dates. Provider defaults shrink to special hours; preserve existing bookings for staff review. D153 blocks booking, moving and hand-off outside effective hours/closed dates for every role, including managers; a manager first changes that date's hours. D154 retains and flags affected appointments for providers/managers to move or cancel, with no automatic cancellation/refund; removed time is no longer bookable. Member hours display/popup and broadcasts remain deferred.
- Hebrew RTL applies to navigation, form alignment and reading order. Isolate email, phone numbers, times, numerical counts and mixed-script titles so they remain readable. English LTR switches layout direction deliberately. Dates show the actual branch-local day; capacity shows unambiguous enrolled and total labels in both languages.
- Class colors and appointment-type colors do not replace text/status icons. Support keyboard navigation, visible focus, readable contrast, large text and labeled touch targets. Popups/sheets need sensible focus and Close controls. The hours fade has explicit This week/Next week controls, pause/reduced-motion behavior and readable dated headings.
- The earlier greyed-out past-day requirement was withdrawn by the user (D087). No replacement styling chosen. Keep readable records and Asia/Jerusalem dates; past-date editing follows explicit permissions, not color.
- Present loading, empty, validation failure, permission loss, offline/stale data and retry states. Proposed: show cached reads with freshness information and require a server-confirmed result for mutations; do not show offline class signup, shift publication or appointment saving as completed.
- D236: every pop-up opens as a window centred on the screen, never a bottom pane. D237: the audience is technophobic, so favour plain words over icons alone, large tap targets, few steps, clear confirmation and feedback after each action and no dead ends. A UX pass over the built screens is proposed, not scheduled.
- Clear private cached staff/member data on logout/account changes and permission revocation; never reuse another workspace's private cached records merely because its navigation is hidden.
- Guard unsaved changes during navigation and handle stale-version edits. Long lists/rosters need searching/pagination without losing branch/date context. Refresh capacity/status and drafts when returning from background or WhatsApp.

## Shared frontend foundation — proposal

Share booking domain, API client, Hebrew strings, contracts, validation and semantic tokens between mobile and pilot Windows Electron (D145). Use native controls and Electron renderer controls suited to their platforms; earlier public web controls revised by D146; sharing domain logic does not require identical rendered widgets. Neither frontend owns capacity, deadline, membership or staff-scope authority. Both consume the same authorized current state and permissions.

D145 selects Windows Electron for pilot staff; other framework/runtime choices remain proposals, not approved implementation. One phone app with role switching versus separate distributions, safe account-linking mechanics, exact navigation names, typography/type-color palette, portrait/landscape/tablet behavior, popup triggers, announcement language fallback and final mutation/override policies remain open.

## Staff management and permission gates, plan 36 — D332-D336, D137, D252, D278, D287, D297, D298, D307, D325

Draft: layout and wording are proposals. Built on both clients over the plan 30 routes (`GET/POST B/staff`, `POST B/staff/{id}/roles`, `POST B/staff/{id}/deactivate`); the rules live in `@omni/client-core/staff`, with a case-for-case Kotlin port (`staff/StaffRules.kt`).

- **Where (D332):** on Windows, Staff is a sidebar section after Sales; on Android it is a card on Home. It shows to a role holding `staff.admin` (branch, vice and area manager and the CEO).
- **List:** staff number, name ("(you)" on the own row), role labels, "Not signed in yet" for an invited person, and the phone. Change roles shows unless the row holds a role ranked above the acting role; Remove from branch shows only when every role of the row is one the acting role may grant, and never on the own row.
- **Windows (D333, D334, D278):** Add takes the name, the phone (`050-1234567` becomes `+972501234567`), an optional form of address and the roles as chips; Change roles shows the person's roles as chips (a held role the acting role may not grant is locked); Remove takes only the reason. Change and Remove need a reason. Continue opens a confirmation that lists the person and roles, or the roles added and removed, before anything is sent. A conflict returns to the form with the other manager's roles.
- **Grantable roles (D297, D333):** only roles the acting role may grant are offered; the branch manager role only to the area manager and the CEO; area manager and CEO never.
- **Role labels:** labels about another person use the neutral slash form (מאמן/ת), because a staff row carries no form of address.
- **Gates by permission (D335):** every Windows and Android control that checked a role name now follows the acting role's `role_permissions`. Only the relational trainer and consultant scoping stays on role, plus the staff-card viewer (manager family, as on the server). A guard test on each app fails on a new role-name comparison. The new roles get what the server allows: vice manager, area manager and CEO get the desk and branch editing; the fitness manager gets hand-off and moving a started appointment, but not the desk or branch editing.
- **Idle sign-out minutes (D336):** on Windows, anyone holding a manager-family role at any branch may change them.
- **Rulings and Hebrew:** Claude's rulings are in DECISIONS.md "Plan 36 rulings". New Hebrew is listed in the WORKLOG for the user's later review (D319).

## Native Android Branch tab, plan 37 — D338, D207, D208, D231-D233

Draft: layout and wording are proposals. Built in `apps/android` to the [plan 37 plan](superpowers/plans/2026-11-04-android-branch-tab.md), read-only (D338): nothing on the Branch tab edits or uploads; plan 37b adds the editors, uploads and the map pin (D339, D340). It reads the same `/api/v1` routes as Windows: the public branch read, `GET B/team` and `GET B/staff/{id}/card`.

- **Public page (D208, D231, D232):** "Branch details and opening hours" on the sign-in and pending screens opens the pilot branch's page without signing in: background, name and address, this week's hours Sunday to Saturday with today marked in words ("Today") and special dates marked ("Special hours"), the reception, customer-service and WhatsApp buttons, Google Maps and Waze (no Apple Maps on Android), and the gallery. No team. Back (the button or the system gesture) returns.
- **Branch tab:** the same page plus the team: trainers and consultants by name, with photo (or initials) and the role word (`team.role.*`, as on Windows). A row opens the staff card.
- **Staff card (D207):** background, round photo, name and role word, bio, a phone row with Call and WhatsApp when the person shows it, links (Instagram and the like open in their app; the website's address shows with a Copy button and is never opened), and certificate tiles. The card's owner and the manager family see "Hidden" badges from the server's flags; members never receive hidden items.
- **Viewers (D233 for Android, D277):** gallery and certificate pictures open full screen over the tab with Previous/Next, swiping in reading order (right goes forward in Hebrew), pinch zoom from 1x to 4x clipped to the picture area (swiping is off while zoomed), Close or Back. A picture that cannot load says so (`viewer.loadFailed`). PDF certificates render with the platform `PdfRenderer` (Windows keeps pdf.js): page n of m, Previous/Next page, zoom 50% to 400% and Fit; the file lives only in `cache/pdf-view/` while the viewer is open, and a damaged, password-protected, oversized or too-large-to-draw file shows `certificate.pdfUnreadable`. While a viewer is open, the page behind it is hidden from TalkBack.
- **Pictures:** signed links live 15 minutes; a failed picture asks its screen to read again at most once a minute, and the picture cache is in memory only, cleared on sign-out. Debug builds reach local Storage through `adb reverse tcp:54321 tcp:54321` (README).
- **Rulings and Hebrew:** Claude's rulings are in DECISIONS.md "Plan 37 rulings"; the execution and review rulings, the walkthrough and the new Hebrew are in the WORKLOG entry.

## Native Android Branch editors, plan 37b — D338-D340, D342-D344, D207, D208, D229, D231

Draft: layout and wording are proposals. Built in `apps/android` to the [plan 37b plan](superpowers/plans/2026-11-04-android-branch-edit.md): staff edit on Android what the Windows Branch section edits, through the same `/api/v1` write routes (plan 16), now OpenAPI operations so the Kotlin models are generated. A new matrix permission, `cards.manage`, held by the whole manager family, gates managing other people's cards (D335; Windows keeps the same set by role).

- **Entry points (D344):** a trainer or consultant opens their own card from their row in the team list; the card's top bar has Edit for the owner and for `cards.manage`, and Manage visibility for `cards.manage`. Holders of `branch.hours_and_info` get three buttons on the Branch tab: branch information, gallery and location. Editors are full screens (D277); rename, remove and remove-pin are dialogs.
- **Card editor (D207, D229, D231):** photo, background, bio with its counter, the phone switch, one field per social network plus the website, and the certificates. Certificates are added (picture or PDF, with a name), renamed, moved and removed (with confirmation) at once, without the editor's Save. A manager editing someone else's card writes one reason that covers the save and every certificate action, and may only turn a shown phone off; only the owner turns it on. An owner acting in a role other than trainer or consultant edits text only (`cardEdit.mediaNeedsRole`).
- **Visibility (D207):** `cards.manage` hides or shows the card, its photo, its background or one certificate, each with the state word beside it as on Windows, with a reason.
- **Pictures (D340, D342):** the system photo picker or the camera (no camera or media permission), then the app's own crop screen in the shape the picture is shown in: square for the card photo and gallery photos, 12:5 for backgrounds (the phone hero); "Use the whole picture" skips it. Certificates are never cropped, and PDFs come from the system file picker. Files are prepared on the device as on Windows (JPEG on white, size caps, EXIF orientation applied, metadata dropped) and uploaded through signed Storage links: card and branch pictures on Save, a certificate when it is added.
- **Branch information and gallery (D208, D231):** addresses, the reception, customer-service and WhatsApp phones (normalized; an unreadable number says so) and the background; the gallery of up to 8 photos, reordered and removed in one list sent whole. When the branch read could not sign every picture, the picture controls are locked (`branch.mediaUnavailable`) and nothing is dropped.
- **Location (D339, D343, D264, D266):** paste a Google Maps link or "lat, lng" (a Kotlin port of the Windows parser; short links are refused), type the coordinates, or move the pin on a Google map. The map shows only when the build has a key (`OMNI_GOOGLE_MAPS_API_KEY` at build time, empty by default) and the device has Google Play services; otherwise the fields alone set the pin. A typed or moved pin drops the Google place. Only the digits 0-9 are read.
- **Conflicts:** a version conflict re-reads the branch or card and keeps the draft; a reload while the draft has changes keeps the version it started from, so the next Save meets the conflict instead of overwriting another manager's change.
- **Rulings and Hebrew:** Claude's rulings are in DECISIONS.md "Plan 37b rulings"; the execution and review rulings, the walkthrough and the nine new Hebrew strings are in the WORKLOG entry.

## Review outcome and readiness

Resolved this review: full staff/manager workflows on desktop and phone; member lists plus assigned-trainer self-booking under D101–D102; employee app workspace; one clear role/channel map. Older web-only/customer-only lead sketches are superseded and current documents are reconciled. Hours/announcements remain deferred roadmap proposals; their earlier member web presentation is revised by D146. One role-aware phone app remains a proposal.

Before implementation, walk through representative member/staff/teacher/manager scenarios on desktop and phone wireframes using synthetic data, including keyboard/RTL/reduced-motion behavior, permission denial, stale data and conflict recovery. Written plans and future visual mockups do not count as tested application flows. Pilot building is authorized under subsystem plans (D155–D156); cloud provisioning/purchasing remain unauthorized.


## Additional planning references

Common branch-information menu proposal: small destination map, supplied address, Google Maps/Apple Maps/Waze links and member WhatsApp contact; see [BRANCH_INFORMATION.md](BRANCH_INFORMATION.md). Common-info pilot placement remains open; pending and appointment-detail WhatsApp actions are already required by D093/D104. Use Hebrew-first labels with text beside icons and external-app/browser fallbacks. Member-initiated WhatsApp contact is distinct from staff reminder actions.

Existing component/icon/font assets are compared in [UI_LIBRARIES_AND_ASSETS.md](research/UI_LIBRARIES_AND_ASSETS.md); D194 chose in-house React Native components with Expo Router for the Expo phone app, now retired (D296); the native phone apps use the D143/D144 tokens in Jetpack Compose and SwiftUI; the desktop component stack is not chosen. Future workout-manager and weekly-layout screens are documented in [research](research/README.md), outside the appointment-only pilot. Do not add a full-program generator to the explicitly requested layout suggestion.

## D117–D128 pilot screen and release additions

Whole-branch rollout includes all staff and package-holding members from day one, on public App Store and Google Play plus staff-only Windows Electron (D145; public web revised by D146), under the user's own business accounts (D118–D120). Distribution is settled; one role-aware app versus separate role distributions remains a design proposal. Twilio Verify via Supabase's native adapter is the planning route, with 019/Inforu quotes in parallel and Send SMS hook switch path (D117); native/passkey fit still needs proof.

- **Import operator process (D121/D140):** no in-app upload/import screen on desktop or phone. Developer/Claude runs one atomic template batch after validation and manager review/approval of the report before go-live. Post-launch corrections use authorized manual member/package/staff forms. Exact report approval capture, mapping/cutover/re-import and retention safeguards remain open.
- **Consultant meeting change (D122):** receptionist, manager or that meeting's consultant reviews old/new time or cancellation -> confirms -> saves -> member notified. Members remain unable to move/cancel.
- **Member overlap (D123):** warn the booker about different-provider overlaps and require confirmation; provider conflict stays a blocking error. D130 rejects member self-booking overlap with an explanation, without a confirmation bypass.
- **Trainer reassignment (D124):** consultant/manager selects new trainer, sees existing old-trainer sessions remain, saves and both trainers are notified. Do not imply future sessions moved automatically.
- **Availability (D125–D126):** show Friday 12:00 lock/publication and Wednesday 18:00 reminder in Asia/Jerusalem. D183: consultant weeks lock nine days before they start (still Friday 12:00); there is no cycle anchor.
- **Reminders/expiry (D127–D128):** omit quiet-hours-held reminders arriving at/after appointment start; show trainer expired-package state while keeping existing sessions. New bookings remain blocked on expiry; session-start expiry date is inclusive in Asia/Jerusalem (D135).

These are documented journeys and operator import controls, not implemented screens or readiness approval.

## D129–D140 planning authority

For pilot booking, credits, availability, staff administration and import, read [pilot rules](pilot/README.md) and [model/API questions](pilot/DATA_MODEL_AND_API.md#8-decision-questions-resolved-partial-and-open). Staff may book drafts but cannot remove booked time; members reject overlaps; inclusive expiry, funding-preserving moves and confirmed trainer hand-off apply. Managers administer multiple staff roles. Import is an operator-run atomic batch with manager validation-report approval; no in-app import screen. D183 replaces D147's consultant anchor with weekly-ahead periods; D148 confirms older-purchase tie-break and refund-to-source; D150/D151 confirm branch hours as maximum slots and manager-maintained dated exceptions. D152 confirms slash fallback and self-service Account editing; D153 blocks appointments outside effective branch hours for every role; D154 retains and flags existing out-of-hours bookings for providers/managers without automatic cancellation/refund. Remaining gaps are listed there. Pilot building is authorized under subsystem plans (D155–D156); cloud provisioning/purchasing remain unauthorized.
