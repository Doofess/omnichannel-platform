# Staff and member experience — current planning requirements

October 11, 2026. Explicit user requirements unless marked proposal/open. Pilot building is authorized under subsystem plans (D155); no application or messaging integration has been built. D090–D128 now control pilot access and appointments; D102 supersedes the earlier staff-only trainer-session rule. Broader class/shift/content flows below remain later roadmap.

## Pilot identity and presentation

Pilot branch: **Gold's Gym Landmark TLV, Israel, near Sarona Market**, as identified by the user. The user supplied the address/contact in [branch information](BRANCH_INFORMATION.md) and regular hours in D150: Sun–Thu 06:00–23:00, Fri 07:00–17:00, Sat 08:00–13:00 and 17:00–22:00 (Asia/Jerusalem). Managers maintain regular and per-date special hours/closures for Israeli holidays and other dates; defaults shrink on special dates (D151). The current system is the source of the D121 import; exact export/mapping, staff assignments, special-date values and later class capacities still need branch input. These are user facts, not external verification.

**Hebrew is the default frontend language, English is the secondary option.** D149: masculine/feminine copy follows the person's profile form of address, and text staff see about a member uses the member’s. Since D464 nobody chooses it: the first-sign-in details form asks for gender, and the form follows it (male masculine, female feminine, other and prefer-not-to-say the slash form of D152). Plan Hebrew RTL and English LTR across customer and company views, language switching, translated system copy, date/time formatting and mixed-direction contact fields. Store schedules in Asia/Jerusalem independently of the selected language. User-entered class/service titles need a bilingual-content policy; do not assume they translate automatically.

The user supplied the logo below and explicitly requested its use. Preserve the supplied raster unchanged. D143 (Gold's theme since D370) confirms mostly white surfaces with black and yellow accents, replacing the proposed black/yellow direction; yellow is never text on white. D144 dark mode swaps white and black, retains yellow and follows the device, with an Account light/dark/system switch. Exact tokens await contrast checks; appointment types retain distinct colors and text labels. The global platform's final brand remains undecided.

![User-supplied Gold's Gym logo](assets/golds-gym-logo-user-supplied.png)

Source: user attachment codex-clipboard-794ba60d-1842-4665-9d39-72884189b461.png, October 11, 2026. This is the supplied logo, not a newly drawn or modified mark. Do not infer that it supplies official typography, a full brand guide or production artwork specifications.

## Current pilot appointment rules — D090–D128

Roles: trainer, consultant, receptionist, manager; “provider” means trainer or consultant (D090). Managers maintain bilingual type names, colors and default durations; staff may change one appointment's duration (D099).

Receptionists/managers book consultant meetings in consultant open availability (D100). Receptionists, managers and the meeting's consultant may move/cancel with confirmation and member notification (D122). Consultants record purchased workout counts and assign a trainer on the first-ever package or single workout (D101). Each trainer session uses one workout; booking stops at zero unless a manager overrides. This is a count record, not billing/POS or full workout management. Consultants may set an optional expiry date per package; expiry blocks new bookings and managers may extend expiry (D115/D128). Already-booked sessions after expiry remain; the trainer sees that the package is expired. Expiry is inclusive for session start on that Asia/Jerusalem date (D135); D138 moves preserve original funding.

Active members self-book only their assigned trainer's open slots, within published periods and at least the trainer-set 6–36 h ahead, changeable only by that trainer (D102/D114, superseding D044 for trainer sessions). Staff are exempt from that minimum. Trainers book/move/delete their own trainees' sessions; consultants may book trainer sessions; receptionists do not handle trainer sessions; managers can do everything within authorized scope (D103). No new booking for inactive members by any actor until reactivated (D098).

Members cannot move/cancel. Details offer “Message your trainer”: trainer WhatsApp if the trainer opts in, otherwise branch WhatsApp; consultant meetings use branch WhatsApp (D104). Trainer delete requires confirmation asking whether to return the workout, default yes, with the choice audited (D105). Cancelled appointments remain visible as cancelled; past appointments move to history without attendance/no-show tracking (D107).

Trainers/consultants set default availability and period adjustments: weekly for trainers, weekly but two weeks ahead for consultants (D183). Only open availability is bookable, with provider double-booking blocked (D106). Weekly trainer and weekly-ahead consultant periods start Sunday in Asia/Jerusalem; availability locks and automatically publishes Friday 12:00 before that Sunday (D106/D112–D113/D125). Staff may enter future availability ahead of time. D183 replaces the consultant two-week cycle: each consultant week (Sunday to Saturday) locks and publishes nine days before it starts, so members see about two weeks of consultant times. This is pilot booking availability, distinct from deferred employee availability/shift publishing. No shift constraint is inferred.

Company users have a calendar scoped by acting role (D380: trainers see only their own appointments, consultants all consultants' and trainers', receptionists all consultant meetings, managers everything) with type colors/labels; members have their own upcoming/history list and assigned-trainer booking. Members receive reminders 24 h and 2 h before an appointment; offsets already passed at booking are skipped (D108). Reminders due 22:00–07:00 Asia/Jerusalem wait until 07:00; drop a held reminder if it would arrive at or after the appointment start (D109/D127). Staff-caused change notices are immediate. Use push plus an in-app notification inbox; SMS is only for sign-in codes (D110). Notify members when staff book/move/delete and at 1 workout left and 0; notify trainers when trainees self-book, and trainers/consultants before their availability lock (D111). On automatic publication, notify assigned trainees of trainer slots and receptionists of consultant availability (D112). Trainers and consultants receive the pre-lock reminder Wednesday 18:00 Asia/Jerusalem (D126). Notification privacy and remaining expiry/retry behavior still need specification. Transactional audit/outbox keeps delivery failure independent of booking success.

```text
MEMBER PHONE / WEB
My appointments -> upcoming/history -> detail -> Message your trainer / branch
Book trainer -> credit + assigned trainer -> published open slots -> review -> confirm

STAFF PHONE / WEB
Role-scoped calendar -> member -> authorized appointment action -> current version -> save
Trainer delete before start has passed -> package-funded: return workout? (default yes); override-funded: reverse override, no workout added -> confirm -> audited cancellation
After start has passed -> scoped manager move/cancel only -> audited correction (D141–D142)
Provider -> default availability -> dated weekly period -> edit before lock
Consultant -> member -> purchased workout count -> first-ever trainer assignment
```

## Classes: members enroll, teachers see rosters

Members see a weekly schedule with class name, teacher name, day/time and **enrolled/total capacity**, such as x/x people signed up. They freely sign up to available classes subject to membership eligibility and remaining places. The example x/x is a display format, not a numerical capacity default. Show full/cancelled/changed states explicitly. Class participant names/contact details are not part of the member timetable requirement.

Teachers see their assigned upcoming dated classes, soonest first, and each class's participant list. A participant row has the participant's full name and a WhatsApp reminder icon alongside it. Teachers need roster access for their assigned classes only, with current tenant/branch/assignment checks; instructor reassignment must remove former access. General member-card access is a separate capability.

```text
MEMBER WEEKLY CLASSES
Day -> time | class name | teacher | enrolled/capacity | sign up

TEACHER CLASSES
Soonest upcoming session -> name, day/time, enrolled/capacity
Participants -> full name | WhatsApp reminder action
```

Exact capacities, booking horizon, cancellations, waitlists, attendance and schedule-change handling remain open. Class instructor reservations and finite seat allocation must remain atomic; enrollment does not reserve the instructor a second time.

## WhatsApp reminders: separate modes

In the pilot, trainers have a per-appointment action opening WhatsApp with a prepared reminder to the trainee (D116). Opening is not sending or delivery; no WhatsApp Business API in the pilot. Business API remains a later production direction subject to supplier/account/messaging research. Neither mode is integrated; no actual message has been sent.

In manual mode, the authorized staff member opens a prepared message and reviews/sends it in WhatsApp. Opening the link proves neither sending nor delivery; record preparation/opening only. The participant's destination phone number is exposed through the action even if its visual display is masked, so authorize contact access explicitly. Missing/unusable phone numbers disable the action with a clear explanation; do not fabricate one. Signup identity, verified admission phone and WhatsApp contact destination are distinct facts; they do not establish active membership or future class eligibility.

Production mode needs a delivery adapter, recipient/contact authorization, sender identity, current provider rules, message/template and consent requirements, costs, retry/idempotency policy and receipt handling researched before implementation. No supplier, API pricing or template eligibility is claimed here. Pilot manual WhatsApp supplements D108–D112 app notices; repeated-click handling and message wording remain to specify. The roster icon requests a reminder for that participant; bulk messaging has not been requested.

## Next consequential choices

D183 replaces D147's consultant anchor with weekly-ahead periods; D148 confirms older-purchase ties and source refunds; D150/D151 confirm branch-hour defaults and manager-set dated exceptions. D152 confirms prefer-not-to-say/slash fallback and self-service Account editing. D153 blocks booking, moving and hand-off outside effective branch hours or on closed dates for every role, including managers; a manager first changes that date's hours. D154 retains affected appointments and flags them for the provider and scoped managers to move or cancel, without automatic cancellation/refund. Current hours cap locked/published snapshots and explicit provider replacements, so removed time is no longer bookable. Still settle actual launch date, purchase-order import gaps, real type durations/buffers and remaining field-edit/contact/notification details. D141 resolves manager-only audited moves/cancellations after start; D142 resolves override cancellation without adding a workout. Broader class capacities/eligibility remain later. Pilot building is authorized under subsystem plans (D155–D156); cloud provisioning/purchasing remain unauthorized.

## Employee app workspace added

The later user request adds an employee-only app workspace for availability and weekly work shifts; it is distinct from member appointments/classes. [Employee scheduling](EMPLOYEE_SCHEDULING.md) defines manager deadlines, roster publishing, shift-recipient notifications and department-limited colleague visibility. This supersedes treating all staff functions as web-only. Pilot booking now follows D100–D103, including assigned-trainer member self-booking. Staff login follows D096; employee shift grants remain separate; full staff/manager workflow parity on Windows Electron and iOS/Android app for pilot staff (D145; desktop web revised by D146) is confirmed.


## Member gym hours and announcements added

Members can view manager-maintained gym opening hours accounting for Israeli holidays/special dates, plus in-app holiday-hours and general manager announcements. The user's popup idea shows this week and fades in next week. [Current hours/broadcast draft](OPENING_HOURS_AND_ANNOUNCEMENTS.md) separates structured hours from free text and proposes accessible controls. Hours edits flag appointment/class conflicts for staff review; no automatic cancellation. This is an operational-content addition, not activation of deferred gym advertisements.


## Latest first-pilot filter

This document preserves broader member/staff gym requirements. The latest [first pilot](pilot/README.md) is individual appointments and notifications only: role-scoped bookings, member assigned-trainer self-booking/lists/history, workout-count/trainer assignment, provider availability and verified-phone admission (D090–D128). Class rosters, shifts, hours/notices and gate are outside it. Refer to [pilot research](pilot/RESEARCH.md) before treating later navigation as a first-pilot task.

## Latest pilot onboarding and appointment refinements

D117–D121: plan around Twilio Verify through Supabase's native adapter; request 019/Inforu quotes in parallel and retain the Send SMS hook as the switch path. Whole Landmark TLV branch from day one: all staff and all members with packages. Public App Store and Google Play release, plus staff-only Windows Electron (D145); the earlier public web release is revised by D146. Apple Developer, Google Play, Supabase, SMS supplier and domain belong to the user's own business; the gym is a customer. Import the existing member/phone (E.164)/remaining-workout/package-expiry/trainer-assignment spreadsheet from the gym's current system into a template, validate before launch and let staff fix leftovers manually. No account, import, purchase or release has occurred.

D122–D128: receptionists, managers and the meeting's consultant may move/cancel consultant meetings with confirmation and member notification. Different-provider member overlaps require a warning and booker confirmation; provider overlaps remain blocked. D130 replaces the D123 member assumption: member self-booking overlap is rejected with an explanation; staff retain warn-and-confirm. Consultants and managers may reassign trainers; future sessions with the old trainer remain until changed, and both trainers are notified. Availability locks/auto-publishes Friday 12:00 Asia/Jerusalem before Sunday start; providers are reminded Wednesday 18:00. D183 replaces the consultant two-week cycle: each consultant week (Sunday to Saturday) locks and publishes nine days before it starts, so members see about two weeks of consultant times. Drop quiet-hours-held reminders arriving at/after appointment start. Expiry blocks new bookings only; already-booked sessions after expiry remain and trainers see the expired-package state. Expiry is inclusive for the session start date in Asia/Jerusalem (D135); existing inactive/expired-funded sessions may move retaining original credit (D138).

Import screen/process proposal: template/export -> upload/map -> validate/preview totals and row errors -> authorized confirmation -> reconcile -> manual staff fixes. Exact importer/correction grants and repeat-import behavior remain open; phone registration does not grant staff privileges. Consultant/manager reassignment shows old/new trainer and retained future appointments before save, then notifies both trainers. Trainer appointment detail shows expired-package status without removing an already-booked session. Overlap review identifies the member's conflicting appointments and requires confirmation where D123 is settled. All authorized workflows remain available on desktop and phone.

## Current pilot refinements — D129–D140

Authorized staff may book draft open availability before Friday publication; members wait for published periods. Draft/template edits cannot remove already-booked time (D129). Member self-booking that overlaps another appointment is rejected with an explanation (D130); staff keep D123 warn-and-confirm and provider overlap stays blocked.

Trainer and manager cancellation confirmations ask whether to return credit, default yes, audited (D105/D131). Funding uses the soonest-expiring eligible package, no-expiry last (D132); D148 confirms older purchases first for equal expiry dates (including two no-expiry packages) and every returned workout goes to its source package. Expiry is inclusive for a session starting on the expiry date in Asia/Jerusalem (D135). Moving an existing inactive-member or expired-funded session is allowed, preserving its original credit; if credit return is selected, cancellation returns to the original package even if expired, where it cannot be reused (D138). After an appointment's start time has passed, only a manager within authorized scope may move/cancel it, with the correction audited (D141); other otherwise-authorized staff receive `APPOINTMENT_IN_PAST`. D142 resolves override-funded cancellation: reverse the zero-credit manager override, adding no workout to any package. For package-funded cancellations, D138 returns to the original package only when the D105/D131 return choice is yes; no-return leaves the debit intact and is audited.

A role without the no-charge cancel permission that holds `credits.request_no_charge` (a trainer, in practice) may instead cancel a package-funded trainer session with "ask to return the workout" on; the workout stays used until a manager-family decider approves in the Requests list (plan 34, D292, D301, D311-D314, [Frontend plan](FRONTEND_PLAN.md)).

After reassignment, the old trainer sees only sessions still with them and their own history; new bookings and package details belong to the new trainer (D133). A trainer may hand off one of their sessions to another trainer’s open published slot with confirmation; notify the member and both trainers, and keep assigned trainer unchanged (D136). Managers add/deactivate staff and assign/remove multiple roles per person within scope (D137).

Defaults start at maximum slots and providers trim/edit upcoming periods before lock (D139). D150 confirms maximum slots mean branch opening hours: Sun–Thu 06:00–23:00, Fri 07:00–17:00, Sat 08:00–13:00 and 17:00–22:00, Asia/Jerusalem. Managers maintain regular hours and per-date special hours/closures; provider defaults shrink to the special hours on those dates (D151). D153 blocks booking, moving and hand-off outside effective branch hours or on closed dates for every role, including managers; a manager first changes that date's hours. D154 keeps affected existing appointments and flags them for providers and managers to move or cancel; no automatic cancellation/refund. Removed time is no longer bookable, including locked/published availability and explicit provider replacements. Manager hours maintenance supports pilot booking; member hours display and broadcasts remain deferred. Deliberate provider clearing or a manager-set dated closure may yield empty effective availability (D139/D151); missing configuration is an error. New providers get no special first-availability notice; regular Friday publication notifies usual recipients (D134). D147 confirms the shared launch-Sunday consultant-cycle anchor.

D140: developer/Claude runs a template import as one all-or-nothing batch; a manager reviews and approves its validation report before go-live. There is no in-app import screen; post-launch fixes use authorized manual app actions. Exact mapping, cutover, correction/re-import safeguards and operational approval capture remain planning work. No import, product implementation or readiness approval occurs here.

## First-sign-in details, registration and one phone per kind — D464-D468, D473

Plan: [first-sign-in details](superpowers/plans/2026-11-19-first-sign-in-details.md).

- **Registration by role (D466, revising D094).** Receptionists and the manager family except the fitness manager (branch, vice and area managers, chain admin) register client phones; trainers, consultants and the fitness manager do not. Managers other than the fitness manager (`staff.admin`) register staff phones. A client needs the phone and the client number (D286), a staff member the phone and the roles. Names, gender, birth date and a client's email are optional at registration; a person without a name reads as "ללא שם" ("No name yet") until they give one.
- **The details form (D464, D465).** At first sign-in every person fills a details form before using the app: a client a name in at least one language, gender and birth date (email optional); staff both names, gender, birth date and email, with an optional home address (D505, D507); a photo (required for staff on their first form, optional for members; D505) and optional certificates for staff. It opens filled with what staff or the import recorded. Gender replaces the form-of-address choice. A reopened form only fills empty fields; afterwards a person changes only their photo, email and (staff) home address, and staff with permission change names, gender and birth date (D467). Visibility follows the acting role, as [PERMISSIONS.md](PERMISSIONS.md) lists.
- **A phone is a client's or a staff member's, never both (D473).** The rule holds per organization (ruling 12): a client phone in any branch of an organization collides with a staff phone of that organization, and two organizations never see each other's rows, so one number may be a client at one chain and staff at another. Registering a client with a staff member's phone answers `PHONE_IS_STAFF` (409), registering staff with a client's phone `PHONE_IS_CLIENT` (409), and an import row with a staff member's phone is refused at validation (`staff_phone`). The database enforces it, for the owner and the seeds as well as the API, through the trigger function `app.guard_phone_one_kind()` (see [DATABASE.md](DATABASE.md)). A client who is linked to a partner is not moved (D501): the number is refused with `CLIENT_LINKED_TO_PARTNER`, and the manager first moves or cancels the future couples workouts, removes the link, and then moves the number.
- **Only live records hold a number (ruling 13).** A `revoked` member record and a `disabled` staff row do not block the other kind, so a former staff member can join as a client on the same number. Re-enabling such a record is refused with the same error while a live record of the other kind holds the number.
- **Recovery (D389).** Within one organization a person can no longer hold both records, so the both-records case of the recovery has no case left; its code in `app.account_recover` is unreachable and stays until a later clean-up.
