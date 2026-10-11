# Staff and member experience — current planning requirements

October 11, 2026. Explicit user requirements unless marked proposal/open. Planning only; no application or messaging integration has been built. These later requirements supersede member-created individual appointments and language uncertainty in earlier drafts.

## Pilot identity and presentation

Pilot branch: **Gold's Gym Landmark TLV, Israel, near Sarona Market**, as identified by the user. Exact address, hours, holidays, existing member system, staff assignments and class capacities still need branch input; this note does not claim external verification.

**Hebrew is the default frontend language, English is the secondary option.** Plan Hebrew RTL and English LTR across customer and company views, language switching, translated system copy, date/time formatting and mixed-direction contact fields. Store schedules in Asia/Jerusalem independently of the selected language. User-entered class/service titles need a bilingual-content policy; do not assume they translate automatically.

The user supplied the logo below and explicitly requested its use. Preserve the supplied raster unchanged. Proposed pilot visual direction: black/yellow branding, readable surfaces and restrained accents; appointment types retain their distinct color identities. The global platform's final brand remains undecided.

![User-supplied Gold's Gym logo](assets/golds-gym-logo-user-supplied.png)

Source: user attachment codex-clipboard-794ba60d-1842-4665-9d39-72884189b461.png, October 11, 2026. This is the supplied logo, not a newly drawn or modified mark. Do not infer that it supplies official typography, a full brand guide or production artwork specifications.

## Individual appointments: staff create, members view

Company users have a calendar. **Only staff create individual appointments**, selecting a specific member, appointment type/title, provider and time within authorized scope. Example titles supplied by the user: personal exercise and fitness consultant meeting. Members have a list of their scheduled appointments/exercises; there is no member self-booking action for individual appointments.

Each appointment type has a different color in the calendar, with a visible type label/legend as well. Proposed model: stable type identity and localized label/color; optional instance title is a separate unresolved choice. Exact type catalog, palette and staff configuration permissions remain open. Provider category does not grant calendar or customer-card access by itself.

Every successful staff create, move or delete action generates an app notification for the affected member. Proposed interpretation of delete: cancel the appointment, release its reservation and preserve history/audit, rather than erase it. Persist the change and outbox event atomically; failed changes send no success notice. Delivery failure does not undo the appointment. Timed reminders remain part of the existing requirement. Member cancellation/reschedule requests or powers are still open; staff-only creation does not settle those rules.

```text
COMPANY CALENDAR — day/week layout is proposed
Branch/filter -> colored type + member + provider + time
Create -> member -> type/title -> provider -> available time -> save
Move/cancel -> current version -> commit -> member app notification
Reminder action -> prepare WhatsApp message -> review/send

MEMBER PHONE / WEB
My appointments -> upcoming list -> type/title, provider, date/time, status
Classes -> weekly schedule -> session detail -> sign up
My class enrollments -> upcoming list -> current session detail
Phone -> action notifications and timed reminders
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

In manual mode, the authorized staff member opens a prepared message and reviews/sends it in WhatsApp. Opening the link proves neither sending nor delivery; record preparation/opening only. The participant's destination phone number is exposed through the action even if its visual display is masked, so authorize contact access explicitly. Missing/unusable phone numbers disable the action with a clear explanation; do not fabricate one. Email pilot login and WhatsApp contact numbers are separate attributes, and neither establishes real membership eligibility.

Production mode needs a delivery adapter, recipient/contact authorization, sender identity, current provider rules, message/template and consent requirements, costs, retry/idempotency policy and receipt handling researched before implementation. No supplier, API pricing or template eligibility is claimed here. Decide whether WhatsApp supplements app reminders and how repeated manual clicks are handled. The roster icon requests a reminder for that participant; bulk messaging has not been requested.

## Next consequential choices

Define staff booking/move/cancel scopes; member change/cancellation rights; appointment types/durations; actual class capacities and change/cancellation policies; member-data source and pilot class eligibility; authorized contact access and message wording; reminder timing; branch hours; bilingual title handling; recovery targets and infrastructure selection. The user controls readiness to build.

## Employee app workspace added

The later user request adds an employee-only app workspace for availability and weekly work shifts; it is distinct from member appointments/classes. [Employee scheduling](EMPLOYEE_SCHEDULING.md) defines manager deadlines, roster publishing, shift-recipient notifications and department-limited colleague visibility. This supersedes treating all staff functions as web-only. Trainers/consultants set appointments; members still cannot create them. Employee authentication remains open; full staff/manager workflow parity on desktop web and phone app is confirmed.


## Member gym hours and announcements added

Members can view manager-maintained gym opening hours accounting for Israeli holidays/special dates, plus in-app holiday-hours and general manager announcements. The user's popup idea shows this week and fades in next week. [Current hours/broadcast draft](OPENING_HOURS_AND_ANNOUNCEMENTS.md) separates structured hours from free text and proposes accessible controls. Hours edits flag appointment/class conflicts for staff review; no automatic cancellation. This is an operational-content addition, not activation of deferred gym advertisements.


## Latest first-pilot filter

This document preserves broader member/staff gym requirements. The latest [first pilot](pilot/README.md) is individual appointments and notifications only: staff calendar/creation/move/cancel, member own lists and approved-email access. Class rosters, shifts, hours/notices and gate are outside it. Refer to [pilot research](pilot/RESEARCH.md) before treating later navigation as a first-pilot task.
