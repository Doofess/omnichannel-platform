# Current project status

Updated October 19, 2026, Asia/Jerusalem. **Planning only until the user explicitly says they are ready to build.**

- Private repo: https://github.com/Doofess/omnichannel-platform. Initial documentation/history commit `f0d8515` was successfully pushed to `main`.
- Local root: `C:\dev\omnichannel-platform`; read shared root instructions even when starting under `apps`.
- No app implementation, scaffold, product dependencies, migrations, cloud projects, deployment, login integration, or SMS account has been created.
- **First pilot: individual appointments and their notifications only**, on Android, iOS and web. Member assigned-trainer self-booking, staff booking by role, workout counts/trainer assignment and provider availability are included (D099–D106). Google/email-password signup, Apple later, verified-phone admission and optional passkeys (D091–D096). Classes, employee shifts, hours/broadcast UI and gate entry are outside this first pilot; preserve them in the broader gym-product plan.
- Pilot member web/app share own-appointment lists; staff and managers have all authorized pilot appointment workflows on desktop web and phone app. Broader class/schedule parity is preserved for later in FRONTEND_PLAN.md.
- **Pilot login:** Google or email + password (verification/reset email), Apple once its SDK is ready; one-time six-digit SMS for every user and admission by staff-pre-registered phone (D091–D095). Optional passkeys; staff SMS at every sign-in unless replaced by a registered passkey (D096). Any staff register phones; managers revoke admission/manage activity and perform audited in-person recovery revoking old sessions/passkeys (D094/D097). Inactive members keep appointments/history/notices and rejoin prompt; no new bookings by anyone (D098). SMS supplier/international costs remain open.

- Israel-first throughout. `Asia/Jerusalem` schedules/DST and ILS are the existing baseline; Hebrew/RTL is the default frontend; English/LTR is secondary. Pilot: Gold's Gym Landmark TLV near Sarona Market (user supplied).
- QR entry and gym promotions are preserved for later. Phone displays entry QR for reader scanning; exit is automatic; website has no gate flow. Gate supplier details will follow.
- Reliability first; budget flexible. Managed stack, regions, recovery targets, suppliers, and about $160 core infrastructure estimate remain proposals, not purchases.

## Current planning files

- [Current design and sketches](superpowers/specs/2026-10-11-appointments-classes-notifications-design.md)
- [Class and notification boundaries](CLASSES_AND_NOTIFICATIONS.md)
- [Pilot signup and phone admission](AUTH_AND_PILOT.md)
- [Infrastructure options](INFRASTRUCTURE.md)
- [Shared Claude/Codex workflow](COLLABORATION.md), [decisions](DECISIONS.md), and [work log](WORKLOG.md)

The earlier customer-channels draft is marked superseded. The original history and earlier decisions remain available; later explicit requirements control current scope.

## Next planning choices

D090–D116 settle roles, admission/activity, linking/recovery authority, inactive rights and core appointment rules. D108–D116 settle notification offsets/quiet hours/channels/recipients, Friday automatic publication for Sunday periods, trainer-only 6–36 h notice, optional package expiry and manual WhatsApp reminders. Still settle reassignment beyond managers, exact lock clock time/two-week cycle anchor, expiry cutoff/existing-booking semantics, buffers/operating constraints, pre-lock reminder lead time, stale held-reminder handling/privacy/expiry/retries, supplier/native fit, domain ownership, contracts and launch/support targets. Continue planning until explicit readiness.

## Latest experience requirements

Members self-book assigned-trainer sessions with credit in published open periods and trainer-set 6–36 h minimum notice, changeable only by that trainer (D101–D102/D114). Receptionists/managers book consultants; trainers manage own trainees and consultants may book trainer sessions (D100/D103). Members cannot move/cancel; WhatsApp contact follows D104. Deleted sessions offer audited credit return default yes (D105); past/cancelled records remain, without attendance tracking (D107). Company users get a calendar with appointment-type colors; members get their appointment list. Members receive reminders 24 h and 2 h before an appointment; offsets already passed at booking are skipped (D108). Reminders due 22:00–07:00 Asia/Jerusalem wait until 07:00; staff-caused change notices are immediate (D109). Use push plus an in-app notification inbox; SMS is only for sign-in codes (D110). Notify members when staff book/move/delete and at 1 workout left and 0; notify trainers when trainees self-book, and trainers/consultants before their availability lock (D111). On automatic publication, notify assigned trainees of trainer slots and receptionists of consultant availability (D112). Exact pre-lock reminder lead time, privacy and expiry/retry behavior remain to specify. Weekly trainer and two-weekly consultant periods start Sunday in Asia/Jerusalem; availability locks and automatically publishes the Friday before, two days before start (D106/D112–D113). Staff may enter future availability ahead of time. Exact lock clock time and two-week cycle anchor remain to specify. Consultants may set optional package expiry; expired workouts cannot be booked and managers can extend (D115). In the pilot, trainers have a per-appointment action opening WhatsApp with a prepared reminder to the trainee (D116). Opening is not sending or delivery; no WhatsApp Business API in the pilot. Members browse weekly class cards with class/teacher/time and enrolled/capacity; teachers get soonest-first classes and participant rosters with individual WhatsApp reminder actions. Pilot trainer manual WhatsApp actions and later Business API delivery are separate planned modes (D116). [Current staff/member flows and supplied pilot logo](STAFF_MEMBER_FLOWS.md) records these requirements. No code/integrations have been built.


## Employee scheduling added

[Employee scheduling draft](EMPLOYEE_SCHEDULING.md): manager-set availability deadline, weekly draft/publish, app notification for employees with at least one shift, department-only employee views and all-department manager views. Members excluded. Employee app workspace is now requested, superseding staff-web-only sketches. Shift publication/edit policy, department assignments and exact shift deadline/week rules remain open. Pilot staff authentication follows D096. D106 provider booking availability is in pilot; deferred employee shifts remain separate.


## Member hours and manager announcements added

[Hours/broadcast planning draft](OPENING_HOURS_AND_ANNOUNCEMENTS.md): Israeli holidays and special dates, manager-adjustable opening hours, member current/next-week popup/fade concept, holiday-hours notices and general manager-authored in-app content. Hours changes flag existing appointment/class conflicts for staff review. Actual branch hours, calendar source, popup frequency, announcement audience/lifecycle and future-booking rules remain open. This is operational content; advertisements remain deferred. Planning only.


## Frontend review consolidated

[Current desktop/phone frontend plan](FRONTEND_PLAN.md) is the authoritative current screen/channel map. Full staff/manager workflow parity on desktop web and native app is confirmed; web-only lead sketches have been reconciled. Proposed desktop calendars/roster grids become day views, lists and complete focused forms on phones. Member appointment lists/self-class signup, teacher rosters, employee department schedules, manager publication/hours/notices and authentication/error states are mapped. Past-day greying was withdrawn (D087); calendar dates still use Asia/Jerusalem. One role-aware app, exact navigation and member-web new-content parity remain proposals. No UI implementation or visual prototype created.


## Latest appointment-only pilot focus and research

Start with [docs/pilot](pilot/README.md). The user explicitly selected individual appointments/notifications only and separately excluded gate entry. [Product-quality research](pilot/RESEARCH.md), [source ledger](pilot/SOURCES.md) and [quality plan](pilot/QUALITY_PLAN.md) are completed planning artifacts, not proven application results. Earlier sections describing added classes/shifts/hours/broadcasts are broader gym-product requirements, not first-pilot commitments.

Android, iOS and web are confirmed for the current product. Future larger channels are not assumed to be web apps; platform choice is deferred. Organize pilot docs on shared main rather than a permanent divergent pilot branch; short-lived implementation branches are recommended only after readiness. User interviews, visual wireframes, actual device tests and final stack/policy approval remain next planning/validation work. No build or resource provisioning occurred.

## Latest authentication update — October 18, 2026

D091 drops magic links in favor of Google/email-password signup, Apple later. D092–D095 establish verified-phone admission and pending/re-check; D096–D098 settle staff SMS/passkeys, manager recovery and inactive rights. Read [the controlling authentication plan](pilot/AUTHENTICATION.md). Provider/native fit, international SMS delivery and costs still need validation. No integration created.

## Future research and branch contact recorded

[Research index](research/README.md) now covers gym CRM/POS comparisons, workout-manager patterns, the supplied workbook, training science/biomechanics, weekly layouts only, and existing UI libraries/assets with license constraints. These are later planning topics, not additions to the appointment-only pilot or selected vendors. [Branch information](BRANCH_INFORMATION.md) records the supplied address, map-preview/navigation requirement and regular WhatsApp contact +972 54-710-9495. Exact map pin, preview provider and first-pilot placement remain open. No app or integrations built.


## End-to-end pilot audit

[END_TO_END_AUDIT.md](pilot/END_TO_END_AUDIT.md) covers 28 journey/operating stages and records 11 stale or misleading instruction findings with corrections/status. D090–D116 resolve audit groups 1–4 in substantial part; the audit records stage-specific resolutions and remaining details. Main gaps: remaining branch/package/availability details, safe method-linking mechanics, notification privacy/expiry/operations, current contracts and named launch/support owners. The core journey is described, but business choices and feasibility remain unresolved; no claim of implementation readiness or passing product tests. Existing historical examples are reference only. Next: resolve remaining details of groups 1–4, then annotate Hebrew phone/desktop journeys before an implementation plan.


Latest user change: D087 withdraws D064 past-day greying. Active frontend/pilot/research plans updated; no replacement styling chosen. Planning only.


## Latest main-application clarification — October 13, 2026

Future [main application](MAIN_APPLICATION.md): POS + CRM + all appointment-app capabilities + CTI telephony. User identifies Voicenter as the gym's current provider and requires calling from inside POS/CRM. Calling mode, inbound features, provider/account capabilities and main-app platform are unchosen. Appointment-only pilot and planning-only readiness remain unchanged.

## Documentation handoff — October 19, 2026

Codex, branch `codex/propagate-d108`: propagated explicit user decisions D108–D116 into the 12 assigned pilot/current-flow documents and corrected superseded D091/D092/D102 login/admission/booking passages in AGENTS.md, API.md, ARCHITECTURE.md, PROJECT.md, INFRASTRUCTURE.md and the October 11 design draft. Added the existing SMS/sign-in research to the pilot index and current inventory. No new business decision, product implementation or readiness approval.

Verification: 128 local Markdown targets resolved across 18 changed Markdown files; audit retains 28 stages/11 historical findings; SHA-256 checks confirmed DECISIONS.md, WORKLOG.md and all history files unchanged (19 protected files); whitespace check passed with CRLF accepted. Current inventory is refreshed and separately hash-checked. No product tests apply to this documentation-only pass.

Remaining details: see pilot/README.md and the updated audit, especially exact Friday lock clock time/two-week anchor, expiry cutoff/existing bookings, pre-lock reminder lead time and stale held reminders; existing grant/linking/supplier/launch questions remain open. No unresolved active contradiction found in the targeted passages; historical ledger notes remain unchanged and later decisions control. All edits are uncommitted; no git commit was run. Next: coordinator reviews/commits the documentation, then continues policy planning with the user; building still awaits explicit readiness.
