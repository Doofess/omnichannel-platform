# Current project status

Updated October 11, 2026, Asia/Jerusalem. **Planning only until the user explicitly says they are ready to build.**

- Private repo: https://github.com/Doofess/omnichannel-platform. Initial documentation/history commit `f0d8515` was successfully pushed to `main`.
- Local root: `C:\dev\omnichannel-platform`; read shared root instructions even when starting under `apps`.
- No app implementation, scaffold, product dependencies, migrations, cloud projects, deployment, login integration, or SMS account has been created.
- **First pilot: individual appointments and their notifications only**, on Android, iOS and web. Staff create appointments; members view their own lists. Approved-email magic links or Google/SMS, optional passkeys. Classes, employee shifts, hours/broadcast UI and gate entry are outside this first pilot; preserve them in the broader gym-product plan.
- Pilot member web/app share own-appointment lists; staff and managers have all authorized pilot appointment workflows on desktop web and phone app. Broader class/schedule parity is preserved for later in FRONTEND_PLAN.md.
- **Pilot login: offer both approved-email magic links and Google followed by six-digit SMS verification; suggest optional passkeys after sign-in.** Pilot activity is set manually; known inactive members can log in with restricted features/rejoin prompt. Admission, activity and staff grants are distinct; see pilot/AUTHENTICATION.md. Future membership status comes from the authoritative backend; SMS supplier/costs remain to research.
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

For the appointment-only pilot, settle staff authentication/capabilities, admission and manual activity administration, identity linking/recovery, inactive feature rights, real service/provider durations/buffers/operating constraints, member change rights, reminder offsets/privacy/expiry, SMS/email/auth/native fit, stable domain ownership, support/recovery targets and full contracts. Class membership/capacity policies are later backlog, not pilot blockers. Keep sketching and refining these requirements with the user. Do not transition to implementation without their explicit readiness instruction.

## Latest experience requirements

Only staff create individual appointments. Company users get a calendar with appointment-type colors; members get their appointment list. Creation/moving/cancellation triggers app notices. Members browse weekly class cards with class/teacher/time and enrolled/capacity; teachers get soonest-first classes and participant rosters with individual WhatsApp reminder actions. Manual prepared-message WhatsApp testing and later Business API delivery are separate planned modes. [Current staff/member flows and supplied pilot logo](STAFF_MEMBER_FLOWS.md) records these requirements. No code/integrations have been built.


## Employee scheduling added

[Employee scheduling draft](EMPLOYEE_SCHEDULING.md): manager-set availability deadline, weekly draft/publish, app notification for employees with at least one shift, department-only employee views and all-department manager views. Members excluded. Employee app workspace is now requested, superseding staff-web-only sketches. Staff authentication, publication/edit policy, department assignments and exact deadline/week rules remain open. Member appointment creation remains prohibited; shifts and booking availability are proposed separately.


## Member hours and manager announcements added

[Hours/broadcast planning draft](OPENING_HOURS_AND_ANNOUNCEMENTS.md): Israeli holidays and special dates, manager-adjustable opening hours, member current/next-week popup/fade concept, holiday-hours notices and general manager-authored in-app content. Hours changes flag existing appointment/class conflicts for staff review. Actual branch hours, calendar source, popup frequency, announcement audience/lifecycle and future-booking rules remain open. This is operational content; advertisements remain deferred. Planning only.


## Frontend review consolidated

[Current desktop/phone frontend plan](FRONTEND_PLAN.md) is the authoritative current screen/channel map. Full staff/manager workflow parity on desktop web and native app is confirmed; web-only lead sketches have been reconciled. Proposed desktop calendars/roster grids become day views, lists and complete focused forms on phones. Member appointment lists/self-class signup, teacher rosters, employee department schedules, manager publication/hours/notices and authentication/error states are mapped. Past-day greying was withdrawn (D087); calendar dates still use Asia/Jerusalem. One role-aware app, exact navigation and member-web new-content parity remain proposals. No UI implementation or visual prototype created.


## Latest appointment-only pilot focus and research

Start with [docs/pilot](pilot/README.md). The user explicitly selected individual appointments/notifications only and separately excluded gate entry. [Product-quality research](pilot/RESEARCH.md), [source ledger](pilot/SOURCES.md) and [quality plan](pilot/QUALITY_PLAN.md) are completed planning artifacts, not proven application results. Earlier sections describing added classes/shifts/hours/broadcasts are broader gym-product requirements, not first-pilot commitments.

Android, iOS and web are confirmed for the current product. Future larger channels are not assumed to be web apps; platform choice is deferred. Organize pilot docs on shared main rather than a permanent divergent pilot branch; short-lived implementation branches are recommended only after readiness. User interviews, visual wireframes, actual device tests and final stack/policy approval remain next planning/validation work. No build or resource provisioning occurred.

## Latest authentication update — October 11, 2026

The user explicitly selected **both** approved-email magic links and Google sign-in followed by SMS OTP for the appointment-only pilot. Offer optional passkey setup after successful sign-in. Known inactive members can log in with most member features restricted and a rejoin prompt. Pilot activity is managed manually; future activity comes from the authoritative membership backend. Identity, pilot admission, activity and staff permissions remain distinct.

Read [the controlling pilot authentication draft](pilot/AUTHENTICATION.md). Earlier email-only/future-only-SMS statements are superseded for this added pilot flow. Exact inactive feature rights, email-route phone verification, account linking, recovery and SMS supplier/costs remain unresolved. Current Supabase passkey support is experimental; provider/native fit is a research finding, not a selection or production approval. No authentication integration or SMS resource created.


## Future research and branch contact recorded

[Research index](research/README.md) now covers gym CRM/POS comparisons, workout-manager patterns, the supplied workbook, training science/biomechanics, weekly layouts only, and existing UI libraries/assets with license constraints. These are later planning topics, not additions to the appointment-only pilot or selected vendors. [Branch information](BRANCH_INFORMATION.md) records the supplied address, map-preview/navigation requirement and regular WhatsApp contact +972 54-710-9495. Exact map pin, preview provider and first-pilot placement remain open. No app or integrations built.


## End-to-end pilot audit

[END_TO_END_AUDIT.md](pilot/END_TO_END_AUDIT.md) covers 28 journey/operating stages and records 11 stale or misleading instruction findings with corrections/status. Main gaps: staff grants, trusted dual-login linking/recovery, inactive appointment/notice access, real branch appointment policy, notification policy and delivery operations, current schema/contracts, and named launch/support owners. The core journey is described, but business choices and feasibility remain unresolved; no claim of implementation readiness or passing product tests. Existing historical examples are reference only. Next: resolve the first four decision groups, then annotate Hebrew phone/desktop journeys before an implementation plan.


Latest user change: D087 withdraws D064 past-day greying. Active frontend/pilot/research plans updated; no replacement styling chosen. Planning only.


## Latest main-application clarification — October 13, 2026

Future [main application](MAIN_APPLICATION.md): POS + CRM + all appointment-app capabilities + CTI telephony. User identifies Voicenter as the gym's current provider and requires calling from inside POS/CRM. Calling mode, inbound features, provider/account capabilities and main-app platform are unchosen. Appointment-only pilot and planning-only readiness remain unchanged.
