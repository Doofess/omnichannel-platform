# Appointment system, gym classes, and phone notifications — design draft

Date: October 11, 2026, Asia/Jerusalem. **Pilot building is authorized under subsystem plans (D155–D156); cloud provisioning/purchasing remain unauthorized. Code belongs in this repository; the first local foundation plan follows D155–D156.** This draft is for discussion, not an approved implementation plan. **It describes the broader gym product. Latest first-pilot scope is individual appointments and notifications only; use [the pilot index](../../pilot/README.md) to filter this design.** Classes, shifts, hours/broadcast UI and gate entry are not first-pilot features. Android/iOS plus staff-only Windows Electron (D145; web target revised by D146) applies to the current product; future larger channels platform remains undecided.

## Current intent and confirmed scope

Build for **Israel first**, starting at Gold's Gym Landmark TLV, Israel, near Sarona Market (user-supplied pilot identity), then the chain, then independent chains. Keep pilot phone and staff Windows Electron clients simple and share booking domain, API client and Hebrew strings (D145); earlier customer web revised by D146. Both Claude and Codex must leave readable project notes in the same repository.

The current planned scope includes staff-created individual appointments, member class signup, timed/action phone notifications, employee weekly availability/shifts, member opening hours and manager in-app announcements. All staff and manager workflows belong on both Windows Electron and iOS/Android app for pilot staff (D145; desktop web revised by D146) (explicit user choice). Members do not create individual appointments. **Superseded for trainer sessions by D102/D114:** members with eligible credit may self-book their assigned trainer's published open slots with that trainer's 6–36 h minimum notice; only the trainer changes that setting. Members still cannot move/cancel (D104). This expands the earlier appointment-only scope; QR entry and commercial promotions remain later. See [current frontend plan](../../FRONTEND_PLAN.md) for the consolidated role/channel navigation and complete flows.

| Capability | Current customer phone | Earlier customer website (revised by D146; no pilot UI) | Status |
|---|---|---|---|
| View own individual appointments | Appointment list | Appointment list | Staff alone create appointments; member change/cancellation rights open. Superseded for trainer sessions: D102 permits assigned-trainer self-booking with eligible credit in published open slots and trainer-set 6–36 h notice (D114); D104 prohibits member move/cancel |
| Browse gym weekly class schedule and enroll | Yes | Yes | Explicit class clarification; member eligibility required |
| View own schedule/bookings | Yes | Yes | Explicit requirement |
| Time-based and action-based notifications | Yes | Current booking state visible; equivalent notification delivery not requested | Explicit phone requirement; timing/channels/preferences open |
| QR gate entry | Later roadmap | No gate flow | Preserve earlier mobile-displayed QR requirement; defer under latest appointment-only scope |
| Gym promotions/commercials | Later roadmap | Later roadmap | Preserve earlier requirement; defer under latest appointment-only scope |

The appointment pilot follows D091–D095: Google or email/password signup (verification/reset email), Apple after SDK setup, then one-time six-digit SMS for every user and admission by staff-pre-registered verified phone (D091–D095); magic links are dropped, with optional passkeys after sign-in. Pilot activity is set manually; known inactive members may log in with restricted features/rejoin prompt. Real membership status comes from the backend later. Research pilot SMS sender/costs and bound native auth fit now; see [current authentication](../../pilot/AUTHENTICATION.md). Public signup does not grant admission or real-gym class eligibility (D092–D093). Detailed boundaries are in [AUTH_AND_PILOT.md](../../AUTH_AND_PILOT.md).

Previously agreed gate direction remains: the phone displays a QR for the reader to scan, for **entry only**; exit opens automatically. Supplier details will follow. Preserve this requirement without making gate hardware a prerequisite for the appointment pilot.

Continue deferring POS, card/payment processing, recurring membership billing, inventory, and advanced reporting. **Reading or maintaining authorized entry/class eligibility is distinct from building membership billing.** The existing system supplying membership status has not been identified.

## Rough screen sketches

```text
CUSTOMER PHONE
Home: upcoming bookings | branch selection | account access
Appointments: staff-created trainer / consultant / salesperson / other service
  [Historical staff-only trainer creation superseded by D102/D114 as noted above]
              -> own upcoming appointment list -> current detail
Classes: weekly timetable -> session detail -> eligibility -> sign up
My schedule: individual appointments + enrolled classes -> current detail; change powers open
Notifications: notification state/preferences; open current booking detail

EARLIER CUSTOMER WEBSITE — revised by D146; no pilot UI
Appointments | weekly classes | my schedule | account
Same authoritative booking/enrollment data and customer permissions

STAFF / MANAGER — PILOT WINDOWS ELECTRON AND PHONE APP (D145; web revised by D146)
Branch calendars | authorized customer lookup | book on customer's behalf
Provider hours/exceptions | offerings | booking policies
Class weekly templates + dated sessions | roster | safe schedule changes; grants open
```

These are sketches, not final navigation or UI designs. A salesperson can be the provider of a sales consultation. That classification does not grant receptionist/admin powers. Staff and managers have authorized pilot workspaces on Windows Electron and iOS/Android (D145; earlier web revised by D146). Member navigation stays separate; one role-aware app is proposed, not yet a selected distribution strategy. Desktop uses calendars/grids; phone uses day views/lists and focused forms for the same workflows.

## Recommended architecture

Keep the existing managed proposal: TypeScript/pnpm monorepo, Next.js API host without member UI (earlier Next.js web revised by D146), Expo iOS/Android for every role (retired by D296: native Android and later native iOS) and pilot-only Windows Electron for all four staff roles in `apps/desktop`, sharing booking domain, API client and Hebrew strings (D145), Supabase PostgreSQL/Auth, Drizzle/SQL, Zod, versioned contracts, and framework-independent booking rules. Infrastructure options and costs remain in [INFRASTRUCTURE.md](../../INFRASTRUCTURE.md).

```mermaid
flowchart LR
  Phone[iOS Android - every role D145] --> API[API host - no member web UI D146]
  Staff[Windows Electron - pilot staff only D145] --> API
  %% Earlier customer and staff web nodes revised by D146
  API --> Appointment[Individual appointment domain]
  API --> Classes[Class sessions and enrollment]
  Classes --> Eligibility[Gym membership eligibility source: to identify]
  Appointment --> DB[(Tenant-scoped PostgreSQL)]
  Classes --> DB
  DB --> Outbox[Durable domain events and reminder jobs]
  Outbox --> Dispatcher[Bounded notification dispatcher]
  Dispatcher --> Delivery[Chosen phone notification channel]
  Delivery --> Phone
```

One modular backend is the starting proposal. Shared identity, branch scopes, provider resources, and scheduling rules apply to individual appointments and classes. Treat eligibility and notification delivery as adapters, keeping provider-specific details outside domain rules. The future gate and gym-content modules are not part of this current diagram.

## Individual appointments

Maintain the existing provider/offering model for trainers, consultants, sales appointments, and other services. Only authorized staff create individual appointments for a specific member, choosing the type/title, provider and available time. Members view their own scheduled appointment list; member change/cancellation rights remain open. **Superseded for trainer sessions by D102/D114:** members with eligible credit may self-book their assigned trainer's published open slots with that trainer's 6–36 h minimum notice; only the trainer changes that setting. Members still cannot move/cancel (D104).

Availability does not reserve a time. Create/cancel/reschedule must atomically update the booking, occupied resource range including buffers, expected version, idempotency result, audit event, and outbox events. Global provider conflict prevention applies across branches. A failed reschedule leaves the original booking intact. The customer never controls duration, price, tenant identity, or authorization by submitting those values.

Provider category is separate from staff role. A trainer/consultant/salesperson need not automatically receive staff/customer-card permissions. Define their authenticated workspace access only if needed for the pilot.

## Group classes and member enrollment

The class model needs three distinct concepts:

1. **Weekly template/series:** local weekly schedule and default class details; supports planned future recurrence.
2. **Dated class session:** actual occurrence with local display time, UTC start/end, branch, instructor/resource, status, capacity, and version.
3. **Enrollment:** the eligible customer/member's signup for one actual session, with its own lifecycle and audit history.

Do not treat each member signup as an exclusive trainer appointment. Reserve the instructor/resource **once for the session**, while enrollments consume places. Share the provider conflict mechanism across one-to-one appointments and class sessions so a trainer cannot simultaneously deliver both, including at another branch. The historical appointment-only reservation schema/API must be redesigned deliberately to represent both owners; it is not an executable migration spec for this expanded scope.

Enforce tenant-consistent relationships and unique active enrollment per customer/session. Display enrolled/total capacity on weekly class cards. Lock/check/consume places atomically so concurrent signups cannot exceed the configured capacity. Exact capacity values, waitlists, cancellation cutoffs, attendance and staff overrides remain business choices; no numerical default has been approved.

Check membership eligibility at signup using the gym's authoritative source and allowed branch/class rules. Identity linking, status freshness, lapse/cancellation behavior, and cross-branch eligibility require clarification. Do not infer an active membership from authentication, an appointment, or a client flag. The user has not requested a payment checkout for class signup.

Weekly changes should affect explicit dated sessions, not silently rewrite the history of sessions people already joined. Proposed admin choices are edit one occurrence or future occurrences from an effective date. Decide what happens to existing enrollments when a time/instructor/location changes, capacity falls below current enrollment, or a session is cancelled. Publish corresponding events and regenerate reminders using current versions. Original/changed session details and recipients should be auditable.

Detailed proposed boundaries and acceptance cases: [CLASSES_AND_NOTIFICATIONS.md](../../CLASSES_AND_NOTIFICATIONS.md).

## Time-based and action-based phone notifications

The requirement is confirmed; delivery mechanism and exact rules are not. Suggested examples for discussion:

- **Time-based:** reminder before an individual appointment or enrolled class, with gym/user-configured timing.
- **Action-based:** successful appointment/enrollment confirmation, reschedule, cancellation, or a change to an enrolled class session.

Action events are persisted in the booking/enrollment transaction. Delivery runs afterward, with retries; delivery failure must not roll back a successful booking. Time-based jobs reference the current appointment/session/enrollment version. Revalidate status, recipient, and version before submission; cancellation/rescheduling invalidates old pending reminders and schedules replacements as appropriate. Capture affected recipients for cancellation/change notices; do not lose a cancellation notice merely because enrollment became inactive during the cancellation.

Use a stable logical delivery key and durable status to deduplicate worker retries. Do not promise exactly-once device delivery or precise arrival time. Messages already submitted to a push provider cannot reliably be recalled; opening a notification must fetch the current authorized booking/session state.

If server push is selected, bind device registrations to authenticated accounts/installations; detach them on account change/logout; remove invalid destinations; authorize every recipient lookup. Keep sensitive details, auth tokens, and future QR credentials out of payloads. The mobile app requests OS permission and presents current booking state even if notifications are disabled.

Choose server push versus local reminders deliberately. Avoid two independent authoritative schedules sending the same reminder. Staff appointment creation, moving and cancellation must notify the member. Exact reminder offsets, quiet hours, preferences, inbox behavior and fallback remain open. WhatsApp Business API reminders are a requested direction with manual prepared-message testing; no supplier or integration is selected.

## Israel-first baseline

- Use `Asia/Jerusalem` for gym recurring local schedules, UTC-aware instants for actual sessions/appointments, and explicit DST handling. The cloud hosting region does not determine business timezone.
- Use ILS integer minor units for any priced service and preserve booked-price history. Class signup eligibility does not imply implementing card processing.
- Hebrew is the confirmed default frontend language with RTL layout; English is the confirmed secondary option with LTR layout.
- Make actual branch weekdays/opening hours, holiday exceptions, local week display, customer contact formats, and copy configurable from the pilot's real operations. Do not assume a Monday–Friday business week or import overseas defaults.
- Keep Israeli privacy/payment/legal topics in their preserved planning context; resolve actual applicable requirements for the data/processes chosen before real-customer launch rather than treating old statements as current certification.

## Infrastructure and acceptance proposal

User priority is reliability first with a flexible budget. Recommended managed baseline includes separate staging/production, co-located API/database, PITR with a measured restore drill, a durable notification dispatcher, monitoring, incident ownership, and production-capable email delivery for verification/password reset (D091 drops magic links). About $160/month is the researched core hosting/database/recovery estimate; email/notification delivery, monitoring, domains and other costs are not yet quoted. SMS is now a pilot dependency for the added Google/SMS path; the core estimate excludes its unquoted cost. A restore strategy does not establish continuous database availability.

Before a future pilot, verify the existing booking concurrency, tenant isolation, staff/customer scopes, rollback, idempotency, DST, and policy scenarios. Add class seat concurrency, duplicate enrollment, one provider reservation per session, class-versus-individual conflicts, eligibility enforcement, safe schedule edits, and notification staleness/retry/account-isolation cases. Use real PostgreSQL and complete customer/staff flows. No tests have been written or run for application behavior because no application is being built yet.

## Next planning choices

Read D091–D098 for verified-phone pilot admission/activity/recovery; specify remaining safe linking mechanics and future membership source; class capacity and change/cancellation rules; appointment policies; provider/staff permissions; pilot email sender/auth callback configuration; bilingual service/class content policy; remaining notification privacy/expiry/preferences under D108–D112; reliability targets. D157–D159 now select transactions, pilot hosting/regions and the local stack. Resolve Israeli SMS pricing/configuration and Google-to-phone binding for the added pilot path; future membership source integration remains separate. Continue sketching and discussing these choices. **The user authorized pilot building (D155).** Execute subsystem plans starting with the local foundation (D155–D156); cloud provisioning and purchasing remain unauthorized.


## Latest staff/member presentation and pilot identity

See [staff/member flows and brand asset](../../STAFF_MEMBER_FLOWS.md) for the latest confirmed requirements and sketches. Staff use a calendar with distinct appointment-type colors; members use appointment lists. D102 supersedes staff-only creation for assigned-trainer member sessions; other creation follows D100/D103. Weekly member class cards show class/teacher/time and enrolled/capacity; teachers see their upcoming classes and participant rosters with per-person WhatsApp actions. Hebrew is default, English secondary. Gold's Gym Landmark TLV near Sarona Market is the user-named pilot; its supplied logo is preserved as a planning asset. These requirements supersede conflicting earlier sketches in this document.


## Later scope addition: employee weekly work schedules

The latest user adds employee-only app scheduling alongside the existing appointment/class features. Employees submit upcoming-week availability until a manager-defined cutoff; managers create and publish weekly shifts. Publication notifies employees with at least one shift in that week. Departments see their own colleagues' shifts; managers see all departments within their authorized scope; members cannot use this feature. See [employee scheduling draft and sketches](../../EMPLOYEE_SCHEDULING.md). The earlier customer-simple-app/staff-web-only sketches do not exclude this newly requested employee app workspace. Employee login remains open; the earlier full staff/manager web/app parity is revised by D145–D146 for pilot appointments: Windows Electron plus phone; deferred shifts do not enter Electron scope.

Trainers/consultants create appointments for members; members do not create individual appointments. **Superseded for trainer sessions by D102/D114:** members with eligible credit may self-book their assigned trainer's published open slots with that trainer's 6–36 h minimum notice; only the trainer changes that setting. Members still cannot move/cancel (D104). Work shifts and booking availability remain separate in the working proposal; no shift restriction has been selected. Draft/published revisions, deadline enforcement, department privacy and publication notifications need final contracts before any future implementation. Pilot building is authorized under subsystem plans (D155–D156); cloud provisioning/purchasing remain unauthorized.


## Later scope addition: member gym hours and manager announcements

Add Israeli holiday/special-date awareness, manager-editable opening hours visible to members and manager-authored in-app broadcasts. The user's sketch is a current-week hours popup with next-week hours fading in. [Opening-hours and announcement draft](../../OPENING_HOURS_AND_ANNOUNCEMENTS.md) defines proposed regular/dated-override precedence, one published schedule, accessible week navigation, scoped content and open details. The user selected flagging existing appointment/class conflicts for staff review when hours change. D154 confirms affected pilot appointments stay flagged for the provider and scoped managers to move/cancel without automatic cancellation/refund. D153 blocks appointment create/move/hand-off outside effective branch hours for every role, managers included; a manager first changes that date's hours. Current hours cap locked/published availability and explicit replacements. Separate later class and employee-shift rules are not inferred. These operational notices are current scope; deferred commercial promotions remain later. No implementation authorized.


## Consolidated frontend baseline

[FRONTEND_PLAN.md](../../FRONTEND_PLAN.md) supersedes the partial screen sketches above. It maps member/staff/teacher/employee/manager flows across Windows Electron and iOS/Android app for pilot staff (D145; desktop web revised by D146), with earlier responsive browser layouts revised by D146 for the pilot. Full staff/manager workflow parity is confirmed. Past-day greying was withdrawn (D087); use Asia/Jerusalem dates, retain readable history and treat permission rules separately. Navigation, one role-aware app and exact visuals remain proposals. No UI code/prototype built.
