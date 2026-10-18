# Staff and member experience — current planning requirements

October 11, 2026. Explicit user requirements unless marked proposal/open. Planning only; no application or messaging integration has been built. D090–D107 now control pilot access and appointments; D102 supersedes the earlier staff-only trainer-session rule. Broader class/shift/content flows below remain later roadmap.

## Pilot identity and presentation

Pilot branch: **Gold's Gym Landmark TLV, Israel, near Sarona Market**, as identified by the user. Exact address, hours, holidays, existing member system, staff assignments and class capacities still need branch input; this note does not claim external verification.

**Hebrew is the default frontend language, English is the secondary option.** Plan Hebrew RTL and English LTR across customer and company views, language switching, translated system copy, date/time formatting and mixed-direction contact fields. Store schedules in Asia/Jerusalem independently of the selected language. User-entered class/service titles need a bilingual-content policy; do not assume they translate automatically.

The user supplied the logo below and explicitly requested its use. Preserve the supplied raster unchanged. Proposed pilot visual direction: black/yellow branding, readable surfaces and restrained accents; appointment types retain their distinct color identities. The global platform's final brand remains undecided.

![User-supplied Gold's Gym logo](assets/golds-gym-logo-user-supplied.png)

Source: user attachment codex-clipboard-794ba60d-1842-4665-9d39-72884189b461.png, October 11, 2026. This is the supplied logo, not a newly drawn or modified mark. Do not infer that it supplies official typography, a full brand guide or production artwork specifications.

## Current pilot appointment rules — D090–D107

Roles: trainer, consultant, receptionist, manager; “provider” means trainer or consultant (D090). Managers maintain bilingual type names, colors and default durations; staff may change one appointment's duration (D099).

Receptionists/managers book consultant meetings in consultant open availability (D100). Consultants record purchased workout counts and assign a trainer on the first-ever package or single workout (D101). Each trainer session uses one workout; booking stops at zero unless a manager overrides. This is a count record, not billing/POS or full workout management.

Active members self-book only their assigned trainer's open slots, within published periods and at least the manager-set hours ahead (D102, superseding D044 for trainer sessions). Staff are exempt from that minimum. Trainers book/move/delete their own trainees' sessions; consultants may book trainer sessions; receptionists do not handle trainer sessions; managers can do everything within authorized scope (D103). No new booking for inactive members by any actor until reactivated (D098).

Members cannot move/cancel. Details offer “Message your trainer”: trainer WhatsApp if the trainer opts in, otherwise branch WhatsApp; consultant meetings use branch WhatsApp (D104). Trainer delete requires confirmation asking whether to return the workout, default yes, with the choice audited (D105). Cancelled appointments remain visible as cancelled; past appointments move to history without attendance/no-show tracking (D107).

Trainers/consultants set default availability and period adjustments: weekly for trainers, two-weekly for consultants. Period changes lock two days before the period starts; only open availability is bookable, with no double-booking (D106). This is pilot booking availability, distinct from deferred employee availability/shift publishing. Exact period start day and lock-boundary interpretation still need specification; no shift constraint is inferred.

Company users have a scoped calendar with type colors/labels; members have their own upcoming/history list and assigned-trainer booking. Successful appointment creation/move/delete generates member notices, with transactional audit/outbox; delivery failure does not undo the booking. Timed reminders remain required.

```text
MEMBER PHONE / WEB
My appointments -> upcoming/history -> detail -> Message your trainer / branch
Book trainer -> credit + assigned trainer -> published open slots -> review -> confirm

STAFF PHONE / WEB
Role-scoped calendar -> member -> authorized appointment action -> current version -> save
Trainer delete -> return workout? (default yes) -> confirm -> audited cancellation
Provider -> default availability -> dated weekly/two-weekly period -> edit before lock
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

Confirmed direction: staff can send reminders through WhatsApp Business API; for testing, opening WhatsApp with a prepared message for manual sending is acceptable. Neither mode is integrated yet. Prefer the manual mode for pilot testing until the production sender, provider, account configuration and applicable messaging requirements are researched and chosen. No actual message has been sent.

In manual mode, the authorized staff member opens a prepared message and reviews/sends it in WhatsApp. Opening the link proves neither sending nor delivery; record preparation/opening only. The participant's destination phone number is exposed through the action even if its visual display is masked, so authorize contact access explicitly. Missing/unusable phone numbers disable the action with a clear explanation; do not fabricate one. Signup identity, verified admission phone and WhatsApp contact destination are distinct facts; they do not establish active membership or future class eligibility.

Production mode needs a delivery adapter, recipient/contact authorization, sender identity, current provider rules, message/template and consent requirements, costs, retry/idempotency policy and receipt handling researched before implementation. No supplier, API pricing or template eligibility is claimed here. Decide whether WhatsApp supplements app reminders and how repeated manual clicks are handled. The roster icon requests a reminder for that participant; bulk messaging has not been requested.

## Next consequential choices

Resolve package expiry, trainer reassignment beyond managers, exact minimum-notice hours/period start day, remaining consultant-meeting move/delete grants and real type durations/buffers; actual class capacities and change/cancellation policies; member-data source and pilot class eligibility; authorized contact access and message wording; reminder timing; branch hours; bilingual title handling; recovery targets and infrastructure selection. The user controls readiness to build.

## Employee app workspace added

The later user request adds an employee-only app workspace for availability and weekly work shifts; it is distinct from member appointments/classes. [Employee scheduling](EMPLOYEE_SCHEDULING.md) defines manager deadlines, roster publishing, shift-recipient notifications and department-limited colleague visibility. This supersedes treating all staff functions as web-only. Pilot booking now follows D100–D103, including assigned-trainer member self-booking. Staff login follows D096; employee shift grants remain separate; full staff/manager workflow parity on desktop web and phone app is confirmed.


## Member gym hours and announcements added

Members can view manager-maintained gym opening hours accounting for Israeli holidays/special dates, plus in-app holiday-hours and general manager announcements. The user's popup idea shows this week and fades in next week. [Current hours/broadcast draft](OPENING_HOURS_AND_ANNOUNCEMENTS.md) separates structured hours from free text and proposes accessible controls. Hours edits flag appointment/class conflicts for staff review; no automatic cancellation. This is an operational-content addition, not activation of deferred gym advertisements.


## Latest first-pilot filter

This document preserves broader member/staff gym requirements. The latest [first pilot](pilot/README.md) is individual appointments and notifications only: role-scoped bookings, member assigned-trainer self-booking/lists/history, workout-count/trainer assignment, provider availability and verified-phone admission (D090–D107). Class rosters, shifts, hours/notices and gate are outside it. Refer to [pilot research](pilot/RESEARCH.md) before treating later navigation as a first-pilot task.
