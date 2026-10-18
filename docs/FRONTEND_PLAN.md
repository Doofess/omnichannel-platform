# Desktop web and phone frontends — current planning baseline

October 11, 2026, Asia/Jerusalem. **Planning only; no UI or product code built.** This document consolidates the broader gym-product role/channel design and supersedes earlier customer-only or staff-web-only sketches. **Latest pilot boundary: [individual appointments and notifications only](pilot/README.md)**; classes/shifts/hours/broadcast UI and gate do not enter the first pilot. Current targets Android/iOS/web; larger future channels platform undecided. Confirmed: the user wants all staff and manager workflows on both desktop web and the phone app. Layouts/navigation below are proposals for review, not finalized visual designs.

## Shared experience and channel boundaries

One platform with member, employee/provider/teacher and manager workspaces, available according to verified capabilities. Proposed: one native app with role-aware navigation and a corresponding responsive website, rather than separate member/staff apps. Someone with both member and staff rights can explicitly switch workspace; switching does not change backend authorization. Staff sign-in requires SMS each time or a registered passkey (D096); admission follows verified pre-registered phones (D092–D095); member login or department affiliation must not grant staff tools.

All views use Hebrew by default with RTL layout and English as secondary with LTR. Language changes do not change business timezone: Asia/Jerusalem. The supplied Gold's Gym logo and proposed black/yellow pilot branding apply consistently across devices. Appointments retain distinct type colors and text labels; use yellow as a brand accent rather than making every status/type yellow. Typography, exact colors and final screen styling remain to be chosen.

Desktop web and native phone app support the same authorized business workflows. Responsive mobile web is proposed to support those web workflows too, using narrow-screen layouts; it does not become a native app or inherit native-only integrations. QR gate entry stays on the future native-phone roadmap and has no website flow. Phone app notifications are confirmed; web push is not requested or selected. Opening current records, hours and announcements never depends on successful push delivery.

| Role / workflow | Desktop web | Native phone app | Responsive phone browser |
|---|---|---|---|
| Member: own appointments | Upcoming/history, assigned-trainer booking/credit, detail/contact (D101–D104) | Same lists/detail and booking | Same web workflow, stacked layout |
| Member: classes | Weekly schedule, session detail, self-signup, own enrollments | Day selector + weekly list, detail, signup, own enrollments | Same web workflow, narrow layout |
| Member: hours/announcements | Current/next week and notices; proposed member parity | Hours popup/fade idea and notices | Same proposed web content |
| Staff: appointments | Role-scoped calendar, member lookup, authorized booking/move/delete (D100/D103) | Same authorized operations through day agenda/forms | Same web workflow, day-first layout |
| Provider: booking availability | Default/period editor; weekly trainer, two-weekly consultant; lock status (D106) | Same editor in dated interval forms | Same web workflow |
| Consultant / manager: workout counts and trainer | Member record, purchased count, first trainer assignment (D101) | Same focused member forms | Same web workflow |
| Teacher: own classes/rosters | Soonest-first sessions, participant names/WhatsApp action | Same ordered sessions, participant rows/WhatsApp action | Same web workflow |
| Employee: availability/shifts | Own submission, deadline, own-team published roster | Same submission/deadline/team roster and my shifts | Same web workflow |
| Manager: weekly shifts | Availability review, draft roster, all-department view, preview/publish | All same operations through compact screens | Same web workflow |
| Authorized manager: hours/announcements | Regular/special hours, conflict review, announcement preview/publish | Same complete operations | Same web workflow |
| Action/timed push delivery | Not required; current data remains visible | Required delivery direction; provider/settings open | Not required; browser push undecided |
| Future QR entry | No | Later, display QR for reader; entry only | No |

Confirmed member web parity covers appointments/classes; parity for newly added hours/announcements is recommended here. Staff/manager business-workflow parity across desktop/app is explicit. Class-schedule publishing belongs to an authorized management capability; which staff receive that grant remains open. No payment, membership billing, commercial advertisements or payroll screen is added.

## Navigation proposals

| Workspace | Desktop web | Phone app / narrow web |
|---|---|---|
| Member | Sidebar: Home, My appointments, Classes, Hours & notices, Account | Bottom navigation: Home, My appointments, Classes, More; hours/notices accessible from Home and More |
| Staff / teacher | Sidebar: Today, Appointments, My classes if assigned, Work schedule, Account | Bottom navigation: Today, Appointments, Work, More; assigned classes/rosters reachable from Today and More |
| Manager | Staff navigation plus Team scheduling, Class management, Gym hours, Announcements | Same staff tabs; management hub under More with direct shortcuts on Today |

Branch/organization context stays visible. Hide irrelevant capabilities rather than showing every employee manager controls. Team scheduling, provider appointments and gym opening hours have distinct labels; “calendar” must not ambiguously refer to all three. One notification destination may route to different authorized workspaces, but cannot reveal private data while switching accounts/roles.

## Representative desktop and phone layouts

```text
DESKTOP MEMBER — Hebrew layout places sidebar at the right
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

## Essential journeys and screen states

1. **Pilot login:** Google/email-password signup with verification/reset email, Apple after SDK setup -> bound one-time six-digit phone verification -> registered-phone admission or pending with branch WhatsApp/re-check (D091–D095). Staff repeat SMS every sign-in unless a registered passkey replaces it (D096). Optional passkey enrollment; in-person manager recovery with audited session/passkey revocation (D097). Show wrong account/code, expiry/resend, revoked admission and verification-unavailable states; no magic-link route.
2. **Member appointment booking/viewing:** upcoming/history -> detail -> provider/type/time/status and WhatsApp contact. Book trainer screen shows assigned trainer, remaining workouts, published open slots and trainer-set 6–36 h minimum notice (D101–D102/D114). Zero credit/expired package/inactive/no assignment/unpublished period/unavailable slot get explicit states and backend denial; members cannot move/cancel (D098/D104). Trainer WhatsApp requires opt-in, else branch fallback; consultant meetings use branch WhatsApp. Past/cancelled records remain; no attendance/no-show controls (D107).
3. **Member class signup:** week/day -> class/teacher/time/enrolled-capacity -> session detail -> signup -> authoritative enrolled state. Show full, already enrolled, eligibility unavailable/denied, cancelled/changed and a seat taken by another member before confirmation. Do not expose participant names to members. Unenrollment/cutoffs remain policy choices.
4. **Staff appointment creation:** authorized member lookup -> type/title -> provider -> date/time -> review -> save -> success with current detail. Availability is a preview; handle last-moment conflicts, revoked scope and repeated taps without duplicate appointments. Moving preserves the original appointment if it fails. Trainers handle own trainees, consultants may book trainer sessions, receptionists/managers book consultants; receptionists do not handle trainer sessions (D100/D103). Trainer delete confirmation asks whether to return the workout, default yes, with audited choice (D105); retain cancelled history (D107). Trainers have a per-appointment prepared WhatsApp reminder action in the pilot (D116); opening never claims sending/delivery, and there is no pilot Business API.
5. **Teacher roster:** upcoming assigned session -> participant full-name rows -> individual WhatsApp action if contact use is permitted. Missing number or unavailable WhatsApp gets a clear state. Reassignment/access revocation refreshes the screen and prevents contact actions; no general member directory is inferred.
6. **Employee availability:** dated target week + deadline -> own intervals -> save/update -> submission state. Show deadline passed, no submission, unpublished roster and published my/team shifts distinctly. Colleagues' private availability and other departments stay hidden.
7. **Manager roster publication:** week/department -> availability review -> draft shifts -> conflicts/validation -> preview -> publish -> published revision. Concurrent edit/publish returns a refresh/review path. Draft errors do not appear as published shifts. Publication failure preserves the draft; success remains success even if notification delivery is delayed. Multi-team scope and corrections/removal notices need policy.
8. **Manager gym hours:** regular hours/date exception -> resolved-week preview -> affected appointment/class list -> publish/change handling. Staff review resolves flagged bookings separately; hours changes do not silently cancel them. Publication blocking on unresolved conflicts is open.
9. **Manager announcement:** audience/context -> localized content -> member/staff preview -> publish -> active item. Scope/lifecycle/expiry and optional push remain open. Hours notices link to structured published hours rather than maintaining a second schedule in free text.
10. **Notification entry:** tap -> authenticate if needed -> resolve account/workspace/branch -> fetch current authorized record. Handle cancelled/deleted/reassigned/expired targets without exposing another member's data. Future gate notification/link behavior is not planned as current scope.

## Pilot availability, counts and management screens — D099–D116

On desktop and phone, providers edit default availability and dated periods: trainer week or consultant two-week period. Show exact dates, publication state and open intervals. Weekly trainer and two-weekly consultant periods start Sunday in Asia/Jerusalem; availability locks and automatically publishes Friday 12:00 before that Sunday (D106/D112–D113/D125). Staff may enter future availability ahead of time. Anchoring the consultant two-week cycle on the pilot launch Sunday is a Claude assumption pending user confirmation (D125). Phone interval forms provide the complete editor without dragging. Locked/error/conflicting edits retain input without claiming success. This editor is separate from deferred employee shift availability/rosters.

Consultants open a scoped member record to enter purchased workout count and assign a trainer on the first-ever package/single workout (D101). Show remaining count and current trainer; zero-credit booking denial and manager override are explicit states. Consultants may set optional package expiry; show expired-workout booking denial and manager expiry extension (D115). Consultants/managers may reassign trainers; keep future old-trainer sessions until changed and notify both trainers (D124). Expiry blocks new bookings only; retain booked sessions after expiry and show the trainer the expired-package state (D128). Expiry is inclusive for the session start date in Asia/Jerusalem (D135); existing inactive/expired-funded sessions may move retaining original credit (D138). No billing/POS or exercise-prescription screens are implied.

Only trainers edit their own 6–36 h member self-booking notice (D114), on desktop and phone. Managers maintain Hebrew/English type names and colors/default durations (D099), register/revoke admission, set activity and perform in-person recovery (D094/D097). All staff can register member phones. Staff forms allow authorized appointment duration changes (D099). Manager credit override cannot bypass inactive booking denial (D098).

Pilot notifications: Members receive reminders 24 h and 2 h before an appointment; offsets already passed at booking are skipped (D108). Reminders due 22:00–07:00 Asia/Jerusalem wait until 07:00; drop a held reminder if it would arrive at or after the appointment start (D109/D127). Staff-caused change notices are immediate. Use push plus an in-app notification inbox; SMS is only for sign-in codes (D110). Notify members when staff book/move/delete and at 1 workout left and 0; notify trainers when trainees self-book, and trainers/consultants before their availability lock (D111). On automatic publication, notify assigned trainees of trainer slots and receptionists of consultant availability (D112). Trainers and consultants receive the pre-lock reminder Wednesday 18:00 Asia/Jerusalem (D126). Notification privacy and remaining expiry/retry behavior still need specification. Expose the inbox on web and phone; native push does not imply browser push. In the pilot, trainers have a per-appointment action opening WhatsApp with a prepared reminder to the trainee (D116). Opening is not sending or delivery; no WhatsApp Business API in the pilot.

Pilot navigation adds Book trainer to member appointments, My availability for trainers/consultants, and member count/assignment forms for consultants/managers. Broader navigation/layout sketches above include deferred features and are not pilot tabs. Member detail uses “Message your trainer”/branch contact; the common branch map placement remains open separately.

## Responsive, RTL and accessibility design requirements proposed for review

- Use desktop space for multi-column calendars/tables and split detail views. On phones, default to single-column lists/day views, full-screen forms and explicit week/day controls. Large roster grids may offer scrolling as an alternate view, but basic editing must not require it.
- Keep explicit create/edit/move controls alongside any optional drag/drop. Destructive actions need clear record context and confirmation; exact copy is a design choice. Avoid mixing “published” and “saved draft” success states.
- Hebrew RTL applies to navigation, form alignment and reading order. Isolate email, phone numbers, times, numerical counts and mixed-script titles so they remain readable. English LTR switches layout direction deliberately. Dates show the actual branch-local day; capacity shows unambiguous enrolled and total labels in both languages.
- Class colors and appointment-type colors do not replace text/status icons. Support keyboard navigation, visible focus, readable contrast, large text and labeled touch targets. Popups/sheets need sensible focus and Close controls. The hours fade has explicit This week/Next week controls, pause/reduced-motion behavior and readable dated headings.
- The earlier greyed-out past-day requirement was withdrawn by the user (D087). No replacement styling chosen. Keep readable records and Asia/Jerusalem dates; past-date editing follows explicit permissions, not color.
- Present loading, empty, validation failure, permission loss, offline/stale data and retry states. Proposed: show cached reads with freshness information and require a server-confirmed result for mutations; do not show offline class signup, shift publication or appointment saving as completed.
- Clear private cached staff/member data on logout/account changes and permission revocation; never reuse another workspace's private cached records merely because its navigation is hidden.
- Guard unsaved changes during navigation and handle stale-version edits. Long lists/rosters need searching/pagination without losing branch/date context. Refresh capacity/status and drafts when returning from background or WhatsApp.

## Shared frontend foundation — proposal

Share API contracts, validation, localization keys, semantic colors/tokens and business-state definitions between web and native. Use native controls and responsive web controls suited to their platforms; sharing domain logic does not require identical rendered widgets. Neither frontend owns capacity, deadline, membership or staff-scope authority. Both consume the same authorized current state and permissions.

Technical framework/runtime choices remain the existing proposals, not approved implementation. One phone app with role switching versus separate distributions, safe account-linking mechanics, exact navigation names, typography/type-color palette, portrait/landscape/tablet behavior, popup triggers, announcement language fallback and final mutation/override policies remain open.

## Review outcome and readiness

Resolved this review: full staff/manager workflows on desktop and phone; member lists plus assigned-trainer self-booking under D101–D102; employee app workspace; one clear role/channel map. Older web-only/customer-only lead sketches are superseded and current documents are reconciled. Hours/announcements on member web and one role-aware app remain explicit proposals.

Before implementation, walk through representative member/staff/teacher/manager scenarios on desktop and phone wireframes using synthetic data, including keyboard/RTL/reduced-motion behavior, permission denial, stale data and conflict recovery. Written plans and future visual mockups do not count as tested application flows. Readiness to build remains the user's decision.


## Additional planning references

Common branch-information menu proposal: small destination map, supplied address, Google Maps/Apple Maps/Waze links and member WhatsApp contact; see [BRANCH_INFORMATION.md](BRANCH_INFORMATION.md). Common-info pilot placement remains open; pending and appointment-detail WhatsApp actions are already required by D093/D104. Use Hebrew-first labels with text beside icons and external-app/browser fallbacks. Member-initiated WhatsApp contact is distinct from staff reminder actions.

Existing component/icon/font assets are compared in [UI_LIBRARIES_AND_ASSETS.md](research/UI_LIBRARIES_AND_ASSETS.md); no final component stack chosen. Future workout-manager and weekly-layout screens are documented in [research](research/README.md), outside the appointment-only pilot. Do not add a full-program generator to the explicitly requested layout suggestion.

## D117–D128 pilot screen and release additions

Whole-branch rollout includes all staff and package-holding members from day one, on public App Store, Google Play and web under the user's own business accounts (D118–D120). Distribution is settled; one role-aware app versus separate role distributions remains a design proposal. Twilio Verify via Supabase's native adapter is the planning route, with 019/Inforu quotes in parallel and Send SMS hook switch path (D117); native/passkey fit still needs proof.

- **Import operator process (D121/D140):** no in-app upload/import screen on desktop or phone. Developer/Claude runs one atomic template batch after validation and manager review/approval of the report before go-live. Post-launch corrections use authorized manual member/package/staff forms. Exact report approval capture, mapping/cutover/re-import and retention safeguards remain open.
- **Consultant meeting change (D122):** receptionist, manager or that meeting's consultant reviews old/new time or cancellation -> confirms -> saves -> member notified. Members remain unable to move/cancel.
- **Member overlap (D123):** warn the booker about different-provider overlaps and require confirmation; provider conflict stays a blocking error. D130 rejects member self-booking overlap with an explanation, without a confirmation bypass.
- **Trainer reassignment (D124):** consultant/manager selects new trainer, sees existing old-trainer sessions remain, saves and both trainers are notified. Do not imply future sessions moved automatically.
- **Availability (D125–D126):** show Friday 12:00 lock/publication and Wednesday 18:00 reminder in Asia/Jerusalem. Consultant two-week anchor on launch Sunday is a Claude assumption pending confirmation.
- **Reminders/expiry (D127–D128):** omit quiet-hours-held reminders arriving at/after appointment start; show trainer expired-package state while keeping existing sessions. New bookings remain blocked on expiry; session-start expiry date is inclusive in Asia/Jerusalem (D135).

These are documented journeys and operator import controls, not implemented screens or readiness approval.

## D129–D140 planning authority

For pilot booking, credits, availability, staff administration and import, read [pilot rules](pilot/README.md) and [model/API questions](pilot/DATA_MODEL_AND_API.md#8-decision-questions-resolved-partial-and-open). Staff may book drafts but cannot remove booked time; members reject overlaps; inclusive expiry, funding-preserving moves and confirmed trainer hand-off apply. Managers administer multiple staff roles. Import is an operator-run atomic batch with manager validation-report approval; no in-app import screen. D125/D132/D139 assumptions and remaining gaps are listed there. Planning only.
