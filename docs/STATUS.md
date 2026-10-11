# Current project status

Updated October 11, 2026, Asia/Jerusalem. **Planning only until the user explicitly says they are ready to build.**

- Private repo: https://github.com/Doofess/omnichannel-platform. Initial documentation/history commit `f0d8515` was successfully pushed to `main`.
- Local root: `C:\dev\omnichannel-platform`; read shared root instructions even when starting under `apps`.
- No app implementation, scaffold, product dependencies, migrations, cloud projects, deployment, login integration, or SMS account has been created.
- Current scope: appointments for trainers, consultants, salespeople and other services; member gym-class signup from an editable weekly schedule; time-based and action-based phone notifications; employee availability and manager-published weekly work shifts; member-visible gym opening hours and manager in-app announcements.
- Customer web shares appointment/class/schedule capabilities. Staff and managers have all authorized workflows on both desktop web and phone app; role-aware layouts are planned in FRONTEND_PLAN.md.
- **Pilot login: manually approved EMAIL addresses, EMAIL MAGIC LINKS.** Future gym-member login: six-digit SMS OTP for member-linked phone numbers; research Israeli packages/costs and implementation later.
- Israel-first throughout. `Asia/Jerusalem` schedules/DST and ILS are the existing baseline; Hebrew/RTL is the default frontend; English/LTR is secondary. Pilot: Gold's Gym Landmark TLV near Sarona Market (user supplied).
- QR entry and gym promotions are preserved for later. Phone displays entry QR for reader scanning; exit is automatic; website has no gate flow. Gate supplier details will follow.
- Reliability first; budget flexible. Managed stack, regions, recovery targets, suppliers, and about $160 core infrastructure estimate remain proposals, not purchases.

## Current planning files

- [Current design and sketches](superpowers/specs/2026-10-11-appointments-classes-notifications-design.md)
- [Class and notification boundaries](CLASSES_AND_NOTIFICATIONS.md)
- [Pilot email and future SMS authentication](AUTH_AND_PILOT.md)
- [Infrastructure options](INFRASTRUCTURE.md)
- [Shared Claude/Codex workflow](COLLABORATION.md), [decisions](DECISIONS.md), and [work log](WORKLOG.md)

The earlier customer-channels draft is marked superseded. The original history and earlier decisions remain available; later explicit requirements control current scope.

## Next planning choices

Identify the existing membership database and class eligibility/account linking; define manual pilot email approval/revocation; choose numerical class capacities and change/cancellation policies, appointment rules, provider/staff access, notification timing/channels/preferences, bilingual content policy, recovery objectives, and stack/regions. Keep sketching and refining these requirements with the user. Do not transition to implementation without their explicit readiness instruction.

## Latest experience requirements

Only staff create individual appointments. Company users get a calendar with appointment-type colors; members get their appointment list. Creation/moving/cancellation triggers app notices. Members browse weekly class cards with class/teacher/time and enrolled/capacity; teachers get soonest-first classes and participant rosters with individual WhatsApp reminder actions. Manual prepared-message WhatsApp testing and later Business API delivery are separate planned modes. [Current staff/member flows and supplied pilot logo](STAFF_MEMBER_FLOWS.md) records these requirements. No code/integrations have been built.


## Employee scheduling added

[Employee scheduling draft](EMPLOYEE_SCHEDULING.md): manager-set availability deadline, weekly draft/publish, app notification for employees with at least one shift, department-only employee views and all-department manager views. Members excluded. Employee app workspace is now requested, superseding staff-web-only sketches. Staff authentication, publication/edit policy, department assignments and exact deadline/week rules remain open. Member appointment creation remains prohibited; shifts and booking availability are proposed separately.


## Member hours and manager announcements added

[Hours/broadcast planning draft](OPENING_HOURS_AND_ANNOUNCEMENTS.md): Israeli holidays and special dates, manager-adjustable opening hours, member current/next-week popup/fade concept, holiday-hours notices and general manager-authored in-app content. Hours changes flag existing appointment/class conflicts for staff review. Actual branch hours, calendar source, popup frequency, announcement audience/lifecycle and future-booking rules remain open. This is operational content; advertisements remain deferred. Planning only.


## Frontend review consolidated

[Current desktop/phone frontend plan](FRONTEND_PLAN.md) is the authoritative current screen/channel map. Full staff/manager workflow parity on desktop web and native app is confirmed; web-only lead sketches have been reconciled. Proposed desktop calendars/roster grids become day views, lists and complete focused forms on phones. Member appointment lists/self-class signup, teacher rosters, employee department schedules, manager publication/hours/notices and authentication/error states are mapped. Past days greyed out is confirmed; today uses Asia/Jerusalem. One role-aware app, exact navigation and member-web new-content parity remain proposals. No UI implementation or visual prototype created.
